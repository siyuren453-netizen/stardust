import { useAtomValue } from "@effect/atom-react";
import {
  parseScopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
  scopedProjectKey,
  scopedThreadKey,
} from "@t3tools/client-runtime/environment";
import { presentThreadShell } from "@t3tools/client-runtime/state/shell";
import { asLaunchingThread } from "@t3tools/client-runtime/state/thread-inbox";
import { getThreadSortTimestamp, sortThreads } from "@t3tools/client-runtime/state/thread-sort";
import {
  type EnvironmentId,
  ProjectId,
  ProviderDriverKind,
  type ScopedThreadRef,
  type ThreadId,
  resolveEnvironmentMachineKind,
} from "@t3tools/contracts";
import { stardustDisplayText } from "@t3tools/shared/stardustDisplayText";
import { useNavigate, useParams } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { updateClientSettings, useClientSettings } from "~/hooks/useSettings";
import { useSidebarCategories } from "~/hooks/useSidebarCategories";
import { useUiText } from "~/i18n/useUiText";
import { openCommandPalette } from "../commandPaletteBus";
import { useComposerDraftStore, usePromotingDraftThreadKeys } from "../composerDraftStore";
import { isDesktopLocalConnectionTarget, isWslConnectionTarget } from "../connection/desktopLocal";
import { collectPersonalActiveThreadKeys } from "../custom/activeThreadStatus";
import { usePersonalPreferences } from "../custom/personalPreferences";
import {
  getSplitWorkbenchSnapshot,
  isSplitWorkbenchChromeVisible,
  openThreadFromSidebar,
} from "../custom/splitWorkbench";
import { useNewThreadHandler } from "../hooks/useHandleNewThread";
import { useStableCallback } from "../hooks/useStableCallback";
import { useThreadActions } from "../hooks/useThreadActions";
import { useArchivedThreadSnapshots } from "../lib/archivedThreadsState";
import { observeSidebarList } from "../lib/sidebarListMotion";
import { getProjectOrderKey, selectProjectGroupingSettings } from "../logicalProject";
import { deriveProviderEntriesByEnvironment } from "../providerInstances";
import {
  sortCategorySections,
  useStableCategoryOrder,
  type CategorySection,
} from "../sidebarCategoryActivity";
import { sidebarPreviewThreads } from "../sidebarInboxPresentation";
import {
  isProjectFirst,
  mergeSnapshotsByProject,
  partitionProjects,
  setSidebarGrouping,
  usePinnedProjects,
  useSidebarGrouping,
  type ProjectSections,
} from "../sidebarProjectFirst";
import {
  buildSidebarProjectSnapshots,
  projectGroupsSpanEnvironments,
  resolveSidebarProjectScopeKeys,
} from "../sidebarProjectGrouping";
import {
  prioritizeUserThreads,
  providerExpansionKey,
  threadProviderLabel,
} from "../sidebarProviderGrouping";
import { buildSubtaskTree, groupSidebarWithSubtasks, subtaskThreadKey } from "../sidebarSubtasks";
import { SidebarSubtasksContext } from "../sidebarSubtasksContext";
import { useThreadPlacementStore } from "../sidebarThreadPlacement";
import { readThreadShell, useProjects, useQuietThreadShells } from "../state/entities";
import { useEnvironments, usePrimaryEnvironmentId } from "../state/environments";
import { environmentPresentations } from "../state/presentation";
import { primaryServerKeybindingsAtom } from "../state/server";
import { useEnvironmentThread } from "../state/threads";
import { CATEGORY_PROJECT_KEY_PREFIX, UNSORTED_CATEGORY_ID } from "../threadCategories";
import {
  buildThreadRouteParams,
  resolveActiveThreadRouteRef,
  resolveThreadRouteTarget,
} from "../threadRoutes";
import { useThreadSelectionStore } from "../threadSelectionStore";
import type { SidebarThreadSummary } from "../types";
import {
  legacyProjectCwdPreferenceKey,
  resolveProjectExpanded,
  useUiStateStore,
} from "../uiStateStore";
import { useWorkbenchInboxStore } from "../workbenchInboxStore";
import {
  getSidebarThreadIdsToPrewarm,
  orderItemsByPreferredIds,
  sortProjectsForSidebar,
} from "./LegacySidebar.logic";
import type { ThreadListProviderEntry } from "./shell/ThreadListPresentation";
import { summarizeThreadSubagents } from "./shell/threadSubagentCounts";
import { SidebarProjectsContent } from "./sidebar/glimmer/GlimmerProjectsContent";
import { buildCategorySections } from "./sidebar/glimmer/GlimmerProjectSections";
import { ProjectSortMenu } from "./sidebar/glimmer/GlimmerProjectSortMenu";
import {
  RevealActiveRowContext,
  SidebarCompactRowContext,
  SidebarEnvironmentDisplayContext,
  ThreadProjectNameContext,
  ThreadProviderEntriesContext,
  ThreadProviderLabelContext,
  ThreadSubagentSummaryContext,
  type SidebarEnvironmentDisplay,
} from "./sidebar/glimmer/sidebarContexts";
import {
  groupByMachine,
  isAssistantHubOnlyThread,
  projectExpansionPreferenceKeys,
} from "./sidebar/glimmer/sidebarHelpers";
import { useGlimmerDesktopUpdateBanner } from "./sidebar/glimmer/useGlimmerDesktopUpdateBanner";
import { useGlimmerProjectDrag } from "./sidebar/glimmer/useGlimmerProjectDrag";
import { useGlimmerSidebarShortcuts } from "./sidebar/glimmer/useGlimmerSidebarShortcuts";
import {
  completeSidebarRouteReveal,
  markSidebarOverviewNavigation,
  pendingSidebarRouteReveal,
  scrollSidebarRowNearest,
  useActiveRowReveal,
  type SidebarRouteReveal,
} from "./sidebar/routeReveal";
import { SidebarChromeFooter } from "./sidebar/SidebarChrome";
import { SidebarFolderDrop } from "./sidebar/SidebarFolderDrop";
import { SidebarArchiveMenuItem } from "./sidebar/SidebarProjectTools";
import { StickyProjectsTrigger } from "./sidebar/StickyProjectsPanel";
import { ThreadCategoryPickerDialog } from "./sidebar/ThreadCategoryPicker";
import { ThreadCategorySuggestions } from "./sidebar/ThreadCategorySuggestions";
import { ThreadMoveProvider } from "./sidebar/ThreadMoveProvider";
import { WorkbenchInbox } from "./sidebar/WorkbenchInbox";
import { SidebarDraftBlock, useSidebarDrafts } from "./sidebar/SidebarDraftBlock";
import { useTerminalLabelsByThreadKey } from "../state/terminalSessions";
import { readLocalApi } from "../localApi";
import { discardComposerDraft } from "../lib/discardComposerDraft";
import { useGT } from "gt-react";
import { useSidebar } from "./ui/sidebar";

export { ProjectSortMenu };

function SidebarThreadDetailPrewarmer({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  useEnvironmentThread(threadRef.environmentId, threadRef.threadId);
  return null;
}

export default function LegacySidebar(props: { routeReveal: SidebarRouteReveal }) {
  const uiText = useUiText();
  const projects = useProjects();
  const {
    settings: categorySettings,
    overrides: categoryOverrides,
    categories,
    groups,
  } = useSidebarCategories();
  const { activeOnlyFilter } = usePersonalPreferences();
  const liveSidebarThreads = useQuietThreadShells();
  const promotingDraftThreadKeys = usePromotingDraftThreadKeys();
  const archiveEnvironmentIds = [
    ...new Set(liveSidebarThreads.map((thread) => thread.environmentId)),
  ];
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
    const promotingSet =
      promotingDraftThreadKeys.length > 0 ? new Set(promotingDraftThreadKeys) : null;
    for (const thread of liveSidebarThreads) {
      const key = subtaskThreadKey(thread);
      all.set(key, promotingSet?.has(key) ? asLaunchingThread(thread) : thread);
    }
    return [...all.values()].filter((thread) => !isAssistantHubOnlyThread(thread));
  })();
  const activeThreadKeys = activeOnlyFilter
    ? collectPersonalActiveThreadKeys(sidebarThreads)
    : null;
  const activeFilteredThreads = activeOnlyFilter
    ? sidebarThreads.filter((thread) => activeThreadKeys!.has(subtaskThreadKey(thread)))
    : sidebarThreads;
  const subtaskTree = buildSubtaskTree(sidebarThreads);
  const projectExpandedById = useUiStateStore((store) => store.projectExpandedById);
  const projectOrder = useUiStateStore((store) => store.projectOrder);
  const reorderProjects = useUiStateStore((store) => store.reorderProjects);
  const navigate = useNavigate();
  const sidebarThreadSortOrder = useClientSettings((s) => s.sidebarThreadSortOrder);
  const sidebarProjectSortOrder = useClientSettings((s) => s.sidebarProjectSortOrder);
  const projectGroupingSettings = useClientSettings(selectProjectGroupingSettings);
  const sidebarThreadPreviewCount = useClientSettings((s) => s.sidebarThreadPreviewCount);
  const byProject = useClientSettings((s) => s.boringSidebarEnabled);
  const boringSidebarMultilineRows = useClientSettings((s) => s.boringSidebarMultilineRows);
  const compactRowMode = !boringSidebarMultilineRows;
  const updateSettings = updateClientSettings;
  const handleNewThread = useNewThreadHandler();
  const { archiveThread, deleteThread, markThreadUnread } = useThreadActions();
  const { isMobile, setOpenMobile } = useSidebar();
  const routeTarget = useParams({
    strict: false,
    select: (params) => resolveThreadRouteTarget(params),
  });
  const routeDraftThread = useComposerDraftStore((store) =>
    routeTarget?.kind === "draft" ? store.getDraftSession(routeTarget.draftId) : null,
  );
  const routeThreadRef = resolveActiveThreadRouteRef(routeTarget, routeDraftThread);
  const routeThreadKey = routeThreadRef ? scopedThreadKey(routeThreadRef) : null;
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const openAddProjectCommandPalette = () => openCommandPalette({ open: "add-project" });
  const [expandedThreadListsByProject, setExpandedThreadListsByProject] = useState<
    ReadonlySet<string>
  >(() => new Set());
  const clearSelection = useThreadSelectionStore((s) => s.clearSelection);
  const setSelectionAnchor = useThreadSelectionStore((s) => s.setAnchor);
  const { environments } = useEnvironments();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const environmentLabelById = new Map(
    environments.map((environment) => [environment.environmentId, environment.label] as const),
  );
  const environmentMachineById = new Map(
    environments.map(
      (environment) =>
        [
          environment.environmentId,
          resolveEnvironmentMachineKind(environment.serverConfig ?? null),
        ] as const,
    ),
  );
  const desktopLocalEnvironmentIds = new Set(
    environments
      .filter((environment) => isDesktopLocalConnectionTarget(environment.entry.target))
      .map((environment) => environment.environmentId),
  );
  const wslEnvironmentIds = new Set(
    environments
      .filter((environment) => isWslConnectionTarget(environment.entry.target))
      .map((environment) => environment.environmentId),
  );
  const orderedProjects = orderItemsByPreferredIds({
    items: projects,
    preferredIds: projectOrder,
    getId: getProjectOrderKey,
    getPreferenceIds: (project) => [
      getProjectOrderKey(project),
      legacyProjectCwdPreferenceKey(project.workspaceRoot),
    ],
  });
  const storedGrouping = useSidebarGrouping();
  const sidebarGrouping = !byProject
    ? "project"
    : categorySettings.preset === "project" && storedGrouping === "category"
      ? "project"
      : storedGrouping;
  const useWorkspaceCollections = sidebarGrouping !== "project";
  const machineProjects = useWorkspaceCollections
    ? [orderedProjects]
    : [...groupByMachine(orderedProjects).values()];
  const machineSnapshots = machineProjects.flatMap((machine) =>
    buildSidebarProjectSnapshots(
      {
        projects: machine,
        workspaceCollections: useWorkspaceCollections,
        legacyCategoryRules: categorySettings.legacyRules,
        settings: projectGroupingSettings,
        primaryEnvironmentId,
        resolveEnvironmentLabel: (environmentId) => environmentLabelById.get(environmentId) ?? null,
        isDesktopLocalEnvironment: (environmentId) => desktopLocalEnvironmentIds.has(environmentId),
        isWslEnvironment: (environmentId) => wslEnvironmentIds.has(environmentId),
      },
      uiText("No project"),
    ),
  );
  // A repository can have an identical logical key on several machines.
  const sharedKeys = new Set<string>();
  const seenKeys = new Set<string>();
  for (const project of machineSnapshots) {
    if (seenKeys.has(project.projectKey)) sharedKeys.add(project.projectKey);
    seenKeys.add(project.projectKey);
  }
  const sidebarProjects = machineSnapshots.map((project) =>
    sharedKeys.has(project.projectKey)
      ? {
          ...project,
          projectKey: JSON.stringify(["machine", project.environmentId, project.projectKey]),
        }
      : project,
  );
  const enabledEnvironmentCount = environments.filter(
    (environment) => environment.entry.enabled,
  ).length;
  const sidebarEnvironmentDisplay: SidebarEnvironmentDisplay = {
    hasMultipleEnvironments:
      enabledEnvironmentCount > 1 || projectGroupsSpanEnvironments(sidebarProjects),
    primaryEnvironmentId,
    primaryEnvironmentLabel:
      primaryEnvironmentId !== null
        ? (environmentLabelById.get(primaryEnvironmentId) ?? null)
        : null,
    environmentLabelById,
    environmentMachineById,
  };
  const sidebarProjectByKey = new Map(
    sidebarProjects.map((project) => [project.projectKey, project] as const),
  );
  const projectKeyByScopedRef = new Map(
    sidebarProjects.flatMap((group) =>
      group.memberProjectRefs.map((ref) => [scopedProjectKey(ref), group.projectKey] as const),
    ),
  );
  const sidebarThreadByKey = new Map(
    sidebarThreads.map(
      (thread) =>
        [scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)), thread] as const,
    ),
  );
  // Group threads by logical project key so all threads from grouped projects
  // are displayed together.
  const threadsByProjectKey = (() => {
    const next = new Map<string, SidebarThreadSummary[]>();
    for (const thread of sidebarThreads) {
      const refKey = scopedProjectKey(scopeProjectRef(thread.environmentId, thread.projectId));
      const logicalKey = projectKeyByScopedRef.get(refKey) ?? refKey;
      const existing = next.get(logicalKey);
      if (existing) {
        existing.push(thread);
      } else {
        next.set(logicalKey, [thread]);
      }
    }
    return next;
  })();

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

  const projectDrag = useGlimmerProjectDrag({
    sidebarProjectSortOrder,
    sidebarProjects,
    orderedProjects,
    reorderProjects,
  });

  const desktopUpdateBanner = useGlimmerDesktopUpdateBanner();

  const attachProjectListAutoAnimateRef = observeSidebarList;
  const attachThreadListAutoAnimateRef = observeSidebarList;
  const visibleThreads = subtaskTree.roots;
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
  const openArchivedHistory = () => {
    void navigate({ to: "/settings/archived" });
  };
  // Group labels depend on settings; quota/status probes must not rebuild the archived sidebar.
  const providerConfigs = useAtomValue(environmentPresentations.serverConfigsAtom);
  const providersByEnvironment = useAtomValue(environmentPresentations.providersByEnvironmentAtom);
  const placements = useThreadPlacementStore((state) => state.placements);
  const allProviderSortedProjects = groupSidebarWithSubtasks(
    ungroupedSortedProjects,
    sidebarThreads,
    providerConfigs,
    placements,
    {
      legacyRules: categorySettings.legacyRules,
      groupAutomation: useWorkspaceCollections,
    },
  );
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
  // Project rows only age out by the clock, so a slow tick is enough to move one into "more".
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
    // The same clock the thread rows show ("20天"): the latest user message.
    for (const thread of sidebarThreads) {
      const timestamp = getThreadSortTimestamp(thread, "updated_at");
      if (Number.isFinite(timestamp))
        activityByThreadKey.set(
          scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
          timestamp,
        );
    }
    const lastActivityByKey = new Map(
      merged.map((project) => {
        let latest = 0;
        for (const key of project.providerThreadKeys ?? [])
          latest = Math.max(latest, activityByThreadKey.get(key) ?? 0);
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
  const categoryVisits = useUiStateStore((state) => state.threadLastVisitedAtById);
  const categoryAcknowledged = useWorkbenchInboxStore((state) => state.acknowledgedErrors);
  const unsortedCategorySections: readonly CategorySection[] | null =
    sidebarGrouping === "category" && projectSections
      ? buildCategorySections(
          [...projectSections.pinned, ...projectSections.recent, ...projectSections.more],
          activeFilteredThreads,
          subtaskTree.parentByKey,
          categoryOverrides,
          categorySettings,
          categories,
          groups,
        )
      : null;
  const categoryOrder = useStableCategoryOrder(
    unsortedCategorySections &&
      categorySettings.legacyRules &&
      categorySettings.preset === "general"
      ? sortCategorySections(
          unsortedCategorySections,
          activeFilteredThreads,
          pinnedProjects,
          categoryAcknowledged,
          categoryVisits,
        )
      : null,
  );
  const categorySections = categoryOrder.sections ?? unsortedCategorySections;
  const occupied = new Set(
    categorySections?.flatMap((section) => section.projects.map((project) => project.projectKey)),
  );
  const emptyCategories =
    !activeOnlyFilter &&
    categorySections &&
    !(categorySettings.legacyRules && categorySettings.preset === "general")
      ? categories.filter(
          (category) => !occupied.has(`${CATEGORY_PROJECT_KEY_PREFIX}${category.id}`),
        )
      : [];
  const unsortedKeys = categorySections
    ?.flatMap((section) => section.projects)
    .find(
      (project) => project.projectKey === `${CATEGORY_PROJECT_KEY_PREFIX}${UNSORTED_CATEGORY_ID}`,
    )?.providerThreadKeys;
  const categorySuggestions =
    categorySettings.suggestions && categorySections ? (
      <ThreadCategorySuggestions
        candidates={visibleThreads.flatMap((thread) => {
          const key = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
          return !thread.archivedAt && !thread.deletedAt && unsortedKeys?.has(key)
            ? [{ key, title: thread.title }]
            : [];
        })}
        categories={categories.filter((category) => category.id !== UNSORTED_CATEGORY_ID)}
        modelSelection={categorySettings.suggestionModel}
      />
    ) : null;
  const orderedGroups = categorySections
    ? categorySections.flatMap((section) => section.projects)
    : projectSections
      ? [...projectSections.pinned, ...projectSections.recent, ...projectSections.more]
      : providerSortedProjects;
  const sortedProjects =
    sidebarGrouping === "project"
      ? orderedGroups.toSorted(
          (left, right) =>
            Number(right.environmentId === primaryEnvironmentId) -
              Number(left.environmentId === primaryEnvironmentId) ||
            (environmentLabelById.get(left.environmentId) ?? left.environmentId).localeCompare(
              environmentLabelById.get(right.environmentId) ?? right.environmentId,
            ),
        )
      : orderedGroups;
  const projectDisplayNameByScopedId = (() => {
    const map = new Map<string, string>();
    for (const project of projects) {
      const title = stardustDisplayText(project.title).trim();
      if (title) map.set(`${project.environmentId}:${project.id}`, title);
    }
    for (const snapshot of sidebarProjects) {
      const displayName = stardustDisplayText(snapshot.displayName).trim();
      if (!displayName) continue;
      const distinctTitles = new Set(
        snapshot.memberProjects
          .map((member) => stardustDisplayText(member.title).trim())
          .filter(Boolean),
      );
      for (const member of snapshot.memberProjects) {
        const memberTitle = stardustDisplayText(member.title).trim();
        map.set(
          `${member.environmentId}:${member.id}`,
          distinctTitles.size > 1 && memberTitle ? memberTitle : displayName,
        );
      }
    }
    return map;
  })();
  const gt = useGT();
  const routeDraftId = routeTarget?.kind === "draft" ? routeTarget.draftId : null;
  const terminalLabels = useTerminalLabelsByThreadKey(environments.map((env) => env.environmentId));
  const drafts = useSidebarDrafts(null, routeDraftId, terminalLabels);
  const draftRows =
    drafts.draftIds.length > 0 && !activeOnlyFilter ? (
      <ul>
        <SidebarDraftBlock
          {...drafts}
          routeDraftId={routeDraftId}
          terminalLabels={terminalLabels}
          jumpLabelByDraftId={null}
          projectByKey={new Map(projects.map((p) => [`${p.environmentId}:${p.id}`, p]))}
          projectDisplayNameByKey={projectDisplayNameByScopedId}
          onNavigateToDraft={(draftId) => {
            if (isMobile) setOpenMobile(false);
            void navigate({ to: "/draft/$draftId", params: { draftId } });
          }}
          onDraftContextMenu={async (draftId, position, source) => {
            const choice = await readLocalApi()?.contextMenu.show(
              [{ id: "discard", label: gt("Discard draft"), destructive: true }],
              position,
              source,
            );
            if (choice === "discard") discardComposerDraft(draftId);
          }}
        />
      </ul>
    ) : null;
  const threadProviderLabels = new Map(
    sidebarThreads.map((thread) => {
      const instanceId = thread.modelSelection.instanceId;
      const instance = providerConfigs.get(thread.environmentId)?.settings.providerInstances[
        instanceId
      ];
      const label = threadProviderLabel(providerConfigs, thread);
      return [
        scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
        {
          label: [label, instance?.displayName, thread.modelSelection.model]
            .filter((value, index, values) => value && values.indexOf(value) === index)
            .join(" \u00B7 "),
          driverKind: instance?.driver ?? ProviderDriverKind.make(instanceId),
          displayName: instance?.displayName ?? label,
        },
      ] as const;
    }),
  );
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
  const acknowledgedErrors = useWorkbenchInboxStore((state) => state.acknowledgedErrors);
  const visibleSidebarThreadKeys = !byProject
    ? subtaskTree.roots.map((thread) => subtaskThreadKey(thread))
    : sortedProjects.flatMap((project) => {
        if (
          project.providerLabel &&
          !isProjectFirst(project) &&
          !(
            projectExpandedById[providerExpansionKey(project.providerLabel)] ??
            ["Codex", "Claude"].includes(project.providerLabel)
          )
        )
          return [];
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
        const projectExpanded = project.providerLabel
          ? (projectExpandedById[project.projectKey] ?? false)
          : resolveProjectExpanded(projectExpandedById, projectExpansionPreferenceKeys(project));
        const routeThread = routeThreadKey ? subtaskTree.byKey.get(routeThreadKey) : undefined;
        const activeThreadKey = routeThread
          ? subtaskThreadKey(subtaskTree.rootFor(routeThread))
          : undefined;
        const pinnedCollapsedThread =
          !projectExpanded && activeThreadKey
            ? (projectThreads.find(
                (thread) =>
                  scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)) ===
                  activeThreadKey,
              ) ?? null)
            : null;
        const shouldShowThreadPanel = projectExpanded || pinnedCollapsedThread !== null;
        if (!shouldShowThreadPanel) {
          return [];
        }
        const isThreadListExpanded = expandedThreadListsByProject.has(project.projectKey);
        const hasOverflowingThreads = projectThreads.some(
          (thread, index) =>
            index >= sidebarThreadPreviewCount &&
            scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)) !== activeThreadKey,
        );
        const previewThreads =
          isThreadListExpanded || !hasOverflowingThreads
            ? projectThreads
            : sidebarPreviewThreads(
                projectThreads,
                sidebarThreadPreviewCount,
                acknowledgedErrors,
                activeThreadKey ?? null,
              );
        const renderedThreads = pinnedCollapsedThread ? [pinnedCollapsedThread] : previewThreads;
        return renderedThreads.map((thread) =>
          scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
        );
      });

  const { newThreadShortcutLabel, visibleThreadJumpLabelByKey } = useGlimmerSidebarShortcuts({
    keybindings,
    routeThreadRef,
    routeThreadKey,
    visibleSidebarThreadKeys,
    sidebarThreadByKey,
    navigateToThread,
  });

  const prewarmedSidebarThreadKeys = getSidebarThreadIdsToPrewarm(visibleSidebarThreadKeys);
  const prewarmedSidebarThreadRefs = prewarmedSidebarThreadKeys.flatMap((threadKey) => {
    const ref = parseScopedThreadKey(threadKey);
    return ref ? [ref] : [];
  });

  const expandThreadListForProject = (projectKey: string) => {
    setExpandedThreadListsByProject((current) => {
      if (current.has(projectKey)) return current;
      const next = new Set(current);
      next.add(projectKey);
      return next;
    });
  };
  const collapseThreadListForProject = (projectKey: string) => {
    setExpandedThreadListsByProject((current) => {
      if (!current.has(projectKey)) return current;
      const next = new Set(current);
      next.delete(projectKey);
      return next;
    });
  };
  const setProjectExpanded = useUiStateStore((state) => state.setProjectExpanded);
  const activeProjectKey = (() => {
    if (!routeThreadRef) return null;
    const targetThread = sidebarThreads.find(
      (t) => t.environmentId === routeThreadRef.environmentId && t.id === routeThreadRef.threadId,
    );
    if (!targetThread) return null;
    const project = sidebarProjects.find(
      (p) =>
        p.memberProjectRefs?.some(
          (ref) =>
            ref.environmentId === targetThread.environmentId &&
            ref.projectId === targetThread.projectId,
        ) ||
        (p.environmentId === targetThread.environmentId && p.id === targetThread.projectId),
    );
    return project?.projectKey ?? null;
  })();
  // A project selected from search may need to switch views before its folder can be revealed.
  const requestedScopeKeys = useUiStateStore((state) => state.sidebarProjectScopeKeys);
  const setSidebarProjectScopeKey = useUiStateStore((state) => state.setSidebarProjectScopeKeys);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Reveal requests from search synchronize the sidebar with an external navigation store.
  useEffect(() => {
    if (requestedScopeKeys.length === 0) return;
    if (!byProject || sidebarGrouping !== "project") {
      setSidebarGrouping("project");
      void updateClientSettings({ boringSidebarEnabled: true });
      return;
    }
    const resolvedKeys = new Set(
      resolveSidebarProjectScopeKeys({
        groups: sidebarProjects,
        keys: requestedScopeKeys,
        settings: projectGroupingSettings,
      }),
    );
    const targets = sortedProjects.filter((project) =>
      resolvedKeys.has(project.sourceProjectKey ?? project.projectKey),
    );
    if (targets.length > 0) {
      setProjectExpanded(
        targets.flatMap((project) => [
          project.projectKey,
          ...(project.providerLabel && !isProjectFirst(project)
            ? [providerExpansionKey(project.providerLabel)]
            : []),
        ]),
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
    requestedScopeKeys,
    byProject,
    sidebarGrouping,
    sidebarProjects,
    projectGroupingSettings,
    sortedProjects,
    setProjectExpanded,
    setSidebarProjectScopeKey,
  ]);
  const navigateFromOverview = (threadRef: ScopedThreadRef) => {
    const key = scopedThreadKey(threadRef);
    markSidebarOverviewNavigation(props.routeReveal, key);
    const category = categorySections
      ?.flatMap((section) => section.projects)
      .find((project) => project.providerThreadKeys?.has(key));
    if (category) {
      setProjectExpanded(
        categorySections!
          .flatMap((section) => section.projects)
          .filter((project) => project.projectKey !== category.projectKey)
          .map((project) => project.projectKey),
        false,
      );
      setProjectExpanded([category.projectKey], true);
    }
    navigateToThread(threadRef);
  };
  const routeReveal = props.routeReveal;
  const revealActiveRow = useActiveRowReveal(routeReveal, routeThreadKey);
  const mountRevealOwed = useRef(true);
  const routeRowRendered =
    routeThreadKey !== null && visibleSidebarThreadKeys.includes(routeThreadKey);
  const revealRouteRow = useStableCallback(() => {
    const pendingKey = pendingSidebarRouteReveal(routeReveal, routeThreadKey);
    if (pendingKey === null && (!mountRevealOwed.current || routeThreadKey === null)) return;
    const activeRow = document.querySelector(
      '[data-sidebar="content"] [data-thread-item] [data-active="true"]',
    );
    if (!activeRow) return;
    completeSidebarRouteReveal(routeReveal);
    mountRevealOwed.current = false;
    if (routeReveal.overviewKey !== routeThreadKey) scrollSidebarRowNearest(activeRow);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Scroll the route row only after its DOM has mounted.
  useEffect(revealRouteRow, [revealRouteRow, routeThreadKey, routeRowRendered]);
  const handleLocateProject = (projectKey: string, expandAllThreads = false) => {
    if (!byProject || sidebarGrouping !== "project") {
      setSidebarProjectScopeKey([projectKey]);
      return;
    }
    const targetProject = sortedProjects.find(
      (p) => (p.sourceProjectKey ?? p.projectKey) === projectKey,
    );
    if (targetProject) projectKey = targetProject.projectKey;
    if (targetProject) {
      setProjectExpanded(
        [
          ...projectExpansionPreferenceKeys(targetProject),
          providerExpansionKey(targetProject.providerLabel ?? uiText("Other")),
        ],
        true,
      );
    }
    if (expandAllThreads) {
      setExpandedThreadListsByProject((prev) => {
        const next = new Set(prev);
        next.add(projectKey);
        return next;
      });
    }
    setTimeout(() => {
      const el = document.querySelector(
        `[data-project-item="${globalThis.CSS.escape(projectKey)}"]`,
      );
      scrollSidebarRowNearest(el);
    }, 50);
  };
  return (
    <SidebarFolderDrop>
      <RevealActiveRowContext value={revealActiveRow}>
        {prewarmedSidebarThreadRefs.map((threadRef) => (
          <SidebarThreadDetailPrewarmer key={scopedThreadKey(threadRef)} threadRef={threadRef} />
        ))}
        <SidebarSubtasksContext.Provider value={subtaskTree}>
          <ThreadMoveProvider
            projects={sidebarProjects}
            groups={sortedProjects}
            threads={sidebarThreads}
            revealProject={expandThreadListForProject}
          >
            <SidebarCompactRowContext.Provider value={compactRowMode}>
              <SidebarEnvironmentDisplayContext.Provider value={sidebarEnvironmentDisplay}>
                <ThreadProjectNameContext.Provider value={projectDisplayNameByScopedId}>
                  <ThreadProviderLabelContext.Provider value={threadProviderLabels}>
                    <ThreadProviderEntriesContext.Provider value={providerEntriesByEnv}>
                      <ThreadSubagentSummaryContext.Provider value={subagentSummaryByKey}>
                        <SidebarProjectsContent
                          byProject={byProject}
                          drafts={draftRows}
                          attachInteraction={categoryOrder.attachInteraction}
                          workbenchInbox={
                            <WorkbenchInbox
                              threads={sidebarThreads}
                              projects={allProviderSortedProjects}
                              activeKey={routeThreadKey}
                              navigate={navigateFromOverview}
                              showRecent={!activeOnlyFilter}
                              byProject={byProject}
                              activeThreadKeys={activeThreadKeys}
                              threadJumpLabelByKey={visibleThreadJumpLabelByKey}
                            />
                          }
                          openArchivedHistory={openArchivedHistory}
                          showArm64IntelBuildWarning={
                            desktopUpdateBanner.showArm64IntelBuildWarning
                          }
                          arm64IntelBuildWarningDescription={
                            desktopUpdateBanner.arm64IntelBuildWarningDescription
                          }
                          desktopUpdateButtonAction={desktopUpdateBanner.desktopUpdateButtonAction}
                          desktopUpdateButtonDisabled={
                            desktopUpdateBanner.desktopUpdateButtonDisabled
                          }
                          desktopUpdateActionPending={
                            desktopUpdateBanner.desktopUpdateActionPending
                          }
                          handleDesktopUpdateButtonClick={
                            desktopUpdateBanner.handleDesktopUpdateButtonClick
                          }
                          projectSortOrder={sidebarProjectSortOrder}
                          threadSortOrder={sidebarThreadSortOrder}
                          updateSettings={updateSettings}
                          openAddProject={openAddProjectCommandPalette}
                          isManualProjectSorting={isManualProjectSorting}
                          projectDnDSensors={projectDrag.projectDnDSensors}
                          projectCollisionDetection={projectDrag.projectCollisionDetection}
                          handleProjectDragStart={projectDrag.handleProjectDragStart}
                          handleProjectDragEnd={projectDrag.handleProjectDragEnd}
                          handleProjectDragCancel={projectDrag.handleProjectDragCancel}
                          handleNewThread={handleNewThread}
                          archiveThread={archiveThread}
                          deleteThread={deleteThread}
                          markThreadUnread={markThreadUnread}
                          sortedProjects={sortedProjects}
                          projectSections={projectSections}
                          categorySections={categorySections}
                          emptyCategories={emptyCategories}
                          categorySuggestions={categorySuggestions}
                          sidebarGrouping={sidebarGrouping}
                          onSidebarGroupingChange={(grouping) => {
                            if (grouping === "category" && categorySettings.preset === "project") {
                              void updateClientSettings({
                                sidebarCategories: { ...categorySettings, preset: "general" },
                              });
                            }
                            setSidebarGrouping(grouping);
                          }}
                          expandedThreadListsByProject={expandedThreadListsByProject}
                          routeThreadKey={routeThreadKey}
                          openPullRequestsInRightPanel={routeThreadRef !== null}
                          newThreadShortcutLabel={newThreadShortcutLabel}
                          threadJumpLabelByKey={visibleThreadJumpLabelByKey}
                          attachThreadListAutoAnimateRef={attachThreadListAutoAnimateRef}
                          expandThreadListForProject={expandThreadListForProject}
                          collapseThreadListForProject={collapseThreadListForProject}
                          dragInProgressRef={projectDrag.dragInProgressRef}
                          suppressProjectClickAfterDragRef={
                            projectDrag.suppressProjectClickAfterDragRef
                          }
                          suppressProjectClickForContextMenuRef={
                            projectDrag.suppressProjectClickForContextMenuRef
                          }
                          attachProjectListAutoAnimateRef={attachProjectListAutoAnimateRef}
                          projectsLength={projects.length}
                          sidebarProjects={sidebarProjects}
                          threadsByProjectKey={threadsByProjectKey}
                          activeProjectKey={activeProjectKey}
                          navigateToThread={navigateToThread}
                          handleLocateProject={handleLocateProject}
                          activeOnlyFilter={activeOnlyFilter}
                          activeOnlyEmpty={
                            activeOnlyFilter &&
                            (activeFilteredThreads.length === 0 || sortedProjects.length === 0)
                          }
                          isMobile={isMobile}
                        />
                      </ThreadSubagentSummaryContext.Provider>
                    </ThreadProviderEntriesContext.Provider>
                  </ThreadProviderLabelContext.Provider>
                </ThreadProjectNameContext.Provider>
              </SidebarEnvironmentDisplayContext.Provider>
            </SidebarCompactRowContext.Provider>
          </ThreadMoveProvider>
        </SidebarSubtasksContext.Provider>
        <ThreadCategoryPickerDialog />
        <SidebarChromeFooter
          archiveSlot={
            <SidebarArchiveMenuItem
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
          }
          stickyProjectsSlot={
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
      </RevealActiveRowContext>
    </SidebarFolderDrop>
  );
}
