import type { EnvironmentId } from "@t3tools/contracts";

import type { uiText } from "../i18n";
import { fetchWebCustomApi } from "./customHttpClient";
import { parseHeavyLoadQueueSseFrames } from "./heavyLoadQueueClient";

const API_BASE = "/api/custom/peer-dispatch";
const INITIAL_RETRY_MS = 1_500;
const MAX_RETRY_MS = 30_000;

export interface ActivePeerWait {
  readonly taskId: string;
  readonly roundId: string;
  readonly sourceThreadId: string;
  readonly sourceTitle: string;
  readonly targetThreadId: string;
  readonly targetTitle: string;
  readonly status: "dispatched" | "waiting" | "waking";
  readonly depth: number;
  readonly maxDepth: number;
  readonly summary: string;
  readonly createdAtMs: number;
  readonly updatedAtMs: number;
}

interface PeerWaitsSnapshot {
  readonly waits: readonly ActivePeerWait[];
  readonly serverNowMs: number;
  readonly updatedAt: string;
}

function isWaitStatus(value: unknown): value is ActivePeerWait["status"] {
  return value === "dispatched" || value === "waiting" || value === "waking";
}

function isActivePeerWait(value: unknown): value is ActivePeerWait {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.taskId === "string" &&
    typeof candidate.roundId === "string" &&
    typeof candidate.sourceThreadId === "string" &&
    typeof candidate.sourceTitle === "string" &&
    typeof candidate.targetThreadId === "string" &&
    typeof candidate.targetTitle === "string" &&
    isWaitStatus(candidate.status) &&
    typeof candidate.depth === "number" &&
    Number.isFinite(candidate.depth) &&
    typeof candidate.maxDepth === "number" &&
    Number.isFinite(candidate.maxDepth) &&
    typeof candidate.summary === "string" &&
    typeof candidate.createdAtMs === "number" &&
    Number.isFinite(candidate.createdAtMs) &&
    typeof candidate.updatedAtMs === "number" &&
    Number.isFinite(candidate.updatedAtMs)
  );
}

function parseSnapshot(value: unknown): PeerWaitsSnapshot | null {
  if (
    typeof value === "object" &&
    value !== null &&
    (!("ok" in value) || value.ok === true) &&
    "waits" in value &&
    Array.isArray(value.waits) &&
    "serverNowMs" in value &&
    typeof value.serverNowMs === "number" &&
    Number.isFinite(value.serverNowMs) &&
    "updatedAt" in value &&
    typeof value.updatedAt === "string"
  ) {
    return {
      waits: value.waits.filter(isActivePeerWait),
      serverNowMs: value.serverNowMs,
      updatedAt: value.updatedAt,
    };
  }
  return null;
}

type SnapshotListener = (snapshot: PeerWaitsSnapshot, receivedAtMs: number) => void;

function createSubscription(environmentId: EnvironmentId) {
  const listeners = new Set<SnapshotListener>();
  const controller = new AbortController();
  const { signal } = controller;
  let latest: { snapshot: PeerWaitsSnapshot; receivedAtMs: number } | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let retryDelayMs = INITIAL_RETRY_MS;

  const publish = (snapshot: PeerWaitsSnapshot) => {
    if (signal.aborted || (latest && snapshot.serverNowMs < latest.snapshot.serverNowMs)) return;
    const receivedAtMs = Date.now();
    latest = { snapshot, receivedAtMs };
    for (const listener of listeners) listener(snapshot, receivedAtMs);
  };

  const readEvents = async (body: ReadableStream<Uint8Array>) => {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let carry = "";
    try {
      while (!signal.aborted) {
        const { done, value } = await reader.read();
        if (done) return;
        const parsed = parseHeavyLoadQueueSseFrames(decoder.decode(value, { stream: true }), carry);
        carry = parsed.rest;
        for (const frame of parsed.events) {
          if (frame.event !== "snapshot") continue;
          let payload: unknown;
          try {
            payload = JSON.parse(frame.data);
          } catch {
            continue;
          }
          const snapshot = parseSnapshot(payload);
          if (!snapshot) continue;
          retryDelayMs = INITIAL_RETRY_MS;
          publish(snapshot);
        }
      }
    } finally {
      void reader.cancel().catch(() => undefined);
    }
  };

  const connect = async () => {
    try {
      const response = await fetchWebCustomApi(`${API_BASE}/events`, {
        environmentId,
        headers: { Accept: "text/event-stream" },
        signal,
      });
      if (response.ok && response.body && !signal.aborted) {
        await readEvents(response.body);
      } else {
        void response.body?.cancel().catch(() => undefined);
        if ([401, 403, 404].includes(response.status)) return;
      }
    } catch {
      // A transient network or framing error can be recovered with a new full snapshot.
    }
    if (signal.aborted) return;
    retryTimer = setTimeout(() => void connect(), retryDelayMs);
    retryDelayMs = Math.min(MAX_RETRY_MS, retryDelayMs * 2);
  };

  const start = () => {
    void fetchWebCustomApi(`${API_BASE}/waits`, {
      environmentId,
      headers: { Accept: "application/json" },
      signal,
    })
      .then(async (response) => {
        if (!response.ok) {
          void response.body?.cancel().catch(() => undefined);
          return;
        }
        const snapshot = parseSnapshot(await response.json());
        if (snapshot && latest === null) publish(snapshot);
      })
      .catch(() => undefined);
    void connect();
  };

  return {
    listeners,
    publish,
    start,
    getLatest: () => latest,
    stop: () => {
      controller.abort();
      clearTimeout(retryTimer);
    },
  };
}

const subscriptions = new Map<EnvironmentId, ReturnType<typeof createSubscription>>();

export function subscribeSharedPeerWaits(
  environmentId: EnvironmentId,
  listener: SnapshotListener,
): () => void {
  let subscription = subscriptions.get(environmentId);
  if (!subscription) {
    subscription = createSubscription(environmentId);
    subscriptions.set(environmentId, subscription);
    subscription.start();
  }
  subscription.listeners.add(listener);
  const latest = subscription.getLatest();
  if (latest) listener(latest.snapshot, latest.receivedAtMs);
  return () => {
    subscription.listeners.delete(listener);
    if (subscription.listeners.size === 0) {
      subscriptions.delete(environmentId);
      subscription.stop();
    }
  };
}

export async function unwatchPeerWait(
  taskId: string,
  environmentId: EnvironmentId,
): Promise<boolean> {
  try {
    const response = await fetchWebCustomApi(
      `${API_BASE}/tasks/${encodeURIComponent(taskId)}/unwatch`,
      {
        method: "POST",
        environmentId,
        headers: { Accept: "application/json" },
      },
    );
    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined);
      return false;
    }
    const payload: unknown = await response.json();
    const snapshot = parseSnapshot(payload);
    if (!snapshot) return false;
    const subscription = subscriptions.get(environmentId);
    subscription?.publish(snapshot);
    return !(subscription?.getLatest()?.snapshot ?? snapshot).waits.some(
      (wait) => wait.taskId === taskId,
    );
  } catch {
    return false;
  }
}

export function formatWaitElapsed(createdAtMs: number, nowMs: number, text: typeof uiText): string {
  const seconds =
    Number.isFinite(createdAtMs) && Number.isFinite(nowMs)
      ? Math.max(0, Math.floor((nowMs - createdAtMs) / 1_000))
      : 0;
  const minutes = Math.floor(seconds / 60);
  const rest = String(seconds % 60).padStart(2, "0");
  if (minutes === 0) return text("{seconds}s", { seconds });
  if (minutes < 60) return text("{minutes}m {seconds}s", { minutes, seconds: rest });
  return text("{hours}h {minutes}m {seconds}s", {
    hours: Math.floor(minutes / 60),
    minutes: String(minutes % 60).padStart(2, "0"),
    seconds: rest,
  });
}
