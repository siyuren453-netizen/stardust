import { resolveEnvironmentMachineName } from "@t3tools/client-runtime/connection";
import { AuthOrchestrationReadScope, EnvironmentId } from "@t3tools/contracts";
import { Link, useLocation } from "@tanstack/react-router";
import { AssistantAvatar } from "../../../custom/AssistantAvatar";
import { AssistantHubRouteContent } from "../../../custom/AssistantHubPage";
import { GroupRoomsSidebarList } from "../../../custom/GroupRoomsSidebarList";
import { buildAssistantGroups } from "../../../custom/assistantHub.logic";
import { useAssistantText } from "../../../custom/i18n/assistantText";
import { useThreadShells } from "../../../state/entities";
import { useEnvironments, usePrimaryEnvironmentId } from "../../../state/environments";
import { useEnvironmentScope } from "../../../state/session";
import { formatModelSlugName } from "@t3tools/shared/model";
import { cn } from "../../../lib/utils";

export function AssistantSecondaryNav() {
  const pathname = useLocation({ select: (location) => location.pathname });
  const settings = /^\/bots\/([^/]+)\/settings$/.exec(pathname);
  if (settings) return <BotSettingsNavigation assistantId={settings[1]!} />;
  if (pathname === "/rooms") return <GroupRoomsSidebarList />;
  return <AssistantHubRouteContent secondary />;
}

function BotSettingsNavigation({ assistantId }: { assistantId: string }) {
  const t = useAssistantText();
  const host = useLocation({ select: ({ search }) => search.host });
  const primary = usePrimaryEnvironmentId();
  const environmentId = typeof host === "string" ? EnvironmentId.make(host) : primary;
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const threads = useThreadShells();
  const groups =
    canRead && environmentId !== null ? buildAssistantGroups(threads, environmentId) : [];
  const { environments } = useEnvironments();
  const environment = environments.find((entry) => entry.environmentId === environmentId);
  const machineName =
    environments.length > 1 && environment ? resolveEnvironmentMachineName(environment) : null;
  return (
    <nav aria-label={t("Configured assistants")} className="min-h-0 flex-1 overflow-auto px-2">
      <Link
        to="/bots"
        search={{ host: environmentId ?? undefined, assistant: assistantId }}
        className="mb-2 block rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-muted"
      >
        ‹ {t("Back to assistants")}
      </Link>
      <h2 className="px-2 py-1 text-xs font-medium text-muted-foreground">
        {t("Configured assistants")} {groups.length}
      </h2>
      {groups.map(({ assistant }) => (
        <Link
          key={assistant.id}
          to="/bots/$assistantId/settings"
          params={{ assistantId: assistant.id }}
          search={{ host: assistant.environmentId }}
          aria-current={assistantId === assistant.id ? "page" : undefined}
          className={cn(
            "flex items-center gap-2.5 rounded-lg px-2 py-1.5 hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
            assistantId === assistant.id &&
              "bg-(--shell-selected-row) hover:bg-(--shell-selected-row)",
          )}
        >
          <AssistantAvatar
            preset={
              assistant.assistantProfile?.avatarPreset ??
              (assistant.assistantProfile?.kind === "butler"
                ? "butler"
                : assistant.assistantProfile?.preset)
            }
            size="sm"
            className="size-5.5"
            seed={assistant.id}
          />
          <span className="min-w-0">
            <span className="block truncate text-stardust-body font-medium">{assistant.title}</span>
            {machineName ? (
              <span className="block wrap-anywhere text-xs text-muted-foreground">
                {" "}
                {machineName}
              </span>
            ) : null}
            <span className="block truncate text-xs text-muted-foreground">
              {formatModelSlugName(assistant.modelSelection.model)}
            </span>
          </span>
        </Link>
      ))}
    </nav>
  );
}
