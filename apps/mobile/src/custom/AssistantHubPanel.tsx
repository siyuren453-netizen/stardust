/* oxlint-disable t3code/no-untranslated-copy -- custom mobile assistant hub panel intentionally renders concise Chinese UI copy */
import type { AssistantPreset, AssistantProfile, EnvironmentId } from "@t3tools/contracts";
import { memo, useId, useMemo, useState, type ReactNode } from "react";
import { Pressable, ScrollView, useColorScheme, View, type ViewStyle } from "react-native";
import Svg, { Defs, G, LinearGradient, Path, Rect, Stop } from "react-native-svg";

import { AppActivityIndicator } from "../components/ui/AppActivityIndicator";
import { SymbolView } from "../components/ui/AppSymbol";
import { AppText, AppTextInput } from "../components/ui/AppText";
import { Chip } from "../components/ui/Chip";
import { ListSection } from "../components/ui/ListSection";
import { cn } from "../lib/cn";
import type { MobileThemeAppearance } from "../lib/mobileTheme";
import {
  ASSISTANT_FILTERS,
  ASSISTANT_FILTER_LABELS,
  buildMobileAssistantCards,
  filterMobileAssistantHub,
  resolveAssistantVisual,
  type AssistantFilter,
  type AssistantMood,
  type DelegatedAssistantTaskItem,
  type MobileAssistantThread,
} from "./assistantProfiles";

export interface AssistantAvatarSvgProps {
  readonly preset?: AssistantPreset | undefined;
  readonly seed?: string | undefined;
  readonly size?: number | undefined;
  readonly mood?: AssistantMood | undefined;
  readonly appearance?: MobileThemeAppearance | undefined;
}

export const AssistantAvatarSvg = memo(function AssistantAvatarSvg({
  preset,
  seed,
  size = 40,
  mood = "idle",
  appearance,
}: AssistantAvatarSvgProps) {
  const systemScheme = useColorScheme() === "dark" ? "dark" : "light";
  const resolvedAppearance = appearance ?? systemScheme;
  const id = useId();
  const visual = useMemo(() => resolveAssistantVisual(preset, seed), [preset, seed]);
  const [fromColor, toColor] =
    resolvedAppearance === "dark" ? visual.palette.dark : visual.palette.light;
  const gradId = `assistant-grad-${id.replace(/[^a-zA-Z0-9_-]/g, "")}`;

  const cy = 20 + visual.shape.eyeShiftY;
  const leftX = 20 - visual.shape.eyeGap;
  const rightX = 20 + visual.shape.eyeGap;
  const eyeW = 4.2;
  const eyeH = visual.shape.eyeHeight;
  const leftH = mood === "waiting" ? eyeH * 1.08 : mood === "working" ? eyeH * 0.86 : eyeH;
  const rightH = mood === "waiting" ? eyeH * 0.78 : mood === "working" ? eyeH * 0.86 : eyeH;
  const rightOffsetY = mood === "waiting" ? -0.8 : 0;

  const dotColor =
    mood === "working"
      ? "#3B82F6"
      : mood === "waiting"
        ? "#F59E0B"
        : mood === "error"
          ? "#EF4444"
          : null;

  return (
    <View style={{ width: size, height: size }} className="relative items-center justify-center">
      <Svg width={size} height={size} viewBox="0 0 40 40" accessibilityElementsHidden>
        <Defs>
          <LinearGradient id={gradId} x1="12%" y1="8%" x2="88%" y2="94%">
            <Stop offset="0%" stopColor={fromColor} />
            <Stop offset="100%" stopColor={toColor} />
          </LinearGradient>
        </Defs>
        <G rotation={visual.shape.tiltDeg} origin="20, 20">
          <Path
            d={visual.shape.path}
            fill={`url(#${gradId})`}
            stroke="#FFFFFF"
            strokeOpacity={0.25}
            strokeWidth={0.9}
          />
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
          className="absolute -right-0.5 -bottom-0.5 h-3 w-3 rounded-full border-2 border-card"
        />
      ) : null}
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
  /** 当前环境下的会话列表（兼容 EnvironmentThreadShell）；不传则直接展示 7 个内置专长助手预设 */
  readonly threads?: ReadonlyArray<T> | undefined;
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly selectedThreadId?: string | null | undefined;
  /** 本地已读时间映射（key 为 `${environmentId}:${threadId}`） */
  readonly localVisitsByKey?: Readonly<Record<string, string>> | undefined;
  /** 当前外观主题（浅色/深色） */
  readonly appearance?: MobileThemeAppearance | undefined;
  /** 是否展示搜索框，默认 true */
  readonly showSearch?: boolean | undefined;
  /** 是否展示筛选标签（全部 / 专长助手 / 交办任务），默认 true */
  readonly showFilters?: boolean | undefined;
  /** 是否展示未安装的预设助手卡片，默认 true */
  readonly showPresets?: boolean | undefined;
  /** 正在创建中的预设标识（展示加载态） */
  readonly creatingPreset?: AssistantPreset | null | undefined;
  /** 点击已配置助手卡片，打开对应助手会话 */
  readonly onOpenAssistant?: ((payload: OpenAssistantPayload<T>) => void) | undefined;
  /** 点击未配置预设助手卡片，新建对应专长助手会话 */
  readonly onCreateAssistant?: ((payload: CreateAssistantPayload) => void) | undefined;
  /** 点击交办任务行，打开对应子会话 */
  readonly onOpenDelegatedTask?: ((payload: OpenDelegatedTaskPayload<T>) => void) | undefined;
  /** 可选顶部插槽（例如常驻管家高亮主卡），随列表自然滚动 */
  readonly header?: ReactNode | undefined;
  /** 隐藏列表中的常驻管家项（当顶部已用独立主卡展示时避免重复） */
  readonly excludeButler?: boolean | undefined;
  /** 可选雨窗等主题下的半透明卡片样式 */
  readonly cardStyle?: ViewStyle | undefined;
  /** 可选搜索框表面样式 */
  readonly inputStyle?: ViewStyle | undefined;
  /** 列表底部额外留白（适配底部导航栏与安全区） */
  readonly bottomPadding?: number | undefined;
}

const DELEGATED_STATUS_META: Readonly<
  Record<
    DelegatedAssistantTaskItem["status"],
    { readonly label: string; readonly badgeClassName: string; readonly textClassName: string }
  >
> = {
  running: {
    label: "运行中",
    badgeClassName: "bg-subtle",
    textClassName: "text-primary-text",
  },
  waiting: {
    label: "待确认",
    badgeClassName: "bg-warning",
    textClassName: "text-warning-foreground",
  },
  error: {
    label: "报错",
    badgeClassName: "bg-danger",
    textClassName: "text-danger-foreground",
  },
  done: {
    label: "已完成",
    badgeClassName: "bg-subtle",
    textClassName: "text-foreground-muted",
  },
};

function AssistantStatusPills(props: {
  readonly runningCount: number;
  readonly waitingCount: number;
  readonly errorCount: number;
  readonly unreadCount: number;
}) {
  const hasAny =
    props.waitingCount > 0 ||
    props.errorCount > 0 ||
    props.runningCount > 0 ||
    props.unreadCount > 0;
  if (!hasAny) return null;
  return (
    <View className="flex-row flex-wrap items-center gap-1.5 pt-0.5">
      {props.waitingCount > 0 ? (
        <View className="rounded-full bg-warning px-2 py-0.5">
          <AppText textRole="micro" className="font-t3-medium text-warning-foreground">
            {props.waitingCount > 1 ? `待确认 ${props.waitingCount}` : "待确认"}
          </AppText>
        </View>
      ) : null}
      {props.errorCount > 0 ? (
        <View className="rounded-full bg-danger px-2 py-0.5">
          <AppText textRole="micro" className="font-t3-medium text-danger-foreground">
            {props.errorCount > 1 ? `报错 ${props.errorCount}` : "报错"}
          </AppText>
        </View>
      ) : null}
      {props.runningCount > 0 ? (
        <View
          className="flex-row items-center gap-1 rounded-full px-2 py-0.5"
          style={{ backgroundColor: "rgba(16, 185, 129, 0.16)" }}
        >
          <View className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: "#10B981" }} />
          <AppText textRole="micro" className="font-t3-medium" style={{ color: "#10B981" }}>
            {props.runningCount > 1 ? `运行中 ${props.runningCount}` : "运行中"}
          </AppText>
        </View>
      ) : null}
      {props.unreadCount > 0 ? (
        <View className="rounded-full bg-subtle-strong px-2 py-0.5">
          <AppText textRole="micro" className="font-t3-medium text-primary-text">
            {props.unreadCount > 99 ? "99+ 条未读" : `${props.unreadCount} 条未读`}
          </AppText>
        </View>
      ) : null}
    </View>
  );
}

function AssistantHubSection(props: {
  readonly title: string;
  readonly titleIcon: ReactNode;
  readonly footer?: string | undefined;
  readonly cardStyle?: ViewStyle | undefined;
  readonly children: ReactNode;
}) {
  if (!props.cardStyle) {
    return (
      <ListSection title={props.title} titleIcon={props.titleIcon} footer={props.footer}>
        {props.children}
      </ListSection>
    );
  }
  return (
    <View className="gap-2">
      <View className="flex-row items-center gap-2 px-1">
        {props.titleIcon}
        <AppText textRole="footnote" className="font-t3-medium text-foreground-muted">
          {props.title}
        </AppText>
      </View>
      <View className="overflow-hidden rounded-2xl border" style={props.cardStyle}>
        {props.children}
      </View>
      {props.footer ? (
        <AppText textRole="footnote" className="px-2 text-foreground-muted">
          {props.footer}
        </AppText>
      ) : null}
    </View>
  );
}

export function AssistantHubPanel<T extends MobileAssistantThread = MobileAssistantThread>(
  props: AssistantHubPanelProps<T>,
) {
  const [filter, setFilter] = useState<AssistantFilter>("all");
  const [query, setQuery] = useState("");

  const hubData = useMemo(
    () =>
      buildMobileAssistantCards({
        threads: props.threads ?? [],
        environmentId: props.environmentId ?? null,
        localVisitsByKey: props.localVisitsByKey,
        includeUninstalledPresets: props.showPresets ?? true,
      }),
    [props.environmentId, props.localVisitsByKey, props.showPresets, props.threads],
  );

  const filtered = useMemo(() => {
    const raw = filterMobileAssistantHub({
      configured: hubData.configured,
      presets: hubData.presets,
      tasks: hubData.tasks,
      filter,
      query,
    });
    if (props.excludeButler !== true || query.trim().length > 0) {
      return raw;
    }
    return {
      ...raw,
      configured: raw.configured.filter((card) => !card.isButler),
      presets: raw.presets.filter((card) => !card.isButler),
    };
  }, [filter, hubData.configured, hubData.presets, hubData.tasks, props.excludeButler, query]);

  const showSearch = props.showSearch ?? true;
  const showFilters = props.showFilters ?? true;
  const hasAnyResult =
    filtered.configured.length > 0 || filtered.presets.length > 0 || filtered.tasks.length > 0;
  const useCustomSurface = props.cardStyle !== undefined;

  return (
    <ScrollView
      className="flex-1"
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
      contentContainerClassName="gap-4 px-4 pt-3"
      contentContainerStyle={{ paddingBottom: props.bottomPadding ?? 32 }}
    >
      {props.header}

      {showSearch ? (
        <View
          className={cn(
            "flex-row items-center gap-2 rounded-2xl border px-3",
            !props.inputStyle && "border-input-border bg-input",
          )}
          style={props.inputStyle}
        >
          <SymbolView name="magnifyingglass" size={16} tintColorClassName="accent-icon-muted" />
          <AppTextInput
            accessibilityLabel="搜索专长助手或交办任务"
            value={query}
            onChangeText={setQuery}
            placeholder="搜索助手、职责或交办任务"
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
      ) : null}

      {showFilters ? (
        <View className="flex-row items-center gap-2">
          {ASSISTANT_FILTERS.map((item) => {
            const label =
              item === "delegated" && hubData.tasks.length > 0
                ? `${ASSISTANT_FILTER_LABELS[item]} · ${hubData.tasks.length}`
                : ASSISTANT_FILTER_LABELS[item];
            return (
              <Chip
                key={item}
                label={label}
                selected={filter === item}
                onPress={() => setFilter(item)}
              />
            );
          })}
        </View>
      ) : null}

      {filtered.configured.length > 0 ? (
        <AssistantHubSection
          title="我的专长助手"
          titleIcon={<SymbolView name="robot" size={14} tintColorClassName="accent-icon-muted" />}
          cardStyle={props.cardStyle}
        >
          {filtered.configured.map((card, index) => {
            const isSelected = card.thread.id === props.selectedThreadId;
            const latestConversationId = card.history[0]?.id ?? card.thread.id;
            return (
              <Pressable
                key={card.key}
                accessibilityRole="button"
                accessibilityLabel={`打开助手 ${card.name}`}
                onPress={() =>
                  props.onOpenAssistant?.({
                    threadId: card.thread.id,
                    environmentId: card.thread.environmentId,
                    assistant: card.thread,
                    latestConversationId,
                  })
                }
                className={cn(
                  "flex-row items-center gap-3 px-4 py-3.5 active:opacity-75",
                  index > 0 && "border-t border-border-subtle",
                  isSelected && "bg-subtle",
                )}
              >
                <AssistantAvatarSvg
                  preset={card.preset}
                  seed={card.thread.id}
                  mood={card.mood}
                  appearance={props.appearance}
                  size={42}
                />

                <View className="min-w-0 flex-1 gap-0.5">
                  <View className="flex-row items-center gap-2">
                    <AppText
                      textRole="body"
                      numberOfLines={1}
                      className="shrink font-t3-medium text-foreground"
                    >
                      {card.name}
                    </AppText>
                    {card.isButler ? (
                      <View className="rounded-full bg-subtle-strong px-2 py-0.5">
                        <AppText textRole="micro" className="font-t3-medium text-primary-text">
                          常驻
                        </AppText>
                      </View>
                    ) : null}
                  </View>

                  <AssistantStatusPills
                    runningCount={card.runningCount}
                    waitingCount={card.waitingCount}
                    errorCount={card.errorCount}
                    unreadCount={card.unreadCount}
                  />

                  {card.subtitle.length > 0 ? (
                    <AppText textRole="caption" numberOfLines={2} className="text-foreground-muted">
                      {card.subtitle}
                    </AppText>
                  ) : null}

                  {card.modelLabel || card.conversationCount > 1 || card.delegatedCount > 0 ? (
                    <AppText
                      textRole="micro"
                      numberOfLines={1}
                      className="text-foreground-tertiary"
                    >
                      {[
                        card.modelLabel ?? null,
                        card.conversationCount > 1 ? `${card.conversationCount} 条对话` : null,
                        card.delegatedCount > 0 ? `${card.delegatedCount} 项交办` : null,
                      ]
                        .filter((part): part is string => part !== null)
                        .join(" · ")}
                    </AppText>
                  ) : null}
                </View>

                <SymbolView name="chevron.right" size={14} tintColorClassName="accent-chevron" />
              </Pressable>
            );
          })}
        </AssistantHubSection>
      ) : null}

      {filtered.presets.length > 0 ? (
        <AssistantHubSection
          title={filtered.configured.length > 0 ? "快速新建专长助手" : "选择专长助手开始对话"}
          titleIcon={<SymbolView name="plus" size={14} tintColorClassName="accent-icon-muted" />}
          footer="点击任意专长助手卡片即可快速创建并进入专属会话。"
          cardStyle={props.cardStyle}
        >
          {filtered.presets.map((card, index) => {
            const isCreating = props.creatingPreset === card.preset;
            return (
              <Pressable
                key={card.key}
                accessibilityRole="button"
                accessibilityLabel={`新建并打开${card.name}`}
                disabled={props.creatingPreset != null}
                onPress={() =>
                  props.onCreateAssistant?.({
                    preset: card.preset,
                    name: card.name,
                    profile: card.profile,
                  })
                }
                className={cn(
                  "flex-row items-center gap-3 px-4 py-3.5 active:opacity-75",
                  index > 0 && "border-t border-border-subtle",
                  props.creatingPreset != null && !isCreating && "opacity-55",
                )}
              >
                <AssistantAvatarSvg preset={card.preset} appearance={props.appearance} size={38} />

                <View className="min-w-0 flex-1 gap-0.5">
                  <View className="flex-row items-center gap-1.5">
                    <AppText
                      textRole="footnote"
                      numberOfLines={1}
                      className="font-t3-medium text-foreground"
                    >
                      {card.name}
                    </AppText>
                    {card.isButler ? (
                      <View className="rounded-full bg-subtle-strong px-2 py-0.5">
                        <AppText textRole="micro" className="font-t3-medium text-primary-text">
                          总控
                        </AppText>
                      </View>
                    ) : null}
                  </View>
                  <AppText textRole="caption" numberOfLines={2} className="text-foreground-muted">
                    {card.role}
                  </AppText>
                </View>

                {isCreating ? (
                  <AppActivityIndicator colorClassName="accent-primary" />
                ) : (
                  <View className="h-7 w-7 items-center justify-center rounded-full bg-subtle">
                    <SymbolView name="plus" size={14} tintColorClassName="accent-primary" />
                  </View>
                )}
              </Pressable>
            );
          })}
        </AssistantHubSection>
      ) : null}

      {filtered.tasks.length > 0 ? (
        <AssistantHubSection
          title="交办任务"
          titleIcon={
            <SymbolView name="list.number" size={14} tintColorClassName="accent-icon-muted" />
          }
          cardStyle={props.cardStyle}
        >
          {filtered.tasks.map((task, index) => {
            const badge = DELEGATED_STATUS_META[task.status];
            return (
              <Pressable
                key={task.key}
                accessibilityRole="button"
                accessibilityLabel={`打开交办任务 ${task.thread.title}`}
                onPress={() =>
                  props.onOpenDelegatedTask?.({
                    threadId: task.thread.id,
                    environmentId: task.thread.environmentId,
                    thread: task.thread,
                    assistant: task.assistant,
                  })
                }
                className={cn(
                  "flex-row items-center gap-3 px-4 py-3 active:opacity-75",
                  index > 0 && "border-t border-border-subtle",
                )}
              >
                <View className="min-w-0 flex-1 gap-0.5">
                  <View className="flex-row items-center gap-1.5">
                    <AppText
                      textRole="footnote"
                      numberOfLines={1}
                      className="shrink font-t3-medium text-foreground"
                    >
                      {task.thread.title}
                    </AppText>
                    {task.unread ? (
                      <View
                        accessibilityLabel="未读交办更新"
                        className="h-2 w-2 rounded-full bg-primary"
                      />
                    ) : null}
                  </View>
                  <AppText textRole="micro" numberOfLines={1} className="text-foreground-muted">
                    来自 {task.assistant.title}
                  </AppText>
                </View>
                <View className={cn("rounded-full px-2.5 py-1", badge.badgeClassName)}>
                  <AppText textRole="micro" className={cn("font-t3-medium", badge.textClassName)}>
                    {badge.label}
                  </AppText>
                </View>
              </Pressable>
            );
          })}
        </AssistantHubSection>
      ) : null}

      {!hasAnyResult ? (
        <View
          className={cn(
            "items-center justify-center gap-1.5 rounded-2xl border px-4 py-8",
            !useCustomSurface && "border-border-subtle bg-grouped-card",
          )}
          style={props.cardStyle}
        >
          <SymbolView name="robot" size={24} tintColorClassName="accent-icon-muted" />
          <AppText textRole="footnote" className="font-t3-medium text-foreground">
            {query.trim().length > 0 ? "没有找到匹配的助手或交办任务" : "暂无可展示的助手或任务"}
          </AppText>
          <AppText textRole="caption" className="text-foreground-muted">
            {query.trim().length > 0
              ? "换个关键词试试，或清空筛选条件。"
              : "切换到「全部」可查看内置专长助手预设。"}
          </AppText>
        </View>
      ) : null}
    </ScrollView>
  );
}
