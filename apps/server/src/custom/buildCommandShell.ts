import { type BuildPlatform, clampText } from "./buildCommandTypes.ts";

export const DEFAULT_VERSION = "实时";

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

export const INSTRUMENTED_SCRIPT_RE =
  /\b(?:build-desktop-artifact|build-win-custom|repack-ios-ipa|build-android-custom|report-build-progress)\b/i;

export const SKIP_COMMAND_VERBS = new Set([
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

export const TEST_CHECK_LINT_RE =
  /(?:^|\s)(?:cargo\s+(?:\+\S+\s+)?(?:(?:--manifest-path|--target-dir|--config|-Z)\s+\S+\s+)*(?:check|test|clippy|fmt)\b|tsc\b[^\n]*--noEmit\b|typecheck\b|vitest\b|jest\b|pytest\b|oxlint\b|eslint\b|knip\b)|\b(?:pnpm|npm|yarn|bun|vp)\b[^\n]*\b(?:typecheck|vitest|jest|oxlint|eslint|knip)\b/i;

export const PKG_MANAGERS = new Set(["pnpm", "npm", "yarn", "bun", "npx", "vp"]);

const SHELL_WRAPPERS = new Set(["powershell", "pwsh", "bash", "sh", "zsh", "cmd"]);

const RUNNER_PREFIXES = new Set(["env", "cross-env", "sudo", "time", "nohup", "nice", "call"]);

export const PKG_FLAGS_WITH_VALUE = new Set([
  "--filter",
  "-F",
  "--dir",
  "-C",
  "--cwd",
  "--prefix",
  "--workspace",
  "--config",
]);

export const CARGO_FLAGS_WITH_VALUE = new Set([
  "--manifest-path",
  "--target-dir",
  "--config",
  "--package",
  "-p",
  "-Z",
]);

export const SEMVER_RE =
  /(?<![\d.])(v?\d+\.\d+\.\d+(?:-[0-9A-Za-z]+(?:\.[0-9A-Za-z]+)*)?)(?!\.?\d)/;

const ARTIFACT_VERSION_RE =
  /(?:bundling|version["':=\s]+|release[-_\s])[^\n]{0,80}?(?<![\d.])(v?\d+\.\d+\.\d+(?:-[0-9A-Za-z]+(?:\.[0-9A-Za-z]+)*)?)(?!\.?\d)/i;

export function mapHostPlatform(hostPlatform: NodeJS.Platform): BuildPlatform {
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

export function expandStatements(input: string, depth = 0): Array<string> {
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

export interface NormalizedSegment {
  readonly verb: string;
  readonly rest: string;
  readonly normalized: string;
  readonly envPrefix: string;
}

export function normalizeSegment(rawSegment: string): NormalizedSegment | null {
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

export function stripLeadingFlags(args: string, flagsWithValue: ReadonlySet<string>): string {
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

export function stripCommentLines(input: string): string {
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

export function extractVersion(input: string, output?: string, workspaceVersion?: string): string {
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
