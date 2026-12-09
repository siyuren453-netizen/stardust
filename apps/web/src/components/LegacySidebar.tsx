import { useAtomValue } from "@effect/atom-react";
import {
  parseScopedThreadKey,
  scopedProjectKey,
  scopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import { presentThreadShell } from "@t3tools/client-runtime/state/shell";
import { getThreadSortTimestamp, sortThreads } from "@t3tools/client-runtime/state/thread-sort";
import {
  isListedThreadLineage,
  type EnvironmentId,
  type ProjectId,
  type ScopedThreadRef,
  type ThreadId,
} from "@t3tools/contracts";
import {
  MAX_SIDEBAR_THREAD_PREVIEW_COUNT,
  MIN_SIDEBAR_THREAD_PREVIEW_COUNT,
  type SidebarProjectSortOrder,
  type SidebarThreadPreviewCount,
  type SidebarThreadSortOrder,
} from "@t3tools/contracts/settings";
import { useNavigate, useParams } from "@tanstack/react-router";
import { ArrowUpDownIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useClientSettings } from "~/hooks/useSettings";
import { useSidebarCategories } from "~/hooks/useSidebarCategories";
import { uiText } from "~/i18n";
import { useUiText } from "~/i18n/useUiText";
import { platformProfile } from "~/lib/PlatformProfile";
import { isCommandPaletteOpen } from "../commandPaletteBus";
import { useComposerDraftStore } from "../composerDraftStore";
import { isDesktopLocalConnectionTarget, isWslConnectionTarget } from "../connection/desktopLocal";
import { collectPersonalActiveThreadKeys } from "../custom/activeThreadStatus";
import { usePersonalPreferences } from "../custom/personalPreferences";
import {
  getSplitWorkbenchSnapshot,
  isSplitWorkbenchChromeVisible,
  openThreadFromSidebar,
} from "../custom/splitWorkbench";
import { useStableCallback } from "../hooks/useStableCallback";
import {
  resolveShortcutCommand,
  threadJumpCommandForIndex,
  threadJumpIndexFromCommand,
  threadTraversalDirectionFromCommand,
} from "../keybindings";
import { useArchivedThreadSnapshots } from "../lib/archivedThreadsState";
import { isTerminalFocused } from "../lib/terminalFocus";
import { getProjectOrderKey, selectProjectGroupingSettings } from "../logicalProject";
import { isModelPickerOpen } from "../modelPickerVisibility";
import { deriveProviderEntriesByEnvironment } from "../providerInstances";
import {
  isProjectFirst,
  mergeSnapshotsByProject,
  partitionProjects,
  type ProjectSections,
  type SidebarGrouping,
  usePinnedProjects,
  useSidebarGrouping,
} from "../sidebarProjectFirst";
import {
  buildSidebarProjectSnapshots,
  resolveSidebarProjectScopeKey,
  type SidebarProjectSnapshot,
} from "../sidebarProjectGrouping";
import { prioritizeUserThreads, providerExpansionKey } from "../sidebarProviderGrouping";
import { buildSubtaskTree, groupSidebarWithSubtasks, subtaskThreadKey } from "../sidebarSubtasks";
import { useThreadPlacementStore } from "../sidebarThreadPlacement";
import { readThreadShell, useProjects, useQuietThreadShells } from "../state/entities";
import { useEnvironments, usePrimaryEnvironmentId } from "../state/environments";
import { environmentPresentations } from "../state/presentation";
import { primaryServerKeybindingsAtom } from "../state/server";
import { useEnvironmentThread } from "../state/threads";
import { selectThreadTerminalUiState, useTerminalUiStateStore } from "../terminalUiStateStore";
import {
  buildThreadRouteParams,
  resolveActiveThreadRouteRef,
  resolveThreadRouteTarget,
} from "../threadRoutes";
import { useThreadSelectionStore } from "../threadSelectionStore";
import type { SidebarThreadSummary } from "../types";
import { legacyProjectCwdPreferenceKey, useUiStateStore } from "../uiStateStore";
import {
  getSidebarThreadIdsToPrewarm,
  orderItemsByPreferredIds,
  resolveAdjacentThreadId,
  shouldClearThreadSelectionOnMouseDown,
  sortProjectsForSidebar,
} from "./LegacySidebar.logic";
import { type ThreadListProviderEntry } from "./shell/ThreadListPresentation";
import { summarizeThreadSubagents } from "./shell/threadSubagentCounts";
import { DirectionAProjectThreadList } from "./sidebar/DirectionAProjectThreadList";
import {
  completeSidebarRouteReveal,
  pendingSidebarRouteReveal,
  scrollSidebarRowNearest,
  type SidebarRouteReveal,
} from "./sidebar/routeReveal";
import { SidebarChromeFooter } from "./sidebar/SidebarChrome";
import { ThreadCategoryPickerDialog } from "./sidebar/ThreadCategoryPicker";
import { Button } from "./ui/button";
import { Menu, MenuGroup, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "./ui/menu";
import {
  NumberField,
  NumberFieldDecrement,
  NumberFieldGroup,
  NumberFieldIncrement,
  NumberFieldInput,
} from "./ui/number-field";
import { SidebarContent, useSidebar } from "./ui/sidebar";
import { Tooltip, TooltipPopup, TooltipTrigger } from "./ui/tooltip";

const SIDEBAR_SORT_LABELS: Record<SidebarProjectSortOrder, string> = {
  get updated_at() {
    return uiText("Last user message");
  },
  get created_at() {
    return uiText("Created at");
  },
  get manual() {
    return uiText("Manual");
  },
};

const SIDEBAR_THREAD_SORT_LABELS: Record<SidebarThreadSortOrder, string> = {
  get updated_at() {
    return uiText("Last user message");
  },
  get created_at() {
    return uiText("Created at");
  },
};

const MORE_PROJECTS_EXPANSION_KEY = "project-first:more";

function isAssistantHubOnlyThread(thread: {
  readonly assistantProfile?: unknown;
  readonly assistantConversationOf?: unknown;
  readonly delegatedFrom?: unknown;
}): boolean {
  return (
    (thread.assistantProfile !== undefined || thread.assistantConversationOf !== undefined) &&
    thread.delegatedFrom == null
  );
}

function SidebarThreadDetailPrewarmer({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  useEnvironmentThread(threadRef.environmentId, threadRef.threadId);
  return null;
}

function clampSidebarThreadPreviewCount(value: number): SidebarThreadPreviewCount {
  return Math.min(
    MAX_SIDEBAR_THREAD_PREVIEW_COUNT,
    Math.max(MIN_SIDEBAR_THREAD_PREVIEW_COUNT, value),
  ) as SidebarThreadPreviewCount;
}

export function ProjectSortMenu({
  grouping,
  onGroupingChange,
  projectSortOrder,
  threadSortOrder,
  threadPreviewCount,
  onProjectSortOrderChange,
  onThreadSortOrderChange,
  onThreadPreviewCountChange,
}: {
  grouping: SidebarGrouping;
  onGroupingChange: (grouping: SidebarGrouping) => void;
  projectSortOrder: SidebarProjectSortOrder;
  threadSortOrder: SidebarThreadSortOrder;
  threadPreviewCount: SidebarThreadPreviewCount;
  onProjectSortOrderChange: (sortOrder: SidebarProjectSortOrder) => void;
  onThreadSortOrderChange: (sortOrder: SidebarThreadSortOrder) => void;
  onThreadPreviewCountChange: (count: SidebarThreadPreviewCount) => void;
}) {
  const uiTextLocal = useUiText();
  const handleThreadPreviewCountChange = (nextValue: number | null) => {
    if (nextValue === null) {
      return;
    }
    const clampedValue = clampSidebarThreadPreviewCount(nextValue);
    if (clampedValue !== threadPreviewCount) {
      onThreadPreviewCountChange(clampedValue);
    }
  };
  return (
    <Menu>
      <Tooltip>
        <TooltipTrigger
          render={
            <MenuTrigger
              render={
                <Button
                  size="icon-sm"
                  variant="ghost-muted"
                  aria-label={uiTextLocal("Sidebar options")}
                />
              }
            />
          }
        >
          <ArrowUpDownIcon className="size-3.5" />
        </TooltipTrigger>
        <TooltipPopup side="right">{uiTextLocal("Sidebar options")}</TooltipPopup>
      </Tooltip>
      <MenuPopup align="end" side="bottom">
        <MenuGroup>
          <div className="px-2 py-1 font-medium text-muted-foreground sm:text-xs">
            {uiTextLocal("Group by")}
          </div>
          <MenuRadioGroup
            value={grouping}
            onValueChange={(value) => onGroupingChange(value as SidebarGrouping)}
          >
            <MenuRadioItem value="category">{uiTextLocal("By category")}</MenuRadioItem>
            <MenuRadioItem value="project">{uiTextLocal("By project")}</MenuRadioItem>
            <MenuRadioItem value="model">{uiTextLocal("By model")}</MenuRadioItem>
          </MenuRadioGroup>
        </MenuGroup>
        <MenuGroup>
          <div className="px-2 pt-2 pb-1 font-medium text-muted-foreground sm:text-xs">
            {uiTextLocal("Sort projects")}
          </div>
          <MenuRadioGroup
            value={projectSortOrder}
            onValueChange={(value) => {
              onProjectSortOrderChange(value as SidebarProjectSortOrder);
            }}
          >
            {(Object.entries(SIDEBAR_SORT_LABELS) as Array<[SidebarProjectSortOrder, string]>).map(
              ([value, label]) => (
                <MenuRadioItem key={value} value={value}>
                  {label}
                </MenuRadioItem>
              ),
            )}
          </MenuRadioGroup>
        </MenuGroup>
        <MenuGroup>
          <div className="px-2 pt-2 pb-1 font-medium text-muted-foreground sm:text-xs">
            {uiTextLocal("Sort threads")}
          </div>
          <MenuRadioGroup
            value={threadSortOrder}
            onValueChange={(value) => {
              onThreadSortOrderChange(value as SidebarThreadSortOrder);
            }}
          >
            {(
              Object.entries(SIDEBAR_THREAD_SORT_LABELS) as Array<[SidebarThreadSortOrder, string]>
            ).map(([value, label]) => (
              <MenuRadioItem key={value} value={value}>
                {label}
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </MenuGroup>
        <MenuGroup>
          <div className="px-2 pt-2 pb-1 font-medium text-muted-foreground sm:text-xs">
            {uiTextLocal("Visible threads")}
          </div>
          <div className="px-2 py-1">
            <NumberField
              aria-label={uiTextLocal("Visible thread count")}
              className="w-28"
              max={MAX_SIDEBAR_THREAD_PREVIEW_COUNT}
              min={MIN_SIDEBAR_THREAD_PREVIEW_COUNT}
              onValueChange={handleThreadPreviewCountChange}
              size="sm"
              step={1}
              value={threadPreviewCount}
            >
              <NumberFieldGroup>
                <NumberFieldDecrement
                  aria-label={uiTextLocal("Decrease visible thread count")}
                  className="[&_svg]:size-3.5"
                />
                <NumberFieldInput
                  aria-label={uiTextLocal("Visible thread count")}
                  inputMode="numeric"
                  onKeyDownCapture={(event) => {
                    event.stopPropagation();
                  }}
                />
                <NumberFieldIncrement
                  aria-label={uiTextLocal("Increase visible thread count")}
                  className="[&_svg]:size-3.5"
                />
              </NumberFieldGroup>
            </NumberField>
          </div>
        </MenuGroup>
      </MenuPopup>
    </Menu>
  );
}

function clearThreadSelectionOnOutsideMouseDown(event: globalThis.MouseEvent) {
  const selection = useThreadSelectionStore.getState();
  if (
    selection.hasSelection() &&
    shouldClearThreadSelectionOnMouseDown(event.target instanceof HTMLElement ? event.target : null)
  ) {
    selection.clearSelection();
  }
}

export default function LegacySidebar(props: { routeReveal: SidebarRouteReveal }) {
  const uiTextLocal = useUiText();
  const projects = useProjects();
  const { settings: categorySettings } = useSidebarCategories();
  const { activeOnlyFilter } = usePersonalPreferences();
  const liveSidebarThreads = useQuietThreadShells();
  const archiveEnvironmentIds = (() => [
    ...new Set(liveSidebarThreads.map((thread) => thread.environmentId)),
  ])();
  const { snapshots: archivedSnapshots } = useArchivedThreadSnapshots(archiveEnvironmentIds, false);
  const sidebarThreads = (() => {
    const all = new Map(
      archivedSnapshots.flatMap(({ environmentId, snapshot }) =>
        snapshot.threads.map((thread) => {
          const shell = presentThreadShell(environmentId, thread);
          return [subtaskThreadKey(shell), shell] as const;
        }),
      ),
    );
    for (const thread of liveSidebarThreads) all.set(subtaskThreadKey(thread), thread);
    return [...all.values()].filter((thread) => !isAssistantHubOnlyThread(thread));
  })();
  const activeThreadKeys = activeOnlyFilter
    ? collectPersonalActiveThreadKeys(sidebarThreads)
    : null;
  const activeFilteredThreads = activeOnlyFilter
    ? sidebarThreads.filter((thread) => activeThreadKeys!.has(subtaskThreadKey(thread)))
    : sidebarThreads;
  const subtaskTree = (() => buildSubtaskTree(sidebarThreads))();
  const projectOrder = useUiStateStore((store) => store.projectOrder);
  const navigate = useNavigate();
  const sidebarThreadSortOrder = useClientSettings((s) => s.sidebarThreadSortOrder);
  const sidebarProjectSortOrder = useClientSettings((s) => s.sidebarProjectSortOrder);
  const projectGroupingSettings = useClientSettings(selectProjectGroupingSettings);
  const { isMobile, setOpenMobile } = useSidebar();
  const routeTarget = useParams({
    strict: false,
    select: (params) => resolveThreadRouteTarget(params),
  });
  const routeDraftThread = useComposerDraftStore((store) =>
    routeTarget?.kind === "draft" ? store.getDraftSession(routeTarget.draftId) : null,
  );
  const routeThreadRef = (() => resolveActiveThreadRouteRef(routeTarget, routeDraftThread))();
  const routeThreadKey = routeThreadRef ? scopedThreadKey(routeThreadRef) : null;
  const routeTerminalOpen = useTerminalUiStateStore((state) =>
    routeThreadRef
      ? selectThreadTerminalUiState(state.terminalUiStateByThreadKey, routeThreadRef).terminalOpen
      : false,
  );
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const clearSelection = useThreadSelectionStore((s) => s.clearSelection);
  const setSelectionAnchor = useThreadSelectionStore((s) => s.setAnchor);
  const platform = platformProfile.platform;
  const { environments } = useEnvironments();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const environmentLabelById = (() =>
    new Map(
      environments.map((environment) => [environment.environmentId, environment.label] as const),
    ))();
  const desktopLocalEnvironmentIds = (() =>
    new Set(
      environments
        .filter((environment) => isDesktopLocalConnectionTarget(environment.entry.target))
        .map((environment) => environment.environmentId),
    ))();
  const wslEnvironmentIds = (() =>
    new Set(
      environments
        .filter((environment) => isWslConnectionTarget(environment.entry.target))
        .map((environment) => environment.environmentId),
    ))();
  const orderedProjects = (() =>
    orderItemsByPreferredIds({
      items: projects,
      preferredIds: projectOrder,
      getId: getProjectOrderKey,
      getPreferenceIds: (project) => [
        getProjectOrderKey(project),
        legacyProjectCwdPreferenceKey(project.workspaceRoot),
      ],
    }))();
  const storedGrouping = useSidebarGrouping();
  const sidebarGrouping =
    categorySettings.preset === "project" && storedGrouping === "category"
      ? "project"
      : storedGrouping;
  const useWorkspaceCollections = sidebarGrouping !== "project";
  const sidebarProjects = (() =>
    buildSidebarProjectSnapshots(
      {
        projects: orderedProjects,
        workspaceCollections: useWorkspaceCollections,
        legacyCategoryRules: categorySettings.legacyRules,
        settings: projectGroupingSettings,
        primaryEnvironmentId,
        resolveEnvironmentLabel: (environmentId) => environmentLabelById.get(environmentId) ?? null,
        isDesktopLocalEnvironment: (environmentId) => desktopLocalEnvironmentIds.has(environmentId),
        isWslEnvironment: (environmentId) => wslEnvironmentIds.has(environmentId),
      },
      uiTextLocal("No project"),
    ))();
  const sidebarProjectByKey = (() =>
    new Map(sidebarProjects.map((project) => [project.projectKey, project] as const)))();
  const projectKeyByScopedRef = (() =>
    new Map(
      sidebarProjects.flatMap((group) =>
        group.memberProjectRefs.map((ref) => [scopedProjectKey(ref), group.projectKey] as const),
      ),
    ))();
  const sidebarThreadByKey = (() =>
    new Map(
      sidebarThreads.map(
        (thread) =>
          [scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)), thread] as const,
      ),
    ))();
  const threadsByProjectKey = (() => {
    const next = new Map<string, SidebarThreadSummary[]>();
    for (const thread of sidebarThreads) {
      if (!isListedThreadLineage(thread.lineage)) continue;
      if (subtaskTree.parentByKey.has(subtaskThreadKey(thread))) continue;
      const refKey = scopedProjectKey(scopeProjectRef(thread.environmentId, thread.projectId));
      const logicalKey = projectKeyByScopedRef.get(refKey) ?? refKey;
      const existing = next.get(logicalKey);
      if (existing) {
        existing.push(thread);
      } else {
        next.set(logicalKey, [thread]);
      }
    }
    for (const [key, list] of next) {
      next.set(key, prioritizeUserThreads(sortThreads(list, sidebarThreadSortOrder)));
    }
    return next;
  })();

  const getCurrentSidebarShortcutContext = () => ({
    terminalFocus: isTerminalFocused(),
    terminalOpen: routeTerminalOpen,
    modelPickerOpen: isModelPickerOpen(),
  });

  const navigateToThread = (threadRef: ScopedThreadRef) => {
    if (useThreadSelectionStore.getState().selectedThreadKeys.size > 0) {
      clearSelection();
    }
    setSelectionAnchor(scopedThreadKey(threadRef));
    if (isMobile) {
      setOpenMobile(false);
    }
    if (!isMobile && isSplitWorkbenchChromeVisible(getSplitWorkbenchSnapshot())) {
      const shell = readThreadShell(threadRef);
      const outcome = openThreadFromSidebar({
        environmentId: threadRef.environmentId,
        threadId: threadRef.threadId,
        ...(shell?.title ? { title: shell.title } : {}),
      });
      if (outcome.handledInPane) {
        return;
      }
      void navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(
          scopeThreadRef(
            outcome.navigateTo.environmentId as EnvironmentId,
            outcome.navigateTo.threadId as ThreadId,
          ),
        ),
      });
      return;
    }
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(threadRef),
    });
  };

  const visibleThreads = (() => subtaskTree.roots)();
  const ungroupedSortedProjects = (() => {
    const sortableProjects = sidebarProjects.map((project) => ({
      ...project,
      id: project.projectKey,
    }));
    const sortableThreads = visibleThreads.map((thread) => {
      const refKey = scopedProjectKey(scopeProjectRef(thread.environmentId, thread.projectId));
      return {
        ...thread,
        projectId: (projectKeyByScopedRef.get(refKey) ?? refKey) as ProjectId,
      };
    });
    return sortProjectsForSidebar(
      sortableProjects,
      sortableThreads,
      sidebarProjectSortOrder,
    ).flatMap((project) => {
      const resolvedProject = sidebarProjectByKey.get(project.id);
      return resolvedProject ? [resolvedProject] : [];
    });
  })();

  const providerConfigs = useAtomValue(environmentPresentations.serverConfigsAtom);
  const providersByEnvironment = useAtomValue(environmentPresentations.providersByEnvironmentAtom);
  const placements = useThreadPlacementStore((state) => state.placements);
  const allProviderSortedProjects = (() =>
    groupSidebarWithSubtasks(ungroupedSortedProjects, sidebarThreads, providerConfigs, placements, {
      legacyRules: categorySettings.legacyRules,
      groupAutomation: useWorkspaceCollections,
    }))();
  const providerSortedProjects = activeOnlyFilter
    ? groupSidebarWithSubtasks(
        ungroupedSortedProjects,
        activeFilteredThreads,
        providerConfigs,
        placements,
        { legacyRules: categorySettings.legacyRules, groupAutomation: useWorkspaceCollections },
      ).filter((project) => (project.providerThreadKeys?.size ?? 0) > 0)
    : allProviderSortedProjects;
  const pinnedProjects = usePinnedProjects();
  const isManualProjectSorting = sidebarProjectSortOrder === "manual";
  const [now, setNow] = useState(() => Date.now());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Refresh time-based project grouping with the browser clock while the sidebar is mounted.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 10 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, []);

  const projectSections: ProjectSections | null = (() => {
    if (sidebarGrouping === "model") return null;
    const merged = mergeSnapshotsByProject(providerSortedProjects);
    const activityByThreadKey = new Map<string, number>();
    for (const thread of sidebarThreads) {
      const timestamp = getThreadSortTimestamp(thread, "updated_at");
      if (Number.isFinite(timestamp)) {
        activityByThreadKey.set(
          scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
          timestamp,
        );
      }
    }
    const lastActivityByKey = new Map(
      merged.map((project) => {
        let latest = 0;
        for (const key of project.providerThreadKeys ?? []) {
          latest = Math.max(latest, activityByThreadKey.get(key) ?? 0);
        }
        return [project.projectKey, latest] as const;
      }),
    );
    return partitionProjects({
      projects: merged,
      pinned: pinnedProjects,
      lastActivityByKey,
      now,
      sortByActivity: !isManualProjectSorting,
    });
  })();

  const sortedProjects: ReadonlyArray<SidebarProjectSnapshot> = projectSections
    ? [...projectSections.pinned, ...projectSections.recent, ...projectSections.more]
    : providerSortedProjects;

  const subagentSummaryByKey = summarizeThreadSubagents(sidebarThreads);
  const derivedProviderEntriesByEnv = deriveProviderEntriesByEnvironment(
    [...providerConfigs].map(
      ([environmentId, config]) =>
        [environmentId, providersByEnvironment.get(environmentId) ?? [], config.settings] as const,
    ),
  );
  const providerEntriesByEnv = (() => {
    const map = new Map<string, Map<string, ThreadListProviderEntry>>();
    for (const [environmentId, entries] of derivedProviderEntriesByEnv) {
      map.set(environmentId, new Map<string, ThreadListProviderEntry>(entries));
    }
    for (const [environmentId, config] of providerConfigs) {
      let envEntries = map.get(environmentId);
      if (!envEntries) {
        envEntries = new Map();
        map.set(environmentId, envEntries);
      }
      for (const [instanceId, instance] of Object.entries(config.settings.providerInstances)) {
        if (!envEntries.has(instanceId) && instance?.driver) {
          envEntries.set(instanceId, {
            driverKind: instance.driver,
            displayName: instance.displayName ?? instanceId,
          });
        }
      }
    }
    return map;
  })();

  const visibleSidebarThreadKeys = (() =>
    sortedProjects.flatMap((project) => {
      const projectThreads = prioritizeUserThreads(
        sortThreads(
          (project.providerThreadKeys
            ? activeFilteredThreads
            : (threadsByProjectKey.get(project.sourceProjectKey ?? project.projectKey) ?? [])
          ).filter(
            (thread) =>
              (activeThreadKeys === null || activeThreadKeys.has(subtaskThreadKey(thread))) &&
              (project.providerThreadKeys?.has(
                scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
              ) ??
                thread.archivedAt === null),
          ),
          sidebarThreadSortOrder,
        ).filter((thread) => !subtaskTree.parentByKey.has(subtaskThreadKey(thread))),
      );
      return projectThreads.map((thread) =>
        scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
      );
    }))();

  const threadJumpCommandByKey = (() => {
    const mapping = new Map<string, NonNullable<ReturnType<typeof threadJumpCommandForIndex>>>();
    for (const [visibleThreadIndex, threadKey] of visibleSidebarThreadKeys.entries()) {
      const jumpCommand = threadJumpCommandForIndex(visibleThreadIndex);
      if (!jumpCommand) {
        return mapping;
      }
      mapping.set(threadKey, jumpCommand);
    }
    return mapping;
  })();
  const threadJumpThreadKeys = (() => [...threadJumpCommandByKey.keys()])();
  const orderedSidebarThreadKeys = visibleSidebarThreadKeys;
  const prewarmedSidebarThreadKeys = (() =>
    getSidebarThreadIdsToPrewarm(visibleSidebarThreadKeys))();
  const prewarmedSidebarThreadRefs = (() =>
    prewarmedSidebarThreadKeys.flatMap((threadKey) => {
      const ref = parseScopedThreadKey(threadKey);
      return ref ? [ref] : [];
    }))();

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Bind global thread-navigation shortcuts to the visible sidebar order.
  useEffect(() => {
    const onWindowKeyDown = (event: globalThis.KeyboardEvent) => {
      const shortcutContext = getCurrentSidebarShortcutContext();
      if (event.defaultPrevented || event.repeat || isCommandPaletteOpen() || isModelPickerOpen()) {
        return;
      }
      const command = resolveShortcutCommand(event, keybindings, {
        platform,
        context: shortcutContext,
      });
      const traversalDirection = threadTraversalDirectionFromCommand(command);
      if (traversalDirection !== null) {
        const targetThreadKey = resolveAdjacentThreadId({
          threadIds: orderedSidebarThreadKeys,
          currentThreadId: routeThreadKey,
          direction: traversalDirection,
        });
        if (!targetThreadKey) return;
        const targetThread = sidebarThreadByKey.get(targetThreadKey);
        if (!targetThread) return;
        event.preventDefault();
        event.stopPropagation();
        navigateToThread(scopeThreadRef(targetThread.environmentId, targetThread.id));
        return;
      }
      const jumpIndex = threadJumpIndexFromCommand(command ?? "");
      if (jumpIndex === null) return;
      const targetThreadKey = threadJumpThreadKeys[jumpIndex];
      if (!targetThreadKey) return;
      const targetThread = sidebarThreadByKey.get(targetThreadKey);
      if (!targetThread) return;
      event.preventDefault();
      event.stopPropagation();
      navigateToThread(scopeThreadRef(targetThread.environmentId, targetThread.id));
    };
    window.addEventListener("keydown", onWindowKeyDown);
    return () => {
      window.removeEventListener("keydown", onWindowKeyDown);
    };
  }, [
    getCurrentSidebarShortcutContext,
    keybindings,
    navigateToThread,
    orderedSidebarThreadKeys,
    platform,
    routeThreadKey,
    sidebarThreadByKey,
    threadJumpThreadKeys,
  ]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Clear sidebar selection when a browser mouse event occurs outside it.
  useEffect(() => {
    window.addEventListener("mousedown", clearThreadSelectionOnOutsideMouseDown);
    return () => window.removeEventListener("mousedown", clearThreadSelectionOnOutsideMouseDown);
  }, []);

  const setProjectExpanded = useUiStateStore((state) => state.setProjectExpanded);
  const requestedScopeKey = useUiStateStore((state) => state.sidebarProjectScopeKeys[0] ?? null);
  const setSidebarProjectScopeKey = useUiStateStore((state) => state.setSidebarProjectScopeKeys);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Reveal requests from search synchronize the sidebar with an external navigation store.
  useEffect(() => {
    if (requestedScopeKey === null) return;
    const resolvedKey = resolveSidebarProjectScopeKey({
      groups: sidebarProjects,
      key: requestedScopeKey,
      settings: projectGroupingSettings,
    });
    const targets = sortedProjects.filter(
      (project) => (project.sourceProjectKey ?? project.projectKey) === resolvedKey,
    );
    if (targets.length > 0) {
      setProjectExpanded(
        [
          ...(projectSections?.more.some((project) => targets.includes(project))
            ? [MORE_PROJECTS_EXPANSION_KEY]
            : []),
          ...targets.flatMap((project) => [
            project.projectKey,
            ...(project.providerLabel && !isProjectFirst(project)
              ? [providerExpansionKey(project.providerLabel)]
              : []),
          ]),
        ],
        true,
      );
      setTimeout(() => {
        scrollSidebarRowNearest(
          document.querySelector(
            `[data-project-item="${globalThis.CSS.escape(targets[0]!.projectKey)}"]`,
          ),
        );
      }, 50);
    }
    setSidebarProjectScopeKey([]);
  }, [
    requestedScopeKey,
    sidebarProjects,
    projectGroupingSettings,
    sortedProjects,
    projectSections,
    setProjectExpanded,
    setSidebarProjectScopeKey,
  ]);

  const routeReveal = props.routeReveal;
  const mountRevealOwed = useRef(true);
  const routeRowRendered =
    routeThreadKey !== null && visibleSidebarThreadKeys.includes(routeThreadKey);
  const revealRouteRow = useStableCallback(() => {
    const pendingKey = pendingSidebarRouteReveal(routeReveal, routeThreadKey);
    if (pendingKey === null && (!mountRevealOwed.current || routeThreadKey === null)) return;
    const activeRow = document.querySelector('[data-sidebar="content"] [data-active="true"]');
    if (!activeRow) return;
    completeSidebarRouteReveal(routeReveal);
    mountRevealOwed.current = false;
    if (routeReveal.overviewKey !== routeThreadKey) scrollSidebarRowNearest(activeRow);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Scroll the route row only after its DOM has mounted.
  useEffect(revealRouteRow, [revealRouteRow, routeThreadKey, routeRowRendered]);

  return (
    <>
      {prewarmedSidebarThreadRefs.map((threadRef) => (
        <SidebarThreadDetailPrewarmer key={scopedThreadKey(threadRef)} threadRef={threadRef} />
      ))}
      <SidebarContent>
        <DirectionAProjectThreadList
          sortedProjects={sortedProjects}
          threadsByProjectKey={threadsByProjectKey}
          routeThreadKey={routeThreadKey}
          subagentSummaryByKey={subagentSummaryByKey}
          providerEntriesByEnv={providerEntriesByEnv}
          archiveEnvironmentIds={archiveEnvironmentIds}
          isMobile={isMobile}
          navigateToThread={navigateToThread}
        />
      </SidebarContent>
      <ThreadCategoryPickerDialog />
      <SidebarChromeFooter />
    </>
  );
}
