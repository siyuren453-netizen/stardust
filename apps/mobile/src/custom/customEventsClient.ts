import {
  parseCustomEventMessage,
  type CustomEventMessage,
  type CustomEventTopic,
} from "@t3tools/shared/custom/custom-streams";
import { fetchCustomApi, type CustomServerConnection } from "./customHttp";

export type MobileCustomEventTopic = CustomEventTopic | "load-queue";

type ParsedMobileCustomEventMessage =
  | CustomEventMessage
  | {
      readonly topic: "load-queue";
      readonly kind: "snapshot" | "update";
      readonly payload: unknown;
      readonly timestamp: number;
    };

export function parseMobileCustomEventMessage(
  event: string,
  data: string,
): ParsedMobileCustomEventMessage | null {
  const shared = parseCustomEventMessage(event, data);
  if (shared) return shared;
  if (event !== "load-queue") return null;
  let record: unknown;
  try {
    record = JSON.parse(data);
  } catch {
    return null;
  }
  if (
    typeof record !== "object" ||
    record === null ||
    Array.isArray(record) ||
    !("topic" in record) ||
    record.topic !== "load-queue" ||
    !("kind" in record) ||
    (record.kind !== "snapshot" && record.kind !== "update") ||
    !("payload" in record) ||
    !Object.hasOwn(record, "payload") ||
    !("timestamp" in record) ||
    typeof record.timestamp !== "number" ||
    !Number.isFinite(record.timestamp)
  ) {
    return null;
  }
  return {
    topic: "load-queue",
    kind: record.kind,
    timestamp: record.timestamp,
    payload: record.payload,
  };
}

function dispatchSseFrame(frame: string, onFrame: (event: string, data: string) => void): void {
  let event = "";
  const data: string[] = [];
  for (const line of frame.split("\n")) {
    if (line.startsWith("event:")) event = line.slice(6).trim();
    if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
  }
  onFrame(event, data.join("\n"));
}

export function createIncrementalSseFrameParser(
  onFrame: (event: string, data: string) => void,
  isAborted: () => boolean = () => false,
) {
  const pendingChunks: string[] = [];
  let pendingCarriageReturn = false;
  let endsWithNewline = false;

  const push = (rawChunk: string): void => {
    if (rawChunk.length === 0 || isAborted()) return;

    let chunk = rawChunk;
    if (pendingCarriageReturn) {
      pendingCarriageReturn = false;
      if (chunk.charCodeAt(0) !== 10) {
        chunk = `\r${chunk}`;
      }
    }

    if (chunk.charCodeAt(chunk.length - 1) === 13) {
      pendingCarriageReturn = true;
      chunk = chunk.slice(0, -1);
      if (chunk.length === 0) return;
    }

    const normalized = chunk.includes("\r") ? chunk.replace(/\r\n/g, "\n") : chunk;
    if (normalized.length === 0) return;

    let cursor = 0;
    if (endsWithNewline && normalized.charCodeAt(0) === 10) {
      const joined = pendingChunks.join("");
      pendingChunks.length = 0;
      endsWithNewline = false;
      cursor = 1;
      dispatchSseFrame(joined.slice(0, -1), onFrame);
      if (isAborted()) return;
    }

    let end: number;
    while (!isAborted() && (end = normalized.indexOf("\n\n", cursor)) >= 0) {
      const piece = normalized.slice(cursor, end);
      if (pendingChunks.length > 0) {
        pendingChunks.push(piece);
        const frame = pendingChunks.join("");
        pendingChunks.length = 0;
        dispatchSseFrame(frame, onFrame);
      } else {
        dispatchSseFrame(piece, onFrame);
      }
      cursor = end + 2;
    }

    if (isAborted()) return;
    const remainder = cursor === 0 ? normalized : normalized.slice(cursor);
    if (remainder.length > 0) {
      pendingChunks.push(remainder);
      endsWithNewline = remainder.charCodeAt(remainder.length - 1) === 10;
    } else {
      endsWithNewline = false;
    }
  };

  return { push };
}

type Receive = (payload: unknown, signal: AbortSignal) => void;
interface Subscription {
  receive: Receive;
  poll: (signal: AbortSignal) => Promise<unknown>;
  interval: () => number;
  refreshOnEvent?: (payload: unknown) => boolean;
  onError?: (error: unknown) => void;
}
type StreamConnection = (
  connection: CustomServerConnection,
  topics: MobileCustomEventTopic[],
  signal: AbortSignal,
  deliver: (topic: MobileCustomEventTopic, payload: unknown) => void,
) => Promise<void>;

const openStream: StreamConnection = async (connection, topics, signal, deliver) => {
  await consumeMobileEventStream({
    connection,
    pathname: "/api/custom/events?topics=" + encodeURIComponent(topics.join(",")),
    signal,
    onFrame(event, data) {
      const message = parseMobileCustomEventMessage(event, data);
      if (message) deliver(message.topic, message.payload);
    },
  });
};

export async function consumeMobileEventStream({
  connection,
  pathname,
  signal,
  fetchImpl,
  onFrame,
}: {
  connection: CustomServerConnection;
  pathname: string;
  signal: AbortSignal;
  fetchImpl?: typeof globalThis.fetch | undefined;
  onFrame: (event: string, data: string) => void;
}): Promise<void> {
  const controller = new AbortController();
  const stop = () => controller.abort();
  signal.addEventListener("abort", stop, { once: true });
  let deadline = setTimeout(stop, 45_000);
  try {
    if (signal.aborted) return;
    const send = fetchImpl ?? (await import("expo/fetch").catch(() => null))?.fetch;
    if (!send) throw Object.assign(new Error("Streaming unavailable"), { status: 415 });
    const response = await fetchCustomApi({
      connection,
      pathname,
      method: "GET",
      headers: { Accept: "text/event-stream" },
      fetchImpl: send as typeof globalThis.fetch,
      timeoutMs: 0,
      signal: controller.signal,
    });
    if (!response.ok)
      throw Object.assign(new Error("HTTP " + response.status), { status: response.status });
    if (
      !response.body?.getReader ||
      !response.headers.get("content-type")?.includes("text/event-stream")
    )
      throw Object.assign(new Error("Streaming unavailable"), { status: 415 });
    const reader = response.body.getReader();
    const cancelReader = () => {
      void reader.cancel().catch(() => undefined);
    };
    controller.signal.addEventListener("abort", cancelReader, { once: true });
    const decode = new TextDecoder();
    const parser = createIncrementalSseFrameParser(onFrame, () => controller.signal.aborted);
    try {
      while (!controller.signal.aborted) {
        const { value, done } = await reader.read();
        if (done || controller.signal.aborted) break;
        clearTimeout(deadline);
        deadline = setTimeout(stop, 45_000);
        parser.push(decode.decode(value, { stream: true }));
      }
    } finally {
      controller.signal.removeEventListener("abort", cancelReader);
      reader.releaseLock();
    }
  } finally {
    clearTimeout(deadline);
    stop();
    signal.removeEventListener("abort", stop);
  }
}
export interface CustomEventsUnauthorizedError extends Error {
  readonly status: 401;
  readonly code: "unauthorized";
  readonly requiresReauth: true;
}

const UNAUTHORIZED_MESSAGE_RE = /\b401\b|\bunauthorized\b/i;

export function isCustomEventsAuthError(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  if ("status" in value && value.status === 401) return true;
  if ("statusCode" in value && value.statusCode === 401) return true;
  if ("requiresReauth" in value && value.requiresReauth === true) return true;
  if (
    "code" in value &&
    typeof value.code === "string" &&
    value.code.toLowerCase() === "unauthorized"
  ) {
    return true;
  }
  if (
    "errorCode" in value &&
    typeof value.errorCode === "string" &&
    value.errorCode.toLowerCase() === "unauthorized"
  ) {
    return true;
  }
  if (value instanceof Error && UNAUTHORIZED_MESSAGE_RE.test(value.message)) {
    return true;
  }
  return false;
}

function toUnauthorizedError(cause: unknown): CustomEventsUnauthorizedError {
  if (
    cause instanceof Error &&
    "status" in cause &&
    cause.status === 401 &&
    "code" in cause &&
    cause.code === "unauthorized" &&
    "requiresReauth" in cause &&
    cause.requiresReauth === true
  ) {
    return cause as CustomEventsUnauthorizedError;
  }
  const message =
    cause instanceof Error && cause.message.trim().length > 0
      ? cause.message
      : cause &&
          typeof cause === "object" &&
          "error" in cause &&
          typeof cause.error === "string" &&
          cause.error.trim().length > 0
        ? cause.error
        : "Unauthorized (HTTP 401)";
  return Object.assign(new Error(message), {
    status: 401 as const,
    code: "unauthorized" as const,
    requiresReauth: true as const,
  });
}

interface TopicState {
  listeners: Set<Subscription>;
  due: number;
  last?: unknown;
}
interface Host {
  topics: Map<MobileCustomEventTopic, TopicState>;
  stop: () => void;
  controller: AbortController;
  fallback: boolean;
  scheduled: boolean;
  authFailed: boolean;
  authError: CustomEventsUnauthorizedError | null;
}

export function createCustomEventsClient(deps: {
  open: StreamConnection | null;
  active: () => boolean;
  onActiveChange: (listener: () => void) => () => void;
}) {
  const hosts = new Map<string, Host>();
  return (connection: CustomServerConnection, topic: MobileCustomEventTopic, sub: Subscription) => {
    const key = JSON.stringify([
      connection.httpBaseUrl,
      connection.dpop?.environmentId,
      connection.authorizationHeader ?? connection.bearerToken ?? connection.dpop?.accessToken,
      connection.headers,
    ]);
    let host = hosts.get(key);
    function markAuthFailed(h: Host, cause: unknown) {
      if (h.authFailed) return;
      const authError = toUnauthorizedError(cause);
      h.authFailed = true;
      h.authError = authError;
      h.controller.abort();
      for (const state of h.topics.values()) {
        for (const listener of state.listeners) {
          listener.onError?.(authError);
        }
      }
    }
    function restart(h: Host) {
      h.controller.abort();
      if (h.authFailed) return;
      h.controller = new AbortController();
      const signal = h.controller.signal;
      if (!h.topics.size || !deps.active()) return;
      function deliver(t: MobileCustomEventTopic, payload: unknown) {
        if (signal.aborted) return;
        const state = h.topics.get(t);
        if (!state) return;
        state.last = payload;
        for (const listener of state.listeners) {
          try {
            listener.receive(payload, signal);
          } catch (error) {
            listener.onError?.(error);
          }
        }
      }
      async function poll() {
        const now = Date.now();
        await Promise.all(
          Array.from(h.topics, async ([t, state]) => {
            const first = state.listeners.values().next().value;
            if (!first || state.due > now || h.authFailed || signal.aborted) return;
            try {
              const payload = await first.poll(signal);
              if (signal.aborted || h.authFailed) return;
              deliver(t, payload);
              if (
                payload &&
                typeof payload === "object" &&
                "ok" in payload &&
                payload.ok === false &&
                isCustomEventsAuthError(payload)
              ) {
                markAuthFailed(h, payload);
                return;
              }
            } catch (error) {
              if (signal.aborted) return;
              if (isCustomEventsAuthError(error)) {
                markAuthFailed(h, error);
                return;
              }
              for (const listener of state.listeners) listener.onError?.(error);
            }
            state.due = Date.now() + Math.max(200, first.interval());
          }),
        );
        if (signal.aborted || h.authFailed) return;
        const delay = Math.max(
          0,
          Math.min(...Array.from(h.topics.values(), (s) => s.due)) - Date.now(),
        );
        const cancel = () => clearTimeout(timer);
        const timer = setTimeout(() => {
          signal.removeEventListener("abort", cancel);
          void poll();
        }, delay);
        signal.addEventListener("abort", cancel, { once: true });
      }
      for (const state of h.topics.values()) state.due = 0;
      const pending = new Set<MobileCustomEventTopic>();
      const dirty = new Set<MobileCustomEventTopic>();
      if (h.fallback || !deps.open) {
        void poll();
        return;
      }
      const open = deps.open;
      function receiveEvent(topic: MobileCustomEventTopic, payload: unknown) {
        const state = h.topics.get(topic);
        const first = state?.listeners.values().next().value;
        if (!first?.refreshOnEvent?.(payload)) {
          deliver(topic, payload);
          return;
        }
        if (pending.has(topic)) {
          dirty.add(topic);
          return;
        }
        pending.add(topic);
        void (async () => {
          try {
            do {
              dirty.delete(topic);
              const refreshed = await first.poll(signal);
              if (signal.aborted || h.authFailed) return;
              deliver(topic, refreshed);
              if (
                refreshed &&
                typeof refreshed === "object" &&
                "ok" in refreshed &&
                refreshed.ok === false &&
                isCustomEventsAuthError(refreshed)
              ) {
                markAuthFailed(h, refreshed);
                return;
              }
            } while (!signal.aborted && !h.authFailed && dirty.has(topic));
          } catch (error) {
            if (!signal.aborted) {
              if (isCustomEventsAuthError(error)) {
                markAuthFailed(h, error);
              } else {
                first.onError?.(error);
              }
            }
          } finally {
            pending.delete(topic);
          }
        })();
      }
      let retryDelay = 1000;
      async function connect() {
        try {
          await open(connection, [...h.topics.keys()].sort(), signal, (topic, payload) => {
            retryDelay = 1000;
            receiveEvent(topic, payload);
          });
        } catch (error) {
          if (signal.aborted) return;
          const status =
            error &&
            typeof error === "object" &&
            "status" in error &&
            typeof error.status === "number"
              ? error.status
              : null;
          if (status === 401 || isCustomEventsAuthError(error)) {
            markAuthFailed(h, error);
            return;
          }
          if (status === 404 || status === 415) {
            h.fallback = true;
            void poll();
            return;
          }
          for (const state of h.topics.values())
            for (const listener of state.listeners) listener.onError?.(error);
        }
        if (signal.aborted || h.authFailed) return;
        const cancel = () => clearTimeout(timer);
        const timer = setTimeout(() => {
          signal.removeEventListener("abort", cancel);
          void connect();
        }, retryDelay);
        signal.addEventListener("abort", cancel, { once: true });
        retryDelay = Math.min(30000, retryDelay * 2);
      }
      void connect();
    }
    if (!host) {
      const h: Host = {
        topics: new Map(),
        stop: () => {},
        controller: new AbortController(),
        fallback: false,
        scheduled: false,
        authFailed: false,
        authError: null,
      };
      let active = deps.active();
      h.stop = deps.onActiveChange(() => {
        const next = deps.active();
        if (next === active) return;
        active = next;
        restart(h);
      });
      hosts.set(key, h);
      host = h;
    }
    const current = host;
    const schedule = () => {
      if (current.scheduled || current.authFailed) return;
      current.scheduled = true;
      queueMicrotask(() => {
        current.scheduled = false;
        if (current.topics.size && !current.authFailed) restart(current);
      });
    };
    let state = current.topics.get(topic);
    if (!state) {
      state = { listeners: new Set(), due: 0 };
      current.topics.set(topic, state);
      schedule();
    }
    state.listeners.add(sub);
    if (current.authFailed && current.authError) {
      sub.onError?.(current.authError);
    } else if (state.last !== undefined && deps.active()) {
      sub.receive(state.last, current.controller.signal);
    }
    return () => {
      if (!state.listeners.delete(sub) || state.listeners.size) return;
      current.topics.delete(topic);
      if (current.topics.size) {
        schedule();
        return;
      }
      current.controller.abort();
      current.stop();
      hosts.delete(key);
    };
  };
}
export type SubscribeCustomEvents = ReturnType<typeof createCustomEventsClient>;

// Load the native lifecycle on first subscription. Pure HTTP consumers also run outside React Native.
let nativeClient: Promise<SubscribeCustomEvents> | undefined;
export const subscribeCustomEvents: SubscribeCustomEvents = (connection, topic, listener) => {
  nativeClient ??= import("../lib/appState").then(({ isAppActive, subscribeAppState }) =>
    createCustomEventsClient({
      open: openStream,
      active: isAppActive,
      onActiveChange: subscribeAppState,
    }),
  );
  let cancelled = false;
  let release: (() => void) | undefined;
  void nativeClient
    .then((subscribe) => {
      if (!cancelled) release = subscribe(connection, topic, listener);
    })
    .catch((error) => listener.onError?.(error));
  return () => {
    cancelled = true;
    release?.();
  };
};
