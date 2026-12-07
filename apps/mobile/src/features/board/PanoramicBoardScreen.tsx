import { useAtom, useAtomValue } from "@effect/atom-react";
import { useIsFocused, useNavigation } from "@react-navigation/native";
import { displayThreadTitle } from "@t3tools/client-runtime/operations";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type ServerConfig,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { Atom } from "effect/reactivity";
import { useGT, useMessages } from "gt-react-native";
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { Keyboard, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppBar } from "../../components/ui/AppBar";
import * as Dialog from "../../components/ui/Dialog";
import { GlimmerHeaderTitle } from "../../components/ui/GlimmerHeaderTitle";
import { useContentBottomInset } from "../../components/ui/useBarInset";
import { environmentCatalog } from "../../connection/catalog";
import { resolveCustomServerConnectionFromPrepared } from "../../custom/customHttp";
import {
  EMPTY_PANORAMIC_BOARD,
  buildPanoramicBoard,
  fetchSwarmBoardsSnapshot,
  formatBoardRelativeTime,
  partitionSwarmBoards,
  type BoardBucket,
  type BoardItem,
  type BoardRange,
  type BoardSubagentStatusRecord,
} from "../../custom/panoramicBoard";
import { fetchMobileSubagentStatuses } from "../../custom/threadSwarm";
import { useAppActive } from "../../lib/appState";
import { useNowMinuteMs } from "../../lib/clock";
import { cn } from "../../lib/cn";
import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";
import { appAtomRegistry } from "../../state/atom-registry";
import { useProjects, useServerConfigs, useThreadShells } from "../../state/entities";
import { useEnvironments } from "../../state/environments";
import { environmentSession, readEnvironmentScope } from "../../state/session";
import { environmentShell, shellCachesReadAtom } from "../../state/shell";
import { threadEnvironment, threadFamilies } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useSwipeableScrollGate } from "../home/thread-swipe-actions";
import { useThreadListActions } from "../home/useThreadListActions";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { useWorkspaceTabs } from "../layout/workspace/WorkspaceTabsContext";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { openSettings } from "../settings/settings-navigation";
import { RainyWindowBackground } from "../threads/RainyWindowBackground";
import { BoardFilterSheet, type BoardFilterSheetHostOption } from "./BoardFilterSheet";
import { BoardSwarmDetailSheet } from "./BoardSwarmDetailSheet";
import type { BoardThreadActionHandlers } from "./BoardTaskCard";
import {
  BOARD_HORIZONTAL_INSET,
  DEFAULT_BOARD_TAB_FILTERS,
  MIN_TOUCH_TARGET_HEIGHT,
  RANGE_OPTIONS,
  SWARM_POLL_INTERVAL_MS,
  TASK_REFRESH_TIMEOUT_MS,
  createMultiHostSubagentController,
  createMultiHostSwarmController,
  createTaskBoardRefreshController,
  describeActiveBoardFilters,
  formatBoardChildSourceLabel,
  formatBoardMetaLine,
  formatBoardSubtaskProgress,
  hasBoardFiltersActive,
  hasTaskShellRefreshSettled,
  resolveBoardBottomPadding,
  resolveBoardChildIndentMetrics,
  resolveBoardItemRunningStartedAt,
  resolveBoardKpiTileColors,
  resolveBoardScreenState,
  resolveBoardSurface,
  resolveThreadRunningStartedAt,
  selectBoardFamilyMountRoots,
  selectBoardKpiTiles,
  selectMultiHostSwarmState,
  selectTaskRefreshEnvironmentIds,
  shouldShowProjectFilterRow,
  splitSearchHighlightSegments,
  type BoardFamilyMountRoot,
  type BoardKpiTile,
  type BoardScreenState,
  panoramicBoardSegmentAtom,
  type BoardSegment,
  type BoardSurface,
  type BoardSwarmHostSnapshot,
  type BoardSwarmHostTarget,
  type BoardTabFilters,
  type MultiHostSubagentController,
  type MultiHostSwarmController,
  type SwarmSnapshotFetchResult,
  type TaskBoardRefreshController,
  type TaskShellObservation,
} from "./boardHelpers";
import { triggerLightSelectionHaptic } from "./boardHaptics";
import { BoardTaskLists } from "./BoardTaskLists";
import { BoardCollaborationList } from "./BoardCollaborationList";
import { useBoardFilterMenus } from "./useBoardFilterMenus";

export {
  BOARD_HORIZONTAL_INSET,
  MIN_TOUCH_TARGET_HEIGHT,
  TASK_REFRESH_TIMEOUT_MS,
  createMultiHostSwarmController,
  createTaskBoardRefreshController,
  describeActiveBoardFilters,
  formatBoardChildSourceLabel,
  formatBoardMetaLine,
  formatBoardSubtaskProgress,
  hasBoardFiltersActive,
  hasTaskShellRefreshSettled,
  resolveBoardBottomPadding,
  resolveBoardChildIndentMetrics,
  resolveBoardItemRunningStartedAt,
  resolveBoardKpiTileColors,
  resolveBoardScreenState,
  resolveBoardSurface,
  resolveThreadRunningStartedAt,
  selectBoardKpiTiles,
  selectTaskRefreshEnvironmentIds,
  shouldShowProjectFilterRow,
  splitSearchHighlightSegments,
  type BoardKpiTile,
  type BoardScreenState,
  type BoardSegment,
  type BoardSurface,
  type BoardSwarmHostTarget,
  type BoardTabFilters,
  type MultiHostSwarmController,
  type SwarmSnapshotFetchResult,
  type TaskBoardRefreshController,
  type TaskShellObservation,
};

function readTaskShellObservation(environmentId: EnvironmentId): TaskShellObservation {
  const shell = appAtomRegistry.get(environmentShell.stateValueAtom(environmentId));
  return {
    status: shell.status,
    generation: shell.generation,
    hasError: Option.isSome(shell.error),
  };
}

function createScreenTaskRefreshController(
  setTaskRefreshing: (refreshing: boolean) => void,
  setNowMs: (nowMs: number) => void,
): TaskBoardRefreshController {
  return createTaskBoardRefreshController({
    readShell: readTaskShellObservation,
    refreshShell: (environmentId) => {
      appAtomRegistry.refresh(environmentShell.stateAtom(environmentId));
    },
    subscribeShell: (environmentId, listener) =>
      appAtomRegistry.subscribe(environmentShell.stateValueAtom(environmentId), (shell) => {
        listener({
          status: shell.status,
          generation: shell.generation,
          hasError: Option.isSome(shell.error),
        });
      }),
    onRefreshingChange: setTaskRefreshing,
    onTimestamp: setNowMs,
  });
}

export function PanoramicBoardScreen() {
  const gt = useGT();
  const m = useMessages();
  const isFocused = useIsFocused();
  const navigation = useNavigation();
  const tabActive = useContext(NativeWorkspaceTabActivityContext)?.active ?? true;
  const appActive = useAppActive();
  const screenVisible = isFocused && tabActive && appActive;
  const minuteNowMs = useNowMinuteMs(screenVisible);
  const insets = useSafeAreaInsets();
  const contentBottomInset = useContentBottomInset();
  const workspace = useWorkspaceTabs();
  const selectDetail = useSelectWorkspaceDetail();
  const { width: windowWidth } = useWindowDimensions();
  const { themeId, themeAppearance, themeVariables } = useAppearancePreferences();
  const { isReady: catalogReady, environments, presentationById } = useEnvironments();
  const cachesRead = useAtomValue(shellCachesReadAtom);
  const serverConfigs: ReadonlyMap<EnvironmentId, ServerConfig> = useServerConfigs();
  const retryEnvironment = useAtomCommand(environmentCatalog.retryNow, "environment retry");
  const interruptTurn = useAtomCommand(threadEnvironment.interruptTurn, "board thread interrupt");
  const threads = useThreadShells();
  const projects = useProjects();
  const {
    archiveThread,
    confirmDeleteThread,
    settleThread,
    unsettleThread,
    pinThread,
    unpinThread,
    snoozeThread,
    unsnoozeThread,
    renameThread,
  } = useThreadListActions();

  const { swipeEnabled, scrollGateHandlers } = useSwipeableScrollGate();

  const [segment, setSegment] = useAtom(panoramicBoardSegmentAtom);
  const [overviewFilters, setOverviewFilters] =
    useState<BoardTabFilters>(DEFAULT_BOARD_TAB_FILTERS);
  const [treesFilters, setTreesFilters] = useState<BoardTabFilters>(DEFAULT_BOARD_TAB_FILTERS);
  const [collabHostId, setCollabHostId] = useState<string | null>(null);
  const [collabQuery, setCollabQuery] = useState("");
  const [filterSheetOpen, setFilterSheetOpen] = useState(false);
  const [selectedSwarmKey, setSelectedSwarmKey] = useState<string | null>(null);
  const [expandedErrorKeys, setExpandedErrorKeys] = useState<readonly string[]>([]);
  const [expandedTreeKeys, setExpandedTreeKeys] = useState<readonly string[]>([]);
  const [historyExpanded, setHistoryExpanded] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [taskRefreshing, setTaskRefreshing] = useState(false);

  const effectiveNowMs = Math.max(nowMs, minuteNowMs);

  const isRainyWindow = themeId === "rainy-window";
  const surface = useMemo(
    () => resolveBoardSurface(themeAppearance, isRainyWindow, themeVariables),
    [isRainyWindow, themeAppearance, themeVariables],
  );

  const hostOptions = useMemo<readonly BoardFilterSheetHostOption[]>(
    () =>
      environments.map((env) => ({
        environmentId: String(env.environmentId),
        label: env.label,
        online: env.connection.phase === "connected",
      })),
    [environments],
  );

  const environmentLabelById = useMemo(() => {
    const map = new Map<string, string>();
    for (const env of environments) {
      map.set(String(env.environmentId), env.label);
    }
    return map;
  }, [environments]);

  const onlineEnvironmentIds = useMemo(() => {
    const set = new Set<string>();
    for (const env of environments) {
      if (env.connection.phase === "connected") {
        set.add(String(env.environmentId));
      }
    }
    return set;
  }, [environments]);

  const anySynchronizingAtom = useMemo(
    () =>
      Atom.make((get) =>
        environments.some((env) => {
          if (!env.entry.enabled) return false;
          return get(environmentShell.stateValueAtom(env.environmentId)).status === "synchronizing";
        }),
      ),
    [environments],
  );
  const anySynchronizing = useAtomValue(anySynchronizingAtom);

  const onlineSwarmTargetsAtom = useMemo(
    () =>
      Atom.make((get) => {
        const targets: BoardSwarmHostTarget[] = [];
        for (const [environmentId, env] of presentationById) {
          if (!env.entry.enabled || env.connection.phase !== "connected") continue;
          const prepared = Option.getOrNull(
            get(environmentSession.preparedConnectionValueAtom(environmentId)),
          );
          const connection = resolveCustomServerConnectionFromPrepared(prepared);
          if (connection === null) continue;
          targets.push({
            environmentId: String(environmentId),
            environmentLabel: env.entry.target.label,
            connection,
            connectionKey: `${environmentId}:${connection.httpBaseUrl}`,
          });
        }
        return targets;
      }),
    [presentationById],
  );
  const knownEnvironmentIds = useMemo(
    () => new Set(environments.map((env) => String(env.environmentId))),
    [environments],
  );

  const onlineSwarmTargets = useAtomValue(onlineSwarmTargetsAtom);
  const [swarmSnapshots, setSwarmSnapshots] = useState<ReadonlyMap<string, BoardSwarmHostSnapshot>>(
    () => new Map(),
  );
  const [subagentStatuses, setSubagentStatuses] = useState<readonly BoardSubagentStatusRecord[]>(
    () => [],
  );

  const taskRefreshControllerRef = useRef<TaskBoardRefreshController | null>(null);
  const [swarmController] = useState(() =>
    createMultiHostSwarmController({
      fetchSnapshot: fetchSwarmBoardsSnapshot,
      onChange: setSwarmSnapshots,
    }),
  );
  const [subagentController] = useState<MultiHostSubagentController>(() =>
    createMultiHostSubagentController({
      fetchSubagents: fetchMobileSubagentStatuses,
      onChange: setSubagentStatuses,
    }),
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- stops requests when Activity hides the tab while preserving its last snapshots
  useEffect(() => {
    return () => {
      taskRefreshControllerRef.current?.dispose();
      taskRefreshControllerRef.current = null;
      swarmController.pause();
      subagentController.pause();
    };
  }, [subagentController, swarmController]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches completed/idle subagent statuses omitted by the shell stream only while overview/trees tab is active
  useEffect(() => {
    if (!screenVisible || segment === "collaboration") {
      subagentController.load({
        targets: onlineSwarmTargets,
        knownEnvironmentIds,
        mode: "paused",
      });
      return;
    }
    subagentController.load({
      targets: onlineSwarmTargets,
      knownEnvironmentIds,
      mode: "initial",
    });
  }, [knownEnvironmentIds, onlineSwarmTargets, screenVisible, segment, subagentController]);

  const lastSubagentRefreshThreadsRef = useRef(threads);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refreshes subagent records when shell threads change so freshly finished subagents omitted by omitIdleSubagents stay visible
  useEffect(() => {
    if (lastSubagentRefreshThreadsRef.current === threads) return;
    lastSubagentRefreshThreadsRef.current = threads;
    if (!screenVisible || segment === "collaboration" || onlineSwarmTargets.length === 0) return;
    subagentController.load({
      targets: onlineSwarmTargets,
      knownEnvironmentIds,
      mode: "refresh",
    });
  }, [
    knownEnvironmentIds,
    onlineSwarmTargets,
    screenVisible,
    segment,
    subagentController,
    threads,
  ]);

  const familyMountRoots = useMemo(
    () =>
      !screenVisible || segment === "collaboration"
        ? []
        : selectBoardFamilyMountRoots({
            threads,
            subagentStatuses,
            expandedThreadKeys: expandedTreeKeys,
          }),
    [expandedTreeKeys, screenVisible, segment, subagentStatuses, threads],
  );
  const familyMountRootsKey = useMemo(() => JSON.stringify(familyMountRoots), [familyMountRoots]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mounts thread families for active delegation roots so omitted idle subagents hydrate full shells while this screen is visible
  useEffect(() => {
    if (!screenVisible || segment === "collaboration") return;
    const roots = JSON.parse(familyMountRootsKey) as readonly BoardFamilyMountRoot[];
    if (roots.length === 0) return;
    const releases = roots.map((ref) =>
      threadFamilies.mount(appAtomRegistry, ref.environmentId, ref.threadId),
    );
    return () => {
      for (const release of releases) release();
    };
  }, [familyMountRootsKey, screenVisible, segment]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reconciles connected hosts and schedules collaboration snapshot requests only while collaboration tab is active
  useEffect(() => {
    if (!screenVisible || segment !== "collaboration") {
      swarmController.load({ targets: onlineSwarmTargets, mode: "paused" });
      return;
    }

    swarmController.load({
      targets: onlineSwarmTargets,
      mode: "resume",
    });
    if (onlineSwarmTargets.length > 0) {
      const timer = setInterval(() => {
        swarmController.load({
          targets: onlineSwarmTargets,
          mode: "poll",
        });
      }, SWARM_POLL_INTERVAL_MS);
      return () => clearInterval(timer);
    }
  }, [onlineSwarmTargets, screenVisible, segment, swarmController]);

  const providersByEnvironment = useMemo(
    () =>
      new Map([...serverConfigs].map(([id, config]) => [id as string, config.providers] as const)),
    [serverConfigs],
  );
  const overviewBoard = useMemo(
    () =>
      segment !== "overview"
        ? EMPTY_PANORAMIC_BOARD
        : buildPanoramicBoard({
            threads,
            projects,
            subagentStatuses,
            providersByEnvironment,
            range: overviewFilters.range,
            bucket: overviewFilters.bucket,
            environmentId: overviewFilters.environmentId,
            environmentLabels: environmentLabelById,
            projectKey: overviewFilters.projectKey,
            query: overviewFilters.query,
            now: effectiveNowMs,
          }),
    [
      effectiveNowMs,
      environmentLabelById,
      overviewFilters,
      projects,
      providersByEnvironment,
      segment,
      subagentStatuses,
      threads,
    ],
  );

  const treesBoard = useMemo(
    () =>
      segment !== "trees"
        ? EMPTY_PANORAMIC_BOARD
        : buildPanoramicBoard({
            threads,
            projects,
            subagentStatuses,
            providersByEnvironment,
            range: treesFilters.range,
            bucket: treesFilters.bucket,
            environmentId: treesFilters.environmentId,
            environmentLabels: environmentLabelById,
            projectKey: treesFilters.projectKey,
            query: treesFilters.query,
            now: effectiveNowMs,
          }),
    [
      effectiveNowMs,
      environmentLabelById,
      projects,
      providersByEnvironment,
      segment,
      subagentStatuses,
      threads,
      treesFilters,
    ],
  );

  const {
    boards: allSwarmBoards,
    failedHosts,
    refreshing: swarmRefreshing,
  } = useMemo(
    () => selectMultiHostSwarmState(onlineSwarmTargets, swarmSnapshots),
    [onlineSwarmTargets, swarmSnapshots],
  );
  const visibleFailedHosts = failedHosts.filter(
    (host) => collabHostId === null || host.environmentId === collabHostId,
  );

  const filteredSwarmBoards = useMemo(() => {
    const q = collabQuery.trim().toLocaleLowerCase();
    return allSwarmBoards.filter((board) => {
      if (collabHostId !== null && board.environmentId !== collabHostId) return false;
      if (q.length === 0) return true;
      return (
        board.title.toLocaleLowerCase().includes(q) ||
        (board.goalTitle ?? "").toLocaleLowerCase().includes(q) ||
        (board.goalLine ?? "").toLocaleLowerCase().includes(q) ||
        (board.environmentLabel ?? "").toLocaleLowerCase().includes(q) ||
        board.members.some((m) => m.name.toLocaleLowerCase().includes(q)) ||
        (board.latestMessage?.text ?? "").toLocaleLowerCase().includes(q)
      );
    });
  }, [allSwarmBoards, collabHostId, collabQuery]);

  const { active: allActiveSwarms } = useMemo(
    () => partitionSwarmBoards(allSwarmBoards),
    [allSwarmBoards],
  );
  const { active: activeSwarms, completed: completedSwarms } = useMemo(
    () => partitionSwarmBoards(filteredSwarmBoards),
    [filteredSwarmBoards],
  );

  const selectedSwarm = useMemo(() => {
    if (!selectedSwarmKey) return null;
    return (
      allSwarmBoards.find(
        (board) => `${board.environmentId ?? ""}:${board.swarmId}` === selectedSwarmKey,
      ) ?? null
    );
  }, [allSwarmBoards, selectedSwarmKey]);
  if (selectedSwarmKey !== null && selectedSwarm === null) {
    setSelectedSwarmKey(null);
  }

  const segmentOptions = useMemo<
    readonly { readonly value: BoardSegment; readonly label: string }[]
  >(
    () => [
      { value: "overview", label: gt("Overview") },
      { value: "trees", label: gt("Delegation trees") },
      {
        value: "collaboration",
        label:
          allActiveSwarms.length > 0
            ? gt("Collaboration ({count})", { count: allActiveSwarms.length })
            : gt("Collaboration"),
      },
    ],
    [allActiveSwarms.length, gt],
  );

  const activeFilters = segment === "trees" ? treesFilters : overviewFilters;
  const setActiveFilters = segment === "trees" ? setTreesFilters : setOverviewFilters;
  const activeBoard = segment === "trees" ? treesBoard : overviewBoard;
  const currentRangeOption =
    RANGE_OPTIONS.find((option) => option.value === activeFilters.range) ?? RANGE_OPTIONS[3]!;

  const activeProjectNameByKey = useMemo(() => {
    const map = new Map<string, string>();
    for (const option of activeBoard.projectOptions) {
      map.set(option.projectKey, option.name);
    }
    return map;
  }, [activeBoard.projectOptions]);

  const overviewHasFilter = hasBoardFiltersActive(overviewFilters);
  const treesHasFilter = hasBoardFiltersActive(treesFilters);

  const overviewScreenState = resolveBoardScreenState({
    catalogReady,
    environmentCount: environments.length,
    onlineEnvironmentCount: onlineEnvironmentIds.size,
    totalThreadCount: threads.length,
    visibleItemCount: overviewBoard.items.length,
    cachesRead,
    anySynchronizing,
    hasActiveFilter: overviewHasFilter,
    query: overviewFilters.query,
  });

  const treesItems = useMemo(() => {
    const groups = new Map<string, BoardItem[]>();
    for (const { root } of treesBoard.delegationTrees) {
      const group = groups.get(root.projectKey);
      if (group) group.push(root);
      else groups.set(root.projectKey, [root]);
    }
    return Array.from(groups.values()).flat();
  }, [treesBoard.delegationTrees]);

  const treesScreenState = resolveBoardScreenState({
    catalogReady,
    environmentCount: environments.length,
    onlineEnvironmentCount: onlineEnvironmentIds.size,
    totalThreadCount: threads.length,
    visibleItemCount: treesItems.length,
    cachesRead,
    anySynchronizing,
    hasActiveFilter: treesHasFilter,
    query: treesFilters.query,
  });

  const lastSyncLabel = useMemo(() => {
    let latestMs = 0;
    for (const thread of threads) {
      const ms = Date.parse(thread.updatedAt);
      if (Number.isFinite(ms) && ms > latestMs) latestMs = ms;
    }
    return latestMs > 0
      ? formatBoardRelativeTime(new Date(latestMs).toISOString(), effectiveNowMs)
      : "";
  }, [effectiveNowMs, threads]);

  const bottomPadding = resolveBoardBottomPadding({
    contentBottomInset,
    safeAreaBottom: insets.bottom,
    workspaceBottomClearance: workspace?.bottomClearance,
  });

  const bannerEnvironmentId = useMemo<EnvironmentId | null>(() => {
    if (overviewFilters.environmentId) {
      const matched = environments.find(
        (env) => String(env.environmentId) === overviewFilters.environmentId,
      );
      if (matched && matched.connection.phase === "connected") {
        return matched.environmentId;
      }
    }
    return environments.find((env) => env.connection.phase === "connected")?.environmentId ?? null;
  }, [environments, overviewFilters.environmentId]);

  const openThread = (environmentId: EnvironmentId, threadId: string) => {
    Keyboard.dismiss();
    selectDetail({
      name: "Thread",
      params: {
        environmentId: String(environmentId),
        threadId,
      },
    });
  };

  const handleStopThread = (thread: EnvironmentThreadShell) => {
    const runId = thread.runtime?.activeRunId ?? thread.latestRun?.runId ?? null;
    if (
      runId === null ||
      !readEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope)
    ) {
      openThread(thread.environmentId, thread.id);
      return;
    }
    Dialog.confirm({
      title: gt("Stop this task?"),
      message: gt("This will interrupt the current turn in {title}.", {
        title: displayThreadTitle(thread.title, m),
      }),
      confirmText: gt("Stop"),
      destructive: true,
      onConfirm: () => {
        void interruptTurn({
          environmentId: thread.environmentId,
          input: { threadId: thread.id, runId },
        });
      },
    });
  };

  const threadActions: BoardThreadActionHandlers = {
    onOpenThread: openThread,
    onStopThread: handleStopThread,
    onSettleThread: settleThread,
    onUnsettleThread: unsettleThread,
    onArchiveThread: archiveThread,
    onDeleteThread: confirmDeleteThread,
    onPinThread: pinThread,
    onUnpinThread: unpinThread,
    onSnoozeThread: snoozeThread,
    onUnsnoozeThread: unsnoozeThread,
    onRenameThread: renameThread,
  };

  const handleSelectOverviewBucket = (target: BoardBucket) => {
    setOverviewFilters((prev) => ({
      ...prev,
      bucket: target === "all" ? "all" : prev.bucket === target ? "all" : target,
    }));
  };

  const handleResetActiveFilters = () => {
    setActiveFilters(DEFAULT_BOARD_TAB_FILTERS);
  };

  const handleSelectSegment = (next: BoardSegment) => {
    triggerLightSelectionHaptic();
    Keyboard.dismiss();
    setSegment(next);
  };

  const handleTaskRefresh = () => {
    if (taskRefreshing) return;
    if (taskRefreshControllerRef.current === null) {
      taskRefreshControllerRef.current = createScreenTaskRefreshController(
        setTaskRefreshing,
        setNowMs,
      );
    }
    taskRefreshControllerRef.current.start({
      environmentIds: selectTaskRefreshEnvironmentIds(environments),
      retryEnvironment,
    });
    if (segment !== "collaboration") {
      subagentController.load({
        targets: onlineSwarmTargets,
        knownEnvironmentIds,
        mode: "manual",
      });
      for (const ref of familyMountRoots) {
        threadFamilies.refresh(appAtomRegistry, ref.environmentId, ref.threadId);
      }
    }
  };

  const handleSwarmRefresh = () => {
    setNowMs(Date.now());
    swarmController.load({
      targets: onlineSwarmTargets,
      mode: "manual",
    });
  };

  const handleToggleErrorDetail = (threadKey: string) => {
    setExpandedErrorKeys((current) =>
      current.includes(threadKey)
        ? current.filter((key) => key !== threadKey)
        : [...current, threadKey],
    );
  };

  const handleToggleExpandChildren = (threadKey: string) => {
    setExpandedTreeKeys((current) =>
      current.includes(threadKey)
        ? current.filter((key) => key !== threadKey)
        : [...current, threadKey],
    );
  };

  const handlePairHost = () => {
    openSettings(navigation as never, "SettingsEnvironmentNew");
  };

  const { taskFilterMenu, collabHostMenu } = useBoardFilterMenus({
    activeFilters,
    setActiveFilters,
    rangeShortLabel: currentRangeOption.shortLabel,
    setNowMs,
    setFilterSheetOpen,
    hostOptions,
    collabHostId,
    setCollabHostId,
  });

  const activeSearchValue = segment === "collaboration" ? collabQuery : activeFilters.query;
  const handleActiveSearchChange = (value: string) => {
    if (segment === "collaboration") {
      setCollabQuery(value);
      return;
    }
    setActiveFilters((prev) => ({ ...prev, query: value }));
  };

  const expandedErrorKeySet = useMemo(() => new Set(expandedErrorKeys), [expandedErrorKeys]);
  const expandedTreeKeySet = useMemo(() => new Set(expandedTreeKeys), [expandedTreeKeys]);
  const fullSwipeWidth = Math.max(280, windowWidth - BOARD_HORIZONTAL_INSET * 2);
  const showHostMeta = environments.length > 1;
  const kpiTiles = useMemo(
    () =>
      selectBoardKpiTiles({
        counts: overviewBoard.counts,
        totalActiveSubagents: overviewBoard.totalActiveSubagents,
        rangeShortLabel: (
          RANGE_OPTIONS.find((opt) => opt.value === overviewFilters.range) ?? RANGE_OPTIONS[3]!
        ).shortLabel,
      }),
    [overviewBoard.counts, overviewBoard.totalActiveSubagents, overviewFilters.range],
  );

  const listExtraData = `${effectiveNowMs}:${screenVisible ? 1 : 0}:${isRainyWindow ? 1 : 0}:${surface.isDark ? 1 : 0}:${activeFilters.query}:${expandedErrorKeys.join("|")}:${expandedTreeKeys.join("|")}:${onlineEnvironmentIds.size}`;

  const emptySwarmTitle =
    onlineSwarmTargets.length === 0
      ? gt("No hosts online")
      : collabQuery.trim().length > 0 || collabHostId !== null
        ? gt("No teams match these filters")
        : gt("No active teams");
  const emptySwarmDetail =
    onlineSwarmTargets.length === 0
      ? gt("Connect a host to see agents working together.")
      : collabQuery.trim().length > 0 || collabHostId !== null
        ? gt("Try another host or clear the search.")
        : gt("Active members and progress appear here when agents work together.");

  return (
    <View className={cn("flex-1", isRainyWindow ? "bg-transparent" : "bg-screen")}>
      {isRainyWindow ? <RainyWindowBackground appearance={themeAppearance} /> : null}

      <AppBar
        title={gt("Board")}
        titleContent={
          isRainyWindow ? (
            <GlimmerHeaderTitle title={gt("Board")} appearance={themeAppearance} fit />
          ) : undefined
        }
        iosTitleContent={
          isRainyWindow ? (
            <GlimmerHeaderTitle title={gt("Board")} appearance={themeAppearance} fit />
          ) : undefined
        }
        search={{
          value: activeSearchValue,
          onChangeText: handleActiveSearchChange,
          placeholder:
            segment === "collaboration"
              ? gt("Search teams or members")
              : gt("Search tasks, projects, branches, or models"),
          accessibilityLabel: segment === "collaboration" ? gt("Search teams") : gt("Search tasks"),
          mode: "collapsible",
          compactToolbar: false,
        }}
        menus={
          segment === "collaboration"
            ? collabHostMenu
              ? [collabHostMenu]
              : undefined
            : [taskFilterMenu]
        }
        actions={
          segment === "collaboration"
            ? [
                {
                  accessibilityLabel: gt("Refresh collaboration"),
                  icon: "arrow.clockwise",
                  loading: swarmRefreshing,
                  onPress: handleSwarmRefresh,
                },
              ]
            : undefined
        }
        hideBottomBorder
      />
      {segment === "collaboration" ? (
        <BoardCollaborationList
          bottomPadding={bottomPadding}
          effectiveNowMs={effectiveNowMs}
          surface={surface}
          segment={segment}
          segmentOptions={segmentOptions}
          hostOptions={hostOptions}
          handleSelectSegment={handleSelectSegment}
          showHostMeta={showHostMeta}
          openThread={openThread}
          swarmRefreshing={swarmRefreshing}
          handleSwarmRefresh={handleSwarmRefresh}
          onlineSwarmTargets={onlineSwarmTargets}
          collabHostId={collabHostId}
          setCollabHostId={setCollabHostId}
          activeSwarms={activeSwarms}
          visibleFailedHosts={visibleFailedHosts}
          threads={threads}
          setSelectedSwarmKey={setSelectedSwarmKey}
          emptySwarmTitle={emptySwarmTitle}
          emptySwarmDetail={emptySwarmDetail}
          completedSwarms={completedSwarms}
          historyExpanded={historyExpanded}
          setHistoryExpanded={setHistoryExpanded}
        />
      ) : (
        <BoardTaskLists
          bottomPadding={bottomPadding}
          effectiveNowMs={effectiveNowMs}
          surface={surface}
          segment={segment}
          segmentOptions={segmentOptions}
          hostOptions={hostOptions}
          handleSelectSegment={handleSelectSegment}
          showHostMeta={showHostMeta}
          openThread={openThread}
          swipeEnabled={swipeEnabled}
          scrollGateHandlers={scrollGateHandlers}
          overviewBoard={overviewBoard}
          treesBoard={treesBoard}
          treesItems={treesItems}
          listExtraData={listExtraData}
          taskRefreshing={taskRefreshing}
          handleTaskRefresh={handleTaskRefresh}
          overviewScreenState={overviewScreenState}
          treesScreenState={treesScreenState}
          lastSyncLabel={lastSyncLabel}
          kpiTiles={kpiTiles}
          overviewFilters={overviewFilters}
          treesFilters={treesFilters}
          handleSelectOverviewBucket={handleSelectOverviewBucket}
          bannerEnvironmentId={bannerEnvironmentId}
          themeAppearance={themeAppearance}
          screenVisible={screenVisible}
          setOverviewFilters={setOverviewFilters}
          setTreesFilters={setTreesFilters}
          setFilterSheetOpen={setFilterSheetOpen}
          environmentLabelById={environmentLabelById}
          activeProjectNameByKey={activeProjectNameByKey}
          handlePairHost={handlePairHost}
          onlineEnvironmentIds={onlineEnvironmentIds}
          serverConfigs={serverConfigs}
          fullSwipeWidth={fullSwipeWidth}
          expandedErrorKeySet={expandedErrorKeySet}
          expandedTreeKeySet={expandedTreeKeySet}
          handleToggleErrorDetail={handleToggleErrorDetail}
          handleToggleExpandChildren={handleToggleExpandChildren}
          threadActions={threadActions}
          treesHasFilter={treesHasFilter}
        />
      )}

      <BoardFilterSheet
        open={filterSheetOpen}
        filters={activeFilters}
        hostOptions={hostOptions}
        projectOptions={activeBoard.projectOptions}
        showBucketSection={segment === "overview"}
        surface={surface}
        onChangeRange={(nextRange: BoardRange) => {
          setActiveFilters((prev) => ({ ...prev, range: nextRange }));
          setNowMs(Date.now());
        }}
        onChangeBucket={(nextBucket: BoardBucket) =>
          setActiveFilters((prev) => ({ ...prev, bucket: nextBucket }))
        }
        onChangeEnvironmentId={(envId) =>
          setActiveFilters((prev) => ({ ...prev, environmentId: envId, projectKey: null }))
        }
        onChangeProjectKey={(projectKey) => setActiveFilters((prev) => ({ ...prev, projectKey }))}
        onResetAll={handleResetActiveFilters}
        onClose={() => setFilterSheetOpen(false)}
      />

      <BoardSwarmDetailSheet
        swarm={selectedSwarm}
        threads={threads}
        nowMs={effectiveNowMs}
        surface={surface}
        onRefresh={handleSwarmRefresh}
        onOpenThread={openThread}
        onClose={() => setSelectedSwarmKey(null)}
      />
    </View>
  );
}
