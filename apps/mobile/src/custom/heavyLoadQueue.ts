/* oxlint-disable t3code/no-untranslated-copy -- custom mobile heavy-load queue client intentionally returns concise Chinese status errors */
import {
  type HeavyLoadQueueSnapshot as MobileHeavyLoadQueueSnapshot,
  type HeavyLoadWaitingItem as MobileHeavyLoadWaitingItem,
  parseHeavyLoadQueueSnapshot as parseMobileHeavyLoadQueueSnapshot,
} from "@t3tools/shared/custom/custom-streams";
export {
  type HeavyLoadQueueSnapshot as MobileHeavyLoadQueueSnapshot,
  type HeavyLoadActiveItem as MobileHeavyLoadActiveItem,
  type HeavyLoadWaitingItem as MobileHeavyLoadWaitingItem,
  type HeavyLoadReason as MobileHeavyLoadReason,
  DEFAULT_HEAVY_LOAD_MAX_CONCURRENT as DEFAULT_MOBILE_HEAVY_LOAD_MAX_CONCURRENT,
  HEAVY_LOAD_MAX_CONCURRENT_OPTIONS as MOBILE_HEAVY_LOAD_MAX_CONCURRENT_OPTIONS,
  EMPTY_HEAVY_LOAD_QUEUE_SNAPSHOT as EMPTY_MOBILE_HEAVY_LOAD_QUEUE_SNAPSHOT,
  parseHeavyLoadQueueSnapshot as parseMobileHeavyLoadQueueSnapshot,
} from "@t3tools/shared/custom/custom-streams";
import { buildCustomApiUrl, fetchCustomApi, type CustomServerConnection } from "./customHttp";

export const MOBILE_HEAVY_LOAD_QUEUE_API_BASE = "/api/custom/load-queue";
export const MOBILE_HEAVY_LOAD_QUEUE_EVENTS_PATH = `${MOBILE_HEAVY_LOAD_QUEUE_API_BASE}/events`;
export const MOBILE_HEAVY_LOAD_QUEUE_FALLBACK_ACTIVE_POLL_MS = 5_000;
export const MOBILE_HEAVY_LOAD_QUEUE_FALLBACK_IDLE_POLL_MS = 12_000;

export function isHeavyLoadQueueAuthStatus(status: number | null | undefined): boolean {
  return status === 401 || status === 403;
}

export interface MobileHeavyLoadQueueStreamError {
  readonly message: string;
  readonly status?: number | undefined;
  readonly authExpired?: boolean | undefined;
}

export interface MobileHeavyLoadQueueSubscriptionListener {
  readonly onSnapshot: (snapshot: MobileHeavyLoadQueueSnapshot) => void;
  readonly onError?: ((error: MobileHeavyLoadQueueStreamError) => void) | undefined;
}

export type HeavyLoadQueueStreamOpener = (
  connection: CustomServerConnection,
  signal: AbortSignal,
  deliver: (snapshot: MobileHeavyLoadQueueSnapshot) => void,
  fetchImpl?: typeof fetch | undefined,
) => Promise<void>;

export type FetchMobileHeavyLoadQueueResult =
  | { readonly ok: true; readonly snapshot: MobileHeavyLoadQueueSnapshot }
  | { readonly ok: false; readonly error: string; readonly status?: number | undefined };

export type UpdateMobileHeavyLoadQueueConfigResult =
  | { readonly ok: true; readonly snapshot: MobileHeavyLoadQueueSnapshot }
  | { readonly ok: false; readonly error: string; readonly status?: number | undefined };

export type PrioritizeMobileHeavyLoadQueueResult =
  | { readonly ok: true; readonly found: boolean; readonly snapshot: MobileHeavyLoadQueueSnapshot }
  | { readonly ok: false; readonly error: string; readonly status?: number | undefined };

export type CancelMobileHeavyLoadQueueResult =
  | {
      readonly ok: true;
      readonly cancelled: boolean;
      readonly cancelledCount: number;
      readonly snapshot: MobileHeavyLoadQueueSnapshot;
    }
  | { readonly ok: false; readonly error: string; readonly status?: number | undefined };

const STARTING_OR_PENDING_STATUSES: ReadonlySet<string> = new Set([
  "preparing",
  "starting",
  "queued",
  "pending",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function findMobileQueuedEntryForThread(
  snapshot: MobileHeavyLoadQueueSnapshot | null | undefined,
  threadId: string | null | undefined,
): MobileHeavyLoadWaitingItem | null {
  if (!snapshot || !threadId) return null;
  return snapshot.queued.find((entry) => entry.threadId === threadId) ?? null;
}

export function isThreadStartingOrPending(status: string | null | undefined): boolean {
  if (!status) return false;
  return STARTING_OR_PENDING_STATUSES.has(status.trim().toLowerCase());
}

export function shouldPollMobileHeavyLoadQueue(input: {
  readonly threadStatus?: string | null | undefined;
  readonly hasQueuedEntries: boolean;
  readonly appActive: boolean;
  readonly isFocused: boolean;
  readonly enabled?: boolean | undefined;
}): boolean {
  if (input.enabled === false || !input.appActive || !input.isFocused) {
    return false;
  }
  return input.hasQueuedEntries || isThreadStartingOrPending(input.threadStatus);
}

export function formatMobileQueueElapsed(enqueuedAtMs: number, nowMs: number): string {
  const totalSeconds =
    Number.isFinite(enqueuedAtMs) && enqueuedAtMs > 0
      ? Math.max(0, Math.floor((nowMs - enqueuedAtMs) / 1_000))
      : 0;
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}m ${String(seconds).padStart(2, "0")}s`;
}

function readMobileServerError(payload: unknown, status: number): string {
  if (isRecord(payload)) {
    if (typeof payload.error === "string" && payload.error.trim().length > 0) {
      return payload.error.trim();
    }
    if (typeof payload.message === "string" && payload.message.trim().length > 0) {
      return payload.message.trim();
    }
  }
  return `请求失败 (${status})`;
}

export async function fetchMobileHeavyLoadQueueStatus(input: {
  readonly connection: CustomServerConnection | null | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<FetchMobileHeavyLoadQueueResult> {
  if (!input.connection) {
    return { ok: false, error: "当前未连接服务端" };
  }
  const pathname = `${MOBILE_HEAVY_LOAD_QUEUE_API_BASE}/status`;
  if (!buildCustomApiUrl(input.connection.httpBaseUrl, pathname)) {
    return { ok: false, error: "服务端地址无效" };
  }
  try {
    const response = await fetchCustomApi({
      connection: input.connection,
      pathname,
      method: "GET",
      fetchImpl: input.fetchImpl,
      signal: input.signal,
    });
    const payload: unknown = await response.json().catch(() => null);
    const snapshot = parseMobileHeavyLoadQueueSnapshot(payload);
    if (!response.ok || !snapshot) {
      return {
        ok: false,
        status: response.status,
        error: readMobileServerError(payload, response.status),
      };
    }
    return { ok: true, snapshot };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "网络请求失败",
    };
  }
}

export async function updateMobileHeavyLoadQueueConfig(input: {
  readonly connection: CustomServerConnection | null | undefined;
  readonly enabled?: boolean | undefined;
  readonly maxConcurrent?: number | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<UpdateMobileHeavyLoadQueueConfigResult> {
  if (!input.connection) {
    return { ok: false, error: "当前未连接服务端" };
  }
  const pathname = `${MOBILE_HEAVY_LOAD_QUEUE_API_BASE}/config`;
  if (!buildCustomApiUrl(input.connection.httpBaseUrl, pathname)) {
    return { ok: false, error: "服务端地址无效" };
  }
  try {
    const response = await fetchCustomApi({
      connection: input.connection,
      pathname,
      method: "PUT",
      includeJsonContentType: true,
      body: JSON.stringify({
        ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
        ...(input.maxConcurrent !== undefined ? { maxConcurrent: input.maxConcurrent } : {}),
      }),
      fetchImpl: input.fetchImpl,
      signal: input.signal,
    });
    const payload: unknown = await response.json().catch(() => null);
    const snapshot = parseMobileHeavyLoadQueueSnapshot(payload);
    if (!response.ok || !snapshot) {
      return {
        ok: false,
        status: response.status,
        error: readMobileServerError(payload, response.status),
      };
    }
    publishMobileHeavyLoadQueueSnapshot(input.connection, snapshot);
    return { ok: true, snapshot };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "网络请求失败",
    };
  }
}

export async function prioritizeMobileHeavyLoadQueueEntry(input: {
  readonly connection: CustomServerConnection | null | undefined;
  readonly threadId?: string | undefined;
  readonly queueId?: string | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<PrioritizeMobileHeavyLoadQueueResult> {
  if (!input.connection) {
    return { ok: false, error: "当前未连接服务端" };
  }
  const pathname = `${MOBILE_HEAVY_LOAD_QUEUE_API_BASE}/prioritize`;
  if (!buildCustomApiUrl(input.connection.httpBaseUrl, pathname)) {
    return { ok: false, error: "服务端地址无效" };
  }
  try {
    const response = await fetchCustomApi({
      connection: input.connection,
      pathname,
      method: "POST",
      includeJsonContentType: true,
      body: JSON.stringify({
        ...(input.queueId !== undefined ? { queueId: input.queueId } : {}),
        ...(input.threadId !== undefined ? { threadId: input.threadId } : {}),
      }),
      fetchImpl: input.fetchImpl,
      signal: input.signal,
    });
    const payload: unknown = await response.json().catch(() => null);
    const snapshot = parseMobileHeavyLoadQueueSnapshot(payload);
    if (!response.ok || !snapshot) {
      return { ok: false, status: response.status, error: `请求失败 (${response.status})` };
    }
    publishMobileHeavyLoadQueueSnapshot(input.connection, snapshot);
    return {
      ok: true,
      found: isRecord(payload) && payload.found === true,
      snapshot,
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "网络请求失败",
    };
  }
}

export async function cancelMobileHeavyLoadQueueEntry(input: {
  readonly connection: CustomServerConnection | null | undefined;
  readonly threadId?: string | undefined;
  readonly queueId?: string | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<CancelMobileHeavyLoadQueueResult> {
  if (!input.connection) {
    return { ok: false, error: "当前未连接服务端" };
  }
  const pathname = `${MOBILE_HEAVY_LOAD_QUEUE_API_BASE}/cancel`;
  if (!buildCustomApiUrl(input.connection.httpBaseUrl, pathname)) {
    return { ok: false, error: "服务端地址无效" };
  }
  try {
    const response = await fetchCustomApi({
      connection: input.connection,
      pathname,
      method: "POST",
      includeJsonContentType: true,
      body: JSON.stringify({
        ...(input.queueId !== undefined ? { queueId: input.queueId } : {}),
        ...(input.threadId !== undefined ? { threadId: input.threadId } : {}),
      }),
      fetchImpl: input.fetchImpl,
      signal: input.signal,
    });
    const payload: unknown = await response.json().catch(() => null);
    const snapshot = parseMobileHeavyLoadQueueSnapshot(payload);
    if (!response.ok || !snapshot) {
      return { ok: false, status: response.status, error: `请求失败 (${response.status})` };
    }
    publishMobileHeavyLoadQueueSnapshot(input.connection, snapshot);
    return {
      ok: true,
      cancelled: isRecord(payload) && payload.cancelled === true,
      cancelledCount:
        isRecord(payload) && typeof payload.cancelledCount === "number"
          ? payload.cancelledCount
          : 0,
      snapshot,
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "网络请求失败",
    };
  }
}

function heavyLoadQueueConnectionKey(connection: CustomServerConnection): string {
  return JSON.stringify([
    connection.httpBaseUrl,
    connection.dpop?.environmentId,
    connection.authorizationHeader ?? connection.bearerToken ?? connection.dpop?.accessToken,
    connection.headers,
  ]);
}

function extractHttpStatus(error: unknown): number | undefined {
  if (error && typeof error === "object") {
    if ("status" in error && typeof error.status === "number") return error.status;
    if ("statusCode" in error && typeof error.statusCode === "number") return error.statusCode;
  }
  return undefined;
}

export const openHeavyLoadQueueEventStream: HeavyLoadQueueStreamOpener = async (
  connection,
  signal,
  deliver,
  fetchImpl,
) => {
  const controller = new AbortController();
  const stop = () => controller.abort();
  signal.addEventListener("abort", stop, { once: true });
  let deadline = setTimeout(stop, 45_000);
  try {
    if (signal.aborted) return;
    const resolvedFetch =
      fetchImpl ?? ((await import("expo/fetch")).fetch as typeof globalThis.fetch);
    const response = await fetchCustomApi({
      connection,
      pathname: MOBILE_HEAVY_LOAD_QUEUE_EVENTS_PATH,
      method: "GET",
      headers: { Accept: "text/event-stream" },
      fetchImpl: resolvedFetch,
      timeoutMs: 0,
      signal: controller.signal,
    });
    if (!response.ok) {
      throw Object.assign(new Error(`HTTP ${response.status}`), { status: response.status });
    }
    if (
      !response.body?.getReader ||
      !response.headers.get("content-type")?.includes("text/event-stream")
    ) {
      throw Object.assign(new Error("Streaming unavailable"), { status: 415 });
    }
    const reader = response.body.getReader();
    const decode = new TextDecoder();
    let buffer = "";
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done || signal.aborted) break;
        clearTimeout(deadline);
        deadline = setTimeout(stop, 45_000);
        buffer = (buffer + decode.decode(value, { stream: true })).replace(/\r\n/g, "\n");
        let end;
        while ((end = buffer.indexOf("\n\n")) >= 0) {
          const frame = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          let eventName = "";
          const dataLines: string[] = [];
          for (const line of frame.split("\n")) {
            if (line.startsWith("event:")) eventName = line.slice(6).trim();
            if (line.startsWith("data:")) dataLines.push(line.slice(5).replace(/^ /, ""));
          }
          if ((eventName === "" || eventName === "snapshot") && dataLines.length > 0) {
            try {
              const parsed: unknown = JSON.parse(dataLines.join("\n"));
              const snapshot = parseMobileHeavyLoadQueueSnapshot(parsed);
              if (snapshot) deliver(snapshot);
            } catch {
              // Ignore malformed frames on partial disconnects.
            }
          }
        }
      }
    } finally {
      reader.releaseLock();
    }
  } finally {
    clearTimeout(deadline);
    stop();
    signal.removeEventListener("abort", stop);
  }
};

interface HeavyLoadQueueHostState {
  listeners: Set<MobileHeavyLoadQueueSubscriptionListener>;
  stopActiveListener: () => void;
  controller: AbortController;
  fallback: boolean;
  authFailed: boolean;
  authError: MobileHeavyLoadQueueStreamError | null;
  lastSnapshot: MobileHeavyLoadQueueSnapshot | null;
  fetchImpl?: typeof fetch | undefined;
}

export function createMobileHeavyLoadQueueSubscriber(deps: {
  readonly openStream: HeavyLoadQueueStreamOpener | null;
  readonly fetchStatus: (input: {
    readonly connection: CustomServerConnection;
    readonly fetchImpl?: typeof fetch | undefined;
    readonly signal?: AbortSignal | undefined;
  }) => Promise<FetchMobileHeavyLoadQueueResult>;
  readonly active: () => boolean;
  readonly onActiveChange: (listener: () => void) => () => void;
  readonly fallbackActivePollMs?: number | undefined;
  readonly fallbackIdlePollMs?: number | undefined;
}) {
  const hosts = new Map<string, HeavyLoadQueueHostState>();
  const activePollMs = deps.fallbackActivePollMs ?? MOBILE_HEAVY_LOAD_QUEUE_FALLBACK_ACTIVE_POLL_MS;
  const idlePollMs = deps.fallbackIdlePollMs ?? MOBILE_HEAVY_LOAD_QUEUE_FALLBACK_IDLE_POLL_MS;

  const publish = (connection: CustomServerConnection, snapshot: MobileHeavyLoadQueueSnapshot) => {
    const host = hosts.get(heavyLoadQueueConnectionKey(connection));
    if (!host) return;
    host.lastSnapshot = snapshot;
    for (const listener of host.listeners) {
      listener.onSnapshot(snapshot);
    }
  };

  const subscribe = (
    connection: CustomServerConnection,
    listener: MobileHeavyLoadQueueSubscriptionListener,
    options?: { readonly fetchImpl?: typeof fetch | undefined },
  ): (() => void) => {
    const key = heavyLoadQueueConnectionKey(connection);
    let host = hosts.get(key);

    const markAuthFailed = (
      h: HeavyLoadQueueHostState,
      status: number,
      fallbackMessage?: string,
    ) => {
      if (h.authFailed) return;
      h.authFailed = true;
      h.authError = {
        message:
          status === 401
            ? "登录状态已失效，请重新连接主机。"
            : fallbackMessage || `认证受限 (${status})`,
        status,
        authExpired: true,
      };
      h.controller.abort();
      for (const entry of h.listeners) {
        entry.onError?.(h.authError);
      }
    };

    const deliver = (
      h: HeavyLoadQueueHostState,
      signal: AbortSignal,
      snapshot: MobileHeavyLoadQueueSnapshot,
    ) => {
      if (signal.aborted || h.authFailed) return;
      h.lastSnapshot = snapshot;
      for (const entry of h.listeners) {
        entry.onSnapshot(snapshot);
      }
    };

    const restart = (h: HeavyLoadQueueHostState) => {
      h.controller.abort();
      if (h.authFailed || h.listeners.size === 0 || !deps.active()) return;
      h.controller = new AbortController();
      const signal = h.controller.signal;

      const scheduleFallbackPoll = () => {
        const pollOnce = async () => {
          if (signal.aborted || h.authFailed) return;
          const result = await deps.fetchStatus({
            connection,
            fetchImpl: h.fetchImpl,
            signal,
          });
          if (signal.aborted || h.authFailed) return;
          if (result.ok) {
            deliver(h, signal, result.snapshot);
          } else if (isHeavyLoadQueueAuthStatus(result.status)) {
            markAuthFailed(h, result.status ?? 401, result.error);
            return;
          } else {
            for (const entry of h.listeners) {
              entry.onError?.({ message: result.error, status: result.status });
            }
          }
          if (signal.aborted || h.authFailed) return;
          const hasActivity =
            (h.lastSnapshot?.active.length ?? 0) > 0 || (h.lastSnapshot?.queued.length ?? 0) > 0;
          const delay = hasActivity ? activePollMs : idlePollMs;
          const cancel = () => clearTimeout(timer);
          const timer = setTimeout(() => {
            signal.removeEventListener("abort", cancel);
            void pollOnce();
          }, delay);
          signal.addEventListener("abort", cancel, { once: true });
        };
        void pollOnce();
      };

      if (h.fallback || !deps.openStream) {
        scheduleFallbackPoll();
        return;
      }

      const openStream = deps.openStream;
      let retryDelayMs = 2_000;
      const connectStream = async () => {
        try {
          await openStream(
            connection,
            signal,
            (snapshot) => {
              retryDelayMs = 2_000;
              deliver(h, signal, snapshot);
            },
            h.fetchImpl,
          );
        } catch (error) {
          if (signal.aborted || h.authFailed) return;
          const status = extractHttpStatus(error);
          if (isHeavyLoadQueueAuthStatus(status)) {
            markAuthFailed(h, status ?? 401);
            return;
          }
          if (status === 404 || status === 415) {
            h.fallback = true;
            scheduleFallbackPoll();
            return;
          }
          const message = error instanceof Error ? error.message : "连接中断";
          for (const entry of h.listeners) {
            entry.onError?.({ message, status });
          }
        }
        if (signal.aborted || h.authFailed) return;
        const cancel = () => clearTimeout(timer);
        const timer = setTimeout(() => {
          signal.removeEventListener("abort", cancel);
          void connectStream();
        }, retryDelayMs);
        signal.addEventListener("abort", cancel, { once: true });
        retryDelayMs = Math.min(30_000, retryDelayMs * 2);
      };

      void connectStream();
    };

    if (!host) {
      const created: HeavyLoadQueueHostState = {
        listeners: new Set(),
        stopActiveListener: () => {},
        controller: new AbortController(),
        fallback: false,
        authFailed: false,
        authError: null,
        lastSnapshot: null,
        fetchImpl: options?.fetchImpl,
      };
      let active = deps.active();
      created.stopActiveListener = deps.onActiveChange(() => {
        const next = deps.active();
        if (next === active) return;
        active = next;
        restart(created);
      });
      hosts.set(key, created);
      host = created;
    } else if (options?.fetchImpl && !host.fetchImpl) {
      host.fetchImpl = options.fetchImpl;
    }

    const current = host;
    const isFirstListener = current.listeners.size === 0;
    current.listeners.add(listener);

    if (current.authFailed && current.authError) {
      listener.onError?.(current.authError);
    } else if (current.lastSnapshot !== null) {
      listener.onSnapshot(current.lastSnapshot);
    }

    if (isFirstListener && !current.authFailed) {
      restart(current);
    }

    return () => {
      if (!current.listeners.delete(listener) || current.listeners.size > 0) return;
      current.controller.abort();
      current.stopActiveListener();
      hosts.delete(key);
    };
  };

  return { subscribe, publish };
}

type HeavyLoadQueueSubscriber = ReturnType<typeof createMobileHeavyLoadQueueSubscriber>;
let nativeHeavyLoadQueueSubscriberPromise: Promise<HeavyLoadQueueSubscriber> | undefined;
let resolvedNativeHeavyLoadQueueSubscriber: HeavyLoadQueueSubscriber | null = null;

function getNativeHeavyLoadQueueSubscriber(): Promise<HeavyLoadQueueSubscriber> {
  nativeHeavyLoadQueueSubscriberPromise ??= import("../lib/appState").then(
    ({ isAppActive, subscribeAppState }) => {
      const subscriber = createMobileHeavyLoadQueueSubscriber({
        openStream: openHeavyLoadQueueEventStream,
        fetchStatus: fetchMobileHeavyLoadQueueStatus,
        active: isAppActive,
        onActiveChange: subscribeAppState,
      });
      resolvedNativeHeavyLoadQueueSubscriber = subscriber;
      return subscriber;
    },
  );
  return nativeHeavyLoadQueueSubscriberPromise;
}

export function publishMobileHeavyLoadQueueSnapshot(
  connection: CustomServerConnection,
  snapshot: MobileHeavyLoadQueueSnapshot,
): void {
  resolvedNativeHeavyLoadQueueSubscriber?.publish(connection, snapshot);
}

export function subscribeMobileHeavyLoadQueue(
  connection: CustomServerConnection,
  listener: MobileHeavyLoadQueueSubscriptionListener,
  options?: { readonly fetchImpl?: typeof fetch | undefined },
): () => void {
  let cancelled = false;
  let release: (() => void) | undefined;
  void getNativeHeavyLoadQueueSubscriber()
    .then((subscriber) => {
      if (!cancelled) {
        release = subscriber.subscribe(connection, listener, options);
      }
    })
    .catch((error) => {
      if (!cancelled) {
        listener.onError?.({
          message: error instanceof Error ? error.message : "订阅失败",
        });
      }
    });
  return () => {
    cancelled = true;
    release?.();
  };
}
