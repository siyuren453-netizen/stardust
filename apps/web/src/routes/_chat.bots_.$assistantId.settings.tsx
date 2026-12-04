import { createFileRoute } from "@tanstack/react-router";
import { AuthOrchestrationOperateScope, EnvironmentId } from "@t3tools/contracts";
import { PageTopBar } from "../components/shell/PageTopBar";
import { AssistantSettingsPage } from "../custom/AssistantSettingsDialog";
import { useAssistantText } from "../custom/i18n/assistantText";
import { useThreadShells } from "../state/entities";
import { useEnvironment, usePrimaryEnvironmentId } from "../state/environments";
import { useEnvironmentScope } from "../state/session";
import { useEnvironmentShellStatus } from "../state/shell";

export const Route = createFileRoute("/_chat/bots_/$assistantId/settings")({
  validateSearch: (search: Record<string, unknown>) => ({
    host: typeof search.host === "string" ? search.host : undefined,
  }),
  component: BotSettingsRoute,
});

function BotSettingsRoute() {
  const { assistantId } = Route.useParams();
  const { host } = Route.useSearch();
  const primary = usePrimaryEnvironmentId();
  const environmentId = host ? EnvironmentId.make(host) : primary;
  const environment = useEnvironment(environmentId);
  const shellStatus = useEnvironmentShellStatus(environmentId);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const threads = useThreadShells();
  const t = useAssistantText();
  const assistant = threads.find(
    (thread) =>
      thread.environmentId === environmentId &&
      thread.id === assistantId &&
      thread.assistantProfile &&
      !thread.deletedAt &&
      !thread.archivedAt,
  );
  return assistant ? (
    <AssistantSettingsPage
      key={assistant.id}
      assistant={assistant}
      canSave={
        canOperate &&
        environment?.connection.phase === "connected" &&
        environment.serverConfig?.environment.capabilities.assistantConversations === true
      }
    />
  ) : (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-card">
      <PageTopBar title={t("Bot settings")} />
      <p className="m-auto p-4 text-sm text-muted-foreground" role="status">
        {t(shellStatus === "live" ? "Could not load assistant settings" : "Loading assistants…")}
      </p>
    </div>
  );
}
