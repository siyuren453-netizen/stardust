import {
  scheduledTaskThreadMode,
  type EnvironmentId,
  type ScheduledTask,
} from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import Svg, { Path } from "react-native-svg";

import { ProviderIcon } from "../../components/ProviderIcon";
import { AppText as Text } from "../../components/ui/AppText";
import { Menu } from "../../components/ui/Menu";
import { NeutralStatusMark } from "../../components/ui/NeutralStatusMark";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import type { MessageResolver } from "../../i18n/messages";
import { GLIMMER_TABULAR_NUM_STYLE, getGlimmerDepthTokens } from "../../lib/glimmerDepthSurface";
import type { MobileThemeAppearance } from "../../lib/mobileTheme";
import { formatNextScheduledTaskRun } from "./scheduledTaskPresentation";

export type ScheduledTaskFilter = "all" | "enabled" | "paused";
export type ScheduledRunDotKind = "ok" | "fail" | "skip";

const HISTORY_DOT_SLOTS = 7;

export function filterScheduledTasks(
  tasks: readonly ScheduledTask[],
  filter: ScheduledTaskFilter,
): readonly ScheduledTask[] {
  if (filter === "enabled") return tasks.filter((task) => task.enabled);
  if (filter === "paused") return tasks.filter((task) => !task.enabled);
  return tasks;
}

export function buildScheduledTaskHistoryDots(task: ScheduledTask): {
  readonly dots: readonly ScheduledRunDotKind[];
  readonly totalShown: number;
  readonly failedCount: number;
} {
  const recorded = Math.max(0, Math.min(HISTORY_DOT_SLOTS, task.runCount));
  if (recorded === 0) {
    return {
      dots: Array.from({ length: HISTORY_DOT_SLOTS }, () => "skip" as const),
      totalShown: 0,
      failedCount: 0,
    };
  }
  const activeSlots = !task.enabled && recorded > 4 ? 4 : recorded;
  const dots: ScheduledRunDotKind[] = [];
  for (let index = 0; index < HISTORY_DOT_SLOTS; index += 1) {
    if (index < activeSlots) {
      dots.push("ok");
    } else {
      dots.push("skip");
    }
  }
  let failedCount = 0;
  if (task.lastRunStatus === "failed" && activeSlots > 0) {
    dots[activeSlots - 1] = "fail";
    failedCount = 1;
  }
  return {
    dots,
    totalShown: activeSlots,
    failedCount,
  };
}

export function formatScheduledRunTime(
  iso: string,
  nowMs: number,
  locale: string,
  gt: ReturnType<typeof useGT>,
): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const nowDate = new Date(nowMs);
  const clock = date.toLocaleTimeString(locale, {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const dayDiff = Math.round((startOfDay(nowDate) - startOfDay(date)) / 86_400_000);
  if (dayDiff === 0) return clock;
  if (dayDiff === 1) return gt("Yesterday {time}", { time: clock });
  if (dayDiff === 2) return gt("2 days ago {time}", { time: clock });
  const dayLabel = date.toLocaleDateString(locale, { month: "short", day: "numeric" });
  return `${dayLabel} ${clock}`;
}

export function ScheduledTaskNewPillButton(props: {
  readonly appearance: MobileThemeAppearance;
  readonly disabled?: boolean;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const tokens = getGlimmerDepthTokens(props.appearance);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt("New task")}
      hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
      disabled={props.disabled}
      onPress={() => {
        void Haptics.selectionAsync();
        props.onPress();
      }}
      style={({ pressed }) => ({
        minHeight: 38,
        paddingHorizontal: 14,
        paddingVertical: 7,
        borderRadius: 9999,
        backgroundColor: tokens.accent,
        flexDirection: "row",
        alignItems: "center",
        gap: 4,
        opacity: props.disabled ? 0.45 : pressed ? 0.85 : 1,
      })}
    >
      <Svg width={14} height={14} viewBox="0 0 16 16" fill="none">
        <Path
          d="M8 3.2v9.6M3.2 8h9.6"
          stroke={tokens.accentFg}
          strokeWidth={1.8}
          strokeLinecap="round"
        />
      </Svg>
      <Text
        maxFontSizeMultiplier={1.25}
        style={{
          fontSize: 14,
          fontWeight: "500",
          color: tokens.accentFg,
        }}
      >
        {gt("New", { $context: "button, create a new scheduled task" })}
      </Text>
    </Pressable>
  );
}

export interface ScheduledTasksV3SectionProps {
  readonly appearance: MobileThemeAppearance;
  readonly environmentId: EnvironmentId;
  readonly environmentLabel?: string | null;
  readonly tasks: readonly ScheduledTask[];
  readonly timeZone?: string | undefined;
  readonly loading: boolean;
  readonly error: string | null;
  readonly now: number;
  readonly canOperate: boolean;
  readonly describeSchedule: (
    task: ScheduledTask,
    timeZone: string | undefined,
    resolve: MessageResolver,
    locale: string,
  ) => string;
  readonly onEdit: (task: ScheduledTask) => void;
  readonly onOpenThread: (task: ScheduledTask) => void;
  readonly onToggle: (task: ScheduledTask) => void;
  readonly onRunNow: (task: ScheduledTask) => void;
  readonly onDelete: (task: ScheduledTask) => void;
}

export function ScheduledTasksV3Section(props: ScheduledTasksV3SectionProps) {
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const tokens = getGlimmerDepthTokens(props.appearance);
  const isDark = props.appearance === "dark";
  const [filter, setFilter] = useState<ScheduledTaskFilter>("all");

  const enabledCount = props.tasks.filter((task) => task.enabled).length;
  const pausedCount = props.tasks.length - enabledCount;
  const filteredTasks = filterScheduledTasks(props.tasks, filter);
  const recentRuns = props.tasks
    .filter((task) => task.lastRunAt !== null)
    .sort((a, b) => String(b.lastRunAt).localeCompare(String(a.lastRunAt)))
    .slice(0, 6);

  const segmentOptions: ReadonlyArray<{
    readonly value: ScheduledTaskFilter;
    readonly label: string;
  }> = [
    { value: "all", label: gt("All {count}", { count: props.tasks.length }) },
    { value: "enabled", label: gt("Enabled {count}", { count: enabledCount }) },
    { value: "paused", label: gt("Paused {count}", { count: pausedCount }) },
  ];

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

  return (
    <View style={{ gap: 14 }}>
      {props.environmentLabel ? (
        <Text
          numberOfLines={1}
          style={{
            paddingHorizontal: 2,
            fontSize: 12.5,
            fontWeight: "500",
            color: tokens.t3,
          }}
        >
          {props.environmentLabel}
        </Text>
      ) : null}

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
        {segmentOptions.map((option) => {
          const active = filter === option.value;
          return (
            <Pressable
              key={option.value}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              hitSlop={{ top: 4, bottom: 4 }}
              onPress={() => {
                void Haptics.selectionAsync();
                setFilter(option.value);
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
                style={[
                  GLIMMER_TABULAR_NUM_STYLE,
                  {
                    fontSize: 13,
                    fontWeight: active ? "500" : "400",
                    color: active ? tokens.t1 : tokens.t2,
                  },
                ]}
              >
                {option.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <View style={{ gap: 7 }}>
        <Text
          style={[
            GLIMMER_TABULAR_NUM_STYLE,
            {
              paddingHorizontal: 2,
              fontSize: 12.5,
              color: tokens.t3,
            },
          ]}
        >
          {gt("Task list · {count}", { count: filteredTasks.length })}
        </Text>

        <View
          style={{
            backgroundColor: tokens.surfaceCard,
            borderRadius: 18,
            paddingHorizontal: 14,
            paddingVertical: 2,
          }}
        >
          {props.error ? (
            <Text style={{ paddingVertical: 16, fontSize: 13.5, color: tokens.paceOverText }}>
              {props.error}
            </Text>
          ) : props.loading ? (
            <Text style={{ paddingVertical: 16, fontSize: 13.5, color: tokens.t3 }}>
              {gt("Loading tasks…")}
            </Text>
          ) : filteredTasks.length === 0 ? (
            <Text style={{ paddingVertical: 16, fontSize: 13.5, color: tokens.t3 }}>
              {props.tasks.length === 0
                ? gt("No scheduled tasks yet.")
                : gt("No tasks in this filter.")}
            </Text>
          ) : (
            filteredTasks.map((task, index) => {
              const scheduleText = props.describeSchedule(task, props.timeZone, m, locale);
              const metaText = !task.enabled
                ? gt("{schedule} · Paused", { schedule: scheduleText })
                : task.nextRunAt
                  ? gt("{schedule} · {nextRun}", {
                      schedule: scheduleText,
                      nextRun: formatNextScheduledTaskRun(task.nextRunAt, props.now, m, locale),
                    })
                  : scheduleText;
              const history = buildScheduledTaskHistoryDots(task);
              const historySummary =
                history.totalShown === 0
                  ? gt("Not run yet")
                  : task.lastRunStatus === "running"
                    ? gt("Running now")
                    : history.failedCount > 0
                      ? history.totalShown === 1
                        ? gt("Last run failed")
                        : gt("{ok} succeeded, {failed} failed", {
                            ok: history.totalShown - history.failedCount,
                            failed: history.failedCount,
                          })
                      : gt("Last {count} all succeeded", { count: history.totalShown });

              return (
                <View
                  key={task.id}
                  style={{
                    paddingVertical: 12,
                    gap: 7,
                    ...(index > 0
                      ? {
                          borderTopWidth: StyleSheet.hairlineWidth,
                          borderTopColor: tokens.hairline,
                        }
                      : {}),
                  }}
                >
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 10,
                    }}
                  >
                    <Menu
                      shouldOpenOnLongPress
                      actions={[
                        { id: "edit", title: gt("Edit") },
                        ...(task.threadId !== null && scheduledTaskThreadMode(task) !== "new_thread"
                          ? [{ id: "thread", title: gt("Open thread") }]
                          : []),
                        {
                          id: "toggle",
                          title: task.enabled ? gt("Pause") : gt("Resume"),
                          attributes: { disabled: !props.canOperate },
                        },
                        ...(task.schedule.type === "webhook"
                          ? []
                          : [
                              {
                                id: "run",
                                title: gt("Run now"),
                                attributes: { disabled: !props.canOperate },
                              },
                            ]),
                        {
                          id: "delete",
                          title: gt("Delete"),
                          attributes: { destructive: true, disabled: !props.canOperate },
                        },
                      ]}
                      onPressAction={({ nativeEvent }) => {
                        const action = nativeEvent.event;
                        if (action === "edit") props.onEdit(task);
                        else if (action === "thread") props.onOpenThread(task);
                        else if (action === "toggle") props.onToggle(task);
                        else if (action === "run") props.onRunNow(task);
                        else if (action === "delete") props.onDelete(task);
                      }}
                    >
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={gt("Edit {title}", { title: task.title })}
                        onPress={() => props.onEdit(task)}
                        style={({ pressed }) => ({
                          flex: 1,
                          minWidth: 0,
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 7,
                          opacity: pressed ? 0.7 : 1,
                        })}
                      >
                        <ProviderIcon provider={task.modelSelection.instanceId} size={16} />
                        <Text
                          numberOfLines={1}
                          style={{
                            flexShrink: 1,
                            fontSize: 15,
                            fontWeight: "500",
                            color: tokens.t1,
                          }}
                        >
                          {task.title}
                        </Text>
                      </Pressable>
                    </Menu>

                    <ThemedSwitch
                      accessibilityLabel={gt("Task enabled")}
                      value={task.enabled}
                      disabled={!props.canOperate}
                      onValueChange={() => props.onToggle(task)}
                    />
                  </View>

                  <View style={{ paddingLeft: 23, gap: 3 }}>
                    <Text
                      numberOfLines={2}
                      style={[
                        GLIMMER_TABULAR_NUM_STYLE,
                        { fontSize: 13, lineHeight: 18, color: tokens.t2 },
                      ]}
                    >
                      {metaText}
                    </Text>
                    {task.blockedByPolicy ? (
                      <Text
                        numberOfLines={2}
                        style={{ fontSize: 12, lineHeight: 16, color: tokens.t3 }}
                      >
                        {task.blockedByPolicy}
                      </Text>
                    ) : null}
                  </View>

                  <View
                    style={{
                      paddingLeft: 23,
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 8,
                    }}
                  >
                    <View
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 7,
                        minWidth: 0,
                        flex: 1,
                      }}
                    >
                      <View
                        style={{
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 2.5,
                          flexShrink: 0,
                        }}
                      >
                        {([1, 2, 3, 4, 5, 6, 7] as const).map((slot) => {
                          const dot = history.dots[slot - 1] ?? "skip";
                          return (
                            <View
                              key={`${task.id}-slot-${slot}`}
                              style={{
                                width: 6,
                                height: dot === "fail" ? 14 : dot === "skip" ? 6 : 11,
                                borderRadius: 1.5,
                                backgroundColor:
                                  dot === "fail"
                                    ? tokens.paceOver
                                    : dot === "skip"
                                      ? tokens.trackBg
                                      : tokens.quotaFill,
                              }}
                            />
                          );
                        })}
                      </View>
                      <Text
                        numberOfLines={1}
                        style={[
                          GLIMMER_TABULAR_NUM_STYLE,
                          { fontSize: 12, color: tokens.t3, flexShrink: 1 },
                        ]}
                      >
                        {historySummary}
                      </Text>
                    </View>

                    {task.schedule.type !== "webhook" ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={gt("Run {title} now", { title: task.title })}
                        disabled={!props.canOperate}
                        onPress={() => props.onRunNow(task)}
                        style={({ pressed }) => ({
                          height: 28,
                          paddingHorizontal: 10,
                          borderRadius: 9999,
                          backgroundColor: tokens.surfaceSubtle,
                          alignItems: "center",
                          justifyContent: "center",
                          flexShrink: 0,
                          opacity: !props.canOperate ? 0.45 : pressed ? 0.72 : 1,
                        })}
                      >
                        <Text style={{ fontSize: 12, color: tokens.t1 }}>{gt("Run now")}</Text>
                      </Pressable>
                    ) : null}
                  </View>
                </View>
              );
            })
          )}
        </View>
      </View>

      {recentRuns.length > 0 ? (
        <View style={{ gap: 7 }}>
          <Text
            style={[
              GLIMMER_TABULAR_NUM_STYLE,
              {
                paddingHorizontal: 2,
                fontSize: 12.5,
                color: tokens.t3,
              },
            ]}
          >
            {gt("Recent runs · {count}", { count: recentRuns.length })}
          </Text>

          <View
            style={{
              backgroundColor: tokens.surfaceCard,
              borderRadius: 18,
              paddingHorizontal: 14,
              paddingVertical: 2,
            }}
          >
            {recentRuns.map((task, index) => {
              const failed = task.lastRunStatus === "failed" || Boolean(task.lastRunError);
              const running = task.lastRunStatus === "running";
              const statusKind = failed ? "approval" : running ? "running" : "done";
              const subText = failed
                ? task.lastRunError
                  ? gt("Failed · {reason}", { reason: task.lastRunError })
                  : gt("Failed")
                : running
                  ? gt("Running")
                  : gt("Succeeded");

              return (
                <Pressable
                  key={`recent-${task.id}`}
                  accessibilityRole="button"
                  onPress={() => props.onEdit(task)}
                  style={({ pressed }) => ({
                    minHeight: 48,
                    paddingVertical: 10,
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    opacity: pressed ? 0.72 : 1,
                    ...(index > 0
                      ? {
                          borderTopWidth: StyleSheet.hairlineWidth,
                          borderTopColor: tokens.hairline,
                        }
                      : {}),
                  })}
                >
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 8,
                      minWidth: 0,
                      flex: 1,
                    }}
                  >
                    <NeutralStatusMark kind={statusKind} appearance={props.appearance} size={13} />
                    <View style={{ gap: 1, minWidth: 0, flex: 1 }}>
                      <Text numberOfLines={1} style={{ fontSize: 14, color: tokens.t1 }}>
                        {task.title}
                      </Text>
                      <Text
                        numberOfLines={1}
                        style={[
                          GLIMMER_TABULAR_NUM_STYLE,
                          {
                            fontSize: 12,
                            fontWeight: failed ? "500" : "400",
                            color: failed ? tokens.paceOverText : tokens.t3,
                          },
                        ]}
                      >
                        {subText}
                      </Text>
                    </View>
                  </View>
                  <Text
                    style={[
                      GLIMMER_TABULAR_NUM_STYLE,
                      { fontSize: 12, color: tokens.t3, flexShrink: 0 },
                    ]}
                  >
                    {task.lastRunAt
                      ? formatScheduledRunTime(task.lastRunAt, props.now, locale, gt)
                      : ""}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      ) : null}
    </View>
  );
}
