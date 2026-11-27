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

export interface ClassifiedActiveThread<T extends ActiveThreadStatusInput = EnvironmentThreadShell> {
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
