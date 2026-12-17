import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { threadRuntimeCanArchive } from "@t3tools/client-runtime/state/models";
import {
  settlePromise,
  squashAtomCommandFailure,
  isAtomCommandInterrupted,
} from "@t3tools/client-runtime/state/runtime";
import { resolveThreadActivityTimestamp } from "@t3tools/client-runtime/state/thread-sort";
import {
  resolveThreadCurrentPullRequestLink,
  resolveThreadPullRequestBadge,
} from "@t3tools/client-runtime/thread-pull-requests";
import {
  AuthOrchestrationOperateScope,
  AuthPreviewOperateScope,
  resolveEnvironmentMachineKind,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { stardustDisplayText } from "@t3tools/shared/stardustDisplayText";
import { msg, useGT, useMessages } from "gt-react";
import { ArchiveIcon, ChevronRightIcon, Globe2Icon, SquarePenIcon } from "lucide-react";
import React, { memo, useContext, useEffect, useState } from "react";
import { useIsMobile } from "~/hooks/useMediaQuery";
import { useServerConfigs } from "../../../state/entities";
import { useSupportsMultiplePullRequests } from "~/hooks/useSupportsMultiplePullRequests";
import { displayThreadTitle, uiText } from "~/i18n";
import { m } from "~/i18n/messages";
import { useUiText } from "~/i18n/useUiText";
import { cn } from "~/lib/utils";
import { useThreadHasUnsentDraft } from "../../../composerDraftStore";
import { useThreadActions } from "../../../hooks/useThreadActions";
import { isCompositionKey } from "../../../lib/keyboardComposition";
import { readLocalApi } from "../../../localApi";
import { useThreadDiscoveredPorts } from "../../../portDiscoveryState";
import { mutateSubtasks, subtaskThreadKey } from "../../../sidebarSubtasks";
import { SidebarSubtasksContext } from "../../../sidebarSubtasksContext";
import {
  THREAD_PLACEMENT_DRAG_TYPE,
  useThreadPlacementStore,
} from "../../../sidebarThreadPlacement";
import { useEnvironment, usePrimaryEnvironmentId } from "../../../state/environments";
import { previewEnvironment } from "../../../state/preview";
import { readEnvironmentScope, useEnvironmentScope } from "../../../state/session";
import { useThreadRunningTerminalIds } from "../../../state/terminalSessions";
import { useAtomCommand } from "../../../state/use-atom-command";
import { useThreadSelectionStore } from "../../../threadSelectionStore";
import type { SidebarThreadSummary } from "../../../types";
import { useUiStateStore } from "../../../uiStateStore";
import { makeWorkspaceFileDropHandlers } from "../../chat/workspaceFileDrop";
import { EnvironmentMachineIcon } from "../../EnvironmentMachineIcon";
import {
  resolveRemoteMachineFallbackLabel,
  resolveThreadLastVisitedAt,
  useSidebarRowSubscriptionLease,
} from "../../LegacySidebar.logic";
import { openDiscoveredPort } from "../../preview/openDiscoveredPort";
import { useRightPanelStore } from "../../../rightPanelStore";
import { InlineButton } from "../../ui/button";
import {
  ThreadListTime,
  ThreadStatusLine,
  ThreadSubagentBadge,
  threadListStatus,
  threadMarkStatus,
} from "../../shell/ThreadListPresentation";
import { hasUnseenCompletion } from "../../Sidebar.logic";
import { TaskBoardDot } from "../../TaskBoardIndicators";
import { SidebarStatusGlyph } from "../../shell/SidebarStatusGlyph";
import {
  ThreadIssueBadgeControl,
  ThreadPullRequestBadgeControl,
  ThreadTerminalStatusButton,
  ThreadWorktreeIndicator,
  prStatusIndicator,
  useLinkedThreadPullRequest,
} from "../../ThreadStatusIndicators";
import { SharedTooltipTrigger } from "../../ui/shared-tooltip";
import { SidebarMenuSubItem } from "../../ui/sidebar";
import { stackedThreadToast, toastManager } from "../../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../ui/tooltip";
import { useThreadMove } from "../ThreadMoveProvider";
import { useThreadIntentPrefetch } from "../useThreadIntentPrefetch";
import {
  RevealActiveRowContext,
  SidebarCompactRowContext,
  SidebarEnvironmentDisplayContext,
  ThreadProjectNameContext,
  ThreadProviderLabelContext,
  ThreadSubagentSummaryContext,
} from "./sidebarContexts";
import {
  SIDEBAR_ICON_ACTION_BUTTON_CLASS,
  checkTaskPermission,
  workspaceBasename,
} from "./sidebarHelpers";

export interface SidebarThreadRowProps {
  subtaskControl?: React.ReactNode;
  indent?: number;
  projectCwd: string | null;
  showProjectName?: boolean;
  showMachineLabel?: boolean;
  thread: SidebarThreadSummary;
  orderedProjectThreadKeys: readonly string[];
  isActive: boolean;
  openPullRequestsInRightPanel: boolean;
  jumpLabel: string | null;
  appSettingsConfirmThreadArchive: boolean;
  renamingThreadKey: string | null;
  renamingTitle: string;
  setRenamingTitle: (title: string) => void;
  startThreadRename: (threadKey: string, title: string) => void;
  renamingInputRef: React.RefObject<HTMLInputElement | null>;
  renamingCommittedRef: React.RefObject<boolean>;
  confirmingArchiveThreadKey: string | null;
  setConfirmingArchiveThreadKey: React.Dispatch<React.SetStateAction<string | null>>;
  confirmArchiveButtonRefs: React.RefObject<Map<string, HTMLButtonElement>>;
  handleThreadClick: (
    event: React.MouseEvent,
    threadRef: ScopedThreadRef,
    orderedProjectThreadKeys: readonly string[],
  ) => void;
  navigateToThread: (threadRef: ScopedThreadRef) => Promise<void>;
  handleMultiSelectContextMenu: (position: { x: number; y: number }) => Promise<void>;
  handleThreadContextMenu: (
    threadRef: ScopedThreadRef,
    position: {
      x: number;
      y: number;
    },
  ) => Promise<void>;
  clearSelection: () => void;
  commitRename: (
    threadRef: ScopedThreadRef,
    newTitle: string,
    originalTitle: string,
  ) => Promise<void>;
  cancelRename: () => void;
  attemptArchiveThread: (threadRef: ScopedThreadRef) => Promise<void>;
  openPrLink: (
    event: React.MouseEvent<HTMLElement>,
    prUrl: string,
    threadRef?: ScopedThreadRef,
  ) => boolean;
  onFileDropThreads: (threadRef: ScopedThreadRef, files: File[]) => void;
}

export const SidebarThreadRow = memo(function SidebarThreadRow(props: SidebarThreadRowProps) {
  const configs = useServerConfigs();
  const issuesEnabled = configs.get(props.thread.environmentId)?.settings.issuesEnabled === true;
  const uiText = useUiText();
  const gt = useGT();
  const resolveMessage = useMessages();
  const envDisplay = useContext(SidebarEnvironmentDisplayContext);
  const compactRow = useContext(SidebarCompactRowContext);
  const {
    orderedProjectThreadKeys,
    isActive,
    openPullRequestsInRightPanel,
    jumpLabel,
    appSettingsConfirmThreadArchive,
    renamingThreadKey,
    renamingTitle,
    setRenamingTitle,
    startThreadRename,
    renamingInputRef,
    renamingCommittedRef,
    confirmingArchiveThreadKey,
    setConfirmingArchiveThreadKey,
    confirmArchiveButtonRefs,
    handleThreadClick,
    navigateToThread,
    handleMultiSelectContextMenu,
    handleThreadContextMenu,
    clearSelection,
    commitRename,
    cancelRename,
    attemptArchiveThread,
    openPrLink,
    onFileDropThreads,
    projectCwd,
    thread,
  } = props;
  const canOperateThread = useEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope);
  const canOperatePreview = useEnvironmentScope(thread.environmentId, AuthPreviewOperateScope);
  const threadRef = scopeThreadRef(thread.environmentId, thread.id);
  const threadKey = scopedThreadKey(threadRef);
  const intentPrefetch = useThreadIntentPrefetch(threadRef);
  const hasUnsentDraft = useThreadHasUnsentDraft(threadRef) && !isActive;
  const providerChipLabel = useContext(ThreadProviderLabelContext)?.get(threadKey);
  const subtaskTree = useContext(SidebarSubtasksContext);
  const hasTreeChildren = (subtaskTree.children.get(threadKey)?.length ?? 0) > 0;
  const subagentSummary = useContext(ThreadSubagentSummaryContext)?.get(threadKey) ?? null;
  const movedTo = useThreadPlacementStore((state) => state.placements[threadKey]);
  const originalWorkspace = useThreadMove().workspacePath(threadKey);
  const realProjectName =
    useContext(ThreadProjectNameContext)?.get(`${thread.environmentId}:${thread.projectId}`) ??
    null;
  const movedOriginLabel =
    realProjectName ?? workspaceBasename(originalWorkspace) ?? uiText("Original folder");
  const [isFileDragOver, setIsFileDragOver] = useState(false);
  const revealActiveRow = useContext(RevealActiveRowContext);
  const fileDropHandlers = (() =>
    makeWorkspaceFileDropHandlers({
      setDragActive: setIsFileDragOver,
      addFiles: (files) => {
        onFileDropThreads(threadRef, files);
      },
      addFolders: () => {},
    }))();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Clear the drop highlight when the browser ends a file drag outside the row.
  useEffect(() => {
    if (!isFileDragOver) return;
    const clearFileDrag = () => setIsFileDragOver(false);
    window.addEventListener("dragend", clearFileDrag);
    return () => window.removeEventListener("dragend", clearFileDrag);
  }, [isFileDragOver]);
  const { leaseLiveStatus, rowRef } = useSidebarRowSubscriptionLease(isActive);
  const localLastVisitedAt = useUiStateStore((state) => state.threadLastVisitedAtById[threadKey]);
  const lastVisitedAt = resolveThreadLastVisitedAt(thread.lastVisitedAt, localLastVisitedAt);
  const isSelected = useThreadSelectionStore((state) => state.selectedThreadKeys.has(threadKey));
  const runningTerminalIds = useThreadRunningTerminalIds({
    environmentId: thread.environmentId,
    threadId: thread.id,
  });
  const isMobile = useIsMobile();
  const [portsHovered, setPortsHovered] = useState(false);
  const [portsFocused, setPortsFocused] = useState(false);
  const discoveredPorts = useThreadDiscoveredPorts({
    environmentId: portsHovered || portsFocused ? thread.environmentId : null,
    threadId: thread.id,
  });
  const openPreview = useAtomCommand(previewEnvironment.open, {
    reportFailure: false,
  });
  const environment = useEnvironment(thread.environmentId);
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  // No primary (the hosted app) means every thread is remote, and the machine
  // label is what tells the environments apart.
  const isRemoteThread = thread.environmentId !== primaryEnvironmentId;
  const remoteEnvLabel = environment?.label?.trim() || null;
  const remoteMachine =
    environment?.serverConfig != null
      ? resolveEnvironmentMachineKind(environment.serverConfig)
      : (envDisplay.environmentMachineById.get(thread.environmentId) ??
        resolveEnvironmentMachineKind(null));
  const threadEnvironmentLabel = isRemoteThread
    ? (remoteEnvLabel ??
      (envDisplay.environmentLabelById.get(thread.environmentId)?.trim() || null) ??
      resolveRemoteMachineFallbackLabel(resolveMessage))
    : null;
  const isHighlighted = isActive || isSelected;
  const handleOpenDiscoveredPort = (event: React.MouseEvent<HTMLButtonElement>) => {
    const port = discoveredPorts[0];
    if (!port || !canOperatePreview) return;
    event.preventDefault();
    event.stopPropagation();
    void navigateToThread(threadRef);
    void (async () => {
      const result = await openDiscoveredPort({ threadRef, port, openPreview });
      if (result._tag === "Success" || isAtomCommandInterrupted(result)) {
        return;
      }
      const error = squashAtomCommandFailure(result);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: uiText("Unable to open preview"),
          description:
            error instanceof Error ? error.message : m(msg("The preview could not be opened.")),
        }),
      );
    })();
  };
  const presentation = { ...thread, lastVisitedAt };
  const runningSubagents = subagentSummary?.running ?? 0;
  const rowStatus = threadListStatus(thread, runningSubagents);
  const unread = hasUnseenCompletion(presentation);
  const markStatus = threadMarkStatus(rowStatus, unread);
  const isThreadRunning = !threadRuntimeCanArchive(thread.runtime);
  const linkedPullRequestStatus = useLinkedThreadPullRequest(
    thread.environmentId,
    thread.linkedPullRequest,
    leaseLiveStatus,
    thread.pullRequests,
    thread.branchPullRequest,
  );
  const pr = linkedPullRequestStatus?.pr ?? null;
  const supportsMultiplePullRequests = useSupportsMultiplePullRequests(thread.environmentId);
  const currentLinkedPr = supportsMultiplePullRequests
    ? resolveThreadCurrentPullRequestLink(thread.pullRequests)
    : null;
  const prStatus = prStatusIndicator(pr, linkedPullRequestStatus?.sourceControlProvider);
  const isConfirmingArchive =
    canOperateThread && confirmingArchiveThreadKey === threadKey && !isThreadRunning;
  const clearConfirmingArchive = () => {
    setConfirmingArchiveThreadKey((current) => (current === threadKey ? null : current));
  };
  const handleMouseLeave = () => {
    clearConfirmingArchive();
  };
  const handleBlurCapture = (event: React.FocusEvent<HTMLLIElement>) => {
    const currentTarget = event.currentTarget;
    requestAnimationFrame(() => {
      if (currentTarget.contains(document.activeElement)) {
        return;
      }
      clearConfirmingArchive();
    });
  };
  const handleRowClick = (event: React.MouseEvent) => {
    handleThreadClick(event, threadRef, orderedProjectThreadKeys);
  };
  const handleRowDoubleClick = (event: React.MouseEvent) => {
    if (!readEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope)) return;
    // Already renaming this row: a double-click on the row chrome (outside the
    // input) must not restart and discard the in-progress edit.
    if (renamingThreadKey === threadKey) return;
    // Mobile navigation closes the sidebar on the first tap, so rename stays in the context menu.
    if (isMobile) return;
    // cmd/ctrl/shift double-clicks are multi-select intent, not rename.
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    // Ignore double-clicks bubbling from nested controls (PR status, port,
    // archive buttons): only the row body should enter inline rename.
    if ((event.target as HTMLElement).closest("button, a")) return;
    event.preventDefault();
    startThreadRename(threadKey, thread.title);
  };
  const handleRowKeyDown = (event: React.KeyboardEvent) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    void navigateToThread(threadRef);
  };
  const handleRowContextMenu = (event: React.MouseEvent) => {
    event.preventDefault();
    const hasSelection = useThreadSelectionStore.getState().hasSelection();
    if (hasSelection && isSelected) {
      void (async () => {
        const result = await settlePromise(() =>
          handleMultiSelectContextMenu({
            x: event.clientX,
            y: event.clientY,
          }),
        );
        if (result._tag === "Failure") {
          const error = squashAtomCommandFailure(result);
          toastManager.add(
            stackedThreadToast({
              type: "error",
              title: uiText("Thread action failed"),
              description: error instanceof Error ? error.message : uiText("An error occurred."),
            }),
          );
        }
      })();
      return;
    }
    if (hasSelection) {
      clearSelection();
    }
    void (async () => {
      const result = await settlePromise(() =>
        handleThreadContextMenu(threadRef, {
          x: event.clientX,
          y: event.clientY,
        }),
      );
      if (result._tag === "Failure") {
        const error = squashAtomCommandFailure(result);
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: uiText("Thread action failed"),
            description: error instanceof Error ? error.message : uiText("An error occurred."),
          }),
        );
      }
    })();
  };
  const activateLinkedThread = () => {
    if (!isActive) void navigateToThread(threadRef);
  };
  const openLinkedItems = () => {
    useRightPanelStore.getState().open(threadRef, "pull-requests");
    activateLinkedThread();
  };
  const handlePrClick = (event: React.MouseEvent<HTMLElement>, targetUrl?: string) => {
    const url = targetUrl ?? prStatus?.url ?? currentLinkedPr?.url;
    if (!url) return;
    const openedInRightPanel = openPrLink(
      event,
      url,
      openPullRequestsInRightPanel ? threadRef : undefined,
    );
    if (openedInRightPanel && openPullRequestsInRightPanel) activateLinkedThread();
  };
  const handleRenameInputRef = (element: HTMLInputElement | null) => {
    if (element && renamingInputRef.current !== element) {
      renamingInputRef.current = element;
      element.focus();
      element.select();
    }
  };
  const handleRenameInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    setRenamingTitle(event.target.value);
  };
  const handleRenameInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    event.stopPropagation();
    if (isCompositionKey(event)) return;
    if (event.key === "Enter") {
      event.preventDefault();
      renamingCommittedRef.current = true;
      void commitRename(threadRef, renamingTitle, thread.title);
    } else if (event.key === "Escape") {
      event.preventDefault();
      renamingCommittedRef.current = true;
      cancelRename();
    }
  };
  const handleRenameInputBlur = () => {
    if (!renamingCommittedRef.current) {
      void commitRename(threadRef, renamingTitle, thread.title);
    }
  };
  // Keep clicks/double-clicks inside the rename input from bubbling to the row.
  // Without stopping `dblclick`, double-clicking to select a word would re-fire
  // the row's rename handler and reset the in-progress edit back to the title.
  const handleRenameInputClick = (event: React.MouseEvent<HTMLInputElement>) => {
    event.stopPropagation();
  };
  const handleConfirmArchiveRef = (element: HTMLButtonElement | null) => {
    if (element) {
      confirmArchiveButtonRefs.current.set(threadKey, element);
    } else {
      confirmArchiveButtonRefs.current.delete(threadKey);
    }
  };
  const stopPropagationOnPointerDown = (event: React.PointerEvent<HTMLButtonElement>) => {
    event.stopPropagation();
  };
  const handleConfirmArchiveClick = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    clearConfirmingArchive();
    void attemptArchiveThread(threadRef);
  };
  const handleStartArchiveConfirmation = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (!checkTaskPermission(thread.environmentId)) return;
    setConfirmingArchiveThreadKey(threadKey);
    requestAnimationFrame(() => {
      confirmArchiveButtonRefs.current.get(threadKey)?.focus();
    });
  };
  const handleArchiveImmediateClick = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    void attemptArchiveThread(threadRef);
  };
  return (
    <SidebarMenuSubItem
      ref={rowRef}
      className="w-full"
      style={props.indent ? { paddingLeft: props.indent * 12 } : undefined}
      data-thread-item
      {...fileDropHandlers}
      onMouseLeave={handleMouseLeave}
      onBlurCapture={handleBlurCapture}
    >
      {/* A thread row is the sidebar's own control (a focusable div that hosts nested
          links and buttons), not a SidebarMenuSubButton, so it owns its look here. */}
      <div
        ref={isActive ? (node) => revealActiveRow(node, threadKey) : undefined}
        role="button"
        tabIndex={0}
        data-active={isActive}
        data-slot="sidebar-menu-sub-button"
        data-sidebar="menu-sub-button"
        data-size="sm"
        data-testid={`thread-row-${thread.id}`}
        data-thread-key={threadKey}
        data-shell-thread={markStatus}
        data-compact-row={compactRow ? "" : undefined}
        data-selected={isHighlighted || undefined}
        draggable={renamingThreadKey !== threadKey}
        onDragStart={(event) => {
          if ((event.target as HTMLElement).closest("input, button, a")) {
            event.preventDefault();
            return;
          }
          event.stopPropagation();
          event.dataTransfer.setData(THREAD_PLACEMENT_DRAG_TYPE, threadKey);
          event.dataTransfer.setData("text/plain", thread.title.trim());
          event.dataTransfer.effectAllowed = "move";
        }}
        className={cn(
          "relative isolate w-full min-w-0 cursor-pointer select-none overflow-hidden rounded-md px-1.5 text-left text-xs outline-hidden focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring group-data-[collapsible=icon]:hidden [&>svg:not([class*='size-'])]:size-4 [&>svg]:shrink-0 [&>svg]:text-sidebar-muted-foreground",
          isActive
            ? "bg-sidebar-row-selected font-medium text-sidebar-foreground hover:bg-sidebar-row-selected"
            : isSelected
              ? "bg-sidebar-row-selected/85 text-sidebar-foreground hover:bg-sidebar-row-selected"
              : "text-sidebar-muted-foreground/85 hover:bg-sidebar-row-hover hover:text-sidebar-foreground",
          isFileDragOver && "ring-1 ring-inset ring-primary/70",
        )}
        onClick={handleRowClick}
        onDoubleClick={handleRowDoubleClick}
        onKeyDown={handleRowKeyDown}
        onContextMenu={handleRowContextMenu}
        onPointerDown={intentPrefetch.onPointerDown}
        onPointerEnter={(event) => {
          setPortsHovered(true);
          intentPrefetch.onPointerEnter(event);
        }}
        onPointerLeave={() => {
          setPortsHovered(false);
          intentPrefetch.onPointerLeave();
        }}
        onFocus={() => setPortsFocused(true)}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setPortsFocused(false);
        }}
      >
        <span className="shell-thread-mark" aria-hidden data-sidebar-row-mark>
          {markStatus === "idle" ? (
            <span className="size-5" />
          ) : markStatus === "waiting" ? (
            <span className="size-2 rounded-full bg-(--glimmer-warn,var(--warning))" />
          ) : (
            <SidebarStatusGlyph
              status={
                markStatus === "running" ? "running" : markStatus === "error" ? "error" : "unread"
              }
            />
          )}
        </span>
        <div
          className={cn(
            "shell-thread-title-line",
            canOperateThread &&
              !isThreadRunning &&
              !isConfirmingArchive &&
              "group-hover/menu-sub-item:pe-7 group-focus-within/menu-sub-item:pe-7 max-sm:pe-7",
          )}
        >
          {canOperateThread && renamingThreadKey === threadKey ? (
            <input
              ref={handleRenameInputRef}
              className="min-w-0 flex-1 truncate rounded border border-ring bg-transparent px-0.5 text-stardust-body outline-none"
              value={renamingTitle}
              onChange={handleRenameInputChange}
              onKeyDown={handleRenameInputKeyDown}
              onBlur={handleRenameInputBlur}
              onClick={handleRenameInputClick}
              onDoubleClick={handleRenameInputClick}
            />
          ) : (
            <Tooltip>
              <TooltipTrigger
                render={
                  <span
                    className={cn(
                      "min-w-0 flex-1 truncate text-stardust-body",
                      isActive
                        ? "font-medium text-sidebar-foreground"
                        : "font-normal text-sidebar-foreground/90",
                    )}
                    // oxlint-disable-next-line t3code/no-native-title-tooltip -- The sidebar exposes truncated names through a native hover title.
                    title={displayThreadTitle(thread.title)}
                    data-testid={`thread-title-${thread.id}`}
                  >
                    {thread.archivedAt ? uiText("[Archived] ") : ""}
                    {displayThreadTitle(thread.title)}
                  </span>
                }
              />
              <TooltipPopup side="top">
                <span className="flex flex-col gap-0.5">
                  <span>{displayThreadTitle(thread.title)}</span>
                  {providerChipLabel ? (
                    <span className="text-2xs text-muted-foreground">
                      {providerChipLabel.label}
                    </span>
                  ) : null}
                </span>
              </TooltipPopup>
            </Tooltip>
          )}
          {hasUnsentDraft ? (
            <SharedTooltipTrigger
              render={
                <span
                  aria-label={gt("Unsent draft")}
                  className="inline-flex shrink-0 items-center text-warning-foreground"
                />
              }
              label={gt("Unsent draft")}
            >
              <SquarePenIcon aria-hidden className="size-3" />
            </SharedTooltipTrigger>
          ) : null}
          {compactRow ? props.subtaskControl : null}
          {compactRow && !isConfirmingArchive ? (
            <span
              className={cn(
                "ms-auto min-w-fit shrink-0 tabular-nums",
                canOperateThread &&
                  !isThreadRunning &&
                  "group-hover/menu-sub-item:hidden group-focus-within/menu-sub-item:hidden max-sm:hidden",
                isHighlighted ? "text-sidebar-foreground/75" : "text-(--glimmer-t2)",
              )}
            >
              <ThreadListTime
                timestamp={resolveThreadActivityTimestamp(thread)}
                environmentId={thread.environmentId}
              />
            </span>
          ) : null}
          {jumpLabel ? (
            <Tooltip>
              <TooltipTrigger
                render={
                  <span
                    data-jump-hint=""
                    aria-label={jumpLabel}
                    className="ml-auto inline-flex h-5 shrink-0 items-center rounded-full border border-border/80 bg-background/90 px-1.5 font-mono text-3xs font-medium tracking-tight text-foreground shadow-sm"
                  />
                }
              >
                {jumpLabel}
              </TooltipTrigger>
              <TooltipPopup side="top">{jumpLabel}</TooltipPopup>
            </Tooltip>
          ) : null}
          {isConfirmingArchive ? (
            <button
              ref={handleConfirmArchiveRef}
              type="button"
              data-thread-selection-safe
              data-testid={`thread-archive-confirm-${thread.id}`}
              aria-label={uiText("Confirm archive {0}", {
                "0": stardustDisplayText(thread.title),
              })}
              className="inline-flex h-6 shrink-0 cursor-pointer items-center rounded-md bg-destructive/12 px-2 text-2xs font-medium text-destructive transition-colors hover:bg-destructive/18 focus-visible:outline-hidden focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-destructive/40"
              onPointerDown={stopPropagationOnPointerDown}
              onClick={handleConfirmArchiveClick}
            >
              {uiText("Confirm")}
            </button>
          ) : canOperateThread && !isThreadRunning ? (
            appSettingsConfirmThreadArchive ? (
              <span className="pointer-events-none absolute z-10 top-1 right-1 opacity-0 transition-opacity duration-(--motion-hover) ease-standard motion-reduce:transition-none max-sm:pointer-events-auto max-sm:opacity-100 group-hover/menu-sub-item:pointer-events-auto group-hover/menu-sub-item:opacity-100 group-focus-within/menu-sub-item:pointer-events-auto group-focus-within/menu-sub-item:opacity-100">
                <button
                  type="button"
                  data-thread-selection-safe
                  data-testid={`thread-archive-${thread.id}`}
                  aria-label={uiText("Archive {0}", { "0": stardustDisplayText(thread.title) })}
                  className={SIDEBAR_ICON_ACTION_BUTTON_CLASS}
                  onPointerDown={stopPropagationOnPointerDown}
                  onClick={handleStartArchiveConfirmation}
                >
                  <ArchiveIcon className="size-3.5" />
                </button>
              </span>
            ) : (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <span className="pointer-events-none absolute z-10 top-1 right-1 opacity-0 transition-opacity duration-(--motion-hover) ease-standard motion-reduce:transition-none max-sm:pointer-events-auto max-sm:opacity-100 group-hover/menu-sub-item:pointer-events-auto group-hover/menu-sub-item:opacity-100 group-focus-within/menu-sub-item:pointer-events-auto group-focus-within/menu-sub-item:opacity-100">
                      <button
                        type="button"
                        data-thread-selection-safe
                        data-testid={`thread-archive-${thread.id}`}
                        aria-label={uiText("Archive {0}", {
                          "0": stardustDisplayText(thread.title),
                        })}
                        className={SIDEBAR_ICON_ACTION_BUTTON_CLASS}
                        onPointerDown={stopPropagationOnPointerDown}
                        onClick={handleArchiveImmediateClick}
                      >
                        <ArchiveIcon className="size-3.5" />
                      </button>
                    </span>
                  }
                />
                <TooltipPopup side="top">{uiText("Archive")}</TooltipPopup>
              </Tooltip>
            )
          ) : null}
        </div>
        {!compactRow ? (
          <div className="shell-thread-detail">
            <div className="shell-thread-detail-main">
              {props.showProjectName && realProjectName ? (
                <>
                  <span
                    data-sidebar-project-name=""
                    className="min-w-0 max-w-[55%] shrink truncate text-2xs text-muted-foreground"
                  >
                    {realProjectName}
                  </span>
                  <span aria-hidden className="shrink-0 text-2xs text-muted-foreground/60">
                    ·
                  </span>
                </>
              ) : null}
              <ThreadStatusLine
                thread={thread}
                status={rowStatus}
                unread={unread}
                runningSubagents={runningSubagents}
              />
              {props.subtaskControl}
              {!hasTreeChildren && subagentSummary && subagentSummary.total > 0 ? (
                <ThreadSubagentBadge
                  total={subagentSummary.total}
                  running={subagentSummary.running}
                  failed={subagentSummary.failed}
                />
              ) : null}
              <TaskBoardDot cwd={thread.worktreePath ?? projectCwd} threadId={thread.id} />
            </div>
            <span className="inline-flex shrink-0 items-center gap-1.5 empty:hidden">
              {issuesEnabled && thread.issues?.length ? (
                <ThreadIssueBadgeControl
                  threadRef={threadRef}
                  links={thread.issues}
                  live={leaseLiveStatus}
                  onOpenList={openLinkedItems}
                  onActivate={activateLinkedThread}
                />
              ) : null}
              {pr ||
              currentLinkedPr ||
              (supportsMultiplePullRequests && thread.pullRequests.length > 0) ? (
                <ThreadPullRequestBadgeControl
                  render={<InlineButton />}
                  badge={
                    supportsMultiplePullRequests
                      ? resolveThreadPullRequestBadge(thread.pullRequests)
                      : null
                  }
                  pullRequests={thread.pullRequests}
                  number={pr?.number ?? currentLinkedPr?.number}
                  url={pr?.url ?? currentLinkedPr?.url}
                  status={prStatus}
                  onOpenList={openLinkedItems}
                  onOpenPullRequest={handlePrClick}
                  side="right"
                />
              ) : null}
              {canOperatePreview && discoveredPorts.length > 0 && (
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <button
                        type="button"
                        aria-label={uiText("Open localhost:{0}", {
                          "0": discoveredPorts[0]?.port ?? "",
                        })}
                        className="inline-flex cursor-pointer items-center justify-center text-success-foreground outline-hidden focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
                        onClick={handleOpenDiscoveredPort}
                      />
                    }
                  >
                    <Globe2Icon className="size-3" />
                  </TooltipTrigger>
                  <TooltipPopup side="top">
                    {uiText("Open localhost:")}
                    {discoveredPorts[0]?.port}
                    {discoveredPorts.length > 1 ? ` (+${discoveredPorts.length - 1})` : ""}
                  </TooltipPopup>
                </Tooltip>
              )}
              {movedTo && !(props.showProjectName && realProjectName) && (
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <span
                        data-moved-origin-project=""
                        className="max-w-24 shrink-0 truncate text-2xs text-sidebar-muted-foreground"
                      />
                    }
                  >
                    {movedOriginLabel}
                  </TooltipTrigger>
                  <TooltipPopup side="top">
                    {uiText("Working directory:")}
                    {originalWorkspace ?? movedOriginLabel}
                    {uiText("(Sidebar categories leave the working directory as is.)")}
                  </TooltipPopup>
                </Tooltip>
              )}
              {thread.worktreePath?.trim() ? (
                <span className="inline-flex shrink-0">
                  <ThreadWorktreeIndicator thread={thread} />
                </span>
              ) : null}
              <span className="inline-flex shrink-0 empty:hidden">
                <ThreadTerminalStatusButton
                  threadRef={threadRef}
                  terminalIds={runningTerminalIds}
                  onThreadActivate={navigateToThread}
                />
              </span>
              {props.showMachineLabel && isRemoteThread && threadEnvironmentLabel ? (
                <SharedTooltipTrigger
                  render={
                    <span
                      data-thread-machine=""
                      aria-label={threadEnvironmentLabel}
                      className={cn(
                        "inline-flex max-w-[clamp(3.75rem,34cqi,7.5rem)] min-w-0 shrink-0 items-center gap-0.5 text-2xs leading-none",
                        isHighlighted
                          ? "text-sidebar-foreground/75"
                          : "text-(--glimmer-t2,var(--muted-foreground))",
                      )}
                    />
                  }
                  label={threadEnvironmentLabel}
                >
                  <EnvironmentMachineIcon
                    kind={remoteMachine}
                    aria-hidden
                    className="size-3 shrink-0"
                  />
                  <span className="shell-thread-machine-label min-w-0 truncate">
                    {threadEnvironmentLabel}
                  </span>
                </SharedTooltipTrigger>
              ) : null}
              <span
                className={cn(
                  "min-w-fit shrink-0 tabular-nums",
                  isHighlighted ? "text-sidebar-foreground/75" : "text-(--glimmer-t2)",
                )}
              >
                <ThreadListTime
                  timestamp={resolveThreadActivityTimestamp(thread)}
                  environmentId={thread.environmentId}
                />
              </span>
            </span>
          </div>
        ) : null}
      </div>
    </SidebarMenuSubItem>
  );
});

export function SidebarSubtaskControl({
  thread,
  expanded,
  onToggle,
}: {
  thread: SidebarThreadSummary;
  expanded: boolean;
  onToggle: () => void;
}) {
  const tree = useContext(SidebarSubtasksContext);
  const summaryMap = useContext(ThreadSubagentSummaryContext);
  const { unarchiveThread } = useThreadActions();
  const threadKey = subtaskThreadKey(thread);
  const children = tree.children.get(threadKey) ?? [];
  const count = children.filter((child) => !child.archivedAt).length;
  const archived = tree.descendants(thread, true);
  if (!children.length) return null;
  const summary = summaryMap?.get(threadKey);
  const total = summary ? Math.max(count, summary.total) : count;
  const running = summary?.running ?? 0;
  const openMenu = async (event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const api = readLocalApi();
    if (!api) return;
    const menuResult = await settlePromise(() =>
      api.contextMenu.show(
        [
          {
            id: "restore-subtasks",
            label: uiText("Restore subtasks ({count})", { count: archived.length }),
            disabled: !archived.length,
          },
        ],
        { x: event.clientX, y: event.clientY },
      ),
    );
    if (menuResult._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: uiText("Couldn’t open the subtask menu"),
      });
      return;
    }
    if (menuResult.value !== "restore-subtasks") return;
    const failures = await mutateSubtasks(
      archived,
      (child) => unarchiveThread(scopeThreadRef(child.environmentId, child.id)),
      (result) => result._tag === "Failure",
    );
    if (failures.length) {
      toastManager.add({
        type: "error",
        title:
          failures.length === 1
            ? uiText("Couldn’t restore {count} subtask", { count: failures.length })
            : uiText("Couldn’t restore {count} subtasks", { count: failures.length }),
        description: failures.map(({ thread: child }) => child.title).join(uiText(", ")),
      });
    }
  };
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-0.5",
        total === 0 &&
          "pointer-events-none opacity-0 transition-opacity duration-(--motion-hover) ease-standard group-hover/menu-sub-item:pointer-events-auto group-hover/menu-sub-item:opacity-100 group-focus-within/menu-sub-item:pointer-events-auto group-focus-within/menu-sub-item:opacity-100 motion-reduce:transition-none",
      )}
      data-thread-selection-safe
    >
      {total > 0 ? (
        <button
          type="button"
          className="inline-flex h-5 min-w-0 cursor-pointer items-center justify-center rounded-md px-0.5 hover:bg-sidebar-row-hover focus-visible:outline-hidden focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
          aria-label={uiText("Subtask {count}", { count: total })}
          aria-expanded={expanded}
          onClick={(event) => {
            event.stopPropagation();
            onToggle();
          }}
          onContextMenu={(event) => void openMenu(event)}
        >
          <ThreadSubagentBadge total={total} running={running} />
        </button>
      ) : null}
      {archived.length ? (
        <button
          type="button"
          className="inline-flex size-5 cursor-pointer items-center justify-center rounded-md text-icon-muted hover:bg-sidebar-row-hover hover:text-foreground focus-visible:outline-hidden focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
          aria-label={uiText("Subtask menu")}
          onClick={(event) => void openMenu(event)}
        >
          <ChevronRightIcon className="size-3 rotate-90" />
        </button>
      ) : null}
    </span>
  );
}
