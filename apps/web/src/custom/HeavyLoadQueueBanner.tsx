import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  type EnvironmentId,
  type ThreadId,
} from "@t3tools/contracts";
import { useLocale } from "gt-react";
import { ClockIcon, FlameIcon, XIcon } from "lucide-react";
import { use, useEffect, useState } from "react";

import { KeepAliveHiddenContext } from "../components/chat/backgroundThread";
import { Button } from "../components/ui/button";
import { isChineseLocale } from "../i18n/customLocale";
import { cn } from "../lib/utils";
import { useQuietThreadShell } from "../state/entities";
import { useEnvironmentScope } from "../state/session";
import {
  EMPTY_HEAVY_LOAD_QUEUE_SNAPSHOT,
  cancelHeavyLoadQueueEntry,
  findQueuedEntryForThread,
  formatQueueElapsedSeconds,
  isHeavyLoadQueueActiveThreadStatus,
  isHeavyLoadQueueTerminalThreadStatus,
  prioritizeHeavyLoadQueueEntry,
  subscribeSharedHeavyLoadQueue,
  type HeavyLoadQueueSnapshot,
} from "./heavyLoadQueueClient";

/* oxlint-disable t3code/no-hardcoded-ui-han -- custom heavy-load concurrency banner carries self-contained zh-CN/en copy */
const COPY_ZH = {
  queuedHeadline: "高负载并发保护 · 当前排队第 {position} 位（前有 {activeCount} 个重任务运行中）",
  elapsed: "已等待 {elapsed}",
  prioritize: "插队立即执行",
  cancel: "取消排队",
} as const;

const COPY_EN = {
  queuedHeadline: "Heavy-load guard · Queued #{position} ({activeCount} heavy runs active)",
  elapsed: "Waiting {elapsed}",
  prioritize: "Run now",
  cancel: "Cancel",
} as const;
/* oxlint-enable t3code/no-hardcoded-ui-han */

function interpolate(template: string, values: Readonly<Record<string, string | number>>): string {
  return template.replace(/\{([A-Za-z0-9_]+)\}/g, (match, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : match,
  );
}

export function shouldSubscribeHeavyLoadQueueBanner(input: {
  readonly canRead: boolean;
  readonly environmentId: EnvironmentId | null;
  readonly threadId: ThreadId | null;
  readonly threadStatus?: string | null | undefined;
  readonly hasActiveTask?: boolean | undefined;
  readonly hasQueuedEntry?: boolean | undefined;
}): boolean {
  if (!input.canRead || input.environmentId === null || input.threadId === null) {
    return false;
  }
  if (input.hasActiveTask === true || isHeavyLoadQueueActiveThreadStatus(input.threadStatus)) {
    return true;
  }
  if (input.hasQueuedEntry === true && !isHeavyLoadQueueTerminalThreadStatus(input.threadStatus)) {
    return true;
  }
  return false;
}

export interface HeavyLoadQueueBannerProps {
  readonly environmentId: EnvironmentId | null;
  readonly threadId: ThreadId | null;
  readonly threadStatus?: string | null | undefined;
  readonly hasActiveTask?: boolean | undefined;
  readonly className?: string | undefined;
}

export function HeavyLoadQueueBanner({
  environmentId,
  threadId,
  threadStatus,
  hasActiveTask,
  className,
}: HeavyLoadQueueBannerProps) {
  const locale = useLocale();
  const copy = isChineseLocale(locale) ? COPY_ZH : COPY_EN;
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const fallbackThreadRef =
    threadStatus === undefined &&
    hasActiveTask === undefined &&
    environmentId !== null &&
    threadId !== null
      ? scopeThreadRef(environmentId, threadId)
      : null;
  const fallbackThreadShell = useQuietThreadShell(fallbackThreadRef);
  const resolvedThreadStatus =
    threadStatus !== undefined
      ? threadStatus
      : (fallbackThreadShell?.runtime?.status ?? fallbackThreadShell?.latestRun?.status ?? null);

  const envKey =
    canRead && environmentId !== null && threadId !== null ? String(environmentId) : null;
  const [snapshotState, setSnapshotState] = useState<{
    readonly key: string | null;
    readonly snapshot: HeavyLoadQueueSnapshot;
  }>({ key: null, snapshot: EMPTY_HEAVY_LOAD_QUEUE_SNAPSHOT });
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [pendingAction, setPendingAction] = useState<"prioritize" | "cancel" | null>(null);

  const cachedSnapshot =
    envKey !== null && snapshotState.key === envKey
      ? snapshotState.snapshot
      : EMPTY_HEAVY_LOAD_QUEUE_SNAPSHOT;
  const cachedQueuedEntry = cachedSnapshot.enabled
    ? findQueuedEntryForThread(cachedSnapshot, threadId)
    : null;
  const shouldSubscribe = shouldSubscribeHeavyLoadQueueBanner({
    canRead,
    environmentId,
    threadId,
    threadStatus: resolvedThreadStatus,
    hasActiveTask,
    hasQueuedEntry: cachedQueuedEntry !== null,
  });
  const keepAliveHidden = use(KeepAliveHiddenContext);
  const subscriptionKey = shouldSubscribe && !keepAliveHidden ? envKey : null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to server SSE heavy-load queue snapshots only while the thread has an active or queued task
  useEffect(() => {
    if (subscriptionKey === null || environmentId === null) {
      return;
    }
    return subscribeSharedHeavyLoadQueue(environmentId, (nextSnapshot) => {
      setNowMs(Date.now());
      setSnapshotState({ key: subscriptionKey, snapshot: nextSnapshot });
    });
  }, [environmentId, subscriptionKey]);

  const snapshot =
    subscriptionKey !== null && snapshotState.key === subscriptionKey
      ? snapshotState.snapshot
      : EMPTY_HEAVY_LOAD_QUEUE_SNAPSHOT;
  const queuedEntry = snapshot.enabled ? findQueuedEntryForThread(snapshot, threadId) : null;
  const hasQueuedEntry = queuedEntry !== null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives the live elapsed wait timer only while the active thread is queued and visible
  useEffect(() => {
    if (!snapshot.enabled || !hasQueuedEntry || keepAliveHidden) return;
    let timer: number | null = null;
    const stopTimer = () => {
      if (timer !== null) {
        window.clearInterval(timer);
        timer = null;
      }
    };
    const startTimer = () => {
      if (timer === null && !document.hidden) {
        timer = window.setInterval(() => setNowMs(Date.now()), 1_000);
      }
    };
    const handleVisibilityChange = () => {
      if (document.hidden) {
        stopTimer();
      } else {
        setNowMs(Date.now());
        startTimer();
      }
    };
    startTimer();
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      stopTimer();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [hasQueuedEntry, keepAliveHidden, snapshot.enabled]);

  if (!snapshot.enabled || queuedEntry === null) {
    return null;
  }

  const activeCount = Math.max(queuedEntry.activeCountAhead, snapshot.active.length);
  const elapsedLabel = formatQueueElapsedSeconds(queuedEntry.enqueuedAtMs, nowMs);

  const handlePrioritize = async () => {
    if (!canOperate || pendingAction !== null || environmentId === null) return;
    setPendingAction("prioritize");
    const result = await prioritizeHeavyLoadQueueEntry({
      environmentId,
      queueId: queuedEntry.queueId,
      threadId: queuedEntry.threadId,
    });
    if (result.ok && subscriptionKey !== null) {
      setSnapshotState({ key: subscriptionKey, snapshot: result.snapshot });
    }
    setPendingAction(null);
  };

  const handleCancel = async () => {
    if (!canOperate || pendingAction !== null || environmentId === null) return;
    setPendingAction("cancel");
    const result = await cancelHeavyLoadQueueEntry({
      environmentId,
      queueId: queuedEntry.queueId,
      threadId: queuedEntry.threadId,
    });
    if (result.ok && subscriptionKey !== null) {
      setSnapshotState({ key: subscriptionKey, snapshot: result.snapshot });
    }
    setPendingAction(null);
  };

  return (
    <div
      role="status"
      aria-live="polite"
      data-heavy-load-queue-banner="true"
      className={cn(
        "mx-auto mb-1.5 flex w-full max-w-(--chat-content-max-width) flex-wrap items-center justify-between gap-2 rounded-xl border border-warning/35 bg-warning/10 px-3 py-2 text-xs text-foreground shadow-2xs dark:bg-warning/15",
        className,
      )}
    >
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
        <span className="inline-flex items-center gap-1.5 font-medium text-warning-foreground">
          <ClockIcon className="size-3.5 shrink-0" aria-hidden />
          <span className="min-w-0">
            {interpolate(copy.queuedHeadline, {
              position: queuedEntry.position,
              activeCount,
            })}
          </span>
        </span>
        <span className="shrink-0 tabular-nums text-2xs text-muted-foreground">
          {interpolate(copy.elapsed, { elapsed: elapsedLabel })}
        </span>
      </div>
      {canOperate ? (
        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            size="xs"
            variant="secondary"
            disabled={pendingAction !== null}
            onClick={() => void handlePrioritize()}
          >
            <FlameIcon className="size-3" aria-hidden />
            {copy.prioritize}
          </Button>
          <Button
            size="xs"
            variant="ghost-muted"
            disabled={pendingAction !== null}
            onClick={() => void handleCancel()}
          >
            <XIcon className="size-3" aria-hidden />
            {copy.cancel}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
