import {
  scheduledTaskThreadMode,
  type EnvironmentId,
  type ScheduledTask,
} from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { useGT, useMessages } from "gt-react-native";
import { useState, type ReactElement } from "react";
import { Pressable, SectionList, StyleSheet, View } from "react-native";

import { ProviderIcon } from "../../components/ProviderIcon";
import { AppText as Text } from "../../components/ui/AppText";
import { Menu } from "../../components/ui/Menu";
import { NeutralStatusMark } from "../../components/ui/NeutralStatusMark";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import type { MessageResolver } from "../../i18n/messages";
import { GLIMMER_TABULAR_NUM_STYLE } from "../../lib/glimmerDepthSurface";
import { useGlimmerDepthTokens } from "../../lib/useGlimmerDepthTokens";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { MOBILE_SHAPE } from "../../lib/designTokens";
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

export function ScheduledTasksV3List(props: {
  readonly groups: readonly ScheduledTasksV3SectionProps[];
  readonly paddingBottom: number;
  readonly empty: ReactElement;
}) {
  const gt = useGT();
  const [filters, setFilters] = useState<ReadonlyMap<EnvironmentId, ScheduledTaskFilter>>(
    new Map(),
  );
  const sections = props.groups.flatMap((group, index) => {
    const filter = filters.get(group.environmentId) ?? "all";
    const tasks = group.error || group.loading ? [] : filterScheduledTasks(group.tasks, filter);
    const recentRuns = group.tasks
      .filter((task) => task.lastRunAt !== null)
      .sort((a, b) => String(b.lastRunAt).localeCompare(String(a.lastRunAt)))
      .slice(0, 6);

    const section = { group, filter, first: index === 0 };
    return [
      { ...section, key: group.environmentId, recent: false, data: tasks },
      ...(recentRuns.length > 0
        ? [{ ...section, key: `recent-${group.environmentId}`, recent: true, data: recentRuns }]
        : []),
    ];
  });

  return (
    <SectionList
      sections={sections}
      renderScrollComponent={(scrollProps) => <ScreenScrollView {...scrollProps} />}
      stickySectionHeadersEnabled={false}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      contentInsetAdjustmentBehavior="automatic"
      showsVerticalScrollIndicator={false}
      className="flex-1"
      contentContainerStyle={{
        paddingHorizontal: 16,
        paddingTop: 4,
        paddingBottom: props.paddingBottom,
      }}
      ListEmptyComponent={props.empty}
      keyExtractor={(task) => task.id}
      renderSectionHeader={({ section }) =>
        section.recent ? (
          <Text textRole="label" className="px-4 pt-3 pb-2 text-foreground-muted">
            {gt("Recent runs · {count}", { count: section.data.length })}
          </Text>
        ) : (
          <TaskHeader
            {...section.group}
            first={section.first}
            count={section.data.length}
            filter={section.filter}
            setFilter={(filter) =>
              setFilters((current) => new Map(current).set(section.group.environmentId, filter))
            }
          />
        )
      }
      renderItem={({ item, index, section }) => (
        <View
          className="overflow-hidden border-continuous bg-grouped-card px-3.5"
          style={{
            ...(index === 0
              ? {
                  borderTopLeftRadius: MOBILE_SHAPE.group,
                  borderTopRightRadius: MOBILE_SHAPE.group,
                }
              : {}),
            ...(index === section.data.length - 1
              ? {
                  borderBottomLeftRadius: MOBILE_SHAPE.group,
                  borderBottomRightRadius: MOBILE_SHAPE.group,
                }
              : {}),
          }}
        >
          {section.recent ? (
            <RecentRunRow {...section.group} task={item} index={index} />
          ) : (
            <TaskRow {...section.group} task={item} index={index} />
          )}
        </View>
      )}
    />
  );
}

function TaskHeader(
  props: ScheduledTasksV3SectionProps & {
    readonly first: boolean;
    readonly filter: ScheduledTaskFilter;
    readonly setFilter: (filter: ScheduledTaskFilter) => void;
    readonly count: number;
  },
) {
  const gt = useGT();
  const tokens = useGlimmerDepthTokens(props.appearance);
  const { filter, setFilter } = props;
  const enabledCount = props.tasks.filter((task) => task.enabled).length;
  const pausedCount = props.tasks.length - enabledCount;
  const segmentOptions: ReadonlyArray<{
    readonly value: ScheduledTaskFilter;
    readonly label: string;
  }> = [
    { value: "all", label: gt("All {count}", { count: props.tasks.length }) },
    { value: "enabled", label: gt("Enabled {count}", { count: enabledCount }) },
    { value: "paused", label: gt("Paused {count}", { count: pausedCount }) },
  ];

  return (
    <View
      className="gap-3"
      style={{ paddingTop: props.first ? 0 : 16, paddingBottom: props.count > 0 ? 12 : 0 }}
      accessibilityLabel={gt("Task list · {count}", { count: props.count })}
    >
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

      {props.count === 0 ? (
        <ListSection>
          <View className="px-3.5">
            {props.error ? (
              <Text style={{ paddingVertical: 16, fontSize: 15, color: tokens.paceOverText }}>
                {props.error}
              </Text>
            ) : props.loading ? (
              <Text style={{ paddingVertical: 16, fontSize: 15, color: tokens.t3 }}>
                {gt("Loading tasks…")}
              </Text>
            ) : (
              <Text style={{ paddingVertical: 16, fontSize: 15, color: tokens.t3 }}>
                {props.tasks.length === 0
                  ? gt("No scheduled tasks yet.")
                  : gt("No tasks in this filter.")}
              </Text>
            )}
          </View>
        </ListSection>
      ) : null}
    </View>
  );
}

type RowProps = ScheduledTasksV3SectionProps & {
  readonly task: ScheduledTask;
  readonly index: number;
};

function TaskRow(props: RowProps) {
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const tokens = useGlimmerDepthTokens(props.appearance);
  const { task, index } = props;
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
                    fontSize: 15,
                    lineHeight: 20,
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
            style={[GLIMMER_TABULAR_NUM_STYLE, { fontSize: 12, color: tokens.t2, flexShrink: 1 }]}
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
            <Text style={{ fontSize: 15, fontWeight: "500", color: tokens.accentText }}>
              {gt("Run now")}
            </Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

function RecentRunRow(props: RowProps) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const tokens = useGlimmerDepthTokens(props.appearance);
  const { task, index } = props;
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
          <Text numberOfLines={1} style={{ fontSize: 15, lineHeight: 20, color: tokens.t1 }}>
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
        {task.lastRunAt ? formatScheduledRunTime(task.lastRunAt, props.now, locale, gt) : ""}
      </Text>
    </Pressable>
  );
}
