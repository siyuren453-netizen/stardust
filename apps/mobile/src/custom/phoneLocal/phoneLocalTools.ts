import {
  PHONE_CONTROL_KEY_EVENTS,
  type PhoneControlActionPayload,
  type PhoneControlKeyEvent,
  type ProviderInteractionMode,
  type RuntimeMode,
} from "@t3tools/contracts";
import { msg } from "gt-react-native";

import { m } from "../../i18n/messages";
import { executePhoneControlCommand } from "../phoneControl/phoneControlExecutor";
import {
  classifyPhoneControlRisk,
  requestPhoneControlApproval,
  type PhoneControlApprovalDecision,
} from "../phoneControl/phoneControlGuard";
import { getPhoneControlSettings } from "../phoneControl/phoneControlSettings";
import {
  PHONE_LOCAL_TOOL_DEFINITIONS,
  PHONE_NAVIGATION_MODES,
  PHONE_NAVIGATION_PROVIDERS,
  type PhoneLocalToolDefinition,
} from "./phoneLocalToolSchemas";

export { PHONE_LOCAL_TOOL_DEFINITIONS, type PhoneLocalToolDefinition };

export interface PhoneLocalToolApprovalRequest {
  readonly toolName: string;
  readonly args: Record<string, unknown>;
  readonly summary: string;
  readonly reason?: string | undefined;
}

export interface PhoneLocalWorkspaceEntry {
  readonly path: string;
  readonly kind: "file" | "directory";
  readonly sizeBytes?: number | undefined;
}

const WORKSPACE_DIR_NAME = "glimmer-local-workspace";
const MAX_READ_FILE_CHARS = 32_768;
const MAX_WEB_FETCH_CHARS = 16_384;
const VALID_KEY_EVENTS = new Set<string>(PHONE_CONTROL_KEY_EVENTS);
const VALID_NAVIGATION_MODES = new Set<string>(PHONE_NAVIGATION_MODES);
const VALID_NAVIGATION_PROVIDERS = new Set<string>(PHONE_NAVIGATION_PROVIDERS);
const READ_ONLY_PHONE_ACTIONS = new Set<PhoneControlActionPayload["action"]>([
  "diagnostics",
  "ui_tree",
  "screenshot",
  "list_apps",
  "reminders_list",
  "calendar_list",
  "contacts_search",
  "ocr_image",
]);

// In-memory sandbox fallback used in Node tests when expo-file-system is unavailable.
const memoryWorkspaceFiles = new Map<string, string>();
let phoneControlExecutorOverride: typeof executePhoneControlCommand | undefined;

export function sanitizeWorkspaceRelativePath(rawPath: string | undefined): string {
  const input = (rawPath ?? "").replace(/\\/g, "/").trim();
  if (!input || input === "." || input === "/") return "";
  if (input.includes("\0")) {
    throw new Error("Invalid path: contains null byte.");
  }
  const segments = input.split("/").filter((segment) => segment.length > 0 && segment !== ".");
  for (const segment of segments) {
    if (segment === "..") {
      throw new Error("Path traversal outside local workspace is not allowed.");
    }
  }
  return segments.join("/");
}

async function loadExpoFs(): Promise<typeof import("expo-file-system") | null> {
  try {
    const mod = await import("expo-file-system");
    if (mod && typeof mod.Directory === "function" && typeof mod.File === "function" && mod.Paths) {
      return mod;
    }
    return null;
  } catch {
    return null;
  }
}

export async function listPhoneLocalWorkspaceEntries(
  relativePath = "",
): Promise<ReadonlyArray<PhoneLocalWorkspaceEntry>> {
  const safePath = sanitizeWorkspaceRelativePath(relativePath);
  const expoFs = await loadExpoFs();
  if (!expoFs) {
    const prefix = safePath ? `${safePath}/` : "";
    const entries: PhoneLocalWorkspaceEntry[] = [];
    const seenDirs = new Set<string>();
    for (const [filePath, content] of memoryWorkspaceFiles.entries()) {
      if (!filePath.startsWith(prefix)) continue;
      const remainder = filePath.slice(prefix.length);
      const slashIndex = remainder.indexOf("/");
      if (slashIndex >= 0) {
        const dirName = remainder.slice(0, slashIndex);
        const dirPath = prefix + dirName;
        if (!seenDirs.has(dirPath)) {
          seenDirs.add(dirPath);
          entries.push({ path: dirPath, kind: "directory" });
        }
      } else {
        entries.push({ path: filePath, kind: "file", sizeBytes: content.length });
      }
    }
    return entries.sort((a, b) => a.path.localeCompare(b.path));
  }

  const rootDir = new expoFs.Directory(expoFs.Paths.document, WORKSPACE_DIR_NAME);
  if (!rootDir.exists) {
    rootDir.create({ intermediates: true, idempotent: true });
  }
  const targetDir = safePath ? new expoFs.Directory(rootDir, ...safePath.split("/")) : rootDir;
  if (!targetDir.exists) {
    return [];
  }
  const entries: PhoneLocalWorkspaceEntry[] = [];
  for (const item of targetDir.list()) {
    const childPath = safePath ? `${safePath}/${item.name}` : item.name;
    if (item instanceof expoFs.Directory) {
      entries.push({ path: childPath, kind: "directory" });
    } else {
      entries.push({
        path: childPath,
        kind: "file",
        sizeBytes: typeof item.size === "number" ? item.size : undefined,
      });
    }
  }
  return entries.sort((a, b) => a.path.localeCompare(b.path));
}

export async function readPhoneLocalWorkspaceFile(
  relativePath: string,
  maxChars: number = MAX_READ_FILE_CHARS,
): Promise<{ readonly path: string; readonly content: string; readonly truncated: boolean }> {
  const safePath = sanitizeWorkspaceRelativePath(relativePath);
  if (!safePath) {
    throw new Error("A relative file path is required.");
  }
  const limit = Math.max(256, Math.min(128_000, Math.floor(maxChars)));
  const expoFs = await loadExpoFs();
  let fullContent: string;
  if (!expoFs) {
    const stored = memoryWorkspaceFiles.get(safePath);
    if (stored === undefined) {
      throw new Error(`File not found: ${safePath}`);
    }
    fullContent = stored;
  } else {
    const rootDir = new expoFs.Directory(expoFs.Paths.document, WORKSPACE_DIR_NAME);
    const targetFile = new expoFs.File(rootDir, ...safePath.split("/"));
    if (!targetFile.exists) {
      throw new Error(`File not found: ${safePath}`);
    }
    fullContent = await targetFile.text();
  }
  const truncated = fullContent.length > limit;
  return {
    path: safePath,
    content: truncated ? fullContent.slice(0, limit) : fullContent,
    truncated,
  };
}

export async function writePhoneLocalWorkspaceFile(
  relativePath: string,
  content: string,
): Promise<{ readonly path: string; readonly bytesWritten: number }> {
  const safePath = sanitizeWorkspaceRelativePath(relativePath);
  if (!safePath) {
    throw new Error("A relative file path is required.");
  }
  const expoFs = await loadExpoFs();
  if (!expoFs) {
    memoryWorkspaceFiles.set(safePath, content);
    return { path: safePath, bytesWritten: new TextEncoder().encode(content).length };
  }

  const rootDir = new expoFs.Directory(expoFs.Paths.document, WORKSPACE_DIR_NAME);
  if (!rootDir.exists) {
    rootDir.create({ intermediates: true, idempotent: true });
  }
  const segments = safePath.split("/");
  if (segments.length > 1) {
    const parentDir = new expoFs.Directory(rootDir, ...segments.slice(0, -1));
    if (!parentDir.exists) {
      parentDir.create({ intermediates: true, idempotent: true });
    }
  }
  const targetFile = new expoFs.File(rootDir, ...segments);
  targetFile.create({ intermediates: true, overwrite: true });
  targetFile.write(content);
  return {
    path: safePath,
    bytesWritten: new TextEncoder().encode(content).length,
  };
}

export function stripHtmlToText(raw: string): string {
  return raw
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/giu, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/giu, " ")
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/giu, " ")
    .replace(/<\/(?:p|div|li|h[1-6]|tr|br|section|article)>/giu, "\n")
    .replace(/<br\s*\/?>/giu, "\n")
    .replace(/<[^>]+>/gu, " ")
    .replace(/&nbsp;/giu, " ")
    .replace(/&amp;/giu, "&")
    .replace(/&lt;/giu, "<")
    .replace(/&gt;/giu, ">")
    .replace(/&quot;/giu, '"')
    .replace(/&#39;/giu, "'")
    .replace(/[ \t]+\n/gu, "\n")
    .replace(/\n{3,}/gu, "\n\n")
    .replace(/[ \t]{2,}/gu, " ")
    .trim();
}

async function resolveFetch(fetchImpl?: typeof globalThis.fetch): Promise<typeof globalThis.fetch> {
  if (fetchImpl) return fetchImpl;
  try {
    const mod = await import("expo/fetch");
    if (typeof mod.fetch === "function") {
      return mod.fetch as unknown as typeof globalThis.fetch;
    }
  } catch {
    // Fallback to globalThis.fetch.
  }
  return globalThis.fetch;
}

async function runWebFetchTool(
  rawUrl: string,
  maxChars: number = MAX_WEB_FETCH_CHARS,
  signal?: AbortSignal,
  fetchImpl?: typeof globalThis.fetch,
): Promise<Record<string, unknown>> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error("Invalid URL.");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Only http:// and https:// URLs are supported.");
  }
  const send = await resolveFetch(fetchImpl);
  const response = await send(parsed.toString(), {
    method: "GET",
    headers: { Accept: "text/html,application/json,text/plain;q=0.9,*/*;q=0.8" },
    ...(signal ? { signal } : {}),
  });
  const contentType = response.headers.get("content-type") ?? "";
  const rawBody = await response.text();
  const cleaned = contentType.includes("text/html") ? stripHtmlToText(rawBody) : rawBody;
  const limit = Math.max(512, Math.min(MAX_WEB_FETCH_CHARS, Math.floor(maxChars)));
  const truncated = cleaned.length > limit;
  return {
    url: parsed.toString(),
    status: response.status,
    ok: response.ok,
    contentType,
    truncated,
    content: truncated ? cleaned.slice(0, limit) : cleaned,
  };
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function readString(obj: Record<string, unknown>, key: string): string | undefined {
  const value = obj[key];
  return typeof value === "string" ? value : undefined;
}

function readTrimmedString(obj: Record<string, unknown>, key: string): string | undefined {
  const value = readString(obj, key)?.trim();
  return value && value.length > 0 ? value : undefined;
}

function readNumber(obj: Record<string, unknown>, key: string): number | undefined {
  const value = obj[key];
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function readPositiveInt(obj: Record<string, unknown>, key: string): number | undefined {
  const value = readNumber(obj, key);
  if (value === undefined) return undefined;
  const rounded = Math.floor(value);
  return rounded > 0 ? rounded : undefined;
}

function readBoolean(obj: Record<string, unknown>, key: string): boolean | undefined {
  const value = obj[key];
  return typeof value === "boolean" ? value : undefined;
}

async function resolveWorkspaceFileUriForOcr(rawPath: string): Promise<string> {
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed.startsWith("/") || trimmed.startsWith("file://")) {
    return trimmed;
  }
  const safePath = sanitizeWorkspaceRelativePath(trimmed);
  if (!safePath) return trimmed;
  const expoFs = await loadExpoFs();
  if (!expoFs) return safePath;
  const rootDir = new expoFs.Directory(expoFs.Paths.document, WORKSPACE_DIR_NAME);
  return new expoFs.File(rootDir, ...safePath.split("/")).uri;
}

function toPhoneControlPayload(
  toolName: string,
  args: Record<string, unknown>,
): PhoneControlActionPayload | null {
  switch (toolName) {
    case "phone_diagnostics":
      return { action: "diagnostics" };
    case "phone_ui_tree":
      return {
        action: "ui_tree",
        ...(readPositiveInt(args, "maxDepth") !== undefined
          ? { maxDepth: readPositiveInt(args, "maxDepth") }
          : {}),
        ...(readPositiveInt(args, "maxNodes") !== undefined
          ? { maxNodes: readPositiveInt(args, "maxNodes") }
          : {}),
        ...(readBoolean(args, "includeInvisible") !== undefined
          ? { includeInvisible: readBoolean(args, "includeInvisible") }
          : {}),
      };
    case "phone_tap": {
      const x = readNumber(args, "x");
      const y = readNumber(args, "y");
      if (x === undefined || y === undefined) {
        throw new Error("phone_tap requires numeric x and y coordinates.");
      }
      return {
        action: "tap",
        x,
        y,
        ...(readPositiveInt(args, "durationMs") !== undefined
          ? { durationMs: readPositiveInt(args, "durationMs") }
          : {}),
        ...(readString(args, "label") !== undefined ? { label: readString(args, "label") } : {}),
      };
    }
    case "phone_swipe": {
      const x1 = readNumber(args, "x1");
      const y1 = readNumber(args, "y1");
      const x2 = readNumber(args, "x2");
      const y2 = readNumber(args, "y2");
      if (x1 === undefined || y1 === undefined || x2 === undefined || y2 === undefined) {
        throw new Error("phone_swipe requires numeric x1, y1, x2, y2 coordinates.");
      }
      return {
        action: "swipe",
        x1,
        y1,
        x2,
        y2,
        ...(readPositiveInt(args, "durationMs") !== undefined
          ? { durationMs: readPositiveInt(args, "durationMs") }
          : {}),
        ...(readString(args, "label") !== undefined ? { label: readString(args, "label") } : {}),
      };
    }
    case "phone_type": {
      const text = readString(args, "text");
      if (text === undefined) {
        throw new Error("phone_type requires a text string.");
      }
      return {
        action: "type",
        text,
        ...(readString(args, "nodeId") !== undefined ? { nodeId: readString(args, "nodeId") } : {}),
        ...(readBoolean(args, "clearExisting") !== undefined
          ? { clearExisting: readBoolean(args, "clearExisting") }
          : {}),
        ...(readBoolean(args, "submit") !== undefined
          ? { submit: readBoolean(args, "submit") }
          : {}),
      };
    }
    case "phone_keyevent": {
      const key = readString(args, "key");
      if (!key || !VALID_KEY_EVENTS.has(key)) {
        throw new Error(
          `Invalid keyevent. Expected one of: ${PHONE_CONTROL_KEY_EVENTS.join(", ")}`,
        );
      }
      return { action: "keyevent", key: key as PhoneControlKeyEvent };
    }
    case "phone_open_app": {
      const target = readString(args, "target")?.trim();
      if (!target) {
        throw new Error("phone_open_app requires a non-empty target.");
      }
      return { action: "open_app", target };
    }
    case "phone_list_apps":
      return {
        action: "list_apps",
        ...(readString(args, "query") !== undefined ? { query: readString(args, "query") } : {}),
        ...(readPositiveInt(args, "limit") !== undefined
          ? { limit: readPositiveInt(args, "limit") }
          : {}),
      };
    case "phone_screenshot":
      return {
        action: "screenshot",
        ...(readPositiveInt(args, "maxWidth") !== undefined
          ? { maxWidth: readPositiveInt(args, "maxWidth") }
          : {}),
        ...(readPositiveInt(args, "quality") !== undefined
          ? { quality: readPositiveInt(args, "quality") }
          : {}),
      };
    case "phone_reminders_list": {
      const includeCompleted = readBoolean(args, "includeCompleted");
      const listName = readTrimmedString(args, "listName");
      const limit = readPositiveInt(args, "limit");
      return {
        action: "reminders_list",
        ...(includeCompleted !== undefined ? { includeCompleted } : {}),
        ...(listName !== undefined ? { listName } : {}),
        ...(limit !== undefined ? { limit } : {}),
      };
    }
    case "phone_reminders_create": {
      const title = readTrimmedString(args, "title");
      if (!title) {
        throw new Error("phone_reminders_create requires a non-empty title.");
      }
      const notes = readString(args, "notes");
      const dueIso = readTrimmedString(args, "dueIso");
      const listName = readTrimmedString(args, "listName");
      let priority: number | undefined;
      if (args.priority !== undefined) {
        const parsedPriority = readNumber(args, "priority");
        if (parsedPriority === undefined || !Number.isInteger(parsedPriority)) {
          throw new Error("phone_reminders_create priority must be an integer.");
        }
        priority = parsedPriority;
      }
      return {
        action: "reminders_create",
        title,
        ...(notes !== undefined ? { notes } : {}),
        ...(dueIso !== undefined ? { dueIso } : {}),
        ...(listName !== undefined ? { listName } : {}),
        ...(priority !== undefined ? { priority } : {}),
      };
    }
    case "phone_reminders_complete": {
      const reminderId = readTrimmedString(args, "reminderId");
      const title = readTrimmedString(args, "title");
      if (!reminderId && !title) {
        throw new Error("phone_reminders_complete requires reminderId or title.");
      }
      return {
        action: "reminders_complete",
        ...(reminderId !== undefined ? { reminderId } : {}),
        ...(title !== undefined ? { title } : {}),
      };
    }
    case "phone_calendar_list": {
      const startIso = readTrimmedString(args, "startIso");
      const endIso = readTrimmedString(args, "endIso");
      const limit = readPositiveInt(args, "limit");
      return {
        action: "calendar_list",
        ...(startIso !== undefined ? { startIso } : {}),
        ...(endIso !== undefined ? { endIso } : {}),
        ...(limit !== undefined ? { limit } : {}),
      };
    }
    case "phone_calendar_create": {
      const title = readTrimmedString(args, "title");
      const startIso = readTrimmedString(args, "startIso");
      if (!title || !startIso) {
        throw new Error("phone_calendar_create requires non-empty title and startIso.");
      }
      const endIso = readTrimmedString(args, "endIso");
      const location = readString(args, "location");
      const notes = readString(args, "notes");
      return {
        action: "calendar_create",
        title,
        startIso,
        ...(endIso !== undefined ? { endIso } : {}),
        ...(location !== undefined ? { location } : {}),
        ...(notes !== undefined ? { notes } : {}),
      };
    }
    case "phone_contacts_search": {
      const query = readTrimmedString(args, "query");
      if (!query) {
        throw new Error("phone_contacts_search requires a non-empty query.");
      }
      const limit = readPositiveInt(args, "limit");
      return {
        action: "contacts_search",
        query,
        ...(limit !== undefined ? { limit } : {}),
      };
    }
    case "phone_sms_draft": {
      const rawRecipients = args.recipients;
      if (
        !Array.isArray(rawRecipients) ||
        !rawRecipients.every((entry) => typeof entry === "string")
      ) {
        throw new Error("phone_sms_draft requires recipients as an array of strings.");
      }
      const recipients = rawRecipients
        .map((entry) => entry.trim())
        .filter((entry) => entry.length > 0);
      const body = readString(args, "body");
      if (body === undefined) {
        throw new Error("phone_sms_draft requires a body string.");
      }
      return {
        action: "sms_draft",
        recipients,
        body,
      };
    }
    case "phone_open_navigation": {
      const destination = readTrimmedString(args, "destination");
      if (!destination) {
        throw new Error("phone_open_navigation requires a non-empty destination.");
      }
      let mode: "driving" | "walking" | "transit" | undefined;
      if (args.mode !== undefined) {
        const parsedMode = readTrimmedString(args, "mode");
        if (!parsedMode || !VALID_NAVIGATION_MODES.has(parsedMode)) {
          throw new Error("phone_open_navigation mode must be one of: driving, walking, transit.");
        }
        mode = parsedMode as "driving" | "walking" | "transit";
      }
      let provider: "apple" | "amap" | "auto" | undefined;
      if (args.provider !== undefined) {
        const parsedProvider = readTrimmedString(args, "provider");
        if (!parsedProvider || !VALID_NAVIGATION_PROVIDERS.has(parsedProvider)) {
          throw new Error("phone_open_navigation provider must be one of: apple, amap, auto.");
        }
        provider = parsedProvider as "apple" | "amap" | "auto";
      }
      return {
        action: "open_navigation",
        destination,
        ...(mode !== undefined ? { mode } : {}),
        ...(provider !== undefined ? { provider } : {}),
      };
    }
    case "phone_ocr_image": {
      const base64 = readTrimmedString(args, "base64");
      const filePath = readTrimmedString(args, "filePath");
      return {
        action: "ocr_image",
        ...(base64 !== undefined ? { base64 } : {}),
        ...(filePath !== undefined ? { filePath } : {}),
      };
    }
    case "phone_ios_shortcut": {
      const name = readString(args, "name")?.trim();
      if (!name) {
        throw new Error("phone_ios_shortcut requires a non-empty shortcut name.");
      }
      return {
        action: "ios_shortcut",
        name,
        ...(readString(args, "inputText") !== undefined
          ? { inputText: readString(args, "inputText") }
          : {}),
        ...(readBoolean(args, "waitForCallback") !== undefined
          ? { waitForCallback: readBoolean(args, "waitForCallback") }
          : {}),
      };
    }
    default:
      return null;
  }
}

function formatApprovalDeniedResult(decision: Exclude<PhoneControlApprovalDecision, "approved">): {
  readonly ok: false;
  readonly result: Record<string, unknown>;
} {
  const errorCode =
    decision === "emergency_stopped"
      ? "EMERGENCY_STOPPED"
      : decision === "remote_disabled"
        ? "REMOTE_DISABLED"
        : decision === "cancelled"
          ? "CANCELLED"
          : decision === "timeout"
            ? "TIMEOUT"
            : "USER_DENIED";
  const errorMessage =
    decision === "emergency_stopped"
      ? m(msg("Phone control is paused by Emergency Stop."))
      : decision === "remote_disabled"
        ? m(msg("Remote PC phone control was disabled."))
        : decision === "cancelled"
          ? m(msg("Phone control request was cancelled."))
          : decision === "timeout"
            ? m(msg("Phone control approval timed out."))
            : m(msg("User denied this action."));
  return {
    ok: false,
    result: {
      ok: false,
      errorCode,
      error: errorMessage,
      errorMessage,
      approvalStatus: "denied",
    },
  };
}

async function resolveToolApproval(input: {
  readonly toolName: string;
  readonly args: Record<string, unknown>;
  readonly summary: string;
  readonly payload: PhoneControlActionPayload;
  readonly risk: "interactive" | "sensitive";
  readonly callerLabel: string;
  readonly reason?: string | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly confirmToolExecution?:
    | ((request: PhoneLocalToolApprovalRequest) => Promise<boolean | PhoneControlApprovalDecision>)
    | undefined;
}): Promise<PhoneControlApprovalDecision> {
  if (input.confirmToolExecution) {
    const decision = await input.confirmToolExecution({
      toolName: input.toolName,
      args: input.args,
      summary: input.summary,
      reason: input.reason,
    });
    if (typeof decision === "boolean") {
      return decision ? "approved" : "denied";
    }
    return decision;
  }
  return requestPhoneControlApproval({
    source: "local",
    callerLabel: input.callerLabel,
    payload: input.payload,
    risk: input.risk,
    reason: input.reason,
    signal: input.signal,
    timeoutMs: 45_000,
  });
}

export async function executePhoneLocalTool(
  name: string,
  rawArgs: unknown,
  options?: {
    readonly taskId?: string | undefined;
    readonly signal?: AbortSignal | undefined;
    readonly fetchImpl?: typeof globalThis.fetch | undefined;
    readonly runtimeMode?: RuntimeMode | undefined;
    readonly interactionMode?: ProviderInteractionMode | undefined;
    readonly confirmToolExecution?:
      | ((
          request: PhoneLocalToolApprovalRequest,
        ) => Promise<boolean | PhoneControlApprovalDecision>)
      | undefined;
  },
): Promise<{ readonly ok: boolean; readonly result: unknown }> {
  const args = asRecord(rawArgs);
  const callerLabel = m(msg("On-Device Agent"));
  try {
    switch (name) {
      case "local_list_files": {
        const entries = await listPhoneLocalWorkspaceEntries(readString(args, "path"));
        return { ok: true, result: { entries } };
      }
      case "local_read_file": {
        const path = readString(args, "path");
        if (!path) throw new Error("local_read_file requires a path.");
        const file = await readPhoneLocalWorkspaceFile(path, readPositiveInt(args, "maxChars"));
        return { ok: true, result: file };
      }
      case "local_write_file": {
        const path = readString(args, "path");
        const content = readString(args, "content");
        if (!path || content === undefined) {
          throw new Error("local_write_file requires path and content.");
        }
        const safePath = sanitizeWorkspaceRelativePath(path);
        if (!safePath) {
          throw new Error("A relative file path is required.");
        }
        if (options?.interactionMode === "plan") {
          const message = m(msg("Workspace write tools are disabled in plan mode."));
          return {
            ok: false,
            result: {
              ok: false,
              errorCode: "PLAN_MODE_READ_ONLY",
              error: message,
              errorMessage: message,
              approvalStatus: "denied",
            },
          };
        }
        if (options?.runtimeMode === "approval-required") {
          const writeSummary = m(msg("Write local workspace file: {path}", { path: safePath }));
          const decision = await resolveToolApproval({
            toolName: name,
            args,
            summary: writeSummary,
            payload: { action: "type", text: safePath },
            risk: "sensitive",
            callerLabel,
            reason: readString(args, "reason") ?? writeSummary,
            signal: options.signal,
            confirmToolExecution: options.confirmToolExecution,
          });
          if (decision !== "approved") {
            return formatApprovalDeniedResult(decision);
          }
        }
        const saved = await writePhoneLocalWorkspaceFile(safePath, content);
        return { ok: true, result: saved };
      }
      case "local_web_fetch": {
        const url = readString(args, "url");
        if (!url) throw new Error("local_web_fetch requires a url.");
        const fetched = await runWebFetchTool(
          url,
          readPositiveInt(args, "maxChars"),
          options?.signal,
          options?.fetchImpl,
        );
        return { ok: true, result: fetched };
      }
      default: {
        const payload = toPhoneControlPayload(name, args);
        if (!payload) {
          return { ok: false, result: { error: m(msg("Unknown tool: {name}", { name })) } };
        }
        const reason = readString(args, "reason");
        const isReadOnlyAction = READ_ONLY_PHONE_ACTIONS.has(payload.action);
        if (!isReadOnlyAction) {
          if (options?.interactionMode === "plan") {
            const message = m(msg("Phone control write actions are disabled in plan mode."));
            return {
              ok: false,
              result: {
                ok: false,
                errorCode: "PLAN_MODE_READ_ONLY",
                error: message,
                errorMessage: message,
                approvalStatus: "denied",
              },
            };
          }
          const classifiedRisk = classifyPhoneControlRisk(payload, { callerLabel, reason });
          const writeRisk: "interactive" | "sensitive" =
            classifiedRisk === "sensitive" ? "sensitive" : "interactive";
          const requiresRuntimeApproval =
            options?.runtimeMode === "approval-required" ||
            options?.runtimeMode === "auto-accept-edits";
          if (requiresRuntimeApproval) {
            const settings = getPhoneControlSettings();
            if (settings.emergencyStopped) {
              return formatApprovalDeniedResult("emergency_stopped");
            }
            const executorWillAlwaysPrompt =
              settings.guardMode === "always" ||
              (settings.guardMode === "sensitive" && writeRisk === "sensitive");
            if (options?.confirmToolExecution || !executorWillAlwaysPrompt) {
              const decision = await resolveToolApproval({
                toolName: name,
                args,
                summary: name,
                payload,
                risk: writeRisk,
                callerLabel,
                reason,
                signal: options?.signal,
                confirmToolExecution: options?.confirmToolExecution,
              });
              if (decision !== "approved") {
                return formatApprovalDeniedResult(decision);
              }
            }
          }
        }
        const resolvedPayload: PhoneControlActionPayload =
          payload.action === "ocr_image" && payload.filePath !== undefined
            ? {
                ...payload,
                filePath: await resolveWorkspaceFileUriForOcr(payload.filePath),
              }
            : payload;
        const runCommand = phoneControlExecutorOverride ?? executePhoneControlCommand;
        const response = await runCommand({
          source: "local",
          taskId: options?.taskId,
          payload: resolvedPayload,
          callerLabel,
          reason,
          signal: options?.signal,
        });
        return { ok: response.ok, result: response };
      }
    }
  } catch (error) {
    return {
      ok: false,
      result: { error: error instanceof Error ? error.message : String(error) },
    };
  }
}

export function __setPhoneControlExecutorOverrideForTests(
  override: typeof executePhoneControlCommand | undefined,
): void {
  phoneControlExecutorOverride = override;
}

export function __resetPhoneLocalWorkspaceForTests(): void {
  memoryWorkspaceFiles.clear();
  phoneControlExecutorOverride = undefined;
}
