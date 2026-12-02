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
import { SymbolView } from "../../components/ui/AppSymbol";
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
import { useVisibleSecondClock } from "../threads/use-visible-second-clock";
import {
  extractHomeGlimmerHeroThreads,
  isGlimmerAttentionThread,
  isGlimmerRunningThread,
  resolveHomeAssistantChatTarget,
  type HomeGlimmerHeroPartition,
} from "./homeThreadList";

export {
  extractHomeGlimmerHeroThreads,
  isGlimmerAttentionThread,
  isGlimmerRunningThread,
  type HomeGlimmerHeroPartition,
};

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
  readonly surface?: "hero" | "card";
}) {
  const gt = useGT();
  const appActive = useAppActive();
  const tokens = getGlimmerDepthTokens(props.appearance);
  const active = props.visible && appActive && props.startedAtMs !== null;
  const nowMs = useVisibleSecondClock(active);
  const elapsedMs =
    props.startedAtMs === null
      ? null
      : Math.max(0, toServerClock(props.environmentId, nowMs) - props.startedAtMs);
  const baseStyle = getGlimmerHeroTimerStyle(props.appearance, props.size);
  const isCardSurface = props.surface === "card";

  if (elapsedMs === null) {
    return (
      <RNText
        numberOfLines={1}
        style={{
          fontSize: props.size === "large" ? 13 : 12,
          lineHeight: 18,
          fontWeight: "600",
          color: isCardSurface ? tokens.lampText : "rgba(255, 255, 255, 0.88)",
          includeFontPadding: false,
        }}
      >
        {gt("Running", { $context: "thread status" })}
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
              color: isCardSurface ? tokens.t1 : "#FFFFFF",
            }
          : {
              fontSize: 14.5,
              lineHeight: 20,
              fontWeight: "600",
              letterSpacing: -0.2,
              color: isCardSurface ? tokens.lampText : "rgba(255, 255, 255, 0.94)",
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
  const primaryAttention = props.attentionThreads[0] ?? null;
  const extraAttention = props.attentionThreads.slice(1);

  if (primaryAttention !== null) {
    const attentionPillLabel =
      props.attentionThreads.length > 1
        ? gt("{count} pending", { count: props.attentionThreads.length })
        : props.runningThreads.length > 0
          ? gt("{count} running", { count: props.runningThreads.length })
          : null;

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
                accessibilityLabel={`${gt("Needs attention")}, ${primaryAttention.title}`}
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
                    <GlimmerLampDot appearance={props.appearance} size="sm" tone="hero-warn" />
                    <RNText
                      numberOfLines={1}
                      style={{
                        flexShrink: 1,
                        fontSize: 12,
                        lineHeight: 16,
                        fontWeight: "500",
                        color: "rgba(255, 255, 255, 0.88)",
                        includeFontPadding: false,
                      }}
                    >
                      {gt("{project} · Needs attention", {
                        project: resolveProjectText(primaryAttention),
                      })}
                    </RNText>
                  </View>
                  {attentionPillLabel !== null ? (
                    <View
                      style={{
                        paddingHorizontal: 10,
                        paddingVertical: 3,
                        borderRadius: 999,
                        backgroundColor:
                          props.attentionThreads.length > 1
                            ? "rgba(251, 191, 36, 0.24)"
                            : "rgba(255, 255, 255, 0.2)",
                        borderWidth: StyleSheet.hairlineWidth,
                        borderColor:
                          props.attentionThreads.length > 1
                            ? "rgba(251, 191, 36, 0.48)"
                            : "transparent",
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
                        {attentionPillLabel}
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
                      {gt("Review", { $context: "verb, handle pending action" })}
                    </RNText>
                  </View>
                </View>
              </Pressable>
            </Menu>

            {extraAttention.map((thread) => (
              <Menu
                key={`attn-extra:${thread.environmentId}:${thread.id}`}
                actions={buildMenuActions(thread)}
                onPressAction={({ nativeEvent }) => handleMenuAction(thread, nativeEvent.event)}
                shouldOpenOnLongPress
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${gt("Needs attention")}, ${thread.title}`}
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
                    <GlimmerLampDot appearance={props.appearance} size="sm" tone="hero-warn" />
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
                          color: "rgba(255, 255, 255, 0.78)",
                          includeFontPadding: false,
                        }}
                      >
                        {gt("{project} · Needs attention", { project: resolveProjectText(thread) })}
                      </RNText>
                    </View>
                  </View>
                  <View
                    style={{
                      minHeight: 26,
                      paddingHorizontal: 12,
                      paddingVertical: 4,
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
                        fontSize: 12,
                        lineHeight: 16,
                        fontWeight: "600",
                        color: "#111317",
                        includeFontPadding: false,
                      }}
                    >
                      {gt("Review", { $context: "verb, handle pending action" })}
                    </RNText>
                  </View>
                </Pressable>
              </Menu>
            ))}

            {props.runningThreads.length > 0 ? (
              <View style={{ marginTop: 10, gap: 8 }}>
                {props.runningThreads.map((thread) => (
                  <Menu
                    key={`run-under-attn:${thread.environmentId}:${thread.id}`}
                    actions={buildMenuActions(thread)}
                    onPressAction={({ nativeEvent }) => handleMenuAction(thread, nativeEvent.event)}
                    shouldOpenOnLongPress
                  >
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`${gt("Running", { $context: "thread status" })}, ${resolveProjectText(thread)}, ${thread.title}`}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        props.onSelectThread(thread);
                      }}
                      style={({ pressed }) => ({
                        borderRadius: 12,
                        paddingHorizontal: 12,
                        paddingVertical: 10,
                        backgroundColor: "rgba(255, 255, 255, 0.11)",
                        borderWidth: 1,
                        borderColor: "rgba(255, 255, 255, 0.16)",
                        opacity: pressed ? 0.78 : 1,
                      })}
                    >
                      <View
                        style={{
                          flexDirection: "row",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 8,
                        }}
                      >
                        <View
                          style={{
                            flexShrink: 1,
                            flexDirection: "row",
                            alignItems: "center",
                            gap: 6,
                          }}
                        >
                          <GlimmerLampDot
                            appearance={props.appearance}
                            size="sm"
                            tone="hero-running"
                          />
                          <View
                            style={{
                              flexShrink: 1,
                              paddingHorizontal: 7,
                              paddingVertical: 2,
                              borderRadius: 6,
                              backgroundColor: "rgba(255, 255, 255, 0.16)",
                            }}
                          >
                            <RNText
                              numberOfLines={1}
                              style={{
                                fontSize: 11,
                                lineHeight: 15,
                                fontWeight: "600",
                                color: "rgba(255, 255, 255, 0.94)",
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
                      </View>
                      <RNText
                        numberOfLines={1}
                        style={{
                          marginTop: 6,
                          fontSize: 14,
                          lineHeight: 19,
                          fontWeight: "600",
                          color: "#FFFFFF",
                          includeFontPadding: false,
                        }}
                      >
                        {thread.title}
                      </RNText>
                    </Pressable>
                  </Menu>
                ))}
              </View>
            ) : null}
          </View>
        </View>
      </View>
    );
  }

  if (primaryRunning === null) {
    return null;
  }

  const subagentCount = resolveSubagentCount(primaryRunning);
  const isMultiRunning = props.runningThreads.length > 1;
  const pillLabel = isMultiRunning
    ? gt("{count} threads", { count: props.runningThreads.length })
    : subagentCount > 0
      ? gt("{count} subagents", { count: subagentCount })
      : null;

  if (isMultiRunning) {
    return (
      <View style={cardShadowWrapperStyle}>
        <View style={cardSurfaceStyle}>
          <View style={{ paddingHorizontal: 14, paddingTop: 13, paddingBottom: 13 }}>
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10,
                paddingHorizontal: 2,
              }}
            >
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 1 }}>
                <GlimmerLampDot appearance={props.appearance} size="sm" tone="hero-running" />
                <RNText
                  numberOfLines={1}
                  style={{
                    fontSize: 12,
                    lineHeight: 16,
                    fontWeight: "600",
                    color: "rgba(255, 255, 255, 0.9)",
                    includeFontPadding: false,
                  }}
                >
                  {gt("Running", { $context: "thread status" })}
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

            <View style={{ marginTop: 10, gap: 8 }}>
              {props.runningThreads.map((thread) => (
                <Menu
                  key={`run:${thread.environmentId}:${thread.id}`}
                  actions={buildMenuActions(thread)}
                  onPressAction={({ nativeEvent }) => handleMenuAction(thread, nativeEvent.event)}
                  shouldOpenOnLongPress
                >
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`${gt("Running", { $context: "thread status" })}, ${resolveProjectText(thread)}, ${thread.title}`}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      props.onSelectThread(thread);
                    }}
                    style={({ pressed }) => ({
                      borderRadius: 12,
                      paddingHorizontal: 12,
                      paddingVertical: 10,
                      backgroundColor: "rgba(255, 255, 255, 0.11)",
                      borderWidth: 1,
                      borderColor: "rgba(255, 255, 255, 0.16)",
                      opacity: pressed ? 0.78 : 1,
                    })}
                  >
                    <View
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 8,
                      }}
                    >
                      <View
                        style={{
                          flexShrink: 1,
                          paddingHorizontal: 7,
                          paddingVertical: 2,
                          borderRadius: 6,
                          backgroundColor: "rgba(255, 255, 255, 0.16)",
                        }}
                      >
                        <RNText
                          numberOfLines={1}
                          style={{
                            fontSize: 11,
                            lineHeight: 15,
                            fontWeight: "600",
                            color: "rgba(255, 255, 255, 0.94)",
                            includeFontPadding: false,
                          }}
                        >
                          {resolveProjectText(thread)}
                        </RNText>
                      </View>
                      <GlimmerHeroLiveClock
                        environmentId={thread.environmentId}
                        startedAtMs={resolveGlimmerHeroStartedAtMs(thread)}
                        visible={props.visible}
                        appearance={props.appearance}
                        size="compact"
                      />
                    </View>
                    <RNText
                      numberOfLines={1}
                      style={{
                        marginTop: 6,
                        fontSize: 14.5,
                        lineHeight: 20,
                        fontWeight: "600",
                        color: "#FFFFFF",
                        includeFontPadding: false,
                      }}
                    >
                      {thread.title}
                    </RNText>
                  </Pressable>
                </Menu>
              ))}
            </View>
          </View>
        </View>
      </View>
    );
  }

  return (
    <View style={cardShadowWrapperStyle}>
      <View style={cardSurfaceStyle}>
        <View style={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: 14 }}>
          <Menu
            actions={buildMenuActions(primaryRunning)}
            onPressAction={({ nativeEvent }) => handleMenuAction(primaryRunning, nativeEvent.event)}
            shouldOpenOnLongPress
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${gt("Running", { $context: "thread status" })}, ${primaryRunning.title}`}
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
                  <GlimmerLampDot appearance={props.appearance} size="sm" tone="hero-running" />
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
                    {gt("{project} · Running", { project: resolveProjectText(primaryRunning) })}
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
        </View>
      </View>
    </View>
  );
});

export interface HomeGlimmerActiveAssistantsCardProps {
  readonly visible: boolean;
  readonly appearance: MobileThemeAppearance;
  readonly attentionAssistants: ReadonlyArray<EnvironmentThreadShell>;
  readonly runningAssistants: ReadonlyArray<EnvironmentThreadShell>;
  readonly allThreads: ReadonlyArray<EnvironmentThreadShell>;
  readonly onSelectAssistant: (thread: EnvironmentThreadShell) => void;
  readonly onOpenAssistants?: (() => void) | undefined;
}

export const HomeGlimmerActiveAssistantsCard = memo(function HomeGlimmerActiveAssistantsCard(
  props: HomeGlimmerActiveAssistantsCardProps,
) {
  const gt = useGT();
  const tokens = getGlimmerDepthTokens(props.appearance);
  const totalCount = props.runningAssistants.length + props.attentionAssistants.length;

  if (totalCount === 0) {
    return null;
  }

  const headerTitle =
    props.attentionAssistants.length > 0
      ? gt("Assistants · Needs attention")
      : gt("Assistants · Running");
  const actionLabel =
    totalCount > 1 ? gt("{count} assistants", { count: totalCount }) : gt("All assistants");

  const resolveAssistantSubtitle = (thread: EnvironmentThreadShell): string => {
    const target = resolveHomeAssistantChatTarget(thread, props.allThreads);
    if (target.isButler) {
      return target.role ? gt("Butler · {role}", { role: target.role }) : gt("Butler");
    }
    if (target.parentTitle && target.parentTitle !== thread.title) {
      return gt("{name} · Assistant", { name: target.parentTitle });
    }
    return target.role ? gt("Assistant · {role}", { role: target.role }) : gt("Assistant");
  };

  const orderedRows = [
    ...props.attentionAssistants.map((thread) => ({ kind: "attention" as const, thread })),
    ...props.runningAssistants.map((thread) => ({ kind: "running" as const, thread })),
  ];

  const hasAttentionAssistants = props.attentionAssistants.length > 0;

  return (
    <View
      style={{
        marginHorizontal: 16,
        marginTop: 10,
        borderRadius: 16,
        backgroundColor: tokens.sheet,
        borderWidth: 1,
        borderColor: hasAttentionAssistants
          ? tokens.isDark
            ? "rgba(251, 191, 36, 0.28)"
            : "rgba(154, 67, 6, 0.2)"
          : tokens.isDark
            ? "rgba(59, 158, 255, 0.22)"
            : "rgba(0, 113, 227, 0.16)",
        paddingHorizontal: 15,
        paddingTop: 11,
        paddingBottom: 11,
        ...(tokens.isDark
          ? null
          : {
              shadowColor: "#0F172A",
              shadowOpacity: 0.05,
              shadowRadius: 10,
              shadowOffset: { width: 0, height: 3 },
              elevation: 1,
            }),
      }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
          marginBottom: 8,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 1 }}>
          <SymbolView
            name="robot"
            size={14}
            tintColor={hasAttentionAssistants ? tokens.warn : tokens.lampText}
            type="monochrome"
          />
          <RNText
            numberOfLines={1}
            style={{
              fontSize: 12,
              lineHeight: 16,
              fontWeight: "600",
              color: tokens.t2,
              includeFontPadding: false,
            }}
          >
            {headerTitle}
          </RNText>
        </View>
        {props.onOpenAssistants ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={actionLabel}
            hitSlop={8}
            onPress={() => {
              void Haptics.selectionAsync();
              props.onOpenAssistants?.();
            }}
            style={({ pressed }) => ({
              flexDirection: "row",
              alignItems: "center",
              gap: 3,
              paddingHorizontal: 8,
              paddingVertical: 2,
              borderRadius: 999,
              backgroundColor: tokens.statusAccentBg,
              opacity: pressed ? 0.72 : 1,
              flexShrink: 0,
            })}
          >
            <RNText
              numberOfLines={1}
              style={[
                GLIMMER_TABULAR_NUM_STYLE,
                {
                  fontSize: 11,
                  lineHeight: 15,
                  fontWeight: "600",
                  color: tokens.lampText,
                  includeFontPadding: false,
                },
              ]}
            >
              {actionLabel}
            </RNText>
            <SymbolView
              name="chevron.right"
              size={10}
              tintColor={tokens.lampText}
              type="monochrome"
              weight="semibold"
            />
          </Pressable>
        ) : totalCount > 1 ? (
          <View
            style={{
              paddingHorizontal: 8,
              paddingVertical: 2,
              borderRadius: 999,
              backgroundColor: tokens.statusAccentBg,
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
                  color: tokens.lampText,
                  includeFontPadding: false,
                },
              ]}
            >
              {actionLabel}
            </RNText>
          </View>
        ) : null}
      </View>

      {orderedRows.map((entry, index) => {
        const { thread, kind } = entry;
        const subtitle = resolveAssistantSubtitle(thread);
        const isFirst = index === 0;
        return (
          <Pressable
            key={`assistant-active:${kind}:${thread.environmentId}:${thread.id}`}
            accessibilityRole="button"
            accessibilityLabel={`${kind === "running" ? gt("Running", { $context: "thread status" }) : gt("Needs attention")}, ${thread.title}`}
            onPress={() => {
              void Haptics.selectionAsync();
              props.onSelectAssistant(thread);
            }}
            style={({ pressed }) => ({
              marginTop: isFirst ? 0 : 9,
              paddingTop: isFirst ? 0 : 9,
              borderTopWidth: isFirst ? 0 : StyleSheet.hairlineWidth,
              borderTopColor: tokens.line,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              opacity: pressed ? 0.72 : 1,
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
              {kind === "running" ? (
                <GlimmerLampDot appearance={props.appearance} size="sm" tone="accent" />
              ) : (
                <View
                  pointerEvents="none"
                  style={{
                    width: 7,
                    height: 7,
                    borderRadius: 3.5,
                    backgroundColor: tokens.warn,
                    flexShrink: 0,
                  }}
                />
              )}
              <View style={{ flex: 1, minWidth: 0 }}>
                <RNText
                  numberOfLines={1}
                  style={{
                    fontSize: 14.5,
                    lineHeight: 19,
                    fontWeight: "600",
                    color: tokens.t1,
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
                    color: kind === "attention" ? tokens.warn : tokens.t3,
                    includeFontPadding: false,
                  }}
                >
                  {kind === "attention"
                    ? gt("{subtitle} · Needs attention", { subtitle })
                    : subtitle}
                </RNText>
              </View>
            </View>
            {kind === "running" ? (
              <GlimmerHeroLiveClock
                environmentId={thread.environmentId}
                startedAtMs={resolveGlimmerHeroStartedAtMs(thread)}
                visible={props.visible}
                appearance={props.appearance}
                size="compact"
                surface="card"
              />
            ) : (
              <View
                style={{
                  minHeight: 26,
                  paddingHorizontal: 12,
                  paddingVertical: 4,
                  borderRadius: 999,
                  backgroundColor: tokens.accent,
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
                  {gt("Review", { $context: "verb, handle pending action" })}
                </RNText>
              </View>
            )}
          </Pressable>
        );
      })}
    </View>
  );
});
