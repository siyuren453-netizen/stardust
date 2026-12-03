import type { ThreadStructure } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { memo, useLayoutEffect, useRef, useState } from "react";

import { ContextLiquidCapsule } from "../../custom/ContextLiquidCapsule";
import { useChatHintText } from "../../custom/i18n/chatHintText";
import { useUiText } from "../../i18n/useUiText";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../ui/popover";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import "./composerV9.css";
import { formatTokenCount, selectSessionStats, type SessionStats } from "./sessionStats";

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

interface SessionStatsBarProps {
  projection: ThreadStructure;
  environmentId: EnvironmentId;
  threadId: ThreadId;
  disconnected: boolean;
  hasComposerContextRing?: boolean | undefined;
}

export const SessionStatsBar = memo(function SessionStatsBar(props: SessionStatsBarProps) {
  const stats = selectSessionStats(props.projection);
  if (stats.current !== null) return null;
  if (stats.runCount === 0 && (props.hasComposerContextRing || !stats.usageReported)) return null;
  return (
    <div data-session-stats-dock className="pointer-events-auto max-md:hidden">
      <SessionStatsDetails {...props} stats={stats} />
    </div>
  );
});

function SessionStatsDetails({
  projection,
  environmentId,
  threadId,
  disconnected,
  hasComposerContextRing,
  stats,
}: SessionStatsBarProps & { stats: SessionStats }) {
  const uiText = useUiText();
  const hintText = useChatHintText();
  const [open, setOpen] = useState<"session" | "liquid" | null>(null);
  const clusterRef = useRef<HTMLDivElement>(null);
  const dockPillRef = useRef<HTMLDivElement>(null);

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
  const sessionTooltip = [
    stats.steps > 0 ? hintSteps(stats.steps) : null,
    rateNumber !== null ? hintText("Average speed {rate} tok/s", { rate: rateNumber }) : null,
    totalText !== null ? hintText("Total {tokens} tokens", { tokens: totalText }) : null,
    cacheHitPercent !== null
      ? hintText("Cache hit {percent}%", { percent: cacheHitPercent })
      : null,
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
            <span aria-hidden="true" data-v9-stats-dot />
            <span>{rounds}</span>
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
                <span data-v9-badge="ok">{uiText("3-layer summary")}</span>
              </div>

              {/* Layer 2: Dual KPI grid */}
              <div data-v9-stats-grid data-bordered="true">
                <div>
                  <div data-v9-stats-kpi-label>{uiText("Rounds & steps")}</div>
                  <div data-v9-stats-kpi-value>
                    {stats.turns}
                    <small>
                      {" "}
                      {uiText("rounds")} · {steps(stats.steps)}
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
        ) : null}
      </div>
    </div>
  );
}
