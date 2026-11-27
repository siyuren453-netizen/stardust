import { Link } from "@tanstack/react-router";
import { BotIcon, PlusIcon } from "lucide-react";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import { Button } from "../components/ui/button";
import { useSidebar } from "../components/ui/sidebar";
import {
  useConnectedEnvironmentIds,
  useEnvironment,
  usePrimaryEnvironmentId,
} from "../state/environments";
import { useEnvironmentScope } from "../state/session";
import { useAssistantText } from "./i18n/assistantText";

export function AssistantSidebarEntry() {
  const t = useAssistantText();
  const { isMobile, setOpenMobile } = useSidebar();
  const primaryId = usePrimaryEnvironmentId();
  const connected = useConnectedEnvironmentIds();
  const environmentId = primaryId ?? connected[0] ?? null;
  const environment = useEnvironment(environmentId);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const canCreate =
    canOperate && environment?.serverConfig?.environment.capabilities.assistants === true;
  const closeSidebar = () => {
    if (isMobile) setOpenMobile(false);
  };
  return (
    <div className="mt-1 flex items-center gap-1">
      <Link
        to="/bots"
        search={{}}
        onClick={closeSidebar}
        className="flex min-h-8 min-w-0 flex-1 items-center gap-2 rounded-md px-2 text-sm text-sidebar-foreground outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-[status=active]:bg-sidebar-row-selected"
      >
        <BotIcon className="size-4 shrink-0 text-(--sidebar-icon-color)" aria-hidden />
        <span className="truncate">{t("Assistant messages")}</span>
      </Link>
      {canCreate && (
        <Button
          variant="ghost-muted"
          size="icon-sm"
          aria-label={t("New assistant")}
          render={<Link to="/bots" search={{ create: true }} onClick={closeSidebar} />}
        >
          <PlusIcon />
        </Button>
      )}
    </div>
  );
}
