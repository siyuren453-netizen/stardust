import { ScheduledTaskId, type ScheduledTaskUpsertSchedule } from "@t3tools/contracts";

export function fixedTimesForBotDraft(expression: string): readonly ScheduledTaskUpsertSchedule[] {
  const parts = expression.trim().split(/\s+/);
  if (parts.length !== 5) return [];
  const [minute, hour, day, month, weekday] = parts;
  if (
    !minute ||
    !hour ||
    !weekday ||
    !/^\d{1,2}$/.test(minute) ||
    Number(minute) > 59 ||
    day !== "*" ||
    month !== "*"
  )
    return [];
  const hours = /^(\d{1,2})(?:-(\d{1,2})(?:\/(\d{1,2}))?)?$/.exec(hour);
  const weekdays = /^(\d)(?:-(\d))?$/.exec(weekday);
  if (!hours || (weekday !== "*" && !weekdays)) return [];
  const first = Number(hours[1]);
  const last = Number(hours[2] ?? hours[1]);
  const step = Number(hours[3] ?? 1);
  const firstDay = Number(weekdays?.[1] ?? 0);
  const lastDay = Number(weekdays?.[2] ?? weekdays?.[1] ?? 6);
  if (first > last || last > 23 || step < 1 || firstDay > lastDay || lastDay > 7) return [];
  const days = [
    ...new Set(Array.from({ length: lastDay - firstDay + 1 }, (_, i) => (i + firstDay) % 7)),
  ];
  const schedules: ScheduledTaskUpsertSchedule[] = [];
  for (let time = first; time <= last; time += step) {
    schedules.push({
      type: "fixed_time",
      timeOfDay: `${String(time).padStart(2, "0")}:${minute.padStart(2, "0")}`,
      ...(weekday === "*" ? {} : { weekdays: days }),
    });
  }
  return schedules;
}

export function botDraftScheduleId(botId: string, draftId: string, index: number) {
  return ScheduledTaskId.make(JSON.stringify(["bot", botId, draftId, index]));
}
