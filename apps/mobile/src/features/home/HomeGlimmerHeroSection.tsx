import IconActivity from "@tabler/icons-react-native/IconActivity";
import IconSunrise from "@tabler/icons-react-native/IconSunrise";
import { toServerClock } from "@t3tools/client-runtime/clock";
import { displayThreadTitle } from "@t3tools/client-runtime/operations";
import { resolveThreadWorkingStartedAt } from "@t3tools/client-runtime/state/models";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import * as Haptics from "expo-haptics";
import { useGT, useMessages } from "gt-react-native";
import { useId, useRef, useState, type ReactNode } from "react";
import { StyleSheet, TextInput, View } from "react-native";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { GlimmerObsidianSurface } from "../../components/ui/GlimmerObsidianSurface";
import { GlimmerPressable } from "../../components/ui/GlimmerPressable";
import { getGlimmerDepthTokens, GLIMMER_TABULAR_NUM_STYLE } from "../../lib/glimmerDepthSurface";
import type { MobileThemeAppearance } from "../../lib/mobileTheme";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { useGlimmerDepthTokens } from "../../lib/useGlimmerDepthTokens";
import type { ThreadSubagentSummary } from "../threads/threadSubagentSummary";
import { formatHomeProjectMachineLabel } from "./glimmerHomeHero";
import { HomeAttentionCard } from "./HomeAttentionCard";
import { HomeSubagentFailureCard } from "./HomeSubagentFailureCard";
import { isGlimmerAttentionThread } from "./homeThreadList";

function LiveActivityLabel(props: {
  readonly thread: EnvironmentThreadShell;
  readonly nowMs: number;
  readonly color?: string | undefined;
}) {
  const gt = useGT();
  const start = Date.parse(resolveThreadWorkingStartedAt(props.thread) ?? "");
  if (!Number.isFinite(start)) return null;
  const count = Math.floor(
    (toServerClock(props.thread.environmentId, props.nowMs) - start) / 60_000,
  );
  return (
    <AppText
      className="max-w-[42%] text-right text-xs font-t3-semibold"
      style={[GLIMMER_TABULAR_NUM_STYLE, props.color ? { color: props.color } : undefined]}
    >
      {count < 1
        ? gt("Less than a minute")
        : gt("{count, plural, one {{count} minute} other {{count} minutes}}", { count })}
    </AppText>
  );
}

function LuminousProgressBeam(props: {
  readonly startColor: string;
  readonly endColor: string;
  readonly trackColor: string;
}) {
  const rawId = useId().replaceAll(":", "");
  const gradId = `obsidian-beam-${rawId}`;
  return (
    <View
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      className="h-1.5 w-full overflow-hidden rounded-full"
      style={{ backgroundColor: props.trackColor }}
    >
      <Svg width="100%" height="100%" preserveAspectRatio="none" viewBox="0 0 100 6">
        <Defs>
          <LinearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="0%">
            <Stop offset="0%" stopColor={props.startColor} stopOpacity={0.28} />
            <Stop offset="58%" stopColor={props.startColor} stopOpacity={0.95} />
            <Stop offset="92%" stopColor={props.endColor} stopOpacity={1} />
            <Stop offset="100%" stopColor="#FFFFFF" stopOpacity={0.95} />
          </LinearGradient>
        </Defs>
        <Rect x="0" y="0" width="68" height="6" rx="3" fill={`url(#${gradId})`} />
      </Svg>
    </View>
  );
}

export interface HomeGlimmerHeroSectionProps {
  readonly nowMs: number;
  readonly appearance?: MobileThemeAppearance | undefined;
  readonly hostLabel?: string | null | undefined;
  readonly bentoSlot?: ReactNode;
  readonly getModel: (thread: EnvironmentThreadShell) => string;
  readonly attentionThreads: readonly EnvironmentThreadShell[];
  readonly subagentSummaryByParentKey?: ReadonlyMap<string, ThreadSubagentSummary>;
  readonly runningThreads: readonly EnvironmentThreadShell[];
  readonly getProject: (thread: EnvironmentThreadShell) => string;
  readonly getMachineLabel: (thread: EnvironmentThreadShell) => string;
  readonly onSelectThread: (thread: EnvironmentThreadShell) => void;
  readonly onStartNewTask?: (() => void) | undefined;
  readonly onViewAllSessions?: (() => void) | undefined;
  readonly onQuickReplyThread?:
    | ((thread: EnvironmentThreadShell, text: string) => Promise<void> | void)
    | undefined;
}

function ObsidianRunningTaskItem(props: {
  readonly thread: EnvironmentThreadShell;
  readonly nowMs: number;
  readonly featured: boolean;
  readonly extraRunningCount: number;
  readonly divider: boolean;
  readonly appearance: MobileThemeAppearance;
  readonly project: string;
  readonly machineLabel: string;
  readonly model: string;
  readonly onSelectThread: HomeGlimmerHeroSectionProps["onSelectThread"];
  readonly onViewAllSessions: HomeGlimmerHeroSectionProps["onViewAllSessions"];
  readonly onQuickReplyThread: HomeGlimmerHeroSectionProps["onQuickReplyThread"];
}) {
  const gt = useGT();
  const m = useMessages();
  const [replyOpen, setReplyOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [submitState, setSubmitState] = useState<"idle" | "submitting" | "failed">("idle");
  const submittingRef = useRef(false);
  const { thread } = props;
  const tokens = useGlimmerDepthTokens(props.appearance);
  const fallback = getGlimmerDepthTokens(props.appearance);

  const obsidianText = tokens.obsidianText ?? fallback.obsidianText;
  const obsidianTextSecondary = tokens.obsidianTextSecondary ?? fallback.obsidianTextSecondary;
  const obsidianTextMuted = tokens.obsidianTextMuted ?? fallback.obsidianTextMuted;
  const obsidianAccent = tokens.obsidianAccent ?? fallback.obsidianAccent;
  const obsidianBorder = tokens.obsidianBorder ?? fallback.obsidianBorder;
  const obsidianTrack = tokens.obsidianTrack ?? fallback.obsidianTrack;
  const obsidianBeamStart = tokens.obsidianBeamStart ?? fallback.obsidianBeamStart;
  const obsidianBeamEnd = tokens.obsidianBeamEnd ?? fallback.obsidianBeamEnd;
  const obsidianInputBg = tokens.obsidianInputBg ?? fallback.obsidianInputBg;
  const primaryBtnBg = tokens.obsidianActionPrimaryBg ?? fallback.obsidianActionPrimaryBg;
  const primaryBtnFg = tokens.obsidianActionPrimaryFg ?? fallback.obsidianActionPrimaryFg;
  const secondaryBtnBg = tokens.obsidianActionSecondaryBg ?? fallback.obsidianActionSecondaryBg;
  const secondaryBtnBorder =
    tokens.obsidianActionSecondaryBorder ?? fallback.obsidianActionSecondaryBorder;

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
  const metaLabel = formatHomeProjectMachineLabel(props.project, props.machineLabel);

  const toggleReply = () => {
    if (submitState === "submitting") return;
    void Haptics.selectionAsync().catch(() => undefined);
    setReplyOpen(!replyOpen);
  };

  const quickReplyTray = replyOpen ? (
    <View
      className="mt-3 flex-row items-center gap-1 rounded-2xl pl-3.5 pr-1"
      style={{
        backgroundColor: obsidianInputBg,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: obsidianBorder,
      }}
    >
      <TextInput
        editable={submitState !== "submitting"}
        onBlur={() => {
          if (!draft.trim() && submitState !== "submitting") setReplyOpen(false);
        }}
        autoFocus
        value={draft}
        onChangeText={setDraft}
        placeholder={gt("Add a note")}
        placeholderTextColor={obsidianTextMuted}
        accessibilityLabel={gt("Add a note")}
        returnKeyType="send"
        onSubmitEditing={() => void submit()}
        className="min-h-[46px] min-w-0 flex-1 text-base"
        style={{ color: obsidianText }}
      />
      <GlimmerPressable
        haptic="light"
        pressScale={0.94}
        accessibilityRole="button"
        accessibilityLabel={submitState === "failed" ? gt("Try again") : gt("Send quick reply")}
        disabled={!draft.trim() || submitState === "submitting"}
        onPress={() => void submit()}
        className="size-11 items-center justify-center rounded-full disabled:opacity-40"
      >
        <View
          className="size-8 items-center justify-center rounded-full"
          style={{ backgroundColor: draft.trim() ? primaryBtnBg : secondaryBtnBg }}
        >
          <SymbolView
            name="arrow.up"
            size={15}
            weight="semibold"
            tintColor={draft.trim() ? primaryBtnFg : obsidianTextMuted}
          />
        </View>
      </GlimmerPressable>
    </View>
  ) : null;

  const errorBanner =
    submitState === "failed" ? (
      <AppText
        accessibilityRole="alert"
        accessibilityLiveRegion="polite"
        className="mt-2 text-xs font-t3-medium"
        style={{ color: tokens.bad ?? fallback.bad }}
      >
        {gt("Failed to save the queued message.")}
      </AppText>
    ) : null;

  if (!props.featured) {
    return (
      <View
        className="px-4 py-2.5"
        style={{
          borderTopWidth: StyleSheet.hairlineWidth,
          borderTopColor: obsidianBorder,
        }}
      >
        <GlimmerPressable
          haptic="selection"
          pressScale={0.98}
          accessibilityRole="button"
          onPress={openThread}
          onLongPress={props.onQuickReplyThread ? toggleReply : undefined}
          accessibilityActions={
            props.onQuickReplyThread ? [{ name: "longpress", label: gt("Add a note") }] : undefined
          }
          onAccessibilityAction={({ nativeEvent }) => {
            if (nativeEvent.actionName === "longpress") toggleReply();
          }}
          className="min-h-[48px] flex-row items-center gap-3"
        >
          <View
            className="size-7 items-center justify-center rounded-full"
            style={{ backgroundColor: tokens.lampGlow ?? fallback.lampGlow }}
          >
            <IconActivity size={16} color={obsidianAccent} strokeWidth={2} />
          </View>
          <View className="min-w-0 flex-1 gap-0.5">
            <AppText
              numberOfLines={1}
              className="text-sm font-t3-semibold"
              style={{ color: obsidianText }}
            >
              {title}
            </AppText>
            <AppText numberOfLines={1} className="text-xs" style={{ color: obsidianTextMuted }}>
              {props.model ? `${metaLabel} · ${props.model}` : metaLabel}
            </AppText>
          </View>
          <LiveActivityLabel thread={thread} nowMs={props.nowMs} color={obsidianTextSecondary} />
        </GlimmerPressable>
        {quickReplyTray}
        {errorBanner}
      </View>
    );
  }

  return (
    <View className="p-4">
      <View className="flex-row items-center justify-between gap-2">
        <View className="flex-row items-center gap-2">
          <View
            className="size-7 items-center justify-center rounded-full"
            style={{ backgroundColor: tokens.lampGlow ?? fallback.lampGlow }}
          >
            <IconActivity size={16} color={obsidianAccent} strokeWidth={2.2} />
          </View>
          <AppText
            numberOfLines={1}
            className="text-xs font-t3-semibold"
            style={{ color: obsidianAccent }}
          >
            {gt("In progress")}
          </AppText>
          {props.extraRunningCount > 0 ? (
            <View className="rounded-full px-2 py-0.5" style={{ backgroundColor: secondaryBtnBg }}>
              <AppText
                className="text-[11px] font-t3-semibold"
                style={[GLIMMER_TABULAR_NUM_STYLE, { color: obsidianTextSecondary }]}
              >
                {`+${props.extraRunningCount}`}
              </AppText>
            </View>
          ) : null}
        </View>
        <LiveActivityLabel thread={thread} nowMs={props.nowMs} color={obsidianTextSecondary} />
      </View>

      <GlimmerPressable
        haptic="selection"
        pressScale={0.985}
        accessibilityRole="button"
        onPress={openThread}
        onLongPress={props.onQuickReplyThread ? toggleReply : undefined}
        accessibilityActions={
          props.onQuickReplyThread ? [{ name: "longpress", label: gt("Add a note") }] : undefined
        }
        onAccessibilityAction={({ nativeEvent }) => {
          if (nativeEvent.actionName === "longpress") toggleReply();
        }}
        className="mt-3 gap-1.5"
      >
        <AppText
          numberOfLines={2}
          style={{
            fontSize: 19,
            lineHeight: 25,
            fontWeight: "700",
            letterSpacing: -0.2,
            color: obsidianText,
          }}
        >
          {title}
        </AppText>
        <View className="flex-row items-center gap-2">
          <AppText
            numberOfLines={1}
            className="min-w-0 shrink text-xs font-t3-medium"
            style={{ color: obsidianTextSecondary }}
          >
            {metaLabel}
          </AppText>
          {props.model ? (
            <>
              <View className="h-3 w-px" style={{ backgroundColor: obsidianBorder }} />
              <AppText
                numberOfLines={1}
                className="min-w-0 shrink text-xs"
                style={{ color: obsidianTextMuted }}
              >
                {props.model}
              </AppText>
            </>
          ) : null}
        </View>
      </GlimmerPressable>

      <View className="mt-3.5">
        <LuminousProgressBeam
          startColor={obsidianBeamStart}
          endColor={obsidianBeamEnd}
          trackColor={obsidianTrack}
        />
      </View>

      {quickReplyTray}
      {errorBanner}

      <View className="mt-3.5 flex-row items-center gap-2.5">
        {props.onQuickReplyThread ? (
          <GlimmerPressable
            haptic="selection"
            accessibilityRole="button"
            accessibilityLabel={gt("Quick reply")}
            onPress={toggleReply}
            containerStyle={{ flex: 1 }}
            style={{
              minHeight: 44,
              borderRadius: 14,
              borderCurve: "continuous",
              backgroundColor: primaryBtnBg,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: 6,
              paddingHorizontal: 14,
            }}
          >
            <SymbolView
              name={replyOpen ? "xmark" : "text.bubble"}
              size={14}
              weight="semibold"
              tintColor={primaryBtnFg}
            />
            <AppText
              numberOfLines={1}
              className="text-sm font-t3-semibold"
              style={{ color: primaryBtnFg }}
            >
              {replyOpen ? gt("Cancel") : gt("Quick reply")}
            </AppText>
          </GlimmerPressable>
        ) : null}
        <GlimmerPressable
          haptic="selection"
          accessibilityRole="button"
          accessibilityLabel={gt("All sessions")}
          onPress={props.onViewAllSessions ?? openThread}
          containerStyle={{ flex: 1 }}
          style={{
            minHeight: 44,
            borderRadius: 14,
            borderCurve: "continuous",
            backgroundColor: secondaryBtnBg,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: secondaryBtnBorder,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "center",
            gap: 6,
            paddingHorizontal: 14,
          }}
        >
          <AppText
            numberOfLines={1}
            className="text-sm font-t3-medium"
            style={{ color: obsidianText }}
          >
            {gt("All sessions")}
          </AppText>
          <SymbolView name="chevron.right" size={11} tintColor={obsidianTextSecondary} />
        </GlimmerPressable>
      </View>
    </View>
  );
}

function ObsidianStandbyHeroCard(props: {
  readonly appearance: MobileThemeAppearance;
  readonly hostLabel?: string | null | undefined;
  readonly onStartNewTask?: (() => void) | undefined;
  readonly onViewAllSessions?: (() => void) | undefined;
}) {
  const gt = useGT();
  const tokens = useGlimmerDepthTokens(props.appearance);
  const fallback = getGlimmerDepthTokens(props.appearance);
  const obsidianText = tokens.obsidianText ?? fallback.obsidianText;
  const obsidianTextSecondary = tokens.obsidianTextSecondary ?? fallback.obsidianTextSecondary;
  const obsidianAccent = tokens.obsidianAccent ?? fallback.obsidianAccent;
  const primaryBtnBg = tokens.obsidianActionPrimaryBg ?? fallback.obsidianActionPrimaryBg;
  const primaryBtnFg = tokens.obsidianActionPrimaryFg ?? fallback.obsidianActionPrimaryFg;
  const secondaryBtnBg = tokens.obsidianActionSecondaryBg ?? fallback.obsidianActionSecondaryBg;
  const secondaryBtnBorder =
    tokens.obsidianActionSecondaryBorder ?? fallback.obsidianActionSecondaryBorder;

  return (
    <GlimmerObsidianSurface appearance={props.appearance} tokens={tokens}>
      <View className="p-4">
        <View className="flex-row items-center gap-2">
          <View
            className="size-7 items-center justify-center rounded-full"
            style={{ backgroundColor: tokens.lampGlow ?? fallback.lampGlow }}
          >
            <IconSunrise size={16} color={obsidianAccent} strokeWidth={2} />
          </View>
          <AppText
            numberOfLines={1}
            className="min-w-0 flex-1 text-xs font-t3-semibold"
            style={{ color: obsidianAccent }}
          >
            {props.hostLabel
              ? gt("{host} · Standing by", { host: props.hostLabel })
              : gt("Standing by")}
          </AppText>
        </View>

        <View className="mt-3 gap-1">
          <AppText
            numberOfLines={2}
            style={{
              fontSize: 20,
              lineHeight: 26,
              fontWeight: "700",
              letterSpacing: -0.25,
              color: obsidianText,
            }}
          >
            {gt("Ready for your next task")}
          </AppText>
          <AppText numberOfLines={2} className="text-sm" style={{ color: obsidianTextSecondary }}>
            {gt("Dispatch a new coding task directly to this machine.")}
          </AppText>
        </View>

        {props.onStartNewTask || props.onViewAllSessions ? (
          <View className="mt-4 flex-row items-center gap-2.5">
            {props.onStartNewTask ? (
              <GlimmerPressable
                haptic="light"
                accessibilityRole="button"
                accessibilityLabel={gt("New task")}
                onPress={props.onStartNewTask}
                containerStyle={{ flex: 1.15 }}
                style={{
                  minHeight: 44,
                  borderRadius: 14,
                  borderCurve: "continuous",
                  backgroundColor: primaryBtnBg,
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 6,
                  paddingHorizontal: 14,
                }}
              >
                <SymbolView name="plus" size={15} weight="semibold" tintColor={primaryBtnFg} />
                <AppText
                  numberOfLines={1}
                  className="text-sm font-t3-semibold"
                  style={{ color: primaryBtnFg }}
                >
                  {gt("New task")}
                </AppText>
              </GlimmerPressable>
            ) : null}
            {props.onViewAllSessions ? (
              <GlimmerPressable
                haptic="selection"
                accessibilityRole="button"
                accessibilityLabel={gt("All sessions")}
                onPress={props.onViewAllSessions}
                containerStyle={{ flex: 0.85 }}
                style={{
                  minHeight: 44,
                  borderRadius: 14,
                  borderCurve: "continuous",
                  backgroundColor: secondaryBtnBg,
                  borderWidth: StyleSheet.hairlineWidth,
                  borderColor: secondaryBtnBorder,
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 5,
                  paddingHorizontal: 12,
                }}
              >
                <AppText
                  numberOfLines={1}
                  className="text-sm font-t3-medium"
                  style={{ color: obsidianText }}
                >
                  {gt("All sessions")}
                </AppText>
                <SymbolView name="chevron.right" size={11} tintColor={obsidianTextSecondary} />
              </GlimmerPressable>
            ) : null}
          </View>
        ) : null}
      </View>
    </GlimmerObsidianSurface>
  );
}

export function HomeGlimmerHeroSection(props: HomeGlimmerHeroSectionProps) {
  const gt = useGT();
  const tokens = useGlimmerDepthTokens(props.appearance);
  const appearance = props.appearance ?? (tokens.isDark ? "dark" : "light");

  return (
    <View className="mx-4 mt-3">
      {props.runningThreads.length > 0 ? (
        <GlimmerObsidianSurface appearance={appearance} tokens={tokens}>
          {props.runningThreads.map((thread, index) => (
            <ObsidianRunningTaskItem
              key={scopedThreadKey(thread.environmentId, thread.id)}
              thread={thread}
              nowMs={props.nowMs}
              featured={index === 0}
              extraRunningCount={Math.max(0, props.runningThreads.length - 1)}
              divider={index < props.runningThreads.length - 1}
              appearance={appearance}
              project={props.getProject(thread)}
              machineLabel={props.getMachineLabel(thread)}
              model={props.getModel(thread)}
              onSelectThread={props.onSelectThread}
              onViewAllSessions={props.onViewAllSessions}
              onQuickReplyThread={props.onQuickReplyThread}
            />
          ))}
        </GlimmerObsidianSurface>
      ) : (
        <ObsidianStandbyHeroCard
          appearance={appearance}
          hostLabel={props.hostLabel}
          onStartNewTask={props.onStartNewTask}
          onViewAllSessions={props.onViewAllSessions}
        />
      )}

      {props.bentoSlot}

      {props.attentionThreads.length ? (
        <View className="mt-4 gap-2.5">
          <View className="flex-row items-center justify-between">
            <AppText
              accessibilityRole="header"
              className="text-base font-t3-semibold text-foreground"
            >
              {gt("Needs attention", { $context: "conversations waiting for you" })}
            </AppText>
            <View className="rounded-full bg-warning px-2 py-0.5">
              <AppText
                className="text-xs font-t3-semibold text-warning-foreground"
                style={GLIMMER_TABULAR_NUM_STYLE}
              >
                {props.attentionThreads.length}
              </AppText>
            </View>
          </View>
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
    </View>
  );
}
