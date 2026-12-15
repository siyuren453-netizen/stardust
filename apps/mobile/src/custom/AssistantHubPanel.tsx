import type { BotHomeSummary } from "@t3tools/shared/custom/orca-bot-types";
import type { BotHomeClient } from "./botHomeClient";
import { msg, useGT, useMessages } from "gt-react-native";
import type { AssistantPreset, AssistantProfile, EnvironmentId } from "@t3tools/contracts";
import { useState, type ReactNode } from "react";
import {
  Platform,
  Pressable,
  StyleSheet,
  useColorScheme,
  View,
  type PressableProps,
  type ViewStyle,
} from "react-native";

import { ProviderIcon } from "../components/ProviderIcon";
import { SymbolView } from "../components/ui/AppSymbol";
import { AppText, AppTextInput } from "../components/ui/AppText";
import { ListSection } from "../components/ui/ListSection";
import { Menu } from "../components/ui/Menu";
import type { MenuProps } from "../components/ui/Menu.types";
import { NeutralStatusMark } from "../components/ui/NeutralStatusMark";
import { NativeScrollView } from "../native/NativeScrollViewMarker";
import { GLIMMER_TABULAR_NUM_STYLE, type GlimmerDepthTokens } from "../lib/glimmerDepthSurface";
import { useGlimmerDepthTokens } from "../lib/useGlimmerDepthTokens";
import type { MobileThemeAppearance } from "../lib/mobileTheme";
import {
  AssistantAvatarBadge,
  AssistantAvatarSvg,
  getAssistantAvatarTrayColor,
  MobileBotAvatar,
  resolveGlimmerAvatarVisual,
  SPECIALIST_AVATAR_SLOTS,
  type AssistantAvatarBadgeProps,
  type AssistantAvatarSvgProps,
  type GlimmerAvatarColorKey,
  type GlimmerAvatarVisual,
} from "./AssistantAvatar";
import {
  AssistantHubDelegatedSection,
  formatDelegatedTaskPreview,
  type OpenDelegatedTaskPayload,
} from "./AssistantHubDelegatedSection";
import {
  buildMobileAssistantCards,
  filterMobileAssistantHub,
  formatAssistantListTime,
  type AssistantHubCardItem,
  type AssistantMood,
  type MobileAssistantThread,
} from "./assistantProfiles";

export {
  AssistantAvatarBadge,
  AssistantAvatarSvg,
  formatAssistantListTime,
  formatDelegatedTaskPreview,
  getAssistantAvatarTrayColor,
  MobileBotAvatar,
  resolveGlimmerAvatarVisual,
  SPECIALIST_AVATAR_SLOTS,
  type AssistantAvatarBadgeProps,
  type AssistantAvatarSvgProps,
  type GlimmerAvatarColorKey,
  type GlimmerAvatarVisual,
  type OpenDelegatedTaskPayload,
};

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
  readonly showMachineLabels?: boolean | undefined;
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
  readonly getAssistantMenu?:
    | ((payload: OpenAssistantPayload<T>, history: readonly T[]) => AssistantCardMenu)
    | undefined;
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

const ASSISTANT_STATUS_WORKING = msg("Working", { $context: "assistant list compact status" });
const ASSISTANT_STATUS_WAITING = msg("Waiting", { $context: "assistant list compact status" });
const ASSISTANT_STATUS_UNREAD = msg("New message", { $context: "assistant list compact status" });

function renderAssistantInlineStatus(input: {
  readonly mood: AssistantMood;
  readonly appearance: MobileThemeAppearance;
  readonly tokens: GlimmerDepthTokens;
  readonly resolve: ReturnType<typeof useMessages>;
}) {
  const { mood, appearance, tokens, resolve } = input;
  const waiting = mood === "waiting" || mood === "error";
  if (!waiting && mood !== "working" && mood !== "unread") return null;
  return (
    <View className="max-w-[48%] flex-row items-center gap-1">
      {mood === "unread" ? (
        <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: tokens.accent }} />
      ) : (
        <NeutralStatusMark
          kind={waiting ? "approval" : "running"}
          appearance={appearance}
          size={12}
        />
      )}
      <AppText
        className="shrink font-t3-medium text-2xs"
        style={{ color: mood === "unread" ? tokens.accentText : waiting ? tokens.t1 : tokens.t2 }}
      >
        {resolve(
          mood === "unread"
            ? ASSISTANT_STATUS_UNREAD
            : waiting
              ? ASSISTANT_STATUS_WAITING
              : ASSISTANT_STATUS_WORKING,
        )}
      </AppText>
    </View>
  );
}

function resolveButlerDelegatedSummary(input: {
  readonly runningCount: number;
  readonly waitingCount: number;
  readonly delegatedCount: number;
  readonly resolve: ReturnType<typeof useMessages>;
}): string {
  const parts: string[] = [];
  if (input.runningCount > 0) {
    parts.push(
      input.resolve(
        msg("{count} running", {
          count: input.runningCount,
          $context: "butler delegated summary",
        }),
      ),
    );
  }
  if (input.waitingCount > 0) {
    parts.push(
      input.resolve(
        msg("{count} waiting", {
          count: input.waitingCount,
          $context: "butler delegated summary",
        }),
      ),
    );
  }
  if (parts.length > 0) return parts.join(" · ");
  return input.resolve(
    msg("{count} delegated", {
      count: input.delegatedCount,
      $context: "butler delegated summary",
    }),
  );
}

type AssistantCardMenu = Pick<MenuProps, "actions" | "onPressAction">;

function AssistantCardTrigger({
  menu,
  onLongPress,
  ...props
}: PressableProps & { readonly menu?: AssistantCardMenu | undefined }) {
  if (!menu) return <Pressable {...props} onLongPress={onLongPress} />;
  return (
    <Menu {...menu} shouldOpenOnLongPress>
      <Pressable {...props} />
    </Menu>
  );
}

function ButlerTaskSummary<T extends MobileAssistantThread>({
  card,
}: {
  readonly card: Extract<AssistantHubCardItem<T>, { kind: "existing" }>;
}) {
  const m = useMessages();
  const providers = new Set<string>();
  for (const task of card.delegatedTasks) {
    const provider = task.thread.modelSelection?.provider;
    if (provider) providers.add(provider);
    if (providers.size === 3) break;
  }
  return (
    <View className="flex-row items-center gap-1.5">
      {Array.from(providers, (provider) => (
        <ProviderIcon key={provider} provider={provider} size={14} />
      ))}
      <AppText className="shrink text-2xs text-foreground-secondary">
        {resolveButlerDelegatedSummary({
          runningCount: card.runningCount,
          waitingCount: card.waitingCount,
          delegatedCount: card.delegatedCount,
          resolve: m,
        })}
      </AppText>
    </View>
  );
}

export function AssistantHubPanel<T extends MobileAssistantThread = MobileAssistantThread>(
  props: AssistantHubPanelProps<T>,
) {
  const gt = useGT();
  const m = useMessages();
  const colorScheme = useColorScheme();
  const resolvedAppearance: MobileThemeAppearance =
    props.appearance ?? (colorScheme === "light" ? "light" : "dark");
  const tokens = useGlimmerDepthTokens(resolvedAppearance);
  const [filter, setFilter] = useState<"all" | "specialists" | "delegated">("all");
  const [query, setQuery] = useState("");
  const [clock] = useState(() => Date.now());
  const now = props.nowMs ?? clock;
  const activeQuery = props.query ?? query;
  const trimmedQuery = activeQuery.trim();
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
    query: activeQuery,
  });

  const getAssistantMenu = Platform.OS === "ios" ? props.getAssistantMenu : undefined;
  const cards = [...filtered.configured, ...filtered.presets];
  const butlers =
    props.excludeButler || props.showTasksOnly || filter !== "all"
      ? []
      : cards.filter((card) => card.isButler);
  const specialists =
    props.showTasksOnly || filter === "delegated" ? [] : cards.filter((card) => !card.isButler);
  const visibleTasks = filtered.tasks;
  const showDelegatedSection =
    trimmedQuery.length > 0
      ? visibleTasks.length > 0
      : props.showTasksOnly || filter === "delegated";

  const filterChips = [
    { id: "all" as const, label: gt("All"), count: null },
    { id: "specialists" as const, label: gt("Specialists"), count: null },
    { id: "delegated" as const, label: gt("Delegated tasks"), count: visibleTasks.length },
  ];

  const renderRow = (card: AssistantHubCardItem<T>, index: number) => {
    const existing = card.kind === "existing" ? card : null;
    const payload = existing && {
      assistant: existing.thread,
      threadId: existing.thread.id,
      environmentId: existing.thread.environmentId,
      latestConversationId: existing.history[0]?.id ?? existing.thread.id,
    };
    const host =
      existing && props.showMachineLabels
        ? (props.environmentLabelById?.get(existing.thread.environmentId) ??
          existing.thread.environmentId)
        : null;
    const time = existing && formatAssistantListTime(existing.latestActivityAt, now);
    const status = renderAssistantInlineStatus({
      mood: card.mood,
      appearance: resolvedAppearance,
      tokens,
      resolve: m,
    });
    const showSummary =
      existing?.isButler &&
      (existing.delegatedCount > 0 || existing.runningCount > 0 || existing.waitingCount > 0);
    const creating = card.kind === "preset" && props.creatingPreset === card.preset;
    return (
      <AssistantCardTrigger
        key={card.key}
        testID={card.isButler ? "assistant-butler-card" : undefined}
        accessibilityRole="button"
        accessibilityLabel={host ? `${card.name} · ${host}` : card.name}
        accessibilityHint={
          existing
            ? existing.isButler && !showSummary
              ? gt("No active delegated tasks")
              : undefined
            : card.isButler
              ? gt("Enable the butler")
              : gt("Tap to enable")
        }
        menu={payload && existing ? getAssistantMenu?.(payload, existing.history) : undefined}
        disabled={!existing && props.creatingPreset != null}
        onPress={() => {
          if (payload) props.onOpenAssistant?.(payload);
          else if (card.kind === "preset")
            props.onCreateAssistant?.({
              preset: card.preset,
              name: card.name,
              profile: card.profile,
            });
        }}
        onLongPress={payload ? () => props.onLongPressAssistant?.(payload) : undefined}
        style={({ pressed }) => ({
          paddingHorizontal: 14,
          minHeight: 64,
          paddingVertical: 10,
          flexDirection: "row",
          alignItems: "center",
          gap: 12,
          opacity: pressed ? 0.68 : 1,
        })}
      >
        {index > 0 ? (
          <View
            pointerEvents="none"
            style={{
              position: "absolute",
              top: 0,
              start: 64,
              end: 0,
              height: StyleSheet.hairlineWidth,
              backgroundColor: tokens.line,
            }}
          />
        ) : null}
        <AssistantAvatarSvg
          preset={card.preset}
          bot={
            existing ? props.bots?.find((bot) => bot.threadId === existing.thread.id) : undefined
          }
          botClient={props.botClient}
          appearance={resolvedAppearance}
          eyeColor={tokens.avatarEye}
          slotIndex={card.isButler ? undefined : index}
          size={38}
          mood={card.mood}
          hideStatusDot
        />
        <View className="min-w-0 flex-1 gap-0.5">
          <View className="flex-row items-center gap-2">
            <AppText
              numberOfLines={2}
              className="min-w-0 flex-1 font-t3-semibold text-base text-foreground"
            >
              {card.name}
            </AppText>
            {status}
            {!status && !host && time ? (
              <AppText
                className="max-w-[40%] text-2xs text-foreground-muted"
                style={GLIMMER_TABULAR_NUM_STYLE}
              >
                {time}
              </AppText>
            ) : null}
          </View>
          {card.subtitle || card.role ? (
            <AppText numberOfLines={1} className="text-sm text-foreground-secondary">
              {card.subtitle || card.role}
            </AppText>
          ) : null}
          {host || (status && time) ? (
            <View className="flex-row items-center gap-2">
              {host ? (
                <AppText
                  numberOfLines={1}
                  ellipsizeMode="middle"
                  className="min-w-0 flex-1 text-2xs text-foreground-muted"
                >
                  {host}
                </AppText>
              ) : null}
              {time ? (
                <AppText
                  className="max-w-[48%] text-2xs text-foreground-muted"
                  style={GLIMMER_TABULAR_NUM_STYLE}
                >
                  {time}
                </AppText>
              ) : null}
            </View>
          ) : null}
          {existing && showSummary ? <ButlerTaskSummary card={existing} /> : null}
        </View>
        {!existing ? (
          creating ? (
            <AppText className="max-w-[32%] text-2xs text-foreground-muted">
              {gt("Creating…")}
            </AppText>
          ) : (
            <SymbolView name="plus" size={18} tintColor={tokens.t2} />
          )
        ) : null}
      </AssistantCardTrigger>
    );
  };

  return (
    <NativeScrollView
      className={props.isRainyWindow ? "flex-1 bg-transparent" : "flex-1 bg-screen"}
      keyboardShouldPersistTaps="handled"
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ paddingBottom: props.bottomPadding ?? 32 }}
    >
      {props.titleHeader}
      {props.showSearch ? (
        <View className="px-4 pb-2 pt-1">
          <View
            style={{
              minHeight: 44,
              borderRadius: 12,
              backgroundColor: tokens.surfaceSubtle,
              paddingHorizontal: 12,
              flexDirection: "row",
              alignItems: "center",
              gap: 8,
            }}
          >
            <SymbolView name="magnifyingglass" size={15} tintColor={tokens.t3} />
            <AppTextInput
              accessibilityLabel={gt("Search")}
              className="min-h-11 border-0 bg-transparent px-0"
              value={activeQuery}
              onChangeText={props.onQueryChange ?? setQuery}
              placeholder={gt("Search assistants or delegated tasks")}
              style={{
                flex: 1,
                fontSize: 16,
                color: tokens.t1,
                paddingVertical: 0,
              }}
            />
          </View>
        </View>
      ) : null}

      {!props.showTasksOnly ? (
        <View
          accessibilityRole="tablist"
          className="mx-4 mb-3 flex-row items-stretch rounded-xl bg-subtle p-1"
        >
          {filterChips.map((chip) => {
            const active = filter === chip.id;
            return (
              <Pressable
                key={chip.id}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                onPress={() => setFilter(chip.id)}
                className="min-h-11 min-w-0 grow shrink flex-row items-center justify-center gap-1 rounded-lg px-1 py-1"
                style={{ backgroundColor: active ? tokens.segOn : "transparent" }}
              >
                <AppText
                  style={{ color: active ? tokens.accentText : tokens.t2 }}
                  className="shrink text-center font-t3-medium text-sm"
                >
                  {chip.label}
                </AppText>
                {chip.count !== null && chip.count > 0 ? (
                  <AppText
                    style={GLIMMER_TABULAR_NUM_STYLE}
                    className="text-2xs text-foreground-muted"
                  >
                    {chip.count}
                  </AppText>
                ) : null}
              </Pressable>
            );
          })}
        </View>
      ) : null}
      <View className="gap-4 px-4">
        {butlers.length > 0 ? (
          <ListSection title={gt("Lead")}>{butlers.map(renderRow)}</ListSection>
        ) : null}
        {specialists.length > 0 ? (
          <ListSection
            title={
              filter === "all"
                ? gt("Specialists · {count}", { count: specialists.length })
                : undefined
            }
          >
            {specialists.map(renderRow)}
          </ListSection>
        ) : null}
        {showDelegatedSection ? (
          <AssistantHubDelegatedSection
            showTitle={filter !== "delegated"}
            tasks={visibleTasks}
            appearance={resolvedAppearance}
            tokens={tokens}
            projectTitleByKey={props.projectTitleByKey}
            environmentLabelById={props.environmentLabelById}
            onOpenDelegatedTask={props.onOpenDelegatedTask}
          />
        ) : null}

        {!butlers.length && !specialists.length && !showDelegatedSection ? (
          <AppText style={{ paddingVertical: 20, fontSize: 14, color: tokens.t3 }}>
            {gt("No results")}
          </AppText>
        ) : null}
      </View>
    </NativeScrollView>
  );
}
