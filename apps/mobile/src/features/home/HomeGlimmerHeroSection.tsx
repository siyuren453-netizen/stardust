import { secondTick, toServerClock } from "@t3tools/client-runtime/clock";
import { displayThreadTitle } from "@t3tools/client-runtime/operations";
import { resolveThreadWorkingStartedAt } from "@t3tools/client-runtime/state/models";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import * as Haptics from "expo-haptics";
import { useGT, useMessages } from "gt-react-native";
import { useState, useSyncExternalStore } from "react";
import { LayoutAnimation, Pressable, StyleSheet, TextInput, View } from "react-native";

import { HomeAttentionCard } from "./HomeAttentionCard";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { GLIMMER_TABULAR_NUM_STYLE } from "../../lib/glimmerDepthSurface";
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
      className="min-w-0 shrink text-2xs font-t3-medium text-foreground-secondary"
      style={GLIMMER_TABULAR_NUM_STYLE}
    >
      {hasStart ? gt("Thinking · {elapsed}", { elapsed }) : gt("Thinking")}
    </AppText>
  );
}

export interface HomeGlimmerHeroSectionProps {
  readonly visible: boolean;
  readonly nowMs: number;
  readonly getModel: (thread: EnvironmentThreadShell) => string;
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
    <View
      className="mx-3.5 border-b-border"
      style={{ borderBottomWidth: StyleSheet.hairlineWidth }}
    >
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
          className="min-h-[48px] min-w-0 flex-1 flex-row items-center gap-2 py-2.5 active:opacity-70"
        >
          <View className="min-w-0 flex-1 gap-0.5">
            <AppText numberOfLines={2} className="text-base font-t3-semibold text-foreground">
              {title}
            </AppText>
            <View className="flex-row flex-wrap items-center gap-x-2 gap-y-0.5">
              <View className="max-w-full shrink flex-row items-center gap-1.5">
                <View
                  className={
                    waiting
                      ? "size-[7px] rounded-full bg-warning-foreground"
                      : "size-[7px] rounded-full bg-adaptive-emerald-600-400"
                  }
                />
                {waiting ? (
                  <AppText className="shrink text-2xs font-t3-medium text-warning-foreground">
                    {thread.hasPendingApprovals
                      ? gt("Waiting for approval")
                      : gt("Needs your input")}
                  </AppText>
                ) : (
                  <LiveActivityLabel thread={thread} visible={props.visible} />
                )}
              </View>
              {props.subtitle ? (
                <AppText
                  numberOfLines={1}
                  className="min-w-0 basis-16 grow shrink text-2xs text-foreground-muted"
                >
                  {props.subtitle}
                </AppText>
              ) : null}
            </View>
          </View>
          {waiting ? (
            <SymbolView name="chevron.right" size={12} tintColorClassName="accent-icon-muted" />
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
            className="size-11 items-center justify-center active:opacity-70"
          >
            <SymbolView
              name={replyOpen ? "xmark" : "text.bubble"}
              size={18}
              tintColorClassName={replyOpen ? "accent-primary" : "accent-icon-muted"}
            />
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
            placeholderTextColorClassName="accent-placeholder"
            accessibilityLabel={gt("Add a note")}
            returnKeyType="send"
            onSubmitEditing={submit}
            className="min-h-[44px] min-w-0 flex-1 text-base text-foreground"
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
  return (
    <View className="mx-4">
      {props.attentionThreads.length ? (
        <View className="mt-4 gap-3">
          <AppText accessibilityRole="header" className="text-xl font-t3-bold">
            {gt("Needs attention", { $context: "conversations waiting for you" })}
          </AppText>
          {props.attentionThreads.map((thread) => (
            <HomeAttentionCard
              key={scopedThreadKey(thread.environmentId, thread.id)}
              thread={thread}
              model={props.getModel(thread)}
              nowMs={props.nowMs}
              onOpen={() => props.onSelectThread(thread)}
            />
          ))}
        </View>
      ) : null}
      {props.runningThreads.map((thread) => (
        <ActivityRow
          key={scopedThreadKey(thread.environmentId, thread.id)}
          thread={thread}
          waiting={false}
          visible={props.visible}
          subtitle={props.getThreadSubtitle(thread)}
          onSelectThread={props.onSelectThread}
          onQuickReplyThread={props.onQuickReplyThread}
        />
      ))}
    </View>
  );
}
