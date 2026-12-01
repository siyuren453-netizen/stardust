import type { EnvironmentId } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import { fetchCustomApi, type CustomServerConnection } from "./customHttp";

const PEER_DISPATCH_API_BASE = "/api/custom/peer-dispatch";

export const PEER_DISPATCH_IDLE_POLL_MS = 10_000;
export const PEER_DISPATCH_ACTIVE_POLL_MS = 3_000;

const ActivePeerWaitStatusSchema = Schema.Literals(["dispatched", "waiting", "waking"]);

const ActivePeerWaitSchema = Schema.Struct({
  taskId: Schema.String,
  roundId: Schema.String,
  sourceThreadId: Schema.String,
  sourceTitle: Schema.String,
  targetThreadId: Schema.String,
  targetTitle: Schema.String,
  status: ActivePeerWaitStatusSchema,
  depth: Schema.Number,
  maxDepth: Schema.Number,
  summary: Schema.String,
  createdAtMs: Schema.Number,
  updatedAtMs: Schema.Number,
});

const WaitsResponseSchema = Schema.Struct({
  ok: Schema.Literal(true),
  waits: Schema.Array(ActivePeerWaitSchema),
  serverNowMs: Schema.Number,
  updatedAt: Schema.String,
});

const UnwatchResponseSchema = Schema.Struct({
  ok: Schema.Literal(true),
  removed: Schema.Boolean,
  waits: Schema.Array(ActivePeerWaitSchema),
  serverNowMs: Schema.Number,
  updatedAt: Schema.String,
});

const decodeWaitsResponse = Schema.decodeUnknownSync(WaitsResponseSchema);
const decodeUnwatchResponse = Schema.decodeUnknownSync(UnwatchResponseSchema);

export type ActivePeerWaitStatus = typeof ActivePeerWaitStatusSchema.Type;
export type ActivePeerWait = typeof ActivePeerWaitSchema.Type;
export type MobilePeerWaitsResponse = typeof WaitsResponseSchema.Type;
export type UnwatchMobilePeerWaitResponse = typeof UnwatchResponseSchema.Type;

export interface MobilePeerWaitsSnapshot {
  readonly waits: readonly ActivePeerWait[];
  readonly serverNowMs: number;
  readonly fetchedAtMs: number;
  readonly updatedAt: string;
}

const EMPTY_WAITS: readonly ActivePeerWait[] = [];
const EMPTY_SNAPSHOT: MobilePeerWaitsSnapshot = {
  waits: EMPTY_WAITS,
  serverNowMs: 0,
  fetchedAtMs: 0,
  updatedAt: "",
};

export function shouldPollMobilePeerWaits(input: {
  readonly appActive: boolean;
  readonly focused: boolean;
  readonly visible: boolean;
  readonly hasConnection: boolean;
}): boolean {
  return input.appActive && input.focused && input.visible && input.hasConnection;
}

export function resolveMobilePeerWaitsPollIntervalMs(waits: readonly ActivePeerWait[]): number {
  return waits.length > 0 ? PEER_DISPATCH_ACTIVE_POLL_MS : PEER_DISPATCH_IDLE_POLL_MS;
}

export interface WaitJumpTarget {
  readonly threadId: string;
  readonly label: string;
  readonly role: "source" | "target";
}

export function resolveWaitJumpTargets(
  wait: ActivePeerWait,
  currentThreadId?: string | null,
): readonly WaitJumpTarget[] {
  const current = currentThreadId?.trim() ?? "";
  const sourceId = wait.sourceThreadId.trim();
  const targetId = wait.targetThreadId.trim();
  const sourceLabel = wait.sourceTitle.trim() || sourceId;
  const targetLabel = wait.targetTitle.trim() || targetId;
  const targets: WaitJumpTarget[] = [];

  const pushUnique = (entry: WaitJumpTarget) => {
    if (!entry.threadId || entry.threadId === current) return;
    if (targets.some((item) => item.threadId === entry.threadId)) return;
    targets.push(entry);
  };

  if (current && current === sourceId) {
    pushUnique({ threadId: targetId, label: targetLabel, role: "target" });
    return targets;
  }
  if (current && current === targetId) {
    pushUnique({ threadId: sourceId, label: sourceLabel, role: "source" });
    return targets;
  }

  pushUnique({ threadId: targetId, label: targetLabel, role: "target" });
  pushUnique({ threadId: sourceId, label: sourceLabel, role: "source" });
  return targets;
}

export function resolvePrimaryWaitJumpThreadId(
  wait: ActivePeerWait,
  currentThreadId?: string | null,
): string | null {
  return resolveWaitJumpTargets(wait, currentThreadId)[0]?.threadId ?? null;
}

export function filterWaitsForThread(
  waits: readonly ActivePeerWait[],
  threadId: string | null | undefined,
): readonly ActivePeerWait[] {
  const normalized = threadId?.trim();
  if (!normalized || waits.length === 0) return EMPTY_WAITS;
  const matched = waits.filter(
    (wait) => wait.sourceThreadId === normalized || wait.targetThreadId === normalized,
  );
  return matched.length > 0 ? matched : EMPTY_WAITS;
}

export function formatMobileWaitElapsed(createdAtMs: number, nowMs: number): string {
  if (!Number.isFinite(createdAtMs) || createdAtMs <= 0 || !Number.isFinite(nowMs)) {
    return "0秒";
  }
  const totalSeconds = Math.max(0, Math.floor((nowMs - createdAtMs) / 1_000));
  if (totalSeconds < 60) return `${totalSeconds}秒`;
  const totalMinutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (totalMinutes < 60) {
    return `${totalMinutes}分${String(seconds).padStart(2, "0")}秒`;
  }
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${hours}小时${String(minutes).padStart(2, "0")}分`;
}

export function formatMobileWaitStatus(status: ActivePeerWaitStatus): string {
  switch (status) {
    case "dispatched":
      return "已派发";
    case "waiting":
      return "等待回复";
    case "waking":
      return "唤醒中";
  }
}

function sortWaits(waits: readonly ActivePeerWait[]): readonly ActivePeerWait[] {
  if (waits.length === 0) return EMPTY_WAITS;
  return [...waits].sort(
    (a, b) => a.createdAtMs - b.createdAtMs || a.taskId.localeCompare(b.taskId),
  );
}

export async function fetchMobilePeerWaits(
  connection: CustomServerConnection,
  signal?: AbortSignal,
): Promise<MobilePeerWaitsResponse> {
  const response = await fetchCustomApi({
    connection,
    pathname: `${PEER_DISPATCH_API_BASE}/waits`,
    method: "GET",
    signal,
  });
  if (!response.ok) {
    throw new Error(`Peer dispatch waits GET failed (${response.status})`);
  }
  return decodeWaitsResponse(await response.json());
}

export async function unwatchMobilePeerWait(
  connection: CustomServerConnection,
  taskId: string,
  signal?: AbortSignal,
): Promise<UnwatchMobilePeerWaitResponse> {
  const response = await fetchCustomApi({
    connection,
    pathname: `${PEER_DISPATCH_API_BASE}/tasks/${encodeURIComponent(taskId)}/unwatch`,
    method: "POST",
    signal,
  });
  if (!response.ok) {
    throw new Error(`Peer dispatch unwatch POST failed (${response.status})`);
  }
  return decodeUnwatchResponse(await response.json());
}

interface Subscription {
  readonly connection: CustomServerConnection;
  readonly onChange: () => void;
}

interface EnvironmentWaitsState {
  readonly subscriptions: Set<Subscription>;
  readonly unwatching: Map<string, AbortController>;
  snapshot: MobilePeerWaitsSnapshot;
  timer: ReturnType<typeof setTimeout> | undefined;
  request: AbortController | undefined;
}

export interface MobilePeerWaitsStoreDeps {
  readonly fetchWaits: (
    connection: CustomServerConnection,
    signal?: AbortSignal,
  ) => Promise<MobilePeerWaitsResponse>;
  readonly unwatchWait: (
    connection: CustomServerConnection,
    taskId: string,
    signal?: AbortSignal,
  ) => Promise<UnwatchMobilePeerWaitResponse>;
  readonly now: () => number;
}

export function createMobilePeerWaitsStore(
  deps: MobilePeerWaitsStoreDeps = {
    fetchWaits: fetchMobilePeerWaits,
    unwatchWait: unwatchMobilePeerWait,
    now: Date.now,
  },
) {
  const environments = new Map<EnvironmentId, EnvironmentWaitsState>();

  function publish(
    entry: EnvironmentWaitsState,
    payload: Pick<MobilePeerWaitsResponse, "waits" | "serverNowMs" | "updatedAt">,
  ) {
    const sorted = sortWaits(payload.waits);
    if (sorted.length === 0) {
      if (entry.snapshot === EMPTY_SNAPSHOT) return;
      entry.snapshot = EMPTY_SNAPSHOT;
      for (const subscriber of entry.subscriptions) subscriber.onChange();
      return;
    }
    entry.snapshot = {
      waits: sorted,
      serverNowMs: payload.serverNowMs,
      fetchedAtMs: deps.now(),
      updatedAt: payload.updatedAt,
    };
    for (const subscriber of entry.subscriptions) subscriber.onChange();
  }

  function stopPoll(entry: EnvironmentWaitsState) {
    clearTimeout(entry.timer);
    entry.timer = undefined;
    entry.request?.abort();
    entry.request = undefined;
  }

  function scheduleNextPoll(entry: EnvironmentWaitsState) {
    if (entry.subscriptions.size === 0) return;
    clearTimeout(entry.timer);
    entry.timer = setTimeout(
      () => void poll(entry),
      resolveMobilePeerWaitsPollIntervalMs(entry.snapshot.waits),
    );
  }

  async function poll(entry: EnvironmentWaitsState) {
    entry.timer = undefined;
    const subscriber = Array.from(entry.subscriptions).at(-1);
    if (!subscriber) return;
    const request = new AbortController();
    entry.request = request;
    try {
      const response = await deps.fetchWaits(subscriber.connection, request.signal);
      if (request.signal.aborted || entry.request !== request) return;
      publish(entry, response);
    } catch {
      // Transient fetch failures keep the last snapshot until the next scheduled poll.
    } finally {
      if (entry.request === request && !request.signal.aborted) {
        entry.request = undefined;
        scheduleNextPoll(entry);
      }
    }
  }

  return {
    getSnapshot: (environmentId: EnvironmentId | null): MobilePeerWaitsSnapshot =>
      (environmentId === null ? undefined : environments.get(environmentId)?.snapshot) ??
      EMPTY_SNAPSHOT,

    subscribe(environmentId: EnvironmentId, subscription: Subscription) {
      let entry = environments.get(environmentId);
      if (entry === undefined) {
        entry = {
          subscriptions: new Set(),
          unwatching: new Map(),
          snapshot: EMPTY_SNAPSHOT,
          timer: undefined,
          request: undefined,
        };
        environments.set(environmentId, entry);
      }
      const current = entry;
      current.subscriptions.add(subscription);
      if (current.subscriptions.size === 1) void poll(current);

      return () => {
        if (!current.subscriptions.delete(subscription) || current.subscriptions.size > 0) return;
        stopPoll(current);
        for (const request of current.unwatching.values()) request.abort();
        current.unwatching.clear();
        environments.delete(environmentId);
      };
    },

    async unwatch(environmentId: EnvironmentId, taskId: string): Promise<boolean> {
      const entry = environments.get(environmentId);
      const subscriber = entry && Array.from(entry.subscriptions).at(-1);
      if (!entry || !subscriber) return false;
      if (entry.unwatching.has(taskId)) return false;
      const request = new AbortController();
      entry.unwatching.set(taskId, request);
      try {
        const response = await deps.unwatchWait(subscriber.connection, taskId, request.signal);
        if (request.signal.aborted) return false;
        // Abort any older in-flight GET so it cannot resurrect the cancelled wait.
        stopPoll(entry);
        publish(entry, response);
        scheduleNextPoll(entry);
        return true;
      } catch {
        return false;
      } finally {
        entry.unwatching.delete(taskId);
      }
    },
  };
}

export const mobilePeerWaitsStore = createMobilePeerWaitsStore();
