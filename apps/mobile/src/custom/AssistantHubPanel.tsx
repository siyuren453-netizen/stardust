import { emptyBotQuery, makeMobileBotQuery } from "./mobile-bot-query";
import { Image } from "expo-image";
import { parseBotMascot } from "@t3tools/shared/custom/orca-bot-mascots";
import type { BotHomeSummary } from "@t3tools/shared/custom/orca-bot-types";
import { useAtomValue } from "@effect/atom-react";
import type { BotHomeClient } from "./botHomeClient";
import { MOBILE_BOT_MASCOTS } from "./mobileBotMascots";
import { assistantAvatarPreset } from "./assistantProfiles";
import { displayThreadTitle } from "@t3tools/client-runtime/operations";
import { useGT, useMessages } from "gt-react-native";
import type { AssistantPreset, AssistantProfile, EnvironmentId } from "@t3tools/contracts";
import { memo, useMemo, useState, type ReactNode } from "react";
import { Pressable, ScrollView, useColorScheme, View, type ViewStyle } from "react-native";
import Svg, { G, Path, Rect } from "react-native-svg";

import { SymbolView } from "../components/ui/AppSymbol";
import { AppText, AppTextInput } from "../components/ui/AppText";
import { RunningStatusRing } from "../components/ui/RunningStatusRing";
import { NativeScrollView } from "../native/NativeScrollViewMarker";
import { getGlimmerDepthTokens, type GlimmerDepthTokens } from "../lib/glimmerDepthSurface";
import type { MobileThemeAppearance } from "../lib/mobileTheme";
import {
  ASSISTANT_BOT_SHAPES,
  buildMobileAssistantCards,
  filterMobileAssistantHub,
  formatAssistantListTime,
  resolveAssistantVisual,
  type AssistantMood,
  type AssistantPaletteId,
  type AssistantShapeId,
  type AssistantShapeSpec,
  type MobileAssistantThread,
} from "./assistantProfiles";

export { formatAssistantListTime };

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
  readonly avatar?: string | undefined;
  readonly bot?: BotHomeSummary | undefined;
  readonly botClient?: BotHomeClient | null | undefined;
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

export const AssistantAvatarSvg = memo(function AssistantAvatarSvg(props: AssistantAvatarSvgProps) {
  const mascot = parseBotMascot(props.avatar ?? props.bot?.avatar);
  const size = props.size ?? 40;
  if (mascot) {
    return (
      <Image
        source={MOBILE_BOT_MASCOTS[mascot]()}
        style={{ width: size, height: size, borderRadius: size / 2 }}
      />
    );
  }
  if (props.bot?.avatar === "custom" && props.botClient) {
    return <UploadedBotAvatar key={props.bot.id + props.bot.updatedAt} {...props} />;
  }
  return <AssistantAvatarFallback {...props} />;
});

export const MobileBotAvatar = AssistantAvatarSvg;

function UploadedBotAvatar(props: AssistantAvatarSvgProps) {
  const botId = props.bot?.id;
  const revision = props.bot?.updatedAt;
  const client = props.botClient;
  const sourceAtom = useMemo(
    () =>
      botId && revision && client
        ? makeMobileBotQuery(() => client.avatarSource(botId, revision))
        : emptyBotQuery,
    [botId, revision, client],
  );
  const result = useAtomValue(sourceAtom);
  const [failedSource, setFailedSource] = useState<typeof result | null>(null);
  const source = result._tag === "Success" && result !== failedSource ? result.value : null;

  const size = props.size ?? 40;
  return source ? (
    <Image
      source={source}
      cachePolicy="none"
      onError={() => setFailedSource(result)}
      style={{ width: size, height: size, borderRadius: size / 2 }}
    />
  ) : (
    <AssistantAvatarFallback {...props} />
  );
}

const AssistantAvatarFallback = memo(function AssistantAvatarFallback({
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
  /** 可选预计算的助手中心快照，避免与外层容器重复执行 buildMobileAssistantCards */
  readonly precomputedData?: ReturnType<typeof buildMobileAssistantCards<T>> | undefined;
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly selectedThreadId?: string | null | undefined;
  /** 本地已读时间映射（key 为 `${environmentId}:${threadId}`） */
  readonly localVisitsByKey?: Readonly<Record<string, string>> | undefined;
  /** 项目名称映射（key 为 `${environmentId}:${projectId}`），用于在交办任务行展示所属项目 */
  readonly projectTitleByKey?: ReadonlyMap<string, string> | undefined;
  /** 主机名称映射（多主机时在交办任务行展示所属主机） */
  readonly environmentLabelById?: ReadonlyMap<EnvironmentId, string> | undefined;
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
  readonly botTools?: ReactNode | undefined;
  readonly bots?: readonly BotHomeSummary[] | undefined;
  readonly botClient?: BotHomeClient | null | undefined;
  /** 可选顶部插槽（例如常驻管家主区），随列表自然滚动 */
  readonly header?: ReactNode | undefined;
  /** 隐藏列表中的常驻管家项（当顶部已用独立主区展示时避免重复） */
  readonly excludeButler?: boolean | undefined;
  readonly onRooms?: (() => void) | undefined;
  readonly rooms?: readonly { id: string; title: string; preview: string; onPress: () => void }[];
  readonly showTasksOnly?: boolean;
  /** 兼容旧版样式透传参数 */
  readonly cardStyle?: ViewStyle | undefined;
  /** 可选搜索框表面样式 */
  readonly inputStyle?: ViewStyle | undefined;
  /** 列表底部额外留白（适配底部导航栏与安全区） */
  readonly bottomPadding?: number | undefined;
}

function FeedRow(props: {
  name: string;
  preview: string;
  tag?: string;
  time?: string;
  mood: AssistantMood;
  appearance: MobileThemeAppearance;
  avatar: ReactNode;
  onPress: () => void;
  onLongPress?: () => void;
}) {
  const ring =
    props.mood === "waiting"
      ? "border-warning-foreground"
      : props.mood === "error"
        ? "border-danger-foreground"
        : props.mood === "working"
          ? "border-adaptive-emerald-600-400"
          : "border-border";
  return (
    <Pressable
      accessibilityRole="button"
      onPress={props.onPress}
      onLongPress={props.onLongPress}
      className="min-h-[58px] flex-row items-center gap-[13px] px-[18px] py-2 active:bg-subtle"
    >
      <View className={`size-[38px] items-center justify-center rounded-full border-2 ${ring}`}>
        {props.avatar}
      </View>
      <View className="min-w-0 flex-1 gap-0.5">
        <View className="flex-row items-center gap-1.5">
          {props.mood === "working" ? (
            <RunningStatusRing appearance={props.appearance} size={12} strokeWidth={1.7} />
          ) : null}
          <AppText className="shrink font-t3-semibold text-base text-foreground" numberOfLines={1}>
            {props.name}
          </AppText>
          {props.tag ? (
            <AppText className="rounded bg-inline-skill-background px-1.5 text-xs text-primary-text">
              {props.tag}
            </AppText>
          ) : null}
          <View className="flex-1" />
          <AppText className="text-xs text-foreground-muted">{props.time}</AppText>
        </View>
        <AppText
          numberOfLines={1}
          className={
            props.mood === "waiting"
              ? "text-sm text-warning-foreground"
              : props.mood === "error"
                ? "text-sm text-danger-foreground"
                : "text-sm text-foreground-secondary"
          }
        >
          {props.preview}
        </AppText>
      </View>
    </Pressable>
  );
}

export function formatDelegatedTaskPreview(input: {
  readonly statusLabel: string;
  readonly projectTitle?: string | null | undefined;
  readonly environmentLabel?: string | null | undefined;
  readonly replyText?: string | null | undefined;
}): string {
  return [
    input.statusLabel.trim(),
    input.projectTitle?.trim() || "",
    input.environmentLabel?.trim() || "",
    input.replyText?.trim() || "",
  ]
    .filter(Boolean)
    .join(" · ");
}

export function AssistantHubPanel<T extends MobileAssistantThread = MobileAssistantThread>(
  props: AssistantHubPanelProps<T>,
) {
  const gt = useGT();
  const m = useMessages();
  const colorScheme = useColorScheme();
  const resolvedAppearance: MobileThemeAppearance =
    props.appearance ?? (colorScheme === "light" ? "light" : "dark");
  const [filter, setFilter] = useState<"all" | "assistants" | "rooms" | "tasks">("all");
  const [query, setQuery] = useState("");
  const [clock] = useState(() => Date.now());
  const now = props.nowMs ?? clock;
  const data =
    props.precomputedData ??
    buildMobileAssistantCards({
      threads: props.threads ?? [],
      environmentId: props.environmentId ?? null,
      localVisitsByKey: props.localVisitsByKey,
      includeUninstalledPresets: true,
    });
  const filtered = filterMobileAssistantHub({
    ...data,
    filter: "all",
    query: props.query ?? query,
  });
  const assistants = filter === "all" || filter === "assistants" ? filtered.configured : [];
  const tasks = filter === "all" || filter === "tasks" ? filtered.tasks : [];
  const butler =
    filter === "all" || filter === "assistants" ? filtered.presets.find((p) => p.isButler) : null;
  const rooms =
    (filter === "rooms" || filter === "all") && !(props.query ?? query).trim() && props.onRooms;
  const visibleRooms =
    filter === "rooms" || filter === "all"
      ? (props.rooms?.filter((room) =>
          [room.title, room.preview].some((value) =>
            value.toLocaleLowerCase().includes((props.query ?? query).trim().toLocaleLowerCase()),
          ),
        ) ?? [])
      : [];
  return (
    <NativeScrollView
      className={props.isRainyWindow ? "flex-1 bg-transparent" : "flex-1 bg-screen"}
      keyboardShouldPersistTaps="handled"
      contentInsetAdjustmentBehavior="never"
      contentContainerStyle={{ paddingBottom: props.bottomPadding ?? 32 }}
    >
      {props.titleHeader}
      {props.botTools}
      {props.header}
      {props.showSearch ? (
        <AppTextInput
          accessibilityLabel={gt("Search")}
          value={props.query ?? query}
          onChangeText={props.onQueryChange ?? setQuery}
          placeholder={gt("Search assistants or delegated tasks")}
          className="mx-4 mb-2 rounded-xl bg-subtle px-3 py-2 text-foreground"
        />
      ) : null}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        accessibilityRole="tablist"
        className="mb-1.5 grow-0"
        contentContainerClassName="flex-row items-center gap-1.5 px-4 py-0.5"
      >
        {(
          [
            ["all", gt("All")],
            ["assistants", gt("Assistants")],
            ["rooms", gt("Group chats")],
            ["tasks", gt("Delegated tasks")],
          ] as const
        ).map(([id, label]) => (
          <Pressable
            key={id}
            accessibilityRole="tab"
            accessibilityState={{ selected: filter === id }}
            onPress={() => setFilter(id)}
            className={`min-h-[36px] shrink-0 justify-center rounded-full px-3.5 ${filter === id ? "bg-subtle-strong" : ""}`}
          >
            <AppText
              numberOfLines={1}
              className={
                filter === id
                  ? "font-t3-semibold text-sm text-foreground"
                  : "text-sm text-foreground-secondary"
              }
            >
              {label}
            </AppText>
          </Pressable>
        ))}
      </ScrollView>
      {assistants.map((card, index) => {
        const payload = {
          assistant: card.thread,
          threadId: card.thread.id,
          environmentId: card.thread.environmentId,
          latestConversationId: card.history[0]?.id ?? card.thread.id,
        };
        return (
          <FeedRow
            key={card.key}
            name={card.name}
            preview={card.subtitle || card.role}
            time={formatAssistantListTime(card.latestActivityAt, now)}
            mood={card.mood}
            appearance={resolvedAppearance}
            {...(card.isButler ? { tag: gt("Lead") } : {})}
            avatar={
              <AssistantAvatarSvg
                preset={card.preset}
                bot={props.bots?.find((bot) => bot.threadId === card.thread.id)}
                botClient={props.botClient}
                appearance={props.appearance}
                slotIndex={index}
                size={30}
                hideStatusDot
              />
            }
            onPress={() => props.onOpenAssistant?.(payload)}
            onLongPress={() => props.onLongPressAssistant?.(payload)}
          />
        );
      })}
      {butler ? (
        <FeedRow
          name={butler.name}
          preview={gt("Enable the butler")}
          mood="idle"
          appearance={resolvedAppearance}
          tag={gt("Lead")}
          avatar={
            <AssistantAvatarSvg
              preset="butler"
              appearance={props.appearance}
              size={30}
              hideStatusDot
            />
          }
          onPress={() =>
            props.onCreateAssistant?.({
              preset: "butler",
              name: butler.name,
              profile: butler.profile,
            })
          }
        />
      ) : null}
      {visibleRooms.map((room) => (
        <FeedRow
          key={room.id}
          name={room.title}
          preview={room.preview}
          tag={gt("Group chat")}
          mood="idle"
          appearance={resolvedAppearance}
          avatar={<SymbolView name="person.2" size={20} tintColorClassName="accent-icon" />}
          onPress={room.onPress}
        />
      ))}
      {rooms && filter === "rooms" ? (
        <FeedRow
          name={gt("New group chat")}
          preview={gt("Choose members")}
          mood="idle"
          appearance={resolvedAppearance}
          tag={gt("Group chat")}
          avatar={<SymbolView name="person.2" size={20} tintColorClassName="accent-icon" />}
          onPress={rooms}
        />
      ) : null}
      {tasks.map((task) => {
        const taskProjectId =
          "projectId" in task.thread && typeof task.thread.projectId === "string"
            ? task.thread.projectId
            : null;
        const projectTitle = taskProjectId
          ? props.projectTitleByKey?.get(`${task.thread.environmentId}:${taskProjectId}`)
          : undefined;
        const environmentLabel =
          props.environmentLabelById && props.environmentLabelById.size > 1
            ? props.environmentLabelById.get(task.thread.environmentId)
            : undefined;
        const statusLabel =
          task.status === "error"
            ? gt("Error")
            : task.status === "waiting"
              ? gt("Needs your input")
              : task.assistant.title;
        return (
          <FeedRow
            key={task.key}
            name={displayThreadTitle(task.thread.title, m)}
            time={formatAssistantListTime(task.thread.updatedAt, now)}
            mood={
              task.status === "running" ? "working" : task.status === "done" ? "idle" : task.status
            }
            appearance={resolvedAppearance}
            preview={formatDelegatedTaskPreview({
              statusLabel,
              projectTitle,
              environmentLabel,
              replyText: task.thread.assistantReply?.text,
            })}
            avatar={
              <AssistantAvatarSvg
                preset={assistantAvatarPreset(task.assistant.assistantProfile)}
                appearance={props.appearance}
                size={30}
                hideStatusDot
              />
            }
            onPress={() =>
              props.onOpenDelegatedTask?.({
                threadId: task.thread.id,
                environmentId: task.thread.environmentId,
                thread: task.thread,
                assistant: task.assistant,
              })
            }
          />
        );
      })}
      {!assistants.length &&
      !butler &&
      !tasks.length &&
      !visibleRooms.length &&
      !(rooms && filter === "rooms") ? (
        <AppText className="px-4 py-6 text-foreground-muted">{gt("No results")}</AppText>
      ) : null}
    </NativeScrollView>
  );
}
