import type { MenuAction } from "@react-native-menu/menu";
import { toServerClock } from "@t3tools/client-runtime/clock";
import { resolveThreadWorkingStartedAt } from "@t3tools/client-runtime/state/models";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import { isThreadWorking } from "@t3tools/client-runtime/state/thread-inbox";
import type { EnvironmentId } from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { memo, useMemo } from "react";
import { Pressable, StyleSheet, Text as RNText, View } from "react-native";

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
  const gt = useGT();
  const appActive = useAppActive();
  const active = props.visible && appActive && props.startedAtMs !== null;
  const nowMs = useVisibleSecondClock(active);
  const elapsedMs =
    props.startedAtMs === null
      ? null
      : Math.max(0, toServerClock(props.environmentId, nowMs) - props.startedAtMs);
  const baseStyle = getGlimmerHeroTimerStyle(props.appearance, props.size);

  if (elapsedMs === null) {
    return (
      <RNText
        numberOfLines={1}
        style={{
          fontSize: props.size === "large" ? 13 : 12,
          lineHeight: 18,
          fontWeight: "600",
          color: "rgba(255, 255, 255, 0.88)",
          includeFontPadding: false,
        }}
      >
        {gt("进行中")}
      </RNText>
    );
  }

  return (
    <RNText
      numberOfLines={1}
      style={[
        baseStyle,
        GLIMMER_TABULAR_NUM_STYLE,
        props.size === "large"
          ? {
              fontSize: 22,
              lineHeight: 26,
              fontWeight: "700",
              letterSpacing: -0.4,
              color: "#FFFFFF",
            }
          : {
              fontSize: 15,
              lineHeight: 20,
              fontWeight: "600",
              letterSpacing: -0.2,
              color: "rgba(255, 255, 255, 0.94)",
            },
      ]}
    >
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

  const resolveSubagentCount = (thread: EnvironmentThreadShell): number => {
    const parentKey = `${thread.environmentId}:${thread.id}`;
    const childCount = activeSubagentCountByParentKey.get(parentKey) ?? 0;
    return childCount > 0 ? childCount : thread.pendingBackgroundTasks.length;
  };

  // Plain View with solid Cobalt fallback + native linear-gradient resizes synchronously when
  // active task count grows; react-native-svg <Svg height="100%"> freezes initial bounds on iOS Fabric.
  const cardShadowWrapperStyle = {
    marginHorizontal: 16,
    marginTop: 12,
    borderRadius: 20,
    ...(tokens.isDark
      ? null
      : {
          shadowColor: "#0A56B8",
          shadowOpacity: 0.2,
          shadowRadius: 14,
          shadowOffset: { width: 0, height: 6 },
          elevation: 3,
        }),
  };

  const cardSurfaceStyle = {
    borderRadius: 20,
    overflow: "hidden" as const,
    backgroundColor: tokens.heroGradient[0],
    experimental_backgroundImage: `linear-gradient(135deg, ${tokens.heroGradient[0]} 0%, ${tokens.heroGradient[1]} 100%)`,
    ...(tokens.isDark
      ? {
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: "rgba(130, 185, 255, 0.18)",
        }
      : null),
  };

  const primaryRunning = props.runningThreads[0] ?? null;
  const extraRunning = props.runningThreads.slice(1);
  const primaryAttention = props.attentionThreads[0] ?? null;
  const extraAttention = props.attentionThreads.slice(1);

  if (primaryRunning !== null) {
    const subagentCount = resolveSubagentCount(primaryRunning);
    const pillLabel =
      props.runningThreads.length > 1
        ? gt("{count} 个任务", { count: props.runningThreads.length })
        : subagentCount > 0
          ? gt("{count} 个子任务", { count: subagentCount })
          : null;

    return (
      <View style={cardShadowWrapperStyle}>
        <View style={cardSurfaceStyle}>
          <View style={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: 14 }}>
            <Menu
              actions={buildMenuActions(primaryRunning)}
              onPressAction={({ nativeEvent }) =>
                handleMenuAction(primaryRunning, nativeEvent.event)
              }
              shouldOpenOnLongPress
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${gt("进行中")}，${primaryRunning.title}`}
                onPress={() => {
                  void Haptics.selectionAsync();
                  props.onSelectThread(primaryRunning);
                }}
                style={({ pressed }) => ({ opacity: pressed ? 0.78 : 1 })}
              >
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 10,
                  }}
                >
                  <View
                    style={{
                      flex: 1,
                      minWidth: 0,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 6,
                    }}
                  >
                    <GlimmerLampDot appearance={props.appearance} size="sm" tone="hero" />
                    <RNText
                      numberOfLines={1}
                      style={{
                        flexShrink: 1,
                        fontSize: 12,
                        lineHeight: 16,
                        fontWeight: "500",
                        color: "rgba(255, 255, 255, 0.86)",
                        includeFontPadding: false,
                      }}
                    >
                      {gt("{project} · 进行中", { project: resolveProjectText(primaryRunning) })}
                    </RNText>
                  </View>
                  {pillLabel !== null ? (
                    <View
                      style={{
                        paddingHorizontal: 10,
                        paddingVertical: 3,
                        borderRadius: 999,
                        backgroundColor: "rgba(255, 255, 255, 0.2)",
                        flexShrink: 0,
                      }}
                    >
                      <RNText
                        numberOfLines={1}
                        style={[
                          GLIMMER_TABULAR_NUM_STYLE,
                          {
                            fontSize: 11,
                            lineHeight: 15,
                            fontWeight: "600",
                            color: "#FFFFFF",
                          },
                        ]}
                      >
                        {pillLabel}
                      </RNText>
                    </View>
                  ) : null}
                </View>

                <View
                  style={{
                    marginTop: 10,
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 12,
                  }}
                >
                  <RNText
                    numberOfLines={2}
                    style={{
                      flex: 1,
                      minWidth: 0,
                      fontSize: 15.5,
                      lineHeight: 21,
                      fontWeight: "600",
                      color: "#FFFFFF",
                      includeFontPadding: false,
                    }}
                  >
                    {primaryRunning.title}
                  </RNText>
                  <GlimmerHeroLiveClock
                    environmentId={primaryRunning.environmentId}
                    startedAtMs={resolveGlimmerHeroStartedAtMs(primaryRunning)}
                    visible={props.visible}
                    appearance={props.appearance}
                    size="large"
                  />
                </View>
              </Pressable>
            </Menu>

            {extraRunning.map((thread) => (
              <Menu
                key={`run:${thread.environmentId}:${thread.id}`}
                actions={buildMenuActions(thread)}
                onPressAction={({ nativeEvent }) => handleMenuAction(thread, nativeEvent.event)}
                shouldOpenOnLongPress
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${gt("进行中")}，${thread.title}`}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    props.onSelectThread(thread);
                  }}
                  style={({ pressed }) => ({
                    marginTop: 11,
                    paddingTop: 10,
                    borderTopWidth: StyleSheet.hairlineWidth,
                    borderTopColor: "rgba(255, 255, 255, 0.22)",
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 10,
                    opacity: pressed ? 0.78 : 1,
                  })}
                >
                  <View
                    style={{
                      flex: 1,
                      minWidth: 0,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 8,
                    }}
                  >
                    <GlimmerLampDot appearance={props.appearance} size="sm" tone="hero" />
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <RNText
                        numberOfLines={1}
                        style={{
                          fontSize: 14,
                          lineHeight: 19,
                          fontWeight: "500",
                          color: "#FFFFFF",
                          includeFontPadding: false,
                        }}
                      >
                        {thread.title}
                      </RNText>
                      <RNText
                        numberOfLines={1}
                        style={{
                          marginTop: 1,
                          fontSize: 11.5,
                          lineHeight: 15,
                          fontWeight: "500",
                          color: "rgba(255, 255, 255, 0.74)",
                          includeFontPadding: false,
                        }}
                      >
                        {resolveProjectText(thread)}
                      </RNText>
                    </View>
                  </View>
                  <GlimmerHeroLiveClock
                    environmentId={thread.environmentId}
                    startedAtMs={resolveGlimmerHeroStartedAtMs(thread)}
                    visible={props.visible}
                    appearance={props.appearance}
                    size="compact"
                  />
                </Pressable>
              </Menu>
            ))}

            {props.attentionThreads.map((attentionThread) => (
              <View
                key={`attn:${attentionThread.environmentId}:${attentionThread.id}`}
                style={{
                  marginTop: 11,
                  paddingTop: 10,
                  borderTopWidth: StyleSheet.hairlineWidth,
                  borderTopColor: "rgba(255, 255, 255, 0.22)",
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 10,
                }}
              >
                <View style={{ flex: 1, minWidth: 0 }}>
                  <RNText
                    numberOfLines={1}
                    style={{
                      fontSize: 13.5,
                      lineHeight: 18,
                      fontWeight: "500",
                      color: "#FFFFFF",
                      includeFontPadding: false,
                    }}
                  >
                    {attentionThread.title}
                  </RNText>
                  <RNText
                    numberOfLines={1}
                    style={{
                      marginTop: 1,
                      fontSize: 11.5,
                      lineHeight: 15,
                      fontWeight: "500",
                      color: "rgba(255, 255, 255, 0.78)",
                      includeFontPadding: false,
                    }}
                  >
                    {gt("{project} · 等你确认", { project: resolveProjectText(attentionThread) })}
                  </RNText>
                </View>
                <Menu
                  actions={buildMenuActions(attentionThread)}
                  onPressAction={({ nativeEvent }) =>
                    handleMenuAction(attentionThread, nativeEvent.event)
                  }
                  shouldOpenOnLongPress
                >
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`${gt("去处理")}，${attentionThread.title}`}
                    hitSlop={6}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      props.onSelectThread(attentionThread);
                    }}
                    style={({ pressed }) => ({
                      minHeight: 28,
                      paddingHorizontal: 14,
                      paddingVertical: 5,
                      borderRadius: 999,
                      backgroundColor: "#FFFFFF",
                      alignItems: "center",
                      justifyContent: "center",
                      flexShrink: 0,
                      opacity: pressed ? 0.82 : 1,
                    })}
                  >
                    <RNText
                      numberOfLines={1}
                      style={{
                        fontSize: 12.5,
                        lineHeight: 17,
                        fontWeight: "600",
                        color: "#111317",
                        includeFontPadding: false,
                      }}
                    >
                      {gt("去处理")}
                    </RNText>
                  </Pressable>
                </Menu>
              </View>
            ))}
          </View>
        </View>
      </View>
    );
  }

  if (primaryAttention === null) {
    return null;
  }

  return (
    <View style={cardShadowWrapperStyle}>
      <View style={cardSurfaceStyle}>
        <View style={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: 14 }}>
          <Menu
            actions={buildMenuActions(primaryAttention)}
            onPressAction={({ nativeEvent }) =>
              handleMenuAction(primaryAttention, nativeEvent.event)
            }
            shouldOpenOnLongPress
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${gt("等你确认")}，${primaryAttention.title}`}
              onPress={() => {
                void Haptics.selectionAsync();
                props.onSelectThread(primaryAttention);
              }}
              style={({ pressed }) => ({ opacity: pressed ? 0.78 : 1 })}
            >
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 10,
                }}
              >
                <View
                  style={{
                    flex: 1,
                    minWidth: 0,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 6,
                  }}
                >
                  <GlimmerLampDot appearance={props.appearance} size="sm" tone="hero" />
                  <RNText
                    numberOfLines={1}
                    style={{
                      flexShrink: 1,
                      fontSize: 12,
                      lineHeight: 16,
                      fontWeight: "500",
                      color: "rgba(255, 255, 255, 0.86)",
                      includeFontPadding: false,
                    }}
                  >
                    {gt("{project} · 等你确认", { project: resolveProjectText(primaryAttention) })}
                  </RNText>
                </View>
                {props.attentionThreads.length > 1 ? (
                  <View
                    style={{
                      paddingHorizontal: 10,
                      paddingVertical: 3,
                      borderRadius: 999,
                      backgroundColor: "rgba(255, 255, 255, 0.2)",
                      flexShrink: 0,
                    }}
                  >
                    <RNText
                      numberOfLines={1}
                      style={[
                        GLIMMER_TABULAR_NUM_STYLE,
                        {
                          fontSize: 11,
                          lineHeight: 15,
                          fontWeight: "600",
                          color: "#FFFFFF",
                        },
                      ]}
                    >
                      {gt("{count} 项待确认", { count: props.attentionThreads.length })}
                    </RNText>
                  </View>
                ) : null}
              </View>

              <View
                style={{
                  marginTop: 10,
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 12,
                }}
              >
                <RNText
                  numberOfLines={2}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    fontSize: 15.5,
                    lineHeight: 21,
                    fontWeight: "600",
                    color: "#FFFFFF",
                    includeFontPadding: false,
                  }}
                >
                  {primaryAttention.title}
                </RNText>
                <View
                  style={{
                    minHeight: 28,
                    paddingHorizontal: 14,
                    paddingVertical: 5,
                    borderRadius: 999,
                    backgroundColor: "#FFFFFF",
                    alignItems: "center",
                    justifyContent: "center",
                    flexShrink: 0,
                  }}
                >
                  <RNText
                    numberOfLines={1}
                    style={{
                      fontSize: 12.5,
                      lineHeight: 17,
                      fontWeight: "600",
                      color: "#111317",
                      includeFontPadding: false,
                    }}
                  >
                    {gt("去处理")}
                  </RNText>
                </View>
              </View>
            </Pressable>
          </Menu>

          {extraAttention.map((thread) => (
            <Menu
              key={`attn-only:${thread.environmentId}:${thread.id}`}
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
                  marginTop: 11,
                  paddingTop: 10,
                  borderTopWidth: StyleSheet.hairlineWidth,
                  borderTopColor: "rgba(255, 255, 255, 0.22)",
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 10,
                  opacity: pressed ? 0.78 : 1,
                })}
              >
                <View style={{ flex: 1, minWidth: 0 }}>
                  <RNText
                    numberOfLines={1}
                    style={{
                      fontSize: 14,
                      lineHeight: 19,
                      fontWeight: "500",
                      color: "#FFFFFF",
                      includeFontPadding: false,
                    }}
                  >
                    {thread.title}
                  </RNText>
                  <RNText
                    numberOfLines={1}
                    style={{
                      marginTop: 1,
                      fontSize: 11.5,
                      lineHeight: 15,
                      fontWeight: "500",
                      color: "rgba(255, 255, 255, 0.74)",
                      includeFontPadding: false,
                    }}
                  >
                    {resolveProjectText(thread)}
                  </RNText>
                </View>
                <View
                  style={{
                    minHeight: 26,
                    paddingHorizontal: 12,
                    paddingVertical: 4,
                    borderRadius: 999,
                    backgroundColor: "rgba(255, 255, 255, 0.22)",
                    alignItems: "center",
                    justifyContent: "center",
                    flexShrink: 0,
                  }}
                >
                  <RNText
                    numberOfLines={1}
                    style={{
                      fontSize: 12,
                      lineHeight: 16,
                      fontWeight: "600",
                      color: "#FFFFFF",
                      includeFontPadding: false,
                    }}
                  >
                    {gt("去处理")}
                  </RNText>
                </View>
              </Pressable>
            </Menu>
          ))}
        </View>
      </View>
    </View>
  );
});
