/* oxlint-disable t3code/no-untranslated-copy -- custom mobile assistant hub panel intentionally renders concise Chinese UI copy */
import type { AssistantPreset, AssistantProfile, EnvironmentId } from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { memo, useState, type ReactNode } from "react";
import { Pressable, StyleSheet, useColorScheme, View, type ViewStyle } from "react-native";
import Svg, { G, Path, Rect } from "react-native-svg";

import { AppActivityIndicator } from "../components/ui/AppActivityIndicator";
import { SymbolView } from "../components/ui/AppSymbol";
import { AppText, AppTextInput } from "../components/ui/AppText";
import { GlimmerLampDot } from "../components/ui/GlimmerLampDot";
import { NativeScrollView } from "../native/NativeScrollViewMarker";
import {
  formatGlimmerClockDuration,
  getGlimmerDepthTokens,
  GLIMMER_TABULAR_NUM_STYLE,
  type GlimmerDepthTokens,
} from "../lib/glimmerDepthSurface";
import type { MobileThemeAppearance } from "../lib/mobileTheme";
import {
  ASSISTANT_BOT_SHAPES,
  buildMobileAssistantCards,
  filterMobileAssistantHub,
  resolveAssistantVisual,
  type AssistantMood,
  type AssistantPaletteId,
  type AssistantShapeId,
  type AssistantShapeSpec,
  type DelegatedAssistantTaskItem,
  type MobileAssistantThread,
} from "./assistantProfiles";

export type GlimmerAvatarColorKey = keyof GlimmerDepthTokens["avatarPalette"];

export interface GlimmerAvatarVisual {
  readonly shape: AssistantShapeSpec;
  readonly fillColor: string;
  readonly eyeColor: string;
  readonly colorKey: GlimmerAvatarColorKey;
}

export const SPECIALIST_AVATAR_SLOTS: readonly {
  readonly shape: AssistantShapeId;
  readonly colorKey: Exclude<GlimmerAvatarColorKey, "violet">;
}[] = [
  { shape: "hex", colorKey: "green" },
  { shape: "capsule", colorKey: "coral" },
  { shape: "teardrop", colorKey: "rose" },
  { shape: "star", colorKey: "olive" },
  { shape: "cloud", colorKey: "teal" },
  { shape: "clover", colorKey: "sky" },
];

function mapPaletteIdToGlimmerKey(paletteId: AssistantPaletteId): GlimmerAvatarColorKey {
  switch (paletteId) {
    case "violet":
    case "indigo":
      return "violet";
    case "emerald":
      return "green";
    case "coral":
      return "coral";
    case "rose":
      return "rose";
    case "amber":
      return "olive";
    case "teal":
      return "teal";
    case "sky":
    default:
      return "sky";
  }
}

function hashSeed(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function resolveGlimmerAvatarVisual(input: {
  readonly preset?: AssistantPreset | undefined;
  readonly seed?: string | undefined;
  readonly slotIndex?: number | undefined;
  readonly appearance: MobileThemeAppearance;
  readonly eyeColor?: string | undefined;
}): GlimmerAvatarVisual {
  const tokens = getGlimmerDepthTokens(input.appearance);
  const eyeColor = input.eyeColor ?? tokens.bg;

  if (input.preset !== undefined) {
    const visual = resolveAssistantVisual(input.preset, input.seed);
    const colorKey = mapPaletteIdToGlimmerKey(visual.palette.id);
    return {
      shape: visual.shape,
      fillColor: tokens.avatarPalette[colorKey],
      eyeColor,
      colorKey,
    };
  }

  const slotNumber =
    input.seed && input.seed.length > 0
      ? hashSeed(input.seed) % SPECIALIST_AVATAR_SLOTS.length
      : input.slotIndex !== undefined
        ? ((input.slotIndex % SPECIALIST_AVATAR_SLOTS.length) + SPECIALIST_AVATAR_SLOTS.length) %
          SPECIALIST_AVATAR_SLOTS.length
        : 0;
  const slot = SPECIALIST_AVATAR_SLOTS[slotNumber] ?? SPECIALIST_AVATAR_SLOTS[0]!;
  return {
    shape: ASSISTANT_BOT_SHAPES[slot.shape],
    fillColor: tokens.avatarPalette[slot.colorKey],
    eyeColor,
    colorKey: slot.colorKey,
  };
}

export interface AssistantAvatarSvgProps {
  readonly preset?: AssistantPreset | undefined;
  readonly seed?: string | undefined;
  readonly slotIndex?: number | undefined;
  readonly size?: number | undefined;
  readonly mood?: AssistantMood | undefined;
  readonly appearance?: MobileThemeAppearance | undefined;
  readonly eyeColor?: string | undefined;
  readonly customEmoji?: string | undefined;
  readonly hideStatusDot?: boolean | undefined;
}

export const AssistantAvatarSvg = memo(function AssistantAvatarSvg({
  preset,
  seed,
  slotIndex,
  size = 40,
  mood = "idle",
  appearance,
  eyeColor,
  customEmoji,
  hideStatusDot = false,
}: AssistantAvatarSvgProps) {
  const systemScheme = useColorScheme() === "dark" ? "dark" : "light";
  const resolvedAppearance = appearance ?? systemScheme;
  const tokens = getGlimmerDepthTokens(resolvedAppearance);
  const visual = resolveGlimmerAvatarVisual({
    preset,
    seed,
    slotIndex,
    appearance: resolvedAppearance,
    eyeColor,
  });

  const cy = 20 + visual.shape.eyeShiftY;
  const leftX = 20 - visual.shape.eyeGap;
  const rightX = 20 + visual.shape.eyeGap;
  const eyeW = 4.4;
  const eyeH = visual.shape.eyeHeight;
  const leftH = mood === "waiting" ? eyeH * 1.08 : mood === "working" ? eyeH * 0.86 : eyeH;
  const rightH = mood === "waiting" ? eyeH * 0.78 : mood === "working" ? eyeH * 0.86 : eyeH;
  const rightOffsetY = mood === "waiting" ? -0.8 : 0;
  const cleanedEmoji = customEmoji?.trim() ?? "";

  const dotColor = hideStatusDot
    ? null
    : mood === "working"
      ? tokens.lamp
      : mood === "waiting"
        ? tokens.statusWarnColor
        : mood === "error"
          ? tokens.bad
          : null;

  return (
    <View style={{ width: size, height: size }} className="relative items-center justify-center">
      <Svg width={size} height={size} viewBox="0 0 40 40" accessibilityElementsHidden>
        <G rotation={visual.shape.tiltDeg} origin="20, 20">
          <Path d={visual.shape.path} fill={visual.fillColor} />
          {cleanedEmoji.length > 0 ? null : mood === "happy" ? (
            <G
              fill="none"
              stroke={visual.eyeColor}
              strokeWidth={2.6}
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <Path
                d={`M ${leftX - 2.6} ${cy + 1.2} Q ${leftX} ${cy - 3.6} ${leftX + 2.6} ${cy + 1.2}`}
              />
              <Path
                d={`M ${rightX - 2.6} ${cy + 1.2} Q ${rightX} ${cy - 3.6} ${rightX + 2.6} ${cy + 1.2}`}
              />
            </G>
          ) : mood === "error" ? (
            <G
              fill="none"
              stroke={visual.eyeColor}
              strokeWidth={2.4}
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <Path
                d={`M ${leftX - 2.2} ${cy - 2.4} L ${leftX + 1.8} ${cy} L ${leftX - 2.2} ${cy + 2.4}`}
              />
              <Path
                d={`M ${rightX + 2.2} ${cy - 2.4} L ${rightX - 1.8} ${cy} L ${rightX + 2.2} ${cy + 2.4}`}
              />
            </G>
          ) : (
            <G>
              <Rect
                x={leftX - eyeW / 2}
                y={cy - leftH / 2}
                width={eyeW}
                height={leftH}
                rx={eyeW / 2}
                fill={visual.eyeColor}
              />
              <Rect
                x={rightX - eyeW / 2}
                y={cy - rightH / 2 + rightOffsetY}
                width={eyeW}
                height={rightH}
                rx={eyeW / 2}
                fill={visual.eyeColor}
              />
            </G>
          )}
        </G>
      </Svg>

      {cleanedEmoji.length > 0 ? (
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            top: 0,
            right: 0,
            bottom: 0,
            left: 0,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <AppText
            style={{
              fontSize: Math.round(size * 0.46),
              lineHeight: Math.round(size * 0.56),
              includeFontPadding: false,
            }}
          >
            {cleanedEmoji}
          </AppText>
        </View>
      ) : null}

      {dotColor ? (
        <View
          style={{
            position: "absolute",
            right: -1,
            bottom: -1,
            width: 10,
            height: 10,
            borderRadius: 5,
            backgroundColor: dotColor,
            borderWidth: 2,
            borderColor: visual.eyeColor,
          }}
        />
      ) : null}
    </View>
  );
});

function hexToRgba(hex: string, alpha: number): string {
  const cleaned = hex.replace("#", "");
  if (cleaned.length !== 6) return hex;
  const r = Number.parseInt(cleaned.slice(0, 2), 16);
  const g = Number.parseInt(cleaned.slice(2, 4), 16);
  const b = Number.parseInt(cleaned.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function getAssistantAvatarTrayColor(
  preset: AssistantPreset | undefined,
  seed: string | undefined,
  appearance: MobileThemeAppearance,
): string {
  const visual = resolveGlimmerAvatarVisual({ preset, seed, appearance });
  return hexToRgba(visual.fillColor, appearance === "dark" ? 0.16 : 0.12);
}

export interface AssistantAvatarBadgeProps {
  readonly preset?: AssistantPreset | undefined;
  readonly seed?: string | undefined;
  readonly slotIndex?: number | undefined;
  readonly mood?: AssistantMood | undefined;
  readonly appearance?: MobileThemeAppearance | undefined;
  readonly boxSize?: number | undefined;
  readonly avatarSize?: number | undefined;
  readonly borderRadius?: number | undefined;
  readonly eyeColor?: string | undefined;
  readonly hideStatusDot?: boolean | undefined;
}

export const AssistantAvatarBadge = memo(function AssistantAvatarBadge({
  preset,
  seed,
  slotIndex,
  mood = "idle",
  appearance,
  boxSize = 40,
  avatarSize,
  eyeColor,
  hideStatusDot = true,
}: AssistantAvatarBadgeProps) {
  const systemScheme = useColorScheme() === "dark" ? "dark" : "light";
  const resolvedAppearance = appearance ?? systemScheme;

  return (
    <View
      style={{
        width: boxSize,
        height: boxSize,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <AssistantAvatarSvg
        preset={preset}
        seed={seed}
        slotIndex={slotIndex}
        mood={mood}
        appearance={resolvedAppearance}
        eyeColor={eyeColor}
        size={avatarSize ?? boxSize}
        hideStatusDot={hideStatusDot}
      />
    </View>
  );
});

type ThreadTimingFields = {
  readonly runtime?:
    | {
        readonly activityStartedAt?: string | null | undefined;
        readonly updatedAt?: string | null | undefined;
      }
    | null
    | undefined;
  readonly latestRun?:
    | {
        readonly startedAt?: string | null | undefined;
        readonly requestedAt?: string | null | undefined;
      }
    | null
    | undefined;
  readonly updatedAt?: string | null | undefined;
};

export function resolveAssistantThreadRunStartedAtMs(
  thread: MobileAssistantThread | null | undefined,
): number | null {
  if (!thread) return null;
  const timed = thread as MobileAssistantThread & ThreadTimingFields;
  const candidates = [
    timed.runtime?.activityStartedAt,
    timed.latestRun?.startedAt,
    timed.latestRun?.requestedAt,
    timed.runtime?.updatedAt,
    timed.updatedAt,
  ];
  for (const iso of candidates) {
    if (typeof iso !== "string" || iso.length === 0) continue;
    const parsed = Date.parse(iso);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

const WEEKDAY_LABELS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"] as const;

export function formatAssistantListTime(iso: string, nowMs: number): string {
  const parsed = new Date(iso);
  const parsedMs = parsed.getTime();
  if (Number.isNaN(parsedMs)) return "";

  const diffMs = Math.max(0, nowMs - parsedMs);
  if (diffMs < 60_000) return "刚刚";
  if (diffMs < 3_600_000) {
    return `${Math.floor(diffMs / 60_000)} 分钟前`;
  }

  const now = new Date(nowMs);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfTarget = new Date(
    parsed.getFullYear(),
    parsed.getMonth(),
    parsed.getDate(),
  ).getTime();
  const dayDiff = Math.round((startOfToday - startOfTarget) / 86_400_000);

  if (dayDiff === 0) {
    return `${Math.max(1, Math.floor(diffMs / 3_600_000))} 小时前`;
  }
  if (dayDiff === 1) return "昨天";
  if (dayDiff > 1 && dayDiff < 7) {
    return WEEKDAY_LABELS[parsed.getDay()] ?? `${parsed.getMonth() + 1}月${parsed.getDate()}日`;
  }
  return `${parsed.getMonth() + 1}月${parsed.getDate()}日`;
}

export interface OpenAssistantPayload<T extends MobileAssistantThread = MobileAssistantThread> {
  readonly threadId: string;
  readonly environmentId: EnvironmentId;
  readonly assistant: T;
  readonly latestConversationId: string;
}

export interface CreateAssistantPayload {
  readonly preset: AssistantPreset;
  readonly name: string;
  readonly profile: AssistantProfile;
}

export interface OpenDelegatedTaskPayload<T extends MobileAssistantThread = MobileAssistantThread> {
  readonly threadId: string;
  readonly environmentId: EnvironmentId;
  readonly thread: T;
  readonly assistant: T;
}

export interface AssistantHubPanelProps<T extends MobileAssistantThread = MobileAssistantThread> {
  /** 当前环境下的会话列表（兼容 EnvironmentThreadShell）；不传则直接展示内置专长助手预设 */
  readonly threads?: ReadonlyArray<T> | undefined;
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly selectedThreadId?: string | null | undefined;
  /** 本地已读时间映射（key 为 `${environmentId}:${threadId}`） */
  readonly localVisitsByKey?: Readonly<Record<string, string>> | undefined;
  /** 当前外观主题（浅色/深色） */
  readonly appearance?: MobileThemeAppearance | undefined;
  /** 是否处于微光主题；非微光主题遵循宿主主题主色以避免钴蓝泄漏 */
  readonly isRainyWindow?: boolean | undefined;
  /** 非微光主题下用于运行态点与计时的主色调 */
  readonly accentColor?: string | undefined;
  /** 可选实时时钟时间戳（毫秒），驱动进行中交办每秒计时 */
  readonly nowMs?: number | undefined;
  /** 是否展开搜索输入框（默认 false，由顶栏搜索按钮控制） */
  readonly showSearch?: boolean | undefined;
  /** 是否保留旧版筛选接口（极简模式下默认隐藏） */
  readonly showFilters?: boolean | undefined;
  /** 是否允许在底部提供添加专长助手入口，默认 true */
  readonly showPresets?: boolean | undefined;
  /** 受控搜索词（可选） */
  readonly query?: string | undefined;
  /** 受控搜索词变更回调（可选） */
  readonly onQueryChange?: ((next: string) => void) | undefined;
  /** 点击底部「添加专长助手」入口回调（可选；不传则展开内联预设列表） */
  readonly onOpenPresets?: (() => void) | undefined;
  /** 正在创建中的预设标识（展示加载态） */
  readonly creatingPreset?: AssistantPreset | null | undefined;
  /** 点击已配置助手行，打开对应助手会话 */
  readonly onOpenAssistant?: ((payload: OpenAssistantPayload<T>) => void) | undefined;
  /** 长按已配置助手行，打开快捷操作（开启新对话/删除助手等） */
  readonly onLongPressAssistant?: ((payload: OpenAssistantPayload<T>) => void) | undefined;
  /** 点击未配置预设助手行，新建对应专长助手会话 */
  readonly onCreateAssistant?: ((payload: CreateAssistantPayload) => void) | undefined;
  /** 点击交办任务行，打开对应子会话 */
  readonly onOpenDelegatedTask?: ((payload: OpenDelegatedTaskPayload<T>) => void) | undefined;
  /** 顶部大标题插槽（搜索展开时依然可见） */
  readonly titleHeader?: ReactNode | undefined;
  /** 可选顶部插槽（例如常驻管家主区），随列表自然滚动 */
  readonly header?: ReactNode | undefined;
  /** 隐藏列表中的常驻管家项（当顶部已用独立主区展示时避免重复） */
  readonly excludeButler?: boolean | undefined;
  /** 兼容旧版样式透传参数 */
  readonly cardStyle?: ViewStyle | undefined;
  /** 可选搜索框表面样式 */
  readonly inputStyle?: ViewStyle | undefined;
  /** 列表底部额外留白（适配底部导航栏与安全区） */
  readonly bottomPadding?: number | undefined;
}

function SectionHeading(props: {
  readonly title: string;
  readonly count: number;
  readonly tokens: GlimmerDepthTokens;
}) {
  return (
    <View
      style={{
        marginTop: 22,
        height: 34,
        paddingHorizontal: 16,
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
          color: props.tokens.t2,
          includeFontPadding: false,
        }}
      >
        {props.title}
      </AppText>
      <AppText
        style={[
          GLIMMER_TABULAR_NUM_STYLE,
          {
            fontSize: 13,
            lineHeight: 18,
            fontWeight: "500",
            color: props.tokens.t3,
          },
        ]}
      >
        {props.count}
      </AppText>
    </View>
  );
}

function DelegatedTaskStatusMark(props: {
  readonly status: DelegatedAssistantTaskItem["status"];
  readonly appearance: MobileThemeAppearance;
  readonly tokens: GlimmerDepthTokens;
  readonly runningAccentColor?: string | undefined;
}) {
  if (props.status === "running") {
    return (
      <GlimmerLampDot
        appearance={props.appearance}
        size="md"
        style={props.runningAccentColor ? { backgroundColor: props.runningAccentColor } : undefined}
      />
    );
  }
  if (props.status === "waiting") {
    return (
      <View
        style={{
          width: 8,
          height: 8,
          borderRadius: 4,
          backgroundColor: props.tokens.statusWarnColor,
        }}
      />
    );
  }
  if (props.status === "error") {
    return (
      <View
        style={{
          width: 8,
          height: 8,
          borderRadius: 4,
          backgroundColor: props.tokens.bad,
        }}
      />
    );
  }
  return (
    <View
      style={{
        width: 9,
        height: 9,
        borderRadius: 4.5,
        borderWidth: 1.6,
        borderColor: props.tokens.t3,
      }}
    />
  );
}

export function AssistantHubPanel<T extends MobileAssistantThread = MobileAssistantThread>(
  props: AssistantHubPanelProps<T>,
) {
  const systemScheme = useColorScheme() === "dark" ? "dark" : "light";
  const resolvedAppearance: MobileThemeAppearance = props.appearance ?? systemScheme;
  const depthTokens = getGlimmerDepthTokens(resolvedAppearance);
  const customRunningAccentColor =
    props.isRainyWindow === false && props.accentColor ? props.accentColor : undefined;
  const runningAccentColor = customRunningAccentColor ?? depthTokens.lampText;
  const [fallbackNowMs] = useState(() => Date.now());
  const effectiveNowMs = props.nowMs ?? fallbackNowMs;

  const searchSurfaceStyle: ViewStyle = props.inputStyle ?? {
    borderRadius: 16,
    backgroundColor: depthTokens.seg,
  };

  const [internalQuery, setInternalQuery] = useState("");
  const [delegatedExpanded, setDelegatedExpanded] = useState(false);
  const [presetsExpanded, setPresetsExpanded] = useState(false);

  const query = props.query ?? internalQuery;
  const setQuery = (next: string) => {
    if (props.onQueryChange) props.onQueryChange(next);
    else setInternalQuery(next);
  };

  const hubData = buildMobileAssistantCards({
    threads: props.threads ?? [],
    environmentId: props.environmentId ?? null,
    localVisitsByKey: props.localVisitsByKey,
    includeUninstalledPresets: props.showPresets ?? true,
  });

  const hasQuery = query.trim().length > 0;
  const rawFiltered = filterMobileAssistantHub({
    configured: hubData.configured,
    presets: hubData.presets,
    tasks: hubData.tasks,
    filter: "all",
    query,
  });
  const filtered =
    props.excludeButler === true && !hasQuery
      ? {
          ...rawFiltered,
          configured: rawFiltered.configured.filter((card) => !card.isButler),
          presets: rawFiltered.presets.filter((card) => !card.isButler),
        }
      : rawFiltered;

  const showSearch = props.showSearch === true;
  const allowPresets = props.showPresets ?? true;
  const activeDelegatedTasks = filtered.tasks.filter(
    (task) => task.status === "running" || task.status === "waiting",
  );
  const idleDelegatedTasks = filtered.tasks.filter(
    (task) => task.status !== "running" && task.status !== "waiting",
  );
  const showDelegatedHistory = delegatedExpanded || hasQuery;
  const showAddRow =
    !hasQuery && allowPresets && (filtered.presets.length > 0 || props.onOpenPresets !== undefined);
  const showInlinePresets =
    !hasQuery &&
    allowPresets &&
    filtered.presets.length > 0 &&
    ((filtered.configured.length === 0 && !props.onOpenPresets) ||
      (presetsExpanded && !props.onOpenPresets));
  const showSpecialistSection = filtered.configured.length > 0 || showAddRow || showInlinePresets;
  const hasAnyResult =
    filtered.configured.length > 0 || filtered.tasks.length > 0 || showAddRow || showInlinePresets;

  let historyAccentColor: string | null = null;
  for (const task of idleDelegatedTasks) {
    if (task.status === "error") {
      historyAccentColor = depthTokens.bad;
      break;
    }
    if (task.unread && historyAccentColor === null) {
      historyAccentColor = depthTokens.t1;
    }
  }

  return (
    <NativeScrollView
      className="flex-1"
      contentInsetAdjustmentBehavior="automatic"
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
      contentContainerStyle={{ paddingBottom: props.bottomPadding ?? 36 }}
    >
      {props.titleHeader}

      {showSearch ? (
        <View style={{ paddingHorizontal: 16, paddingTop: 10, paddingBottom: 4 }}>
          <View
            style={[
              searchSurfaceStyle,
              {
                flexDirection: "row",
                alignItems: "center",
                gap: 8,
                paddingHorizontal: 14,
              },
            ]}
          >
            <SymbolView name="magnifyingglass" size={15} tintColor={depthTokens.t3} />
            <AppTextInput
              autoFocus
              accessibilityLabel="搜索助手或交办任务"
              value={query}
              onChangeText={setQuery}
              placeholder="搜索助手或交办任务"
              returnKeyType="search"
              className="min-h-10 flex-1 border-0 bg-transparent px-0 py-1.5 text-sm"
              style={{ color: depthTokens.t1 }}
            />
            {query.length > 0 ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="清空搜索"
                onPress={() => {
                  void Haptics.selectionAsync();
                  setQuery("");
                }}
                hitSlop={8}
                className="p-1 active:opacity-60"
              >
                <SymbolView name="xmark.circle.fill" size={15} tintColor={depthTokens.t3} />
              </Pressable>
            ) : null}
          </View>
        </View>
      ) : null}

      {!hasQuery ? props.header : null}

      {activeDelegatedTasks.length > 0 ? (
        <View>
          <SectionHeading
            title="进行中的交办"
            count={activeDelegatedTasks.length}
            tokens={depthTokens}
          />
          {activeDelegatedTasks.map((task, index) => {
            const startedAtMs = resolveAssistantThreadRunStartedAtMs(task.thread);
            const clockLabel = formatGlimmerClockDuration(
              startedAtMs !== null ? Math.max(0, effectiveNowMs - startedAtMs) : 0,
            );
            return (
              <View key={task.key}>
                {index > 0 ? (
                  <View
                    style={{
                      marginLeft: 50,
                      height: 1,
                      backgroundColor: depthTokens.line,
                    }}
                  />
                ) : null}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`打开交办任务 ${task.thread.title}`}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    props.onOpenDelegatedTask?.({
                      threadId: task.thread.id,
                      environmentId: task.thread.environmentId,
                      thread: task.thread,
                      assistant: task.assistant,
                    });
                  }}
                  style={({ pressed }) => ({
                    flexDirection: "row",
                    alignItems: "flex-start",
                    gap: 10,
                    paddingVertical: 12,
                    paddingHorizontal: 16,
                    opacity: pressed ? 0.6 : 1,
                  })}
                >
                  <View
                    style={{
                      width: 20,
                      height: 22,
                      alignItems: "center",
                      justifyContent: "center",
                      flexShrink: 0,
                    }}
                  >
                    <DelegatedTaskStatusMark
                      status={task.status}
                      appearance={resolvedAppearance}
                      tokens={depthTokens}
                      runningAccentColor={customRunningAccentColor}
                    />
                  </View>

                  <View style={{ flex: 1, minWidth: 0 }}>
                    <View
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 10,
                      }}
                    >
                      <AppText
                        numberOfLines={1}
                        style={{
                          flex: 1,
                          minWidth: 0,
                          fontSize: 16,
                          lineHeight: 22,
                          fontWeight: "500",
                          color: depthTokens.t1,
                          includeFontPadding: false,
                        }}
                      >
                        {task.thread.title}
                      </AppText>

                      {task.status === "waiting" ? (
                        <View
                          style={{
                            height: 22,
                            paddingHorizontal: 9,
                            borderRadius: 11,
                            backgroundColor: depthTokens.statusWarnBg,
                            borderWidth: StyleSheet.hairlineWidth,
                            borderColor: depthTokens.statusWarnColor,
                            alignItems: "center",
                            justifyContent: "center",
                            flexShrink: 0,
                          }}
                        >
                          <AppText
                            style={{
                              fontSize: 12,
                              lineHeight: 16,
                              fontWeight: "600",
                              color: depthTokens.statusWarnColor,
                              includeFontPadding: false,
                            }}
                          >
                            待确认
                          </AppText>
                        </View>
                      ) : (
                        <AppText
                          style={[
                            GLIMMER_TABULAR_NUM_STYLE,
                            {
                              fontSize: 15,
                              lineHeight: 22,
                              fontWeight: "500",
                              color: runningAccentColor,
                              flexShrink: 0,
                            },
                          ]}
                        >
                          {clockLabel}
                        </AppText>
                      )}
                    </View>

                    <AppText
                      numberOfLines={1}
                      style={{
                        marginTop: 1,
                        fontSize: 13,
                        lineHeight: 18,
                        fontWeight: "400",
                        color: depthTokens.t2,
                        includeFontPadding: false,
                      }}
                    >
                      {task.assistant.title}
                    </AppText>
                  </View>
                </Pressable>
              </View>
            );
          })}
        </View>
      ) : null}

      {showSpecialistSection ? (
        <View>
          <SectionHeading
            title={hasQuery ? "匹配的助手" : "专长助手"}
            count={filtered.configured.length}
            tokens={depthTokens}
          />

          {filtered.configured.map((card, index) => {
            const isSelected = card.thread.id === props.selectedThreadId;
            const latestConversationId = card.history[0]?.id ?? card.thread.id;
            const dateLabel = formatAssistantListTime(card.latestActivityAt, effectiveNowMs);

            return (
              <View key={card.key}>
                {index > 0 ? (
                  <View
                    style={{
                      marginLeft: 74,
                      height: 1,
                      backgroundColor: depthTokens.line,
                    }}
                  />
                ) : null}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`打开助手 ${card.name}`}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    props.onOpenAssistant?.({
                      threadId: card.thread.id,
                      environmentId: card.thread.environmentId,
                      assistant: card.thread,
                      latestConversationId,
                    });
                  }}
                  onLongPress={
                    props.onLongPressAssistant
                      ? () => {
                          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                          props.onLongPressAssistant?.({
                            threadId: card.thread.id,
                            environmentId: card.thread.environmentId,
                            assistant: card.thread,
                            latestConversationId,
                          });
                        }
                      : undefined
                  }
                  style={({ pressed }) => ({
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 14,
                    paddingVertical: 11,
                    paddingHorizontal: 16,
                    backgroundColor: isSelected ? depthTokens.seg : undefined,
                    opacity: pressed ? 0.6 : 1,
                  })}
                >
                  <AssistantAvatarSvg
                    preset={card.preset}
                    seed={card.thread.id}
                    slotIndex={index}
                    mood={card.mood}
                    appearance={resolvedAppearance}
                    size={40}
                    hideStatusDot
                  />

                  <View style={{ flex: 1, minWidth: 0 }}>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                      <AppText
                        numberOfLines={1}
                        style={{
                          flexShrink: 1,
                          fontSize: 17,
                          lineHeight: 22,
                          fontWeight: card.unread ? "600" : "500",
                          color: depthTokens.t1,
                          includeFontPadding: false,
                        }}
                      >
                        {card.name}
                      </AppText>
                      {card.isButler ? (
                        <View
                          style={{
                            height: 20,
                            paddingHorizontal: 7,
                            borderRadius: 6,
                            borderWidth: 1,
                            borderColor: depthTokens.t4,
                            alignItems: "center",
                            justifyContent: "center",
                          }}
                        >
                          <AppText
                            style={{
                              fontSize: 11,
                              lineHeight: 14,
                              fontWeight: "500",
                              color: depthTokens.t2,
                              includeFontPadding: false,
                            }}
                          >
                            常驻
                          </AppText>
                        </View>
                      ) : null}
                    </View>

                    <AppText
                      numberOfLines={1}
                      style={{
                        marginTop: 1,
                        fontSize: 13,
                        lineHeight: 18,
                        fontWeight: "400",
                        color: depthTokens.t2,
                        includeFontPadding: false,
                      }}
                    >
                      {card.subtitle || card.role || "轻点开始对话"}
                    </AppText>
                  </View>

                  <View
                    style={{
                      flexShrink: 0,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 7,
                    }}
                  >
                    {card.waitingCount > 0 ? (
                      <View
                        style={{
                          height: 22,
                          paddingHorizontal: 9,
                          borderRadius: 11,
                          backgroundColor: depthTokens.statusWarnBg,
                          borderWidth: StyleSheet.hairlineWidth,
                          borderColor: depthTokens.statusWarnColor,
                          alignItems: "center",
                          justifyContent: "center",
                        }}
                      >
                        <AppText
                          style={{
                            fontSize: 12,
                            lineHeight: 16,
                            fontWeight: "600",
                            color: depthTokens.statusWarnColor,
                            includeFontPadding: false,
                          }}
                        >
                          待确认
                        </AppText>
                      </View>
                    ) : (
                      <>
                        {card.runningCount > 0 ? (
                          <GlimmerLampDot
                            appearance={resolvedAppearance}
                            size="sm"
                            style={
                              customRunningAccentColor
                                ? { backgroundColor: customRunningAccentColor }
                                : undefined
                            }
                          />
                        ) : card.errorCount > 0 ? (
                          <View
                            accessibilityLabel="报错"
                            style={{
                              width: 7,
                              height: 7,
                              borderRadius: 3.5,
                              backgroundColor: depthTokens.bad,
                            }}
                          />
                        ) : card.unreadCount > 1 ? (
                          <View
                            accessibilityLabel={`${card.unreadCount} 条未读`}
                            style={{
                              minWidth: 18,
                              height: 18,
                              paddingHorizontal: 5,
                              borderRadius: 9,
                              backgroundColor: depthTokens.t1,
                              alignItems: "center",
                              justifyContent: "center",
                            }}
                          >
                            <AppText
                              style={[
                                GLIMMER_TABULAR_NUM_STYLE,
                                {
                                  fontSize: 11,
                                  lineHeight: 14,
                                  fontWeight: "600",
                                  color: depthTokens.invInk,
                                },
                              ]}
                            >
                              {card.unreadCount > 99 ? "99+" : String(card.unreadCount)}
                            </AppText>
                          </View>
                        ) : card.unreadCount === 1 ? (
                          <View
                            accessibilityLabel="有新动态"
                            style={{
                              width: 7,
                              height: 7,
                              borderRadius: 3.5,
                              backgroundColor: depthTokens.t1,
                            }}
                          />
                        ) : null}

                        {dateLabel ? (
                          <AppText
                            style={[
                              GLIMMER_TABULAR_NUM_STYLE,
                              {
                                fontSize: 13,
                                lineHeight: 18,
                                fontWeight: "400",
                                color: card.runningCount > 0 ? runningAccentColor : depthTokens.t3,
                              },
                            ]}
                          >
                            {dateLabel}
                          </AppText>
                        ) : null}
                      </>
                    )}
                  </View>
                </Pressable>
              </View>
            );
          })}

          {showAddRow ? (
            <View>
              {filtered.configured.length > 0 ? (
                <View
                  style={{
                    marginLeft: 74,
                    height: 1,
                    backgroundColor: depthTokens.line,
                  }}
                />
              ) : null}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="添加专长助手"
                onPress={() => {
                  void Haptics.selectionAsync();
                  if (props.onOpenPresets) props.onOpenPresets();
                  else setPresetsExpanded((current) => !current);
                }}
                style={({ pressed }) => ({
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 14,
                  paddingVertical: 12,
                  paddingHorizontal: 16,
                  opacity: pressed ? 0.6 : 1,
                })}
              >
                <View
                  style={{
                    width: 40,
                    height: 40,
                    borderRadius: 20,
                    borderWidth: 1.5,
                    borderColor: depthTokens.t4,
                    alignItems: "center",
                    justifyContent: "center",
                    flexShrink: 0,
                  }}
                >
                  <SymbolView name="plus" size={18} tintColor={depthTokens.t2} />
                </View>
                <AppText
                  style={{
                    fontSize: 16,
                    lineHeight: 22,
                    fontWeight: "500",
                    color: depthTokens.t2,
                    includeFontPadding: false,
                  }}
                >
                  添加专长助手
                </AppText>
              </Pressable>
            </View>
          ) : null}

          {showInlinePresets
            ? filtered.presets.map((card, index) => {
                const isCreating = props.creatingPreset === card.preset;
                return (
                  <View key={card.key}>
                    {index > 0 || showAddRow ? (
                      <View
                        style={{
                          marginLeft: 74,
                          height: 1,
                          backgroundColor: depthTokens.line,
                        }}
                      />
                    ) : null}
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`新建并打开${card.name}`}
                      disabled={props.creatingPreset != null}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        props.onCreateAssistant?.({
                          preset: card.preset,
                          name: card.name,
                          profile: card.profile,
                        });
                      }}
                      style={({ pressed }) => ({
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 14,
                        paddingVertical: 11,
                        paddingHorizontal: 16,
                        opacity:
                          props.creatingPreset != null && !isCreating ? 0.55 : pressed ? 0.6 : 1,
                      })}
                    >
                      <AssistantAvatarSvg
                        preset={card.preset}
                        slotIndex={index}
                        appearance={resolvedAppearance}
                        size={40}
                        hideStatusDot
                      />
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <AppText
                          numberOfLines={1}
                          style={{
                            fontSize: 17,
                            lineHeight: 22,
                            fontWeight: "500",
                            color: depthTokens.t1,
                            includeFontPadding: false,
                          }}
                        >
                          {card.name}
                        </AppText>
                        <AppText
                          numberOfLines={1}
                          style={{
                            marginTop: 1,
                            fontSize: 13,
                            lineHeight: 18,
                            fontWeight: "400",
                            color: depthTokens.t2,
                            includeFontPadding: false,
                          }}
                        >
                          {card.role}
                        </AppText>
                      </View>
                      <View
                        style={{
                          width: 30,
                          height: 30,
                          borderRadius: 15,
                          borderWidth: 1.5,
                          borderColor: depthTokens.t4,
                          alignItems: "center",
                          justifyContent: "center",
                          flexShrink: 0,
                        }}
                      >
                        {isCreating ? (
                          <AppActivityIndicator color={depthTokens.t2} />
                        ) : (
                          <SymbolView name="plus" size={14} tintColor={depthTokens.t2} />
                        )}
                      </View>
                    </Pressable>
                  </View>
                );
              })
            : null}
        </View>
      ) : null}

      {idleDelegatedTasks.length > 0 ? (
        <View>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: showDelegatedHistory }}
            onPress={() => {
              void Haptics.selectionAsync();
              setDelegatedExpanded((current) => !current);
            }}
            style={({ pressed }) => ({
              marginTop: 22,
              height: 34,
              paddingHorizontal: 16,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              opacity: pressed ? 0.6 : 1,
            })}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <AppText
                style={{
                  fontSize: 13,
                  lineHeight: 18,
                  fontWeight: "600",
                  letterSpacing: 0.2,
                  color: depthTokens.t2,
                  includeFontPadding: false,
                }}
              >
                {activeDelegatedTasks.length > 0 ? "历史交办" : "已结束交办"}
              </AppText>
              {historyAccentColor ? (
                <View
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: 3,
                    backgroundColor: historyAccentColor,
                  }}
                />
              ) : null}
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
              <AppText
                style={[
                  GLIMMER_TABULAR_NUM_STYLE,
                  {
                    fontSize: 13,
                    lineHeight: 18,
                    fontWeight: "500",
                    color: depthTokens.t3,
                  },
                ]}
              >
                {idleDelegatedTasks.length}
              </AppText>
              <SymbolView
                name={showDelegatedHistory ? "chevron.down" : "chevron.right"}
                size={11}
                tintColor={depthTokens.t3}
              />
            </View>
          </Pressable>

          {showDelegatedHistory
            ? idleDelegatedTasks.map((task, index) => {
                const dateLabel = formatAssistantListTime(task.thread.updatedAt, effectiveNowMs);
                return (
                  <View key={task.key}>
                    {index > 0 ? (
                      <View
                        style={{
                          marginLeft: 50,
                          height: 1,
                          backgroundColor: depthTokens.line,
                        }}
                      />
                    ) : null}
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`打开交办任务 ${task.thread.title}`}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        props.onOpenDelegatedTask?.({
                          threadId: task.thread.id,
                          environmentId: task.thread.environmentId,
                          thread: task.thread,
                          assistant: task.assistant,
                        });
                      }}
                      style={({ pressed }) => ({
                        flexDirection: "row",
                        alignItems: "flex-start",
                        gap: 10,
                        paddingVertical: 11,
                        paddingHorizontal: 16,
                        opacity: pressed ? 0.6 : 1,
                      })}
                    >
                      <View
                        style={{
                          width: 20,
                          height: 20,
                          alignItems: "center",
                          justifyContent: "center",
                          flexShrink: 0,
                        }}
                      >
                        <DelegatedTaskStatusMark
                          status={task.status}
                          appearance={resolvedAppearance}
                          tokens={depthTokens}
                        />
                      </View>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <View
                          style={{
                            flexDirection: "row",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: 10,
                          }}
                        >
                          <AppText
                            numberOfLines={1}
                            style={{
                              flex: 1,
                              minWidth: 0,
                              fontSize: 15,
                              lineHeight: 20,
                              fontWeight: task.unread ? "500" : "400",
                              color: task.status === "error" ? depthTokens.bad : depthTokens.t2,
                              includeFontPadding: false,
                            }}
                          >
                            {task.thread.title}
                          </AppText>
                          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                            {task.unread ? (
                              <View
                                accessibilityLabel="未读交办更新"
                                style={{
                                  width: 6,
                                  height: 6,
                                  borderRadius: 3,
                                  backgroundColor: depthTokens.t1,
                                }}
                              />
                            ) : null}
                            {dateLabel ? (
                              <AppText
                                style={[
                                  GLIMMER_TABULAR_NUM_STYLE,
                                  {
                                    fontSize: 13,
                                    lineHeight: 20,
                                    color: depthTokens.t3,
                                  },
                                ]}
                              >
                                {dateLabel}
                              </AppText>
                            ) : null}
                          </View>
                        </View>
                        <AppText
                          numberOfLines={1}
                          style={{
                            marginTop: 1,
                            fontSize: 13,
                            lineHeight: 18,
                            color: depthTokens.t3,
                            includeFontPadding: false,
                          }}
                        >
                          {task.assistant.title}
                        </AppText>
                      </View>
                    </Pressable>
                  </View>
                );
              })
            : null}
        </View>
      ) : null}

      {!hasAnyResult ? (
        <View style={{ alignItems: "center", justifyContent: "center", gap: 6, padding: 40 }}>
          <SymbolView name="robot" size={24} tintColor={depthTokens.t3} />
          <AppText style={{ fontSize: 15, fontWeight: "500", color: depthTokens.t1 }}>
            {hasQuery ? "没有找到匹配的助手或交办任务" : "暂无助手"}
          </AppText>
          <AppText style={{ fontSize: 13, color: depthTokens.t3 }}>
            {hasQuery ? "换个关键词试试" : "点右上角「+」即可添置常用专长助手"}
          </AppText>
        </View>
      ) : null}
    </NativeScrollView>
  );
}
