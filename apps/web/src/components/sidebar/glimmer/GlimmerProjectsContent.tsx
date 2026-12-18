import {
  DndContext,
  type CollisionDetection,
  type DragCancelEvent,
  type DragEndEvent,
  type DragStartEvent,
  type useSensors,
} from "@dnd-kit/core";
import { restrictToFirstScrollableAncestor, restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { SortableContext, verticalListSortingStrategy } from "@dnd-kit/sortable";
import type { ScopedThreadRef } from "@t3tools/contracts";
import type { SidebarProjectSortOrder, SidebarThreadSortOrder } from "@t3tools/contracts/settings";
import { Link } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import {
  ArchiveIcon,
  ChevronsDownUpIcon,
  FolderPlusIcon,
  ListFilterIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useGT } from "gt-react";
import { SidebarEnvironmentDisplayContext, StatusActionsContext } from "./sidebarContexts";
import { SidebarSubtasksContext } from "../../../sidebarSubtasksContext";
import { useGlimmerProjectActions } from "./useGlimmerProjectActions";
import React, { memo, useContext } from "react";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { updateClientSettings } from "~/hooks/useSettings";
import { useUiText } from "~/i18n/useUiText";
import { openCommandPalette } from "../../../commandPaletteBus";
import { useCustomText } from "../../../custom/i18n/customText";
import { setActiveOnlyFilter } from "../../../custom/personalPreferences";
import { SidebarBotsSection } from "../../../custom/SidebarBotsSection";
import { SidebarPersonalDeck } from "../../../custom/SidebarPersonalDeck";
import { isChatSpaceActive, useWorkspaceSpaces } from "../../../custom/workspaceSpaces";
import {
  WorkspaceChatSpaceView,
  WorkspaceSpaceSegmentedBar,
} from "../../../custom/WorkspaceSpaceSwitcher";
import { useNewThreadHandler } from "../../../hooks/useHandleNewThread";
import { useThreadActions } from "../../../hooks/useThreadActions";
import { observeSidebarList } from "../../../lib/sidebarListMotion";
import type { CategorySection, useStableCategoryOrder } from "../../../sidebarCategoryActivity";
import type { ProjectSections, SidebarGrouping } from "../../../sidebarProjectFirst";
import type { SidebarProjectSnapshot } from "../../../sidebarProjectGrouping";
import { usePrimaryEnvironmentId } from "../../../state/environments";
import type { ThreadCategory } from "../../../threadCategories";
import type { SidebarThreadSummary } from "../../../types";
import { useUiStateStore } from "../../../uiStateStore";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "../../ui/alert";
import { Button } from "../../ui/button";
import { SharedTooltipTrigger } from "../../ui/shared-tooltip";
import { SidebarContent, SidebarGroup, SidebarMenu } from "../../ui/sidebar";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../ui/tooltip";
import { SidebarProjectTools } from "../SidebarProjectTools";
import { StickyProjectsTrigger } from "../StickyProjectsPanel";
import { LocalSecondaryStatus } from "./GlimmerLocalSecondaryStatus";
import { SidebarProjectItem } from "./GlimmerProjectItem";
import {
  ProjectListSection,
  ProviderProjectSection,
  SortableProjectItem,
} from "./GlimmerProjectSections";
import { ProjectSortMenu } from "./GlimmerProjectSortMenu";
import { groupByMachine, projectExpansionPreferenceKeys } from "./sidebarHelpers";

export interface SidebarProjectsContentProps {
  workbenchInbox: React.ReactNode;
  drafts: React.ReactNode;
  byProject: boolean;
  attachInteraction: ReturnType<typeof useStableCategoryOrder>["attachInteraction"];
  openArchivedHistory: () => void;
  showArm64IntelBuildWarning: boolean;
  arm64IntelBuildWarningDescription: string | null;
  desktopUpdateButtonAction: "download" | "install" | "none";
  desktopUpdateButtonDisabled: boolean;
  desktopUpdateActionPending: boolean;
  handleDesktopUpdateButtonClick: () => void;
  projectSortOrder: SidebarProjectSortOrder;
  threadSortOrder: SidebarThreadSortOrder;
  updateSettings: typeof updateClientSettings;
  openAddProject: () => void;
  isManualProjectSorting: boolean;
  projectDnDSensors: ReturnType<typeof useSensors>;
  projectCollisionDetection: CollisionDetection;
  handleProjectDragStart: (event: DragStartEvent) => void;
  handleProjectDragEnd: (event: DragEndEvent) => void;
  handleProjectDragCancel: (event: DragCancelEvent) => void;
  handleNewThread: ReturnType<typeof useNewThreadHandler>;
  archiveThread: ReturnType<typeof useThreadActions>["archiveThread"];
  deleteThread: ReturnType<typeof useThreadActions>["deleteThread"];
  markThreadUnread: ReturnType<typeof useThreadActions>["markThreadUnread"];
  sortedProjects: readonly SidebarProjectSnapshot[];
  projectSections: ProjectSections | null;
  categorySections: readonly CategorySection[] | null;
  emptyCategories: readonly ThreadCategory[];
  categorySuggestions?: React.ReactNode;
  sidebarGrouping: SidebarGrouping;
  onSidebarGroupingChange: (grouping: SidebarGrouping) => void;
  expandedThreadListsByProject: ReadonlySet<string>;
  routeThreadKey: string | null;
  openPullRequestsInRightPanel: boolean;
  newThreadShortcutLabel: string | null;
  threadJumpLabelByKey: ReadonlyMap<string, string>;
  attachThreadListAutoAnimateRef: (node: HTMLElement | null) => void;
  expandThreadListForProject: (projectKey: string) => void;
  collapseThreadListForProject: (projectKey: string) => void;
  dragInProgressRef: React.RefObject<boolean>;
  suppressProjectClickAfterDragRef: React.RefObject<boolean>;
  suppressProjectClickForContextMenuRef: React.RefObject<boolean>;
  attachProjectListAutoAnimateRef: (node: HTMLElement | null) => void;
  projectsLength: number;
  sidebarProjects: readonly SidebarProjectSnapshot[];
  threadsByProjectKey: Map<string, SidebarThreadSummary[]>;
  activeProjectKey: string | null;
  navigateToThread: (threadRef: ScopedThreadRef) => void;
  handleLocateProject: (projectKey: string, expandAllThreads?: boolean) => void;
  activeOnlyFilter: boolean;
  activeOnlyEmpty: boolean;
  isMobile: boolean;
}

export const SidebarProjectsContent = memo(function SidebarProjectsContent(
  props: SidebarProjectsContentProps,
) {
  const uiText = useUiText();
  const gt = useGT();
  const env = useContext(SidebarEnvironmentDisplayContext);
  const { byProject } = props;
  const workspaceSpaces = useWorkspaceSpaces();
  const chatSpaceActive = isChatSpaceActive(workspaceSpaces);
  const {
    openArchivedHistory,
    workbenchInbox,
    attachInteraction,
    showArm64IntelBuildWarning,
    arm64IntelBuildWarningDescription,
    desktopUpdateButtonAction,
    desktopUpdateButtonDisabled,
    desktopUpdateActionPending,
    handleDesktopUpdateButtonClick,
    projectSortOrder,
    threadSortOrder,
    updateSettings,
    openAddProject,
    isManualProjectSorting,
    projectDnDSensors,
    projectCollisionDetection,
    handleProjectDragStart,
    handleProjectDragEnd,
    handleProjectDragCancel,
    handleNewThread,
    archiveThread,
    deleteThread,
    markThreadUnread,
    sortedProjects,
    projectSections,
    categorySections,
    emptyCategories,
    categorySuggestions,
    sidebarGrouping,
    onSidebarGroupingChange,
    expandedThreadListsByProject,
    routeThreadKey,
    openPullRequestsInRightPanel,
    newThreadShortcutLabel,
    threadJumpLabelByKey,
    attachThreadListAutoAnimateRef,
    expandThreadListForProject,
    collapseThreadListForProject,
    dragInProgressRef,
    suppressProjectClickAfterDragRef,
    suppressProjectClickForContextMenuRef,
    attachProjectListAutoAnimateRef,
    projectsLength,
    sidebarProjects,
    threadsByProjectKey,
    activeProjectKey,
    navigateToThread,
    handleLocateProject,
    activeOnlyFilter,
    activeOnlyEmpty,
    isMobile,
  } = props;
  const projectsByMachine = groupByMachine(sortedProjects);
  const customT = useCustomText();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const setProjectExpanded = useUiStateStore((state) => state.setProjectExpanded);
  const [introSeen, setIntroSeen] = useLocalStorage(
    "t3code:sidebar-category-intro-seen:v1",
    false,
    Schema.Boolean,
  );
  const handleProjectSortOrderChange = (sortOrder: SidebarProjectSortOrder) => {
    void updateSettings({ sidebarProjectSortOrder: sortOrder });
  };
  const handleThreadSortOrderChange = (sortOrder: SidebarThreadSortOrder) => {
    void updateSettings({ sidebarThreadSortOrder: sortOrder });
  };
  const renderProjectItem = (project: SidebarProjectSnapshot, dragDisabled: boolean) => (
    <SortableProjectItem
      key={project.projectKey}
      projectId={project.projectKey}
      disabled={dragDisabled || !isManualProjectSorting}
    >
      {(dragHandleProps) => (
        <SidebarProjectItem
          project={project}
          isThreadListExpanded={expandedThreadListsByProject.has(project.projectKey)}
          activeRouteThreadKey={
            project.providerThreadKeys?.has(routeThreadKey ?? "") ? routeThreadKey : null
          }
          openPullRequestsInRightPanel={openPullRequestsInRightPanel}
          newThreadShortcutLabel={newThreadShortcutLabel}
          handleNewThread={handleNewThread}
          archiveThread={archiveThread}
          deleteThread={deleteThread}
          markThreadUnread={markThreadUnread}
          threadJumpLabelByKey={threadJumpLabelByKey}
          attachThreadListAutoAnimateRef={attachThreadListAutoAnimateRef}
          expandThreadListForProject={expandThreadListForProject}
          collapseThreadListForProject={collapseThreadListForProject}
          dragInProgressRef={dragInProgressRef}
          suppressProjectClickAfterDragRef={suppressProjectClickAfterDragRef}
          suppressProjectClickForContextMenuRef={suppressProjectClickForContextMenuRef}
          isManualProjectSorting={isManualProjectSorting}
          dragHandleProps={!dragDisabled && isManualProjectSorting ? dragHandleProps : null}
        />
      )}
    </SortableProjectItem>
  );
  const handleChatSpaceNewThread = () => {
    const preferredProject =
      sidebarProjects.find((project) => project.projectKey === activeProjectKey) ??
      sidebarProjects[0];
    const targetRef = preferredProject?.memberProjectRefs[0];
    if (targetRef) {
      void handleNewThread(targetRef);
      return;
    }
    openCommandPalette({ open: "new-thread-in" });
  };
  return (
    <SidebarContent
      ref={attachInteraction}
      fixedHeader={
        <SidebarGroup className="z-[1]">
          <WorkspaceSpaceSegmentedBar />
          <SidebarPersonalDeck />
        </SidebarGroup>
      }
    >
      {chatSpaceActive ? (
        <SidebarGroup className="flex-1">
          <WorkspaceChatSpaceView
            activeThreadKey={routeThreadKey}
            onNewChat={handleChatSpaceNewThread}
          />
        </SidebarGroup>
      ) : (
        <>
          <SidebarGroup>
            <div
              className="mx-1 grid grid-cols-2 rounded-lg bg-sidebar-row-hover p-0.5"
              data-sidebar-views=""
            >
              {[false, true].map((projects) => (
                <button
                  type="button"
                  key={String(projects)}
                  aria-pressed={projects === byProject}
                  className="min-h-8 min-w-0 cursor-pointer truncate rounded-md px-2 text-stardust-body text-sidebar-muted-foreground outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring aria-pressed:bg-background aria-pressed:font-medium aria-pressed:shadow-xs aria-pressed:text-sidebar-foreground"
                  onClick={() => {
                    if (projects === byProject) return;
                    if (projects) onSidebarGroupingChange("project");
                    void updateSettings({ boringSidebarEnabled: projects });
                  }}
                >
                  {projects ? gt("By project") : gt("By status")}
                </button>
              ))}
            </div>
            {props.drafts}
            {byProject ? (
              workbenchInbox
            ) : (
              <StatusActions {...props}>{workbenchInbox}</StatusActions>
            )}
            {byProject ? categorySuggestions : null}
          </SidebarGroup>
          {showArm64IntelBuildWarning && arm64IntelBuildWarningDescription ? (
            <SidebarGroup>
              <Alert variant="warning">
                <TriangleAlertIcon />
                <AlertTitle>{uiText("Intel build on Apple Silicon")}</AlertTitle>
                <AlertDescription>{arm64IntelBuildWarningDescription}</AlertDescription>
                {desktopUpdateButtonAction !== "none" ? (
                  <AlertAction>
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={desktopUpdateButtonDisabled || desktopUpdateActionPending}
                      onClick={handleDesktopUpdateButtonClick}
                    >
                      {desktopUpdateButtonAction === "download"
                        ? uiText("Download ARM build")
                        : uiText("Install ARM build")}
                    </Button>
                  </AlertAction>
                ) : null}
              </Alert>
            </SidebarGroup>
          ) : null}
          <LocalSecondaryStatus />
          {byProject || activeOnlyFilter ? (
            <SidebarGroup>
              <div className="group/cap mb-1 flex flex-wrap items-center justify-between px-1">
                {byProject && sidebarGrouping !== "project" ? (
                  <span
                    className="text-2xs font-medium tracking-wider text-sidebar-muted-foreground"
                    data-sidebar-cap=""
                  >
                    {sidebarGrouping === "category"
                      ? uiText("Categories")
                      : uiText("Models / projects")}
                  </span>
                ) : null}
                <div className="ms-auto flex flex-wrap items-center justify-end gap-1">
                  {" "}
                  <SharedTooltipTrigger
                    side="bottom"
                    label={
                      activeOnlyFilter
                        ? uiText("Showing active or pending threads only")
                        : uiText("Show only active or pending threads")
                    }
                    render={
                      <Button
                        size="icon-sm"
                        variant={activeOnlyFilter ? "secondary" : "ghost-muted"}
                        aria-pressed={activeOnlyFilter}
                        aria-label={
                          activeOnlyFilter
                            ? uiText("Showing active or pending threads only")
                            : uiText("Show only active or pending threads")
                        }
                        data-testid="sidebar-active-filter-toggle"
                        onClick={() => setActiveOnlyFilter(!activeOnlyFilter)}
                      />
                    }
                  >
                    <ListFilterIcon />
                  </SharedTooltipTrigger>
                  {byProject ? (
                    <>
                      {sortedProjects.length > 0 ? (
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <Button
                                size="icon-sm"
                                variant="ghost-muted"
                                aria-label={uiText("Collapse all")}
                                data-testid="sidebar-collapse-all-trigger"
                                onClick={() =>
                                  setProjectExpanded(
                                    sortedProjects.flatMap((project) => [
                                      project.projectKey,
                                      ...projectExpansionPreferenceKeys(project),
                                    ]),
                                    false,
                                  )
                                }
                              />
                            }
                          >
                            <ChevronsDownUpIcon className="size-3.5" />
                          </TooltipTrigger>
                          <TooltipPopup side="right">{uiText("Collapse all")}</TooltipPopup>
                        </Tooltip>
                      ) : null}
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <Button
                              size="icon-sm"
                              variant="ghost-muted"
                              aria-label={customT("Archived threads")}
                              data-testid="sidebar-archived-trigger"
                              onClick={openArchivedHistory}
                            />
                          }
                        >
                          <ArchiveIcon className="size-3.5" />
                        </TooltipTrigger>
                        <TooltipPopup side="right">{customT("Archived threads")}</TooltipPopup>
                      </Tooltip>
                      <ProjectSortMenu
                        grouping={sidebarGrouping}
                        onGroupingChange={onSidebarGroupingChange}
                        projectSortOrder={projectSortOrder}
                        threadSortOrder={threadSortOrder}
                        onProjectSortOrderChange={handleProjectSortOrderChange}
                        onThreadSortOrderChange={handleThreadSortOrderChange}
                      />
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <Button
                              size="icon-sm"
                              variant="ghost-muted"
                              aria-label={uiText("Add project")}
                              data-testid="sidebar-add-project-trigger"
                              onClick={openAddProject}
                            />
                          }
                        >
                          <FolderPlusIcon className="size-3.5" />
                        </TooltipTrigger>
                        <TooltipPopup side="right">{uiText("Add project")}</TooltipPopup>
                      </Tooltip>
                    </>
                  ) : null}
                </div>
              </div>
              {byProject ? (
                <SidebarProjectTools
                  openArchivedHistory={openArchivedHistory}
                  stickyProjects={
                    <StickyProjectsTrigger
                      sidebarProjects={sidebarProjects}
                      threadsByProjectKey={threadsByProjectKey}
                      activeProjectKey={activeProjectKey}
                      onSelectThread={navigateToThread}
                      onLocateProject={handleLocateProject}
                      isMobile={isMobile}
                    />
                  }
                />
              ) : null}
              {activeOnlyEmpty ? (
                <div className="flex flex-col items-center gap-2 px-2 py-6 text-center text-xs text-muted-foreground/70">
                  <span>{customT("No active or pending threads right now")}</span>
                  <button
                    type="button"
                    onClick={() => setActiveOnlyFilter(false)}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-sidebar-border px-2.5 py-1 text-2xs font-medium text-sidebar-muted-foreground transition-colors hover:bg-sidebar-row-hover hover:text-sidebar-foreground"
                  >
                    {customT("Show all threads")}
                  </button>
                </div>
              ) : byProject ? (
                <DndContext
                  sensors={projectDnDSensors}
                  collisionDetection={projectCollisionDetection}
                  modifiers={[restrictToVerticalAxis, restrictToFirstScrollableAncestor]}
                  onDragStart={handleProjectDragStart}
                  onDragEnd={handleProjectDragEnd}
                  onDragCancel={handleProjectDragCancel}
                >
                  {categorySections ? (
                    <div ref={observeSidebarList}>
                      {categorySections.map((section) => (
                        <ProjectListSection
                          key={section.group}
                          label={
                            section.projects.length === 1 &&
                            section.projects[0]!.displayName === section.group
                              ? ""
                              : section.group
                          }
                          projects={section.projects}
                        >
                          <SidebarMenu ref={observeSidebarList}>
                            {section.projects.map((project) => renderProjectItem(project, true))}
                          </SidebarMenu>
                        </ProjectListSection>
                      ))}
                      {emptyCategories.length ? (
                        <ul
                          className="space-y-1 px-2 py-1 text-xs text-sidebar-muted-foreground/75"
                          aria-label={uiText("Empty categories")}
                        >
                          {emptyCategories.map((category) => (
                            <li key={category.id} className="flex min-h-6 items-center gap-2">
                              <span
                                aria-hidden
                                className="size-2 shrink-0 rounded-sm bg-current/30"
                              />
                              <span className="truncate">{category.label}</span>
                            </li>
                          ))}
                        </ul>
                      ) : null}
                      {emptyCategories.length > 0 && !introSeen ? (
                        <aside className="m-2 space-y-2 rounded-xl border bg-card p-3 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <b>{uiText("Categories grow with you")}</b>
                            <button
                              type="button"
                              onClick={() => setIntroSeen(true)}
                              className="text-muted-foreground"
                            >
                              {uiText("Dismiss")}
                            </button>
                          </div>
                          <p className="text-muted-foreground">
                            {uiText(
                              "New threads are filed by title. Right-click a thread to change its category.",
                            )}
                          </p>
                          <Link
                            to="/settings/threads"
                            hash="sidebar-categories"
                            onClick={() => setIntroSeen(true)}
                            className="text-primary"
                          >
                            {uiText("Sidebar categories")}
                          </Link>
                        </aside>
                      ) : null}
                    </div>
                  ) : projectSections ? (
                    [...projectsByMachine].map(([id, projects]) => (
                      <ProjectListSection
                        key={id}
                        machine={id}
                        label={
                          id === primaryEnvironmentId
                            ? uiText("Local machine")
                            : env.environmentLabelById.get(id) || id
                        }
                        projects={projects}
                      >
                        <SidebarMenu ref={attachProjectListAutoAnimateRef}>
                          <SortableContext
                            items={projects.map((project) => project.projectKey)}
                            strategy={verticalListSortingStrategy}
                          >
                            {projects.map((project) => renderProjectItem(project, false))}
                          </SortableContext>
                        </SidebarMenu>
                      </ProjectListSection>
                    ))
                  ) : (
                    (activeOnlyFilter
                      ? [
                          ...new Set(
                            sortedProjects.map(
                              (project) => project.providerLabel ?? uiText("Other"),
                            ),
                          ),
                        ]
                      : [
                          ...new Set([
                            "Codex",
                            "Claude",
                            ...sortedProjects.map(
                              (project) => project.providerLabel ?? uiText("Other"),
                            ),
                          ]),
                        ]
                    ).map((provider) => {
                      const providerProjects = sortedProjects.filter(
                        (project) => project.providerLabel === provider,
                      );
                      if (activeOnlyFilter && providerProjects.length === 0) {
                        return null;
                      }
                      return (
                        <ProviderProjectSection
                          key={provider}
                          provider={provider}
                          projectCount={providerProjects.length}
                          threadKeys={
                            new Set(
                              providerProjects.flatMap((project) => [
                                ...(project.providerThreadKeys ?? []),
                              ]),
                            )
                          }
                        >
                          <SidebarMenu ref={attachProjectListAutoAnimateRef}>
                            <SortableContext
                              items={providerProjects.map((project) => project.projectKey)}
                              strategy={verticalListSortingStrategy}
                            >
                              {providerProjects.map((project) => renderProjectItem(project, false))}
                            </SortableContext>
                          </SidebarMenu>
                        </ProviderProjectSection>
                      );
                    })
                  )}
                </DndContext>
              ) : null}
              {byProject && !activeOnlyEmpty && projectsLength === 0 && !categorySections && (
                <div className="px-2 pt-4 text-center text-secondary-label text-xs">
                  {uiText("No projects yet")}
                </div>
              )}
            </SidebarGroup>
          ) : null}
          <SidebarGroup>
            <SidebarBotsSection environmentId={primaryEnvironmentId} />
          </SidebarGroup>{" "}
        </>
      )}
    </SidebarContent>
  );
});

function StatusActions({
  children,
  handleNewThread,
  archiveThread,
  deleteThread,
  markThreadUnread,
  suppressProjectClickForContextMenuRef,
}: React.PropsWithChildren<
  Pick<
    SidebarProjectsContentProps,
    | "handleNewThread"
    | "archiveThread"
    | "deleteThread"
    | "markThreadUnread"
    | "suppressProjectClickForContextMenuRef"
  >
>) {
  const tree = useContext(SidebarSubtasksContext);
  const actions = useGlimmerProjectActions({
    project: null,
    sidebarThreads: [...tree.byKey.values()],
    projectThreads: [],
    handleNewThread,
    archiveThread,
    deleteThread,
    markThreadUnread,
    suppressProjectClickForContextMenuRef,
  });
  return <StatusActionsContext value={actions}>{children}</StatusActionsContext>;
}
