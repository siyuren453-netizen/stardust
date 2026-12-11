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

export async function runWebFetchTool(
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
