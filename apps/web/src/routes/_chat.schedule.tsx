import { SidebarInset } from "../components/ui/sidebar";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { ScheduledTasksSettings } from "../components/settings/ScheduledTasksSettings";
import { SettingsScopeProvider } from "../components/settings/SettingsScopeContext";
import { validateSettingsRouteSearch } from "../components/settings/settingsScopeNavigation";
import { type EnvironmentId, type ScheduledTaskId } from "@t3tools/contracts";
import type { SettingsScopeSearch } from "../components/settings/settingsScope";
import { validateScheduledTasksSearch } from "../components/settings/scheduledTasksSettings.logic";
import { OptionalFeatureOffPage } from "../components/OptionalFeatureOffPage";
import { useOptionalFeatureEnabled } from "../components/optionalFeatures";

function ScheduleRoute() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: "/schedule" });
  if (!useOptionalFeatureEnabled("scheduledTasks"))
    return <OptionalFeatureOffPage feature="Scheduled tasks" />;
  return (
    <SettingsScopeProvider
      search={search}
      onChange={(scope) => void navigate({ search: (current) => ({ ...current, ...scope }) })}
    >
      <SidebarInset className="h-full min-h-0 overflow-hidden">
        <ScheduledTasksSettings {...search} />
      </SidebarInset>
    </SettingsScopeProvider>
  );
}

export const Route = createFileRoute("/_chat/schedule")({
  validateSearch: (
    raw: Record<string, unknown>,
  ): SettingsScopeSearch & {
    environmentId?: EnvironmentId;
    taskId?: ScheduledTaskId;
    groupRoomId?: string;
    filter?: "enabled" | "paused" | undefined;
  } => ({ ...validateSettingsRouteSearch(raw), ...validateScheduledTasksSearch(raw) }),
  component: ScheduleRoute,
});
