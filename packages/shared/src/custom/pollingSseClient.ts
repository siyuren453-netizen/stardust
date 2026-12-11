// @effect-diagnostics globalDate:off -- Polling deadlines use the same host clock as the SSE fallback expiry.
import { createSseClient, scheduleSseWork, type SseSelection } from "./sseClient.ts";

type Receive = (payload: unknown, signal: AbortSignal) => void;

interface Subscription {
  receive: Receive;
  poll: (signal: AbortSignal) => Promise<unknown>;
  interval: () => number;
  refreshOnEvent?: (payload: unknown) => boolean;
  onError?: (error: unknown) => void;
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

export type PollingSseConnection<Connection, Topic> = (
  connection: Connection,
  topics: Topic[],
  signal: AbortSignal,
  deliver: (topic: Topic, payload: unknown) => void,
) => Promise<void>;

function isPollAuthError(payload: unknown) {
  return (
    !!payload &&
    typeof payload === "object" &&
    "ok" in payload &&
    payload.ok === false &&
    isCustomEventsAuthError(payload)
  );
}

export function createPollingSseClient<Connection, Topic extends string>(options: {
  readonly key: (connection: Connection) => string;
  readonly open: PollingSseConnection<Connection, Topic> | null;
  readonly active: () => boolean;
  readonly onActiveChange: (listener: () => void) => () => void;
}) {
  type Selection = SseSelection<Topic, unknown, Subscription>;

  async function pollTopic(selection: Selection, topic: Topic, listener: Subscription) {
    const { signal } = selection;
    try {
      const payload = await listener.poll(signal);
      if (signal.aborted) return;
      selection.deliver(topic, payload);
      if (isPollAuthError(payload)) selection.stop(toUnauthorizedError(payload));
    } catch (error) {
      if (signal.aborted) return;
      if (isCustomEventsAuthError(error)) {
        selection.stop(toUnauthorizedError(error));
      } else {
        for (const subscriber of selection.listeners.get(topic) ?? []) subscriber.onError?.(error);
      }
    }
  }

  function pollFallback(selection: Selection) {
    const due = new Map<Topic, number>();
    async function poll() {
      const now = Date.now();
      await Promise.all(
        Array.from(selection.listeners, async ([topic, group]) => {
          const listener = group.values().next().value;
          if (!listener || (due.get(topic) ?? 0) > now || selection.signal.aborted) return;
          await pollTopic(selection, topic, listener);
          due.set(topic, Date.now() + Math.max(200, listener.interval()));
        }),
      );
      if (selection.signal.aborted) return;
      const next = Math.min(
        ...Array.from(selection.listeners.keys(), (topic) => due.get(topic) ?? 0),
      );
      scheduleSseWork(selection.signal, Math.max(0, next - Date.now()), () => void poll());
    }
    void poll();
  }

  const refreshes = new WeakMap<Selection, Map<Topic, { dirty: boolean }>>();
  function receiveEvent(selection: Selection, topic: Topic, payload: unknown) {
    if (selection.signal.aborted) return;
    selection.markHealthy();
    const listener = selection.listeners.get(topic)?.values().next().value;
    if (!listener?.refreshOnEvent?.(payload)) {
      selection.deliver(topic, payload);
      return;
    }
    let state = refreshes.get(selection);
    if (!state) {
      state = new Map();
      refreshes.set(selection, state);
    }
    const pending = state.get(topic);
    if (pending) {
      pending.dirty = true;
      return;
    }
    const refresh = { dirty: false };
    state.set(topic, refresh);
    const tasks = state;
    void (async () => {
      try {
        do {
          refresh.dirty = false;
          const current = selection.listeners.get(topic)?.values().next().value;
          if (!current) break;
          await pollTopic(selection, topic, current);
        } while (refresh.dirty && !selection.signal.aborted);
      } finally {
        tasks.delete(topic);
      }
    })();
  }

  const open = options.open;
  return createSseClient<Connection, string, Topic, unknown, Subscription>({
    key: options.key,
    orderTopics: (topics) => [...topics].sort(),
    active: options.active,
    onActiveChange: options.onActiveChange,
    initialRetryMs: 1_000,
    retainLatestOnRestart: true,
    connect:
      open &&
      ((connection, topics, selection) =>
        open(connection, topics, selection.signal, (topic, payload) =>
          receiveEvent(selection, topic, payload),
        )),
    fallback: pollFallback,
    classifyFailure(error) {
      if (isCustomEventsAuthError(error)) return "stop";
      if (
        error &&
        typeof error === "object" &&
        "status" in error &&
        (error.status === 404 || error.status === 405 || error.status === 415)
      )
        return "legacy";
      return "retry";
    },
    onMessage(listener, payload, signal) {
      try {
        listener.receive(payload, signal);
      } catch (error) {
        listener.onError?.(error);
      }
    },
    onFailure(listener, error) {
      listener.onError?.(isCustomEventsAuthError(error) ? toUnauthorizedError(error) : error);
    },
  });
}
