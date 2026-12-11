import { createChildThreadApprovalsAtom } from "@t3tools/client-runtime/state/thread-requests";
import { useAtomValue } from "@effect/atom-react";
import { enabledEnvironmentIds } from "@t3tools/client-runtime/state/connections";
import {
  createEnvironmentThreadDetailAtoms,
  createEnvironmentThreadShellAtoms,
  createEnvironmentThreadStateAtoms,
  EMPTY_ENVIRONMENT_THREAD_STATE,
  type EnvironmentThreadState,
  createOlderSettledThreadAtoms,
  createThreadEnvironmentAtoms,
  createThreadFamilyAtoms,
} from "@t3tools/client-runtime/state/threads";
import {
  isListedThreadLineage,
  type EnvironmentId,
  type OrchestrationV2ThreadShell,
  type ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";

import { environmentCatalog } from "../connection/catalog";
import { connectionAtomRuntime } from "../connection/runtime";
import { serverEnvironment } from "./server";
import { environmentShell } from "./shell";

export const threadFamilies = createThreadFamilyAtoms(
  connectionAtomRuntime,
  environmentShell.stateAtom,
);
export const olderSettledThreads = createOlderSettledThreadAtoms(
  connectionAtomRuntime,
  environmentShell.stateAtom,
);
export const threadEnvironment = createThreadEnvironmentAtoms(
  connectionAtomRuntime,
  threadFamilies.snapshotAtom,
  environmentShell.statusAtom,
);
const environmentThreads = createEnvironmentThreadStateAtoms(connectionAtomRuntime);
export const environmentThreadStateAtom = environmentThreads.stateAtom;
export const environmentThreadDetails = createEnvironmentThreadDetailAtoms(
  environmentThreads.stateAtom,
);
export const environmentThreadShells = createEnvironmentThreadShellAtoms({
  catalogValueAtom: environmentCatalog.catalogValueAtom,
  snapshotAtom: threadEnvironment.snapshotAtom,
  hiddenThreadTagsAtom: serverEnvironment.hiddenThreadTagsAtom,
});
export const childThreadApprovalsAtom = createChildThreadApprovalsAtom({
  childThreadInputsAtom: environmentThreadShells.childThreadInputsAtom,
  pendingRequestsAtom: environmentThreadDetails.pendingRequestsAtom,
});

const EMPTY_THREAD_STATE_ATOM = Atom.make(AsyncResult.success(EMPTY_ENVIRONMENT_THREAD_STATE)).pipe(
  Atom.withLabel("web-environment-thread:empty"),
);

export function useEnvironmentThread(
  environmentId: EnvironmentId | null,
  threadId: ThreadId | null,
): EnvironmentThreadState {
  const result = useAtomValue(
    environmentId !== null && threadId !== null
      ? environmentThreads.stateAtom(environmentId, threadId)
      : EMPTY_THREAD_STATE_ATOM,
  );
  const state = AsyncResult.getOrElse(result, () => EMPTY_ENVIRONMENT_THREAD_STATE);
  return state;
}

const isRunning = (status: string) =>
  status === "preparing" || status === "queued" || status === "starting" || status === "running";

export const MAX_BACKGROUND_RUNNING_KEEP_ALIVE = 6;

type KeepAliveThreadCandidate = Pick<OrchestrationV2ThreadShell, "id" | "status"> &
  Partial<
    Pick<
      OrchestrationV2ThreadShell,
      | "lineage"
      | "delegatedFrom"
      | "activityRunStartedAt"
      | "latestRunStartedAt"
      | "latestRunRequestedAt"
      | "createdAt"
    >
  >;

interface RunningThreadCandidate {
  readonly id: ThreadId;
  readonly startedAtMs: number;
}

function isBackgroundChildThread(thread: KeepAliveThreadCandidate): boolean {
  if (thread.delegatedFrom != null) return true;
  const { lineage } = thread;
  if (lineage === undefined) return false;
  return (
    !isListedThreadLineage(lineage) ||
    (lineage.parentThreadId !== null && lineage.relationshipToParent !== "fork")
  );
}

function getRunningThreadStartedAtMs(thread: KeepAliveThreadCandidate): number {
  const timestamp =
    thread.activityRunStartedAt ??
    thread.latestRunStartedAt ??
    thread.latestRunRequestedAt ??
    thread.createdAt;
  return timestamp != null ? DateTime.toEpochMillis(timestamp) : 0;
}

function runningCandidatesEqual(
  a: ReadonlyArray<RunningThreadCandidate>,
  b: ReadonlyArray<RunningThreadCandidate>,
): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const left = a[i];
    const right = b[i];
    if (!left || !right || left.id !== right.id || left.startedAtMs !== right.startedAtMs) {
      return false;
    }
  }
  return true;
}

type KeptThreads = ReadonlyMap<EnvironmentId, ReadonlySet<ThreadId>>;

function isDetailDone<E>(result: AsyncResult.AsyncResult<EnvironmentThreadState, E>): boolean {
  if (!AsyncResult.isSuccess(result)) return true;
  const { status, data, error } = result.value;
  if (status === "deleted" || Option.isSome(error)) return true;
  return (
    status === "live" &&
    !Option.exists(data, (thread) => thread.runs.some((run) => isRunning(run.status)))
  );
}

/** Keeps top-level running threads (up to a cap) and draining stopped threads mounted until live-stopped. */
export function createRunningThreadKeepAliveAtom<E>(input: {
  readonly environmentIdsAtom: Atom.Atom<ReadonlyArray<EnvironmentId>>;
  readonly threadsAtom: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<ReadonlyArray<KeepAliveThreadCandidate>>;
  readonly stateAtom: (
    environmentId: EnvironmentId,
    threadId: ThreadId,
  ) => Atom.Atom<AsyncResult.AsyncResult<EnvironmentThreadState, E>>;
  readonly maxKeepAliveThreads?: number;
}) {
  const limit = Math.max(0, input.maxKeepAliveThreads ?? MAX_BACKGROUND_RUNNING_KEEP_ALIVE);
  const runningThreadCandidatesAtom = Atom.family((environmentId: EnvironmentId) => {
    let previous: ReadonlyArray<RunningThreadCandidate> = [];
    return Atom.make((get) => {
      const running = get(input.threadsAtom(environmentId)).flatMap((thread) =>
        isRunning(thread.status) && !isBackgroundChildThread(thread)
          ? [{ id: thread.id, startedAtMs: getRunningThreadStartedAtMs(thread) }]
          : [],
      );
      if (runningCandidatesEqual(previous, running)) return previous;
      previous = running;
      return running;
    }).pipe(Atom.withLabel(`web-running-thread-ids:${environmentId}`));
  });

  return Atom.make((get): KeptThreads => {
    const previous = Option.getOrUndefined(get.self<KeptThreads>());
    const environmentIds = get(input.environmentIdsAtom);
    const kept = new Map<EnvironmentId, Set<ThreadId>>();
    const runningPool: Array<{
      readonly environmentId: EnvironmentId;
      readonly id: ThreadId;
      readonly startedAtMs: number;
      readonly order: number;
    }> = [];
    let order = 0;
    for (const environmentId of environmentIds) {
      kept.set(environmentId, new Set());
      for (const candidate of get(runningThreadCandidatesAtom(environmentId))) {
        runningPool.push({
          environmentId,
          id: candidate.id,
          startedAtMs: candidate.startedAtMs,
          order: order++,
        });
      }
    }

    runningPool.sort((a, b) => b.startedAtMs - a.startedAtMs || a.order - b.order);
    let totalKept = 0;
    for (const entry of runningPool) {
      if (totalKept >= limit) break;
      const bucket = kept.get(entry.environmentId);
      if (!bucket || bucket.has(entry.id)) continue;
      bucket.add(entry.id);
      totalKept += 1;
    }

    for (const environmentId of environmentIds) {
      const threadIds = kept.get(environmentId);
      if (!threadIds) continue;
      for (const threadId of previous?.get(environmentId) ?? []) {
        if (threadIds.has(threadId)) continue;
        if (totalKept >= limit) break;
        const stateAtom = input.stateAtom(environmentId, threadId);
        // A get dependency would hold stopped streams open until another change rebuilds this atom.
        if (isDetailDone(get.once(stateAtom))) continue;
        threadIds.add(threadId);
        totalKept += 1;
        get.subscribe(stateAtom, (state) => {
          if (isDetailDone(state)) get.refreshSelf();
        });
      }
      for (const threadId of threadIds) get.mount(input.stateAtom(environmentId, threadId));
    }
    return kept;
  }).pipe(Atom.withLabel("web-running-thread-keep-alive"));
}

export const runningThreadKeepAliveAtom = createRunningThreadKeepAliveAtom({
  environmentIdsAtom: Atom.map(environmentCatalog.catalogValueAtom, (catalog) => [
    ...enabledEnvironmentIds(catalog),
  ]),
  threadsAtom: environmentThreadShells.environmentThreadsAtom,
  stateAtom: environmentThreads.stateAtom,
});
