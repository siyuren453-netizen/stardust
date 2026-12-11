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
export const MAX_WEB_FETCH_BYTES = 256 * 1024;
export const WEB_FETCH_TIMEOUT_MS = 15_000;
const MAX_WEB_FETCH_REDIRECTS = 5;
const REDIRECT_STATUS_CODES = new Set([301, 302, 303, 307, 308]);
const BLOCKED_BINARY_MIME_PREFIXES = ["image/", "audio/", "video/", "font/"];
const BLOCKED_BINARY_MIME_EXACT = new Set([
  "application/octet-stream",
  "application/pdf",
  "application/zip",
  "application/x-zip-compressed",
  "application/gzip",
  "application/x-gzip",
  "application/x-tar",
  "application/x-bzip",
  "application/x-bzip2",
  "application/x-xz",
  "application/zstd",
  "application/x-7z-compressed",
  "application/vnd.rar",
  "application/x-rar-compressed",
  "application/wasm",
  "application/java-archive",
  "application/vnd.android.package-archive",
  "application/x-msdownload",
  "application/x-executable",
  "application/x-mach-binary",
  "application/x-sharedlib",
  "application/x-apple-diskimage",
  "application/x-deb",
  "application/x-rpm",
  "application/msword",
  "application/vnd.ms-excel",
  "application/vnd.ms-powerpoint",
  "application/protobuf",
  "application/x-protobuf",
  "application/grpc",
  "application/msgpack",
  "application/cbor",
]);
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

function parseIpv4Part(token: string): number | null {
  if (/^0x[0-9a-f]+$/iu.test(token)) {
    const parsed = Number.parseInt(token.slice(2), 16);
    return Number.isSafeInteger(parsed) && parsed >= 0 && parsed <= 0xffffffff ? parsed : null;
  }
  if (/^0[0-7]+$/u.test(token)) {
    const parsed = Number.parseInt(token.slice(1), 8);
    return Number.isSafeInteger(parsed) && parsed >= 0 && parsed <= 0xffffffff ? parsed : null;
  }
  if (/^\d+$/u.test(token)) {
    const parsed = Number.parseInt(token, 10);
    return Number.isSafeInteger(parsed) && parsed >= 0 && parsed <= 0xffffffff ? parsed : null;
  }
  return null;
}

function parseIpv4Octets(host: string): readonly [number, number, number, number] | null {
  const parts = host.split(".");
  if (parts.length < 1 || parts.length > 4) return null;
  const nums: number[] = [];
  for (const part of parts) {
    if (part.length === 0) return null;
    const parsed = parseIpv4Part(part);
    if (parsed === null) return null;
    nums.push(parsed);
  }
  for (let index = 0; index < nums.length - 1; index += 1) {
    if (nums[index]! > 255) return null;
  }
  const last = nums[nums.length - 1]!;
  const maxLast = 256 ** (5 - nums.length) - 1;
  if (last > maxLast) return null;

  let ipv4Int = last;
  for (let index = 0; index < nums.length - 1; index += 1) {
    ipv4Int += nums[index]! * 256 ** (3 - index);
  }
  return [(ipv4Int >>> 24) & 0xff, (ipv4Int >>> 16) & 0xff, (ipv4Int >>> 8) & 0xff, ipv4Int & 0xff];
}

function isBlockedIpv4Octets(octets: readonly [number, number, number, number]): boolean {
  const [a, b] = octets;
  if (a === 0) return true; // 0.0.0.0/8 (includes 0.0.0.0)
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 127) return true; // 127.0.0.0/8
  if (a === 169 && b === 254) return true; // 169.254.0.0/16
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10
  return false;
}

function parseIpv6Hextets(rawHost: string): ReadonlyArray<number> | null {
  if (!rawHost.includes(":")) return null;
  // Strip optional zone ID (e.g. %25en0 or %eth0).
  const host = rawHost.split("%")[0] ?? "";
  const doubleColonParts = host.split("::");
  if (doubleColonParts.length > 2) return null;

  const parseSegmentGroup = (group: string): number[] | null => {
    if (group.length === 0) return [];
    const tokens = group.split(":");
    const values: number[] = [];
    for (let index = 0; index < tokens.length; index += 1) {
      const token = tokens[index]!;
      if (index === tokens.length - 1 && token.includes(".")) {
        const ipv4 = parseIpv4Octets(token);
        if (!ipv4) return null;
        values.push((ipv4[0] << 8) | ipv4[1], (ipv4[2] << 8) | ipv4[3]);
      } else {
        if (!/^[0-9a-f]{1,4}$/iu.test(token)) return null;
        values.push(Number.parseInt(token, 16));
      }
    }
    return values;
  };

  if (doubleColonParts.length === 1) {
    const hextets = parseSegmentGroup(doubleColonParts[0]!);
    return hextets && hextets.length === 8 ? hextets : null;
  }

  const left = parseSegmentGroup(doubleColonParts[0]!);
  const right = parseSegmentGroup(doubleColonParts[1]!);
  if (!left || !right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;
  return [...left, ...Array.from<number>({ length: missing }).fill(0), ...right];
}

function isBlockedIpv6Hextets(hextets: ReadonlyArray<number>): boolean {
  const allZero = hextets.every((value) => value === 0);
  if (allZero) return true; // ::
  const isLoopback = hextets.slice(0, 7).every((value) => value === 0) && hextets[7] === 1;
  if (isLoopback) return true; // ::1
  const first = hextets[0]!;
  if ((first & 0xfe00) === 0xfc00) return true; // fc00::/7
  if ((first & 0xffc0) === 0xfe80) return true; // fe80::/10

  // IPv4-mapped IPv6 (::ffff:a.b.c.d) or IPv4-compatible / NAT64 well-known prefix (64:ff9b::/96)
  const isIpv4Mapped = hextets.slice(0, 5).every((value) => value === 0) && hextets[5] === 0xffff;
  const isNat64 =
    hextets[0] === 0x0064 &&
    hextets[1] === 0xff9b &&
    hextets.slice(2, 6).every((value) => value === 0);
  if (isIpv4Mapped || isNat64) {
    const high = hextets[6]!;
    const low = hextets[7]!;
    return isBlockedIpv4Octets([(high >> 8) & 0xff, high & 0xff, (low >> 8) & 0xff, low & 0xff]);
  }
  return false;
}

export function isPrivateOrLoopbackHost(rawHostname: string): boolean {
  const unbracketed =
    rawHostname.startsWith("[") && rawHostname.endsWith("]")
      ? rawHostname.slice(1, -1)
      : rawHostname;
  const normalized = unbracketed.trim().replace(/\.+$/u, "").toLowerCase();
  if (!normalized) return true;
  if (normalized === "localhost" || normalized.endsWith(".localhost")) {
    return true;
  }
  const ipv4 = parseIpv4Octets(normalized);
  if (ipv4) {
    return isBlockedIpv4Octets(ipv4);
  }
  const ipv6 = parseIpv6Hextets(normalized);
  if (ipv6) {
    return isBlockedIpv6Hextets(ipv6);
  }
  return false;
}

function assertAllowedWebFetchUrl(url: URL): void {
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("Only http:// and https:// URLs are supported.");
  }
  if (isPrivateOrLoopbackHost(url.hostname)) {
    throw new Error(
      `Fetching private or loopback address is blocked for security: ${url.hostname}`,
    );
  }
}

function isBlockedBinaryContentType(contentType: string): boolean {
  const mediaType = contentType.split(";")[0]?.trim().toLowerCase() ?? "";
  if (!mediaType) return false;
  if (BLOCKED_BINARY_MIME_PREFIXES.some((prefix) => mediaType.startsWith(prefix))) {
    return true;
  }
  if (BLOCKED_BINARY_MIME_EXACT.has(mediaType)) {
    return true;
  }
  if (mediaType.startsWith("application/vnd.openxmlformats-officedocument.")) {
    return true;
  }
  return false;
}

function createRequestTimeoutScope(
  timeoutMs: number,
  externalSignal?: AbortSignal,
): {
  readonly signal: AbortSignal;
  readonly didTimeout: () => boolean;
  readonly cleanup: () => void;
} {
  const controller = new AbortController();
  let timedOut = false;
  const onExternalAbort = () => {
    controller.abort(externalSignal?.reason);
  };
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new Error(`Web fetch timed out after ${timeoutMs}ms.`));
  }, timeoutMs);
  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      externalSignal?.removeEventListener("abort", onExternalAbort);
    },
  };
}

async function readResponseTextWithByteLimit(
  response: Response,
  maxBytes: number,
  signal: AbortSignal,
): Promise<{ readonly text: string; readonly byteTruncated: boolean; readonly bytesRead: number }> {
  const contentLengthRaw = response.headers.get("content-length");
  const declaredLength =
    contentLengthRaw && /^\d+$/u.test(contentLengthRaw.trim())
      ? Number.parseInt(contentLengthRaw.trim(), 10)
      : null;

  if (!response.body || typeof response.body.getReader !== "function") {
    if (typeof response.arrayBuffer === "function") {
      const buffer = await response.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      const byteTruncated = bytes.byteLength > maxBytes;
      const sliced = byteTruncated ? bytes.subarray(0, maxBytes) : bytes;
      return {
        text: new TextDecoder("utf-8", { fatal: false }).decode(sliced),
        byteTruncated,
        bytesRead: sliced.byteLength,
      };
    }
    const raw = await response.text();
    const encoded = new TextEncoder().encode(raw);
    const byteTruncated = encoded.byteLength > maxBytes;
    const sliced = byteTruncated ? encoded.subarray(0, maxBytes) : encoded;
    return {
      text: new TextDecoder("utf-8", { fatal: false }).decode(sliced),
      byteTruncated,
      bytesRead: sliced.byteLength,
    };
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: false });
  const cancelReader = () => {
    void reader.cancel().catch(() => undefined);
  };
  if (signal.aborted) {
    cancelReader();
    reader.releaseLock();
    throw signal.reason instanceof Error ? signal.reason : new Error("Web fetch aborted.");
  }
  signal.addEventListener("abort", cancelReader, { once: true });

  let bytesRead = 0;
  let byteTruncated = false;
  let text = "";

  try {
    for (;;) {
      if (signal.aborted) {
        throw signal.reason instanceof Error ? signal.reason : new Error("Web fetch aborted.");
      }
      const { value, done } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;

      const remaining = maxBytes - bytesRead;
      if (value.byteLength > remaining) {
        text += decoder.decode(value.subarray(0, remaining), { stream: true });
        bytesRead += remaining;
        byteTruncated = true;
        await reader.cancel().catch(() => undefined);
        break;
      }

      text += decoder.decode(value, { stream: true });
      bytesRead += value.byteLength;
      if (bytesRead >= maxBytes) {
        byteTruncated = declaredLength === null || declaredLength > maxBytes;
        await reader.cancel().catch(() => undefined);
        break;
      }
    }
    if (signal.aborted) {
      throw signal.reason instanceof Error ? signal.reason : new Error("Web fetch aborted.");
    }
    text += decoder.decode();
    return { text, byteTruncated, bytesRead };
  } finally {
    signal.removeEventListener("abort", cancelReader);
    try {
      reader.releaseLock();
    } catch {
      // Ignore if lock was already released.
    }
  }
}

async function runWebFetchTool(
  rawUrl: string,
  maxChars: number = MAX_WEB_FETCH_CHARS,
  signal?: AbortSignal,
  fetchImpl?: typeof globalThis.fetch,
  timeoutMs: number = WEB_FETCH_TIMEOUT_MS,
): Promise<Record<string, unknown>> {
  let currentUrl: URL;
  try {
    currentUrl = new URL(rawUrl.trim());
  } catch {
    throw new Error("Invalid URL.");
  }
  assertAllowedWebFetchUrl(currentUrl);
  if (signal?.aborted) {
    throw new Error("Web fetch aborted.");
  }

  const send = await resolveFetch(fetchImpl);
  const effectiveTimeoutMs = Math.max(10, Math.floor(timeoutMs));

  let response: Response | null = null;
  let activeScope: ReturnType<typeof createRequestTimeoutScope> | null = null;

  try {
    for (let redirectCount = 0; redirectCount <= MAX_WEB_FETCH_REDIRECTS; redirectCount += 1) {
      assertAllowedWebFetchUrl(currentUrl);
      activeScope?.cleanup();
      activeScope = createRequestTimeoutScope(effectiveTimeoutMs, signal);

      try {
        response = await send(currentUrl.toString(), {
          method: "GET",
          headers: { Accept: "text/html,application/json,text/plain;q=0.9,*/*;q=0.8" },
          redirect: "manual",
          signal: activeScope.signal,
        });
      } catch (error) {
        if (activeScope.didTimeout()) {
          throw new Error(`Web fetch timed out after ${effectiveTimeoutMs}ms.`, { cause: error });
        }
        throw error;
      }

      if (REDIRECT_STATUS_CODES.has(response.status)) {
        const location = response.headers.get("location");
        if (location) {
          await response.body?.cancel().catch(() => undefined);
          if (redirectCount >= MAX_WEB_FETCH_REDIRECTS) {
            throw new Error("Too many redirects while fetching URL.");
          }
          let nextUrl: URL;
          try {
            nextUrl = new URL(location, currentUrl);
          } catch {
            throw new Error("Invalid redirect URL.");
          }
          assertAllowedWebFetchUrl(nextUrl);
          currentUrl = nextUrl;
          response = null;
          continue;
        }
      }

      // Defense in depth when an underlying fetch follows redirects despite redirect: "manual".
      if (response.url && response.url.trim().length > 0) {
        let finalUrl: URL;
        try {
          finalUrl = new URL(response.url);
        } catch {
          await response.body?.cancel().catch(() => undefined);
          throw new Error("Invalid final response URL.");
        }
        try {
          assertAllowedWebFetchUrl(finalUrl);
        } catch (error) {
          await response.body?.cancel().catch(() => undefined);
          throw error;
        }
        currentUrl = finalUrl;
      }
      break;
    }

    if (!response || !activeScope) {
      throw new Error("Web fetch did not receive a response.");
    }

    const contentType = response.headers.get("content-type") ?? "";
    if (isBlockedBinaryContentType(contentType)) {
      await response.body?.cancel().catch(() => undefined);
      const mediaType = contentType.split(";")[0]?.trim() || contentType;
      throw new Error(`Unsupported binary content-type: ${mediaType}`);
    }

    let bodyResult: {
      readonly text: string;
      readonly byteTruncated: boolean;
      readonly bytesRead: number;
    };
    try {
      bodyResult = await readResponseTextWithByteLimit(
        response,
        MAX_WEB_FETCH_BYTES,
        activeScope.signal,
      );
    } catch (error) {
      if (activeScope.didTimeout()) {
        throw new Error(`Web fetch timed out after ${effectiveTimeoutMs}ms.`, { cause: error });
      }
      throw error;
    }

    const cleaned = contentType.toLowerCase().includes("text/html")
      ? stripHtmlToText(bodyResult.text)
      : bodyResult.text;
    const limit = Math.max(512, Math.min(MAX_WEB_FETCH_CHARS, Math.floor(maxChars)));
    const charTruncated = cleaned.length > limit;
    const truncated = bodyResult.byteTruncated || charTruncated;
    return {
      url: currentUrl.toString(),
      status: response.status,
      ok: response.ok,
      contentType,
      truncated,
      content: charTruncated ? cleaned.slice(0, limit) : cleaned,
    };
  } finally {
    activeScope?.cleanup();
  }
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
    readonly webFetchTimeoutMs?: number | undefined;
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
          options?.webFetchTimeoutMs,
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
