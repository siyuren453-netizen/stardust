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
const BUTLER_NO_DELEGATED = msg("No active delegated tasks");

function renderAssistantInlineStatus(input: {
  readonly mood: AssistantMood;
  readonly appearance: MobileThemeAppearance;
  readonly tokens: GlimmerDepthTokens;
  readonly resolve: ReturnType<typeof useMessages>;
}) {
  const { mood, appearance, tokens, resolve } = input;
  if (mood === "working") {
    return (
      <View className="flex-row items-center gap-1">
        <NeutralStatusMark kind="running" appearance={appearance} size={12} />
        <AppText style={{ fontSize: 12.5, lineHeight: 16, fontWeight: "500", color: tokens.t2 }}>
          {resolve(ASSISTANT_STATUS_WORKING)}
        </AppText>
      </View>
    );
  }
  if (mood === "waiting" || mood === "error") {
    return (
      <View className="flex-row items-center gap-1">
        <NeutralStatusMark kind="approval" appearance={appearance} size={13} />
        <AppText style={{ fontSize: 12.5, lineHeight: 16, fontWeight: "500", color: tokens.t1 }}>
          {resolve(ASSISTANT_STATUS_WAITING)}
        </AppText>
      </View>
    );
  }
  if (mood === "unread") {
    return (
      <View className="flex-row items-center gap-1">
        <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: tokens.accent }} />
        <AppText
          style={{ fontSize: 12.5, lineHeight: 16, fontWeight: "500", color: tokens.accentText }}
        >
          {resolve(ASSISTANT_STATUS_UNREAD)}
        </AppText>
      </View>
    );
  }
  return null;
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
  if (input.delegatedCount > 0) {
    return input.resolve(
      msg("{count} delegated", {
        count: input.delegatedCount,
        $context: "butler delegated summary",
      }),
    );
  }
  return input.resolve(BUTLER_NO_DELEGATED);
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

function AssistantMachineLabel(props: { label: string; tokens: GlimmerDepthTokens }) {
  return (
    <AppText
      numberOfLines={1}
      style={{
        alignSelf: "flex-start",
        maxWidth: "100%",
        paddingHorizontal: 6,
        borderRadius: 6,
        backgroundColor: props.tokens.surfaceSubtle,
        color: props.tokens.t2,
        fontSize: 12,
        lineHeight: 19,
        fontWeight: "500",
      }}
    >
      {props.label}
    </AppText>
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

  const configuredButlers = filtered.configured.filter((card) => card.isButler);
  const getAssistantMenu = Platform.OS === "ios" ? props.getAssistantMenu : undefined;
  const presetButler = filtered.presets.find((card) => card.isButler);
  const machineLabel = (environmentId: EnvironmentId) =>
    props.showMachineLabels
      ? (props.environmentLabelById?.get(environmentId) ?? environmentId)
      : null;
  const configuredSpecialists = filtered.configured.filter((card) => !card.isButler);
  const presetSpecialists = filtered.presets.filter((card) => !card.isButler);
  const totalSpecialistsCount = configuredSpecialists.length + presetSpecialists.length;
  const totalDelegatedCount = data.tasks.length;
  const visibleTasks = filtered.tasks;

  const showButlerSection =
    !props.excludeButler &&
    !props.showTasksOnly &&
    filter === "all" &&
    (configuredButlers.length > 0 || presetButler !== undefined);
  const showSpecialistsSection = !props.showTasksOnly && filter !== "delegated";
  const showDelegatedSection =
    props.showTasksOnly ||
    filter === "delegated" ||
    (trimmedQuery.length > 0 && visibleTasks.length > 0);

  const filterChips = [
    { id: "all" as const, label: gt("All"), count: null },
    { id: "specialists" as const, label: gt("Specialists"), count: null },
    { id: "delegated" as const, label: gt("Delegated tasks"), count: totalDelegatedCount },
  ];

  const groupStyle: ViewStyle = {
    backgroundColor: tokens.sheet,
    borderRadius: 23,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: tokens.line,
    paddingHorizontal: 16,
    ...tokens.cardShadow,
  };
  const specialistRowStyle: ViewStyle = {
    minHeight: 60,
    paddingVertical: 9,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  };

  const specialistDividerStyle: ViewStyle = {
    position: "absolute",
    top: 0,
    start: 50,
    end: 0,
    height: StyleSheet.hairlineWidth,
    backgroundColor: tokens.line,
  };

  const isEmpty =
    !showButlerSection &&
    (!showSpecialistsSection || totalSpecialistsCount === 0) &&
    (!showDelegatedSection || visibleTasks.length === 0);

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
              height: 44,
              borderRadius: 16,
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
              value={activeQuery}
              onChangeText={props.onQueryChange ?? setQuery}
              placeholder={gt("Search assistants or delegated tasks")}
              style={{
                flex: 1,
                fontSize: 15,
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
          style={{
            marginHorizontal: 16,
            marginBottom: 6,
            alignSelf: "flex-start",
            flexDirection: "row",
            alignItems: "center",
            paddingHorizontal: 3,
          }}
        >
          <View
            pointerEvents="none"
            style={{
              position: "absolute",
              inset: 0,
              marginVertical: 4,
              borderRadius: 20,
              backgroundColor: tokens.seg,
            }}
          />
          {filterChips.map((chip) => {
            const active = filter === chip.id;
            return (
              <Pressable
                key={chip.id}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                onPress={() => setFilter(chip.id)}
                style={{
                  minWidth: 44,
                  minHeight: 44,
                  flexShrink: 1,
                  justifyContent: "center",
                }}
              >
                <View
                  style={{
                    minHeight: 31,
                    marginVertical: 6,
                    paddingHorizontal: 14,
                    borderRadius: 999,
                    backgroundColor: active ? tokens.segOn : "transparent",
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 5,
                    ...(active ? tokens.cardShadow : {}),
                  }}
                >
                  <AppText
                    numberOfLines={1}
                    style={{
                      flexShrink: 1,
                      fontSize: 14,
                      lineHeight: 19,
                      fontWeight: active ? "600" : "500",
                      color: active ? tokens.accentText : tokens.t2,
                    }}
                  >
                    {chip.label}
                  </AppText>
                  {chip.count !== null && chip.count > 0 ? (
                    <AppText
                      style={[
                        GLIMMER_TABULAR_NUM_STYLE,
                        {
                          fontSize: 13,
                          lineHeight: 16,
                          fontWeight: "600",
                          color: active ? tokens.accentText : tokens.t1,
                        },
                      ]}
                    >
                      {chip.count}
                    </AppText>
                  ) : null}
                </View>
              </Pressable>
            );
          })}
        </View>
      ) : null}

      <View style={{ paddingHorizontal: 16, paddingTop: 6, gap: 18 }}>
        {showButlerSection &&
          configuredButlers.map((configuredButler) => {
            const { thread, history, name } = configuredButler;
            const host = machineLabel(thread.environmentId);
            const butlerPayload = {
              assistant: thread,
              threadId: thread.id,
              environmentId: thread.environmentId,
              latestConversationId: history[0]?.id ?? thread.id,
            };
            const butlerProviderHints = (() => {
              const seen = new Set<string>();
              const providers: string[] = [];
              for (const task of configuredButler.delegatedTasks) {
                const p = task.thread.modelSelection?.provider;
                if (!p || seen.has(p)) continue;
                seen.add(p);
                providers.push(p);
                if (providers.length >= 3) break;
              }
              return providers;
            })();
            return (
              <AssistantCardTrigger
                key={configuredButler.key}
                accessibilityRole="button"
                accessibilityLabel={host ? `${name} · ${host}` : name}
                testID="assistant-butler-card"
                menu={getAssistantMenu?.(butlerPayload, configuredButler.history)}
                onPress={() => props.onOpenAssistant?.(butlerPayload)}
                onLongPress={() => props.onLongPressAssistant?.(butlerPayload)}
                style={({ pressed }) => ({
                  ...groupStyle,
                  paddingTop: 14,
                  paddingBottom: 12,
                  gap: 12,
                  opacity: pressed ? 0.78 : 1,
                })}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                  <AssistantAvatarSvg
                    preset="butler"
                    bot={props.bots?.find((bot) => bot.threadId === configuredButler.thread.id)}
                    botClient={props.botClient}
                    appearance={resolvedAppearance}
                    eyeColor={tokens.avatarEye}
                    size={44}
                    mood={configuredButler.mood}
                    hideStatusDot
                  />
                  <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                    <View
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 8,
                      }}
                    >
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1 }}>
                        <AppText
                          numberOfLines={1}
                          style={{
                            fontSize: 17,
                            lineHeight: 22,
                            fontWeight: "600",
                            color: tokens.t1,
                            flexShrink: 1,
                          }}
                        >
                          {configuredButler.name}
                        </AppText>
                        <View
                          style={{
                            minHeight: 21,
                            paddingHorizontal: 7,
                            borderRadius: 7,
                            backgroundColor: tokens.chipActiveBg,
                            justifyContent: "center",
                          }}
                        >
                          <AppText
                            style={{
                              fontSize: 12,
                              lineHeight: 15,
                              fontWeight: "500",
                              color: tokens.t2,
                            }}
                          >
                            {gt("Lead")}
                          </AppText>
                        </View>
                      </View>
                      {renderAssistantInlineStatus({
                        mood: configuredButler.mood,
                        appearance: resolvedAppearance,
                        tokens,
                        resolve: m,
                      })}
                    </View>
                    {host ? <AssistantMachineLabel label={host} tokens={tokens} /> : null}
                    <AppText
                      numberOfLines={1}
                      style={{ fontSize: 14, lineHeight: 19, color: tokens.t3 }}
                    >
                      {configuredButler.subtitle || configuredButler.role}
                    </AppText>
                  </View>
                </View>

                <View
                  style={{
                    paddingTop: 10,
                    borderTopWidth: StyleSheet.hairlineWidth,
                    borderTopColor: tokens.line,
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                  }}
                >
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1 }}>
                    {butlerProviderHints.length > 0 ? (
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
                        {butlerProviderHints.map((provider) => (
                          <ProviderIcon key={provider} provider={provider} size={14} />
                        ))}
                      </View>
                    ) : null}
                    <AppText
                      numberOfLines={1}
                      style={{ fontSize: 12.5, lineHeight: 16, color: tokens.t2, flexShrink: 1 }}
                    >
                      {resolveButlerDelegatedSummary({
                        runningCount: configuredButler.runningCount,
                        waitingCount: configuredButler.waitingCount,
                        delegatedCount: configuredButler.delegatedCount,
                        resolve: m,
                      })}
                    </AppText>
                  </View>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
                    <AppText
                      style={[
                        GLIMMER_TABULAR_NUM_STYLE,
                        { fontSize: 12.5, lineHeight: 16, color: tokens.t3 },
                      ]}
                    >
                      {formatAssistantListTime(configuredButler.latestActivityAt, now)}
                    </AppText>
                    <SymbolView name="chevron.right" size={12} tintColor={tokens.t3} />
                  </View>
                </View>
              </AssistantCardTrigger>
            );
          })}
        {showButlerSection && presetButler ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={presetButler.name}
            testID="assistant-butler-card"
            onPress={() =>
              props.onCreateAssistant?.({
                preset: "butler",
                name: presetButler.name,
                profile: presetButler.profile,
              })
            }
            style={({ pressed }) => ({
              ...groupStyle,
              paddingTop: 14,
              paddingBottom: 12,
              gap: 12,
              opacity: pressed ? 0.78 : 1,
            })}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
              <AssistantAvatarSvg
                preset="butler"
                appearance={resolvedAppearance}
                eyeColor={tokens.avatarEye}
                size={44}
                hideStatusDot
              />
              <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <AppText
                    numberOfLines={1}
                    style={{
                      flexShrink: 1,
                      fontSize: 17,
                      lineHeight: 22,
                      fontWeight: "600",
                      color: tokens.t1,
                    }}
                  >
                    {presetButler.name}
                  </AppText>
                  <View
                    style={{
                      minHeight: 21,
                      paddingHorizontal: 7,
                      borderRadius: 7,
                      backgroundColor: tokens.chipActiveBg,
                      justifyContent: "center",
                    }}
                  >
                    <AppText
                      style={{
                        fontSize: 12,
                        lineHeight: 15,
                        fontWeight: "500",
                        color: tokens.t2,
                      }}
                    >
                      {gt("Lead")}
                    </AppText>
                  </View>
                </View>
                <AppText
                  numberOfLines={1}
                  style={{ fontSize: 14, lineHeight: 19, color: tokens.t3 }}
                >
                  {presetButler.role}
                </AppText>
              </View>
            </View>
            <View
              style={{
                paddingTop: 10,
                borderTopWidth: StyleSheet.hairlineWidth,
                borderTopColor: tokens.line,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
              }}
            >
              <AppText
                style={{
                  flexShrink: 1,
                  fontSize: 15,
                  lineHeight: 20,
                  fontWeight: "500",
                  color: tokens.accentText,
                }}
              >
                {gt("Enable the butler")}
              </AppText>
              <SymbolView name="chevron.right" size={13} tintColor={tokens.accentText} />
            </View>
          </Pressable>
        ) : null}

        {showSpecialistsSection && totalSpecialistsCount > 0 ? (
          <View style={{ gap: 10 }}>
            <AppText
              accessibilityRole="header"
              style={{
                paddingHorizontal: 4,
                fontSize: 17,
                lineHeight: 23,
                fontWeight: "600",
                color: tokens.t1,
              }}
            >
              {gt("Specialists · {count}", { count: totalSpecialistsCount })}
            </AppText>
            <View style={groupStyle}>
              {configuredSpecialists.map((card, index) => {
                const payload = {
                  assistant: card.thread,
                  threadId: card.thread.id,
                  environmentId: card.thread.environmentId,
                  latestConversationId: card.history[0]?.id ?? card.thread.id,
                };
                const statusNode = renderAssistantInlineStatus({
                  mood: card.mood,
                  appearance: resolvedAppearance,
                  tokens,
                  resolve: m,
                });
                const timeText = formatAssistantListTime(card.latestActivityAt, now);
                const host = machineLabel(card.thread.environmentId);
                return (
                  <AssistantCardTrigger
                    key={card.key}
                    menu={getAssistantMenu?.(payload, card.history)}
                    accessibilityRole="button"
                    accessibilityLabel={host ? `${card.name} · ${host}` : card.name}
                    onPress={() => props.onOpenAssistant?.(payload)}
                    onLongPress={() => props.onLongPressAssistant?.(payload)}
                    style={({ pressed }) => ({
                      ...specialistRowStyle,
                      opacity: pressed ? 0.74 : 1,
                    })}
                  >
                    {index > 0 ? (
                      <View pointerEvents="none" style={specialistDividerStyle} />
                    ) : null}
                    <AssistantAvatarSvg
                      preset={card.preset}
                      bot={props.bots?.find((bot) => bot.threadId === card.thread.id)}
                      botClient={props.botClient}
                      appearance={resolvedAppearance}
                      eyeColor={tokens.avatarEye}
                      slotIndex={index}
                      size={38}
                      mood={card.mood}
                      hideStatusDot
                    />
                    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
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
                            fontSize: 16,
                            lineHeight: 21,
                            fontWeight: "600",
                            color: tokens.t1,
                            flexShrink: 1,
                          }}
                        >
                          {card.name}
                        </AppText>
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
                          {statusNode}
                          {statusNode && timeText ? (
                            <AppText style={{ fontSize: 12.5, color: tokens.t3 }}>·</AppText>
                          ) : null}
                          {timeText ? (
                            <AppText
                              style={[
                                GLIMMER_TABULAR_NUM_STYLE,
                                { fontSize: 12.5, lineHeight: 16, color: tokens.t3 },
                              ]}
                            >
                              {timeText}
                            </AppText>
                          ) : null}
                        </View>
                      </View>
                      {host ? <AssistantMachineLabel label={host} tokens={tokens} /> : null}
                      <AppText
                        numberOfLines={1}
                        style={{ fontSize: 14, lineHeight: 19, color: tokens.t3 }}
                      >
                        {card.subtitle || card.role}
                      </AppText>
                    </View>
                  </AssistantCardTrigger>
                );
              })}

              {presetSpecialists.map((card, presetIndex) => {
                const rowIndex = configuredSpecialists.length + presetIndex;
                return (
                  <Pressable
                    key={card.key}
                    accessibilityRole="button"
                    accessibilityLabel={card.name}
                    disabled={props.creatingPreset !== null && props.creatingPreset !== undefined}
                    onPress={() =>
                      props.onCreateAssistant?.({
                        preset: card.preset,
                        name: card.name,
                        profile: card.profile,
                      })
                    }
                    style={({ pressed }) => ({
                      ...specialistRowStyle,
                      opacity: pressed ? 0.74 : 1,
                    })}
                  >
                    {rowIndex > 0 ? (
                      <View pointerEvents="none" style={specialistDividerStyle} />
                    ) : null}
                    <AssistantAvatarSvg
                      preset={card.preset}
                      appearance={resolvedAppearance}
                      eyeColor={tokens.avatarEye}
                      slotIndex={rowIndex}
                      size={38}
                      hideStatusDot
                    />
                    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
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
                            fontSize: 16,
                            lineHeight: 21,
                            fontWeight: "600",
                            color: tokens.t1,
                            flexShrink: 1,
                          }}
                        >
                          {card.name}
                        </AppText>
                        <AppText style={{ fontSize: 12.5, lineHeight: 16, color: tokens.t3 }}>
                          {props.creatingPreset === card.preset
                            ? gt("Creating…")
                            : gt("Tap to enable")}
                        </AppText>
                      </View>
                      <AppText
                        numberOfLines={1}
                        style={{ fontSize: 14, lineHeight: 19, color: tokens.t3 }}
                      >
                        {card.role}
                      </AppText>
                    </View>
                  </Pressable>
                );
              })}
            </View>
          </View>
        ) : null}

        {showDelegatedSection ? (
          <AssistantHubDelegatedSection
            tasks={visibleTasks}
            appearance={resolvedAppearance}
            tokens={tokens}
            projectTitleByKey={props.projectTitleByKey}
            environmentLabelById={props.environmentLabelById}
            onOpenDelegatedTask={props.onOpenDelegatedTask}
          />
        ) : null}

        {isEmpty ? (
          <AppText style={{ paddingVertical: 20, fontSize: 14, color: tokens.t3 }}>
            {gt("No results")}
          </AppText>
        ) : null}
      </View>
    </NativeScrollView>
  );
}
