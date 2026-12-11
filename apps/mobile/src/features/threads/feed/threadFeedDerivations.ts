import type { LegendListRef } from "@legendapp/list/react-native";
import { resolveUserMessagePresentation } from "@t3tools/client-runtime/user-message";
import { contextCompactionTokenCounts } from "@t3tools/client-runtime/work-log/presentation";
import {
  isOrchestrationV2WorkActive,
  type OrchestrationV2ProjectedTurnItem,
  RunId,
} from "@t3tools/contracts";
import { msg, useGT, type useMessages } from "gt-react-native";

import { resolveAgentProductName } from "../../../components/ProviderIcon";
import type {
  ThreadFeedActivity,
  ThreadFeedEntry,
  ThreadFeedLatestRun,
} from "../../../lib/threadActivity";
import type { ThreadFeedRow } from "../pending-thread-feed";
import type { RunFooterMetric, ThreadFeedProps } from "./types";

/** Leads with why T3 Code compacted, when it did so without being asked. */
export function compactionLabel(
  label: string,
  title: string | undefined,
  item: OrchestrationV2ProjectedTurnItem["item"],
  m: ReturnType<typeof useMessages>,
) {
  const compacted =
    item.type === "compaction" &&
    item.status !== "failed" &&
    item.status !== "cancelled" &&
    item.status !== "interrupted" &&
    !isOrchestrationV2WorkActive(item.status);
  const tokens = compacted ? contextCompactionTokenCounts(item) : null;
  const text =
    title === undefined || !compacted
      ? label
      : tokens
        ? m(msg("{title} {before} → {after} tokens", { title, ...tokens }))
        : title;
  // Non-breaking spaces keep "549K → 16.8K tokens" on one line when the label wraps.
  return text.replace(/ (→|tokens)/g, "\u00A0$1").replace(/→ /g, "→\u00A0");
}

export function feedContentEnd(state: ReturnType<LegendListRef["getState"]>): number | undefined {
  const last = state.data.length - 1;
  if (last < 0) return undefined;
  const position = state.positionAtIndex(last);
  return position === undefined ? undefined : position + state.sizeAtIndex(last);
}

/**
 * Returns visible non-empty assistant message ids that should show a subtle model label.
 * When `runLabels` is provided, only the first visible reply of a run whose model differs
 * from the immediately preceding assistant reply is included.
 */
export function resolveFirstAssistantMessageIdsByRun(
  entries: ReadonlyArray<ThreadFeedRow>,
  runLabels?: ThreadFeedProps["runLabels"],
): ReadonlySet<string> {
  const seenRunIds = new Set<RunId>();
  const shownIds = new Set<string>();
  let previousIdentityKey: string | null = null;
  for (const entry of entries) {
    if (entry.type !== "message" || entry.message.role !== "assistant" || !entry.message.runId) {
      continue;
    }
    const text = resolveUserMessagePresentation(entry.message).text;
    const attachments = entry.message.attachments ?? [];
    if (text.trim().length === 0 && attachments.length === 0) {
      continue;
    }
    if (seenRunIds.has(entry.message.runId)) {
      continue;
    }
    seenRunIds.add(entry.message.runId);
    if (!runLabels) {
      shownIds.add(entry.message.id);
      continue;
    }
    const identity = runLabels.get(entry.message.runId);
    if (!identity) {
      continue;
    }
    const identityKey = `${identity.provider}\u0000${identity.label}\u0000${identity.account ?? ""}`;
    if (previousIdentityKey !== null && identityKey !== previousIdentityKey) {
      shownIds.add(entry.message.id);
    }
    previousIdentityKey = identityKey;
  }
  return shownIds;
}

export function resolveTerminalAssistantMessageIds(
  feed: ReadonlyArray<ThreadFeedEntry>,
): ReadonlySet<string> {
  const terminalIdsByTurn = new Map<RunId, string>();
  for (const entry of feed) {
    if (entry.type === "message" && entry.message.role === "assistant" && entry.message.runId) {
      terminalIdsByTurn.set(entry.message.runId, entry.message.id);
    }
  }
  return new Set(terminalIdsByTurn.values());
}

export function resolveLastCompletedAssistantMessageId(
  presentedFeed: ReadonlyArray<ThreadFeedRow>,
  unsettledTurnId: RunId | null,
): string | null {
  for (let index = presentedFeed.length - 1; index >= 0; index -= 1) {
    const entry = presentedFeed[index]!;
    if (entry.type !== "message") continue;
    if (entry.message.role === "user") return null;
    const text = resolveUserMessagePresentation(entry.message).text;
    const attachments = entry.message.attachments ?? [];
    if (text.trim().length === 0 && attachments.length === 0) continue;
    if (entry.message.streaming) return null;
    if (unsettledTurnId !== null && entry.message.runId === unsettledTurnId) return null;
    return entry.message.id;
  }
  return null;
}

export function deriveRunMetricsByRunId(input: {
  readonly feed: ReadonlyArray<ThreadFeedEntry>;
  readonly presentedFeed: ReadonlyArray<ThreadFeedRow>;
  readonly latestRun: ThreadFeedLatestRun | null;
  readonly runDurationMsByRunId?: ReadonlyMap<RunId, number>;
}): Map<RunId, RunFooterMetric> {
  const foldRunIdByBaseRun = new Map<RunId, RunId>();
  for (const entry of input.presentedFeed) {
    if (entry.type !== "run-fold") continue;
    const steerSeparator = entry.runId.indexOf(":steer:");
    const baseRunId =
      steerSeparator >= 0 ? RunId.make(entry.runId.slice(0, steerSeparator)) : entry.runId;
    foldRunIdByBaseRun.set(baseRunId, entry.runId);
  }
  const stepCountByRun = new Map<RunId, number>();
  const startMsByRun = new Map<RunId, number>();
  const endMsByRun = new Map<RunId, number>();
  for (const entry of input.feed) {
    const runId = entry.type === "message" ? entry.message.runId : entry.runId;
    if (!runId) continue;
    const startMs = Date.parse(entry.createdAt);
    if (Number.isFinite(startMs)) {
      const currentStart = startMsByRun.get(runId);
      if (currentStart === undefined || startMs < currentStart) {
        startMsByRun.set(runId, startMs);
      }
    }
    const endIso = entry.type === "message" ? entry.message.updatedAt : entry.createdAt;
    const endMs = Date.parse(endIso);
    if (Number.isFinite(endMs)) {
      const currentEnd = endMsByRun.get(runId);
      if (currentEnd === undefined || endMs > currentEnd) {
        endMsByRun.set(runId, endMs);
      }
    }
    if (entry.type === "activity-group") {
      let count = stepCountByRun.get(runId) ?? 0;
      for (const activity of entry.activities) {
        const itemType = activity.projectedItem.item.type;
        if (
          itemType === "compaction" ||
          itemType === "handoff" ||
          itemType === "fork" ||
          itemType === "thread_created" ||
          itemType === "run_interrupt_request" ||
          itemType === "run_interrupt_result"
        ) {
          continue;
        }
        count += 1;
      }
      stepCountByRun.set(runId, count);
    }
  }
  const metrics = new Map<RunId, RunFooterMetric>();
  const allRunIds = new Set<RunId>([
    ...stepCountByRun.keys(),
    ...startMsByRun.keys(),
    ...foldRunIdByBaseRun.keys(),
    ...(input.runDurationMsByRunId?.keys() ?? []),
  ]);
  for (const runId of allRunIds) {
    let durationMs = input.runDurationMsByRunId?.get(runId) ?? null;
    if (
      durationMs === null &&
      input.latestRun?.runId === runId &&
      input.latestRun.startedAt &&
      input.latestRun.completedAt
    ) {
      const start = Date.parse(input.latestRun.startedAt);
      const end = Date.parse(input.latestRun.completedAt);
      if (Number.isFinite(start) && Number.isFinite(end)) {
        durationMs = Math.max(0, end - start);
      }
    }
    if (durationMs === null) {
      const start = startMsByRun.get(runId);
      const end = endMsByRun.get(runId);
      if (start !== undefined && end !== undefined) {
        durationMs = Math.max(0, end - start);
      }
    }
    metrics.set(runId, {
      durationMs,
      stepCount: stepCountByRun.get(runId) ?? 0,
      foldRunId: foldRunIdByBaseRun.get(runId) ?? null,
    });
  }
  return metrics;
}

export function useCompletedRunSummaries(feed: ReadonlyArray<ThreadFeedEntry>): {
  readonly completedRunSummaryByRunId: ReadonlyMap<RunId, string>;
  readonly completedSubagentsByRunId: ReadonlyMap<RunId, ReadonlyArray<ThreadFeedActivity>>;
} {
  const gt = useGT();
  const editedFilesByRun = new Map<RunId, Set<string>>();
  const subagentsByRun = new Map<RunId, ThreadFeedActivity[]>();
  for (const entry of feed) {
    if (entry.type !== "activity-group" || entry.runId === null) continue;
    for (const activity of entry.activities) {
      const item = activity.projectedItem.item;
      if (item.type === "file_change") {
        let files = editedFilesByRun.get(entry.runId);
        if (!files) {
          files = new Set<string>();
          editedFilesByRun.set(entry.runId, files);
        }
        files.add(item.fileName);
      } else if (item.type === "subagent" && item.status === "completed") {
        let list = subagentsByRun.get(entry.runId);
        if (!list) {
          list = [];
          subagentsByRun.set(entry.runId, list);
        }
        list.push(activity);
      }
    }
  }
  const summaries = new Map<RunId, string>();
  const runIds = new Set<RunId>([...editedFilesByRun.keys(), ...subagentsByRun.keys()]);
  for (const runId of runIds) {
    const fileCount = editedFilesByRun.get(runId)?.size ?? 0;
    const subagents = subagentsByRun.get(runId) ?? [];
    const parts: string[] = [];
    if (fileCount > 0) {
      parts.push(
        gt("{count, plural, one {edited {count} file} other {edited {count} files}}", {
          count: fileCount,
        }),
      );
    }
    if (subagents.length > 0) {
      const firstSub = subagents[0]!.projectedItem.item;
      const agentName =
        firstSub.type === "subagent"
          ? resolveAgentProductName({ provider: firstSub.driver })
          : "Codex";
      parts.push(
        gt("{agent} checked {count} {count, plural, one {item} other {items}}", {
          agent: agentName,
          count: subagents.length,
        }),
      );
    }
    if (parts.length > 0) {
      summaries.set(
        runId,
        parts.join(gt(", ", { $context: "list separator in completed run summary" })),
      );
    }
  }
  return {
    completedRunSummaryByRunId: summaries,
    completedSubagentsByRunId: subagentsByRun,
  };
}

export function resolveCollapsedCompletedRunIds(
  presentedFeed: ReadonlyArray<ThreadFeedRow>,
): ReadonlySet<RunId> {
  const set = new Set<RunId>();
  for (const entry of presentedFeed) {
    if (entry.type === "run-fold" && !entry.workingSince && !entry.expanded) {
      set.add(entry.runId);
    }
  }
  return set;
}
