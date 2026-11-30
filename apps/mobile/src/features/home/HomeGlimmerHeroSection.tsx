import type { MenuAction } from "@react-native-menu/menu";
import { toServerClock } from "@t3tools/client-runtime/clock";
import { resolveThreadWorkingStartedAt } from "@t3tools/client-runtime/state/models";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import { isThreadWorking } from "@t3tools/client-runtime/state/thread-inbox";
import type { EnvironmentId } from "@t3tools/contracts";
import { formatModelSlugName } from "@t3tools/shared/model";
import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { memo, useMemo } from "react";
import { Pressable, Text as RNText, View } from "react-native";

import { GlimmerLampDot } from "../../components/ui/GlimmerLampDot";
import { Menu } from "../../components/ui/Menu";
import { useAppActive } from "../../lib/appState";
import {
  GLIMMER_TABULAR_NUM_STYLE,
  formatGlimmerClockDuration,
  getGlimmerDepthTokens,
  getGlimmerHeroTimerStyle,
} from "../../lib/glimmerDepthSurface";
import type { MobileThemeAppearance } from "../../lib/mobileTheme";
import { scopedProjectKey } from "../../lib/scopedEntities";
import type { ThreadRowProviderInstance } from "../threads/thread-provider-instance";
import type { ThreadListV2ListItem } from "../threads/threadListV2";
import { useVisibleSecondClock } from "../threads/use-visible-second-clock";

export function isGlimmerAttentionThread(
  thread: Pick<
    EnvironmentThreadShell,
    | "hasPendingApprovals"
    | "hasPendingUserInput"
    | "pendingSubagentRequest"
    | "interactionMode"
    | "hasActionableProposedPlan"
    | "pendingGuestMessageCount"
  >,
): boolean {
  return (
    thread.hasPendingApprovals ||
    thread.hasPendingUserInput ||
    thread.pendingSubagentRequest != null ||
    (thread.interactionMode === "plan" && thread.hasActionableProposedPlan) ||
    (thread.pendingGuestMessageCount ?? 0) > 0
  );
}

export function isGlimmerRunningThread(
  thread: Pick<
    EnvironmentThreadShell,
    | "hasPendingApprovals"
    | "hasPendingUserInput"
    | "pendingSubagentRequest"
    | "interactionMode"
    | "hasActionableProposedPlan"
    | "pendingGuestMessageCount"
    | "latestRun"
    | "runtime"
  >,
): boolean {
  return !isGlimmerAttentionThread(thread) && isThreadWorking(thread);
}

export interface HomeGlimmerHeroPartition {
  readonly attentionThreads: ReadonlyArray<EnvironmentThreadShell>;
  readonly runningThreads: ReadonlyArray<EnvironmentThreadShell>;
  readonly heroItemKeys: ReadonlySet<string>;
}

export function extractHomeGlimmerHeroThreads(
  items: ReadonlyArray<ThreadListV2ListItem>,
): HomeGlimmerHeroPartition {
  const attentionThreads: EnvironmentThreadShell[] = [];
  const runningThreads: EnvironmentThreadShell[] = [];
  const heroItemKeys = new Set<string>();

  for (const item of items) {
    if (item.type !== "v2-thread" || item.item.variant !== "card") continue;
    const thread = item.item.thread;
    if (isGlimmerAttentionThread(thread)) {
      attentionThreads.push(thread);
      heroItemKeys.add(item.key);
    } else if (isGlimmerRunningThread(thread)) {
      runningThreads.push(thread);
      heroItemKeys.add(item.key);
    }
  }

  return {
    attentionThreads,
    runningThreads,
    heroItemKeys,
  };
}

export function resolveGlimmerHeroStartedAtMs(
  thread: Pick<EnvironmentThreadShell, "latestRun" | "runtime">,
): number | null {
  const candidates = [
    resolveThreadWorkingStartedAt(thread),
    thread.latestRun?.startedAt ?? null,
    thread.latestRun?.requestedAt ?? null,
    thread.runtime?.updatedAt ?? null,
  ];
  for (const candidate of candidates) {
    if (candidate == null) continue;
    const parsed = Date.parse(candidate);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

const GlimmerHeroLiveClock = memo(function GlimmerHeroLiveClock(props: {
  readonly environmentId: EnvironmentId;
  readonly startedAtMs: number | null;
  readonly visible: boolean;
  readonly appearance: MobileThemeAppearance;
  readonly size: "large" | "compact";
}) {
  const appActive = useAppActive();
  const active = props.visible && appActive && props.startedAtMs !== null;
  const nowMs = useVisibleSecondClock(active);
  const elapsedMs =
    props.startedAtMs === null
      ? 0
      : Math.max(0, toServerClock(props.environmentId, nowMs) - props.startedAtMs);

  return (
    <RNText numberOfLines={1} style={getGlimmerHeroTimerStyle(props.appearance, props.size)}>
      {formatGlimmerClockDuration(elapsedMs)}
    </RNText>
  );
});

function resolveHeroProjectLabel(
  project: EnvironmentProject | null,
  noProjectLabel: string,
): string {
  if (project === null || project.isScratch === true || project.title === "No project") {
    return noProjectLabel;
  }
  return project.title;
}

function resolveHeroModelDisplayName(
  thread: EnvironmentThreadShell,
  providerInstance: ThreadRowProviderInstance | null,
): string | null {
  const modelSlug = thread.modelSelection.model.trim();
  if (modelSlug.length > 0) {
    return formatModelSlugName(modelSlug);
  }
  const providerName = providerInstance?.displayName.trim() ?? "";
  return providerName.length > 0 ? providerName : null;
}

export interface HomeGlimmerHeroSectionProps {
  readonly visible: boolean;
  readonly appearance: MobileThemeAppearance;
  readonly attentionThreads: ReadonlyArray<EnvironmentThreadShell>;
  readonly runningThreads: ReadonlyArray<EnvironmentThreadShell>;
  readonly allThreads: ReadonlyArray<EnvironmentThreadShell>;
  readonly projectByKey: ReadonlyMap<string, EnvironmentProject>;
  readonly resolveProviderInstance: (
    thread: EnvironmentThreadShell,
  ) => ThreadRowProviderInstance | null;
  readonly environmentLabelById: ReadonlyMap<EnvironmentId, string>;
  readonly settlementEnvironmentIds: ReadonlySet<EnvironmentId>;
  readonly onSelectThread: (thread: EnvironmentThreadShell) => void;
  readonly onRenameThread: (thread: EnvironmentThreadShell) => void;
  readonly onSettleThread: (thread: EnvironmentThreadShell) => Promise<boolean>;
  readonly onDeleteThread: (thread: EnvironmentThreadShell) => void;
}

export const HomeGlimmerHeroSection = memo(function HomeGlimmerHeroSection(
  props: HomeGlimmerHeroSectionProps,
) {
  const gt = useGT();
  const tokens = getGlimmerDepthTokens(props.appearance);
  const noProjectLabel = gt("No project");

  const activeSubagentCountByParentKey = useMemo(() => {
    const counts = new Map<string, number>();
    for (const candidate of props.allThreads) {
      if (
        candidate.archivedAt !== null ||
        candidate.lineage.relationshipToParent !== "subagent" ||
        candidate.lineage.parentThreadId === null ||
        !isThreadWorking(candidate)
      ) {
        continue;
      }
      const parentKey = `${candidate.environmentId}:${candidate.lineage.parentThreadId}`;
      counts.set(parentKey, (counts.get(parentKey) ?? 0) + 1);
    }
    return counts;
  }, [props.allThreads]);

  if (props.attentionThreads.length === 0 && props.runningThreads.length === 0) {
    return null;
  }

  const buildMenuActions = (thread: EnvironmentThreadShell): MenuAction[] => [
    ...(props.settlementEnvironmentIds.has(thread.environmentId)
      ? [
          {
            id: "settle",
            title: gt("Settle", { $context: "verb, thread action" }),
            image: "checkmark",
          } satisfies MenuAction,
        ]
      : []),
    {
      id: "rename",
      title: gt("Rename", { $context: "verb, thread action" }),
      image: "square.and.pencil",
    },
    {
      id: "delete",
      title: gt("Delete", { $context: "verb, thread action" }),
      image: "trash",
      attributes: { destructive: true },
    },
  ];

  const handleMenuAction = (thread: EnvironmentThreadShell, eventId: string) => {
    if (eventId === "settle") {
      void props.onSettleThread(thread);
      return;
    }
    if (eventId === "rename") {
      props.onRenameThread(thread);
      return;
    }
    if (eventId === "delete") {
      props.onDeleteThread(thread);
    }
  };

  const resolveProjectText = (thread: EnvironmentThreadShell) => {
    const project =
      props.projectByKey.get(scopedProjectKey(thread.environmentId, thread.projectId)) ?? null;
    const base = resolveHeroProjectLabel(project, noProjectLabel);
    const envLabel = props.environmentLabelById.get(thread.environmentId) ?? null;
    return envLabel ? `${base} · ${envLabel}` : base;
  };

  const resolveSecondaryMeta = (thread: EnvironmentThreadShell): string | null => {
    const modelName = resolveHeroModelDisplayName(thread, props.resolveProviderInstance(thread));
    const parentKey = `${thread.environmentId}:${thread.id}`;
    const childCount = activeSubagentCountByParentKey.get(parentKey) ?? 0;
    const subagentCount = childCount > 0 ? childCount : thread.pendingBackgroundTasks.length;

    if (modelName && subagentCount > 0) {
      return gt("{model} 和 {count} 个子任务", { model: modelName, count: subagentCount });
    }
    if (modelName) return modelName;
    if (subagentCount > 0) {
      return gt("{count} 个子任务", { count: subagentCount });
    }
    return null;
  };

  const singleRunningThread = props.runningThreads.length === 1 ? props.runningThreads[0]! : null;

  return (
    <View>
      {props.attentionThreads.map((thread) => {
        const projectText = resolveProjectText(thread);
        return (
          <Menu
            key={`ask:${thread.environmentId}:${thread.id}`}
            actions={buildMenuActions(thread)}
            onPressAction={({ nativeEvent }) => handleMenuAction(thread, nativeEvent.event)}
            shouldOpenOnLongPress
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${gt("等你确认")}，${thread.title}`}
              onPress={() => {
                void Haptics.selectionAsync();
                props.onSelectThread(thread);
              }}
              style={({ pressed }) => ({
                marginHorizontal: 16,
                marginTop: 18,
                borderRadius: 26,
                paddingTop: 15,
                paddingBottom: 16,
                paddingHorizontal: 20,
                backgroundColor: tokens.inv,
                opacity: pressed ? 0.78 : 1,
              })}
            >
              <View
                style={{
                  height: 30,
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                }}
              >
                <RNText
                  style={{
                    fontSize: 13,
                    lineHeight: 18,
                    fontWeight: "600",
                    letterSpacing: 0.2,
                    color: tokens.invInk2,
                    includeFontPadding: false,
                  }}
                >
                  {gt("等你确认")}
                </RNText>
                <View
                  style={{
                    height: 30,
                    paddingHorizontal: 13,
                    borderRadius: 15,
                    backgroundColor: tokens.invInk,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <RNText
                    style={{
                      fontSize: 13,
                      lineHeight: 18,
                      fontWeight: "600",
                      color: tokens.inv,
                      includeFontPadding: false,
                    }}
                  >
                    {gt("去处理")}
                  </RNText>
                </View>
              </View>
              <RNText
                numberOfLines={2}
                style={{
                  marginTop: 6,
                  fontSize: 17,
                  lineHeight: 23,
                  fontWeight: "600",
                  color: tokens.invInk,
                  includeFontPadding: false,
                }}
              >
                {thread.title}
              </RNText>
              <RNText
                numberOfLines={1}
                style={{
                  marginTop: 5,
                  fontSize: 13,
                  lineHeight: 18,
                  fontWeight: "500",
                  color: tokens.invInk2,
                  includeFontPadding: false,
                }}
              >
                {projectText}
              </RNText>
            </Pressable>
          </Menu>
        );
      })}

      {singleRunningThread !== null ? (
        <Menu
          actions={buildMenuActions(singleRunningThread)}
          onPressAction={({ nativeEvent }) =>
            handleMenuAction(singleRunningThread, nativeEvent.event)
          }
          shouldOpenOnLongPress
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${gt("运行中")}，${singleRunningThread.title}`}
            onPress={() => {
              void Haptics.selectionAsync();
              props.onSelectThread(singleRunningThread);
            }}
            style={({ pressed }) => ({
              paddingHorizontal: 20,
              paddingTop: 20,
              opacity: pressed ? 0.6 : 1,
            })}
          >
            <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 12 }}>
              <GlimmerHeroLiveClock
                environmentId={singleRunningThread.environmentId}
                startedAtMs={resolveGlimmerHeroStartedAtMs(singleRunningThread)}
                visible={props.visible}
                appearance={props.appearance}
                size="large"
              />
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 6,
                  marginBottom: 7,
                }}
              >
                <GlimmerLampDot appearance={props.appearance} size="md" />
                <RNText
                  style={{
                    fontSize: 15,
                    lineHeight: 20,
                    fontWeight: "600",
                    color: tokens.t1,
                    includeFontPadding: false,
                  }}
                >
                  {gt("运行中")}
                </RNText>
              </View>
            </View>
            <RNText
              numberOfLines={2}
              style={{
                marginTop: 12,
                fontSize: 21,
                lineHeight: 28,
                fontWeight: "600",
                letterSpacing: 0.1,
                color: tokens.t1,
                includeFontPadding: false,
              }}
            >
              {singleRunningThread.title}
            </RNText>
            <View
              style={{
                marginTop: 6,
                flexDirection: "row",
                alignItems: "center",
                gap: 14,
              }}
            >
              <RNText
                numberOfLines={1}
                style={{
                  flexShrink: 1,
                  fontSize: 13,
                  lineHeight: 18,
                  fontWeight: "400",
                  color: tokens.t2,
                  includeFontPadding: false,
                }}
              >
                {resolveProjectText(singleRunningThread)}
              </RNText>
              {resolveSecondaryMeta(singleRunningThread) !== null ? (
                <RNText
                  numberOfLines={1}
                  style={{
                    flexShrink: 1,
                    fontSize: 13,
                    lineHeight: 18,
                    fontWeight: "400",
                    color: tokens.t2,
                    includeFontPadding: false,
                  }}
                >
                  {resolveSecondaryMeta(singleRunningThread)}
                </RNText>
              ) : null}
            </View>
          </Pressable>
        </Menu>
      ) : props.runningThreads.length >= 2 ? (
        <View style={{ paddingHorizontal: 20, paddingTop: 20 }}>
          <View
            style={{
              height: 24,
              marginBottom: 4,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <GlimmerLampDot appearance={props.appearance} size="md" />
              <RNText
                style={{
                  fontSize: 15,
                  lineHeight: 20,
                  fontWeight: "600",
                  color: tokens.t1,
                  includeFontPadding: false,
                }}
              >
                {gt("运行中")}
              </RNText>
            </View>
            <RNText
              style={[
                GLIMMER_TABULAR_NUM_STYLE,
                {
                  fontSize: 13,
                  lineHeight: 18,
                  fontWeight: "400",
                  color: tokens.t2,
                },
              ]}
            >
              {gt("{count} 个任务", { count: props.runningThreads.length })}
            </RNText>
          </View>

          {props.runningThreads.map((thread, index) => {
            const secondaryMeta = resolveSecondaryMeta(thread);
            return (
              <Menu
                key={`run:${thread.environmentId}:${thread.id}`}
                actions={buildMenuActions(thread)}
                onPressAction={({ nativeEvent }) => handleMenuAction(thread, nativeEvent.event)}
                shouldOpenOnLongPress
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${gt("运行中")}，${thread.title}`}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    props.onSelectThread(thread);
                  }}
                  style={({ pressed }) => ({
                    paddingTop: 12,
                    paddingBottom: 13,
                    borderTopWidth: index > 0 ? 1 : 0,
                    borderTopColor: tokens.line,
                    opacity: pressed ? 0.6 : 1,
                  })}
                >
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                    <RNText
                      numberOfLines={1}
                      style={{
                        flex: 1,
                        minWidth: 0,
                        fontSize: 17,
                        lineHeight: 26,
                        fontWeight: "600",
                        color: tokens.t1,
                        includeFontPadding: false,
                      }}
                    >
                      {thread.title}
                    </RNText>
                    <GlimmerHeroLiveClock
                      environmentId={thread.environmentId}
                      startedAtMs={resolveGlimmerHeroStartedAtMs(thread)}
                      visible={props.visible}
                      appearance={props.appearance}
                      size="compact"
                    />
                  </View>
                  <View
                    style={{
                      marginTop: 1,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 14,
                    }}
                  >
                    <RNText
                      numberOfLines={1}
                      style={{
                        flexShrink: 1,
                        fontSize: 13,
                        lineHeight: 18,
                        fontWeight: "400",
                        color: tokens.t2,
                        includeFontPadding: false,
                      }}
                    >
                      {resolveProjectText(thread)}
                    </RNText>
                    {secondaryMeta !== null ? (
                      <RNText
                        numberOfLines={1}
                        style={{
                          flexShrink: 1,
                          fontSize: 13,
                          lineHeight: 18,
                          fontWeight: "400",
                          color: tokens.t2,
                          includeFontPadding: false,
                        }}
                      >
                        {secondaryMeta}
                      </RNText>
                    ) : null}
                  </View>
                </Pressable>
              </Menu>
            );
          })}
        </View>
      ) : null}
    </View>
  );
});
