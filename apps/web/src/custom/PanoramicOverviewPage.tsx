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
import { memo, use, useEffect, useId, useRef, useState } from "react";

import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { KeepAliveHiddenContext } from "../components/chat/backgroundThread";
import { getTriggerDisplayModelName } from "../components/chat/providerIconUtils";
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
import { useOverviewText, type OverviewCopyKey } from "./i18n/overviewText";
import { useMultiHostEnvironments } from "./multiHostEnvironments";
import { useGroupChatRoomsState } from "./orchestratorRooms";
import {
  buildAssistantsPanoramicData,
  buildSessionsPanoramicData,
  dispatchOpenInSplitEvent,
  isPanoramicSwarmBoardActive,
  shortModelName,
  type PanoramicBucketFilter,
  type PanoramicSessionGroupBy,
  type PanoramicSwarmMemberStatus,
  type PanoramicTab,
  type PanoramicTimeRange,
} from "./panoramicDashboard.logic";

const ALL_AGENTS_VALUE = "__all__";
const ALL_HOSTS_VALUE = "__all__";
const SWARM_POLL_INTERVAL_MS = 8_000;
const EMPTY_ENVIRONMENT_IDS: ReadonlyArray<EnvironmentId> = Object.freeze([]);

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

interface PanoramicHostTarget {
  readonly environmentId: EnvironmentId;
  readonly label: string;
}

function requestSwarmBoards(input: {
  readonly hosts: readonly PanoramicHostTarget[];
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
  const hostTargets = input.hosts;
  const fetchPromise =
    hostTargets.length <= 1
      ? fetchSwarmBoards({
          environmentId: hostTargets[0]?.environmentId,
          limit: 20,
          boardTail: 60,
          signal: controller.signal,
        }).then((result) => ({
          ok: result.ok,
          data: result.ok ? result.data : null,
          error: result.ok ? null : result.error,
        }))
      : Promise.all(
          hostTargets.map(async (host) => ({
            host,
            result: await fetchSwarmBoards({
              environmentId: host.environmentId,
              limit: 20,
              boardTail: 60,
              signal: controller.signal,
            }),
          })),
        ).then((entries) => {
          const boards: SwarmBoardsPayload["boards"][number][] = [];
          const seenIds = new Set<string>();
          let latestScannedAt = "";
          let anyOk = false;
          let firstError: string | null = null;
          for (const { host, result } of entries) {
            if (!result.ok) {
              if (firstError === null && result.error !== "aborted") {
                firstError = result.error;
              }
              continue;
            }
            anyOk = true;
            if (result.data.scannedAt > latestScannedAt) {
              latestScannedAt = result.data.scannedAt;
            }
            for (const board of result.data.boards) {
              const uniqueId = seenIds.has(board.swarmId)
                ? `${host.environmentId}:${board.swarmId}`
                : board.swarmId;
              seenIds.add(uniqueId);
              const taggedTitle =
                board.title.includes(`[${host.label}]`) || !host.label
                  ? board.title
                  : `[${host.label}] ${board.title}`;
              boards.push({
                ...board,
                swarmId: uniqueId,
                title: taggedTitle,
              });
            }
          }
          boards.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
          return {
            ok: anyOk,
            data: anyOk
              ? {
                  scannedAt: latestScannedAt || new Date().toISOString(),
                  boards,
                }
              : null,
            error: anyOk ? null : (firstError ?? "aborted"),
          };
        });

  return fetchPromise
    .then((outcome) => {
      if (controller.signal.aborted) return;
      const completedAt = Date.now();
      input.lastFetchedAtRef.current = completedAt;
      input.onNowMs(completedAt);
      if (outcome.ok && outcome.data) {
        input.onPayload(outcome.data);
        input.onError(null);
      } else if (outcome.error && outcome.error !== "aborted") {
        input.onError(outcome.error);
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

function requestSubagentStatuses(input: {
  readonly hosts: readonly PanoramicHostTarget[];
  readonly abortRef: { current: AbortController | null };
  readonly inFlightRef: { current: boolean };
  readonly onSubagents: (subagents: readonly SubagentStatusEntryData[]) => void;
}) {
  input.abortRef.current?.abort();
  const controller = new AbortController();
  input.abortRef.current = controller;
  input.inFlightRef.current = true;
  const hostTargets = input.hosts;
  const fetchPromise =
    hostTargets.length <= 1
      ? fetchSubagentStatuses({
          environmentId: hostTargets[0]?.environmentId,
          limit: 200,
          signal: controller.signal,
        }).then((result) => (result.ok ? result.data.subagents : null))
      : Promise.all(
          hostTargets.map((host) =>
            fetchSubagentStatuses({
              environmentId: host.environmentId,
              limit: 200,
              signal: controller.signal,
            }),
          ),
        ).then((results) => {
          const merged: SubagentStatusEntryData[] = [];
          const seen = new Set<string>();
          let anyOk = false;
          for (const result of results) {
            if (!result.ok) continue;
            anyOk = true;
            for (const entry of result.data.subagents) {
              if (seen.has(entry.childThreadId)) continue;
              seen.add(entry.childThreadId);
              merged.push(entry);
            }
          }
          return anyOk ? merged : null;
        });

  return fetchPromise
    .then((subagents) => {
      if (controller.signal.aborted) return;
      if (subagents !== null) {
        input.onSubagents(subagents);
      }
    })
    .finally(() => {
      if (input.abortRef.current === controller) {
        input.inFlightRef.current = false;
      }
    });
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
        "inline-flex h-8 shrink-0 cursor-pointer items-center gap-2 rounded-lg border px-2.5 text-xs leading-none font-medium whitespace-nowrap transition-[border-color,background-color,color,box-shadow] duration-(--motion-hover) outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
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
        <span className="glimmer-num inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-full border border-warning/35 bg-warning/18 px-1.5 text-2xs leading-none font-semibold text-warning-foreground">
          {count}
        </span>
      ) : tone === "error" && !isZero ? (
        <span className="glimmer-num inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-full border border-destructive/35 bg-destructive/15 px-1.5 text-2xs leading-none font-semibold text-destructive">
          {count}
        </span>
      ) : (
        <span
          className={cn(
            "glimmer-num inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-(--glimmer-seg) px-1.5 text-2xs leading-none font-semibold",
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
  const [selectedHostId, setSelectedHostId] = useState<string>(ALL_HOSTS_VALUE);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [sessionGroupBy, setSessionGroupBy] = useState<PanoramicSessionGroupBy>("project");
  const [sessionTimeRange, setSessionTimeRange] = useState<PanoramicTimeRange>("all");
  const [selectedAgentId, setSelectedAgentId] = useState<string>(ALL_AGENTS_VALUE);
  const [sessionIncludeArchived, setSessionIncludeArchived] = useState(false);
  const [sessionStatusFilter, setSessionStatusFilter] = useState<PanoramicBucketFilter>("all");
  const [sessionQuery, setSessionQuery] = useState("");

  const [assistantTimeRange, setAssistantTimeRange] = useState<PanoramicTimeRange>("all");
  const [includeAssistantChats, setIncludeAssistantChats] = useState(true);
  const [includeIdleAssistants, setIncludeIdleAssistants] = useState(true);
  const [assistantIncludeArchived, setAssistantIncludeArchived] = useState(false);
  const [assistantStatusFilter, setAssistantStatusFilter] = useState<PanoramicBucketFilter>("all");
  const [assistantQuery, setAssistantQuery] = useState("");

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

  const effectiveSelectedHostId =
    selectedHostId !== ALL_HOSTS_VALUE &&
    multiHostTargets.some((target) => target.environmentId === selectedHostId)
      ? selectedHostId
      : ALL_HOSTS_VALUE;

  const activeHostTargets: readonly PanoramicHostTarget[] =
    effectiveSelectedHostId === ALL_HOSTS_VALUE
      ? multiHostTargets.map((target) => ({
          environmentId: target.environmentId,
          label: target.label,
        }))
      : multiHostTargets
          .filter((target) => target.environmentId === effectiveSelectedHostId)
          .map((target) => ({
            environmentId: target.environmentId,
            label: target.label,
          }));
  const activeHostTargetsKey = activeHostTargets
    .map((target) => `${target.environmentId}\t${target.label}`)
    .join("\n");
  const lastHostTargetsKeyRef = useRef(activeHostTargetsKey);

  const shouldLoadArchived =
    !hidden &&
    ((activeTab === "sessions" && sessionIncludeArchived) ||
      (activeTab === "assistants" && assistantIncludeArchived));
  const { snapshots: archivedSnapshots } = useArchivedThreadSnapshots(
    shouldLoadArchived ? connectedEnvironmentIds : EMPTY_ENVIRONMENT_IDS,
  );

  const handleManualRefresh = async () => {
    setNowMs(Date.now());
    await Promise.all([
      requestSwarmBoards({
        hosts: activeHostTargets,
        abortRef: swarmAbortRef,
        inFlightRef: swarmInFlightRef,
        lastFetchedAtRef: swarmLastFetchedAtRef,
        showLoading: true,
        onNowMs: setNowMs,
        onPayload: setSwarmPayload,
        onError: setSwarmError,
        onLoadingChange: setSwarmLoading,
      }),
      requestSubagentStatuses({
        hosts: activeHostTargets,
        abortRef: subagentAbortRef,
        inFlightRef: subagentInFlightRef,
        onSubagents: setSubagentStatuses,
      }),
    ]);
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

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Defers initial Swarm/subagent enrichment past first paint, polls every 8s only on the Swarm tab while visible, and stops immediately when keep-alive hidden.
  useEffect(() => {
    if (hidden) {
      swarmAbortRef.current?.abort();
      swarmInFlightRef.current = false;
      subagentAbortRef.current?.abort();
      subagentInFlightRef.current = false;
      return;
    }

    const parsedHosts: PanoramicHostTarget[] = activeHostTargetsKey
      ? activeHostTargetsKey.split("\n").map((line) => {
          const tabIdx = line.indexOf("\t");
          const envId = (tabIdx >= 0 ? line.slice(0, tabIdx) : line) as EnvironmentId;
          const label = tabIdx >= 0 ? line.slice(tabIdx + 1) : envId;
          return { environmentId: envId, label };
        })
      : [];

    if (lastHostTargetsKeyRef.current !== activeHostTargetsKey) {
      lastHostTargetsKeyRef.current = activeHostTargetsKey;
      swarmLastFetchedAtRef.current = null;
    }

    const triggerFetch = () => {
      if (!swarmInFlightRef.current) {
        void requestSwarmBoards({
          hosts: parsedHosts,
          abortRef: swarmAbortRef,
          inFlightRef: swarmInFlightRef,
          lastFetchedAtRef: swarmLastFetchedAtRef,
          showLoading: false,
          onNowMs: setNowMs,
          onPayload: setSwarmPayload,
          onError: setSwarmError,
          onLoadingChange: setSwarmLoading,
        });
      }
      if (!subagentInFlightRef.current) {
        void requestSubagentStatuses({
          hosts: parsedHosts,
          abortRef: subagentAbortRef,
          inFlightRef: subagentInFlightRef,
          onSubagents: setSubagentStatuses,
        });
      }
    };

    const fetchIfStale = () => {
      const lastFetchedAt = swarmLastFetchedAtRef.current;
      if (lastFetchedAt === null || Date.now() - lastFetchedAt >= SWARM_POLL_INTERVAL_MS) {
        triggerFetch();
      }
    };

    if (activeTab !== "swarm") {
      if (swarmLastFetchedAtRef.current !== null) {
        return;
      }
      let frameId: number | null = null;
      const scheduleInitialFetch = () => {
        if (frameId !== null) return;
        frameId = window.requestAnimationFrame(() => {
          frameId = null;
          if (!isDocumentVisible() || swarmLastFetchedAtRef.current !== null) return;
          triggerFetch();
        });
      };
      if (isDocumentVisible()) {
        scheduleInitialFetch();
        return () => {
          if (frameId !== null) {
            window.cancelAnimationFrame(frameId);
          }
        };
      }
      const handleInitialVisibility = () => {
        if (isDocumentVisible() && swarmLastFetchedAtRef.current === null) {
          scheduleInitialFetch();
          document.removeEventListener("visibilitychange", handleInitialVisibility);
        }
      };
      document.addEventListener("visibilitychange", handleInitialVisibility);
      return () => {
        if (frameId !== null) {
          window.cancelAnimationFrame(frameId);
        }
        document.removeEventListener("visibilitychange", handleInitialVisibility);
      };
    }

    let timer: number | null = null;
    const stopTimer = () => {
      if (timer !== null) {
        window.clearInterval(timer);
        timer = null;
      }
    };
    const handleVisibilityChange = () => {
      if (!isDocumentVisible()) {
        stopTimer();
        return;
      }
      fetchIfStale();
      if (!swarmAutoRefresh) {
        document.removeEventListener("visibilitychange", handleVisibilityChange);
      } else if (timer === null) {
        timer = window.setInterval(() => {
          if (isDocumentVisible()) triggerFetch();
        }, SWARM_POLL_INTERVAL_MS);
      }
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    handleVisibilityChange();
    return () => {
      stopTimer();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [activeTab, swarmAutoRefresh, activeHostTargetsKey, hidden]);

  const swarmMembers: PanoramicSwarmMemberStatus[] = [];
  let activeSwarmCount = 0;
  for (const board of swarmPayload?.boards ?? []) {
    const isActive = isPanoramicSwarmBoardActive(board, nowMs);
    if (isActive) {
      activeSwarmCount += 1;
    }
    const boardStatus: "active" | "completed" = isActive ? "active" : "completed";
    for (const member of board.members) {
      if (member.role === "coordinator") continue;
      swarmMembers.push({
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
            <h1 className="hidden shrink-0 text-sm leading-5 font-semibold tracking-tight text-foreground @min-[36rem]/panoramic:block">
              {t("Panoramic board")}
            </h1>
            <div
              role="tablist"
              aria-label={t("Panoramic board")}
              className="[-webkit-app-region:no-drag] flex h-full min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:flex-none sm:shrink-0"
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
                      "[-webkit-app-region:no-drag] inline-flex h-7 shrink-0 cursor-pointer select-none items-center gap-1.5 rounded-composer-control px-2.5 text-stardust-body leading-none font-medium whitespace-nowrap transition-colors duration-(--motion-hover) outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
                      selected
                        ? "bg-(--glimmer-pick-desk) text-foreground"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <span>{tab.label}</span>
                    {tab.count !== undefined ? (
                      <span className="glimmer-num text-xs font-medium text-(--glimmer-lamp-text)">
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
                <SelectTrigger size="compact" variant="ghost" aria-label={t("Filter by host")}>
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
            <Button
              size="icon-sm"
              variant="ghost-muted"
              aria-label={t("Refresh board")}
              disabled={swarmLoading}
              onClick={() => void handleManualRefresh()}
            >
              <RefreshCwIcon />
            </Button>
          </div>
        </WorkspacePageHeader>

        {activeTab === "sessions" && sessionsData ? (
          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto @min-[48rem]/panoramic:overflow-hidden">
            {/* Layer 2: Compact filter pills + segmented control & search */}
            <div className="flex shrink-0 flex-col gap-2 border-b border-(--glimmer-line) bg-(--glimmer-raise)/42 px-4 py-2.5 sm:px-6 [[data-stardust-wallpaper='on']_&]:bg-(--glimmer-bg)/32">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div
                  role="group"
                  aria-label={t("Filter by status")}
                  className="flex items-center gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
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
                            "h-6 shrink-0 cursor-pointer rounded-composer-control px-2.5 text-stardust-body leading-6 font-medium whitespace-nowrap transition-colors duration-(--motion-hover) outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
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
                      <SelectTrigger size="compact" variant="ghost" aria-label={t("Time range")}>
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
                          size="compact"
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
                            <SelectTrigger size="compact" aria-label={t("Filter by agent")}>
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

                  <div className="flex w-full items-center gap-1.5 sm:w-52">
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

              <div className="glimmer-num flex flex-wrap items-center gap-x-2 text-xs leading-4 text-muted-foreground">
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
        ) : activeTab === "assistants" && assistantsData ? (
          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto @min-[48rem]/panoramic:overflow-hidden">
            {/* Layer 2: Compact filter pills + filter controls */}
            <div className="flex shrink-0 flex-col gap-2 border-b border-(--glimmer-line) bg-(--glimmer-raise)/42 px-4 py-2.5 sm:px-6 [[data-stardust-wallpaper='on']_&]:bg-(--glimmer-bg)/32">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div
                  role="group"
                  aria-label={t("Filter by status")}
                  className="flex items-center gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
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
                    label={t("KPI running short")}
                    tone="running"
                    selected={assistantStatusFilter === "running"}
                    onClick={() => handleAssistantStatusClick("running")}
                  />
                  <TallyFilterButton
                    filterKey="needs_you"
                    count={assistantsData.kpi.needsYou}
                    label={t("KPI waiting short")}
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
                    label={t("KPI has result")}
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
                      <SelectTrigger size="compact" variant="ghost" aria-label={t("Time range")}>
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
                          size="compact"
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

                  <div className="flex w-full items-center gap-1.5 sm:w-52">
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

              <div className="glimmer-num flex flex-wrap items-center gap-x-2 text-xs leading-4 text-muted-foreground">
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
  const liveThreads = useThreadShells();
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
