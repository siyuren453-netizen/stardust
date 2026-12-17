import type {
  BarkPushConfig,
  BarkPushStoreState as SharedBarkPushStoreState,
} from "@t3tools/shared/custom/bark-push";
import { isNotificationEvents, type EnvironmentId } from "@t3tools/contracts";
import { useSyncExternalStore } from "react";

import { readPrimaryEnvironmentId, usePrimaryEnvironmentId } from "../state/environments";
import { fetchWebCustomApi } from "./customHttpClient";
import { barkPushText } from "./i18n/barkPushText";

export type BarkPushConfigSnapshot = BarkPushConfig & { readonly updatedAt: string };
export type BarkPushStoreState = Omit<SharedBarkPushStoreState, "config"> & {
  readonly config: BarkPushConfigSnapshot;
};
export type BarkPushConfigResult =
  | { readonly ok: true; readonly config: BarkPushConfigSnapshot }
  | { readonly ok: false; readonly message: string };

export interface BarkPushTestResult {
  readonly ok: boolean;
  readonly statusCode: number | null;
  readonly message: string;
}

interface BarkPushEnvSlot {
  readonly key: string;
  readonly environmentId: EnvironmentId | null;
  state: BarkPushStoreState;
  readonly listeners: Set<() => void>;
  inFlight: { readonly promise: Promise<BarkPushConfigResult>; readonly revision: number } | null;
  loadedSuccess: boolean;
  revision: number;
}

const DEFAULT_ENVIRONMENT_KEY = "__default__";

const EMPTY_CONFIG: BarkPushConfigSnapshot = Object.freeze({
  enabled: false,
  configured: false,
  serverUrl: "",
  maskedUrl: "",
  updatedAt: "",
});

const INITIAL_STORE_STATE: BarkPushStoreState = Object.freeze({
  loading: false,
  loaded: false,
  loadError: null,
  config: EMPTY_CONFIG,
});

const envSlots = new Map<string, BarkPushEnvSlot>();

function resolveEnvironmentTarget(environmentId?: EnvironmentId | null): {
  readonly key: string;
  readonly environmentId: EnvironmentId | null;
} {
  const resolvedId = environmentId ?? readPrimaryEnvironmentId();
  return {
    key: resolvedId ?? DEFAULT_ENVIRONMENT_KEY,
    environmentId: resolvedId,
  };
}

function getOrCreateSlot(key: string, environmentId: EnvironmentId | null): BarkPushEnvSlot {
  const existing = envSlots.get(key);
  if (existing) {
    return existing;
  }
  const created: BarkPushEnvSlot = {
    key,
    environmentId,
    state: INITIAL_STORE_STATE,
    listeners: new Set(),
    inFlight: null,
    loadedSuccess: false,
    revision: 0,
  };
  envSlots.set(key, created);
  return created;
}

function notifySlotListeners(slot: BarkPushEnvSlot): void {
  for (const listener of slot.listeners) {
    listener();
  }
}

function updateSlotState(slot: BarkPushEnvSlot, patch: Partial<BarkPushStoreState>): void {
  slot.state = Object.freeze({
    ...slot.state,
    ...patch,
  });
  notifySlotListeners(slot);
}

function getStoreSnapshotByKey(key: string): BarkPushStoreState {
  return envSlots.get(key)?.state ?? INITIAL_STORE_STATE;
}

function subscribeStoreForTarget(
  key: string,
  environmentId: EnvironmentId | null,
  listener: () => void,
): () => void {
  const slot = getOrCreateSlot(key, environmentId);
  slot.listeners.add(listener);
  if (!slot.inFlight && !slot.loadedSuccess) {
    void refreshBarkPushConfig(environmentId);
  }
  return () => {
    slot.listeners.delete(listener);
  };
}

export function useBarkPushConfigState(environmentId?: EnvironmentId | null): BarkPushStoreState {
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const resolvedEnvironmentId = environmentId ?? primaryEnvironmentId;
  const envKey = resolvedEnvironmentId ?? DEFAULT_ENVIRONMENT_KEY;
  return useSyncExternalStore(
    (listener) => subscribeStoreForTarget(envKey, resolvedEnvironmentId, listener),
    () => getStoreSnapshotByKey(envKey),
    () => getStoreSnapshotByKey(envKey),
  );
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
    notificationEvents: isNotificationEvents(payload.notificationEvents)
      ? payload.notificationEvents
      : undefined,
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
    const response = await fetchWebCustomApi("/api/custom/bark-push/config", {
      method: "GET",
      environmentId,
      headers: { Accept: "application/json" },
    });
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

export function refreshBarkPushConfig(
  environmentId?: EnvironmentId | null,
): Promise<BarkPushConfigResult> {
  const target = resolveEnvironmentTarget(environmentId);
  const slot = getOrCreateSlot(target.key, target.environmentId);
  if (slot.inFlight) {
    return slot.inFlight.promise;
  }

  slot.revision += 1;
  const requestRevision = slot.revision;
  slot.state = Object.freeze({
    ...slot.state,
    loading: true,
    loadError: null,
  });

  const promise = (async (): Promise<BarkPushConfigResult> => {
    const result = await fetchBarkPushConfig(target.environmentId);
    if (slot.inFlight?.revision === requestRevision) {
      slot.inFlight = null;
    }
    if (slot.revision !== requestRevision) {
      return result;
    }
    if (result.ok) {
      slot.loadedSuccess = true;
      updateSlotState(slot, {
        loading: false,
        loaded: true,
        loadError: null,
        config: result.config,
      });
    } else {
      slot.loadedSuccess = false;
      updateSlotState(slot, {
        loading: false,
        loaded: true,
        loadError: result.message,
      });
    }
    return result;
  })();

  slot.inFlight = { promise, revision: requestRevision };
  notifySlotListeners(slot);
  return promise;
}

export async function saveBarkPushConfig(
  input: {
    readonly enabled: boolean;
    readonly notificationEvents?: BarkPushConfig["notificationEvents"];
    readonly serverUrl: string;
  },
  environmentId?: EnvironmentId | null,
): Promise<BarkPushConfigResult> {
  const target = resolveEnvironmentTarget(environmentId);
  try {
    const response = await fetchWebCustomApi("/api/custom/bark-push/config", {
      method: "POST",
      environmentId: target.environmentId,
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        enabled: input.enabled,
        notificationEvents: input.notificationEvents,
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
    const slot = getOrCreateSlot(target.key, target.environmentId);
    slot.revision += 1;
    slot.inFlight = null;
    slot.loadedSuccess = true;
    updateSlotState(slot, {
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
    const response = await fetchWebCustomApi("/api/custom/bark-push/test", {
      method: "POST",
      environmentId,
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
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

export function __subscribeBarkPushConfigForTests(
  environmentId: EnvironmentId | null | undefined,
  listener: () => void,
): () => void {
  const target = resolveEnvironmentTarget(environmentId);
  return subscribeStoreForTarget(target.key, target.environmentId, listener);
}

export function __getBarkPushSnapshotForTests(
  environmentId?: EnvironmentId | null,
): BarkPushStoreState {
  const target = resolveEnvironmentTarget(environmentId);
  return getStoreSnapshotByKey(target.key);
}

export function __resetBarkPushClientForTests(): void {
  envSlots.clear();
}
