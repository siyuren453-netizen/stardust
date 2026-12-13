import { buildHomeListMachineContext } from "./home-list-machine-labels";
import {
  resolveSingleMachineLabel,
  resolveRemoteMachineFallbackLabel,
} from "../../lib/machineLabels";
import * as Haptics from "expo-haptics";
import { useGT, useMessages } from "gt-react-native";

import { useContentTopInset } from "../../components/ui/useBarInset";
import { usePaneRole } from "../../components/ui/Pane";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { useActiveNewTask } from "../../state/active-new-task";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { useAndroidControlSizing } from "../../components/ui/useAndroidControlSizing";
import type { ThreadMoveDestination } from "../threads/threadOrder";
import { buildThreadSubagentSummaryByParentKey } from "../threads/threadSubagentSummary";
import type { LegendListRef } from "@legendapp/list/react-native";
import { AnimatedLegendList } from "@legendapp/list/reanimated";
import { THREAD_LIST_ROW_LAYOUT } from "../threads/threadListAnimations";
import {
  type EnvironmentProject,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import { pickableProjectGroups } from "@t3tools/client-runtime/state/project-grouping";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import { threadSearchMatchKey } from "@t3tools/client-runtime/state/thread-search";
import {
  isListedThreadLineage,
  type EnvironmentId,
  type SidebarProjectGroupingMode,
  type ThreadId,
} from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import {
  use,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
} from "react";
import {
  Platform,
  Pressable,
  ScrollView,
  Text as RNText,
  useWindowDimensions,
  View,
  type ScrollViewProps,
  type GestureResponderEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { NativeScrollViewMarker as ScrollViewMarker } from "../../native/NativeScrollViewMarker";
import { GestureDetector, useNativeGesture } from "react-native-gesture-handler";
import type { SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { cn } from "../../lib/cn";
import {
  ANDROID_READING_MAX_WIDTH,
  deriveCenteredContentHorizontalPadding,
} from "../../lib/layout";
import { EmptyState } from "../../components/ui/EmptyState";
import { Menu } from "../../components/ui/Menu";
import type { MenuAction } from "@react-native-menu/menu";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { FloatingActionButton } from "../../components/ui/FloatingActionButton";
import { getGlimmerDepthTokens } from "../../lib/glimmerDepthSurface";
import type { MobileThemeAppearance, MobileThemeVariables } from "../../lib/mobileTheme";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { RainyWindowBackground } from "../threads/RainyWindowBackground";
import type { WorkspaceState } from "../../state/workspaceModel";
import type { SavedRemoteConnection } from "../../lib/connection";
import { scopedProjectKey, scopedThreadKey } from "../../lib/scopedEntities";
import { NativePrimaryColumnContext } from "../../native/v5-workspace-context";
import { nativeHeaderScrollEdgeEffects } from "../../native/scrollEdgeEffects";
import {
  useNativeColumnLayoutMetrics,
  useNativeLayoutMetrics,
} from "../../native/native-layout-metrics";
import { useWorkspaceListEmptyTopInset } from "../layout/workspace/workspace-list-insets";
import { useNativeWorkspaceColumnsSupported } from "../../native/NativeWorkspaceColumns";
import { useThreadSearch } from "../../state/queries";
import { requestThreadMessageJump } from "../threads/threadMessageJump";
import { useThreadListSearchMatches } from "../threads/useThreadListSearchMatches";
import { useThreadListV2 } from "../threads/useThreadListV2";
import { useSidebarRowThreadKey } from "../threads/useSidebarRowThreadKey";
import { useThreadListNow } from "../threads/use-thread-list-now";
import { useSearchScrollRestoration } from "../layout/workspace/useSearchScrollRestoration";
import { useThreadJumpShortcuts } from "../keyboard/threadKeyboardShortcuts";
import { usePendingThreadOrder } from "../../state/thread-order";
import { threadListEnvironmentsAtom } from "../../state/presentation";
import type { PendingNewTask } from "../../state/use-pending-new-tasks";
import { useQueuedThreadKeys } from "../../state/use-thread-outbox";
import {
  ThreadListV2PendingRow,
  ThreadListV2Row,
  ThreadListV2SettledShelfHeader,
  ThreadListV2ShowMoreRow,
  ThreadListV2SnoozedShelfHeader,
  ThreadListV2WorkingShelfHeader,
} from "../threads/thread-list-v2-items";
import { useThreadRowProviderInstanceResolver } from "../threads/thread-provider-instance";
import { useOpenThreadPullRequests } from "../threads/use-open-thread-pull-requests";
import type { ThreadPrPresentation } from "../../state/thread-pr-presentation";
import {
  threadListV2ListItemsAreEqual,
  THREAD_LIST_V2_SETTLED_INITIAL_COUNT,
  THREAD_LIST_V2_SETTLED_PAGE_COUNT,
  type ThreadListV2ListItem,
} from "../threads/threadListV2";
import { useThreadListV2ShelfPreferences } from "../threads/use-thread-list-v2-shelf-preferences";
import { buildHomeDisplayListItems, resolveHomeProjectLabel } from "./glimmerHomeHero";
import { HomeCommandDeck } from "./HomeCommandDeck";
import type { HomeDeviceEnvironment } from "./HomeGlimmerStatusBar";
import { HomePhoneLocalQuickBar } from "./HomePhoneLocalQuickBar";
import { HomeRecentFallbackCard } from "./HomeRecentFallbackCard";
import type {
  HomeListFilterMenuEnvironment,
  HomeListFilterMenuProject,
} from "./home-list-filter-menu";
import {
  buildHomeProjectScopes,
  extractHomeGlimmerHeroSessions,
  filterHomeThreadsByScope,
  findHomeProjectScope,
  isAssistantOwnedThread,
  type HomeProjectSortOrder,
  sortHomeProjectScopes,
} from "./homeThreadList";
import { createSwipeRowActivation } from "./swipe-row-activation";
import { SwipeableScrollGateProvider, useSwipeableScrollGate } from "./thread-swipe-actions";
import { useFabScroll } from "./FabScrollContext";
import { holdLaunchSplashForHomeRows, settleLaunchSplashHomeRows } from "./home-launch-splash";
import { useWorkspaceTabs } from "../layout/workspace/WorkspaceTabsContext";
import { deriveHomeEmptyState } from "./home-empty-state";

interface HomeScreenProps {
  /** Whether this list is the one on screen; see `useHomeRouteVisible`. */
  readonly visible: boolean;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly pendingTasks: ReadonlyArray<PendingNewTask>;
  readonly catalogState: WorkspaceState;
  readonly savedConnectionsById: Readonly<Record<string, SavedRemoteConnection>>;
  readonly environments: ReadonlyArray<HomeDeviceEnvironment>;
  readonly pairedEnvironments: ReadonlyArray<HomeDeviceEnvironment>;
  readonly searchQuery: string;
  readonly selectedEnvironmentId: EnvironmentId | null;
  readonly selectedProjectKey: string | null;
  readonly projectSortOrder: HomeProjectSortOrder;
  readonly projectGroupingMode: SidebarProjectGroupingMode;
  readonly onSearchQueryChange: (query: string) => void;
  readonly onEnvironmentChange: (environmentId: EnvironmentId | null) => void;
  readonly onProjectChange: (projectKey: string | null) => void;
  readonly onAddConnection: () => void;
  readonly onOpenEnvironments?: () => void;
  readonly onOpenAssistants?: () => void;
  readonly onOpenPhoneLocalControl?: () => void;
  readonly onStartPhoneLocalChat?: () => void;
  readonly onOpenUsage?: (environmentId: EnvironmentId) => void;
  readonly onOpenSettings: () => void;
  readonly onStartNewTask: () => void;
  readonly onQuickReplyThread?: (thread: EnvironmentThreadShell, text: string) => void;
  readonly onOpenArchivedThread?: (ref: {
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
  }) => void;
  readonly onOpenArchive?: () => void;
  readonly onSelectThread: (thread: EnvironmentThreadShell) => void;
  readonly onArchiveThread: (thread: EnvironmentThreadShell) => void;
  readonly onDeleteThread: (thread: EnvironmentThreadShell) => void;
  readonly onSettleThread: (thread: EnvironmentThreadShell) => Promise<boolean>;
  readonly onSnoozeThread: (
    thread: EnvironmentThreadShell,
    snoozedUntil: string,
  ) => Promise<boolean>;
  readonly onUnsnoozeThread: (thread: EnvironmentThreadShell) => Promise<boolean>;
  readonly onUnsettleThread: (thread: EnvironmentThreadShell) => void;
  readonly onPinThread: (thread: EnvironmentThreadShell) => Promise<boolean>;
  readonly onUnpinThread: (thread: EnvironmentThreadShell) => Promise<boolean>;
  readonly onSetThreadAutoSettle: (
    thread: EnvironmentThreadShell,
    enabled: boolean,
  ) => Promise<boolean>;
  readonly onMoveThread: (
    thread: EnvironmentThreadShell,
    direction: ThreadMoveDestination,
  ) => Promise<boolean>;
  readonly onRenameThread: (thread: EnvironmentThreadShell) => void;
  readonly onRegenerateThreadTitle: (thread: EnvironmentThreadShell) => Promise<boolean>;
  readonly onSelectPendingTask: (pendingTask: PendingNewTask) => void;
  readonly onDeletePendingTask: (pendingTask: PendingNewTask) => void;
  readonly onNewThreadOnBranch: (thread: EnvironmentThreadShell) => void;
  readonly onNewThreadInProject: (project: EnvironmentProject) => void;
}

const NO_ACTIVE_REORDER_ENVIRONMENTS: ReadonlySet<EnvironmentId> = new Set();
const ESTIMATED_THREAD_LIST_V2_ROW_HEIGHT = 84;
// Rows away from the viewport skip their swipe actions (see
// swipe-row-activation), so render further ahead: a fast fling then reaches
// rows that are already built instead of rows still being rebuilt.
const THREAD_LIST_V2_DRAW_DISTANCE = 1_000;

function HomeTopContentSpacer() {
  return <View className="h-2" />;
}

function HomeBottomFeatherFade(props: { readonly color: string; readonly height: number }) {
  const gradientId = `${useId().replaceAll(":", "")}-home-bottom-fade`;
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        bottom: 0,
        height: props.height,
      }}
    >
      <Svg pointerEvents="none" width="100%" height="100%">
        <Defs>
          <LinearGradient id={gradientId} x1="0%" y1="0%" x2="0%" y2="100%">
            <Stop offset="0%" stopColor={props.color} stopOpacity={0} />
            <Stop offset="55%" stopColor={props.color} stopOpacity={0.78} />
            <Stop offset="100%" stopColor={props.color} stopOpacity={1} />
          </LinearGradient>
        </Defs>
        <Rect x="0" y="0" width="100%" height="100%" fill={`url(#${gradientId})`} />
      </Svg>
    </View>
  );
}

interface HomeFilterMenuProps {
  readonly environments: ReadonlyArray<HomeListFilterMenuEnvironment>;
  readonly projects: ReadonlyArray<HomeListFilterMenuProject>;
  readonly selectedEnvironmentId: EnvironmentId | null;
  readonly selectedProjectKey: string | null;
  readonly onEnvironmentChange: (environmentId: EnvironmentId | null) => void;
  readonly onProjectChange: (projectKey: string | null) => void;
}

function buildHomeFilterMenuActions(
  props: Pick<
    HomeFilterMenuProps,
    "environments" | "projects" | "selectedEnvironmentId" | "selectedProjectKey"
  >,
  gt: ReturnType<typeof useGT>,
): MenuAction[] {
  const hasAnyFilter = props.selectedEnvironmentId !== null || props.selectedProjectKey !== null;
  const showEnvironmentMenu = props.environments.length > 1 || props.selectedEnvironmentId !== null;

  return [
    ...(showEnvironmentMenu
      ? [
          {
            id: "env",
            title: gt("Environment", { $context: "filter menu heading" }),
            subactions: [
              {
                id: "env:all",
                title: gt("All environments"),
                state: props.selectedEnvironmentId === null ? ("on" as const) : ("off" as const),
              },
              ...props.environments.map((environment) => ({
                id: `env:${JSON.stringify(environment.environmentId)}`,
                title: environment.label,
                state:
                  environment.environmentId === props.selectedEnvironmentId
                    ? ("on" as const)
                    : ("off" as const),
              })),
            ],
          } satisfies MenuAction,
        ]
      : []),
    ...(props.projects.length > 0
      ? [
          {
            id: "project",
            title: gt("Project", { $context: "filter menu heading" }),
            subactions: [
              {
                id: "project:all",
                title: gt("All projects"),
                state: props.selectedProjectKey === null ? ("on" as const) : ("off" as const),
              },
              ...props.projects.map((project) => ({
                id: `project:${JSON.stringify(project.key)}`,
                title: project.label,
                state:
                  project.key === props.selectedProjectKey ? ("on" as const) : ("off" as const),
              })),
            ],
          } satisfies MenuAction,
        ]
      : []),
    ...(hasAnyFilter
      ? [
          {
            id: "reset",
            title: gt("Reset thread filters"),
            attributes: { destructive: true },
          } satisfies MenuAction,
        ]
      : []),
  ];
}

function handleHomeFilterMenuSelection(props: HomeFilterMenuProps, id: string) {
  if (id === "reset") {
    void Haptics.selectionAsync().catch(() => undefined);
    props.onEnvironmentChange(null);
    props.onProjectChange(null);
    return;
  }
  if (id === "env:all") {
    if (props.selectedEnvironmentId !== null) void Haptics.selectionAsync().catch(() => undefined);
    props.onEnvironmentChange(null);
    return;
  }
  if (id.startsWith("env:")) {
    const encoded = id.slice("env:".length);
    const environment = props.environments.find(
      (candidate) => JSON.stringify(candidate.environmentId) === encoded,
    );
    if (environment) {
      if (environment.environmentId !== props.selectedEnvironmentId) {
        void Haptics.selectionAsync().catch(() => undefined);
      }
      props.onEnvironmentChange(environment.environmentId);
    }
    return;
  }
  if (id === "project:all") {
    if (props.selectedProjectKey !== null) void Haptics.selectionAsync().catch(() => undefined);
    props.onProjectChange(null);
    return;
  }
  if (id.startsWith("project:")) {
    const encoded = id.slice("project:".length);
    const project = props.projects.find((candidate) => JSON.stringify(candidate.key) === encoded);
    if (project) {
      if (project.key !== props.selectedProjectKey)
        void Haptics.selectionAsync().catch(() => undefined);
      props.onProjectChange(project.key);
    }
  }
}

function HomeGlimmerThreadsSectionHeader(
  props: HomeFilterMenuProps & {
    readonly selectedEnvironmentLabel: string | null;
    readonly recentCount: number | null;
    readonly selectedProjectLabel: string | null;
    readonly onResetFilters: () => void;
    readonly appearance: MobileThemeAppearance;
    readonly themeVariables: MobileThemeVariables;
    readonly isRainyWindow: boolean;
  },
) {
  const gt = useGT();
  const tokens = props.isRainyWindow
    ? getGlimmerDepthTokens(props.appearance, props.themeVariables)
    : null;
  const hasAnyFilter = props.selectedEnvironmentId !== null || props.selectedProjectKey !== null;
  const showFilterMenu =
    props.environments.length > 1 ||
    props.selectedEnvironmentId !== null ||
    props.projects.length > 0;
  const deck = props.recentCount !== null;
  const actions = buildHomeFilterMenuActions(
    {
      environments: deck ? [] : props.environments,
      projects: props.projects,
      selectedEnvironmentId: deck ? null : props.selectedEnvironmentId,
      selectedProjectKey: props.selectedProjectKey,
    },
    gt,
  );

  const filterActions = deck
    ? (actions.find((action) => action.id === "project")?.subactions ?? [])
    : actions;
  const activeParts = [
    deck ? null : props.selectedEnvironmentLabel,
    props.selectedProjectLabel,
  ].filter((part): part is string => Boolean(part));
  const triggerLabel = activeParts.length > 0 ? activeParts.join(" · ") : gt("All projects");

  return (
    <View
      style={{
        marginTop: 16,
        marginBottom: 8,
        paddingHorizontal: 20,
        minHeight: 44,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 12,
      }}
    >
      <AppText
        numberOfLines={deck ? 1 : undefined}
        className="min-w-0 shrink text-[17px] leading-[23px] font-t3-semibold text-foreground"
      >
        {props.recentCount === null
          ? gt("Recent conversations")
          : gt("Recent conversations · {count}", { count: props.recentCount })}
      </AppText>
      {showFilterMenu ? (
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 12,
            flexShrink: 1,
            maxWidth: "64%",
          }}
        >
          {deck && props.selectedEnvironmentLabel ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt("Clear {host} filter", {
                host: props.selectedEnvironmentLabel,
              })}
              onPress={() => {
                void Haptics.selectionAsync().catch(() => undefined);
                props.onEnvironmentChange(null);
              }}
              className="min-h-8 min-w-0 shrink flex-row items-center gap-1.5 rounded-full bg-primary/10 px-3 py-1.5 active:opacity-70"
              hitSlop={6}
            >
              <AppText
                numberOfLines={1}
                className="shrink text-xs font-t3-medium text-primary-text"
              >
                {props.selectedEnvironmentLabel}
              </AppText>
              <SymbolView name="xmark" size={10} tintColorClassName="accent-primary" />
            </Pressable>
          ) : !deck && hasAnyFilter ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt("Reset thread filters")}
              hitSlop={8}
              onPress={() => {
                void Haptics.selectionAsync().catch(() => undefined);
                props.onResetFilters();
              }}
              style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
            >
              <RNText
                className={tokens ? undefined : "text-primary-text"}
                style={{
                  fontSize: 12,
                  lineHeight: 18,
                  fontWeight: "500",
                  ...(tokens ? { color: tokens.lampText } : {}),
                  includeFontPadding: false,
                }}
              >
                {gt("Clear", { $context: "verb, clear active filters" })}
              </RNText>
            </Pressable>
          ) : null}
          {filterActions.length > 0 ? (
            <Menu
              title={gt("Filter threads")}
              actions={filterActions}
              onPressAction={({ nativeEvent }) =>
                handleHomeFilterMenuSelection(
                  {
                    environments: props.environments,
                    projects: props.projects,
                    selectedEnvironmentId: props.selectedEnvironmentId,
                    selectedProjectKey: props.selectedProjectKey,
                    onEnvironmentChange: props.onEnvironmentChange,
                    onProjectChange: props.onProjectChange,
                  },
                  nativeEvent.event,
                )
              }
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt("Filter threads")}
                accessibilityState={{ selected: hasAnyFilter }}
                hitSlop={8}
                style={({ pressed }) => ({
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 4,
                  opacity: pressed ? 0.6 : 1,
                })}
              >
                <RNText
                  numberOfLines={1}
                  className={
                    tokens ? undefined : hasAnyFilter ? "text-foreground" : "text-foreground-muted"
                  }
                  style={{
                    fontSize: 14,
                    lineHeight: 20,
                    fontWeight: "500",
                    ...(tokens ? { color: hasAnyFilter ? tokens.t1 : tokens.t3 } : {}),
                    maxWidth: deck && props.selectedEnvironmentLabel ? 100 : 168,
                    includeFontPadding: false,
                  }}
                >
                  {triggerLabel}
                </RNText>
                <SymbolView
                  name="chevron.down"
                  size={11}
                  tintColor={tokens ? (hasAnyFilter ? tokens.t2 : tokens.t3) : undefined}
                  tintColorClassName={
                    tokens
                      ? undefined
                      : hasAnyFilter
                        ? "accent-foreground-secondary"
                        : "accent-icon-muted"
                  }
                  type="monochrome"
                  weight="semibold"
                />
              </Pressable>
            </Menu>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

function HomeScrollView(props: ComponentProps<typeof ScrollView>) {
  const primaryColumn = use(NativePrimaryColumnContext);
  const paneRole = usePaneRole();
  const sidebarSurface = paneRole === "sidebar" && primaryColumn !== null;
  const { themeId } = useAppearancePreferences();
  const isRainyWindow = !sidebarSurface && paneRole !== "sidebar" && themeId === "rainy-window";
  if (Platform.OS !== "ios") return <ScrollView {...props} />;

  // Register the scroll view explicitly; layout and header siblings hide it from UIKit.
  return (
    <ScrollViewMarker
      style={{ flex: 1 }}
      scrollEdgeEffects={{
        ...nativeHeaderScrollEdgeEffects(Platform.OS, Platform.Version),
        top: Number.parseInt(String(Platform.Version), 10) >= 27 ? "automatic" : "soft",
      }}
    >
      <ScrollView
        {...props}
        // Keep transparent for rainy-window so the scenic backdrop remains visible underneath.
        className={cn(
          props.className,
          isRainyWindow ? "bg-transparent" : sidebarSurface ? "bg-drawer" : "bg-screen",
        )}
      />
    </ScrollViewMarker>
  );
}

function renderHomeScrollView(props: ScrollViewProps) {
  // The list passes its content and ref in these props; keep the marker inside the real ScrollView.
  return <HomeScrollView {...props} />;
}

export function HomeScreen(props: HomeScreenProps) {
  const gt = useGT();
  const m = useMessages();
  const { themeId, themeAppearance, themeVariables } = useAppearancePreferences();
  const usesNativeWorkspaceColumns = useNativeWorkspaceColumnsSupported();
  const workspace = useWorkspaceTabs();
  const [initialScrollOffset] = useState(() => workspace?.getScrollOffset("threads") ?? 0);
  const primaryColumn = use(NativePrimaryColumnContext);
  const paneRole = usePaneRole();
  const sidebarSurface = paneRole === "sidebar" && primaryColumn !== null;
  const isRainyWindow = !sidebarSurface && paneRole !== "sidebar" && themeId === "rainy-window";
  const contentBackground = sidebarSurface ? "bg-drawer" : "bg-screen";
  const containerClassName = cn(
    "flex-1",
    Platform.OS === "android" ? "bg-header" : contentBackground,
  );
  const columnMetrics = useNativeColumnLayoutMetrics();
  const activeNewTask = useActiveNewTask();
  const sidebarRowThreadKey = useSidebarRowThreadKey(primaryColumn?.selectedThreadKey ?? null);
  const selectedThreadKey = activeNewTask ? null : sidebarRowThreadKey;
  const fullSwipeWidth = primaryColumn && columnMetrics ? columnMetrics.width - 20 : undefined;
  const queuedThreadKeys = useQueuedThreadKeys();
  const openSwipeableRef = useRef<SwipeableMethods | null>(null);
  const homeScrollGesture = useNativeGesture();
  const insets = useSafeAreaInsets();
  const contentTopInset = useContentTopInset();
  const emptyTopInset = useWorkspaceListEmptyTopInset();
  const { fabClearance } = useAndroidControlSizing();
  const screenMetrics = useNativeLayoutMetrics();
  const contentSideInsets = usesNativeWorkspaceColumns
    ? (columnMetrics ?? screenMetrics)?.safeArea
    : undefined;
  // Wide Android lists need reading-width gutters to clear edges and camera cutouts.
  const { width: windowWidth } = useWindowDimensions();
  const androidListGutter =
    Platform.OS === "android"
      ? deriveCenteredContentHorizontalPadding({
          viewportWidth: windowWidth,
          maxContentWidth: ANDROID_READING_MAX_WIDTH,
          minimumPadding: 0,
        })
      : 0;
  const iosBottomClearance = Math.max(
    columnMetrics?.safeArea.bottom ?? insets.bottom,
    24,
    workspace?.bottomClearance ?? 0,
  );
  const searchEnvironmentIds =
    props.selectedEnvironmentId === null
      ? props.environments
          .filter((environment) => environment.connectionState === "connected")
          .map((environment) => environment.environmentId)
      : props.environments.some(
            (environment) =>
              environment.environmentId === props.selectedEnvironmentId &&
              environment.connectionState === "connected",
          )
        ? [props.selectedEnvironmentId]
        : [];
  const handleSwipeableWillOpen = (methods: SwipeableMethods) => {
    if (openSwipeableRef.current !== methods) {
      openSwipeableRef.current?.close();
      openSwipeableRef.current = methods;
    }
  };

  const handleSwipeableClose = (methods: SwipeableMethods) => {
    if (openSwipeableRef.current === methods) {
      openSwipeableRef.current = null;
    }
  };

  const handleScrollBeginDrag = () => {
    openSwipeableRef.current?.close();
  };
  const openThreadPullRequests = useOpenThreadPullRequests();
  const handleOpenThreadPullRequests = (
    thread: EnvironmentThreadShell,
    pr: ThreadPrPresentation,
  ) => {
    openSwipeableRef.current?.close();
    openThreadPullRequests(thread, pr);
  };
  const onFabScroll = useFabScroll();
  const listRef = useRef<LegendListRef>(null);
  const searchMode = workspace?.state.tabs.threads.searchMode;
  const restoredOffset = workspace?.state.tabs.threads.scrollOffset;
  useSearchScrollRestoration(searchMode, () => {
    if (restoredOffset === undefined) return;
    void listRef.current?.scrollToOffset({
      offset: restoredOffset - contentTopInset,
      animated: false,
    });
  });
  const swipeRowActivation = createSwipeRowActivation();
  const activateVisibleRows = (rows: ReadonlyArray<ThreadListV2ListItem>) => {
    const state = listRef.current?.getState();
    if (state === undefined || !(state.end >= 0)) return;
    swipeRowActivation.activate(
      rows.slice(Math.max(0, state.start - 2), state.end + 3).map((row) => row.key),
    );
  };
  // Status-bar, accessibility and programmatic scrolls bypass the gate; activate visible rows after settling.
  const activationTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the row activation timer on unmount
  useEffect(() => () => clearTimeout(activationTimerRef.current), []);
  const handleListScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    onFabScroll?.(event);
    if (workspace)
      workspace.recordScrollOffset(
        "threads",
        Math.max(0, event.nativeEvent.contentOffset.y + contentTopInset),
      );
    clearTimeout(activationTimerRef.current);
    activationTimerRef.current = setTimeout(
      () => activateVisibleRows(listRef.current?.getState().data ?? []),
      200,
    );
  };
  const trackListTouches = (event: GestureResponderEvent, started: boolean) => {
    const { changedTouches, touches } = event.nativeEvent;
    swipeRowActivation.trackTouches(
      started ? changedTouches.map((touch) => String(touch.identifier)) : [],
      touches.map((touch) => String(touch.identifier)),
    );
  };
  const { swipeEnabled, scrollGateHandlers } = useSwipeableScrollGate({
    onScroll: handleListScroll,
    onScrollBeginDrag: handleScrollBeginDrag,
  });

  const { projects, selectedEnvironmentId, projectGroupingMode, threads } = props;
  const subagentSummaryByParentKey = useMemo(
    () => buildThreadSubagentSummaryByParentKey(threads),
    [threads],
  );
  const sessionThreads = useMemo(() => filterHomeThreadsByScope(threads, "sessions"), [threads]);
  const assistantThreadCount = useMemo(
    () =>
      threads.filter(
        (thread) =>
          thread.archivedAt === null &&
          (selectedEnvironmentId === null || thread.environmentId === selectedEnvironmentId) &&
          isAssistantOwnedThread(thread),
      ).length,
    [selectedEnvironmentId, threads],
  );
  const projectScopes = useMemo(
    () =>
      buildHomeProjectScopes(
        {
          projects,
          environmentId: selectedEnvironmentId,
          projectGroupingMode,
        },
        m,
      ),
    [projects, selectedEnvironmentId, projectGroupingMode, m],
  );
  const hasSearchQuery = props.searchQuery.trim().length > 0;
  const projectByKey = (() => {
    const map = new Map<string, EnvironmentProject>();
    for (const project of props.projects) {
      map.set(scopedProjectKey(project.environmentId, project.id), project);
    }
    return map;
  })();

  const v2ProjectScopeKey = props.selectedProjectKey;
  // An archived project's filter reads as all projects, matching the filter menu.
  const v2ScopedProjectGroup = findHomeProjectScope(
    pickableProjectGroups(projectScopes),
    v2ProjectScopeKey,
  );
  const threadSearch = useThreadSearch(
    searchEnvironmentIds,
    props.searchQuery,
    v2ScopedProjectGroup === null
      ? {}
      : { projectIds: v2ScopedProjectGroup.projectRefs.map((ref) => ref.projectId) },
  );
  const threadSearchMatchByKey = useThreadListSearchMatches(sessionThreads, threadSearch);
  const v2ProjectTitleByProjectKey = new Map(
    projectScopes.flatMap((scope) =>
      scope.projectRefs.map(
        (projectRef) =>
          [scopedProjectKey(projectRef.environmentId, projectRef.projectId), scope.title] as const,
      ),
    ),
  );
  const handleSettleThread = props.onSettleThread;
  const handleSnoozeThread = props.onSnoozeThread;
  const handleUnsnoozeThread = props.onUnsnoozeThread;
  const handlePinThread = props.onPinThread;
  const handleMoveThread = props.onMoveThread;
  const handleUnpinThread = props.onUnpinThread;
  const handleSetThreadAutoSettle = props.onSetThreadAutoSettle;
  const handleRegenerateThreadTitle = props.onRegenerateThreadTitle;
  const handleRenameThread = props.onRenameThread;
  const handleDeleteThread = props.onDeleteThread;
  const handleUnsettleThread = props.onUnsettleThread;
  const [settledVisibleCount, setSettledVisibleCount] = useState(
    THREAD_LIST_V2_SETTLED_INITIAL_COUNT,
  );
  const settledResetKey = `${props.selectedEnvironmentId ?? "all"}:${v2ProjectScopeKey ?? "all"}:${props.searchQuery.trim()}`;
  const [lastSettledResetKey, setLastSettledResetKey] = useState(settledResetKey);
  if (lastSettledResetKey !== settledResetKey) {
    setLastSettledResetKey(settledResetKey);
    setSettledVisibleCount(THREAD_LIST_V2_SETTLED_INITIAL_COUNT);
  }
  const showMoreSettled = () =>
    setSettledVisibleCount((count) => count + THREAD_LIST_V2_SETTLED_PAGE_COUNT);
  const {
    loaded: shelfPreferencesLoaded,
    settledShelfExpanded,
    snoozedShelfExpanded,
    workingShelfEnabled,
    workingShelfExpanded,
    toggleSettledShelf,
    toggleSnoozedShelf,
    toggleWorkingShelf,
  } = useThreadListV2ShelfPreferences();
  const now = useThreadListNow(sessionThreads);
  const listEnvironments = useAtomValue(threadListEnvironmentsAtom);
  const {
    providersByEnvironmentId,
    machineByEnvironmentId,
    settlementEnvironmentIds,
    snoozeEnvironmentIds,
    snoozePresetsByEnvironmentId,
    pinningEnvironmentIds,
    autoSettleOptOutEnvironmentIds,
    pinReorderEnvironmentIds,
    activeReorderEnvironmentIds,
    titleRegenerationEnvironmentIds,
  } = listEnvironments;
  const resolveProviderInstance = useThreadRowProviderInstanceResolver(providersByEnvironmentId);
  const pendingOrder = usePendingThreadOrder();
  const showGlimmerHero = !sidebarSurface && !hasSearchQuery;
  const allActivity = useMemo(
    () =>
      showGlimmerHero
        ? extractHomeGlimmerHeroSessions({
            threads: sessionThreads,
            environmentId: null,
            now,
            settlementEnvironmentIds,
            snoozeEnvironmentIds,
            queuedThreadKeys,
          })
        : { attentionThreads: [], runningThreads: [], heroThreadKeys: new Set<string>() },
    [
      now,
      queuedThreadKeys,
      sessionThreads,
      settlementEnvironmentIds,
      showGlimmerHero,
      snoozeEnvironmentIds,
    ],
  );
  const heroPartition = useMemo(
    () =>
      props.selectedEnvironmentId !== null || v2ScopedProjectGroup !== null
        ? extractHomeGlimmerHeroSessions({
            threads: [...allActivity.attentionThreads, ...allActivity.runningThreads],
            environmentId: props.selectedEnvironmentId,
            projectRefs: v2ScopedProjectGroup === null ? null : v2ScopedProjectGroup.projectRefs,
            now,
            settlementEnvironmentIds,
            snoozeEnvironmentIds,
            queuedThreadKeys,
          })
        : allActivity,
    [
      allActivity,
      now,
      props.selectedEnvironmentId,
      queuedThreadKeys,
      settlementEnvironmentIds,
      snoozeEnvironmentIds,
      v2ScopedProjectGroup,
    ],
  );
  const listThreads = useMemo(
    () =>
      showGlimmerHero && heroPartition.heroThreadKeys.size > 0
        ? sessionThreads.filter(
            (thread) =>
              !heroPartition.heroThreadKeys.has(scopedThreadKey(thread.environmentId, thread.id)),
          )
        : sessionThreads,
    [heroPartition.heroThreadKeys, sessionThreads, showGlimmerHero],
  );
  const [autoSettledCollapsed, setAutoSettledCollapsed] = useState(false);
  const hasActiveNonHeroRegularThreads = useMemo(() => {
    if (props.pendingTasks.length > 0) return true;
    const projectKeys = v2ScopedProjectGroup
      ? new Set(
          v2ScopedProjectGroup.projectRefs.map((ref) =>
            scopedProjectKey(ref.environmentId, ref.projectId),
          ),
        )
      : null;
    return listThreads.some((thread) => {
      if (thread.archivedAt !== null || !isListedThreadLineage(thread.lineage)) return false;
      if (
        props.selectedEnvironmentId !== null &&
        thread.environmentId !== props.selectedEnvironmentId
      ) {
        return false;
      }
      if (
        projectKeys !== null &&
        !projectKeys.has(scopedProjectKey(thread.environmentId, thread.projectId))
      ) {
        return false;
      }
      if (snoozeEnvironmentIds.has(thread.environmentId) && effectiveSnoozed(thread, { now })) {
        return false;
      }
      const key = scopedThreadKey(thread.environmentId, thread.id);
      if (
        settlementEnvironmentIds.has(thread.environmentId) &&
        thread.settledOverride === "settled" &&
        !queuedThreadKeys.has(key)
      ) {
        return false;
      }
      return true;
    });
  }, [
    listThreads,
    now,
    props.pendingTasks.length,
    props.selectedEnvironmentId,
    queuedThreadKeys,
    settlementEnvironmentIds,
    snoozeEnvironmentIds,
    v2ScopedProjectGroup,
  ]);
  const shouldAutoExpandSettled =
    showGlimmerHero && !hasActiveNonHeroRegularThreads && !autoSettledCollapsed;
  const effectiveSettledShelfExpanded = settledShelfExpanded || shouldAutoExpandSettled;
  const handleToggleSettledShelf = () => {
    if (!settledShelfExpanded && shouldAutoExpandSettled) {
      setAutoSettledCollapsed(true);
      return;
    }
    if (autoSettledCollapsed) setAutoSettledCollapsed(false);
    toggleSettledShelf();
  };
  const effectiveWorkingShelfEnabled =
    showGlimmerHero || isRainyWindow ? false : workingShelfEnabled;
  const {
    layout: threadListV2Layout,
    items: threadListV2Items,
    contentOnlyThreadKeys,
    olderSettledShelf,
  } = useThreadListV2({
    threads: listThreads,
    pendingTasks: props.pendingTasks,
    environmentId: props.selectedEnvironmentId,
    projectRefs: v2ScopedProjectGroup === null ? null : v2ScopedProjectGroup.projectRefs,
    searchQuery: props.searchQuery,
    searchMatches: threadSearchMatchByKey,
    settlementEnvironmentIds,
    snoozeEnvironmentIds,
    pinReorderEnvironmentIds,
    activeReorderEnvironmentIds: showGlimmerHero
      ? NO_ACTIVE_REORDER_ENVIRONMENTS
      : activeReorderEnvironmentIds,
    queuedThreadKeys,
    settledLimit: settledVisibleCount,
    now,
    pendingOrder,
    shelfPreferencesLoaded,
    workingShelfEnabled: effectiveWorkingShelfEnabled,
    workingShelfExpanded,
    snoozedShelfExpanded,
    settledShelfExpanded: effectiveSettledShelfExpanded,
    selectedThreadKey,
  });
  const nowMs = Date.parse(now);
  const displayListItems = useMemo(
    () =>
      buildHomeDisplayListItems({
        items: threadListV2Items,
        heroThreadKeys: heroPartition.heroThreadKeys,
        showGlimmerHero,
        isRainyWindow,
        nowMs,
      }),
    [heroPartition.heroThreadKeys, isRainyWindow, nowMs, showGlimmerHero, threadListV2Items],
  );
  // Called as `props.onSelectThread(...)`, the compiler would cache this handler on the whole
  // props object, which is new on every render of Home's parent.
  const { onSelectThread } = props;
  // A row listed for a message match opens the thread at that message, by
  // tap or by shortcut.
  const selectThread = (thread: EnvironmentThreadShell) => {
    const key = threadSearchMatchKey({ environmentId: thread.environmentId, threadId: thread.id });
    const messageId = contentOnlyThreadKeys.has(key)
      ? threadSearchMatchByKey.get(key)?.messageId
      : undefined;
    if (messageId) {
      requestThreadMessageJump(scopedThreadKey(thread.environmentId, thread.id), messageId);
    }
    onSelectThread(thread);
  };
  useThreadJumpShortcuts(displayListItems, selectThread, props.onSelectPendingTask);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the list's visible range after commit to enable swipe gestures on those rows
  useEffect(() => {
    if (swipeEnabled) activateVisibleRows(displayListItems);
  }, [activateVisibleRows, displayListItems, swipeEnabled]);

  const machineContext = useMemo(
    () =>
      buildHomeListMachineContext({
        environments: props.environments,
        pairedEnvironments: props.pairedEnvironments,
        threads: listThreads,
        pendingTasks: props.pendingTasks,
      }),
    [props.environments, props.pairedEnvironments, listThreads, props.pendingTasks],
  );
  const listMachineLabel = (environmentId: EnvironmentId) =>
    resolveSingleMachineLabel({ environmentId, context: machineContext }, m);
  const renderV2Item = ({ item }: { readonly item: ThreadListV2ListItem }) => {
    if (item.type === "v2-pending") {
      const pendingScopeKey = scopedProjectKey(
        item.pendingTask.environmentId,
        item.pendingTask.projectId,
      );
      return (
        <ThreadListV2PendingRow
          pane={sidebarSurface ? "sidebar" : "screen"}
          groupPosition={sidebarSurface ? undefined : item.groupPosition}
          pendingTask={item.pendingTask}
          selected={
            activeNewTask?.pendingKey === item.pendingTask.key ||
            (item.pendingTask.kind === "pending" &&
              scopedThreadKey(item.pendingTask.environmentId, item.pendingTask.message.threadId) ===
                selectedThreadKey)
          }
          project={projectByKey.get(pendingScopeKey) ?? null}
          environmentLabel={listMachineLabel(item.pendingTask.environmentId)}
          environmentMachine={machineByEnvironmentId.get(item.pendingTask.environmentId)}
          showPendingDivider={item.showPendingDivider}
          showTrailingDivider={item.showTrailingDivider}
          onSelectPendingTask={props.onSelectPendingTask}
          onDeletePendingTask={props.onDeletePendingTask}
          fullSwipeWidth={fullSwipeWidth}
          onSwipeableClose={handleSwipeableClose}
          onSwipeableWillOpen={handleSwipeableWillOpen}
          simultaneousSwipeGesture={homeScrollGesture}
          activationKey={item.key}
        />
      );
    }
    if (item.type === "v2-working-shelf") {
      return (
        <ThreadListV2WorkingShelfHeader
          count={item.count}
          disabled={item.disabled}
          expanded={item.expanded}
          onToggle={toggleWorkingShelf}
          pane={sidebarSurface ? "sidebar" : "screen"}
        />
      );
    }
    if (item.type === "v2-snoozed-shelf") {
      return (
        <ThreadListV2SnoozedShelfHeader
          count={item.count}
          disabled={item.disabled}
          expanded={item.expanded}
          onToggle={toggleSnoozedShelf}
          pane={sidebarSurface ? "sidebar" : "screen"}
        />
      );
    }
    if (item.type === "v2-settled-shelf") {
      return (
        <ThreadListV2SettledShelfHeader
          count={item.count}
          disabled={item.disabled}
          expanded={item.expanded}
          onToggle={handleToggleSettledShelf}
          pane={sidebarSurface ? "sidebar" : "screen"}
        />
      );
    }
    const thread = item.item.thread;
    return (
      <ThreadListV2Row
        pane={sidebarSurface ? "sidebar" : "screen"}
        groupPosition={sidebarSurface ? undefined : item.groupPosition}
        selected={scopedThreadKey(thread.environmentId, thread.id) === selectedThreadKey}
        fullSwipeWidth={fullSwipeWidth}
        onNewThreadOnBranch={props.onNewThreadOnBranch}
        thread={thread}
        variant={item.item.variant}
        subagentSummary={subagentSummaryByParentKey.get(
          scopedThreadKey(thread.environmentId, thread.id),
        )}
        hasQueuedMessages={item.hasQueuedMessages}
        snoozed={item.item.snoozed}
        pinned={item.item.pinned}
        wokeAt={item.item.wokeAt}
        snoozePresetMinute={item.snoozePresetMinute ?? ""}
        snoozeWakeLabelText={item.snoozeWakeLabelText}
        timeLabel={item.timeLabel}
        showActiveDivider={item.showActiveDivider}
        showTrailingDivider={item.showTrailingDivider}
        project={projectByKey.get(scopedProjectKey(thread.environmentId, thread.projectId)) ?? null}
        providerInstance={resolveProviderInstance(thread)}
        providers={providersByEnvironmentId.get(thread.environmentId)}
        environmentLabel={listMachineLabel(thread.environmentId)}
        environmentMachine={machineByEnvironmentId.get(thread.environmentId)}
        searchMatch={
          // Only rows listed for their messages show one and open at it.
          contentOnlyThreadKeys.has(
            threadSearchMatchKey({ environmentId: thread.environmentId, threadId: thread.id }),
          )
            ? threadSearchMatchByKey.get(
                threadSearchMatchKey({ environmentId: thread.environmentId, threadId: thread.id }),
              )
            : undefined
        }
        searchQuery={threadSearch.query}
        onSelectThread={selectThread}
        onOpenThreadPullRequests={handleOpenThreadPullRequests}
        onDeleteThread={handleDeleteThread}
        onArchiveThread={props.onArchiveThread}
        onRenameThread={handleRenameThread}
        onRegenerateThreadTitle={handleRegenerateThreadTitle}
        titleRegenerationSupported={titleRegenerationEnvironmentIds.has(thread.environmentId)}
        settlementSupported={settlementEnvironmentIds.has(thread.environmentId)}
        onSettleThread={handleSettleThread}
        snoozeSupported={snoozeEnvironmentIds.has(thread.environmentId)}
        snoozePresets={snoozePresetsByEnvironmentId.get(thread.environmentId)}
        pinningSupported={pinningEnvironmentIds.has(thread.environmentId)}
        autoSettleOptOutSupported={autoSettleOptOutEnvironmentIds.has(thread.environmentId)}
        reorderSupported={
          item.item.pinned
            ? pinReorderEnvironmentIds.has(thread.environmentId)
            : !showGlimmerHero &&
              !effectiveWorkingShelfEnabled &&
              activeReorderEnvironmentIds.has(thread.environmentId)
        }
        canMoveUp={item.canMoveUp}
        canMoveDown={item.canMoveDown}
        onSnoozeThread={handleSnoozeThread}
        onUnsnoozeThread={handleUnsnoozeThread}
        onUnsettleThread={handleUnsettleThread}
        onPinThread={handlePinThread}
        onUnpinThread={handleUnpinThread}
        onSetThreadAutoSettle={handleSetThreadAutoSettle}
        onMoveThread={handleMoveThread}
        onSwipeableClose={handleSwipeableClose}
        onSwipeableWillOpen={handleSwipeableWillOpen}
        simultaneousSwipeGesture={homeScrollGesture}
        activationKey={item.key}
      />
    );
  };
  const v2KeyExtractor = (item: ThreadListV2ListItem) => item.key;

  // extraData changes invalidate every visible row; put the minute clock on items to limit updates.
  const v2ExtraData = {
    activeNewTask,
    projectByKey,
    projectTitleByProjectKey: v2ProjectTitleByProjectKey,
    listEnvironments,
    showMachineLabels: machineContext.showMachineLabels,
    environmentLabelById: machineContext.environmentLabelById,
    savedConnectionsById: props.savedConnectionsById,
    searchQuery: props.searchQuery,
    selectedThreadKey,
    threadSearchMatchByKey,
    workingShelfEnabled: effectiveWorkingShelfEnabled,
    themeId,
    themeAppearance,
  };

  const hasAnyThreads =
    props.threads.some((thread) => thread.archivedAt === null) ||
    props.pendingTasks.length > 0 ||
    threadListV2Layout.settledCount > 0;
  // A hidden list gets no layout, so it never reports its rows as laid out.
  const hasRowsToLayOut = props.visible && hasAnyThreads && displayListItems.length > 0;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- holds the native launch splash, which is outside React, until the rows are gone or this list unmounts; a layout effect runs before the splash hides in this commit
  useLayoutEffect(() => {
    return hasRowsToLayOut ? holdLaunchSplashForHomeRows() : undefined;
  }, [hasRowsToLayOut]);
  const selectedEnvironmentLabel =
    props.selectedEnvironmentId === null
      ? null
      : (props.savedConnectionsById[props.selectedEnvironmentId]?.environmentLabel ??
        gt("this environment"));
  const emptyState = deriveHomeEmptyState(props.catalogState, props.projects.length, m);
  const localizedScopeTitle = (scope: {
    readonly title: string;
    readonly representative: EnvironmentProject;
  }) =>
    scope.representative.isScratch === true || scope.title === "No project"
      ? gt("No project")
      : scope.title;

  if (!hasAnyThreads && !showGlimmerHero) {
    return (
      <View className={containerClassName}>
        <ScreenContent surface={sidebarSurface ? "drawer" : "screen"}>
          <View
            className={cn(
              "flex-1 items-center justify-center px-8",
              !isRainyWindow && Platform.OS !== "android" && contentBackground,
            )}
            style={{
              paddingBottom:
                Platform.OS === "ios" ? iosBottomClearance : Math.max(insets.bottom, 24),
              paddingTop: emptyTopInset,
              paddingLeft: 32 + (contentSideInsets?.left ?? 0),
              paddingRight: 32 + (contentSideInsets?.right ?? 0),
            }}
          >
            {isRainyWindow ? <RainyWindowBackground appearance={themeAppearance} /> : null}
            <View className="w-full max-w-[430px]">
              <EmptyState
                title={emptyState.title}
                detail={emptyState.detail}
                actionLabel={emptyState.showsAddEnvironment ? gt("Add environment") : undefined}
                onAction={emptyState.showsAddEnvironment ? props.onAddConnection : undefined}
                action={
                  Platform.OS === "android" && emptyState.showsAddEnvironment ? (
                    <FloatingActionButton
                      label={gt("Add environment")}
                      icon="plus"
                      variant="extended"
                      tone="primary"
                      onPress={props.onAddConnection}
                    />
                  ) : undefined
                }
                variant="plain"
              />
              {!emptyState.loading && props.onOpenPhoneLocalControl ? (
                <HomePhoneLocalQuickBar
                  compactMargin
                  appearance={themeAppearance}
                  isRainyWindow={isRainyWindow}
                  onOpenSetup={props.onOpenPhoneLocalControl}
                  onStartLocalChat={props.onStartPhoneLocalChat}
                />
              ) : null}
              {emptyState.loading ? (
                <View className="mt-4 items-center">
                  <AppActivityIndicator colorClassName="accent-icon-muted" />
                </View>
              ) : null}
            </View>
          </View>
        </ScreenContent>
      </View>
    );
  }

  const listHeader = Platform.OS === "ios" ? undefined : <HomeTopContentSpacer />;
  const filterProjects = pickableProjectGroups(
    sortHomeProjectScopes({
      scopes: projectScopes,
      threads: sessionThreads,
      pendingTasks: [],
      projectSortOrder: "updated_at",
    }),
  ).map((scope) => ({
    key: scope.key,
    label: localizedScopeTitle(scope),
  }));
  const selectedFilterEnvironmentLabel =
    props.selectedEnvironmentId === null
      ? null
      : (props.pairedEnvironments.find(
          (environment) => environment.environmentId === props.selectedEnvironmentId,
        )?.label ?? selectedEnvironmentLabel);
  const selectedFilterProjectLabel =
    filterProjects.find((project) => project.key === props.selectedProjectKey)?.label ?? null;
  const environmentLabelById = new Map(
    Object.entries(props.savedConnectionsById).map(([id, saved]) => [id, saved.environmentLabel]),
  );
  for (const [id, label] of machineContext.environmentLabelById) {
    environmentLabelById.set(id, label);
  }
  const hasMultipleEnvironments = machineContext.showMachineLabels;
  const fallbackArchiveEnvironmentIds =
    props.selectedEnvironmentId !== null
      ? [props.selectedEnvironmentId]
      : props.environments.map((environment) => environment.environmentId);
  const resetAllFilters = () => {
    props.onEnvironmentChange(null);
    props.onProjectChange(null);
  };

  const homeGroupedLightCanvasStyle =
    !sidebarSurface && !isRainyWindow && themeAppearance === "light"
      ? { backgroundColor: "#F2F2F7" }
      : undefined;

  const v2ListHeader = (
    <>
      {listHeader}
      {showGlimmerHero ? (
        <HomeCommandDeck
          appearance={themeAppearance}
          isRainyWindow={isRainyWindow}
          visible={props.visible}
          selectedEnvironmentId={props.selectedEnvironmentId}
          devices={{
            environments: props.pairedEnvironments,
            attentionThreads: allActivity.attentionThreads,
            runningThreads: allActivity.runningThreads,
            onEnvironmentChange: props.onEnvironmentChange,
            onOpenEnvironments: props.onOpenEnvironments,
            onOpenPhoneLocalControl: props.onOpenPhoneLocalControl,
            onStartPhoneLocalChat: props.onStartPhoneLocalChat,
          }}
          activity={{
            attentionThreads: heroPartition.attentionThreads,
            runningThreads: heroPartition.runningThreads,
            getThreadSubtitle: (thread) => {
              const key = scopedProjectKey(thread.environmentId, thread.projectId);
              const project = resolveHomeProjectLabel(projectByKey.get(key), m);
              const machine =
                environmentLabelById.get(thread.environmentId)?.trim() ||
                resolveRemoteMachineFallbackLabel(m);
              return `${project} · ${machine}`;
            },
            onSelectThread: selectThread,
            onQuickReplyThread: props.onQuickReplyThread,
          }}
          onOpenUsage={props.onOpenUsage}
        />
      ) : null}
      <HomeGlimmerThreadsSectionHeader
        environments={props.environments}
        projects={filterProjects}
        selectedEnvironmentId={props.selectedEnvironmentId}
        selectedEnvironmentLabel={selectedFilterEnvironmentLabel}
        recentCount={
          showGlimmerHero
            ? displayListItems.filter(
                (item) => item.type === "v2-thread" && item.item.variant === "card",
              ).length
            : null
        }
        selectedProjectKey={props.selectedProjectKey}
        selectedProjectLabel={selectedFilterProjectLabel}
        onEnvironmentChange={props.onEnvironmentChange}
        onProjectChange={props.onProjectChange}
        onResetFilters={resetAllFilters}
        appearance={themeAppearance}
        themeVariables={themeVariables}
        isRainyWindow={isRainyWindow}
      />
    </>
  );

  const emptyVariant = Platform.OS === "android" || isRainyWindow ? "plain" : undefined;
  const v2ListEmpty =
    hasSearchQuery && threadSearch.isPending ? (
      <EmptyState
        title={gt("Searching thread messages…")}
        detail={gt('Looking for "{query}" in messages.', { query: props.searchQuery })}
        variant={emptyVariant}
      />
    ) : hasSearchQuery && threadSearch.failed ? (
      <EmptyState
        title={gt("Search failed")}
        detail={gt('Couldn\'t search messages for "{query}". Change the search to try again.', {
          query: props.searchQuery,
        })}
        variant={emptyVariant}
      />
    ) : hasSearchQuery ? (
      <EmptyState
        title={gt("No results")}
        detail={gt('No threads matching "{query}".', { query: props.searchQuery })}
        variant={emptyVariant}
      />
    ) : !hasAnyThreads ? (
      <View className="items-center gap-3 px-4">
        <EmptyState
          title={emptyState.title}
          detail={emptyState.detail}
          actionLabel={emptyState.showsAddEnvironment ? gt("Add environment") : undefined}
          onAction={emptyState.showsAddEnvironment ? props.onAddConnection : undefined}
          variant={emptyVariant}
        />
        {emptyState.loading ? <AppActivityIndicator colorClassName="accent-icon-muted" /> : null}
      </View>
    ) : v2ScopedProjectGroup !== null ? (
      <EmptyState
        title={gt("No threads in {name}", { name: localizedScopeTitle(v2ScopedProjectGroup) })}
        detail={gt("Choose another project or create a new task.")}
        variant={emptyVariant}
      />
    ) : selectedEnvironmentLabel ? (
      <EmptyState
        title={gt("No threads in {name}", { name: selectedEnvironmentLabel })}
        detail={gt("Choose another environment or create a new task.")}
        variant={emptyVariant}
      />
    ) : assistantThreadCount > 0 ? (
      <EmptyState
        title={gt("No regular sessions yet")}
        detail={gt("You have {count} assistant chats, shown separately from regular sessions.", {
          count: assistantThreadCount,
        })}
        actionLabel={props.onOpenAssistants ? gt("View Assistants") : undefined}
        onAction={props.onOpenAssistants}
        variant={emptyVariant}
      />
    ) : (
      <EmptyState
        title={gt("No threads yet")}
        detail={gt("Create a task to start a new coding session.")}
        variant={emptyVariant}
      />
    );

  const homeHeroFallbackEmpty =
    showGlimmerHero && props.onOpenArchivedThread ? (
      <HomeRecentFallbackCard
        appearance={themeAppearance}
        isRainyWindow={isRainyWindow}
        nowMs={nowMs}
        environmentIds={fallbackArchiveEnvironmentIds}
        selectedEnvironmentId={props.selectedEnvironmentId}
        projectRefs={v2ScopedProjectGroup === null ? null : v2ScopedProjectGroup.projectRefs}
        projects={props.projects}
        excludedThreadKeys={heroPartition.heroThreadKeys}
        environmentLabelById={environmentLabelById}
        hasMultipleEnvironments={hasMultipleEnvironments}
        assistantThreadCount={assistantThreadCount}
        onOpenArchivedThread={props.onOpenArchivedThread}
        onOpenArchive={props.onOpenArchive}
        onOpenAssistants={props.onOpenAssistants}
        onStartNewTask={props.onStartNewTask}
      />
    ) : null;

  if (
    Platform.OS === "android" &&
    displayListItems.length === 0 &&
    !showGlimmerHero &&
    heroPartition.heroThreadKeys.size === 0
  ) {
    return (
      <ScreenContent surface="screen">
        <View className="flex-1" style={{ paddingBottom: insets.bottom }}>
          {isRainyWindow ? <RainyWindowBackground appearance={themeAppearance} /> : null}
          {v2ListHeader}
          <View className="flex-1 items-center justify-center px-4">{v2ListEmpty}</View>
        </View>
      </ScreenContent>
    );
  }

  return (
    <View className={containerClassName} style={homeGroupedLightCanvasStyle}>
      <ScreenContent surface="screen">
        <View
          className={cn("flex-1", !isRainyWindow && Platform.OS !== "android" && contentBackground)}
          style={homeGroupedLightCanvasStyle}
        >
          {isRainyWindow ? <RainyWindowBackground appearance={themeAppearance} /> : null}
          <SwipeableScrollGateProvider enabled={swipeEnabled} activation={swipeRowActivation}>
            <GestureDetector gesture={homeScrollGesture}>
              <AnimatedLegendList
                itemLayoutAnimation={THREAD_LIST_ROW_LAYOUT}
                ref={listRef}
                onLoad={() => {
                  settleLaunchSplashHomeRows();
                  activateVisibleRows(displayListItems);
                }}
                onTouchStart={(event) => trackListTouches(event, true)}
                onTouchEnd={(event) => trackListTouches(event, false)}
                onTouchCancel={(event) => trackListTouches(event, false)}
                renderScrollComponent={Platform.OS === "ios" ? renderHomeScrollView : undefined}
                data={displayListItems}
                renderItem={renderV2Item}
                keyExtractor={v2KeyExtractor}
                getItemType={(item) => item.type}
                itemsAreEqual={threadListV2ListItemsAreEqual}
                estimatedItemSize={ESTIMATED_THREAD_LIST_V2_ROW_HEIGHT}
                drawDistance={THREAD_LIST_V2_DRAW_DISTANCE}
                recycleItems
                extraData={v2ExtraData}
                ListHeaderComponent={v2ListHeader}
                // Lifted above the rows so an iOS filter menu's dismissal morph is not covered.
                ListHeaderComponentStyle={{ zIndex: 1 }}
                ListFooterComponent={
                  effectiveSettledShelfExpanded && threadListV2Layout.hiddenSettledCount > 0 ? (
                    <ThreadListV2ShowMoreRow
                      hiddenCount={threadListV2Layout.hiddenSettledCount}
                      {...(olderSettledShelf.loading
                        ? { state: "loading" as const }
                        : olderSettledShelf.failed
                          ? { state: "failed" as const }
                          : {})}
                      onPress={() => {
                        olderSettledShelf.retry();
                        showMoreSettled();
                      }}
                    />
                  ) : null
                }
                ListEmptyComponent={
                  hasAnyThreads &&
                  showGlimmerHero &&
                  (heroPartition.heroThreadKeys.size > 0 ||
                    (v2ScopedProjectGroup === null && selectedEnvironmentLabel === null))
                    ? (homeHeroFallbackEmpty ?? v2ListEmpty)
                    : v2ListEmpty
                }
                style={{ flex: 1 }}
                automaticallyAdjustsScrollIndicatorInsets={Platform.OS === "ios"}
                contentInsetAdjustmentBehavior="never"
                contentInset={Platform.OS === "ios" ? { top: contentTopInset } : undefined}
                initialScrollOffset={
                  initialScrollOffset > 0 ? initialScrollOffset - contentTopInset : undefined
                }
                showsVerticalScrollIndicator={false}
                keyboardDismissMode="on-drag"
                keyboardShouldPersistTaps="handled"
                {...scrollGateHandlers}
                scrollEventThrottle={16}
                contentContainerStyle={{
                  paddingLeft:
                    (contentSideInsets?.left ?? 0) + (sidebarSurface ? 8 : 0) + androidListGutter,
                  paddingRight:
                    (contentSideInsets?.right ?? 0) + (sidebarSurface ? 8 : 0) + androidListGutter,
                  paddingBottom:
                    Platform.OS === "ios"
                      ? iosBottomClearance
                      : (workspace?.bottomClearance ??
                        Math.max(insets.bottom, 16) +
                          (Platform.OS === "android" ? fabClearance : 88)),
                }}
              />
            </GestureDetector>
          </SwipeableScrollGateProvider>
          {isRainyWindow && !sidebarSurface ? (
            <HomeBottomFeatherFade
              color={getGlimmerDepthTokens(themeAppearance, themeVariables).bg}
              height={Math.max(84, (workspace?.bottomClearance ?? insets.bottom + 72) * 0.9)}
            />
          ) : null}
        </View>
      </ScreenContent>
    </View>
  );
}
