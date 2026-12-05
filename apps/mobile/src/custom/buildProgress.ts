import {
  buildProgressPollInterval,
  smoothBuildProgressEta,
  type BuildProgressItem,
} from "@t3tools/shared/custom/custom-streams";
export {
  smoothBuildProgressEta,
  shouldPollBuildProgress,
  type BuildProgressItem,
} from "@t3tools/shared/custom/custom-streams";
import { subscribeCustomEvents } from "./customEventsClient";
import type { EnvironmentId } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import { fetchCustomApi, type CustomServerConnection } from "./customHttp";

const jobsPath = "/api/custom/build-progress";

const Job = Schema.Struct({
  jobId: Schema.String,
  project: Schema.String,
  platform: Schema.String,
  version: Schema.String,
  label: Schema.optionalKey(Schema.String),
  stage: Schema.String,
  percent: Schema.Number,
  status: Schema.Literals(["running", "succeeded", "failed"]),
  startedAtMs: Schema.Number,
  updatedAtMs: Schema.Number,
  finishedAtMs: Schema.optionalKey(Schema.Number),
  estimatedTotalMs: Schema.NullOr(Schema.Number),
  estimatedRemainingMs: Schema.NullOr(Schema.Number),
  pid: Schema.optionalKey(Schema.Number),
  error: Schema.optionalKey(Schema.String),
});

const Status = Schema.Struct({
  ok: Schema.Literal(true),
  jobs: Schema.Array(Job),
  historyAvgDurationMs: Schema.Record(Schema.String, Schema.Number),
  serverNowMs: Schema.Number,
  updatedAt: Schema.String,
});

const decodeStatus = Schema.decodeUnknownSync(Status);
const decodeJobs = Schema.decodeUnknownSync(Schema.Array(Job));
const EMPTY_JOBS: readonly BuildProgressItem[] = [];
export function formatBuildProgressEta(eta: BuildProgressItem["eta"]): string {
  if (eta === null) return "估算中";
  if (eta.remainingMs < 1_000) return "即将完成";
  const seconds = Math.ceil(eta.remainingMs / 1_000);
  const minutes = Math.floor(seconds / 60);
  if (minutes === 0) return `约 ${seconds} 秒`;
  if (minutes < 60) return `约 ${minutes} 分 ${seconds % 60} 秒`;
  return `约 ${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分`;
}

export function formatBuildProgressPlatform(platform: string): string {
  switch (platform.toLowerCase()) {
    case "ios":
      return "iOS";
    case "android":
      return "Android";
    case "win32":
    case "windows":
      return "Windows";
    case "darwin":
    case "macos":
      return "macOS";
    case "linux":
      return "Linux";
    case "web":
      return "网页";
    default:
      return platform;
  }
}

async function fetchStatus(connection: CustomServerConnection, signal: AbortSignal) {
  const response = await fetchCustomApi({
    connection,
    pathname: `${jobsPath}/status`,
    method: "GET",
    signal,
  });
  if (!response.ok) throw new Error(`Build progress GET failed (${response.status})`);
  return decodeStatus(await response.json()).jobs;
}

async function dismissJob(connection: CustomServerConnection, jobId: string, signal: AbortSignal) {
  const response = await fetchCustomApi({
    connection,
    pathname: `${jobsPath}/jobs/${encodeURIComponent(jobId)}`,
    method: "DELETE",
    signal,
  });
  if (!response.ok) throw new Error(`Build progress DELETE failed (${response.status})`);
}

interface Subscription {
  readonly connection: CustomServerConnection;
  readonly onChange: () => void;
}

interface EnvironmentProgress {
  readonly subscriptions: Set<Subscription>;
  readonly dismissals: Map<string, AbortController>;
  items: readonly BuildProgressItem[];
  release?: () => void;
}

export function createBuildProgressStore(deps = { fetchStatus, dismissJob, now: Date.now }) {
  const environments = new Map<EnvironmentId, EnvironmentProgress>();

  function publish(entry: EnvironmentProgress, items: readonly BuildProgressItem[]) {
    const next = items.length > 0 ? items : EMPTY_JOBS;
    if (entry.items === next) return;
    entry.items = next;
    for (const subscriber of entry.subscriptions) subscriber.onChange();
  }

  function watch(entry: EnvironmentProgress, connection: CustomServerConnection) {
    entry.release = subscribeCustomEvents(connection, "build-progress", {
      interval: () => buildProgressPollInterval(entry.items),
      poll: async (signal) => ({ jobs: await deps.fetchStatus(connection, signal) }),
      receive: (payload) => {
        if (!payload || typeof payload !== "object" || !("jobs" in payload)) return;
        const jobs = decodeJobs(payload.jobs);
        const sampledAtMs = deps.now();
        const previousJobs = new Map(entry.items.map((item) => [item.job.jobId, item]));
        const items = jobs.map((job) => {
          const previous = previousJobs.get(job.jobId);
          return {
            job,
            eta:
              job.status === "running"
                ? smoothBuildProgressEta(
                    job.estimatedRemainingMs,
                    sampledAtMs,
                    previous?.job.startedAtMs === job.startedAtMs ? previous.eta : null,
                  )
                : null,
          };
        });
        items.sort(
          (a, b) =>
            Number(b.job.status === "running") - Number(a.job.status === "running") ||
            (b.job.finishedAtMs ?? b.job.startedAtMs) - (a.job.finishedAtMs ?? a.job.startedAtMs) ||
            a.job.jobId.localeCompare(b.job.jobId),
        );
        publish(entry, items);
      },
    });
  }
  return {
    getSnapshot: (environmentId: EnvironmentId | null) =>
      (environmentId === null ? undefined : environments.get(environmentId)?.items) ?? EMPTY_JOBS,

    subscribe(environmentId: EnvironmentId, subscription: Subscription) {
      let entry = environments.get(environmentId);
      if (entry === undefined) {
        entry = {
          subscriptions: new Set(),
          dismissals: new Map(),
          items: EMPTY_JOBS,
        };
        environments.set(environmentId, entry);
      }
      const current = entry;
      current.subscriptions.add(subscription);
      if (current.subscriptions.size === 1) watch(current, subscription.connection);

      return () => {
        if (!current.subscriptions.delete(subscription) || current.subscriptions.size > 0) return;
        current.release?.();
        for (const request of current.dismissals.values()) request.abort();
        environments.delete(environmentId);
      };
    },

    async dismiss(environmentId: EnvironmentId, jobId: string): Promise<boolean> {
      const entry = environments.get(environmentId);
      const subscriber = entry && Array.from(entry.subscriptions).at(-1);
      const item = entry?.items.find(({ job }) => job.jobId === jobId);
      if (!entry || !subscriber || !item || item.job.status === "running") return false;
      if (entry.dismissals.has(jobId)) return false;
      const request = new AbortController();
      entry.dismissals.set(jobId, request);
      try {
        await deps.dismissJob(subscriber.connection, jobId, request.signal);
        if (request.signal.aborted) return false;
        // A GET started before the DELETE could otherwise bring the dismissed row back.
        entry.release?.();
        publish(
          entry,
          entry.items.filter(({ job }) => job.jobId !== jobId),
        );
        watch(entry, subscriber.connection);
        return true;
      } catch {
        return false;
      } finally {
        entry.dismissals.delete(jobId);
      }
    },
  };
}

export const buildProgressStore = createBuildProgressStore();
