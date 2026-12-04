import { Link, useLocation } from "@tanstack/react-router";
import { CalendarDaysIcon, CirclePauseIcon, CirclePlayIcon } from "lucide-react";
import { useUiText } from "../../../i18n/useUiText";
import { useEnvironments } from "../../../state/environments";
import { useScheduledTaskSummary } from "../../settings/ScheduledTasksSettings";

export function ScheduleSecondaryNav() {
  const text = useUiText();
  const { environments } = useEnvironments();
  const filter = useLocation({ select: (location) => location.search.filter });
  const tasks = useScheduledTaskSummary(
    environments
      .filter((entry) => entry.connection.phase === "connected")
      .map((entry) => entry.environmentId),
  );
  const enabled = tasks.filter(({ task }) => task.enabled).length;
  const entries = [
    {
      label: text("All schedules"),
      count: tasks.length,
      filter: undefined,
      icon: CalendarDaysIcon,
    },
    { label: text("Enabled schedules"), count: enabled, filter: "enabled", icon: CirclePlayIcon },
    {
      label: text("Paused schedules"),
      count: tasks.length - enabled,
      filter: "paused",
      icon: CirclePauseIcon,
    },
  ] as const;
  return (
    <nav aria-label={text("Scheduled tasks")} className="grid gap-0.5">
      {entries.map((entry) => (
        <Link
          to="/schedule"
          key={entry.label}
          search={(current) => ({
            ...current,
            ...(entry.filter ? { filter: entry.filter } : { filter: undefined }),
          })}
          activeOptions={{ exact: true, includeSearch: true, explicitUndefined: true }}
          aria-current={filter === entry.filter ? "page" : undefined}
          className="flex h-7.5 items-center gap-2.25 rounded-composer-control px-2 text-stardust-body text-muted-foreground hover:bg-accent aria-[current=page]:bg-card aria-[current=page]:text-foreground aria-[current=page]:ring-1 aria-[current=page]:ring-inset aria-[current=page]:ring-border"
        >
          <entry.icon aria-hidden className="size-4" />
          <span className="min-w-0 flex-1 truncate">{entry.label}</span>
          <span className="text-xs tabular-nums">{entry.count}</span>
        </Link>
      ))}
    </nav>
  );
}
