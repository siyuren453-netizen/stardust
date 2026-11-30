import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  AuthOrchestrationReadScope,
  EnvironmentId,
  type ScopedThreadRef,
  type ThreadId,
} from "@t3tools/contracts";
import { Link, useLocation } from "@tanstack/react-router";
import { ActivityIcon, ArrowUpDownIcon, BotMessageSquareIcon, LayoutGridIcon } from "lucide-react";
import { useEffect, useRef } from "react";

import { useSidebar } from "../components/ui/sidebar";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useThreadShells } from "../state/entities";
import { useConnectedEnvironmentIds, usePrimaryEnvironmentId } from "../state/environments";
import { useEnvironmentScope } from "../state/session";
import { threadFamilies } from "../state/threads";
import { useUiStateStore } from "../uiStateStore";
import { classifyPersonalActiveThread } from "./activeThreadStatus";
import {
  assistantThreadKey,
  summarizeAssistantHubStatus,
  type AssistantHubStatusSummary,
} from "./assistantHub.logic";
import { useAssistantText } from "./i18n/assistantText";
import { useFileTransferText } from "./i18n/fileTransferText";
import { useOverviewText } from "./i18n/overviewText";
import { useSystemMetricsText } from "./i18n/systemMetricsText";
import { useWebFileTransferBadge } from "./webFileTransferManager";

const MAX_SIDEBAR_ACTIVE_FAMILY_ROOTS = 16;

const tileClass =
  "relative flex h-9 min-w-0 items-center gap-2 rounded-lg border border-sidebar-border/65 bg-sidebar-control-surface/75 px-2.5 text-xs font-medium text-sidebar-foreground/90 outline-none transition-colors hover:border-sidebar-border hover:bg-sidebar-row-hover hover:text-sidebar-foreground active:bg-sidebar-row-active focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-[status=active]:border-primary/35 data-[status=active]:bg-sidebar-row-selected data-[status=active]:text-sidebar-foreground";

function isActiveSidebarAssistantThread(thread: EnvironmentThreadShell): boolean {
  const status = classifyPersonalActiveThread(thread);
  return status !== null && (status.kind === "running" || status.kind === "attention");
}

function resolveDelegatedParentRef(thread: EnvironmentThreadShell): ScopedThreadRef | null {
  if (thread.delegatedFrom != null) {
    return thread.delegatedFrom;
  }
  if (thread.lineage.parentThreadId !== null) {
    return scopeThreadRef(thread.environmentId, thread.lineage.parentThreadId);
  }
  if (thread.lineage.rootThreadId !== null && thread.lineage.rootThreadId !== thread.id) {
    return scopeThreadRef(thread.environmentId, thread.lineage.rootThreadId);
  }
  return null;
}

/**
 * Collects only currently running/active assistant thread family roots for the global sidebar.
 * Historical idle assistant families stay unmounted until the user opens `/bots`.
 */
export function collectActiveAssistantFamilyRoots(
  hubStatus: AssistantHubStatusSummary<EnvironmentThreadShell>,
  maxRoots = MAX_SIDEBAR_ACTIVE_FAMILY_ROOTS,
): ScopedThreadRef[] {
  const roots: ScopedThreadRef[] = [];
  const seen = new Set<string>();
  const add = (ref: ScopedThreadRef) => {
    if (roots.length >= maxRoots) return;
    const key = scopedThreadKey(ref);
    if (seen.has(key)) return;
    seen.add(key);
    roots.push(ref);
  };

  for (const group of hubStatus.groups) {
    if (roots.length >= maxRoots) break;
    const assistantKey = assistantThreadKey(group.assistant);
    const summary = hubStatus.byAssistantKey.get(assistantKey);
    if (!summary || (summary.runningCount === 0 && summary.waitingCount === 0)) {
      continue;
    }

    const historyByKey = new Map<string, EnvironmentThreadShell>();
    let addedForGroup = false;
    for (const thread of group.history) {
      historyByKey.set(assistantThreadKey(thread), thread);
      if (isActiveSidebarAssistantThread(thread)) {
        add(scopeThreadRef(thread.environmentId, thread.id));
        addedForGroup = true;
      }
    }

    const groupTasks = hubStatus.tasksByAssistantKey.get(assistantKey) ?? [];
    const groupTasksByKey = new Map<string, EnvironmentThreadShell>();
    for (const task of groupTasks) {
      groupTasksByKey.set(assistantThreadKey(task), task);
    }

    for (const task of groupTasks) {
      if (!isActiveSidebarAssistantThread(task)) continue;
      const visited = new Set<string>([assistantThreadKey(task)]);
      let cursor: EnvironmentThreadShell | undefined = task;
      while (cursor !== undefined) {
        const parentRef = resolveDelegatedParentRef(cursor);
        if (parentRef === null) break;
        const parentKey = scopedThreadKey(parentRef);
        if (historyByKey.has(parentKey)) {
          add(parentRef);
          addedForGroup = true;
          break;
        }
        if (visited.has(parentKey)) break;
        visited.add(parentKey);
        cursor = groupTasksByKey.get(parentKey);
      }
    }

    if (!addedForGroup) {
      add(scopeThreadRef(group.assistant.environmentId, group.assistant.id));
    }
  }

  return roots;
}

export interface IncrementalThreadFamilyMounter {
  readonly sync: (roots: ReadonlyArray<ScopedThreadRef>) => void;
  readonly dispose: () => void;
  readonly mountedKeys: () => ReadonlyArray<string>;
}

export function createIncrementalThreadFamilyMounter(
  mountFamily: (environmentId: EnvironmentId, threadId: ThreadId) => () => void = (
    environmentId,
    threadId,
  ) => threadFamilies.mount(appAtomRegistry, environmentId, threadId),
): IncrementalThreadFamilyMounter {
  const mounted = new Map<string, () => void>();

  return {
    sync(roots) {
      if (roots.length === 0 && mounted.size === 0) return;

      const nextByKey = new Map<string, ScopedThreadRef>();
      for (const ref of roots) {
        nextByKey.set(scopedThreadKey(ref), ref);
      }

      for (const [key, release] of Array.from(mounted.entries())) {
        if (!nextByKey.has(key)) {
          mounted.delete(key);
          release();
        }
      }

      for (const [key, ref] of nextByKey) {
        if (!mounted.has(key)) {
          mounted.set(key, mountFamily(ref.environmentId, ref.threadId));
        }
      }
    },
    dispose() {
      for (const release of mounted.values()) {
        release();
      }
      mounted.clear();
    },
    mountedKeys() {
      return Array.from(mounted.keys());
    },
  };
}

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
  const activeFamilyRoots = enabled && canRead ? collectActiveAssistantFamilyRoots(hubStatus) : [];
  const mounterRef = useRef<IncrementalThreadFamilyMounter | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- incrementally mounts only newly active assistant thread families and releases idle/removed ones without remounting unchanged families
  useEffect(() => {
    if (!enabled || !canRead) {
      mounterRef.current?.dispose();
      return;
    }
    if (mounterRef.current === null) {
      mounterRef.current = createIncrementalThreadFamilyMounter();
    }
    mounterRef.current.sync(activeFamilyRoots);
  }, [activeFamilyRoots, canRead, enabled]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- releases all incrementally mounted assistant thread families on unmount
  useEffect(() => {
    return () => {
      mounterRef.current?.dispose();
      mounterRef.current = null;
    };
  }, []);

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
  const transferBadge = useWebFileTransferBadge();
  const transferActiveCount = Math.max(0, Math.trunc(transferBadge.activeCount));
  const transferProgressPercent =
    transferBadge.progressPercent !== null && Number.isFinite(transferBadge.progressPercent)
      ? Math.max(0, Math.min(100, Math.round(transferBadge.progressPercent)))
      : null;
  const transferCountLabel = transferActiveCount > 99 ? "99+" : String(transferActiveCount);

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
        {transferActiveCount > 0 ? (
          <span
            data-sidebar-transfer-badge="active"
            className="inline-flex min-w-4 shrink-0 items-center justify-center rounded-full bg-primary px-1.5 py-0.5 text-3xs font-semibold leading-none tabular-nums text-primary-foreground"
            aria-label={
              transferProgressPercent !== null
                ? `${transferCountLabel} · ${transferProgressPercent}%`
                : t("{count} running", { count: transferCountLabel })
            }
          >
            {transferProgressPercent !== null ? `${transferProgressPercent}%` : transferCountLabel}
          </span>
        ) : transferBadge.hasError ? (
          <span
            data-sidebar-transfer-badge="error"
            className="size-2 shrink-0 rounded-full bg-destructive"
            aria-label={t("Error")}
          />
        ) : null}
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
