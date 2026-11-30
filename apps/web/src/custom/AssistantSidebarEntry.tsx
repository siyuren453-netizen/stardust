import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  AuthOrchestrationReadScope,
  EnvironmentId,
  type ScopedThreadRef,
  type ThreadId,
} from "@t3tools/contracts";
import { Link, useLocation } from "@tanstack/react-router";
import { ActivityIcon, ArrowUpDownIcon, LayoutGridIcon } from "lucide-react";
import { useEffect, useRef } from "react";

import { useSidebar } from "../components/ui/sidebar";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useThreadShells } from "../state/entities";
import { useConnectedEnvironmentIds, usePrimaryEnvironmentId } from "../state/environments";
import { useEnvironmentScope } from "../state/session";
import { threadFamilies } from "../state/threads";
import { useUiStateStore } from "../uiStateStore";
import { classifyPersonalActiveThread } from "./activeThreadStatus";
import { AssistantAvatar } from "./AssistantAvatar";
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

const butlerRowClass =
  "relative flex h-8.5 w-full min-w-0 items-center gap-2.25 rounded-lg px-2 text-stardust-body leading-4.5 font-medium text-sidebar-foreground outline-none transition-colors duration-(--motion-hover) hover:bg-(--glimmer-hover) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-[status=active]:bg-(--glimmer-pick) data-[status=active]:shadow-glimmer-pick";

const mobileNavRowClass =
  "relative flex h-8 min-w-0 items-center gap-2 rounded-lg bg-(--glimmer-hover) px-2 text-xs leading-4 font-medium text-(--glimmer-t2) outline-none transition-colors duration-(--motion-hover) hover:bg-(--glimmer-seg) hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-[status=active]:bg-(--glimmer-pick) data-[status=active]:text-sidebar-foreground data-[status=active]:shadow-glimmer-pick";

const LAMP_DOT_SM_CLASS = "glimmer-lamp-sm";

const ATTENTION_DOT_CLASS = "inline-block size-1.75 shrink-0 rounded-full bg-(--glimmer-inv)";

const ERROR_DOT_CLASS = "inline-block size-1.5 shrink-0 rounded-full bg-(--glimmer-bad)";

export type ButlerSidebarIndicator =
  | { readonly kind: "waiting"; readonly count: number }
  | { readonly kind: "error"; readonly count: number }
  | { readonly kind: "working"; readonly count: number }
  | { readonly kind: "unread"; readonly count: number };

export function resolveButlerSidebarIndicator(
  hubStatus: Pick<
    AssistantHubStatusSummary,
    "badgeKind" | "waitingCount" | "errorCount" | "runningCount" | "unreadCount"
  >,
): ButlerSidebarIndicator | null {
  if (hubStatus.badgeKind === "waiting") {
    return { kind: "waiting", count: Math.max(1, hubStatus.waitingCount) };
  }
  if (hubStatus.badgeKind === "error") {
    return { kind: "error", count: Math.max(1, hubStatus.errorCount) };
  }
  if (hubStatus.badgeKind === "working") {
    return { kind: "working", count: Math.max(1, hubStatus.runningCount) };
  }
  if (hubStatus.badgeKind === "unread") {
    return { kind: "unread", count: Math.max(1, hubStatus.unreadCount) };
  }
  return null;
}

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

  const indicator = resolveButlerSidebarIndicator(hubStatus);
  const unreadLabel = hubStatus.unreadCount > 99 ? "99+" : String(hubStatus.unreadCount);
  const closeSidebar = () => {
    if (isMobile) setOpenMobile(false);
  };

  return (
    <div data-slot="assistant-sidebar-entry" className="mt-2 flex flex-col gap-1">
      <Link
        to="/bots"
        search={{ host: environmentId ?? undefined }}
        activeOptions={{ includeSearch: false }}
        onClick={closeSidebar}
        data-butler-sidebar-row=""
        className={butlerRowClass}
      >
        <AssistantAvatar preset="butler" size="sm" hideStatusDot className="size-5.5" />
        <span className="min-w-0 flex-1 truncate">{t("Butler")}</span>
        {indicator?.kind === "waiting" ? (
          <span
            data-butler-status="waiting"
            className="ml-auto inline-flex shrink-0 items-center gap-1.75 text-xs leading-4 font-normal whitespace-nowrap tabular-nums text-sidebar-muted-foreground"
          >
            <span aria-hidden="true" className={ATTENTION_DOT_CLASS} />
            <span>
              {indicator.count > 1
                ? t("{count} waiting", { count: String(indicator.count) })
                : t("Waiting")}
            </span>
          </span>
        ) : indicator?.kind === "error" ? (
          <span
            data-butler-status="error"
            className="ml-auto inline-flex shrink-0 items-center gap-1.75 text-xs leading-4 font-normal whitespace-nowrap tabular-nums text-(--glimmer-bad)"
          >
            <span aria-hidden="true" className={ERROR_DOT_CLASS} />
            <span>
              {indicator.count > 1
                ? t("{count} failed", { count: String(indicator.count) })
                : t("Error")}
            </span>
          </span>
        ) : indicator?.kind === "working" ? (
          <span
            data-butler-status="working"
            className="ml-auto inline-flex shrink-0 items-center gap-1.75 text-xs leading-4 font-normal whitespace-nowrap tabular-nums text-sidebar-muted-foreground"
          >
            <span aria-hidden="true" className={LAMP_DOT_SM_CLASS} />
            <span>
              {indicator.count > 1
                ? t("{count} running", { count: String(indicator.count) })
                : t("Running")}
            </span>
          </span>
        ) : indicator?.kind === "unread" ? (
          <span
            data-butler-status="unread"
            className="ml-auto inline-flex shrink-0 items-center gap-1.5 text-xs leading-4 font-medium whitespace-nowrap tabular-nums text-sidebar-foreground/80"
          >
            <span
              aria-hidden="true"
              className="inline-block size-1.25 rounded-full bg-sidebar-foreground"
            />
            <span>{t("{count} unread", { count: unreadLabel })}</span>
          </span>
        ) : null}
      </Link>

      {/* Mobile lacks the 48px desktop activity rail, so expose the other top-level destinations softly here. */}
      <div className="grid grid-cols-3 gap-1 pt-0.5 md:hidden">
        <Link to="/overview" onClick={closeSidebar} className={mobileNavRowClass}>
          <LayoutGridIcon
            className="size-3.5 shrink-0 text-(--sidebar-icon-color)"
            aria-hidden="true"
          />
          <span className="min-w-0 flex-1 truncate">{overview("Panoramic board")}</span>
        </Link>

        <Link to="/transfer" onClick={closeSidebar} className={mobileNavRowClass}>
          <ArrowUpDownIcon
            className="size-3.5 shrink-0 text-(--sidebar-icon-color)"
            aria-hidden="true"
          />
          <span className="min-w-0 flex-1 truncate">{fileTransfer("File transfer")}</span>
          {transferActiveCount > 0 ? (
            <span
              data-sidebar-transfer-badge="active"
              className="inline-flex shrink-0 items-center gap-1 text-2xs font-medium tabular-nums text-(--glimmer-lamp-text)"
              aria-label={
                transferProgressPercent !== null
                  ? `${transferCountLabel} · ${transferProgressPercent}%`
                  : t("{count} running", { count: transferCountLabel })
              }
            >
              <span aria-hidden="true" className={LAMP_DOT_SM_CLASS} />
              <span>
                {transferProgressPercent !== null
                  ? `${transferProgressPercent}%`
                  : transferCountLabel}
              </span>
            </span>
          ) : transferBadge.hasError ? (
            <span
              data-sidebar-transfer-badge="error"
              className={ERROR_DOT_CLASS}
              aria-label={t("Error")}
            />
          ) : null}
        </Link>

        <Link to="/metrics" onClick={closeSidebar} className={mobileNavRowClass}>
          <ActivityIcon
            className="size-3.5 shrink-0 text-(--sidebar-icon-color)"
            aria-hidden="true"
          />
          <span className="min-w-0 flex-1 truncate">{systemMetrics("System metrics")}</span>
        </Link>
      </div>
    </div>
  );
}
