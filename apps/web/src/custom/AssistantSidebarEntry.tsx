import { Link, useLocation } from "@tanstack/react-router";
import { ArrowUpDownIcon, LayoutGridIcon, MessageSquareIcon, PlusIcon } from "lucide-react";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  EnvironmentId,
} from "@t3tools/contracts";
import { Button } from "../components/ui/button";
import { useSidebar } from "../components/ui/sidebar";
import { useQuietThreadShells } from "../state/entities";
import {
  useConnectedEnvironmentIds,
  useEnvironment,
  usePrimaryEnvironmentId,
} from "../state/environments";
import { useEnvironmentScope } from "../state/session";
import { useUiStateStore } from "../uiStateStore";
import {
  assistantThreadKey,
  hasUnreadAssistantReply,
  isAvailableAssistant,
} from "./assistantHub.logic";
import { useAssistantText } from "./i18n/assistantText";
import { useFileTransferText } from "./i18n/fileTransferText";
import { useOverviewText } from "./i18n/overviewText";

const entryClass =
  "flex min-h-8 min-w-0 flex-1 items-center gap-2 rounded-md px-2 text-sm text-sidebar-foreground outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-[status=active]:bg-sidebar-row-selected";

export function AssistantSidebarEntry() {
  const t = useAssistantText();
  const { t: overview } = useOverviewText();
  const { t: fileTransfer } = useFileTransferText();
  const { isMobile, setOpenMobile } = useSidebar();
  const primaryId = usePrimaryEnvironmentId();
  const connected = useConnectedEnvironmentIds();
  const host = useLocation({
    select: (location) => (location.pathname === "/bots" ? location.search.host : undefined),
  });
  const environmentId =
    typeof host === "string" ? EnvironmentId.make(host) : (primaryId ?? connected[0] ?? null);
  const environment = useEnvironment(environmentId);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const canCreate =
    canOperate &&
    environment?.connection.phase === "connected" &&
    environment.serverConfig?.environment.capabilities.assistants === true;
  const threads = useQuietThreadShells();
  const assistantIds = new Set(
    threads.filter((thread) => isAvailableAssistant(thread, environmentId)).map(({ id }) => id),
  );
  const unread = useUiStateStore(
    (state) =>
      canRead &&
      threads.some(
        (thread) =>
          thread.environmentId === environmentId &&
          thread.deletedAt === null &&
          thread.archivedAt === null &&
          (assistantIds.has(thread.id) ||
            (thread.assistantConversationOf !== undefined &&
              assistantIds.has(thread.assistantConversationOf))) &&
          hasUnreadAssistantReply(
            thread,
            state.threadLastVisitedAtById[assistantThreadKey(thread)],
          ),
      ),
  );
  const closeSidebar = () => {
    if (isMobile) setOpenMobile(false);
  };
  return (
    <div className="mt-1 grid gap-0.5">
      <div className="flex items-center gap-1">
        <Link
          to="/bots"
          search={{ host: environmentId ?? undefined }}
          activeOptions={{ includeSearch: false }}
          onClick={closeSidebar}
          className={entryClass}
        >
          <MessageSquareIcon className="size-4 shrink-0 text-(--sidebar-icon-color)" aria-hidden />
          <span className="truncate">{t("Assistant messages")}</span>
          {unread && (
            <span
              className="ml-auto size-2 shrink-0 rounded-full bg-primary"
              role="img"
              aria-label={t("Unread reply")}
            />
          )}
        </Link>
        {canCreate && (
          <Button
            variant="ghost-muted"
            size="icon-sm"
            aria-label={t("New assistant")}
            render={
              <Link
                to="/bots"
                search={{ host: environmentId ?? undefined, create: true }}
                onClick={closeSidebar}
              />
            }
          >
            <PlusIcon />
          </Button>
        )}
      </div>
      <Link to="/overview" onClick={closeSidebar} className={entryClass}>
        <LayoutGridIcon className="size-4 shrink-0 text-(--sidebar-icon-color)" aria-hidden />
        <span className="truncate">{overview("Panoramic board")}</span>
      </Link>
      <Link to="/transfer" onClick={closeSidebar} className={entryClass}>
        <ArrowUpDownIcon className="size-4 shrink-0 text-(--sidebar-icon-color)" aria-hidden />
        <span className="truncate">{fileTransfer("File transfer")}</span>
      </Link>
    </div>
  );
}
