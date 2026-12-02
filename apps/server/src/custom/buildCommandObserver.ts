// @effect-diagnostics nodeBuiltinImport:off - Resolving workspace metadata, artifact paths, and bounded background .log tail reads require Node fs/path/url APIs.
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import {
  type OrchestrationV2Run,
  type OrchestrationV2TurnItem,
  type RunId,
  type ThreadId,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import { forkParked } from "../serverActivation.ts";
import { isProtectedSystemPath } from "../storageTidyFs.ts";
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

export interface WorkspaceBuildMetadata {
  readonly packageVersion?: string | undefined;
  readonly tauriVersion?: string | undefined;
  readonly buildScripts?: Readonly<Record<string, string>> | undefined;
}

export type CommandExecutionTurnItem = Extract<
  OrchestrationV2TurnItem,
  { readonly type: "command_execution" }
>;

interface LogFileSnapshot {
  readonly size: number;
  readonly mtimeMs: number;
  readonly cursor?: OutputCursor | undefined;
}

export interface TrackedBuildCommand {
  readonly threadId: ThreadId;
  readonly runId?: RunId | null | undefined;
  readonly input?: string | undefined;
  readonly startedAtMs?: number | undefined;
  readonly project: string;
  readonly workspaceRoot?: string | null | undefined;
  readonly workspaceMeta?: WorkspaceBuildMetadata | null | undefined;
  readonly classification: BuildCommandClassification;
  readonly terminal: boolean;
  readonly outputCursor?: OutputCursor | undefined;
  readonly outputTail?: string | undefined;
  readonly artifactPath?: string | undefined;
  readonly logPath?: string | undefined;
  readonly logSnapshot?: LogFileSnapshot | undefined;
}

export interface ObserveCommandExecutionDeps {
  readonly buildProgress: Pick<
    BuildProgressService.BuildProgressService["Service"],
    "report" | "removeRunning"
  >;
  readonly resolveProjectName: (threadId: ThreadId) => Effect.Effect<string>;
  readonly resolveWorkspaceRoot?:
    | ((threadId: ThreadId) => Effect.Effect<string | null>)
    | undefined;
  readonly resolveWorkspaceMetadata?:
    | ((workspaceRoot: string) => Effect.Effect<WorkspaceBuildMetadata | null>)
    | undefined;
  readonly trackedJobs?: Map<string, TrackedBuildCommand>;
  readonly hostPlatform?: NodeJS.Platform;
  readonly onLogPathDetected?:
    | ((itemId: string, logPath: string) => Effect.Effect<void>)
    | undefined;
  readonly onJobTerminated?: ((itemId: string) => Effect.Effect<void>) | undefined;
}

const DEFAULT_VERSION = "实时";
const DEFAULT_PROJECT_NAME = "未命名项目";
const MAX_TRACKED_JOBS = 256;
const MAX_PROJECT_CACHE_SIZE = 256;
const MAX_WORKSPACE_META_CACHE = 128;
const WORKSPACE_META_TTL_MS = 30_000;
const WORKSPACE_META_TIMEOUT_MS = 150;
const MAX_METADATA_JSON_BYTES = 256 * 1024;
const MAX_BUILD_SCRIPT_ENTRIES = 32;
const MAX_BUILD_SCRIPT_CHARS = 1_024;
const MAX_LOG_TAIL_BYTES = 32 * 1024;
const BACKGROUND_LOG_POLL_INTERVAL_MS = 3_000;
const MAX_LOG_POLL_ITERATIONS = 2_400;
const OUTPUT_OVERLAP = 512;
const MAX_OUTPUT_TAIL = 8192;
const MAX_TAIL_ERROR_LENGTH = 2_000;
const MAX_ARTIFACT_PATH_LENGTH = 2_000;
const MAX_TIMESTAMP_MS = 8.64e15;
const TERMINAL_RUN_STATUSES: ReadonlySet<OrchestrationV2Run["status"]> = new Set([
  "completed",
  "failed",
  "cancelled",
  "interrupted",
  "rolled_back",
]);
const CLEANUP_VERBS = new Set([
  "remove-item",
  "rm",
  "ri",
  "del",
  "erase",
  "rmdir",
  "rd",
  "unlink",
  "stop-process",
  "taskkill",
  "kill",
]);
const CLEANUP_STATEMENT_RE =
  /(?:^|[\s;{(&|])(?:remove-item|rm|ri|del|erase|rmdir|rd|unlink)\b|\.running\.exe\b/i;
const COMMENT_LINE_RE = /^\s*(?:#|\/\/|::|rem(?:\s|$))/i;
const COMPILING_LINE = /(?:^|\n)\s*Compiling\s+\S+/g;
const GRADLE_TASK = />\s*Task\s+:/g;
const ANSI_ESCAPE_RE = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g;
const INSTALLER_ARTIFACT_EXT_RE =
  /\.(?:exe|msi|dmg|pkg|appimage|deb|rpm|apk|aab|ipa|zip|tar\.gz)$/i;
const PRIMARY_INSTALLER_EXT_RE = /\.(?:exe|msi|dmg|pkg|appimage|deb|rpm|apk|aab|ipa)$/i;
const ERROR_SIGNAL_LINE_RE =
  /(?:^|\b)(?:error(?:\[[^\]]+\]|\s+TS\d+)?|fatal|exception|failed|failure|panic|traceback|cannot find|not found|syntaxerror|typeerror|referenceerror|npm ERR!|ERR_PNPM_|BUILD FAILED|FAILURE:)\b|编译失败|报错|失败/i;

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

function stripCommentLines(input: string): string {
  return input
    .split(/\r?\n/u)
    .filter((line) => !COMMENT_LINE_RE.test(line))
    .join("\n");
}

function isCleanupStatement(statement: string): boolean {
  const trimmed = statement.trim();
  if (trimmed.length === 0 || COMMENT_LINE_RE.test(trimmed)) return true;
  if (CLEANUP_STATEMENT_RE.test(trimmed)) return true;
  const normalized = normalizeSegment(trimmed);
  return normalized !== null && CLEANUP_VERBS.has(normalized.verb);
}

function filterCleanupOutputLines(output: string): string {
  return output
    .split(/\r?\n/u)
    .filter((line) => !CLEANUP_STATEMENT_RE.test(line))
    .join("\n");
}

function extractExplicitInputVersion(input: string): string | undefined {
  const withoutComments = stripCommentLines(input);
  for (const statement of expandStatements(withoutComments)) {
    if (isCleanupStatement(statement)) continue;
    const match = statement.match(SEMVER_RE)?.[1];
    if (match) return clampText(match, DEFAULT_VERSION, 48);
  }
  return undefined;
}

function extractVersion(input: string, output?: string, workspaceVersion?: string): string {
  const fromInput = extractExplicitInputVersion(input);
  if (fromInput) return fromInput;
  const cleanedOutput = output ? filterCleanupOutputLines(output) : undefined;
  if (cleanedOutput) {
    const fromArtifact = cleanedOutput.match(ARTIFACT_VERSION_RE)?.[1];
    if (fromArtifact) return clampText(fromArtifact, DEFAULT_VERSION, 48);
  }
  if (workspaceVersion) {
    const normalizedWorkspace = workspaceVersion.match(SEMVER_RE)?.[1];
    if (normalizedWorkspace) return clampText(normalizedWorkspace, DEFAULT_VERSION, 48);
  }
  if (!cleanedOutput) return DEFAULT_VERSION;
  const fromOutput = cleanedOutput.match(SEMVER_RE)?.[1];
  return fromOutput ? clampText(fromOutput, DEFAULT_VERSION, 48) : DEFAULT_VERSION;
}

async function readSafeSmallJsonFile(filePath: string): Promise<Record<string, unknown> | null> {
  if (filePath.includes("\0") || isProtectedSystemPath(filePath)) return null;
  const lstat = await NodeFSP.lstat(filePath).catch(() => null);
  if (!lstat || lstat.isSymbolicLink() || !lstat.isFile() || lstat.size > MAX_METADATA_JSON_BYTES) {
    return null;
  }
  const realPath = await NodeFSP.realpath(filePath).catch(() => "");
  if (!realPath || isProtectedSystemPath(realPath)) return null;
  let handle: NodeFSP.FileHandle | null = null;
  try {
    handle = await NodeFSP.open(
      realPath,
      NodeFS.constants.O_RDONLY | (NodeFS.constants.O_NOFOLLOW ?? 0),
    );
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > MAX_METADATA_JSON_BYTES) return null;
    const raw = await handle.readFile("utf8");
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  } finally {
    if (handle !== null) {
      await handle.close().catch(() => undefined);
    }
  }
}

async function readWorkspaceBuildMetadataFromDisk(
  workspaceRoot: string,
): Promise<WorkspaceBuildMetadata | null> {
  const trimmedRoot = workspaceRoot.trim();
  if (
    trimmedRoot.length === 0 ||
    trimmedRoot.includes("\0") ||
    isProtectedSystemPath(trimmedRoot)
  ) {
    return null;
  }
  const [pkg, tauriConf] = await Promise.all([
    readSafeSmallJsonFile(NodePath.join(trimmedRoot, "package.json")),
    readSafeSmallJsonFile(NodePath.join(trimmedRoot, "src-tauri", "tauri.conf.json")),
  ]);
  if (pkg === null && tauriConf === null) return null;

  let packageVersion: string | undefined;
  if (typeof pkg?.version === "string") {
    const matched = pkg.version.trim().match(SEMVER_RE)?.[1];
    if (matched) packageVersion = matched;
  }

  let buildScripts: Record<string, string> | undefined;
  if (
    pkg &&
    typeof pkg.scripts === "object" &&
    pkg.scripts !== null &&
    !Array.isArray(pkg.scripts)
  ) {
    const scripts: Record<string, string> = {};
    let count = 0;
    for (const [key, value] of Object.entries(pkg.scripts as Record<string, unknown>)) {
      if (count >= MAX_BUILD_SCRIPT_ENTRIES) break;
      if (typeof value !== "string") continue;
      if (!/^build(?::[a-z0-9_-]+)?$/i.test(key)) continue;
      const body = value.trim();
      if (body.length === 0 || body.length > MAX_BUILD_SCRIPT_CHARS) continue;
      scripts[key.toLowerCase()] = body;
      count += 1;
    }
    if (count > 0) buildScripts = scripts;
  }

  let tauriVersion: string | undefined;
  if (typeof tauriConf?.version === "string") {
    const matched = tauriConf.version.trim().match(SEMVER_RE)?.[1];
    if (matched) tauriVersion = matched;
  } else if (
    tauriConf &&
    typeof tauriConf.package === "object" &&
    tauriConf.package !== null &&
    !Array.isArray(tauriConf.package) &&
    typeof (tauriConf.package as Record<string, unknown>).version === "string"
  ) {
    const raw = ((tauriConf.package as Record<string, unknown>).version as string).trim();
    const matched = raw.match(SEMVER_RE)?.[1];
    if (matched) tauriVersion = matched;
  }

  if (!packageVersion && !tauriVersion && !buildScripts) return null;
  return {
    ...(packageVersion ? { packageVersion } : {}),
    ...(tauriVersion ? { tauriVersion } : {}),
    ...(buildScripts ? { buildScripts } : {}),
  };
}

function createWorkspaceBuildMetadataResolver() {
  const cache = new Map<
    string,
    { readonly expiresAtMs: number; readonly value: WorkspaceBuildMetadata | null }
  >();
  return Effect.fn("BuildCommandObserver.resolveWorkspaceMetadata")(function* (
    workspaceRoot: string,
  ): Effect.fn.Return<WorkspaceBuildMetadata | null> {
    const key = workspaceRoot.trim();
    if (key.length === 0) return null;
    const nowMs = yield* DateTime.now.pipe(Effect.map(DateTime.toEpochMillis));
    const cached = cache.get(key);
    if (cached !== undefined && cached.expiresAtMs > nowMs) {
      return cached.value;
    }
    const fetched = yield* Effect.promise(() => readWorkspaceBuildMetadataFromDisk(key)).pipe(
      Effect.timeoutOption(Duration.millis(WORKSPACE_META_TIMEOUT_MS)),
      Effect.map(Option.getOrNull),
    );
    setBounded(
      cache,
      key,
      { expiresAtMs: nowMs + WORKSPACE_META_TTL_MS, value: fetched },
      MAX_WORKSPACE_META_CACHE,
    );
    return fetched;
  });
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
  workspaceMeta?: WorkspaceBuildMetadata | null,
  scriptDepth = 0,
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
      const scriptKey = suffix ? `build:${suffix.toLowerCase()}` : "build";
      const scriptBody = workspaceMeta?.buildScripts?.[scriptKey];
      if (scriptBody && scriptDepth < 2 && !INSTRUMENTED_SCRIPT_RE.test(scriptBody)) {
        let bestFromScript: CandidateMatch | null = null;
        for (const subStatement of expandStatements(stripCommentLines(scriptBody))) {
          const subNormalized = normalizeSegment(subStatement);
          if (!subNormalized) continue;
          const subMatch = classifySingleSegment(
            subNormalized,
            output,
            version,
            hostPlatform,
            counts,
            workspaceMeta,
            scriptDepth + 1,
          );
          if (
            subMatch !== null &&
            (bestFromScript === null || subMatch.priority >= bestFromScript.priority)
          ) {
            bestFromScript = subMatch;
          }
        }
        if (bestFromScript !== null) {
          const explicitSuffixPlatform =
            suffix.length > 0 ? inferWebScriptPlatform(suffix, hostPlatform) : null;
          return {
            priority: Math.max(bestFromScript.priority, 2),
            classification: {
              ...bestFromScript.classification,
              ...(explicitSuffixPlatform !== null && explicitSuffixPlatform !== "web"
                ? { platform: explicitSuffixPlatform }
                : {}),
            },
          };
        }
      }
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
  workspaceMeta?: WorkspaceBuildMetadata | null,
): BuildCommandClassification | null {
  if (!input || input.trim().length === 0) return null;
  if (INSTRUMENTED_SCRIPT_RE.test(input)) return null;

  const initialVersion = extractVersion(
    input,
    output,
    workspaceMeta?.packageVersion ?? workspaceMeta?.tauriVersion,
  );
  let best: CandidateMatch | null = null;

  for (const statement of expandStatements(stripCommentLines(input))) {
    const normalized = normalizeSegment(statement);
    if (!normalized) continue;
    const match = classifySingleSegment(
      normalized,
      output,
      initialVersion,
      hostPlatform,
      counts,
      workspaceMeta,
      0,
    );
    if (match !== null && (best === null || match.priority >= best.priority)) {
      best = match;
    }
  }

  if (best === null) return null;
  const preferredWorkspaceVersion = best.classification.label.startsWith("Tauri")
    ? (workspaceMeta?.tauriVersion ?? workspaceMeta?.packageVersion)
    : (workspaceMeta?.packageVersion ?? workspaceMeta?.tauriVersion);
  const resolvedVersion = extractVersion(input, output, preferredWorkspaceVersion);
  return resolvedVersion === best.classification.version
    ? best.classification
    : { ...best.classification, version: resolvedVersion };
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

function stripAnsi(text: string): string {
  return text.replace(ANSI_ESCAPE_RE, "").replace(/\r\n?/gu, "\n");
}

function extractBuildTailError(
  output: string | undefined,
  maxLength = MAX_TAIL_ERROR_LENGTH,
): string | undefined {
  if (!output) return undefined;
  const cleaned = stripAnsi(output);
  const lines = cleaned
    .split("\n")
    .map((line) => line.trimEnd())
    .filter((line) => line.trim().length > 0);
  if (lines.length === 0) return undefined;

  let anchorIndex = -1;
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    if (ERROR_SIGNAL_LINE_RE.test(lines[index]!)) {
      anchorIndex = index;
      break;
    }
  }

  const sliceStart =
    anchorIndex >= 0
      ? Math.max(0, Math.min(anchorIndex - 4, lines.length - 25))
      : Math.max(0, lines.length - 25);
  const selected = lines.slice(sliceStart).join("\n").trim();
  if (selected.length === 0) return undefined;
  if (selected.length <= maxLength) return selected;
  const limit = Math.max(1, maxLength);
  return selected.slice(selected.length - limit).trimStart();
}

function cleanArtifactCandidate(raw: string): string | null {
  const trimmed = raw
    .trim()
    .replace(/^['"`(<[]+/u, "")
    .replace(/['"`>)\],;:.]+$/u, "")
    .trim();
  if (trimmed.length === 0 || trimmed.length > MAX_ARTIFACT_PATH_LENGTH) return null;
  if (/^https?:\/\//i.test(trimmed) || /^file:\/\//i.test(trimmed)) return null;
  if (/[\0\r\n]/u.test(trimmed)) return null;
  if (!INSTALLER_ARTIFACT_EXT_RE.test(trimmed)) return null;
  if (/(?:^|[\\/])(?:node_modules|\.git|\.cache|__pycache__)(?:[\\/]|$)/i.test(trimmed)) {
    return null;
  }
  return trimmed;
}

function resolveArtifactCandidate(
  candidate: string,
  workspaceRoot: string | null | undefined,
  hostPlatform: NodeJS.Platform,
): string | null {
  const pathMod = hostPlatform === "win32" ? NodePath.win32 : NodePath.posix;
  const isWinAbs = /^[A-Za-z]:[\\/]/u.test(candidate);
  const isPosixAbs = candidate.startsWith("/");
  if (isWinAbs || isPosixAbs) {
    return candidate.length <= MAX_ARTIFACT_PATH_LENGTH ? candidate : null;
  }
  if (!workspaceRoot || workspaceRoot.trim().length === 0) {
    return null;
  }
  const resolved = pathMod.resolve(workspaceRoot, candidate);
  return resolved.length <= MAX_ARTIFACT_PATH_LENGTH ? resolved : null;
}

function extractBuildArtifactPath(
  output: string | undefined,
  options?: {
    readonly workspaceRoot?: string | null | undefined;
    readonly hostPlatform?: NodeJS.Platform | undefined;
  },
): string | undefined {
  if (!output) return undefined;
  const hostPlatform = options?.hostPlatform ?? HostProcess.Platform.defaultValue();
  const workspaceRoot = options?.workspaceRoot;
  const cleaned = stripAnsi(output);
  const candidates: Array<{ readonly path: string; readonly priority: number }> = [];

  const pushCandidate = (raw: string, basePriority: number) => {
    const normalized = cleanArtifactCandidate(raw);
    if (!normalized) return;
    const resolved = resolveArtifactCandidate(normalized, workspaceRoot, hostPlatform);
    if (!resolved) return;
    const extBonus = PRIMARY_INSTALLER_EXT_RE.test(resolved) ? 2 : 0;
    candidates.push({ path: resolved, priority: basePriority + extBonus });
  };

  // Structured patterns from common packagers (electron-builder, flutter, tauri, gradle, scripts).
  const structuredPatterns: ReadonlyArray<readonly [RegExp, number]> = [
    [
      /(?:^|[\s•*-])file=([^\r\n]+?\.(?:exe|msi|dmg|pkg|appimage|deb|rpm|apk|aab|ipa|zip|tar\.gz))(?=\s|$|\))/gi,
      5,
    ],
    [
      /(?:^|\n)\s*(?:Built|Output|Artifact|Bundle|Installer|Saved to|Wrote|Created)\s*[:=]?\s+([^\r\n]+?\.(?:exe|msi|dmg|pkg|appimage|deb|rpm|apk|aab|ipa|zip|tar\.gz))(?=\s*\(|\s|$)/gi,
      4,
    ],
    [
      /(?:^|\n)\s+([A-Za-z]:\\[^\r\n"'<>|]+?\.(?:exe|msi|dmg|pkg|appimage|deb|rpm|apk|aab|ipa|zip|tar\.gz))(?=\s|$)/gi,
      4,
    ],
    [
      /(?:^|\n)\s+(\/(?:[^/\r\n"'<>|\s]+\/)+[^/\r\n"'<>|]+?\.(?:exe|msi|dmg|pkg|appimage|deb|rpm|apk|aab|ipa|zip|tar\.gz))(?=\s|$)/gi,
      4,
    ],
  ];

  for (const [pattern, priority] of structuredPatterns) {
    for (let match = pattern.exec(cleaned); match !== null; match = pattern.exec(cleaned)) {
      if (match[1]) pushCandidate(match[1], priority);
    }
  }

  // General absolute path scan across lines.
  const winAbsRe =
    /([A-Za-z]:\\[^\r\n"'<>|]+?\.(?:exe|msi|dmg|pkg|appimage|deb|rpm|apk|aab|ipa|zip|tar\.gz))/gi;
  for (let match = winAbsRe.exec(cleaned); match !== null; match = winAbsRe.exec(cleaned)) {
    if (match[1]) pushCandidate(match[1], 2);
  }
  const posixAbsRe =
    /(?:^|[\s"'=(])(\/(?:[^/\s"'<>|]+\/)+[^/\s"'<>|]+?\.(?:exe|msi|dmg|pkg|appimage|deb|rpm|apk|aab|ipa|zip|tar\.gz))/gi;
  for (let match = posixAbsRe.exec(cleaned); match !== null; match = posixAbsRe.exec(cleaned)) {
    if (match[1]) pushCandidate(match[1], 2);
  }
  // Common relative output paths when workspaceRoot is known.
  if (workspaceRoot) {
    const relRe =
      /(?:^|[\s"'=(])((?:dist|release|build|target|out|artifacts|output|src-tauri[\\/]target)[\\/][^\s"'<>|]+?\.(?:exe|msi|dmg|pkg|appimage|deb|rpm|apk|aab|ipa|zip|tar\.gz))/gi;
    for (let match = relRe.exec(cleaned); match !== null; match = relRe.exec(cleaned)) {
      if (match[1]) pushCandidate(match[1], 3);
    }
  }

  if (candidates.length === 0) return undefined;
  let best = candidates[0]!;
  for (const candidate of candidates) {
    if (candidate.priority >= best.priority) {
      best = candidate;
    }
  }
  return best.path;
}

function fileUrlToLocalLogPath(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "file:") return null;
    if (parsed.hostname !== "" && parsed.hostname.toLowerCase() !== "localhost") return null;
    const localPath = NodeURL.fileURLToPath(parsed);
    return localPath.trim() || null;
  } catch {
    return null;
  }
}

function isValidLocalLogPathCandidate(candidate: string): boolean {
  const trimmed = candidate.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_ARTIFACT_PATH_LENGTH) return false;
  if (/[\0\r\n]/u.test(trimmed)) return false;
  if (!/\.log$/iu.test(trimmed)) return false;
  // Reject UNC / network share paths; only local readable .log files are permitted.
  if (trimmed.startsWith("\\\\") || trimmed.startsWith("//")) return false;
  if (!/^(?:[A-Za-z]:[\\/]|\/)/u.test(trimmed)) return false;
  if (isProtectedSystemPath(trimmed)) return false;
  return true;
}

export function extractBackgroundLogPath(output: string | undefined): string | undefined {
  if (!output) return undefined;
  const cleaned = stripAnsi(output);
  let lastValid: string | undefined;

  const fileUrlRe = /file:\/\/[^\s"'<>|)\]]+?\.log(?=$|[\s"'<>|)\],;])/gi;
  for (let match = fileUrlRe.exec(cleaned); match !== null; match = fileUrlRe.exec(cleaned)) {
    const local = fileUrlToLocalLogPath(match[0]);
    if (local !== null && isValidLocalLogPathCandidate(local)) {
      lastValid = local;
    }
  }

  const labeledPathRe =
    /(?:Task logs are available at|Log(?:s)?(?:\s+file|\s+path)?)\s*:\s*["']?((?:[A-Za-z]:[\\/]|\/)[^\r\n"'<>|]+?\.log)["']?(?=$|[\s)\],;])/gi;
  for (
    let match = labeledPathRe.exec(cleaned);
    match !== null;
    match = labeledPathRe.exec(cleaned)
  ) {
    const candidate = match[1]?.trim();
    if (candidate && isValidLocalLogPathCandidate(candidate)) {
      lastValid = candidate;
    }
  }

  return lastValid;
}

type SafeLogTailReadResult =
  | {
      readonly ok: true;
      readonly unchanged: true;
      readonly size: number;
      readonly mtimeMs: number;
    }
  | {
      readonly ok: true;
      readonly unchanged: false;
      readonly content: string;
      readonly size: number;
      readonly mtimeMs: number;
    }
  | {
      readonly ok: false;
      readonly permanent: boolean;
    };

export async function readSafeLogTail(
  logPath: string,
  previous?: Pick<LogFileSnapshot, "size" | "mtimeMs">,
  maxBytes = MAX_LOG_TAIL_BYTES,
): Promise<SafeLogTailReadResult> {
  if (!isValidLocalLogPathCandidate(logPath)) {
    return { ok: false, permanent: true };
  }
  let lstat: NodeFS.Stats;
  try {
    lstat = await NodeFSP.lstat(logPath);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | undefined)?.code;
    return { ok: false, permanent: code !== "ENOENT" && code !== "EBUSY" && code !== "EAGAIN" };
  }
  if (lstat.isSymbolicLink() || !lstat.isFile()) {
    return { ok: false, permanent: true };
  }
  if (
    previous !== undefined &&
    lstat.size === previous.size &&
    lstat.mtimeMs === previous.mtimeMs
  ) {
    return { ok: true, unchanged: true, size: lstat.size, mtimeMs: lstat.mtimeMs };
  }
  const realPath = await NodeFSP.realpath(logPath).catch(() => "");
  if (!realPath || !isValidLocalLogPathCandidate(realPath)) {
    return { ok: false, permanent: true };
  }
  let handle: NodeFSP.FileHandle | null = null;
  try {
    handle = await NodeFSP.open(
      realPath,
      NodeFS.constants.O_RDONLY | (NodeFS.constants.O_NOFOLLOW ?? 0),
    );
    const stat = await handle.stat();
    if (!stat.isFile()) {
      return { ok: false, permanent: true };
    }
    const capped = Math.max(1, Math.min(maxBytes, MAX_LOG_TAIL_BYTES));
    const readLength = Math.min(stat.size, capped);
    const startOffset = Math.max(0, stat.size - readLength);
    if (readLength === 0) {
      return { ok: true, unchanged: false, content: "", size: 0, mtimeMs: stat.mtimeMs };
    }
    const buffer = Buffer.allocUnsafe(readLength);
    const { bytesRead } = await handle.read(buffer, 0, readLength, startOffset);
    let content = buffer.subarray(0, bytesRead).toString("utf8");
    if (startOffset > 0) {
      // Drop potentially split leading UTF-8 line when slicing from tail.
      const firstNewline = content.indexOf("\n");
      if (firstNewline >= 0) {
        content = content.slice(firstNewline + 1);
      }
    }
    return {
      ok: true,
      unchanged: false,
      content,
      size: stat.size,
      mtimeMs: stat.mtimeMs,
    };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | undefined)?.code;
    return { ok: false, permanent: code === "ELOOP" || code === "EACCES" || code === "EPERM" };
  } finally {
    if (handle !== null) {
      await handle.close().catch(() => undefined);
    }
  }
}

function computeIncrementalOutputScan(
  text: string,
  previous: OutputCursor | undefined,
): {
  readonly unchanged: boolean;
  readonly cursor: OutputCursor;
  readonly addedOutput: string;
  readonly counts: OutputCounts;
} {
  const tail = text.slice(-OUTPUT_OVERLAP);
  const unchanged =
    previous !== undefined && previous.length === text.length && previous.tail === tail;
  if (unchanged) {
    return {
      unchanged: true,
      cursor: previous,
      addedOutput: "",
      counts: previous.counts,
    };
  }
  const prior =
    previous !== undefined &&
    previous.length <= text.length &&
    text.slice(previous.length - previous.tail.length, previous.length) === previous.tail
      ? previous
      : undefined;
  const start = prior ? prior.length - prior.tail.length : 0;
  const scanStart = Math.max(start, text.length - MAX_OUTPUT_TAIL);
  const addedOutput = text.slice(scanStart);
  const overlap = prior ? text.slice(scanStart, prior.length) : "";
  const counts: OutputCounts = {
    compiling:
      (prior?.counts.compiling ?? 0) +
      countPattern(addedOutput, COMPILING_LINE) -
      countPattern(overlap, COMPILING_LINE),
    gradleTasks:
      (prior?.counts.gradleTasks ?? 0) +
      countPattern(addedOutput, GRADLE_TASK) -
      countPattern(overlap, GRADLE_TASK),
  };
  return {
    unchanged: false,
    cursor: { length: text.length, tail, counts },
    addedOutput,
    counts,
  };
}

const pollTrackedBuildLog = Effect.fn("BuildCommandObserver.pollTrackedBuildLog")(function* (
  itemId: string,
  deps: Pick<ObserveCommandExecutionDeps, "buildProgress" | "trackedJobs" | "hostPlatform">,
  options?: { readonly emitReport?: boolean },
): Effect.fn.Return<{ readonly continuePolling: boolean; readonly reported: boolean }> {
  const current = deps.trackedJobs?.get(itemId);
  if (!current || current.terminal || !current.logPath || !current.input) {
    return { continuePolling: false, reported: false };
  }

  const readResult = yield* Effect.promise(() =>
    readSafeLogTail(current.logPath!, current.logSnapshot, MAX_LOG_TAIL_BYTES),
  );
  if (!readResult.ok) {
    return { continuePolling: !readResult.permanent, reported: false };
  }
  if (readResult.unchanged) {
    return { continuePolling: true, reported: false };
  }

  const latest = deps.trackedJobs?.get(itemId);
  if (!latest || latest.terminal) {
    return { continuePolling: false, reported: false };
  }

  const scan = computeIncrementalOutputScan(readResult.content, latest.logSnapshot?.cursor);
  const classified = scan.unchanged
    ? latest.classification
    : (classifyBuildCommand(
        latest.input ?? "",
        scan.addedOutput,
        deps.hostPlatform,
        scan.counts,
        latest.workspaceMeta,
      ) ?? latest.classification);
  const next = mergeClassification(latest.classification, classified) ?? latest.classification;
  const nextOutputTail =
    readResult.content.length > 0 ? readResult.content.slice(-MAX_OUTPUT_TAIL) : latest.outputTail;
  const detectedArtifactPath =
    extractBuildArtifactPath(readResult.content, {
      workspaceRoot: latest.workspaceRoot,
      hostPlatform: deps.hostPlatform,
    }) ?? latest.artifactPath;

  const updated: TrackedBuildCommand = {
    ...latest,
    classification: next,
    outputTail: nextOutputTail,
    artifactPath: detectedArtifactPath,
    logSnapshot: {
      size: readResult.size,
      mtimeMs: readResult.mtimeMs,
      cursor: scan.cursor,
    },
  };
  deps.trackedJobs?.set(itemId, updated);

  const changed =
    next.stage !== latest.classification.stage ||
    next.percent !== latest.classification.percent ||
    next.version !== latest.classification.version ||
    next.label !== latest.classification.label ||
    next.platform !== latest.classification.platform ||
    detectedArtifactPath !== latest.artifactPath;

  if (changed && options?.emitReport !== false) {
    const jobId = clampText(`cmd:${itemId}`, "cmd:unknown", 200);
    const sourceThreadId = clampText(String(latest.threadId), "unknown", 200);
    yield* deps.buildProgress.report({
      jobId,
      project: latest.project,
      platform: next.platform,
      version: next.version,
      label: next.label,
      stage: next.stage,
      percent: clampInt(next.percent, 0, 100),
      status: "running",
      startedAtMs: latest.startedAtMs ?? 0,
      sourceThreadId,
      ...(detectedArtifactPath ? { artifactPath: detectedArtifactPath } : {}),
    });
    return { continuePolling: true, reported: true };
  }

  return { continuePolling: true, reported: false };
});

export const observeCommandExecutionItem = Effect.fn(
  "BuildCommandObserver.observeCommandExecutionItem",
)(function* (
  item: CommandExecutionTurnItem,
  deps: ObserveCommandExecutionDeps,
): Effect.fn.Return<boolean> {
  if (item.status === "idle") return false;

  const existing = deps.trackedJobs?.get(item.id);
  if (existing?.terminal) return false;

  // Match the command before touching its output or workspace metadata. Normal tests and log readers never scan it.
  const quickMatch =
    existing?.classification ?? classifyBuildCommand(item.input, undefined, deps.hostPlatform);
  if (!quickMatch) return false;

  const project =
    existing?.project ??
    clampText(yield* deps.resolveProjectName(item.threadId), DEFAULT_PROJECT_NAME, 200);
  const workspaceRoot =
    existing?.workspaceRoot !== undefined
      ? existing.workspaceRoot
      : deps.resolveWorkspaceRoot
        ? yield* deps.resolveWorkspaceRoot(item.threadId)
        : null;
  const workspaceMeta =
    existing?.workspaceMeta !== undefined
      ? existing.workspaceMeta
      : workspaceRoot && deps.resolveWorkspaceMetadata
        ? yield* deps.resolveWorkspaceMetadata(workspaceRoot)
        : workspaceRoot
          ? yield* Effect.promise(() => readWorkspaceBuildMetadataFromDisk(workspaceRoot)).pipe(
              Effect.timeoutOption(Duration.millis(WORKSPACE_META_TIMEOUT_MS)),
              Effect.map(Option.getOrNull),
            )
          : null;

  const matched =
    existing?.classification ??
    classifyBuildCommand(item.input, undefined, deps.hostPlatform, undefined, workspaceMeta) ??
    quickMatch;
  const output = item.output;
  const previous = existing?.outputCursor;
  let outputCursor = previous;
  let classified = matched;
  let outputTail = existing?.outputTail;
  if (output !== undefined) {
    if (output.length > 0) {
      outputTail = output.slice(-MAX_OUTPUT_TAIL);
    }
    const scan = computeIncrementalOutputScan(output, previous);
    if (!scan.unchanged) {
      outputCursor = scan.cursor;
      classified =
        classifyBuildCommand(
          item.input,
          scan.addedOutput,
          deps.hostPlatform,
          scan.counts,
          workspaceMeta,
        ) ?? matched;
    }
  }
  const next = mergeClassification(existing?.classification, classified);
  if (next === null) return false;

  const detectedArtifactPath =
    extractBuildArtifactPath(output ?? outputTail, {
      workspaceRoot,
      hostPlatform: deps.hostPlatform,
    }) ?? existing?.artifactPath;
  const detectedLogPath = extractBackgroundLogPath(output ?? outputTail) ?? existing?.logPath;
  const jobId = clampText(`cmd:${item.id}`, "cmd:unknown", 200);
  const startedAtMs = existing?.startedAtMs ?? resolveStartedAtMs(item);
  const sourceThreadId = clampText(String(item.threadId), "unknown", 200);

  if (item.status === "pending" || item.status === "running" || item.status === "waiting") {
    if (deps.trackedJobs) {
      setBounded(
        deps.trackedJobs,
        item.id,
        {
          threadId: item.threadId,
          runId: item.runId ?? existing?.runId ?? null,
          input: item.input,
          startedAtMs,
          project,
          workspaceRoot,
          workspaceMeta,
          classification: next,
          terminal: false,
          outputCursor,
          outputTail,
          artifactPath: detectedArtifactPath,
          logPath: detectedLogPath,
          logSnapshot: existing?.logSnapshot,
        },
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
      sourceThreadId,
      ...(detectedArtifactPath ? { artifactPath: detectedArtifactPath } : {}),
    });
    if (detectedLogPath && deps.onLogPathDetected) {
      yield* deps.onLogPathDetected(item.id, detectedLogPath);
    }
    return true;
  }

  if (deps.onJobTerminated) {
    yield* deps.onJobTerminated(item.id);
  }

  if (deps.trackedJobs) {
    setBounded(
      deps.trackedJobs,
      item.id,
      {
        threadId: item.threadId,
        runId: item.runId ?? existing?.runId ?? null,
        input: item.input,
        startedAtMs,
        project,
        workspaceRoot,
        workspaceMeta,
        classification: next,
        terminal: true,
        outputTail,
        artifactPath: detectedArtifactPath,
        logPath: detectedLogPath,
      },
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
      sourceThreadId,
      ...(detectedArtifactPath ? { artifactPath: detectedArtifactPath } : {}),
    });
    return true;
  }

  const tailError = extractBuildTailError(output ?? outputTail, MAX_TAIL_ERROR_LENGTH);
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
    sourceThreadId,
    error: formatFailureReason(item),
    ...(tailError ? { tailError } : {}),
    ...(detectedArtifactPath ? { artifactPath: detectedArtifactPath } : {}),
  });
  return true;
});

function formatRunTerminalError(status: OrchestrationV2Run["status"]): string {
  switch (status) {
    case "cancelled":
      return "构建已取消";
    case "interrupted":
      return "构建已中断";
    case "failed":
      return "编译失败（回合异常结束）";
    default:
      return "构建已结束";
  }
}

const settleTrackedJobsForRunTerminal = Effect.fn(
  "BuildCommandObserver.settleTrackedJobsForRunTerminal",
)(function* (
  input: {
    readonly threadId: ThreadId;
    readonly runId: RunId;
    readonly status: OrchestrationV2Run["status"];
  },
  deps: Pick<
    ObserveCommandExecutionDeps,
    "buildProgress" | "trackedJobs" | "hostPlatform" | "onJobTerminated"
  >,
): Effect.fn.Return<number> {
  if (!TERMINAL_RUN_STATUSES.has(input.status) || !deps.trackedJobs) return 0;

  const matchingIds: Array<string> = [];
  for (const [itemId, job] of deps.trackedJobs) {
    if (!job.terminal && job.threadId === input.threadId && job.runId === input.runId) {
      matchingIds.push(itemId);
    }
  }
  if (matchingIds.length === 0) return 0;

  let settled = 0;
  for (const itemId of matchingIds) {
    if (deps.onJobTerminated) {
      yield* deps.onJobTerminated(itemId);
    }
    const existing = deps.trackedJobs.get(itemId);
    if (!existing || existing.terminal) continue;

    if (existing.logPath && input.status !== "rolled_back") {
      yield* pollTrackedBuildLog(itemId, deps, { emitReport: false }).pipe(Effect.ignore);
    }
    const latest = deps.trackedJobs.get(itemId) ?? existing;
    deps.trackedJobs.set(itemId, { ...latest, terminal: true, outputCursor: undefined });

    const jobId = clampText(`cmd:${itemId}`, "cmd:unknown", 200);
    const sourceThreadId = clampText(String(latest.threadId), "unknown", 200);
    const startedAtMs = latest.startedAtMs ?? 0;

    if (input.status === "rolled_back") {
      yield* deps.buildProgress.removeRunning(jobId);
      settled += 1;
      continue;
    }

    if (input.status === "completed") {
      yield* deps.buildProgress.report({
        jobId,
        project: latest.project,
        platform: latest.classification.platform,
        version: latest.classification.version,
        label: latest.classification.label,
        stage: "finalizing",
        percent: 100,
        status: "succeeded",
        startedAtMs,
        sourceThreadId,
        ...(latest.artifactPath ? { artifactPath: latest.artifactPath } : {}),
      });
      settled += 1;
      continue;
    }

    const tailError = extractBuildTailError(latest.outputTail, MAX_TAIL_ERROR_LENGTH);
    yield* deps.buildProgress.report({
      jobId,
      project: latest.project,
      platform: latest.classification.platform,
      version: latest.classification.version,
      label: latest.classification.label,
      stage: latest.classification.stage,
      percent: clampInt(latest.classification.percent, 0, 100),
      status: "failed",
      startedAtMs,
      sourceThreadId,
      error: formatRunTerminalError(input.status),
      ...(tailError ? { tailError } : {}),
      ...(latest.artifactPath ? { artifactPath: latest.artifactPath } : {}),
    });
    settled += 1;
  }

  return settled;
});

const startBuildCommandObserver = Effect.fn("BuildCommandObserver.start")(function* (options?: {
  readonly logPollIntervalMs?: number;
}) {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const projects = yield* ProjectStore.ProjectStoreV2;
  const buildProgress = yield* BuildProgressService.BuildProgressService;
  const hostPlatform = yield* HostProcess.Platform;
  const observerScope = yield* Effect.scope;
  const pollIntervalMs = Math.max(
    200,
    options?.logPollIntervalMs ?? BACKGROUND_LOG_POLL_INTERVAL_MS,
  );

  const projectMetaCache = new Map<
    ThreadId,
    { readonly projectName: string; readonly workspaceRoot: string | null }
  >();
  const resolveWorkspaceMetadata = createWorkspaceBuildMetadataResolver();
  const trackedJobs = new Map<string, TrackedBuildCommand>();
  const logPollFibers = new Map<string, Fiber.Fiber<void, never>>();

  const stopLogPoller = (itemId: string): Effect.Effect<void> => {
    const fiber = logPollFibers.get(itemId);
    if (fiber === undefined) return Effect.void;
    logPollFibers.delete(itemId);
    return Fiber.interrupt(fiber).pipe(Effect.asVoid);
  };

  const resolveProjectMeta = Effect.fn("BuildCommandObserver.resolveProjectMeta")(function* (
    threadId: ThreadId,
  ) {
    const cached = projectMetaCache.get(threadId);
    if (cached !== undefined) return cached;

    const thread = yield* projections.findThread(threadId).pipe(Effect.orElseSucceed(() => null));
    if (thread === null) return { projectName: DEFAULT_PROJECT_NAME, workspaceRoot: null };

    const project = yield* projects.get(thread.projectId, { includeDeleted: true }).pipe(
      Effect.map(Option.getOrNull),
      Effect.orElseSucceed(() => null),
    );
    const projectTitle = project?.title.trim();
    const workspaceRoot = thread.worktreePath?.trim() || project?.workspaceRoot?.trim() || null;
    if (projectTitle) {
      const meta = { projectName: projectTitle, workspaceRoot };
      setBounded(projectMetaCache, threadId, meta, MAX_PROJECT_CACHE_SIZE);
      return meta;
    }

    return {
      projectName: thread.title.trim() || DEFAULT_PROJECT_NAME,
      workspaceRoot,
    };
  });

  const startLogPoller = Effect.fn("BuildCommandObserver.startLogPoller")(function* (
    itemId: string,
  ) {
    if (logPollFibers.has(itemId)) return;
    const job = trackedJobs.get(itemId);
    if (!job || job.terminal || !job.logPath) return;

    // Perform an immediate poll first so progress advances without waiting for the first tick.
    const initial = yield* pollTrackedBuildLog(itemId, deps).pipe(
      Effect.orElseSucceed(() => ({ continuePolling: true, reported: false })),
    );
    if (!initial.continuePolling) return;

    const poller = yield* Effect.gen(function* () {
      for (let iteration = 0; iteration < MAX_LOG_POLL_ITERATIONS; iteration += 1) {
        yield* Effect.sleep(Duration.millis(pollIntervalMs));
        const current = trackedJobs.get(itemId);
        if (!current || current.terminal || !current.logPath) break;
        const step = yield* pollTrackedBuildLog(itemId, deps).pipe(
          Effect.orElseSucceed(() => ({ continuePolling: false, reported: false })),
        );
        if (!step.continuePolling) break;
      }
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          logPollFibers.delete(itemId);
        }),
      ),
      Effect.catchCause((cause) =>
        Cause.hasInterrupts(cause)
          ? Effect.interrupt
          : Effect.logWarning("Background build log poller failed.", { itemId, cause }),
      ),
      Effect.forkIn(observerScope),
    );
    logPollFibers.set(itemId, poller);
  });

  const deps: ObserveCommandExecutionDeps = {
    buildProgress,
    resolveProjectName: (threadId) =>
      resolveProjectMeta(threadId).pipe(Effect.map((meta) => meta.projectName)),
    resolveWorkspaceRoot: (threadId) =>
      resolveProjectMeta(threadId).pipe(Effect.map((meta) => meta.workspaceRoot)),
    resolveWorkspaceMetadata,
    trackedJobs,
    hostPlatform,
    onJobTerminated: stopLogPoller,
    onLogPathDetected: (itemId) => startLogPoller(itemId),
  };

  yield* forkParked(
    Stream.runForEach(orchestrator.streamDomainEvents, (event) => {
      if (event.type === "thread.deleted" || event.type === "thread.archived") {
        projectMetaCache.delete(event.threadId);
        return Effect.forEach(
          trackedJobs,
          ([itemId, job]) => {
            if (job.threadId !== event.threadId || job.terminal) return Effect.void;
            trackedJobs.set(itemId, { ...job, terminal: true, outputCursor: undefined });
            return stopLogPoller(itemId).pipe(
              Effect.andThen(
                buildProgress.removeRunning(clampText(`cmd:${itemId}`, "cmd:unknown", 200)),
              ),
            );
          },
          { discard: true },
        );
      }
      if (event.type === "run.updated" && TERMINAL_RUN_STATUSES.has(event.payload.status)) {
        return settleTrackedJobsForRunTerminal(
          {
            threadId: event.threadId,
            runId: event.payload.id,
            status: event.payload.status,
          },
          deps,
        ).pipe(
          Effect.asVoid,
          Effect.catchCause((cause) =>
            Cause.hasInterrupts(cause)
              ? Effect.interrupt
              : Effect.logWarning("Failed to settle tracked build jobs on run completion.", {
                  runId: event.payload.id,
                  threadId: event.threadId,
                  cause,
                }),
          ),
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

export function createBuildCommandObserverLayer(options?: { readonly logPollIntervalMs?: number }) {
  return Layer.effectDiscard(startBuildCommandObserver(options));
}

export const layer = createBuildCommandObserverLayer();
