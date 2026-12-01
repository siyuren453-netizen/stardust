import { type OrchestrationV2TurnItem, type ThreadId } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import { forkParked } from "../serverActivation.ts";
import * as BuildProgressService from "./buildProgressService.ts";

export type BuildPlatform = (typeof BuildProgressService.BuildProgressReport.Type)["platform"];

export type BuildStageKey = "preparing" | "building" | "packaging" | "signing" | "finalizing";

export interface BuildCommandClassification {
  readonly platform: BuildPlatform;
  readonly label: string;
  readonly stage: BuildStageKey;
  readonly percent: number;
  readonly version: string;
}

export type CommandExecutionTurnItem = Extract<
  OrchestrationV2TurnItem,
  { readonly type: "command_execution" }
>;

export interface TrackedBuildCommand {
  readonly threadId: ThreadId;
  readonly project: string;
  readonly classification: BuildCommandClassification;
  readonly terminal: boolean;
  readonly outputCursor?: OutputCursor | undefined;
}

export interface ObserveCommandExecutionDeps {
  readonly buildProgress: Pick<BuildProgressService.BuildProgressService["Service"], "report">;
  readonly resolveProjectName: (threadId: ThreadId) => Effect.Effect<string>;
  readonly trackedJobs?: Map<string, TrackedBuildCommand>;
  readonly hostPlatform?: NodeJS.Platform;
}

const DEFAULT_VERSION = "实时";
const DEFAULT_PROJECT_NAME = "未命名项目";
const MAX_TRACKED_JOBS = 256;
const MAX_PROJECT_CACHE_SIZE = 256;
const OUTPUT_OVERLAP = 512;
const MAX_OUTPUT_TAIL = 8192;
const MAX_TIMESTAMP_MS = 8.64e15;
const COMPILING_LINE = /(?:^|\n)\s*Compiling\s+\S+/g;
const GRADLE_TASK = />\s*Task\s+:/g;

interface OutputCounts {
  readonly compiling: number;
  readonly gradleTasks: number;
}

interface OutputCursor {
  readonly length: number;
  readonly tail: string;
  readonly counts: OutputCounts;
}

const INSTRUMENTED_SCRIPT_RE =
  /\b(?:build-desktop-artifact|build-win-custom|repack-ios-ipa|build-android-custom|report-build-progress)\b/i;

const SKIP_COMMAND_VERBS = new Set([
  "git",
  "rg",
  "grep",
  "findstr",
  "select-string",
  "echo",
  "write-output",
  "write-host",
  "cat",
  "type",
  "head",
  "tail",
  "printf",
  "get-content",
]);

const TEST_CHECK_LINT_RE =
  /(?:^|\s)(?:cargo\s+(?:\+\S+\s+)?(?:(?:--manifest-path|--target-dir|--config|-Z)\s+\S+\s+)*(?:check|test|clippy|fmt)\b|tsc\b[^\n]*--noEmit\b|typecheck\b|vitest\b|jest\b|pytest\b|oxlint\b|eslint\b|knip\b)|\b(?:pnpm|npm|yarn|bun|vp)\b[^\n]*\b(?:typecheck|vitest|jest|oxlint|eslint|knip)\b/i;

const PKG_MANAGERS = new Set(["pnpm", "npm", "yarn", "bun", "npx", "vp"]);
const SHELL_WRAPPERS = new Set(["powershell", "pwsh", "bash", "sh", "zsh", "cmd"]);
const RUNNER_PREFIXES = new Set(["env", "cross-env", "sudo", "time", "nohup", "nice", "call"]);
const PKG_FLAGS_WITH_VALUE = new Set([
  "--filter",
  "-F",
  "--dir",
  "-C",
  "--cwd",
  "--prefix",
  "--workspace",
  "--config",
]);
const CARGO_FLAGS_WITH_VALUE = new Set([
  "--manifest-path",
  "--target-dir",
  "--config",
  "--package",
  "-p",
  "-Z",
]);

const SEMVER_RE = /(?<![\d.])(v?\d+\.\d+\.\d+(?:-[0-9A-Za-z]+(?:\.[0-9A-Za-z]+)*)?)(?!\.?\d)/;
const ARTIFACT_VERSION_RE =
  /(?:bundling|version["':=\s]+|release[-_\s])[^\n]{0,80}?(?<![\d.])(v?\d+\.\d+\.\d+(?:-[0-9A-Za-z]+(?:\.[0-9A-Za-z]+)*)?)(?!\.?\d)/i;

interface StageEstimate {
  readonly stage: BuildStageKey;
  readonly percent: number;
}

interface CandidateMatch {
  readonly priority: number;
  readonly classification: BuildCommandClassification;
}

function clampInt(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(value)));
}

function clampText(value: string, fallback: string, maxLength = 200): string {
  const trimmed = value.trim();
  const text = trimmed.length > 0 ? trimmed : fallback;
  return text.length > maxLength ? text.slice(0, maxLength) : text;
}

function clampEpochMs(epochMs: number): number {
  if (!Number.isFinite(epochMs)) return 0;
  return Math.max(0, Math.min(MAX_TIMESTAMP_MS, Math.floor(epochMs)));
}

function setBounded<K, V>(map: Map<K, V>, key: K, value: V, maxSize: number): void {
  if (map.has(key)) {
    map.delete(key);
  } else if (map.size >= maxSize) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, value);
}

function mapHostPlatform(hostPlatform: NodeJS.Platform): BuildPlatform {
  switch (hostPlatform) {
    case "win32":
      return "windows";
    case "darwin":
      return "macos";
    case "linux":
      return "linux";
    default:
      return "other";
  }
}

function splitCommandStatements(input: string): Array<string> {
  const statements: Array<string> = [];
  let current = "";
  let quote: "'" | '"' | null = null;
  let escaped = false;

  const flush = () => {
    const trimmed = current.trim();
    if (trimmed.length > 0) statements.push(trimmed);
    current = "";
  };

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!;
    if (escaped) {
      current += ch;
      escaped = false;
      continue;
    }
    if (ch === "\\" && quote === '"' && (input[i + 1] === '"' || input[i + 1] === "\\")) {
      current += ch;
      escaped = true;
      continue;
    }
    if (quote !== null) {
      if (ch === quote) quote = null;
      current += ch;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === "\n" || ch === "\r" || ch === ";") {
      flush();
      continue;
    }
    if ((ch === "&" && input[i + 1] === "&") || (ch === "|" && input[i + 1] === "|")) {
      flush();
      i += 1;
      continue;
    }
    current += ch;
  }
  flush();
  return statements;
}

function takePipelineHead(segment: string): string {
  let quote: "'" | '"' | null = null;
  let escaped = false;
  for (let i = 0; i < segment.length; i += 1) {
    const ch = segment[i]!;
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\" && quote === '"' && (segment[i + 1] === '"' || segment[i + 1] === "\\")) {
      escaped = true;
      continue;
    }
    if (quote !== null) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (ch === "|") {
      return segment.slice(0, i).trim();
    }
  }
  return segment.trim();
}

function consumeLeadingToken(
  text: string,
): { readonly token: string; readonly rest: string } | null {
  const trimmed = text.trimStart();
  if (trimmed.length === 0) return null;
  const first = trimmed[0]!;
  if (first === '"' || first === "'") {
    let i = 1;
    while (i < trimmed.length) {
      if (first === '"' && trimmed[i] === "\\" && i + 1 < trimmed.length) {
        i += 2;
        continue;
      }
      if (trimmed[i] === first) {
        return {
          token: trimmed.slice(1, i),
          rest: trimmed.slice(i + 1).trimStart(),
        };
      }
      i += 1;
    }
    return { token: trimmed.slice(1), rest: "" };
  }
  let i = 0;
  while (i < trimmed.length && !/\s/u.test(trimmed[i]!)) {
    i += 1;
  }
  return {
    token: trimmed.slice(0, i),
    rest: trimmed.slice(i).trimStart(),
  };
}

function commandBasenameLower(rawToken: string): string {
  const cleaned = rawToken.replace(/^["']|["']$/gu, "");
  const slashIdx = Math.max(cleaned.lastIndexOf("/"), cleaned.lastIndexOf("\\"));
  const base = slashIdx >= 0 ? cleaned.slice(slashIdx + 1) : cleaned;
  return base.replace(/\.(?:exe|cmd|bat|ps1)$/iu, "").toLowerCase();
}

function unwrapShellCommand(segment: string): string | null {
  const first = consumeLeadingToken(segment);
  if (!first) return null;
  const shell = commandBasenameLower(first.token);
  if (!SHELL_WRAPPERS.has(shell)) return null;
  const flagMatch = first.rest.match(/(?:^|\s)(?:-command|-c|-lc|\/c)\s+([\s\S]+)$/i);
  if (!flagMatch?.[1]) return null;
  const inner = flagMatch[1].trim();
  if (
    (inner.startsWith('"') && inner.endsWith('"')) ||
    (inner.startsWith("'") && inner.endsWith("'"))
  ) {
    return inner.slice(1, -1);
  }
  return inner;
}

function expandStatements(input: string, depth = 0): Array<string> {
  const result: Array<string> = [];
  for (const statement of splitCommandStatements(input)) {
    const unwrapped = depth < 2 ? unwrapShellCommand(statement) : null;
    if (unwrapped !== null) {
      result.push(...expandStatements(unwrapped, depth + 1));
    } else {
      result.push(statement);
    }
  }
  return result;
}

interface NormalizedSegment {
  readonly verb: string;
  readonly rest: string;
  readonly normalized: string;
  readonly envPrefix: string;
}

function normalizeSegment(rawSegment: string): NormalizedSegment | null {
  let working = takePipelineHead(rawSegment)
    .replace(/^(?:(?:try|do|then|else)\s*\{\s*|if\s*\([^)]*\)\s*\{\s*|\(\s*)+/i, "")
    .replace(/^(?:&\s+|\.\s+)/, "")
    .trim();

  if (working.length === 0) return null;

  const envParts: Array<string> = [];
  for (let guard = 0; guard < 12; guard += 1) {
    const envMatch = working.match(
      /^([A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|[^\s]+))\s+([\s\S]+)$/,
    );
    if (envMatch?.[1] && envMatch[2]) {
      envParts.push(envMatch[1]);
      working = envMatch[2].trimStart();
      continue;
    }
    const lead = consumeLeadingToken(working);
    if (!lead) return null;
    const lower = commandBasenameLower(lead.token);
    if (RUNNER_PREFIXES.has(lower) && lead.rest.length > 0) {
      working = lead.rest;
      continue;
    }
    break;
  }

  const head = consumeLeadingToken(working);
  if (!head) return null;
  const verb = commandBasenameLower(head.token);
  if (verb.length === 0) return null;
  return {
    verb,
    rest: head.rest,
    normalized: head.rest.length > 0 ? `${verb} ${head.rest}` : verb,
    envPrefix: envParts.join(" "),
  };
}

function stripLeadingFlags(args: string, flagsWithValue: ReadonlySet<string>): string {
  let remaining = args.trimStart();
  for (let guard = 0; guard < 12; guard += 1) {
    const lead = consumeLeadingToken(remaining);
    if (!lead) break;
    const token = lead.token;
    if (token === "--") {
      remaining = lead.rest;
      break;
    }
    if (token.startsWith("+")) {
      remaining = lead.rest;
      continue;
    }
    if (!token.startsWith("-")) break;
    const lower = token.toLowerCase();
    if (token.includes("=")) {
      remaining = lead.rest;
      continue;
    }
    if (flagsWithValue.has(token) || flagsWithValue.has(lower)) {
      const value = consumeLeadingToken(lead.rest);
      remaining = value ? value.rest : "";
      continue;
    }
    remaining = lead.rest;
  }
  return remaining;
}

function extractVersion(input: string, output?: string): string {
  const fromInput = input.match(SEMVER_RE)?.[1];
  if (fromInput) return clampText(fromInput, DEFAULT_VERSION, 48);
  if (!output) return DEFAULT_VERSION;
  const fromArtifact = output.match(ARTIFACT_VERSION_RE)?.[1];
  if (fromArtifact) return clampText(fromArtifact, DEFAULT_VERSION, 48);
  const fromOutput = output.match(SEMVER_RE)?.[1];
  return fromOutput ? clampText(fromOutput, DEFAULT_VERSION, 48) : DEFAULT_VERSION;
}

function parseLastCargoRatio(output: string): number | null {
  let last: number | null = null;
  const re = /Building\s+\[[^\]]*\]\s+(\d+)\s*\/\s*(\d+)/g;
  for (let match = re.exec(output); match !== null; match = re.exec(output)) {
    const done = Number(match[1]);
    const total = Number(match[2]);
    if (total > 0 && done >= 0) {
      last = Math.min(1, done / total);
    }
  }
  return last;
}

function countPattern(output: string, re: RegExp): number {
  const matches = output.match(re);
  return matches ? matches.length : 0;
}

function parseTauriProgress(
  segment: string,
  output?: string,
  counts?: OutputCounts,
): StageEstimate {
  if (!output) return { stage: "preparing", percent: 8 };
  if (/\bFinished\s+\d+\s+bundles?\b/i.test(output)) {
    return { stage: "finalizing", percent: 98 };
  }
  if (/(?:^|\n)\s*(?!Compiling\b)[^\n]*\b(?:signing|signtool|codesign)\b/im.test(output)) {
    return { stage: "signing", percent: 95 };
  }
  if (
    /(?:^|\n)\s*(?!Compiling\b)[^\n]*\b(?:bundling|makensis|nsis|msi|appimage|create-dmg)\b/im.test(
      output,
    )
  ) {
    return { stage: "packaging", percent: 92 };
  }
  if (/(?:^|\n)\s*Finished\b/m.test(output)) {
    return /--no-bundle\b/i.test(segment)
      ? { stage: "finalizing", percent: 96 }
      : { stage: "packaging", percent: 88 };
  }
  const cargoRatio = parseLastCargoRatio(output);
  if (cargoRatio !== null) {
    return { stage: "building", percent: clampInt(25 + cargoRatio * 62, 25, 87) };
  }
  const compilingCount = counts?.compiling ?? countPattern(output, COMPILING_LINE);
  if (compilingCount > 0) {
    const percent = clampInt(28 + 54 * (1 - Math.exp(-compilingCount / 40)), 28, 82);
    return { stage: "building", percent };
  }
  if (/\bbuilt in\b/i.test(output)) {
    return { stage: "building", percent: 24 };
  }
  if (/\bvite\b|building for production|transforming\b/i.test(output)) {
    return { stage: "building", percent: 15 };
  }
  return { stage: "preparing", percent: 8 };
}

function parseCargoProgress(output?: string, counts?: OutputCounts): StageEstimate {
  if (!output) return { stage: "preparing", percent: 8 };
  if (/(?:^|\n)\s*Finished\b/m.test(output)) {
    return { stage: "finalizing", percent: 96 };
  }
  if (/(?:^|\n)\s*(?:Installing|Bundling|Packaging)\b/m.test(output)) {
    return { stage: "packaging", percent: 90 };
  }
  const cargoRatio = parseLastCargoRatio(output);
  if (cargoRatio !== null) {
    return { stage: "building", percent: clampInt(15 + cargoRatio * 75, 15, 90) };
  }
  const compilingCount = counts?.compiling ?? countPattern(output, COMPILING_LINE);
  if (compilingCount > 0) {
    const percent = clampInt(20 + 64 * (1 - Math.exp(-compilingCount / 35)), 20, 84);
    return { stage: "building", percent };
  }
  if (/\b(?:Downloading|Updating|Fetching|Blocking waiting for file lock)\b/i.test(output)) {
    return { stage: "preparing", percent: 12 };
  }
  return { stage: "preparing", percent: 8 };
}

function parseGradleProgress(output?: string, counts?: OutputCounts): StageEstimate {
  if (!output) return { stage: "preparing", percent: 8 };
  if (/\bBUILD SUCCESSFUL\b/i.test(output)) {
    return { stage: "finalizing", percent: 98 };
  }
  if (/:(?:sign[A-Za-z0-9_]*|validateSigning[A-Za-z0-9_]*)\b/i.test(output)) {
    return { stage: "signing", percent: 92 };
  }
  if (/:(?:package[A-Za-z0-9_]*|bundle[A-Za-z0-9_]*|assemble[A-Za-z0-9_]*)\b/i.test(output)) {
    return { stage: "packaging", percent: 86 };
  }
  if (
    /:(?:minify[A-Za-z0-9_]*WithR8|dexBuilder|mergeDex|strip[A-Za-z0-9_]*Symbols)\b/i.test(output)
  ) {
    return { stage: "packaging", percent: 76 };
  }
  if (/:(?:compile|merge|process|kapt|ksp)[A-Za-z0-9_]*\b/i.test(output)) {
    const taskCount = counts?.gradleTasks ?? countPattern(output, GRADLE_TASK);
    const percent = taskCount > 0 ? clampInt(35 + taskCount * 2, 35, 70) : 48;
    return { stage: "building", percent };
  }
  if (/\bConfiguring\b|Configure project/i.test(output)) {
    return { stage: "preparing", percent: 18 };
  }
  return { stage: "preparing", percent: 8 };
}

function parseXcodeProgress(output?: string): StageEstimate {
  if (!output) return { stage: "preparing", percent: 8 };
  if (/\*\*\s*(?:EXPORT|ARCHIVE|BUILD)\s+SUCCEEDED\s*\*\*/i.test(output)) {
    return { stage: "finalizing", percent: 98 };
  }
  if (/\bExporting\b|\.ipa\b|CreateUniversalBinary/i.test(output)) {
    return { stage: "packaging", percent: 90 };
  }
  if (/\bCodeSign\b|\bcodesign\b|\bSigning\b/i.test(output)) {
    return { stage: "signing", percent: 84 };
  }
  if (/\b(?:CompileSwift|CompileC|Compiling|Linking|Ld)\b/i.test(output)) {
    return { stage: "building", percent: 50 };
  }
  if (/Resolv(?:e|ing)\s+Package|Planning build|Preparing build/i.test(output)) {
    return { stage: "preparing", percent: 18 };
  }
  return { stage: "preparing", percent: 8 };
}

function parseElectronProgress(output?: string): StageEstimate {
  if (!output) return { stage: "preparing", percent: 10 };
  if (/\b(?:signing|signtool|codesign|notariz)/i.test(output)) {
    return { stage: "signing", percent: 88 };
  }
  if (
    /\bbuilding\s+(?:nsis|dmg|appimage|deb|rpm|installer|block map)|making targets/i.test(output)
  ) {
    return { stage: "packaging", percent: 78 };
  }
  if (/\bpackaging\b|copying\s+app/i.test(output)) {
    return { stage: "packaging", percent: 55 };
  }
  if (/\b(?:compiling|building|bundling)\b/i.test(output)) {
    return { stage: "building", percent: 35 };
  }
  return { stage: "preparing", percent: 10 };
}

function parseCmakeProgress(output?: string): StageEstimate {
  if (!output) return { stage: "preparing", percent: 10 };
  let lastPercent: number | null = null;
  const pctRe = /\[\s*(\d{1,3})%\s*\]/g;
  for (let match = pctRe.exec(output); match !== null; match = pctRe.exec(output)) {
    const value = Number(match[1]);
    if (value >= 0 && value <= 100) lastPercent = value;
  }
  if (lastPercent !== null) {
    return { stage: "building", percent: clampInt(10 + lastPercent * 0.85, 10, 95) };
  }
  let lastRatio: number | null = null;
  const ratioRe = /\[\s*(\d+)\s*\/\s*(\d+)\s*\]/g;
  for (let match = ratioRe.exec(output); match !== null; match = ratioRe.exec(output)) {
    const done = Number(match[1]);
    const total = Number(match[2]);
    if (total > 0 && done >= 0) lastRatio = Math.min(1, done / total);
  }
  if (lastRatio !== null) {
    return { stage: "building", percent: clampInt(10 + lastRatio * 85, 10, 95) };
  }
  if (/\bLinking\b/i.test(output)) {
    return { stage: "packaging", percent: 85 };
  }
  return { stage: "preparing", percent: 10 };
}

function parseDockerProgress(output?: string): StageEstimate {
  if (!output) return { stage: "preparing", percent: 10 };
  if (/exporting to image|writing image|naming to/i.test(output)) {
    return { stage: "finalizing", percent: 92 };
  }
  if (/exporting layers/i.test(output)) {
    return { stage: "packaging", percent: 84 };
  }
  let lastRatio: number | null = null;
  const stepRe = /(?:Step\s+(\d+)\s*\/\s*(\d+)|\[\S+\s+(\d+)\s*\/\s*(\d+)\])/gi;
  for (let match = stepRe.exec(output); match !== null; match = stepRe.exec(output)) {
    const done = Number(match[1] ?? match[3]);
    const total = Number(match[2] ?? match[4]);
    if (total > 0 && done >= 0) lastRatio = Math.min(1, done / total);
  }
  if (lastRatio !== null) {
    return { stage: "building", percent: clampInt(15 + lastRatio * 72, 15, 87) };
  }
  if (/(?:^|\n)#\d+\s/m.test(output)) {
    return { stage: "building", percent: 45 };
  }
  return { stage: "preparing", percent: 10 };
}

function parseWebBuildProgress(output?: string): StageEstimate {
  if (!output) return { stage: "preparing", percent: 10 };
  if (
    /\bbuilt in\b|Compiled successfully|Build completed|Tasks:\s+\d+\s+successful/i.test(output)
  ) {
    return { stage: "finalizing", percent: 95 };
  }
  if (
    /computing gzip size|writing\s+chunks|Finalizing page optimization|Generating static pages/i.test(
      output,
    )
  ) {
    return { stage: "packaging", percent: 84 };
  }
  if (
    /rendering chunks|transforming\b|building for production|Creating an optimized production build|\bvite\b|\bbundling\b/i.test(
      output,
    )
  ) {
    return { stage: "building", percent: 45 };
  }
  return { stage: "preparing", percent: 10 };
}

function inferPlatformFromTriple(text: string, hostPlatform: NodeJS.Platform): BuildPlatform {
  if (/\bandroid\b|linux-android/i.test(text)) return "android";
  if (/\bapple-ios\b|\bios\b/i.test(text)) return "ios";
  if (/\bapple-darwin\b|\bmacos\b|\bdarwin\b|\bosx-/i.test(text)) return "macos";
  if (/\bwindows\b|\bpc-windows\b|\bwin-(?:x64|x86|arm64)\b|\b(?:nsis|msi)\b/i.test(text)) {
    return "windows";
  }
  if (/\bwasm\b|\bGOOS=js\b/i.test(text)) return "web";
  if (/\blinux\b|\bappimage\b|\b(?:deb|rpm)\b/i.test(text)) return "linux";
  return mapHostPlatform(hostPlatform);
}

function inferWebScriptPlatform(suffix: string, hostPlatform: NodeJS.Platform): BuildPlatform {
  const lower = suffix.toLowerCase();
  if (lower.includes("android")) return "android";
  if (lower.includes("ios")) return "ios";
  if (lower.includes("win")) return "windows";
  if (lower.includes("mac")) return "macos";
  if (lower.includes("linux")) return "linux";
  if (lower.includes("desktop")) return mapHostPlatform(hostPlatform);
  return "web";
}

function classifySingleSegment(
  seg: NormalizedSegment,
  output: string | undefined,
  version: string,
  hostPlatform: NodeJS.Platform,
  counts?: OutputCounts,
): CandidateMatch | null {
  if (SKIP_COMMAND_VERBS.has(seg.verb)) return null;
  if (TEST_CHECK_LINT_RE.test(seg.normalized)) return null;

  const pkgArgs = PKG_MANAGERS.has(seg.verb)
    ? stripLeadingFlags(seg.rest, PKG_FLAGS_WITH_VALUE)
    : null;
  const unwrappedExec =
    pkgArgs !== null ? pkgArgs.replace(/^(?:run|exec)\s+/i, "").trimStart() : seg.normalized;

  const tauriMatch =
    (seg.verb === "tauri" &&
      /^(?:build|bundle|android\s+build|ios\s+build)(?=\s|$)/i.test(seg.rest)) ||
    (seg.verb === "cargo" &&
      /^tauri\s+(?:build|bundle|android\s+build|ios\s+build)(?=\s|$)/i.test(
        stripLeadingFlags(seg.rest, CARGO_FLAGS_WITH_VALUE),
      )) ||
    (pkgArgs !== null &&
      /^(?:run\s+|exec\s+)?tauri\s+(?:build|bundle|android\s+build|ios\s+build)(?=\s|$)/i.test(
        pkgArgs,
      ));
  if (tauriMatch) {
    const platform = /\btauri\s+android\s+build\b/i.test(seg.normalized)
      ? "android"
      : /\btauri\s+ios\s+build\b/i.test(seg.normalized)
        ? "ios"
        : inferPlatformFromTriple(seg.normalized, hostPlatform);
    const progress = parseTauriProgress(seg.normalized, output, counts);
    const label =
      platform === "android"
        ? "Tauri Android 构建"
        : platform === "ios"
          ? "Tauri iOS 构建"
          : "Tauri 构建";
    return {
      priority: 3,
      classification: {
        platform,
        label,
        stage: progress.stage,
        percent: progress.percent,
        version,
      },
    };
  }

  if (
    (seg.verb === "gradlew" || seg.verb === "gradle") &&
    /(?:^|\s)(?::[A-Za-z0-9_:-]+:)?(?:assemble|bundle|package|install)(?!AndroidTest|UnitTest)[A-Za-z0-9_-]*(?=\s|$)/i.test(
      seg.rest,
    )
  ) {
    const progress = parseGradleProgress(output, counts);
    return {
      priority: 3,
      classification: {
        platform: "android",
        label: "Android Gradle 构建",
        stage: progress.stage,
        percent: progress.percent,
        version,
      },
    };
  }

  if (
    seg.verb === "xcodebuild" &&
    /(?:^|\s)(?:archive|build|-exportArchive)(?=\s|$)/.test(seg.rest) &&
    !/\btest(?:-without-building)?\b/i.test(seg.rest)
  ) {
    const platform: BuildPlatform = /(?:sdk\s+macosx|platform\s*=\s*macos|\bmacos\b)/i.test(
      seg.rest,
    )
      ? "macos"
      : "ios";
    const progress = parseXcodeProgress(output);
    return {
      priority: 3,
      classification: {
        platform,
        label: "Xcode 构建",
        stage: progress.stage,
        percent: progress.percent,
        version,
      },
    };
  }

  if (
    (seg.verb === "fastlane" || (seg.verb === "bundle" && /^exec\s+fastlane\b/i.test(seg.rest))) &&
    /\b(?:gym|build_app|build_ios_app|build_mac_app|beta|release|archive|ipa|build)\b/i.test(
      seg.rest,
    )
  ) {
    const platform: BuildPlatform = /\bandroid\b/i.test(seg.rest)
      ? "android"
      : /\b(?:mac|macos|build_mac_app)\b/i.test(seg.rest)
        ? "macos"
        : "ios";
    const progress = parseXcodeProgress(output);
    return {
      priority: 3,
      classification: {
        platform,
        label: "Fastlane 打包",
        stage: progress.stage,
        percent: progress.percent,
        version,
      },
    };
  }

  if (
    /^electron-builder(?=\s|$)/i.test(unwrappedExec) ||
    /^electron-forge\s+(?:package|make)(?=\s|$)/i.test(unwrappedExec)
  ) {
    const platform: BuildPlatform = /(?:^|\s)(?:--win|--windows|-w|--nsis|--msi)(?=\s|$)/i.test(
      unwrappedExec,
    )
      ? "windows"
      : /(?:^|\s)(?:--mac|--macos|-m|--dmg|--mas)(?=\s|$)/i.test(unwrappedExec)
        ? "macos"
        : /(?:^|\s)(?:--linux|-l|--appimage|--deb|--rpm)(?=\s|$)/i.test(unwrappedExec)
          ? "linux"
          : mapHostPlatform(hostPlatform);
    const progress = parseElectronProgress(output);
    return {
      priority: 3,
      classification: {
        platform,
        label: "Electron 打包",
        stage: progress.stage,
        percent: progress.percent,
        version,
      },
    };
  }

  if (seg.verb === "flutter" && /^build(?=\s|$)/i.test(seg.rest)) {
    const target = seg.rest.match(/^build\s+(\S+)/i)?.[1]?.toLowerCase() ?? "";
    const platform: BuildPlatform =
      target === "apk" || target === "appbundle" || target === "aar"
        ? "android"
        : target === "ios" || target === "ipa"
          ? "ios"
          : target === "macos"
            ? "macos"
            : target === "windows"
              ? "windows"
              : target === "linux"
                ? "linux"
                : target === "web"
                  ? "web"
                  : mapHostPlatform(hostPlatform);
    const stage: StageEstimate = !output
      ? { stage: "preparing", percent: 10 }
      : /\bBuilt\s+\S+/i.test(output)
        ? { stage: "finalizing", percent: 96 }
        : /\bSigning\b/i.test(output)
          ? { stage: "signing", percent: 88 }
          : /\b(?:Running Gradle task|Compiling|Building)\b/i.test(output)
            ? { stage: "building", percent: 50 }
            : { stage: "preparing", percent: 10 };
    return {
      priority: 3,
      classification: {
        platform,
        label: "Flutter 构建",
        stage: stage.stage,
        percent: stage.percent,
        version,
      },
    };
  }

  if (/^eas\s+build(?=\s|$)/i.test(unwrappedExec)) {
    const platform: BuildPlatform = /(?:-p|--platform)[=\s]+android\b/i.test(unwrappedExec)
      ? "android"
      : /(?:-p|--platform)[=\s]+ios\b/i.test(unwrappedExec)
        ? "ios"
        : "other";
    const stage: StageEstimate = !output
      ? { stage: "preparing", percent: 10 }
      : /Build finished|Successfully built/i.test(output)
        ? { stage: "finalizing", percent: 96 }
        : /Build in progress|\bBuilding\b/i.test(output)
          ? { stage: "building", percent: 55 }
          : /Uploading|Compressing project files/i.test(output)
            ? { stage: "packaging", percent: 25 }
            : { stage: "preparing", percent: 10 };
    return {
      priority: 3,
      classification: {
        platform,
        label: "EAS 构建",
        stage: stage.stage,
        percent: stage.percent,
        version,
      },
    };
  }

  if (seg.verb === "cargo") {
    const cargoSub = stripLeadingFlags(seg.rest, CARGO_FLAGS_WITH_VALUE);
    const cargoMatch = cargoSub.match(/^(build|install|bundle|dist)(?=\s|$)/i);
    if (cargoMatch?.[1]) {
      const sub = cargoMatch[1].toLowerCase();
      const targetHint = seg.rest.match(/--target[=\s]+(\S+)/i)?.[1] ?? "";
      const platform = targetHint
        ? inferPlatformFromTriple(targetHint, hostPlatform)
        : mapHostPlatform(hostPlatform);
      const progress = parseCargoProgress(output, counts);
      return {
        priority: 2,
        classification: {
          platform,
          label: sub === "bundle" || sub === "dist" ? "Cargo 打包" : "Cargo 编译",
          stage: progress.stage,
          percent: progress.percent,
          version,
        },
      };
    }
  }

  if (
    seg.verb === "pyinstaller" ||
    ((seg.verb === "python" || seg.verb === "python3") &&
      /^-m\s+pyinstaller(?=\s|$)/i.test(seg.rest)) ||
    ((seg.verb === "uv" || seg.verb === "poetry") && /^run\s+pyinstaller(?=\s|$)/i.test(seg.rest))
  ) {
    const stage: StageEstimate = !output
      ? { stage: "preparing", percent: 10 }
      : /completed successfully/i.test(output)
        ? { stage: "finalizing", percent: 96 }
        : /Building (?:PKG|EXE|COLLECT|BUNDLE)/i.test(output)
          ? { stage: "packaging", percent: 75 }
          : /Analyzing|Processing module/i.test(output)
            ? { stage: "building", percent: 40 }
            : { stage: "preparing", percent: 10 };
    return {
      priority: 2,
      classification: {
        platform: mapHostPlatform(hostPlatform),
        label: "PyInstaller 打包",
        stage: stage.stage,
        percent: stage.percent,
        version,
      },
    };
  }

  if (seg.verb === "dotnet" && /^(?:build|publish)(?=\s|$)/i.test(seg.rest)) {
    const isPublish = /^publish(?=\s|$)/i.test(seg.rest);
    const rid = seg.rest.match(/(?:-r|--runtime)[=\s]+(\S+)/i)?.[1] ?? "";
    const platform = rid
      ? inferPlatformFromTriple(rid, hostPlatform)
      : mapHostPlatform(hostPlatform);
    const stage: StageEstimate = !output
      ? { stage: "preparing", percent: 10 }
      : /Build succeeded/i.test(output)
        ? { stage: "finalizing", percent: 96 }
        : /Publishing|Optimizing assemblies/i.test(output)
          ? { stage: "packaging", percent: 78 }
          : /->\s+\S+\.(?:dll|exe)|\bCompiling\b/i.test(output)
            ? { stage: "building", percent: 55 }
            : /Determining projects to restore|Restored/i.test(output)
              ? { stage: "preparing", percent: 20 }
              : { stage: "preparing", percent: 10 };
    return {
      priority: 2,
      classification: {
        platform,
        label: isPublish ? ".NET 发布" : ".NET 构建",
        stage: stage.stage,
        percent: stage.percent,
        version,
      },
    };
  }

  if (seg.verb === "go" && /^build(?=\s|$)/i.test(seg.rest)) {
    const goos = seg.envPrefix.match(/\bGOOS=([^\s"']+)/i)?.[1] ?? "";
    const platform = goos
      ? inferPlatformFromTriple(goos, hostPlatform)
      : mapHostPlatform(hostPlatform);
    const stage: StageEstimate =
      output && output.trim().length > 0
        ? { stage: "building", percent: 55 }
        : { stage: "preparing", percent: 10 };
    return {
      priority: 2,
      classification: {
        platform,
        label: "Go 构建",
        stage: stage.stage,
        percent: stage.percent,
        version,
      },
    };
  }

  if (seg.verb === "cmake" && /(?:^|\s)--build(?=\s|$)/.test(seg.rest)) {
    const progress = parseCmakeProgress(output);
    return {
      priority: 2,
      classification: {
        platform: mapHostPlatform(hostPlatform),
        label: "CMake 构建",
        stage: progress.stage,
        percent: progress.percent,
        version,
      },
    };
  }

  if (seg.verb === "docker" && /^(?:buildx\s+)?build(?=\s|$)/i.test(seg.rest)) {
    const platformFlag = seg.rest.match(/--platform[=\s]+(\S+)/i)?.[1] ?? "";
    const platform: BuildPlatform = /windows/i.test(platformFlag)
      ? "windows"
      : /linux/i.test(platformFlag)
        ? "linux"
        : "other";
    const progress = parseDockerProgress(output);
    return {
      priority: 2,
      classification: {
        platform,
        label: "Docker 镜像构建",
        stage: progress.stage,
        percent: progress.percent,
        version,
      },
    };
  }

  const bundlerMatch = unwrappedExec.match(
    /^(vite|next|nuxt|astro|webpack|tsup|parcel|esbuild|rollup|turbo\s+run)\s+build(?=\s|$)/i,
  );
  if (bundlerMatch?.[1]) {
    const tool = bundlerMatch[1].toLowerCase().replace(/\s+run$/, "");
    const labels: Record<string, string> = {
      vite: "Vite 构建",
      next: "Next.js 构建",
      nuxt: "Nuxt 构建",
      astro: "Astro 构建",
      webpack: "Webpack 构建",
      tsup: "tsup 构建",
      parcel: "Parcel 构建",
      esbuild: "esbuild 构建",
      rollup: "Rollup 构建",
      turbo: "Turbo 构建",
    };
    const progress = parseWebBuildProgress(output);
    return {
      priority: 1,
      classification: {
        platform: "web",
        label: labels[tool] ?? "前端构建",
        stage: progress.stage,
        percent: progress.percent,
        version,
      },
    };
  }

  if (/^tsc\s+(?:[^\n]*\s)?(?:-b|--build)(?=\s|$)/.test(unwrappedExec)) {
    const progress = parseWebBuildProgress(output);
    return {
      priority: 1,
      classification: {
        platform: "web",
        label: "TypeScript 构建",
        stage: progress.stage,
        percent: progress.percent,
        version,
      },
    };
  }

  if (pkgArgs !== null && seg.verb !== "npx") {
    const scriptMatch = pkgArgs.match(/^(?:run\s+)?build(?::([a-z0-9_-]+))?(?=\s|$)/i);
    if (scriptMatch) {
      const suffix = scriptMatch[1] ?? "";
      if (/^(?:check|test|lint)$/i.test(suffix)) return null;
      const platform = inferWebScriptPlatform(suffix, hostPlatform);
      const progress = parseWebBuildProgress(output);
      return {
        priority: 1,
        classification: {
          platform,
          label: platform === "web" ? "前端构建" : "项目构建",
          stage: progress.stage,
          percent: progress.percent,
          version,
        },
      };
    }
  }

  return null;
}

export function classifyBuildCommand(
  input: string,
  output?: string,
  hostPlatform: NodeJS.Platform = HostProcess.Platform.defaultValue(),
  counts?: OutputCounts,
): BuildCommandClassification | null {
  if (!input || input.trim().length === 0) return null;
  if (INSTRUMENTED_SCRIPT_RE.test(input)) return null;

  const version = extractVersion(input, output);
  let best: CandidateMatch | null = null;

  for (const statement of expandStatements(input)) {
    const normalized = normalizeSegment(statement);
    if (!normalized) continue;
    const match = classifySingleSegment(normalized, output, version, hostPlatform, counts);
    if (match !== null && (best === null || match.priority >= best.priority)) {
      best = match;
    }
  }

  return best ? best.classification : null;
}

function mergeClassification(
  previous: BuildCommandClassification | undefined,
  current: BuildCommandClassification | null,
): BuildCommandClassification | null {
  if (!previous) return current;
  if (!current) return previous;
  const keepPreviousProgress = previous.percent > current.percent;
  const version = current.version !== DEFAULT_VERSION ? current.version : previous.version;
  return {
    platform: current.platform,
    label: current.label,
    stage: keepPreviousProgress ? previous.stage : current.stage,
    percent: keepPreviousProgress ? previous.percent : current.percent,
    version,
  };
}

function resolveStartedAtMs(item: CommandExecutionTurnItem): number {
  const dt = item.startedAt ?? item.updatedAt;
  return clampEpochMs(DateTime.toEpochMillis(dt));
}

function formatFailureReason(item: CommandExecutionTurnItem): string {
  if (item.status === "cancelled") return "构建已取消";
  if (item.status === "interrupted") return "构建已中断";
  if (item.exitCode !== undefined && item.exitCode !== 0) {
    return `编译失败（退出码 ${item.exitCode}）`;
  }
  if (item.outputIndicatesFailure) {
    return "编译失败（输出包含错误）";
  }
  return "编译失败";
}

export const observeCommandExecutionItem = Effect.fn(
  "BuildCommandObserver.observeCommandExecutionItem",
)(function* (
  item: CommandExecutionTurnItem,
  deps: ObserveCommandExecutionDeps,
): Effect.fn.Return<boolean> {
  if (item.status === "idle") return false;

  const existing = deps.trackedJobs?.get(item.id);
  if (existing?.terminal) return false;

  // Match the command before touching its output. Normal tests and log readers never scan it.
  const matched =
    existing?.classification ?? classifyBuildCommand(item.input, undefined, deps.hostPlatform);
  if (!matched) return false;
  const output = item.output;
  const previous = existing?.outputCursor;
  let outputCursor = previous;
  let classified = matched;
  if (output !== undefined) {
    const tail = output.slice(-OUTPUT_OVERLAP);
    const unchanged = previous?.length === output.length && previous.tail === tail;
    if (!unchanged) {
      const prior =
        previous !== undefined &&
        output.slice(previous.length - previous.tail.length, previous.length) === previous.tail
          ? previous
          : undefined;
      const start = prior ? prior.length - prior.tail.length : 0;
      const scanStart = Math.max(start, output.length - MAX_OUTPUT_TAIL);
      const addedOutput = output.slice(scanStart);
      const overlap = prior ? output.slice(scanStart, prior.length) : "";
      const counts = {
        compiling:
          (prior?.counts.compiling ?? 0) +
          countPattern(addedOutput, COMPILING_LINE) -
          countPattern(overlap, COMPILING_LINE),
        gradleTasks:
          (prior?.counts.gradleTasks ?? 0) +
          countPattern(addedOutput, GRADLE_TASK) -
          countPattern(overlap, GRADLE_TASK),
      };
      outputCursor = { length: output.length, tail, counts };
      classified =
        classifyBuildCommand(item.input, addedOutput, deps.hostPlatform, counts) ?? matched;
    }
  }
  const next = mergeClassification(existing?.classification, classified);
  if (next === null) return false;

  const project =
    existing?.project ??
    clampText(yield* deps.resolveProjectName(item.threadId), DEFAULT_PROJECT_NAME, 200);
  const jobId = clampText(`cmd:${item.id}`, "cmd:unknown", 200);
  const startedAtMs = resolveStartedAtMs(item);

  if (item.status === "pending" || item.status === "running" || item.status === "waiting") {
    if (deps.trackedJobs) {
      setBounded(
        deps.trackedJobs,
        item.id,
        { threadId: item.threadId, project, classification: next, terminal: false, outputCursor },
        MAX_TRACKED_JOBS,
      );
    }
    yield* deps.buildProgress.report({
      jobId,
      project,
      platform: next.platform,
      version: next.version,
      label: next.label,
      stage: next.stage,
      percent: clampInt(next.percent, 0, 100),
      status: "running",
      startedAtMs,
    });
    return true;
  }

  if (deps.trackedJobs) {
    setBounded(
      deps.trackedJobs,
      item.id,
      { threadId: item.threadId, project, classification: next, terminal: true },
      MAX_TRACKED_JOBS,
    );
  }

  const succeeded =
    item.status === "completed" &&
    (item.exitCode === undefined || item.exitCode === 0) &&
    !item.outputIndicatesFailure;

  if (succeeded) {
    yield* deps.buildProgress.report({
      jobId,
      project,
      platform: next.platform,
      version: next.version,
      label: next.label,
      stage: "finalizing",
      percent: 100,
      status: "succeeded",
      startedAtMs,
    });
    return true;
  }

  yield* deps.buildProgress.report({
    jobId,
    project,
    platform: next.platform,
    version: next.version,
    label: next.label,
    stage: next.stage,
    percent: clampInt(next.percent, 0, 100),
    status: "failed",
    startedAtMs,
    error: formatFailureReason(item),
  });
  return true;
});

const startBuildCommandObserver = Effect.fn("BuildCommandObserver.start")(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const projects = yield* ProjectStore.ProjectStoreV2;
  const buildProgress = yield* BuildProgressService.BuildProgressService;
  const hostPlatform = yield* HostProcess.Platform;

  const projectNameCache = new Map<ThreadId, string>();
  const trackedJobs = new Map<string, TrackedBuildCommand>();

  const resolveProjectName = Effect.fn("BuildCommandObserver.resolveProjectName")(function* (
    threadId: ThreadId,
  ) {
    const cached = projectNameCache.get(threadId);
    if (cached !== undefined) return cached;

    const thread = yield* projections.findThread(threadId).pipe(Effect.orElseSucceed(() => null));
    if (thread === null) return DEFAULT_PROJECT_NAME;

    const project = yield* projects.get(thread.projectId, { includeDeleted: true }).pipe(
      Effect.map(Option.getOrNull),
      Effect.orElseSucceed(() => null),
    );
    const projectTitle = project?.title.trim();
    if (projectTitle) {
      setBounded(projectNameCache, threadId, projectTitle, MAX_PROJECT_CACHE_SIZE);
      return projectTitle;
    }

    return thread.title.trim() || DEFAULT_PROJECT_NAME;
  });

  const deps: ObserveCommandExecutionDeps = {
    buildProgress,
    resolveProjectName,
    trackedJobs,
    hostPlatform,
  };

  yield* forkParked(
    Stream.runForEach(orchestrator.streamDomainEvents, (event) => {
      if (event.type === "thread.deleted" || event.type === "thread.archived") {
        projectNameCache.delete(event.threadId);
        return Effect.forEach(
          trackedJobs,
          ([itemId, job]) => {
            if (job.threadId !== event.threadId || job.terminal) return Effect.void;
            trackedJobs.set(itemId, { ...job, terminal: true, outputCursor: undefined });
            return buildProgress.removeRunning(clampText(`cmd:${itemId}`, "cmd:unknown", 200));
          },
          { discard: true },
        );
      }
      if (event.type !== "turn-item.updated" || event.payload.type !== "command_execution") {
        return Effect.void;
      }
      return observeCommandExecutionItem(event.payload, deps).pipe(
        Effect.asVoid,
        Effect.catchCause((cause) =>
          Cause.hasInterrupts(cause)
            ? Effect.interrupt
            : Effect.logWarning("Failed to observe command execution for build progress.", {
                itemId: event.payload.id,
                threadId: event.payload.threadId,
                cause,
              }),
        ),
      );
    }).pipe(
      Effect.catchCause((cause) =>
        Cause.hasInterrupts(cause)
          ? Effect.interrupt
          : Effect.logWarning("Build command observer stream stopped unexpectedly.", { cause }),
      ),
    ),
  );
});

export const layer = Layer.effectDiscard(startBuildCommandObserver());
