/* oxlint-disable t3code/no-untranslated-copy -- custom mobile assistant hub panel intentionally renders concise Chinese UI copy */
import type { AssistantPreset, AssistantProfile, EnvironmentId } from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { memo, useId, useState, type ReactNode } from "react";
import { Pressable, ScrollView, useColorScheme, View, type ViewStyle } from "react-native";
import Svg, { Defs, G, LinearGradient, Path, Rect, Stop } from "react-native-svg";

import { AppActivityIndicator } from "../components/ui/AppActivityIndicator";
import { SymbolView } from "../components/ui/AppSymbol";
import { AppText, AppTextInput } from "../components/ui/AppText";
import { cn } from "../lib/cn";
import {
  getGlimmerDepthCardStyle,
  getGlimmerDepthTokens,
  type GlimmerDepthTokens,
} from "../lib/glimmerDepthSurface";
import type { MobileThemeAppearance } from "../lib/mobileTheme";
import {
  buildMobileAssistantCards,
  filterMobileAssistantHub,
  resolveAssistantVisual,
  type AssistantMood,
  type AssistantPaletteId,
  type DelegatedAssistantTaskItem,
  type MobileAssistantThread,
} from "./assistantProfiles";

const BOT_AVATAR_GRADIENTS: Readonly<
  Record<
    AssistantPaletteId,
    { readonly light: readonly [string, string]; readonly dark: readonly [string, string] }
  >
> = {
  violet: { light: ["#7692FF", "#4D68EE"], dark: ["#809BFF", "#526DF0"] },
  amber: { light: ["#FFD15C", "#F59E0B"], dark: ["#FFC947", "#E89008"] },
  emerald: { light: ["#9BE44D", "#4EBD34"], dark: ["#8EDD3F", "#43AE2B"] },
  sky: { light: ["#65C5FF", "#2592EE"], dark: ["#56BFFF", "#1D84E0"] },
  rose: { light: ["#FF7FBD", "#EB4690"], dark: ["#FF70B5", "#DC3A84"] },
  indigo: { light: ["#9384FF", "#5C4CE6"], dark: ["#8C7CFF", "#5242D8"] },
  teal: { light: ["#58D8E6", "#1CA3BA"], dark: ["#48CEE0", "#1792AA"] },
  coral: { light: ["#FF8578", "#E44D5A"], dark: ["#FF776A", "#D63F4C"] },
};

export interface AssistantAvatarSvgProps {
  readonly preset?: AssistantPreset | undefined;
  readonly seed?: string | undefined;
  readonly size?: number | undefined;
  readonly mood?: AssistantMood | undefined;
  readonly appearance?: MobileThemeAppearance | undefined;
  readonly hideStatusDot?: boolean | undefined;
}

export const AssistantAvatarSvg = memo(function AssistantAvatarSvg({
  preset,
  seed,
  size = 40,
  mood = "idle",
  appearance,
  hideStatusDot = false,
}: AssistantAvatarSvgProps) {
  const systemScheme = useColorScheme() === "dark" ? "dark" : "light";
  const resolvedAppearance = appearance ?? systemScheme;
  const id = useId();
  const visual = resolveAssistantVisual(preset, seed);
  const paletteOverride = BOT_AVATAR_GRADIENTS[visual.palette.id];
  const [fromColor, toColor] =
    resolvedAppearance === "dark"
      ? (paletteOverride?.dark ?? visual.palette.dark)
      : (paletteOverride?.light ?? visual.palette.light);
  const gradId = `assistant-grad-${id.replace(/[^a-zA-Z0-9_-]/g, "")}`;

  const cy = 20 + visual.shape.eyeShiftY;
  const leftX = 20 - visual.shape.eyeGap;
  const rightX = 20 + visual.shape.eyeGap;
  const eyeW = 4.4;
  const eyeH = visual.shape.eyeHeight;
  const leftH = mood === "waiting" ? eyeH * 1.08 : mood === "working" ? eyeH * 0.86 : eyeH;
  const rightH = mood === "waiting" ? eyeH * 0.78 : mood === "working" ? eyeH * 0.86 : eyeH;
  const rightOffsetY = mood === "waiting" ? -0.8 : 0;

  const dotColor = hideStatusDot
    ? null
    : mood === "working"
      ? "#10B981"
      : mood === "waiting"
        ? "#F59E0B"
        : mood === "error"
          ? "#EF4444"
          : null;

  return (
    <View style={{ width: size, height: size }} className="relative items-center justify-center">
      <Svg width={size} height={size} viewBox="0 0 40 40" accessibilityElementsHidden>
        <Defs>
          <LinearGradient id={gradId} x1="14%" y1="6%" x2="86%" y2="94%">
            <Stop offset="0%" stopColor={fromColor} />
            <Stop offset="100%" stopColor={toColor} />
          </LinearGradient>
        </Defs>
        <G rotation={visual.shape.tiltDeg} origin="20, 20">
          <Path d={visual.shape.path} fill={`url(#${gradId})`} />
          {mood === "happy" ? (
            <G
              fill="none"
              stroke="#FFFFFF"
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
              stroke="#FFFFFF"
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
                fill="#FFFFFF"
              />
              <Rect
                x={rightX - eyeW / 2}
                y={cy - rightH / 2 + rightOffsetY}
                width={eyeW}
                height={rightH}
                rx={eyeW / 2}
                fill="#FFFFFF"
              />
            </G>
          )}
        </G>
      </Svg>

      {dotColor ? (
        <View
          style={{ backgroundColor: dotColor }}
          className="absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5 rounded-full border-2 border-screen"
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
  const visual = resolveAssistantVisual(preset, seed);
  const paletteOverride = BOT_AVATAR_GRADIENTS[visual.palette.id];
  const [primaryHex] =
    appearance === "dark"
      ? (paletteOverride?.dark ?? visual.palette.dark)
      : (paletteOverride?.light ?? visual.palette.light);
  return hexToRgba(primaryHex, appearance === "dark" ? 0.18 : 0.12);
}

export interface AssistantAvatarBadgeProps {
  readonly preset?: AssistantPreset | undefined;
  readonly seed?: string | undefined;
  readonly mood?: AssistantMood | undefined;
  readonly appearance?: MobileThemeAppearance | undefined;
  readonly boxSize?: number | undefined;
  readonly avatarSize?: number | undefined;
  readonly borderRadius?: number | undefined;
  readonly hideStatusDot?: boolean | undefined;
}

export const AssistantAvatarBadge = memo(function AssistantAvatarBadge({
  preset,
  seed,
  mood = "idle",
  appearance,
  boxSize = 40,
  avatarSize = 28,
  borderRadius = 12,
  hideStatusDot = true,
}: AssistantAvatarBadgeProps) {
  const systemScheme = useColorScheme() === "dark" ? "dark" : "light";
  const resolvedAppearance = appearance ?? systemScheme;
  const trayColor = getAssistantAvatarTrayColor(preset, seed, resolvedAppearance);

  return (
    <View
      style={{
        width: boxSize,
        height: boxSize,
        borderRadius,
        backgroundColor: trayColor,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <AssistantAvatarSvg
        preset={preset}
        seed={seed}
        mood={mood}
        appearance={resolvedAppearance}
        size={avatarSize}
        hideStatusDot={hideStatusDot}
      />
    </View>
  );
});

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
  /** 点击未配置预设助手行，新建对应专长助手会话 */
  readonly onCreateAssistant?: ((payload: CreateAssistantPayload) => void) | undefined;
  /** 点击交办任务行，打开对应子会话 */
  readonly onOpenDelegatedTask?: ((payload: OpenDelegatedTaskPayload<T>) => void) | undefined;
  /** 可选顶部插槽（例如置顶常驻管家方格头像卡），随列表自然滚动 */
  readonly header?: ReactNode | undefined;
  /** 隐藏列表中的常驻管家项（当顶部已用独立主卡展示时避免重复） */
  readonly excludeButler?: boolean | undefined;
  /** 可选雨窗等主题下的半透明表面样式 */
  readonly cardStyle?: ViewStyle | undefined;
  /** 可选搜索框表面样式 */
  readonly inputStyle?: ViewStyle | undefined;
  /** 列表底部额外留白（适配底部导航栏与安全区） */
  readonly bottomPadding?: number | undefined;
}

function getDelegatedStatusMeta(
  status: DelegatedAssistantTaskItem["status"],
  tokens: GlimmerDepthTokens,
): { readonly label: string; readonly dotColor: string } {
  switch (status) {
    case "running":
      return { label: "运行中", dotColor: tokens.statusLiveColor };
    case "waiting":
      return { label: "待确认", dotColor: tokens.statusWarnColor };
    case "error":
      return { label: "报错", dotColor: tokens.statusErrorColor };
    case "done":
    default:
      return { label: "已完成", dotColor: tokens.sectionTitleColor };
  }
}

function formatCompactMobileDate(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return "";
  const now = new Date();
  const sameDay =
    parsed.getFullYear() === now.getFullYear() &&
    parsed.getMonth() === now.getMonth() &&
    parsed.getDate() === now.getDate();
  if (sameDay) {
    const hours = String(parsed.getHours()).padStart(2, "0");
    const minutes = String(parsed.getMinutes()).padStart(2, "0");
    return `${hours}:${minutes}`;
  }
  return `${parsed.getMonth() + 1}月${parsed.getDate()}日`;
}

function CompactStatusDot(props: {
  readonly waitingCount: number;
  readonly errorCount: number;
  readonly runningCount: number;
  readonly unreadCount: number;
  readonly tokens: GlimmerDepthTokens;
}) {
  if (props.waitingCount > 0) {
    return (
      <View
        accessibilityLabel="待确认"
        className="h-2 w-2 rounded-full"
        style={{ backgroundColor: props.tokens.statusWarnColor }}
      />
    );
  }
  if (props.errorCount > 0) {
    return (
      <View
        accessibilityLabel="报错"
        className="h-2 w-2 rounded-full"
        style={{ backgroundColor: props.tokens.statusErrorColor }}
      />
    );
  }
  if (props.runningCount > 0) {
    return (
      <View
        accessibilityLabel="运行中"
        className="h-2 w-2 rounded-full"
        style={{ backgroundColor: props.tokens.statusLiveColor }}
      />
    );
  }
  if (props.unreadCount > 0) {
    return (
      <View
        className="min-w-[18px] items-center justify-center rounded-full px-1.5 py-[1px]"
        style={{ backgroundColor: props.tokens.statusAccentBg }}
      >
        <AppText
          textRole="micro"
          className="tabular-nums text-[10px] font-t3-semibold"
          style={{ color: props.tokens.statusAccentColor }}
        >
          {props.unreadCount > 99 ? "99+" : String(props.unreadCount)}
        </AppText>
      </View>
    );
  }
  return null;
}

export function AssistantHubPanel<T extends MobileAssistantThread = MobileAssistantThread>(
  props: AssistantHubPanelProps<T>,
) {
  const systemScheme = useColorScheme() === "dark" ? "dark" : "light";
  const resolvedAppearance: MobileThemeAppearance = props.appearance ?? systemScheme;
  const depthTokens = getGlimmerDepthTokens(resolvedAppearance);
  const groupCardStyle =
    props.cardStyle ?? getGlimmerDepthCardStyle(resolvedAppearance, "group", 18);
  const searchSurfaceStyle: ViewStyle = props.inputStyle ?? {
    borderRadius: 16,
    backgroundColor: depthTokens.groupCardBg,
    borderWidth: 1,
    borderColor: depthTokens.groupCardSubtleBorder,
    borderTopColor: depthTokens.groupCardTopHighlight,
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
  const activeDelegatedTasks = filtered.tasks.filter(
    (task) => task.status === "running" || task.status === "waiting",
  );
  const idleDelegatedTasks = filtered.tasks.filter(
    (task) => task.status !== "running" && task.status !== "waiting",
  );
  const showDelegatedList = delegatedExpanded || hasQuery;
  const showInlinePresets =
    filtered.presets.length > 0 &&
    (filtered.configured.length === 0 || (presetsExpanded && !props.onOpenPresets));
  const hasAnyResult =
    filtered.configured.length > 0 || filtered.presets.length > 0 || filtered.tasks.length > 0;

  let delegatedDotColor: string | null = null;
  for (const task of idleDelegatedTasks) {
    if (task.status === "error") {
      delegatedDotColor = depthTokens.statusErrorColor;
      break;
    }
    if (task.unread && delegatedDotColor === null) {
      delegatedDotColor = depthTokens.statusAccentColor;
    }
  }

  return (
    <ScrollView
      className="flex-1"
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
      contentContainerClassName="pt-1"
      contentContainerStyle={{ paddingBottom: props.bottomPadding ?? 36 }}
    >
      {showSearch ? (
        <View className="px-4 pb-2.5 pt-1">
          <View className="flex-row items-center gap-2 px-3.5" style={searchSurfaceStyle}>
            <SymbolView name="magnifyingglass" size={15} tintColorClassName="accent-icon-muted" />
            <AppTextInput
              autoFocus
              accessibilityLabel="搜索助手或交办任务"
              value={query}
              onChangeText={setQuery}
              placeholder="搜索助手或交办任务"
              returnKeyType="search"
              className="min-h-10 flex-1 border-0 bg-transparent px-0 py-1.5 text-sm"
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
                <SymbolView
                  name="xmark.circle.fill"
                  size={15}
                  tintColorClassName="accent-icon-muted"
                />
              </Pressable>
            ) : null}
          </View>
        </View>
      ) : null}

      {!hasQuery ? props.header : null}

      {filtered.configured.length > 0 ? (
        <View className="mt-1">
          <View className="mb-2 flex-row items-center justify-between px-5">
            <AppText
              textRole="caption"
              className="text-[12px] font-t3-medium tracking-wide"
              style={{ color: depthTokens.sectionTitleColor }}
            >
              {hasQuery ? "匹配的助手" : "专长助手"}
            </AppText>
            <AppText
              textRole="micro"
              className="tabular-nums text-[12px] font-t3-medium"
              style={{ color: depthTokens.sectionTitleColor }}
            >
              {filtered.configured.length}
            </AppText>
          </View>
          <View className="mx-4 overflow-hidden" style={groupCardStyle}>
            {filtered.configured.map((card, index) => {
              const isSelected = card.thread.id === props.selectedThreadId;
              const latestConversationId = card.history[0]?.id ?? card.thread.id;
              const dateLabel = formatCompactMobileDate(card.latestActivityAt);
              return (
                <View key={card.key}>
                  {index > 0 ? (
                    <View
                      className="ml-[68px] h-px"
                      style={{ backgroundColor: depthTokens.insetDividerColor }}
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
                    className="flex-row items-center px-3.5 py-3 active:opacity-75"
                    style={isSelected ? { backgroundColor: depthTokens.subtleChipBg } : undefined}
                  >
                    <View className="mr-3.5 shrink-0">
                      <AssistantAvatarBadge
                        preset={card.preset}
                        seed={card.thread.id}
                        mood={card.mood}
                        appearance={resolvedAppearance}
                        boxSize={40}
                        avatarSize={28}
                        borderRadius={12}
                      />
                    </View>

                    <View className="min-w-0 flex-1 gap-0.5">
                      <View className="flex-row items-center gap-1.5">
                        <AppText
                          textRole="body"
                          numberOfLines={1}
                          className="shrink font-t3-semibold text-[15px] text-foreground"
                        >
                          {card.name}
                        </AppText>
                        {card.isButler ? (
                          <View
                            className="rounded-md px-1.5 py-[1px]"
                            style={{ backgroundColor: depthTokens.statusAccentBg }}
                          >
                            <AppText
                              textRole="micro"
                              className="text-[10px] font-t3-medium"
                              style={{ color: depthTokens.statusAccentColor }}
                            >
                              常驻
                            </AppText>
                          </View>
                        ) : null}
                      </View>

                      <AppText
                        textRole="caption"
                        numberOfLines={1}
                        className="text-[13px] leading-[18px] text-foreground-muted"
                      >
                        {card.subtitle || "轻点开始对话"}
                      </AppText>
                    </View>

                    <View className="ml-3 shrink-0 flex-row items-center gap-1.5">
                      <CompactStatusDot
                        waitingCount={card.waitingCount}
                        errorCount={card.errorCount}
                        runningCount={card.runningCount}
                        unreadCount={card.unreadCount}
                        tokens={depthTokens}
                      />
                      {dateLabel ? (
                        <AppText
                          textRole="micro"
                          className="tabular-nums text-[12px] text-foreground-tertiary"
                        >
                          {dateLabel}
                        </AppText>
                      ) : null}
                      <SymbolView
                        name="chevron.right"
                        size={11}
                        tintColorClassName="accent-chevron"
                      />
                    </View>
                  </Pressable>
                </View>
              );
            })}
          </View>
        </View>
      ) : null}

      {activeDelegatedTasks.length > 0 ? (
        <View className="mt-4 px-4">
          <View className="mb-2 flex-row items-center justify-between px-1">
            <View className="flex-row items-center gap-2">
              <View
                className="h-1.5 w-1.5 rounded-full"
                style={{ backgroundColor: depthTokens.statusLiveColor }}
              />
              <AppText
                textRole="caption"
                className="text-[12px] font-t3-semibold tracking-wide"
                style={{ color: depthTokens.statusLiveColor }}
              >
                进行中的交办任务
              </AppText>
            </View>
            <AppText
              textRole="micro"
              className="tabular-nums text-[12px] font-t3-medium"
              style={{ color: depthTokens.statusLiveColor }}
            >
              {activeDelegatedTasks.length}
            </AppText>
          </View>
          <View className="overflow-hidden" style={groupCardStyle}>
            {activeDelegatedTasks.map((task, index) => {
              const statusMeta = getDelegatedStatusMeta(task.status, depthTokens);
              return (
                <View key={task.key}>
                  {index > 0 ? (
                    <View
                      className="ml-[34px] h-px"
                      style={{ backgroundColor: depthTokens.insetDividerColor }}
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
                    className="flex-row items-center gap-3 px-3.5 py-2.5 active:opacity-75"
                  >
                    <View
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: statusMeta.dotColor }}
                    />
                    <View className="min-w-0 flex-1 gap-0.5">
                      <AppText
                        textRole="footnote"
                        numberOfLines={1}
                        className="font-t3-medium text-foreground"
                      >
                        {task.thread.title}
                      </AppText>
                      <AppText textRole="micro" numberOfLines={1} className="text-foreground-muted">
                        {task.assistant.title} · {statusMeta.label}
                      </AppText>
                    </View>
                    {task.unread ? (
                      <View
                        accessibilityLabel="未读交办更新"
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: depthTokens.statusAccentColor }}
                      />
                    ) : null}
                    <SymbolView
                      name="chevron.right"
                      size={11}
                      tintColorClassName="accent-chevron"
                    />
                  </Pressable>
                </View>
              );
            })}
          </View>
        </View>
      ) : null}

      {idleDelegatedTasks.length > 0 ? (
        <View className="mt-4 px-4">
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: showDelegatedList }}
            onPress={() => {
              void Haptics.selectionAsync();
              setDelegatedExpanded((current) => !current);
            }}
            className="mb-1.5 flex-row items-center justify-between px-1 py-1 active:opacity-70"
          >
            <View className="flex-row items-center gap-2">
              <SymbolView name="list.number" size={13} tintColorClassName="accent-icon-muted" />
              <AppText
                textRole="caption"
                className="text-[12px] font-t3-medium tracking-wide"
                style={{ color: depthTokens.sectionTitleColor }}
              >
                {activeDelegatedTasks.length > 0 ? "历史交办任务" : "交办任务"}
              </AppText>
              {delegatedDotColor ? (
                <View
                  className="h-1.5 w-1.5 rounded-full"
                  style={{ backgroundColor: delegatedDotColor }}
                />
              ) : null}
            </View>
            <View className="flex-row items-center gap-1.5">
              <AppText
                textRole="micro"
                className="tabular-nums text-[12px] font-t3-medium"
                style={{ color: depthTokens.sectionTitleColor }}
              >
                {idleDelegatedTasks.length}
              </AppText>
              <SymbolView
                name={showDelegatedList ? "chevron.down" : "chevron.right"}
                size={11}
                tintColorClassName="accent-chevron"
              />
            </View>
          </Pressable>

          {showDelegatedList ? (
            <View className="mt-0.5 overflow-hidden" style={groupCardStyle}>
              {idleDelegatedTasks.map((task, index) => {
                const statusMeta = getDelegatedStatusMeta(task.status, depthTokens);
                return (
                  <View key={task.key}>
                    {index > 0 ? (
                      <View
                        className="ml-[34px] h-px"
                        style={{ backgroundColor: depthTokens.insetDividerColor }}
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
                      className="flex-row items-center gap-3 px-3.5 py-2.5 active:opacity-75"
                    >
                      <View
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: statusMeta.dotColor }}
                      />
                      <View className="min-w-0 flex-1 gap-0.5">
                        <AppText
                          textRole="footnote"
                          numberOfLines={1}
                          className="font-t3-medium text-foreground"
                        >
                          {task.thread.title}
                        </AppText>
                        <AppText
                          textRole="micro"
                          numberOfLines={1}
                          className="text-foreground-muted"
                        >
                          {task.assistant.title} · {statusMeta.label}
                        </AppText>
                      </View>
                      {task.unread ? (
                        <View
                          accessibilityLabel="未读交办更新"
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: depthTokens.statusAccentColor }}
                        />
                      ) : null}
                      <SymbolView
                        name="chevron.right"
                        size={11}
                        tintColorClassName="accent-chevron"
                      />
                    </Pressable>
                  </View>
                );
              })}
            </View>
          ) : null}
        </View>
      ) : null}

      {filtered.presets.length > 0 && !hasQuery ? (
        <View className="mt-4 px-4">
          {filtered.configured.length > 0 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="添加专长助手"
              onPress={() => {
                void Haptics.selectionAsync();
                if (props.onOpenPresets) props.onOpenPresets();
                else setPresetsExpanded((current) => !current);
              }}
              className="mb-1.5 flex-row items-center justify-between px-1 py-1.5 active:opacity-70"
            >
              <View className="flex-row items-center gap-2">
                <SymbolView name="plus" size={13} tintColorClassName="accent-icon-muted" />
                <AppText
                  textRole="caption"
                  className="text-[12px] font-t3-medium tracking-wide"
                  style={{ color: depthTokens.sectionTitleColor }}
                >
                  添加专长助手
                </AppText>
              </View>
              <View className="flex-row items-center gap-1.5">
                <AppText
                  textRole="micro"
                  className="tabular-nums text-[12px] font-t3-medium"
                  style={{ color: depthTokens.sectionTitleColor }}
                >
                  {filtered.presets.length}
                </AppText>
                <SymbolView
                  name={showInlinePresets ? "chevron.down" : "chevron.right"}
                  size={11}
                  tintColorClassName="accent-chevron"
                />
              </View>
            </Pressable>
          ) : (
            <View className="mb-2 flex-row items-center justify-between px-1">
              <AppText
                textRole="caption"
                className="text-[12px] font-t3-medium tracking-wide"
                style={{ color: depthTokens.sectionTitleColor }}
              >
                添加专长助手开始对话
              </AppText>
              <AppText
                textRole="micro"
                className="tabular-nums text-[12px] font-t3-medium"
                style={{ color: depthTokens.sectionTitleColor }}
              >
                {filtered.presets.length}
              </AppText>
            </View>
          )}

          {showInlinePresets ? (
            <View className="mt-0.5 overflow-hidden" style={groupCardStyle}>
              {filtered.presets.map((card, index) => {
                const isCreating = props.creatingPreset === card.preset;
                return (
                  <View key={card.key}>
                    {index > 0 ? (
                      <View
                        className="ml-[64px] h-px"
                        style={{ backgroundColor: depthTokens.insetDividerColor }}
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
                      className={cn(
                        "flex-row items-center gap-3 px-3.5 py-3 active:opacity-75",
                        props.creatingPreset != null && !isCreating && "opacity-55",
                      )}
                    >
                      <AssistantAvatarBadge
                        preset={card.preset}
                        appearance={resolvedAppearance}
                        boxSize={38}
                        avatarSize={26}
                        borderRadius={11}
                      />
                      <View className="min-w-0 flex-1 gap-0.5">
                        <AppText
                          textRole="body"
                          numberOfLines={1}
                          className="font-t3-semibold text-[15px] text-foreground"
                        >
                          {card.name}
                        </AppText>
                        <AppText
                          textRole="caption"
                          numberOfLines={1}
                          className="text-[13px] leading-[18px] text-foreground-muted"
                        >
                          {card.role}
                        </AppText>
                      </View>
                      <View
                        className="h-7 w-7 shrink-0 items-center justify-center rounded-full"
                        style={{ backgroundColor: depthTokens.statusAccentBg }}
                      >
                        {isCreating ? (
                          <AppActivityIndicator colorClassName="accent-primary" />
                        ) : (
                          <SymbolView name="plus" size={13} tintColorClassName="accent-primary" />
                        )}
                      </View>
                    </Pressable>
                  </View>
                );
              })}
            </View>
          ) : null}
        </View>
      ) : null}

      {!hasAnyResult ? (
        <View className="items-center justify-center gap-1.5 px-6 py-12">
          <SymbolView name="robot" size={24} tintColorClassName="accent-icon-muted" />
          <AppText textRole="footnote" className="font-t3-medium text-foreground">
            {hasQuery ? "没有找到匹配的助手或交办任务" : "暂无助手"}
          </AppText>
          <AppText textRole="caption" className="text-foreground-muted">
            {hasQuery ? "换个关键词试试" : "点右上角「+」即可添置常用专长助手"}
          </AppText>
        </View>
      ) : null}
    </ScrollView>
  );
}
