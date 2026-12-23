import { useAtomValue } from "@effect/atom-react";
import { LegendList, type LegendListRenderItemProps } from "@legendapp/list/react-native";
import { CommonActions, StackActions, useNavigation } from "@react-navigation/native";
import { displayThreadTitle } from "@t3tools/client-runtime/operations";
import { scopeProject, scopeThreadShell } from "@t3tools/client-runtime/state/shell";
import * as Haptics from "expo-haptics";
import { useGT, useMessages } from "gt-react-native";
import { useMemo, useCallback, useState } from "react";
import {
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  Easing,
  FadeIn,
  FadeOut,
  runOnJS,
  SlideInLeft,
  SlideOutLeft,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Circle, Path, Rect } from "react-native-svg";

import { ProviderIcon } from "../../../components/ProviderIcon";
import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { GlimmerBrandStar, NeutralStatusMark } from "../../../components/ui/NeutralStatusMark";
import { useUnreadFileTransferCount } from "../../../custom/useFileTransferBadge";
import { useMailButlerUnreadCount } from "../../../custom/useMailButlerBadge";
import { useReduceMotionEnabled } from "../../../lib/appState";
import { NativeScrollView } from "../../../native/NativeScrollViewMarker";
import { useHardwareBack } from "../../../lib/backHandler";
import { useNowMinuteMs } from "../../../lib/clock";
import { GLIMMER_TABULAR_NUM_STYLE } from "../../../lib/glimmerDepthSurface";
import { useGlimmerDepthTokens } from "../../../lib/useGlimmerDepthTokens";
import {
  buildMobileMachineContext,
  resolveProjectGroupMachineLabel,
  resolveSingleMachineLabel,
} from "../../../lib/machineLabels";
import { useProjects, useThreadShells } from "../../../state/entities";
import { useEnvironments } from "../../../state/environments";
import { environmentPresentations } from "../../../state/presentation";
import { useArchivedThreadSnapshots } from "../../archive/useArchivedThreadSnapshots";
import {
  resolveOverviewThreadProviderVisual,
  type OverviewProjectLike,
} from "../../home/overviewActivity";
import { useAppearancePreferences } from "../../settings/appearance/AppearancePreferencesProvider";
import { openSettings } from "../../settings/settings-navigation";
import { useAdaptiveWorkspaceLayout } from "../adaptive-workspace-context";
import {
  WORKSPACE_TAB_LABELS,
  useEnabledNavigationTabs,
  usePrimaryWorkspaceTabs,
} from "./navigation-tabs";
import { connectedFeatures } from "./optional-features";
import { useSelectWorkspaceDetail } from "./useSelectWorkspaceDetail";
import { useSelectWorkspaceTab } from "./useSelectWorkspaceTab";
import {
  buildDrawerThreadSummary,
  DRAWER_FILTER_ORDER,
  DRAWER_PRIMARY_ENTRIES,
  drawerMoreEntries,
  type DrawerFilterId,
  type DrawerGroupMode,
  type DrawerEntryId,
  type DrawerThreadItem,
} from "./workspace-drawer-model";
import { useWorkspaceDrawer } from "./WorkspaceDrawerContext";

const PRIMARY_ENTRIES = [
  DRAWER_PRIMARY_ENTRIES[0],
  { id: "mail", icon: "envelope.badge" },
  ...DRAWER_PRIMARY_ENTRIES.slice(1),
] as const;
type SidebarEntryId = DrawerEntryId | (typeof PRIMARY_ENTRIES)[number]["id"];

const DRAWER_MAX_WIDTH = 324;
const DRAWER_EASE = Easing.bezier(0.22, 1, 0.36, 1);
const SCRIM_ENTER = FadeIn.duration(200);
const SCRIM_EXIT = FadeOut.duration(180);
const PANEL_ENTER = SlideInLeft.duration(280).easing(DRAWER_EASE);
const PANEL_EXIT = SlideOutLeft.duration(220).easing(DRAWER_EASE);

type DrawerListRow =
  | {
      readonly kind: "group-header";
      readonly key: string;
      readonly groupId: string;
      readonly title: string;
      readonly count: number;
      readonly machineLabel: string | null;
      readonly isFirst: boolean;
    }
  | {
      readonly kind: "thread";
      readonly key: string;
      readonly item: DrawerThreadItem;
    };

const drawerRowKeyExtractor = (row: DrawerListRow) => row.key;
const drawerRowItemType = (row: DrawerListRow) => row.kind;

export interface WorkspaceSidebarDrawerProps {
  readonly activePathname: string;
  readonly activeRouteName?: string | undefined;
}

export function WorkspaceSidebarDrawer(props: WorkspaceSidebarDrawerProps) {
  const drawer = useWorkspaceDrawer();
  const { width: windowWidth } = useWindowDimensions();
  const reduceMotion = useReduceMotionEnabled();
  const isOpen = drawer?.isOpen === true;
  const drawerWidth = Math.min(DRAWER_MAX_WIDTH, Math.max(280, windowWidth - 52));

  useHardwareBack(isOpen, () => {
    drawer?.closeDrawer();
    return true;
  });

  if (!isOpen || !drawer) return null;

  return (
    <View
      testID="workspace-sidebar-drawer-overlay"
      style={[StyleSheet.absoluteFill, { zIndex: 100, elevation: 24 }]}
      pointerEvents="auto"
    >
      <WorkspaceSidebarDrawerOverlay
        activePathname={props.activePathname}
        activeRouteName={props.activeRouteName}
        drawerWidth={drawerWidth}
        reduceMotion={reduceMotion}
        onClose={drawer.closeDrawer}
      />
    </View>
  );
}

function createDrawerPanGesture(input: {
  readonly drawerWidth: number;
  readonly translateX: SharedValue<number>;
  readonly onSwipeClose: () => void;
}) {
  const { drawerWidth, translateX, onSwipeClose } = input;
  return Gesture.Pan()
    .activeOffsetX(-12)
    .failOffsetX(12)
    .failOffsetY([-12, 12])
    .onUpdate((event) => {
      translateX.value = Math.min(0, Math.max(-drawerWidth, event.translationX));
    })
    .onFinalize((event, success) => {
      const shouldClose =
        success && (event.translationX < -drawerWidth * 0.28 || event.velocityX < -550);
      if (shouldClose) {
        translateX.value = withTiming(
          -drawerWidth,
          { duration: 160, easing: DRAWER_EASE },
          (finished) => {
            if (finished) runOnJS(onSwipeClose)();
          },
        );
      } else {
        translateX.value = withSpring(0, { damping: 24, stiffness: 260, overshootClamping: true });
      }
    });
}

function WorkspaceSidebarDrawerOverlay(props: {
  readonly activePathname: string;
  readonly activeRouteName?: string | undefined;
  readonly drawerWidth: number;
  readonly reduceMotion: boolean;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const { themeAppearance } = useAppearancePreferences();
  const tokens = useGlimmerDepthTokens(themeAppearance);
  const translateX = useSharedValue(0);
  const { drawerWidth, onClose } = props;

  const finishCloseFromSwipe = useCallback(() => {
    void Haptics.selectionAsync().catch(() => undefined);
    onClose();
  }, [onClose]);

  // Pan left on the open drawer to dismiss it smoothly without ever touching edge swipe-back when closed.
  const panGesture = useMemo(
    () =>
      createDrawerPanGesture({
        drawerWidth,
        translateX,
        onSwipeClose: finishCloseFromSwipe,
      }),
    [drawerWidth, translateX, finishCloseFromSwipe],
  );

  const panelAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.value }],
  }));

  const scrimAnimatedStyle = useAnimatedStyle(() => ({
    opacity: Math.max(0, Math.min(1, 1 + translateX.value / Math.max(1, drawerWidth))),
  }));

  return (
    <View style={StyleSheet.absoluteFill}>
      <Animated.View
        entering={props.reduceMotion ? undefined : SCRIM_ENTER}
        exiting={props.reduceMotion ? undefined : SCRIM_EXIT}
        style={StyleSheet.absoluteFill}
      >
        <Animated.View
          style={[StyleSheet.absoluteFill, { backgroundColor: tokens.scrim }, scrimAnimatedStyle]}
        >
          <Pressable
            testID="workspace-drawer-scrim"
            accessibilityRole="button"
            accessibilityLabel={gt("Close sidebar drawer")}
            style={StyleSheet.absoluteFill}
            onPress={props.onClose}
          />
        </Animated.View>
      </Animated.View>

      <Animated.View
        entering={props.reduceMotion ? undefined : PANEL_ENTER}
        exiting={props.reduceMotion ? undefined : PANEL_EXIT}
        style={{ width: drawerWidth, height: "100%" }}
      >
        <GestureDetector gesture={panGesture}>
          <Animated.View
            testID="workspace-sidebar-drawer-panel"
            style={[
              {
                width: props.drawerWidth,
                height: "100%",
                backgroundColor: tokens.drawerBg,
                borderTopRightRadius: 28,
                borderBottomRightRadius: 28,
                overflow: "hidden",
                shadowColor: "#0F1724",
                shadowOpacity: tokens.isDark ? 0.52 : 0.16,
                shadowRadius: 24,
                shadowOffset: { width: 10, height: 0 },
                elevation: 18,
              },
              panelAnimatedStyle,
            ]}
          >
            <WorkspaceSidebarContent
              mode="drawer"
              activePathname={props.activePathname}
              activeRouteName={props.activeRouteName}
              onNavigateDone={props.onClose}
            />
          </Animated.View>
        </GestureDetector>
      </Animated.View>
    </View>
  );
}

export function WorkspaceSidebarContent(props: {
  readonly mode: "drawer" | "pinned";
  readonly activePathname?: string | undefined;
  readonly activeRouteName?: string | undefined;
  readonly selectedThreadKey?: string | null | undefined;
  readonly onNavigateDone?: (() => void) | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const threadsLabel = m(WORKSPACE_TAB_LABELS.threads);
  const insets = useSafeAreaInsets();
  const navigation = useNavigation();
  const { startNewTask, layout, setPrimarySidebarVisible } = useAdaptiveWorkspaceLayout();
  const primaryTabs = usePrimaryWorkspaceTabs();
  const selectTab = useSelectWorkspaceTab();
  const selectDetail = useSelectWorkspaceDetail();
  const { themeAppearance } = useAppearancePreferences();
  const tokens = useGlimmerDepthTokens(themeAppearance);

  const [moreExpanded, setMoreExpanded] = useState(false);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<DrawerFilterId>("all");
  const [groupMode, setGroupMode] = useState<DrawerGroupMode>("project");

  const nowMs = useNowMinuteMs(true);
  const threads = useThreadShells();
  const projects = useProjects();
  const { environments } = useEnvironments();
  const moreEntries = drawerMoreEntries(connectedFeatures(environments));
  const hasUnreadTransfer = useUnreadFileTransferCount(true);
  const mailUnread = useMailButlerUnreadCount(useEnabledNavigationTabs().includes("mail"));
  const presentationsWithProviders = useAtomValue(
    environmentPresentations.presentationsWithProvidersAtom,
  );

  const showArchived = filter === "archived";
  const archivedEnvIds = showArchived ? environments.map((env) => env.environmentId) : [];
  const archivedSnapshots = useArchivedThreadSnapshots(archivedEnvIds, showArchived);

  const projectByKey = new Map<string, OverviewProjectLike>();
  for (const project of projects) {
    projectByKey.set(`${String(project.environmentId)}:${String(project.id)}`, project);
  }
  const archivedThreadsFromSnapshots = archivedSnapshots.snapshots.flatMap((entry) => {
    for (const rawProject of entry.snapshot.projects) {
      const scoped = scopeProject(entry.environmentId, rawProject);
      const key = `${String(scoped.environmentId)}:${String(scoped.id)}`;
      if (!projectByKey.has(key)) projectByKey.set(key, scoped);
    }
    return entry.snapshot.threads
      .filter((thread) => thread.archivedAt !== null)
      .map((thread) => scopeThreadShell(entry.environmentId, thread));
  });

  const machineContext = buildMobileMachineContext(
    environments,
    [...threads, ...archivedThreadsFromSnapshots].map((thread) => thread.environmentId),
  );

  const summary = buildDrawerThreadSummary({
    threads,
    archivedThreads: archivedThreadsFromSnapshots,
    projectByKey,
    environmentLabelById: machineContext.environmentLabelById,
    noProjectLabel: gt("No project"),
    timeBucketLabels: {
      today: gt("Today"),
      yesterday: gt("Yesterday"),
      last7Days: gt("Last 7 days"),
      earlier: gt("Earlier"),
    },
    filter,
    groupMode,
    query,
    nowMs,
  });

  const activeThreadMatch = props.activePathname
    ? /^\/threads\/([^/]+)\/([^/?#]+)/.exec(props.activePathname)
    : null;
  const activeThreadKey =
    props.selectedThreadKey ??
    (activeThreadMatch
      ? `${decodeURIComponent(activeThreadMatch[1]!)}:${decodeURIComponent(activeThreadMatch[2]!)}`
      : null);

  const connectedEnvironments = machineContext.connectedComputerEnvironments;
  const primaryEnvironmentId = machineContext.primaryEnvironmentId;
  const displayedHostEnvironments =
    machineContext.computerEnvironments.length > 0
      ? machineContext.computerEnvironments
      : environments;
  const hostSubtitle = displayedHostEnvironments
    .slice(0, 2)
    .map((env) => {
      const name = env.label ?? "";
      return env.connection?.phase === "connected"
        ? gt("{name} online", { name })
        : gt("{name} offline", { name });
    })
    .join(" · ");

  const navigateAndClose = (action: () => void) => {
    Keyboard.dismiss();
    void Haptics.selectionAsync().catch(() => undefined);
    props.onNavigateDone?.();
    if (props.mode === "pinned" && layout.variant === "medium") {
      setPrimarySidebarVisible(false);
    }
    action();
  };

  const handleOpenThreads = () => {
    navigateAndClose(() => {
      selectTab("threads");
    });
  };

  const handleOpenAssistants = () => {
    navigateAndClose(() => {
      selectTab("assistants");
    });
  };

  const handleOpenEntry = (entryId: SidebarEntryId) => {
    navigateAndClose(() => {
      switch (entryId) {
        case "discussionRoom":
          navigation.navigate(
            "DiscussionRoom",
            primaryEnvironmentId ? { environmentId: String(primaryEnvironmentId) } : {},
          );
          return;
        case "usage":
          if (primaryTabs.includes("usage")) selectTab("usage");
          else openSettings(navigation, "SettingsUsage");
          return;
        case "aiGuard":
          if (primaryTabs.includes("aiGuard")) selectTab("aiGuard");
          else openSettings(navigation, "SettingsGuard");
          return;
        case "fileTransfer":
          if (primaryTabs.includes("fileTransfer")) {
            selectTab("fileTransfer");
            return;
          }
          navigation.navigate(
            "FileTransfer",
            primaryEnvironmentId ? { environmentId: String(primaryEnvironmentId) } : undefined,
          );
          return;
        case "mail":
          if (primaryTabs.includes("mail")) {
            selectTab("mail");
            return;
          }
          navigation.dispatch(StackActions.push("Mail"));
          return;
        case "scheduledTasks":
          openSettings(navigation, "SettingsScheduledTasks");
          return;
        case "workflows":
          navigation.navigate("Workflows");
          return;
        case "systemMetrics":
          navigation.dispatch(
            CommonActions.navigate({
              name: "SystemMetrics",
              params: primaryEnvironmentId
                ? { environmentId: String(primaryEnvironmentId) }
                : undefined,
            }),
          );
          return;
        case "pullRequests":
          selectTab("pullRequests");
          return;
        case "issues":
          selectTab("issues");
          return;
      }
    });
  };

  const handleSelectThread = (item: DrawerThreadItem) => {
    navigateAndClose(() => {
      selectDetail({
        name: "Thread",
        params: {
          environmentId: String(item.thread.environmentId),
          threadId: String(item.thread.id),
        },
      });
    });
  };

  const entryLabelOf = (entryId: SidebarEntryId): string => {
    switch (entryId) {
      case "discussionRoom":
        return gt("Group chat", { $context: "mobile drawer more tile" });
      case "usage":
        return gt("Quota", { $context: "navigation tab, provider usage limits" });
      case "aiGuard":
        return gt("Guard", { $context: "AI account guard navigation tab" });
      case "fileTransfer":
        return gt("Transfer", { $context: "mobile drawer more tile" });
      case "mail":
        return gt("Mail", { $context: "navigation tab, mail client" });
      case "scheduledTasks":
        return gt("Schedule", { $context: "mobile drawer more tile" });
      case "workflows":
        return gt("Workflows", { $context: "mobile drawer more tile" });
      case "systemMetrics":
        return gt("Metrics", { $context: "mobile drawer more tile" });
      case "pullRequests":
        return gt("Pull requests", { $context: "mobile drawer more tile" });
      case "issues":
        return gt("Issues", { $context: "mobile drawer more tile" });
    }
  };

  const filterLabelOf = (id: DrawerFilterId): string => {
    switch (id) {
      case "approval":
        return gt("Waiting for approval");
      case "all":
        return gt("All");
      case "running":
        return gt("In progress");
      case "subtasks":
        return gt("Subtasks");
      case "archived":
        return gt("Archived", { $context: "drawer thread filter" });
    }
  };

  const drawerListRows: DrawerListRow[] = [];
  summary.groups.forEach((group, groupIndex) => {
    const projectMachineLabel =
      groupMode === "project"
        ? resolveProjectGroupMachineLabel(
            {
              environmentIds: group.items.map((item) => item.thread.environmentId),
              context: machineContext,
            },
            m,
          )
        : null;
    drawerListRows.push({
      kind: "group-header",
      key: `group:${group.id}`,
      groupId: group.id,
      title: group.title,
      count: group.items.length,
      machineLabel: projectMachineLabel,
      isFirst: groupIndex === 0,
    });
    for (const item of group.items) {
      drawerListRows.push({
        kind: "thread",
        key: `thread:${item.key}`,
        item,
      });
    }
  });

  const drawerListExtraData = {
    groupMode,
    activeThreadKey,
    themeAppearance,
    presentationsWithProviders,
    machineContext,
  };

  const drawerEmptyComponent =
    filter === "archived" && archivedSnapshots.isLoading && summary.groups.length === 0 ? (
      <View style={{ paddingVertical: 24, alignItems: "center", gap: 8 }}>
        <AppActivityIndicator />
        <Text style={{ fontSize: 13, color: tokens.t3 }}>{gt("Loading archived sessions…")}</Text>
      </View>
    ) : (
      <View style={{ paddingVertical: 24, alignItems: "center" }}>
        <Text style={{ fontSize: 13, color: tokens.t3 }}>
          {filter === "archived" ? gt("No archived sessions") : gt("No matching sessions")}
        </Text>
      </View>
    );

  const renderDrawerRow = ({ item: row }: LegendListRenderItemProps<DrawerListRow>) => {
    if (row.kind === "group-header") {
      return (
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
            paddingHorizontal: 10,
            paddingTop: row.isFirst ? 0 : 10,
            paddingBottom: 4,
          }}
        >
          <View
            style={{
              flex: 1,
              minWidth: 0,
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
            }}
          >
            <Text
              numberOfLines={1}
              style={{
                fontSize: 13,
                fontWeight: "600",
                color: tokens.t3,
                flexShrink: 1,
              }}
            >
              {row.title}
            </Text>
            {row.machineLabel ? (
              <View
                testID={`drawer-group-machine-${row.groupId}`}
                style={{
                  flexShrink: 1,
                  paddingHorizontal: 6,
                  paddingVertical: 1,
                  borderRadius: 9999,
                  backgroundColor: tokens.sheet2,
                }}
              >
                <Text
                  numberOfLines={1}
                  maxFontSizeMultiplier={1.25}
                  style={{ fontSize: 11, fontWeight: "500", color: tokens.t2 }}
                >
                  {row.machineLabel}
                </Text>
              </View>
            ) : null}
          </View>
          <Text
            style={[
              GLIMMER_TABULAR_NUM_STYLE,
              { fontSize: 13, fontWeight: "500", color: tokens.t3, flexShrink: 0 },
            ]}
          >
            {row.count}
          </Text>
        </View>
      );
    }

    const { item } = row;
    const selected = activeThreadKey === item.key;
    const providers =
      presentationsWithProviders.get(item.thread.environmentId)?.serverConfig?.providers ?? [];
    const visual = resolveOverviewThreadProviderVisual(providers, item.thread);
    const machineLabel = resolveSingleMachineLabel(
      { environmentId: item.thread.environmentId, context: machineContext },
      m,
    );
    return (
      <Pressable
        testID={`drawer-thread-row-${item.key}`}
        accessibilityRole="button"
        accessibilityState={{ selected }}
        onPress={() => handleSelectThread(item)}
        style={({ pressed }) => ({
          minHeight: 44,
          paddingHorizontal: 10,
          paddingVertical: 7,
          borderRadius: 13,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          backgroundColor: selected ? tokens.selectedBg : pressed ? tokens.sheet2 : "transparent",
        })}
      >
        <View
          style={{
            flex: 1,
            minWidth: 0,
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
          }}
        >
          <NeutralStatusMark kind={item.statusKind} appearance={themeAppearance} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text
              numberOfLines={1}
              style={{
                fontSize: 15,
                fontWeight: selected ? "500" : "400",
                color: tokens.t1,
              }}
            >
              {displayThreadTitle(item.thread.title, m)}
            </Text>
            {groupMode === "time" ? (
              <Text
                testID={`drawer-thread-project-${item.key}`}
                numberOfLines={1}
                style={{ fontSize: 11, color: tokens.t3 }}
              >
                {machineLabel
                  ? `${item.projectGroupTitle} · ${machineLabel}`
                  : item.projectGroupTitle}
              </Text>
            ) : null}
          </View>
        </View>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            flexShrink: 0,
            maxWidth: 126,
          }}
        >
          {groupMode === "project" && machineLabel ? (
            <Text
              testID={`drawer-thread-machine-${item.key}`}
              numberOfLines={1}
              maxFontSizeMultiplier={1.25}
              style={{
                fontSize: 11,
                color: tokens.t3,
                flexShrink: 1,
              }}
            >
              {machineLabel}
            </Text>
          ) : null}
          <ProviderIcon provider={visual.provider} iconUrl={visual.iconUrl} size={16} />
        </View>
      </Pressable>
    );
  };

  const drawerHeader = (
    <>
      <View
        style={{
          gap: 2,
          paddingBottom: 8,
          marginBottom: 10,
          borderBottomWidth: 1,
          borderBottomColor: tokens.line,
        }}
      >
        <Pressable
          testID="drawer-nav-overview"
          accessibilityRole="button"
          accessibilityLabel={
            summary.approvalCount > 0
              ? gt("Threads, {count} waiting for approval", { count: summary.approvalCount })
              : threadsLabel
          }
          onPress={handleOpenThreads}
          style={({ pressed }) => ({
            minHeight: 44,
            paddingHorizontal: 10,
            borderRadius: 13,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
            backgroundColor: pressed ? tokens.sheet2 : "transparent",
          })}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            <Svg width={18} height={18} viewBox="0 0 20 20" fill="none">
              <Rect
                x={3}
                y={3}
                width={5.8}
                height={5.8}
                rx={1.6}
                stroke={tokens.t2}
                strokeWidth={1.55}
              />
              <Rect
                x={11.2}
                y={3}
                width={5.8}
                height={5.8}
                rx={1.6}
                stroke={tokens.t2}
                strokeWidth={1.55}
              />
              <Rect
                x={3}
                y={11.2}
                width={5.8}
                height={5.8}
                rx={1.6}
                stroke={tokens.t2}
                strokeWidth={1.55}
              />
              <Rect
                x={11.2}
                y={11.2}
                width={5.8}
                height={5.8}
                rx={1.6}
                stroke={tokens.t2}
                strokeWidth={1.55}
              />
            </Svg>
            <Text style={{ fontSize: 15, fontWeight: "500", color: tokens.t1 }}>
              {threadsLabel}
            </Text>
          </View>
          {summary.approvalCount > 0 ? (
            <View
              testID="drawer-overview-pending-badge"
              style={{
                minWidth: 22,
                minHeight: 22,
                paddingHorizontal: 7,
                paddingVertical: 2,
                borderRadius: 9999,
                backgroundColor: tokens.inv,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text
                maxFontSizeMultiplier={1.25}
                style={[
                  GLIMMER_TABULAR_NUM_STYLE,
                  { fontSize: 12, fontWeight: "600", color: tokens.invInk },
                ]}
              >
                {summary.approvalCount}
              </Text>
            </View>
          ) : null}
        </Pressable>

        <Pressable
          testID="drawer-nav-assistants"
          accessibilityRole="button"
          accessibilityLabel={gt("Assistants")}
          onPress={handleOpenAssistants}
          style={({ pressed }) => ({
            minHeight: 44,
            paddingHorizontal: 10,
            borderRadius: 13,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
            backgroundColor: pressed ? tokens.sheet2 : "transparent",
          })}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            <Svg width={18} height={18} viewBox="0 0 20 20" fill="none">
              <Path
                d="M10 3v2M5.5 7.5h9a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2Z"
                stroke={tokens.t2}
                strokeWidth={1.55}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <Circle cx={8} cy={11.2} r={1} fill={tokens.t2} />
              <Circle cx={12} cy={11.2} r={1} fill={tokens.t2} />
            </Svg>
            <Text style={{ fontSize: 15, fontWeight: "500", color: tokens.t1 }}>
              {gt("Assistants")}
            </Text>
          </View>
        </Pressable>

        {PRIMARY_ENTRIES.map(({ id: entryId, icon }) => (
          <Pressable
            key={entryId}
            testID={`drawer-nav-${entryId}`}
            accessibilityRole="button"
            accessibilityLabel={
              entryId === "mail" && mailUnread > 0
                ? `${entryLabelOf(entryId)}, ${gt("{count} unread", { count: mailUnread })}`
                : entryLabelOf(entryId)
            }
            onPress={() => handleOpenEntry(entryId)}
            style={({ pressed }) => ({
              minHeight: 44,
              paddingHorizontal: 10,
              borderRadius: 13,
              flexDirection: "row",
              alignItems: "center",
              gap: 10,
              backgroundColor: pressed ? tokens.sheet2 : "transparent",
            })}
          >
            <SymbolView name={icon} size={18} tintColor={tokens.t2} type="monochrome" />
            <Text style={{ fontSize: 15, fontWeight: "500", color: tokens.t1 }}>
              {entryLabelOf(entryId)}
            </Text>
            {entryId === "fileTransfer" && hasUnreadTransfer ? (
              <NeutralStatusMark kind="unread" appearance={themeAppearance} size={10} />
            ) : null}
            {entryId === "mail" && mailUnread > 0 ? (
              <View
                style={{
                  marginLeft: "auto",
                  minWidth: 22,
                  minHeight: 22,
                  paddingHorizontal: 7,
                  borderRadius: 9999,
                  backgroundColor: tokens.inv,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Text
                  maxFontSizeMultiplier={1.25}
                  style={[
                    GLIMMER_TABULAR_NUM_STYLE,
                    { fontSize: 12, fontWeight: "600", color: tokens.invInk },
                  ]}
                >
                  {mailUnread}
                </Text>
              </View>
            ) : null}
          </Pressable>
        ))}

        {moreEntries.length > 0 ? (
          <>
            <Pressable
              testID="drawer-nav-more-toggle"
              accessibilityRole="button"
              accessibilityState={{ expanded: moreExpanded }}
              accessibilityLabel={gt("More")}
              onPress={() => {
                void Haptics.selectionAsync().catch(() => undefined);
                setMoreExpanded((current) => !current);
              }}
              style={({ pressed }) => ({
                minHeight: 44,
                paddingHorizontal: 10,
                borderRadius: 13,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
                backgroundColor: moreExpanded || pressed ? tokens.surfaceSubtle : "transparent",
              })}
            >
              <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                <SymbolView name="ellipsis" size={18} tintColor={tokens.t2} type="monochrome" />
                <Text style={{ fontSize: 15, fontWeight: "500", color: tokens.t1 }}>
                  {gt("More")}
                </Text>
              </View>
              <SymbolView
                name={moreExpanded ? "chevron.down" : "chevron.right"}
                size={14}
                tintColor={tokens.t3}
                type="monochrome"
              />
            </Pressable>

            {moreExpanded ? (
              <View
                testID="drawer-more-entries"
                style={{
                  flexDirection: "row",
                  flexWrap: "wrap",
                  gap: 6,
                  paddingHorizontal: 2,
                  paddingTop: 6,
                  paddingBottom: 2,
                }}
              >
                {moreEntries.map((entry) => (
                  <Pressable
                    key={entry.id}
                    testID={`drawer-more-${entry.id}`}
                    accessibilityRole="button"
                    accessibilityLabel={entryLabelOf(entry.id)}
                    onPress={() => handleOpenEntry(entry.id)}
                    style={({ pressed }) => ({
                      flexGrow: 1,
                      flexBasis: "47%",
                      minHeight: 44,
                      paddingHorizontal: 12,
                      borderRadius: 12,
                      backgroundColor: pressed ? tokens.selectedBg : tokens.surfaceSubtle,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 8,
                    })}
                  >
                    <SymbolView
                      name={entry.icon}
                      size={15}
                      tintColor={tokens.t2}
                      type="monochrome"
                    />
                    <Text
                      numberOfLines={1}
                      style={{ fontSize: 15, fontWeight: "500", color: tokens.t1, flexShrink: 1 }}
                    >
                      {entryLabelOf(entry.id)}
                    </Text>
                  </Pressable>
                ))}
              </View>
            ) : null}
          </>
        ) : null}
      </View>

      {/* Search input (16px font, 44px height, 14px radius) */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          height: 44,
          borderRadius: 14,
          backgroundColor: tokens.sheet2,
          paddingHorizontal: 13,
          gap: 8,
          marginBottom: 8,
        }}
      >
        <Svg width={15} height={15} viewBox="0 0 16 16" fill="none">
          <Circle cx={7.2} cy={7.2} r={4.8} stroke={tokens.t3} strokeWidth={1.55} />
          <Path d="m11 11 3 3" stroke={tokens.t3} strokeWidth={1.55} strokeLinecap="round" />
        </Svg>
        <TextInput
          testID="drawer-search-input"
          value={query}
          onChangeText={setQuery}
          placeholder={gt("Search sessions or subtasks")}
          placeholderTextColor={tokens.t3}
          returnKeyType="search"
          clearButtonMode="while-editing"
          style={{
            flex: 1,
            fontSize: 17,
            color: tokens.t1,
            paddingVertical: 0,
          }}
        />
      </View>

      {/* Filter chips: 等你批准 N / 全部 / 进行中 / 子任务 / 已归档 */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={{ flexGrow: 0, marginBottom: 4, marginHorizontal: -14 }}
        contentContainerStyle={{
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          paddingHorizontal: 14,
          paddingVertical: 0,
        }}
      >
        {DRAWER_FILTER_ORDER.map((id) => {
          const active = filter === id;
          const showCount = id === "approval" && summary.approvalCount > 0;
          return (
            <Pressable
              key={id}
              testID={`drawer-filter-${id}`}
              accessibilityRole="button"
              accessibilityLabel={
                showCount ? `${filterLabelOf(id)} ${summary.approvalCount}` : filterLabelOf(id)
              }
              accessibilityState={{ selected: active }}
              onPress={() => {
                void Haptics.selectionAsync().catch(() => undefined);
                setFilter(id);
              }}
              style={({ pressed }) => ({
                minHeight: 44,
                justifyContent: "center",
                opacity: pressed ? 0.72 : 1,
              })}
            >
              <View
                style={{
                  minHeight: 30,
                  paddingHorizontal: 10,
                  paddingVertical: 5,
                  borderRadius: 9999,
                  backgroundColor: active ? tokens.chipActiveBg : tokens.sheet2,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 4,
                }}
              >
                <Text
                  numberOfLines={1}
                  maxFontSizeMultiplier={1.25}
                  style={{
                    fontSize: 13,
                    fontWeight: "500",
                    color: active ? tokens.chipActiveFg : tokens.t2,
                  }}
                >
                  {filterLabelOf(id)}
                </Text>
                {showCount ? (
                  <Text
                    maxFontSizeMultiplier={1.25}
                    style={[
                      GLIMMER_TABULAR_NUM_STYLE,
                      {
                        fontSize: 11,
                        fontWeight: "600",
                        color: active ? tokens.chipActiveFg : tokens.t1,
                      },
                    ]}
                  >
                    {summary.approvalCount}
                  </Text>
                ) : null}
              </View>
            </Pressable>
          );
        })}
      </ScrollView>

      {/* Group mode bar: 分组方式 [按项目 | 按时间] */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingHorizontal: 2,
          paddingBottom: 6,
        }}
      >
        <Text maxFontSizeMultiplier={1.3} style={{ fontSize: 13, color: tokens.t3 }}>
          {gt("Group by")}
        </Text>
        <View
          style={{
            flexDirection: "row",
            backgroundColor: tokens.sheet2,
            borderRadius: 11,
            padding: 2,
            gap: 2,
          }}
        >
          {(["project", "time"] as const).map((mode) => {
            const selected = groupMode === mode;
            return (
              <Pressable
                key={mode}
                testID={`drawer-group-${mode}`}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => undefined);
                  setGroupMode(mode);
                }}
                style={({ pressed }) => ({
                  minHeight: 32,
                  paddingHorizontal: 10,
                  paddingVertical: 5,
                  borderRadius: 9,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: selected ? tokens.sheet : "transparent",
                  opacity: pressed ? 0.72 : 1,
                })}
              >
                <Text
                  maxFontSizeMultiplier={1.25}
                  style={{
                    fontSize: 13,
                    fontWeight: selected ? "500" : "400",
                    color: selected ? tokens.t1 : tokens.t2,
                  }}
                >
                  {mode === "project" ? gt("By project") : gt("By time")}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
    </>
  );

  return (
    <View
      testID={props.mode === "pinned" ? "workspace-pinned-sidebar" : undefined}
      style={{
        flex: 1,
        backgroundColor: tokens.drawerBg,
        paddingTop: Math.max(insets.top, 12),
        paddingBottom: Math.max(insets.bottom, 10),
        paddingHorizontal: 14,
        ...(props.mode === "pinned"
          ? { borderRightWidth: StyleSheet.hairlineWidth, borderRightColor: tokens.line }
          : null),
      }}
    >
      {/* Top brand + New chat */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingHorizontal: 2,
          paddingBottom: 6,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 7 }}>
          <GlimmerBrandStar size={20} color={tokens.accent} />
          <Text style={{ fontSize: 17, fontWeight: "700", color: tokens.t1, letterSpacing: -0.2 }}>
            {gt("Glimmer", { $context: "app brand name" })}
          </Text>
        </View>

        <Pressable
          testID="drawer-new-thread-btn"
          accessibilityRole="button"
          accessibilityLabel={gt("New chat", {
            $context: "compact drawer button matching 手机-05",
          })}
          onPress={() => navigateAndClose(startNewTask)}
          style={({ pressed }) => ({
            minHeight: 44,
            paddingHorizontal: 13,
            borderRadius: 9999,
            backgroundColor: tokens.sheet2,
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            opacity: pressed ? 0.78 : 1,
          })}
        >
          <Svg width={16} height={16} viewBox="0 0 20 20" fill="none">
            <Path
              d="M11 3.5H5.5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V9"
              stroke={tokens.t1}
              strokeWidth={1.65}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <Path
              d="M15.4 2.8a1.6 1.6 0 0 1 2.2 2.2L10.3 12.3 7.5 13l.7-2.8 7.2-7.4Z"
              stroke={tokens.t1}
              strokeWidth={1.65}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </Svg>
          <Text style={{ fontSize: 15, fontWeight: "500", color: tokens.t1 }}>
            {gt("New chat", { $context: "compact drawer button matching 手机-05" })}
          </Text>
        </Pressable>
      </View>

      {/* Grouped thread list */}
      <LegendList
        renderScrollComponent={NativeScrollView}
        data={drawerListRows}
        renderItem={renderDrawerRow}
        keyExtractor={drawerRowKeyExtractor}
        getItemType={drawerRowItemType}
        estimatedItemSize={46}
        recycleItems
        extraData={drawerListExtraData}
        ListHeaderComponent={drawerHeader}
        ListEmptyComponent={drawerEmptyComponent}
        style={{ flex: 1 }}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 8 }}
      />

      {/* Footer: Fleet strip + Settings */}
      <View
        style={{
          borderTopWidth: 1,
          borderTopColor: tokens.line,
          paddingTop: 10,
          paddingBottom: 2,
        }}
      >
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
            backgroundColor: tokens.sheet2,
            borderRadius: 14,
            paddingVertical: 4,
            paddingLeft: 12,
            paddingRight: 6,
          }}
        >
          <Pressable
            testID="drawer-fleet-button"
            accessibilityRole="button"
            onPress={() => navigateAndClose(() => openSettings(navigation, "SettingsEnvironments"))}
            style={({ pressed }) => ({
              flex: 1,
              minWidth: 0,
              minHeight: 44,
              flexDirection: "row",
              alignItems: "center",
              gap: 8,
              opacity: pressed ? 0.78 : 1,
            })}
          >
            <NeutralStatusMark kind="device" appearance={themeAppearance} size={14} />
            <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
              <Text
                numberOfLines={1}
                style={[
                  GLIMMER_TABULAR_NUM_STYLE,
                  { fontSize: 13, fontWeight: "500", color: tokens.t1, lineHeight: 16 },
                ]}
              >
                {gt("{connected} computers · {running} running", {
                  connected: connectedEnvironments.length,
                  running: summary.runningCount,
                })}
              </Text>
              {hostSubtitle.length > 0 ? (
                <Text numberOfLines={1} style={{ fontSize: 12, color: tokens.t2, lineHeight: 14 }}>
                  {hostSubtitle}
                </Text>
              ) : null}
            </View>
          </Pressable>

          <Pressable
            testID="drawer-settings-button"
            accessibilityRole="button"
            accessibilityLabel={gt("Me", { $context: "personal settings tab" })}
            onPress={() =>
              navigateAndClose(() =>
                navigation.dispatch(CommonActions.navigate({ name: "Settings" })),
              )
            }
            style={({ pressed }) => ({
              minHeight: 44,
              paddingHorizontal: 11,
              borderRadius: 10,
              backgroundColor: tokens.sheet,
              flexDirection: "row",
              alignItems: "center",
              gap: 4,
              opacity: pressed ? 0.78 : 1,
            })}
          >
            <Text style={{ fontSize: 13, fontWeight: "500", color: tokens.t1 }}>
              {gt("Me", { $context: "personal settings tab" })}
            </Text>
            <SymbolView name="chevron.right" size={12} tintColor={tokens.t2} type="monochrome" />
          </Pressable>
        </View>
      </View>
    </View>
  );
}
