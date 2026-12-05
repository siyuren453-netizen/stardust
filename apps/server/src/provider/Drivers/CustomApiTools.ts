// @effect-diagnostics nodeBuiltinImport:off -- Workspace boundary enforcement and Windows-hidden shell execution require synchronous realpath and child_process spawn.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import type { ProviderRequestKind, RuntimeMode } from "@t3tools/contracts";
import type { McpProviderSessionConfig } from "@t3tools/provider-core/server/mcpSession";
import type { CustomApiToolDefinition } from "./CustomApiClient.ts";

const MAX_READ_FILE_BYTES = 256 * 1024;
const MAX_EDIT_FILE_BYTES = 1024 * 1024;
const MAX_READ_LINES = 2_000;
const MAX_LIST_ENTRIES = 200;
const MAX_LIST_DEPTH = 8;
const MAX_SEARCH_FILE_BYTES = 1024 * 1024;
const MAX_SEARCH_MATCHES = 100;
const DEFAULT_SEARCH_MAX_FILES = 2_000;
const DEFAULT_SEARCH_MAX_DIRS = 500;
const DEFAULT_SEARCH_TIMEOUT_MS = 10_000;
const DEFAULT_SEARCH_CONCURRENCY = 8;
const SEARCH_LINE_YIELD_INTERVAL = 512;
const MAX_COMMAND_OUTPUT_BYTES = 64 * 1024;
const DEFAULT_COMMAND_TIMEOUT_MS = 60_000;
const MAX_COMMAND_TIMEOUT_MS = 1_800_000;
const MCP_DISCOVERY_TIMEOUT_MS = 10_000;
const MCP_TOOL_TIMEOUT_MS = 120_000;

const IGNORED_DIRS = new Set([".git", "node_modules", ".next", "dist", "build", ".turbo"]);

export const CUSTOM_API_BUILTIN_TOOLS: ReadonlyArray<CustomApiToolDefinition> = [
  {
    name: "read_file",
    description:
      "Read a UTF-8 text file inside the workspace. Supports optional 1-based line range.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Relative or workspace-contained file path." },
        start_line: { type: "integer", description: "Optional 1-based start line." },
        end_line: { type: "integer", description: "Optional 1-based inclusive end line." },
      },
      required: ["path"],
    },
  },
  {
    name: "write_file",
    description: "Create or overwrite a UTF-8 file inside the workspace.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Relative or workspace-contained file path." },
        content: { type: "string", description: "Full file contents to write." },
      },
      required: ["path", "content"],
    },
  },
  {
    name: "edit_file",
    description: "Replace an exact substring in an existing file inside the workspace.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Relative or workspace-contained file path." },
        old_text: { type: "string", description: "Exact existing text to replace." },
        new_text: { type: "string", description: "Replacement text." },
        replace_all: {
          type: "boolean",
          description: "Replace every occurrence instead of requiring a single unique match.",
        },
      },
      required: ["path", "old_text", "new_text"],
    },
  },
  {
    name: "list_files",
    description: "List files and directories inside the workspace.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Optional subdirectory relative to workspace root." },
        max_depth: { type: "integer", description: "Maximum traversal depth (default 3, max 8)." },
        max_entries: { type: "integer", description: "Maximum entries returned (default 200)." },
      },
    },
  },
  {
    name: "search_files",
    description: "Search UTF-8 text files inside the workspace for a substring or regex pattern.",
    inputSchema: {
      type: "object",
      properties: {
        pattern: { type: "string", description: "Search string or regular expression." },
        path: { type: "string", description: "Optional subdirectory to scope the search." },
        case_sensitive: { type: "boolean", description: "Default false." },
        max_matches: { type: "integer", description: "Maximum matches returned (default 100)." },
      },
      required: ["pattern"],
    },
  },
  {
    name: "run_command",
    description:
      "Run a shell command inside the workspace directory and return exit code and output.",
    inputSchema: {
      type: "object",
      properties: {
        command: { type: "string", description: "Shell command line to execute." },
        cwd: {
          type: "string",
          description: "Optional working directory inside the workspace.",
        },
        timeout_ms: {
          type: "integer",
          description: "Optional command timeout in milliseconds (default 60000, max 1800000).",
        },
      },
      required: ["command"],
    },
  },
];

type CustomApiEffectiveRuntimeMode = "approval-required" | "auto-accept-edits" | "full-access";

const META_SHELL_COMMANDS = new Set([
  "sh",
  "bash",
  "zsh",
  "dash",
  "fish",
  "ksh",
  "csh",
  "cmd",
  "powershell",
  "pwsh",
  "wsl",
  "sudo",
  "su",
  "eval",
  "exec",
  "env",
  "xargs",
  "node",
  "python",
  "python3",
  "py",
  "bun",
  "deno",
  "ruby",
  "perl",
  "php",
]);

/**
 * Custom API does not implement an automated routine-action classifier, so `"auto"` fails closed
 * to `"approval-required"` rather than silently auto-approving mutations.
 */
function resolveCustomApiRuntimeMode(mode: RuntimeMode): CustomApiEffectiveRuntimeMode {
  if (mode === "full-access" || mode === "auto-accept-edits" || mode === "approval-required") {
    return mode;
  }
  return "approval-required";
}

export function requiresCustomApiToolApproval(
  toolName: string,
  runtimeMode: RuntimeMode,
  options?: { readonly readOnlyHint?: boolean | undefined },
): boolean {
  const effective = resolveCustomApiRuntimeMode(runtimeMode);
  if (effective === "full-access") return false;
  if (toolName === "read_file" || toolName === "list_files" || toolName === "search_files") {
    return false;
  }
  if (toolName === "write_file" || toolName === "edit_file") {
    return effective === "approval-required";
  }
  if (toolName === "run_command") {
    return true;
  }
  if (options?.readOnlyHint === true) {
    return false;
  }
  return true;
}

export function customApiApprovalKindForTool(toolName: string): ProviderRequestKind {
  if (toolName === "write_file" || toolName === "edit_file") return "file-change";
  if (toolName === "run_command") return "command";
  return "permission";
}

function hasUnsafeShellOperators(command: string): boolean {
  // Fail closed across both cmd.exe and POSIX shells: single quotes and `\"` do not protect
  // operators on Windows cmd.exe, and `%`/`^`/`!` expand or escape unpredictably.
  let inDoubleQuote = false;
  for (let i = 0; i < command.length; i++) {
    const ch = command[i]!;
    if (ch === "\n" || ch === "\r" || ch === "\0" || ch === "%" || ch === "^" || ch === "!") {
      return true;
    }
    if (ch === '"') {
      inDoubleQuote = !inDoubleQuote;
      continue;
    }
    if (inDoubleQuote) {
      if (ch === "`" || (ch === "$" && command[i + 1] === "(")) {
        return true;
      }
      continue;
    }
    if (
      ch === "&" ||
      ch === "|" ||
      ch === "<" ||
      ch === ">" ||
      ch === ";" ||
      ch === "`" ||
      ch === "(" ||
      ch === ")" ||
      (ch === "$" && command[i + 1] === "(")
    ) {
      return true;
    }
  }
  return inDoubleQuote;
}

export function extractCustomApiCommandProgram(command: string): string | null {
  const trimmed = command.trim();
  if (trimmed.length === 0 || hasUnsafeShellOperators(trimmed)) {
    return null;
  }

  let cursor = 0;
  let token = "";
  while (cursor < trimmed.length) {
    while (cursor < trimmed.length && /\s/.test(trimmed[cursor]!)) cursor++;
    if (cursor >= trimmed.length) break;

    let current = "";
    const first = trimmed[cursor]!;
    if (first === '"') {
      cursor += 1;
      const start = cursor;
      while (cursor < trimmed.length && trimmed[cursor] !== first) cursor++;
      current = trimmed.slice(start, cursor);
      if (cursor < trimmed.length) cursor += 1;
    } else {
      const start = cursor;
      while (cursor < trimmed.length && !/\s/.test(trimmed[cursor]!)) cursor++;
      current = trimmed.slice(start, cursor);
    }

    // Skip leading safe KEY=VALUE environment assignments.
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(current)) {
      continue;
    }
    token = current;
    break;
  }

  if (!token) return null;
  const base = token.split(/[\\/]/).at(-1) ?? "";
  const normalized = base.replace(/\.(?:exe|cmd|bat|ps1)$/i, "").toLowerCase();
  if (!normalized || !/^[a-z0-9._+-]+$/.test(normalized) || META_SHELL_COMMANDS.has(normalized)) {
    return null;
  }
  return normalized;
}

export function customApiApprovalSessionKey(
  toolName: string,
  args?: Record<string, unknown>,
): string | null {
  if (toolName === "write_file" || toolName === "edit_file") return "workspace:file-change";
  if (toolName === "run_command") {
    const command = typeof args?.command === "string" ? args.command : "";
    const program = extractCustomApiCommandProgram(command);
    return program ? `workspace:command:${program}` : null;
  }
  return `tool:${toolName}`;
}

export function formatCustomApiApprovalPrompt(
  toolName: string,
  args: Record<string, unknown>,
): string {
  if (toolName === "run_command") {
    const cmd = typeof args.command === "string" ? args.command.trim() : "";
    return cmd ? `Allow running command?\n${cmd}` : "Allow running shell command?";
  }
  if (toolName === "write_file") {
    const target = typeof args.path === "string" ? args.path.trim() : "";
    return target ? `Allow writing file ${target}?` : "Allow writing workspace file?";
  }
  if (toolName === "edit_file") {
    const target = typeof args.path === "string" ? args.path.trim() : "";
    return target ? `Allow editing file ${target}?` : "Allow editing workspace file?";
  }
  return `Allow calling tool ${toolName}?`;
}

const IS_WINDOWS_PATH = NodePath.sep === "\\";

function normalizeForContainment(filePath: string): string {
  const resolved = NodePath.resolve(filePath);
  return IS_WINDOWS_PATH ? resolved.toLowerCase() : resolved;
}

function isPathWithinRoot(candidate: string, root: string): boolean {
  const normCandidate = normalizeForContainment(candidate);
  const normRoot = normalizeForContainment(root);
  if (normCandidate === normRoot) return true;
  const prefix = normRoot.endsWith(NodePath.sep) ? normRoot : `${normRoot}${NodePath.sep}`;
  return normCandidate.startsWith(prefix);
}

function isMissingPath(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | null)?.code === "ENOENT";
}

async function statIfPresent(target: string) {
  try {
    return await NodeFSP.stat(target);
  } catch (error) {
    if (isMissingPath(error)) return undefined;
    throw error;
  }
}

async function canonicalizeTarget(candidate: string): Promise<string> {
  const missingSegments: string[] = [];
  let cursor = candidate;
  for (;;) {
    try {
      const realPath = await NodeFSP.realpath(cursor);
      return NodePath.join(realPath, ...missingSegments);
    } catch (error) {
      if (!isMissingPath(error)) throw error;
      const entry = await NodeFSP.lstat(cursor).catch((cause: unknown) => {
        if (!isMissingPath(cause)) throw cause;
      });
      if (entry !== undefined) throw error;
      const parent = NodePath.dirname(cursor);
      if (parent === cursor) throw error;
      missingSegments.unshift(NodePath.basename(cursor));
      cursor = parent;
    }
  }
}

export interface WorkspacePathResolution {
  readonly ok: true;
  readonly absolutePath: string;
  readonly relativePath: string;
}

export interface WorkspacePathError {
  readonly ok: false;
  readonly error: string;
}

export async function resolveWorkspacePath(input: {
  readonly cwd: string;
  readonly extraRoots?: ReadonlyArray<string> | undefined;
  readonly targetPath: string;
}): Promise<WorkspacePathResolution | WorkspacePathError> {
  const raw = input.targetPath.trim();
  if (raw.length === 0) {
    return { ok: false, error: "Path must not be empty." };
  }
  if (raw.includes("\0")) {
    return { ok: false, error: "Path contains an invalid null byte." };
  }

  let primaryRoot: string;
  let extraRoots: string[];
  let canonicalCandidate: string;
  try {
    [primaryRoot, extraRoots] = await Promise.all([
      canonicalizeTarget(NodePath.resolve(input.cwd)),
      Promise.all(
        (input.extraRoots ?? []).map((root) => canonicalizeTarget(NodePath.resolve(root))),
      ),
    ]);
    const candidate = NodePath.resolve(primaryRoot, raw);
    canonicalCandidate = await canonicalizeTarget(candidate);
  } catch {
    return { ok: false, error: `Cannot resolve path "${input.targetPath}".` };
  }
  const allowedRoots = [primaryRoot, ...extraRoots];

  const contained = allowedRoots.some((root) => isPathWithinRoot(canonicalCandidate, root));
  if (!contained) {
    return {
      ok: false,
      error: `Access denied: path "${input.targetPath}" escapes the workspace boundary.`,
    };
  }

  const relativePath = NodePath.relative(primaryRoot, canonicalCandidate) || ".";
  return {
    ok: true,
    absolutePath: canonicalCandidate,
    relativePath,
  };
}

export interface CustomApiSearchOptions {
  readonly maxFiles?: number | undefined;
  readonly maxDirs?: number | undefined;
  readonly timeoutMs?: number | undefined;
  readonly concurrency?: number | undefined;
  readonly readFileImpl?:
    | ((filePath: string, options: { readonly signal: AbortSignal }) => Promise<Buffer>)
    | undefined;
}

export interface CustomApiToolExecutionContext {
  readonly cwd: string;
  readonly extraRoots?: ReadonlyArray<string> | undefined;
  readonly env?: NodeJS.ProcessEnv | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly onCommandOutputDelta?: ((chunk: string) => void) | undefined;
  readonly searchOptions?: CustomApiSearchOptions | undefined;
}

export interface CustomApiToolExecutionResult {
  readonly ok: boolean;
  readonly output: string;
  readonly exitCode?: number | undefined;
  readonly filePath?: string | undefined;
  readonly fileOperation?: "create" | "edit" | undefined;
  readonly additions?: number | undefined;
  readonly deletions?: number | undefined;
  readonly searchMatches?:
    | ReadonlyArray<{
        readonly fileName: string;
        readonly line: number;
        readonly preview: string;
      }>
    | undefined;
}

async function readFilePrefix(filePath: string, maxBytes: number) {
  const handle = await NodeFSP.open(
    filePath,
    NodeFS.constants.O_RDONLY |
      (NodeFS.constants.O_NOFOLLOW ?? 0) |
      (NodeFS.constants.O_NONBLOCK ?? 0),
  );
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) throw new Error("Path is not a regular file.");

    const buffer = Buffer.alloc(Math.min(stat.size, maxBytes + 1));
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset);
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    return {
      content: buffer.toString("utf8", 0, Math.min(offset, maxBytes)),
      truncated: offset > maxBytes,
    };
  } finally {
    await handle.close();
  }
}

function countLines(text: string): number {
  if (text.length === 0) return 0;
  return text.split(/\r?\n/).length;
}

async function executeReadFile(
  ctx: CustomApiToolExecutionContext,
  args: Record<string, unknown>,
): Promise<CustomApiToolExecutionResult> {
  const rawPath = typeof args.path === "string" ? args.path : "";
  const resolved = await resolveWorkspacePath({
    cwd: ctx.cwd,
    extraRoots: ctx.extraRoots,
    targetPath: rawPath,
  });
  if (!resolved.ok) return { ok: false, output: resolved.error };
  const stat = await statIfPresent(resolved.absolutePath);
  if (!stat) return { ok: false, output: `File not found: ${rawPath}` };
  if (!stat.isFile()) return { ok: false, output: `Path is not a regular file: ${rawPath}` };
  const { content, truncated: byteTruncated } = await readFilePrefix(
    resolved.absolutePath,
    MAX_READ_FILE_BYTES,
  );

  const lines = content.split(/\r?\n/);
  const startLine =
    typeof args.start_line === "number" && Number.isInteger(args.start_line) && args.start_line >= 1
      ? args.start_line
      : 1;
  const requestedEnd =
    typeof args.end_line === "number" &&
    Number.isInteger(args.end_line) &&
    args.end_line >= startLine
      ? args.end_line
      : startLine + MAX_READ_LINES - 1;
  const clampedEnd = Math.min(lines.length, requestedEnd, startLine + MAX_READ_LINES - 1);
  const sliced = lines.slice(startLine - 1, clampedEnd);
  const numbered = sliced.map((line, idx) => `${startLine + idx}: ${line}`).join("\n");
  const suffix =
    byteTruncated || clampedEnd < lines.length
      ? `\n\n[Truncated at line ${clampedEnd} of ${lines.length}${byteTruncated ? " (file exceeded 256 KB read limit)" : ""}]`
      : "";
  return {
    ok: true,
    output: `${numbered}${suffix}`,
    filePath: resolved.relativePath,
  };
}

async function executeWriteFile(
  ctx: CustomApiToolExecutionContext,
  args: Record<string, unknown>,
): Promise<CustomApiToolExecutionResult> {
  const rawPath = typeof args.path === "string" ? args.path : "";
  const content = typeof args.content === "string" ? args.content : undefined;
  if (content === undefined) {
    return { ok: false, output: "write_file requires a string `content` argument." };
  }
  const resolved = await resolveWorkspacePath({
    cwd: ctx.cwd,
    extraRoots: ctx.extraRoots,
    targetPath: rawPath,
  });
  if (!resolved.ok) return { ok: false, output: resolved.error };

  const stat = await statIfPresent(resolved.absolutePath);
  if (stat && !stat.isFile()) {
    return { ok: false, output: `Path is not a regular file: ${rawPath}` };
  }
  const previous = stat ? await readFilePrefix(resolved.absolutePath, MAX_EDIT_FILE_BYTES) : null;
  if (previous?.truncated) {
    return { ok: false, output: `Existing file exceeds the 1 MiB edit limit: ${rawPath}` };
  }
  const existed = previous !== null;
  await NodeFSP.mkdir(NodePath.dirname(resolved.absolutePath), { recursive: true });
  await NodeFSP.writeFile(resolved.absolutePath, content, "utf8");

  return {
    ok: true,
    output: `${existed ? "Updated" : "Created"} ${resolved.relativePath} (${Buffer.byteLength(content, "utf8")} bytes).`,
    filePath: resolved.relativePath,
    fileOperation: existed ? "edit" : "create",
    additions: countLines(content),
    deletions: previous ? countLines(previous.content) : 0,
  };
}

async function executeEditFile(
  ctx: CustomApiToolExecutionContext,
  args: Record<string, unknown>,
): Promise<CustomApiToolExecutionResult> {
  const rawPath = typeof args.path === "string" ? args.path : "";
  const oldText = typeof args.old_text === "string" ? args.old_text : undefined;
  const newText = typeof args.new_text === "string" ? args.new_text : undefined;
  const replaceAll = args.replace_all === true;

  if (!oldText || newText === undefined) {
    return { ok: false, output: "edit_file requires non-empty `old_text` and string `new_text`." };
  }
  const resolved = await resolveWorkspacePath({
    cwd: ctx.cwd,
    extraRoots: ctx.extraRoots,
    targetPath: rawPath,
  });
  if (!resolved.ok) return { ok: false, output: resolved.error };
  const stat = await statIfPresent(resolved.absolutePath);
  if (!stat?.isFile()) return { ok: false, output: `File not found: ${rawPath}` };
  const { content: original, truncated } = await readFilePrefix(
    resolved.absolutePath,
    MAX_EDIT_FILE_BYTES,
  );
  if (truncated) {
    return { ok: false, output: `Existing file exceeds the 1 MiB edit limit: ${rawPath}` };
  }
  const occurrences = original.split(oldText).length - 1;
  if (occurrences === 0) {
    return { ok: false, output: `Target text not found in ${resolved.relativePath}.` };
  }
  if (!replaceAll && occurrences > 1) {
    return {
      ok: false,
      output: `Target text matched ${occurrences} times in ${resolved.relativePath}. Provide more context or set replace_all: true.`,
    };
  }

  const updated = replaceAll
    ? original.split(oldText).join(newText)
    : original.replace(oldText, newText);
  await NodeFSP.writeFile(resolved.absolutePath, updated, "utf8");

  return {
    ok: true,
    output: `Edited ${resolved.relativePath} (${replaceAll ? occurrences : 1} replacement${occurrences > 1 && replaceAll ? "s" : ""}).`,
    filePath: resolved.relativePath,
    fileOperation: "edit",
    additions: countLines(newText),
    deletions: countLines(oldText),
  };
}

async function executeListFiles(
  ctx: CustomApiToolExecutionContext,
  args: Record<string, unknown>,
): Promise<CustomApiToolExecutionResult> {
  const rawPath = typeof args.path === "string" && args.path.trim().length > 0 ? args.path : ".";
  const maxDepth = Math.min(
    MAX_LIST_DEPTH,
    Math.max(
      1,
      typeof args.max_depth === "number" && Number.isInteger(args.max_depth) ? args.max_depth : 3,
    ),
  );
  const maxEntries = Math.min(
    MAX_LIST_ENTRIES,
    Math.max(
      1,
      typeof args.max_entries === "number" && Number.isInteger(args.max_entries)
        ? args.max_entries
        : MAX_LIST_ENTRIES,
    ),
  );

  const resolved = await resolveWorkspacePath({
    cwd: ctx.cwd,
    extraRoots: ctx.extraRoots,
    targetPath: rawPath,
  });
  if (!resolved.ok) return { ok: false, output: resolved.error };
  if (!(await statIfPresent(resolved.absolutePath))) {
    return { ok: false, output: `Directory not found: ${rawPath}` };
  }

  const entries: string[] = [];
  let truncated = false;

  const walk = async (dir: string, depth: number) => {
    if (depth > maxDepth || truncated) return;
    let items: NodeFS.Dirent[];
    try {
      items = await NodeFSP.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    items.sort((a, b) => a.name.localeCompare(b.name));
    for (const item of items) {
      if (IGNORED_DIRS.has(item.name)) continue;
      const fullPath = NodePath.join(dir, item.name);
      const rel = NodePath.relative(ctx.cwd, fullPath).replaceAll("\\", "/");
      entries.push(item.isDirectory() ? `${rel}/` : rel);
      if (entries.length >= maxEntries) {
        truncated = true;
        return;
      }
      if (item.isDirectory() && !item.isSymbolicLink() && depth < maxDepth) {
        await walk(fullPath, depth + 1);
      }
    }
  };

  await walk(resolved.absolutePath, 1);
  const body = entries.length > 0 ? entries.join("\n") : "(empty directory)";
  return {
    ok: true,
    output: truncated ? `${body}\n\n[Truncated at ${maxEntries} entries]` : body,
  };
}

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => {
    setImmediate(resolve);
  });
}

async function executeSearchFiles(
  ctx: CustomApiToolExecutionContext,
  args: Record<string, unknown>,
): Promise<CustomApiToolExecutionResult> {
  const pattern = typeof args.pattern === "string" ? args.pattern : "";
  if (!pattern) {
    return { ok: false, output: "search_files requires a non-empty `pattern`." };
  }
  const rawPath = typeof args.path === "string" && args.path.trim().length > 0 ? args.path : ".";
  const caseSensitive = args.case_sensitive === true;
  const maxMatches = Math.min(
    MAX_SEARCH_MATCHES,
    Math.max(
      1,
      typeof args.max_matches === "number" && Number.isInteger(args.max_matches)
        ? args.max_matches
        : MAX_SEARCH_MATCHES,
    ),
  );
  const maxFiles = Math.max(
    1,
    typeof ctx.searchOptions?.maxFiles === "number" && Number.isFinite(ctx.searchOptions.maxFiles)
      ? Math.trunc(ctx.searchOptions.maxFiles)
      : DEFAULT_SEARCH_MAX_FILES,
  );
  const maxDirs = Math.max(
    1,
    typeof ctx.searchOptions?.maxDirs === "number" && Number.isFinite(ctx.searchOptions.maxDirs)
      ? Math.trunc(ctx.searchOptions.maxDirs)
      : DEFAULT_SEARCH_MAX_DIRS,
  );
  const timeoutMs = Math.max(
    1,
    typeof ctx.searchOptions?.timeoutMs === "number" && Number.isFinite(ctx.searchOptions.timeoutMs)
      ? Math.trunc(ctx.searchOptions.timeoutMs)
      : DEFAULT_SEARCH_TIMEOUT_MS,
  );
  const concurrency = Math.min(
    32,
    Math.max(
      1,
      typeof ctx.searchOptions?.concurrency === "number" &&
        Number.isFinite(ctx.searchOptions.concurrency)
        ? Math.trunc(ctx.searchOptions.concurrency)
        : DEFAULT_SEARCH_CONCURRENCY,
    ),
  );

  if (ctx.signal?.aborted) {
    return { ok: false, output: "Search cancelled.", searchMatches: [] };
  }

  const resolved = await resolveWorkspacePath({
    cwd: ctx.cwd,
    extraRoots: ctx.extraRoots,
    targetPath: rawPath,
  });
  if (!resolved.ok) return { ok: false, output: resolved.error };

  let targetStat: NodeFS.Stats;
  try {
    targetStat = await NodeFSP.stat(resolved.absolutePath);
  } catch {
    return { ok: false, output: `Search path not found: ${rawPath}` };
  }

  let regex: RegExp;
  try {
    regex = new RegExp(pattern, caseSensitive ? "" : "i");
  } catch {
    const escaped = pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    regex = new RegExp(escaped, caseSensitive ? "" : "i");
  }

  type SearchMatch = {
    readonly fileName: string;
    readonly line: number;
    readonly preview: string;
  };

  const matches: SearchMatch[] = [];
  const timeoutController = new AbortController();
  const deadlineMs = performance.now() + timeoutMs;
  let timedOut = false;

  const isCancelled = () => ctx.signal?.aborted === true;
  const checkTimedOut = () => {
    if (!timedOut && performance.now() >= deadlineMs) {
      timedOut = true;
      timeoutController.abort();
    }
    return timedOut;
  };
  const shouldStop = () => isCancelled() || checkTimedOut() || matches.length >= maxMatches;

  // @effect-diagnostics-next-line globalTimers:off -- Bound async workspace search lifetime inside raw Node fs traversal.
  const timer = setTimeout(() => {
    timedOut = true;
    timeoutController.abort();
  }, timeoutMs);
  timer.unref?.();

  const combinedSignal = ctx.signal
    ? AbortSignal.any([ctx.signal, timeoutController.signal])
    : timeoutController.signal;

  let visitedDirs = 0;
  let scannedFiles = 0;
  let truncatedReason: "files" | "dirs" | null = null;
  const readFileImpl =
    ctx.searchOptions?.readFileImpl ??
    ((filePath: string, options: { readonly signal: AbortSignal }) =>
      NodeFSP.readFile(filePath, options));

  const scanFile = async (filePath: string, limitForFile: number): Promise<SearchMatch[]> => {
    if (limitForFile <= 0 || shouldStop()) return [];
    let stat: NodeFS.Stats;
    try {
      stat = await NodeFSP.stat(filePath);
    } catch {
      return [];
    }
    if (shouldStop() || !stat.isFile() || stat.size > MAX_SEARCH_FILE_BYTES) return [];

    let buffer: Buffer;
    try {
      buffer = await readFileImpl(filePath, { signal: combinedSignal });
    } catch {
      return [];
    }
    if (shouldStop()) return [];
    // Skip likely binary files containing NUL bytes.
    if (buffer.includes(0)) return [];

    const rel = NodePath.relative(ctx.cwd, filePath).replaceAll("\\", "/");
    const lines = buffer.toString("utf8").split(/\r?\n/);
    const fileMatches: SearchMatch[] = [];
    for (let i = 0; i < lines.length; i++) {
      if (i > 0 && i % SEARCH_LINE_YIELD_INTERVAL === 0) {
        if (isCancelled() || checkTimedOut()) {
          return fileMatches;
        }
        await yieldToEventLoop();
        if (isCancelled() || checkTimedOut()) {
          return fileMatches;
        }
      }
      const lineText = lines[i]!;
      if (regex.test(lineText)) {
        fileMatches.push({
          fileName: rel,
          line: i + 1,
          preview: lineText.trim().slice(0, 200),
        });
        if (fileMatches.length >= limitForFile) {
          return fileMatches;
        }
      }
    }
    return fileMatches;
  };

  try {
    if (targetStat.isFile()) {
      scannedFiles = 1;
      const found = await scanFile(resolved.absolutePath, maxMatches);
      matches.push(...found.slice(0, maxMatches));
    } else if (targetStat.isDirectory()) {
      const dirQueue: string[] = [resolved.absolutePath];
      let queueIndex = 0;

      while (queueIndex < dirQueue.length) {
        if (shouldStop()) break;
        if (visitedDirs >= maxDirs) {
          truncatedReason = "dirs";
          break;
        }
        const currentDir = dirQueue[queueIndex++]!;
        visitedDirs += 1;

        let items: NodeFS.Dirent[];
        try {
          items = await NodeFSP.readdir(currentDir, { withFileTypes: true });
        } catch {
          continue;
        }
        if (shouldStop()) break;

        items.sort((a, b) => a.name.localeCompare(b.name));
        const childFiles: string[] = [];
        const childDirs: string[] = [];
        for (const item of items) {
          if (IGNORED_DIRS.has(item.name) || item.isSymbolicLink()) continue;
          const fullPath = NodePath.join(currentDir, item.name);
          if (item.isDirectory()) {
            childDirs.push(fullPath);
          } else if (item.isFile()) {
            childFiles.push(fullPath);
          }
        }

        for (let fileIdx = 0; fileIdx < childFiles.length;) {
          if (shouldStop()) break;
          const remainingFileBudget = maxFiles - scannedFiles;
          if (remainingFileBudget <= 0) {
            truncatedReason = "files";
            break;
          }
          const batchSize = Math.min(concurrency, remainingFileBudget, childFiles.length - fileIdx);
          const batch = childFiles.slice(fileIdx, fileIdx + batchSize);
          fileIdx += batchSize;
          scannedFiles += batch.length;

          const remainingMatchesBudget = maxMatches - matches.length;
          const batchResults = await Promise.all(
            batch.map((filePath) => scanFile(filePath, remainingMatchesBudget)),
          );
          for (const fileMatches of batchResults) {
            for (const match of fileMatches) {
              matches.push(match);
              if (matches.length >= maxMatches) break;
            }
            if (matches.length >= maxMatches) break;
          }

          if (shouldStop()) break;
          if (
            scannedFiles >= maxFiles &&
            (fileIdx < childFiles.length || childDirs.length > 0 || queueIndex < dirQueue.length)
          ) {
            truncatedReason = "files";
            break;
          }
        }

        if (shouldStop() || truncatedReason !== null) break;

        if (childDirs.length > 0) {
          const queuedDirsRemaining = dirQueue.length - queueIndex;
          const dirBudgetSlots = Math.max(0, maxDirs - visitedDirs - queuedDirsRemaining);
          const toEnqueue = childDirs.slice(0, dirBudgetSlots + 1);
          dirQueue.push(...toEnqueue);
        }
      }
    }
  } finally {
    clearTimeout(timer);
  }

  const formatted =
    matches.length === 0
      ? "No matches found."
      : matches.map((m) => `${m.fileName}:${m.line}: ${m.preview}`).join("\n");

  if (isCancelled()) {
    const output = matches.length > 0 ? `${formatted}\n\n[Search cancelled]` : "Search cancelled.";
    return {
      ok: false,
      output,
      searchMatches: matches,
    };
  }
  if (timedOut) {
    const notice = `[Search timed out after ${timeoutMs} ms after scanning ${scannedFiles} files across ${visitedDirs} directories]`;
    const output = matches.length > 0 ? `${formatted}\n\n${notice}` : notice;
    return {
      ok: false,
      output,
      searchMatches: matches,
    };
  }
  if (truncatedReason === "files") {
    return {
      ok: true,
      output: `${formatted}\n\n[Search truncated after scanning ${scannedFiles} files (limit ${maxFiles})]`,
      searchMatches: matches,
    };
  }
  if (truncatedReason === "dirs") {
    return {
      ok: true,
      output: `${formatted}\n\n[Search truncated after visiting ${visitedDirs} directories (limit ${maxDirs})]`,
      searchMatches: matches,
    };
  }
  return {
    ok: true,
    output: formatted,
    searchMatches: matches,
  };
}

async function executeRunCommand(
  ctx: CustomApiToolExecutionContext,
  args: Record<string, unknown>,
): Promise<CustomApiToolExecutionResult> {
  const command = typeof args.command === "string" ? args.command.trim() : "";
  if (!command) {
    return { ok: false, output: "run_command requires a non-empty `command`." };
  }
  const rawCwd = typeof args.cwd === "string" && args.cwd.trim().length > 0 ? args.cwd : ".";
  const resolvedCwd = await resolveWorkspacePath({
    cwd: ctx.cwd,
    extraRoots: ctx.extraRoots,
    targetPath: rawCwd,
  });
  if (!resolvedCwd.ok) {
    return { ok: false, output: resolvedCwd.error };
  }

  const timeoutMs = Math.min(
    MAX_COMMAND_TIMEOUT_MS,
    Math.max(
      1_000,
      typeof args.timeout_ms === "number" && Number.isFinite(args.timeout_ms)
        ? Math.round(args.timeout_ms)
        : DEFAULT_COMMAND_TIMEOUT_MS,
    ),
  );

  if (ctx.signal?.aborted) {
    return { ok: false, output: "[Command cancelled]", exitCode: 130 };
  }

  return new Promise((resolve) => {
    const isWindows = IS_WINDOWS_PATH;
    const shellBinary = isWindows ? (process.env.ComSpec ?? "cmd.exe") : "/bin/sh";
    const shellArgs = isWindows
      ? ["/d", "/s", "/c", `"chcp 65001 >nul 2>nul & ${command}"`]
      : ["-c", command];

    const child = NodeChildProcess.spawn(shellBinary, shellArgs, {
      cwd: resolvedCwd.absolutePath,
      env: ctx.env ?? process.env,
      windowsHide: true,
      detached: !isWindows,
      windowsVerbatimArguments: isWindows,
      stdio: ["ignore", "pipe", "pipe"],
    });

    const stdoutDecoder = new TextDecoder("utf-8");
    const stderrDecoder = new TextDecoder("utf-8");
    let collected = "";
    let bytes = 0;
    let truncated = false;
    let settled = false;
    let timedOut = false;
    let terminated = false;
    let settleFallbackTimer: ReturnType<typeof setTimeout> | null = null;

    const appendText = (text: string) => {
      if (text.length === 0) return;
      ctx.onCommandOutputDelta?.(text);
      if (truncated) return;
      const chunkBytes = Buffer.byteLength(text, "utf8");
      if (bytes + chunkBytes > MAX_COMMAND_OUTPUT_BYTES) {
        const remaining = Math.max(0, MAX_COMMAND_OUTPUT_BYTES - bytes);
        if (remaining > 0) {
          const sliceBuf = Buffer.from(text, "utf8").subarray(0, remaining);
          collected += new TextDecoder("utf-8").decode(sliceBuf);
        }
        truncated = true;
        bytes = MAX_COMMAND_OUTPUT_BYTES;
      } else {
        collected += text;
        bytes += chunkBytes;
      }
    };

    const flushDecoders = () => {
      appendText(stdoutDecoder.decode());
      appendText(stderrDecoder.decode());
    };

    child.stdout?.on("data", (chunk: Buffer) => {
      appendText(stdoutDecoder.decode(chunk, { stream: true }));
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      appendText(stderrDecoder.decode(chunk, { stream: true }));
    });

    const resolveTermination = () => {
      if (settled) return;
      flushDecoders();
      settled = true;
      const reason = timedOut ? `Command timed out after ${timeoutMs} ms` : "Command cancelled";
      resolve({
        ok: false,
        output: `${collected}${collected ? "\n" : ""}[${reason}]`,
        exitCode: timedOut ? 124 : 130,
      });
    };

    const terminateChild = () => {
      if (terminated) return;
      terminated = true;
      child.stdout?.destroy();
      child.stderr?.destroy();
      const pid = child.pid;
      if (isWindows && typeof pid === "number" && pid > 0) {
        try {
          const killer = NodeChildProcess.spawn("taskkill", ["/PID", String(pid), "/T", "/F"], {
            windowsHide: true,
            stdio: "ignore",
          });
          killer.on("error", () => {
            try {
              child.kill("SIGKILL");
            } catch {
              // Ignore already-exited process.
            }
          });
          killer.unref();
          return;
        } catch {
          // Fall through to child.kill() if taskkill cannot spawn.
        }
      }
      try {
        if (!isWindows && pid !== undefined) {
          process.kill(-pid, "SIGKILL");
        } else {
          child.kill("SIGKILL");
        }
      } catch {
        // Ignore already-exited process.
      }
    };

    const stop = () => {
      if (terminated) return;
      clearTimeout(timer);
      ctx.signal?.removeEventListener("abort", onAbort);
      // @effect-diagnostics-next-line globalTimers:off -- Settle cancellation even when Node delays the close event.
      settleFallbackTimer = setTimeout(() => {
        cleanup();
        resolveTermination();
      }, 2_000);
      terminateChild();
    };
    const onAbort = () => stop();

    const cleanup = () => {
      clearTimeout(timer);
      if (settleFallbackTimer !== null) clearTimeout(settleFallbackTimer);
      ctx.signal?.removeEventListener("abort", onAbort);
    };

    // @effect-diagnostics-next-line globalTimers:off -- Bound child process lifetime inside raw Node spawn callback.
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, timeoutMs);
    if (ctx.signal?.aborted) onAbort();
    else ctx.signal?.addEventListener("abort", onAbort, { once: true });

    child.on("error", (err) => {
      cleanup();
      if (settled) return;
      settled = true;
      resolve({
        ok: false,
        output: `Failed to spawn command: ${err.message}`,
        exitCode: 1,
      });
    });

    child.on("close", (code) => {
      cleanup();
      if (settled) return;
      if (terminated) {
        resolveTermination();
        return;
      }
      flushDecoders();
      settled = true;
      const exitCode = typeof code === "number" ? code : 1;
      const suffix = truncated ? "\n[Output truncated at 64 KB]" : "";
      const body = collected.length > 0 ? `${collected}${suffix}` : `(exit code ${exitCode})`;
      resolve({
        ok: exitCode === 0,
        output: body,
        exitCode,
      });
    });
  });
}

export async function executeCustomApiBuiltinTool(
  toolName: string,
  args: Record<string, unknown>,
  ctx: CustomApiToolExecutionContext,
): Promise<CustomApiToolExecutionResult> {
  switch (toolName) {
    case "read_file":
      return executeReadFile(ctx, args);
    case "write_file":
      return executeWriteFile(ctx, args);
    case "edit_file":
      return executeEditFile(ctx, args);
    case "list_files":
      return executeListFiles(ctx, args);
    case "search_files":
      return executeSearchFiles(ctx, args);
    case "run_command":
      return executeRunCommand(ctx, args);
    default:
      return { ok: false, output: `Unknown built-in tool: ${toolName}` };
  }
}

export interface DiscoveredThreadMcpTool {
  readonly exposedName: string;
  readonly mcpName: string;
  readonly readOnlyHint: boolean;
  readonly definition: CustomApiToolDefinition;
}

const MCP_TOOL_PREFIX = "t3_mcp__";

export function isThreadMcpToolName(name: string): boolean {
  return name.startsWith(MCP_TOOL_PREFIX);
}

async function postMcpJsonRpc(
  session: McpProviderSessionConfig,
  method: "tools/list" | "tools/call",
  params: Record<string, unknown>,
  signal?: AbortSignal,
  fetchImpl?: typeof fetch,
): Promise<unknown> {
  const fetchFn = fetchImpl ?? fetch;
  const timeoutSignal = AbortSignal.timeout(
    method === "tools/list" ? MCP_DISCOVERY_TIMEOUT_MS : MCP_TOOL_TIMEOUT_MS,
  );
  const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
  const response = await fetchFn(session.endpoint, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: session.authorizationHeader,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method,
      params,
    }),
    redirect: "error",
    signal: combinedSignal,
  });
  if (!response.ok) {
    throw new Error(`MCP HTTP ${response.status}`);
  }
  const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
  const text = await response.text();
  if (contentType.includes("text/event-stream")) {
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("data:")) continue;
      const payload = JSON.parse(trimmed.slice(5).trim()) as Record<string, unknown>;
      if ("result" in payload) return payload.result;
      if ("error" in payload) throw new Error(JSON.stringify(payload.error));
    }
    return null;
  }
  const parsed = JSON.parse(text) as Record<string, unknown>;
  if ("error" in parsed) throw new Error(JSON.stringify(parsed.error));
  return parsed.result;
}

export async function discoverThreadMcpTools(
  session: McpProviderSessionConfig | undefined,
  signal?: AbortSignal,
  fetchImpl?: typeof fetch,
): Promise<ReadonlyArray<DiscoveredThreadMcpTool>> {
  if (!session) return [];
  try {
    const result = await postMcpJsonRpc(session, "tools/list", {}, signal, fetchImpl);
    if (!result || typeof result !== "object") return [];
    const tools = (result as Record<string, unknown>).tools;
    if (!Array.isArray(tools)) return [];
    const discovered: DiscoveredThreadMcpTool[] = [];
    for (const raw of tools) {
      if (!raw || typeof raw !== "object") continue;
      const entry = raw as Record<string, unknown>;
      const mcpName = typeof entry.name === "string" ? entry.name.trim() : "";
      if (!mcpName) continue;
      const exposedName = `${MCP_TOOL_PREFIX}${mcpName}`;
      const description =
        typeof entry.description === "string" && entry.description.trim().length > 0
          ? entry.description.trim()
          : `T3 MCP tool ${mcpName}`;
      const inputSchema =
        entry.inputSchema &&
        typeof entry.inputSchema === "object" &&
        !Array.isArray(entry.inputSchema)
          ? (entry.inputSchema as Record<string, unknown>)
          : { type: "object", properties: {} };
      const annotations =
        entry.annotations && typeof entry.annotations === "object"
          ? (entry.annotations as Record<string, unknown>)
          : undefined;
      discovered.push({
        exposedName,
        mcpName,
        readOnlyHint: annotations?.readOnlyHint === true,
        definition: {
          name: exposedName,
          description,
          inputSchema,
        },
      });
    }
    return discovered;
  } catch {
    return [];
  }
}

export async function callThreadMcpTool(
  session: McpProviderSessionConfig,
  mcpName: string,
  args: Record<string, unknown>,
  signal?: AbortSignal,
  fetchImpl?: typeof fetch,
): Promise<CustomApiToolExecutionResult> {
  try {
    const result = await postMcpJsonRpc(
      session,
      "tools/call",
      { name: mcpName, arguments: args },
      signal,
      fetchImpl,
    );
    if (!result || typeof result !== "object") {
      return { ok: true, output: String(result ?? "") };
    }
    const record = result as Record<string, unknown>;
    const isError = record.isError === true;
    const content = Array.isArray(record.content) ? record.content : [];
    const textParts: string[] = [];
    for (const block of content) {
      if (
        block &&
        typeof block === "object" &&
        (block as Record<string, unknown>).type === "text"
      ) {
        const t = (block as Record<string, unknown>).text;
        if (typeof t === "string") textParts.push(t);
      }
    }
    const output =
      textParts.length > 0
        ? textParts.join("\n")
        : JSON.stringify(record.structuredContent ?? record);
    return { ok: !isError, output };
  } catch (cause) {
    return {
      ok: false,
      output: `MCP tool ${mcpName} failed: ${cause instanceof Error ? cause.message : String(cause)}`,
    };
  }
}
