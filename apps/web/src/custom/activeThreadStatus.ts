import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  threadRuntimeIsActive,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import { backgroundWorkHoldsCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";

import type { CustomCopyKey } from "./i18n/customText";

export type PersonalThreadStatusKind = "attention" | "running" | "error";

export interface PersonalThreadStatus {
  readonly kind: PersonalThreadStatusKind;
  readonly labelKey: CustomCopyKey;
}

export type ActiveThreadStatusInput = Pick<
  EnvironmentThreadShell,
  | "id"
  | "environmentId"
  | "projectId"
  | "title"
  | "updatedAt"
  | "deletedAt"
  | "archivedAt"
  | "settledOverride"
  | "hasPendingApprovals"
  | "hasPendingUserInput"
  | "pendingSubagentRequest"
  | "pendingGuestMessageCount"
  | "hasActionableProposedPlan"
  | "interactionMode"
  | "blockedOnThreadWait"
  | "pendingBackgroundTasks"
  | "latestRun"
  | "runtime"
>;

export interface ClassifiedActiveThread<
  T extends ActiveThreadStatusInput = EnvironmentThreadShell,
> {
  readonly thread: T;
  readonly status: PersonalThreadStatus;
}

export interface PersonalActiveThreadsSummary<
  T extends ActiveThreadStatusInput = EnvironmentThreadShell,
> {
  readonly attention: readonly ClassifiedActiveThread<T>[];
  readonly running: readonly ClassifiedActiveThread<T>[];
  readonly error: readonly ClassifiedActiveThread<T>[];
  readonly ordered: readonly ClassifiedActiveThread<T>[];
  readonly totalCount: number;
}

export function classifyPersonalActiveThread(
  thread: ActiveThreadStatusInput,
): PersonalThreadStatus | null {
  if (thread.deletedAt != null || thread.archivedAt != null) {
    return null;
  }

  if (thread.hasPendingApprovals || thread.pendingSubagentRequest === "approval") {
    return { kind: "attention", labelKey: "Needs approval" };
  }
  if (thread.hasPendingUserInput || thread.pendingSubagentRequest === "user_input") {
    return { kind: "attention", labelKey: "Needs answer" };
  }
  if (thread.interactionMode === "plan" && thread.hasActionableProposedPlan) {
    return { kind: "attention", labelKey: "Plan review" };
  }
  if ((thread.pendingGuestMessageCount ?? 0) > 0) {
    return { kind: "attention", labelKey: "Pending" };
  }

  if (threadRuntimeIsActive(thread.runtime)) {
    const runtimeStatus = thread.runtime?.status;
    if (runtimeStatus === "preparing" || runtimeStatus === "starting") {
      return { kind: "running", labelKey: "Starting" };
    }
    if (runtimeStatus === "queued") {
      return { kind: "running", labelKey: "Queued" };
    }
    if (runtimeStatus === "waiting" || thread.blockedOnThreadWait) {
      return { kind: "running", labelKey: "Waiting" };
    }
    return { kind: "running", labelKey: "Running" };
  }

  if (backgroundWorkHoldsCompletion(thread.pendingBackgroundTasks ?? [])) {
    return { kind: "running", labelKey: "Background" };
  }

  if (thread.settledOverride === "settled") {
    return null;
  }

  const runStatus = thread.latestRun?.status ?? null;
  const userCancelled =
    runStatus === "interrupted" || runStatus === "cancelled" || runStatus === "rolled_back";
  if (userCancelled || runStatus === "completed") {
    return null;
  }
  if (runStatus === "failed" || thread.runtime?.status === "failed") {
    return { kind: "error", labelKey: "Run failed" };
  }
  if (thread.runtime?.lastError != null) {
    return { kind: "error", labelKey: "Connection error" };
  }

  return null;
}

export function isPersonalActiveThread(thread: ActiveThreadStatusInput): boolean {
  return classifyPersonalActiveThread(thread) !== null;
}

export type ActiveThreadHierarchyInput = ActiveThreadStatusInput & {
  readonly lineage?:
    | Pick<
        EnvironmentThreadShell["lineage"],
        "relationshipToParent" | "parentThreadId" | "sideChat" | "workflowStep"
      >
    | null
    | undefined;
  readonly delegatedFrom?:
    | Pick<NonNullable<EnvironmentThreadShell["delegatedFrom"]>, "environmentId" | "threadId">
    | null
    | undefined;
};

function resolveHiddenParentKey(thread: ActiveThreadHierarchyInput): string | null {
  const lineage = thread.lineage;
  if (
    lineage &&
    lineage.parentThreadId !== null &&
    (lineage.relationshipToParent === "subagent" ||
      lineage.sideChat === true ||
      lineage.workflowStep === true)
  ) {
    return scopedThreadKey(scopeThreadRef(thread.environmentId, lineage.parentThreadId));
  }
  if (thread.delegatedFrom != null) {
    return scopedThreadKey(
      scopeThreadRef(thread.delegatedFrom.environmentId, thread.delegatedFrom.threadId),
    );
  }
  return null;
}

/**
 * Keys of threads that are personally active, plus any non-deleted ancestor chain
 * hosting an active subagent, side chat, workflow step, or delegated task so
 * filtering to active threads never hides active child work under an idle parent.
 */
export function collectPersonalActiveThreadKeys<T extends ActiveThreadHierarchyInput>(
  threads: readonly T[],
): ReadonlySet<string> {
  const byKey = new Map<string, T>();
  for (const thread of threads) {
    if (thread.deletedAt != null) continue;
    byKey.set(scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)), thread);
  }

  const activeKeys = new Set<string>();
  for (const [key, thread] of byKey) {
    if (!isPersonalActiveThread(thread)) continue;
    activeKeys.add(key);

    const visited = new Set<string>([key]);
    let cursor: T | undefined = thread;
    while (cursor !== undefined) {
      const parentKey = resolveHiddenParentKey(cursor);
      if (parentKey === null || visited.has(parentKey)) break;
      const parent = byKey.get(parentKey);
      if (parent === undefined) break;
      visited.add(parentKey);
      activeKeys.add(parentKey);
      cursor = parent;
    }
  }

  return activeKeys;
}

export function filterPersonalActiveThreads<T extends ActiveThreadHierarchyInput>(
  threads: readonly T[],
): T[] {
  const activeKeys = collectPersonalActiveThreadKeys(threads);
  return threads.filter((thread) =>
    activeKeys.has(scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))),
  );
}

function compareByRecentUpdate<T extends ActiveThreadStatusInput>(
  left: ClassifiedActiveThread<T>,
  right: ClassifiedActiveThread<T>,
): number {
  const rightMs = Date.parse(right.thread.updatedAt);
  const leftMs = Date.parse(left.thread.updatedAt);
  const validDelta =
    (Number.isFinite(rightMs) ? rightMs : 0) - (Number.isFinite(leftMs) ? leftMs : 0);
  if (validDelta !== 0) {
    return validDelta;
  }
  return left.thread.id.localeCompare(right.thread.id);
}

export function summarizePersonalActiveThreads<T extends ActiveThreadStatusInput>(
  threads: readonly T[],
): PersonalActiveThreadsSummary<T> {
  const attention: ClassifiedActiveThread<T>[] = [];
  const error: ClassifiedActiveThread<T>[] = [];
  const running: ClassifiedActiveThread<T>[] = [];

  for (const thread of threads) {
    const status = classifyPersonalActiveThread(thread);
    if (status === null) continue;
    const entry: ClassifiedActiveThread<T> = { thread, status };
    if (status.kind === "attention") {
      attention.push(entry);
    } else if (status.kind === "error") {
      error.push(entry);
    } else {
      running.push(entry);
    }
  }

  attention.sort(compareByRecentUpdate);
  error.sort(compareByRecentUpdate);
  running.sort(compareByRecentUpdate);

  const ordered = [...attention, ...error, ...running];
  return {
    attention,
    running,
    error,
    ordered,
    totalCount: ordered.length,
  };
}
