import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  deriveLatestContextWindowSnapshot,
  latestProviderTurnTokenUsage,
} from "@t3tools/client-runtime/state/context-window";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { ThreadStructure } from "@t3tools/client-runtime/state/shell";
import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type ServerProviderUsageWindow,
  type ThreadId,
  type UsageLimitSourceSnapshots,
} from "@t3tools/contracts";
import { ArrowRightCircleIcon, Minimize2Icon } from "lucide-react";
import { useState } from "react";

import { buildHandoffInstruction, expectedHandoffPath } from "../components/chat/contextHandoff";
import {
  resolveThreadDetailsLimits,
  resolveThreadHttpQuotas,
} from "../components/chat/ThreadDetailsUsage.logic";
import { formatTokenCount, type SessionStats } from "../components/chat/sessionStats";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../components/ui/popover";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { toastManager } from "../components/ui/toast";
import { formatContextWindowTokens } from "../lib/contextWindow";
import { cn, newMessageId } from "../lib/utils";
import {
  useProjects,
  useQuietThreadShell,
  useServerConfigs,
  useThreadHandoffSummary,
} from "../state/entities";
import { useEnvironmentProviders } from "../state/environments";
import { useEnvironmentScope } from "../state/session";
import { threadEnvironment } from "../state/threads";
import { useAtomCommand } from "../state/use-atom-command";
import { insertTextIntoActiveComposer } from "./activeComposerRegistry";
import {
  computeContextLiquidState,
  formatCompactEta,
  predictQuotaDepletion,
  selectPrimaryQuotaWindows,
  type ContextLiquidLevel,
  type ContextTokenSliceKind,
} from "./contextLiquid.logic";
import { useChatHintText } from "./i18n/chatHintText";
import { useVialTranslateText, type VialTranslateCopyKey } from "./i18n/vialTranslateText";

const EMPTY_PROVIDERS = Object.freeze([]);
const EMPTY_USAGE_SOURCES: UsageLimitSourceSnapshots = Object.freeze([]);

const LIQUID_LEVEL_LABEL_KEY: Record<ContextLiquidLevel, VialTranslateCopyKey> = {
  normal: "Level normal",
  warning: "Level warning",
  danger: "Level danger",
};

const SLICE_LABEL_KEY: Record<ContextTokenSliceKind, VialTranslateCopyKey> = {
  cachedInput: "Cached input",
  freshInput: "Fresh input",
  output: "Model output",
  reasoning: "Reasoning output",
};

function liquidFillClass(level: ContextLiquidLevel): string {
  if (level === "danger") return "bg-destructive";
  if (level === "warning") return "bg-warning";
  return "bg-primary";
}

function liquidBadgeVariant(level: ContextLiquidLevel): "error" | "warning" | "secondary" {
  if (level === "danger") return "error";
  if (level === "warning") return "warning";
  return "secondary";
}

function sliceBarClass(kind: ContextTokenSliceKind): string {
  switch (kind) {
    case "cachedInput":
      return "bg-primary/55";
    case "freshInput":
      return "bg-primary";
    case "output":
      return "bg-warning/80";
    case "reasoning":
      return "bg-muted-foreground/70";
  }
}

function deriveProjectionContextWindow(projection: ThreadStructure) {
  const providerThreads = projection.providerThreads ?? [];
  const activeProviderThreadId = projection.thread?.activeProviderThreadId ?? null;
  const activeProviderThread =
    activeProviderThreadId !== null
      ? (providerThreads.find((thread) => thread.id === activeProviderThreadId) ?? null)
      : null;
  const providerTurns = projection.providerTurns ?? [];
  const liveUsage = latestProviderTurnTokenUsage(providerTurns, projection, activeProviderThread);
  return deriveLatestContextWindowSnapshot(
    projection.visibleTurnItems ?? [],
    liveUsage,
    activeProviderThread,
  );
}

interface QuotaRowData {
  readonly key: string;
  readonly label: string;
  readonly window: ServerProviderUsageWindow;
}

function collectQuotaRows(
  projection: ThreadStructure,
  environmentId: EnvironmentId,
  providersByEnv: ReturnType<typeof useEnvironmentProviders>,
  serverConfigs: ReturnType<typeof useServerConfigs>,
  now: number,
): readonly QuotaRowData[] {
  const latestRun =
    projection.runs.length > 0 ? projection.runs[projection.runs.length - 1] : undefined;
  const providerInstanceId =
    latestRun?.providerInstanceId ?? projection.thread?.modelSelection?.instanceId ?? null;
  const model =
    latestRun?.modelSelection?.model ?? projection.thread?.modelSelection?.model ?? null;
  const providers = providersByEnv.get(environmentId) ?? EMPTY_PROVIDERS;
  const sources = serverConfigs.get(environmentId)?.usageLimitSources ?? EMPTY_USAGE_SOURCES;

  const resolved = resolveThreadDetailsLimits(providerInstanceId, model, providers, sources, now);
  const httpQuotas = resolveThreadHttpQuotas(providerInstanceId, sources);

  const windows: QuotaRowData[] = [];
  if (resolved?.kind === "instance") {
    for (const window of selectPrimaryQuotaWindows(resolved.limits.windows)) {
      windows.push({ key: `inst:${window.id}`, label: window.label, window });
    }
  } else if (resolved?.kind === "pool") {
    for (const poolWindow of selectPrimaryQuotaWindows(resolved.windows)) {
      const sample = poolWindow.members[0]?.window;
      if (!sample) continue;
      windows.push({
        key: `pool:${poolWindow.id}`,
        label: poolWindow.label,
        window: {
          ...sample,
          usedPercent: Math.max(0, Math.min(100, 100 - poolWindow.remainingPercent)),
        },
      });
    }
  }

  for (const quota of selectPrimaryQuotaWindows(httpQuotas.map((entry) => entry.window))) {
    const match = httpQuotas.find((entry) => entry.window === quota);
    if (!match) continue;
    windows.push({
      key: `http:${match.key}`,
      label: match.accountLabel ? `${match.accountLabel} · ${quota.label}` : quota.label,
      window: quota,
    });
  }

  return windows.slice(0, 3);
}

function ContextLiquidQuotaSection({
  projection,
  environmentId,
}: {
  readonly projection: ThreadStructure;
  readonly environmentId: EnvironmentId;
}) {
  const { t, locale } = useVialTranslateText();
  const providersByEnv = useEnvironmentProviders();
  const serverConfigs = useServerConfigs();
  const [openedAt] = useState(() => Date.now());
  const rows = collectQuotaRows(projection, environmentId, providersByEnv, serverConfigs, openedAt);

  return (
    <div className="mt-2.5 border-t border-border/60 pt-2.5">
      <div className="mb-1.5 text-2xs font-medium text-muted-foreground">
        {t("Quota & depletion")}
      </div>
      {rows.length === 0 ? (
        <p className="text-2xs text-muted-foreground">{t("No quota limits reported")}</p>
      ) : (
        <div className="space-y-2">
          {rows.map((row) => {
            const prediction = predictQuotaDepletion(row.window, openedAt);
            const windowLabel =
              prediction.bucket === "five_hour"
                ? t("5h window")
                : prediction.bucket === "weekly"
                  ? t("Weekly window")
                  : row.label;

            const barFillClass =
              prediction.status === "exhausted" || prediction.remainingPercent <= 10
                ? "bg-destructive"
                : prediction.status === "at_risk" || prediction.remainingPercent <= 25
                  ? "bg-warning"
                  : "bg-primary";

            const depletionHint =
              prediction.status === "exhausted"
                ? t("Quota exhausted")
                : prediction.status === "at_risk" && prediction.depletesInMs !== null
                  ? t("Depletes in ~{duration}", {
                      duration: formatCompactEta(prediction.depletesInMs, locale),
                    })
                  : prediction.status === "safe"
                    ? t("Safe until reset")
                    : prediction.status === "resetting"
                      ? t("Resetting soon")
                      : t("Not enough usage to predict");

            const resetHint =
              prediction.timeUntilResetMs !== null && prediction.timeUntilResetMs > 0
                ? t("Resets in {duration}", {
                    duration: formatCompactEta(prediction.timeUntilResetMs, locale),
                  })
                : null;

            return (
              <div key={row.key} className="space-y-1">
                <div className="flex items-center justify-between gap-2 text-2xs">
                  <span className="min-w-0 truncate font-medium text-foreground">
                    {windowLabel}
                  </span>
                  <span className="shrink-0 tabular-nums text-muted-foreground">
                    {t("{percent}% left", { percent: prediction.remainingPercent })}
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className={cn(
                      "assistant-bar-grow h-full origin-left rounded-full transition-[width,background-color] duration-300 motion-reduce:animate-none motion-reduce:transition-none",
                      barFillClass,
                    )}
                    style={{ width: `${prediction.remainingPercent}%` }}
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-3xs leading-snug">
                  <span
                    className={cn(
                      prediction.status === "exhausted"
                        ? "text-destructive"
                        : prediction.status === "at_risk"
                          ? "text-warning-foreground"
                          : "text-muted-foreground",
                    )}
                  >
                    {depletionHint}
                  </span>
                  {resetHint ? (
                    <span className="shrink-0 tabular-nums text-muted-foreground">{resetHint}</span>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function ContextLiquidActionsSection({
  environmentId,
  threadId,
  level,
  disconnected,
  onCompleted,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly level: ContextLiquidLevel;
  readonly disconnected: boolean;
  readonly onCompleted: () => void;
}) {
  const { t } = useVialTranslateText();
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const thread = useQuietThreadShell(scopeThreadRef(environmentId, threadId));
  const projects = useProjects();
  const { pendingSubtasks } = useThreadHandoffSummary(scopeThreadRef(environmentId, threadId));
  const startTurn = useAtomCommand(threadEnvironment.startTurn, { reportFailure: false });
  const [busyAction, setBusyAction] = useState<"compact" | "handoff" | null>(null);

  if (!canOperate) return null;

  const isAlert = level === "warning" || level === "danger";
  const project = thread
    ? projects.find(
        (candidate) =>
          candidate.environmentId === environmentId && candidate.id === thread.projectId,
      )
    : undefined;
  const cwd = thread?.worktreePath ?? project?.workspaceRoot ?? "";

  const handleCompact = async () => {
    if (busyAction !== null || disconnected) return;
    if (!thread) {
      const inserted = insertTextIntoActiveComposer("/compact", {
        allowRememberedFallback: true,
      });
      if (inserted.inserted) {
        onCompleted();
      }
      return;
    }
    setBusyAction("compact");
    const result = await startTurn({
      environmentId,
      input: {
        threadId,
        message: {
          messageId: newMessageId(),
          role: "user",
          text: "/compact",
          attachments: [],
        },
        modelSelection: thread.modelSelection,
        runtimeMode: thread.runtimeMode,
        interactionMode: thread.interactionMode,
        dispatchMode: "queue",
        createdAt: new Date().toISOString(),
      },
    });
    setBusyAction(null);
    if (result._tag === "Failure") {
      const error = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: t("Compact failed"),
        description: error instanceof Error ? error.message : String(error),
      });
      return;
    }
    toastManager.add({ type: "success", title: t("Compact dispatched") });
    onCompleted();
  };

  const handleHandoff = async () => {
    if (busyAction !== null || disconnected || !thread) return;
    setBusyAction("handoff");
    const messageId = newMessageId();
    const expectedPath = cwd ? expectedHandoffPath(cwd, threadId) : null;
    const promptText =
      expectedPath !== null
        ? buildHandoffInstruction(expectedPath, pendingSubtasks)
        : t("Fallback handoff prompt");

    const result = await startTurn({
      environmentId,
      input: {
        threadId,
        message: {
          messageId,
          role: "user",
          text: promptText,
          attachments: [],
        },
        modelSelection: thread.modelSelection,
        runtimeMode: thread.runtimeMode,
        interactionMode: thread.interactionMode,
        dispatchMode: "queue",
        createdAt: new Date().toISOString(),
      },
    });
    setBusyAction(null);
    if (result._tag === "Failure") {
      const error = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: t("Handoff failed"),
        description: error instanceof Error ? error.message : String(error),
      });
      return;
    }
    if (expectedPath !== null) {
      try {
        localStorage.setItem(
          `t3-context-handoff:${environmentId}:${threadId}`,
          JSON.stringify({ requestMessageId: messageId, expectedPath }),
        );
      } catch {
        // Storage may be unavailable in restricted contexts.
      }
    }
    toastManager.add({ type: "success", title: t("Handoff dispatched") });
    onCompleted();
  };

  return (
    <div
      data-slot="context-liquid-actions"
      className={cn(
        "space-y-2 rounded-lg border p-2.5",
        level === "danger"
          ? "border-destructive/40 bg-destructive/8"
          : level === "warning"
            ? "border-warning/40 bg-warning/10"
            : "border-border/60 bg-muted/25",
      )}
    >
      <div className="space-y-0.5">
        <div className="text-2xs font-medium text-foreground">{t("Context actions")}</div>
        {isAlert ? (
          <p className="text-3xs leading-snug text-muted-foreground">{t("Context high hint")}</p>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          size="xs"
          variant={isAlert ? "default" : "outline"}
          disabled={disconnected || busyAction !== null}
          data-context-action="compact"
          onClick={() => void handleCompact()}
        >
          <Minimize2Icon aria-hidden="true" />
          <span>{busyAction === "compact" ? t("Compacting...") : t("Compact now (/compact)")}</span>
        </Button>
        {thread ? (
          <Button
            size="xs"
            variant="outline"
            disabled={disconnected || busyAction !== null}
            data-context-action="handoff"
            onClick={() => void handleHandoff()}
          >
            <ArrowRightCircleIcon aria-hidden="true" />
            <span>
              {busyAction === "handoff" ? t("Handoff sending...") : t("Summarize & handoff")}
            </span>
          </Button>
        ) : null}
      </div>
    </div>
  );
}

export function ContextLiquidCapsule({
  projection,
  environmentId,
  threadId,
  disconnected = false,
  stats,
  open,
  onOpenChange,
  onTriggerHover,
  softenPercent = false,
}: {
  readonly projection: ThreadStructure;
  readonly environmentId: EnvironmentId;
  readonly threadId?: ThreadId | undefined;
  readonly disconnected?: boolean | undefined;
  readonly stats: SessionStats;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onTriggerHover?: ((target: HTMLElement | null) => void) | undefined;
  readonly softenPercent?: boolean | undefined;
}) {
  const { t } = useVialTranslateText();
  const hintText = useChatHintText();
  const effectiveThreadId = threadId ?? projection.thread?.id;
  const contextWindow = deriveProjectionContextWindow(projection);
  const liquid = computeContextLiquidState({
    contextWindow,
    fallbackInputTokens: stats.inputTokens,
    fallbackCachedInputTokens: stats.cachedInputTokens,
    fallbackOutputTokens: stats.outputTokens,
    fallbackCacheHitRate: stats.cacheHitRate,
  });

  if (!liquid.hasData) return null;

  const compactLabel =
    liquid.usedPercent !== null
      ? hintText("Context used {percent}%", { percent: Math.round(liquid.usedPercent) })
      : hintText("Used {tokens} tokens", { tokens: formatContextWindowTokens(liquid.usedTokens) });
  const totalSessionTokens =
    stats.inputTokens !== null || stats.outputTokens !== null
      ? formatTokenCount((stats.inputTokens ?? 0) + (stats.outputTokens ?? 0))
      : null;
  const cachedReadText =
    stats.cachedInputTokens !== null ? formatTokenCount(stats.cachedInputTokens) : null;
  const rateNumber = stats.outputRate === null ? null : Math.round(stats.outputRate);
  const hoverTooltip = [
    totalSessionTokens !== null
      ? hintText("Total {tokens} tokens", { tokens: totalSessionTokens })
      : null,
    liquid.cacheHitPercent !== null
      ? hintText("Cache hit {percent}%", { percent: liquid.cacheHitPercent })
      : null,
    rateNumber !== null ? hintText("Average speed {rate} tok/s", { rate: rateNumber }) : null,
    hintText("Click for details"),
  ]
    .filter(Boolean)
    .join(" · ");
  const fillColorClass = liquidFillClass(liquid.level);
  const isSoftPercent = softenPercent && liquid.usedPercent !== null && liquid.level === "normal";

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <SharedTooltipTrigger
        disabled={open}
        label={hoverTooltip}
        side="top"
        sideOffset={8}
        render={
          <PopoverTrigger
            render={
              <button
                type="button"
                className="group/liquid"
                data-v9-stats-trig="liquid"
                data-v9-stats-soft={isSoftPercent ? "true" : undefined}
                data-context-liquid-level={liquid.level}
                aria-label={compactLabel}
                onMouseEnter={(event) => onTriggerHover?.(event.currentTarget)}
              />
            }
          />
        }
      >
        <span
          aria-hidden="true"
          className={cn(
            "relative inline-flex h-3.5 w-2 shrink-0 items-end overflow-hidden rounded-full border",
            isSoftPercent
              ? "border-border/55 bg-muted/40 opacity-65 transition-opacity duration-150 group-hover/liquid:opacity-100 group-data-[popup-open]/liquid:opacity-100 motion-reduce:transition-none"
              : "border-border/80 bg-muted/60",
          )}
        >
          <span
            className={cn(
              "block w-full rounded-b-full transition-[height,background-color] duration-300 motion-reduce:transition-none",
              isSoftPercent ? "bg-muted-foreground/75" : fillColorClass,
            )}
            style={{ height: `${liquid.visualFillPercent}%` }}
          />
        </span>
        <span
          className={cn(
            "tabular-nums",
            liquid.level === "danger"
              ? "text-destructive"
              : liquid.level === "warning"
                ? "text-warning-foreground"
                : undefined,
          )}
        >
          {compactLabel}
        </span>
      </SharedTooltipTrigger>
      <PopoverPopup
        data-session-stats-popup
        side="top"
        align="center"
        sideOffset={10}
        padding="none"
      >
        {open ? (
          <div className="space-y-2.5 text-foreground">
            <div className="flex items-center justify-between gap-2">
              <PopoverTitle>{t("Context & quota")}</PopoverTitle>
              <Badge size="sm" variant={liquidBadgeVariant(liquid.level)}>
                {t(LIQUID_LEVEL_LABEL_KEY[liquid.level])}
              </Badge>
            </div>

            <div className="flex items-center gap-3 rounded-lg border border-border/60 bg-muted/30 p-2.5">
              <div
                aria-hidden="true"
                className="relative flex h-12 w-3.5 shrink-0 items-end overflow-hidden rounded-full border border-border bg-muted/70"
              >
                <div
                  className={cn(
                    "w-full rounded-b-full transition-[height,background-color] duration-300 motion-reduce:transition-none",
                    fillColorClass,
                  )}
                  style={{ height: `${liquid.visualFillPercent}%` }}
                />
              </div>
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-2xs text-muted-foreground">{t("Context usage")}</span>
                  <span className="text-sm font-semibold tabular-nums text-foreground">
                    {liquid.usedPercent !== null
                      ? `${Math.round(liquid.usedPercent)}%`
                      : formatContextWindowTokens(liquid.usedTokens)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 text-2xs text-muted-foreground">
                  <span>{t("Used / Limit")}</span>
                  <span className="tabular-nums text-foreground">
                    {liquid.maxTokens !== null
                      ? `${formatContextWindowTokens(liquid.usedTokens)} / ${formatContextWindowTokens(liquid.maxTokens)}`
                      : formatContextWindowTokens(liquid.usedTokens)}
                  </span>
                </div>
                {liquid.remainingTokens !== null ? (
                  <div className="flex items-center justify-between gap-2 text-2xs text-muted-foreground">
                    <span>{t("Remaining context")}</span>
                    <span className="tabular-nums">
                      {formatContextWindowTokens(liquid.remainingTokens)}
                    </span>
                  </div>
                ) : null}
                {totalSessionTokens !== null ? (
                  <div className="flex items-center justify-between gap-2 text-2xs text-muted-foreground">
                    <span>{hintText("Session total tokens")}</span>
                    <span className="tabular-nums text-foreground">
                      {totalSessionTokens}
                      {cachedReadText !== null
                        ? ` · ${hintText("Cache read")} ${cachedReadText}`
                        : ""}
                    </span>
                  </div>
                ) : null}
                {liquid.autoCompactThreshold !== null ? (
                  <div className="text-3xs text-muted-foreground">
                    {t("Auto-compact at {tokens}", {
                      tokens: formatContextWindowTokens(liquid.autoCompactThreshold),
                    })}
                  </div>
                ) : null}
              </div>
            </div>

            {effectiveThreadId && (liquid.level === "warning" || liquid.level === "danger") ? (
              <ContextLiquidActionsSection
                environmentId={environmentId}
                threadId={effectiveThreadId}
                level={liquid.level}
                disconnected={disconnected}
                onCompleted={() => onOpenChange(false)}
              />
            ) : null}

            {liquid.slices.length > 0 ? (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-2xs text-muted-foreground">
                  <span>{t("Context slices")}</span>
                  {liquid.cacheHitPercent !== null ? (
                    <span className="tabular-nums text-foreground">
                      {t("Cache hit")} {liquid.cacheHitPercent}%
                    </span>
                  ) : null}
                </div>
                <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-muted">
                  {liquid.slices.map((slice) => (
                    <div
                      key={slice.kind}
                      className={cn(
                        "h-full transition-[width] duration-300 motion-reduce:transition-none",
                        sliceBarClass(slice.kind),
                      )}
                      style={{ width: `${Math.max(2, slice.shareOfUsed)}%` }}
                    />
                  ))}
                </div>
                <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-2xs">
                  {liquid.slices.map((slice) => (
                    <div key={slice.kind} className="flex items-center justify-between gap-1.5">
                      <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
                        <span
                          aria-hidden="true"
                          className={cn("size-2 shrink-0 rounded-full", sliceBarClass(slice.kind))}
                        />
                        <span className="truncate">{t(SLICE_LABEL_KEY[slice.kind])}</span>
                      </span>
                      <span className="shrink-0 tabular-nums text-foreground">
                        {formatContextWindowTokens(slice.tokens)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            <ContextLiquidQuotaSection projection={projection} environmentId={environmentId} />

            {effectiveThreadId && liquid.level === "normal" ? (
              <ContextLiquidActionsSection
                environmentId={environmentId}
                threadId={effectiveThreadId}
                level={liquid.level}
                disconnected={disconnected}
                onCompleted={() => onOpenChange(false)}
              />
            ) : null}
          </div>
        ) : null}
      </PopoverPopup>
    </Popover>
  );
}
