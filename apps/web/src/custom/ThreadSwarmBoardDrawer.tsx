import type { EnvironmentId } from "@t3tools/contracts";
import { XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Sheet, SheetDescription, SheetPopup, SheetTitle } from "../components/ui/sheet";
import { cn } from "../lib/utils";
import {
  SwarmBoardView,
  fetchSwarmBoards,
  resolveSwarmBoardStatus,
  type SwarmBoardSummaryData,
  type SwarmBoardsPayload,
} from "./SwarmBoardView";
import { useOverviewText } from "./i18n/overviewText";

const CLOSED_POLL_INTERVAL_MS = 12_000;
const OPEN_POLL_INTERVAL_MS = 8_000;
const CLOSED_POLL_LIMIT = 12;
const CLOSED_POLL_BOARD_TAIL = 10;
const OPEN_POLL_LIMIT = 20;
const OPEN_POLL_BOARD_TAIL = 60;

export interface ThreadSwarmMatch {
  readonly board: SwarmBoardSummaryData;
  readonly matchKind: "thread" | "active";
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

function requestThreadSwarmBoards(input: {
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly limit: number;
  readonly boardTail: number;
  readonly activeOnly: boolean;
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
    environmentId: input.environmentId,
    limit: input.limit,
    boardTail: input.boardTail,
    activeOnly: input.activeOnly,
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

export interface ThreadSwarmBoardDrawerProps {
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly candidateIds: readonly (string | null | undefined)[];
}

export function ThreadSwarmBoardDrawer({
  environmentId,
  candidateIds,
}: ThreadSwarmBoardDrawerProps) {
  const { t } = useOverviewText();
  const [payload, setPayload] = useState<SwarmBoardsPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [pinnedSwarmId, setPinnedSwarmId] = useState<string | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const abortRef = useRef<AbortController | null>(null);
  const inFlightRef = useRef(false);
  const lastFetchedAtRef = useRef<number | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Abort any in-flight Swarm board request when the header drawer unmounts.
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      inFlightRef.current = false;
    };
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Poll /api/custom/swarm-boards with visibility-aware throttling and immediately load full message tail when the drawer opens.
  useEffect(() => {
    const intervalMs = open ? OPEN_POLL_INTERVAL_MS : CLOSED_POLL_INTERVAL_MS;
    const limit = open ? OPEN_POLL_LIMIT : CLOSED_POLL_LIMIT;
    const boardTail = open ? OPEN_POLL_BOARD_TAIL : CLOSED_POLL_BOARD_TAIL;

    const triggerFetch = (showLoading: boolean) => {
      void requestThreadSwarmBoards({
        environmentId,
        limit,
        boardTail,
        activeOnly: !open,
        abortRef,
        inFlightRef,
        lastFetchedAtRef,
        showLoading,
        onNowMs: setNowMs,
        onPayload: setPayload,
        onError: setError,
        onLoadingChange: setLoading,
      });
    };

    const isVisible = () =>
      typeof document === "undefined" || document.visibilityState === "visible";

    if (isVisible()) {
      if (open) {
        triggerFetch(false);
      } else {
        const lastFetchedAt = lastFetchedAtRef.current;
        const isFresh = lastFetchedAt !== null && Date.now() - lastFetchedAt < intervalMs;
        if (!inFlightRef.current && (lastFetchedAt === null || !isFresh)) {
          triggerFetch(false);
        }
      }
    }

    if (open && !autoRefresh) {
      return;
    }

    const tick = () => {
      if (isVisible() && !inFlightRef.current) {
        triggerFetch(false);
      }
    };
    const timer = window.setInterval(tick, intervalMs);
    const handleVisibilityChange = () => {
      if (isVisible() && !inFlightRef.current) {
        triggerFetch(false);
      }
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [environmentId, open, autoRefresh]);

  const handleManualRefresh = () => {
    void requestThreadSwarmBoards({
      environmentId,
      limit: OPEN_POLL_LIMIT,
      boardTail: OPEN_POLL_BOARD_TAIL,
      activeOnly: false,
      abortRef,
      inFlightRef,
      lastFetchedAtRef,
      showLoading: true,
      onNowMs: setNowMs,
      onPayload: setPayload,
      onError: setError,
      onLoadingChange: setLoading,
    });
  };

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
