import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { resolveThreadProviderStack } from "@t3tools/client-runtime/state/models";
import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { memo } from "react";

import { displayThreadTitle } from "~/i18n";
import { useUiText } from "~/i18n/useUiText";
import { readLocalApi } from "../../localApi";
import { readEnvironmentScope } from "../../state/session";
import {
  PRIMARY_PANE_ID,
  getSplitWorkbenchSnapshot,
  openTabInPane,
  splitPane,
} from "../../custom/splitWorkbench";
import { splitWorkbenchText } from "../../custom/i18n/splitWorkbenchText";
import { useThreadActions } from "../../hooks/useThreadActions";
import { deriveProjectGroupingOverrideKey } from "../../logicalProject";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import type { SidebarThreadSummary } from "../../types";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { DirectionAStatusMark, type DirectionAStatus } from "../shell/DirectionAStatusMark";
import {
  resolveThreadProviderEntry,
  threadListStatus,
  type ThreadListProviderEntry,
} from "../shell/ThreadListPresentation";
import type { ThreadSubagentSummary } from "../shell/threadSubagentCounts";
import {
  SidebarArchivedView,
  SidebarThreadFilterMenu,
  formatShortRepoName,
  setSidebarThreadFilterMode,
  useSidebarThreadFilterMode,
} from "./SidebarArchivedView";

const THREAD_PLACEMENT_DRAG_TYPE = "application/x-t3-thread-placement";

function resolveDirectionAThreadStatus(
  thread: SidebarThreadSummary,
  runningSubagents: number,
): DirectionAStatus {
  const status = threadListStatus(thread, runningSubagents);
  if (status === "approval" || status === "input" || status === "request") return "approval";
  if (status === "working" || status === "preparing" || runningSubagents > 0) return "running";
  if (status === "failed" || status === "limited") return "error";
  if (thread.latestRun?.status === "completed") return "done";
  return "idle";
}

export interface DirectionAProjectThreadListProps {
  readonly sortedProjects: ReadonlyArray<SidebarProjectSnapshot>;
  readonly threadsByProjectKey: ReadonlyMap<string, ReadonlyArray<SidebarThreadSummary>>;
  readonly routeThreadKey: string | null;
  readonly subagentSummaryByKey: ReadonlyMap<string, ThreadSubagentSummary>;
  readonly providerEntriesByEnv: ReadonlyMap<string, ReadonlyMap<string, ThreadListProviderEntry>>;
  readonly archiveEnvironmentIds: ReadonlyArray<EnvironmentId>;
  readonly isMobile?: boolean;
  readonly navigateToThread: (threadRef: ScopedThreadRef) => void;
}

export const DirectionAProjectThreadList = memo(function DirectionAProjectThreadList({
  sortedProjects,
  threadsByProjectKey,
  routeThreadKey,
  subagentSummaryByKey,
  providerEntriesByEnv,
  archiveEnvironmentIds,
  isMobile = false,
  navigateToThread,
}: DirectionAProjectThreadListProps) {
  const gt = useGT();
  const uiText = useUiText();
  const filterMode = useSidebarThreadFilterMode();
  const { archiveThread, confirmAndDeleteThread, markThreadUnread } = useThreadActions();

  if (filterMode === "archived") {
    return (
      <SidebarArchivedView
        environmentIds={archiveEnvironmentIds}
        onClose={() => setSidebarThreadFilterMode("all")}
      />
    );
  }

  const handleContextMenu = async (
    thread: SidebarThreadSummary,
    threadRef: ScopedThreadRef,
    position: { x: number; y: number },
  ) => {
    const api = readLocalApi();
    if (!api) return;
    const canOperate = readEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope);
    const clicked = await api.contextMenu.show(
      [
        ...(!isMobile
          ? [
              {
                id: "open-in-split-right",
                label: splitWorkbenchText("Open in split right"),
                icon: "columns-2",
              },
              {
                id: "open-in-new-tab",
                label: splitWorkbenchText("Open in new tab"),
                icon: "plus",
              },
            ]
          : []),
        { id: "mark-unread", label: uiText("Mark unread") },
        { id: "archive", label: gt("Archive"), disabled: !canOperate },
        {
          id: "delete",
          label: uiText("Delete"),
          destructive: true,
          icon: "trash",
          disabled: !canOperate,
        },
      ],
      position,
    );
    if (clicked === "open-in-split-right") {
      const activePane = getSplitWorkbenchSnapshot().activePaneId ?? PRIMARY_PANE_ID;
      splitPane(activePane, "horizontal", {
        environmentId: threadRef.environmentId,
        threadId: threadRef.threadId,
        title: displayThreadTitle(thread.title),
      });
    } else if (clicked === "open-in-new-tab") {
      const activePane = getSplitWorkbenchSnapshot().activePaneId ?? PRIMARY_PANE_ID;
      openTabInPane(activePane, {
        environmentId: threadRef.environmentId,
        threadId: threadRef.threadId,
        title: displayThreadTitle(thread.title),
      });
    } else if (clicked === "mark-unread") {
      markThreadUnread(threadRef);
    } else if (clicked === "archive") {
      void archiveThread(threadRef);
    } else if (clicked === "delete") {
      void confirmAndDeleteThread(threadRef, thread.title);
    }
  };

  const projectGroups = sortedProjects
    .map((project) => {
      const lookupKey = project.sourceProjectKey ?? project.projectKey;
      const rawThreads = (
        threadsByProjectKey.get(lookupKey) ??
        threadsByProjectKey.get(project.projectKey) ??
        []
      ).filter((thread) => !thread.archivedAt && !thread.deletedAt);
      const filteredThreads = rawThreads.filter((thread) => {
        if (filterMode === "all") return true;
        const key = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
        const runningSubagents = subagentSummaryByKey.get(key)?.running ?? 0;
        const status = resolveDirectionAThreadStatus(thread, runningSubagents);
        if (filterMode === "running") return status === "running";
        if (filterMode === "approval") return status === "approval";
        return true;
      });
      return {
        project,
        shortName: formatShortRepoName(project.displayName, project.workspaceRoot),
        threads: filteredThreads,
      };
    })
    .filter((group) => group.threads.length > 0);

  if (projectGroups.length === 0) {
    return (
      <div className="a-threads" data-a-thread-list="">
        <div className="a-group-head">
          <span>
            {filterMode === "running"
              ? gt("In progress")
              : filterMode === "approval"
                ? gt("Waiting for approval")
                : gt("Threads")}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <SidebarThreadFilterMenu compact />
            <span className="tabular-nums">0</span>
          </span>
        </div>
        <div className="flex flex-col items-start gap-2 px-2 py-4 text-xs text-(--a-t3)">
          <span>
            {filterMode === "running"
              ? gt("No active conversations right now")
              : filterMode === "approval"
                ? gt("No conversations waiting for approval")
                : gt("No conversations yet")}
          </span>
          {filterMode !== "all" ? (
            <button
              type="button"
              onClick={() => setSidebarThreadFilterMode("all")}
              className="a-btn-secondary-soft inline-flex h-6.5 cursor-pointer items-center px-2.5 text-xs"
            >
              {gt("Show all")}
            </button>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <nav className="a-threads" data-a-thread-list="" aria-label={gt("Conversations by project")}>
      {projectGroups.map(({ project, shortName, threads }, groupIndex) => (
        <div
          key={project.projectKey}
          data-project-item={project.projectKey}
          data-project-grouping-key={
            project.memberProjects[0]
              ? deriveProjectGroupingOverrideKey(project.memberProjects[0])
              : undefined
          }
        >
          <div className="a-group-head">
            <span className="truncate">{shortName}</span>
            <span className="inline-flex shrink-0 items-center gap-1.5">
              {groupIndex === 0 ? <SidebarThreadFilterMenu compact /> : null}
              <span className="tabular-nums">{threads.length}</span>
            </span>
          </div>
          <div className="flex flex-col gap-0.5">
            {threads.map((thread) => {
              const threadRef = scopeThreadRef(thread.environmentId, thread.id);
              const threadKey = scopedThreadKey(threadRef);
              const isActive = routeThreadKey === threadKey;
              const runningSubagents = subagentSummaryByKey.get(threadKey)?.running ?? 0;
              const status = resolveDirectionAThreadStatus(thread, runningSubagents);
              const envEntries = providerEntriesByEnv.get(thread.environmentId);
              const providerStack = resolveThreadProviderStack(thread);
              const providerEntry =
                resolveThreadProviderEntry(providerStack.at(-1), envEntries) ??
                resolveThreadProviderEntry(thread.modelSelection?.instanceId, envEntries);
              const title = displayThreadTitle(thread.title);

              return (
                <button
                  key={threadKey}
                  type="button"
                  aria-current={isActive ? "true" : undefined}
                  data-testid={`thread-row-${thread.id}`}
                  data-thread-key={threadKey}
                  data-active={isActive}
                  data-a-thread-status={status}
                  draggable
                  onDragStart={(event) => {
                    event.stopPropagation();
                    event.dataTransfer.setData(THREAD_PLACEMENT_DRAG_TYPE, threadKey);
                    event.dataTransfer.setData("text/plain", title.trim());
                    event.dataTransfer.effectAllowed = "move";
                  }}
                  onClick={() => navigateToThread(threadRef)}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    void handleContextMenu(thread, threadRef, {
                      x: event.clientX,
                      y: event.clientY,
                    });
                  }}
                  className="a-thread-item"
                >
                  <span className="a-thread-left">
                    <DirectionAStatusMark status={status} />
                    <span className="truncate" data-testid={`thread-title-${thread.id}`}>
                      {title}
                    </span>
                  </span>
                  {providerEntry ? (
                    <ProviderInstanceIcon
                      driverKind={providerEntry.driverKind}
                      displayName={providerEntry.displayName}
                      acpRegistryAgentId={providerEntry.acpRegistryAgentId ?? undefined}
                      acpRegistryIconUrl={providerEntry.acpRegistryIconUrl ?? undefined}
                      showBadge={false}
                      size="compact"
                      iconClassName="size-3.5"
                    />
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </nav>
  );
});
