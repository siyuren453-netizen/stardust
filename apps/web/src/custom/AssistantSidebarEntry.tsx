import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  AuthOrchestrationReadScope,
  EnvironmentId,
  type ScopedThreadRef,
  type ThreadId,
} from "@t3tools/contracts";
import { useLocation } from "@tanstack/react-router";
import { useEffect, useRef } from "react";

import { isSidebarUtilityPage } from "../components/sidebar/mainAppLocation";
import { useUiText } from "../i18n/useUiText";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useQuietThreadShells } from "../state/entities";
import { threadFamilies } from "../state/threads";
import { useWorkbenchInboxStore } from "../workbenchInboxStore";
import { attentionReason } from "../sidebarInboxPresentation";
import { useUiStateStore } from "../uiStateStore";
import { classifyPersonalActiveThread } from "./activeThreadStatus";
import {
  assistantThreadKey,
  summarizeAssistantHubStatus,
  type AssistantHubStatusSummary,
} from "./assistantHubStatus.logic";
import { useAssistantText } from "./i18n/assistantText";
import { useFileTransferText } from "./i18n/fileTransferText";
import { useOverviewText } from "./i18n/overviewText";
import { useSystemMetricsText } from "./i18n/systemMetricsText";
import { useMultiHostEnvironments, useScopedMultiHostTargets } from "./multiHostEnvironments";
import { useWebFileTransferBadge } from "./webFileTransferBadgeStore";

const MAX_SIDEBAR_ACTIVE_FAMILY_ROOTS = 16;

const ATTENTION_DOT_CLASS =
  "inline-block size-1.5 shrink-0 rounded-full bg-(--glimmer-warn,var(--warning))";

const ERROR_DOT_CLASS =
  "inline-block size-1.5 shrink-0 rounded-full bg-(--glimmer-del,var(--destructive))";

const RUNNING_DOT_CLASS =
  "inline-block size-1.5 shrink-0 rounded-full bg-(--glimmer-ok,var(--success))";

const UNREAD_DOT_CLASS =
  "inline-block size-1.5 shrink-0 rounded-full bg-(--glimmer-accent,var(--primary))";

export function isDedicatedDockPath(pathname: string): boolean {
  return isSidebarUtilityPage(pathname);
}

function isBotsPath(pathname: string): boolean {
  return pathname === "/bots" || pathname.startsWith("/bots/");
}

export function resolvePrimaryNavigationActiveFlags(pathname: string) {
  const isOverview = pathname === "/overview";
  const isBoard = pathname === "/board";
  const isBots = isBotsPath(pathname) || pathname === "/rooms";
  const isTransfer = pathname === "/transfer";
  const isGuard = pathname === "/guard";
  const isMail = pathname === "/mail";
  const isSchedule = pathname === "/schedule" || pathname === "/settings/scheduled-tasks";
  const isMetrics = pathname === "/metrics";
  const isUsage = pathname === "/usage";
  const isSettings =
    (pathname === "/settings" || pathname.startsWith("/settings/")) &&
    pathname !== "/settings/scheduled-tasks";
  const isChat = !isDedicatedDockPath(pathname);

  return {
    isChat,
    isBoard,
    isOverviewList: isOverview,
    isOverview,
    isBots,
    isTransfer,
    isGuard,
    isMail,
    isSchedule,
    isMetrics,
    isUsage,
    isSettings,
  };
}

export type OverviewSidebarIndicator =
  | { readonly kind: "attention"; readonly count: number }
  | { readonly kind: "running"; readonly count: number };

export function resolveOverviewSidebarIndicator(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  readableEnvironmentIds: ReadonlySet<EnvironmentId>,
  acknowledged: Readonly<Record<string, string>> = {},
): OverviewSidebarIndicator | null {
  let attentionCount = 0;
  let runningCount = 0;
  for (const thread of threads) {
    if (!readableEnvironmentIds.has(thread.environmentId)) continue;
    const status = classifyPersonalActiveThread(thread);
    if (
      status?.kind === "attention" ||
      (status?.kind === "error" && attentionReason(thread, acknowledged))
    ) {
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
    select: (location) => (isBotsPath(location.pathname) ? location.search.host : undefined),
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
  const threads = useQuietThreadShells();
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
  const activeFamilyRootsKey = activeFamilyRoots.map((ref) => scopedThreadKey(ref)).join("|");
  const mounterRef = useRef<IncrementalThreadFamilyMounter | null>(null);
  const lastSyncedRootsKeyRef = useRef<string | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- incrementally mounts only newly active assistant thread families and releases idle/removed ones without remounting unchanged families
  useEffect(() => {
    if (!enabled || !canReadAny) {
      mounterRef.current?.dispose();
      lastSyncedRootsKeyRef.current = null;
      return;
    }
    if (lastSyncedRootsKeyRef.current === activeFamilyRootsKey) {
      return;
    }
    if (mounterRef.current === null) {
      mounterRef.current = createIncrementalThreadFamilyMounter();
    }
    mounterRef.current.sync(activeFamilyRoots);
    lastSyncedRootsKeyRef.current = activeFamilyRootsKey;
  }, [activeFamilyRoots, activeFamilyRootsKey, canReadAny, enabled]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- releases all incrementally mounted assistant thread families on unmount
  useEffect(() => {
    return () => {
      mounterRef.current?.dispose();
      mounterRef.current = null;
      lastSyncedRootsKeyRef.current = null;
    };
  }, []);

  const acknowledged = useWorkbenchInboxStore((state) => state.acknowledgedErrors);
  const overviewIndicator = canReadAny
    ? resolveOverviewSidebarIndicator(threads, readableIds, acknowledged)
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
  readonly isBoard: boolean;
  readonly isOverviewList: boolean;
  readonly isOverview: boolean;
  readonly isBots: boolean;
  readonly isTransfer: boolean;
  readonly isGuard: boolean;
  readonly isMail: boolean;
  readonly isSchedule: boolean;
  readonly isMetrics: boolean;
  readonly isUsage: boolean;
  readonly isSettings: boolean;
  readonly chatShortLabel: string;
  readonly boardLabel: string;
  readonly overviewLabel: string;
  readonly scheduleLabel: string;
  readonly metricsLabel: string;
  readonly metricsShortLabel: string;
  readonly usageLabel: string;
  readonly boardTooltip: string;
  readonly overviewTooltip: string;
  readonly overviewIndicator: OverviewSidebarIndicator | null;
  readonly overviewDotClass: string | null;
  readonly assistantUnread: boolean;
  readonly assistantTooltip: string;
  readonly assistantIndicator: ButlerSidebarIndicator | null;
  readonly assistantDotClass: string | null;
  readonly transferLabel: string;
  readonly transferTooltip: string;
  readonly transferActiveCount: number;
  readonly transferCountLabel: string;
  readonly transferProgressPercent: number | null;
  readonly transferHasError: boolean;
}

export function usePrimaryNavigationState(options?: {
  readonly mountActiveFamilies?: boolean;
}): PrimaryNavigationState {
  const uiText = useUiText();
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

  const {
    isChat,
    isBoard,
    isOverviewList,
    isOverview,
    isBots,
    isTransfer,
    isGuard,
    isMail,
    isSchedule,
    isMetrics,
    isUsage,
    isSettings,
  } = resolvePrimaryNavigationActiveFlags(pathname);

  const boardFullLabel = overview("Panoramic board");
  const overviewLabel = uiText("Overview");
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
  const boardTooltip = overviewStatusText
    ? `${boardFullLabel} · ${overviewStatusText}`
    : boardFullLabel;
  const overviewTooltip = overviewStatusText
    ? `${overviewLabel} · ${overviewStatusText}`
    : overviewLabel;
  const overviewDotClass =
    overviewIndicator?.kind === "attention"
      ? ATTENTION_DOT_CLASS
      : overviewIndicator?.kind === "running"
        ? RUNNING_DOT_CLASS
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
      ? `${t("Assistant")} · ${assistantStatusText} · ${activeHostSummary}`
      : `${t("Assistant")} · ${assistantStatusText}`
    : t("Assistant");
  const assistantDotClass =
    assistantIndicator?.kind === "error"
      ? ERROR_DOT_CLASS
      : assistantIndicator?.kind === "waiting"
        ? ATTENTION_DOT_CLASS
        : assistantIndicator?.kind === "working"
          ? RUNNING_DOT_CLASS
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
  const transferTooltip = transferStatusText
    ? `${transferLabel} · ${transferStatusText}`
    : transferLabel;

  return {
    pathname,
    environmentId,
    primaryActiveHostId,
    isMultiHost,
    activeHostBadges,
    isChat,
    isBoard,
    isOverviewList,
    isOverview,
    isBots,
    isTransfer,
    isGuard,
    isMail,
    isSchedule,
    isMetrics,
    isUsage,
    isSettings,
    chatShortLabel: overview("Nav chat"),
    boardLabel: overview("Nav board"),
    overviewLabel,
    scheduleLabel: uiText("Scheduled runs"),
    metricsLabel: systemMetrics("System metrics"),
    metricsShortLabel: systemMetrics("Nav stats"),
    usageLabel: uiText("Usage"),
    boardTooltip,
    overviewTooltip,
    overviewIndicator,
    overviewDotClass,
    assistantUnread: hubStatus.unreadCount > 0,
    assistantTooltip,
    assistantIndicator,
    assistantDotClass,
    transferLabel,
    transferTooltip,
    transferActiveCount,
    transferCountLabel,
    transferProgressPercent,
    transferHasError: transferBadge.hasError,
  };
}
