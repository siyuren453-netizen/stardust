// @effect-diagnostics nodeBuiltinImport:off -- Build artifacts and log tails use Node filesystem, path, and URL APIs.
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { isProtectedSystemPath } from "../storageTidyFs.ts";

import {
  clampInt,
  type LogFileSnapshot,
  type OutputCounts,
  type OutputCursor,
  type StageEstimate,
} from "./buildCommandTypes.ts";

export const MAX_LOG_TAIL_BYTES = 32 * 1024;

const OUTPUT_OVERLAP = 512;

export const MAX_OUTPUT_TAIL = 8192;

const MAX_TAIL_ERROR_LENGTH = 2_000;

const MAX_ARTIFACT_PATH_LENGTH = 2_000;

const COMPILING_LINE = /(?:^|\n)\s*Compiling\s+\S+/g;

const GRADLE_TASK = />\s*Task\s+:/g;

const ANSI_ESCAPE_RE = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g;

const INSTALLER_ARTIFACT_EXT_RE =
  /\.(?:exe|msi|dmg|pkg|appimage|deb|rpm|apk|aab|ipa|zip|tar\.gz)$/i;

const PRIMARY_INSTALLER_EXT_RE = /\.(?:exe|msi|dmg|pkg|appimage|deb|rpm|apk|aab|ipa)$/i;

const ERROR_SIGNAL_LINE_RE =
  /(?:^|\b)(?:error(?:\[[^\]]+\]|\s+TS\d+)?|fatal|exception|failed|failure|panic|traceback|cannot find|not found|syntaxerror|typeerror|referenceerror|npm ERR!|ERR_PNPM_|BUILD FAILED|FAILURE:)\b|编译失败|报错|失败/i;

export const BACKGROUND_LAUNCH_RE =
  /^(?:Tool is running as a background task\.|Command running in background with ID: \S+)/m;

const PROCESS_EXIT_FOOTER_RE = /(?:^|\n)Process exited with (?:exit )?code (-?\d+)[ \t]*\n\s*$/;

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

export function parseTauriProgress(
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

export function parseCargoProgress(output?: string, counts?: OutputCounts): StageEstimate {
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

export function parseGradleProgress(output?: string, counts?: OutputCounts): StageEstimate {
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

export function parseXcodeProgress(output?: string): StageEstimate {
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

export function parseElectronProgress(output?: string): StageEstimate {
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

export function parseCmakeProgress(output?: string): StageEstimate {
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

export function parseDockerProgress(output?: string): StageEstimate {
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

export function parseWebBuildProgress(output?: string): StageEstimate {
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

export function stripAnsi(text: string): string {
  return text.replace(ANSI_ESCAPE_RE, "").replace(/\r\n?/gu, "\n");
}

export function backgroundLogExitCode(output: string): number | undefined {
  // Build tools can print a success banner for an intermediate step of the shell command.
  const code = stripAnsi(output).match(PROCESS_EXIT_FOOTER_RE)?.[1];
  if (code === undefined) return undefined;
  const exitCode = Number(code);
  return Number.isSafeInteger(exitCode) ? exitCode : undefined;
}

export function extractBuildTailError(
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

export function extractBuildArtifactPath(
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

export function computeIncrementalOutputScan(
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
