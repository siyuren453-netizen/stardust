import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  AuthOrchestrationReadScope,
  EnvironmentId,
  type ScopedThreadRef,
  type ThreadId,
} from "@t3tools/contracts";
import { Link, useLocation } from "@tanstack/react-router";
import {
  ActivityIcon,
  ArrowUpDownIcon,
  BotMessageSquareIcon,
  LayoutGridIcon,
  MessagesSquareIcon,
} from "lucide-react";
import { useEffect, useRef } from "react";

import {
  isAppModalPage,
  isSidebarUtilityPage,
  useNavigateToMainApp,
} from "../components/sidebar/mainAppLocation";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { useSidebar } from "../components/ui/sidebar";
import { useUiText } from "../i18n/useUiText";
import { cn } from "../lib/utils";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useThreadShells } from "../state/entities";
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
import { useMultiHostEnvironments, useScopedMultiHostTargets } from "./multiHostEnvironments";
import { useWebFileTransferBadge } from "./webFileTransferManager";

const MAX_SIDEBAR_ACTIVE_FAMILY_ROOTS = 16;

export function isDedicatedDockPath(pathname: string): boolean {
  return (
    pathname === "/overview" ||
    isSidebarUtilityPage(pathname) ||
    isAppModalPage(pathname) ||
    pathname.startsWith("/bots/")
  );
}

function dockSlotClass(active: boolean): string {
  return cn(
    "relative flex min-w-0 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-composer-control px-0.5 py-1.5 outline-none transition-colors duration-(--motion-hover) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
    active
      ? "bg-(--glimmer-pick) text-(--glimmer-accent) shadow-glimmer-pick"
      : "text-(--glimmer-t3) hover:text-(--glimmer-t1)",
  );
}

const DOCK_LABEL_CLASS = "max-w-full truncate text-2xs leading-3 font-medium";

const LAMP_DOT_SM_CLASS = "glimmer-lamp-sm";

const ATTENTION_DOT_CLASS =
  "inline-block size-1.5 shrink-0 rounded-full bg-(--glimmer-warn,var(--warning))";

export const ERROR_DOT_CLASS =
  "inline-block size-1.5 shrink-0 rounded-full bg-(--glimmer-del,var(--destructive))";

const UNREAD_DOT_CLASS =
  "inline-block size-1.5 shrink-0 rounded-full bg-(--glimmer-accent,var(--primary))";

export type OverviewSidebarIndicator =
  | { readonly kind: "attention"; readonly count: number }
  | { readonly kind: "running"; readonly count: number };

export function resolveOverviewSidebarIndicator(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  readableEnvironmentIds: ReadonlySet<EnvironmentId>,
): OverviewSidebarIndicator | null {
  let attentionCount = 0;
  let runningCount = 0;
  for (const thread of threads) {
    if (!readableEnvironmentIds.has(thread.environmentId)) continue;
    const status = classifyPersonalActiveThread(thread);
    if (status?.kind === "attention") {
      attentionCount += 1;
    } else if (status?.kind === "running") {
      runningCount += 1;
    }
  }
  if (attentionCount > 0) {
    return { kind: "attention", count: attentionCount };
  }
  if (runningCount > 0) {
    return { kind: "running", count: runningCount };
  }
  return null;
}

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

export interface ActiveAssistantHostBadge {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly kind: ButlerSidebarIndicator["kind"];
  readonly count: number;
}

function useAssistantSidebarEntryState(enabled: boolean) {
  const { targets, primaryEnvironmentId, isMultiHost, labelById } = useMultiHostEnvironments();
  const host = useLocation({
    select: (location) => (location.pathname === "/bots" ? location.search.host : undefined),
  });
  const explicitHostId =
    typeof host === "string" && host.trim().length > 0 ? EnvironmentId.make(host) : null;
  const environmentId = explicitHostId ?? primaryEnvironmentId ?? targets[0]?.environmentId ?? null;
  const { allowedTargets: readableTargets, allowedIds: readableIds } = useScopedMultiHostTargets(
    explicitHostId && !targets.some((target) => target.environmentId === explicitHostId)
      ? [
          ...targets,
          {
            environmentId: explicitHostId,
            label: labelById.get(explicitHostId) ?? explicitHostId,
            isPrimary: explicitHostId === primaryEnvironmentId,
            connected: true,
            presentation: null,
          },
        ]
      : targets,
    AuthOrchestrationReadScope,
  );
  const canReadAny = readableIds.size > 0;
  const threads = useThreadShells();
  const localVisitsByKey = useUiStateStore((state) => state.threadLastVisitedAtById);
  const hubStatus = summarizeAssistantHubStatus({
    threads,
    environmentId: null,
    environmentIds: canReadAny ? readableIds : [],
    localVisitsByKey,
  });

  const activeHostBadges: ActiveAssistantHostBadge[] = [];
  if (isMultiHost && canReadAny) {
    for (const target of readableTargets) {
      const hostSummary = summarizeAssistantHubStatus({
        threads,
        environmentId: target.environmentId,
        localVisitsByKey,
      });
      const hostIndicator = resolveButlerSidebarIndicator(hostSummary);
      if (hostIndicator) {
        activeHostBadges.push({
          environmentId: target.environmentId,
          label: target.label,
          kind: hostIndicator.kind,
          count: hostIndicator.count,
        });
      }
    }
  }

  const activeFamilyRoots =
    enabled && canReadAny ? collectActiveAssistantFamilyRoots(hubStatus) : [];
  const mounterRef = useRef<IncrementalThreadFamilyMounter | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- incrementally mounts only newly active assistant thread families and releases idle/removed ones without remounting unchanged families
  useEffect(() => {
    if (!enabled || !canReadAny) {
      mounterRef.current?.dispose();
      return;
    }
    if (mounterRef.current === null) {
      mounterRef.current = createIncrementalThreadFamilyMounter();
    }
    mounterRef.current.sync(activeFamilyRoots);
  }, [activeFamilyRoots, canReadAny, enabled]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- releases all incrementally mounted assistant thread families on unmount
  useEffect(() => {
    return () => {
      mounterRef.current?.dispose();
      mounterRef.current = null;
    };
  }, []);

  const overviewIndicator = canReadAny
    ? resolveOverviewSidebarIndicator(threads, readableIds)
    : null;

  return {
    environmentId,
    hubStatus,
    overviewIndicator,
    isMultiHost,
    activeHostBadges,
  };
}

export interface PrimaryNavigationState {
  readonly pathname: string;
  readonly environmentId: EnvironmentId | null;
  readonly primaryActiveHostId: EnvironmentId | null;
  readonly isMultiHost: boolean;
  readonly activeHostBadges: readonly ActiveAssistantHostBadge[];
  readonly isChat: boolean;
  readonly isOverview: boolean;
  readonly isBots: boolean;
  readonly isTransfer: boolean;
  readonly isMetrics: boolean;
  readonly chatShortLabel: string;
  readonly boardShortLabel: string;
  readonly botsShortLabel: string;
  readonly transferShortLabel: string;
  readonly metricsShortLabel: string;
  readonly overviewFullLabel: string;
  readonly overviewTooltip: string;
  readonly overviewIndicator: OverviewSidebarIndicator | null;
  readonly overviewDotClass: string | null;
  readonly assistantTooltip: string;
  readonly assistantIndicator: ButlerSidebarIndicator | null;
  readonly assistantDotClass: string | null;
  readonly transferLabel: string;
  readonly transferTooltip: string;
  readonly transferActiveCount: number;
  readonly transferCountLabel: string;
  readonly transferProgressPercent: number | null;
  readonly transferHasError: boolean;
  readonly metricsLabel: string;
}

export function usePrimaryNavigationState(options?: {
  readonly mountActiveFamilies?: boolean;
}): PrimaryNavigationState {
  const t = useAssistantText();
  const { t: overview } = useOverviewText();
  const { t: fileTransfer } = useFileTransferText();
  const { t: systemMetrics } = useSystemMetricsText();
  const pathname = useLocation({ select: (location) => location.pathname });
  const { environmentId, hubStatus, overviewIndicator, isMultiHost, activeHostBadges } =
    useAssistantSidebarEntryState(options?.mountActiveFamilies ?? true);
  const transferBadge = useWebFileTransferBadge();
  const transferActiveCount = Math.max(0, Math.trunc(transferBadge.activeCount));
  const transferProgressPercent =
    transferBadge.progressPercent !== null && Number.isFinite(transferBadge.progressPercent)
      ? Math.max(0, Math.min(100, Math.round(transferBadge.progressPercent)))
      : null;
  const transferCountLabel = transferActiveCount > 99 ? "99+" : String(transferActiveCount);

  const assistantIndicator = resolveButlerSidebarIndicator(hubStatus);
  const unreadLabel = hubStatus.unreadCount > 99 ? "99+" : String(hubStatus.unreadCount);
  const primaryActiveHostId = activeHostBadges[0]?.environmentId ?? environmentId;

  const isOverview = pathname === "/overview";
  const isBots = pathname === "/bots" || pathname.startsWith("/bots/");
  const isTransfer = pathname === "/transfer";
  const isMetrics = pathname === "/metrics";
  const isChat = !isDedicatedDockPath(pathname);

  const overviewFullLabel = overview("Panoramic board");
  const overviewStatusText =
    overviewIndicator?.kind === "attention"
      ? overviewIndicator.count > 1
        ? t("{count} waiting", { count: String(overviewIndicator.count) })
        : t("Waiting")
      : overviewIndicator?.kind === "running"
        ? overviewIndicator.count > 1
          ? t("{count} running", { count: String(overviewIndicator.count) })
          : t("Running")
        : null;
  const overviewTooltip = overviewStatusText
    ? `${overviewFullLabel} · ${overviewStatusText}`
    : overviewFullLabel;
  const overviewDotClass =
    overviewIndicator?.kind === "attention"
      ? ATTENTION_DOT_CLASS
      : overviewIndicator?.kind === "running"
        ? LAMP_DOT_SM_CLASS
        : null;

  const assistantStatusText =
    assistantIndicator?.kind === "waiting"
      ? assistantIndicator.count > 1
        ? t("{count} waiting", { count: String(assistantIndicator.count) })
        : t("Waiting")
      : assistantIndicator?.kind === "error"
        ? assistantIndicator.count > 1
          ? t("{count} failed", { count: String(assistantIndicator.count) })
          : t("Error")
        : assistantIndicator?.kind === "working"
          ? assistantIndicator.count > 1
            ? t("{count} running", { count: String(assistantIndicator.count) })
            : t("Running")
          : assistantIndicator?.kind === "unread"
            ? t("{count} unread", { count: unreadLabel })
            : null;
  const activeHostSummary =
    isMultiHost && activeHostBadges.length > 0
      ? activeHostBadges.map((item) => item.label).join(", ")
      : null;
  const assistantTooltip = assistantStatusText
    ? activeHostSummary
      ? `${t("Assistant messages")} · ${assistantStatusText} · ${activeHostSummary}`
      : `${t("Assistant messages")} · ${assistantStatusText}`
    : t("Assistant messages");
  const assistantDotClass =
    assistantIndicator?.kind === "error"
      ? ERROR_DOT_CLASS
      : assistantIndicator?.kind === "waiting"
        ? ATTENTION_DOT_CLASS
        : assistantIndicator?.kind === "working"
          ? LAMP_DOT_SM_CLASS
          : assistantIndicator?.kind === "unread"
            ? UNREAD_DOT_CLASS
            : null;

  const transferStatusText =
    transferActiveCount > 0
      ? transferProgressPercent !== null
        ? `${transferCountLabel} · ${transferProgressPercent}%`
        : t("{count} running", { count: transferCountLabel })
      : transferBadge.hasError
        ? t("Error")
        : null;
  const transferLabel = fileTransfer("File transfer");
  const transferShortLabel = fileTransfer("Nav files");
  const transferTooltip = transferStatusText
    ? `${transferLabel} · ${transferStatusText}`
    : transferLabel;

  const chatShortLabel = overview("Nav chat");
  const boardShortLabel = overview("Nav board");
  const botsShortLabel = t("Bots");
  const metricsLabel = systemMetrics("System metrics");
  const metricsShortLabel = systemMetrics("Nav stats");

  return {
    pathname,
    environmentId,
    primaryActiveHostId,
    isMultiHost,
    activeHostBadges,
    isChat,
    isOverview,
    isBots,
    isTransfer,
    isMetrics,
    chatShortLabel,
    boardShortLabel,
    botsShortLabel,
    transferShortLabel,
    metricsShortLabel,
    overviewFullLabel,
    overviewTooltip,
    overviewIndicator,
    overviewDotClass,
    assistantTooltip,
    assistantIndicator,
    assistantDotClass,
    transferLabel,
    transferTooltip,
    transferActiveCount,
    transferCountLabel,
    transferProgressPercent,
    transferHasError: transferBadge.hasError,
    metricsLabel,
  };
}

export function AssistantSidebarEntry() {
  const uiText = useUiText();
  const navigateToMainApp = useNavigateToMainApp();
  const { isMobile, setOpenMobile } = useSidebar();
  // Desktop hosts the 5-item primary navigation in PrimaryActivityRail; only mount active families
  // from this mobile mode dock on < md viewports so we never duplicate subscriptions.
  const nav = usePrimaryNavigationState({ mountActiveFamilies: isMobile });

  const closeSidebar = () => {
    if (isMobile) setOpenMobile(false);
  };
  const handleChatClick = () => {
    closeSidebar();
    if (!nav.isChat) {
      void navigateToMainApp();
    }
  };

  return (
    <div data-slot="assistant-sidebar-entry" className="mb-1.5 md:hidden">
      <nav
        aria-label={uiText("Navigation")}
        data-slot="sidebar-mode-dock"
        className="grid grid-cols-5 gap-0.5 rounded-rail-item bg-(--glimmer-seg) p-0.75"
      >
        <SharedTooltipTrigger
          side="bottom"
          label={nav.chatShortLabel}
          render={
            <button
              type="button"
              aria-label={nav.chatShortLabel}
              aria-current={nav.isChat ? "page" : undefined}
              data-mode-dock-item="chat"
              onClick={handleChatClick}
              className={dockSlotClass(nav.isChat)}
            >
              <MessagesSquareIcon className="size-[15px] shrink-0" aria-hidden="true" />
              <span className={DOCK_LABEL_CLASS}>{nav.chatShortLabel}</span>
            </button>
          }
        />

        <SharedTooltipTrigger
          side="bottom"
          label={nav.overviewTooltip}
          render={
            <Link
              to="/overview"
              aria-label={nav.overviewTooltip}
              aria-current={nav.isOverview ? "page" : undefined}
              onClick={closeSidebar}
              data-mode-dock-item="overview"
              className={dockSlotClass(nav.isOverview)}
            >
              <LayoutGridIcon className="size-[15px] shrink-0" aria-hidden="true" />
              <span className={DOCK_LABEL_CLASS}>{nav.boardShortLabel}</span>
              {nav.overviewIndicator && nav.overviewDotClass ? (
                <span
                  aria-hidden="true"
                  data-overview-status={nav.overviewIndicator.kind}
                  className={cn("pointer-events-none absolute top-1 right-1", nav.overviewDotClass)}
                />
              ) : null}
            </Link>
          }
        />

        <SharedTooltipTrigger
          side="bottom"
          label={nav.assistantTooltip}
          render={
            <Link
              to="/bots"
              search={{
                host: (nav.isBots ? nav.environmentId : nav.primaryActiveHostId) ?? undefined,
              }}
              activeOptions={{ includeSearch: false }}
              aria-label={nav.assistantTooltip}
              aria-current={nav.isBots ? "page" : undefined}
              onClick={closeSidebar}
              data-butler-sidebar-row=""
              data-mode-dock-item="bots"
              className={dockSlotClass(nav.isBots)}
            >
              <BotMessageSquareIcon className="size-[15px] shrink-0" aria-hidden="true" />
              <span className={DOCK_LABEL_CLASS}>{nav.botsShortLabel}</span>
              {nav.assistantIndicator && nav.assistantDotClass ? (
                <span
                  aria-hidden="true"
                  data-butler-status={nav.assistantIndicator.kind}
                  className={cn(
                    "pointer-events-none absolute top-1 right-1",
                    nav.assistantDotClass,
                  )}
                />
              ) : null}
            </Link>
          }
        />

        <SharedTooltipTrigger
          side="bottom"
          label={nav.transferTooltip}
          render={
            <Link
              to="/transfer"
              aria-label={nav.transferTooltip}
              aria-current={nav.isTransfer ? "page" : undefined}
              onClick={closeSidebar}
              data-mode-dock-item="transfer"
              className={dockSlotClass(nav.isTransfer)}
            >
              <ArrowUpDownIcon className="size-[15px] shrink-0" aria-hidden="true" />
              <span className={DOCK_LABEL_CLASS}>{nav.transferShortLabel}</span>
              {nav.transferActiveCount > 0 ? (
                <>
                  <span
                    aria-hidden="true"
                    data-sidebar-transfer-badge="active"
                    className="glimmer-num pointer-events-none absolute top-0.5 right-0.5 inline-flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-(--glimmer-accent) px-1 text-4xs leading-none font-medium text-(--glimmer-accent-fg)"
                  >
                    {nav.transferCountLabel}
                  </span>
                  {nav.transferProgressPercent !== null ? (
                    <span
                      aria-hidden="true"
                      data-sidebar-transfer-progress={String(nav.transferProgressPercent)}
                      className="pointer-events-none absolute inset-x-1.5 bottom-0.5 h-0.5 overflow-hidden rounded-full bg-(--glimmer-track)"
                    >
                      <span
                        className="block h-full rounded-full bg-(--glimmer-accent) transition-[width] duration-150"
                        style={{ width: `${nav.transferProgressPercent}%` }}
                      />
                    </span>
                  ) : null}
                </>
              ) : nav.transferHasError ? (
                <span
                  aria-hidden="true"
                  data-sidebar-transfer-badge="error"
                  className={cn("pointer-events-none absolute top-1 right-1", ERROR_DOT_CLASS)}
                />
              ) : null}
            </Link>
          }
        />

        <SharedTooltipTrigger
          side="bottom"
          label={nav.metricsLabel}
          render={
            <Link
              to="/metrics"
              aria-label={nav.metricsLabel}
              aria-current={nav.isMetrics ? "page" : undefined}
              onClick={closeSidebar}
              data-mode-dock-item="metrics"
              className={dockSlotClass(nav.isMetrics)}
            >
              <ActivityIcon className="size-[15px] shrink-0" aria-hidden="true" />
              <span className={DOCK_LABEL_CLASS}>{nav.metricsShortLabel}</span>
            </Link>
          }
        />
      </nav>
      {nav.isMultiHost && nav.activeHostBadges.length > 0 ? (
        <div
          data-slot="assistant-multihost-badges"
          className="mt-1 flex flex-wrap items-center gap-1 px-0.5"
        >
          {nav.activeHostBadges.map((badge) => {
            const dotClass =
              badge.kind === "error"
                ? ERROR_DOT_CLASS
                : badge.kind === "waiting"
                  ? ATTENTION_DOT_CLASS
                  : badge.kind === "working"
                    ? LAMP_DOT_SM_CLASS
                    : UNREAD_DOT_CLASS;
            return (
              <Link
                key={badge.environmentId}
                to="/bots"
                search={{ host: badge.environmentId }}
                onClick={closeSidebar}
                data-host-badge={badge.environmentId}
                className="inline-flex max-w-full items-center gap-1 rounded-md border border-sidebar-border bg-sidebar-control-surface px-1.5 py-0.5 text-3xs leading-3 font-medium text-sidebar-foreground transition-colors hover:border-(--glimmer-line-strong) hover:bg-(--glimmer-hover)"
              >
                <span aria-hidden="true" className={dotClass} />
                <span className="truncate">{badge.label}</span>
                <span className="glimmer-num text-sidebar-muted-foreground">{badge.count}</span>
              </Link>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
