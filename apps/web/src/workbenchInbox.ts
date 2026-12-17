import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { backgroundWorkDefersThreadCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import { isThreadFailureActionable } from "@t3tools/client-runtime/state/thread-settled";
import type { SidebarThreadSummary } from "./types";

export type InboxThread = Pick<
  SidebarThreadSummary,
  | "environmentId"
  | "id"
  | "archivedAt"
  | "deletedAt"
  | "hasPendingApprovals"
  | "hasPendingUserInput"
  | "pendingSubagentRequest"
  | "latestRun"
  | "runtime"
  | "lastVisitedAt"
  | "lineage"
  | "settledAt"
  | "pendingBackgroundTasks"
>;
export const inboxThreadKey = (thread: Pick<InboxThread, "environmentId" | "id">) =>
  scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
// A result is not new while its background work runs; the inbox also keeps any live monitor out.
export const inboxHoldsBackgroundWork = (thread: Pick<InboxThread, "pendingBackgroundTasks">) =>
  backgroundWorkDefersThreadCompletion(thread) ||
  thread.pendingBackgroundTasks.some((task) => task.kind === "monitor");
export function inboxReason(
  thread: InboxThread,
  visited?: string,
): "待授权" | "待回答" | "运行失败" | "有新结果" | null {
  if (thread.deletedAt) return null;
  if (thread.hasPendingApprovals || thread.pendingSubagentRequest === "approval") return "待授权";
  if (thread.hasPendingUserInput || thread.pendingSubagentRequest === "user_input") return "待回答";
  if (thread.archivedAt) return null;
  // A previous failed run must not reappear while a replacement run is in progress.
  const active = ["preparing", "queued", "starting", "running", "waiting"].includes(
    thread.runtime?.status ?? "",
  );
  if (active || inboxHoldsBackgroundWork(thread)) return null;
  const completed = thread.latestRun?.completedAt;
  if (isThreadFailureActionable(thread)) return "运行失败";
  if (thread.lineage.relationshipToParent === "subagent") return null;
  const watermark = thread.lastVisitedAt === undefined ? visited : thread.lastVisitedAt;
  if (
    thread.latestRun?.status === "completed" &&
    completed &&
    watermark &&
    Date.parse(completed) > Date.parse(watermark)
  )
    return "有新结果";
  return null;
}
export function resumableThreads<T extends InboxThread>(
  threads: readonly T[],
  visits: Readonly<Record<string, string>>,
  saved: Readonly<Record<string, string>>,
) {
  return threads
    .filter(
      (thread) =>
        !thread.deletedAt &&
        !thread.archivedAt &&
        (saved[inboxThreadKey(thread)] ||
          (thread.lineage.relationshipToParent !== "subagent" && visits[inboxThreadKey(thread)])),
    )
    .toSorted(
      (a, b) =>
        Number(Boolean(saved[inboxThreadKey(b)])) - Number(Boolean(saved[inboxThreadKey(a)])) ||
        Date.parse(visits[inboxThreadKey(b)] ?? saved[inboxThreadKey(b)] ?? "1970-01-01") -
          Date.parse(visits[inboxThreadKey(a)] ?? saved[inboxThreadKey(a)] ?? "1970-01-01"),
    );
}

// Resume history is distinct from unread watermarks: mark-unread must not erase a visit.
export function resumeVisits(
  threads: readonly InboxThread[],
  local: Readonly<Record<string, string>>,
  recent: Readonly<Record<string, string>>,
) {
  const result: Record<string, string> = { ...local };
  for (const thread of threads) {
    const key = inboxThreadKey(thread);
    for (const timestamp of [thread.lastVisitedAt, recent[key]]) {
      if (
        timestamp &&
        Number.isFinite(Date.parse(timestamp)) &&
        (!result[key] || Date.parse(timestamp) > Date.parse(result[key]))
      )
        result[key] = timestamp;
    }
  }
  return result;
}
