import type { ThreadStructure } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId, OrchestrationV2RunStatus, ThreadId } from "@t3tools/contracts";
import { memo, useLayoutEffect, useRef, useState } from "react";

import { ContextLiquidCapsule } from "../../custom/ContextLiquidCapsule";
import { useChatHintText, type ChatHintCopyKey } from "../../custom/i18n/chatHintText";
import { useUiText } from "../../i18n/useUiText";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../ui/popover";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import "./composerV9.css";
import { formatTokenCount, selectSessionStats } from "./sessionStats";
import { useVisibleTurnClock } from "./TurnThroughputStatus";

const runLabels: Partial<Record<OrchestrationV2RunStatus, ChatHintCopyKey>> = {
  preparing: "Preparing",
  starting: "Connecting to the model",
  queued: "Queued",
  waiting: "Waiting",
};

function formatReadableDuration(
  value: number,
  hintText: (key: ChatHintCopyKey, values?: Readonly<Record<string, unknown>>) => string,
  compact = false,
): string {
  const seconds = Math.floor(Math.max(0, value) / 1000);
  if (seconds < 60) return hintText("{seconds}s", { seconds });
  const minutes = Math.floor(seconds / 60);
  if (compact) return hintText("{minutes}m", { minutes });
  if (minutes < 60) {
    return hintText("{minutes}m {seconds}s", { minutes, seconds: seconds % 60 });
  }
  return hintText("{hours}h {minutes}m", {
    hours: Math.floor(minutes / 60),
    minutes: minutes % 60,
  });
}

function positionStatsDockPill(pill: HTMLElement | null, btn: HTMLElement | null) {
  if (!pill) return;
  if (!btn) {
    pill.style.opacity = "0";
    return;
  }
  pill.style.opacity = "1";
  pill.style.width = `${btn.offsetWidth}px`;
  pill.style.transform = `translateX(${btn.offsetLeft}px)`;
}

export const SessionStatsBar = memo(function SessionStatsBar({
  projection,
  environmentId,
  threadId,
  disconnected,
  hasComposerContextRing = false,
}: {
  projection: ThreadStructure;
  environmentId: EnvironmentId;
  threadId: ThreadId;
  itemCount: number;
  disconnected: boolean;
  hasComposerContextRing?: boolean | undefined;
}) {
  const uiText = useUiText();
  const hintText = useChatHintText();
  const stats = selectSessionStats(projection);
  const [open, setOpen] = useState<"session" | "liquid" | null>(null);
  const clusterRef = useRef<HTMLDivElement>(null);
  const dockPillRef = useRef<HTMLDivElement>(null);
  const current = stats.current;
  const now = useVisibleTurnClock(current !== null && !disconnected);

  const moveDockPill = (btn: HTMLElement | null) => {
    positionStatsDockPill(dockPillRef.current, btn);
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs the V9 hover/active dock pill when a popover opens or closes
  useLayoutEffect(() => {
    if (!open) {
      positionStatsDockPill(dockPillRef.current, null);
      return;
    }
    const target = clusterRef.current?.querySelector<HTMLElement>(`[data-v9-stats-trig="${open}"]`);
    positionStatsDockPill(dockPillRef.current, target ?? null);
  }, [open]);

  if (stats.runCount === 0 && (hasComposerContextRing || !stats.usageReported)) return null;

  const notRecorded = uiText("Not recorded");
  const notReported = uiText("Not reported");
  const rateNumber = stats.outputRate === null ? null : Math.round(stats.outputRate);
  const rounds =
    stats.turns === 1
      ? hintText("Conversation round: 1")
      : hintText("Conversation rounds: {count}", { count: stats.turns });
  const steps = (count: number) =>
    uiText(count === 1 ? "{count} step" : "{count} steps", { count });
  const hintSteps = (count: number) =>
    hintText(count === 1 ? "{count} step" : "{count} steps", { count });
  const total = (stats.inputTokens ?? 0) + (stats.outputTokens ?? 0);
  const totalText =
    stats.inputTokens === null && stats.outputTokens === null ? null : formatTokenCount(total);
  const cacheHitPercent = stats.cacheHitRate === null ? null : Math.round(stats.cacheHitRate * 100);
  const busyMs = stats.modelMs + stats.toolMs;
  const modelShare = stats.timedTurns && busyMs > 0 ? stats.modelMs / busyMs : null;
  const modelPct = modelShare === null ? null : Math.round(modelShare * 100);
  const toolPct = modelPct === null ? null : 100 - modelPct;

  const title = uiText("Session overview");
  const currentRound =
    current === null ? null : hintText("Round {count}", { count: stats.turns + 1 });
  const activeStatusLabel =
    current === null
      ? null
      : hintText(disconnected ? "Disconnected" : (runLabels[current.status] ?? "In progress"));
  const elapsedLabel =
    current === null
      ? null
      : hintText("Elapsed {duration}", {
          duration: formatReadableDuration(now - current.startMs, hintText, true),
        });

  const wideLeftSummary =
    current === null
      ? rounds
      : [currentRound, activeStatusLabel, elapsedLabel].filter(Boolean).join(" · ");
  const narrowLeftSummary =
    current === null ? rounds : [currentRound, activeStatusLabel].filter(Boolean).join(" · ");

  const sessionTooltip =
    current === null
      ? [
          stats.steps > 0 ? hintSteps(stats.steps) : null,
          rateNumber !== null ? hintText("Average speed {rate} tok/s", { rate: rateNumber }) : null,
          totalText !== null ? hintText("Total {tokens} tokens", { tokens: totalText }) : null,
          cacheHitPercent !== null
            ? hintText("Cache hit {percent}%", { percent: cacheHitPercent })
            : null,
          hintText("Click for details"),
        ]
          .filter(Boolean)
          .join(" · ")
      : [
          current.steps > 0 ? hintSteps(current.steps) : null,
          elapsedLabel,
          hintText("Click for details"),
        ]
          .filter(Boolean)
          .join(" · ");

  return (
    <div data-session-stats aria-label={uiText("Session statistics")}>
      <div
        ref={clusterRef}
        data-v9-stats-cluster
        onMouseLeave={() => {
          if (!open) moveDockPill(null);
        }}
      >
        <div ref={dockPillRef} aria-hidden="true" data-v9-stats-dock-pill />

        <Popover
          open={open === "session"}
          onOpenChange={(next) => setOpen(next ? "session" : null)}
        >
          <SharedTooltipTrigger
            disabled={open === "session"}
            label={sessionTooltip}
            side="top"
            sideOffset={8}
            render={
              <PopoverTrigger
                render={
                  <button
                    type="button"
                    data-v9-stats-trig="session"
                    onMouseEnter={(event) => moveDockPill(event.currentTarget)}
                  />
                }
              />
            }
          >
            <span
              aria-hidden="true"
              data-v9-stats-dot
              data-running={current !== null ? "true" : undefined}
            />
            <span data-v9-stats-wide>{wideLeftSummary}</span>
            <span data-v9-stats-narrow>{narrowLeftSummary}</span>
          </SharedTooltipTrigger>
          <PopoverPopup
            data-session-stats-popup
            side="top"
            align="center"
            sideOffset={10}
            padding="none"
          >
            <div data-session-stats-details>
              {/* Layer 1: Title + concise status badge */}
              <div data-v9-stats-head>
                <PopoverTitle>{title}</PopoverTitle>
                <span data-v9-badge={current === null ? "ok" : "ac"}>
                  {current === null ? uiText("3-layer summary") : activeStatusLabel}
                </span>
              </div>

              {/* Layer 2: Dual KPI grid */}
              <div data-v9-stats-grid data-bordered="true">
                <div>
                  <div data-v9-stats-kpi-label>{uiText("Rounds & steps")}</div>
                  <div data-v9-stats-kpi-value>
                    {current === null ? stats.turns : stats.turns + 1}
                    <small>
                      {" "}
                      {uiText("rounds")} ·{" "}
                      {steps(current === null ? stats.steps : stats.steps + current.steps)}
                    </small>
                  </div>
                </div>
                <div>
                  <div data-v9-stats-kpi-label>{uiText("Average rate")}</div>
                  <div data-v9-stats-kpi-value>
                    {rateNumber !== null ? (
                      <>
                        {rateNumber}
                        <small> {uiText("/s")}</small>
                      </>
                    ) : (
                      <small>{notReported}</small>
                    )}
                  </div>
                </div>
              </div>

              {/* Layer 3: Model thinking vs tool execution split */}
              <div data-v9-stats-foot>
                {modelPct !== null && toolPct !== null ? (
                  <>
                    <span>{uiText("Model thinking {percent}%", { percent: modelPct })}</span>
                    <span>{uiText("Tool execution {percent}%", { percent: toolPct })}</span>
                  </>
                ) : (
                  <>
                    <span>{uiText("Model time")}</span>
                    <span>{notRecorded}</span>
                  </>
                )}
              </div>
            </div>
          </PopoverPopup>
        </Popover>

        {!hasComposerContextRing && stats.usageReported ? (
          <>
            <span aria-hidden="true" data-v9-stats-sep />
            <ContextLiquidCapsule
              projection={projection}
              environmentId={environmentId}
              threadId={threadId}
              disconnected={disconnected}
              stats={stats}
              open={open === "liquid"}
              onOpenChange={(next) => setOpen(next ? "liquid" : null)}
              onTriggerHover={moveDockPill}
            />
          </>
        ) : !hasComposerContextRing && current !== null ? (
          <>
            <span aria-hidden="true" data-v9-stats-sep />
            <span className="px-2 text-xs text-muted-foreground">
              {hintText("Reported after this turn")}
            </span>
          </>
        ) : null}
      </div>
    </div>
  );
});
