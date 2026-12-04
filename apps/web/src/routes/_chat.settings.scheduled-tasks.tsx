import { createFileRoute, redirect } from "@tanstack/react-router";
import { validateScheduledTasksSearch } from "../components/settings/scheduledTasksSettings.logic";

export const Route = createFileRoute("/_chat/settings/scheduled-tasks")({
  validateSearch: (raw) => {
    const { filter, ...target } = validateScheduledTasksSearch(raw);
    return filter ? { ...target, filter } : target;
  },
  beforeLoad: ({ search }) => {
    throw redirect({ to: "/schedule", search, replace: true });
  },
});
