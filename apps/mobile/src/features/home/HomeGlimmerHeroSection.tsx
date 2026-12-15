import { secondTick, toServerClock } from "@t3tools/client-runtime/clock";
import { displayThreadTitle } from "@t3tools/client-runtime/operations";
import { resolveThreadWorkingStartedAt } from "@t3tools/client-runtime/state/models";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import * as Haptics from "expo-haptics";
import { useGT, useMessages } from "gt-react-native";
import { useState, useSyncExternalStore } from "react";
import { LayoutAnimation, Pressable, StyleSheet, TextInput, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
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
      className="min-w-0 shrink text-xs font-t3-medium text-adaptive-emerald-700-300"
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
  const title = displayThreadTitle(thread.title, m);

  return (
    <View className="mx-3 border-b-border" style={{ borderBottomWidth: StyleSheet.hairlineWidth }}>
      <View className="flex-row items-center gap-2">
        <Pressable
          accessibilityRole="button"
          accessibilityHint={
            waiting
              ? thread.hasPendingApprovals
                ? gt("Review approval")
                : gt("Respond")
              : undefined
          }
          onPress={openThread}
          className="min-h-[48px] min-w-0 flex-1 flex-row items-center gap-2 py-3 active:opacity-70"
        >
          <View className="min-w-0 flex-1 gap-1">
            <AppText numberOfLines={2} className="text-base font-t3-semibold text-foreground">
              {title}
            </AppText>
            <View className="flex-row flex-wrap items-center gap-x-2 gap-y-1">
              <View className="max-w-full flex-row items-center gap-1.5">
                <View
                  className={
                    waiting
                      ? "size-[7px] rounded-full bg-warning-foreground"
                      : "size-[7px] rounded-full bg-adaptive-emerald-600-400"
                  }
                />
                {waiting ? (
                  <AppText className="shrink text-xs font-t3-medium text-warning-foreground">
                    {thread.hasPendingApprovals
                      ? gt("Waiting for approval")
                      : gt("Needs your input")}
                  </AppText>
                ) : (
                  <LiveActivityLabel thread={thread} visible={props.visible} />
                )}
              </View>
              {props.subtitle ? (
                <AppText numberOfLines={1} className="max-w-full text-xs text-foreground-muted">
                  {props.subtitle}
                </AppText>
              ) : null}
            </View>
          </View>
          {waiting ? (
            <SymbolView name="chevron.right" size={13} tintColorClassName="accent-primary" />
          ) : null}
        </Pressable>
        {!waiting && props.onQuickReplyThread ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("Add a note")}
            accessibilityHint={title}
            accessibilityState={{ expanded: replyOpen }}
            onPress={() => {
              void Haptics.selectionAsync().catch(() => undefined);
              LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
              setReplyOpen(!replyOpen);
            }}
            className="min-h-[48px] min-w-[48px] max-w-[38%] justify-center active:opacity-70"
          >
            <View className="rounded-full bg-primary/10 px-3 py-1.5">
              <AppText className="text-center text-[13px] font-t3-medium text-primary-text">
                {gt("Add a note")}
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
  const waitingCount = props.attentionThreads.length;
  const runningCount = props.runningThreads.length;
  const waitingSummary = waitingCount > 0 ? `${gt("Needs attention")} · ${waitingCount}` : null;
  const runningSummary =
    runningCount > 0 ? gt("{running} in progress", { running: runningCount }) : null;
  const toggleLabel = expanded
    ? gt("Show fewer active conversations")
    : gt(
        "{count, plural, one {{count} more active conversation} other {{count} more active conversations}}",
        { count: extra },
      );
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
          accessibilityLabel={toggleLabel}
          accessibilityValue={
            expanded
              ? undefined
              : { text: [waitingSummary, runningSummary].filter(Boolean).join(", ") }
          }
          accessibilityState={{ expanded }}
          onPress={() => {
            void Haptics.selectionAsync().catch(() => undefined);
            LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
            setExpanded(!expanded);
          }}
          className="mx-3 min-h-[44px] flex-row items-center justify-between gap-2 border-b-border py-1 active:opacity-70"
          style={{ borderBottomWidth: StyleSheet.hairlineWidth }}
        >
          <View className="shrink flex-row flex-wrap gap-x-3 gap-y-1">
            {expanded ? (
              <AppText className="text-[13px] font-t3-medium text-primary-text">
                {toggleLabel}
              </AppText>
            ) : (
              <>
                {waitingSummary ? (
                  <AppText className="text-[13px] font-t3-medium text-warning-foreground">
                    {waitingSummary}
                  </AppText>
                ) : null}
                {runningSummary ? (
                  <AppText className="text-[13px] font-t3-medium text-primary-text">
                    {runningSummary}
                  </AppText>
                ) : null}
              </>
            )}
          </View>
          <SymbolView
            name={expanded ? "chevron.up" : "chevron.down"}
            size={12}
            tintColorClassName="accent-primary"
          />
        </Pressable>
      ) : null}
    </View>
  );
}
