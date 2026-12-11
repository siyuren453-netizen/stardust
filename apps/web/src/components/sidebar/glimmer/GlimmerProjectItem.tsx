import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { sortThreads } from "@t3tools/client-runtime/state/thread-sort";
import type {
  SidebarThreadPreviewCount,
  SidebarThreadSortOrder,
} from "@t3tools/contracts/settings";
import { stardustDisplayText } from "@t3tools/shared/stardustDisplayText";
import { useMessages } from "gt-react";
import { ChevronRightIcon, SquarePenIcon } from "lucide-react";
import React, { memo, useContext } from "react";
import { useShallow } from "zustand/react/shallow";
import { useClientSettings } from "~/hooks/useSettings";
import { inboxReasonSource } from "~/i18n/inboxLabel";
import { useUiText } from "~/i18n/useUiText";
import { platformProfile } from "~/lib/PlatformProfile";
import { cn } from "~/lib/utils";
import { collectPersonalActiveThreadKeys } from "../../../custom/activeThreadStatus";
import { usePersonalPreferences } from "../../../custom/personalPreferences";
import { useNewThreadHandler } from "../../../hooks/useHandleNewThread";
import { useThreadActions } from "../../../hooks/useThreadActions";
import { isMacPlatform } from "../../../lib/utils";
import { activeWorkStatus } from "../../../sidebarActiveWork";
import {
  attentionReason,
  groupAttentionCounts,
  sidebarPreviewThreads,
} from "../../../sidebarInboxPresentation";
import type { SidebarProjectSnapshot } from "../../../sidebarProjectGrouping";
import { prioritizeUserThreads } from "../../../sidebarProviderGrouping";
import { subtaskThreadKey } from "../../../sidebarSubtasks";
import { SidebarSubtasksContext } from "../../../sidebarSubtasksContext";
import { isCategoryProjectKey } from "../../../threadCategories";
import { useThreadSelectionStore } from "../../../threadSelectionStore";
import type { SidebarThreadSummary } from "../../../types";
import { resolveProjectExpanded, useUiStateStore } from "../../../uiStateStore";
import { useWorkbenchInboxStore } from "../../../workbenchInboxStore";
import {
  isContextMenuPointerDown,
  projectHasMultipleEnvironments,
  resolveProjectMachineLabel,
  resolveProjectStatusIndicator,
  resolveThreadLastVisitedAt,
  resolveThreadStatusPill,
  resolveThreadStatusPillLabel,
} from "../../LegacySidebar.logic";
import { SidebarStatusGlyph, type SidebarGlyphStatus } from "../../shell/AgentStatusMark";
import { ProjectFolderMark } from "../../shell/ThreadListPresentation";
import { MiddleTruncate } from "../../ui/middle-truncate";
import { SharedTooltipTrigger } from "../../ui/shared-tooltip";
import { SidebarMenuButton } from "../../ui/sidebar";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../ui/tooltip";
import { InboxGroupBadge } from "../InboxGroupBadge";
import { ThreadProjectDropTarget } from "../ThreadMoveProvider";
import { GlimmerProjectDialogs } from "./GlimmerProjectDialogs";
import type { SortableProjectHandleProps } from "./GlimmerProjectSections";
import { SidebarProjectThreadList } from "./GlimmerProjectThreadList";
import { SidebarEnvironmentDisplayContext } from "./sidebarContexts";
import {
  SIDEBAR_ICON_ACTION_BUTTON_CLASS,
  projectExpansionPreferenceKeys,
  resolveLegacyProjectGlyphStatus,
} from "./sidebarHelpers";
import { useGlimmerProjectActions } from "./useGlimmerProjectActions";

export interface SidebarProjectItemProps {
  project: SidebarProjectSnapshot;
  isThreadListExpanded: boolean;
  activeRouteThreadKey: string | null;
  openPullRequestsInRightPanel: boolean;
  newThreadShortcutLabel: string | null;
  handleNewThread: ReturnType<typeof useNewThreadHandler>;
  archiveThread: ReturnType<typeof useThreadActions>["archiveThread"];
  deleteThread: ReturnType<typeof useThreadActions>["deleteThread"];
  markThreadUnread: ReturnType<typeof useThreadActions>["markThreadUnread"];
  threadJumpLabelByKey: ReadonlyMap<string, string>;
  attachThreadListAutoAnimateRef: (node: HTMLElement | null) => void;
  expandThreadListForProject: (projectKey: string) => void;
  collapseThreadListForProject: (projectKey: string) => void;
  dragInProgressRef: React.RefObject<boolean>;
  suppressProjectClickAfterDragRef: React.RefObject<boolean>;
  suppressProjectClickForContextMenuRef: React.RefObject<boolean>;
  isManualProjectSorting: boolean;
  dragHandleProps: SortableProjectHandleProps | null;
}

export const SidebarProjectItem = memo(function SidebarProjectItem(props: SidebarProjectItemProps) {
  const uiText = useUiText();
  const resolveMessage = useMessages();
  const envDisplay = useContext(SidebarEnvironmentDisplayContext);
  const {
    project,
    isThreadListExpanded,
    activeRouteThreadKey,
    openPullRequestsInRightPanel,
    handleNewThread,
    archiveThread,
    deleteThread,
    markThreadUnread,
    threadJumpLabelByKey,
    attachThreadListAutoAnimateRef,
    expandThreadListForProject,
    collapseThreadListForProject,
    dragInProgressRef,
    suppressProjectClickAfterDragRef,
    suppressProjectClickForContextMenuRef,
    isManualProjectSorting,
    dragHandleProps,
  } = props;
  const threadSortOrder = useClientSettings<SidebarThreadSortOrder>(
    (settings) => settings.sidebarThreadSortOrder,
  );
  const sidebarThreadPreviewCount = useClientSettings<SidebarThreadPreviewCount>(
    (settings) => settings.sidebarThreadPreviewCount,
  );
  const setProjectExpanded = useUiStateStore((state) => state.setProjectExpanded);
  const subtaskTree = useContext(SidebarSubtasksContext);
  const sidebarThreads = [...subtaskTree.byKey.values()];
  const acknowledgedErrors = useWorkbenchInboxStore((state) => state.acknowledgedErrors);
  const { activeOnlyFilter } = usePersonalPreferences();
  const activeThreadKeys = activeOnlyFilter
    ? collectPersonalActiveThreadKeys(sidebarThreads)
    : null;
  const projectThreads = project.providerThreadKeys
    ? sidebarThreads.filter((thread) =>
        project.providerThreadKeys!.has(
          scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
        ),
      )
    : sidebarThreads.filter((thread) =>
        project.memberProjectRefs.some(
          (ref) => ref.environmentId === thread.environmentId && ref.projectId === thread.projectId,
        ),
      );
  const projectPreferenceKeys = projectExpansionPreferenceKeys(project);
  const projectExpanded = useUiStateStore((state) =>
    project.providerLabel
      ? (state.projectExpandedById[project.projectKey] ?? false)
      : resolveProjectExpanded(state.projectExpandedById, projectPreferenceKeys),
  );
  const threadLastVisitedAts = useUiStateStore(
    useShallow((state) =>
      projectThreads.map(
        (thread) =>
          state.threadLastVisitedAtById[
            scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))
          ] ?? null,
      ),
    ),
  );

  const actions = useGlimmerProjectActions({
    project,
    sidebarThreads,
    projectThreads,
    handleNewThread,
    archiveThread,
    deleteThread,
    markThreadUnread,
    suppressProjectClickForContextMenuRef,
  });

  const { visibleProjectThreads, orderedProjectThreadKeys } = (() => {
    const visibleProjectThreads = prioritizeUserThreads(
      sortThreads(
        project.providerLabel
          ? projectThreads
          : projectThreads.filter((thread) => thread.archivedAt === null),
        threadSortOrder,
      ).filter(
        (thread) =>
          (activeThreadKeys === null || activeThreadKeys.has(subtaskThreadKey(thread))) &&
          !subtaskTree.parentByKey.has(subtaskThreadKey(thread)) &&
          subtaskTree.needed.has(subtaskThreadKey(thread)),
      ),
    );
    return {
      orderedProjectThreadKeys: visibleProjectThreads.map((thread) =>
        scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
      ),
      visibleProjectThreads,
    };
  })();

  const projectAttentionCounts = groupAttentionCounts(projectThreads, acknowledgedErrors);
  const projectAttentionReasonSource = projectAttentionCounts.requests
    ? projectThreads.some((thread) => {
        const reason = attentionReason(thread, acknowledgedErrors);
        return reason !== null && inboxReasonSource(reason) === "Needs approval";
      })
      ? "Needs approval"
      : "Needs an answer"
    : projectAttentionCounts.errors
      ? "Run failed"
      : null;
  const categoryRunning =
    isCategoryProjectKey(project.projectKey) &&
    projectThreads.some((thread) => {
      const status = activeWorkStatus(thread);
      if (status === null) return false;
      const source = inboxReasonSource(status);
      return source !== "Needs approval" && source !== "Needs an answer";
    });
  const activeRootThreadKey =
    activeRouteThreadKey && subtaskTree.byKey.has(activeRouteThreadKey)
      ? subtaskThreadKey(subtaskTree.rootFor(subtaskTree.byKey.get(activeRouteThreadKey)!))
      : activeRouteThreadKey;
  const pinnedCollapsedThread = (() => {
    const activeThreadKey = activeRootThreadKey ?? undefined;
    if (!activeThreadKey || projectExpanded) {
      return null;
    }
    return (
      visibleProjectThreads.find(
        (thread) =>
          scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)) === activeThreadKey,
      ) ?? null
    );
  })();

  const {
    hasOverflowingThreads,
    hiddenThreadStatus,
    hiddenThreadCount,
    projectStatus,
    activeThreadCount,
    renderedThreads,
    showEmptyThreadState,
    shouldShowThreadPanel,
  } = (() => {
    const activeProjectThreads = projectThreads.filter((thread) => thread.archivedAt === null);
    const activeThreadCount = activeProjectThreads.length;
    const lastVisitedAtByThreadKey = new Map(
      projectThreads.map((thread, index) => [
        scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
        resolveThreadLastVisitedAt(thread.lastVisitedAt, threadLastVisitedAts[index] ?? undefined),
      ]),
    );
    const resolveProjectThreadStatus = (thread: SidebarThreadSummary) => {
      const lastVisitedAt = lastVisitedAtByThreadKey.get(
        scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
      );
      return resolveThreadStatusPill({
        thread: {
          ...thread,
          ...(lastVisitedAt !== null && lastVisitedAt !== undefined ? { lastVisitedAt } : {}),
        },
      });
    };
    const projectStatus = resolveProjectStatusIndicator(
      activeProjectThreads.map((thread) => resolveProjectThreadStatus(thread)),
    );
    const hasOverflowingThreads = visibleProjectThreads.some(
      (thread, index) =>
        index >= sidebarThreadPreviewCount &&
        scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)) !== activeRootThreadKey,
    );
    const previewThreads =
      isThreadListExpanded || !hasOverflowingThreads
        ? visibleProjectThreads
        : sidebarPreviewThreads(
            visibleProjectThreads,
            sidebarThreadPreviewCount,
            acknowledgedErrors,
            activeRootThreadKey,
          );
    const visibleThreadKeys = new Set(
      [...previewThreads, ...(pinnedCollapsedThread ? [pinnedCollapsedThread] : [])].map((thread) =>
        scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
      ),
    );
    const renderedThreads = pinnedCollapsedThread
      ? [pinnedCollapsedThread]
      : visibleProjectThreads.filter((thread) =>
          visibleThreadKeys.has(scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))),
        );
    const hiddenThreads = visibleProjectThreads.filter(
      (thread) =>
        !visibleThreadKeys.has(scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))),
    );
    return {
      hasOverflowingThreads: isThreadListExpanded
        ? hasOverflowingThreads
        : hiddenThreads.length > 0,
      hiddenThreadCount: hiddenThreads.length,
      hiddenThreadStatus: resolveProjectStatusIndicator(
        hiddenThreads.map((thread) => resolveProjectThreadStatus(thread)),
      ),
      projectStatus,
      activeThreadCount,
      renderedThreads,
      showEmptyThreadState: projectExpanded && visibleProjectThreads.length === 0,
      shouldShowThreadPanel: projectExpanded || pinnedCollapsedThread !== null,
    };
  })();

  const handleProjectButtonClick = (event: React.MouseEvent<HTMLButtonElement>) => {
    if (suppressProjectClickForContextMenuRef.current) {
      suppressProjectClickForContextMenuRef.current = false;
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (dragInProgressRef.current) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (suppressProjectClickAfterDragRef.current) {
      suppressProjectClickAfterDragRef.current = false;
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (useThreadSelectionStore.getState().hasSelection()) {
      actions.clearSelection();
    }
    setProjectExpanded(projectPreferenceKeys, !projectExpanded);
  };

  const handleProjectButtonKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    if (dragInProgressRef.current) {
      return;
    }
    setProjectExpanded(projectPreferenceKeys, !projectExpanded);
  };

  const handleProjectButtonPointerDownCapture = (event: React.PointerEvent<HTMLButtonElement>) => {
    suppressProjectClickForContextMenuRef.current = false;
    if (
      isContextMenuPointerDown({
        button: event.button,
        ctrlKey: event.ctrlKey,
        isMac: isMacPlatform(platformProfile.platform),
      })
    ) {
      event.stopPropagation();
    }
    suppressProjectClickAfterDragRef.current = false;
  };

  const newConversationLabel = uiText("New conversation ({key} to choose a folder)", {
    key: isMacPlatform(platformProfile.platform) ? "⌥" : "Alt",
  });
  const projectDisplayName = stardustDisplayText(project.displayName);
  const projectTitleTooltip =
    project.groupedProjectCount > 1 &&
    !isCategoryProjectKey(project.projectKey) &&
    !/(workspace|automation)-collection/.test(project.projectKey)
      ? `${projectDisplayName} · ${project.groupedProjectCount} ${uiText("projects")}`
      : projectDisplayName;
  const isCategoryRow = isCategoryProjectKey(project.projectKey);
  const projectMachineLabel =
    envDisplay.hasMultipleEnvironments && !isCategoryRow
      ? resolveProjectMachineLabel(
          {
            project,
            primaryEnvironmentId: envDisplay.primaryEnvironmentId,
            primaryEnvironmentLabel: envDisplay.primaryEnvironmentLabel,
            environmentLabelById: envDisplay.environmentLabelById,
          },
          resolveMessage,
        )
      : null;
  const showThreadMachineLabel =
    envDisplay.hasMultipleEnvironments &&
    (isCategoryRow || projectHasMultipleEnvironments(project, projectThreads));
  const categoryGlyphStatus: SidebarGlyphStatus =
    projectAttentionReasonSource === "Run failed"
      ? "error"
      : projectAttentionReasonSource !== null
        ? "waiting"
        : "running";
  const projectNameNode = (
    <span
      data-project-name=""
      className={
        projectMachineLabel ? "min-w-0 shrink overflow-hidden" : "min-w-0 flex-1 overflow-hidden"
      }
      // oxlint-disable-next-line t3code/no-native-title-tooltip -- The sidebar exposes truncated names through a native hover title.
      title={projectTitleTooltip}
    >
      <MiddleTruncate value={projectDisplayName} showTitle={false} />
    </span>
  );

  return (
    <>
      <ThreadProjectDropTarget project={project}>
        <div className="group/project-header relative" data-project-item={project.projectKey}>
          <SidebarMenuButton
            ref={isManualProjectSorting ? dragHandleProps?.setActivatorNodeRef : undefined}
            className={isManualProjectSorting ? "cursor-grab active:cursor-grabbing" : undefined}
            {...(isManualProjectSorting && dragHandleProps ? dragHandleProps.attributes : {})}
            {...(isManualProjectSorting && dragHandleProps ? dragHandleProps.listeners : {})}
            aria-expanded={projectExpanded}
            onPointerDownCapture={handleProjectButtonPointerDownCapture}
            onClick={handleProjectButtonClick}
            onKeyDown={handleProjectButtonKeyDown}
            onContextMenu={actions.handleProjectButtonContextMenu}
          >
            <ProjectFolderMark project={project} name={project.displayName} />
            {projectMachineLabel ? (
              <span className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
                {projectNameNode}
                <SharedTooltipTrigger
                  render={
                    <span
                      data-project-machine=""
                      aria-label={projectMachineLabel.tooltip}
                      className="inline-flex h-4 min-w-9 max-w-[58%] shrink-[4] items-center justify-center rounded bg-(--glimmer-seg,var(--muted)) px-1.5 text-2xs leading-none font-normal text-(--glimmer-t3,var(--muted-foreground))"
                    />
                  }
                  label={projectMachineLabel.tooltip}
                >
                  <span className="min-w-0 truncate">{projectMachineLabel.text}</span>
                </SharedTooltipTrigger>
              </span>
            ) : (
              projectNameNode
            )}
            <span
              className={cn(
                "ml-auto inline-flex shrink-0 items-center gap-1 transition-opacity duration-(--motion-hover) ease-standard motion-reduce:transition-none group-hover/project-header:opacity-0 group-focus-within/project-header:opacity-0 max-sm:group-hover/project-header:opacity-100 max-sm:group-focus-within/project-header:opacity-100",
                projectMachineLabel && "min-w-5 justify-end",
              )}
            >
              {activeThreadCount > 0 ? (
                <span className="shell-folder-count">{activeThreadCount}</span>
              ) : null}
              {isCategoryRow ? (
                // A folded category shows the most urgent state with a shape-coded status glyph.
                !projectExpanded && (categoryRunning || projectAttentionReasonSource) ? (
                  <span
                    className="grid w-3.5 shrink-0 place-items-center"
                    aria-label={[
                      categoryRunning ? uiText("Work in progress") : null,
                      projectAttentionReasonSource ? uiText(projectAttentionReasonSource) : null,
                    ]
                      .filter(Boolean)
                      .join(uiText(", "))}
                  >
                    <SidebarStatusGlyph status={categoryGlyphStatus} />
                  </span>
                ) : null
              ) : (
                <>
                  {!projectExpanded && projectStatus ? (
                    <span
                      className="grid w-3.5 shrink-0 place-items-center"
                      data-project-status={projectStatus.label}
                      aria-label={resolveThreadStatusPillLabel(projectStatus, resolveMessage)}
                    >
                      <SidebarStatusGlyph
                        status={resolveLegacyProjectGlyphStatus(projectStatus.kind)}
                      />
                    </span>
                  ) : null}
                  <InboxGroupBadge threadKeys={project.providerThreadKeys} />
                </>
              )}
              {!projectExpanded ? (
                <ChevronRightIcon aria-hidden="true" className="size-3 text-(--glimmer-t3)" />
              ) : null}
            </span>
            {/* Reserves trailing slots on touch devices where overlay buttons stay visible. */}
            <span aria-hidden className="hidden w-7 shrink-0 max-sm:block" />
          </SidebarMenuButton>
          <Tooltip>
            <TooltipTrigger
              render={
                <div className="pointer-events-none absolute top-1/2 right-0.5 -translate-y-1/2 opacity-0 transition-opacity duration-(--motion-hover) ease-standard motion-reduce:transition-none max-sm:pointer-events-auto max-sm:opacity-100 group-hover/project-header:pointer-events-auto group-hover/project-header:opacity-100 group-focus-within/project-header:pointer-events-auto group-focus-within/project-header:opacity-100">
                  <button
                    type="button"
                    aria-label={newConversationLabel}
                    data-testid="new-thread-button"
                    className={SIDEBAR_ICON_ACTION_BUTTON_CLASS}
                    onClick={actions.handleCreateThreadClick}
                  >
                    <SquarePenIcon className="size-3.5" />
                  </button>
                </div>
              }
            />
            <TooltipPopup side="top">{newConversationLabel}</TooltipPopup>
          </Tooltip>
        </div>
      </ThreadProjectDropTarget>
      <SidebarProjectThreadList
        projectKey={project.projectKey}
        projectCwd={project.workspaceRoot}
        projectExpanded={projectExpanded}
        showThreadMachineLabel={showThreadMachineLabel}
        hasOverflowingThreads={hasOverflowingThreads}
        hiddenThreadStatus={hiddenThreadStatus}
        hiddenThreadCount={hiddenThreadCount}
        orderedProjectThreadKeys={orderedProjectThreadKeys}
        renderedThreads={renderedThreads}
        showEmptyThreadState={showEmptyThreadState}
        shouldShowThreadPanel={shouldShowThreadPanel}
        isThreadListExpanded={isThreadListExpanded}
        activeRouteThreadKey={activeRouteThreadKey}
        activeThreadKeys={activeThreadKeys}
        openPullRequestsInRightPanel={openPullRequestsInRightPanel}
        threadJumpLabelByKey={threadJumpLabelByKey}
        appSettingsConfirmThreadArchive={actions.appSettingsConfirmThreadArchive}
        renamingThreadKey={actions.renamingThreadKey}
        renamingTitle={actions.renamingTitle}
        setRenamingTitle={actions.setRenamingTitle}
        startThreadRename={actions.startThreadRename}
        renamingInputRef={actions.renamingInputRef}
        renamingCommittedRef={actions.renamingCommittedRef}
        confirmingArchiveThreadKey={actions.confirmingArchiveThreadKey}
        setConfirmingArchiveThreadKey={actions.setConfirmingArchiveThreadKey}
        confirmArchiveButtonRefs={actions.confirmArchiveButtonRefs}
        attachThreadListAutoAnimateRef={attachThreadListAutoAnimateRef}
        handleThreadClick={actions.handleThreadClick}
        navigateToThread={actions.navigateToThread}
        onFileDropThreads={actions.handleThreadFileDrop}
        handleMultiSelectContextMenu={actions.handleMultiSelectContextMenu}
        handleThreadContextMenu={actions.handleThreadContextMenu}
        clearSelection={actions.clearSelection}
        commitRename={actions.commitRename}
        cancelRename={actions.cancelRename}
        attemptArchiveThread={actions.attemptArchiveThread}
        openPrLink={actions.openPrLink}
        expandThreadListForProject={expandThreadListForProject}
        collapseThreadListForProject={collapseThreadListForProject}
      />
      <GlimmerProjectDialogs
        projectRenameTarget={actions.projectRenameTarget}
        projectRenameTitle={actions.projectRenameTitle}
        setProjectRenameTitle={actions.setProjectRenameTitle}
        canRenameProject={actions.canRenameProject}
        closeProjectRenameDialog={actions.closeProjectRenameDialog}
        submitProjectRename={actions.submitProjectRename}
        projectGroupingTarget={actions.projectGroupingTarget}
        projectGroupingSelection={actions.projectGroupingSelection}
        setProjectGroupingSelection={actions.setProjectGroupingSelection}
        globalProjectGroupingMode={actions.globalProjectGroupingMode}
        closeProjectGroupingDialog={actions.closeProjectGroupingDialog}
        saveProjectGroupingPreference={actions.saveProjectGroupingPreference}
      />
    </>
  );
});
