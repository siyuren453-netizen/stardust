import {
  type EnvironmentProject,
  type EnvironmentThreadShell,
  threadRuntimeCanArchive,
} from "@t3tools/client-runtime/state/models";
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  CheckIcon,
  Columns2Icon,
  MessagesSquareIcon,
  UsersIcon,
  WorkflowIcon,
} from "lucide-react";
import type { ComponentType } from "react";

import { ProjectFavicon } from "../components/ProjectFavicon";
import { ProviderInstanceIcon } from "../components/chat/ProviderInstanceIcon";
import {
  AgentStatusMark,
  AgentStatusRing,
  type AgentStatus,
} from "../components/shell/AgentStatusMark";
import { Button } from "../components/ui/button";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { cn } from "../lib/utils";
import { useUiText } from "~/i18n/useUiText";
import { AssistantAvatar, type AssistantAvatarMood } from "./AssistantAvatar";
import { useOverviewText } from "./i18n/overviewText";
import type { PanoramicProviderDisplay } from "./PanoramicFlowCanvas";
import {
  formatCanvasTimestamp,
  shortModelName,
  type PanoramicColumnId,
  type PanoramicInitiatorNode,
  type PanoramicSessionChildItem,
  type PanoramicSessionGroup,
  type PanoramicSubagentSummary,
  type PanoramicThreadStatus,
} from "./panoramicDashboard.logic";

export interface PanoramicElapsedTextProps {
  readonly startedAt: string | null;
  readonly fallbackNowMs: number;
  readonly fallbackLabel: string;
  readonly className?: string | undefined;
}

const GLIMMER_WARN_DOT_CLASS = "inline-block size-[7px] shrink-0 rounded-full bg-(--glimmer-warn)";

const GLIMMER_WARN_PILL_CLASS =
  "inline-flex h-4.5 shrink-0 items-center rounded-full border border-(--glimmer-warn)/30 bg-(--glimmer-warn-soft) px-1.5 text-2xs leading-4.5 font-semibold whitespace-nowrap text-(--glimmer-warn)";

function toAgentStatus(column: PanoramicColumnId): AgentStatus {
  if (column === "running") return "running";
  if (column === "needs_you") return "waiting";
  if (column === "error") return "error";
  return "idle";
}

export function PanoramicStatusMark({
  column,
  labelKey,
  size = "md",
  providerDisplay,
  className,
}: {
  readonly column: PanoramicColumnId;
  readonly labelKey?: PanoramicThreadStatus["labelKey"] | undefined;
  readonly size?: "sm" | "md" | undefined;
  readonly providerDisplay?: PanoramicProviderDisplay | undefined;
  readonly className?: string | undefined;
}) {
  if (column === "running") {
    return (
      <span
        aria-hidden
        data-status-dot="running"
        className={cn(
          "inline-grid shrink-0 place-items-center",
          providerDisplay ? "size-5.5" : size === "sm" ? "size-3.5" : "size-4",
          className,
        )}
      >
        {providerDisplay ? (
          <AgentStatusMark
            driverKind={providerDisplay.driverKind}
            displayName={providerDisplay.displayName}
            status="running"
          />
        ) : (
          <span className="relative inline-block size-3.5 shrink-0">
            <AgentStatusRing status="running" />
          </span>
        )}
      </span>
    );
  }
  if (column === "needs_you") {
    return (
      <span
        aria-hidden
        data-status-dot="needs_you"
        className={cn("inline-grid h-4.5 w-3.5 shrink-0 place-items-center", className)}
      >
        <span className={GLIMMER_WARN_DOT_CLASS} />
      </span>
    );
  }
  if (column === "error") {
    return (
      <span
        aria-hidden
        data-status-dot="error"
        className={cn("inline-grid h-4.5 w-3.5 shrink-0 place-items-center", className)}
      >
        <span className="inline-block size-[7px] rounded-full bg-(--glimmer-bad)" />
      </span>
    );
  }
  if (labelKey === "Phase WAITING") {
    return (
      <span
        aria-hidden
        data-status-dot="waiting"
        className={cn("inline-grid h-4.5 w-3.5 shrink-0 place-items-center", className)}
      >
        <span className="inline-block size-1.5 rounded-full border border-muted-foreground/65" />
      </span>
    );
  }
  return (
    <span
      aria-hidden
      data-status-dot={column}
      className={cn("inline-grid h-4.5 w-3.5 shrink-0 place-items-center", className)}
    >
      <CheckIcon className="size-3.5 stroke-2 text-muted-foreground/75" />
    </span>
  );
}

export function deriveAssistantCardMood(
  status: PanoramicThreadStatus,
  hasActiveSessions: boolean,
): AssistantAvatarMood {
  if (!hasActiveSessions) return "idle";
  if (status.column === "running") return "working";
  if (status.column === "needs_you") return "waiting";
  if (status.column === "error") return "error";
  return "idle";
}

export function cardSurfaceClassName(
  highlighted: boolean,
  dimmed: boolean,
  running = false,
  column?: PanoramicColumnId,
): string {
  if (column === "needs_you" || column === "error") {
    return cn(
      column === "needs_you"
        ? "border-(--glimmer-warn)/45 bg-(--glimmer-warn-soft)/55"
        : "border-(--glimmer-bad)/50 bg-(--glimmer-bad)/8",
      dimmed && "opacity-35",
      highlighted && "ring-1 ring-current/20",
    );
  }
  if (highlighted) {
    return "border-(--glimmer-line-strong) bg-(--glimmer-pick-desk) ring-1 ring-(--glimmer-line-strong) shadow-sm";
  }
  if (dimmed) {
    return "border-(--glimmer-line) bg-(--glimmer-raise)/42 opacity-35";
  }
  if (running) {
    return "border-(--glimmer-lamp-ring) bg-(--glimmer-raise)/92 ring-1 ring-(--glimmer-lamp-ring)/55 shadow-xs hover:border-(--glimmer-lamp-text)/45 [[data-stardust-wallpaper='on']_&]:bg-(--glimmer-raise)/76";
  }
  return "border-(--glimmer-line) bg-(--glimmer-raise)/84 shadow-xs hover:border-(--glimmer-line-strong) hover:bg-(--glimmer-raise) [[data-stardust-wallpaper='on']_&]:bg-(--glimmer-raise)/72";
}

function estimateTurns(thread: EnvironmentThreadShell): number | null {
  if (thread.visibleItemCount > 0) {
    return Math.max(1, Math.ceil(thread.visibleItemCount / 2));
  }
  return null;
}

export function SessionFlowCard({
  ElapsedText,
  nodeId,
  thread,
  status,
  subagentSummary,
  extraMetaLabel,
  initiatorLabel,
  startedAt,
  updatedAt,
  providerDisplay,
  nowMs,
  highlighted,
  dimmed,
  compactMobile = false,
  onHoverChange,
  onOpenThread,
  onOpenSplit,
  onToggleArchive,
}: {
  readonly ElapsedText: ComponentType<PanoramicElapsedTextProps>;
  readonly nodeId: string;
  readonly thread: EnvironmentThreadShell;
  readonly status: PanoramicThreadStatus;
  readonly subagentSummary?: PanoramicSubagentSummary | undefined;
  readonly extraMetaLabel?: string | undefined;
  readonly initiatorLabel: string;
  readonly startedAt: string | null;
  readonly updatedAt: string;
  readonly providerDisplay: PanoramicProviderDisplay;
  readonly nowMs: number;
  readonly highlighted: boolean;
  readonly dimmed: boolean;
  readonly compactMobile?: boolean;
  readonly onHoverChange: (nodeId: string | null) => void;
  readonly onOpenThread: (thread: EnvironmentThreadShell) => void;
  readonly onOpenSplit: (thread: EnvironmentThreadShell) => void;
  readonly onToggleArchive: (thread: EnvironmentThreadShell) => void;
}) {
  const { t } = useOverviewText();
  const title =
    thread.title === "New thread"
      ? t("New conversation title")
      : thread.title.trim() || t("Untitled thread");
  const modelText =
    providerDisplay.modelDisplayName ??
    shortModelName(thread.modelSelection?.model) ??
    providerDisplay.displayName;
  const text = useUiText();
  const effort = providerDisplay.effortLabel ? text(providerDisplay.effortLabel) : null;
  const turns = estimateTurns(thread);
  const startLabel = formatCanvasTimestamp(startedAt, nowMs);
  const recentLabel = formatCanvasTimestamp(updatedAt, nowMs);
  const isArchived = thread.archivedAt != null;
  const canArchive = isArchived || threadRuntimeCanArchive(thread.runtime);
  const isCardRunning = status.column === "running" || (subagentSummary?.running ?? 0) > 0;
  const statusLabel = t(status.labelKey);

  const renderStatusEnd = () => {
    if (status.column === "running") {
      return (
        <span className="inline-flex h-4.5 items-center rounded-full border border-(--glimmer-lamp-ring) bg-(--glimmer-lamp-ring)/35 px-1.5 text-2xs leading-none">
          <ElapsedText
            startedAt={
              startedAt ?? thread.latestRun?.startedAt ?? thread.runtime?.updatedAt ?? null
            }
            fallbackNowMs={nowMs}
            fallbackLabel={statusLabel}
            className="text-2xs leading-none"
          />
        </span>
      );
    }
    if (status.column === "needs_you") {
      return <span className={GLIMMER_WARN_PILL_CLASS}>{statusLabel}</span>;
    }
    if (status.column === "error") {
      return (
        <span className="inline-flex h-4.5 items-center rounded-full border border-(--glimmer-bad)/35 bg-(--glimmer-bad)/12 px-1.5 text-2xs leading-none font-medium whitespace-nowrap text-(--glimmer-bad)">
          {statusLabel}
        </span>
      );
    }
    if (status.labelKey === "Phase WAITING" || isArchived) {
      return (
        <span className="inline-flex h-4.5 items-center rounded-full border border-(--glimmer-line) bg-(--glimmer-seg) px-1.5 text-2xs leading-none whitespace-nowrap text-muted-foreground">
          {statusLabel}
        </span>
      );
    }
    return (
      <span className="glimmer-num tabular-nums text-2xs whitespace-nowrap text-muted-foreground">
        {recentLabel ?? statusLabel}
      </span>
    );
  };

  return (
    <article
      data-flow-node-id={nodeId}
      data-flow-highlighted={highlighted ? "true" : undefined}
      data-flow-running={isCardRunning ? "true" : undefined}
      onMouseEnter={() => onHoverChange(nodeId)}
      onMouseLeave={() => onHoverChange(null)}
      onFocus={() => onHoverChange(nodeId)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          onHoverChange(null);
        }
      }}
      className={cn(
        "group/flow-card relative flex min-w-0 flex-col rounded-lg border px-2.5 py-2 transition-[border-color,background-color,opacity,box-shadow] duration-150",
        cardSurfaceClassName(highlighted, dimmed, isCardRunning, status.column),
      )}
    >
      <SharedTooltipTrigger
        label={title}
        render={
          <button
            type="button"
            aria-label={title}
            onClick={() => onOpenThread(thread)}
            className="absolute inset-0 z-0 cursor-pointer rounded-lg text-xs outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          />
        }
      />

      <div
        className={cn(
          "pointer-events-none grid min-w-0 items-center gap-x-1.5",
          status.column === "running"
            ? "grid-cols-[22px_minmax(0,1fr)_auto]"
            : "grid-cols-[14px_minmax(0,1fr)_auto]",
        )}
      >
        <PanoramicStatusMark
          column={status.column}
          labelKey={status.labelKey}
          providerDisplay={status.column === "running" ? providerDisplay : undefined}
        />

        <span
          className={cn(
            "min-w-0 text-left text-xs leading-snug font-medium text-foreground",
            compactMobile ? "line-clamp-2 min-h-0" : "truncate",
          )}
        >
          {title}
        </span>

        {/* Keep status badge and hover actions in adjacent flex slots so quick buttons never overlap status text. */}
        <div className="pointer-events-auto relative z-10 flex shrink-0 items-center gap-1.5">
          <div data-slot="session-status-slot" className="flex shrink-0 items-center">
            {renderStatusEnd()}
          </div>
          <div
            data-slot="session-hover-actions"
            className={cn(
              "flex shrink-0 items-center gap-0.5 transition-opacity duration-(--motion-hover)",
              compactMobile
                ? "opacity-100"
                : "opacity-0 group-focus-within/flow-card:opacity-100 group-hover/flow-card:opacity-100 pointer-coarse:opacity-100",
            )}
          >
            <SharedTooltipTrigger
              label={t("Open in split")}
              render={
                <Button
                  size="icon-micro"
                  variant="ghost-muted"
                  aria-label={t("Open in split")}
                  onClick={() => onOpenSplit(thread)}
                >
                  <Columns2Icon />
                </Button>
              }
            />
            <SharedTooltipTrigger
              label={isArchived ? t("Unarchive thread") : t("Archive thread")}
              render={
                <Button
                  size="icon-micro"
                  variant="ghost-muted"
                  disabled={!canArchive}
                  aria-label={isArchived ? t("Unarchive thread") : t("Archive thread")}
                  onClick={() => onToggleArchive(thread)}
                >
                  {isArchived ? <ArchiveRestoreIcon /> : <ArchiveIcon />}
                </Button>
              }
            />
          </div>
        </div>
      </div>

      <div className="pointer-events-none mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 pl-5 text-2xs leading-4 text-muted-foreground">
        <span className="inline-flex max-w-60 shrink-0 items-center gap-1 rounded-md border border-(--glimmer-line) bg-(--glimmer-seg)/80 px-1.5 py-0.5 text-2xs leading-none font-medium text-foreground/85">
          <ProviderInstanceIcon
            driverKind={providerDisplay.driverKind}
            displayName={providerDisplay.displayName}
            accentColor={providerDisplay.accentColor}
            acpRegistryAgentId={providerDisplay.acpRegistryAgentId}
            acpRegistryIconUrl={providerDisplay.acpRegistryIconUrl}
            size="compact"
            iconClassName="size-3"
          />
          <span className="min-w-0 truncate">{modelText}</span>
          {effort ? (
            <span className="shrink-0 font-mono text-2xs whitespace-nowrap text-muted-foreground/90">
              {effort}
            </span>
          ) : null}
        </span>

        <span className="max-w-32 truncate">{initiatorLabel}</span>
        {extraMetaLabel ? <span className="max-w-28 truncate">{extraMetaLabel}</span> : null}
        {turns !== null ? (
          <span className="glimmer-num tabular-nums text-muted-foreground/85">
            {t("{count} turns", { count: turns })}
          </span>
        ) : null}
        {startLabel ? (
          <span className="glimmer-num tabular-nums text-muted-foreground/80">
            {t("Started {time}", { time: startLabel })}
          </span>
        ) : null}
      </div>

      {subagentSummary && subagentSummary.total > 0 ? (
        <div
          data-slot="session-subagent-summary"
          className="mt-1.5 flex flex-wrap items-center gap-1 border-t border-(--glimmer-line)/75 pt-1 pl-5 text-2xs leading-none"
        >
          <span className="glimmer-num tabular-nums font-medium text-muted-foreground">
            {t("Subagents badge {count}", { count: subagentSummary.total })}
          </span>
          {subagentSummary.running > 0 ? (
            <span className="glimmer-num tabular-nums inline-flex items-center gap-1 rounded-full border border-(--glimmer-lamp-ring) bg-(--glimmer-lamp-ring)/30 px-1.5 py-0.5 font-medium text-(--glimmer-lamp-text)">
              <span aria-hidden className="relative inline-block size-3 shrink-0">
                <AgentStatusRing status="running" />
              </span>
              {t("Subagent summary running", { count: subagentSummary.running })}
            </span>
          ) : null}
          {subagentSummary.needsYou > 0 ? (
            <span className="glimmer-num tabular-nums inline-flex items-center gap-1 rounded-full border border-(--glimmer-warn)/30 bg-(--glimmer-warn-soft) px-1.5 py-0.5 font-semibold text-(--glimmer-warn)">
              {t("Subagent summary attention", { count: subagentSummary.needsYou })}
            </span>
          ) : null}
          {subagentSummary.error > 0 ? (
            <span className="glimmer-num tabular-nums inline-flex items-center gap-1 rounded-full border border-(--glimmer-bad)/35 bg-(--glimmer-bad)/12 px-1.5 py-0.5 font-medium text-(--glimmer-bad)">
              {t("Subagent summary failed", { count: subagentSummary.error })}
            </span>
          ) : null}
          {subagentSummary.waiting > 0 ? (
            <span className="glimmer-num tabular-nums inline-flex items-center gap-1 rounded-full border border-(--glimmer-line) bg-(--glimmer-seg) px-1.5 py-0.5 font-medium text-muted-foreground">
              {t("Subagent summary waiting", { count: subagentSummary.waiting })}
            </span>
          ) : null}
          {subagentSummary.done > 0 ? (
            <span className="glimmer-num tabular-nums inline-flex items-center rounded-full border border-(--glimmer-line) bg-(--glimmer-seg)/60 px-1.5 py-0.5 text-muted-foreground">
              {t("Subagent summary done", { count: subagentSummary.done })}
            </span>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}

export function SubagentCapsuleCard({
  ElapsedText,
  child,
  providerDisplay,
  nowMs,
  highlighted,
  dimmed,
  onHoverChange,
  onOpenThread,
  onOpenSplit,
}: {
  readonly ElapsedText: ComponentType<PanoramicElapsedTextProps>;
  readonly child: PanoramicSessionChildItem;
  readonly providerDisplay: PanoramicProviderDisplay;
  readonly nowMs: number;
  readonly highlighted: boolean;
  readonly dimmed: boolean;
  readonly onHoverChange: (nodeId: string | null) => void;
  readonly onOpenThread: (thread: EnvironmentThreadShell) => void;
  readonly onOpenSplit: (thread: EnvironmentThreadShell) => void;
}) {
  const { t } = useOverviewText();
  const title = child.thread.title.trim() || t("Untitled thread");
  const statusLabel = t(child.status.labelKey);
  const tagLabel = child.kind === "subagent" ? t("Subagent tag") : t("Child session tag");
  const modelTag =
    providerDisplay.modelDisplayName ?? child.modelLabel ?? providerDisplay.displayName;
  const tooltipParts = [title, statusLabel, child.modelLabel ?? tagLabel].filter(Boolean);
  const isRunning = child.status.column === "running";

  return (
    <article
      data-flow-node-id={child.nodeId}
      data-flow-highlighted={highlighted ? "true" : undefined}
      data-flow-running={isRunning ? "true" : undefined}
      data-subagent-status={child.status.column}
      aria-label={tooltipParts.join(" · ")}
      onMouseEnter={() => onHoverChange(child.nodeId)}
      onMouseLeave={() => onHoverChange(null)}
      onFocus={() => onHoverChange(child.nodeId)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) onHoverChange(null);
      }}
      className={cn(
        "group/subagent relative grid min-h-8 w-full min-w-0 grid-cols-[22px_minmax(0,1fr)_auto_auto] items-center gap-x-1.5 rounded-md border px-2 py-1 text-left text-2xs leading-snug outline-none transition-[border-color,background-color,opacity,box-shadow] duration-150",
        cardSurfaceClassName(highlighted, dimmed, isRunning, child.status.column),
        isRunning ? "text-foreground" : "text-muted-foreground",
      )}
    >
      <SharedTooltipTrigger
        label={title}
        render={
          <button
            type="button"
            aria-label={tooltipParts.join(" · ")}
            onClick={() => onOpenThread(child.thread)}
            className="absolute inset-0 z-0 cursor-pointer rounded-md text-xs outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          />
        }
      />
      <span
        aria-hidden
        data-status-dot={child.status.column}
        className="pointer-events-none inline-grid size-5.5 shrink-0 place-items-center"
      >
        <AgentStatusMark
          driverKind={providerDisplay.driverKind}
          displayName={providerDisplay.displayName}
          status={toAgentStatus(child.status.column)}
        />
      </span>
      <span
        className={cn(
          "pointer-events-none min-w-0 truncate text-start text-xs",
          isRunning ? "font-semibold text-foreground" : "font-medium text-foreground/85",
        )}
      >
        {title}
      </span>
      <span
        data-slot="subagent-status-pill"
        className="pointer-events-none min-w-0 max-w-24 truncate whitespace-nowrap"
      >
        {isRunning ? (
          <ElapsedText
            startedAt={
              child.thread.latestRun?.startedAt ??
              child.thread.runtime?.updatedAt ??
              child.thread.createdAt
            }
            fallbackNowMs={nowMs}
            fallbackLabel={statusLabel}
            className="text-2xs"
          />
        ) : child.status.column === "needs_you" ? (
          <span className={GLIMMER_WARN_PILL_CLASS}>{statusLabel}</span>
        ) : child.status.column === "error" ? (
          <span className="inline-flex rounded-full border border-(--glimmer-bad)/35 bg-(--glimmer-bad)/12 px-1.5 py-0.5 text-2xs leading-none font-medium text-(--glimmer-bad)">
            {statusLabel}
          </span>
        ) : (
          <SharedTooltipTrigger
            label={modelTag}
            render={
              <span className="pointer-events-auto relative z-10 block truncate rounded-full border border-(--glimmer-line) bg-(--glimmer-seg) px-1.5 py-0.5 text-2xs leading-4 font-medium text-muted-foreground">
                {modelTag}
              </span>
            }
          />
        )}
      </span>
      <div className="pointer-events-auto relative z-10">
        <SharedTooltipTrigger
          label={t("Open in split")}
          render={
            <Button
              size="icon-micro"
              variant="ghost-muted"
              aria-label={t("Open in split")}
              onClick={() => onOpenSplit(child.thread)}
            >
              <Columns2Icon />
            </Button>
          }
        />
      </div>
    </article>
  );
}

export function SessionGroupCard({
  group,
  projectsByKey,
  highlighted,
  dimmed,
  onHoverChange,
}: {
  readonly group: PanoramicSessionGroup;
  readonly projectsByKey: ReadonlyMap<string, EnvironmentProject>;
  readonly highlighted: boolean;
  readonly dimmed: boolean;
  readonly onHoverChange: (nodeId: string | null) => void;
}) {
  const { t } = useOverviewText();
  const project = group.projectKey ? (projectsByKey.get(group.projectKey) ?? null) : null;
  const label =
    group.kind === "standalone"
      ? t("Not in conversation")
      : (group.title ?? project?.title ?? t("No project"));

  return (
    <div
      tabIndex={0}
      data-flow-node-id={group.nodeId}
      data-flow-highlighted={highlighted ? "true" : undefined}
      onMouseEnter={() => onHoverChange(group.nodeId)}
      onMouseLeave={() => onHoverChange(null)}
      onFocus={() => onHoverChange(group.nodeId)}
      onBlur={() => onHoverChange(null)}
      className={cn(
        "flex min-w-0 items-center gap-2.5 rounded-lg border px-2.5 py-2 outline-none transition-[border-color,background-color,opacity,box-shadow] duration-150 focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
        cardSurfaceClassName(highlighted, dimmed),
      )}
    >
      <span className="flex size-7 shrink-0 items-center justify-center rounded-md border border-(--glimmer-line) bg-(--glimmer-seg) text-muted-foreground">
        {group.kind === "project" && project ? (
          <ProjectFavicon project={project} className="size-4" />
        ) : group.kind === "assistant" && group.assistantThread ? (
          <AssistantAvatar
            preset={
              group.assistantThread.assistantProfile?.kind === "butler"
                ? "butler"
                : group.assistantThread.assistantProfile?.preset
            }
            seed={group.assistantThread.id}
            size="sm"
            hideStatusDot
            className="size-5"
          />
        ) : group.kind === "room" ? (
          <UsersIcon className="size-3.5" aria-hidden />
        ) : group.kind === "workflow" ? (
          <WorkflowIcon className="size-3.5" aria-hidden />
        ) : (
          <MessagesSquareIcon className="size-3.5" aria-hidden />
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-xs leading-4 font-medium text-foreground">
          {label}
        </span>
        <span className="glimmer-num tabular-nums block truncate text-2xs leading-4 text-muted-foreground">
          {t("{count} sessions", { count: group.totalSessionCount })}
        </span>
      </span>
    </div>
  );
}

export function InitiatorCard({
  initiator,
  projectsByKey,
  highlighted,
  dimmed,
  onHoverChange,
}: {
  readonly initiator: PanoramicInitiatorNode;
  readonly projectsByKey: ReadonlyMap<string, EnvironmentProject>;
  readonly highlighted: boolean;
  readonly dimmed: boolean;
  readonly onHoverChange: (nodeId: string | null) => void;
}) {
  const { t } = useOverviewText();
  const project = initiator.projectKey ? (projectsByKey.get(initiator.projectKey) ?? null) : null;
  const label =
    initiator.kind === "user" ? t("Me") : (initiator.title ?? project?.title ?? t("No project"));

  return (
    <div
      tabIndex={0}
      data-flow-node-id={initiator.nodeId}
      data-flow-highlighted={highlighted ? "true" : undefined}
      onMouseEnter={() => onHoverChange(initiator.nodeId)}
      onMouseLeave={() => onHoverChange(null)}
      onFocus={() => onHoverChange(initiator.nodeId)}
      onBlur={() => onHoverChange(null)}
      className={cn(
        "flex min-w-0 items-center gap-2.5 rounded-lg border px-2.5 py-2 outline-none transition-[border-color,background-color,opacity,box-shadow] duration-150 focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
        cardSurfaceClassName(highlighted, dimmed),
      )}
    >
      <span className="flex size-7 shrink-0 items-center justify-center rounded-md border border-(--glimmer-line) bg-(--glimmer-seg) text-muted-foreground">
        {initiator.kind === "project" && project ? (
          <ProjectFavicon project={project} className="size-4" />
        ) : (
          <span className="inline-flex size-5 items-center justify-center rounded-full bg-(--glimmer-pick-desk) text-2xs font-semibold text-(--glimmer-lamp-text)">
            {Array.from(label)[0] ?? "•"}
          </span>
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-xs leading-4 font-medium text-foreground">
          {label}
        </span>
        <span className="glimmer-num tabular-nums block truncate text-2xs leading-4 text-muted-foreground">
          {t("{count} sessions", { count: initiator.sessionCount })}
        </span>
      </span>
    </div>
  );
}
