import { preferredMac } from "@t3tools/contracts";
import { OverviewTaskList } from "./OverviewTaskList";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  presentThreadShell,
  threadRuntimeCanArchive,
  type EnvironmentProject,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import { ProviderDriverKind, type EnvironmentId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import {
  CalendarIcon,
  LayersIcon,
  RefreshCwIcon,
  SearchIcon,
  ServerIcon,
  SlidersHorizontalIcon,
  XIcon,
} from "lucide-react";
import { memo, use, useEffect, useId, useLayoutEffect, useRef, useState } from "react";

import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { KeepAliveHiddenContext } from "../components/chat/backgroundThread";
import { getMainAppHref, useNavigateToMainApp } from "../components/sidebar/mainAppLocation";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Checkbox } from "../components/ui/checkbox";
import { Input } from "../components/ui/input";
import { Popover, PopoverPopup, PopoverTrigger } from "../components/ui/popover";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { SidebarInset } from "../components/ui/sidebar";
import { toastManager } from "../components/ui/toast";
import { isElectron } from "../env";
import { useThreadActions } from "../hooks/useThreadActions";
import { getProjectDisplayTitle } from "../i18n/projectTitle";
import { useArchivedThreadSnapshots } from "../lib/archivedThreadsState";
import { cn } from "../lib/utils";
import {
  deriveProviderEntriesByEnvironment,
  type ProviderInstanceEntry,
} from "../providerInstances";
import { useProjects, useServerConfigs, useThreadShells } from "../state/entities";
import { useEnvironmentProviders } from "../state/environments";
import { buildThreadRouteParams } from "../threadRoutes";
import { PanoramicFlowCanvas, type PanoramicProviderDisplay } from "./PanoramicFlowCanvas";
import {
  SwarmBoardView,
  fetchSubagentStatuses,
  fetchSwarmBoards,
  type SubagentStatusEntryData,
  type SwarmBoardsPayload,
} from "./SwarmBoardView";
import { getSwarmAuthErrorKey, useOverviewText, type OverviewCopyKey } from "./i18n/overviewText";
import { useMultiHostEnvironments } from "./multiHostEnvironments";
import { useGroupChatRoomsState } from "./orchestratorRooms";
import {
  createPanoramicHostRefresh,
  updatePanoramicHostResults,
  type PanoramicHostSnapshot,
  type PanoramicHostError,
} from "./panoramicHostRefresh";
import {
  buildAssistantsPanoramicData,
  buildSessionsPanoramicData,
  dispatchOpenInSplitEvent,
  isPanoramicSwarmBoardActive,
  panoramicModelPresentation,
  type PanoramicBucketFilter,
  type PanoramicSessionGroupBy,
  type PanoramicSwarmMemberStatus,
  type PanoramicTab,
  type PanoramicTimeRange,
} from "./panoramicDashboard.logic";

const ALL_AGENTS_VALUE = "__all__";
const ALL_HOSTS_VALUE = "__all__";
const SWARM_POLL_INTERVAL_MS = 8_000;

function isDocumentVisible(): boolean {
  return (
    typeof document === "undefined" || (!document.hidden && document.visibilityState !== "hidden")
  );
}

const TIME_RANGE_ITEMS: readonly {
  readonly id: PanoramicTimeRange;
  readonly labelKey: OverviewCopyKey;
}[] = [
  { id: "all", labelKey: "Time all" },
  { id: "today", labelKey: "Time today" },
  { id: "7d", labelKey: "Time 7d" },
  { id: "30d", labelKey: "Time 30d" },
];

function inferFallbackDriverKind(rawId: string): ProviderDriverKind {
  const lower = rawId.toLowerCase();
  if (lower.includes("claude")) return ProviderDriverKind.make("claudeAgent");
  if (lower.includes("antigravity") || lower.includes("gemini")) {
    return ProviderDriverKind.make("antigravity");
  }
  if (lower.includes("anthropic")) return ProviderDriverKind.make("anthropic");
  if (lower.includes("openrouter")) return ProviderDriverKind.make("openrouter");
  if (lower.includes("ollama")) return ProviderDriverKind.make("ollama");
  return ProviderDriverKind.make("codex");
}

function resolveThreadProviderInfo(
  thread: EnvironmentThreadShell,
  providerEntriesByEnv: ReadonlyMap<string, ReadonlyMap<string, ProviderInstanceEntry>>,
): PanoramicProviderDisplay {
  const instanceId =
    thread.runtime?.providerInstanceId ??
    thread.modelSelection?.instanceId ??
    thread.providerInstanceId;
  const entry = providerEntriesByEnv.get(thread.environmentId)?.get(String(instanceId));
  const modelPresentation = panoramicModelPresentation(thread.modelSelection, entry?.models);

  if (entry) {
    return {
      driverKind: entry.driverKind,
      displayName: entry.displayName,
      accentColor: entry.accentColor,
      acpRegistryAgentId: entry.acpRegistryAgentId,
      acpRegistryIconUrl: entry.acpRegistryIconUrl,
      ...modelPresentation,
    };
  }

  const fallbackName = thread.runtime?.providerName?.trim() || String(instanceId);
  return {
    driverKind: inferFallbackDriverKind(String(instanceId)),
    displayName: fallbackName,
    ...modelPresentation,
  };
}

function TallyFilterButton({
  count,
  label,
  tone = "default",
  selected,
  onClick,
  filterKey,
}: {
  readonly count: number;
  readonly label: string;
  readonly tone?: "default" | "running" | "needs_you" | "error" | undefined;
  readonly selected: boolean;
  readonly onClick: () => void;
  readonly filterKey?: PanoramicBucketFilter;
}) {
  const isZero = count === 0;
  return (
    <button
      type="button"
      aria-pressed={selected}
      data-kpi-filter={filterKey}
      data-kpi-tone={tone}
      onClick={onClick}
      className={cn(
        "inline-flex h-6.5 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border px-2 text-2xs leading-none font-medium whitespace-nowrap transition-[border-color,background-color,color,box-shadow] duration-(--motion-hover) outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
        selected
          ? tone === "needs_you"
            ? "border-warning/55 bg-warning/12 text-warning-foreground shadow-xs"
            : tone === "error"
              ? "border-destructive/55 bg-destructive/12 text-destructive shadow-xs"
              : "border-(--glimmer-line-strong) bg-(--glimmer-pick-desk) text-foreground shadow-xs"
          : "border-(--glimmer-line) bg-(--glimmer-desk)/70 text-muted-foreground hover:border-(--glimmer-line-strong) hover:bg-(--glimmer-hover) hover:text-foreground",
      )}
    >
      {tone === "running" && !isZero ? <span aria-hidden className="glimmer-lamp-sm" /> : null}
      {tone === "needs_you" && !isZero ? (
        <span aria-hidden className="inline-block size-1.5 shrink-0 rounded-full bg-warning" />
      ) : null}
      {tone === "error" && !isZero ? (
        <span aria-hidden className="inline-block size-1.5 shrink-0 rounded-full bg-destructive" />
      ) : null}
      <span>{label}</span>
      {tone === "needs_you" && !isZero ? (
        <span className="glimmer-num inline-flex h-4 min-w-4 items-center justify-center rounded-full border border-warning/35 bg-warning/18 px-1 text-3xs leading-none font-semibold text-warning-foreground">
          {count}
        </span>
      ) : tone === "error" && !isZero ? (
        <span className="glimmer-num inline-flex h-4 min-w-4 items-center justify-center rounded-full border border-destructive/35 bg-destructive/15 px-1 text-3xs leading-none font-semibold text-destructive">
          {count}
        </span>
      ) : (
        <span
          className={cn(
            "glimmer-num inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-(--glimmer-seg) px-1 text-3xs leading-none font-semibold",
            isZero
              ? "text-muted-foreground/60"
              : selected
                ? "text-foreground"
                : "text-foreground/85",
          )}
        >
          {count}
        </span>
      )}
    </button>
  );
}

function FilterCheckbox({
  checked,
  label,
  onCheckedChange,
}: {
  readonly checked: boolean;
  readonly label: string;
  readonly onCheckedChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <label
      htmlFor={id}
      className="flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-xs text-foreground select-none hover:bg-accent/55"
    >
      <Checkbox
        id={id}
        checked={checked}
        onCheckedChange={(value) => onCheckedChange(value === true)}
      />
      <span>{label}</span>
    </label>
  );
}

interface PanoramicOverviewContentProps {
  readonly hidden: boolean;
  readonly liveThreads: ReturnType<typeof useThreadShells>;
  readonly projects: ReturnType<typeof useProjects>;
  readonly providersByEnvironment: ReturnType<typeof useEnvironmentProviders>;
  readonly serverConfigs: ReturnType<typeof useServerConfigs>;
  readonly groupRoomsState: ReturnType<typeof useGroupChatRoomsState>;
  readonly multiHostTargets: ReturnType<typeof useMultiHostEnvironments>["targets"];
  readonly isMultiHost: boolean;
  readonly labelById: ReturnType<typeof useMultiHostEnvironments>["labelById"];
}

function arePanoramicOverviewContentPropsEqual(
  prev: PanoramicOverviewContentProps,
  next: PanoramicOverviewContentProps,
): boolean {
  if (prev.hidden && next.hidden) return true;
  return (
    prev.hidden === next.hidden &&
    prev.liveThreads === next.liveThreads &&
    prev.projects === next.projects &&
    prev.providersByEnvironment === next.providersByEnvironment &&
    prev.serverConfigs === next.serverConfigs &&
    prev.groupRoomsState === next.groupRoomsState &&
    prev.multiHostTargets === next.multiHostTargets &&
    prev.isMultiHost === next.isMultiHost &&
    prev.labelById === next.labelById
  );
}

const PanoramicOverviewContent = memo(function PanoramicOverviewContent({
  hidden,
  liveThreads,
  projects,
  providersByEnvironment,
  serverConfigs,
  groupRoomsState,
  multiHostTargets,
  isMultiHost,
  labelById,
}: PanoramicOverviewContentProps) {
  const { t } = useOverviewText();
  const navigate = useNavigate();
  const navigateToMainApp = useNavigateToMainApp();
  const connectedEnvironmentIds = multiHostTargets.map((target) => target.environmentId);
  const { archiveThread, unarchiveThread } = useThreadActions();

  const [activeTab, setActiveTab] = useState<PanoramicTab>("sessions");
  const [chosenHost, setSelectedHostId] = useState<string>();
  const selectedHostId =
    chosenHost ??
    preferredMac(multiHostTargets.map((t) => t.presentation ?? t))?.environmentId ??
    ALL_HOSTS_VALUE;
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [sessionGroupBy, setSessionGroupBy] = useState<PanoramicSessionGroupBy>("project");
  const [sessionTimeRange, setSessionTimeRange] = useState<PanoramicTimeRange>("all");
  const [selectedAgentId, setSelectedAgentId] = useState<string>(ALL_AGENTS_VALUE);
  const [sessionIncludeArchived, setSessionIncludeArchived] = useState(false);
  const [compactFiltersOpen, setCompactFiltersOpen] = useState(false);
  const [sessionStatusFilter, setSessionStatusFilter] = useState<PanoramicBucketFilter>("all");
  const [sessionQuery, setSessionQuery] = useState("");

  const [assistantTimeRange, setAssistantTimeRange] = useState<PanoramicTimeRange>("all");
  const [includeAssistantChats, setIncludeAssistantChats] = useState(true);
  const [includeIdleAssistants, setIncludeIdleAssistants] = useState(true);
  const [assistantIncludeArchived, setAssistantIncludeArchived] = useState(false);
  const [assistantStatusFilter, setAssistantStatusFilter] = useState<PanoramicBucketFilter>("all");
  const [assistantQuery, setAssistantQuery] = useState("");

  const [boardsByHost, setBoardsByHost] = useState<
    ReadonlyMap<EnvironmentId, PanoramicHostSnapshot<SwarmBoardsPayload>>
  >(new Map());
  const [subagentsByHost, setSubagentsByHost] = useState<
    ReadonlyMap<EnvironmentId, PanoramicHostSnapshot<readonly SubagentStatusEntryData[]>>
  >(new Map());
  const [manualRefresh, setManualRefresh] = useState<{
    scope: string;
    signal: AbortSignal;
  } | null>(null);
  const [swarmAutoRefresh, setSwarmAutoRefresh] = useState(true);
  const refreshHostsRef = useRef<{
    scope: string;
    signal: AbortSignal;
    refresh: (maxAgeMs: number, tab: PanoramicTab, force?: boolean) => Promise<void>;
  } | null>(null);

  const effectiveSelectedHostId =
    selectedHostId !== ALL_HOSTS_VALUE &&
    multiHostTargets.some((target) => target.environmentId === selectedHostId)
      ? selectedHostId
      : ALL_HOSTS_VALUE;
  const activeHostTargets =
    effectiveSelectedHostId === ALL_HOSTS_VALUE
      ? multiHostTargets
      : multiHostTargets.filter((target) => target.environmentId === effectiveSelectedHostId);
  const activeHostTargetsKey = JSON.stringify(
    activeHostTargets.map((target) => target.environmentId),
  );
  const swarmLoading =
    !hidden && manualRefresh?.scope === activeHostTargetsKey && !manualRefresh.signal.aborted;

  const shouldLoadArchived =
    !hidden &&
    ((activeTab === "sessions" && sessionIncludeArchived) ||
      (activeTab === "assistants" && assistantIncludeArchived));
  const { snapshots: archivedSnapshots } = useArchivedThreadSnapshots(
    connectedEnvironmentIds,
    shouldLoadArchived,
  );

  const handleManualRefresh = async () => {
    const hostRefresh = refreshHostsRef.current;
    if (hostRefresh?.scope !== activeHostTargetsKey) return;
    const attempt = { scope: activeHostTargetsKey, signal: hostRefresh.signal };
    setManualRefresh(attempt);
    setNowMs(Date.now());
    await hostRefresh.refresh(0, activeTab, true);
    setManualRefresh((current) => (current === attempt ? null : current));
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Cancels requests at the commit that changes the visible host scope.
  useLayoutEffect(() => {
    if (hidden) return;
    const controller = new AbortController();
    const ids = JSON.parse(activeHostTargetsKey) as EnvironmentId[];
    const loadBoards = createPanoramicHostRefresh(
      controller.signal,
      (environmentId, signal) =>
        fetchSwarmBoards({ environmentId, limit: 20, boardTail: 60, signal }),
      (id, result, completedAt) => {
        setBoardsByHost((prev) => updatePanoramicHostResults(prev, id, result, completedAt));
        setNowMs(completedAt);
      },
    );
    const loadSubagents = createPanoramicHostRefresh(
      controller.signal,
      async (environmentId, signal) => {
        const result = await fetchSubagentStatuses({ environmentId, limit: 200, signal });
        return result.ok ? { ok: true, data: result.data.subagents } : result;
      },
      (id, result, completedAt) =>
        setSubagentsByHost((prev) => updatePanoramicHostResults(prev, id, result, completedAt)),
    );
    refreshHostsRef.current = {
      scope: activeHostTargetsKey,
      signal: controller.signal,
      refresh: async (maxAgeMs, tab, force = false) => {
        const opts = force ? { force: true } : undefined;
        await Promise.all(
          ids.flatMap((id) =>
            tab === "swarm"
              ? [loadBoards(id, maxAgeMs, opts)]
              : [loadBoards(id, maxAgeMs, opts), loadSubagents(id, maxAgeMs, opts)],
          ),
        );
      },
    };
    return () => {
      refreshHostsRef.current = null;
      controller.abort();
    };
  }, [activeHostTargetsKey, hidden]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Schedules host refreshes only while the page is visible.
  useEffect(() => {
    if (hidden) return;
    const hostRefresh = refreshHostsRef.current;
    if (hostRefresh?.scope !== activeHostTargetsKey) return;
    const { refresh } = hostRefresh;

    let frameId: number | null = null;
    let timer: number | null = null;
    const handleVisibility = () => {
      if (!isDocumentVisible()) {
        if (timer !== null) window.clearInterval(timer);
        if (frameId !== null) window.cancelAnimationFrame(frameId);
        timer = null;
        frameId = null;
        return;
      }

      if (activeTab !== "swarm") {
        if (frameId === null) {
          frameId = window.requestAnimationFrame(() => {
            frameId = null;
            if (isDocumentVisible()) void refresh(Infinity, activeTab);
          });
        }
        return;
      }

      void refresh(SWARM_POLL_INTERVAL_MS, "swarm");
      if (swarmAutoRefresh && timer === null) {
        timer = window.setInterval(() => {
          if (isDocumentVisible()) void refresh(0, "swarm");
        }, SWARM_POLL_INTERVAL_MS);
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);
    handleVisibility();
    return () => {
      if (timer !== null) window.clearInterval(timer);
      if (frameId !== null) window.cancelAnimationFrame(frameId);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [activeTab, swarmAutoRefresh, activeHostTargetsKey, hidden]);

  const boards: (SwarmBoardsPayload["boards"][number] & { environmentId: EnvironmentId })[] = [];
  const swarmErrors: string[] = [];
  const subagentErrors: string[] = [];
  let scannedAt: string | null = null;
  const subagentStatuses = activeHostTargets.flatMap(({ environmentId }) =>
    (subagentsByHost.get(environmentId)?.data ?? []).map((entry) => ({ ...entry, environmentId })),
  );
  for (const { environmentId, label } of activeHostTargets) {
    const snapshot = boardsByHost.get(environmentId);
    const subagents = subagentsByHost.get(environmentId);
    function describeError(error: PanoramicHostError, lastSuccessAt: number | null) {
      const authKey = getSwarmAuthErrorKey(error.status);
      const reason = authKey ? t(authKey) : error.error;
      const message =
        lastSuccessAt === null
          ? reason
          : t("{reason} · Last updated {time}", {
              reason,
              time: new Date(lastSuccessAt).toLocaleTimeString(),
            });
      return activeHostTargets.length > 1 ? `${label} · ${message}` : message;
    }
    if (subagents?.error)
      subagentErrors.push(describeError(subagents.error, subagents.lastSuccessAt));
    if (snapshot?.error) {
      swarmErrors.push(describeError(snapshot.error, snapshot.lastSuccessAt));
    }
    if (!snapshot?.data) continue;
    if (scannedAt === null || snapshot.data.scannedAt > scannedAt) {
      scannedAt = snapshot.data.scannedAt;
    }
    for (const board of snapshot.data.boards) {
      const prefix = `[${label}] `;
      boards.push({
        ...board,
        environmentId,
        swarmId: JSON.stringify([environmentId, board.swarmId]),
        title:
          activeHostTargets.length > 1 && label && !board.title.startsWith(prefix)
            ? prefix + board.title
            : board.title,
      });
    }
  }
  boards.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  const swarmPayload = scannedAt === null ? null : { scannedAt, boards };
  const swarmError = swarmErrors.length > 0 ? swarmErrors.join("\n") : null;

  const swarmMembers: PanoramicSwarmMemberStatus[] = [];
  let activeSwarmCount = 0;
  for (const board of boards) {
    const isActive = isPanoramicSwarmBoardActive(board, nowMs);
    if (isActive) {
      activeSwarmCount += 1;
    }
    const boardStatus: "active" | "completed" = isActive ? "active" : "completed";
    for (const member of board.members) {
      if (member.role === "coordinator") continue;
      swarmMembers.push({
        environmentId: board.environmentId,
        swarmId: board.swarmId,
        swarmTitle: board.title,
        boardStatus,
        name: member.name,
        conversationId: member.conversationId,
        role: member.role,
        model: member.model,
        phase: member.phase,
        killed: member.killed,
        updatedAt: board.updatedAt,
      });
    }
  }

  const needsThreadDataset = activeTab !== "swarm";
  const providerEntriesByEnv = needsThreadDataset
    ? deriveProviderEntriesByEnvironment(
        [...providersByEnvironment.entries()].map(([environmentId, providers]) => {
          const settings = serverConfigs.get(environmentId)?.settings;
          return settings !== undefined
            ? ([environmentId, providers, settings] as const)
            : ([environmentId, providers] as const);
        }),
      )
    : new Map<string, ReadonlyMap<string, ProviderInstanceEntry>>();

  const noProjectTitle = t("No project");
  const decorateMultiHostProjectTitle = (
    environmentId: EnvironmentId,
    rawTitle: string,
  ): string => {
    if (!isMultiHost || effectiveSelectedHostId !== ALL_HOSTS_VALUE) return rawTitle;
    const hostLabel = labelById.get(environmentId);
    if (!hostLabel || rawTitle.includes(`[${hostLabel}]`)) return rawTitle;
    return `${rawTitle} · ${hostLabel}`;
  };
  const projectsByKey = new Map<string, EnvironmentProject>();
  const normalizedProjects: EnvironmentProject[] = [];
  if (needsThreadDataset) {
    for (const project of projects) {
      if (
        effectiveSelectedHostId !== ALL_HOSTS_VALUE &&
        project.environmentId !== effectiveSelectedHostId
      ) {
        continue;
      }
      const baseTitle = getProjectDisplayTitle(project, noProjectTitle);
      const title = decorateMultiHostProjectTitle(project.environmentId, baseTitle);
      const normalized = title === project.title ? project : { ...project, title };
      const key = `${normalized.environmentId}:${normalized.id}`;
      projectsByKey.set(key, normalized);
      normalizedProjects.push(normalized);
    }
    if (shouldLoadArchived) {
      for (const entry of archivedSnapshots) {
        if (
          effectiveSelectedHostId !== ALL_HOSTS_VALUE &&
          entry.environmentId !== effectiveSelectedHostId
        ) {
          continue;
        }
        for (const project of entry.snapshot.projects) {
          const key = `${entry.environmentId}:${project.id}`;
          if (projectsByKey.has(key)) continue;
          const scoped: EnvironmentProject = { ...project, environmentId: entry.environmentId };
          const baseTitle = getProjectDisplayTitle(scoped, noProjectTitle);
          const title = decorateMultiHostProjectTitle(entry.environmentId, baseTitle);
          const normalized = title === scoped.title ? scoped : { ...scoped, title };
          projectsByKey.set(key, normalized);
          normalizedProjects.push(normalized);
        }
      }
    }
  }

  const mergedThreads: EnvironmentThreadShell[] = needsThreadDataset
    ? liveThreads.filter(
        (thread) =>
          effectiveSelectedHostId === ALL_HOSTS_VALUE ||
          thread.environmentId === effectiveSelectedHostId,
      )
    : [];
  if (needsThreadDataset && shouldLoadArchived && archivedSnapshots.length > 0) {
    const seenThreadKeys = new Set(
      mergedThreads.map((thread) =>
        scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
      ),
    );
    for (const entry of archivedSnapshots) {
      if (
        effectiveSelectedHostId !== ALL_HOSTS_VALUE &&
        entry.environmentId !== effectiveSelectedHostId
      ) {
        continue;
      }
      for (const rawThread of entry.snapshot.threads) {
        const key = scopedThreadKey(scopeThreadRef(entry.environmentId, rawThread.id));
        if (seenThreadKeys.has(key)) continue;
        seenThreadKeys.add(key);
        mergedThreads.push(presentThreadShell(entry.environmentId, rawThread));
      }
    }
  }

  const resolveProviderDisplay = (thread: EnvironmentThreadShell): PanoramicProviderDisplay =>
    resolveThreadProviderInfo(thread, providerEntriesByEnv);

  const sessionsData =
    activeTab === "sessions"
      ? buildSessionsPanoramicData({
          threads: mergedThreads,
          projects: normalizedProjects,
          groupRooms: groupRoomsState.rooms,
          externalSubagentStatuses: subagentStatuses,
          swarmMembers,
          resolveAgent: (thread) => {
            const instanceId =
              thread.runtime?.providerInstanceId ??
              thread.modelSelection?.instanceId ??
              thread.providerInstanceId;
            const display = resolveProviderDisplay(thread);
            return { id: String(instanceId), label: display.displayName };
          },
          groupBy: sessionGroupBy,
          timeRange: sessionTimeRange,
          agentId: selectedAgentId === ALL_AGENTS_VALUE ? null : selectedAgentId,
          includeArchived: sessionIncludeArchived,
          statusFilter: sessionStatusFilter,
          query: sessionQuery,
          nowMs,
        })
      : null;

  const assistantsData =
    activeTab === "assistants"
      ? buildAssistantsPanoramicData({
          threads: mergedThreads,
          projects: normalizedProjects,
          externalSubagentStatuses: subagentStatuses,
          swarmMembers,
          timeRange: assistantTimeRange,
          includeAssistantChats,
          includeIdleAssistants,
          includeArchived: assistantIncludeArchived,
          statusFilter: assistantStatusFilter,
          query: assistantQuery,
          nowMs,
        })
      : null;

  const handleOpenThread = (thread: EnvironmentThreadShell) => {
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id)),
    });
  };

  const handleOpenAssistant = (assistant: EnvironmentThreadShell) => {
    void navigate({
      to: "/bots",
      search: { host: assistant.environmentId, assistant: assistant.id },
    });
  };

  const handleOpenInSplit = (thread: EnvironmentThreadShell) => {
    dispatchOpenInSplitEvent({
      environmentId: thread.environmentId,
      threadId: thread.id,
      title: thread.title,
    });
    const mainHref = getMainAppHref();
    if (mainHref !== null && mainHref !== "/") {
      void navigateToMainApp();
      return;
    }
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id)),
    });
  };

  const handleToggleArchive = async (thread: EnvironmentThreadShell) => {
    const ref = scopeThreadRef(thread.environmentId, thread.id);
    if (thread.archivedAt != null) {
      const result = await unarchiveThread(ref);
      if (result._tag === "Failure") {
        toastManager.add({ type: "error", title: t("Thread unarchive failed") });
      }
      return;
    }
    if (!threadRuntimeCanArchive(thread.runtime)) {
      toastManager.add({ type: "info", title: t("Thread archive active blocked") });
      return;
    }
    const result = await archiveThread(ref);
    if (result._tag === "Failure") {
      toastManager.add({ type: "error", title: t("Thread archive failed") });
    }
  };

  const handleSessionStatusClick = (next: PanoramicBucketFilter) => {
    setSessionStatusFilter((current) => (next !== "all" && current === next ? "all" : next));
  };

  const handleAssistantStatusClick = (next: PanoramicBucketFilter) => {
    setAssistantStatusFilter((current) => (next !== "all" && current === next ? "all" : next));
  };

  const handleResetSessionFilters = () => {
    setSessionTimeRange("all");
    setSelectedAgentId(ALL_AGENTS_VALUE);
    setSessionIncludeArchived(false);
    setSessionStatusFilter("all");
    setSessionQuery("");
  };

  const handleResetAssistantFilters = () => {
    setAssistantTimeRange("all");
    setIncludeAssistantChats(true);
    setIncludeIdleAssistants(true);
    setAssistantIncludeArchived(false);
    setAssistantStatusFilter("all");
    setAssistantQuery("");
  };

  const selectedAgentLabel =
    selectedAgentId === ALL_AGENTS_VALUE
      ? t("All agents")
      : (sessionsData?.agentOptions.find((option) => option.id === selectedAgentId)?.label ??
        t("All agents"));

  const sessionRangeLabel = t(
    TIME_RANGE_ITEMS.find((item) => item.id === sessionTimeRange)?.labelKey ?? "Time all",
  );
  const assistantRangeLabel = t(
    TIME_RANGE_ITEMS.find((item) => item.id === assistantTimeRange)?.labelKey ?? "Time all",
  );

  const sessionPopoverFilterCount =
    Number(selectedAgentId !== ALL_AGENTS_VALUE) + Number(sessionIncludeArchived);
  const assistantPopoverFilterCount =
    Number(!includeAssistantChats) +
    Number(!includeIdleAssistants) +
    Number(assistantIncludeArchived);

  const hasSessionFilter =
    sessionTimeRange !== "all" ||
    sessionPopoverFilterCount > 0 ||
    sessionStatusFilter !== "all" ||
    sessionQuery.trim().length > 0;

  const hasAssistantFilter =
    assistantTimeRange !== "all" ||
    assistantPopoverFilterCount > 0 ||
    assistantStatusFilter !== "all" ||
    assistantQuery.trim().length > 0;

  const tabs: readonly {
    readonly id: PanoramicTab;
    readonly label: string;
    readonly count?: number | undefined;
  }[] = [
    { id: "sessions", label: t("Sessions overview") },
    { id: "assistants", label: t("Assistants overview") },
    {
      id: "swarm",
      label: t("Swarm collaboration"),
      count: activeSwarmCount > 0 ? activeSwarmCount : undefined,
    },
  ];

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <div className="@container/panoramic flex min-h-0 min-w-0 flex-1 flex-col bg-transparent">
        {/* Layer 1: Clean title + view switcher + refresh (no close button; use left 48px rail) */}
        <WorkspacePageHeader
          electron={isElectron}
          showQuota={false}
          className="relative z-20 gap-2 border-b border-(--glimmer-line) bg-transparent sm:gap-3"
        >
          <div className="flex h-full min-w-0 flex-1 items-center gap-3">
            <h1 className="hidden shrink-0 text-xs leading-4 font-semibold tracking-tight text-foreground @min-[36rem]/panoramic:block">
              {t("Panoramic board")}
            </h1>
            <div
              role="tablist"
              aria-label={t("Panoramic board")}
              className="[-webkit-app-region:no-drag] flex h-full min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden @min-[36rem]/panoramic:flex-none @min-[36rem]/panoramic:shrink-0"
            >
              {tabs.map((tab) => {
                const selected = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => {
                      setActiveTab(tab.id);
                      setCompactFiltersOpen(false);
                      setNowMs(Date.now());
                    }}
                    className={cn(
                      "[-webkit-app-region:no-drag] inline-flex h-6.5 shrink-0 cursor-pointer select-none items-center gap-1.5 rounded-composer-control px-2 text-xs leading-none font-medium whitespace-nowrap transition-colors duration-(--motion-hover) outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
                      selected
                        ? "bg-(--glimmer-pick-desk) text-foreground"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <span>{tab.label}</span>
                    {tab.count !== undefined ? (
                      <span className="glimmer-num tabular-nums text-2xs font-medium text-(--glimmer-lamp-text)">
                        {tab.count}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="[-webkit-app-region:no-drag] ml-auto flex h-full shrink-0 items-center gap-1.5">
            {isMultiHost ? (
              <Select
                value={effectiveSelectedHostId}
                onValueChange={(value) => {
                  setSelectedHostId(value ?? ALL_HOSTS_VALUE);
                }}
              >
                <SelectTrigger size="xs" variant="ghost" aria-label={t("Filter by host")}>
                  <ServerIcon className="size-3.5 shrink-0 opacity-70" aria-hidden />
                  <SelectValue>
                    {effectiveSelectedHostId === ALL_HOSTS_VALUE
                      ? t("All hosts")
                      : (labelById.get(effectiveSelectedHostId as EnvironmentId) ??
                        effectiveSelectedHostId)}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  <SelectItem value={ALL_HOSTS_VALUE}>{t("All hosts")}</SelectItem>
                  {multiHostTargets.map((target) => (
                    <SelectItem key={target.environmentId} value={target.environmentId}>
                      {target.label}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            ) : null}
            {activeTab !== "swarm" ? (
              <>
                <div className="@min-[48rem]/panoramic:hidden">
                  <Button
                    size="icon-sm"
                    variant={
                      (activeTab === "sessions" ? hasSessionFilter : hasAssistantFilter)
                        ? "secondary"
                        : "ghost-muted"
                    }
                    aria-label={t("Filters")}
                    aria-expanded={compactFiltersOpen}
                    onClick={() => setCompactFiltersOpen((open) => !open)}
                  >
                    <SlidersHorizontalIcon aria-hidden />
                  </Button>
                </div>
                <div className="flex h-full items-center">
                  <Button
                    size="icon-sm"
                    variant="ghost-muted"
                    aria-label={t("Refresh board")}
                    disabled={swarmLoading}
                    onClick={() => void handleManualRefresh()}
                  >
                    <RefreshCwIcon aria-hidden />
                  </Button>
                </div>
              </>
            ) : null}
          </div>
        </WorkspacePageHeader>

        {activeTab !== "swarm" && (subagentErrors.length > 0 || swarmErrors.length > 0) ? (
          <p role="status" className="whitespace-pre-line px-3 py-1 text-xs text-destructive">
            {[...new Set([...subagentErrors, ...swarmErrors])].join("\n")}
          </p>
        ) : null}

        {activeTab === "sessions" && sessionsData ? (
          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto @min-[48rem]/panoramic:overflow-hidden">
            {/* Layer 2: Compact filter pills + segmented control & search */}
            <div
              className={cn(
                "flex shrink-0 flex-col gap-1.5 border-b border-(--glimmer-line) bg-(--glimmer-raise)/42 px-3 py-1.5 sm:px-4 [[data-stardust-wallpaper='on']_&]:bg-(--glimmer-bg)/32",
                !compactFiltersOpen && "@max-[48rem]/panoramic:hidden",
              )}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div
                  role="group"
                  aria-label={t("Filter by status")}
                  className="flex min-w-0 items-center gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
                >
                  <TallyFilterButton
                    filterKey="all"
                    count={sessionsData.kpi.total}
                    label={t("All")}
                    selected={sessionStatusFilter === "all"}
                    onClick={() => handleSessionStatusClick("all")}
                  />
                  <TallyFilterButton
                    filterKey="running"
                    count={sessionsData.kpi.running}
                    label={t("KPI in progress")}
                    tone="running"
                    selected={sessionStatusFilter === "running"}
                    onClick={() => handleSessionStatusClick("running")}
                  />
                  <TallyFilterButton
                    filterKey="needs_you"
                    count={sessionsData.kpi.needsYou}
                    label={t("KPI needs you")}
                    tone="needs_you"
                    selected={sessionStatusFilter === "needs_you"}
                    onClick={() => handleSessionStatusClick("needs_you")}
                  />
                  <TallyFilterButton
                    filterKey="error"
                    count={sessionsData.kpi.error}
                    label={t("KPI error")}
                    tone="error"
                    selected={sessionStatusFilter === "error"}
                    onClick={() => handleSessionStatusClick("error")}
                  />
                  <TallyFilterButton
                    filterKey="done"
                    count={sessionsData.kpi.done}
                    label={t("KPI completed")}
                    selected={sessionStatusFilter === "done"}
                    onClick={() => handleSessionStatusClick("done")}
                  />
                </div>

                <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                  <div
                    role="group"
                    aria-label={t("Grouping mode")}
                    className="inline-flex shrink-0 items-center gap-0.5 rounded-lg bg-(--glimmer-seg) p-0.5"
                  >
                    {(
                      [
                        { id: "project", labelKey: "Group by project" },
                        { id: "conversation", labelKey: "Group by conversation" },
                      ] as const
                    ).map((option) => {
                      const selected = sessionGroupBy === option.id;
                      return (
                        <button
                          key={option.id}
                          type="button"
                          aria-pressed={selected}
                          onClick={() => setSessionGroupBy(option.id)}
                          className={cn(
                            "inline-flex h-5.5 shrink-0 cursor-pointer items-center rounded-composer-control px-2 text-2xs leading-none font-medium whitespace-nowrap transition-colors duration-(--motion-hover) outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
                            selected
                              ? "bg-(--glimmer-seg-on) text-foreground"
                              : "text-muted-foreground hover:text-foreground",
                          )}
                        >
                          {t(option.labelKey)}
                        </button>
                      );
                    })}
                  </div>

                  <div className="shrink-0">
                    <Select
                      value={sessionTimeRange}
                      onValueChange={(value) => {
                        if (value) {
                          setSessionTimeRange(value as PanoramicTimeRange);
                          setNowMs(Date.now());
                        }
                      }}
                    >
                      <SelectTrigger size="xs" variant="ghost" aria-label={t("Time range")}>
                        <CalendarIcon className="size-3.5 shrink-0 opacity-70" aria-hidden />
                        <SelectValue>{sessionRangeLabel}</SelectValue>
                      </SelectTrigger>
                      <SelectPopup>
                        {TIME_RANGE_ITEMS.map((item) => (
                          <SelectItem key={item.id} value={item.id}>
                            {t(item.labelKey)}
                          </SelectItem>
                        ))}
                      </SelectPopup>
                    </Select>
                  </div>

                  <Popover>
                    <PopoverTrigger
                      render={
                        <Button
                          size="xs"
                          variant={sessionPopoverFilterCount > 0 ? "secondary" : "ghost-muted"}
                        >
                          <SlidersHorizontalIcon />
                          <span>{t("Filters")}</span>
                          {sessionPopoverFilterCount > 0 ? (
                            <span className="glimmer-num">({sessionPopoverFilterCount})</span>
                          ) : null}
                        </Button>
                      }
                    />
                    <PopoverPopup align="end" padding="compact" width="sm">
                      <div className="flex flex-col gap-2.5">
                        <div className="flex flex-col gap-1">
                          <span className="px-1 text-2xs font-medium text-muted-foreground">
                            {t("Filter by agent")}
                          </span>
                          <Select
                            value={selectedAgentId}
                            onValueChange={(value) => setSelectedAgentId(value ?? ALL_AGENTS_VALUE)}
                          >
                            <SelectTrigger size="xs" aria-label={t("Filter by agent")}>
                              <LayersIcon className="size-3.5 shrink-0 opacity-75" aria-hidden />
                              <SelectValue>{selectedAgentLabel}</SelectValue>
                            </SelectTrigger>
                            <SelectPopup>
                              <SelectItem value={ALL_AGENTS_VALUE}>{t("All agents")}</SelectItem>
                              {sessionsData.agentOptions.map((option) => (
                                <SelectItem key={option.id} value={option.id}>
                                  {option.label} ({option.count})
                                </SelectItem>
                              ))}
                            </SelectPopup>
                          </Select>
                        </div>

                        <FilterCheckbox
                          checked={sessionIncludeArchived}
                          label={t("Include archived")}
                          onCheckedChange={setSessionIncludeArchived}
                        />

                        {hasSessionFilter ? (
                          <div className="border-t border-(--glimmer-line) pt-2">
                            <Button
                              size="xs"
                              variant="ghost-muted"
                              onClick={handleResetSessionFilters}
                            >
                              {t("Clear filters")}
                            </Button>
                          </div>
                        ) : null}
                      </div>
                    </PopoverPopup>
                  </Popover>

                  {hasSessionFilter ? (
                    <Button size="xs" variant="ghost-muted" onClick={handleResetSessionFilters}>
                      {t("Clear filters")}
                    </Button>
                  ) : null}

                  <div className="flex w-full items-center gap-1.5 sm:w-40 lg:w-48">
                    <SearchIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                    <div className="relative min-w-0 flex-1">
                      <Input
                        size="compact"
                        type="search"
                        value={sessionQuery}
                        onChange={(event) => setSessionQuery(event.target.value)}
                        placeholder={t("Search sessions placeholder")}
                        aria-label={t("Search sessions placeholder")}
                      />
                      {sessionQuery.length > 0 ? (
                        <button
                          type="button"
                          aria-label={t("Clear search")}
                          onClick={() => setSessionQuery("")}
                          className="absolute top-1/2 right-1.5 z-10 inline-flex size-5 min-h-0 min-w-0 -translate-y-1/2 cursor-pointer items-center justify-center rounded-sm text-muted-foreground hover:text-foreground"
                        >
                          <XIcon className="size-3" />
                        </button>
                      ) : null}
                    </div>
                  </div>
                </div>
              </div>

              <div className="glimmer-num flex flex-wrap items-center gap-x-2 text-2xs leading-4 text-muted-foreground">
                <span>
                  {sessionGroupBy === "project"
                    ? t("{count} projects", { count: sessionsData.totalGroups })
                    : t("{count} conversations", { count: sessionsData.totalGroups })}
                </span>
                {sessionsData.totalSubagents > 0 ? (
                  <>
                    <span aria-hidden>·</span>
                    <span>{t("{count} subagents", { count: sessionsData.totalSubagents })}</span>
                  </>
                ) : null}
                {sessionsData.runningSubagents > 0 ? (
                  <>
                    <span aria-hidden>·</span>
                    <span className="font-medium text-(--glimmer-lamp-text)">
                      {t("{count} running", { count: sessionsData.runningSubagents })}
                    </span>
                  </>
                ) : null}
                {isMultiHost ? (
                  <>
                    <span aria-hidden>·</span>
                    <span className="inline-flex flex-wrap items-center gap-1">
                      <span>{t("{count} hosts", { count: activeHostTargets.length })}</span>
                      {activeHostTargets.map((host) => (
                        <Badge
                          key={host.environmentId}
                          size="sm"
                          variant="outline"
                          data-host-badge={host.environmentId}
                        >
                          {host.label}
                        </Badge>
                      ))}
                    </span>
                  </>
                ) : null}
              </div>
            </div>

            {sessionsData.groups.length === 0 ? (
              <div className="flex flex-1 flex-col bg-transparent pb-safe md:pb-0">
                <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 py-12 text-center">
                  <p className="text-xs font-medium text-foreground">
                    {hasSessionFilter ? t("No matching threads") : t("No sessions yet")}
                  </p>
                  <p className="text-2xs text-pretty text-muted-foreground">
                    {hasSessionFilter ? t("No matching threads hint") : t("No sessions hint")}
                  </p>
                  {hasSessionFilter ? (
                    <Button size="xs" variant="outline" onClick={handleResetSessionFilters}>
                      {t("Clear filters")}
                    </Button>
                  ) : null}
                </div>
              </div>
            ) : (
              <PanoramicFlowCanvas
                mode="sessions"
                data={sessionsData}
                groupBy={sessionGroupBy}
                projectsByKey={projectsByKey}
                resolveProviderDisplay={resolveProviderDisplay}
                nowMs={nowMs}
                onOpenThread={handleOpenThread}
                onOpenSplit={handleOpenInSplit}
                onToggleArchive={(thread) => void handleToggleArchive(thread)}
              />
            )}
          </div>
        ) : activeTab === "assistants" && assistantsData ? (
          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto @min-[48rem]/panoramic:overflow-hidden">
            {/* Layer 2: Compact filter pills + filter controls */}
            <div
              className={cn(
                "flex shrink-0 flex-col gap-1.5 border-b border-(--glimmer-line) bg-(--glimmer-raise)/42 px-3 py-1.5 sm:px-4 [[data-stardust-wallpaper='on']_&]:bg-(--glimmer-bg)/32",
                !compactFiltersOpen && "@max-[48rem]/panoramic:hidden",
              )}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div
                  role="group"
                  aria-label={t("Filter by status")}
                  className="flex min-w-0 items-center gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
                >
                  <TallyFilterButton
                    filterKey="all"
                    count={assistantsData.kpi.total}
                    label={t("All")}
                    selected={assistantStatusFilter === "all"}
                    onClick={() => handleAssistantStatusClick("all")}
                  />
                  <TallyFilterButton
                    filterKey="running"
                    count={assistantsData.kpi.running}
                    label={t("KPI in progress")}
                    tone="running"
                    selected={assistantStatusFilter === "running"}
                    onClick={() => handleAssistantStatusClick("running")}
                  />
                  <TallyFilterButton
                    filterKey="needs_you"
                    count={assistantsData.kpi.needsYou}
                    label={t("KPI needs you")}
                    tone="needs_you"
                    selected={assistantStatusFilter === "needs_you"}
                    onClick={() => handleAssistantStatusClick("needs_you")}
                  />
                  <TallyFilterButton
                    filterKey="error"
                    count={assistantsData.kpi.error}
                    label={t("KPI error")}
                    tone="error"
                    selected={assistantStatusFilter === "error"}
                    onClick={() => handleAssistantStatusClick("error")}
                  />
                  <TallyFilterButton
                    filterKey="done"
                    count={assistantsData.kpi.done}
                    label={t("KPI completed")}
                    selected={assistantStatusFilter === "done"}
                    onClick={() => handleAssistantStatusClick("done")}
                  />
                </div>

                <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                  <div className="shrink-0">
                    <Select
                      value={assistantTimeRange}
                      onValueChange={(value) => {
                        if (value) {
                          setAssistantTimeRange(value as PanoramicTimeRange);
                          setNowMs(Date.now());
                        }
                      }}
                    >
                      <SelectTrigger size="xs" variant="ghost" aria-label={t("Time range")}>
                        <CalendarIcon className="size-3.5 shrink-0 opacity-70" aria-hidden />
                        <SelectValue>{assistantRangeLabel}</SelectValue>
                      </SelectTrigger>
                      <SelectPopup>
                        {TIME_RANGE_ITEMS.map((item) => (
                          <SelectItem key={item.id} value={item.id}>
                            {t(item.labelKey)}
                          </SelectItem>
                        ))}
                      </SelectPopup>
                    </Select>
                  </div>

                  <Popover>
                    <PopoverTrigger
                      render={
                        <Button
                          size="xs"
                          variant={assistantPopoverFilterCount > 0 ? "secondary" : "ghost-muted"}
                        >
                          <SlidersHorizontalIcon />
                          <span>{t("Filters")}</span>
                          {assistantPopoverFilterCount > 0 ? (
                            <span className="glimmer-num">({assistantPopoverFilterCount})</span>
                          ) : null}
                        </Button>
                      }
                    />
                    <PopoverPopup align="end" padding="compact" width="sm">
                      <div className="flex flex-col gap-1">
                        <FilterCheckbox
                          checked={includeAssistantChats}
                          label={t("Include assistant chats")}
                          onCheckedChange={setIncludeAssistantChats}
                        />
                        <FilterCheckbox
                          checked={includeIdleAssistants}
                          label={t("Include idle assistants")}
                          onCheckedChange={setIncludeIdleAssistants}
                        />
                        <FilterCheckbox
                          checked={assistantIncludeArchived}
                          label={t("Include archived")}
                          onCheckedChange={setAssistantIncludeArchived}
                        />
                        {hasAssistantFilter ? (
                          <div className="mt-1 border-t border-(--glimmer-line) pt-2">
                            <Button
                              size="xs"
                              variant="ghost-muted"
                              onClick={handleResetAssistantFilters}
                            >
                              {t("Clear filters")}
                            </Button>
                          </div>
                        ) : null}
                      </div>
                    </PopoverPopup>
                  </Popover>

                  {hasAssistantFilter ? (
                    <Button size="xs" variant="ghost-muted" onClick={handleResetAssistantFilters}>
                      {t("Clear filters")}
                    </Button>
                  ) : null}

                  <div className="flex w-full items-center gap-1.5 sm:w-40 lg:w-48">
                    <SearchIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                    <div className="relative min-w-0 flex-1">
                      <Input
                        size="compact"
                        type="search"
                        value={assistantQuery}
                        onChange={(event) => setAssistantQuery(event.target.value)}
                        placeholder={t("Search assistants placeholder")}
                        aria-label={t("Search assistants placeholder")}
                      />
                      {assistantQuery.length > 0 ? (
                        <button
                          type="button"
                          aria-label={t("Clear search")}
                          onClick={() => setAssistantQuery("")}
                          className="absolute top-1/2 right-1.5 z-10 inline-flex size-5 min-h-0 min-w-0 -translate-y-1/2 cursor-pointer items-center justify-center rounded-sm text-muted-foreground hover:text-foreground"
                        >
                          <XIcon className="size-3" />
                        </button>
                      ) : null}
                    </div>
                  </div>
                </div>
              </div>

              <div className="glimmer-num flex flex-wrap items-center gap-x-2 text-2xs leading-4 text-muted-foreground">
                <span>
                  {assistantsData.initiatorCount} {t("KPI people")}
                </span>
                <span aria-hidden>·</span>
                <span>
                  {t("{active}/{total} active assistants", {
                    active: assistantsData.activeAssistantCount,
                    total: assistantsData.totalAssistantCount,
                  })}
                </span>
              </div>
            </div>

            {assistantsData.assistants.length === 0 ? (
              <div className="flex flex-1 flex-col bg-transparent pb-safe md:pb-0">
                <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 py-12 text-center">
                  <p className="text-xs font-medium text-foreground">
                    {assistantsData.totalAssistantCount === 0
                      ? t("No assistants configured")
                      : t("No matching assistants")}
                  </p>
                  <p className="text-2xs text-pretty text-muted-foreground">
                    {assistantsData.totalAssistantCount === 0
                      ? t("No assistants hint")
                      : t("No matching threads hint")}
                  </p>
                  {assistantsData.totalAssistantCount > 0 && hasAssistantFilter ? (
                    <Button size="xs" variant="outline" onClick={handleResetAssistantFilters}>
                      {t("Clear filters")}
                    </Button>
                  ) : null}
                </div>
              </div>
            ) : (
              <PanoramicFlowCanvas
                mode="assistants"
                data={assistantsData}
                projectsByKey={projectsByKey}
                resolveProviderDisplay={resolveProviderDisplay}
                nowMs={nowMs}
                onOpenThread={handleOpenThread}
                onOpenAssistant={handleOpenAssistant}
                onOpenSplit={handleOpenInSplit}
                onToggleArchive={(thread) => void handleToggleArchive(thread)}
              />
            )}
          </div>
        ) : (
          <SwarmBoardView
            payload={swarmPayload}
            loading={swarmLoading}
            error={swarmError}
            autoRefresh={swarmAutoRefresh}
            onAutoRefreshChange={setSwarmAutoRefresh}
            onRefresh={() => void handleManualRefresh()}
            nowMs={nowMs}
          />
        )}
      </div>
    </SidebarInset>
  );
}, arePanoramicOverviewContentPropsEqual);

export function PanoramicOverviewPage() {
  const keepAliveHidden = use(KeepAliveHiddenContext);
  const threads = useThreadShells(!keepAliveHidden);
  const { targets } = useMultiHostEnvironments();
  const providers = useEnvironmentProviders();
  const entries = deriveProviderEntriesByEnvironment(providers);
  return (
    <OverviewTaskList
      threads={threads}
      online={targets.length > 0}
      providerFor={(thread) => resolveThreadProviderInfo(thread, entries)}
    />
  );
}

export function PanoramicFlowView() {
  const keepAliveHidden = use(KeepAliveHiddenContext);
  const liveThreads = useThreadShells(!keepAliveHidden);
  const projects = useProjects();
  const { targets: multiHostTargets, isMultiHost, labelById } = useMultiHostEnvironments();
  const providersByEnvironment = useEnvironmentProviders();
  const serverConfigs = useServerConfigs();
  const groupRoomsState = useGroupChatRoomsState();

  return (
    <PanoramicOverviewContent
      hidden={keepAliveHidden}
      liveThreads={liveThreads}
      projects={projects}
      providersByEnvironment={providersByEnvironment}
      serverConfigs={serverConfigs}
      groupRoomsState={groupRoomsState}
      multiHostTargets={multiHostTargets}
      isMultiHost={isMultiHost}
      labelById={labelById}
    />
  );
}
