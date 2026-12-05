import { AuthOrchestrationReadScope, type EnvironmentId } from "@t3tools/contracts";

import type { uiText } from "../i18n";
import { subscribeAtomChanges } from "../rpc/atomRegistry";
import { environmentSession, sessionHasScope } from "../state/session";
import { fetchWebCustomApi } from "./customHttpClient";
import { parseHeavyLoadQueueSseFrames } from "./heavyLoadQueueClient";

const API_BASE = "/api/custom/build-progress";
const INITIAL_RETRY_MS = 1_500;
const MAX_RETRY_MS = 30_000;
const AUTH_RETRY_INITIAL_MS = 2_000;
const AUTH_RETRY_MAX_MS = 60_000;
const RECOVERY_DEBOUNCE_MS = 250;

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
  readonly sourceThreadId?: string;
  readonly artifactPath?: string;
  readonly tailError?: string;
}

export interface BuildProgressSnapshot {
  readonly jobs: readonly BuildProgressJob[];
  readonly history: readonly BuildProgressJob[];
  readonly historyAvgDurationMs: Readonly<Record<string, number>>;
  readonly serverNowMs: number;
  readonly updatedAt: string;
}

const MAX_BUILD_HISTORY_ITEMS = 20;

function parseSnapshot(value: unknown): BuildProgressSnapshot | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  const rawJobs = Array.isArray(record.jobs)
    ? (record.jobs as readonly BuildProgressJob[])
    : Array.isArray(record.builds)
      ? (record.builds as readonly BuildProgressJob[])
      : null;
  if (
    !rawJobs ||
    typeof record.serverNowMs !== "number" ||
    !Number.isFinite(record.serverNowMs) ||
    typeof record.updatedAt !== "string"
  ) {
    return null;
  }
  const historyAvgDurationMs =
    typeof record.historyAvgDurationMs === "object" && record.historyAvgDurationMs !== null
      ? (record.historyAvgDurationMs as Readonly<Record<string, number>>)
      : {};
  const history = Array.isArray(record.history)
    ? (record.history as readonly BuildProgressJob[]).slice(0, MAX_BUILD_HISTORY_ITEMS)
    : [];
  return {
    jobs: rawJobs,
    history,
    historyAvgDurationMs,
    serverNowMs: record.serverNowMs,
    updatedAt: record.updatedAt,
  };
}

type SnapshotListener = (snapshot: BuildProgressSnapshot, receivedAtMs: number) => void;

function createSubscription(environmentId: EnvironmentId) {
  const listeners = new Set<SnapshotListener>();
  const controller = new AbortController();
  const { signal } = controller;
  let latest: { snapshot: BuildProgressSnapshot; receivedAtMs: number } | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let retryDelayMs = INITIAL_RETRY_MS;
  let connecting = false;
  let endpointMissing = false;
  let authBlocked = false;
  let authFailureCount = 0;
  let lastAuthFailureAtMs: number | null = null;

  const scheduleReconnect = (delayMs: number) => {
    if (signal.aborted || endpointMissing || connecting) return;
    clearTimeout(retryTimer);
    retryTimer = setTimeout(() => {
      retryTimer = undefined;
      void connect();
    }, delayMs);
  };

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
          let payload: unknown;
          try {
            payload = JSON.parse(frame.data);
          } catch {
            continue;
          }
          const snapshot = parseSnapshot(payload);
          if (!snapshot) continue;
          retryDelayMs = INITIAL_RETRY_MS;
          authBlocked = false;
          authFailureCount = 0;
          lastAuthFailureAtMs = null;
          publish(snapshot);
        }
      }
    } finally {
      void reader.cancel().catch(() => undefined);
    }
  };

  const connect = async () => {
    if (signal.aborted || endpointMissing || connecting) return;
    connecting = true;
    try {
      const response = await fetchWebCustomApi(`${API_BASE}/events`, {
        environmentId,
        headers: { Accept: "text/event-stream" },
        signal,
      });
      if (response.ok && response.body && !signal.aborted) {
        authBlocked = false;
        authFailureCount = 0;
        lastAuthFailureAtMs = null;
        await readEvents(response.body);
      } else {
        void response.body?.cancel().catch(() => undefined);
        if (response.status === 404) {
          endpointMissing = true;
          return;
        }
        if (response.status === 401 || response.status === 403) {
          authBlocked = true;
          authFailureCount += 1;
          lastAuthFailureAtMs = Date.now();
          return;
        }
      }
    } catch {
      // A transient network or framing error can be recovered with a new full snapshot.
    } finally {
      connecting = false;
    }
    if (signal.aborted || endpointMissing || authBlocked) return;
    const delay = retryDelayMs;
    retryDelayMs = Math.min(MAX_RETRY_MS, retryDelayMs * 2);
    scheduleReconnect(delay);
  };

  const unsubscribeSession = subscribeAtomChanges(
    environmentSession.sessionStateAtom(environmentId),
    (session) => {
      if (signal.aborted || endpointMissing || !authBlocked) return;
      if (!sessionHasScope(session, AuthOrchestrationReadScope)) return;
      const backoffMs = Math.min(
        AUTH_RETRY_MAX_MS,
        AUTH_RETRY_INITIAL_MS * 2 ** Math.max(0, authFailureCount - 1),
      );
      const elapsedMs = lastAuthFailureAtMs === null ? backoffMs : Date.now() - lastAuthFailureAtMs;
      const delayMs =
        authFailureCount === 1
          ? RECOVERY_DEBOUNCE_MS
          : Math.max(RECOVERY_DEBOUNCE_MS, backoffMs - elapsedMs);
      authBlocked = false;
      scheduleReconnect(delayMs);
    },
  );

  const start = () => {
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
      unsubscribeSession();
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

export interface PushBuildArtifactResult {
  readonly ok: boolean;
  readonly error?: string;
}

export async function pushBuildArtifactToTransfer(
  jobId: string,
  environmentId: EnvironmentId,
): Promise<PushBuildArtifactResult> {
  try {
    const response = await fetchWebCustomApi(
      `${API_BASE}/${encodeURIComponent(jobId)}/push-transfer`,
      {
        method: "POST",
        environmentId,
        headers: { Accept: "application/json" },
      },
    );
    const payload = (await response.json().catch(() => null)) as {
      readonly ok?: boolean;
      readonly error?: string;
    } | null;
    if (!response.ok || payload?.ok === false) {
      return {
        ok: false,
        error:
          typeof payload?.error === "string" && payload.error.trim().length > 0
            ? payload.error.trim()
            : `HTTP ${response.status}`,
      };
    }
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

export function computeAggregateBuildTaskbarProgress(jobs: readonly BuildProgressJob[]): {
  readonly progress: number | null;
  readonly runningCount: number;
} {
  let totalPercent = 0;
  let runningCount = 0;
  for (const job of jobs) {
    if (job.status !== "running") continue;
    runningCount += 1;
    const clamped = Number.isFinite(job.percent) ? Math.min(100, Math.max(0, job.percent)) : 0;
    totalPercent += clamped;
  }
  if (runningCount === 0) {
    return { progress: null, runningCount: 0 };
  }
  const averageFraction = Math.round((totalPercent / (runningCount * 100)) * 1_000) / 1_000;
  return { progress: averageFraction, runningCount };
}

export const PREPARING_STAGE_STALE_MS = 60_000;

export function computeLiveRemainingMs(job: BuildProgressJob, elapsedSinceSnapshotMs: number) {
  if (job.status !== "running" || job.estimatedRemainingMs === null) return null;
  return Math.max(0, job.estimatedRemainingMs - Math.max(0, elapsedSinceSnapshotMs));
}

export function computeLiveElapsedMs(
  job: BuildProgressJob,
  serverNowMs: number,
  elapsedSinceSnapshotMs: number,
): number {
  const endAtMs =
    job.status === "running"
      ? Math.max(serverNowMs, job.updatedAtMs) + Math.max(0, elapsedSinceSnapshotMs)
      : (job.finishedAtMs ?? job.updatedAtMs);
  return Math.max(0, endAtMs - job.startedAtMs);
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

export function formatBuildDurationMs(durationMs: number, text: typeof uiText): string {
  return formatDuration(Math.max(0, Math.floor(durationMs / 1_000)), text);
}

export function formatBuildEta(remainingMs: number, text: typeof uiText): string {
  return formatDuration(Math.ceil(remainingMs / 1_000), text);
}

export function formatBuildElapsed(
  startedAtMs: number,
  endAtMs: number,
  text: typeof uiText,
): string {
  return formatBuildDurationMs(endAtMs - startedAtMs, text);
}
