import {
  defaultWorkflowListTab,
  groupWorkflowRuns,
  listedWorkflowRuns,
  workflowChip,
  workflowQuestionKinds,
  workflowRunAsksKind,
  workflowRunLists,
  workflowRunNow,
  workflowRunState,
  type WorkflowListTab,
  type WorkflowRunNode,
  type WorkflowRunTone,
} from "@t3tools/client-runtime/workflows";
import {
  AuthSettingsWriteScope,
  type EnvironmentId,
  type WorkflowRunsSnapshot,
} from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { useNavigation } from "@react-navigation/native";
import * as Haptics from "expo-haptics";
import { msg, useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Path, Rect } from "react-native-svg";

import { RelativeTime } from "../../components/RelativeTime";
import { AppText as Text } from "../../components/ui/AppText";
import { Chip } from "../../components/ui/Chip";
import { NeutralStatusMark } from "../../components/ui/NeutralStatusMark";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { cn } from "../../lib/cn";
import { GLIMMER_TABULAR_NUM_STYLE, getGlimmerDepthTokens } from "../../lib/glimmerDepthSurface";
import type { MobileThemeAppearance } from "../../lib/mobileTheme";
import { NativeStackScreenOptions } from "../../native/StackHeader";
import { useServerConfigs } from "../../state/entities";
import { useEnvironments } from "../../state/environments";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { formatEnvironmentQueryError } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentsWithScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { V3PageTopBar } from "../layout/workspace/WorkspaceDrawerContext";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { openSettings } from "../settings/settings-navigation";
import { useWorkflowSubjectOpener, workflowSubjectLine } from "./WorkflowSubject";

const TABS = [
  {
    value: "needs-you",
    label: msg("Needs you", { $context: "tab, workflow runs waiting on the user" }),
  },
  { value: "running", label: msg("Running", { $context: "tab, workflow runs under way" }) },
  { value: "all", label: msg("All", { $context: "tab, all workflow runs" }) },
] as const satisfies ReadonlyArray<{ readonly value: WorkflowListTab; readonly label: string }>;

const NOTHING: Record<WorkflowListTab, string> = {
  "needs-you": msg("Nothing waits on you."),
  running: msg("Nothing is running."),
  all: msg("No runs yet."),
};

export const WORKFLOW_TONE_CLASS: Record<WorkflowRunTone, string> = {
  input: "text-warning-foreground",
  failed: "text-danger-foreground",
  working: "text-primary",
  quiet: "text-foreground-muted",
  done: "text-foreground-muted",
};

// The same few colours every time for one workflow, so a list is read by its marks.
const CHIP_CLASS = [
  "bg-primary/15 text-primary",
  "bg-warning/20 text-warning-foreground",
  "bg-danger/15 text-danger-foreground",
  "bg-subtle-strong text-foreground-secondary",
  "bg-foreground/10 text-foreground",
] as const;

export function WorkflowChip(props: { readonly name: string }) {
  const chip = workflowChip(props.name);
  const [surface, text] = (CHIP_CLASS[chip.tone % CHIP_CLASS.length] ?? CHIP_CLASS[0]).split(" ");
  return (
    <View className={cn("h-5 w-6 items-center justify-center rounded-md", surface)}>
      <Text className={cn("font-t3-bold text-3xs", text)}>{chip.letters}</Text>
    </View>
  );
}

function WorkflowGlyph(props: { readonly color: string; readonly size?: number }) {
  const size = props.size ?? 20;
  return (
    <Svg width={size} height={size} viewBox="0 0 20 20" fill="none">
      <Rect
        x={2.5}
        y={3}
        width={5.5}
        height={4.8}
        rx={1.4}
        stroke={props.color}
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Rect
        x={12}
        y={12.2}
        width={5.5}
        height={4.8}
        rx={1.4}
        stroke={props.color}
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Rect
        x={12}
        y={3}
        width={5.5}
        height={4.8}
        rx={1.4}
        stroke={props.color}
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Path
        d="M8 5.4h4M5.2 7.8v6.8H12"
        stroke={props.color}
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

function RunRow(props: {
  readonly node: WorkflowRunNode;
  readonly appearance: MobileThemeAppearance;
  readonly separated: boolean;
  readonly onOpen: () => void;
  /** Null when the run has no subject, or one this device cannot open. */
  readonly onOpenSubject: (() => void) | null;
}) {
  const { run } = props.node;
  const m = useMessages();
  const state = workflowRunState(props.node, m);
  const tokens = getGlimmerDepthTokens(props.appearance);
  const statusKind =
    state.tone === "input" || state.tone === "failed"
      ? "approval"
      : state.tone === "working"
        ? "running"
        : "done";

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${run.title}, ${state.word}`}
      onPress={props.onOpen}
      style={({ pressed }) => ({
        paddingVertical: 12,
        gap: 6,
        opacity: pressed ? 0.72 : 1,
        ...(props.separated
          ? {
              borderTopWidth: StyleSheet.hairlineWidth,
              borderTopColor: tokens.hairline,
            }
          : {}),
      })}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <NeutralStatusMark kind={statusKind} appearance={props.appearance} size={13} />
        <Text numberOfLines={1} style={{ flex: 1, fontSize: 12.5, color: tokens.t3 }}>
          {run.workflow}
        </Text>
        <Text
          style={{
            fontSize: 12,
            fontWeight: state.tone === "failed" || state.tone === "input" ? "500" : "400",
            color: state.tone === "failed" ? tokens.paceOverText : tokens.t2,
          }}
        >
          {state.word}
        </Text>
      </View>
      <Text numberOfLines={1} style={{ fontSize: 15, fontWeight: "500", color: tokens.t1 }}>
        {run.title}
      </Text>
      {run.subject === undefined ? null : (
        <Pressable
          accessibilityRole="link"
          disabled={props.onOpenSubject === null}
          onPress={props.onOpenSubject ?? undefined}
          hitSlop={6}
          style={{ alignSelf: "flex-start" }}
        >
          <Text
            numberOfLines={1}
            style={{
              fontSize: 12.5,
              color: props.onOpenSubject === null ? tokens.t2 : tokens.accent,
            }}
          >
            {workflowSubjectLine(run.subject)}
          </Text>
        </Pressable>
      )}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Text numberOfLines={1} style={{ flex: 1, fontSize: 12.5, color: tokens.t3 }}>
          {workflowRunNow(props.node, m)}
        </Text>
        <Text style={[GLIMMER_TABULAR_NUM_STYLE, { fontSize: 12, color: tokens.t3 }]}>
          <RelativeTime timestamp={run.updatedAt} />
        </Text>
      </View>
    </Pressable>
  );
}

/** One environment's runs in the picked list. */
function EnvironmentRuns(props: {
  readonly environmentId: EnvironmentId;
  readonly label: string | null;
  readonly snapshot: WorkflowRunsSnapshot;
  readonly tab: WorkflowListTab;
  readonly appearance: MobileThemeAppearance;
  /** The kind of question to narrow Needs you to; null for every run in it. */
  readonly kind: string | null;
}) {
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const tokens = getGlimmerDepthTokens(props.appearance);
  const subjectOpener = useWorkflowSubjectOpener(props.environmentId);
  const [showSkipped, setShowSkipped] = useState(false);
  const { snapshot, tab } = props;
  const visible = listedWorkflowRuns(snapshot.runs, showSkipped);
  const inTab = workflowRunLists(
    groupWorkflowRuns(snapshot.workflows, visible.runs, snapshot.questions),
  )[tab];
  const kind = tab === "needs-you" ? props.kind : null;
  const listed =
    kind === null
      ? inTab
      : inTab.filter((node) => workflowRunAsksKind(snapshot.workflows, node, kind));
  return (
    <View style={{ gap: 7 }}>
      {props.label === null ? null : (
        <Text style={{ paddingHorizontal: 2, fontSize: 12.5, color: tokens.t3 }}>
          {props.label}
        </Text>
      )}
      <View
        style={{
          backgroundColor: tokens.surfaceCard,
          borderRadius: 18,
          paddingHorizontal: 14,
          paddingVertical: 2,
        }}
      >
        {listed.length === 0 ? (
          <Text
            style={{ paddingVertical: 18, textAlign: "center", fontSize: 13.5, color: tokens.t3 }}
          >
            {kind === null ? m(NOTHING[tab]) : gt("No questions of this kind wait on you.")}
          </Text>
        ) : (
          listed.map((node, index) => (
            <RunRow
              key={node.run.runId}
              node={node}
              appearance={props.appearance}
              separated={index > 0}
              onOpenSubject={
                node.run.subject === undefined ? null : subjectOpener(node.run.subject)
              }
              onOpen={() =>
                navigation.navigate("WorkflowRun", {
                  environmentId: props.environmentId,
                  runId: node.run.runId,
                })
              }
            />
          ))
        )}
      </View>
      {tab === "all" && visible.skipped > 0 ? (
        <Pressable
          accessibilityRole="button"
          style={{ alignItems: "center", paddingVertical: 8 }}
          onPress={() => setShowSkipped(!showSkipped)}
        >
          <Text style={{ fontSize: 12.5, color: tokens.t3 }}>
            {showSkipped
              ? gt("Hide skipped")
              : gt("Show {count} skipped", { count: visible.skipped })}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const TAB_ORDER: ReadonlyArray<WorkflowListTab> = ["needs-you", "running", "all"];

/** What waits on a person in each environment, as the kinds of question are counted from. */
const needsYouSources = (snapshots: ReadonlyArray<WorkflowRunsSnapshot>) =>
  snapshots.map((snapshot) => ({
    workflows: snapshot.workflows,
    nodes: workflowRunLists(
      groupWorkflowRuns(
        snapshot.workflows,
        listedWorkflowRuns(snapshot.runs, false).runs,
        snapshot.questions,
      ),
    )["needs-you"],
  }));

export function WorkflowsDisabledCard(props: {
  readonly appearance: MobileThemeAppearance;
  readonly enabled: boolean;
  readonly canEnable: boolean;
  readonly enabling: boolean;
  readonly onEnable: () => void;
  readonly onOpenLabs: () => void;
}) {
  const gt = useGT();
  const tokens = getGlimmerDepthTokens(props.appearance);
  const bullets = [
    gt("Automatically split multi-file reviews and multi-module edits into parallel tasks"),
    gt("Hand off previous stage results automatically"),
    gt("Turn off anytime in Settings → Labs"),
  ];

  return (
    <View
      style={{
        flex: 1,
        justifyContent: "center",
        padding: 16,
      }}
    >
      <View
        style={{
          backgroundColor: tokens.surfaceCard,
          borderRadius: 24,
          paddingTop: 24,
          paddingHorizontal: 20,
          paddingBottom: 20,
          gap: 16,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          <View
            style={{
              width: 42,
              height: 42,
              borderRadius: 12,
              backgroundColor: tokens.surfaceSubtle,
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
            }}
          >
            <WorkflowGlyph color={tokens.t1} size={20} />
          </View>
          <Text
            style={{
              flex: 1,
              fontSize: 19,
              fontWeight: "600",
              color: tokens.t1,
            }}
          >
            {props.enabled ? gt("Workflows are on") : gt("Workflows are off")}
          </Text>
        </View>

        <Text style={{ fontSize: 14.5, lineHeight: 22.6, color: tokens.t2 }}>
          {props.enabled
            ? gt(
                "No workflow runs yet on this computer. Start one from a thread or desktop Workflows view to chain agents across stages.",
              )
            : gt(
                "Once turned on, chain multiple agents in stages on this computer to process split subtasks in parallel and merge results.",
              )}
        </Text>

        <View
          style={{
            paddingVertical: 12,
            borderTopWidth: StyleSheet.hairlineWidth,
            borderBottomWidth: StyleSheet.hairlineWidth,
            borderColor: tokens.hairline,
            gap: 9,
          }}
        >
          {bullets.map((line) => (
            <View key={line} style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <NeutralStatusMark kind="done" appearance={props.appearance} size={13} />
              <Text style={{ flex: 1, fontSize: 14, lineHeight: 20, color: tokens.t2 }}>
                {line}
              </Text>
            </View>
          ))}
        </View>

        <View style={{ gap: 8 }}>
          {!props.enabled ? (
            <Pressable
              accessibilityRole="button"
              disabled={!props.canEnable || props.enabling}
              onPress={props.onEnable}
              style={({ pressed }) => ({
                width: "100%",
                minHeight: 46,
                borderRadius: 14,
                backgroundColor: tokens.accent,
                alignItems: "center",
                justifyContent: "center",
                opacity: !props.canEnable || props.enabling ? 0.5 : pressed ? 0.85 : 1,
              })}
            >
              <Text style={{ fontSize: 15, fontWeight: "500", color: tokens.accentFg }}>
                {props.enabling ? gt("Enabling…") : gt("Enable workflows")}
              </Text>
            </Pressable>
          ) : null}

          <Pressable
            accessibilityRole="button"
            onPress={props.onOpenLabs}
            style={({ pressed }) => ({
              width: "100%",
              minHeight: 46,
              borderRadius: 14,
              backgroundColor: tokens.surfaceSubtle,
              alignItems: "center",
              justifyContent: "center",
              opacity: pressed ? 0.78 : 1,
            })}
          >
            <Text style={{ fontSize: 15, fontWeight: "500", color: tokens.t1 }}>
              {gt("Labs settings")}
            </Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

/** The Workflows page: follows 手机-13-工作流 when off, and shows grouped live runs when enabled. */
export function WorkflowsScreen() {
  const { environments, isReady } = useEnvironments();
  const serverConfigs = useServerConfigs();
  const { themeAppearance } = useAppearancePreferences();
  const tokens = getGlimmerDepthTokens(themeAppearance);
  const isDark = themeAppearance === "dark";
  const navigation = useNavigation();
  const [tab, setTab] = useState<WorkflowListTab | null>(null);
  const [enabling, setEnabling] = useState(false);
  const insets = useSafeAreaInsets();
  const gt = useGT();
  const m = useMessages();
  const live = useAtomValue(
    serverEnvironment.workflowsLiveAcross(
      JSON.stringify(environments.map((environment) => environment.environmentId)),
    ),
  );
  const preferences = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    label: "workflowsEnabled toggle",
    reportFailure: true,
  });

  const connectedEnvironments = environments.filter(
    (environment) => environment.connection.phase === "connected",
  );
  const writableEnvironments = useEnvironmentsWithScope(
    connectedEnvironments,
    AuthSettingsWriteScope,
  );
  const primaryHostLabel =
    connectedEnvironments[0]?.label ?? environments[0]?.label ?? gt("This computer");
  const anyWorkflowsEnabled = connectedEnvironments.some(
    (environment) =>
      serverConfigs.get(environment.environmentId)?.settings.workflowsEnabled === true,
  );
  const writableTargets = connectedEnvironments.filter((environment) =>
    writableEnvironments.has(environment.environmentId),
  );

  const handleEnableWorkflows = () => {
    if (writableTargets.length === 0 || enabling) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    setEnabling(true);
    void Promise.all(
      writableTargets.map((environment) =>
        updateSettings({
          environmentId: environment.environmentId,
          input: { patch: { workflowsEnabled: true } },
        }),
      ),
    ).finally(() => {
      setEnabling(false);
    });
  };

  const handleOpenLabs = () => {
    void Haptics.selectionAsync();
    openSettings(navigation, "SettingsLabs");
  };

  const sections = environments.map((environment) => {
    const result = live.find((entry) => entry.environmentId === environment.environmentId)?.result;
    return {
      environment,
      snapshot: result === undefined ? null : Option.getOrNull(AsyncResult.value(result)),
      error: result?._tag === "Failure" ? formatEnvironmentQueryError(result.cause, m) : null,
    };
  });
  const withRuns = sections.flatMap(({ environment, snapshot }) =>
    snapshot !== null && snapshot.runs.length > 0 ? [{ environment, snapshot }] : [],
  );
  const settled = sections.every(({ snapshot, error }) => snapshot !== null || error !== null);
  const opening =
    TAB_ORDER.find((candidate) =>
      withRuns.some(
        ({ snapshot }) =>
          defaultWorkflowListTab(
            groupWorkflowRuns(snapshot.workflows, snapshot.runs, snapshot.questions),
          ) === candidate,
      ),
    ) ?? "all";
  const shown = tab ?? opening;
  const kind =
    shown === "needs-you" && AsyncResult.isSuccess(preferences)
      ? (preferences.value.workflowQuestionKind ?? null)
      : null;
  const kinds =
    shown === "needs-you"
      ? workflowQuestionKinds(needsYouSources(withRuns.map(({ snapshot }) => snapshot)), kind)
      : [];
  const pickKind = (next: string | undefined) => {
    setTab("needs-you");
    void savePreferences({ workflowQuestionKind: next });
  };

  const activePillStyle = isDark
    ? {
        backgroundColor: "#232C3B",
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: "rgba(255, 255, 255, 0.08)",
      }
    : {
        backgroundColor: tokens.surfaceCardSolid,
        shadowColor: "#0F1724",
        shadowOpacity: 0.08,
        shadowRadius: 4,
        shadowOffset: { width: 0, height: 1 },
        elevation: 1,
      };

  const showOnboardingCard =
    (isReady && environments.length === 0) ||
    (connectedEnvironments.length > 0 && !anyWorkflowsEnabled && withRuns.length === 0) ||
    (anyWorkflowsEnabled && withRuns.length === 0 && settled);

  return (
    <View style={{ flex: 1, backgroundColor: tokens.bgCanvas }}>
      <NativeStackScreenOptions options={{ headerShown: false }} />
      <V3PageTopBar
        title={gt("Workflows")}
        trailing={
          <Text
            numberOfLines={1}
            style={{
              fontSize: 13,
              color: tokens.t3,
              paddingRight: 6,
              maxWidth: 130,
            }}
          >
            {primaryHostLabel}
          </Text>
        }
      />

      {showOnboardingCard ? (
        <View style={{ flex: 1, paddingBottom: Math.max(insets.bottom, 16) }}>
          <WorkflowsDisabledCard
            appearance={themeAppearance}
            enabled={anyWorkflowsEnabled}
            canEnable={writableTargets.length > 0}
            enabling={enabling}
            onEnable={handleEnableWorkflows}
            onOpenLabs={handleOpenLabs}
          />
        </View>
      ) : (
        <ScreenScrollView
          contentInsetAdjustmentBehavior="never"
          contentContainerStyle={{
            paddingHorizontal: 16,
            paddingTop: 4,
            gap: 14,
            paddingBottom: insets.bottom + 32,
          }}
        >
          {sections.flatMap(({ environment, snapshot, error }) =>
            snapshot === null && error !== null
              ? [
                  <Text
                    key={`error:${environment.environmentId}`}
                    style={{ fontSize: 13, color: tokens.paceOverText }}
                  >
                    {environments.length > 1 ? `${environment.label}: ${error}` : error}
                  </Text>,
                ]
              : [],
          )}

          {withRuns.length > 0 ? (
            <>
              <View
                accessibilityRole="tablist"
                style={{
                  flexDirection: "row",
                  gap: 4,
                  padding: 4,
                  borderRadius: 15,
                  backgroundColor: tokens.surfaceSubtle,
                }}
              >
                {TABS.map((option) => {
                  const active = shown === option.value;
                  return (
                    <Pressable
                      key={option.value}
                      accessibilityRole="tab"
                      accessibilityState={{ selected: active }}
                      hitSlop={{ top: 4, bottom: 4 }}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        setTab(option.value);
                      }}
                      style={({ pressed }) => ({
                        flex: 1,
                        minHeight: 40,
                        paddingVertical: 7,
                        borderRadius: 11,
                        alignItems: "center",
                        justifyContent: "center",
                        paddingHorizontal: 6,
                        opacity: pressed ? 0.78 : 1,
                        ...(active ? activePillStyle : {}),
                      })}
                    >
                      <Text
                        numberOfLines={1}
                        maxFontSizeMultiplier={1.25}
                        style={{
                          fontSize: 13,
                          fontWeight: active ? "500" : "400",
                          color: active ? tokens.t1 : tokens.t2,
                        }}
                      >
                        {m(option.label)}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              {kinds.length === 0 ? null : (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{ gap: 8 }}
                >
                  <Chip
                    label={gt("All kinds", { $context: "filter, every kind of workflow question" })}
                    selected={kind === null}
                    onPress={() => pickKind(undefined)}
                  />
                  {kinds.map((candidate) => (
                    <Chip
                      key={candidate.kind}
                      label={`${
                        candidate.label ??
                        gt("Other", { $context: "workflow questions that have no kind" })
                      } ${candidate.count}`}
                      selected={kind === candidate.kind}
                      onPress={() => pickKind(candidate.kind)}
                    />
                  ))}
                </ScrollView>
              )}

              {withRuns.map(({ environment, snapshot }) => (
                <EnvironmentRuns
                  key={environment.environmentId}
                  environmentId={environment.environmentId}
                  label={environments.length > 1 ? environment.label : null}
                  snapshot={snapshot}
                  tab={shown}
                  appearance={themeAppearance}
                  kind={kind}
                />
              ))}
            </>
          ) : null}
        </ScreenScrollView>
      )}
    </View>
  );
}
