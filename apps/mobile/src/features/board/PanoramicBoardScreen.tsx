/* oxlint-disable t3code/no-untranslated-copy -- custom mobile panoramic board screen intentionally renders concise Chinese UI copy */
import { LegendList } from "@legendapp/list/react-native";
import { useIsFocused } from "@react-navigation/native";
import type { EnvironmentShellStatus } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Haptics from "expo-haptics";
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  Animated as NativeAnimated,
  Easing as NativeEasing,
  Keyboard,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  useAnimatedValue,
  View,
  type ViewStyle,
} from "react-native";
import Animated, { FadeIn, ReduceMotion } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import type { AppBarAction } from "../../components/ui/AppBar.types";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText, AppTextInput } from "../../components/ui/AppText";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { Toolbar } from "../../components/ui/Toolbar";
import { useBarOverlap, useContentBottomInset } from "../../components/ui/useBarInset";
import { environmentCatalog } from "../../connection/catalog";
import {
  resolveCustomServerConnectionFromPrepared,
  type CustomServerConnection,
} from "../../custom/customHttp";
import {
  buildPanoramicBoard,
  fetchSwarmBoardsSnapshot,
  formatBoardRelativeTime,
  formatSwarmMemberSummary,
  partitionSwarmBoards,
  summarizeBoardError,
  type BoardBucket,
  type BoardChildItem,
  type BoardCounts,
  type BoardDelegationTree,
  type BoardItem,
  type BoardProjectOption,
  type BoardRange,
  type BoardRelationKind,
  type BoardStatus,
  type BoardSwarmMember,
  type BoardSwarmSummary,
} from "../../custom/panoramicBoard";
import { useAppActive, useReduceMotionEnabled } from "../../lib/appState";
import { cn } from "../../lib/cn";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";
import { appAtomRegistry } from "../../state/atom-registry";
import { useProjects, useThreadShells } from "../../state/entities";
import { useEnvironments } from "../../state/environments";
import { usePreparedConnection } from "../../state/session";
import { environmentShell } from "../../state/shell";
import { useAtomCommand } from "../../state/use-atom-command";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { useWorkspaceTabs } from "../layout/workspace/WorkspaceTabsContext";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { RainyWindowBackground } from "../threads/RainyWindowBackground";

type BoardSegment = "tasks" | "collaboration";

const RANGE_OPTIONS: readonly {
  readonly value: BoardRange;
  readonly label: string;
  readonly shortLabel: string;
}[] = [
  { value: "today", label: "今天", shortLabel: "今天" },
  { value: "7d", label: "近 7 天", shortLabel: "7天" },
  { value: "30d", label: "近 30 天", shortLabel: "30天" },
  { value: "all", label: "全部时间", shortLabel: "全部" },
];

const RELATION_LABELS: Readonly<Record<BoardRelationKind, string>> = {
  subagent: "子代理",
  delegated: "交办任务",
  side_chat: "侧边对话",
  workflow_step: "流程步骤",
  assistant_conversation: "助手对话",
};

const SWARM_POLL_INTERVAL_MS = 4_000;
export const TASK_REFRESH_TIMEOUT_MS = 6_000;

export function shouldRunPulseAnimation(input: {
  readonly isFocused: boolean;
  readonly appActive: boolean;
  readonly reduceMotion: boolean;
  readonly tabActive?: boolean | undefined;
}): boolean {
  return input.isFocused && input.appActive && !input.reduceMotion && input.tabActive !== false;
}

export interface VisibleStatusBucketItem {
  readonly bucket: BoardBucket;
  readonly label: string;
  readonly count: number;
}

export function selectVisibleStatusBuckets(
  counts: BoardCounts,
  activeBucket: BoardBucket,
): readonly VisibleStatusBucketItem[] {
  const items: VisibleStatusBucketItem[] = [
    { bucket: "all", label: "全部", count: counts.total },
    { bucket: "running", label: "运行中", count: counts.running },
  ];
  if (counts.needsYou > 0 || activeBucket === "needs_you") {
    items.push({ bucket: "needs_you", label: "待确认", count: counts.needsYou });
  }
  if (counts.error > 0 || activeBucket === "error") {
    items.push({ bucket: "error", label: "报错", count: counts.error });
  }
  if (counts.done > 0 || activeBucket === "done") {
    items.push({ bucket: "done", label: "已完成", count: counts.done });
  }
  return items;
}

export function shouldShowProjectFilterRow(
  projectOptionCount: number,
  selectedProjectKey: string | null,
): boolean {
  return projectOptionCount > 1 || selectedProjectKey !== null;
}

export function shouldShowSearchInput(searchOpen: boolean, query: string): boolean {
  return searchOpen || query.length > 0;
}

function triggerLightSelectionHaptic() {
  void Haptics.selectionAsync().catch(() => undefined);
}

export function selectTaskRefreshEnvironmentIds(
  environments: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly entry: {
      readonly enabled: boolean;
      readonly unsupportedReason?: unknown;
    };
  }>,
): readonly EnvironmentId[] {
  return environments
    .filter((item) => item.entry.enabled && item.entry.unsupportedReason === undefined)
    .map((item) => item.environmentId);
}

export interface TaskShellObservation {
  readonly status: EnvironmentShellStatus;
  readonly generation: number;
  readonly hasError: boolean;
}

export function hasTaskShellRefreshSettled(input: {
  readonly initialGeneration: number;
  readonly sawSynchronizing: boolean;
  readonly current: TaskShellObservation;
}): boolean {
  if (input.current.hasError) return true;
  if (input.current.status === "live" && input.current.generation > input.initialGeneration) {
    return true;
  }
  if (input.sawSynchronizing && input.current.status !== "synchronizing") {
    return true;
  }
  return false;
}

export interface TaskBoardRefreshControllerDeps {
  readonly readShell: (environmentId: EnvironmentId) => TaskShellObservation;
  readonly refreshShell: (environmentId: EnvironmentId) => void;
  readonly subscribeShell: (
    environmentId: EnvironmentId,
    listener: (observation: TaskShellObservation) => void,
  ) => () => void;
  readonly onRefreshingChange: (refreshing: boolean) => void;
  readonly onTimestamp: (nowMs: number) => void;
  readonly now?: (() => number) | undefined;
  readonly timeoutMs?: number | undefined;
}

export interface TaskBoardRefreshController {
  readonly start: (input: {
    readonly environmentIds: readonly EnvironmentId[];
    readonly retryEnvironment: (environmentId: EnvironmentId) => Promise<unknown>;
  }) => void;
  readonly dispose: () => void;
}

export function createTaskBoardRefreshController(
  deps: TaskBoardRefreshControllerDeps,
): TaskBoardRefreshController {
  const now = deps.now ?? Date.now;
  const timeoutMs = deps.timeoutMs ?? TASK_REFRESH_TIMEOUT_MS;
  let requestSeq = 0;
  let disposed = false;
  let activeCleanup: (() => void) | null = null;

  const cleanupActive = () => {
    const cleanup = activeCleanup;
    activeCleanup = null;
    cleanup?.();
  };

  return {
    start: ({ environmentIds, retryEnvironment }) => {
      if (disposed) return;
      cleanupActive();
      const seq = requestSeq + 1;
      requestSeq = seq;
      deps.onTimestamp(now());

      const uniqueIds = Array.from(new Set(environmentIds));
      if (uniqueIds.length === 0) {
        deps.onRefreshingChange(false);
        return;
      }

      deps.onRefreshingChange(true);
      const pending = new Set<EnvironmentId>(uniqueIds);
      const initialGenerations = new Map<EnvironmentId, number>();
      const sawSynchronizing = new Set<EnvironmentId>();
      const unsubscribes: Array<() => void> = [];
      let retriesDone = false;

      const finishIfCurrent = () => {
        if (disposed || seq !== requestSeq) return;
        cleanupActive();
        deps.onTimestamp(now());
        deps.onRefreshingChange(false);
      };

      const maybeFinish = () => {
        if (retriesDone && pending.size === 0) {
          finishIfCurrent();
        }
      };

      const inspectObservation = (
        environmentId: EnvironmentId,
        observation: TaskShellObservation,
      ) => {
        if (disposed || seq !== requestSeq || !pending.has(environmentId)) return;
        if (observation.status === "synchronizing") {
          sawSynchronizing.add(environmentId);
        }
        if (
          hasTaskShellRefreshSettled({
            initialGeneration: initialGenerations.get(environmentId) ?? 0,
            sawSynchronizing: sawSynchronizing.has(environmentId),
            current: observation,
          })
        ) {
          pending.delete(environmentId);
          maybeFinish();
        }
      };

      for (const environmentId of uniqueIds) {
        initialGenerations.set(environmentId, deps.readShell(environmentId).generation);
        unsubscribes.push(
          deps.subscribeShell(environmentId, (observation) => {
            inspectObservation(environmentId, observation);
          }),
        );
      }

      const timeout = setTimeout(() => {
        finishIfCurrent();
      }, timeoutMs);

      activeCleanup = () => {
        clearTimeout(timeout);
        for (const unsubscribe of unsubscribes) {
          unsubscribe();
        }
      };

      for (const environmentId of uniqueIds) {
        deps.refreshShell(environmentId);
      }

      void Promise.allSettled(
        uniqueIds.map((environmentId) => retryEnvironment(environmentId)),
      ).then(() => {
        if (disposed || seq !== requestSeq) return;
        retriesDone = true;
        for (const environmentId of pending) {
          inspectObservation(environmentId, deps.readShell(environmentId));
        }
        maybeFinish();
      });
    },
    dispose: () => {
      disposed = true;
      requestSeq += 1;
      cleanupActive();
    },
  };
}

export type SwarmSnapshotFetchResult =
  | { readonly ok: true; readonly boards: readonly BoardSwarmSummary[] }
  | { readonly ok: false; readonly error: string };

export interface SwarmSnapshotControllerDeps {
  readonly fetchSnapshot: (input: {
    readonly connection: CustomServerConnection;
    readonly limit: number;
    readonly boardTail: number;
    readonly signal: AbortSignal;
  }) => Promise<SwarmSnapshotFetchResult>;
  readonly onLoadingStart: (connectionKey: string) => void;
  readonly onLoadingCancel: () => void;
  readonly onResult: (payload: {
    readonly connectionKey: string;
    readonly nowMs: number;
    readonly result: SwarmSnapshotFetchResult;
  }) => void;
  readonly now?: (() => number) | undefined;
}

export interface SwarmSnapshotController {
  readonly load: (input: {
    readonly connection: CustomServerConnection | null;
    readonly connectionKey: string | null;
    readonly manual: boolean;
  }) => Promise<void>;
  readonly cancel: (options?: { readonly clearLoading?: boolean | undefined }) => void;
  readonly dispose: () => void;
}

export function createSwarmSnapshotController(
  deps: SwarmSnapshotControllerDeps,
): SwarmSnapshotController {
  const now = deps.now ?? Date.now;
  let requestSeq = 0;
  let activeController: AbortController | null = null;
  let disposed = false;

  return {
    load: ({ connection, connectionKey, manual }) => {
      if (disposed) return Promise.resolve();
      activeController?.abort();
      activeController = null;
      const seq = requestSeq + 1;
      requestSeq = seq;

      if (connection === null || connectionKey === null) {
        if (manual) {
          deps.onLoadingCancel();
        }
        return Promise.resolve();
      }

      const controller = new AbortController();
      activeController = controller;
      if (manual) {
        deps.onLoadingStart(connectionKey);
      }

      return deps
        .fetchSnapshot({
          connection,
          limit: 12,
          boardTail: 8,
          signal: controller.signal,
        })
        .then(
          (result) => {
            if (disposed || seq !== requestSeq || controller.signal.aborted) return;
            if (activeController === controller) {
              activeController = null;
            }
            deps.onResult({
              connectionKey,
              nowMs: now(),
              result,
            });
          },
          () => {
            if (disposed || seq !== requestSeq || controller.signal.aborted) return;
            if (activeController === controller) {
              activeController = null;
            }
            deps.onResult({
              connectionKey,
              nowMs: now(),
              result: { ok: false, error: "无法连接协作服务" },
            });
          },
        );
    },
    cancel: (options) => {
      requestSeq += 1;
      activeController?.abort();
      activeController = null;
      if (options?.clearLoading === true && !disposed) {
        deps.onLoadingCancel();
      }
    },
    dispose: () => {
      disposed = true;
      requestSeq += 1;
      activeController?.abort();
      activeController = null;
    },
  };
}

function taskCardKeyExtractor(item: BoardItem): string {
  return item.threadKey;
}

function TaskCardSeparator() {
  return <View className="h-2.5" />;
}

interface BoardCardSurface {
  readonly isRainyWindow: boolean;
  readonly isDark: boolean;
  readonly cardStyle: ViewStyle | undefined;
  readonly subtleCardStyle: ViewStyle | undefined;
  readonly inputStyle: ViewStyle | undefined;
  readonly pillStyle: ViewStyle | undefined;
  readonly selectedPillStyle: ViewStyle;
  readonly selectedPillTextColor: string | undefined;
  readonly selectedPillCountColor: string | undefined;
  readonly modalCardStyle: ViewStyle | undefined;
}

function resolveCardSurface(isRainyWindow: boolean, isDark: boolean): BoardCardSurface {
  if (!isRainyWindow) {
    return {
      isRainyWindow: false,
      isDark,
      cardStyle: undefined,
      subtleCardStyle: undefined,
      inputStyle: undefined,
      pillStyle: undefined,
      selectedPillStyle: {
        backgroundColor: isDark ? "rgba(255, 255, 255, 0.13)" : "rgba(15, 23, 42, 0.08)",
        borderColor: isDark ? "rgba(255, 255, 255, 0.28)" : "rgba(15, 23, 42, 0.24)",
      },
      selectedPillTextColor: undefined,
      selectedPillCountColor: undefined,
      modalCardStyle: undefined,
    };
  }
  return {
    isRainyWindow: true,
    isDark,
    cardStyle: {
      backgroundColor: isDark ? "#161A34CC" : "rgba(250, 247, 241, 0.84)",
      borderColor: isDark ? "rgba(170, 184, 232, 0.17)" : "rgba(120, 108, 92, 0.14)",
    },
    subtleCardStyle: {
      backgroundColor: isDark ? "rgba(28, 33, 64, 0.72)" : "rgba(241, 235, 224, 0.78)",
      borderColor: isDark ? "rgba(170, 184, 232, 0.15)" : "rgba(120, 108, 92, 0.13)",
    },
    inputStyle: {
      backgroundColor: isDark ? "rgba(22, 26, 52, 0.82)" : "rgba(250, 247, 241, 0.90)",
      borderColor: isDark ? "rgba(170, 184, 232, 0.22)" : "rgba(120, 108, 92, 0.18)",
    },
    pillStyle: {
      backgroundColor: isDark ? "rgba(22, 26, 52, 0.68)" : "rgba(250, 247, 241, 0.80)",
      borderColor: isDark ? "rgba(170, 184, 232, 0.16)" : "rgba(120, 108, 92, 0.15)",
    },
    selectedPillStyle: {
      backgroundColor: isDark ? "rgba(130, 152, 245, 0.24)" : "rgba(67, 83, 148, 0.14)",
      borderColor: isDark ? "rgba(174, 190, 255, 0.44)" : "rgba(67, 83, 148, 0.34)",
    },
    selectedPillTextColor: isDark ? "#F3F6FF" : "#243163",
    selectedPillCountColor: isDark ? "#FFFFFF" : "#1B2652",
    modalCardStyle: {
      backgroundColor: isDark ? "#191E3BF2" : "#FAF7F1F5",
      borderColor: isDark ? "rgba(170, 184, 232, 0.22)" : "rgba(120, 108, 92, 0.16)",
    },
  };
}

function statusColors(status: BoardStatus, isDark: boolean) {
  switch (status) {
    case "running":
      return {
        dot: "#10B981",
        accentBar: isDark ? "rgba(52, 211, 153, 0.82)" : "#10B981",
        badgeBg: isDark ? "rgba(16, 185, 129, 0.16)" : "rgba(16, 185, 129, 0.11)",
        badgeText: isDark ? "#6EE7B7" : "#047857",
        activeBorder: isDark ? "rgba(110, 231, 183, 0.24)" : "rgba(16, 185, 129, 0.22)",
      };
    case "needs_you":
      return {
        dot: "#F59E0B",
        accentBar: isDark ? "rgba(251, 191, 36, 0.86)" : "#F59E0B",
        badgeBg: isDark ? "rgba(245, 158, 11, 0.16)" : "rgba(245, 158, 11, 0.12)",
        badgeText: isDark ? "#FCD34D" : "#B45309",
        activeBorder: isDark ? "rgba(251, 191, 36, 0.26)" : "rgba(217, 119, 6, 0.24)",
      };
    case "error":
      return {
        dot: "#EF4444",
        accentBar: isDark ? "rgba(248, 113, 113, 0.86)" : "#EF4444",
        badgeBg: isDark ? "rgba(239, 68, 68, 0.16)" : "rgba(239, 68, 68, 0.11)",
        badgeText: isDark ? "#FCA5A5" : "#B91C1C",
        activeBorder: isDark ? "rgba(248, 113, 113, 0.26)" : "rgba(220, 38, 38, 0.20)",
      };
    case "done":
      return {
        dot: isDark ? "#94A3B8" : "#64748B",
        accentBar: isDark ? "rgba(148, 163, 184, 0.34)" : "rgba(100, 116, 139, 0.30)",
        badgeBg: isDark ? "rgba(148, 163, 184, 0.13)" : "rgba(100, 116, 139, 0.09)",
        badgeText: isDark ? "#CBD5E1" : "#475569",
        activeBorder: undefined,
      };
  }
}

function PulseStatusDot(props: {
  readonly color: string;
  readonly pulsing: boolean;
  readonly active: boolean;
  readonly size?: number | undefined;
}) {
  const size = props.size ?? 7;
  const shouldPulse = props.pulsing && props.active;
  // Native-driver Animated.loop avoids Reanimated per-frame shadow-tree commits while commit pausing is disabled.
  const progress = useAnimatedValue(0, { useNativeDriver: true });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives a native-driver Animated.loop pulse for active running indicators and stops immediately when inactive
  useEffect(() => {
    progress.setValue(0);
    if (!shouldPulse) return;
    const loop = NativeAnimated.loop(
      NativeAnimated.timing(progress, {
        toValue: 1,
        duration: 1500,
        easing: NativeEasing.out(NativeEasing.ease),
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => {
      loop.stop();
      progress.setValue(0);
    };
  }, [progress, shouldPulse]);

  const haloOpacity = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [0.5, 0],
  });
  const haloScale = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 2.45],
  });

  return (
    <View style={{ width: size + 5, height: size + 5 }} className="items-center justify-center">
      {shouldPulse ? (
        <NativeAnimated.View
          pointerEvents="none"
          style={{
            position: "absolute",
            width: size,
            height: size,
            borderRadius: size / 2,
            backgroundColor: props.color,
            opacity: haloOpacity,
            transform: [{ scale: haloScale }],
          }}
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

function StatusFilterPill(props: {
  readonly label: string;
  readonly count: number;
  readonly dotColor?: string | undefined;
  readonly selected: boolean;
  readonly surface: BoardCardSurface;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${props.label} ${props.count} 项`}
      accessibilityState={{ selected: props.selected }}
      onPress={() => {
        triggerLightSelectionHaptic();
        props.onPress();
      }}
      className={cn(
        "h-[34px] flex-row items-center gap-1.5 rounded-full border px-3 active:opacity-75",
        !props.selected && !props.surface.isRainyWindow && "border-border-subtle bg-card",
      )}
      style={props.selected ? props.surface.selectedPillStyle : props.surface.pillStyle}
    >
      {props.dotColor ? (
        <View
          style={{
            width: 6,
            height: 6,
            borderRadius: 3,
            backgroundColor: props.dotColor,
          }}
        />
      ) : null}
      <AppText
        textRole="caption"
        className={cn(
          props.selected
            ? "font-t3-semibold text-foreground"
            : "font-t3-medium text-foreground-secondary",
        )}
        style={
          props.selected && props.surface.selectedPillTextColor
            ? { color: props.surface.selectedPillTextColor }
            : undefined
        }
      >
        {props.label}
      </AppText>
      <AppText
        textRole="caption"
        className="font-t3-semibold tabular-nums text-foreground"
        style={
          props.selected && props.surface.selectedPillCountColor
            ? { color: props.surface.selectedPillCountColor }
            : undefined
        }
      >
        {props.count}
      </AppText>
    </Pressable>
  );
}

function CompactFilterPill(props: {
  readonly label: string;
  readonly count?: number | undefined;
  readonly selected: boolean;
  readonly surface: BoardCardSurface;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.count !== undefined ? `${props.label} ${props.count}` : props.label}
      accessibilityState={{ selected: props.selected }}
      onPress={() => {
        triggerLightSelectionHaptic();
        props.onPress();
      }}
      className={cn(
        "h-[30px] flex-row items-center gap-1 rounded-full border px-2.5 active:opacity-75",
        !props.selected && !props.surface.isRainyWindow && "border-border-subtle bg-subtle",
      )}
      style={props.selected ? props.surface.selectedPillStyle : props.surface.pillStyle}
    >
      <AppText
        textRole="micro"
        numberOfLines={1}
        className={cn(
          "max-w-[130px]",
          props.selected
            ? "font-t3-semibold text-foreground"
            : "font-t3-medium text-foreground-muted",
        )}
        style={
          props.selected && props.surface.selectedPillTextColor
            ? { color: props.surface.selectedPillTextColor }
            : undefined
        }
      >
        {props.label}
      </AppText>
      {props.count !== undefined ? (
        <AppText
          textRole="micro"
          className={cn(
            "tabular-nums",
            props.selected ? "font-t3-medium text-foreground" : "text-foreground-tertiary",
          )}
          style={
            props.selected && props.surface.selectedPillCountColor
              ? { color: props.surface.selectedPillCountColor }
              : undefined
          }
        >
          {props.count}
        </AppText>
      ) : null}
    </Pressable>
  );
}

function BoardTaskCard(props: {
  readonly item: BoardItem;
  readonly nowMs: number;
  readonly surface: BoardCardSurface;
  readonly pulseActive: boolean;
  readonly errorExpanded: boolean;
  readonly onToggleErrorDetail: (threadKey: string) => void;
  readonly onOpenThread: (environmentId: EnvironmentId, threadId: string) => void;
}) {
  const { item, surface } = props;
  const palette = statusColors(item.status, surface.isDark);
  const relativeTime = formatBoardRelativeTime(
    new Date(item.effectiveUpdatedAtMs).toISOString(),
    props.nowMs,
  );
  const childCount = item.childItems.length;
  const errorSummary =
    item.status === "error" ? summarizeBoardError(item.thread.runtime?.lastError) : null;
  const canExpandErrorDetail =
    errorSummary !== null &&
    (errorSummary.matched || errorSummary.detail.length > 26 || errorSummary.detail.includes("\n"));

  const metaParts: string[] = [item.projectName];
  if (item.modelLabel) {
    metaParts.push(item.modelLabel);
  }
  if (childCount > 0) {
    metaParts.push(
      item.activeChildren > 0
        ? `${childCount} 子任务 (${item.activeChildren} 运行中)`
        : `${childCount} 子任务`,
    );
  }
  const metaLine = metaParts.join(" · ");

  const errorBannerStyle: ViewStyle = {
    backgroundColor: surface.isDark ? "rgba(239, 68, 68, 0.12)" : "rgba(239, 68, 68, 0.08)",
    borderColor: surface.isDark ? "rgba(248, 113, 113, 0.24)" : "rgba(220, 38, 38, 0.18)",
  };
  const errorIconColor = surface.isDark ? "#FCA5A5" : "#DC2626";
  const errorSummaryColor = surface.isDark ? "#FECACA" : "#B91C1C";
  const errorActionColor = surface.isDark ? "rgba(252, 165, 165, 0.88)" : "rgba(185, 28, 28, 0.78)";
  const errorDetailBg = surface.isDark ? "rgba(15, 18, 36, 0.48)" : "rgba(127, 29, 29, 0.06)";
  const errorDetailColor = surface.isDark ? "rgba(254, 202, 202, 0.84)" : "rgba(153, 27, 27, 0.88)";

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`打开任务 ${item.thread.title}，状态${item.statusLabel}`}
      onPress={() => {
        triggerLightSelectionHaptic();
        props.onOpenThread(item.thread.environmentId, item.thread.id);
      }}
      className={cn(
        "relative overflow-hidden rounded-[18px] border py-3 pl-[18px] pr-3.5 active:opacity-80",
        !surface.isRainyWindow && "border-border-subtle bg-card",
      )}
      style={[
        surface.cardStyle,
        palette.activeBorder ? { borderColor: palette.activeBorder } : undefined,
      ]}
    >
      <View
        pointerEvents="none"
        style={{
          position: "absolute",
          left: 6,
          top: 10,
          bottom: 10,
          width: 3,
          borderRadius: 999,
          backgroundColor: palette.accentBar,
        }}
      />

      <View className="flex-row items-center gap-2.5">
        <View className="min-w-0 flex-1 gap-1.5">
          <View className="flex-row items-center gap-2">
            <PulseStatusDot
              color={palette.dot}
              pulsing={item.status === "running"}
              active={props.pulseActive}
              size={7}
            />
            <AppText
              textRole="body"
              numberOfLines={1}
              className="min-w-0 flex-1 font-t3-semibold text-foreground"
            >
              {item.thread.title}
            </AppText>
            <View
              className="shrink-0 rounded-full px-2 py-0.5"
              style={{ backgroundColor: palette.badgeBg }}
            >
              <AppText
                textRole="micro"
                className="font-t3-medium"
                style={{ color: palette.badgeText }}
              >
                {item.statusLabel}
              </AppText>
            </View>
          </View>

          <View className="flex-row items-center justify-between gap-2 pl-[19px]">
            <AppText
              textRole="micro"
              numberOfLines={1}
              className="min-w-0 flex-1 text-foreground-muted"
            >
              {metaLine}
            </AppText>
            {relativeTime.length > 0 ? (
              <AppText textRole="micro" className="shrink-0 tabular-nums text-foreground-tertiary">
                {relativeTime}
              </AppText>
            ) : null}
          </View>
        </View>

        <SymbolView name="chevron.right" size={11} tintColorClassName="accent-chevron" />
      </View>

      {errorSummary !== null ? (
        canExpandErrorDetail ? (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: props.errorExpanded }}
            accessibilityLabel={props.errorExpanded ? "收起错误详情" : "查看错误详情"}
            onPress={(event) => {
              event.stopPropagation();
              triggerLightSelectionHaptic();
              props.onToggleErrorDetail(item.threadKey);
            }}
            className="mt-2.5 rounded-xl border px-2.5 py-2 active:opacity-80"
            style={errorBannerStyle}
          >
            <View className="flex-row items-center gap-2">
              <SymbolView name="exclamationmark.triangle" size={13} tintColor={errorIconColor} />
              <AppText
                textRole="micro"
                numberOfLines={props.errorExpanded ? undefined : 1}
                className="min-w-0 flex-1 font-t3-medium"
                style={{ color: errorSummaryColor }}
              >
                {errorSummary.summary}
              </AppText>
              <View className="shrink-0 flex-row items-center gap-0.5">
                <AppText textRole="micro" style={{ color: errorActionColor }}>
                  {props.errorExpanded ? "收起" : errorSummary.matched ? "查看详情" : "展开"}
                </AppText>
                <SymbolView
                  name={props.errorExpanded ? "chevron.up" : "chevron.down"}
                  size={10}
                  tintColor={errorIconColor}
                />
              </View>
            </View>
            {props.errorExpanded ? (
              <View
                className="mt-1.5 rounded-lg px-2 py-1.5"
                style={{ backgroundColor: errorDetailBg }}
              >
                <AppText
                  textRole="micro"
                  numberOfLines={6}
                  selectable
                  style={{ color: errorDetailColor }}
                >
                  {errorSummary.detail}
                </AppText>
              </View>
            ) : null}
          </Pressable>
        ) : (
          <View
            className="mt-2.5 flex-row items-center gap-2 rounded-xl border px-2.5 py-2"
            style={errorBannerStyle}
          >
            <SymbolView name="exclamationmark.triangle" size={13} tintColor={errorIconColor} />
            <AppText
              textRole="micro"
              numberOfLines={1}
              className="min-w-0 flex-1 font-t3-medium"
              style={{ color: errorSummaryColor }}
            >
              {errorSummary.summary}
            </AppText>
          </View>
        )
      ) : null}
    </Pressable>
  );
}

function DelegationChildRow(props: {
  readonly child: BoardChildItem;
  readonly nowMs: number;
  readonly surface: BoardCardSurface;
  readonly pulseActive: boolean;
  readonly onOpenThread: (environmentId: EnvironmentId, threadId: string) => void;
}) {
  const { child, surface } = props;
  const palette = statusColors(child.status, surface.isDark);
  const indent = Math.min(child.depth - 1, 2) * 12;
  const relativeTime = formatBoardRelativeTime(
    new Date(child.updatedAtMs).toISOString(),
    props.nowMs,
  );
  const metaParts = [RELATION_LABELS[child.relation]];
  if (child.modelLabel) metaParts.push(child.modelLabel);
  if (relativeTime.length > 0) metaParts.push(relativeTime);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`打开子任务 ${child.thread.title}，状态${child.statusLabel}`}
      onPress={() => props.onOpenThread(child.thread.environmentId, child.thread.id)}
      className={cn(
        "flex-row items-center gap-2 rounded-xl border px-3 py-2 active:opacity-80",
        !surface.isRainyWindow && "border-border-subtle bg-subtle",
      )}
      style={[surface.subtleCardStyle, indent > 0 ? { marginLeft: indent } : undefined]}
    >
      <PulseStatusDot
        color={palette.dot}
        pulsing={child.status === "running"}
        active={props.pulseActive}
        size={6}
      />
      <View className="min-w-0 flex-1">
        <AppText textRole="footnote" numberOfLines={1} className="font-t3-medium text-foreground">
          {child.thread.title}
        </AppText>
        <AppText textRole="micro" numberOfLines={1} className="text-foreground-muted">
          {metaParts.join(" · ")}
        </AppText>
      </View>
      <View className="rounded-full px-2 py-0.5" style={{ backgroundColor: palette.badgeBg }}>
        <AppText textRole="micro" className="font-t3-medium" style={{ color: palette.badgeText }}>
          {child.statusLabel}
        </AppText>
      </View>
      <SymbolView name="chevron.right" size={11} tintColorClassName="accent-chevron" />
    </Pressable>
  );
}

function DelegationTreeCard(props: {
  readonly tree: BoardDelegationTree;
  readonly nowMs: number;
  readonly surface: BoardCardSurface;
  readonly pulseActive: boolean;
  readonly onOpenThread: (environmentId: EnvironmentId, threadId: string) => void;
}) {
  const { tree, surface } = props;
  const [expandedAll, setExpandedAll] = useState(false);
  const rootPalette = statusColors(tree.root.status, surface.isDark);
  const visibleChildren =
    expandedAll || tree.children.length <= 3 ? tree.children : tree.children.slice(0, 3);
  const hiddenCount = tree.children.length - visibleChildren.length;

  return (
    <View
      className={cn(
        "gap-2 rounded-[18px] border p-3.5",
        !surface.isRainyWindow && "border-border-subtle bg-card",
      )}
      style={[
        surface.cardStyle,
        tree.runningChildren > 0 && rootPalette.activeBorder
          ? { borderColor: rootPalette.activeBorder }
          : undefined,
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`打开父任务 ${tree.root.thread.title}`}
        onPress={() => props.onOpenThread(tree.root.thread.environmentId, tree.root.thread.id)}
        className="flex-row items-center gap-2 active:opacity-75"
      >
        <PulseStatusDot
          color={rootPalette.dot}
          pulsing={tree.root.status === "running"}
          active={props.pulseActive}
          size={7}
        />
        <View className="min-w-0 flex-1">
          <AppText textRole="body" numberOfLines={1} className="font-t3-semibold text-foreground">
            {tree.root.thread.title}
          </AppText>
          <AppText textRole="micro" numberOfLines={1} className="text-foreground-muted">
            {tree.root.projectName} · {tree.totalChildren} 子任务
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
        <SymbolView name="chevron.right" size={12} tintColorClassName="accent-chevron" />
      </Pressable>

      <View className="gap-1.5 border-l-2 border-border pl-2.5">
        {visibleChildren.map((child) => (
          <DelegationChildRow
            key={child.threadKey}
            child={child}
            nowMs={props.nowMs}
            surface={surface}
            pulseActive={props.pulseActive}
            onOpenThread={props.onOpenThread}
          />
        ))}
        {hiddenCount > 0 || (expandedAll && tree.children.length > 3) ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              triggerLightSelectionHaptic();
              setExpandedAll((current) => !current);
            }}
            className="self-start py-0.5 active:opacity-65"
          >
            <AppText textRole="micro" className="font-t3-medium text-primary-text">
              {expandedAll ? "收起部分子任务" : `展开其余 ${hiddenCount} 个子任务`}
            </AppText>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

function SwarmMemberBadge(props: {
  readonly member: BoardSwarmMember;
  readonly surface: BoardCardSurface;
}) {
  const { member, surface } = props;
  const memberStatus: BoardStatus =
    member.state === "running" ? "running" : member.state === "waiting" ? "needs_you" : "done";
  const palette = statusColors(memberStatus, surface.isDark);
  const ended = member.state === "killed" || member.state === "stopped";

  return (
    <View
      className={cn(
        "flex-row items-center gap-1 rounded-full border px-2 py-0.5",
        !surface.isRainyWindow && "border-border-subtle bg-subtle",
        ended && "opacity-65",
      )}
      style={[
        surface.subtleCardStyle,
        member.state === "running" && palette.activeBorder
          ? { borderColor: palette.activeBorder }
          : undefined,
      ]}
    >
      <View
        style={{
          width: 6,
          height: 6,
          borderRadius: 3,
          backgroundColor: palette.dot,
        }}
      />
      <AppText
        textRole="micro"
        numberOfLines={1}
        className={cn(
          "max-w-[120px]",
          ended ? "text-foreground-muted" : "font-t3-medium text-foreground",
        )}
      >
        @{member.name}
      </AppText>
    </View>
  );
}

function ActiveSwarmCard(props: {
  readonly swarm: BoardSwarmSummary;
  readonly nowMs: number;
  readonly surface: BoardCardSurface;
  readonly pulseActive: boolean;
}) {
  const { swarm, surface } = props;
  const [showAllMembers, setShowAllMembers] = useState(false);
  const hasRunning = swarm.runningMembers > 0;
  const runningPalette = statusColors("running", surface.isDark);
  const waitingPalette = statusColors("needs_you", surface.isDark);
  const headerPalette = hasRunning ? runningPalette : waitingPalette;
  const updatedLabel = formatBoardRelativeTime(swarm.updatedAt, props.nowMs);
  const summaryText = formatSwarmMemberSummary(swarm);

  const liveMembers = swarm.members.filter(
    (member) => member.state === "running" || member.state === "waiting",
  );
  const endedMembers = swarm.members.filter(
    (member) => member.state === "killed" || member.state === "stopped",
  );
  const displayedMembers = showAllMembers ? swarm.members : liveMembers;

  return (
    <View
      className={cn(
        "gap-2 rounded-[18px] border p-3.5",
        !surface.isRainyWindow && "border-border-subtle bg-card",
      )}
      style={[
        surface.cardStyle,
        hasRunning && runningPalette.activeBorder
          ? { borderColor: runningPalette.activeBorder }
          : undefined,
      ]}
    >
      <View className="flex-row items-center justify-between gap-2">
        <View className="min-w-0 flex-1 flex-row items-center gap-2">
          <PulseStatusDot
            color={headerPalette.dot}
            pulsing={hasRunning}
            active={props.pulseActive}
            size={8}
          />
          <AppText
            textRole="body"
            numberOfLines={1}
            className="min-w-0 flex-1 font-t3-semibold text-foreground"
          >
            {swarm.title}
          </AppText>
        </View>
        <View
          className="shrink-0 rounded-full px-2 py-0.5"
          style={{ backgroundColor: headerPalette.badgeBg }}
        >
          <AppText
            textRole="micro"
            className="font-t3-medium tabular-nums"
            style={{ color: headerPalette.badgeText }}
          >
            {hasRunning ? `${swarm.runningMembers} 运行中` : "协作中"}
          </AppText>
        </View>
      </View>

      {swarm.goalTitle || swarm.goalLine ? (
        <AppText textRole="caption" numberOfLines={1} className="text-foreground-secondary">
          {swarm.goalTitle ?? swarm.goalLine}
        </AppText>
      ) : null}

      <View className="flex-row items-center justify-between gap-2">
        <AppText textRole="micro" className="tabular-nums text-foreground-muted">
          {summaryText}
        </AppText>
        {endedMembers.length > 0 ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              triggerLightSelectionHaptic();
              setShowAllMembers((current) => !current);
            }}
            hitSlop={6}
            className="active:opacity-65"
          >
            <AppText textRole="micro" className="font-t3-medium text-primary-text">
              {showAllMembers ? "收起已结束" : `查看全部成员 (${swarm.members.length})`}
            </AppText>
          </Pressable>
        ) : null}
      </View>

      {displayedMembers.length > 0 ? (
        <View className="flex-row flex-wrap gap-1.5">
          {displayedMembers.map((member) => (
            <SwarmMemberBadge
              key={`${swarm.swarmId}:${member.name}`}
              member={member}
              surface={surface}
            />
          ))}
        </View>
      ) : null}

      {swarm.latestMessage ? (
        <View
          className={cn(
            "gap-0.5 rounded-lg border px-2.5 py-2",
            !surface.isRainyWindow && "border-border-subtle bg-subtle",
          )}
          style={surface.subtleCardStyle}
        >
          <View className="flex-row items-center justify-between gap-2">
            <AppText textRole="micro" className="font-t3-medium text-foreground-muted">
              @{swarm.latestMessage.agent}
            </AppText>
            {updatedLabel.length > 0 ? (
              <AppText textRole="micro" className="tabular-nums text-foreground-tertiary">
                {updatedLabel}
              </AppText>
            ) : null}
          </View>
          <AppText textRole="caption" numberOfLines={2} className="text-foreground">
            {swarm.latestMessage.text}
          </AppText>
        </View>
      ) : null}
    </View>
  );
}

function CompletedSwarmRow(props: {
  readonly swarm: BoardSwarmSummary;
  readonly nowMs: number;
  readonly surface: BoardCardSurface;
  readonly isLast: boolean;
}) {
  const { swarm, surface } = props;
  const [expanded, setExpanded] = useState(false);
  const [showMembers, setShowMembers] = useState(false);
  const donePalette = statusColors("done", surface.isDark);
  const updatedLabel = formatBoardRelativeTime(swarm.updatedAt, props.nowMs);
  const summaryText = formatSwarmMemberSummary(swarm);

  return (
    <View className={cn(!props.isLast && "border-b border-border-subtle")}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        accessibilityLabel={`${swarm.title}，共 ${swarm.totalMembers} 人`}
        onPress={() => {
          triggerLightSelectionHaptic();
          setExpanded((current) => !current);
        }}
        className="flex-row items-center gap-2 px-3.5 py-2.5 active:opacity-75"
      >
        <View
          style={{
            width: 6,
            height: 6,
            borderRadius: 3,
            backgroundColor: donePalette.dot,
          }}
        />
        <AppText
          textRole="footnote"
          numberOfLines={1}
          className="min-w-0 flex-1 font-t3-medium text-foreground"
        >
          {swarm.title}
        </AppText>
        <AppText textRole="micro" className="shrink-0 tabular-nums text-foreground-tertiary">
          {swarm.totalMembers} 人{updatedLabel.length > 0 ? ` · ${updatedLabel}` : ""}
        </AppText>
        <SymbolView
          name={expanded ? "chevron.down" : "chevron.right"}
          size={11}
          tintColorClassName="accent-chevron"
        />
      </Pressable>

      {expanded ? (
        <View className="gap-2 px-3.5 pb-3 pl-[26px]">
          {swarm.goalTitle || swarm.goalLine ? (
            <AppText textRole="caption" numberOfLines={2} className="text-foreground-secondary">
              {swarm.goalTitle ?? swarm.goalLine}
            </AppText>
          ) : null}

          <View className="flex-row items-center justify-between gap-2">
            <AppText textRole="micro" className="tabular-nums text-foreground-muted">
              {summaryText}
            </AppText>
            {swarm.members.length > 0 ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => setShowMembers((current) => !current)}
                hitSlop={6}
                className="active:opacity-65"
              >
                <AppText textRole="micro" className="font-t3-medium text-primary-text">
                  {showMembers ? "收起成员" : `查看全部成员 (${swarm.members.length})`}
                </AppText>
              </Pressable>
            ) : null}
          </View>

          {showMembers && swarm.members.length > 0 ? (
            <View className="flex-row flex-wrap gap-1.5">
              {swarm.members.map((member) => (
                <SwarmMemberBadge
                  key={`${swarm.swarmId}:${member.name}`}
                  member={member}
                  surface={surface}
                />
              ))}
            </View>
          ) : null}

          {swarm.latestMessage ? (
            <View
              className={cn(
                "gap-0.5 rounded-lg border px-2.5 py-2",
                !surface.isRainyWindow && "border-border-subtle bg-subtle",
              )}
              style={surface.subtleCardStyle}
            >
              <AppText textRole="micro" className="font-t3-medium text-foreground-muted">
                最后动态 · @{swarm.latestMessage.agent}
              </AppText>
              <AppText textRole="caption" numberOfLines={2} className="text-foreground-secondary">
                {swarm.latestMessage.text}
              </AppText>
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

function TasksListHeader(props: {
  readonly counts: BoardCounts;
  readonly projectOptions: readonly BoardProjectOption[];
  readonly bucket: BoardBucket;
  readonly selectedProjectKey: string | null;
  readonly query: string;
  readonly searchExpanded: boolean;
  readonly autoFocusSearch: boolean;
  readonly range: BoardRange;
  readonly currentRangeOption: (typeof RANGE_OPTIONS)[number];
  readonly surface: BoardCardSurface;
  readonly isRainyWindow: boolean;
  readonly runningDotColor: string;
  readonly needsYouDotColor: string;
  readonly errorDotColor: string;
  readonly doneDotColor: string;
  readonly onSelectBucket: (target: BoardBucket) => void;
  readonly onChangeQuery: (value: string) => void;
  readonly onSelectProjectKey: (projectKey: string | null) => void;
  readonly onClearRange: () => void;
}) {
  const { surface } = props;
  const isCustomRange = props.range !== "all";
  const visibleBuckets = selectVisibleStatusBuckets(props.counts, props.bucket);
  const showProjectRow = shouldShowProjectFilterRow(
    props.projectOptions.length,
    props.selectedProjectKey,
  );
  const dotColorForBucket = (target: BoardBucket): string | undefined => {
    switch (target) {
      case "running":
        return props.runningDotColor;
      case "needs_you":
        return props.needsYouDotColor;
      case "error":
        return props.errorDotColor;
      case "done":
        return props.doneDotColor;
      case "all":
        return undefined;
    }
  };

  return (
    <View className="gap-2 pb-2.5">
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerClassName="flex-row items-center gap-1.5"
      >
        {visibleBuckets.map((item) => (
          <StatusFilterPill
            key={item.bucket}
            label={item.label}
            count={item.count}
            dotColor={dotColorForBucket(item.bucket)}
            selected={props.bucket === item.bucket}
            surface={surface}
            onPress={() => props.onSelectBucket(item.bucket)}
          />
        ))}
      </ScrollView>

      {isCustomRange ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`清除时间范围筛选：${props.currentRangeOption.label}`}
          onPress={() => {
            triggerLightSelectionHaptic();
            props.onClearRange();
          }}
          className="h-[28px] self-start flex-row items-center gap-1.5 rounded-full border px-2.5 active:opacity-75"
          style={surface.selectedPillStyle}
        >
          <SymbolView
            name="calendar.badge.clock"
            size={12}
            tintColor={surface.selectedPillTextColor}
            tintColorClassName={surface.selectedPillTextColor ? undefined : "accent-foreground"}
          />
          <AppText
            textRole="micro"
            className="font-t3-medium text-foreground"
            style={
              surface.selectedPillTextColor ? { color: surface.selectedPillTextColor } : undefined
            }
          >
            时间：{props.currentRangeOption.label}
          </AppText>
          <SymbolView
            name="xmark.circle.fill"
            size={13}
            tintColor={surface.selectedPillTextColor}
            tintColorClassName={surface.selectedPillTextColor ? undefined : "accent-icon-muted"}
          />
        </Pressable>
      ) : null}

      {props.searchExpanded ? (
        <Animated.View
          entering={FadeIn.duration(160).reduceMotion(ReduceMotion.System)}
          className={cn(
            "flex-row items-center gap-2 rounded-2xl border px-3",
            !props.isRainyWindow && "border-input-border bg-input",
          )}
          style={surface.inputStyle}
        >
          <SymbolView name="magnifyingglass" size={14} tintColorClassName="accent-icon-muted" />
          <AppTextInput
            accessibilityLabel="搜索任务标题、项目或模型"
            value={props.query}
            onChangeText={props.onChangeQuery}
            autoFocus={props.autoFocusSearch}
            placeholder="搜索任务、项目或模型"
            returnKeyType="search"
            className="min-h-9 flex-1 border-0 bg-transparent px-0 py-1.5 text-sm"
          />
          {props.query.length > 0 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="清空搜索"
              onPress={() => {
                triggerLightSelectionHaptic();
                props.onChangeQuery("");
              }}
              hitSlop={8}
              className="p-0.5 active:opacity-60"
            >
              <SymbolView
                name="xmark.circle.fill"
                size={15}
                tintColorClassName="accent-icon-muted"
              />
            </Pressable>
          ) : null}
        </Animated.View>
      ) : null}

      {showProjectRow ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerClassName="flex-row items-center gap-1.5 pr-1"
        >
          <CompactFilterPill
            label="全部"
            selected={props.selectedProjectKey === null}
            surface={surface}
            onPress={() => props.onSelectProjectKey(null)}
          />
          {props.projectOptions.map((option) => (
            <CompactFilterPill
              key={option.projectKey}
              label={option.name}
              count={option.count}
              selected={props.selectedProjectKey === option.projectKey}
              surface={surface}
              onPress={() =>
                props.onSelectProjectKey(
                  props.selectedProjectKey === option.projectKey ? null : option.projectKey,
                )
              }
            />
          ))}
        </ScrollView>
      ) : null}
    </View>
  );
}

function TasksEmptyState(props: {
  readonly hasActiveFilter: boolean;
  readonly isRainyWindow: boolean;
  readonly surface: BoardCardSurface;
  readonly onResetFilters: () => void;
}) {
  return (
    <View
      className={cn(
        "items-center justify-center gap-2 rounded-[18px] border px-5 py-8",
        !props.isRainyWindow && "border-border-subtle bg-card",
      )}
      style={props.surface.cardStyle}
    >
      <SymbolView name="square.grid.2x2" size={22} tintColorClassName="accent-icon-muted" />
      <AppText textRole="footnote" className="font-t3-medium text-foreground">
        当前条件下没有任务
      </AppText>
      <AppText textRole="caption" className="text-center text-foreground-muted">
        {props.hasActiveFilter
          ? "试试放宽时间范围、切换状态或清空搜索关键词。"
          : "开始一次对话后，所有任务的实时状态会汇总在这里。"}
      </AppText>
      {props.hasActiveFilter ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            triggerLightSelectionHaptic();
            props.onResetFilters();
          }}
          className="mt-1 rounded-full border px-3.5 py-1.5 active:opacity-75"
          style={props.surface.selectedPillStyle}
        >
          <AppText
            textRole="micro"
            className="font-t3-semibold text-foreground"
            style={
              props.surface.selectedPillTextColor
                ? { color: props.surface.selectedPillTextColor }
                : undefined
            }
          >
            重置筛选
          </AppText>
        </Pressable>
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

function createScreenSwarmController(
  setSwarmState: (updater: (previous: SwarmPollState) => SwarmPollState) => void,
  setNowMs: (nowMs: number) => void,
): SwarmSnapshotController {
  return createSwarmSnapshotController({
    fetchSnapshot: fetchSwarmBoardsSnapshot,
    onLoadingStart: (requestConnectionKey) => {
      setSwarmState((previous) => ({
        connectionKey: requestConnectionKey,
        boards: previous.connectionKey === requestConnectionKey ? previous.boards : [],
        loading: true,
        error: previous.connectionKey === requestConnectionKey ? previous.error : null,
      }));
    },
    onLoadingCancel: () => {
      setSwarmState((previous) => (previous.loading ? { ...previous, loading: false } : previous));
    },
    onResult: ({ connectionKey: requestConnectionKey, nowMs: completedAt, result }) => {
      setNowMs(completedAt);
      setSwarmState((previous) => ({
        connectionKey: requestConnectionKey,
        boards: result.ok
          ? result.boards
          : previous.connectionKey === requestConnectionKey
            ? previous.boards
            : [],
        loading: false,
        error: result.ok ? null : result.error,
      }));
    },
  });
}

export function PanoramicBoardScreen() {
  const isFocused = useIsFocused();
  const tabActive = useContext(NativeWorkspaceTabActivityContext)?.active ?? true;
  const appActive = useAppActive();
  const reduceMotion = useReduceMotionEnabled();
  const pulseActive = shouldRunPulseAnimation({ isFocused, tabActive, appActive, reduceMotion });
  const insets = useSafeAreaInsets();
  const barOverlap = useBarOverlap();
  const contentBottomInset = useContentBottomInset();
  const workspace = useWorkspaceTabs();
  const selectDetail = useSelectWorkspaceDetail();
  const { themeId, themeAppearance } = useAppearancePreferences();
  const { environments } = useEnvironments();
  const retryEnvironment = useAtomCommand(environmentCatalog.retryNow, "environment retry");
  const threads = useThreadShells();
  const projects = useProjects();

  const [segment, setSegment] = useState<BoardSegment>("tasks");
  const [range, setRange] = useState<BoardRange>("all");
  const [bucket, setBucket] = useState<BoardBucket>("all");
  const [selectedProjectKey, setSelectedProjectKey] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [expandedErrorKeys, setExpandedErrorKeys] = useState<readonly string[]>([]);
  const [rangeMenuOpen, setRangeMenuOpen] = useState(false);
  const [historyExpanded, setHistoryExpanded] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [taskRefreshing, setTaskRefreshing] = useState(false);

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

  const taskRefreshControllerRef = useRef<TaskBoardRefreshController | null>(null);
  const swarmControllerRef = useRef<SwarmSnapshotController | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- disposes active task-refresh subscriptions and in-flight swarm requests on unmount
  useEffect(() => {
    return () => {
      taskRefreshControllerRef.current?.dispose();
      taskRefreshControllerRef.current = null;
      swarmControllerRef.current?.dispose();
      swarmControllerRef.current = null;
    };
  }, []);

  const shouldPollSwarm =
    segment === "collaboration" && isFocused && tabActive && appActive && customConnection !== null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls /api/custom/swarm-boards while the Collaboration view is visible and active, aborting on blur, env switch, or unmount
  useEffect(() => {
    if (!shouldPollSwarm || customConnection === null) {
      swarmControllerRef.current?.cancel({ clearLoading: true });
      return;
    }

    if (swarmControllerRef.current === null) {
      swarmControllerRef.current = createScreenSwarmController(setSwarmState, setNowMs);
    }
    const controller = swarmControllerRef.current;
    void controller.load({
      connection: customConnection,
      connectionKey,
      manual: false,
    });
    const timer = setInterval(() => {
      void controller.load({
        connection: customConnection,
        connectionKey,
        manual: false,
      });
    }, SWARM_POLL_INTERVAL_MS);

    return () => {
      clearInterval(timer);
      controller.cancel();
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

  const visibleSwarmBoards = swarmState.connectionKey === connectionKey ? swarmState.boards : [];
  const swarmError = swarmState.connectionKey === connectionKey ? swarmState.error : null;
  const swarmRefreshing =
    shouldPollSwarm && swarmState.connectionKey === connectionKey && swarmState.loading;
  const { active: activeSwarms, completed: completedSwarms } = useMemo(
    () => partitionSwarmBoards(visibleSwarmBoards),
    [visibleSwarmBoards],
  );

  const segmentOptions = useMemo<
    readonly { readonly value: BoardSegment; readonly label: string }[]
  >(
    () => [
      { value: "tasks", label: "全部任务" },
      {
        value: "collaboration",
        label: activeSwarms.length > 0 ? `协作追踪 (${activeSwarms.length})` : "协作追踪",
      },
    ],
    [activeSwarms.length],
  );

  const currentRangeOption =
    RANGE_OPTIONS.find((option) => option.value === range) ?? RANGE_OPTIONS[3]!;
  const hasActiveFilter =
    bucket !== "all" || selectedProjectKey !== null || range !== "all" || query.trim().length > 0;

  const bottomPadding =
    Math.max(insets.bottom, 18) +
    Math.max(contentBottomInset, workspace?.bottomClearance ?? 0) +
    32;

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

  const selectBucket = (target: BoardBucket) => {
    if (target === "all") {
      setBucket("all");
      return;
    }
    setBucket((current) => (current === target ? "all" : target));
  };

  const resetAllFilters = () => {
    setBucket("all");
    setSelectedProjectKey(null);
    setRange("all");
    setQuery("");
    setSearchOpen(false);
  };

  const searchExpanded = shouldShowSearchInput(searchOpen, query);
  const isCustomRange = range !== "all";
  const activeToolbarTint = isDark ? "#A5B4FC" : "#4353A4";

  const handleToggleSearch = () => {
    triggerLightSelectionHaptic();
    if (searchExpanded) {
      Keyboard.dismiss();
      setQuery("");
      setSearchOpen(false);
    } else {
      setSearchOpen(true);
    }
  };

  const handleOpenRangeMenu = () => {
    triggerLightSelectionHaptic();
    Keyboard.dismiss();
    setRangeMenuOpen(true);
  };

  const handleToggleErrorDetail = (threadKey: string) => {
    setExpandedErrorKeys((current) =>
      current.includes(threadKey)
        ? current.filter((key) => key !== threadKey)
        : [...current, threadKey],
    );
  };

  const handleSelectSegment = (next: BoardSegment) => {
    triggerLightSelectionHaptic();
    if (next !== "tasks") {
      Keyboard.dismiss();
    }
    setSegment(next);
  };

  const handleTaskRefresh = () => {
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
  };

  const handleSwarmRefresh = () => {
    setNowMs(Date.now());
    if (swarmControllerRef.current === null) {
      swarmControllerRef.current = createScreenSwarmController(setSwarmState, setNowMs);
    }
    void swarmControllerRef.current.load({
      connection: customConnection,
      connectionKey,
      manual: true,
    });
  };

  const runningPalette = statusColors("running", isDark);
  const needsYouPalette = statusColors("needs_you", isDark);
  const errorPalette = statusColors("error", isDark);
  const donePalette = statusColors("done", isDark);
  const expandedErrorKeySet = useMemo(() => new Set(expandedErrorKeys), [expandedErrorKeys]);
  const taskListExtraData = `${nowMs}:${pulseActive ? 1 : 0}:${isRainyWindow ? 1 : 0}:${isDark ? 1 : 0}:${expandedErrorKeys.join("|")}`;
  const headerTopPadding = Platform.OS === "ios" ? barOverlap + 10 : isRainyWindow ? 16 : 10;
  const androidBarActions: ReadonlyArray<AppBarAction> | undefined =
    Platform.OS === "android" && segment === "tasks"
      ? [
          {
            accessibilityLabel: searchExpanded ? "收起搜索" : "搜索任务",
            icon: searchExpanded ? "xmark" : "magnifyingglass",
            selected: searchExpanded || query.trim().length > 0,
            tintColor: searchExpanded || query.trim().length > 0 ? activeToolbarTint : undefined,
            onPress: handleToggleSearch,
          },
          {
            accessibilityLabel: `筛选时间范围，当前${currentRangeOption.label}`,
            icon: "calendar.badge.clock",
            selected: isCustomRange,
            tintColor: isCustomRange ? activeToolbarTint : undefined,
            onPress: handleOpenRangeMenu,
          },
        ]
      : undefined;
  const emptySwarmTitle = swarmError
    ? "暂时无法读取协作状态"
    : customConnection === null
      ? "未连接到主机环境"
      : "当前没有运行中的协作团队";
  const emptySwarmDetail = swarmError
    ? swarmError
    : customConnection === null
      ? "连接主机后即可实时追踪多智能体协作动态。"
      : "发起新的协作任务时，活跃成员和进度会实时出现在这里。";

  return (
    <View className={cn("flex-1", isRainyWindow ? "bg-transparent" : "bg-screen")}>
      {isRainyWindow ? <RainyWindowBackground appearance={themeAppearance} /> : null}

      {Platform.OS === "ios" ? (
        <Toolbar placement="right">
          {segment === "tasks" ? (
            <>
              <Toolbar.Button
                identifier="board-search"
                accessibilityLabel={searchExpanded ? "收起搜索" : "搜索任务"}
                icon={searchExpanded ? "xmark" : "magnifyingglass"}
                tintColor={
                  searchExpanded || query.trim().length > 0 ? activeToolbarTint : undefined
                }
                onPress={handleToggleSearch}
              />
              <Toolbar.Button
                identifier="board-range"
                accessibilityLabel={`筛选时间范围，当前${currentRangeOption.label}`}
                icon="calendar"
                tintColor={isCustomRange ? activeToolbarTint : undefined}
                onPress={handleOpenRangeMenu}
              />
            </>
          ) : null}
        </Toolbar>
      ) : (
        <AppBar title="看板" hideBottomBorder actions={androidBarActions} />
      )}

      <View
        className="px-4 pb-2"
        style={{
          paddingTop: headerTopPadding,
        }}
      >
        <SegmentedControl
          options={segmentOptions}
          selected={segment}
          onSelect={handleSelectSegment}
          size="compact"
          role="tab"
        />
      </View>

      {segment === "tasks" ? (
        <LegendList
          className="flex-1"
          renderScrollComponent={Platform.OS === "ios" ? NativeScrollView : undefined}
          data={board.items}
          extraData={taskListExtraData}
          keyExtractor={taskCardKeyExtractor}
          estimatedItemSize={84}
          drawDistance={500}
          recycleItems
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{
            paddingHorizontal: 16,
            paddingTop: 2,
            paddingBottom: bottomPadding,
          }}
          ItemSeparatorComponent={TaskCardSeparator}
          refreshControl={
            <RefreshControl refreshing={taskRefreshing} onRefresh={handleTaskRefresh} />
          }
          ListHeaderComponent={
            <TasksListHeader
              counts={board.counts}
              projectOptions={board.projectOptions}
              bucket={bucket}
              selectedProjectKey={selectedProjectKey}
              query={query}
              searchExpanded={searchExpanded}
              autoFocusSearch={searchOpen && query.length === 0}
              range={range}
              currentRangeOption={currentRangeOption}
              surface={surface}
              isRainyWindow={isRainyWindow}
              runningDotColor={runningPalette.dot}
              needsYouDotColor={needsYouPalette.dot}
              errorDotColor={errorPalette.dot}
              doneDotColor={donePalette.dot}
              onSelectBucket={selectBucket}
              onChangeQuery={setQuery}
              onSelectProjectKey={setSelectedProjectKey}
              onClearRange={() => {
                setRange("all");
                setNowMs(Date.now());
              }}
            />
          }
          ListEmptyComponent={
            <TasksEmptyState
              hasActiveFilter={hasActiveFilter}
              isRainyWindow={isRainyWindow}
              surface={surface}
              onResetFilters={resetAllFilters}
            />
          }
          renderItem={({ item }) => (
            <BoardTaskCard
              item={item}
              nowMs={nowMs}
              surface={surface}
              pulseActive={pulseActive}
              errorExpanded={expandedErrorKeySet.has(item.threadKey)}
              onToggleErrorDetail={handleToggleErrorDetail}
              onOpenThread={openThread}
            />
          )}
        />
      ) : (
        <ScrollView
          className="flex-1"
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          contentContainerClassName="gap-3 px-4 pt-0.5"
          contentContainerStyle={{ paddingBottom: bottomPadding }}
          refreshControl={
            <RefreshControl refreshing={swarmRefreshing} onRefresh={handleSwarmRefresh} />
          }
        >
          <View className="gap-2">
            <View className="flex-row items-center justify-between">
              <View className="flex-row items-center gap-1.5">
                <AppText textRole="footnote" className="font-t3-semibold text-foreground">
                  进行中的协作
                </AppText>
                {activeSwarms.length > 0 ? (
                  <View
                    className="rounded-full px-1.5 py-0.5"
                    style={{ backgroundColor: runningPalette.badgeBg }}
                  >
                    <AppText
                      textRole="micro"
                      className="font-t3-semibold tabular-nums"
                      style={{ color: runningPalette.badgeText }}
                    >
                      {activeSwarms.length}
                    </AppText>
                  </View>
                ) : null}
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="刷新协作状态"
                onPress={handleSwarmRefresh}
                hitSlop={8}
                className="flex-row items-center gap-1 rounded-full px-2 py-1 active:opacity-65"
              >
                {swarmRefreshing ? (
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

            {activeSwarms.length > 0 ? (
              <View className="gap-2.5">
                {activeSwarms.map((swarm) => (
                  <ActiveSwarmCard
                    key={swarm.swarmId}
                    swarm={swarm}
                    nowMs={nowMs}
                    surface={surface}
                    pulseActive={pulseActive}
                  />
                ))}
              </View>
            ) : (
              <View
                className={cn(
                  "items-center justify-center gap-1 rounded-[18px] border px-4 py-6",
                  !isRainyWindow && "border-border-subtle bg-card",
                )}
                style={surface.cardStyle}
              >
                <SymbolView name="person.2" size={20} tintColorClassName="accent-icon-muted" />
                <AppText textRole="footnote" className="font-t3-medium text-foreground">
                  {emptySwarmTitle}
                </AppText>
                <AppText textRole="micro" className="text-center text-foreground-muted">
                  {emptySwarmDetail}
                </AppText>
              </View>
            )}
          </View>

          {board.delegationTrees.length > 0 ? (
            <View className="gap-2">
              <View className="flex-row items-center justify-between">
                <AppText textRole="footnote" className="font-t3-semibold text-foreground">
                  会话委派树
                </AppText>
                <AppText textRole="micro" className="tabular-nums text-foreground-muted">
                  {board.delegationTrees.length} 组
                  {board.totalActiveSubagents > 0 ? ` · ${board.totalActiveSubagents} 运行中` : ""}
                </AppText>
              </View>
              <View className="gap-2">
                {board.delegationTrees.map((tree) => (
                  <DelegationTreeCard
                    key={tree.root.threadKey}
                    tree={tree}
                    nowMs={nowMs}
                    surface={surface}
                    pulseActive={pulseActive}
                    onOpenThread={openThread}
                  />
                ))}
              </View>
            </View>
          ) : null}

          {completedSwarms.length > 0 ? (
            <View
              className={cn(
                "overflow-hidden rounded-[18px] border",
                !isRainyWindow && "border-border-subtle bg-card",
              )}
              style={surface.cardStyle}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: historyExpanded }}
                accessibilityLabel={`历史协作 ${completedSwarms.length} 项`}
                onPress={() => {
                  triggerLightSelectionHaptic();
                  setHistoryExpanded((current) => !current);
                }}
                className={cn(
                  "flex-row items-center justify-between px-3.5 py-2.5 active:opacity-75",
                  historyExpanded && "border-b border-border-subtle",
                )}
              >
                <View className="flex-row items-center gap-1.5">
                  <SymbolView
                    name={historyExpanded ? "chevron.down" : "chevron.right"}
                    size={12}
                    tintColorClassName="accent-icon-muted"
                  />
                  <AppText textRole="footnote" className="font-t3-medium text-foreground-secondary">
                    历史协作 ({completedSwarms.length})
                  </AppText>
                </View>
                <AppText textRole="micro" className="text-foreground-tertiary">
                  {historyExpanded ? "收起" : "展开"}
                </AppText>
              </Pressable>

              {historyExpanded
                ? completedSwarms.map((swarm, index) => (
                    <CompletedSwarmRow
                      key={swarm.swarmId}
                      swarm={swarm}
                      nowMs={nowMs}
                      surface={surface}
                      isLast={index === completedSwarms.length - 1}
                    />
                  ))
                : null}
            </View>
          ) : null}
        </ScrollView>
      )}

      <Modal
        visible={rangeMenuOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setRangeMenuOpen(false)}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="关闭时间范围选择"
          onPress={() => setRangeMenuOpen(false)}
          className="flex-1 items-center justify-center bg-black/35 px-6"
        >
          <Pressable
            onPress={() => undefined}
            className={cn(
              "w-full max-w-xs overflow-hidden rounded-[20px] border",
              !isRainyWindow && "border-border-subtle bg-card",
            )}
            style={surface.modalCardStyle}
          >
            <View className="border-b border-border-subtle px-4 py-3">
              <AppText textRole="footnote" className="font-t3-semibold text-foreground">
                筛选时间范围
              </AppText>
            </View>
            {RANGE_OPTIONS.map((option, index) => {
              const selected = option.value === range;
              return (
                <Pressable
                  key={option.value}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  onPress={() => {
                    triggerLightSelectionHaptic();
                    setRange(option.value);
                    setNowMs(Date.now());
                    setRangeMenuOpen(false);
                  }}
                  className={cn(
                    "flex-row items-center justify-between px-4 py-3 active:opacity-70",
                    index < RANGE_OPTIONS.length - 1 && "border-b border-border-subtle",
                  )}
                >
                  <AppText
                    textRole="body"
                    className={selected ? "font-t3-semibold text-foreground" : "text-foreground"}
                    style={selected ? { color: activeToolbarTint } : undefined}
                  >
                    {option.label}
                  </AppText>
                  {selected ? (
                    <SymbolView name="checkmark" size={15} tintColor={activeToolbarTint} />
                  ) : null}
                </Pressable>
              );
            })}
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}
