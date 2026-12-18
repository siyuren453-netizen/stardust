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
import { Pressable, ScrollView, SectionList, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Path, Rect } from "react-native-svg";

import { RelativeTime } from "../../components/RelativeTime";
import { AppText as Text } from "../../components/ui/AppText";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { Button } from "../../components/ui/Button";
import { Chip } from "../../components/ui/Chip";
import { NeutralStatusMark } from "../../components/ui/NeutralStatusMark";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { cn } from "../../lib/cn";
import {
  GLIMMER_TABULAR_NUM_STYLE,
  getGlimmerDepthTokens,
  type GlimmerDepthTokens,
} from "../../lib/glimmerDepthSurface";
import type { MobileThemeAppearance } from "../../lib/mobileTheme";
import { useServerConfigs } from "../../state/entities";
import { useEnvironments } from "../../state/environments";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { formatEnvironmentQueryError } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentsWithScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { WorkspacePageBar } from "../layout/workspace/WorkspacePageBar";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { pushSettings } from "../settings/push-settings";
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

function RunSubject(props: {
  readonly environmentId: EnvironmentId;
  readonly subject: NonNullable<WorkflowRunNode["run"]["subject"]>;
}) {
  const openSubject = useWorkflowSubjectOpener(props.environmentId)(props.subject);
  const label = workflowSubjectLine(props.subject);
  if (!openSubject) return <Text className="pb-3 text-sm text-foreground-muted">{label}</Text>;
  return (
    <Pressable
      accessibilityRole="link"
      onPress={openSubject}
      className="min-h-11 justify-center self-start active:opacity-65"
    >
      <Text className="text-sm text-primary-text" numberOfLines={2}>
        {label}
      </Text>
    </Pressable>
  );
}

function RunRow(props: {
  readonly node: WorkflowRunNode;
  readonly appearance: MobileThemeAppearance;
  readonly tokens: GlimmerDepthTokens;
  readonly first: boolean;
  readonly last: boolean;
  readonly environmentId: EnvironmentId;
}) {
  const { run } = props.node;
  const m = useMessages();
  const navigation = useNavigation();
  const state = workflowRunState(props.node, m);
  const { tokens } = props;
  const statusKind =
    state.tone === "input" || state.tone === "failed"
      ? "approval"
      : state.tone === "working"
        ? "running"
        : "done";

  return (
    <View
      style={{
        paddingHorizontal: 16,
        backgroundColor: tokens.surfaceCard,
        borderTopLeftRadius: props.first ? 16 : 0,
        borderTopRightRadius: props.first ? 16 : 0,
        borderBottomLeftRadius: props.last ? 16 : 0,
        borderBottomRightRadius: props.last ? 16 : 0,
        ...(!props.first
          ? {
              borderTopWidth: StyleSheet.hairlineWidth,
              borderTopColor: tokens.hairline,
            }
          : {}),
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${run.title}, ${state.word}`}
        onPress={() =>
          navigation.navigate("WorkflowRun", {
            environmentId: props.environmentId,
            runId: run.runId,
          })
        }
        className="min-h-11 gap-1.5 py-3 active:opacity-65"
      >
        <Text numberOfLines={2} style={{ fontSize: 17, fontWeight: "500", color: tokens.t1 }}>
          {run.title}
        </Text>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <NeutralStatusMark kind={statusKind} appearance={props.appearance} size={13} />
          <Text numberOfLines={1} style={{ flex: 1, fontSize: 12, color: tokens.t3 }}>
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
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text numberOfLines={1} style={{ flex: 1, fontSize: 12, color: tokens.t3 }}>
            {workflowRunNow(props.node, m)}
          </Text>
          <Text style={[GLIMMER_TABULAR_NUM_STYLE, { fontSize: 12, color: tokens.t3 }]}>
            <RelativeTime timestamp={run.updatedAt} />
          </Text>
        </View>
      </Pressable>
      {run.subject ? (
        <RunSubject environmentId={props.environmentId} subject={run.subject} />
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
  const { themeVariables } = useAppearancePreferences();
  const tokens = getGlimmerDepthTokens(props.appearance, themeVariables);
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
          borderRadius: 16,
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
              fontSize: 17,
              fontWeight: "600",
              color: tokens.t1,
            }}
          >
            {props.enabled ? gt("No runs yet") : gt("Workflows are off")}
          </Text>
        </View>

        <Text style={{ fontSize: 13, lineHeight: 21, color: tokens.t2 }}>
          {props.enabled
            ? gt(
                "No workflow runs yet on this computer. Start one from a thread or desktop Workflows view to chain agents across stages.",
              )
            : gt(
                "Once turned on, chain multiple agents in stages on this computer to process split subtasks in parallel and merge results.",
              )}
        </Text>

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
  const { themeAppearance, themeVariables } = useAppearancePreferences();
  const tokens = getGlimmerDepthTokens(themeAppearance, themeVariables);
  const [showSkipped, setShowSkipped] = useState<ReadonlySet<EnvironmentId>>(new Set());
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
    connectedEnvironments[0]?.label ??
    environments[0]?.label ??
    gt("Remote", { $context: "machine location" });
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
    pushSettings(navigation, "SettingsLabs");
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
  const defaultTabs = withRuns.map(({ snapshot }) =>
    defaultWorkflowListTab(
      groupWorkflowRuns(snapshot.workflows, snapshot.runs, snapshot.questions),
    ),
  );
  const shown = tab ?? TAB_ORDER.find((candidate) => defaultTabs.includes(candidate)) ?? "all";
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

  const runSections = withRuns.map(({ environment, snapshot }) => {
    const visible = listedWorkflowRuns(snapshot.runs, showSkipped.has(environment.environmentId));
    const runs = workflowRunLists(
      groupWorkflowRuns(snapshot.workflows, visible.runs, snapshot.questions),
    )[shown];
    return {
      key: environment.environmentId,
      label: environment.label,
      skipped: visible.skipped,
      data:
        kind === null
          ? runs
          : runs.filter((node) => workflowRunAsksKind(snapshot.workflows, node, kind)),
    };
  });
  const hasError = sections.some(({ snapshot, error }) => snapshot === null && error !== null);
  const loading = !isReady || connectedEnvironments.length > 0;
  const showOnboardingCard =
    !hasError &&
    withRuns.length === 0 &&
    connectedEnvironments.length > 0 &&
    (!anyWorkflowsEnabled || settled);

  return (
    <View style={{ flex: 1, backgroundColor: tokens.bgCanvas }}>
      <WorkspacePageBar title={gt("Workflows")} subtitle={primaryHostLabel} />

      {showOnboardingCard ? (
        <ScreenScrollView
          contentInsetAdjustmentBehavior="automatic"
          maxContentWidth={null}
          contentContainerStyle={{ flexGrow: 1, paddingBottom: Math.max(insets.bottom, 16) }}
        >
          <WorkflowsDisabledCard
            appearance={themeAppearance}
            enabled={anyWorkflowsEnabled}
            canEnable={writableTargets.length > 0}
            enabling={enabling}
            onEnable={handleEnableWorkflows}
            onOpenLabs={handleOpenLabs}
          />
        </ScreenScrollView>
      ) : (
        <SectionList
          sections={runSections}
          renderScrollComponent={(scrollProps) => (
            <ScreenScrollView {...scrollProps} contentInsetAdjustmentBehavior="automatic" />
          )}
          stickySectionHeadersEnabled={false}
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{
            paddingHorizontal: 16,
            paddingTop: 4,
            paddingBottom: insets.bottom + 32,
          }}
          keyExtractor={(node) => node.run.runId}
          renderItem={({ item, index, section }) => (
            <RunRow
              node={item}
              environmentId={section.key}
              appearance={themeAppearance}
              tokens={tokens}
              first={index === 0}
              last={index === section.data.length - 1}
            />
          )}
          renderSectionHeader={({ section }) => (
            <View style={{ paddingTop: 12, gap: 6 }}>
              {environments.length > 1 ? (
                <Text className="text-xs text-foreground-muted">{section.label}</Text>
              ) : null}
              {section.data.length === 0 ? (
                <Text className="rounded-2xl bg-grouped-card px-4 py-6 text-center text-sm text-foreground-muted">
                  {kind === null ? m(NOTHING[shown]) : gt("No questions of this kind wait on you.")}
                </Text>
              ) : null}
            </View>
          )}
          renderSectionFooter={({ section }) =>
            shown === "all" && section.skipped > 0 ? (
              <Pressable
                accessibilityRole="button"
                className="min-h-11 items-center justify-center"
                onPress={() =>
                  setShowSkipped((current) => {
                    const next = new Set(current);
                    if (next.has(section.key)) next.delete(section.key);
                    else next.add(section.key);
                    return next;
                  })
                }
              >
                <Text className="text-sm text-primary-text">
                  {showSkipped.has(section.key)
                    ? gt("Hide skipped")
                    : gt("Show {count} skipped", { count: section.skipped })}
                </Text>
              </Pressable>
            ) : null
          }
          ListEmptyComponent={
            hasError ? undefined : (
              <View className="items-center gap-3 px-4 py-10">
                {loading ? <AppActivityIndicator size="small" /> : null}
                <Text className="text-center text-sm text-foreground-muted">
                  {loading ? gt("Loading…") : gt("No computer connected")}
                </Text>
                {!loading ? (
                  <Button label={gt("Labs settings")} tone="secondary" onPress={handleOpenLabs} />
                ) : null}
              </View>
            )
          }
          ListHeaderComponent={
            <View style={{ gap: 12 }}>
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
                            minHeight: 44,
                            paddingVertical: 7,
                            borderRadius: 11,
                            alignItems: "center",
                            justifyContent: "center",
                            paddingHorizontal: 6,
                            opacity: pressed ? 0.78 : 1,
                            backgroundColor: active ? tokens.segOn : "transparent",
                          })}
                        >
                          <Text
                            style={{
                              fontSize: 13,
                              textAlign: "center",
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
                        label={gt("All kinds", {
                          $context: "filter, every kind of workflow question",
                        })}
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
                </>
              ) : null}
            </View>
          }
        />
      )}
    </View>
  );
}
