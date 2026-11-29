import { useAtomValue } from "@effect/atom-react";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { ArrowRightLeftIcon, BarChart3Icon, CheckIcon, CopyIcon, CpuIcon } from "lucide-react";
import { use, useEffect, useState } from "react";

import type { ChatMessage } from "../types";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../components/ui/popover";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { TimelineRowCtx, type TimelineRow } from "../components/chat/timelineRowContext";
import { cn } from "../lib/utils";
import { useQuietThreadProjection } from "../state/entities";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../state/server";
import {
  formatTurnDuration,
  resolveCrossModelTurnSummary,
  type CrossModelSwitchReason,
  type CrossModelTurnSummary,
} from "./CrossModelTurnFooter.logic";
import { useSplitWorkbenchText, type SplitWorkbenchCopyKey } from "./i18n/splitWorkbenchText";
import { useSplitWorkbench } from "./splitWorkbench";

async function copyRunIdToClipboard(text: string): Promise<boolean> {
  if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) {
    return false;
  }
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

function statusBadgeVariant(
  status: string,
): "success" | "error" | "warning" | "info" | "secondary" {
  switch (status) {
    case "completed":
      return "success";
    case "failed":
      return "error";
    case "interrupted":
    case "waiting":
      return "warning";
    case "running":
    case "starting":
    case "preparing":
    case "queued":
      return "info";
    default:
      return "secondary";
  }
}

const STATUS_LABEL_KEYS: Readonly<Record<string, SplitWorkbenchCopyKey>> = {
  completed: "Status completed",
  running: "Status running",
  failed: "Status failed",
  interrupted: "Status interrupted",
  cancelled: "Status cancelled",
  queued: "Status queued",
  waiting: "Status waiting",
  starting: "Status starting",
  preparing: "Status preparing",
  rolled_back: "Status rolled_back",
};

const SWITCH_REASON_LABEL_KEYS: Readonly<
  Record<Exclude<CrossModelSwitchReason, null>, SplitWorkbenchCopyKey>
> = {
  provider_fallback: "Provider fallback",
  usage_limit: "Usage limit continuation",
  restart: "Restart continuation",
  manual: "Manual continuation",
  handoff: "Context handoff",
};

function statusLabelKey(status: string): SplitWorkbenchCopyKey {
  return STATUS_LABEL_KEYS[status] ?? STATUS_LABEL_KEYS.completed!;
}

function switchReasonLabelKey(reason: CrossModelSwitchReason): SplitWorkbenchCopyKey | null {
  return reason === null ? null : SWITCH_REASON_LABEL_KEYS[reason];
}

function CrossModelTurnBentoContent({
  runId,
  threadRef,
  fallbackSummary,
  fallbackStatus,
  fallbackStartedAt,
  fallbackCompletedAt,
  isStreaming,
  onClose,
}: {
  readonly runId: string;
  readonly threadRef: ScopedThreadRef | null;
  readonly fallbackSummary: CrossModelTurnSummary;
  readonly fallbackStatus: string | undefined;
  readonly fallbackStartedAt: string;
  readonly fallbackCompletedAt: string;
  readonly isStreaming: boolean;
  readonly onClose: () => void;
}) {
  const ctx = use(TimelineRowCtx);
  const navigate = useNavigate();
  const { t, locale } = useSplitWorkbenchText();
  const quietThread = useQuietThreadProjection(threadRef);
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(ctx.activeThreadEnvironmentId)) ??
    EMPTY_SERVER_PROVIDERS;
  const [copied, setCopied] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- resets the temporary copied confirmation timer on unmount or re-copy
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1600);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const detail =
    resolveCrossModelTurnSummary({
      runId,
      runs: ctx.runs,
      fullRuns: quietThread?.projection.runs,
      attempts: quietThread?.projection.attempts,
      providers,
      fallbackStatus,
      fallbackStartedAt,
      fallbackCompletedAt,
      isStreaming,
    }) ?? fallbackSummary;

  const durationText = formatTurnDuration(detail.durationMs, locale) ?? t("Duration unavailable");
  const reasonKey = switchReasonLabelKey(detail.switchReason);
  const providerDisplay =
    detail.switched &&
    detail.previous &&
    detail.previous.providerLabel !== detail.current.providerLabel
      ? `${detail.previous.providerLabel} → ${detail.current.providerLabel}`
      : detail.current.providerLabel;

  const attemptsSummary =
    detail.attemptCount <= 1 && detail.fallbackCount === 0
      ? t("Single attempt")
      : detail.fallbackCount > 0
        ? `${t("Attempt count ({count})", { count: detail.attemptCount })} · ${t("Fallback count ({count})", { count: detail.fallbackCount })}`
        : t("Attempt count ({count})", { count: detail.attemptCount });

  const handleCopyRunId = () => {
    void copyRunIdToClipboard(detail.runId).then((ok) => {
      if (ok) setCopied(true);
    });
  };

  const handleOpenUsage = () => {
    onClose();
    void navigate({ to: "/usage" });
  };

  return (
    <div className="space-y-2.5 text-foreground" data-slot="cross-model-turn-bento">
      <div className="flex items-center justify-between gap-2">
        <PopoverTitle>{t("Turn model details")}</PopoverTitle>
        <Badge size="sm" variant={statusBadgeVariant(detail.status)}>
          {t(statusLabelKey(detail.status))}
        </Badge>
      </div>

      <div className="grid grid-cols-2 gap-1.5">
        <div className="col-span-2 rounded-lg border border-border/60 bg-muted/30 p-2.5">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <span className="text-2xs font-medium text-muted-foreground">
              {detail.switched ? t("Switch path") : t("Current model")}
            </span>
            {detail.switched ? (
              <Badge size="sm" variant="info">
                {detail.switchScope === "same-turn"
                  ? t("Same turn fallback")
                  : t("Switched from previous turn")}
              </Badge>
            ) : null}
          </div>
          <div className="mt-1 flex items-center gap-1.5 text-xs font-semibold text-foreground">
            {detail.switched ? (
              <ArrowRightLeftIcon aria-hidden className="size-3.5 shrink-0 text-primary" />
            ) : (
              <CpuIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
            )}
            <span className="min-w-0 break-words">{detail.inlineLabel}</span>
          </div>
          {detail.current.modelSlug !== detail.current.modelShortName || reasonKey ? (
            <div className="mt-1 flex flex-wrap items-center justify-between gap-1.5 text-3xs text-muted-foreground">
              <span className="truncate font-mono">{detail.current.modelSlug}</span>
              {reasonKey ? <span className="shrink-0">{t(reasonKey)}</span> : null}
            </div>
          ) : null}
        </div>

        <div className="rounded-lg border border-border/60 bg-muted/20 p-2">
          <div className="text-3xs text-muted-foreground">{t("Provider")}</div>
          <div className="mt-0.5 truncate text-xs font-medium text-foreground">
            {providerDisplay}
          </div>
        </div>

        <div className="rounded-lg border border-border/60 bg-muted/20 p-2">
          <div className="text-3xs text-muted-foreground">{t("Duration")}</div>
          <div className="mt-0.5 truncate text-xs font-medium tabular-nums text-foreground">
            {durationText}
          </div>
        </div>

        <div className="rounded-lg border border-border/60 bg-muted/20 p-2">
          <div className="text-3xs text-muted-foreground">{t("Attempts")}</div>
          <div className="mt-0.5 truncate text-xs font-medium tabular-nums text-foreground">
            {attemptsSummary}
          </div>
        </div>

        <div className="rounded-lg border border-border/60 bg-muted/20 p-2">
          <div className="text-3xs text-muted-foreground">{t("Run ID")}</div>
          <SharedTooltipTrigger
            render={<div className="mt-0.5 truncate font-mono text-2xs text-foreground" />}
            label={detail.runId}
          >
            {detail.runId}
          </SharedTooltipTrigger>
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-2">
        <Button size="xs" variant="outline" onClick={handleOpenUsage}>
          <BarChart3Icon aria-hidden />
          <span>{t("View usage")}</span>
        </Button>
        <Button size="xs" variant="ghost-muted" onClick={handleCopyRunId}>
          {copied ? <CheckIcon aria-hidden /> : <CopyIcon aria-hidden />}
          <span>{copied ? t("Copied") : t("Copy run ID")}</span>
        </Button>
      </div>
    </div>
  );
}

export function CrossModelTurnFooter({
  projectedItem,
  message,
}: {
  readonly projectedItem?: Extract<TimelineRow, { kind: "message" }>["projectedItem"];
  readonly message: ChatMessage;
}) {
  const { showCrossModelFooter } = useSplitWorkbench();
  const ctx = use(TimelineRowCtx);
  const { t } = useSplitWorkbenchText();
  const [open, setOpen] = useState(false);

  if (!showCrossModelFooter) {
    return null;
  }

  const runId = projectedItem?.item.runId ?? null;
  const summary = resolveCrossModelTurnSummary({
    runId,
    runs: ctx.runs,
    fallbackStatus: projectedItem?.item.status,
    fallbackStartedAt: message.createdAt,
    fallbackCompletedAt: message.updatedAt,
    isStreaming: message.streaming,
  });

  if (summary === null || runId === null) {
    return null;
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <button
            type="button"
            data-slot="cross-model-turn-footer"
            data-model-switched={summary.switched ? "true" : "false"}
            aria-label={t("Turn model details")}
            className={cn(
              "inline-flex h-5 min-w-0 max-w-[145px] shrink cursor-pointer items-center gap-1 rounded-full border px-2 text-2xs font-medium leading-none outline-none transition-colors focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring sm:max-w-[240px] sm:shrink-0",
              summary.switched
                ? "border-primary/30 bg-primary/8 text-foreground hover:bg-primary/14"
                : "border-transparent bg-transparent text-muted-foreground/80 hover:border-border/60 hover:bg-muted/45 hover:text-foreground",
            )}
          />
        }
      >
        {summary.switched ? (
          <ArrowRightLeftIcon aria-hidden className="size-2.5 shrink-0 text-primary" />
        ) : (
          <CpuIcon aria-hidden className="size-2.5 shrink-0 opacity-75" />
        )}
        <span className="truncate">{summary.inlineLabel}</span>
      </PopoverTrigger>
      <PopoverPopup side="top" align="start" sideOffset={8} width="md" padding="compact">
        {open ? (
          <CrossModelTurnBentoContent
            runId={runId}
            threadRef={ctx.threadRef}
            fallbackSummary={summary}
            fallbackStatus={projectedItem?.item.status}
            fallbackStartedAt={message.createdAt}
            fallbackCompletedAt={message.updatedAt}
            isStreaming={Boolean(message.streaming)}
            onClose={() => setOpen(false)}
          />
        ) : null}
      </PopoverPopup>
    </Popover>
  );
}
