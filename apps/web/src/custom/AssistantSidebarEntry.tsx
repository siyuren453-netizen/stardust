import { Link, useLocation } from "@tanstack/react-router";
import { ActivityIcon, ArrowUpDownIcon, BotMessageSquareIcon, LayoutGridIcon } from "lucide-react";
import {
  AuthOrchestrationReadScope,
  EnvironmentId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { useEffect } from "react";

import { useSidebar } from "../components/ui/sidebar";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useThreadShells } from "../state/entities";
import { useConnectedEnvironmentIds, usePrimaryEnvironmentId } from "../state/environments";
import { useEnvironmentScope } from "../state/session";
import { threadFamilies } from "../state/threads";
import { useUiStateStore } from "../uiStateStore";
import { collectAssistantFamilyRoots, summarizeAssistantHubStatus } from "./assistantHub.logic";
import { useAssistantText } from "./i18n/assistantText";
import { useFileTransferText } from "./i18n/fileTransferText";
import { useOverviewText } from "./i18n/overviewText";
import { useSystemMetricsText } from "./i18n/systemMetricsText";

const tileClass =
  "relative flex h-9 min-w-0 items-center gap-2 rounded-lg border border-sidebar-border/65 bg-sidebar-control-surface/75 px-2.5 text-xs font-medium text-sidebar-foreground/90 outline-none transition-colors hover:border-sidebar-border hover:bg-sidebar-row-hover hover:text-sidebar-foreground active:bg-sidebar-row-active focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-[status=active]:border-primary/35 data-[status=active]:bg-sidebar-row-selected data-[status=active]:text-sidebar-foreground";

export function useAssistantSidebarEntryState(enabled: boolean) {
  const primaryId = usePrimaryEnvironmentId();
  const connected = useConnectedEnvironmentIds();
  const host = useLocation({
    select: (location) => (location.pathname === "/bots" ? location.search.host : undefined),
  });
  const environmentId =
    typeof host === "string" ? EnvironmentId.make(host) : (primaryId ?? connected[0] ?? null);
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const threads = useThreadShells();
  const localVisitsByKey = useUiStateStore((state) => state.threadLastVisitedAtById);
  const hubStatus = summarizeAssistantHubStatus({
    threads,
    environmentId: canRead ? environmentId : null,
    localVisitsByKey,
  });
  const familyRoots = enabled && canRead ? collectAssistantFamilyRoots(hubStatus.groups, 16) : [];
  const familyRootsKey = JSON.stringify(familyRoots);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps assistant delegated child families hydrated in the thread family registry for real-time sidebar badges
  useEffect(() => {
    if (!enabled) return;
    const roots = JSON.parse(familyRootsKey) as ScopedThreadRef[];
    if (roots.length === 0) return;
    const releases = roots.map((ref) =>
      threadFamilies.mount(appAtomRegistry, ref.environmentId, ref.threadId),
    );
    return () => {
      for (const release of releases) release();
    };
  }, [enabled, familyRootsKey]);

  return {
    environmentId,
    hubStatus,
  };
}

export function AssistantSidebarEntry() {
  const t = useAssistantText();
  const { t: overview } = useOverviewText();
  const { t: fileTransfer } = useFileTransferText();
  const { t: systemMetrics } = useSystemMetricsText();
  const { isMobile, setOpenMobile } = useSidebar();
  const { environmentId, hubStatus } = useAssistantSidebarEntryState(isMobile);

  const unreadLabel = hubStatus.unreadCount > 99 ? "99+" : String(hubStatus.unreadCount);
  const closeSidebar = () => {
    if (isMobile) setOpenMobile(false);
  };

  return (
    <div
      data-slot="assistant-sidebar-entry"
      className="mt-1.5 grid grid-cols-2 gap-1.5 border-b border-sidebar-border/60 pb-2 md:hidden"
    >
      <Link
        to="/bots"
        search={{ host: environmentId ?? undefined }}
        activeOptions={{ includeSearch: false }}
        onClick={closeSidebar}
        className={tileClass}
      >
        <BotMessageSquareIcon
          className="size-3.5 shrink-0 text-(--sidebar-icon-color)"
          aria-hidden="true"
        />
        <span className="min-w-0 flex-1 truncate">{t("Assistant messages")}</span>
        {hubStatus.badgeKind === "waiting" ? (
          <span
            className="size-2 shrink-0 rounded-full bg-warning"
            aria-label={
              hubStatus.waitingCount > 1
                ? t("{count} waiting", { count: String(hubStatus.waitingCount) })
                : t("Waiting")
            }
          />
        ) : hubStatus.badgeKind === "error" ? (
          <span
            className="size-2 shrink-0 rounded-full bg-destructive"
            aria-label={
              hubStatus.errorCount > 1
                ? t("{count} failed", { count: String(hubStatus.errorCount) })
                : t("Error")
            }
          />
        ) : hubStatus.badgeKind === "working" ? (
          <span
            className="size-2 shrink-0 rounded-full bg-success"
            aria-label={
              hubStatus.runningCount > 1
                ? t("{count} running", { count: String(hubStatus.runningCount) })
                : t("Running")
            }
          />
        ) : hubStatus.badgeKind === "unread" ? (
          <span
            className="inline-flex min-w-4 shrink-0 items-center justify-center rounded-full bg-primary px-1 py-0.5 text-3xs font-semibold leading-none tabular-nums text-primary-foreground"
            aria-label={t("{count} unread", { count: String(hubStatus.unreadCount) })}
          >
            {unreadLabel}
          </span>
        ) : null}
      </Link>

      <Link to="/overview" onClick={closeSidebar} className={tileClass}>
        <LayoutGridIcon
          className="size-3.5 shrink-0 text-(--sidebar-icon-color)"
          aria-hidden="true"
        />
        <span className="min-w-0 flex-1 truncate">{overview("Panoramic board")}</span>
      </Link>

      <Link to="/transfer" onClick={closeSidebar} className={tileClass}>
        <ArrowUpDownIcon
          className="size-3.5 shrink-0 text-(--sidebar-icon-color)"
          aria-hidden="true"
        />
        <span className="min-w-0 flex-1 truncate">{fileTransfer("File transfer")}</span>
      </Link>

      <Link to="/metrics" onClick={closeSidebar} className={tileClass}>
        <ActivityIcon
          className="size-3.5 shrink-0 text-(--sidebar-icon-color)"
          aria-hidden="true"
        />
        <span className="min-w-0 flex-1 truncate">{systemMetrics("System metrics")}</span>
      </Link>
    </div>
  );
}
