import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import React, { memo, useContext, useState } from "react";
import { uiText } from "~/i18n";
import { subtaskThreadKey } from "../../../sidebarSubtasks";
import { SidebarSubtasksContext } from "../../../sidebarSubtasksContext";
import { isCategoryProjectKey } from "../../../threadCategories";
import type { SidebarThreadSummary } from "../../../types";
import type { ThreadStatusPill } from "../../LegacySidebar.logic";
import { ThreadStatusLabel } from "../../ThreadStatusIndicators";
import { SidebarMenuSubButton, SidebarMenuSubItem } from "../../ui/sidebar";
import { SidebarSubtaskControl, SidebarThreadRow } from "./GlimmerThreadRow";

export interface SidebarProjectThreadListProps {
  projectKey: string;
  projectCwd: string | null;
  projectExpanded: boolean;
  showThreadMachineLabel: boolean;
  hasOverflowingThreads: boolean;
  hiddenThreadStatus: ThreadStatusPill | null;
  hiddenThreadCount: number;
  orderedProjectThreadKeys: readonly string[];
  renderedThreads: readonly SidebarThreadSummary[];
  showEmptyThreadState: boolean;
  shouldShowThreadPanel: boolean;
  isThreadListExpanded: boolean;
  activeRouteThreadKey: string | null;
  activeThreadKeys: ReadonlySet<string> | null;
  openPullRequestsInRightPanel: boolean;
  issuesEnabled: boolean;
  threadJumpLabelByKey: ReadonlyMap<string, string>;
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
  attachThreadListAutoAnimateRef: (node: HTMLElement | null) => void;
  handleThreadClick: (
    event: React.MouseEvent,
    threadRef: ScopedThreadRef,
    orderedProjectThreadKeys: readonly string[],
  ) => void;
  navigateToThread: (threadRef: ScopedThreadRef) => Promise<void>;
  onFileDropThreads: (threadRef: ScopedThreadRef, files: File[]) => void;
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
  expandThreadListForProject: (projectKey: string) => void;
  collapseThreadListForProject: (projectKey: string) => void;
}

export const SidebarProjectThreadList = memo(function SidebarProjectThreadList(
  props: SidebarProjectThreadListProps,
) {
  const {
    projectKey,
    projectCwd,
    projectExpanded,
    showThreadMachineLabel,
    hasOverflowingThreads,
    hiddenThreadStatus,
    hiddenThreadCount,
    orderedProjectThreadKeys,
    renderedThreads,
    showEmptyThreadState,
    shouldShowThreadPanel,
    isThreadListExpanded,
    activeRouteThreadKey,
    activeThreadKeys,
    openPullRequestsInRightPanel,
    issuesEnabled,
    threadJumpLabelByKey,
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
    attachThreadListAutoAnimateRef,
    handleThreadClick,
    navigateToThread,
    onFileDropThreads,
    handleMultiSelectContextMenu,
    handleThreadContextMenu,
    clearSelection,
    commitRename,
    cancelRename,
    attemptArchiveThread,
    openPrLink,
    expandThreadListForProject,
    collapseThreadListForProject,
  } = props;
  const tree = useContext(SidebarSubtasksContext);
  const [expandedSubtasks, setExpandedSubtasks] = useState<ReadonlySet<string>>(() => new Set());
  const effectiveExpandedSubtasks = new Set(expandedSubtasks);
  let activeParent = activeRouteThreadKey ? tree.parentByKey.get(activeRouteThreadKey) : undefined;
  while (activeParent) {
    effectiveExpandedSubtasks.add(subtaskThreadKey(activeParent));
    activeParent = tree.parentByKey.get(subtaskThreadKey(activeParent));
  }
  if (activeThreadKeys !== null) {
    for (const key of activeThreadKeys) {
      let activeAncestor = tree.parentByKey.get(key);
      while (activeAncestor) {
        effectiveExpandedSubtasks.add(subtaskThreadKey(activeAncestor));
        activeAncestor = tree.parentByKey.get(subtaskThreadKey(activeAncestor));
      }
    }
  }
  const rows: {
    thread: SidebarThreadSummary;
    depth: number;
  }[] = [];
  const append = (thread: SidebarThreadSummary, depth: number) => {
    rows.push({ thread, depth });
    if (effectiveExpandedSubtasks.has(subtaskThreadKey(thread)))
      for (const child of tree.children.get(subtaskThreadKey(thread)) ?? [])
        if (
          tree.needed.has(subtaskThreadKey(child)) &&
          (activeThreadKeys === null || activeThreadKeys.has(subtaskThreadKey(child)))
        )
          append(child, depth + 1);
  };
  for (const thread of renderedThreads) append(thread, 0);
  const hasThreads = shouldShowThreadPanel && rows.length > 0;
  const showMoreButtonRender = (() => <button type="button" />)();
  const showLessButtonRender = (() => <button type="button" />)();
  return (
    <ul
      ref={attachThreadListAutoAnimateRef}
      data-sidebar="menu-sub"
      data-slot="sidebar-menu-sub"
      data-shell-folder-list=""
      data-empty={hasThreads ? undefined : ""}
      className="my-0 mr-0 flex min-w-0 flex-col gap-0.5 overflow-hidden py-0.5 pr-0 group-data-[collapsible=icon]:hidden"
    >
      {shouldShowThreadPanel && showEmptyThreadState ? (
        <SidebarMenuSubItem className="w-full" data-thread-selection-safe>
          <div
            data-thread-selection-safe
            data-shell-folder-empty=""
            className="flex h-8 w-full translate-x-0 items-center px-2 text-left text-xs text-sidebar-muted-foreground/75"
          >
            <span className="min-w-0 truncate">{uiText("No conversations yet")}</span>
          </div>
        </SidebarMenuSubItem>
      ) : null}
      {shouldShowThreadPanel &&
        rows.map(({ thread, depth }) => {
          const threadKey = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
          return (
            <SidebarThreadRow
              key={threadKey}
              projectCwd={projectCwd}
              showProjectName={isCategoryProjectKey(projectKey)}
              showMachineLabel={showThreadMachineLabel}
              thread={thread}
              indent={depth}
              subtaskControl={
                <SidebarSubtaskControl
                  thread={thread}
                  expanded={effectiveExpandedSubtasks.has(threadKey)}
                  onToggle={() =>
                    setExpandedSubtasks((current) => {
                      const next = new Set(current);
                      if (next.has(threadKey)) next.delete(threadKey);
                      else next.add(threadKey);
                      return next;
                    })
                  }
                />
              }
              orderedProjectThreadKeys={orderedProjectThreadKeys}
              isActive={activeRouteThreadKey === threadKey}
              openPullRequestsInRightPanel={openPullRequestsInRightPanel}
              issuesEnabled={issuesEnabled}
              jumpLabel={threadJumpLabelByKey.get(threadKey) ?? null}
              appSettingsConfirmThreadArchive={appSettingsConfirmThreadArchive}
              renamingThreadKey={renamingThreadKey}
              renamingTitle={renamingTitle}
              setRenamingTitle={setRenamingTitle}
              startThreadRename={startThreadRename}
              renamingInputRef={renamingInputRef}
              renamingCommittedRef={renamingCommittedRef}
              confirmingArchiveThreadKey={confirmingArchiveThreadKey}
              setConfirmingArchiveThreadKey={setConfirmingArchiveThreadKey}
              confirmArchiveButtonRefs={confirmArchiveButtonRefs}
              handleThreadClick={handleThreadClick}
              navigateToThread={navigateToThread}
              onFileDropThreads={onFileDropThreads}
              handleMultiSelectContextMenu={handleMultiSelectContextMenu}
              handleThreadContextMenu={handleThreadContextMenu}
              clearSelection={clearSelection}
              commitRename={commitRename}
              cancelRename={cancelRename}
              attemptArchiveThread={attemptArchiveThread}
              openPrLink={openPrLink}
            />
          );
        })}
      {projectExpanded && hasOverflowingThreads && !isThreadListExpanded && (
        <SidebarMenuSubItem className="w-full">
          <SidebarMenuSubButton
            render={showMoreButtonRender}
            data-thread-selection-safe
            size="sm"
            onClick={() => {
              expandThreadListForProject(projectKey);
            }}
          >
            <span className="flex min-w-0 flex-1 items-center gap-2">
              {hiddenThreadStatus && <ThreadStatusLabel status={hiddenThreadStatus} compact />}
              <span>{uiText("Show more ({count} left)", { count: hiddenThreadCount })}</span>
            </span>
          </SidebarMenuSubButton>
        </SidebarMenuSubItem>
      )}
      {projectExpanded && hasOverflowingThreads && isThreadListExpanded && (
        <SidebarMenuSubItem className="w-full">
          <SidebarMenuSubButton
            render={showLessButtonRender}
            data-thread-selection-safe
            size="sm"
            onClick={() => {
              collapseThreadListForProject(projectKey);
            }}
          >
            <span>{uiText("Show less")}</span>
          </SidebarMenuSubButton>
        </SidebarMenuSubItem>
      )}
    </ul>
  );
});
