import IconActivity from "@tabler/icons-react-native/IconActivity";
import { toServerClock } from "@t3tools/client-runtime/clock";
import { displayThreadTitle } from "@t3tools/client-runtime/operations";
import { resolveThreadWorkingStartedAt } from "@t3tools/client-runtime/state/models";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import * as Haptics from "expo-haptics";
import { useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { Pressable, TextInput, View } from "react-native";

import { useGlimmerDepthTokens } from "../../lib/useGlimmerDepthTokens";
import { formatHomeProjectMachineLabel } from "./glimmerHomeHero";
import { HomeAttentionCard } from "./HomeAttentionCard";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { GLIMMER_TABULAR_NUM_STYLE } from "../../lib/glimmerDepthSurface";
import { isGlimmerAttentionThread } from "./homeThreadList";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { HomeSubagentFailureCard } from "./HomeSubagentFailureCard";
import type { ThreadSubagentSummary } from "../threads/threadSubagentSummary";

function LiveActivityLabel(props: {
  readonly thread: EnvironmentThreadShell;
  readonly nowMs: number;
}) {
  const gt = useGT();
  const start = Date.parse(resolveThreadWorkingStartedAt(props.thread) ?? "");
  if (!Number.isFinite(start)) return null;
  const count = Math.floor(
    (toServerClock(props.thread.environmentId, props.nowMs) - start) / 60_000,
  );
  return (
    <AppText
      className="max-w-[35%] text-right text-sm text-foreground-secondary"
      style={GLIMMER_TABULAR_NUM_STYLE}
    >
      {count < 1
        ? gt("Less than a minute")
        : gt("{count, plural, one {{count} minute} other {{count} minutes}}", { count })}
    </AppText>
  );
}

export interface HomeGlimmerHeroSectionProps {
  readonly nowMs: number;
  readonly getModel: (thread: EnvironmentThreadShell) => string;
  readonly attentionThreads: readonly EnvironmentThreadShell[];
  readonly subagentSummaryByParentKey?: ReadonlyMap<string, ThreadSubagentSummary>;
  readonly runningThreads: readonly EnvironmentThreadShell[];
  readonly getProject: (thread: EnvironmentThreadShell) => string;
  readonly getMachineLabel: (thread: EnvironmentThreadShell) => string;
  readonly onSelectThread: (thread: EnvironmentThreadShell) => void;
  readonly onQuickReplyThread?:
    | ((thread: EnvironmentThreadShell, text: string) => Promise<void> | void)
    | undefined;
}

function ActivityRow(props: {
  readonly thread: EnvironmentThreadShell;
  readonly nowMs: number;
  readonly divider: boolean;
  readonly project: string;
  readonly machineLabel: string;
  readonly model: string;
  readonly onSelectThread: HomeGlimmerHeroSectionProps["onSelectThread"];
  readonly onQuickReplyThread: HomeGlimmerHeroSectionProps["onQuickReplyThread"];
}) {
  const gt = useGT();
  const m = useMessages();
  const [replyOpen, setReplyOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [submitState, setSubmitState] = useState<"idle" | "submitting" | "failed">("idle");
  const submittingRef = useRef(false);
  const { thread } = props;
  const tokens = useGlimmerDepthTokens();
  const openThread = () => props.onSelectThread(thread);
  const submit = async () => {
    const message = draft.trim();
    if (
      !message ||
      !props.onQuickReplyThread ||
      submitState === "submitting" ||
      submittingRef.current
    )
      return;
    void Haptics.selectionAsync().catch(() => undefined);
    submittingRef.current = true;
    setSubmitState("submitting");
    try {
      await props.onQuickReplyThread(thread, message);
      submittingRef.current = false;
      setDraft("");
      setReplyOpen(false);
      setSubmitState("idle");
    } catch {
      submittingRef.current = false;
      setSubmitState("failed");
    }
  };
  const title = displayThreadTitle(thread.title, m);

  const toggleReply = () => {
    if (submitState === "submitting") return;
    void Haptics.selectionAsync().catch(() => undefined);
    setReplyOpen(!replyOpen);
  };
  return (
    <View className="mx-4 border-b-border" style={{ borderBottomWidth: props.divider ? 0.5 : 0 }}>
      <Pressable
        accessibilityRole="button"
        onPress={openThread}
        onLongPress={props.onQuickReplyThread ? toggleReply : undefined}
        accessibilityActions={
          props.onQuickReplyThread ? [{ name: "longpress", label: gt("Add a note") }] : undefined
        }
        onAccessibilityAction={({ nativeEvent }) => {
          if (nativeEvent.actionName === "longpress") toggleReply();
        }}
        className="min-h-[60px] flex-row items-center gap-3 py-3 active:opacity-70"
      >
        <View
          className="size-9 items-center justify-center rounded-full"
          style={{ backgroundColor: tokens.lampGlow }}
        >
          <View
            className="size-7 items-center justify-center rounded-full"
            style={{ borderWidth: 1, borderColor: tokens.accent }}
          >
            <IconActivity size={20} color={tokens.accentText} strokeWidth={2} />
          </View>
        </View>
        <View className="min-w-0 flex-1 gap-1">
          <AppText numberOfLines={2} className="text-base font-t3-medium">
            {title}
          </AppText>
          <View className="flex-row items-center gap-2">
            <AppText numberOfLines={1} className="min-w-0 flex-1 text-sm text-foreground-secondary">
              {formatHomeProjectMachineLabel(props.project, props.machineLabel)}
            </AppText>
            {props.model ? (
              <>
                <View className="h-3 w-px bg-border" />
                <AppText
                  numberOfLines={1}
                  className="max-w-[35%] shrink text-sm text-foreground-secondary"
                >
                  {props.model}
                </AppText>
              </>
            ) : null}
          </View>
        </View>
        <LiveActivityLabel thread={thread} nowMs={props.nowMs} />
      </Pressable>
      {replyOpen ? (
        <View className="mb-2 flex-row items-center gap-1 rounded-[22px] bg-subtle pl-3">
          <TextInput
            editable={submitState !== "submitting"}
            onBlur={() => {
              if (!draft.trim() && submitState !== "submitting") setReplyOpen(false);
            }}
            autoFocus
            value={draft}
            onChangeText={setDraft}
            placeholder={gt("Add a note")}
            placeholderTextColorClassName="accent-placeholder"
            accessibilityLabel={gt("Add a note")}
            returnKeyType="send"
            onSubmitEditing={() => void submit()}
            className="min-h-[48px] min-w-0 flex-1 text-base text-foreground"
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={submitState === "failed" ? gt("Try again") : gt("Send quick reply")}
            disabled={!draft.trim() || submitState === "submitting"}
            onPress={() => void submit()}
            className="size-12 items-center justify-center active:opacity-75 disabled:opacity-40"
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
      {submitState === "failed" ? (
        <AppText
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          className="mb-2 text-sm text-danger-foreground"
        >
          {gt("Failed to save the queued message.")}
        </AppText>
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
          {props.attentionThreads.map((thread) => {
            const key = scopedThreadKey(thread.environmentId, thread.id);
            const failed = props.subagentSummaryByParentKey?.get(key)?.failed ?? 0;
            return failed > 0 && !isGlimmerAttentionThread(thread) ? (
              <HomeSubagentFailureCard
                key={key}
                thread={thread}
                failed={failed}
                project={props.getProject(thread)}
                machineLabel={props.getMachineLabel(thread)}
                onOpen={() => props.onSelectThread(thread)}
              />
            ) : (
              <HomeAttentionCard
                key={key}
                thread={thread}
                model={props.getModel(thread)}
                project={props.getProject(thread)}
                machineLabel={props.getMachineLabel(thread)}
                nowMs={props.nowMs}
                onOpen={() => props.onSelectThread(thread)}
              />
            );
          })}
        </View>
      ) : null}
      {props.runningThreads.length ? (
        <View className="mt-5 gap-2">
          <AppText accessibilityRole="header" className="text-xl font-t3-bold">
            {gt("In progress")}
          </AppText>
          <View className="rounded-[22px] bg-card">
            {props.runningThreads.map((thread, index) => (
              <ActivityRow
                key={scopedThreadKey(thread.environmentId, thread.id)}
                thread={thread}
                nowMs={props.nowMs}
                divider={index < props.runningThreads.length - 1}
                project={props.getProject(thread)}
                machineLabel={props.getMachineLabel(thread)}
                model={props.getModel(thread)}
                onSelectThread={props.onSelectThread}
                onQuickReplyThread={props.onQuickReplyThread}
              />
            ))}
          </View>
        </View>
      ) : null}
    </View>
  );
}
