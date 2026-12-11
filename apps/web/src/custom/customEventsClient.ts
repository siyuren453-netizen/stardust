import type { EnvironmentId } from "@t3tools/contracts";
import {
  CUSTOM_EVENT_TOPICS,
  parseCustomEventMessage,
  type CustomEventTopic,
  type CustomEventMessage,
} from "@t3tools/shared/custom/custom-streams";
import { readPrimaryEnvironmentId } from "../state/environments";
import { fetchWebCustomApi } from "./customHttpClient";
import { parseSseFrames } from "./customEventFrames";

interface Subscription {
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly topic: CustomEventTopic;
  readonly signal: AbortSignal;
  readonly onMessage: (
    payload: unknown,
    kind: CustomEventMessage["kind"],
    multiplexed: boolean,
  ) => void;
  readonly onOpen?: () => void;
  readonly onReconnect?: () => void;
}
type Outcome = "legacy" | number;
interface Listener {
  input: Subscription;
  finish: (outcome: Outcome) => void;
}

const STREAM_IDLE_TIMEOUT_MS = 45_000;
const LEGACY_HOST_TTL_MS = 60_000;

async function readFrames(
  body: ReadableStream<Uint8Array>,
  requestController: AbortController,
  onFrame: (event: string, data: string) => void,
) {
  const { signal } = requestController;
  const reader = body.getReader();
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  const clearIdleTimer = () => {
    if (idleTimer !== undefined) {
      clearTimeout(idleTimer);
      idleTimer = undefined;
    }
  };
  const cancel = () => {
    clearIdleTimer();
    void reader.cancel().catch(() => undefined);
  };
  const resetIdleTimer = () => {
    clearIdleTimer();
    if (signal.aborted) return;
    idleTimer = setTimeout(() => {
      idleTimer = undefined;
      requestController.abort();
    }, STREAM_IDLE_TIMEOUT_MS);
  };
  signal.addEventListener("abort", cancel, { once: true });
  const decoder = new TextDecoder();
  let carry = "";
  try {
    resetIdleTimer();
    while (!signal.aborted) {
      const chunk = await reader.read();
      if (chunk.done || signal.aborted) break;
      if (chunk.value.byteLength > 0) resetIdleTimer();
      const parsed = parseSseFrames(decoder.decode(chunk.value, { stream: true }), carry);
      carry = parsed.rest;
      for (const frame of parsed.events) {
        if (signal.aborted) break;
        onFrame(frame.event, frame.data);
      }
    }
  } finally {
    clearIdleTimer();
    signal.removeEventListener("abort", cancel);
    cancel();
    reader.releaseLock();
  }
}

function linkAbortController(parent: AbortSignal) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (parent.aborted) {
    controller.abort();
  } else {
    parent.addEventListener("abort", abort, { once: true });
  }
  return {
    controller,
    cleanup: () => parent.removeEventListener("abort", abort),
  };
}

async function openStream(path: string, environmentId: EnvironmentId | null, signal: AbortSignal) {
  return fetchWebCustomApi(path, {
    environmentId,
    signal,
    timeoutMs: 0,
    cache: "no-store",
    headers: { Accept: "text/event-stream" },
  });
}

async function consumeLegacy(input: Subscription, environmentId: EnvironmentId | null) {
  const { controller: requestController, cleanup } = linkAbortController(input.signal);
  try {
    const response = await openStream(
      `/api/custom/${input.topic}/events`,
      environmentId,
      requestController.signal,
    );
    if (!response.ok || !response.body || input.signal.aborted) {
      void response.body?.cancel().catch(() => undefined);
      return response.status;
    }
    input.onOpen?.();
    await readFrames(response.body, requestController, (event, data) => {
      const file = input.topic === "file-transfer";
      if (file ? event !== "ready" && event !== "change" : event !== "snapshot") return;
      let payload: unknown;
      try {
        payload = JSON.parse(data);
      } catch {
        return;
      }
      input.onMessage(payload, event === "change" ? "update" : "snapshot", false);
    });
    return response.status;
  } finally {
    cleanup();
  }
}

function isTransientStreamStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

const legacyHosts = new Map<EnvironmentId | null, number>();
const hosts = new Map<EnvironmentId | null, ReturnType<typeof createHost>>();

function isLegacyHost(environmentId: EnvironmentId | null): boolean {
  const expiresAt = legacyHosts.get(environmentId);
  if (expiresAt === undefined) return false;
  if (Date.now() >= expiresAt) {
    legacyHosts.delete(environmentId);
    return false;
  }
  return true;
}

function markLegacyHost(environmentId: EnvironmentId | null): void {
  legacyHosts.set(environmentId, Date.now() + LEGACY_HOST_TTL_MS);
}

function createHost(environmentId: EnvironmentId | null) {
  const listeners = new Set<Listener>();
  const latest = new Map<CustomEventTopic, CustomEventMessage>();
  let controller: AbortController | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let delay = 1_500;
  let selection = "";
  let open = false;

  const stop = () => {
    clearTimeout(retry);
    retry = undefined;
    controller?.abort();
    controller = undefined;
    latest.clear();
    open = false;
  };
  const reconcile = () => {
    const topics = CUSTOM_EVENT_TOPICS.filter((topic) =>
      Array.from(listeners).some(({ input }) => input.topic === topic),
    );
    const next =
      typeof document !== "undefined" && document.visibilityState === "hidden"
        ? ""
        : topics.join(",");
    if (selection === next) return;
    selection = next;
    stop();
    delay = 1_500;
    if (next) void connect(next);
  };
  const connect = async (topics: string) => {
    const attempt = new AbortController();
    controller = attempt;
    const { signal } = attempt;
    const { controller: requestController, cleanup } = linkAbortController(signal);
    try {
      const response = await openStream(
        `/api/custom/events?topics=${topics}`,
        environmentId,
        requestController.signal,
      );
      if (signal.aborted || !response.ok || !response.body) {
        void response.body?.cancel().catch(() => undefined);
        if (signal.aborted) return;
        if (response.status >= 400 && !isTransientStreamStatus(response.status)) {
          const legacy = response.status === 404 || response.status === 405;
          if (legacy) markLegacyHost(environmentId);
          for (const listener of listeners) listener.finish(legacy ? "legacy" : response.status);
          return;
        }
      } else {
        legacyHosts.delete(environmentId);
        open = true;
        for (const { input } of listeners) input.onOpen?.();
        await readFrames(response.body, requestController, (event, data) => {
          const message = parseCustomEventMessage(event, data);
          if (!message) return;
          delay = 1_500;
          latest.set(message.topic, message);
          for (const { input } of listeners) {
            if (input.topic === message.topic) input.onMessage(message.payload, message.kind, true);
          }
        });
      }
    } catch {
      // A fresh connection starts with a snapshot for each active topic.
    } finally {
      cleanup();
    }
    if (signal.aborted) return;
    open = false;
    latest.clear();
    for (const { input } of listeners) input.onReconnect?.();
    retry = setTimeout(() => {
      void connect(topics);
    }, delay);
    delay = Math.min(30_000, delay * 2);
  };
  if (typeof document !== "undefined") document.addEventListener?.("visibilitychange", reconcile);

  return (input: Subscription) =>
    new Promise<Outcome>((resolve) => {
      const finish = (outcome: Outcome) => {
        listeners.delete(listener);
        input.signal.removeEventListener("abort", abort);
        if (listeners.size === 0) {
          stop();
          selection = "";
          if (typeof document !== "undefined")
            document.removeEventListener?.("visibilitychange", reconcile);
          hosts.delete(environmentId);
        } else {
          queueMicrotask(reconcile);
        }
        resolve(outcome);
      };
      const abort = () => finish(0);
      const listener = { input, finish };
      listeners.add(listener);
      input.signal.addEventListener("abort", abort, { once: true });
      if (open && selection.split(",").includes(input.topic)) {
        input.onOpen?.();
        const message = latest.get(input.topic);
        if (message && !input.signal.aborted) input.onMessage(message.payload, message.kind, true);
      }
      queueMicrotask(reconcile);
    });
}

export async function consumeCustomEvents(input: Subscription): Promise<number> {
  if (input.signal.aborted) return 0;
  const environmentId = input.environmentId ?? readPrimaryEnvironmentId();
  if (!isLegacyHost(environmentId)) {
    const host = hosts.get(environmentId) ?? createHost(environmentId);
    hosts.set(environmentId, host);
    const result = await host(input);
    if (result !== "legacy" || input.signal.aborted) return result === "legacy" ? 0 : result;
  }
  return consumeLegacy(input, environmentId);
}
