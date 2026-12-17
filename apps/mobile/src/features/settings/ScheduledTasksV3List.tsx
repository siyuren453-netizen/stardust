import {
  scheduledTaskThreadMode,
  type EnvironmentId,
  type ScheduledTask,
} from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { ProviderIcon } from "../../components/ProviderIcon";
import { AppText as Text } from "../../components/ui/AppText";
import { Menu } from "../../components/ui/Menu";
import { NeutralStatusMark } from "../../components/ui/NeutralStatusMark";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import type { MessageResolver } from "../../i18n/messages";
import { GLIMMER_TABULAR_NUM_STYLE } from "../../lib/glimmerDepthSurface";
import { useGlimmerDepthTokens } from "../../lib/useGlimmerDepthTokens";
import { ListSection } from "../../components/ui/ListSection";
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
  const tokens = useGlimmerDepthTokens(props.appearance);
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

  return (
    <View className="gap-3">
      {props.environmentLabel ? (
        <Text className="px-2 font-t3-medium text-sm text-foreground-secondary">
          {props.environmentLabel}
        </Text>
      ) : null}
      <View accessibilityRole="tablist" className="flex-row items-stretch rounded-xl bg-subtle p-1">
        {segmentOptions.map((option) => {
          const active = filter === option.value;
          return (
            <Pressable
              key={option.value}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              onPress={() => {
                void Haptics.selectionAsync();
                setFilter(option.value);
              }}
              style={({ pressed }) => ({
                flex: 1,
                minHeight: 44,
                paddingVertical: 4,
                borderRadius: 8,
                alignItems: "center",
                justifyContent: "center",
                paddingHorizontal: 6,
                opacity: pressed ? 0.78 : 1,
                backgroundColor: active ? tokens.segOn : "transparent",
              })}
            >
              <Text
                style={[
                  GLIMMER_TABULAR_NUM_STYLE,
                  {
                    textAlign: "center",
                    fontSize: 13,
                    fontWeight: active ? "500" : "400",
                    color: active ? tokens.accentText : tokens.t2,
                  },
                ]}
              >
                {option.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <ListSection>
        <View
          className="px-3.5"
          accessibilityLabel={gt("Task list · {count}", { count: filteredTasks.length })}
        >
          {props.error ? (
            <Text style={{ paddingVertical: 16, fontSize: 13, color: tokens.paceOverText }}>
              {props.error}
            </Text>
          ) : props.loading ? (
            <Text style={{ paddingVertical: 16, fontSize: 13, color: tokens.t3 }}>
              {gt("Loading tasks…")}
            </Text>
          ) : filteredTasks.length === 0 ? (
            <Text style={{ paddingVertical: 16, fontSize: 13, color: tokens.t3 }}>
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
                    paddingTop: 10,
                    paddingBottom: 4,
                    gap: 2,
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
                    <View className="min-w-0 flex-1">
                      <Menu
                        shouldOpenOnLongPress
                        actions={[
                          { id: "edit", title: gt("Edit") },
                          ...(task.threadId !== null &&
                          scheduledTaskThreadMode(task) !== "new_thread"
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
                            minHeight: 44,
                            minWidth: 0,
                            flexDirection: "row",
                            alignItems: "center",
                            gap: 7,
                            opacity: pressed ? 0.7 : 1,
                          })}
                        >
                          <ProviderIcon provider={task.modelSelection.instanceId} size={20} />
                          <View className="min-w-0 flex-1 gap-0.5">
                            <Text
                              numberOfLines={2}
                              style={{
                                flexShrink: 1,
                                fontSize: 17,
                                fontWeight: "500",
                                color: tokens.t1,
                              }}
                            >
                              {task.title}
                            </Text>
                            <Text
                              numberOfLines={2}
                              style={[
                                GLIMMER_TABULAR_NUM_STYLE,
                                { fontSize: 13, lineHeight: 19, color: tokens.t2 },
                              ]}
                            >
                              {metaText}
                            </Text>
                          </View>
                        </Pressable>
                      </Menu>
                    </View>
                    <ThemedSwitch
                      accessibilityLabel={gt("Task enabled")}
                      value={task.enabled}
                      disabled={!props.canOperate}
                      onValueChange={() => props.onToggle(task)}
                    />
                  </View>
                  {task.blockedByPolicy ? (
                    <Text
                      numberOfLines={2}
                      style={{ marginLeft: 27, fontSize: 12, lineHeight: 16, color: tokens.t2 }}
                    >
                      {task.blockedByPolicy}
                    </Text>
                  ) : null}

                  <View
                    style={{
                      minHeight: 36,
                      paddingLeft: 27,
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
                      {history.totalShown > 0 ? (
                        <NeutralStatusMark
                          kind={
                            task.lastRunStatus === "running"
                              ? "running"
                              : history.failedCount
                                ? "approval"
                                : "done"
                          }
                          appearance={props.appearance}
                          size={12}
                        />
                      ) : null}
                      <Text
                        style={[
                          GLIMMER_TABULAR_NUM_STYLE,
                          { fontSize: 12, color: tokens.t2, flexShrink: 1 },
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
                          minHeight: 44,
                          maxWidth: "44%",
                          paddingHorizontal: 4,
                          alignItems: "center",
                          justifyContent: "center",
                          flexShrink: 0,
                          opacity: !props.canOperate ? 0.45 : pressed ? 0.72 : 1,
                        })}
                      >
                        <Text style={{ fontSize: 13, fontWeight: "500", color: tokens.accentText }}>
                          {gt("Run now")}
                        </Text>
                      </Pressable>
                    ) : null}
                  </View>
                </View>
              );
            })
          )}
        </View>
      </ListSection>

      {recentRuns.length > 0 ? (
        <ListSection title={gt("Recent runs · {count}", { count: recentRuns.length })}>
          <View className="px-3.5">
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
                      <Text numberOfLines={1} style={{ fontSize: 15, color: tokens.t1 }}>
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
                      { fontSize: 12, color: tokens.t3, maxWidth: "38%", textAlign: "right" },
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
        </ListSection>
      ) : null}
    </View>
  );
}
