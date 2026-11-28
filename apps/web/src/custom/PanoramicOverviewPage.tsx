import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  presentThreadShell,
  threadRuntimeCanArchive,
  type EnvironmentProject,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import { ProviderDriverKind, type EnvironmentId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { LayersIcon, SearchIcon, XIcon } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { getTriggerDisplayModelName } from "../components/chat/providerIconUtils";
import { getMainAppHref, useNavigateToMainApp } from "../components/sidebar/mainAppLocation";
import { Button } from "../components/ui/button";
import { Checkbox } from "../components/ui/checkbox";
import { Input } from "../components/ui/input";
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
import { useProjects, useQuietThreadShells, useServerConfigs } from "../state/entities";
import { useConnectedEnvironmentIds, useEnvironmentProviders } from "../state/environments";
import { buildThreadRouteParams } from "../threadRoutes";
import { PanoramicFlowCanvas, type PanoramicProviderDisplay } from "./PanoramicFlowCanvas";
import {
  SwarmBoardView,
  fetchSubagentStatuses,
  fetchSwarmBoards,
  type SubagentStatusEntryData,
  type SwarmBoardsPayload,
} from "./SwarmBoardView";
import { useOverviewText, type OverviewCopyKey } from "./i18n/overviewText";
import { useGroupChatRoomsState } from "./orchestratorRooms";
import {
  buildAssistantsPanoramicData,
  buildSessionsPanoramicData,
  dispatchOpenInSplitEvent,
  shortModelName,
  type PanoramicBucketFilter,
  type PanoramicSessionGroupBy,
  type PanoramicSwarmMemberStatus,
  type PanoramicTab,
  type PanoramicTimeRange,
} from "./panoramicDashboard.logic";

const ALL_AGENTS_VALUE = "__all__";
const SWARM_POLL_INTERVAL_MS = 8_000;
const EMPTY_ENVIRONMENT_IDS: ReadonlyArray<EnvironmentId> = Object.freeze([]);

const TIME_RANGE_ITEMS: readonly {
  readonly id: PanoramicTimeRange;
  readonly labelKey: OverviewCopyKey;
}[] = [
  { id: "today", labelKey: "Time today" },
  { id: "7d", labelKey: "Time 7d" },
  { id: "30d", labelKey: "Time 30d" },
  { id: "all", labelKey: "Time all" },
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
  const rawModel = thread.modelSelection?.model ?? "";

  if (entry) {
    const matchedModel = entry.models.find(
      (model) => model.slug === rawModel || model.aliases?.includes(rawModel),
    );
    const modelDisplayName = matchedModel
      ? getTriggerDisplayModelName(matchedModel, entry.driverKind)
      : shortModelName(rawModel);
    return {
      driverKind: entry.driverKind,
      displayName: entry.displayName,
      accentColor: entry.accentColor,
      acpRegistryAgentId: entry.acpRegistryAgentId,
      acpRegistryIconUrl: entry.acpRegistryIconUrl,
      modelDisplayName,
    };
  }

  const fallbackName = thread.runtime?.providerName?.trim() || String(instanceId);
  return {
    driverKind: inferFallbackDriverKind(String(instanceId)),
    displayName: fallbackName,
    modelDisplayName: shortModelName(rawModel),
  };
}

function requestSwarmBoards(input: {
  readonly abortRef: { current: AbortController | null };
  readonly inFlightRef: { current: boolean };
  readonly lastFetchedAtRef: { current: number | null };
  readonly showLoading: boolean;
  readonly onNowMs: (ms: number) => void;
  readonly onPayload: (payload: SwarmBoardsPayload) => void;
  readonly onError: (error: string | null) => void;
  readonly onLoadingChange: (loading: boolean) => void;
}) {
  input.abortRef.current?.abort();
  const controller = new AbortController();
  input.abortRef.current = controller;
  input.inFlightRef.current = true;
  if (input.showLoading) {
    input.onLoadingChange(true);
  }
  return fetchSwarmBoards({
    limit: 20,
    boardTail: 60,
    signal: controller.signal,
  })
    .then((result) => {
      if (controller.signal.aborted) return;
      const completedAt = Date.now();
      input.lastFetchedAtRef.current = completedAt;
      input.onNowMs(completedAt);
      if (result.ok) {
        input.onPayload(result.data);
        input.onError(null);
      } else if (result.error !== "aborted") {
        input.onError(result.error);
      }
    })
    .finally(() => {
      if (input.abortRef.current === controller) {
        input.inFlightRef.current = false;
        if (input.showLoading) {
          input.onLoadingChange(false);
        }
      }
    });
}

function KpiFilterCard({
  count,
  label,
  dotClass,
  selected,
  onClick,
}: {
  readonly count: number;
  readonly label: string;
  readonly dotClass?: string | undefined;
  readonly selected: boolean;
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={cn(
        "flex min-w-0 cursor-pointer flex-col items-start rounded-lg border px-2.5 py-1.5 text-left outline-none transition-[background-color,border-color,color] duration-150 focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring sm:min-w-20 sm:px-3 sm:py-2",
        selected
          ? "border-primary/50 bg-primary/14 text-foreground dark:border-info/50 dark:bg-info/16"
          : "border-border/50 bg-background/55 text-foreground hover:bg-accent/45 sm:border-transparent sm:bg-transparent",
      )}
    >
      <span className="text-lg font-semibold leading-none tabular-nums sm:text-xl">{count}</span>
      <span className="mt-1 inline-flex max-w-full items-center gap-1.5 text-2xs leading-none text-muted-foreground sm:mt-1.5">
        {dotClass ? (
          <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", dotClass)} />
        ) : null}
        <span className="truncate">{label}</span>
      </span>
    </button>
  );
}

function KpiMetricBlock({
  value,
  label,
}: {
  readonly value: string | number;
  readonly label: string;
}) {
  return (
    <div className="flex min-w-0 flex-col items-start px-1 py-0.5 sm:px-2 sm:py-1">
      <span className="text-base font-semibold leading-none tabular-nums text-foreground sm:text-xl">
        {value}
      </span>
      <span className="mt-1 max-w-full truncate text-2xs leading-none text-muted-foreground sm:mt-1.5">
        {label}
      </span>
    </div>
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
      className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap text-xs text-muted-foreground select-none hover:text-foreground"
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

export function PanoramicOverviewPage() {
  const { t } = useOverviewText();
  const navigate = useNavigate();
  const navigateToMainApp = useNavigateToMainApp();
  const liveThreads = useQuietThreadShells();
  const projects = useProjects();
  const connectedEnvironmentIds = useConnectedEnvironmentIds();
  const providersByEnvironment = useEnvironmentProviders();
  const serverConfigs = useServerConfigs();
  const groupRoomsState = useGroupChatRoomsState();
  const { archiveThread, unarchiveThread } = useThreadActions();

  const [activeTab, setActiveTab] = useState<PanoramicTab>("sessions");
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Sessions tab filter state
  const [sessionGroupBy, setSessionGroupBy] = useState<PanoramicSessionGroupBy>("project");
  const [sessionTimeRange, setSessionTimeRange] = useState<PanoramicTimeRange>("all");
  const [selectedAgentId, setSelectedAgentId] = useState<string>(ALL_AGENTS_VALUE);
  const [sessionIncludeArchived, setSessionIncludeArchived] = useState(false);
  const [sessionStatusFilter, setSessionStatusFilter] = useState<PanoramicBucketFilter>("all");
  const [sessionQuery, setSessionQuery] = useState("");

  // Assistants tab filter state
  const [assistantTimeRange, setAssistantTimeRange] = useState<PanoramicTimeRange>("all");
  const [includeAssistantChats, setIncludeAssistantChats] = useState(true);
  const [includeIdleAssistants, setIncludeIdleAssistants] = useState(true);
  const [assistantIncludeArchived, setAssistantIncludeArchived] = useState(false);
  const [assistantStatusFilter, setAssistantStatusFilter] = useState<PanoramicBucketFilter>("all");
  const [assistantQuery, setAssistantQuery] = useState("");

  // Swarm & live native subagent status state
  const [swarmPayload, setSwarmPayload] = useState<SwarmBoardsPayload | null>(null);
  const [subagentStatuses, setSubagentStatuses] = useState<readonly SubagentStatusEntryData[]>([]);
  const [swarmLoading, setSwarmLoading] = useState(false);
  const [swarmError, setSwarmError] = useState<string | null>(null);
  const [swarmAutoRefresh, setSwarmAutoRefresh] = useState(true);
  const swarmAbortRef = useRef<AbortController | null>(null);
  const swarmInFlightRef = useRef(false);
  const swarmLastFetchedAtRef = useRef<number | null>(null);
  const subagentAbortRef = useRef<AbortController | null>(null);
  const subagentInFlightRef = useRef(false);

  const shouldLoadArchived =
    (activeTab === "sessions" && sessionIncludeArchived) ||
    (activeTab === "assistants" && assistantIncludeArchived);
  const { snapshots: archivedSnapshots } = useArchivedThreadSnapshots(
    shouldLoadArchived ? connectedEnvironmentIds : EMPTY_ENVIRONMENT_IDS,
  );

  const handleManualSwarmRefresh = async () => {
    await requestSwarmBoards({
      abortRef: swarmAbortRef,
      inFlightRef: swarmInFlightRef,
      lastFetchedAtRef: swarmLastFetchedAtRef,
      showLoading: true,
      onNowMs: setNowMs,
      onPayload: setSwarmPayload,
      onError: setSwarmError,
      onLoadingChange: setSwarmLoading,
    });
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Abort any in-flight Swarm or subagent status request on unmount.
  useEffect(() => {
    return () => {
      swarmAbortRef.current?.abort();
      swarmInFlightRef.current = false;
      subagentAbortRef.current?.abort();
      subagentInFlightRef.current = false;
    };
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keep Swarm boards and native subagent statuses fresh with visibility-aware 8s polling.
  useEffect(() => {
    const triggerSubagentFetch = () => {
      subagentAbortRef.current?.abort();
      const controller = new AbortController();
      subagentAbortRef.current = controller;
      subagentInFlightRef.current = true;
      void fetchSubagentStatuses({ limit: 200, signal: controller.signal })
        .then((result) => {
          if (controller.signal.aborted) return;
          if (result.ok) {
            setSubagentStatuses(result.data.subagents);
          }
        })
        .finally(() => {
          if (subagentAbortRef.current === controller) {
            subagentInFlightRef.current = false;
          }
        });
    };

    const triggerFetch = () => {
      void requestSwarmBoards({
        abortRef: swarmAbortRef,
        inFlightRef: swarmInFlightRef,
        lastFetchedAtRef: swarmLastFetchedAtRef,
        showLoading: false,
        onNowMs: setNowMs,
        onPayload: setSwarmPayload,
        onError: setSwarmError,
        onLoadingChange: setSwarmLoading,
      });
      triggerSubagentFetch();
    };

    const lastFetchedAt = swarmLastFetchedAtRef.current;
    const isFresh = lastFetchedAt !== null && Date.now() - lastFetchedAt < SWARM_POLL_INTERVAL_MS;

    if (!swarmInFlightRef.current && (lastFetchedAt === null || !isFresh)) {
      triggerFetch();
    }

    if (!swarmAutoRefresh) {
      return;
    }

    const tick = () => {
      if (document.visibilityState === "visible" && !swarmInFlightRef.current) {
        triggerFetch();
      }
    };
    const timer = window.setInterval(tick, SWARM_POLL_INTERVAL_MS);
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible" && !swarmInFlightRef.current) {
        triggerFetch();
      }
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [swarmAutoRefresh]);

  const providerEntriesByEnv = deriveProviderEntriesByEnvironment(
    [...providersByEnvironment.entries()].map(([environmentId, providers]) => {
      const settings = serverConfigs.get(environmentId)?.settings;
      return settings !== undefined
        ? ([environmentId, providers, settings] as const)
        : ([environmentId, providers] as const);
    }),
  );

  const noProjectTitle = t("No project");
  const projectsByKey = new Map<string, EnvironmentProject>();
  const normalizedProjects: EnvironmentProject[] = [];
  for (const project of projects) {
    const title = getProjectDisplayTitle(project, noProjectTitle);
    const normalized = title === project.title ? project : { ...project, title };
    const key = `${normalized.environmentId}:${normalized.id}`;
    projectsByKey.set(key, normalized);
    normalizedProjects.push(normalized);
  }
  if (shouldLoadArchived) {
    for (const entry of archivedSnapshots) {
      for (const project of entry.snapshot.projects) {
        const key = `${entry.environmentId}:${project.id}`;
        if (projectsByKey.has(key)) continue;
        const scoped: EnvironmentProject = { ...project, environmentId: entry.environmentId };
        const title = getProjectDisplayTitle(scoped, noProjectTitle);
        const normalized = title === scoped.title ? scoped : { ...scoped, title };
        projectsByKey.set(key, normalized);
        normalizedProjects.push(normalized);
      }
    }
  }

  const mergedThreads: EnvironmentThreadShell[] = [...liveThreads];
  if (shouldLoadArchived && archivedSnapshots.length > 0) {
    const seenThreadKeys = new Set(
      liveThreads.map((thread) => scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))),
    );
    for (const entry of archivedSnapshots) {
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

  const swarmMembers: PanoramicSwarmMemberStatus[] = [];
  for (const board of swarmPayload?.boards ?? []) {
    for (const member of board.members) {
      if (member.role === "coordinator") continue;
      swarmMembers.push({
        swarmId: board.swarmId,
        swarmTitle: board.title,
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

  const sessionsData = buildSessionsPanoramicData({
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
  });

  const assistantsData = buildAssistantsPanoramicData({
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
  });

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
    setSessionStatusFilter("all");
    setSessionQuery("");
  };

  const handleResetAssistantFilters = () => {
    setAssistantTimeRange("all");
    setIncludeAssistantChats(true);
    setIncludeIdleAssistants(true);
    setAssistantStatusFilter("all");
    setAssistantQuery("");
  };

  const selectedAgentLabel =
    selectedAgentId === ALL_AGENTS_VALUE
      ? t("All agents")
      : (sessionsData.agentOptions.find((option) => option.id === selectedAgentId)?.label ??
        t("All agents"));

  const hasSessionFilter =
    sessionTimeRange !== "all" ||
    selectedAgentId !== ALL_AGENTS_VALUE ||
    sessionStatusFilter !== "all" ||
    sessionQuery.trim().length > 0;

  const hasAssistantFilter =
    assistantTimeRange !== "all" ||
    !includeAssistantChats ||
    !includeIdleAssistants ||
    assistantStatusFilter !== "all" ||
    assistantQuery.trim().length > 0;

  const swarmCount = swarmPayload?.boards.length ?? 0;

  const subtitle =
    activeTab === "sessions"
      ? t("Sessions overview subtitle")
      : activeTab === "assistants"
        ? t("Assistants overview subtitle")
        : t("Swarm overview subtitle");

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
      count: swarmCount > 0 ? swarmCount : undefined,
    },
  ];

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <div className="@container/panoramic flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <WorkspacePageHeader
          electron={isElectron}
          showQuota={false}
          className="gap-2 border-b border-border/60 bg-card/45 sm:gap-3"
        >
          <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-4">
            <div
              role="tablist"
              aria-label={t("Panoramic board")}
              className="[-webkit-app-region:no-drag] flex h-full min-w-0 flex-1 items-center gap-3 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:flex-none sm:shrink-0 sm:gap-4"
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
                      setNowMs(Date.now());
                    }}
                    className={cn(
                      "relative inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 text-stardust-body font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring sm:text-sm",
                      selected
                        ? "font-semibold text-foreground"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <span>{tab.label}</span>
                    {tab.count !== undefined ? (
                      <span className="rounded-full bg-muted px-1.5 py-0.5 text-3xs font-medium tabular-nums text-muted-foreground">
                        {tab.count}
                      </span>
                    ) : null}
                    {selected ? (
                      <span
                        aria-hidden
                        className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-primary"
                      />
                    ) : null}
                  </button>
                );
              })}
            </div>

            <p className="hidden min-w-0 truncate text-xs text-muted-foreground md:block">
              {subtitle}
            </p>
          </div>

          <div className="[-webkit-app-region:no-drag] ml-auto shrink-0">
            <Button
              size="icon-sm"
              variant="ghost-muted"
              aria-label={t("Close panoramic board")}
              onClick={() => void navigateToMainApp()}
            >
              <XIcon />
            </Button>
          </div>
        </WorkspacePageHeader>

        {activeTab === "sessions" ? (
          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto @min-[48rem]/panoramic:overflow-hidden">
            {/* Row 2: Sessions KPI strip */}
            <div className="flex shrink-0 flex-col gap-2.5 border-b border-border/50 bg-card/30 px-3 py-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-4 sm:px-5 sm:py-2.5">
              <div
                role="group"
                aria-label={t("Filter by status")}
                className="grid w-full grid-cols-2 gap-1.5 sm:flex sm:w-auto sm:flex-wrap sm:items-center"
              >
                <KpiFilterCard
                  count={sessionsData.kpi.total}
                  label={t("KPI sessions")}
                  selected={sessionStatusFilter === "all"}
                  onClick={() => handleSessionStatusClick("all")}
                />
                <KpiFilterCard
                  count={sessionsData.kpi.needsYou}
                  label={t("KPI needs you")}
                  dotClass="bg-warning"
                  selected={sessionStatusFilter === "needs_you"}
                  onClick={() => handleSessionStatusClick("needs_you")}
                />
                <KpiFilterCard
                  count={sessionsData.kpi.running}
                  label={t("KPI in progress")}
                  dotClass="bg-success"
                  selected={sessionStatusFilter === "running"}
                  onClick={() => handleSessionStatusClick("running")}
                />
                <KpiFilterCard
                  count={sessionsData.kpi.done}
                  label={t("KPI completed")}
                  dotClass="bg-muted-foreground/60"
                  selected={sessionStatusFilter === "done"}
                  onClick={() => handleSessionStatusClick("done")}
                />
              </div>

              <div className="grid w-full grid-cols-3 gap-2 border-t border-border/40 pt-2 sm:flex sm:w-auto sm:flex-wrap sm:items-center sm:gap-5 sm:border-t-0 sm:pt-0">
                <KpiMetricBlock
                  value={sessionsData.totalGroups}
                  label={
                    sessionGroupBy === "project" ? t("Total projects") : t("Total conversations")
                  }
                />
                <KpiMetricBlock value={sessionsData.totalSubagents} label={t("Total subagents")} />
                <KpiMetricBlock
                  value={sessionsData.runningSubagents}
                  label={t("Subagents running")}
                />
              </div>
            </div>

            {/* Row 3: Sessions compact filter bar */}
            <div className="flex shrink-0 flex-col gap-2 border-b border-border/60 bg-card/20 px-3 py-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-2.5 sm:px-5">
              <div className="flex min-w-0 flex-wrap items-center gap-2 sm:gap-2.5">
                <div className="flex w-full items-center gap-2 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:contents">
                  <div
                    role="group"
                    aria-label={t("Grouping mode")}
                    className="inline-flex shrink-0 items-center gap-0.5 rounded-md border border-border/65 bg-background/60 p-0.5"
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
                            "h-7 min-h-7 min-w-0 shrink-0 cursor-pointer rounded-sm px-2.5 text-xs font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring sm:h-6 sm:min-h-0",
                            selected
                              ? "bg-accent text-foreground"
                              : "text-muted-foreground hover:text-foreground",
                          )}
                        >
                          {t(option.labelKey)}
                        </button>
                      );
                    })}
                  </div>

                  <div
                    role="group"
                    aria-label={t("Time range")}
                    className="inline-flex shrink-0 items-center gap-0.5 rounded-md border border-border/65 bg-background/60 p-0.5"
                  >
                    {TIME_RANGE_ITEMS.map((item) => {
                      const selected = sessionTimeRange === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          aria-pressed={selected}
                          onClick={() => {
                            setSessionTimeRange(item.id);
                            setNowMs(Date.now());
                          }}
                          className={cn(
                            "h-7 min-h-7 min-w-0 shrink-0 cursor-pointer rounded-sm px-2 text-xs font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring sm:h-6 sm:min-h-0",
                            selected
                              ? "bg-accent text-foreground"
                              : "text-muted-foreground hover:text-foreground",
                          )}
                        >
                          {t(item.labelKey)}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="min-w-0 flex-1 sm:w-36 sm:flex-none">
                  <Select
                    value={selectedAgentId}
                    onValueChange={(value) => setSelectedAgentId(value ?? ALL_AGENTS_VALUE)}
                  >
                    <SelectTrigger
                      size="compact"
                      aria-label={t("Filter by agent")}
                      className="w-full min-w-0"
                    >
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
                  <Button size="xs" variant="ghost-muted" onClick={handleResetSessionFilters}>
                    {t("Clear filters")}
                  </Button>
                ) : null}
              </div>

              <div className="flex w-full items-center gap-1.5 sm:w-64">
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
                      className="absolute top-1/2 right-1.5 z-10 inline-flex size-6 min-h-0 min-w-0 -translate-y-1/2 cursor-pointer items-center justify-center rounded-sm text-muted-foreground hover:text-foreground sm:right-2 sm:size-4"
                    >
                      <XIcon className="size-3" />
                    </button>
                  ) : null}
                </div>
              </div>
            </div>

            {sessionsData.groups.length === 0 ? (
              <div className="panoramic-graph flex flex-1 flex-col bg-muted/15 pb-safe dark:bg-background md:pb-0">
                <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 py-12 text-center">
                  <p className="text-sm font-medium text-foreground">
                    {hasSessionFilter ? t("No matching threads") : t("No sessions yet")}
                  </p>
                  <p className="text-xs text-muted-foreground">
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
        ) : activeTab === "assistants" ? (
          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto @min-[48rem]/panoramic:overflow-hidden">
            {/* Row 2: Assistants KPI strip */}
            <div className="flex shrink-0 flex-col gap-2.5 border-b border-border/50 bg-card/30 px-3 py-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-4 sm:px-5 sm:py-2.5">
              <div className="flex w-full flex-col gap-2.5 sm:w-auto sm:flex-row sm:flex-wrap sm:items-center sm:gap-3">
                <div className="grid w-full grid-cols-2 gap-2 border-b border-border/40 pb-2 sm:flex sm:w-auto sm:items-center sm:gap-4 sm:border-b-0 sm:pr-2 sm:pb-0">
                  <KpiMetricBlock value={assistantsData.initiatorCount} label={t("KPI people")} />
                  <KpiMetricBlock
                    value={`${assistantsData.activeAssistantCount}/${assistantsData.totalAssistantCount}`}
                    label={t("KPI assistants")}
                  />
                </div>

                <div
                  role="group"
                  aria-label={t("Filter by status")}
                  className="grid w-full grid-cols-2 gap-1.5 sm:flex sm:w-auto sm:flex-wrap sm:items-center"
                >
                  <KpiFilterCard
                    count={assistantsData.kpi.total}
                    label={t("KPI sessions")}
                    selected={assistantStatusFilter === "all"}
                    onClick={() => handleAssistantStatusClick("all")}
                  />
                  <KpiFilterCard
                    count={assistantsData.kpi.needsYou}
                    label={t("KPI waiting short")}
                    dotClass="bg-warning"
                    selected={assistantStatusFilter === "needs_you"}
                    onClick={() => handleAssistantStatusClick("needs_you")}
                  />
                  <KpiFilterCard
                    count={assistantsData.kpi.running}
                    label={t("KPI running short")}
                    dotClass="bg-success"
                    selected={assistantStatusFilter === "running"}
                    onClick={() => handleAssistantStatusClick("running")}
                  />
                  <KpiFilterCard
                    count={assistantsData.kpi.done}
                    label={t("KPI has result")}
                    dotClass="bg-muted-foreground/60"
                    selected={assistantStatusFilter === "done"}
                    onClick={() => handleAssistantStatusClick("done")}
                  />
                </div>
              </div>
            </div>

            {/* Row 3: Assistants compact filter bar */}
            <div className="flex shrink-0 flex-col gap-2 border-b border-border/60 bg-card/20 px-3 py-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-2.5 sm:px-5">
              <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
                <div className="max-w-full overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:pb-0">
                  <div
                    role="group"
                    aria-label={t("Time range")}
                    className="inline-flex shrink-0 items-center gap-0.5 rounded-md border border-border/65 bg-background/60 p-0.5"
                  >
                    {TIME_RANGE_ITEMS.map((item) => {
                      const selected = assistantTimeRange === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          aria-pressed={selected}
                          onClick={() => {
                            setAssistantTimeRange(item.id);
                            setNowMs(Date.now());
                          }}
                          className={cn(
                            "h-7 min-h-7 min-w-0 shrink-0 cursor-pointer rounded-sm px-2 text-xs font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring sm:h-6 sm:min-h-0",
                            selected
                              ? "bg-accent text-foreground"
                              : "text-muted-foreground hover:text-foreground",
                          )}
                        >
                          {t(item.labelKey)}
                        </button>
                      );
                    })}
                  </div>
                </div>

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
                  <Button size="xs" variant="ghost-muted" onClick={handleResetAssistantFilters}>
                    {t("Clear filters")}
                  </Button>
                ) : null}
              </div>

              <div className="flex w-full items-center gap-1.5 sm:w-64">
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
                      className="absolute top-1/2 right-1.5 z-10 inline-flex size-6 min-h-0 min-w-0 -translate-y-1/2 cursor-pointer items-center justify-center rounded-sm text-muted-foreground hover:text-foreground sm:right-2 sm:size-4"
                    >
                      <XIcon className="size-3" />
                    </button>
                  ) : null}
                </div>
              </div>
            </div>

            {assistantsData.assistants.length === 0 ? (
              <div className="panoramic-graph flex flex-1 flex-col bg-muted/15 pb-safe dark:bg-background md:pb-0">
                <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 py-12 text-center">
                  <p className="text-sm font-medium text-foreground">
                    {assistantsData.totalAssistantCount === 0
                      ? t("No assistants configured")
                      : t("No matching assistants")}
                  </p>
                  <p className="text-xs text-muted-foreground">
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
            onRefresh={() => void handleManualSwarmRefresh()}
            nowMs={nowMs}
          />
        )}
      </div>
    </SidebarInset>
  );
}
