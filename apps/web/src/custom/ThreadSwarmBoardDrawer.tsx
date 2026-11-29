import { DpopProof } from "@t3tools/client-runtime/relay";
import type { EnvironmentId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { layer as dpopLayer, loadOrCreateProofKey } from "../cloud/dpop";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Sheet, SheetDescription, SheetPopup, SheetTitle } from "../components/ui/sheet";
import { readDesktopPrimaryBearerToken } from "../environments/primary/desktopAuth";
import { cn } from "../lib/utils";
import { readPrimaryEnvironmentId } from "../state/environments";
import { readPreparedConnection } from "../state/session";
import {
  SwarmBoardView,
  resolveSwarmBoardStatus,
  type FetchSwarmBoardsResult,
  type SwarmBoardSummaryData,
  type SwarmBoardsPayload,
} from "./SwarmBoardView";
import { overviewText, useOverviewText } from "./i18n/overviewText";

const SWARM_BOARDS_ENDPOINT = "/api/custom/swarm-boards";
const CLOSED_POLL_INTERVAL_MS = 12_000;
const OPEN_POLL_INTERVAL_MS = 8_000;
const IDLE_SWARM_POLL_INTERVAL_MS = 30_000;
const CLOSED_POLL_LIMIT = 12;
const CLOSED_POLL_BOARD_TAIL = 10;
const OPEN_POLL_LIMIT = 20;
const OPEN_POLL_BOARD_TAIL = 60;

export interface ThreadSwarmMatch {
  readonly board: SwarmBoardSummaryData;
  readonly matchKind: "thread" | "active";
}

interface SharedSwarmBoardSnapshot {
  readonly payload: SwarmBoardsPayload | null;
  readonly loading: boolean;
  readonly error: string | null;
  readonly nowMs: number;
}

interface SharedSwarmSubscriberOptions {
  readonly open: boolean;
  readonly autoRefresh: boolean;
}

interface SharedSwarmSubscriber {
  open: boolean;
  autoRefresh: boolean;
  readonly onSnapshot: (snapshot: SharedSwarmBoardSnapshot) => void;
}

interface SharedSwarmBoardSubscriptionHandle {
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

let cachedDpopKeyPromise: Promise<DpopProof.DpopProofKey | null> | null = null;
const sharedSwarmBoardStores = new Map<string, SharedSwarmBoardStoreEntry>();

function readFallbackOrigin(): string {
  if (typeof window !== "undefined" && window.location?.href) {
    return window.location.href;
  }
  return "http://127.0.0.1";
}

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

async function loadBrowserDpopKey(): Promise<DpopProof.DpopProofKey | null> {
  if (cachedDpopKeyPromise === null) {
    cachedDpopKeyPromise = Effect.runPromise(
      loadOrCreateProofKey().pipe(Effect.provide(dpopLayer)),
    ).catch(() => {
      cachedDpopKeyPromise = null;
      return null;
    });
  }
  return cachedDpopKeyPromise;
}

async function createRemoteDpopProofHeader(
  method: string,
  absoluteUrl: string,
  accessToken: string,
): Promise<string | null> {
  const key = await loadBrowserDpopKey();
  if (!key) return null;
  return Effect.runPromise(
    DpopProof.createProof({
      method,
      url: absoluteUrl,
      accessToken,
      key,
    }).pipe(Effect.provide(dpopLayer)),
  ).catch(() => null);
}

async function resolveSwarmBoardRequestConfig(
  pathname: string,
  environmentId?: EnvironmentId | null,
): Promise<{
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly credentials: RequestCredentials;
}> {
  const resolvedEnvId = environmentId ?? readPrimaryEnvironmentId();
  const connection = resolvedEnvId ? readPreparedConnection(resolvedEnvId) : null;

  let url = pathname;
  if (connection?.httpBaseUrl) {
    try {
      url = new URL(pathname, new URL(connection.httpBaseUrl, readFallbackOrigin())).toString();
    } catch {
      url = pathname;
    }
  }

  const headers: Record<string, string> = {
    Accept: "application/json",
  };

  if (connection?.httpAuthorization?._tag === "Bearer") {
    headers.Authorization = `Bearer ${connection.httpAuthorization.token}`;
    return { url, headers, credentials: "omit" };
  }

  if (connection?.httpAuthorization?._tag === "Dpop") {
    const accessToken = connection.httpAuthorization.accessToken;
    const absoluteUrl = new URL(url, readFallbackOrigin()).toString();
    const proof = await createRemoteDpopProofHeader("GET", absoluteUrl, accessToken);
    headers.Authorization = `DPoP ${accessToken}`;
    if (proof) {
      headers.DPoP = proof;
    }
    return { url, headers, credentials: "omit" };
  }

  if (
    typeof window !== "undefined" &&
    window.desktopBridge &&
    (!connection || connection.target._tag === "PrimaryConnectionTarget")
  ) {
    const token = await readDesktopPrimaryBearerToken().catch(() => null);
    if (token) {
      headers.Authorization = `Bearer ${token}`;
      return { url, headers, credentials: "omit" };
    }
  }

  return { url, headers, credentials: "include" };
}

async function fetchAuthenticatedSwarmBoards(input: {
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly limit: number;
  readonly boardTail: number;
  readonly activeOnly: boolean;
  readonly signal: AbortSignal;
}): Promise<FetchSwarmBoardsResult> {
  const params = new URLSearchParams();
  params.set("limit", String(input.limit));
  params.set("boardTail", String(input.boardTail));
  if (input.activeOnly) {
    params.set("activeOnly", "1");
  }
  const pathname = `${SWARM_BOARDS_ENDPOINT}?${params.toString()}`;

  try {
    const config = await resolveSwarmBoardRequestConfig(pathname, input.environmentId);
    const response = await fetch(config.url, {
      method: "GET",
      headers: config.headers,
      credentials: config.credentials,
      signal: input.signal,
    });
    const raw = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (!response.ok || !raw || !Array.isArray(raw.boards)) {
      const message =
        raw && typeof raw.error === "string" && raw.error.trim().length > 0
          ? raw.error
          : `HTTP ${response.status}`;
      return { ok: false, error: message };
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
    nowMs: Date.now(),
  };
  let disposed = false;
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

  const isAutoPollingEnabled = () => {
    for (const subscriber of subscribers) {
      if (!subscriber.open || subscriber.autoRefresh) return true;
    }
    return false;
  };

  const hasOpenAutoRefresh = () => {
    for (const subscriber of subscribers) {
      if (subscriber.open && subscriber.autoRefresh) return true;
    }
    return false;
  };

  const computePollIntervalMs = () => {
    if (!hasAnyActiveSwarm(snapshot.payload, snapshot.nowMs)) {
      return IDLE_SWARM_POLL_INTERVAL_MS;
    }
    return hasOpenAutoRefresh() ? OPEN_POLL_INTERVAL_MS : CLOSED_POLL_INTERVAL_MS;
  };

  const scheduleNextPoll = () => {
    clearTimer();
    if (
      disposed ||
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
      updateSnapshot({
        payload: result.data,
        loading: false,
        error: null,
        nowMs: completedAt,
      });
    } else if (result.error !== "aborted") {
      updateSnapshot({
        ...snapshot,
        loading: false,
        error: result.error,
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
    if (isDocumentHidden()) {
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
    if (lastFetchedAt === null || isAutoPollingEnabled()) {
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

function subscribeSharedSwarmBoards(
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
}

export function ThreadSwarmBoardDrawer({
  environmentId,
  candidateIds,
}: ThreadSwarmBoardDrawerProps) {
  const { t } = useOverviewText();
  const [snapshot, setSnapshot] = useState<SharedSwarmBoardSnapshot>(() => ({
    payload: null,
    loading: false,
    error: null,
    nowMs: Date.now(),
  }));
  const [open, setOpen] = useState(false);
  const [pinnedSwarmId, setPinnedSwarmId] = useState<string | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(true);

  const openRef = useRef(open);
  const autoRefreshRef = useRef(autoRefresh);
  const subscriptionRef = useRef<SharedSwarmBoardSubscriptionHandle | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Sync drawer open/autoRefresh flags to the shared per-environment poller without recreating the subscription.
  useEffect(() => {
    openRef.current = open;
    autoRefreshRef.current = autoRefresh;
    subscriptionRef.current?.update({ open, autoRefresh });
  }, [open, autoRefresh]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Share one visibility-aware Swarm board poller per environment across mounted panes.
  useEffect(() => {
    const handle = subscribeSharedSwarmBoards(
      environmentId,
      { open: openRef.current, autoRefresh: autoRefreshRef.current },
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

  const { payload, loading, error, nowMs } = snapshot;
  const boards = payload?.boards ?? [];
  const matched = resolveThreadSwarmBoard(boards, candidateIds, nowMs);

  if (matched === null && !open) {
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
          aria-label={t("Open thread swarm board")}
          aria-expanded={open}
          onClick={() => {
            setPinnedSwarmId(matched.board.swarmId);
            setOpen(true);
          }}
          className={cn(
            "inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium whitespace-nowrap transition-[background-color,border-color,color,box-shadow,transform] duration-150 outline-none [-webkit-app-region:no-drag] active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring max-sm:h-6 max-sm:px-2 max-sm:text-2xs",
            runningCount > 0
              ? "border-success/45 bg-success/12 text-success-foreground shadow-2xs hover:border-success/65 hover:bg-success/18 dark:border-success/40 dark:bg-success/15 dark:hover:bg-success/22"
              : "border-border/75 bg-card/85 text-foreground hover:border-border hover:bg-accent/70",
          )}
        >
          <span
            aria-hidden
            className="relative inline-flex size-2 shrink-0 items-center justify-center"
          >
            {runningCount > 0 ? (
              <span className="panoramic-dot-ping absolute inline-flex size-full rounded-full bg-success/75" />
            ) : null}
            <span
              className={cn(
                "relative inline-flex size-2 rounded-full",
                runningCount > 0
                  ? "bg-success"
                  : matched.board.counts.activeMembers > 0
                    ? "bg-success/80"
                    : "bg-muted-foreground/55",
              )}
            />
          </span>
          <span className="tabular-nums">
            {runningCount > 0
              ? t("Swarm drawer pill running {count}", { count: runningCount })
              : t("Swarm drawer pill")}
          </span>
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
          className="h-full w-[min(96vw,1080px)] max-w-[1080px] overflow-hidden sm:w-[min(92vw,1080px)]"
        >
          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background/95 text-foreground">
            <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border/70 bg-card/55 px-4 py-3">
              <div className="flex min-w-0 items-center gap-2.5">
                <span
                  aria-hidden
                  className="relative inline-flex size-2.5 shrink-0 items-center justify-center"
                >
                  {drawerRunningCount > 0 ? (
                    <span className="panoramic-dot-ping absolute inline-flex size-full rounded-full bg-success/75" />
                  ) : null}
                  <span
                    className={cn(
                      "relative inline-flex size-2.5 rounded-full",
                      drawerRunningCount > 0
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
                    {matchKind === "thread"
                      ? t("Swarm drawer matched thread")
                      : t("Swarm drawer active global")}
                  </SheetDescription>
                  <h2 aria-hidden className="truncate text-sm font-semibold text-foreground">
                    {drawerBoard?.title || t("Swarm drawer title")}
                  </h2>
                  <p aria-hidden className="truncate text-xs text-muted-foreground">
                    {matchKind === "thread"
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
