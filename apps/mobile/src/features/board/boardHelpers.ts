import { Atom } from "effect/reactivity";
/* oxlint-disable t3code/no-untranslated-copy -- custom mobile panoramic board helpers intentionally use concise Chinese UI copy */
import {
  resolveThreadWorkingStartedAt,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import type { EnvironmentShellStatus } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { Platform, StyleSheet, type TextStyle, type ViewStyle } from "react-native";

import type { CustomServerConnection } from "../../custom/customHttp";
import {
  boardParentKey,
  boardThreadKey,
  mergeMultiHostSwarmBoards,
  type BoardBucket,
  type BoardChildItem,
  type BoardCounts,
  type BoardItem,
  type BoardRange,
  type BoardRelationKind,
  type BoardSubagentStatusRecord,
  type BoardSwarmSummary,
} from "../../custom/panoramicBoard";
import type { FetchMobileSubagentStatusesResult } from "../../custom/threadSwarm";
import {
  getGlimmerDepthTokens,
  getGlimmerLargeTitleStyle,
  GLIMMER_TABULAR_NUM_STYLE,
  type GlimmerDepthTokens,
} from "../../lib/glimmerDepthSurface";
import type { MobileThemeAppearance, MobileThemeVariables } from "../../lib/mobileTheme";

export type BoardSegment = "overview" | "trees" | "collaboration";

export const panoramicBoardSegmentAtom = Atom.make<BoardSegment>("overview");

export type BoardScreenState =
  | "unpaired"
  | "initial_sync"
  | "offline_cached"
  | "offline_empty"
  | "filtered_empty"
  | "searching"
  | "empty"
  | "ready";

export interface BoardTabFilters {
  readonly range: BoardRange;
  readonly bucket: BoardBucket;
  readonly environmentId: string | null;
  readonly projectKey: string | null;
  readonly query: string;
}

export const DEFAULT_BOARD_TAB_FILTERS: BoardTabFilters = {
  range: "all",
  bucket: "all",
  environmentId: null,
  projectKey: null,
  query: "",
};

export const RANGE_OPTIONS: readonly {
  readonly value: BoardRange;
  readonly label: string;
  readonly shortLabel: string;
}[] = [
  { value: "today", label: "今天", shortLabel: "今天" },
  { value: "7d", label: "近 7 天", shortLabel: "7天" },
  { value: "30d", label: "近 30 天", shortLabel: "30天" },
  { value: "all", label: "全部时间", shortLabel: "全部" },
];

export const RELATION_LABELS: Readonly<Record<BoardRelationKind, string>> = {
  subagent: "子代理",
  delegated: "交办任务",
  side_chat: "侧边对话",
  workflow_step: "流程步骤",
  assistant_conversation: "助手对话",
};

export const SWARM_POLL_INTERVAL_MS = 4_000;
export const DEFAULT_VISIBLE_TREE_CHILDREN = 4;
export const TASK_REFRESH_TIMEOUT_MS = 6_000;
export const BOARD_HORIZONTAL_INSET = 16;
export const MIN_TOUCH_TARGET_HEIGHT = Platform.OS === "android" ? 48 : 44;

// System font avoids DM Sans non-tabular glyph jitter when live timers tick every second.
export const TABULAR_NUM_TEXT_STYLE: TextStyle = {
  ...GLIMMER_TABULAR_NUM_STYLE,
  fontFamily: Platform.OS === "ios" ? "System" : "sans-serif",
};

export interface BoardSurface {
  readonly appearance: MobileThemeAppearance;
  readonly isRainyWindow: boolean;
  readonly isDark: boolean;
  readonly tokens: GlimmerDepthTokens;
  readonly largeTitleStyle: TextStyle;
  readonly segmentedTrackStyle: ViewStyle;
  readonly segmentedSelectedStyle: ViewStyle;
  readonly cardStyle: ViewStyle;
  readonly tileStyle: ViewStyle;
  readonly chipStyle: ViewStyle;
  readonly selectedChipStyle: ViewStyle;
  readonly accentBorderColor: string;
  readonly warnBorderColor: string;
  readonly errorBorderColor: string;
  readonly searchHighlightBg: string;
  readonly searchHighlightText: string;
  readonly sheetScrimColor: string;
  readonly sheetStyle: ViewStyle;
}

function buildThemeAwareTokens(
  appearance: MobileThemeAppearance,
  isRainyWindow: boolean,
  themeVariables?: MobileThemeVariables,
): GlimmerDepthTokens {
  const glimmer = getGlimmerDepthTokens(appearance);
  if (isRainyWindow || !themeVariables) {
    return glimmer;
  }
  const isDark = appearance === "dark";
  const primary = themeVariables["--color-primary"];
  const primaryText = themeVariables["--color-primary-text"];
  const warnText = themeVariables["--color-warning-foreground"];
  const warnBg = themeVariables["--color-warning"];
  const dangerText = themeVariables["--color-danger-foreground"];
  const dangerBg = themeVariables["--color-danger"];
  const accentBg =
    themeVariables["--color-inline-skill-background"] ?? themeVariables["--color-subtle"];

  return {
    ...glimmer,
    bg: themeVariables["--color-screen"],
    raise: themeVariables["--color-card-alt"],
    sheet: themeVariables["--color-card"],
    sheet2: themeVariables["--color-subtle"],
    bubble: themeVariables["--color-card-alt"],
    seg: themeVariables["--color-subtle"],
    segOn: themeVariables["--color-card"],
    line: themeVariables["--color-border-subtle"],
    t1: themeVariables["--color-foreground"],
    t2: themeVariables["--color-foreground-secondary"],
    t3: themeVariables["--color-foreground-muted"],
    t4: themeVariables["--color-border"],
    numColor: themeVariables["--color-foreground"],
    accent: primary,
    lamp: primary,
    lampText: primaryText,
    warn: warnText,
    bad: dangerText,
    inv: themeVariables["--color-foreground"],
    invInk: themeVariables["--color-screen"],
    activeCardBg: themeVariables["--color-card"],
    activeCardSubtleBorder: themeVariables["--color-border-subtle"],
    groupCardBg: themeVariables["--color-card"],
    groupCardSubtleBorder: themeVariables["--color-border-subtle"],
    insetDividerColor: themeVariables["--color-separator"],
    statusWarnColor: warnText,
    statusWarnBg: warnBg,
    statusErrorColor: dangerText,
    statusErrorBg: dangerBg,
    statusAccentColor: primaryText,
    statusAccentBg: accentBg,
    sectionTitleColor: themeVariables["--color-foreground-secondary"],
    subtleChipBg: themeVariables["--color-subtle"],
    cardShadow: isDark ? {} : glimmer.cardShadow,
  };
}

export function resolveBoardSurface(
  appearance: MobileThemeAppearance,
  isRainyWindow: boolean,
  themeVariables?: MobileThemeVariables,
): BoardSurface {
  const tokens = buildThemeAwareTokens(appearance, isRainyWindow, themeVariables);
  const isDark = tokens.isDark;
  const lightCardShadow: ViewStyle = isDark
    ? {}
    : Platform.OS === "ios"
      ? {
          shadowColor: "#0F1724",
          shadowOffset: { width: 0, height: 1 },
          shadowOpacity: 0.05,
          shadowRadius: 6,
        }
      : { elevation: 1 };

  const cardBase: ViewStyle = {
    borderRadius: 16,
    backgroundColor: tokens.sheet,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: tokens.line,
    ...lightCardShadow,
  };

  return {
    appearance,
    isRainyWindow,
    isDark,
    tokens,
    largeTitleStyle: {
      ...getGlimmerLargeTitleStyle(appearance),
      color: tokens.t1,
    },
    segmentedTrackStyle: {
      marginHorizontal: BOARD_HORIZONTAL_INSET,
      marginTop: 4,
      minHeight: MIN_TOUCH_TARGET_HEIGHT,
      padding: 3,
      borderRadius: 14,
      backgroundColor: tokens.seg,
      flexDirection: "row",
      alignItems: "stretch",
    },
    segmentedSelectedStyle: {
      backgroundColor: tokens.segOn,
      borderRadius: 11,
      ...(Platform.OS === "ios"
        ? {
            shadowColor: "#000000",
            shadowOffset: { width: 0, height: 1 },
            shadowOpacity: isDark ? 0.24 : 0.12,
            shadowRadius: 3,
          }
        : { elevation: 1 }),
    },
    cardStyle: cardBase,
    tileStyle: cardBase,
    chipStyle: {
      backgroundColor: tokens.seg,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: "transparent",
    },
    selectedChipStyle: {
      backgroundColor: tokens.statusAccentBg,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: isRainyWindow
        ? isDark
          ? "rgba(59, 158, 255, 0.36)"
          : "rgba(0, 102, 204, 0.28)"
        : tokens.accent,
    },
    accentBorderColor: isRainyWindow
      ? isDark
        ? "rgba(59, 158, 255, 0.32)"
        : "rgba(0, 102, 204, 0.24)"
      : tokens.accent,
    warnBorderColor: isRainyWindow
      ? isDark
        ? "rgba(251, 191, 36, 0.32)"
        : "rgba(154, 67, 6, 0.24)"
      : (themeVariables?.["--color-warning-border"] ?? tokens.warn),
    errorBorderColor: isRainyWindow
      ? isDark
        ? "rgba(249, 112, 102, 0.34)"
        : "rgba(185, 28, 28, 0.24)"
      : (themeVariables?.["--color-danger-border"] ?? tokens.bad),
    searchHighlightBg: isDark ? "rgba(251, 191, 36, 0.24)" : "rgba(254, 240, 138, 0.75)",
    searchHighlightText: isDark ? "#FEF3C7" : "#111317",
    sheetScrimColor: isDark ? "rgba(4, 9, 18, 0.58)" : "rgba(14, 26, 32, 0.28)",
    sheetStyle: {
      backgroundColor: tokens.sheet,
      borderRadius: 24,
    },
  };
}

export type BoardTileTone = "warn" | "live" | "error" | "done";

export interface BoardKpiTile {
  readonly bucket: Exclude<BoardBucket, "all">;
  readonly label: string;
  readonly count: number;
  readonly totalCount?: number | undefined;
  readonly tone: BoardTileTone;
  readonly subtitle: string;
  readonly badge?: string | undefined;
}

export function selectBoardKpiTiles(input: {
  readonly counts: BoardCounts;
  readonly totalActiveSubagents: number;
  readonly rangeShortLabel: string;
}): readonly [BoardKpiTile, BoardKpiTile, BoardKpiTile, BoardKpiTile] {
  const { counts, totalActiveSubagents, rangeShortLabel } = input;
  return [
    {
      bucket: "needs_you",
      label: "待确认",
      count: counts.needsYou,
      tone: "warn",
      subtitle: counts.needsYou > 0 ? "需要你处理" : "暂无待处理",
    },
    {
      bucket: "running",
      label: "运行中",
      count: counts.running,
      tone: "live",
      subtitle:
        totalActiveSubagents > 0
          ? `含 ${totalActiveSubagents} 个活跃子任务`
          : counts.running > 0
            ? "实时推进中"
            : "当前空闲",
    },
    {
      bucket: "error",
      label: "异常",
      count: counts.error,
      tone: "error",
      subtitle: counts.error > 0 ? "需排查报错" : "运行健康",
    },
    {
      bucket: "done",
      label: "已完成",
      count: counts.done,
      totalCount: counts.total,
      tone: "done",
      badge: rangeShortLabel,
      subtitle: `总计 ${counts.total} 项`,
    },
  ];
}

export function resolveBoardKpiTileColors(input: {
  readonly tile: Pick<BoardKpiTile, "tone" | "count">;
  readonly selected: boolean;
  readonly surface: Pick<
    BoardSurface,
    "tokens" | "accentBorderColor" | "warnBorderColor" | "errorBorderColor"
  >;
}) {
  const { tile, selected, surface } = input;
  const { tokens } = surface;
  const isWarn = tile.tone === "warn";
  const isLive = tile.tone === "live";
  const isError = tile.tone === "error";
  const isZero = tile.count === 0;

  const accentColor = isWarn
    ? tokens.warn
    : isLive
      ? tokens.statusLiveColor
      : isError
        ? tokens.bad
        : tokens.t1;

  const selectedBorderColor = isWarn
    ? surface.warnBorderColor
    : isLive
      ? tokens.statusLiveColor
      : isError
        ? surface.errorBorderColor
        : surface.accentBorderColor;

  const selectedBgColor = isWarn
    ? tokens.statusWarnBg
    : isLive
      ? tokens.statusLiveBg
      : isError
        ? tokens.statusErrorBg
        : tokens.statusAccentBg;

  return {
    accentColor,
    dotColor: isWarn && !isZero ? tokens.warn : isError && !isZero ? tokens.bad : tokens.t4,
    labelColor: selected
      ? accentColor
      : isWarn && !isZero
        ? tokens.warn
        : isError && !isZero
          ? tokens.bad
          : tokens.t2,
    countColor: isZero && !selected ? tokens.t3 : accentColor,
    borderColor: selected
      ? selectedBorderColor
      : isWarn && !isZero
        ? surface.warnBorderColor
        : isError && !isZero
          ? surface.errorBorderColor
          : tokens.line,
    backgroundColor: selected ? selectedBgColor : tokens.sheet,
  };
}

export interface BoardChildIndentMetrics {
  readonly indentLeft: number;
  readonly showGuideRail: boolean;
  readonly guideRailWidth: number;
  readonly depthBadge: string | null;
  readonly showParentHint: boolean;
}

export function resolveBoardChildIndentMetrics(depth: number): BoardChildIndentMetrics {
  if (depth <= 0) {
    return {
      indentLeft: 0,
      showGuideRail: false,
      guideRailWidth: 0,
      depthBadge: null,
      showParentHint: false,
    };
  }
  if (depth === 1) {
    return {
      indentLeft: 20,
      showGuideRail: true,
      guideRailWidth: 1.5,
      depthBadge: null,
      showParentHint: false,
    };
  }
  if (depth === 2) {
    return {
      indentLeft: 36,
      showGuideRail: true,
      guideRailWidth: 1.5,
      depthBadge: null,
      showParentHint: false,
    };
  }
  return {
    indentLeft: 36,
    showGuideRail: true,
    guideRailWidth: 1.5,
    depthBadge: `L${depth}`,
    showParentHint: true,
  };
}

export function formatBoardMetaLine(input: {
  readonly item: BoardItem;
  readonly hostLabel?: string | null | undefined;
  readonly showHost?: boolean | undefined;
}): string {
  const { item, hostLabel, showHost } = input;
  const parts: string[] = [item.projectName];
  if (item.modelLabel) parts.push(item.modelLabel);
  const branch = item.thread.branch?.trim();
  if (branch) parts.push(branch);
  if (showHost && hostLabel?.trim()) {
    parts.push(hostLabel.trim());
  }
  return parts.join(" · ");
}

export function formatBoardSubtaskProgress(item: BoardItem): {
  readonly total: number;
  readonly done: number;
  readonly running: number;
  readonly needsYou: number;
  readonly error: number;
  readonly summaryText: string;
} | null {
  const total = item.childItems.length;
  if (total === 0) return null;
  const running = item.activeChildren;
  const needsYou = item.needsYouChildren;
  const error = item.errorChildren;
  const done = Math.max(0, total - running - needsYou - error);
  const parts: string[] = [`子任务 ${done}/${total}`];
  if (running > 0) parts.push(`${running} 运行中`);
  if (needsYou > 0) {
    const firstNeedsYou = item.childItems.find((child) => child.status === "needs_you");
    const needsLabel = needsYou === 1 && firstNeedsYou ? firstNeedsYou.statusLabel : "待确认";
    parts.push(`${needsYou} ${needsLabel}`);
  }
  if (error > 0) parts.push(`${error} 异常`);
  if (running === 0 && needsYou === 0 && error === 0) {
    parts.push("全部完成");
  }
  return {
    total,
    done,
    running,
    needsYou,
    error,
    summaryText: parts.join(" · "),
  };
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

export function resolveBoardTaskPreview(item: BoardItem): string | null {
  const goalObjective = item.thread.goal?.objective?.replace(/\s+/g, " ").trim() ?? "";
  if (item.status === "running" && goalObjective.length > 0) {
    return goalObjective;
  }
  const replyText = item.thread.assistantReply?.text?.replace(/\s+/g, " ").trim() ?? "";
  if (replyText.length > 0) {
    return replyText;
  }
  return goalObjective.length > 0 ? goalObjective : null;
}

export function resolveBoardBottomPadding(input: {
  readonly contentBottomInset: number;
  readonly safeAreaBottom: number;
  readonly workspaceBottomClearance: number | null | undefined;
}): number {
  return (
    Math.max(
      input.contentBottomInset || input.safeAreaBottom,
      input.workspaceBottomClearance ?? 0,
    ) + 24
  );
}

export function resolveBoardScreenState(input: {
  readonly catalogReady: boolean;
  readonly environmentCount: number;
  readonly onlineEnvironmentCount: number;
  readonly totalThreadCount: number;
  readonly visibleItemCount: number;
  readonly cachesRead: boolean;
  readonly anySynchronizing: boolean;
  readonly hasActiveFilter: boolean;
  readonly query: string;
}): {
  readonly state: BoardScreenState;
  readonly showOfflineBanner: boolean;
} {
  const showOfflineBanner =
    input.environmentCount > 0 && input.onlineEnvironmentCount === 0 && input.totalThreadCount > 0;

  if (input.catalogReady && input.environmentCount === 0 && input.totalThreadCount === 0) {
    return { state: "unpaired", showOfflineBanner: false };
  }
  if (input.totalThreadCount === 0 && (!input.cachesRead || input.anySynchronizing)) {
    return { state: "initial_sync", showOfflineBanner: false };
  }
  if (
    input.environmentCount > 0 &&
    input.onlineEnvironmentCount === 0 &&
    input.totalThreadCount === 0
  ) {
    return { state: "offline_empty", showOfflineBanner: false };
  }
  if (input.visibleItemCount === 0 && input.hasActiveFilter) {
    return { state: "filtered_empty", showOfflineBanner };
  }
  if (input.query.trim().length > 0 && input.visibleItemCount > 0) {
    return { state: "searching", showOfflineBanner };
  }
  if (showOfflineBanner) {
    return { state: "offline_cached", showOfflineBanner: true };
  }
  if (input.visibleItemCount === 0) {
    return { state: "empty", showOfflineBanner: false };
  }
  return { state: "ready", showOfflineBanner: false };
}

export function splitSearchHighlightSegments(
  text: string,
  query: string,
): readonly { readonly text: string; readonly matched: boolean; readonly offset: number }[] {
  const trimmed = query.trim();
  if (trimmed.length === 0 || text.length === 0) {
    return [{ text, matched: false, offset: 0 }];
  }
  const lowerText = text.toLocaleLowerCase();
  const lowerQuery = trimmed.toLocaleLowerCase();
  const segments: { readonly text: string; readonly matched: boolean; readonly offset: number }[] =
    [];
  let cursor = 0;
  while (cursor < text.length) {
    const foundAt = lowerText.indexOf(lowerQuery, cursor);
    if (foundAt < 0) {
      segments.push({ text: text.slice(cursor), matched: false, offset: cursor });
      break;
    }
    if (foundAt > cursor) {
      segments.push({ text: text.slice(cursor, foundAt), matched: false, offset: cursor });
    }
    segments.push({
      text: text.slice(foundAt, foundAt + trimmed.length),
      matched: true,
      offset: foundAt,
    });
    cursor = foundAt + trimmed.length;
  }
  return segments;
}

export function hasBoardFiltersActive(filters: BoardTabFilters): boolean {
  return (
    filters.bucket !== "all" ||
    filters.range !== "all" ||
    filters.environmentId !== null ||
    filters.projectKey !== null ||
    filters.query.trim().length > 0
  );
}

export function describeActiveBoardFilters(input: {
  readonly filters: BoardTabFilters;
  readonly environmentLabelById: ReadonlyMap<string, string>;
  readonly projectNameByKey: ReadonlyMap<string, string>;
}): readonly string[] {
  const { filters } = input;
  const labels: string[] = [];
  if (filters.bucket !== "all") {
    const bucketText =
      filters.bucket === "needs_you"
        ? "待确认"
        : filters.bucket === "running"
          ? "运行中"
          : filters.bucket === "error"
            ? "异常"
            : "已完成";
    labels.push(`状态：${bucketText}`);
  }
  if (filters.range !== "all") {
    const rangeLabel =
      RANGE_OPTIONS.find((opt) => opt.value === filters.range)?.label ?? filters.range;
    labels.push(`时间：${rangeLabel}`);
  }
  if (filters.environmentId !== null) {
    const hostName = input.environmentLabelById.get(filters.environmentId) ?? filters.environmentId;
    labels.push(`主机：${hostName}`);
  }
  if (filters.projectKey !== null) {
    const projectName = input.projectNameByKey.get(filters.projectKey) ?? "已选项目";
    labels.push(`项目：${projectName}`);
  }
  if (filters.query.trim().length > 0) {
    labels.push(`关键词：“${filters.query.trim()}”`);
  }
  return labels;
}

export function shouldShowProjectFilterRow(
  projectOptionCount: number,
  selectedProjectKey: string | null,
  hostCount = 1,
): boolean {
  return hostCount > 1 || projectOptionCount > 1 || selectedProjectKey !== null;
}

export function buildBoardSnoozePresets(nowMs: number): readonly {
  readonly id: string;
  readonly label: string;
  readonly untilIso: string;
}[] {
  const tomorrowNine = new Date(nowMs);
  tomorrowNine.setDate(tomorrowNine.getDate() + 1);
  tomorrowNine.setHours(9, 0, 0, 0);
  return [
    {
      id: "snooze:1h",
      label: "1 小时后提醒",
      untilIso: new Date(nowMs + 60 * 60_000).toISOString(),
    },
    {
      id: "snooze:3h",
      label: "3 小时后提醒",
      untilIso: new Date(nowMs + 3 * 60 * 60_000).toISOString(),
    },
    {
      id: "snooze:tomorrow",
      label: "明天上午 9:00",
      untilIso: tomorrowNine.toISOString(),
    },
  ];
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

export function resolveThreadFrozenReferenceMs(thread: EnvironmentThreadShell): number {
  const candidates = [thread.runtime?.updatedAt, thread.updatedAt, thread.createdAt];
  for (const candidate of candidates) {
    if (!candidate) continue;
    const ms = Date.parse(candidate);
    if (Number.isFinite(ms)) return ms;
  }
  return Date.now();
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
      if (activeCleanup === null) return;
      cleanupActive();
      deps.onRefreshingChange(false);
    },
  };
}

export type SwarmSnapshotFetchResult =
  | { readonly ok: true; readonly boards: readonly BoardSwarmSummary[] }
  | { readonly ok: false; readonly error: string };

export interface BoardSwarmHostTarget {
  readonly environmentId: string;
  readonly environmentLabel: string;
  readonly connection: CustomServerConnection;
  readonly connectionKey: string;
}

export interface BoardSwarmHostSnapshot {
  readonly connectionKey: string;
  readonly boards: readonly BoardSwarmSummary[];
  readonly failed: boolean;
  readonly refreshing: boolean;
}

export function selectMultiHostSwarmState(
  targets: readonly BoardSwarmHostTarget[],
  snapshots: ReadonlyMap<string, BoardSwarmHostSnapshot>,
) {
  const entries = [];
  const failedHosts: BoardSwarmHostTarget[] = [];
  let refreshing = false;
  for (const target of targets) {
    const snapshot = snapshots.get(target.environmentId);
    if (snapshot?.connectionKey !== target.connectionKey) continue;
    entries.push({
      environmentId: target.environmentId,
      environmentLabel: target.environmentLabel,
      boards: snapshot.boards,
    });
    if (snapshot.failed) failedHosts.push(target);
    refreshing ||= snapshot.refreshing;
  }
  return { boards: mergeMultiHostSwarmBoards(entries), failedHosts, refreshing };
}

export interface MultiHostSwarmControllerDeps {
  readonly fetchSnapshot: (input: {
    readonly connection: CustomServerConnection;
    readonly limit: number;
    readonly boardTail: number;
    readonly signal: AbortSignal;
  }) => Promise<SwarmSnapshotFetchResult>;
  readonly onChange: (snapshots: ReadonlyMap<string, BoardSwarmHostSnapshot>) => void;
}

export interface MultiHostSwarmController {
  readonly load: (input: {
    readonly targets: readonly BoardSwarmHostTarget[];
    readonly mode: "initial" | "resume" | "poll" | "manual" | "paused";
  }) => void;
  readonly pause: () => void;
}

interface SwarmHostRequest {
  readonly controller: AbortController;
  manual: boolean;
}

interface SwarmHostState {
  readonly connectionKey: string;
  boards: readonly BoardSwarmSummary[];
  refreshedAt: number | null;
  failed: boolean;
  request: SwarmHostRequest | null;
}

export function createMultiHostSwarmController(
  deps: MultiHostSwarmControllerDeps,
): MultiHostSwarmController {
  const hosts = new Map<string, SwarmHostState>();

  function publish() {
    const snapshots = new Map<string, BoardSwarmHostSnapshot>();
    for (const [id, host] of hosts) {
      snapshots.set(id, {
        connectionKey: host.connectionKey,
        boards: host.boards,
        failed: host.failed,
        refreshing: host.request?.manual ?? false,
      });
    }
    deps.onChange(snapshots);
  }

  function cancelRequest(host: SwarmHostState) {
    const request = host.request;
    host.request = null;
    request?.controller.abort();
  }

  function pauseRequests(): boolean {
    let manualWasRefreshing = false;
    for (const host of hosts.values()) {
      manualWasRefreshing ||= host.request?.manual === true;
      cancelRequest(host);
    }
    return manualWasRefreshing;
  }

  async function refreshHost(
    host: SwarmHostState,
    request: SwarmHostRequest,
    target: BoardSwarmHostTarget,
    lightweight: boolean,
  ) {
    let result: SwarmSnapshotFetchResult;
    try {
      result = await deps.fetchSnapshot({
        connection: target.connection,
        limit: lightweight ? 10 : 15,
        boardTail: lightweight ? 6 : 30,
        signal: request.controller.signal,
      });
    } catch {
      result = { ok: false, error: "无法连接协作服务" };
    }
    if (host.request !== request) return;
    host.request = null;
    host.failed = !result.ok;
    if (result.ok) {
      host.boards = result.boards;
      host.refreshedAt = Date.now();
    }
    publish();
  }

  return {
    load: ({ targets, mode }) => {
      const nextKeys = new Map(
        targets.map((target) => [target.environmentId, target.connectionKey]),
      );
      let changed = false;
      for (const [id, host] of hosts) {
        if (nextKeys.get(id) !== host.connectionKey) {
          cancelRequest(host);
          hosts.delete(id);
          changed = true;
        }
      }

      if (mode === "paused") {
        changed = pauseRequests() || changed;
      } else {
        const manual = mode === "manual";
        const now = Date.now();
        for (const target of targets) {
          let host = hosts.get(target.environmentId);
          if (!host) {
            host = {
              connectionKey: target.connectionKey,
              boards: [],
              refreshedAt: null,
              failed: false,
              request: null,
            };
            hosts.set(target.environmentId, host);
          }
          if (host.request) {
            if (manual && !host.request.manual) {
              host.request.manual = true;
              changed = true;
            }
            continue;
          }
          if (
            (mode === "initial" || mode === "resume") &&
            !host.failed &&
            host.refreshedAt !== null &&
            now - host.refreshedAt < SWARM_POLL_INTERVAL_MS
          ) {
            continue;
          }
          const request = { controller: new AbortController(), manual };
          host.request = request;
          changed ||= manual;
          void refreshHost(host, request, target, mode === "initial");
        }
      }
      if (changed) publish();
    },
    pause: () => {
      if (pauseRequests()) publish();
    },
  };
}

export const BOARD_SUBAGENT_FETCH_LIMIT = 300;
const BOARD_SUBAGENT_FRESHNESS_MS = 4_000;
const BOARD_SUBAGENT_REFRESH_MIN_GAP_MS = 1_500;

export interface MultiHostSubagentControllerDeps {
  readonly fetchSubagents: (input: {
    readonly connection: CustomServerConnection;
    readonly limit: number;
    readonly signal: AbortSignal;
  }) => Promise<FetchMobileSubagentStatusesResult>;
  readonly onChange: (records: readonly BoardSubagentStatusRecord[]) => void;
  readonly now?: (() => number) | undefined;
}

export interface MultiHostSubagentController {
  readonly load: (input: {
    readonly targets: readonly BoardSwarmHostTarget[];
    readonly knownEnvironmentIds: ReadonlySet<string>;
    readonly mode: "initial" | "refresh" | "manual" | "paused";
  }) => void;
  readonly pause: () => void;
}

interface SubagentHostState {
  connectionKey: string;
  records: readonly BoardSubagentStatusRecord[];
  refreshedAt: number | null;
  failed: boolean;
  request: AbortController | null;
}

export function createMultiHostSubagentController(
  deps: MultiHostSubagentControllerDeps,
): MultiHostSubagentController {
  const now = deps.now ?? Date.now;
  const hosts = new Map<string, SubagentHostState>();

  function publish() {
    const merged: BoardSubagentStatusRecord[] = [];
    for (const host of hosts.values()) {
      for (const record of host.records) {
        merged.push(record);
      }
    }
    deps.onChange(merged);
  }

  function cancelRequest(host: SubagentHostState) {
    const request = host.request;
    host.request = null;
    request?.abort();
  }

  function pauseRequests() {
    for (const host of hosts.values()) {
      cancelRequest(host);
    }
  }

  async function refreshHost(
    host: SubagentHostState,
    request: AbortController,
    target: BoardSwarmHostTarget,
  ) {
    let result: FetchMobileSubagentStatusesResult;
    try {
      result = await deps.fetchSubagents({
        connection: target.connection,
        limit: BOARD_SUBAGENT_FETCH_LIMIT,
        signal: request.signal,
      });
    } catch {
      result = { ok: false, error: "网络请求失败" };
    }
    if (host.request !== request) return;
    host.request = null;
    host.failed = !result.ok;
    if (result.ok) {
      host.records = result.subagents.map((entry) => ({
        environmentId: target.environmentId,
        subagentId: entry.subagentId,
        parentThreadId: entry.parentThreadId,
        childThreadId: entry.childThreadId,
        origin: entry.origin,
        status: entry.status,
        title: entry.title,
        role: entry.role,
        providerInstanceId: entry.providerInstanceId,
        startedAt: entry.startedAt,
        completedAt: entry.completedAt,
        updatedAt: entry.updatedAt,
      }));
      host.refreshedAt = now();
      publish();
    }
  }

  return {
    load: ({ targets, knownEnvironmentIds, mode }) => {
      const targetById = new Map(targets.map((target) => [target.environmentId, target]));
      let pruned = false;
      for (const [id, host] of hosts) {
        if (!knownEnvironmentIds.has(id)) {
          cancelRequest(host);
          hosts.delete(id);
          pruned = true;
          continue;
        }
        const nextTarget = targetById.get(id);
        if (!nextTarget) {
          cancelRequest(host);
        } else if (nextTarget.connectionKey !== host.connectionKey) {
          cancelRequest(host);
          host.connectionKey = nextTarget.connectionKey;
          host.refreshedAt = null;
          host.failed = false;
        }
      }

      if (pruned) publish();
      if (mode === "paused") {
        pauseRequests();
        return;
      }

      const currentNow = now();
      for (const target of targets) {
        let host = hosts.get(target.environmentId);
        if (!host) {
          host = {
            connectionKey: target.connectionKey,
            records: [],
            refreshedAt: null,
            failed: false,
            request: null,
          };
          hosts.set(target.environmentId, host);
        }
        if (host.request) {
          if (mode === "manual") {
            cancelRequest(host);
          } else {
            continue;
          }
        }
        const minGap =
          mode === "manual"
            ? 0
            : mode === "refresh"
              ? BOARD_SUBAGENT_REFRESH_MIN_GAP_MS
              : BOARD_SUBAGENT_FRESHNESS_MS;
        if (
          mode !== "manual" &&
          !host.failed &&
          host.refreshedAt !== null &&
          currentNow - host.refreshedAt < minGap
        ) {
          continue;
        }
        const controller = new AbortController();
        host.request = controller;
        void refreshHost(host, controller, target);
      }
    },
    pause: () => {
      pauseRequests();
    },
  };
}

export interface BoardFamilyMountRoot {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}

export function selectBoardFamilyMountRoots(input: {
  readonly threads: readonly EnvironmentThreadShell[];
  readonly subagentStatuses: readonly BoardSubagentStatusRecord[];
  readonly expandedThreadKeys?: readonly string[] | undefined;
  readonly maxRoots?: number | undefined;
}): readonly BoardFamilyMountRoot[] {
  const maxRoots = input.maxRoots ?? 12;
  if (maxRoots <= 0 || input.threads.length === 0) return [];

  const activeByKey = new Map<string, EnvironmentThreadShell>();
  const parentKeysWithLoadedChildren = new Set<string>();
  for (const thread of input.threads) {
    if (thread.deletedAt != null || thread.archivedAt != null) continue;
    const key = boardThreadKey(thread.environmentId, thread.id);
    activeByKey.set(key, thread);
  }

  for (const thread of activeByKey.values()) {
    const parentKey = boardParentKey(thread);
    if (parentKey && activeByKey.has(parentKey)) {
      parentKeysWithLoadedChildren.add(parentKey);
    }
  }

  const missingParentByKey = new Map<string, string>();
  for (const record of input.subagentStatuses) {
    const childKey = boardThreadKey(record.environmentId, record.childThreadId);
    const parentKey = boardThreadKey(record.environmentId, record.parentThreadId);
    if (!activeByKey.has(childKey) && childKey !== parentKey) {
      missingParentByKey.set(childKey, parentKey);
    }
  }

  const resolveRootForKey = (startKey: string): EnvironmentThreadShell | null => {
    const visited = new Set<string>();
    let cursor: string | null = startKey;
    let lastActive: EnvironmentThreadShell | null = null;
    while (cursor !== null && !visited.has(cursor)) {
      visited.add(cursor);
      const thread = activeByKey.get(cursor);
      if (thread) {
        lastActive = thread;
        const parentKey = boardParentKey(thread);
        if (parentKey && activeByKey.has(parentKey)) {
          cursor = parentKey;
          continue;
        }
        return thread;
      }
      cursor = missingParentByKey.get(cursor) ?? null;
    }
    return lastActive;
  };

  const expandedSet = new Set(input.expandedThreadKeys ?? []);
  const scored = new Map<
    string,
    { readonly root: EnvironmentThreadShell; priority: number; updatedAtMs: number }
  >();

  const register = (root: EnvironmentThreadShell | null, priority: number) => {
    if (!root) return;
    const key = boardThreadKey(root.environmentId, root.id);
    const updatedAtMs = Math.max(Date.parse(root.updatedAt) || 0, Date.parse(root.createdAt) || 0);
    const existing = scored.get(key);
    if (!existing) {
      scored.set(key, { root, priority, updatedAtMs });
    } else if (priority < existing.priority) {
      existing.priority = priority;
    }
  };

  for (const key of expandedSet) {
    register(resolveRootForKey(key), 0);
  }
  for (const parentKey of missingParentByKey.values()) {
    register(resolveRootForKey(parentKey), 1);
  }
  for (const parentKey of parentKeysWithLoadedChildren) {
    register(resolveRootForKey(parentKey), 2);
  }

  return [...scored.values()]
    .sort((left, right) => {
      if (left.priority !== right.priority) return left.priority - right.priority;
      if (right.updatedAtMs !== left.updatedAtMs) return right.updatedAtMs - left.updatedAtMs;
      return left.root.id.localeCompare(right.root.id);
    })
    .slice(0, maxRoots)
    .map(({ root }) => ({
      environmentId: root.environmentId,
      threadId: root.id,
    }));
}
