import {
  parseCustomEventMessage,
  type CustomEventTopic,
} from "@t3tools/shared/custom/custom-streams";
import { fetchCustomApi, type CustomServerConnection } from "./customHttp";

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
  topics: CustomEventTopic[],
  signal: AbortSignal,
  deliver: (topic: CustomEventTopic, payload: unknown) => void,
) => Promise<void>;

const openStream: StreamConnection = async (connection, topics, signal, deliver) => {
  const controller = new AbortController();
  const stop = () => controller.abort();
  signal.addEventListener("abort", stop, { once: true });
  let deadline = setTimeout(stop, 45_000);
  try {
    if (signal.aborted) return;
    const { fetch } = await import("expo/fetch");
    const response = await fetchCustomApi({
      connection,
      pathname: "/api/custom/events?topics=" + encodeURIComponent(topics.join(",")),
      method: "GET",
      headers: { Accept: "text/event-stream" },
      fetchImpl: fetch as typeof globalThis.fetch,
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
          let event = "";
          const data: string[] = [];
          for (const line of frame.split("\n")) {
            if (line.startsWith("event:")) event = line.slice(6).trim();
            if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
          }
          const message = parseCustomEventMessage(event, data.join("\n"));
          if (message) deliver(message.topic, message.payload);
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
interface TopicState {
  listeners: Set<Subscription>;
  due: number;
  last?: unknown;
}
interface Host {
  topics: Map<CustomEventTopic, TopicState>;
  stop: () => void;
  controller: AbortController;
  fallback: boolean;
  scheduled: boolean;
}

export function createCustomEventsClient(deps: {
  open: StreamConnection | null;
  active: () => boolean;
  onActiveChange: (listener: () => void) => () => void;
}) {
  const hosts = new Map<string, Host>();
  return (connection: CustomServerConnection, topic: CustomEventTopic, sub: Subscription) => {
    const key = JSON.stringify([
      connection.httpBaseUrl,
      connection.dpop?.environmentId,
      connection.authorizationHeader ?? connection.bearerToken ?? connection.dpop?.accessToken,
      connection.headers,
    ]);
    let host = hosts.get(key);
    function restart(h: Host) {
      h.controller.abort();
      h.controller = new AbortController();
      const signal = h.controller.signal;
      if (!h.topics.size || !deps.active()) return;
      function deliver(t: CustomEventTopic, payload: unknown) {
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
            if (!first || state.due > now) return;
            try {
              deliver(t, await first.poll(signal));
            } catch (error) {
              if (!signal.aborted)
                for (const listener of state.listeners) listener.onError?.(error);
            }
            state.due = Date.now() + Math.max(200, first.interval());
          }),
        );
        if (signal.aborted) return;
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
      const pending = new Set<CustomEventTopic>();
      const dirty = new Set<CustomEventTopic>();
      if (h.fallback || !deps.open) {
        void poll();
        return;
      }
      const open = deps.open;
      function receiveEvent(topic: CustomEventTopic, payload: unknown) {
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
              deliver(topic, await first.poll(signal));
            } while (!signal.aborted && dirty.has(topic));
          } catch (error) {
            if (!signal.aborted) first.onError?.(error);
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
          if (status === 404 || status === 415) {
            h.fallback = true;
            void poll();
            return;
          }
          for (const state of h.topics.values())
            for (const listener of state.listeners) listener.onError?.(error);
        }
        if (signal.aborted) return;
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
      if (current.scheduled) return;
      current.scheduled = true;
      queueMicrotask(() => {
        current.scheduled = false;
        if (current.topics.size) restart(current);
      });
    };
    let state = current.topics.get(topic);
    if (!state) {
      state = { listeners: new Set(), due: 0 };
      current.topics.set(topic, state);
      schedule();
    }
    state.listeners.add(sub);
    if (state.last !== undefined && deps.active())
      sub.receive(state.last, current.controller.signal);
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
