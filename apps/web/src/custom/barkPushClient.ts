import type { EnvironmentId } from "@t3tools/contracts";
import { useSyncExternalStore } from "react";

import { readDesktopPrimaryBearerToken } from "../environments/primary/desktopAuth";
import { readPrimaryEnvironmentId } from "../state/environments";
import { readPreparedConnection } from "../state/session";
import { barkPushText } from "./i18n/barkPushText";

export interface BarkPushConfigSnapshot {
  readonly enabled: boolean;
  readonly configured: boolean;
  readonly serverUrl: string;
  readonly maskedUrl: string;
  readonly updatedAt: string;
}

export interface BarkPushStoreState {
  readonly loading: boolean;
  readonly loaded: boolean;
  readonly loadError: string | null;
  readonly config: BarkPushConfigSnapshot;
}

export type BarkPushConfigResult =
  | { readonly ok: true; readonly config: BarkPushConfigSnapshot }
  | { readonly ok: false; readonly message: string };

export interface BarkPushTestResult {
  readonly ok: boolean;
  readonly statusCode: number | null;
  readonly message: string;
}

const EMPTY_CONFIG: BarkPushConfigSnapshot = Object.freeze({
  enabled: false,
  configured: false,
  serverUrl: "",
  maskedUrl: "",
  updatedAt: "",
});

let storeState: BarkPushStoreState = Object.freeze({
  loading: false,
  loaded: false,
  loadError: null,
  config: EMPTY_CONFIG,
});
const storeListeners = new Set<() => void>();
let initialLoadStarted = false;

function updateStoreState(patch: Partial<BarkPushStoreState>): void {
  storeState = Object.freeze({
    ...storeState,
    ...patch,
  });
  for (const listener of storeListeners) {
    listener();
  }
}

function getStoreSnapshot(): BarkPushStoreState {
  return storeState;
}

function subscribeStore(listener: () => void): () => void {
  storeListeners.add(listener);
  if (!initialLoadStarted) {
    initialLoadStarted = true;
    void refreshBarkPushConfig();
  }
  return () => {
    storeListeners.delete(listener);
  };
}

export function useBarkPushConfigState(): BarkPushStoreState {
  return useSyncExternalStore(subscribeStore, getStoreSnapshot, getStoreSnapshot);
}

async function resolveBarkEndpointAndInit(
  pathname: string,
  environmentId?: EnvironmentId | null,
): Promise<{ readonly url: string; readonly init: RequestInit }> {
  const resolvedEnvId = environmentId ?? readPrimaryEnvironmentId();
  const connection = resolvedEnvId ? readPreparedConnection(resolvedEnvId) : null;

  let url = pathname;
  if (connection?.httpBaseUrl) {
    try {
      const base = typeof window !== "undefined" ? window.location.href : "http://127.0.0.1";
      url = new URL(pathname, new URL(connection.httpBaseUrl, base)).toString();
    } catch {
      url = pathname;
    }
  }

  let token =
    connection?.httpAuthorization?._tag === "Bearer" ? connection.httpAuthorization.token : null;
  if (
    !token &&
    connection?.target._tag === "PrimaryConnectionTarget" &&
    typeof window !== "undefined" &&
    window.desktopBridge
  ) {
    try {
      token = await readDesktopPrimaryBearerToken();
    } catch {
      token = null;
    }
  }

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
    return { url, init: { credentials: "omit", headers } };
  }
  return { url, init: { credentials: "include", headers } };
}

function readErrorMessage(payload: Record<string, unknown> | null, fallback: string): string {
  if (payload) {
    if (typeof payload.error === "string" && payload.error.trim().length > 0) {
      return payload.error.trim();
    }
    if (typeof payload.message === "string" && payload.message.trim().length > 0) {
      return payload.message.trim();
    }
  }
  return fallback;
}

function parseConfigPayload(payload: Record<string, unknown>): BarkPushConfigSnapshot {
  return Object.freeze({
    enabled: payload.enabled === true,
    configured: payload.configured === true,
    serverUrl: typeof payload.serverUrl === "string" ? payload.serverUrl : "",
    maskedUrl: typeof payload.maskedUrl === "string" ? payload.maskedUrl : "",
    updatedAt: typeof payload.updatedAt === "string" ? payload.updatedAt : "",
  });
}

async function fetchBarkPushConfig(
  environmentId?: EnvironmentId | null,
): Promise<BarkPushConfigResult> {
  try {
    const { url, init } = await resolveBarkEndpointAndInit(
      "/api/custom/bark-push/config",
      environmentId,
    );
    const response = await fetch(url, { ...init, method: "GET" });
    const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (!response.ok || !payload || payload.ok !== true) {
      return {
        ok: false,
        message: readErrorMessage(
          payload,
          barkPushText("Failed to load Bark push settings. Check the server connection."),
        ),
      };
    }
    return { ok: true, config: parseConfigPayload(payload) };
  } catch {
    return {
      ok: false,
      message: barkPushText("Failed to load Bark push settings. Check your network connection."),
    };
  }
}

async function refreshBarkPushConfig(
  environmentId?: EnvironmentId | null,
): Promise<BarkPushConfigResult> {
  updateStoreState({ loading: true, loadError: null });
  const result = await fetchBarkPushConfig(environmentId);
  if (result.ok) {
    updateStoreState({
      loading: false,
      loaded: true,
      loadError: null,
      config: result.config,
    });
  } else {
    updateStoreState({
      loading: false,
      loaded: true,
      loadError: result.message,
    });
  }
  return result;
}

export async function saveBarkPushConfig(
  input: {
    readonly enabled: boolean;
    readonly serverUrl: string;
  },
  environmentId?: EnvironmentId | null,
): Promise<BarkPushConfigResult> {
  try {
    const { url, init } = await resolveBarkEndpointAndInit(
      "/api/custom/bark-push/config",
      environmentId,
    );
    const response = await fetch(url, {
      ...init,
      method: "POST",
      body: JSON.stringify({
        enabled: input.enabled,
        serverUrl: input.serverUrl,
      }),
    });
    const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (!response.ok || !payload || payload.ok !== true) {
      return {
        ok: false,
        message: readErrorMessage(
          payload,
          barkPushText("Failed to save Bark push settings. Check that the URL is valid."),
        ),
      };
    }
    const config = parseConfigPayload(payload);
    updateStoreState({
      loading: false,
      loaded: true,
      loadError: null,
      config,
    });
    return { ok: true, config };
  } catch {
    return {
      ok: false,
      message: barkPushText("Failed to save settings. Check your network connection."),
    };
  }
}

export async function sendTestBarkPush(
  environmentId?: EnvironmentId | null,
): Promise<BarkPushTestResult> {
  try {
    const { url, init } = await resolveBarkEndpointAndInit(
      "/api/custom/bark-push/test",
      environmentId,
    );
    const response = await fetch(url, {
      ...init,
      method: "POST",
      body: JSON.stringify({}),
    });
    const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (!payload) {
      return {
        ok: false,
        statusCode: response.ok ? null : response.status,
        message: barkPushText(
          "Failed to send test notification. Server returned an invalid response.",
        ),
      };
    }
    const ok = response.ok && payload.ok === true;
    const statusCode = typeof payload.statusCode === "number" ? payload.statusCode : null;
    return {
      ok,
      statusCode,
      message: ok
        ? readErrorMessage(
            payload,
            barkPushText("Test notification sent. Check your phone lock screen."),
          )
        : readErrorMessage(
            payload,
            barkPushText("Failed to send test notification. Check your network or Bark URL."),
          ),
    };
  } catch {
    return {
      ok: false,
      statusCode: null,
      message: barkPushText("Failed to send test notification. Check your network connection."),
    };
  }
}
