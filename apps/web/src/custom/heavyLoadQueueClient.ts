import {
  parseHeavyLoadQueueSnapshot,
  EMPTY_HEAVY_LOAD_QUEUE_SNAPSHOT,
  type HeavyLoadQueueSnapshot,
  type HeavyLoadWaitingItem as HeavyLoadQueueWaitingItem,
} from "@t3tools/shared/custom/custom-streams";
export {
  DEFAULT_HEAVY_LOAD_MAX_CONCURRENT,
  HEAVY_LOAD_MAX_CONCURRENT_OPTIONS,
  type HeavyLoadReason,
  type HeavyLoadActiveItem as HeavyLoadQueueActiveItem,
} from "@t3tools/shared/custom/custom-streams";
export {
  parseHeavyLoadQueueSnapshot,
  EMPTY_HEAVY_LOAD_QUEUE_SNAPSHOT,
  type HeavyLoadQueueSnapshot,
  type HeavyLoadQueueWaitingItem,
};
/* oxlint-disable t3code/no-untranslated-copy -- custom heavy-load queue HTTP client returns plain diagnostic fallback messages */
import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import { AuthOrchestrationReadScope, type EnvironmentId } from "@t3tools/contracts";
import * as Option from "effect/Option";

import { subscribeAtomChanges } from "../rpc/atomRegistry";
import { readPrimaryEnvironmentId } from "../state/environments";
import { primaryEnvironmentIdAtom } from "../state/primaryEnvironment";
import { environmentSession, readPreparedConnection, sessionHasScope } from "../state/session";
import { fetchWebCustomApi } from "./customHttpClient";

import {
  HEAVY_LOAD_QUEUE_EVENTS_PATH,
  buildQueueConfigPatch,
  buildQueueEntrySelector,
  heavyLoadQueuePath,
  parseHeavyLoadQueueResult,
  parseHeavyLoadQueueFrame,
} from "@t3tools/shared/custom/heavy-load-queue-protocol";
export {
  findQueuedEntryForThread,
  formatQueueElapsedSeconds,
} from "@t3tools/shared/custom/heavy-load-queue-protocol";
import { readCustomServerError } from "@t3tools/shared/custom/http-payload";
import { consumeSseStream, parseSseFrames } from "@t3tools/shared/custom/sse-client";

const SSE_INITIAL_RETRY_MS = 1_500;
const SSE_MAX_RETRY_MS = 30_000;
const SSE_AUTH_INITIAL_BACKOFF_MS = 2_000;
const SSE_AUTH_MAX_BACKOFF_MS = 60_000;
const SSE_RECOVERY_DEBOUNCE_MS = 250;

const ACTIVE_QUEUE_THREAD_STATUSES: ReadonlySet<string> = new Set([
  "preparing",
  "starting",
  "queued",
  "pending",
  "running",
]);

const TERMINAL_QUEUE_THREAD_STATUSES: ReadonlySet<string> = new Set([
  "idle",
  "ready",
  "completed",
  "failed",
  "cancelled",
  "interrupted",
  "rolled_back",
]);

export type HeavyLoadQueueFetchResult =
  | { readonly ok: true; readonly snapshot: HeavyLoadQueueSnapshot }
  | { readonly ok: false; readonly error: string; readonly status?: number | undefined };

export type HeavyLoadQueueUpdateConfigResult =
  | { readonly ok: true; readonly snapshot: HeavyLoadQueueSnapshot }
  | { readonly ok: false; readonly error: string; readonly status?: number | undefined };

export type HeavyLoadQueuePrioritizeResult =
  | {
      readonly ok: true;
      readonly found: boolean;
      readonly snapshot: HeavyLoadQueueSnapshot;
    }
  | { readonly ok: false; readonly error: string; readonly status?: number | undefined };

export type HeavyLoadQueueCancelResult =
  | {
      readonly ok: true;
      readonly cancelled: boolean;
      readonly cancelledCount: number;
      readonly snapshot: HeavyLoadQueueSnapshot;
    }
  | { readonly ok: false; readonly error: string; readonly status?: number | undefined };

export interface HeavyLoadSseFrame {
  readonly event: string;
  readonly data: string;
}

function isAuthFailureStatus(status: number | undefined): boolean {
  return status === 401 || status === 403;
}

export function parseHeavyLoadQueueSseFrames(
  chunk: string,
  carry = "",
): { readonly events: readonly HeavyLoadSseFrame[]; readonly rest: string } {
  const { events, rest } = parseSseFrames(chunk, carry, true);
  return { events: events.map(({ event, data }) => ({ event, data })), rest };
}

export function isHeavyLoadQueueActiveThreadStatus(status: string | null | undefined): boolean {
  if (!status) return false;
  return ACTIVE_QUEUE_THREAD_STATUSES.has(status.trim().toLowerCase());
}

export function isHeavyLoadQueueTerminalThreadStatus(status: string | null | undefined): boolean {
  if (!status) return false;
  return TERMINAL_QUEUE_THREAD_STATUSES.has(status.trim().toLowerCase());
}

export async function fetchHeavyLoadQueueStatus(options?: {
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
}): Promise<HeavyLoadQueueFetchResult> {
  try {
    const response = await fetchWebCustomApi(heavyLoadQueuePath("status"), {
      method: "GET",
      environmentId: options?.environmentId,
      headers: { Accept: "application/json" },
      ...(options?.signal !== undefined ? { signal: options.signal } : {}),
      ...(options?.fetchImpl !== undefined ? { fetchImpl: options.fetchImpl } : {}),
    });
    const payload: unknown = await response.json().catch(() => null);
    const result = parseHeavyLoadQueueResult(payload);
    if (!response.ok || !result) {
      return {
        ok: false,
        status: response.status,
        error: readCustomServerError(payload) ?? `HTTP ${response.status}`,
      };
    }
    const { snapshot } = result;
    publishSharedHeavyLoadQueueSnapshot(options?.environmentId ?? null, snapshot);
    notifyAuthRecoveredSubscriptions(options?.environmentId ?? null);
    return { ok: true, snapshot };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Failed to load queue status.",
    };
  }
}

export async function updateHeavyLoadQueueConfig(input: {
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly enabled?: boolean | undefined;
  readonly maxConcurrent?: number | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
}): Promise<HeavyLoadQueueUpdateConfigResult> {
  try {
    const response = await fetchWebCustomApi(heavyLoadQueuePath("config"), {
      method: "PUT",
      environmentId: input.environmentId,
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(buildQueueConfigPatch(input)),
      ...(input.signal !== undefined ? { signal: input.signal } : {}),
      ...(input.fetchImpl !== undefined ? { fetchImpl: input.fetchImpl } : {}),
    });
    const payload: unknown = await response.json().catch(() => null);
    const result = parseHeavyLoadQueueResult(payload);
    if (!response.ok || !result) {
      return {
        ok: false,
        status: response.status,
        error: readCustomServerError(payload) ?? `HTTP ${response.status}`,
      };
    }
    const { snapshot } = result;
    publishSharedHeavyLoadQueueSnapshot(input.environmentId ?? null, snapshot);
    notifyAuthRecoveredSubscriptions(input.environmentId ?? null);
    return { ok: true, snapshot };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Failed to update queue config.",
    };
  }
}

export async function prioritizeHeavyLoadQueueEntry(input: {
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly threadId?: string | undefined;
  readonly queueId?: string | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
}): Promise<HeavyLoadQueuePrioritizeResult> {
  try {
    const response = await fetchWebCustomApi(heavyLoadQueuePath("prioritize"), {
      method: "POST",
      environmentId: input.environmentId,
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(buildQueueEntrySelector(input)),
      ...(input.signal !== undefined ? { signal: input.signal } : {}),
      ...(input.fetchImpl !== undefined ? { fetchImpl: input.fetchImpl } : {}),
    });
    const payload: unknown = await response.json().catch(() => null);
    const result = parseHeavyLoadQueueResult(payload);
    if (!response.ok || !result) {
      return {
        ok: false,
        status: response.status,
        error: readCustomServerError(payload) ?? `HTTP ${response.status}`,
      };
    }
    const { snapshot } = result;
    publishSharedHeavyLoadQueueSnapshot(input.environmentId ?? null, snapshot);
    notifyAuthRecoveredSubscriptions(input.environmentId ?? null);
    return {
      ok: true,
      found: result.found,
      snapshot,
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Failed to prioritize queued task.",
    };
  }
}

export async function cancelHeavyLoadQueueEntry(input: {
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly threadId?: string | undefined;
  readonly queueId?: string | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
}): Promise<HeavyLoadQueueCancelResult> {
  try {
    const response = await fetchWebCustomApi(heavyLoadQueuePath("cancel"), {
      method: "POST",
      environmentId: input.environmentId,
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(buildQueueEntrySelector(input)),
      ...(input.signal !== undefined ? { signal: input.signal } : {}),
      ...(input.fetchImpl !== undefined ? { fetchImpl: input.fetchImpl } : {}),
    });
    const payload: unknown = await response.json().catch(() => null);
    const result = parseHeavyLoadQueueResult(payload);
    if (!response.ok || !result) {
      return {
        ok: false,
        status: response.status,
        error: readCustomServerError(payload) ?? `HTTP ${response.status}`,
      };
    }
    const { snapshot } = result;
    publishSharedHeavyLoadQueueSnapshot(input.environmentId ?? null, snapshot);
    notifyAuthRecoveredSubscriptions(input.environmentId ?? null);
    return {
      ok: true,
      cancelled: result.cancelled,
      cancelledCount: result.cancelledCount,
      snapshot,
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Failed to cancel queued task.",
    };
  }
}

interface EnvironmentReadySignal {
  readonly targetChanged?: boolean | undefined;
  readonly authChanged?: boolean | undefined;
}

export interface SubscribeSharedHeavyLoadQueueOptions {
  readonly fetchImpl?: typeof fetch | undefined;
  readonly onError?: ((error: string) => void) | undefined;
  readonly subscribeEnvironmentReady?:
    | ((onReady: (signal?: EnvironmentReadySignal) => void) => () => void)
    | undefined;
  readonly nowMs?: (() => number) | undefined;
}

function readPreparedConnectionFingerprint(prepared: PreparedConnection | null): {
  readonly baseUrl: string;
  readonly authKey: string;
} {
  if (!prepared) {
    return { baseUrl: "", authKey: "none" };
  }
  const baseUrl = prepared.httpBaseUrl;
  const auth = prepared.httpAuthorization;
  if (auth?._tag === "Bearer") {
    return { baseUrl, authKey: `bearer:${auth.token}` };
  }
  if (auth?._tag === "Dpop") {
    return { baseUrl, authKey: `dpop:${auth.accessToken}` };
  }
  return { baseUrl, authKey: `target:${prepared.target._tag}` };
}

function subscribeDefaultEnvironmentReady(
  environmentId: EnvironmentId | null,
  onReady: (signal?: EnvironmentReadySignal) => void,
): () => void {
  if (typeof window === "undefined") {
    return () => {};
  }

  let currentEnvId: EnvironmentId | null = environmentId ?? readPrimaryEnvironmentId();
  let lastFingerprint = readPreparedConnectionFingerprint(
    currentEnvId ? readPreparedConnection(currentEnvId) : null,
  );
  let unsubscribeEnvAtoms: (() => void) | null = null;

  const detachEnvAtoms = () => {
    unsubscribeEnvAtoms?.();
    unsubscribeEnvAtoms = null;
  };

  const attachEnvAtoms = (targetEnvId: EnvironmentId | null) => {
    detachEnvAtoms();
    if (!targetEnvId) return;

    const unsubPrepared = subscribeAtomChanges(
      environmentSession.preparedConnectionValueAtom(targetEnvId),
      (preparedOption) => {
        if (Option.isNone(preparedOption)) {
          lastFingerprint = { baseUrl: "", authKey: "none" };
          return;
        }
        const nextFingerprint = readPreparedConnectionFingerprint(preparedOption.value);
        const targetChanged = nextFingerprint.baseUrl !== lastFingerprint.baseUrl;
        const authChanged = targetChanged || nextFingerprint.authKey !== lastFingerprint.authKey;
        lastFingerprint = nextFingerprint;
        if (targetChanged || authChanged) {
          onReady({ targetChanged, authChanged });
        }
      },
    );

    const unsubSession = subscribeAtomChanges(
      environmentSession.sessionStateAtom(targetEnvId),
      (result) => {
        if (sessionHasScope(result, AuthOrchestrationReadScope)) {
          onReady({ authChanged: true });
        }
      },
    );

    unsubscribeEnvAtoms = () => {
      unsubPrepared();
      unsubSession();
    };
  };

  attachEnvAtoms(currentEnvId);

  const unsubPrimary =
    environmentId === null
      ? subscribeAtomChanges(primaryEnvironmentIdAtom, (nextPrimaryEnvId) => {
          if (nextPrimaryEnvId === currentEnvId) return;
          currentEnvId = nextPrimaryEnvId;
          lastFingerprint = readPreparedConnectionFingerprint(
            currentEnvId ? readPreparedConnection(currentEnvId) : null,
          );
          attachEnvAtoms(currentEnvId);
          if (currentEnvId !== null) {
            onReady({ targetChanged: true, authChanged: true });
          }
        })
      : () => {};

  const handleOnline = () => {
    onReady({});
  };
  const hasWindowListeners =
    typeof window.addEventListener === "function" &&
    typeof window.removeEventListener === "function";
  if (hasWindowListeners) {
    window.addEventListener("online", handleOnline);
  }

  return () => {
    if (hasWindowListeners) {
      window.removeEventListener("online", handleOnline);
    }
    unsubPrimary();
    detachEnvAtoms();
  };
}

interface HeavyLoadQueueEventSubscriptionHandle {
  readonly unsubscribe: () => void;
  readonly recoverIfAuthBlocked: () => void;
}

function subscribeHeavyLoadQueueEvents(input: {
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly onSnapshot: (snapshot: HeavyLoadQueueSnapshot) => void;
  readonly onError?: ((error: string) => void) | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly subscribeEnvironmentReady?:
    | ((onReady: (signal?: EnvironmentReadySignal) => void) => () => void)
    | undefined;
  readonly nowMs?: (() => number) | undefined;
}): HeavyLoadQueueEventSubscriptionHandle {
  const nowMs = input.nowMs ?? Date.now;
  let disposed = false;
  let authBlocked = false;
  let retryDelayMs = SSE_INITIAL_RETRY_MS;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let scheduledConnectAtMs: number | null = null;
  let activeController: AbortController | null = null;
  let authFailureCount = 0;
  let lastAuthFailureAtMs: number | null = null;
  let endpointMissing = false;

  const clearRetryTimer = () => {
    if (retryTimer !== null) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    scheduledConnectAtMs = null;
  };

  const abortActiveStream = () => {
    if (activeController !== null) {
      activeController.abort();
      activeController = null;
    }
  };

  const isDocumentHidden = () =>
    typeof document !== "undefined" && document.visibilityState === "hidden";

  const scheduleConnectAfter = (delayMs: number) => {
    if (disposed || input.signal?.aborted || isDocumentHidden()) return;
    const clampedDelayMs = Math.max(0, delayMs);
    const targetAtMs = nowMs() + clampedDelayMs;
    if (
      retryTimer !== null &&
      scheduledConnectAtMs !== null &&
      scheduledConnectAtMs <= targetAtMs
    ) {
      return;
    }
    clearRetryTimer();
    scheduledConnectAtMs = targetAtMs;
    retryTimer = setTimeout(() => {
      retryTimer = null;
      scheduledConnectAtMs = null;
      void connect();
    }, clampedDelayMs);
  };

  const scheduleReconnect = () => {
    if (disposed || authBlocked || input.signal?.aborted || isDocumentHidden()) return;
    clearRetryTimer();
    const delay = retryDelayMs;
    retryDelayMs = Math.min(SSE_MAX_RETRY_MS, retryDelayMs * 2);
    scheduleConnectAfter(delay);
  };

  const computeAuthBackoffRemainingMs = (): number => {
    if (authFailureCount === 0 || lastAuthFailureAtMs === null) {
      return 0;
    }
    const backoffMs = Math.min(
      SSE_AUTH_MAX_BACKOFF_MS,
      SSE_AUTH_INITIAL_BACKOFF_MS * 2 ** (authFailureCount - 1),
    );
    const elapsedMs = Math.max(0, nowMs() - lastAuthFailureAtMs);
    return Math.max(0, backoffMs - elapsedMs);
  };

  const requestRecoveryConnect = (
    reason: "visibility" | "environment-ready",
    signal?: EnvironmentReadySignal,
  ) => {
    if (disposed || input.signal?.aborted || isDocumentHidden()) return;
    if (signal?.targetChanged) {
      endpointMissing = false;
    }
    if (endpointMissing) return;
    if (activeController !== null) return;

    if (!authBlocked && authFailureCount === 0) {
      retryDelayMs = SSE_INITIAL_RETRY_MS;
      if (reason === "visibility") {
        clearRetryTimer();
        void connect();
      } else {
        scheduleConnectAfter(SSE_RECOVERY_DEBOUNCE_MS);
      }
      return;
    }

    if (
      reason === "environment-ready" &&
      signal?.authChanged !== true &&
      signal?.targetChanged !== true
    ) {
      return;
    }

    const remainingBackoffMs = computeAuthBackoffRemainingMs();
    // On the initial boot race where auth settles right after the first 401/403, recover after a
    // short debounce; subsequent auth failures enforce exponential backoff to prevent spin-loops.
    const delayMs =
      reason === "environment-ready" && signal?.authChanged === true && authFailureCount === 1
        ? SSE_RECOVERY_DEBOUNCE_MS
        : Math.max(SSE_RECOVERY_DEBOUNCE_MS, remainingBackoffMs);
    scheduleConnectAfter(delayMs);
  };

  const recoverIfAuthBlocked = () => {
    if (disposed || !authBlocked || input.signal?.aborted || isDocumentHidden()) return;
    if (activeController !== null) return;
    authBlocked = false;
    authFailureCount = 0;
    lastAuthFailureAtMs = null;
    retryDelayMs = SSE_INITIAL_RETRY_MS;
    scheduleConnectAfter(SSE_RECOVERY_DEBOUNCE_MS);
  };

  const connect = async () => {
    if (disposed || input.signal?.aborted || isDocumentHidden()) return;
    clearRetryTimer();
    abortActiveStream();
    const controller = new AbortController();
    activeController = controller;

    const releaseActiveController = () => {
      if (activeController === controller) {
        activeController = null;
      }
    };

    let opened = false;
    try {
      const status = await consumeSseStream({
        signal: controller.signal,
        allowLoneCarriageReturn: true,
        open: (signal) =>
          fetchWebCustomApi(HEAVY_LOAD_QUEUE_EVENTS_PATH, {
            method: "GET",
            environmentId: input.environmentId,
            headers: { Accept: "text/event-stream", "Cache-Control": "no-cache" },
            signal,
            timeoutMs: 0,
            ...(input.fetchImpl !== undefined ? { fetchImpl: input.fetchImpl } : {}),
            ...(input.nowMs !== undefined ? { nowMs: input.nowMs } : {}),
          }),
        onOpen() {
          opened = true;
          authBlocked = false;
          retryDelayMs = SSE_INITIAL_RETRY_MS;
          authFailureCount = 0;
          lastAuthFailureAtMs = null;
          endpointMissing = false;
        },
        onFrame(event, data) {
          const snapshot = parseHeavyLoadQueueFrame(event, data);
          if (snapshot) input.onSnapshot(snapshot);
        },
      });
      if (disposed || controller.signal.aborted) return;
      releaseActiveController();
      if (isAuthFailureStatus(status)) {
        authBlocked = true;
        authFailureCount += 1;
        lastAuthFailureAtMs = nowMs();
        input.onError?.(`HTTP ${status}`);
        return;
      }
      if (status === 404) {
        endpointMissing = true;
        input.onError?.(`HTTP ${status}`);
        return;
      }
      if (status < 200 || status >= 300) input.onError?.(`HTTP ${status}`);
    } catch (error) {
      if (disposed || controller.signal.aborted) return;
      releaseActiveController();
      if (!opened) input.onError?.(error instanceof Error ? error.message : "Queue stream error");
    } finally {
      releaseActiveController();
    }
    scheduleReconnect();
  };

  const handleVisibilityChange = () => {
    if (disposed) return;
    if (isDocumentHidden()) {
      clearRetryTimer();
      abortActiveStream();
      return;
    }
    requestRecoveryConnect("visibility");
  };

  const handleEnvironmentReady = (signal?: EnvironmentReadySignal) => {
    if (disposed) return;
    requestRecoveryConnect("environment-ready", signal);
  };

  const handleExternalAbort = () => {
    dispose();
  };

  const unsubscribeEnvironmentReady = input.subscribeEnvironmentReady
    ? input.subscribeEnvironmentReady(handleEnvironmentReady)
    : subscribeDefaultEnvironmentReady(input.environmentId ?? null, handleEnvironmentReady);

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    clearRetryTimer();
    abortActiveStream();
    unsubscribeEnvironmentReady();
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    }
    input.signal?.removeEventListener("abort", handleExternalAbort);
  };

  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", handleVisibilityChange);
  }
  input.signal?.addEventListener("abort", handleExternalAbort, { once: true });

  void connect();
  return {
    unsubscribe: dispose,
    recoverIfAuthBlocked,
  };
}

interface SharedQueueSubscription {
  latestSnapshot: HeavyLoadQueueSnapshot;
  readonly listeners: Set<(snapshot: HeavyLoadQueueSnapshot) => void>;
  readonly unsubscribe: () => void;
  readonly recoverIfAuthBlocked: () => void;
}

const sharedSubscriptions = new Map<string, SharedQueueSubscription>();

function resolveSharedSubscriptionKeys(environmentId: EnvironmentId | null): ReadonlySet<string> {
  const keys = new Set<string>();
  const primaryEnvId = readPrimaryEnvironmentId();
  if (environmentId === null) {
    keys.add("__primary__");
    if (primaryEnvId !== null) {
      keys.add(String(primaryEnvId));
    }
  } else {
    keys.add(String(environmentId));
    if (primaryEnvId !== null && environmentId === primaryEnvId) {
      keys.add("__primary__");
    }
  }
  return keys;
}

function publishSharedHeavyLoadQueueSnapshot(
  environmentId: EnvironmentId | null,
  snapshot: HeavyLoadQueueSnapshot,
): void {
  for (const key of resolveSharedSubscriptionKeys(environmentId)) {
    const entry = sharedSubscriptions.get(key);
    if (!entry) continue;
    entry.latestSnapshot = snapshot;
    for (const subscriber of Array.from(entry.listeners)) {
      subscriber(snapshot);
    }
  }
}

function notifyAuthRecoveredSubscriptions(environmentId: EnvironmentId | null): void {
  if (sharedSubscriptions.size === 0) return;
  for (const key of resolveSharedSubscriptionKeys(environmentId)) {
    const entry = sharedSubscriptions.get(key);
    if (!entry) continue;
    entry.recoverIfAuthBlocked();
  }
}

/**
 * Shares a single authenticated SSE connection per environment across split panes and views.
 */
export function subscribeSharedHeavyLoadQueue(
  environmentId: EnvironmentId | null,
  listener: (snapshot: HeavyLoadQueueSnapshot) => void,
  options?: SubscribeSharedHeavyLoadQueueOptions,
): () => void {
  const key = environmentId ? String(environmentId) : "__primary__";
  let entry = sharedSubscriptions.get(key);
  if (entry === undefined) {
    const listeners = new Set<(snapshot: HeavyLoadQueueSnapshot) => void>();
    const created: SharedQueueSubscription = {
      latestSnapshot: EMPTY_HEAVY_LOAD_QUEUE_SNAPSHOT,
      listeners,
      unsubscribe: () => {},
      recoverIfAuthBlocked: () => {},
    };
    const handle = subscribeHeavyLoadQueueEvents({
      environmentId,
      ...(options?.fetchImpl !== undefined ? { fetchImpl: options.fetchImpl } : {}),
      ...(options?.onError !== undefined ? { onError: options.onError } : {}),
      ...(options?.subscribeEnvironmentReady !== undefined
        ? { subscribeEnvironmentReady: options.subscribeEnvironmentReady }
        : {}),
      ...(options?.nowMs !== undefined ? { nowMs: options.nowMs } : {}),
      onSnapshot: (snapshot) => {
        created.latestSnapshot = snapshot;
        for (const subscriber of Array.from(listeners)) {
          subscriber(snapshot);
        }
      },
    });
    entry = {
      get latestSnapshot() {
        return created.latestSnapshot;
      },
      set latestSnapshot(value: HeavyLoadQueueSnapshot) {
        created.latestSnapshot = value;
      },
      listeners,
      unsubscribe: handle.unsubscribe,
      recoverIfAuthBlocked: handle.recoverIfAuthBlocked,
    };
    sharedSubscriptions.set(key, entry);
  }

  entry.listeners.add(listener);
  listener(entry.latestSnapshot);

  return () => {
    const current = sharedSubscriptions.get(key);
    if (!current) return;
    current.listeners.delete(listener);
    if (current.listeners.size === 0) {
      sharedSubscriptions.delete(key);
      current.unsubscribe();
    }
  };
}
