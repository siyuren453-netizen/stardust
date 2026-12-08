import { secondTick, toServerClock } from "@t3tools/client-runtime/clock";
import { displayThreadTitle } from "@t3tools/client-runtime/operations";
import { resolveThreadWorkingStartedAt } from "@t3tools/client-runtime/state/models";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import * as Haptics from "expo-haptics";
import { useGT, useMessages } from "gt-react-native";
import { useId, useState, useSyncExternalStore } from "react";
import { Platform, Pressable, TextInput, View, type ViewStyle } from "react-native";
import Svg, { Defs, RadialGradient, Rect, Stop } from "react-native-svg";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { RunningStatusRing } from "../../components/ui/RunningStatusRing";
import { cn } from "../../lib/cn";
import { getGlimmerDepthTokens, GLIMMER_TABULAR_NUM_STYLE } from "../../lib/glimmerDepthSurface";
import type { MobileThemeAppearance } from "../../lib/mobileTheme";
import { scopedProjectKey, scopedThreadKey } from "../../lib/scopedEntities";
import {
  formatHomeHeroElapsed,
  resolveHomeGlimmerHeroSubtitle,
  resolveHomeHeroPreviewText,
} from "./glimmerHomeHero";

const VISIBLE_ACTIVITY_COUNT = 2;
const SUBSCRIBE_NEVER = () => () => undefined;

function heroCardSurfaceStyle(
  appearance: MobileThemeAppearance,
  lineColor?: string | undefined,
): ViewStyle {
  const isDark = appearance === "dark";
  return {
    borderWidth: 0.5,
    borderColor: lineColor ?? (isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(17, 19, 24, 0.06)"),
    ...(Platform.OS === "ios"
      ? {
          shadowColor: isDark ? "#000000" : "#0F172A",
          shadowOffset: { width: 0, height: 6 },
          shadowOpacity: isDark ? 0.34 : 0.075,
          shadowRadius: 16,
        }
      : { elevation: 2 }),
  };
}

function HeroAmbientBackdrop(props: {
  readonly appearance: MobileThemeAppearance;
  readonly tone: "running" | "waiting" | "idle";
}) {
  const gradientId = `${useId().replaceAll(":", "")}-hero-glow`;
  const isDark = props.appearance === "dark";
  const glowColor =
    props.tone === "waiting"
      ? isDark
        ? "#FBBF24"
        : "#F59E0B"
      : props.tone === "running"
        ? isDark
          ? "#34D399"
          : "#10B981"
        : isDark
          ? "#60A5FA"
          : "#3B82F6";
  const glowOpacity = isDark ? 0.14 : 0.11;

  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        position: "absolute",
        top: 0,
        left: 0,
        right: 0,
        height: 76,
      }}
    >
      <Svg pointerEvents="none" width="100%" height="100%">
        <Defs>
          <RadialGradient id={gradientId} cx="16%" cy="0%" rx="68%" ry="92%">
            <Stop offset="0%" stopColor={glowColor} stopOpacity={glowOpacity} />
            <Stop offset="72%" stopColor={glowColor} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Rect x="0" y="0" width="100%" height="100%" fill={`url(#${gradientId})`} />
      </Svg>
    </View>
  );
}

function HeroLiveElapsedBadge(props: {
  readonly thread: EnvironmentThreadShell;
  readonly visible: boolean;
  readonly label: string;
  readonly color?: string | undefined;
}) {
  const startedAt = resolveThreadWorkingStartedAt(props.thread);
  const startedAtMs = startedAt !== null ? Date.parse(startedAt) : Number.NaN;
  const hasStart = Number.isFinite(startedAtMs);
  const nowMs = useSyncExternalStore(
    props.visible && hasStart ? secondTick.subscribe : SUBSCRIBE_NEVER,
    secondTick.getSnapshot,
    secondTick.getSnapshot,
  );
  const elapsed = hasStart
    ? formatHomeHeroElapsed(toServerClock(props.thread.environmentId, nowMs) - startedAtMs)
    : null;

  return (
    <AppText
      numberOfLines={1}
      textRole="micro"
      className={cn("font-t3-semibold", props.color ? undefined : "text-adaptive-emerald-600-400")}
      style={[GLIMMER_TABULAR_NUM_STYLE, props.color ? { color: props.color } : undefined]}
    >
      {elapsed ? `${props.label} · ${elapsed}` : props.label}
    </AppText>
  );
}

export interface HomeGlimmerHeroSectionProps {
  readonly appearance: MobileThemeAppearance;
  readonly isRainyWindow?: boolean | undefined;
  readonly visible?: boolean | undefined;
  readonly attentionThreads: readonly EnvironmentThreadShell[];
  readonly runningThreads: readonly EnvironmentThreadShell[];
  readonly projects?: ReadonlyArray<EnvironmentProject> | undefined;
  readonly environmentLabelById?:
    | ReadonlyMap<string, string>
    | Readonly<Record<string, string>>
    | undefined;
  readonly hasMultipleEnvironments?: boolean | undefined;
  readonly getProjectLabel?: ((thread: EnvironmentThreadShell) => string | null) | undefined;
  readonly hostOnline?: boolean | undefined;
  readonly idleProjectLabel?: string | null | undefined;
  readonly onSelectThread: (thread: EnvironmentThreadShell) => void;
  readonly onQuickReplyThread?:
    | ((thread: EnvironmentThreadShell, text: string) => void)
    | undefined;
  readonly onQuickStartTask?: ((prompt: string) => void) | undefined;
  readonly onStartNewTask?: (() => void) | undefined;
  readonly onOpenAssistants?: (() => void) | undefined;
}

export function HomeGlimmerHeroSection(props: HomeGlimmerHeroSectionProps) {
  const gt = useGT();
  const m = useMessages();
  const [expanded, setExpanded] = useState(false);
  const [replyOpen, setReplyOpen] = useState(false);
  const [quickDraft, setQuickDraft] = useState("");
  const isRainyWindow = props.isRainyWindow === true;
  const tokens = isRainyWindow ? getGlimmerDepthTokens(props.appearance) : null;
  const isVisible = props.visible !== false;
  const surfaceStyle = heroCardSurfaceStyle(props.appearance, tokens?.line);
  const dividerStyle = {
    borderTopWidth: 0.5,
    borderTopColor:
      tokens?.line ??
      (props.appearance === "dark" ? "rgba(255, 255, 255, 0.07)" : "rgba(17, 19, 24, 0.06)"),
  };
  const projectByKey = (() => {
    const map = new Map<string, EnvironmentProject>();
    for (const project of props.projects ?? []) {
      map.set(scopedProjectKey(project.environmentId, project.id), project);
    }
    return map;
  })();
  const activities = [
    ...props.attentionThreads.map((thread) => ({ thread, waiting: true })),
    ...props.runningThreads.map((thread) => ({ thread, waiting: false })),
  ];

  if (activities.length === 0) {
    if (!props.onStartNewTask && !props.onQuickStartTask) return null;
    const hostOnline = props.hostOnline !== false;
    return (
      <View className="mx-4 mt-1.5 rounded-[22px] bg-card" style={surfaceStyle}>
        <View className="overflow-hidden rounded-[22px]">
          <HeroAmbientBackdrop appearance={props.appearance} tone="idle" />
          <View className="gap-2.5 px-4 pt-4 pb-3.5">
            <View className="flex-row items-center justify-between gap-2">
              <View className="flex-row items-center gap-1.5">
                <View
                  className={cn(
                    "size-1.5 rounded-full",
                    hostOnline ? "bg-adaptive-emerald-600-400" : "bg-foreground-muted",
                  )}
                />
                <AppText
                  numberOfLines={1}
                  textRole="micro"
                  className="font-t3-semibold text-primary-text"
                  style={tokens ? { color: tokens.accent } : undefined}
                >
                  {hostOnline ? gt("Host ready") : gt("Host offline")}
                </AppText>
              </View>
              {props.idleProjectLabel ? (
                <AppText
                  numberOfLines={1}
                  textRole="micro"
                  className="shrink text-foreground-muted"
                >
                  {props.idleProjectLabel}
                </AppText>
              ) : null}
            </View>

            <View className="gap-1">
              <AppText
                numberOfLines={2}
                className="text-[17px] leading-[22px] font-t3-bold tracking-[-0.2px] text-foreground"
              >
                {gt("Ready for what's next")}
              </AppText>
              <AppText
                numberOfLines={2}
                className="text-[13px] leading-[19px] text-foreground-muted"
              >
                {gt("Start a new session, or pick up where you left off below.")}
              </AppText>
            </View>

            <View className="mt-1 flex-row items-center gap-2">
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt("New session", {
                  $context: "button, start a new conversation",
                })}
                onPress={() => {
                  void Haptics.selectionAsync();
                  props.onStartNewTask?.();
                }}
                className="min-h-[38px] flex-1 items-center justify-center rounded-[12px] bg-primary px-3 py-2 active:opacity-80"
              >
                <AppText
                  numberOfLines={1}
                  className="text-[13px] font-t3-semibold text-primary-foreground"
                >
                  {gt("New session", { $context: "button, start a new conversation" })}
                </AppText>
              </Pressable>
              {props.onOpenAssistants ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={gt("View Assistants")}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    props.onOpenAssistants?.();
                  }}
                  className="min-h-[38px] flex-1 items-center justify-center rounded-[12px] bg-subtle px-3 py-2 active:opacity-75"
                >
                  <AppText numberOfLines={1} className="text-[13px] font-t3-medium text-foreground">
                    {gt("View Assistants")}
                  </AppText>
                </Pressable>
              ) : null}
            </View>
          </View>
        </View>
      </View>
    );
  }

  const extraCount = activities.length - VISIBLE_ACTIVITY_COUNT;
  const visible = expanded ? activities : activities.slice(0, VISIBLE_ACTIVITY_COUNT);
  const primary = visible[0]!;
  const secondaryActivities = visible.slice(1);
  const primaryProject =
    projectByKey.get(scopedProjectKey(primary.thread.environmentId, primary.thread.projectId)) ??
    null;
  const primarySubtitle = resolveHomeGlimmerHeroSubtitle({
    thread: primary.thread,
    project: primaryProject,
    getProjectLabel: props.getProjectLabel,
    environmentLabelById: props.environmentLabelById,
    hasMultipleEnvironments: props.hasMultipleEnvironments,
    resolve: m,
  });
  const primaryPreview =
    resolveHomeHeroPreviewText(primary.thread) ??
    (primary.waiting
      ? gt("Waiting for your confirmation or reply before continuing.")
      : gt("Working on your host. Tap to follow progress or send a note."));

  const handleQuickReplySubmit = () => {
    const trimmed = quickDraft.trim();
    void Haptics.selectionAsync();
    if (trimmed.length > 0 && props.onQuickReplyThread) {
      setQuickDraft("");
      setReplyOpen(false);
      props.onQuickReplyThread(primary.thread, trimmed);
      return;
    }
    props.onSelectThread(primary.thread);
  };

  return (
    <View className="mx-4 mt-1.5 rounded-[22px] bg-card" style={surfaceStyle}>
      <View className="overflow-hidden rounded-[22px]">
        <HeroAmbientBackdrop
          appearance={props.appearance}
          tone={primary.waiting ? "waiting" : "running"}
        />
        <View className="px-4 pt-4 pb-3.5">
          <Pressable
            key={scopedThreadKey(primary.thread.environmentId, primary.thread.id)}
            accessibilityRole="button"
            onPress={() => props.onSelectThread(primary.thread)}
            className="gap-2 active:opacity-75"
          >
            <View className="flex-row items-center justify-between gap-2">
              <View className="min-w-0 shrink flex-row items-center gap-1.5">
                {primary.waiting ? (
                  <>
                    <SymbolView
                      name="exclamationmark.circle"
                      size={14}
                      tintColor={tokens ? tokens.warn : undefined}
                      tintColorClassName={tokens ? undefined : "accent-warning-foreground"}
                      type="monochrome"
                    />
                    <AppText
                      numberOfLines={1}
                      textRole="micro"
                      className={cn("font-t3-semibold", !tokens && "text-warning-foreground")}
                      style={tokens ? { color: tokens.warn } : undefined}
                    >
                      {gt("Needs your input")}
                    </AppText>
                  </>
                ) : (
                  <>
                    <RunningStatusRing appearance={props.appearance} size={14} strokeWidth={2} />
                    <HeroLiveElapsedBadge
                      thread={primary.thread}
                      visible={isVisible}
                      label={gt("Thinking")}
                      color={tokens ? tokens.statusLiveColor : undefined}
                    />
                  </>
                )}
              </View>
              <AppText numberOfLines={1} textRole="micro" className="shrink text-foreground-muted">
                {primarySubtitle}
              </AppText>
            </View>

            <AppText
              numberOfLines={2}
              className="text-[17px] leading-[22px] font-t3-bold tracking-[-0.2px] text-foreground"
            >
              {displayThreadTitle(primary.thread.title, m)}
            </AppText>

            <AppText numberOfLines={2} className="text-[13px] leading-[19px] text-foreground-muted">
              {primaryPreview}
            </AppText>
          </Pressable>

          {props.onQuickReplyThread ? (
            replyOpen ? (
              <View className="mt-3 flex-row items-center gap-2 rounded-[14px] bg-subtle py-1.5 pr-1.5 pl-3.5">
                <TextInput
                  autoFocus
                  value={quickDraft}
                  onChangeText={setQuickDraft}
                  placeholder={gt("Add a quick note, or tap to open…")}
                  placeholderTextColor={
                    props.appearance === "dark"
                      ? "rgba(180, 190, 206, 0.72)"
                      : "rgba(92, 102, 118, 0.78)"
                  }
                  returnKeyType="send"
                  onSubmitEditing={handleQuickReplySubmit}
                  className="min-w-0 flex-1 py-1 text-[13px] text-foreground"
                  accessibilityLabel={gt("Add a quick note, or tap to open…")}
                />
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={
                    quickDraft.trim().length > 0 ? gt("Send quick reply") : gt("Open conversation")
                  }
                  onPress={handleQuickReplySubmit}
                  className="size-7 shrink-0 items-center justify-center rounded-full bg-primary active:opacity-75"
                >
                  <SymbolView
                    name="arrow.up"
                    size={13}
                    weight="semibold"
                    tintColorClassName="accent-primary-foreground"
                  />
                </Pressable>
              </View>
            ) : (
              <View className="mt-3 flex-row items-center gap-2">
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={gt("Open conversation")}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    props.onSelectThread(primary.thread);
                  }}
                  className="min-h-[38px] flex-1 items-center justify-center rounded-[12px] bg-primary px-3 py-2 active:opacity-80"
                >
                  <AppText
                    numberOfLines={1}
                    className="text-[13px] font-t3-semibold text-primary-foreground"
                  >
                    {gt("Open conversation")}
                  </AppText>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={gt("Add a note")}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setReplyOpen(true);
                  }}
                  className="min-h-[38px] flex-1 items-center justify-center rounded-[12px] bg-subtle px-3 py-2 active:opacity-75"
                >
                  <AppText numberOfLines={1} className="text-[13px] font-t3-medium text-foreground">
                    {gt("Add a note")}
                  </AppText>
                </Pressable>
              </View>
            )
          ) : null}
        </View>

        {secondaryActivities.map(({ thread, waiting }) => {
          const project =
            projectByKey.get(scopedProjectKey(thread.environmentId, thread.projectId)) ?? null;
          const subtitle = resolveHomeGlimmerHeroSubtitle({
            thread,
            project,
            getProjectLabel: props.getProjectLabel,
            environmentLabelById: props.environmentLabelById,
            hasMultipleEnvironments: props.hasMultipleEnvironments,
            resolve: m,
          });
          return (
            <Pressable
              key={scopedThreadKey(thread.environmentId, thread.id)}
              accessibilityRole="button"
              onPress={() => props.onSelectThread(thread)}
              className="min-h-[52px] flex-row items-center gap-2.5 px-4 py-2.5 active:opacity-70"
              style={dividerStyle}
            >
              {waiting ? (
                <SymbolView
                  name="exclamationmark.circle"
                  size={14}
                  tintColor={tokens ? tokens.warn : undefined}
                  tintColorClassName={tokens ? undefined : "accent-warning-foreground"}
                  type="monochrome"
                />
              ) : (
                <RunningStatusRing appearance={props.appearance} size={13} strokeWidth={1.8} />
              )}
              <View className="min-w-0 flex-1 gap-0.5">
                <AppText numberOfLines={1} className="font-t3-medium text-foreground">
                  {displayThreadTitle(thread.title, m)}
                </AppText>
                <AppText numberOfLines={1} textRole="micro" className="text-foreground-muted">
                  {subtitle}
                </AppText>
              </View>
              <AppText
                numberOfLines={1}
                textRole="micro"
                className={cn(
                  "shrink-0",
                  tokens
                    ? "text-foreground-muted"
                    : waiting
                      ? "text-warning-foreground"
                      : "text-adaptive-emerald-600-400",
                )}
                style={
                  tokens ? { color: waiting ? tokens.warn : tokens.statusLiveColor } : undefined
                }
              >
                {waiting ? gt("Needs your input") : gt("Running")}
              </AppText>
              <SymbolView name="chevron.right" size={10} tintColorClassName="accent-icon-muted" />
            </Pressable>
          );
        })}

        {extraCount > 0 ? (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded }}
            onPress={() => setExpanded(!expanded)}
            className="min-h-[44px] flex-row items-center gap-2 px-4 active:opacity-70"
            style={dividerStyle}
          >
            <AppText textRole="micro" className="flex-1 text-foreground-muted">
              {expanded
                ? gt("Show fewer")
                : gt("Show {count} more active conversations", { count: extraCount })}
            </AppText>
            <SymbolView
              name={expanded ? "chevron.up" : "chevron.down"}
              size={10}
              tintColorClassName="accent-icon-muted"
            />
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}
