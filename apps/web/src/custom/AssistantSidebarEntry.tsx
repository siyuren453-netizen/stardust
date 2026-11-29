import { Link, useLocation } from "@tanstack/react-router";
import {
  ActivityIcon,
  ArrowUpDownIcon,
  LayoutGridIcon,
  MessageSquareIcon,
  PlusIcon,
} from "lucide-react";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  EnvironmentId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { useEffect } from "react";

import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { useSidebar } from "../components/ui/sidebar";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useThreadShells } from "../state/entities";
import {
  useConnectedEnvironmentIds,
  useEnvironment,
  usePrimaryEnvironmentId,
} from "../state/environments";
import { useEnvironmentScope } from "../state/session";
import { threadFamilies } from "../state/threads";
import { useUiStateStore } from "../uiStateStore";
import { collectAssistantFamilyRoots, summarizeAssistantHubStatus } from "./assistantHub.logic";
import { useAssistantText } from "./i18n/assistantText";
import { useFileTransferText } from "./i18n/fileTransferText";
import { useOverviewText } from "./i18n/overviewText";
import { useSystemMetricsText } from "./i18n/systemMetricsText";

const entryClass =
  "flex h-7.5 min-h-7.5 min-w-0 flex-1 items-center gap-2 rounded-md px-2 text-stardust-body text-sidebar-foreground/90 outline-none transition-colors hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-[status=active]:bg-sidebar-row-selected data-[status=active]:font-medium data-[status=active]:text-sidebar-foreground";

export function AssistantSidebarEntry() {
  const t = useAssistantText();
  const { t: overview } = useOverviewText();
  const { t: fileTransfer } = useFileTransferText();
  const { t: systemMetrics } = useSystemMetricsText();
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
  const threads = useThreadShells();
  const localVisitsByKey = useUiStateStore((state) => state.threadLastVisitedAtById);
  const hubStatus = summarizeAssistantHubStatus({
    threads,
    environmentId: canRead ? environmentId : null,
    localVisitsByKey,
  });
  const familyRoots = canRead ? collectAssistantFamilyRoots(hubStatus.groups, 16) : [];
  const familyRootsKey = JSON.stringify(familyRoots);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps assistant delegated child families hydrated in the thread family registry for real-time sidebar badges
  useEffect(() => {
    const roots = JSON.parse(familyRootsKey) as ScopedThreadRef[];
    if (roots.length === 0) return;
    const releases = roots.map((ref) =>
      threadFamilies.mount(appAtomRegistry, ref.environmentId, ref.threadId),
    );
    return () => {
      for (const release of releases) release();
    };
  }, [familyRootsKey]);

  const unreadLabel = hubStatus.unreadCount > 99 ? "99+" : String(hubStatus.unreadCount);
  const closeSidebar = () => {
    if (isMobile) setOpenMobile(false);
  };
  return (
    <div className="mt-1.5 grid gap-0.5 border-b border-sidebar-border/60 pb-2">
      <div className="flex items-center gap-1">
        <Link
          to="/bots"
          search={{ host: environmentId ?? undefined }}
          activeOptions={{ includeSearch: false }}
          onClick={closeSidebar}
          className={entryClass}
        >
          <MessageSquareIcon
            className="size-3.5 shrink-0 text-(--sidebar-icon-color)"
            aria-hidden
          />
          <span className="truncate">{t("Assistant messages")}</span>
          {hubStatus.badgeKind === "waiting" ? (
            <Badge size="sm" variant="warning" className="ml-auto shrink-0">
              {hubStatus.waitingCount > 1
                ? t("{count} waiting", { count: String(hubStatus.waitingCount) })
                : t("Waiting")}
            </Badge>
          ) : hubStatus.badgeKind === "error" ? (
            <Badge size="sm" variant="error" className="ml-auto shrink-0">
              {hubStatus.errorCount > 1
                ? t("{count} failed", { count: String(hubStatus.errorCount) })
                : t("Error")}
            </Badge>
          ) : hubStatus.badgeKind === "working" ? (
            <Badge
              size="sm"
              variant="success"
              className="ml-auto shrink-0"
              aria-label={t("Running")}
            >
              <span className="size-1.5 rounded-full bg-success" aria-hidden />
              {hubStatus.runningCount > 1
                ? t("{count} running", { count: String(hubStatus.runningCount) })
                : t("Running")}
            </Badge>
          ) : hubStatus.badgeKind === "unread" ? (
            <span
              className="ml-auto inline-flex min-w-4 shrink-0 items-center justify-center rounded-full bg-primary px-1.5 py-0.5 text-2xs font-semibold leading-none tabular-nums text-primary-foreground"
              aria-label={t("{count} unread", { count: String(hubStatus.unreadCount) })}
            >
              {unreadLabel}
            </span>
          ) : null}
        </Link>
        {canCreate && (
          <Button
            variant="ghost-muted"
            size="icon-xs"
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
        <LayoutGridIcon className="size-3.5 shrink-0 text-(--sidebar-icon-color)" aria-hidden />
        <span className="truncate">{overview("Panoramic board")}</span>
      </Link>
      <Link to="/transfer" onClick={closeSidebar} className={entryClass}>
        <ArrowUpDownIcon className="size-3.5 shrink-0 text-(--sidebar-icon-color)" aria-hidden />
        <span className="truncate">{fileTransfer("File transfer")}</span>
      </Link>
      <Link to="/metrics" onClick={closeSidebar} className={entryClass}>
        <ActivityIcon className="size-3.5 shrink-0 text-(--sidebar-icon-color)" aria-hidden />
        <span className="truncate">{systemMetrics("System metrics")}</span>
      </Link>
    </div>
  );
}
