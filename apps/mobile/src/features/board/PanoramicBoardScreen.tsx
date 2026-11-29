import type { EnvironmentId } from "@t3tools/contracts";
import { useIsFocused } from "@react-navigation/native";
import * as Option from "effect/Option";
import { useEffect, useMemo, useState } from "react";
import {
  AppState,
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  View,
  type ViewStyle,
} from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText, AppTextInput } from "../../components/ui/AppText";
import { Chip } from "../../components/ui/Chip";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { useBarOverlap } from "../../components/ui/useBarInset";
import {
  resolveCustomServerConnectionFromPrepared,
  type CustomServerConnection,
} from "../../custom/customHttp";
import {
  buildPanoramicBoard,
  fetchSwarmBoardsSnapshot,
  formatBoardRelativeTime,
  type BoardBucket,
  type BoardChildItem,
  type BoardDelegationTree,
  type BoardItem,
  type BoardRange,
  type BoardRelationKind,
  type BoardStatus,
  type BoardSwarmSummary,
} from "../../custom/panoramicBoard";
import { useReduceMotionEnabled } from "../../lib/appState";
import { cn } from "../../lib/cn";
import { useProjects, useThreadShells } from "../../state/entities";
import { useEnvironments } from "../../state/environments";
import { usePreparedConnection } from "../../state/session";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { useWorkspaceTabs } from "../layout/workspace/WorkspaceTabsContext";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { RainyWindowBackground } from "../threads/RainyWindowBackground";

type BoardSegment = "tasks" | "collaboration";

const SEGMENT_OPTIONS: readonly { readonly value: BoardSegment; readonly label: string }[] = [
  { value: "tasks", label: "全部任务" },
  { value: "collaboration", label: "协作追踪" },
];

const RANGE_OPTIONS: readonly { readonly value: BoardRange; readonly label: string }[] = [
  { value: "today", label: "今天" },
  { value: "7d", label: "近 7 天" },
  { value: "30d", label: "近 30 天" },
  { value: "all", label: "全部" },
];

const RELATION_LABELS: Readonly<Record<BoardRelationKind, string>> = {
  subagent: "子代理",
  delegated: "交办任务",
  side_chat: "侧边对话",
  workflow_step: "流程步骤",
  assistant_conversation: "助手对话",
};

const SWARM_POLL_INTERVAL_MS = 4_000;

interface BoardCardSurface {
  readonly isRainyWindow: boolean;
  readonly isDark: boolean;
  readonly cardStyle: ViewStyle | undefined;
  readonly subtleCardStyle: ViewStyle | undefined;
  readonly inputStyle: ViewStyle | undefined;
}

function resolveCardSurface(isRainyWindow: boolean, isDark: boolean): BoardCardSurface {
  if (!isRainyWindow) {
    return {
      isRainyWindow: false,
      isDark,
      cardStyle: undefined,
      subtleCardStyle: undefined,
      inputStyle: undefined,
    };
  }
  return {
    isRainyWindow: true,
    isDark,
    cardStyle: {
      backgroundColor: isDark ? "#181B33D4" : "#F6F2EAD4",
      borderColor: isDark ? "rgba(165, 178, 225, 0.2)" : "rgba(120, 108, 92, 0.16)",
    },
    subtleCardStyle: {
      backgroundColor: isDark ? "#1F2342C4" : "#EFE8DBC8",
      borderColor: isDark ? "rgba(165, 178, 225, 0.16)" : "rgba(120, 108, 92, 0.14)",
    },
    inputStyle: {
      backgroundColor: isDark ? "#181B33C8" : "#F6F2EAC8",
      borderColor: isDark ? "rgba(165, 178, 225, 0.2)" : "rgba(120, 108, 92, 0.18)",
    },
  };
}

function statusColors(status: BoardStatus, isDark: boolean) {
  switch (status) {
    case "running":
      return {
        dot: "#10B981",
        badgeBg: isDark ? "rgba(16, 185, 129, 0.18)" : "rgba(16, 185, 129, 0.13)",
        badgeText: isDark ? "#6EE7B7" : "#047857",
        activeBorder: isDark ? "rgba(16, 185, 129, 0.55)" : "rgba(16, 185, 129, 0.48)",
      };
    case "needs_you":
      return {
        dot: "#F59E0B",
        badgeBg: isDark ? "rgba(245, 158, 11, 0.2)" : "rgba(245, 158, 11, 0.14)",
        badgeText: isDark ? "#FCD34D" : "#B45309",
        activeBorder: isDark ? "rgba(245, 158, 11, 0.58)" : "rgba(217, 119, 6, 0.48)",
      };
    case "error":
      return {
        dot: "#EF4444",
        badgeBg: isDark ? "rgba(239, 68, 68, 0.2)" : "rgba(239, 68, 68, 0.13)",
        badgeText: isDark ? "#FCA5A5" : "#B91C1C",
        activeBorder: isDark ? "rgba(239, 68, 68, 0.58)" : "rgba(220, 38, 38, 0.48)",
      };
    case "done":
      return {
        dot: isDark ? "#94A3B8" : "#64748B",
        badgeBg: isDark ? "rgba(148, 163, 184, 0.16)" : "rgba(100, 116, 139, 0.12)",
        badgeText: isDark ? "#CBD5E1" : "#475569",
        activeBorder: isDark ? "rgba(148, 163, 184, 0.5)" : "rgba(100, 116, 139, 0.42)",
      };
  }
}

function PulseStatusDot(props: {
  readonly color: string;
  readonly pulsing: boolean;
  readonly size?: number | undefined;
}) {
  const size = props.size ?? 8;
  const reduceMotion = useReduceMotionEnabled();
  const shouldPulse = props.pulsing && !reduceMotion;
  const progress = useSharedValue(0);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives a Reanimated shared value pulse for active running indicators without React state updates
  useEffect(() => {
    if (!shouldPulse) {
      cancelAnimation(progress);
      progress.value = 0;
      return;
    }
    progress.value = 0;
    progress.value = withRepeat(
      withTiming(1, { duration: 1500, easing: Easing.out(Easing.ease) }),
      -1,
      false,
    );
    return () => {
      cancelAnimation(progress);
    };
  }, [progress, shouldPulse]);

  const haloStyle = useAnimatedStyle(() => ({
    opacity: shouldPulse ? (1 - progress.value) * 0.55 : 0,
    transform: [{ scale: shouldPulse ? 1 + progress.value * 1.45 : 1 }],
  }));

  return (
    <View style={{ width: size + 6, height: size + 6 }} className="items-center justify-center">
      {shouldPulse ? (
        <Animated.View
          pointerEvents="none"
          style={[
            {
              position: "absolute",
              width: size,
              height: size,
              borderRadius: size / 2,
              backgroundColor: props.color,
            },
            haloStyle,
          ]}
        />
      ) : null}
      <View
        style={{
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: props.color,
        }}
      />
    </View>
  );
}

function StatusStatCard(props: {
  readonly label: string;
  readonly count: number;
  readonly status: BoardStatus;
  readonly selected: boolean;
  readonly surface: BoardCardSurface;
  readonly onPress: () => void;
}) {
  const palette = statusColors(props.status, props.surface.isDark);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${props.label} ${props.count} 项`}
      accessibilityState={{ selected: props.selected }}
      onPress={props.onPress}
      className={cn(
        "min-w-0 flex-1 rounded-2xl border px-3 py-2.5 active:opacity-80",
        !props.surface.isRainyWindow && "border-border-subtle bg-card",
      )}
      style={[
        props.surface.cardStyle,
        props.selected ? { borderColor: palette.activeBorder, borderWidth: 1.5 } : undefined,
      ]}
    >
      <View className="flex-row items-center justify-between gap-1">
        <AppText
          textRole="micro"
          numberOfLines={1}
          className="font-t3-medium text-foreground-muted"
        >
          {props.label}
        </AppText>
        <PulseStatusDot
          color={palette.dot}
          pulsing={props.status === "running" && props.count > 0}
          size={7}
        />
      </View>
      <AppText textRole="title" className="mt-1 font-t3-bold text-xl tabular-nums text-foreground">
        {props.count}
      </AppText>
    </Pressable>
  );
}

function BoardTaskCard(props: {
  readonly item: BoardItem;
  readonly nowMs: number;
  readonly surface: BoardCardSurface;
  readonly onOpenThread: (environmentId: EnvironmentId, threadId: string) => void;
}) {
  const { item, surface } = props;
  const palette = statusColors(item.status, surface.isDark);
  const relativeTime = formatBoardRelativeTime(
    new Date(item.effectiveUpdatedAtMs).toISOString(),
    props.nowMs,
  );
  const childCount = item.childItems.length;
  const errorText = item.thread.runtime?.lastError?.trim() ?? "";

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`打开任务 ${item.thread.title}，状态${item.statusLabel}`}
      onPress={() => props.onOpenThread(item.thread.environmentId, item.thread.id)}
      className={cn(
        "gap-2 rounded-2xl border px-3.5 py-3 active:opacity-80",
        !surface.isRainyWindow && "border-border-subtle bg-card",
      )}
      style={[
        surface.cardStyle,
        item.status === "running" || item.status === "needs_you"
          ? { borderColor: palette.activeBorder }
          : undefined,
      ]}
    >
      <View className="flex-row items-center gap-2">
        <PulseStatusDot color={palette.dot} pulsing={item.status === "running"} size={8} />
        <AppText
          textRole="body"
          numberOfLines={1}
          className="min-w-0 flex-1 font-t3-semibold text-foreground"
        >
          {item.thread.title}
        </AppText>
        <View className="rounded-full px-2 py-0.5" style={{ backgroundColor: palette.badgeBg }}>
          <AppText textRole="micro" className="font-t3-medium" style={{ color: palette.badgeText }}>
            {item.statusLabel}
          </AppText>
        </View>
      </View>

      <View className="flex-row items-center justify-between gap-2">
        <View className="min-w-0 flex-1 flex-row flex-wrap items-center gap-1.5">
          <View className="flex-row items-center gap-1 rounded-full bg-subtle px-2 py-0.5">
            <SymbolView name="folder" size={11} tintColorClassName="accent-icon-muted" />
            <AppText textRole="micro" numberOfLines={1} className="max-w-36 text-foreground-muted">
              {item.projectName}
            </AppText>
          </View>
          {item.modelLabel ? (
            <View className="rounded-full bg-subtle px-2 py-0.5">
              <AppText
                textRole="micro"
                numberOfLines={1}
                className="max-w-28 text-foreground-tertiary"
              >
                {item.modelLabel}
              </AppText>
            </View>
          ) : null}
          {childCount > 0 ? (
            <View className="flex-row items-center gap-1 rounded-full bg-subtle px-2 py-0.5">
              <SymbolView
                name="point.3.connected.trianglepath.dotted"
                size={11}
                tintColorClassName="accent-primary"
              />
              <AppText textRole="micro" className="font-t3-medium text-primary-text">
                {item.activeChildren > 0
                  ? `${childCount} 子任务 · ${item.activeChildren} 运行中`
                  : `${childCount} 子任务`}
              </AppText>
            </View>
          ) : null}
        </View>
        {relativeTime.length > 0 ? (
          <AppText textRole="micro" className="shrink-0 text-foreground-tertiary">
            {relativeTime}
          </AppText>
        ) : null}
      </View>

      {item.status === "error" && errorText.length > 0 ? (
        <View className="rounded-xl bg-danger px-2.5 py-1.5">
          <AppText textRole="micro" numberOfLines={2} className="text-danger-foreground">
            {errorText}
          </AppText>
        </View>
      ) : null}
    </Pressable>
  );
}

function DelegationChildRow(props: {
  readonly child: BoardChildItem;
  readonly nowMs: number;
  readonly surface: BoardCardSurface;
  readonly onOpenThread: (environmentId: EnvironmentId, threadId: string) => void;
}) {
  const { child, surface } = props;
  const palette = statusColors(child.status, surface.isDark);
  const indent = Math.min(child.depth - 1, 2) * 14;
  const relativeTime = formatBoardRelativeTime(
    new Date(child.updatedAtMs).toISOString(),
    props.nowMs,
  );

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`打开子任务 ${child.thread.title}，状态${child.statusLabel}`}
      onPress={() => props.onOpenThread(child.thread.environmentId, child.thread.id)}
      className={cn(
        "flex-row items-center gap-2.5 rounded-xl border px-3 py-2.5 active:opacity-80",
        !surface.isRainyWindow && "border-border-subtle bg-subtle",
      )}
      style={[surface.subtleCardStyle, indent > 0 ? { marginLeft: indent } : undefined]}
    >
      <PulseStatusDot color={palette.dot} pulsing={child.status === "running"} size={7} />
      <View className="min-w-0 flex-1 gap-0.5">
        <AppText textRole="footnote" numberOfLines={1} className="font-t3-medium text-foreground">
          {child.thread.title}
        </AppText>
        <View className="flex-row items-center gap-1.5">
          <AppText textRole="micro" className="text-foreground-muted">
            {RELATION_LABELS[child.relation]}
          </AppText>
          {child.modelLabel ? (
            <AppText textRole="micro" numberOfLines={1} className="text-foreground-tertiary">
              · {child.modelLabel}
            </AppText>
          ) : null}
          {relativeTime.length > 0 ? (
            <AppText textRole="micro" className="text-foreground-tertiary">
              · {relativeTime}
            </AppText>
          ) : null}
        </View>
      </View>
      <View className="rounded-full px-2 py-0.5" style={{ backgroundColor: palette.badgeBg }}>
        <AppText textRole="micro" className="font-t3-medium" style={{ color: palette.badgeText }}>
          {child.statusLabel}
        </AppText>
      </View>
      <SymbolView name="chevron.right" size={12} tintColorClassName="accent-chevron" />
    </Pressable>
  );
}

function DelegationTreeCard(props: {
  readonly tree: BoardDelegationTree;
  readonly nowMs: number;
  readonly surface: BoardCardSurface;
  readonly onOpenThread: (environmentId: EnvironmentId, threadId: string) => void;
}) {
  const { tree, surface } = props;
  const rootPalette = statusColors(tree.root.status, surface.isDark);

  return (
    <View
      className={cn(
        "gap-2.5 rounded-2xl border p-3.5",
        !surface.isRainyWindow && "border-border-subtle bg-card",
      )}
      style={[
        surface.cardStyle,
        tree.runningChildren > 0 ? { borderColor: rootPalette.activeBorder } : undefined,
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`打开父任务 ${tree.root.thread.title}`}
        onPress={() => props.onOpenThread(tree.root.thread.environmentId, tree.root.thread.id)}
        className="flex-row items-center gap-2.5 active:opacity-75"
      >
        <PulseStatusDot color={rootPalette.dot} pulsing={tree.root.status === "running"} size={9} />
        <View className="min-w-0 flex-1 gap-0.5">
          <AppText textRole="body" numberOfLines={1} className="font-t3-semibold text-foreground">
            {tree.root.thread.title}
          </AppText>
          <AppText textRole="micro" numberOfLines={1} className="text-foreground-muted">
            {tree.root.projectName} · 共 {tree.totalChildren} 个子任务
            {tree.runningChildren > 0 ? ` · ${tree.runningChildren} 运行中` : ""}
            {tree.needsYouChildren > 0 ? ` · ${tree.needsYouChildren} 待确认` : ""}
          </AppText>
        </View>
        <View className="rounded-full px-2 py-0.5" style={{ backgroundColor: rootPalette.badgeBg }}>
          <AppText
            textRole="micro"
            className="font-t3-medium"
            style={{ color: rootPalette.badgeText }}
          >
            {tree.root.statusLabel}
          </AppText>
        </View>
        <SymbolView name="chevron.right" size={13} tintColorClassName="accent-chevron" />
      </Pressable>

      <View className="gap-1.5 border-l-2 border-border pl-2.5">
        {tree.children.map((child) => (
          <DelegationChildRow
            key={child.threadKey}
            child={child}
            nowMs={props.nowMs}
            surface={surface}
            onOpenThread={props.onOpenThread}
          />
        ))}
      </View>
    </View>
  );
}

function SwarmBoardCard(props: {
  readonly swarm: BoardSwarmSummary;
  readonly nowMs: number;
  readonly surface: BoardCardSurface;
}) {
  const { swarm, surface } = props;
  const hasRunning = swarm.runningMembers > 0;
  const runningPalette = statusColors("running", surface.isDark);
  const donePalette = statusColors("done", surface.isDark);
  const headerPalette = hasRunning ? runningPalette : donePalette;
  const updatedLabel = formatBoardRelativeTime(swarm.updatedAt, props.nowMs);

  return (
    <View
      className={cn(
        "gap-2.5 rounded-2xl border p-3.5",
        !surface.isRainyWindow && "border-border-subtle bg-card",
      )}
      style={[
        surface.cardStyle,
        hasRunning ? { borderColor: runningPalette.activeBorder } : undefined,
      ]}
    >
      <View className="flex-row items-center justify-between gap-2">
        <View className="min-w-0 flex-1 flex-row items-center gap-2">
          <PulseStatusDot color={headerPalette.dot} pulsing={hasRunning} size={9} />
          <AppText
            textRole="body"
            numberOfLines={1}
            className="min-w-0 flex-1 font-t3-semibold text-foreground"
          >
            {swarm.title}
          </AppText>
        </View>
        <View
          className="rounded-full px-2 py-0.5"
          style={{ backgroundColor: headerPalette.badgeBg }}
        >
          <AppText
            textRole="micro"
            className="font-t3-medium"
            style={{ color: headerPalette.badgeText }}
          >
            {hasRunning
              ? `${swarm.runningMembers} 人运行中`
              : `${swarm.activeMembers}/${swarm.totalMembers} 在线`}
          </AppText>
        </View>
      </View>

      {swarm.goalTitle || swarm.goalLine ? (
        <AppText textRole="caption" numberOfLines={2} className="text-foreground-secondary">
          {swarm.goalTitle ?? swarm.goalLine}
        </AppText>
      ) : null}

      {swarm.members.length > 0 ? (
        <View className="flex-row flex-wrap gap-1.5">
          {swarm.members.map((member) => {
            const memberStatus: BoardStatus =
              member.state === "running"
                ? "running"
                : member.state === "waiting"
                  ? "needs_you"
                  : "done";
            const memberPalette = statusColors(memberStatus, surface.isDark);
            return (
              <View
                key={`${swarm.swarmId}:${member.name}`}
                className={cn(
                  "flex-row items-center gap-1.5 rounded-xl border px-2.5 py-1.5",
                  !surface.isRainyWindow && "border-border-subtle bg-subtle",
                )}
                style={[
                  surface.subtleCardStyle,
                  member.state === "running"
                    ? { borderColor: runningPalette.activeBorder }
                    : undefined,
                ]}
              >
                <PulseStatusDot
                  color={memberPalette.dot}
                  pulsing={member.state === "running"}
                  size={7}
                />
                <AppText textRole="micro" className="font-t3-medium text-foreground">
                  @{member.name}
                </AppText>
                <AppText textRole="micro" style={{ color: memberPalette.badgeText }}>
                  {member.stateLabel}
                </AppText>
                {member.model ? (
                  <AppText textRole="micro" className="text-foreground-tertiary">
                    · {member.model}
                  </AppText>
                ) : null}
              </View>
            );
          })}
        </View>
      ) : null}

      {swarm.latestMessage ? (
        <View
          className={cn(
            "gap-1 rounded-xl border px-3 py-2",
            !surface.isRainyWindow && "border-border-subtle bg-subtle",
          )}
          style={surface.subtleCardStyle}
        >
          <View className="flex-row items-center justify-between gap-2">
            <AppText textRole="micro" className="font-t3-medium text-foreground-muted">
              最新动态 · @{swarm.latestMessage.agent}
            </AppText>
            {updatedLabel.length > 0 ? (
              <AppText textRole="micro" className="text-foreground-tertiary">
                {updatedLabel}
              </AppText>
            ) : null}
          </View>
          <AppText textRole="caption" numberOfLines={3} className="text-foreground">
            {swarm.latestMessage.text}
          </AppText>
        </View>
      ) : null}
    </View>
  );
}

interface SwarmPollState {
  readonly connectionKey: string | null;
  readonly boards: readonly BoardSwarmSummary[];
  readonly loading: boolean;
  readonly error: string | null;
}

export function PanoramicBoardScreen() {
  const isFocused = useIsFocused();
  const insets = useSafeAreaInsets();
  const barOverlap = useBarOverlap();
  const workspace = useWorkspaceTabs();
  const selectDetail = useSelectWorkspaceDetail();
  const { themeId, themeAppearance } = useAppearancePreferences();
  const { environments } = useEnvironments();
  const threads = useThreadShells();
  const projects = useProjects();

  const [segment, setSegment] = useState<BoardSegment>("tasks");
  const [range, setRange] = useState<BoardRange>("all");
  const [bucket, setBucket] = useState<BoardBucket>("all");
  const [selectedProjectKey, setSelectedProjectKey] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [appActive, setAppActive] = useState(() => AppState.currentState === "active");

  const isRainyWindow = themeId === "rainy-window";
  const isDark = themeAppearance === "dark";
  const surface = useMemo(() => resolveCardSurface(isRainyWindow, isDark), [isDark, isRainyWindow]);

  const activeEnvironment = useMemo(
    () =>
      environments.find((entry) => entry.connection.phase === "connected") ??
      environments[0] ??
      null,
    [environments],
  );
  const activeEnvironmentId = activeEnvironment?.environmentId ?? null;

  const preparedOption = usePreparedConnection(activeEnvironmentId);
  const customConnection = useMemo<CustomServerConnection | null>(
    () => resolveCustomServerConnectionFromPrepared(Option.getOrNull(preparedOption)),
    [preparedOption],
  );
  const connectionKey = customConnection
    ? `${activeEnvironmentId ?? ""}:${customConnection.httpBaseUrl}`
    : null;

  const [swarmState, setSwarmState] = useState<SwarmPollState>({
    connectionKey: null,
    boards: [],
    loading: false,
    error: null,
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to AppState so swarm polling pauses while the app is backgrounded
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (nextState) => {
      setAppActive(nextState === "active");
    });
    return () => subscription.remove();
  }, []);

  const shouldPollSwarm =
    segment === "collaboration" && isFocused && appActive && customConnection !== null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls /api/custom/swarm-boards while the Collaboration view is visible and active, aborting on blur or unmount
  useEffect(() => {
    if (!shouldPollSwarm || customConnection === null) {
      return;
    }

    let cancelled = false;
    let activeController: AbortController | null = null;

    const loadSnapshot = async () => {
      activeController?.abort();
      const controller = new AbortController();
      activeController = controller;
      const result = await fetchSwarmBoardsSnapshot({
        connection: customConnection,
        limit: 10,
        boardTail: 8,
        signal: controller.signal,
      });
      if (cancelled || controller.signal.aborted) return;
      setNowMs(Date.now());
      setSwarmState((previous) => ({
        connectionKey,
        boards: result.ok
          ? result.boards
          : previous.connectionKey === connectionKey
            ? previous.boards
            : [],
        loading: false,
        error: result.ok ? null : result.error,
      }));
    };

    void loadSnapshot();
    const timer = setInterval(() => {
      void loadSnapshot();
    }, SWARM_POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      activeController?.abort();
      clearInterval(timer);
    };
  }, [connectionKey, customConnection, shouldPollSwarm]);

  const board = useMemo(
    () =>
      buildPanoramicBoard({
        threads,
        projects,
        range,
        bucket,
        projectKey: selectedProjectKey,
        query,
        now: nowMs,
      }),
    [bucket, nowMs, projects, query, range, selectedProjectKey, threads],
  );
  const allProjectsCount = useMemo(
    () => board.projectOptions.reduce((sum, option) => sum + option.count, 0),
    [board.projectOptions],
  );

  const visibleSwarmBoards = swarmState.connectionKey === connectionKey ? swarmState.boards : [];
  const swarmError = swarmState.connectionKey === connectionKey ? swarmState.error : null;

  const bottomPadding = Math.max(insets.bottom + 28, workspace?.bottomClearance ?? 96);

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

  const toggleBucket = (target: Exclude<BoardBucket, "all">) => {
    setBucket((current) => (current === target ? "all" : target));
  };

  const triggerManualRefresh = () => {
    setNowMs(Date.now());
    if (!customConnection) return;
    setSwarmState((previous) => ({ ...previous, loading: true }));
    void fetchSwarmBoardsSnapshot({
      connection: customConnection,
      limit: 10,
      boardTail: 8,
    }).then((result) => {
      setNowMs(Date.now());
      setSwarmState((previous) => ({
        connectionKey,
        boards: result.ok
          ? result.boards
          : previous.connectionKey === connectionKey
            ? previous.boards
            : [],
        loading: false,
        error: result.ok ? null : result.error,
      }));
    });
  };

  return (
    <View className={cn("flex-1", isRainyWindow ? "bg-transparent" : "bg-screen")}>
      {isRainyWindow ? <RainyWindowBackground appearance={themeAppearance} /> : null}

      {Platform.OS === "android" ? <AppBar title="看板" hideBottomBorder /> : null}

      <View
        className="px-4 pb-2.5"
        style={{ paddingTop: Platform.OS === "ios" ? barOverlap + 6 : 8 }}
      >
        <SegmentedControl
          options={SEGMENT_OPTIONS}
          selected={segment}
          onSelect={setSegment}
          role="tab"
        />
      </View>

      {segment === "tasks" ? (
        <ScrollView
          className="flex-1"
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          contentContainerClassName="gap-3 px-4 pt-1"
          contentContainerStyle={{ paddingBottom: bottomPadding }}
          refreshControl={<RefreshControl refreshing={false} onRefresh={triggerManualRefresh} />}
        >
          <View className="flex-row gap-2">
            <StatusStatCard
              label="运行中"
              count={board.counts.running}
              status="running"
              selected={bucket === "running"}
              surface={surface}
              onPress={() => toggleBucket("running")}
            />
            <StatusStatCard
              label="待你确认"
              count={board.counts.needsYou}
              status="needs_you"
              selected={bucket === "needs_you"}
              surface={surface}
              onPress={() => toggleBucket("needs_you")}
            />
          </View>
          <View className="flex-row gap-2">
            <StatusStatCard
              label="已完成"
              count={board.counts.done}
              status="done"
              selected={bucket === "done"}
              surface={surface}
              onPress={() => toggleBucket("done")}
            />
            <StatusStatCard
              label="出错"
              count={board.counts.error}
              status="error"
              selected={bucket === "error"}
              surface={surface}
              onPress={() => toggleBucket("error")}
            />
          </View>

          <View
            className={cn(
              "flex-row items-center gap-2 rounded-2xl border px-3",
              !isRainyWindow && "border-input-border bg-input",
            )}
            style={surface.inputStyle}
          >
            <SymbolView name="magnifyingglass" size={16} tintColorClassName="accent-icon-muted" />
            <AppTextInput
              accessibilityLabel="搜索任务标题、项目或模型"
              value={query}
              onChangeText={setQuery}
              placeholder="搜索任务、项目、分支或模型"
              returnKeyType="search"
              className="min-h-11 flex-1 border-0 bg-transparent px-0 py-2 text-sm"
            />
            {query.length > 0 ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="清空搜索"
                onPress={() => setQuery("")}
                hitSlop={8}
                className="p-1 active:opacity-60"
              >
                <SymbolView
                  name="xmark.circle.fill"
                  size={16}
                  tintColorClassName="accent-icon-muted"
                />
              </Pressable>
            ) : null}
          </View>

          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerClassName="flex-row items-center gap-2"
          >
            {RANGE_OPTIONS.map((option) => (
              <Chip
                key={option.value}
                label={option.label}
                selected={range === option.value}
                onPress={() => setRange(option.value)}
              />
            ))}
          </ScrollView>

          {board.projectOptions.length > 0 ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerClassName="flex-row items-center gap-2"
            >
              <Chip
                label={`全部项目 (${allProjectsCount})`}
                selected={selectedProjectKey === null}
                onPress={() => setSelectedProjectKey(null)}
              />
              {board.projectOptions.map((option) => (
                <Chip
                  key={option.projectKey}
                  label={`${option.name} (${option.count})`}
                  selected={selectedProjectKey === option.projectKey}
                  onPress={() =>
                    setSelectedProjectKey((current) =>
                      current === option.projectKey ? null : option.projectKey,
                    )
                  }
                />
              ))}
            </ScrollView>
          ) : null}

          <View className="flex-row items-center justify-between pt-0.5">
            <AppText textRole="caption" className="font-t3-medium text-foreground-muted">
              {bucket === "all"
                ? `全部任务 · 共 ${board.items.length} 项`
                : `已筛选 · ${board.items.length} / ${board.counts.total} 项`}
            </AppText>
            {bucket !== "all" || selectedProjectKey !== null ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="重置筛选条件"
                onPress={() => {
                  setBucket("all");
                  setSelectedProjectKey(null);
                }}
                hitSlop={8}
                className="active:opacity-65"
              >
                <AppText textRole="caption" className="font-t3-medium text-primary-text">
                  显示全部
                </AppText>
              </Pressable>
            ) : null}
          </View>

          {board.items.length > 0 ? (
            <View className="gap-2.5">
              {board.items.map((item) => (
                <BoardTaskCard
                  key={item.threadKey}
                  item={item}
                  nowMs={nowMs}
                  surface={surface}
                  onOpenThread={openThread}
                />
              ))}
            </View>
          ) : (
            <View
              className={cn(
                "items-center justify-center gap-1.5 rounded-2xl border px-5 py-10",
                !isRainyWindow && "border-border-subtle bg-card",
              )}
              style={surface.cardStyle}
            >
              <SymbolView name="square.grid.2x2" size={24} tintColorClassName="accent-icon-muted" />
              <AppText textRole="footnote" className="font-t3-medium text-foreground">
                当前条件下没有任务
              </AppText>
              <AppText textRole="caption" className="text-center text-foreground-muted">
                {query.trim().length > 0 || bucket !== "all" || range !== "all"
                  ? "试试放宽时间范围、切换状态或清空搜索关键词。"
                  : "开始一次对话后，所有任务的实时状态会汇总在这里。"}
              </AppText>
            </View>
          )}
        </ScrollView>
      ) : (
        <ScrollView
          className="flex-1"
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          contentContainerClassName="gap-3.5 px-4 pt-1"
          contentContainerStyle={{ paddingBottom: bottomPadding }}
          refreshControl={
            <RefreshControl refreshing={swarmState.loading} onRefresh={triggerManualRefresh} />
          }
        >
          <View className="gap-2">
            <View className="flex-row items-center justify-between">
              <View className="flex-row items-center gap-1.5">
                <SymbolView name="person.2" size={15} tintColorClassName="accent-primary" />
                <AppText textRole="footnote" className="font-t3-semibold text-foreground">
                  实时协作团队（Swarm）
                </AppText>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="刷新协作状态"
                onPress={triggerManualRefresh}
                hitSlop={8}
                className="flex-row items-center gap-1 rounded-full px-2 py-1 active:opacity-65"
              >
                {swarmState.loading ? (
                  <AppActivityIndicator colorClassName="accent-primary" />
                ) : (
                  <SymbolView
                    name="arrow.clockwise"
                    size={13}
                    tintColorClassName="accent-icon-muted"
                  />
                )}
                <AppText textRole="micro" className="text-foreground-muted">
                  刷新
                </AppText>
              </Pressable>
            </View>

            {visibleSwarmBoards.length > 0 ? (
              <View className="gap-2.5">
                {visibleSwarmBoards.map((swarm) => (
                  <SwarmBoardCard
                    key={swarm.swarmId}
                    swarm={swarm}
                    nowMs={nowMs}
                    surface={surface}
                  />
                ))}
              </View>
            ) : (
              <View
                className={cn(
                  "rounded-2xl border px-3.5 py-3",
                  !isRainyWindow && "border-border-subtle bg-card",
                )}
                style={surface.cardStyle}
              >
                <AppText textRole="caption" className="text-foreground-muted">
                  {swarmError
                    ? swarmError
                    : customConnection === null
                      ? "连接主机环境后，可实时查看团队协作动态。"
                      : "当前没有活跃中的 Swarm 协作团队。"}
                </AppText>
              </View>
            )}
          </View>

          <View className="gap-2">
            <View className="flex-row items-center justify-between">
              <View className="flex-row items-center gap-1.5">
                <SymbolView
                  name="point.3.connected.trianglepath.dotted"
                  size={15}
                  tintColorClassName="accent-primary"
                />
                <AppText textRole="footnote" className="font-t3-semibold text-foreground">
                  会话委派树
                </AppText>
              </View>
              {board.delegationTrees.length > 0 ? (
                <AppText textRole="micro" className="text-foreground-muted">
                  {board.delegationTrees.length} 组 · {board.totalActiveSubagents} 子任务运行中
                </AppText>
              ) : null}
            </View>

            {board.delegationTrees.length > 0 ? (
              <View className="gap-2.5">
                {board.delegationTrees.map((tree) => (
                  <DelegationTreeCard
                    key={tree.root.threadKey}
                    tree={tree}
                    nowMs={nowMs}
                    surface={surface}
                    onOpenThread={openThread}
                  />
                ))}
              </View>
            ) : (
              <View
                className={cn(
                  "items-center justify-center gap-1.5 rounded-2xl border px-5 py-8",
                  !isRainyWindow && "border-border-subtle bg-card",
                )}
                style={surface.cardStyle}
              >
                <SymbolView
                  name="point.3.connected.trianglepath.dotted"
                  size={22}
                  tintColorClassName="accent-icon-muted"
                />
                <AppText textRole="footnote" className="font-t3-medium text-foreground">
                  暂无父子委派记录
                </AppText>
                <AppText textRole="caption" className="text-center text-foreground-muted">
                  当主会话派出子代理或助手交办子任务时，委派链路会实时显示在这里，点击可直达对应会话。
                </AppText>
              </View>
            )}
          </View>
        </ScrollView>
      )}
    </View>
  );
}
