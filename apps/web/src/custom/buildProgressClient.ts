import type { EnvironmentId } from "@t3tools/contracts";

import type { uiText } from "../i18n";
import { fetchWebCustomApi } from "./customHttpClient";
import { parseHeavyLoadQueueSseFrames } from "./heavyLoadQueueClient";

const API_BASE = "/api/custom/build-progress";
const INITIAL_RETRY_MS = 1_500;
const MAX_RETRY_MS = 30_000;

export interface BuildProgressJob {
  readonly jobId: string;
  readonly project: string;
  readonly platform: string;
  readonly version: string;
  readonly label?: string;
  readonly stage: string;
  readonly percent: number;
  readonly status: "running" | "succeeded" | "failed";
  readonly startedAtMs: number;
  readonly updatedAtMs: number;
  readonly finishedAtMs?: number;
  readonly estimatedTotalMs: number | null;
  readonly estimatedRemainingMs: number | null;
  readonly pid?: number;
  readonly error?: string;
}

interface BuildProgressSnapshot {
  readonly jobs: readonly BuildProgressJob[];
  readonly historyAvgDurationMs: Readonly<Record<string, number>>;
  readonly serverNowMs: number;
  readonly updatedAt: string;
}

function parseSnapshot(value: unknown): BuildProgressSnapshot | null {
  if (
    typeof value === "object" &&
    value !== null &&
    "jobs" in value &&
    Array.isArray(value.jobs) &&
    "historyAvgDurationMs" in value &&
    typeof value.historyAvgDurationMs === "object" &&
    value.historyAvgDurationMs !== null &&
    "serverNowMs" in value &&
    typeof value.serverNowMs === "number" &&
    Number.isFinite(value.serverNowMs) &&
    "updatedAt" in value &&
    typeof value.updatedAt === "string"
  ) {
    return value as BuildProgressSnapshot;
  }
  return null;
}

type SnapshotListener = (snapshot: BuildProgressSnapshot, receivedAtMs: number) => void;

function createSubscription(environmentId: EnvironmentId) {
  const listeners = new Set<SnapshotListener>();
  const controller = new AbortController();
  const { signal } = controller;
  let latest: { snapshot: BuildProgressSnapshot; receivedAtMs: number } | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let retryDelayMs = INITIAL_RETRY_MS;

  const publish = (snapshot: BuildProgressSnapshot) => {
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
          const payload: unknown = JSON.parse(frame.data);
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
    void fetchWebCustomApi(`${API_BASE}/status`, {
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

export function subscribeSharedBuildProgress(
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

export async function dismissBuildProgressJob(
  jobId: string,
  environmentId: EnvironmentId,
): Promise<boolean> {
  try {
    const response = await fetchWebCustomApi(`${API_BASE}/jobs/${encodeURIComponent(jobId)}`, {
      method: "DELETE",
      environmentId,
      headers: { Accept: "application/json" },
    });
    const payload: unknown = await response.json();
    const snapshot = response.ok ? parseSnapshot(payload) : null;
    if (!snapshot) return false;
    const subscription = subscriptions.get(environmentId);
    subscription?.publish(snapshot);
    return !(subscription?.getLatest()?.snapshot ?? snapshot).jobs.some(
      (job) => job.jobId === jobId,
    );
  } catch {
    return false;
  }
}

export function computeLiveRemainingMs(job: BuildProgressJob, elapsedSinceSnapshotMs: number) {
  if (job.status !== "running" || job.estimatedRemainingMs === null) return null;
  return Math.max(0, job.estimatedRemainingMs - Math.max(0, elapsedSinceSnapshotMs));
}

function formatDuration(seconds: number, text: typeof uiText): string {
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

export function formatBuildEta(remainingMs: number, text: typeof uiText): string {
  return formatDuration(Math.ceil(remainingMs / 1_000), text);
}

export function formatBuildElapsed(
  startedAtMs: number,
  endAtMs: number,
  text: typeof uiText,
): string {
  return formatDuration(Math.max(0, Math.floor((endAtMs - startedAtMs) / 1_000)), text);
}
