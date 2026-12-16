import type { EnvironmentId } from "@t3tools/contracts";
import { XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Sheet, SheetDescription, SheetPopup, SheetTitle } from "../components/ui/sheet";
import { cn } from "../lib/utils";
import { readPrimaryEnvironmentId } from "../state/environments";
import {
  SwarmBoardView,
  resolveSwarmBoardStatus,
  type SwarmBoardSummaryData,
  type SwarmBoardsPayload,
} from "./SwarmBoardView";
import { fetchWebCustomApi } from "./customHttpClient";
import { getSwarmAuthErrorKey, overviewText, useOverviewText } from "./i18n/overviewText";

const SWARM_BOARDS_ENDPOINT = "/api/custom/swarm-boards";
const CLOSED_POLL_INTERVAL_MS = 12_000;
const OPEN_POLL_INTERVAL_MS = 8_000;
const IDLE_SWARM_POLL_INTERVAL_MS = 30_000;
const CLOSED_POLL_LIMIT = 12;
const CLOSED_POLL_BOARD_TAIL = 10;
const OPEN_POLL_LIMIT = 20;
const OPEN_POLL_BOARD_TAIL = 60;
const MAX_CONSECUTIVE_POLL_FAILURES = 3;

export function nextSwarmPollFailureState(input: {
  readonly consecutiveFailures: number;
  readonly succeeded: boolean;
}): { readonly consecutiveFailures: number; readonly pollingBlocked: boolean } {
  const consecutiveFailures = input.succeeded ? 0 : input.consecutiveFailures + 1;
  return {
    consecutiveFailures,
    pollingBlocked: consecutiveFailures >= MAX_CONSECUTIVE_POLL_FAILURES,
  };
}

export interface ThreadSwarmMatch {
  readonly board: SwarmBoardSummaryData;
  readonly matchKind: "thread" | "active";
}

export interface SharedSwarmBoardSnapshot {
  readonly payload: SwarmBoardsPayload | null;
  readonly loading: boolean;
  readonly error: string | null;
  readonly authBlocked: boolean;
  readonly pollingBlocked: boolean;
  readonly nowMs: number;
}

export interface SharedSwarmSubscriberOptions {
  readonly open: boolean;
  readonly autoRefresh: boolean;
  readonly watchActive?: boolean | undefined;
}

interface SharedSwarmSubscriber {
  open: boolean;
  autoRefresh: boolean;
  watchActive: boolean;
  readonly onSnapshot: (snapshot: SharedSwarmBoardSnapshot) => void;
}

export interface SharedSwarmBoardSubscriptionHandle {
  readonly update: (options: SharedSwarmSubscriberOptions) => void;
  readonly refresh: () => void;
  readonly unsubscribe: () => void;
}

interface SharedSwarmBoardStoreEntry {
  readonly subscribers: Set<SharedSwarmSubscriber>;
  readonly getSnapshot: () => SharedSwarmBoardSnapshot;
  readonly syncDemand: (options?: {
    readonly forceImmediate?: boolean;
    readonly preferFullUpgrade?: boolean;
  }) => void;
  readonly refresh: () => void;
  readonly dispose: () => void;
}

type SwarmBoardFetchResult =
  | { readonly ok: true; readonly data: SwarmBoardsPayload }
  | {
      readonly ok: false;
      readonly error: string;
      readonly status?: number | undefined;
      readonly authFailed?: boolean | undefined;
    };

const sharedSwarmBoardStores = new Map<string, SharedSwarmBoardStoreEntry>();

function isDocumentHidden(): boolean {
  if (typeof document === "undefined") return false;
  return document.hidden === true || document.visibilityState === "hidden";
}

function hasAnyActiveSwarm(payload: SwarmBoardsPayload | null, nowMs: number): boolean {
  if (payload === null) return false;
  return payload.boards.some((board) => resolveSwarmBoardStatus(board, nowMs) === "active");
}

function resolveSharedSwarmStoreKey(environmentId?: EnvironmentId | null): string {
  const resolvedEnvId = environmentId ?? readPrimaryEnvironmentId();
  return resolvedEnvId ? String(resolvedEnvId) : "__primary__";
}

async function fetchAuthenticatedSwarmBoards(input: {
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly limit: number;
  readonly boardTail: number;
  readonly activeOnly: boolean;
  readonly signal: AbortSignal;
}): Promise<SwarmBoardFetchResult> {
  const params = new URLSearchParams();
  params.set("limit", String(input.limit));
  params.set("boardTail", String(input.boardTail));
  if (input.activeOnly) {
    params.set("activeOnly", "1");
  }
  const pathname = `${SWARM_BOARDS_ENDPOINT}?${params.toString()}`;

  try {
    const response = await fetchWebCustomApi(pathname, {
      method: "GET",
      environmentId: input.environmentId,
      headers: { Accept: "application/json" },
      signal: input.signal,
    });
    const raw = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    const authError = getSwarmAuthErrorKey(response.status);
    if (authError !== null) {
      return {
        ok: false,
        status: response.status,
        authFailed: true,
        error: `${overviewText(authError)} ${overviewText("Auto-refresh is paused.")}`,
      };
    }
    if (!response.ok || !raw || !Array.isArray(raw.boards)) {
      const message =
        raw && typeof raw.error === "string" && raw.error.trim().length > 0
          ? raw.error
          : `HTTP ${response.status}`;
      return { ok: false, status: response.status, error: message };
    }
    return {
      ok: true,
      data: raw as unknown as SwarmBoardsPayload,
    };
  } catch (error) {
    if (input.signal.aborted) {
      return { ok: false, error: "aborted" };
    }
    return {
      ok: false,
      error: error instanceof Error ? error.message : overviewText("Network error"),
    };
  }
}

function createSharedSwarmBoardStore(
  environmentId: EnvironmentId | null | undefined,
): SharedSwarmBoardStoreEntry {
  const subscribers = new Set<SharedSwarmSubscriber>();
  let snapshot: SharedSwarmBoardSnapshot = {
    payload: null,
    loading: false,
    error: null,
    authBlocked: false,
    pollingBlocked: false,
    nowMs: Date.now(),
  };
  let disposed = false;
  let authBlocked = false;
  let pollingBlocked = false;
  let consecutiveFailures = 0;
  let inFlightController: AbortController | null = null;
  let inFlightDetail: "summary" | "full" | null = null;
  let lastFetchedAt: number | null = null;
  let lastFetchedDetail: "summary" | "full" | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const notifyAll = () => {
    for (const subscriber of Array.from(subscribers)) {
      subscriber.onSnapshot(snapshot);
    }
  };

  const updateSnapshot = (next: SharedSwarmBoardSnapshot) => {
    snapshot = next;
    notifyAll();
  };

  const clearTimer = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const needsFullDetail = () => {
    for (const subscriber of subscribers) {
      if (subscriber.open) return true;
    }
    return false;
  };

  const hasActiveWatcher = () => {
    for (const subscriber of subscribers) {
      if (subscriber.watchActive) return true;
    }
    return false;
  };

  const hasOpenAutoRefresh = () => {
    for (const subscriber of subscribers) {
      if (subscriber.open && subscriber.autoRefresh) return true;
    }
    return false;
  };

  // Stop periodic background polling when every drawer is closed and no Swarm or thread run is active.
  const isAutoPollingEnabled = () => {
    if (hasOpenAutoRefresh()) return true;
    if (needsFullDetail()) return false;
    return hasAnyActiveSwarm(snapshot.payload, snapshot.nowMs) || hasActiveWatcher();
  };

  const computePollIntervalMs = () => {
    if (hasOpenAutoRefresh()) {
      return hasAnyActiveSwarm(snapshot.payload, snapshot.nowMs)
        ? OPEN_POLL_INTERVAL_MS
        : IDLE_SWARM_POLL_INTERVAL_MS;
    }
    return CLOSED_POLL_INTERVAL_MS;
  };

  const scheduleNextPoll = () => {
    clearTimer();
    if (
      disposed ||
      authBlocked ||
      pollingBlocked ||
      subscribers.size === 0 ||
      isDocumentHidden() ||
      !isAutoPollingEnabled() ||
      inFlightController !== null
    ) {
      return;
    }
    const intervalMs = computePollIntervalMs();
    const delayMs =
      lastFetchedAt === null ? 0 : Math.max(0, intervalMs - (Date.now() - lastFetchedAt));
    timer = setTimeout(() => {
      timer = null;
      if (
        disposed ||
        authBlocked ||
        pollingBlocked ||
        isDocumentHidden() ||
        !isAutoPollingEnabled() ||
        inFlightController !== null
      ) {
        return;
      }
      void triggerFetch({
        detail: needsFullDetail() ? "full" : "summary",
        showLoading: false,
        abortExisting: false,
      });
    }, delayMs);
  };

  const triggerFetch = async (options: {
    readonly detail: "summary" | "full";
    readonly showLoading: boolean;
    readonly abortExisting: boolean;
  }) => {
    if (disposed) return;
    if (inFlightController !== null) {
      if (!options.abortExisting) return;
      inFlightController.abort();
      inFlightController = null;
      inFlightDetail = null;
    }
    clearTimer();

    const controller = new AbortController();
    inFlightController = controller;
    inFlightDetail = options.detail;
    if (options.showLoading && !snapshot.loading) {
      updateSnapshot({ ...snapshot, loading: true });
    }

    const isFull = options.detail === "full";
    const result = await fetchAuthenticatedSwarmBoards({
      environmentId,
      limit: isFull ? OPEN_POLL_LIMIT : CLOSED_POLL_LIMIT,
      boardTail: isFull ? OPEN_POLL_BOARD_TAIL : CLOSED_POLL_BOARD_TAIL,
      activeOnly: !isFull,
      signal: controller.signal,
    });

    if (inFlightController !== controller) {
      return;
    }
    inFlightController = null;
    inFlightDetail = null;

    if (disposed || controller.signal.aborted) {
      if (options.showLoading && snapshot.loading) {
        updateSnapshot({ ...snapshot, loading: false });
      }
      return;
    }

    const completedAt = Date.now();
    lastFetchedAt = completedAt;
    lastFetchedDetail = options.detail;
    if (result.ok) {
      authBlocked = false;
      ({ consecutiveFailures, pollingBlocked } = nextSwarmPollFailureState({
        consecutiveFailures,
        succeeded: true,
      }));
      updateSnapshot({
        payload: result.data,
        loading: false,
        error: null,
        authBlocked: false,
        pollingBlocked: false,
        nowMs: completedAt,
      });
    } else if (result.authFailed === true) {
      // Stop periodic polling after fetchWebCustomApi exhausts DPoP retry on 401/403.
      authBlocked = true;
      clearTimer();
      updateSnapshot({
        ...snapshot,
        loading: false,
        error: result.error,
        authBlocked: true,
        nowMs: completedAt,
      });
      return;
    } else if (result.error !== "aborted") {
      authBlocked = false;
      ({ consecutiveFailures, pollingBlocked } = nextSwarmPollFailureState({
        consecutiveFailures,
        succeeded: false,
      }));
      if (pollingBlocked) clearTimer();
      updateSnapshot({
        ...snapshot,
        loading: false,
        error: result.error,
        authBlocked: false,
        pollingBlocked,
        nowMs: completedAt,
      });
    } else if (options.showLoading && snapshot.loading) {
      updateSnapshot({ ...snapshot, loading: false });
    }

    scheduleNextPoll();
  };

  const syncDemand = (options?: {
    readonly forceImmediate?: boolean;
    readonly preferFullUpgrade?: boolean;
  }) => {
    if (disposed || subscribers.size === 0) return;
    if (isDocumentHidden() || authBlocked || pollingBlocked) {
      clearTimer();
      return;
    }

    const detail: "summary" | "full" = needsFullDetail() ? "full" : "summary";
    if (options?.forceImmediate === true) {
      void triggerFetch({ detail, showLoading: false, abortExisting: true });
      return;
    }

    if (lastFetchedAt === null) {
      if (inFlightController === null) {
        void triggerFetch({ detail, showLoading: false, abortExisting: false });
      } else if (detail === "full" && inFlightDetail !== "full") {
        void triggerFetch({ detail: "full", showLoading: false, abortExisting: true });
      }
      return;
    }

    if (options?.preferFullUpgrade === true && detail === "full" && lastFetchedDetail !== "full") {
      if (inFlightDetail !== "full") {
        void triggerFetch({ detail: "full", showLoading: false, abortExisting: true });
      }
      return;
    }

    const intervalMs = computePollIntervalMs();
    if (
      isAutoPollingEnabled() &&
      inFlightController === null &&
      Date.now() - lastFetchedAt >= intervalMs
    ) {
      void triggerFetch({ detail, showLoading: false, abortExisting: false });
      return;
    }

    scheduleNextPoll();
  };

  const handleVisibilityChange = () => {
    if (disposed) return;
    if (isDocumentHidden()) {
      clearTimer();
      return;
    }
    if (inFlightController !== null) {
      return;
    }
    if (authBlocked) {
      authBlocked = false;
      void triggerFetch({
        detail: needsFullDetail() ? "full" : "summary",
        showLoading: false,
        abortExisting: false,
      });
      return;
    }
    if (lastFetchedAt === null || isAutoPollingEnabled() || !needsFullDetail()) {
      void triggerFetch({
        detail: needsFullDetail() ? "full" : "summary",
        showLoading: false,
        abortExisting: false,
      });
    }
  };

  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", handleVisibilityChange);
  }

  return {
    subscribers,
    getSnapshot: () => snapshot,
    syncDemand,
    refresh: () => {
      authBlocked = false;
      pollingBlocked = false;
      consecutiveFailures = 0;
      void triggerFetch({ detail: "full", showLoading: true, abortExisting: true });
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      clearTimer();
      if (inFlightController !== null) {
        inFlightController.abort();
        inFlightController = null;
        inFlightDetail = null;
      }
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", handleVisibilityChange);
      }
    },
  };
}

export function subscribeSharedSwarmBoards(
  environmentId: EnvironmentId | null | undefined,
  initialOptions: SharedSwarmSubscriberOptions,
  onSnapshot: (snapshot: SharedSwarmBoardSnapshot) => void,
): SharedSwarmBoardSubscriptionHandle {
  const key = resolveSharedSwarmStoreKey(environmentId);
  let entry = sharedSwarmBoardStores.get(key);
  if (entry === undefined) {
    entry = createSharedSwarmBoardStore(environmentId);
    sharedSwarmBoardStores.set(key, entry);
  }

  const subscriber: SharedSwarmSubscriber = {
    open: initialOptions.open,
    autoRefresh: initialOptions.autoRefresh,
    watchActive: initialOptions.watchActive === true,
    onSnapshot,
  };
  entry.subscribers.add(subscriber);
  onSnapshot(entry.getSnapshot());
  entry.syncDemand({ preferFullUpgrade: initialOptions.open });

  return {
    update: (nextOptions) => {
      const current = sharedSwarmBoardStores.get(key);
      if (!current || !current.subscribers.has(subscriber)) return;
      const justOpened = !subscriber.open && nextOptions.open;
      subscriber.open = nextOptions.open;
      subscriber.autoRefresh = nextOptions.autoRefresh;
      subscriber.watchActive = nextOptions.watchActive === true;
      current.syncDemand({
        forceImmediate: justOpened,
        preferFullUpgrade: nextOptions.open,
      });
    },
    refresh: () => {
      sharedSwarmBoardStores.get(key)?.refresh();
    },
    unsubscribe: () => {
      const current = sharedSwarmBoardStores.get(key);
      if (!current) return;
      current.subscribers.delete(subscriber);
      if (current.subscribers.size === 0) {
        sharedSwarmBoardStores.delete(key);
        current.dispose();
      } else {
        current.syncDemand();
      }
    },
  };
}

function parseUpdatedAtMs(iso: string): number {
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : 0;
}

function compareSwarmBoardPriority(left: SwarmBoardSummaryData, right: SwarmBoardSummaryData) {
  const runningDiff = right.counts.runningMembers - left.counts.runningMembers;
  if (runningDiff !== 0) return runningDiff;
  const activeDiff = right.counts.activeMembers - left.counts.activeMembers;
  if (activeDiff !== 0) return activeDiff;
  const timeDiff = parseUpdatedAtMs(right.updatedAt) - parseUpdatedAtMs(left.updatedAt);
  if (timeDiff !== 0) return timeDiff;
  return left.swarmId.localeCompare(right.swarmId);
}

function normalizeCandidateIds(
  candidateIds: readonly (string | null | undefined)[],
): ReadonlySet<string> {
  const set = new Set<string>();
  for (const raw of candidateIds) {
    if (typeof raw !== "string") continue;
    const normalized = raw.trim().toLowerCase();
    if (normalized.length > 0) {
      set.add(normalized);
    }
  }
  return set;
}

function boardMatchesThreadIds(board: SwarmBoardSummaryData, idSet: ReadonlySet<string>): boolean {
  if (idSet.size === 0) return false;
  if (idSet.has(board.conversationId.trim().toLowerCase())) return true;
  if (idSet.has(board.swarmId.trim().toLowerCase())) return true;
  for (const member of board.members) {
    if (member.conversationId && idSet.has(member.conversationId.trim().toLowerCase())) {
      return true;
    }
  }
  return false;
}

export function resolveThreadSwarmBoard(
  boards: readonly SwarmBoardSummaryData[],
  candidateIds: readonly (string | null | undefined)[],
  nowMs?: number,
): ThreadSwarmMatch | null {
  const activeBoards = boards.filter((board) => resolveSwarmBoardStatus(board, nowMs) === "active");
  if (activeBoards.length === 0) return null;

  const idSet = normalizeCandidateIds(candidateIds);
  if (idSet.size > 0) {
    const directMatches = activeBoards.filter((board) => boardMatchesThreadIds(board, idSet));
    if (directMatches.length > 0) {
      const sorted = directMatches.toSorted(compareSwarmBoardPriority);
      return { board: sorted[0]!, matchKind: "thread" };
    }
  }

  const activeRunning = activeBoards.filter((board) => board.counts.runningMembers > 0);
  if (activeRunning.length > 0) {
    const sorted = activeRunning.toSorted(compareSwarmBoardPriority);
    return { board: sorted[0]!, matchKind: "active" };
  }

  return null;
}

export interface ThreadSwarmBoardDrawerProps {
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly candidateIds: readonly (string | null | undefined)[];
  readonly watchActive?: boolean | undefined;
}

export function ThreadSwarmBoardDrawer({
  environmentId,
  candidateIds,
  watchActive = false,
}: ThreadSwarmBoardDrawerProps) {
  const { t } = useOverviewText();
  const [snapshot, setSnapshot] = useState<SharedSwarmBoardSnapshot>(() => ({
    payload: null,
    loading: false,
    error: null,
    authBlocked: false,
    pollingBlocked: false,
    nowMs: Date.now(),
  }));
  const [open, setOpen] = useState(false);
  const [pinnedSwarmId, setPinnedSwarmId] = useState<string | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(true);

  const openRef = useRef(open);
  const autoRefreshRef = useRef(autoRefresh);
  const watchActiveRef = useRef(watchActive);
  const subscriptionRef = useRef<SharedSwarmBoardSubscriptionHandle | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Sync drawer open/autoRefresh/watchActive flags to the shared per-environment poller without recreating the subscription.
  useEffect(() => {
    openRef.current = open;
    autoRefreshRef.current = autoRefresh;
    watchActiveRef.current = watchActive;
    subscriptionRef.current?.update({ open, autoRefresh, watchActive });
  }, [open, autoRefresh, watchActive]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Share one visibility-aware Swarm board poller per environment across mounted panes.
  useEffect(() => {
    const handle = subscribeSharedSwarmBoards(
      environmentId,
      {
        open: openRef.current,
        autoRefresh: autoRefreshRef.current,
        watchActive: watchActiveRef.current,
      },
      setSnapshot,
    );
    subscriptionRef.current = handle;
    return () => {
      if (subscriptionRef.current === handle) {
        subscriptionRef.current = null;
      }
      handle.unsubscribe();
    };
  }, [environmentId]);

  const handleManualRefresh = () => {
    subscriptionRef.current?.refresh();
  };

  const { payload, loading, error, authBlocked, pollingBlocked, nowMs } = snapshot;
  const boards = payload?.boards ?? [];
  const matched = resolveThreadSwarmBoard(boards, candidateIds, nowMs);

  if (matched === null && !open && !authBlocked && !pollingBlocked) {
    return null;
  }

  const runningCount = matched?.board.counts.runningMembers ?? 0;
  const drawerBoard =
    (pinnedSwarmId ? boards.find((board) => board.swarmId === pinnedSwarmId) : undefined) ??
    matched?.board ??
    boards[0] ??
    null;
  const drawerRunningCount = drawerBoard?.counts.runningMembers ?? 0;
  const drawerPreferredSwarmId = pinnedSwarmId ?? matched?.board.swarmId ?? drawerBoard?.swarmId;
  const matchKind = matched?.matchKind ?? "active";

  return (
    <>
      {matched !== null ? (
        <button
          type="button"
          data-slot="thread-swarm-trigger"
          data-swarm-id={matched.board.swarmId}
          data-swarm-match={matched.matchKind}
          data-swarm-running={runningCount > 0 ? "true" : "false"}
          data-swarm-auth-error={authBlocked ? "true" : undefined}
          aria-label={authBlocked && error ? error : t("Open thread swarm board")}
          aria-expanded={open}
          onClick={() => {
            setPinnedSwarmId(matched.board.swarmId);
            setOpen(true);
          }}
          className={cn(
            "inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium whitespace-nowrap transition-[background-color,border-color,color,box-shadow,transform] duration-150 outline-none [-webkit-app-region:no-drag] active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring max-sm:h-6 max-sm:px-2 max-sm:text-2xs",
            authBlocked
              ? "border-destructive/45 bg-destructive/10 text-destructive hover:border-destructive/65 hover:bg-destructive/15"
              : runningCount > 0
                ? "border-success/45 bg-success/12 text-success-foreground shadow-2xs hover:border-success/65 hover:bg-success/18 dark:border-success/40 dark:bg-success/15 dark:hover:bg-success/22"
                : "border-border/75 bg-card/85 text-foreground hover:border-border hover:bg-accent/70",
          )}
        >
          <span
            aria-hidden
            className="relative inline-flex size-2 shrink-0 items-center justify-center"
          >
            {!authBlocked && runningCount > 0 ? (
              <span className="panoramic-dot-ping absolute inline-flex size-full rounded-full bg-success/75" />
            ) : null}
            <span
              className={cn(
                "relative inline-flex size-2 rounded-full",
                authBlocked
                  ? "bg-destructive"
                  : runningCount > 0
                    ? "bg-success"
                    : matched.board.counts.activeMembers > 0
                      ? "bg-success/80"
                      : "bg-muted-foreground/55",
              )}
            />
          </span>
          <span className="tabular-nums">
            {authBlocked
              ? t("Swarm access unavailable")
              : runningCount > 0
                ? t("Swarm drawer pill running {count}", { count: runningCount })
                : t("Swarm drawer pill")}
          </span>
        </button>
      ) : authBlocked || pollingBlocked ? (
        <button
          type="button"
          data-slot="thread-swarm-trigger"
          data-swarm-auth-error={authBlocked || undefined}
          aria-label={pollingBlocked ? t("Refresh board") : (error ?? t("Open thread swarm board"))}
          aria-expanded={open}
          onClick={() => {
            setOpen(true);
            handleManualRefresh();
          }}
          className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-destructive/45 bg-destructive/10 px-2.5 text-xs font-medium whitespace-nowrap text-destructive transition-[background-color,border-color,color,box-shadow,transform] duration-150 outline-none [-webkit-app-region:no-drag] hover:border-destructive/65 hover:bg-destructive/15 active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring max-sm:h-6 max-sm:px-2 max-sm:text-2xs"
        >
          <span
            aria-hidden
            className="relative inline-flex size-2 shrink-0 rounded-full bg-destructive"
          />
          <span>{pollingBlocked ? t("Refresh board") : t("Swarm access unavailable")}</span>
        </button>
      ) : null}

      <Sheet
        open={open}
        onOpenChange={(nextOpen) => {
          setOpen(nextOpen);
          if (!nextOpen) {
            setPinnedSwarmId(null);
          }
        }}
      >
        <SheetPopup
          side="right"
          variant="inset"
          showCloseButton={false}
          data-slot="thread-swarm-drawer"
          className="h-full w-[min(96vw,1080px)] max-w-[1080px] overflow-hidden sm:w-[min(92vw,1080px)] wco:mt-(--workspace-topbar-height) wco:h-[calc(100%-var(--workspace-topbar-height))] wco:max-h-[calc(100%-var(--workspace-topbar-height))]"
        >
          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background/95 text-foreground">
            <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border/70 bg-card/55 px-4 py-3">
              <div className="flex min-w-0 items-center gap-2.5">
                <span
                  aria-hidden
                  className="relative inline-flex size-2.5 shrink-0 items-center justify-center"
                >
                  {!authBlocked && drawerRunningCount > 0 ? (
                    <span className="panoramic-dot-ping absolute inline-flex size-full rounded-full bg-success/75" />
                  ) : null}
                  <span
                    className={cn(
                      "relative inline-flex size-2.5 rounded-full",
                      authBlocked
                        ? "bg-destructive"
                        : drawerRunningCount > 0
                          ? "bg-success"
                          : (drawerBoard?.counts.activeMembers ?? 0) > 0
                            ? "bg-info"
                            : "bg-muted-foreground/55",
                    )}
                  />
                </span>
                <div className="min-w-0">
                  <SheetTitle className="sr-only">
                    {drawerBoard?.title || t("Swarm drawer title")}
                  </SheetTitle>
                  <SheetDescription className="sr-only">
                    {authBlocked && error
                      ? error
                      : matchKind === "thread"
                        ? t("Swarm drawer matched thread")
                        : t("Swarm drawer active global")}
                  </SheetDescription>
                  <h2 aria-hidden className="truncate text-sm font-semibold text-foreground">
                    {drawerBoard?.title || t("Swarm drawer title")}
                  </h2>
                  <p aria-hidden className="truncate text-xs text-muted-foreground">
                    {authBlocked && error
                      ? error
                      : matchKind === "thread"
                        ? t("Swarm drawer matched thread")
                        : t("Swarm drawer active global")}
                  </p>
                </div>
                {drawerRunningCount > 0 ? (
                  <Badge size="sm" variant="success" className="shrink-0">
                    <span className="tabular-nums">
                      {t("Subagent summary running", { count: drawerRunningCount })}
                    </span>
                  </Badge>
                ) : null}
              </div>
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={t("Close thread swarm board")}
                onClick={() => {
                  setOpen(false);
                  setPinnedSwarmId(null);
                }}
              >
                <XIcon className="size-4" />
              </Button>
            </div>
            <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
              {open ? (
                <SwarmBoardView
                  key={drawerPreferredSwarmId ?? "default"}
                  environmentId={environmentId}
                  preferredSwarmId={drawerPreferredSwarmId}
                  payload={payload}
                  loading={loading}
                  error={error}
                  autoRefresh={autoRefresh}
                  onAutoRefreshChange={setAutoRefresh}
                  onRefresh={handleManualRefresh}
                  nowMs={nowMs}
                />
              ) : null}
            </div>
          </div>
        </SheetPopup>
      </Sheet>
    </>
  );
}
