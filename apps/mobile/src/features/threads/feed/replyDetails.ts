import type { OrchestrationV2Run, RunId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { findMobileRetrySourceUserMessage } from "../../../custom/FailureDiagnosticCard";
import type {
  ThreadFeedActivity,
  ThreadFeedEntry,
  ThreadFeedMessage,
} from "../../../lib/threadActivity";

export function isReplyStep(activity: ThreadFeedActivity) {
  const type = activity.projectedItem.item.type;
  return (
    type !== "compaction" &&
    type !== "handoff" &&
    type !== "fork" &&
    type !== "thread_created" &&
    type !== "run_interrupt_request" &&
    type !== "run_interrupt_result"
  );
}

type ReplyRun = Pick<
  OrchestrationV2Run,
  | "id"
  | "ordinal"
  | "status"
  | "userMessageId"
  | "manualContinuationOfRunId"
  | "providerFallbackOfRunId"
  | "workStartedAt"
  | "startedAt"
  | "completedAt"
>;

export function deriveReplyDetails(
  feed: readonly ThreadFeedEntry[],
  runs: readonly ReplyRun[] | undefined,
) {
  const userMessages = feed.flatMap((entry) =>
    entry.type === "message" && entry.message.role === "user" ? [entry.message] : [],
  );
  const messagesById = new Map(userMessages.map((message) => [message.id, message]));
  const retrySources = new Map<RunId, ThreadFeedMessage>();
  const runDurationMsByRunId = new Map<RunId, number>();
  for (const run of runs ?? []) {
    const source = messagesById.get(run.userMessageId);
    if (source && findMobileRetrySourceUserMessage([source])) retrySources.set(run.id, source);
    const start = run.workStartedAt ?? run.startedAt;
    if (!start || !run.completedAt) continue;
    const elapsed = DateTime.toEpochMillis(run.completedAt) - DateTime.toEpochMillis(start);
    if (Number.isFinite(elapsed) && elapsed >= 0) runDurationMsByRunId.set(run.id, elapsed);
  }
  return {
    retrySources,
    runDurationMsByRunId,
    retrySourceUserMessage: findMobileRetrySourceUserMessage(userMessages, runs),
  };
}
