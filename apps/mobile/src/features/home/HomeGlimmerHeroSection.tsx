import { secondTick, toServerClock } from "@t3tools/client-runtime/clock";
import { displayThreadTitle } from "@t3tools/client-runtime/operations";
import { resolveThreadWorkingStartedAt } from "@t3tools/client-runtime/state/models";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import * as Haptics from "expo-haptics";
import { useGT, useMessages } from "gt-react-native";
import { useId, useState, useSyncExternalStore } from "react";
import { LayoutAnimation, Pressable, StyleSheet, TextInput, View } from "react-native";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { GLIMMER_TABULAR_NUM_STYLE } from "../../lib/glimmerDepthSurface";
import type { MobileThemeAppearance } from "../../lib/mobileTheme";
import { scopedThreadKey } from "../../lib/scopedEntities";

const SUBSCRIBE_NEVER = () => () => undefined;

function LiveActivityLabel(props: {
  readonly thread: EnvironmentThreadShell;
  readonly visible: boolean;
}) {
  const gt = useGT();
  const startedAtMs = Date.parse(resolveThreadWorkingStartedAt(props.thread) ?? "");
  const hasStart = Number.isFinite(startedAtMs);
  const nowMs = useSyncExternalStore(
    props.visible && hasStart ? secondTick.subscribe : SUBSCRIBE_NEVER,
    secondTick.getSnapshot,
    secondTick.getSnapshot,
  );
  const totalSeconds = hasStart
    ? Math.max(
        0,
        Math.floor((toServerClock(props.thread.environmentId, nowMs) - startedAtMs) / 1000),
      )
    : 0;
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const elapsed =
    hours > 0
      ? gt("{hours}h {minutes}m {seconds}s", { hours, minutes, seconds })
      : gt("{minutes}m {seconds}s", { minutes, seconds });

  return (
    <AppText
      numberOfLines={1}
      className="min-w-0 shrink text-[11px] font-t3-semibold text-adaptive-emerald-600-400"
      style={GLIMMER_TABULAR_NUM_STYLE}
    >
      {hasStart ? gt("Thinking · {elapsed}", { elapsed }) : gt("Thinking")}
    </AppText>
  );
}

export interface HomeGlimmerHeroSectionProps {
  readonly appearance: MobileThemeAppearance;
  readonly visible: boolean;
  readonly attentionThreads: readonly EnvironmentThreadShell[];
  readonly runningThreads: readonly EnvironmentThreadShell[];
  readonly getThreadSubtitle: (thread: EnvironmentThreadShell) => string;
  readonly onSelectThread: (thread: EnvironmentThreadShell) => void;
  readonly onQuickReplyThread?:
    | ((thread: EnvironmentThreadShell, text: string) => void)
    | undefined;
}

function ActivityRow(props: {
  readonly thread: EnvironmentThreadShell;
  readonly waiting: boolean;
  readonly appearance: MobileThemeAppearance;
  readonly visible: boolean;
  readonly subtitle: string;
  readonly onSelectThread: HomeGlimmerHeroSectionProps["onSelectThread"];
  readonly onQuickReplyThread: HomeGlimmerHeroSectionProps["onQuickReplyThread"];
}) {
  const gt = useGT();
  const m = useMessages();
  const gradientId = `${useId().replaceAll(":", "")}-activity`;
  const [replyOpen, setReplyOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const { thread, waiting } = props;
  const openThread = () => props.onSelectThread(thread);
  const submit = () => {
    const message = draft.trim();
    if (!message || !props.onQuickReplyThread) return;
    void Haptics.selectionAsync().catch(() => undefined);
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setDraft("");
    setReplyOpen(false);
    props.onQuickReplyThread(thread, message);
  };
  const amber = props.appearance === "dark" ? "#FBBF24" : "#B45309";
  const glow = waiting ? "#F59E0B" : "#10B981";

  return (
    <View className="border-t-border px-3" style={{ borderTopWidth: StyleSheet.hairlineWidth }}>
      <View
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        className="absolute inset-0"
      >
        <Svg width="100%" height="100%">
          <Defs>
            <LinearGradient id={gradientId} x1="0%" x2="100%" y1="0%" y2="0%">
              <Stop
                offset="0%"
                stopColor={glow}
                stopOpacity={props.appearance === "dark" ? 0.14 : 0.1}
              />
              <Stop offset="100%" stopColor={glow} stopOpacity={0} />
            </LinearGradient>
          </Defs>
          <Rect width="100%" height="100%" fill={`url(#${gradientId})`} />
        </Svg>
      </View>
      <View className="flex-row items-center gap-2.5">
        <Pressable
          accessibilityRole="button"
          onPress={openThread}
          className="min-w-0 flex-1 gap-0.5 py-2.5 active:opacity-75"
        >
          <View className="flex-row items-center gap-1.5">
            <View
              className={cn(
                "size-[7px] shrink-0 rounded-full",
                !waiting && "bg-adaptive-emerald-600-400",
              )}
              style={waiting ? { backgroundColor: amber } : undefined}
            />
            {waiting ? (
              <AppText
                numberOfLines={1}
                className="min-w-0 shrink text-[11px] font-t3-semibold"
                style={{ color: amber }}
              >
                {thread.hasPendingApprovals ? gt("Waiting for approval") : gt("Needs your input")}
              </AppText>
            ) : (
              <LiveActivityLabel thread={thread} visible={props.visible} />
            )}
          </View>
          <AppText numberOfLines={1} className="text-[15px] font-t3-bold text-foreground">
            {displayThreadTitle(thread.title, m)}
          </AppText>
          {props.subtitle ? (
            <AppText numberOfLines={1} className="text-[11px] text-foreground-muted">
              {props.subtitle}
            </AppText>
          ) : null}
        </Pressable>
        {waiting || props.onQuickReplyThread ? (
          <Pressable
            accessibilityRole="button"
            accessibilityState={waiting ? undefined : { expanded: replyOpen }}
            onPress={() => {
              void Haptics.selectionAsync().catch(() => undefined);
              if (waiting) {
                openThread();
              } else {
                LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
                setReplyOpen(!replyOpen);
              }
            }}
            className="min-h-[44px] max-w-[38%] shrink-0 justify-center active:opacity-70"
          >
            <View
              className={cn("rounded-full px-2.5 py-1.5", !waiting && "bg-subtle")}
              style={
                waiting
                  ? { backgroundColor: props.appearance === "dark" ? "#FBBF2420" : "#F59E0B23" }
                  : undefined
              }
            >
              <AppText
                className={cn(
                  "text-center text-[12px] font-t3-semibold",
                  !waiting && "text-foreground",
                )}
                style={waiting ? { color: amber } : undefined}
              >
                {waiting
                  ? thread.hasPendingApprovals
                    ? gt("Review approval")
                    : gt("Respond")
                  : gt("Add a note")}
              </AppText>
            </View>
          </Pressable>
        ) : null}
      </View>
      {replyOpen ? (
        <View className="mb-2 flex-row items-center gap-1 rounded-[12px] bg-subtle pl-3">
          <TextInput
            autoFocus
            value={draft}
            onChangeText={setDraft}
            placeholder={gt("Add a note")}
            placeholderTextColor={props.appearance === "dark" ? "#AAB4C5" : "#5D6676"}
            accessibilityLabel={gt("Add a note")}
            returnKeyType="send"
            onSubmitEditing={submit}
            className="min-h-[44px] min-w-0 flex-1 text-[14px] text-foreground"
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("Send quick reply")}
            disabled={!draft.trim()}
            onPress={submit}
            className="size-11 items-center justify-center active:opacity-75 disabled:opacity-40"
          >
            <SymbolView
              name="arrow.up"
              size={17}
              weight="semibold"
              tintColorClassName="accent-primary"
            />
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

export function HomeGlimmerHeroSection(props: HomeGlimmerHeroSectionProps) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const activities = [
    ...props.attentionThreads.map((thread) => ({ thread, waiting: true })),
    ...props.runningThreads.map((thread) => ({ thread, waiting: false })),
  ];
  if (activities.length === 0) return null;

  const visible = expanded ? activities : activities.slice(0, 1);
  const extra = activities.length - 1;
  return (
    <View>
      {visible.map(({ thread, waiting }) => (
        <ActivityRow
          key={`${scopedThreadKey(thread.environmentId, thread.id)}:${waiting}`}
          thread={thread}
          waiting={waiting}
          appearance={props.appearance}
          visible={props.visible}
          subtitle={props.getThreadSubtitle(thread)}
          onSelectThread={props.onSelectThread}
          onQuickReplyThread={props.onQuickReplyThread}
        />
      ))}
      {extra > 0 ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          onPress={() => {
            void Haptics.selectionAsync().catch(() => undefined);
            LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
            setExpanded(!expanded);
          }}
          className="min-h-[36px] flex-row items-center gap-1.5 px-3 active:opacity-70"
        >
          <AppText numberOfLines={1} className="shrink text-[12px] text-foreground-muted">
            {expanded
              ? gt("Show fewer active conversations")
              : gt(
                  "{count, plural, one {{count} more active conversation} other {{count} more active conversations}}",
                  { count: extra },
                )}
          </AppText>
          <SymbolView
            name={expanded ? "chevron.up" : "chevron.down"}
            size={9}
            tintColorClassName="accent-icon-muted"
          />
        </Pressable>
      ) : null}
    </View>
  );
}
