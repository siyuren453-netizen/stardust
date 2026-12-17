import { isNotificationEvents } from "@t3tools/contracts/settings";
import {
  normalizeAndValidateBarkUrl as validateUrl,
  type BarkPushConfig,
  type BarkPushTestResult,
  maskBarkServerUrl,
} from "@t3tools/shared/custom/bark-push";
export {
  type BarkPushConfig,
  type BarkUrlValidationResult,
  type BarkPushTestResult,
  maskBarkServerUrl,
} from "@t3tools/shared/custom/bark-push";
import { msg } from "gt-react-native";

import { m } from "../i18n/messages";
import { buildCustomApiUrl, fetchCustomApi, type CustomServerConnection } from "./customHttp";

export const BARK_PUSH_CONFIG_PATH = "/api/custom/bark-push/config";
export const BARK_PUSH_TEST_PATH = "/api/custom/bark-push/test";

export type BarkPushConfigFetchResult =
  | { readonly ok: true; readonly config: BarkPushConfig }
  | { readonly ok: false; readonly error: string };

export type BarkPushSaveResult =
  | { readonly ok: true; readonly config: BarkPushConfig }
  | { readonly ok: false; readonly error: string };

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
        notificationEvents: isNotificationEvents(payload.notificationEvents)
          ? payload.notificationEvents
          : undefined,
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
  readonly notificationEvents?: BarkPushConfig["notificationEvents"];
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
        notificationEvents: input.notificationEvents,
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
        notificationEvents: isNotificationEvents(payload.notificationEvents)
          ? payload.notificationEvents
          : undefined,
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

const validationMessages = new Map([
  ["Bark push URL cannot contain spaces.", msg("Bark push URL cannot contain spaces.")],
  [
    "Invalid Bark push URL. Paste a full http(s) link.",
    msg("Invalid Bark push URL. Paste a full http(s) link."),
  ],
  ["Bark push URL must use http or https.", msg("Bark push URL must use http or https.")],
  [
    "Bark push URL cannot contain embedded credentials.",
    msg("Bark push URL cannot contain embedded credentials."),
  ],
  ["Bark push URL is missing a hostname.", msg("Bark push URL is missing a hostname.")],
  [
    "Bark push URL must include your device key (for example, https://api.day.app/your-key).",
    msg("Bark push URL must include your device key (for example, https://api.day.app/your-key)."),
  ],
]);
export function normalizeAndValidateBarkUrl(value: string) {
  const result = validateUrl(value);
  if (result.ok) return result;
  const message = validationMessages.get(result.error);
  return { ...result, error: message ? m(message) : result.error };
}
