import { msg } from "gt-react-native";

import { m } from "../i18n/messages";
import { buildCustomApiUrl, fetchCustomApi, type CustomServerConnection } from "./customHttp";

export const BARK_PUSH_CONFIG_PATH = "/api/custom/bark-push/config";
export const BARK_PUSH_TEST_PATH = "/api/custom/bark-push/test";

export interface BarkPushConfig {
  readonly enabled: boolean;
  readonly configured: boolean;
  readonly serverUrl: string;
  readonly maskedUrl: string;
  readonly updatedAt?: string | undefined;
}

export type BarkUrlValidationResult =
  | { readonly ok: true; readonly normalizedUrl: string; readonly isEmpty: boolean }
  | { readonly ok: false; readonly error: string };

export type BarkPushConfigFetchResult =
  | { readonly ok: true; readonly config: BarkPushConfig }
  | { readonly ok: false; readonly error: string };

export type BarkPushSaveResult =
  | { readonly ok: true; readonly config: BarkPushConfig }
  | { readonly ok: false; readonly error: string };

export interface BarkPushTestResult {
  readonly ok: boolean;
  readonly statusCode: number | null;
  readonly error?: string | undefined;
}

/**
 * Validates and normalizes a Bark push endpoint URL (e.g. `https://api.day.app/<deviceKey>`).
 * Mirrors `validateBarkServerUrl` in `apps/server/src/custom/barkPushService.ts`.
 */
export function normalizeAndValidateBarkUrl(input: string): BarkUrlValidationResult {
  const trimmed = input.trim();
  if (trimmed.length === 0) {
    return { ok: true, normalizedUrl: "", isEmpty: true };
  }

  if (/\s/u.test(trimmed)) {
    return { ok: false, error: m(msg("Bark push URL cannot contain spaces.")) };
  }

  const withoutTrailingSlash = trimmed.replace(/\/+$/u, "");
  let parsed: URL;
  try {
    parsed = new URL(withoutTrailingSlash);
  } catch {
    return {
      ok: false,
      error: m(msg("Invalid Bark push URL. Paste a full http(s) link.")),
    };
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { ok: false, error: m(msg("Bark push URL must use http or https.")) };
  }

  if (parsed.username.length > 0 || parsed.password.length > 0) {
    return { ok: false, error: m(msg("Bark push URL cannot contain embedded credentials.")) };
  }

  if (!parsed.hostname) {
    return { ok: false, error: m(msg("Bark push URL is missing a hostname.")) };
  }

  const normalizedPath = parsed.pathname.replace(/\/+$/u, "");
  if (normalizedPath.length === 0) {
    return {
      ok: false,
      error: m(
        msg(
          "Bark push URL must include your device key (for example, https://api.day.app/your-key).",
        ),
      ),
    };
  }

  const normalizedUrl = parsed.toString().replace(/\/+$/u, "");
  return { ok: true, normalizedUrl, isEmpty: false };
}

export function maskBarkServerUrl(url: string): string {
  const validation = normalizeAndValidateBarkUrl(url);
  if (!validation.ok || validation.isEmpty) return "";
  try {
    const parsed = new URL(validation.normalizedUrl);
    const segments = parsed.pathname.split("/").filter(Boolean);
    const maskedSegments = segments.map((segment, index) => {
      if (index !== segments.length - 1 || segment.length <= 6) {
        return segment.length > 4 ? `${segment.slice(0, 2)}****` : segment;
      }
      return `${segment.slice(0, 3)}****${segment.slice(-3)}`;
    });
    return `${parsed.origin}/${maskedSegments.join("/")}`;
  } catch {
    return validation.normalizedUrl;
  }
}

export async function fetchBarkPushConfig(input: {
  readonly connection: CustomServerConnection | null | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<BarkPushConfigFetchResult> {
  if (
    !input.connection ||
    !buildCustomApiUrl(input.connection.httpBaseUrl, BARK_PUSH_CONFIG_PATH)
  ) {
    return { ok: false, error: m(msg("No environment is connected.")) };
  }

  try {
    const response = await fetchCustomApi({
      connection: input.connection,
      pathname: BARK_PUSH_CONFIG_PATH,
      method: "GET",
      fetchImpl: input.fetchImpl,
      signal: input.signal,
    });
    const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (!response.ok || !payload || payload.ok !== true) {
      const error =
        payload && typeof payload.error === "string" && payload.error.trim().length > 0
          ? payload.error
          : payload && typeof payload.message === "string" && payload.message.trim().length > 0
            ? payload.message
            : m(msg("Failed to load Bark push settings (HTTP {status})."), {
                status: response.status,
              });
      return { ok: false, error };
    }

    const serverUrl = typeof payload.serverUrl === "string" ? payload.serverUrl : "";
    const maskedUrl =
      typeof payload.maskedUrl === "string" && payload.maskedUrl.length > 0
        ? payload.maskedUrl
        : maskBarkServerUrl(serverUrl);
    return {
      ok: true,
      config: {
        enabled: payload.enabled === true,
        configured: payload.configured === true || serverUrl.length > 0,
        serverUrl,
        maskedUrl,
        ...(typeof payload.updatedAt === "string" ? { updatedAt: payload.updatedAt } : {}),
      },
    };
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof Error
          ? error.message
          : m(msg("Failed to load Bark push settings. Check your network connection.")),
    };
  }
}

export async function saveBarkPushConfig(input: {
  readonly connection: CustomServerConnection | null | undefined;
  readonly enabled: boolean;
  readonly serverUrl: string;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<BarkPushSaveResult> {
  const validation = normalizeAndValidateBarkUrl(input.serverUrl);
  if (!validation.ok) {
    return { ok: false, error: validation.error };
  }
  if (input.enabled && validation.isEmpty) {
    return {
      ok: false,
      error: m(msg("Paste a valid Bark push URL before enabling Bark notifications.")),
    };
  }

  if (
    !input.connection ||
    !buildCustomApiUrl(input.connection.httpBaseUrl, BARK_PUSH_CONFIG_PATH)
  ) {
    return { ok: false, error: m(msg("No environment is connected.")) };
  }

  try {
    const response = await fetchCustomApi({
      connection: input.connection,
      pathname: BARK_PUSH_CONFIG_PATH,
      method: "POST",
      includeJsonContentType: true,
      fetchImpl: input.fetchImpl,
      signal: input.signal,
      body: JSON.stringify({
        enabled: input.enabled,
        serverUrl: validation.normalizedUrl,
      }),
    });
    const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (!response.ok || !payload || payload.ok !== true) {
      const error =
        payload && typeof payload.error === "string" && payload.error.trim().length > 0
          ? payload.error
          : payload && typeof payload.message === "string" && payload.message.trim().length > 0
            ? payload.message
            : m(msg("Failed to save Bark push settings (HTTP {status})."), {
                status: response.status,
              });
      return { ok: false, error };
    }

    const savedUrl =
      typeof payload.serverUrl === "string" ? payload.serverUrl : validation.normalizedUrl;
    return {
      ok: true,
      config: {
        enabled: payload.enabled === true,
        configured: savedUrl.length > 0,
        serverUrl: savedUrl,
        maskedUrl: maskBarkServerUrl(savedUrl),
        ...(typeof payload.updatedAt === "string" ? { updatedAt: payload.updatedAt } : {}),
      },
    };
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof Error
          ? error.message
          : m(msg("Failed to save settings. Check your network connection.")),
    };
  }
}

export async function sendBarkPushTest(input: {
  readonly connection: CustomServerConnection | null | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<BarkPushTestResult> {
  if (!input.connection || !buildCustomApiUrl(input.connection.httpBaseUrl, BARK_PUSH_TEST_PATH)) {
    return { ok: false, statusCode: null, error: m(msg("No environment is connected.")) };
  }

  try {
    const response = await fetchCustomApi({
      connection: input.connection,
      pathname: BARK_PUSH_TEST_PATH,
      method: "POST",
      includeJsonContentType: true,
      body: "{}",
      fetchImpl: input.fetchImpl,
      signal: input.signal,
    });
    const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (!payload) {
      return {
        ok: false,
        statusCode: response.status,
        error: m(msg("Test notification failed (HTTP {status})."), { status: response.status }),
      };
    }

    const statusCode =
      typeof payload.statusCode === "number"
        ? payload.statusCode
        : response.ok
          ? response.status
          : null;
    if (response.ok && payload.ok === true) {
      return { ok: true, statusCode };
    }
    const error =
      typeof payload.error === "string" && payload.error.trim().length > 0
        ? payload.error
        : typeof payload.message === "string" && payload.message.trim().length > 0
          ? payload.message
          : m(msg("Failed to send test notification."));
    return { ok: false, statusCode, error };
  } catch (error) {
    return {
      ok: false,
      statusCode: null,
      error:
        error instanceof Error
          ? error.message
          : m(msg("Test notification failed. Check your network connection.")),
    };
  }
}
