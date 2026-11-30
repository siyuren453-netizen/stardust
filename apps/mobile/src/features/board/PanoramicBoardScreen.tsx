/* oxlint-disable t3code/no-untranslated-copy -- custom mobile panoramic board screen intentionally renders concise Chinese UI copy */
import { LegendList } from "@legendapp/list/react-native";
import { useIsFocused } from "@react-navigation/native";
import { toServerClock } from "@t3tools/client-runtime/clock";
import {
  resolveThreadWorkingStartedAt,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import type { EnvironmentShellStatus } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Haptics from "expo-haptics";
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  Keyboard,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text as RNText,
  View,
  type TextStyle,
  type ViewStyle,
} from "react-native";
import Animated, { FadeIn, ReduceMotion } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText, AppTextInput } from "../../components/ui/AppText";
import { GlimmerLampDot } from "../../components/ui/GlimmerLampDot";
import { RefreshControl } from "../../components/ui/RefreshControl";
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
  type BoardItem,
  type BoardProjectOption,
  type BoardRange,
  type BoardRelationKind,
  type BoardSwarmMember,
  type BoardSwarmSummary,
} from "../../custom/panoramicBoard";
import { useAppActive } from "../../lib/appState";
import { cn } from "../../lib/cn";
import {
  formatGlimmerClockDuration,
  getGlimmerDepthTokens,
  getGlimmerLargeTitleStyle,
  GLIMMER_TABULAR_NUM_STYLE,
  type GlimmerDepthTokens,
} from "../../lib/glimmerDepthSurface";
import type { MobileThemeAppearance } from "../../lib/mobileTheme";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { NativeStackScreenOptions } from "../../native/StackHeader";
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
import { useVisibleSecondClock } from "../threads/use-visible-second-clock";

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
const DEFAULT_VISIBLE_TREE_CHILDREN = 4;
export const TASK_REFRESH_TIMEOUT_MS = 6_000;

// System font avoids DM Sans non-tabular glyph jitter when live timers tick every second.
const TABULAR_NUM_TEXT_STYLE: TextStyle = {
  ...GLIMMER_TABULAR_NUM_STYLE,
  fontFamily: Platform.OS === "ios" ? "System" : "sans-serif",
};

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

export type BoardTallyTone = "live" | "warn" | "error" | "done";

export interface BoardTallyItem {
  readonly bucket: Exclude<BoardBucket, "all">;
  readonly label: string;
  readonly count: number;
  readonly tone: BoardTallyTone;
}

export function selectBoardTallyItems(
  counts: BoardCounts,
  activeBucket: BoardBucket,
): readonly BoardTallyItem[] {
  const items: BoardTallyItem[] = [
    { bucket: "running", label: "运行中", count: counts.running, tone: "live" },
    { bucket: "needs_you", label: "待确认", count: counts.needsYou, tone: "warn" },
  ];
  if (counts.error > 0 || activeBucket === "error") {
    items.push({ bucket: "error", label: "异常", count: counts.error, tone: "error" });
  }
  items.push({ bucket: "done", label: "已完成", count: counts.done, tone: "done" });
  return items;
}

export function formatBoardTreeSummary(item: BoardItem): string {
  const totalChildren = item.childItems.length;
  if (totalChildren === 0) {
    return `${item.projectName}，没有子任务`;
  }
  const childStatusParts: string[] = [];
  if (item.activeChildren > 0) {
    childStatusParts.push(`${item.activeChildren} 个在跑`);
  }
  if (item.needsYouChildren > 0) {
    childStatusParts.push(`${item.needsYouChildren} 个待确认`);
  }
  if (item.errorChildren > 0) {
    childStatusParts.push(`${item.errorChildren} 个出错`);
  }
  if (childStatusParts.length === 0) {
    childStatusParts.push("都完成了");
  }
  return `${item.projectName}，${totalChildren} 个子任务，${childStatusParts.join("，")}`;
}

export function formatBoardChildSourceLabel(child: BoardChildItem): string {
  const candidates = [
    child.modelLabel,
    child.thread.runtime?.providerName,
    String(child.thread.providerInstanceId ?? ""),
  ]
    .filter((value): value is string => typeof value === "string" && value.trim().length > 0)
    .map((value) => value.trim());

  for (const candidate of candidates) {
    const lower = candidate.toLowerCase();
    if (lower.includes("claude")) return "Claude";
    if (lower.includes("gemini") || lower.includes("antigravity")) return "Gemini";
    if (lower.includes("codex") || lower.includes("gpt") || lower.includes("openai")) {
      return "Codex";
    }
    if (lower.includes("devin")) return "Devin";
    if (lower.includes("cursor")) return "Cursor";
    if (lower.includes("grok")) return "Grok";
    if (lower.includes("opencode")) return "OpenCode";
    if (lower.includes("kiro")) return "Kiro";
  }

  const providerName = child.thread.runtime?.providerName?.trim();
  if (providerName) return providerName;
  if (child.modelLabel) return child.modelLabel;
  return RELATION_LABELS[child.relation];
}

function validTimestampIso(value: string | null | undefined): string | null {
  if (!value) return null;
  return Number.isFinite(Date.parse(value)) ? value : null;
}

export function resolveThreadRunningStartedAt(thread: EnvironmentThreadShell): string | null {
  return (
    resolveThreadWorkingStartedAt(thread) ??
    validTimestampIso(thread.latestRun?.startedAt) ??
    validTimestampIso(thread.latestRun?.requestedAt) ??
    validTimestampIso(thread.runtime?.updatedAt) ??
    validTimestampIso(thread.updatedAt)
  );
}

export function resolveBoardItemRunningStartedAt(item: BoardItem): string | null {
  if (item.status !== "running") return null;
  if (item.ownStatus === "running") {
    return resolveThreadRunningStartedAt(item.thread);
  }
  let earliestIso: string | null = null;
  let earliestMs = Number.POSITIVE_INFINITY;
  for (const child of item.childItems) {
    if (child.status !== "running") continue;
    const candidate = resolveThreadRunningStartedAt(child.thread);
    if (!candidate) continue;
    const ms = Date.parse(candidate);
    if (Number.isFinite(ms) && ms < earliestMs) {
      earliestMs = ms;
      earliestIso = candidate;
    }
  }
  return earliestIso ?? resolveThreadRunningStartedAt(item.thread);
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

function taskTreeKeyExtractor(item: BoardItem): string {
  return item.threadKey;
}

export interface BoardSurface {
  readonly appearance: MobileThemeAppearance;
  readonly isRainyWindow: boolean;
  readonly isDark: boolean;
  readonly tokens: GlimmerDepthTokens;
  readonly largeTitleStyle: TextStyle;
  readonly segmentedTrackStyle: ViewStyle;
  readonly segmentedSelectedStyle: ViewStyle;
  readonly searchInputStyle: ViewStyle;
  readonly chipStyle: ViewStyle;
  readonly selectedChipStyle: ViewStyle;
  readonly sheetScrimColor: string;
  readonly sheetStyle: ViewStyle;
}

export function resolveBoardSurface(
  appearance: MobileThemeAppearance,
  isRainyWindow: boolean,
): BoardSurface {
  const tokens = getGlimmerDepthTokens(appearance);
  const isDark = tokens.isDark;
  return {
    appearance,
    isRainyWindow,
    isDark,
    tokens,
    largeTitleStyle: getGlimmerLargeTitleStyle(appearance),
    segmentedTrackStyle: {
      marginHorizontal: 16,
      marginTop: 14,
      height: 36,
      padding: 3,
      borderRadius: 18,
      backgroundColor: tokens.seg,
      flexDirection: "row",
    },
    segmentedSelectedStyle: {
      backgroundColor: tokens.segOn,
      borderRadius: 15,
      ...(Platform.OS === "ios"
        ? {
            shadowColor: "#000000",
            shadowOffset: { width: 0, height: 1 },
            shadowOpacity: isDark ? 0.24 : 0.14,
            shadowRadius: 3,
          }
        : { elevation: 1 }),
    },
    searchInputStyle: {
      marginHorizontal: 16,
      marginTop: 14,
      minHeight: 40,
      borderRadius: 14,
      backgroundColor: tokens.seg,
      paddingHorizontal: 12,
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    chipStyle: {
      backgroundColor: tokens.seg,
    },
    selectedChipStyle: {
      backgroundColor: tokens.segOn,
    },
    sheetScrimColor: isDark ? "rgba(4, 9, 18, 0.58)" : "rgba(14, 26, 32, 0.28)",
    sheetStyle: {
      backgroundColor: tokens.sheet,
      borderRadius: 32,
      ...(Platform.OS === "ios"
        ? {
            shadowColor: "#000000",
            shadowOffset: { width: 0, height: -8 },
            shadowOpacity: isDark ? 0.36 : 0.18,
            shadowRadius: 28,
          }
        : { elevation: 12 }),
    },
  };
}

function BoardLiveTimer(props: {
  readonly environmentId: EnvironmentId;
  readonly startedAt: string | null;
  readonly enabled: boolean;
  readonly fallback: string;
  readonly style: TextStyle;
}) {
  const startedAtMs = Date.parse(props.startedAt ?? "");
  const hasStart = Number.isFinite(startedAtMs);
  const nowMs = useVisibleSecondClock(props.enabled && hasStart);
  const text = hasStart
    ? formatGlimmerClockDuration(toServerClock(props.environmentId, nowMs) - startedAtMs)
    : props.fallback;

  return (
    <RNText numberOfLines={1} style={[TABULAR_NUM_TEXT_STYLE, props.style]}>
      {text}
    </RNText>
  );
}

function BoardSegmentedControl(props: {
  readonly options: readonly { readonly value: BoardSegment; readonly label: string }[];
  readonly selected: BoardSegment;
  readonly surface: BoardSurface;
  readonly onSelect: (next: BoardSegment) => void;
}) {
  const { surface } = props;
  const { tokens } = surface;
  return (
    <View
      accessibilityRole="tablist"
      accessibilityLabel="看板内容"
      style={surface.segmentedTrackStyle}
    >
      {props.options.map((option) => {
        const selected = option.value === props.selected;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="tab"
            accessibilityLabel={option.label}
            accessibilityState={{ selected }}
            onPress={() => props.onSelect(option.value)}
            style={[
              {
                flex: 1,
                borderRadius: 15,
                alignItems: "center",
                justifyContent: "center",
                paddingHorizontal: 8,
              },
              selected ? surface.segmentedSelectedStyle : undefined,
            ]}
            className="active:opacity-75"
          >
            <AppText
              numberOfLines={1}
              style={{
                fontSize: 14,
                lineHeight: 18,
                fontWeight: selected ? "600" : "500",
                color: selected ? tokens.t1 : tokens.t2,
                includeFontPadding: false,
              }}
            >
              {option.label}
            </AppText>
          </Pressable>
        );
      })}
    </View>
  );
}

function BoardPageHeader(props: {
  readonly segment: BoardSegment;
  readonly segmentOptions: readonly { readonly value: BoardSegment; readonly label: string }[];
  readonly searchExpanded: boolean;
  readonly hasSearchQuery: boolean;
  readonly isCustomRange: boolean;
  readonly currentRangeLabel: string;
  readonly surface: BoardSurface;
  readonly onSelectSegment: (next: BoardSegment) => void;
  readonly onToggleSearch: () => void;
  readonly onOpenRangeMenu: () => void;
}) {
  const { surface } = props;
  const { tokens } = surface;
  const showAndroidInlineActions = Platform.OS !== "ios" && props.segment === "tasks";
  const searchHighlighted = props.searchExpanded || props.hasSearchQuery;

  return (
    <View>
      <View
        style={{
          paddingHorizontal: 20,
          paddingTop: 2,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
        }}
      >
        <AppText accessibilityRole="header" style={surface.largeTitleStyle}>
          看板
        </AppText>
        {showAndroidInlineActions ? (
          <View
            style={{
              height: 36,
              borderRadius: 18,
              paddingHorizontal: 3,
              backgroundColor: tokens.seg,
              flexDirection: "row",
              alignItems: "center",
            }}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={props.searchExpanded ? "收起搜索" : "搜索任务"}
              accessibilityState={{ selected: searchHighlighted }}
              onPress={props.onToggleSearch}
              style={{
                width: 34,
                height: 30,
                borderRadius: 15,
                alignItems: "center",
                justifyContent: "center",
              }}
              className="active:opacity-60"
            >
              <SymbolView
                name={props.searchExpanded ? "xmark" : "magnifyingglass"}
                size={17}
                tintColor={searchHighlighted ? tokens.lampText : tokens.t2}
              />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`筛选时间范围，当前${props.currentRangeLabel}`}
              accessibilityState={{ selected: props.isCustomRange }}
              onPress={props.onOpenRangeMenu}
              style={{
                width: 34,
                height: 30,
                borderRadius: 15,
                alignItems: "center",
                justifyContent: "center",
              }}
              className="active:opacity-60"
            >
              <SymbolView
                name="clock"
                size={17}
                tintColor={props.isCustomRange ? tokens.lampText : tokens.t2}
              />
            </Pressable>
          </View>
        ) : null}
      </View>

      <BoardSegmentedControl
        options={props.segmentOptions}
        selected={props.segment}
        surface={surface}
        onSelect={props.onSelectSegment}
      />
    </View>
  );
}

function BoardTallyBar(props: {
  readonly items: readonly BoardTallyItem[];
  readonly activeBucket: BoardBucket;
  readonly surface: BoardSurface;
  readonly onSelectBucket: (bucket: BoardBucket) => void;
}) {
  const { items, activeBucket, surface } = props;
  const { tokens } = surface;
  const hasBucketFilter = activeBucket !== "all";
  const isFourCols = items.length > 3;

  return (
    <View
      style={{
        marginHorizontal: 20,
        marginTop: 18,
        flexDirection: "row",
        alignItems: "stretch",
      }}
    >
      {items.map((item, index) => {
        const selected = activeBucket === item.bucket;
        const dimmed = hasBucketFilter && !selected;
        const showLiveLamp = item.bucket === "running" && item.count > 0;
        const numberColor =
          item.tone === "error" && (item.count > 0 || selected)
            ? tokens.bad
            : selected
              ? item.tone === "live"
                ? tokens.lampText
                : tokens.t1
              : item.count === 0
                ? tokens.t3
                : tokens.t1;
        const labelColor = selected
          ? item.tone === "error"
            ? tokens.bad
            : item.tone === "live"
              ? tokens.lampText
              : tokens.t1
          : item.tone === "error" && item.count > 0
            ? tokens.bad
            : tokens.t2;
        const indicatorColor =
          item.tone === "error" ? tokens.bad : item.tone === "live" ? tokens.lamp : tokens.t1;

        return (
          <Pressable
            key={item.bucket}
            accessibilityRole="button"
            accessibilityLabel={`${item.label} ${item.count} 项${selected ? "，已筛选，再次点击查看全部" : ""}`}
            accessibilityState={{ selected }}
            onPress={() => {
              triggerLightSelectionHaptic();
              props.onSelectBucket(item.bucket);
            }}
            style={[
              {
                flex: 1,
                minWidth: 0,
                paddingLeft: index === 0 ? 0 : isFourCols ? 10 : 14,
                paddingRight: index < items.length - 1 ? 6 : 0,
                paddingVertical: 2,
                borderLeftWidth: index === 0 ? 0 : 1,
                borderLeftColor: tokens.line,
              },
              dimmed ? { opacity: 0.45 } : undefined,
            ]}
            className="active:opacity-60"
          >
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: isFourCols ? 6 : 9,
              }}
            >
              {showLiveLamp ? <GlimmerLampDot appearance={surface.appearance} size="md" /> : null}
              <RNText
                numberOfLines={1}
                adjustsFontSizeToFit
                style={[
                  TABULAR_NUM_TEXT_STYLE,
                  {
                    fontSize: 26,
                    lineHeight: 30,
                    fontWeight: "600",
                    color: numberColor,
                  },
                ]}
              >
                {item.count}
              </RNText>
            </View>
            <AppText
              numberOfLines={1}
              style={{
                marginTop: 2,
                fontSize: 13,
                lineHeight: 18,
                fontWeight: selected ? "600" : "400",
                color: labelColor,
                includeFontPadding: false,
              }}
            >
              {item.label}
            </AppText>
            {selected ? (
              <View
                pointerEvents="none"
                style={{
                  marginTop: 5,
                  width: 18,
                  height: 2,
                  borderRadius: 1,
                  backgroundColor: indicatorColor,
                }}
              />
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );
}

function CompactFilterPill(props: {
  readonly label: string;
  readonly count?: number | undefined;
  readonly selected: boolean;
  readonly surface: BoardSurface;
  readonly onPress: () => void;
}) {
  const { tokens } = props.surface;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.count !== undefined ? `${props.label} ${props.count}` : props.label}
      accessibilityState={{ selected: props.selected }}
      onPress={() => {
        triggerLightSelectionHaptic();
        props.onPress();
      }}
      style={[
        {
          height: 30,
          borderRadius: 15,
          paddingHorizontal: 12,
          flexDirection: "row",
          alignItems: "center",
          gap: 5,
        },
        props.selected ? props.surface.selectedChipStyle : props.surface.chipStyle,
      ]}
      className="active:opacity-70"
    >
      <AppText
        numberOfLines={1}
        style={{
          maxWidth: 132,
          fontSize: 12,
          lineHeight: 16,
          fontWeight: props.selected ? "600" : "500",
          color: props.selected ? tokens.t1 : tokens.t2,
          includeFontPadding: false,
        }}
      >
        {props.label}
      </AppText>
      {props.count !== undefined ? (
        <RNText
          style={[
            TABULAR_NUM_TEXT_STYLE,
            {
              fontSize: 12,
              lineHeight: 16,
              fontWeight: props.selected ? "600" : "400",
              color: props.selected ? tokens.lampText : tokens.t3,
            },
          ]}
        >
          {props.count}
        </RNText>
      ) : null}
    </Pressable>
  );
}

function BoardChildConnector(props: { readonly isLast: boolean; readonly lineColor: string }) {
  return (
    <View
      pointerEvents="none"
      style={{
        position: "absolute",
        left: 0,
        top: 0,
        bottom: 0,
        width: 13,
      }}
    >
      <View style={{ flex: 1, borderLeftWidth: 1, borderLeftColor: props.lineColor }} />
      <View style={{ height: 1, width: 13, backgroundColor: props.lineColor }} />
      <View
        style={{
          flex: 1,
          borderLeftWidth: props.isLast ? 0 : 1,
          borderLeftColor: props.lineColor,
        }}
      />
    </View>
  );
}

function BoardDelegationChildRow(props: {
  readonly child: BoardChildItem;
  readonly isLast: boolean;
  readonly timerActive: boolean;
  readonly surface: BoardSurface;
  readonly onOpenThread: (environmentId: EnvironmentId, threadId: string) => void;
}) {
  const { child, isLast, surface } = props;
  const { tokens } = surface;
  const isDone = child.status === "done";
  const isRunning = child.status === "running";
  const isNeedsYou = child.status === "needs_you";
  const isError = child.status === "error";
  const startedAt = isRunning ? resolveThreadRunningStartedAt(child.thread) : null;
  const sourceLabel = formatBoardChildSourceLabel(child);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`打开子任务 ${child.thread.title}，状态${child.statusLabel}`}
      onPress={() => {
        triggerLightSelectionHaptic();
        props.onOpenThread(child.thread.environmentId, child.thread.id);
      }}
      style={{
        position: "relative",
        minHeight: 36,
        paddingVertical: 8,
        paddingLeft: 19,
        flexDirection: "row",
        alignItems: "center",
        gap: 9,
      }}
      className="active:opacity-60"
    >
      <BoardChildConnector isLast={isLast} lineColor={tokens.t4} />

      <View
        style={{
          width: 16,
          height: 20,
          alignItems: "center",
          justifyContent: "center",
          flexShrink: 0,
        }}
      >
        {isRunning ? (
          <GlimmerLampDot appearance={surface.appearance} size="sm" />
        ) : isError ? (
          <SymbolView name="exclamationmark.triangle" size={13} tintColor={tokens.bad} />
        ) : isNeedsYou ? (
          <View
            style={{
              width: 8,
              height: 8,
              borderRadius: 4,
              backgroundColor: tokens.inv,
            }}
          />
        ) : (
          <SymbolView name="checkmark" size={13} tintColor={tokens.t3} weight="semibold" />
        )}
      </View>

      <AppText
        numberOfLines={1}
        style={{
          flex: 1,
          minWidth: 0,
          fontSize: 15,
          lineHeight: 20,
          fontWeight: "400",
          color: isDone ? tokens.t2 : tokens.t1,
          includeFontPadding: false,
        }}
      >
        {child.thread.title}
      </AppText>

      {isRunning ? (
        <BoardLiveTimer
          environmentId={child.thread.environmentId}
          startedAt={startedAt}
          enabled={props.timerActive}
          fallback={child.statusLabel}
          style={{
            fontSize: 13,
            lineHeight: 20,
            fontWeight: "500",
            color: tokens.lampText,
            flexShrink: 0,
          }}
        />
      ) : isNeedsYou ? (
        <View
          style={{
            height: 20,
            paddingHorizontal: 8,
            borderRadius: 10,
            backgroundColor: tokens.inv,
            alignItems: "center",
            justifyContent: "center",
            flexShrink: 0,
          }}
        >
          <AppText
            numberOfLines={1}
            style={{
              fontSize: 11,
              lineHeight: 14,
              fontWeight: "600",
              color: tokens.invInk,
              includeFontPadding: false,
            }}
          >
            等你确认
          </AppText>
        </View>
      ) : isError ? (
        <AppText
          numberOfLines={1}
          style={{
            fontSize: 12,
            lineHeight: 20,
            fontWeight: "500",
            color: tokens.bad,
            flexShrink: 0,
            includeFontPadding: false,
          }}
        >
          {child.statusLabel}
        </AppText>
      ) : (
        <AppText
          numberOfLines={1}
          style={{
            maxWidth: 88,
            fontSize: 12,
            lineHeight: 20,
            fontWeight: "400",
            color: tokens.t3,
            flexShrink: 0,
            includeFontPadding: false,
          }}
        >
          {sourceLabel}
        </AppText>
      )}
    </Pressable>
  );
}

function BoardTreeBlock(props: {
  readonly item: BoardItem;
  readonly showTopDivider: boolean;
  readonly nowMs: number;
  readonly timerActive: boolean;
  readonly surface: BoardSurface;
  readonly errorExpanded: boolean;
  readonly childrenExpanded: boolean;
  readonly onToggleErrorDetail: (threadKey: string) => void;
  readonly onToggleExpandChildren: (threadKey: string) => void;
  readonly onOpenThread: (environmentId: EnvironmentId, threadId: string) => void;
}) {
  const { item, surface } = props;
  const { tokens } = surface;
  const isRunning = item.status === "running";
  const isNeedsYou = item.status === "needs_you";
  const isError = item.status === "error";
  const startedAt = isRunning ? resolveBoardItemRunningStartedAt(item) : null;
  const relativeTime = formatBoardRelativeTime(
    new Date(item.effectiveUpdatedAtMs).toISOString(),
    props.nowMs,
  );
  const summaryLine = formatBoardTreeSummary(item);

  const rawError =
    item.thread.runtime?.lastError ??
    item.childItems.find((child) => child.status === "error")?.thread.runtime?.lastError ??
    null;
  const errorSummary = isError ? summarizeBoardError(rawError) : null;
  const canExpandErrorDetail =
    errorSummary !== null &&
    (errorSummary.matched || errorSummary.detail.length > 26 || errorSummary.detail.includes("\n"));

  const totalChildren = item.childItems.length;
  const hasCollapsibleChildren = totalChildren > DEFAULT_VISIBLE_TREE_CHILDREN;
  const visibleChildren =
    props.childrenExpanded || !hasCollapsibleChildren
      ? item.childItems
      : item.childItems.slice(0, DEFAULT_VISIBLE_TREE_CHILDREN);
  const hiddenCount = totalChildren - visibleChildren.length;

  return (
    <View
      style={
        props.showTopDivider
          ? {
              borderTopWidth: 1,
              borderTopColor: tokens.line,
              marginTop: 8,
              paddingTop: 12,
              paddingBottom: 2,
            }
          : {
              paddingTop: 6,
              paddingBottom: 2,
            }
      }
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`打开任务 ${item.thread.title}，状态${item.statusLabel}`}
        onPress={() => {
          triggerLightSelectionHaptic();
          props.onOpenThread(item.thread.environmentId, item.thread.id);
        }}
        style={{
          paddingHorizontal: 20,
          paddingVertical: 6,
        }}
        className="active:opacity-65"
      >
        <View
          style={{
            flexDirection: "row",
            alignItems: "flex-start",
            gap: 12,
          }}
        >
          <AppText
            numberOfLines={2}
            style={{
              flex: 1,
              minWidth: 0,
              fontSize: 17,
              lineHeight: 23,
              fontWeight: "600",
              color: tokens.t1,
              includeFontPadding: false,
            }}
          >
            {item.thread.title}
          </AppText>

          {isRunning ? (
            <BoardLiveTimer
              environmentId={item.thread.environmentId}
              startedAt={startedAt}
              enabled={props.timerActive}
              fallback={item.statusLabel}
              style={{
                fontSize: 15,
                lineHeight: 23,
                fontWeight: "500",
                color: tokens.lampText,
                flexShrink: 0,
              }}
            />
          ) : isNeedsYou ? (
            <View
              style={{
                height: 22,
                paddingHorizontal: 9,
                borderRadius: 11,
                backgroundColor: tokens.inv,
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0,
                marginTop: 1,
              }}
            >
              <AppText
                numberOfLines={1}
                style={{
                  fontSize: 12,
                  lineHeight: 16,
                  fontWeight: "600",
                  color: tokens.invInk,
                  includeFontPadding: false,
                }}
              >
                等你确认
              </AppText>
            </View>
          ) : isError ? (
            <AppText
              numberOfLines={1}
              style={{
                fontSize: 13,
                lineHeight: 23,
                fontWeight: "500",
                color: tokens.bad,
                flexShrink: 0,
                includeFontPadding: false,
              }}
            >
              {item.statusLabel}
            </AppText>
          ) : relativeTime.length > 0 ? (
            <RNText
              numberOfLines={1}
              style={[
                TABULAR_NUM_TEXT_STYLE,
                {
                  fontSize: 13,
                  lineHeight: 23,
                  fontWeight: "400",
                  color: tokens.t3,
                  flexShrink: 0,
                },
              ]}
            >
              {relativeTime}
            </RNText>
          ) : null}
        </View>

        <View
          style={{
            marginTop: 3,
            flexDirection: "row",
            alignItems: "center",
            gap: 7,
          }}
        >
          {isRunning ? <GlimmerLampDot appearance={surface.appearance} size="sm" /> : null}
          <AppText
            numberOfLines={1}
            style={{
              flex: 1,
              minWidth: 0,
              fontSize: 13,
              lineHeight: 18,
              fontWeight: "400",
              color: tokens.t2,
              includeFontPadding: false,
            }}
          >
            {summaryLine}
          </AppText>
        </View>
      </Pressable>

      {errorSummary !== null ? (
        <View style={{ marginHorizontal: 20, marginTop: 4, marginBottom: 4 }}>
          {canExpandErrorDetail ? (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: props.errorExpanded }}
              accessibilityLabel={props.errorExpanded ? "收起错误详情" : "查看错误详情"}
              onPress={(event) => {
                event.stopPropagation();
                triggerLightSelectionHaptic();
                props.onToggleErrorDetail(item.threadKey);
              }}
              style={{
                borderRadius: 12,
                paddingHorizontal: 11,
                paddingVertical: 8,
                backgroundColor: tokens.statusErrorBg,
              }}
              className="active:opacity-75"
            >
              <View style={{ flexDirection: "row", alignItems: "center", gap: 7 }}>
                <SymbolView name="exclamationmark.triangle" size={13} tintColor={tokens.bad} />
                <AppText
                  numberOfLines={props.errorExpanded ? undefined : 1}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    fontSize: 12,
                    lineHeight: 17,
                    fontWeight: "500",
                    color: tokens.bad,
                    includeFontPadding: false,
                  }}
                >
                  {errorSummary.summary}
                </AppText>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 3, flexShrink: 0 }}>
                  <AppText
                    style={{
                      fontSize: 12,
                      lineHeight: 16,
                      fontWeight: "500",
                      color: tokens.bad,
                      includeFontPadding: false,
                    }}
                  >
                    {props.errorExpanded ? "收起" : errorSummary.matched ? "查看详情" : "展开"}
                  </AppText>
                  <SymbolView
                    name={props.errorExpanded ? "chevron.up" : "chevron.down"}
                    size={10}
                    tintColor={tokens.bad}
                  />
                </View>
              </View>
              {props.errorExpanded ? (
                <View
                  style={{
                    marginTop: 7,
                    borderRadius: 8,
                    paddingHorizontal: 9,
                    paddingVertical: 7,
                    backgroundColor: tokens.seg,
                  }}
                >
                  <AppText
                    numberOfLines={6}
                    selectable
                    style={{
                      fontSize: 12,
                      lineHeight: 17,
                      color: tokens.t2,
                      includeFontPadding: false,
                    }}
                  >
                    {errorSummary.detail}
                  </AppText>
                </View>
              ) : null}
            </Pressable>
          ) : (
            <View
              style={{
                borderRadius: 12,
                paddingHorizontal: 11,
                paddingVertical: 8,
                backgroundColor: tokens.statusErrorBg,
                flexDirection: "row",
                alignItems: "center",
                gap: 7,
              }}
            >
              <SymbolView name="exclamationmark.triangle" size={13} tintColor={tokens.bad} />
              <AppText
                numberOfLines={1}
                style={{
                  flex: 1,
                  minWidth: 0,
                  fontSize: 12,
                  lineHeight: 17,
                  fontWeight: "500",
                  color: tokens.bad,
                  includeFontPadding: false,
                }}
              >
                {errorSummary.summary}
              </AppText>
            </View>
          )}
        </View>
      ) : null}

      {visibleChildren.length > 0 ? (
        <View style={{ marginLeft: 26, marginRight: 20 }}>
          {visibleChildren.map((child, index) => (
            <BoardDelegationChildRow
              key={child.threadKey}
              child={child}
              isLast={!hasCollapsibleChildren && index === visibleChildren.length - 1}
              timerActive={props.timerActive}
              surface={surface}
              onOpenThread={props.onOpenThread}
            />
          ))}
          {hasCollapsibleChildren ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                triggerLightSelectionHaptic();
                props.onToggleExpandChildren(item.threadKey);
              }}
              style={{
                position: "relative",
                minHeight: 34,
                paddingVertical: 7,
                paddingLeft: 19,
                flexDirection: "row",
                alignItems: "center",
              }}
              className="active:opacity-60"
            >
              <BoardChildConnector isLast lineColor={tokens.t4} />
              <AppText
                style={{
                  fontSize: 13,
                  lineHeight: 18,
                  fontWeight: "500",
                  color: tokens.lampText,
                  includeFontPadding: false,
                }}
              >
                {props.childrenExpanded ? "收起部分子任务" : `展开其余 ${hiddenCount} 个子任务`}
              </AppText>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

function SwarmMemberBadge(props: {
  readonly member: BoardSwarmMember;
  readonly surface: BoardSurface;
}) {
  const { member, surface } = props;
  const { tokens } = surface;
  const isRunning = member.state === "running";
  const isWaiting = member.state === "waiting";
  const ended = member.state === "killed" || member.state === "stopped";

  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        height: 24,
        paddingHorizontal: 9,
        borderRadius: 12,
        backgroundColor: isRunning ? tokens.statusLiveBg : tokens.seg,
        opacity: ended ? 0.6 : 1,
      }}
    >
      {isRunning ? (
        <GlimmerLampDot appearance={surface.appearance} size="sm" />
      ) : (
        <View
          style={{
            width: 6,
            height: 6,
            borderRadius: 3,
            backgroundColor: isWaiting ? tokens.t2 : tokens.t4,
          }}
        />
      )}
      <AppText
        numberOfLines={1}
        style={{
          maxWidth: 120,
          fontSize: 12,
          lineHeight: 16,
          fontWeight: ended ? "400" : "500",
          color: isRunning ? tokens.lampText : ended ? tokens.t3 : tokens.t1,
          includeFontPadding: false,
        }}
      >
        @{member.name}
      </AppText>
    </View>
  );
}

function ActiveSwarmRow(props: {
  readonly swarm: BoardSwarmSummary;
  readonly showTopDivider: boolean;
  readonly nowMs: number;
  readonly surface: BoardSurface;
}) {
  const { swarm, surface } = props;
  const { tokens } = surface;
  const [showAllMembers, setShowAllMembers] = useState(false);
  const hasRunning = swarm.runningMembers > 0;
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
      style={[
        {
          paddingHorizontal: 20,
          paddingVertical: 12,
          gap: 7,
        },
        props.showTopDivider
          ? {
              borderTopWidth: 1,
              borderTopColor: tokens.line,
            }
          : undefined,
      ]}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 9 }}>
        {hasRunning ? <GlimmerLampDot appearance={surface.appearance} size="sm" /> : null}
        <AppText
          numberOfLines={1}
          style={{
            flex: 1,
            minWidth: 0,
            fontSize: 17,
            lineHeight: 23,
            fontWeight: "600",
            color: tokens.t1,
            includeFontPadding: false,
          }}
        >
          {swarm.title}
        </AppText>
        <RNText
          numberOfLines={1}
          style={[
            TABULAR_NUM_TEXT_STYLE,
            {
              fontSize: 13,
              lineHeight: 20,
              fontWeight: "500",
              color: hasRunning ? tokens.lampText : tokens.t2,
              flexShrink: 0,
            },
          ]}
        >
          {hasRunning ? `${swarm.runningMembers} 运行中` : "协作中"}
        </RNText>
      </View>

      {swarm.goalTitle || swarm.goalLine ? (
        <AppText
          numberOfLines={2}
          style={{
            fontSize: 13,
            lineHeight: 18,
            color: tokens.t2,
            includeFontPadding: false,
          }}
        >
          {swarm.goalTitle ?? swarm.goalLine}
        </AppText>
      ) : null}

      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
        }}
      >
        <RNText
          style={[
            TABULAR_NUM_TEXT_STYLE,
            {
              fontSize: 13,
              lineHeight: 18,
              color: tokens.t3,
            },
          ]}
        >
          {summaryText}
        </RNText>
        {endedMembers.length > 0 ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              triggerLightSelectionHaptic();
              setShowAllMembers((current) => !current);
            }}
            hitSlop={6}
            className="active:opacity-60"
          >
            <AppText
              style={{
                fontSize: 12,
                lineHeight: 16,
                fontWeight: "500",
                color: tokens.lampText,
                includeFontPadding: false,
              }}
            >
              {showAllMembers ? "收起已结束" : `全部成员 (${swarm.members.length})`}
            </AppText>
          </Pressable>
        ) : null}
      </View>

      {displayedMembers.length > 0 ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 2 }}>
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
          style={{
            marginTop: 4,
            borderLeftWidth: 2,
            borderLeftColor: tokens.t4,
            paddingLeft: 10,
            gap: 2,
          }}
        >
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
            }}
          >
            <AppText
              numberOfLines={1}
              style={{
                fontSize: 12,
                lineHeight: 16,
                fontWeight: "500",
                color: tokens.t3,
                includeFontPadding: false,
              }}
            >
              @{swarm.latestMessage.agent}
            </AppText>
            {updatedLabel.length > 0 ? (
              <RNText
                style={[
                  TABULAR_NUM_TEXT_STYLE,
                  {
                    fontSize: 12,
                    lineHeight: 16,
                    color: tokens.t3,
                  },
                ]}
              >
                {updatedLabel}
              </RNText>
            ) : null}
          </View>
          <AppText
            numberOfLines={2}
            style={{
              fontSize: 13,
              lineHeight: 18,
              color: tokens.t2,
              includeFontPadding: false,
            }}
          >
            {swarm.latestMessage.text}
          </AppText>
        </View>
      ) : null}
    </View>
  );
}

function CompletedSwarmRow(props: {
  readonly swarm: BoardSwarmSummary;
  readonly showTopDivider: boolean;
  readonly nowMs: number;
  readonly surface: BoardSurface;
}) {
  const { swarm, surface } = props;
  const { tokens } = surface;
  const [expanded, setExpanded] = useState(false);
  const [showMembers, setShowMembers] = useState(false);
  const updatedLabel = formatBoardRelativeTime(swarm.updatedAt, props.nowMs);
  const summaryText = formatSwarmMemberSummary(swarm);

  return (
    <View
      style={
        props.showTopDivider
          ? {
              borderTopWidth: 1,
              borderTopColor: tokens.line,
            }
          : undefined
      }
    >
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        accessibilityLabel={`${swarm.title}，共 ${swarm.totalMembers} 人`}
        onPress={() => {
          triggerLightSelectionHaptic();
          setExpanded((current) => !current);
        }}
        style={{
          paddingHorizontal: 20,
          paddingVertical: 11,
          flexDirection: "row",
          alignItems: "center",
          gap: 10,
        }}
        className="active:opacity-65"
      >
        <AppText
          numberOfLines={1}
          style={{
            flex: 1,
            minWidth: 0,
            fontSize: 15,
            lineHeight: 20,
            fontWeight: "400",
            color: tokens.t2,
            includeFontPadding: false,
          }}
        >
          {swarm.title}
        </AppText>
        <RNText
          numberOfLines={1}
          style={[
            TABULAR_NUM_TEXT_STYLE,
            {
              fontSize: 13,
              lineHeight: 18,
              color: tokens.t3,
              flexShrink: 0,
            },
          ]}
        >
          {swarm.totalMembers} 人{updatedLabel.length > 0 ? ` · ${updatedLabel}` : ""}
        </RNText>
        <SymbolView
          name={expanded ? "chevron.down" : "chevron.right"}
          size={11}
          tintColor={tokens.t3}
        />
      </Pressable>

      {expanded ? (
        <View style={{ paddingHorizontal: 20, paddingBottom: 12, gap: 7 }}>
          {swarm.goalTitle || swarm.goalLine ? (
            <AppText
              numberOfLines={2}
              style={{
                fontSize: 13,
                lineHeight: 18,
                color: tokens.t2,
                includeFontPadding: false,
              }}
            >
              {swarm.goalTitle ?? swarm.goalLine}
            </AppText>
          ) : null}

          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
            }}
          >
            <RNText
              style={[
                TABULAR_NUM_TEXT_STYLE,
                {
                  fontSize: 12,
                  lineHeight: 17,
                  color: tokens.t3,
                },
              ]}
            >
              {summaryText}
            </RNText>
            {swarm.members.length > 0 ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => setShowMembers((current) => !current)}
                hitSlop={6}
                className="active:opacity-60"
              >
                <AppText
                  style={{
                    fontSize: 12,
                    lineHeight: 16,
                    fontWeight: "500",
                    color: tokens.lampText,
                    includeFontPadding: false,
                  }}
                >
                  {showMembers ? "收起成员" : `查看全部成员 (${swarm.members.length})`}
                </AppText>
              </Pressable>
            ) : null}
          </View>

          {showMembers && swarm.members.length > 0 ? (
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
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
              style={{
                marginTop: 2,
                borderLeftWidth: 2,
                borderLeftColor: tokens.t4,
                paddingLeft: 10,
                gap: 2,
              }}
            >
              <AppText
                style={{
                  fontSize: 12,
                  lineHeight: 16,
                  fontWeight: "500",
                  color: tokens.t3,
                  includeFontPadding: false,
                }}
              >
                最后动态 · @{swarm.latestMessage.agent}
              </AppText>
              <AppText
                numberOfLines={2}
                style={{
                  fontSize: 13,
                  lineHeight: 18,
                  color: tokens.t2,
                  includeFontPadding: false,
                }}
              >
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
  readonly segment: BoardSegment;
  readonly segmentOptions: readonly { readonly value: BoardSegment; readonly label: string }[];
  readonly counts: BoardCounts;
  readonly projectOptions: readonly BoardProjectOption[];
  readonly bucket: BoardBucket;
  readonly selectedProjectKey: string | null;
  readonly query: string;
  readonly searchExpanded: boolean;
  readonly autoFocusSearch: boolean;
  readonly range: BoardRange;
  readonly currentRangeOption: (typeof RANGE_OPTIONS)[number];
  readonly surface: BoardSurface;
  readonly onSelectSegment: (next: BoardSegment) => void;
  readonly onToggleSearch: () => void;
  readonly onOpenRangeMenu: () => void;
  readonly onSelectBucket: (target: BoardBucket) => void;
  readonly onChangeQuery: (value: string) => void;
  readonly onSelectProjectKey: (projectKey: string | null) => void;
  readonly onClearRange: () => void;
}) {
  const { surface } = props;
  const { tokens } = surface;
  const isCustomRange = props.range !== "all";
  const tallyItems = selectBoardTallyItems(props.counts, props.bucket);
  const activeTallyItem =
    props.bucket !== "all" ? tallyItems.find((item) => item.bucket === props.bucket) : undefined;
  const showProjectRow = shouldShowProjectFilterRow(
    props.projectOptions.length,
    props.selectedProjectKey,
  );

  return (
    <View style={{ paddingBottom: 4 }}>
      <BoardPageHeader
        segment={props.segment}
        segmentOptions={props.segmentOptions}
        searchExpanded={props.searchExpanded}
        hasSearchQuery={props.query.trim().length > 0}
        isCustomRange={isCustomRange}
        currentRangeLabel={props.currentRangeOption.label}
        surface={surface}
        onSelectSegment={props.onSelectSegment}
        onToggleSearch={props.onToggleSearch}
        onOpenRangeMenu={props.onOpenRangeMenu}
      />

      <BoardTallyBar
        items={tallyItems}
        activeBucket={props.bucket}
        surface={surface}
        onSelectBucket={props.onSelectBucket}
      />

      {activeTallyItem || isCustomRange ? (
        <View
          style={{
            marginHorizontal: 20,
            marginTop: 12,
            flexDirection: "row",
            flexWrap: "wrap",
            alignItems: "center",
            gap: 8,
          }}
        >
          {activeTallyItem ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`清除状态筛选：${activeTallyItem.label}，查看全部 ${props.counts.total} 项`}
              onPress={() => {
                triggerLightSelectionHaptic();
                props.onSelectBucket("all");
              }}
              style={{
                height: 28,
                borderRadius: 14,
                paddingHorizontal: 10,
                backgroundColor: tokens.seg,
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
              }}
              className="active:opacity-65"
            >
              <RNText
                style={[
                  TABULAR_NUM_TEXT_STYLE,
                  {
                    fontSize: 12,
                    lineHeight: 16,
                    fontWeight: "500",
                    color: activeTallyItem.tone === "error" ? tokens.bad : tokens.lampText,
                  },
                ]}
              >
                筛选：{activeTallyItem.label} · 全部 {props.counts.total}
              </RNText>
              <SymbolView
                name="xmark.circle.fill"
                size={13}
                tintColor={activeTallyItem.tone === "error" ? tokens.bad : tokens.lampText}
              />
            </Pressable>
          ) : null}
          {isCustomRange ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`清除时间范围筛选：${props.currentRangeOption.label}`}
              onPress={() => {
                triggerLightSelectionHaptic();
                props.onClearRange();
              }}
              style={{
                height: 28,
                borderRadius: 14,
                paddingHorizontal: 10,
                backgroundColor: tokens.seg,
                flexDirection: "row",
                alignItems: "center",
                gap: 5,
              }}
              className="active:opacity-65"
            >
              <SymbolView name="clock" size={12} tintColor={tokens.lampText} />
              <AppText
                style={{
                  fontSize: 12,
                  lineHeight: 16,
                  fontWeight: "500",
                  color: tokens.lampText,
                  includeFontPadding: false,
                }}
              >
                {props.currentRangeOption.label}
              </AppText>
              <SymbolView name="xmark.circle.fill" size={13} tintColor={tokens.lampText} />
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {props.searchExpanded ? (
        <Animated.View
          entering={FadeIn.duration(160).reduceMotion(ReduceMotion.System)}
          style={surface.searchInputStyle}
        >
          <SymbolView name="magnifyingglass" size={15} tintColor={tokens.t3} />
          <AppTextInput
            accessibilityLabel="搜索任务标题、项目或模型"
            value={props.query}
            onChangeText={props.onChangeQuery}
            autoFocus={props.autoFocusSearch}
            placeholder="搜索任务、项目或模型"
            returnKeyType="search"
            className="min-h-9 flex-1 border-0 bg-transparent px-0 py-1.5 text-sm"
            style={{ color: tokens.t1 }}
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
              <SymbolView name="xmark.circle.fill" size={15} tintColor={tokens.t3} />
            </Pressable>
          ) : null}
        </Animated.View>
      ) : null}

      {showProjectRow ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={{ marginTop: 14 }}
          contentContainerStyle={{
            paddingHorizontal: 20,
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
          }}
        >
          <CompactFilterPill
            label="全部项目"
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

      <View
        style={{
          marginTop: 24,
          paddingHorizontal: 20,
          height: 34,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
        }}
      >
        <AppText
          style={{
            fontSize: 13,
            lineHeight: 18,
            fontWeight: "600",
            letterSpacing: 0.2,
            color: tokens.t2,
            includeFontPadding: false,
          }}
        >
          会话委派树
        </AppText>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`切换时间范围，当前${props.currentRangeOption.label}`}
          onPress={props.onOpenRangeMenu}
          hitSlop={8}
          style={{ flexDirection: "row", alignItems: "center", gap: 4 }}
          className="active:opacity-60"
        >
          <AppText
            style={{
              fontSize: 13,
              lineHeight: 18,
              fontWeight: "500",
              color: isCustomRange ? tokens.lampText : tokens.t3,
              includeFontPadding: false,
            }}
          >
            {props.currentRangeOption.label}
          </AppText>
        </Pressable>
      </View>
    </View>
  );
}

function TasksEmptyState(props: {
  readonly hasActiveFilter: boolean;
  readonly surface: BoardSurface;
  readonly onResetFilters: () => void;
}) {
  const { tokens } = props.surface;
  return (
    <View
      style={{
        alignItems: "center",
        justifyContent: "center",
        paddingHorizontal: 24,
        paddingVertical: 40,
        gap: 8,
      }}
    >
      <SymbolView name="square.grid.2x2" size={24} tintColor={tokens.t3} />
      <AppText
        style={{
          fontSize: 15,
          lineHeight: 21,
          fontWeight: "600",
          color: tokens.t1,
          includeFontPadding: false,
        }}
      >
        当前条件下没有任务
      </AppText>
      <AppText
        style={{
          fontSize: 13,
          lineHeight: 19,
          color: tokens.t3,
          textAlign: "center",
          includeFontPadding: false,
        }}
      >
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
          style={{
            marginTop: 6,
            height: 32,
            borderRadius: 16,
            paddingHorizontal: 14,
            backgroundColor: tokens.seg,
            alignItems: "center",
            justifyContent: "center",
          }}
          className="active:opacity-65"
        >
          <AppText
            style={{
              fontSize: 13,
              lineHeight: 18,
              fontWeight: "600",
              color: tokens.lampText,
              includeFontPadding: false,
            }}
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
  const timerActive = isFocused && tabActive && appActive;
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
  const [expandedTreeKeys, setExpandedTreeKeys] = useState<readonly string[]>([]);
  const [rangeMenuOpen, setRangeMenuOpen] = useState(false);
  const [historyExpanded, setHistoryExpanded] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [taskRefreshing, setTaskRefreshing] = useState(false);

  const isRainyWindow = themeId === "rainy-window";
  const isDark = themeAppearance === "dark";
  const surface = useMemo(
    () => resolveBoardSurface(themeAppearance, isRainyWindow),
    [isRainyWindow, themeAppearance],
  );
  const { tokens } = surface;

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
  const activeToolbarTint = tokens.lampText;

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

  const handleToggleExpandChildren = (threadKey: string) => {
    setExpandedTreeKeys((current) =>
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

  const expandedErrorKeySet = useMemo(() => new Set(expandedErrorKeys), [expandedErrorKeys]);
  const expandedTreeKeySet = useMemo(() => new Set(expandedTreeKeys), [expandedTreeKeys]);
  const taskListExtraData = `${nowMs}:${timerActive ? 1 : 0}:${isRainyWindow ? 1 : 0}:${isDark ? 1 : 0}:${expandedErrorKeys.join("|")}:${expandedTreeKeys.join("|")}`;
  const headerTopPadding = Platform.OS === "ios" ? barOverlap + 2 : 4;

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
        <>
          {!isRainyWindow ? (
            <NativeStackScreenOptions options={{ title: "" }} optionsVersion={[segment]} />
          ) : null}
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
                  icon="clock"
                  tintColor={isCustomRange ? activeToolbarTint : undefined}
                  onPress={handleOpenRangeMenu}
                />
              </>
            ) : null}
          </Toolbar>
        </>
      ) : (
        <AppBar title="" hideBottomBorder />
      )}

      <View className="flex-1" style={{ paddingTop: headerTopPadding }}>
        {segment === "tasks" ? (
          <LegendList
            className="flex-1"
            renderScrollComponent={Platform.OS === "ios" ? NativeScrollView : undefined}
            data={board.items}
            extraData={taskListExtraData}
            keyExtractor={taskTreeKeyExtractor}
            estimatedItemSize={120}
            drawDistance={500}
            recycleItems
            keyboardDismissMode="on-drag"
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            contentContainerStyle={{
              paddingBottom: bottomPadding,
            }}
            refreshControl={
              <RefreshControl refreshing={taskRefreshing} onRefresh={handleTaskRefresh} />
            }
            ListHeaderComponent={
              <TasksListHeader
                segment={segment}
                segmentOptions={segmentOptions}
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
                onSelectSegment={handleSelectSegment}
                onToggleSearch={handleToggleSearch}
                onOpenRangeMenu={handleOpenRangeMenu}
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
                surface={surface}
                onResetFilters={resetAllFilters}
              />
            }
            renderItem={({ item, index }) => (
              <BoardTreeBlock
                item={item}
                showTopDivider={index > 0}
                nowMs={nowMs}
                timerActive={timerActive}
                surface={surface}
                errorExpanded={expandedErrorKeySet.has(item.threadKey)}
                childrenExpanded={expandedTreeKeySet.has(item.threadKey)}
                onToggleErrorDetail={handleToggleErrorDetail}
                onToggleExpandChildren={handleToggleExpandChildren}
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
            contentContainerStyle={{ paddingBottom: bottomPadding }}
            refreshControl={
              <RefreshControl refreshing={swarmRefreshing} onRefresh={handleSwarmRefresh} />
            }
          >
            <BoardPageHeader
              segment={segment}
              segmentOptions={segmentOptions}
              searchExpanded={searchExpanded}
              hasSearchQuery={query.trim().length > 0}
              isCustomRange={isCustomRange}
              currentRangeLabel={currentRangeOption.label}
              surface={surface}
              onSelectSegment={handleSelectSegment}
              onToggleSearch={handleToggleSearch}
              onOpenRangeMenu={handleOpenRangeMenu}
            />

            <View>
              <View
                style={{
                  marginTop: 24,
                  paddingHorizontal: 20,
                  height: 34,
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                }}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <AppText
                    style={{
                      fontSize: 13,
                      lineHeight: 18,
                      fontWeight: "600",
                      letterSpacing: 0.2,
                      color: tokens.t2,
                      includeFontPadding: false,
                    }}
                  >
                    进行中的协作
                  </AppText>
                  {activeSwarms.length > 0 ? (
                    <RNText
                      style={[
                        TABULAR_NUM_TEXT_STYLE,
                        {
                          fontSize: 13,
                          lineHeight: 18,
                          fontWeight: "500",
                          color: tokens.lampText,
                        },
                      ]}
                    >
                      {activeSwarms.length}
                    </RNText>
                  ) : null}
                </View>

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="刷新协作状态"
                  onPress={handleSwarmRefresh}
                  hitSlop={8}
                  style={{ flexDirection: "row", alignItems: "center", gap: 5 }}
                  className="active:opacity-60"
                >
                  {swarmRefreshing ? (
                    <AppActivityIndicator color={tokens.lampText} />
                  ) : (
                    <SymbolView name="arrow.clockwise" size={13} tintColor={tokens.t3} />
                  )}
                  <AppText
                    style={{
                      fontSize: 13,
                      lineHeight: 18,
                      fontWeight: "500",
                      color: tokens.t3,
                      includeFontPadding: false,
                    }}
                  >
                    刷新
                  </AppText>
                </Pressable>
              </View>

              {activeSwarms.length > 0 ? (
                <View>
                  {activeSwarms.map((swarm, index) => (
                    <ActiveSwarmRow
                      key={swarm.swarmId}
                      swarm={swarm}
                      showTopDivider={index > 0}
                      nowMs={nowMs}
                      surface={surface}
                    />
                  ))}
                </View>
              ) : (
                <View
                  style={{
                    alignItems: "center",
                    justifyContent: "center",
                    paddingHorizontal: 24,
                    paddingVertical: 30,
                    gap: 6,
                  }}
                >
                  <SymbolView name="person.2" size={22} tintColor={tokens.t3} />
                  <AppText
                    style={{
                      fontSize: 15,
                      lineHeight: 20,
                      fontWeight: "600",
                      color: tokens.t1,
                      includeFontPadding: false,
                    }}
                  >
                    {emptySwarmTitle}
                  </AppText>
                  <AppText
                    style={{
                      fontSize: 13,
                      lineHeight: 18,
                      color: tokens.t3,
                      textAlign: "center",
                      includeFontPadding: false,
                    }}
                  >
                    {emptySwarmDetail}
                  </AppText>
                </View>
              )}
            </View>

            {board.delegationTrees.length > 0 ? (
              <View>
                <View
                  style={{
                    marginTop: 24,
                    paddingHorizontal: 20,
                    height: 34,
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                  }}
                >
                  <AppText
                    style={{
                      fontSize: 13,
                      lineHeight: 18,
                      fontWeight: "600",
                      letterSpacing: 0.2,
                      color: tokens.t2,
                      includeFontPadding: false,
                    }}
                  >
                    会话委派树
                  </AppText>
                  <RNText
                    style={[
                      TABULAR_NUM_TEXT_STYLE,
                      {
                        fontSize: 13,
                        lineHeight: 18,
                        fontWeight: "500",
                        color: board.totalActiveSubagents > 0 ? tokens.lampText : tokens.t3,
                      },
                    ]}
                  >
                    {board.delegationTrees.length} 组
                    {board.totalActiveSubagents > 0
                      ? ` · ${board.totalActiveSubagents} 个在跑`
                      : ""}
                  </RNText>
                </View>
                <View>
                  {board.delegationTrees.map((tree, index) => (
                    <BoardTreeBlock
                      key={tree.root.threadKey}
                      item={tree.root}
                      showTopDivider={index > 0}
                      nowMs={nowMs}
                      timerActive={timerActive}
                      surface={surface}
                      errorExpanded={expandedErrorKeySet.has(tree.root.threadKey)}
                      childrenExpanded={expandedTreeKeySet.has(tree.root.threadKey)}
                      onToggleErrorDetail={handleToggleErrorDetail}
                      onToggleExpandChildren={handleToggleExpandChildren}
                      onOpenThread={openThread}
                    />
                  ))}
                </View>
              </View>
            ) : null}

            {completedSwarms.length > 0 ? (
              <View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded: historyExpanded }}
                  accessibilityLabel={`历史协作 ${completedSwarms.length} 项`}
                  onPress={() => {
                    triggerLightSelectionHaptic();
                    setHistoryExpanded((current) => !current);
                  }}
                  style={{
                    marginTop: 24,
                    paddingHorizontal: 20,
                    height: 34,
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                  }}
                  className="active:opacity-65"
                >
                  <AppText
                    style={{
                      fontSize: 13,
                      lineHeight: 18,
                      fontWeight: "600",
                      letterSpacing: 0.2,
                      color: tokens.t2,
                      includeFontPadding: false,
                    }}
                  >
                    历史协作
                  </AppText>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                    <RNText
                      style={[
                        TABULAR_NUM_TEXT_STYLE,
                        {
                          fontSize: 13,
                          lineHeight: 18,
                          fontWeight: "500",
                          color: tokens.t3,
                        },
                      ]}
                    >
                      {completedSwarms.length}
                    </RNText>
                    <SymbolView
                      name={historyExpanded ? "chevron.down" : "chevron.right"}
                      size={11}
                      tintColor={tokens.t3}
                    />
                  </View>
                </Pressable>

                {historyExpanded
                  ? completedSwarms.map((swarm, index) => (
                      <CompletedSwarmRow
                        key={swarm.swarmId}
                        swarm={swarm}
                        showTopDivider={index > 0}
                        nowMs={nowMs}
                        surface={surface}
                      />
                    ))
                  : null}
              </View>
            ) : null}
          </ScrollView>
        )}
      </View>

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
          style={{
            flex: 1,
            justifyContent: "flex-end",
            backgroundColor: surface.sheetScrimColor,
            paddingHorizontal: 8,
            paddingBottom: Math.max(insets.bottom, 10),
          }}
        >
          <Pressable
            onPress={() => undefined}
            style={[
              surface.sheetStyle,
              {
                paddingTop: 10,
                paddingBottom: 14,
              },
            ]}
          >
            <View
              pointerEvents="none"
              style={{
                width: 36,
                height: 5,
                borderRadius: 3,
                backgroundColor: tokens.t4,
                alignSelf: "center",
                marginBottom: 14,
              }}
            />

            <View
              style={{
                paddingHorizontal: 22,
                paddingBottom: 12,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
              }}
            >
              <AppText
                style={{
                  fontSize: 18,
                  lineHeight: 24,
                  fontWeight: "700",
                  color: tokens.t1,
                  includeFontPadding: false,
                }}
              >
                时间范围
              </AppText>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="关闭"
                onPress={() => setRangeMenuOpen(false)}
                style={{
                  width: 30,
                  height: 30,
                  borderRadius: 15,
                  backgroundColor: tokens.sheet2,
                  alignItems: "center",
                  justifyContent: "center",
                }}
                className="active:opacity-65"
              >
                <SymbolView name="xmark" size={13} tintColor={tokens.t2} />
              </Pressable>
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
                  style={[
                    {
                      height: 50,
                      paddingHorizontal: 22,
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                    },
                    index > 0
                      ? {
                          borderTopWidth: 1,
                          borderTopColor: tokens.line,
                        }
                      : undefined,
                  ]}
                  className="active:opacity-65"
                >
                  <AppText
                    style={{
                      fontSize: 16,
                      lineHeight: 22,
                      fontWeight: selected ? "600" : "400",
                      color: selected ? tokens.lampText : tokens.t1,
                      includeFontPadding: false,
                    }}
                  >
                    {option.label}
                  </AppText>
                  {selected ? (
                    <SymbolView
                      name="checkmark"
                      size={15}
                      tintColor={tokens.lampText}
                      weight="semibold"
                    />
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
