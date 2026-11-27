import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { T } from "gt-react";
import {
  ArrowLeftRightIcon,
  ArrowUpRightIcon,
  ChevronDownIcon,
  Columns2Icon,
  Maximize2Icon,
  Minimize2Icon,
  WifiOffIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import ChatView from "../components/ChatView";
import {
  BackgroundThreadContext,
  HiddenThreadContext,
  SplitChatPaneContext,
} from "../components/chat/backgroundThread";
import { ComposerHandleContext } from "../composerHandleContext";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Popover, PopoverPopup, PopoverTrigger } from "../components/ui/popover";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { Spinner } from "../components/ui/spinner";
import { useUiText } from "../i18n/useUiText";
import { cn } from "../lib/utils";
import { useProjects, useQuietThreadShell, useVisibleThreadShells } from "../state/entities";
import { useConnectedEnvironmentIds } from "../state/environments";
import { environmentUnreachableAtom, useEnvironmentPresentation } from "../state/presentation";
import { environmentThreadShells, useEnvironmentThread } from "../state/threads";
import { classifyPersonalActiveThread } from "./activeThreadStatus";
import { useSplitWorkbenchText, type SplitWorkbenchCopyKey } from "./i18n/splitWorkbenchText";
import {
  SemanticEdgeGlow,
  resolveSemanticEdgeGlowTone,
  type SemanticEdgeGlowTone,
} from "./SemanticEdgeGlow";
import { isSameSplitPaneTarget, type SplitPaneSlot, type SplitPaneTarget } from "./splitWorkbench";

type PaneThreadStatusKind = "attention" | "error" | "running" | "done" | "idle";

function resolvePaneThreadStatus(thread: EnvironmentThreadShell | null): PaneThreadStatusKind {
  if (!thread) return "idle";
  const active = classifyPersonalActiveThread(thread);
  if (active?.kind === "attention") return "attention";
  if (active?.kind === "error") return "error";
  if (active?.kind === "running") return "running";
  return resolveSemanticEdgeGlowTone(thread) === "done" ? "done" : "idle";
}

function statusDotClassName(kind: PaneThreadStatusKind): string {
  switch (kind) {
    case "attention":
      return "bg-warning";
    case "error":
      return "bg-destructive";
    case "done":
      return "bg-success";
    case "running":
      return "bg-primary";
    case "idle":
      return "bg-muted-foreground/45";
  }
}

const STATUS_SHORT_LABEL_KEYS = new Map<PaneThreadStatusKind, SplitWorkbenchCopyKey>([
  ["attention", "Waiting"],
  ["error", "Error"],
  ["running", "Running"],
  ["done", "Done"],
  ["idle", "Idle"],
]);

const GLOW_BADGE_LABEL_KEYS = new Map<SemanticEdgeGlowTone, SplitWorkbenchCopyKey>([
  ["attention", "Edge glow attention"],
  ["error", "Edge glow error"],
  ["done", "Edge glow done"],
]);

function statusShortLabelKey(kind: PaneThreadStatusKind): SplitWorkbenchCopyKey {
  return STATUS_SHORT_LABEL_KEYS.get(kind)!;
}

function glowBadgeVariant(tone: SemanticEdgeGlowTone): "warning" | "error" | "success" | null {
  if (tone === "attention") return "warning";
  if (tone === "error") return "error";
  if (tone === "done") return "success";
  return null;
}

function glowBadgeLabelKey(tone: SemanticEdgeGlowTone): SplitWorkbenchCopyKey | null {
  return GLOW_BADGE_LABEL_KEYS.get(tone) ?? null;
}

interface RankedThreadChoice {
  readonly thread: EnvironmentThreadShell;
  readonly status: PaneThreadStatusKind;
  readonly priority: number;
  readonly projectTitle: string | null;
}

function rankThreadChoices(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  projectTitleByKey: ReadonlyMap<string, string>,
  connectedEnvironmentIds: ReadonlySet<EnvironmentId>,
  query: string,
): {
  readonly prioritized: readonly RankedThreadChoice[];
  readonly recent: readonly RankedThreadChoice[];
} {
  const normalizedQuery = query.trim().toLowerCase();
  const ranked: RankedThreadChoice[] = [];

  for (const thread of threads) {
    if (thread.deletedAt != null || thread.archivedAt != null) continue;
    const projectTitle =
      projectTitleByKey.get(`${thread.environmentId}:${thread.projectId}`) ?? null;
    if (normalizedQuery.length > 0) {
      const hayTitle = thread.title.toLowerCase();
      const hayProject = (projectTitle ?? "").toLowerCase();
      if (!hayTitle.includes(normalizedQuery) && !hayProject.includes(normalizedQuery)) {
        continue;
      }
    }

    const status = resolvePaneThreadStatus(thread);
    const connected = connectedEnvironmentIds.has(thread.environmentId);
    let priority = connected ? 4 : 5;
    if (status === "attention") priority = 0;
    else if (status === "error") priority = 1;
    else if (status === "running") priority = 2;
    else if (status === "done") priority = 3;

    ranked.push({ thread, status, priority, projectTitle });
  }

  ranked.sort((left, right) => {
    if (left.priority !== right.priority) {
      return left.priority - right.priority;
    }
    const rightMs = Date.parse(right.thread.updatedAt);
    const leftMs = Date.parse(left.thread.updatedAt);
    const delta = (Number.isFinite(rightMs) ? rightMs : 0) - (Number.isFinite(leftMs) ? leftMs : 0);
    if (delta !== 0) return delta;
    return left.thread.id.localeCompare(right.thread.id);
  });

  const prioritized = ranked.filter((entry) => entry.priority <= 3);
  const recent = ranked.filter((entry) => entry.priority > 3).slice(0, 40);
  return { prioritized, recent };
}

function SplitThreadPickerList({
  threads,
  projectTitleByKey,
  connectedEnvironmentIds,
  currentTarget,
  primaryTarget,
  allSecondarySlots,
  onSelect,
  onClear,
}: {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly projectTitleByKey: ReadonlyMap<string, string>;
  readonly connectedEnvironmentIds: ReadonlySet<EnvironmentId>;
  readonly currentTarget: SplitPaneTarget | null;
  readonly primaryTarget: SplitPaneTarget | null;
  readonly allSecondarySlots: ReadonlyArray<SplitPaneSlot>;
  readonly onSelect: (target: SplitPaneTarget) => void;
  readonly onClear?: (() => void) | undefined;
}) {
  const { t } = useSplitWorkbenchText();
  const [query, setQuery] = useState("");
  const { prioritized, recent } = rankThreadChoices(
    threads,
    projectTitleByKey,
    connectedEnvironmentIds,
    query,
  );
  const totalMatches = prioritized.length + recent.length;

  const renderItem = (choice: RankedThreadChoice) => {
    const candidateTarget: SplitPaneTarget = {
      environmentId: choice.thread.environmentId,
      threadId: choice.thread.id,
      ...(choice.thread.title.trim().length > 0 ? { title: choice.thread.title.trim() } : {}),
    };
    const isSelected = isSameSplitPaneTarget(currentTarget, candidateTarget);
    const isPrimary = isSameSplitPaneTarget(primaryTarget, candidateTarget);
    const inOtherSplit =
      !isSelected &&
      allSecondarySlots.some((slot) => isSameSplitPaneTarget(slot.target, candidateTarget));

    return (
      <li key={`${choice.thread.environmentId}:${choice.thread.id}`}>
        <button
          type="button"
          disabled={isPrimary}
          onClick={() => onSelect(candidateTarget)}
          className={cn(
            "flex w-full cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 text-left outline-none transition-colors focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-default disabled:opacity-60",
            isSelected ? "bg-accent text-accent-foreground" : "text-foreground hover:bg-accent/70",
          )}
        >
          <span
            aria-hidden
            className={cn(
              "mt-1.5 size-1.5 shrink-0 rounded-full",
              statusDotClassName(choice.status),
            )}
          />
          <span className="min-w-0 flex-1">
            <span className="flex min-w-0 items-center justify-between gap-1.5">
              <span className="min-w-0 truncate text-xs font-medium">
                {choice.thread.title.trim() || t("Untitled thread")}
              </span>
              <span className="flex shrink-0 items-center gap-1">
                {choice.status !== "idle" ? (
                  <span
                    className={cn(
                      "text-3xs font-medium",
                      choice.status === "error"
                        ? "text-destructive"
                        : choice.status === "attention"
                          ? "text-warning-foreground"
                          : choice.status === "done"
                            ? "text-success-foreground"
                            : "text-primary",
                    )}
                  >
                    {t(statusShortLabelKey(choice.status))}
                  </span>
                ) : null}
                {isPrimary ? (
                  <Badge size="sm" variant="secondary">
                    {t("In primary")}
                  </Badge>
                ) : inOtherSplit ? (
                  <Badge size="sm" variant="outline">
                    {t("In split")}
                  </Badge>
                ) : null}
              </span>
            </span>
            {choice.projectTitle ? (
              <span className="block truncate text-3xs text-muted-foreground">
                {choice.projectTitle}
              </span>
            ) : null}
          </span>
        </button>
      </li>
    );
  };

  return (
    <div className="flex min-h-0 flex-col gap-2">
      <Input
        size="compact"
        type="search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder={t("Search threads...")}
        aria-label={t("Search threads...")}
      />

      {totalMatches === 0 ? (
        <p className="py-4 text-center text-xs text-muted-foreground">
          {query.trim().length > 0 ? t("No matching threads") : t("No threads available")}
        </p>
      ) : (
        <div className="max-h-64 space-y-2 overflow-y-auto pr-0.5">
          {prioritized.length > 0 ? (
            <div>
              <div className="px-2 pb-1 text-3xs font-medium text-muted-foreground">
                {t("Active & attention")}
              </div>
              <ul className="space-y-0.5">{prioritized.map(renderItem)}</ul>
            </div>
          ) : null}
          {recent.length > 0 ? (
            <div>
              <div className="px-2 pb-1 text-3xs font-medium text-muted-foreground">
                {t("Recent threads")}
              </div>
              <ul className="space-y-0.5">{recent.map(renderItem)}</ul>
            </div>
          ) : null}
        </div>
      )}

      {onClear && currentTarget !== null ? (
        <div className="flex justify-end border-t border-border/60 pt-1.5">
          <Button size="xs" variant="ghost-muted" onClick={onClear}>
            {t("Clear pane")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function SplitPaneThreadBody({
  slotId,
  environmentId,
  threadId,
  onSwitchThread,
  onClosePane,
  hidden,
}: {
  readonly slotId: string;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly onSwitchThread: () => void;
  readonly onClosePane: () => void;
  readonly hidden: boolean;
}) {
  const { t } = useSplitWorkbenchText();
  const uiText = useUiText();
  const threadState = useEnvironmentThread(environmentId, threadId);
  const { presentation } = useEnvironmentPresentation(environmentId);
  const environmentUnreachable = useAtomValue(environmentUnreachableAtom(environmentId));
  const hiddenThreadKeys = useAtomValue(environmentThreadShells.hiddenThreadKeysAtom);
  const connectionPhase = presentation?.connection.phase;
  const environmentDisconnected =
    environmentUnreachable ||
    (connectionPhase !== undefined &&
      connectionPhase !== "connected" &&
      connectionPhase !== "connecting");
  const unavailable =
    hiddenThreadKeys.has(threadKey({ environmentId, threadId })) ||
    threadState.status === "deleted" ||
    (Option.isNone(threadState.data) && Option.isSome(threadState.error));

  if (environmentDisconnected || unavailable || Option.isNone(threadState.data)) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2.5 p-6 text-center">
        {environmentDisconnected ? (
          <>
            <span className="flex size-8 items-center justify-center rounded-md border border-border/60 bg-muted/30 text-muted-foreground">
              <WifiOffIcon aria-hidden className="size-4" />
            </span>
            <p className="text-sm font-medium text-foreground">
              {uiText("Environment disconnected")}
            </p>
            <p className="max-w-xs text-xs text-muted-foreground">
              <T>This thread is on an environment this app is not connected to.</T>
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-0.5">
              <Button size="xs" variant="outline" onClick={onSwitchThread}>
                {t("Switch thread")}
              </Button>
              <Button size="xs" variant="ghost-muted" onClick={onClosePane}>
                {t("Close pane")}
              </Button>
            </div>
          </>
        ) : unavailable ? (
          <>
            <p className="text-sm font-medium text-foreground">{t("Thread unavailable")}</p>
            <p className="max-w-xs text-xs text-muted-foreground">
              {t("Thread was deleted or disconnected.")}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-0.5">
              <Button size="xs" variant="outline" onClick={onSwitchThread}>
                {t("Switch thread")}
              </Button>
              <Button size="xs" variant="ghost-muted" onClick={onClosePane}>
                {t("Close pane")}
              </Button>
            </div>
          </>
        ) : (
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Spinner size="sm" />
            <span>{t("Thread loading...")}</span>
          </div>
        )}
      </div>
    );
  }

  return (
    <div data-side-chat-pane={threadId} className="flex min-h-0 min-w-0 flex-1 flex-col">
      <BackgroundThreadContext value>
        <HiddenThreadContext value={hidden}>
          <SplitChatPaneContext value={slotId}>
            <ComposerHandleContext value={null}>
              <ChatView
                environmentId={environmentId}
                threadId={threadId}
                routeKind="server"
                embedded="split"
              />
            </ComposerHandleContext>
          </SplitChatPaneContext>
        </HiddenThreadContext>
      </BackgroundThreadContext>
    </div>
  );
}

interface SplitPaneCardProps {
  readonly slot: SplitPaneSlot;
  readonly paneIndex: number;
  readonly isActive: boolean;
  readonly isMaximized: boolean;
  readonly hidden?: boolean;
  readonly positionClassName?: string | undefined;
  readonly edgeGlowEnabled: boolean;
  readonly primaryTarget: SplitPaneTarget | null;
  readonly allSecondarySlots: ReadonlyArray<SplitPaneSlot>;
  readonly siblingPanes: ReadonlyArray<{
    readonly id: string;
    readonly index: number;
    readonly title: string | null;
  }>;
  readonly reserveTitlebarControlsRight: boolean;
  readonly reserveSidebarControlLeft: boolean;
  readonly onFocusPane: (slotId: string) => void;
  readonly onSelectThread: (slotId: string, target: SplitPaneTarget) => void;
  readonly onClearPane: (slotId: string) => void;
  readonly onPromoteToPrimary: (slotId: string) => void;
  readonly onSwapWithPane: (slotId: string, otherSlotId: string) => void;
  readonly onToggleMaximize: (slotId: string) => void;
  readonly onClosePane: (slotId: string) => void;
}

export function SplitPaneCard({
  slot,
  paneIndex,
  isActive,
  isMaximized,
  hidden = false,
  positionClassName,
  edgeGlowEnabled,
  primaryTarget,
  allSecondarySlots,
  siblingPanes,
  reserveTitlebarControlsRight,
  reserveSidebarControlLeft,
  onFocusPane,
  onSelectThread,
  onClearPane,
  onPromoteToPrimary,
  onSwapWithPane,
  onToggleMaximize,
  onClosePane,
}: SplitPaneCardProps) {
  const { t } = useSplitWorkbenchText();
  const threads = useVisibleThreadShells();
  const projects = useProjects();
  const connectedEnvironmentIds = useConnectedEnvironmentIds();
  const targetRef =
    slot.target !== null
      ? scopeThreadRef(slot.target.environmentId as EnvironmentId, slot.target.threadId as ThreadId)
      : null;
  const threadShell = useQuietThreadShell(targetRef);
  const isPrimary = isSameSplitPaneTarget(primaryTarget, slot.target);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [swapMenuOpen, setSwapMenuOpen] = useState(false);

  const projectTitleByKey = new Map(
    projects.map((project) => [`${project.environmentId}:${project.id}`, project.title] as const),
  );
  const connectedSet = new Set(connectedEnvironmentIds);
  const glowTone = resolveSemanticEdgeGlowTone(threadShell);
  const statusKind = resolvePaneThreadStatus(threadShell);
  const displayTitle =
    threadShell?.title.trim() ||
    slot.target?.title?.trim() ||
    t("Split pane {index}", { index: paneIndex });
  const projectTitle = threadShell
    ? (projectTitleByKey.get(`${threadShell.environmentId}:${threadShell.projectId}`) ?? null)
    : null;
  const badgeVariant = glowBadgeVariant(glowTone);
  const badgeLabel = glowBadgeLabelKey(glowTone);

  return (
    <SemanticEdgeGlow
      tone={glowTone}
      enabled={edgeGlowEnabled}
      framed
      className={cn(
        "min-h-0 min-w-0",
        isActive && (!edgeGlowEnabled || glowTone === "none") && "border-foreground/25",
        hidden && "hidden",
        positionClassName,
      )}
    >
      <section
        aria-label={t("Split pane {index}", { index: paneIndex })}
        data-slot="split-pane-card"
        data-pane-id={slot.id}
        data-split-chat-pane={slot.id}
        inert={hidden}
        onPointerDownCapture={() => onFocusPane(slot.id)}
        onFocusCapture={() => onFocusPane(slot.id)}
        className="@container flex min-h-0 flex-1 flex-col bg-background"
      >
        <header
          className={cn(
            "flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border/60 bg-background/95 px-2.5",
            reserveSidebarControlLeft && "pl-(--workspace-titlebar-content-left)",
            reserveTitlebarControlsRight &&
              "pr-(--workspace-titlebar-controls-reserve) @max-[320px]:mt-(--workspace-topbar-height) @max-[320px]:pr-2.5",
          )}
        >
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            <Popover open={switcherOpen} onOpenChange={setSwitcherOpen}>
              <PopoverTrigger
                render={
                  <button
                    type="button"
                    aria-label={t("Switch thread")}
                    className="flex min-w-0 max-w-full cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-1 text-left outline-none transition-colors hover:bg-accent focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
                  />
                }
              >
                <span
                  aria-hidden
                  className={cn(
                    "size-2 shrink-0 rounded-full",
                    slot.target === null
                      ? "bg-muted-foreground/35"
                      : statusDotClassName(statusKind),
                  )}
                />
                <span className="min-w-0 truncate text-xs font-medium text-foreground">
                  {slot.target === null ? t("Select a thread") : displayTitle}
                </span>
                {projectTitle ? (
                  <span className="hidden max-w-28 shrink-0 truncate text-3xs text-muted-foreground @lg:inline">
                    {projectTitle}
                  </span>
                ) : null}
                <ChevronDownIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
              </PopoverTrigger>
              <PopoverPopup side="bottom" align="start" width="md" padding="compact">
                <SplitThreadPickerList
                  threads={threads}
                  projectTitleByKey={projectTitleByKey}
                  connectedEnvironmentIds={connectedSet}
                  currentTarget={slot.target}
                  primaryTarget={primaryTarget}
                  allSecondarySlots={allSecondarySlots}
                  onSelect={(nextTarget) => {
                    onSelectThread(slot.id, nextTarget);
                    setSwitcherOpen(false);
                  }}
                  onClear={() => {
                    onClearPane(slot.id);
                    setSwitcherOpen(false);
                  }}
                />
              </PopoverPopup>
            </Popover>

            {edgeGlowEnabled && badgeVariant && badgeLabel ? (
              <span className="hidden shrink-0 @lg:inline-flex">
                <Badge size="sm" variant={badgeVariant}>
                  {t(badgeLabel)}
                </Badge>
              </span>
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-0.5 [-webkit-app-region:no-drag]">
            {slot.target !== null && !isPrimary ? (
              <SharedTooltipTrigger
                render={<span className="flex shrink-0" />}
                label={t("Open in primary")}
                side="bottom"
              >
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={t("Open in primary")}
                  onClick={() => onPromoteToPrimary(slot.id)}
                >
                  <ArrowUpRightIcon aria-hidden />
                </Button>
              </SharedTooltipTrigger>
            ) : null}

            {siblingPanes.length === 1 ? (
              <SharedTooltipTrigger
                render={<span className="flex shrink-0" />}
                label={t("Swap with pane {index}", { index: siblingPanes[0]!.index })}
                side="bottom"
              >
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={t("Swap panes")}
                  onClick={() => onSwapWithPane(slot.id, siblingPanes[0]!.id)}
                >
                  <ArrowLeftRightIcon aria-hidden />
                </Button>
              </SharedTooltipTrigger>
            ) : siblingPanes.length > 1 ? (
              <Popover open={swapMenuOpen} onOpenChange={setSwapMenuOpen}>
                <SharedTooltipTrigger
                  render={<span className="flex shrink-0" />}
                  label={t("Swap panes")}
                  side="bottom"
                >
                  <PopoverTrigger
                    render={
                      <Button size="icon-xs" variant="ghost-muted" aria-label={t("Swap panes")}>
                        <ArrowLeftRightIcon aria-hidden />
                      </Button>
                    }
                  />
                </SharedTooltipTrigger>
                <PopoverPopup side="bottom" align="end" width="sm" padding="compact">
                  <div className="space-y-1">
                    {siblingPanes.map((sibling) => (
                      <button
                        key={sibling.id}
                        type="button"
                        onClick={() => {
                          onSwapWithPane(slot.id, sibling.id);
                          setSwapMenuOpen(false);
                        }}
                        className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs text-foreground outline-none transition-colors hover:bg-accent focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
                      >
                        <span className="shrink-0 font-medium">
                          {t("Swap with pane {index}", { index: sibling.index })}
                        </span>
                        {sibling.title ? (
                          <span className="min-w-0 truncate text-3xs text-muted-foreground">
                            {sibling.title}
                          </span>
                        ) : null}
                      </button>
                    ))}
                  </div>
                </PopoverPopup>
              </Popover>
            ) : null}

            <SharedTooltipTrigger
              render={<span className="flex shrink-0" />}
              label={isMaximized ? t("Restore split layout") : t("Maximize pane")}
              side="bottom"
            >
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label={isMaximized ? t("Restore split layout") : t("Maximize pane")}
                onClick={() => onToggleMaximize(slot.id)}
              >
                {isMaximized ? <Minimize2Icon aria-hidden /> : <Maximize2Icon aria-hidden />}
              </Button>
            </SharedTooltipTrigger>

            <SharedTooltipTrigger
              render={<span className="flex shrink-0" />}
              label={t("Close pane")}
              side="bottom"
            >
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label={t("Close pane")}
                onClick={() => onClosePane(slot.id)}
              >
                <XIcon aria-hidden />
              </Button>
            </SharedTooltipTrigger>
          </div>
        </header>

        {slot.target === null ? (
          <div className="scrollbar-gutter-both flex min-h-0 flex-1 items-center justify-center overflow-y-auto p-4">
            <div className="w-full max-w-sm space-y-3 rounded-lg border border-border/60 bg-muted/20 p-4">
              <div className="flex items-start gap-2.5">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-md border border-border/60 bg-background text-muted-foreground">
                  <Columns2Icon aria-hidden className="size-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <h2 className="text-xs font-semibold text-foreground">{t("Select a thread")}</h2>
                </div>
              </div>
              <SplitThreadPickerList
                threads={threads}
                projectTitleByKey={projectTitleByKey}
                connectedEnvironmentIds={connectedSet}
                currentTarget={null}
                primaryTarget={primaryTarget}
                allSecondarySlots={allSecondarySlots}
                onSelect={(nextTarget) => onSelectThread(slot.id, nextTarget)}
              />
            </div>
          </div>
        ) : isPrimary ? (
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 p-4 text-center">
            <p className="text-sm text-muted-foreground">
              {t("This thread is open in the primary pane.")}
            </p>
            <Button size="xs" variant="outline" onClick={() => setSwitcherOpen(true)}>
              {t("Switch thread")}
            </Button>
          </div>
        ) : (
          <SplitPaneThreadBody
            key={`${encodeURIComponent(slot.target.environmentId)}/${encodeURIComponent(slot.target.threadId)}`}
            slotId={slot.id}
            environmentId={slot.target.environmentId as EnvironmentId}
            threadId={slot.target.threadId as ThreadId}
            onSwitchThread={() => setSwitcherOpen(true)}
            onClosePane={() => onClosePane(slot.id)}
            hidden={hidden}
          />
        )}
      </section>
    </SemanticEdgeGlow>
  );
}
