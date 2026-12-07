import { msg, useGT, useMessages } from "gt-react-native";
import { LegendList } from "@legendapp/list/react-native";
import type { ThreadSubagentRowModel } from "@t3tools/client-runtime/state/thread-subagent-rows";
import { ThreadId, type EnvironmentId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { SymbolView } from "../components/ui/AppSymbol";
import { AppText } from "../components/ui/AppText";
import { Sheet } from "../components/ui/Sheet";
import { useSelectWorkspaceDetail } from "../features/layout/workspace/useSelectWorkspaceDetail";
import { useAppearancePreferences } from "../features/settings/appearance/AppearancePreferencesProvider";
import { ThreadSubagentRowCard } from "../features/threads/ThreadSubagentsBar";
import { m } from "../i18n/messages";
import { themeColorWithAlpha, type MobileThemeAppearance } from "../lib/mobileTheme";
import { useTabScreenActive } from "../lib/useTabScreenActive";
import { useEnvironmentServerConfig, useThreadShell } from "../state/entities";
import { usePreparedConnection } from "../state/session";
import {
  resolveCustomServerConnectionFromPrepared,
  type CustomServerConnection,
} from "./customHttp";
import {
  boardMatchesThread,
  fetchMobileSubagentStatuses,
  fetchMobileSwarmBoards,
  filterSubagentsForThread,
  formatSwarmMemberPhaseLabel,
  isBoostSubagentEntry,
  isMobileSubagentRunning,
  isMobileSwarmBoardActive,
  selectRelevantSwarmBoard,
  selectRelevantSwarmBoardForReview,
  type FetchMobileSwarmBoardsResult,
  type MobileSubagentStatusEntry,
  type MobileSwarmBoardSummary,
  type MobileSwarmMember,
  type MobileSwarmMessage,
} from "./threadSwarm";
import {
  SwarmHistoryBoardRow,
  SwarmMemberCard,
  SwarmMessageCard,
  SwarmSubagentEntryCard,
  ThreadSwarmSheetHeader,
} from "./ThreadSwarmSheetParts";

export { formatSwarmProviderInstanceLabel } from "./ThreadSwarmSheetParts";

export const SWARM_OPEN_POLL_MS = 4_000;
const SWARM_COPIED_FEEDBACK_MS = 1_800;

export function shouldPollThreadSwarm(input: {
  readonly enabled: boolean;
  readonly active?: boolean | undefined;
  readonly appActive: boolean;
  readonly hasConnection: boolean;
}): boolean {
  return input.enabled && input.active !== false && input.appActive && input.hasConnection;
}

export interface ThreadSwarmPollTarget {
  readonly connection: CustomServerConnection;
  readonly connectionKey: string;
  readonly sheetOpen: boolean;
}

export interface ThreadSwarmPollerDeps {
  readonly fetchBoards: (input: {
    readonly connection: CustomServerConnection;
    readonly limit: number;
    readonly boardTail: number;
    readonly activeOnly: boolean;
    readonly signal: AbortSignal;
  }) => Promise<FetchMobileSwarmBoardsResult>;
  readonly onBoards: (payload: {
    readonly connectionKey: string;
    readonly boards: ReadonlyArray<MobileSwarmBoardSummary>;
  }) => void;
}

export interface ThreadSwarmPoller {
  readonly start: (target: ThreadSwarmPollTarget) => void;
  readonly refresh: () => Promise<void>;
  readonly stop: () => void;
  readonly dispose: () => void;
  readonly isRunning: () => boolean;
}

export function createThreadSwarmPoller(deps: ThreadSwarmPollerDeps): ThreadSwarmPoller {
  let disposed = false;
  let running = false;
  let requestSeq = 0;
  let currentTarget: ThreadSwarmPollTarget | null = null;
  let activeController: AbortController | null = null;
  let timerId: ReturnType<typeof setInterval> | null = null;

  const clearTimer = () => {
    if (timerId !== null) {
      clearInterval(timerId);
      timerId = null;
    }
  };

  const abortInFlight = () => {
    requestSeq += 1;
    activeController?.abort();
    activeController = null;
  };

  const stop = () => {
    running = false;
    currentTarget = null;
    clearTimer();
    abortInFlight();
  };

  const refresh = (): Promise<void> => {
    if (disposed || !running || currentTarget === null) {
      return Promise.resolve();
    }
    const target = currentTarget;
    abortInFlight();
    const seq = requestSeq + 1;
    requestSeq = seq;
    const controller = new AbortController();
    activeController = controller;
    return deps
      .fetchBoards({
        connection: target.connection,
        limit: target.sheetOpen ? 12 : 8,
        boardTail: 25,
        activeOnly: !target.sheetOpen,
        signal: controller.signal,
      })
      .then(
        (result) => {
          if (disposed || !running || seq !== requestSeq || controller.signal.aborted) {
            return;
          }
          if (activeController === controller) {
            activeController = null;
          }
          if (result.ok) {
            deps.onBoards({ connectionKey: target.connectionKey, boards: result.boards });
          } else if (result.status === 401 || result.status === 403) {
            stop();
          }
        },
        () => {
          if (activeController === controller) {
            activeController = null;
          }
        },
      );
  };

  return {
    start: (target) => {
      if (disposed) {
        return;
      }
      clearTimer();
      abortInFlight();
      currentTarget = target;
      running = true;
      void refresh();
      if (target.sheetOpen) {
        timerId = setInterval(() => {
          void refresh();
        }, SWARM_OPEN_POLL_MS);
      }
    },
    refresh,
    stop,
    dispose: () => {
      disposed = true;
      stop();
    },
    isRunning: () => running && timerId !== null,
  };
}

export interface ThreadSwarmPillSummary {
  readonly visible: boolean;
  readonly live: boolean;
  readonly label: string;
  readonly accessibilityLabel: string;
  readonly runningCount: number;
}

export function resolveThreadSwarmPillSummary(
  input: {
    readonly relevantBoard: MobileSwarmBoardSummary | null;
    readonly threadSubagents: ReadonlyArray<MobileSubagentStatusEntry>;
    readonly subagentRows?: ReadonlyArray<
      Pick<ThreadSubagentRowModel, "isActive" | "origin"> & { readonly title?: string | undefined }
    >;
    readonly hasBoost?: boolean | undefined;
  },
  resolve: typeof m = m,
): ThreadSwarmPillSummary {
  const { relevantBoard, threadSubagents, subagentRows = [] } = input;
  const boardIsLive = relevantBoard !== null && isMobileSwarmBoardActive(relevantBoard);
  const runningSubagents =
    subagentRows.filter((row) => row.isActive).length +
    threadSubagents.filter(isMobileSubagentRunning).length;
  const totalSubagents = subagentRows.length + threadSubagents.length;
  const hasBoost =
    input.hasBoost === true ||
    threadSubagents.some((entry) => isBoostSubagentEntry(entry)) ||
    subagentRows.some((row) => isBoostSubagentEntry({ origin: row.origin, title: row.title }));

  if (boardIsLive && relevantBoard) {
    const runningCount = relevantBoard.counts.runningMembers + runningSubagents;
    return {
      visible: true,
      live: true,
      label:
        runningCount > 0
          ? resolve(msg("Swarm · {runningCount}", { runningCount }))
          : resolve(msg("Swarm")),
      accessibilityLabel:
        runningCount > 0
          ? resolve(
              msg(
                "{count, plural, one {Open Swarm board, {count} member running} other {Open Swarm board, {count} members running}}",
                { count: runningCount },
              ),
            )
          : resolve(msg("Open Swarm board")),
      runningCount,
    };
  }
  if (runningSubagents > 0) {
    const prefix = hasBoost ? "Boost" : resolve(msg("Collaboration"));
    return {
      visible: true,
      live: true,
      label: `${prefix} · ${runningSubagents}`,
      accessibilityLabel: resolve(
        msg(
          "{count, plural, one {Open {prefix} monitor, {count} subtask running} other {Open {prefix} monitor, {count} subtasks running}}",
          { prefix, count: runningSubagents },
        ),
      ),
      runningCount: runningSubagents,
    };
  }
  if (relevantBoard) {
    return {
      visible: true,
      live: false,
      label: resolve(msg("Swarm · Completed")),
      accessibilityLabel: resolve(msg("View completed Swarm collaboration log (read-only)")),
      runningCount: 0,
    };
  }
  if (totalSubagents > 0) {
    const prefix = hasBoost ? "Boost" : resolve(msg("Collaboration"));
    return {
      visible: true,
      live: false,
      label: `${prefix} · ${totalSubagents}`,
      accessibilityLabel: resolve(
        msg(
          "{count, plural, one {View {prefix} subtask log ({count} item)} other {View {prefix} subtask log ({count} items)}}",
          { prefix, count: totalSubagents },
        ),
      ),
      runningCount: 0,
    };
  }
  return {
    visible: false,
    live: false,
    label: "",
    accessibilityLabel: "",
    runningCount: 0,
  };
}

type SwarmSheetListItem =
  | { readonly key: string; readonly kind: "goal"; readonly board: MobileSwarmBoardSummary }
  | {
      readonly key: string;
      readonly kind: "section-members";
      readonly count: number;
      readonly showToggle: boolean;
      readonly showKilled: boolean;
      readonly killedCount: number;
    }
  | { readonly key: string; readonly kind: "member"; readonly member: MobileSwarmMember }
  | {
      readonly key: string;
      readonly kind: "section-subagents";
      readonly count: number;
      readonly runningCount: number;
    }
  | {
      readonly key: string;
      readonly kind: "subagent-row";
      readonly row: ThreadSubagentRowModel;
      readonly depth: number;
      readonly isBoost: boolean;
    }
  | { readonly key: string; readonly kind: "subagent"; readonly entry: MobileSubagentStatusEntry }
  | { readonly key: string; readonly kind: "section-messages"; readonly count: number }
  | { readonly key: string; readonly kind: "empty-messages" }
  | {
      readonly key: string;
      readonly kind: "message";
      readonly swarmId: string;
      readonly entry: MobileSwarmMessage;
    }
  | {
      readonly key: string;
      readonly kind: "history-header";
      readonly count: number;
      readonly expanded: boolean;
    }
  | {
      readonly key: string;
      readonly kind: "history-board";
      readonly board: MobileSwarmBoardSummary;
      readonly selected: boolean;
    };

export interface ThreadSwarmPillProps {
  readonly environmentId: EnvironmentId;
  readonly threadId: string;
  readonly appearance: MobileThemeAppearance;
  readonly enabled: boolean;
  readonly active?: boolean | undefined;
  readonly subagentRows?: ReadonlyArray<ThreadSubagentRowModel> | undefined;
  readonly depthBySubagentId?: ReadonlyMap<string, number> | undefined;
  readonly canOpenSubagentRow?: ((row: ThreadSubagentRowModel) => boolean) | undefined;
  readonly onOpenSubagentRow?: ((row: ThreadSubagentRowModel) => void) | undefined;
  readonly onStopSubagentRow?: ((row: ThreadSubagentRowModel) => void) | undefined;
  readonly isSubagentRowStopping?: ((row: ThreadSubagentRowModel) => boolean) | undefined;
  readonly renderTrigger: (onOpen: () => void) => React.ReactNode;
}

export function ThreadSwarmPill(props: ThreadSwarmPillProps) {
  const gt = useGT();
  const resolveMessages = useMessages();
  const { themeVariables } = useAppearancePreferences();
  const serverConfig = useEnvironmentServerConfig(props.environmentId);
  const selectWorkspaceDetail = useSelectWorkspaceDetail();
  const preparedOption = usePreparedConnection(props.environmentId);
  const connection = useMemo(
    () => resolveCustomServerConnectionFromPrepared(Option.getOrNull(preparedOption)),
    [preparedOption],
  );
  const httpBaseUrl = connection?.httpBaseUrl ?? null;
  const bearerToken = connection?.bearerToken ?? null;
  const authorizationHeader = connection?.authorizationHeader ?? null;
  const [sheetOpen, setSheetOpen] = useState(false);
  const latestRun = useThreadShell({
    environmentId: props.environmentId,
    threadId: ThreadId.make(props.threadId),
  })?.latestRun;
  const closedRunId = sheetOpen ? null : latestRun?.runId;
  const closedRunStatus = sheetOpen ? null : latestRun?.status;
  const pollerRef = useRef<ThreadSwarmPoller | null>(null);
  const screenActive = useTabScreenActive();
  const [payload, setPayload] = useState<{
    readonly connectionKey: string;
    readonly boards: ReadonlyArray<MobileSwarmBoardSummary>;
  } | null>(null);
  const [reviewBoardByThread, setReviewBoardByThread] = useState<{
    readonly key: string;
    readonly board: MobileSwarmBoardSummary | null;
  } | null>(null);
  const [subagentPayload, setSubagentPayload] = useState<{
    readonly connectionKey: string;
    readonly rootThreadId: string;
    readonly subagents: ReadonlyArray<MobileSubagentStatusEntry>;
  } | null>(null);
  const [selectedSwarmId, setSelectedSwarmId] = useState<string | null>(null);
  const [historyExpanded, setHistoryExpanded] = useState(false);
  const [showKilledMembers, setShowKilledMembers] = useState(false);
  const [expandedMessageKeys, setExpandedMessageKeys] = useState<Readonly<Record<string, true>>>(
    {},
  );
  const [copiedMessageKey, setCopiedMessageKey] = useState<string | null>(null);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the temporary copied feedback timer and disposes the Swarm poller on unmount
  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) {
        clearTimeout(copiedTimerRef.current);
        copiedTimerRef.current = null;
      }
      pollerRef.current?.dispose();
      pollerRef.current = null;
    };
  }, []);

  const handleToggleMessageExpanded = (messageKey: string) => {
    void Haptics.selectionAsync();
    setExpandedMessageKeys((current) => {
      if (current[messageKey]) {
        const next = { ...current };
        delete next[messageKey];
        return next;
      }
      return { ...current, [messageKey]: true };
    });
  };

  const handleCopyMessage = async (messageKey: string, text: string) => {
    let copiedOk = false;
    try {
      await Clipboard.setStringAsync(text);
      copiedOk = true;
    } catch {
      copiedOk = false;
    }
    if (!copiedOk) return;
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    setCopiedMessageKey(messageKey);
    if (copiedTimerRef.current !== null) {
      clearTimeout(copiedTimerRef.current);
    }
    copiedTimerRef.current = setTimeout(() => {
      copiedTimerRef.current = null;
      setCopiedMessageKey((current) => (current === messageKey ? null : current));
    }, SWARM_COPIED_FEEDBACK_MS);
  };

  const connectionKey =
    httpBaseUrl !== null ? `${httpBaseUrl}\0${authorizationHeader ?? bearerToken ?? ""}` : null;
  const shouldPoll = shouldPollThreadSwarm({
    enabled: props.enabled,
    active: props.active,
    appActive: screenActive,
    hasConnection: connection !== null && connectionKey !== null,
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- discovers boards for the pill as the run changes and polls only while the sheet is open
  useEffect(() => {
    if (!shouldPoll || connection === null || connectionKey === null) {
      pollerRef.current?.stop();
      return;
    }
    if (pollerRef.current === null) {
      pollerRef.current = createThreadSwarmPoller({
        fetchBoards: fetchMobileSwarmBoards,
        onBoards: (next) => {
          setPayload(next);
          const matched = next.boards.find((board) => boardMatchesThread(board, props.threadId));
          if (matched) {
            setReviewBoardByThread({
              key: `${next.connectionKey}\0${props.threadId}`,
              board: matched,
            });
          }
        },
      });
    }
    const poller = pollerRef.current;
    poller.start({ connection, connectionKey, sheetOpen });
    return () => {
      poller.stop();
    };
  }, [
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- task transitions trigger one fresh board discovery while the sheet is closed
    closedRunId,
    closedRunStatus,
    connection,
    connectionKey,
    props.threadId,
    sheetOpen,
    shouldPoll,
  ]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches /boost & ordinary subagent statuses and completed Swarm review entry on demand with screenActive and in-flight guards
  useEffect(() => {
    if (!shouldPoll || connection === null || connectionKey === null) return;
    const controller = new AbortController();
    const reviewKey = `${connectionKey}\0${props.threadId}`;
    let inFlight = false;
    let timer: ReturnType<typeof setInterval> | null = null;
    let authStopped = false;

    const stopPollingOnAuthFailure = () => {
      authStopped = true;
      if (timer !== null) {
        clearInterval(timer);
        timer = null;
      }
    };

    const fetchAuxiliary = (includeCompletedReview: boolean) => {
      if (inFlight || authStopped || controller.signal.aborted) return;
      inFlight = true;
      const subagentPromise = fetchMobileSubagentStatuses({
        connection,
        rootThreadId: props.threadId,
        limit: 120,
        signal: controller.signal,
      }).then((result) => {
        if (controller.signal.aborted) return;
        if (result.ok) {
          setSubagentPayload({
            connectionKey,
            rootThreadId: props.threadId,
            subagents: result.subagents,
          });
        } else if (result.status === 401 || result.status === 403) {
          stopPollingOnAuthFailure();
        }
      });

      const reviewPromise = includeCompletedReview
        ? fetchMobileSwarmBoards({
            connection,
            limit: 10,
            boardTail: 15,
            activeOnly: false,
            signal: controller.signal,
          }).then((result) => {
            if (controller.signal.aborted) return;
            if (!result.ok) {
              if (result.status === 401 || result.status === 403) {
                stopPollingOnAuthFailure();
              }
              return;
            }
            const matched = selectRelevantSwarmBoardForReview(result.boards, props.threadId);
            if (matched && boardMatchesThread(matched, props.threadId)) {
              setReviewBoardByThread({ key: reviewKey, board: matched });
            }
          })
        : Promise.resolve();

      void Promise.allSettled([subagentPromise, reviewPromise]).finally(() => {
        inFlight = false;
      });
    };

    fetchAuxiliary(!sheetOpen);
    if (!sheetOpen) {
      return () => controller.abort();
    }
    timer = setInterval(() => {
      fetchAuxiliary(false);
    }, SWARM_OPEN_POLL_MS);
    return () => {
      if (timer !== null) clearInterval(timer);
      controller.abort();
    };
  }, [
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- task transitions trigger one fresh auxiliary discovery while the sheet is closed
    closedRunId,
    closedRunStatus,
    connection,
    connectionKey,
    props.threadId,
    sheetOpen,
    shouldPoll,
  ]);

  const rawBoards =
    payload !== null && connectionKey !== null && payload.connectionKey === connectionKey
      ? payload.boards
      : [];
  const retainedReviewBoard =
    connectionKey !== null && reviewBoardByThread?.key === `${connectionKey}\0${props.threadId}`
      ? reviewBoardByThread.board
      : null;
  const boards = useMemo(() => {
    if (!retainedReviewBoard) return rawBoards;
    if (rawBoards.some((board) => board.swarmId === retainedReviewBoard.swarmId)) {
      return rawBoards;
    }
    return [...rawBoards, retainedReviewBoard];
  }, [rawBoards, retainedReviewBoard]);

  const sharedSubagentRows = props.subagentRows ?? [];
  const sharedChildThreadIds = new Set(
    sharedSubagentRows
      .map((row) => row.childThreadId)
      .filter((id): id is ThreadId => id !== null)
      .map(String),
  );
  const sharedSubagentIds = new Set(
    sharedSubagentRows
      .map((row) => row.subagentId)
      .filter((id): id is NonNullable<typeof id> => id !== null)
      .map(String),
  );
  const sharedBoostByThreadId = new Map<string, boolean>();
  for (const row of sharedSubagentRows) {
    if (row.childThreadId !== null) {
      sharedBoostByThreadId.set(
        String(row.childThreadId),
        isBoostSubagentEntry({ origin: row.origin, title: row.title }),
      );
    }
  }

  const threadSubagents =
    !subagentPayload ||
    connectionKey === null ||
    subagentPayload.connectionKey !== connectionKey ||
    subagentPayload.rootThreadId !== props.threadId
      ? []
      : filterSubagentsForThread(subagentPayload.subagents, props.threadId, {
          extraRootThreadIds: [...sharedChildThreadIds],
          scopedToRoot: true,
          parentBoostByThreadId: sharedBoostByThreadId,
        });

  const extraHttpSubagents = threadSubagents.filter(
    (entry) =>
      !sharedChildThreadIds.has(entry.childThreadId) && !sharedSubagentIds.has(entry.subagentId),
  );
  const httpBoostByChildThreadId = new Map<string, boolean>();
  for (const entry of threadSubagents) {
    if (isBoostSubagentEntry(entry)) {
      httpBoostByChildThreadId.set(entry.childThreadId, true);
    }
  }
  const hasBoostSubagents =
    threadSubagents.some((entry) => isBoostSubagentEntry(entry)) ||
    sharedSubagentRows.some((row) =>
      isBoostSubagentEntry({ origin: row.origin, title: row.title }),
    );
  const totalSubagentCount = sharedSubagentRows.length + extraHttpSubagents.length;
  const runningSubagentCount =
    sharedSubagentRows.filter((row) => row.isActive).length +
    extraHttpSubagents.filter(isMobileSubagentRunning).length;

  const activeBoards = boards.filter(isMobileSwarmBoardActive);
  const completedBoards = boards.filter((board) => !isMobileSwarmBoardActive(board));
  const liveBoard = selectRelevantSwarmBoard(activeBoards, props.threadId);
  const relevantBoard = selectRelevantSwarmBoardForReview(boards, props.threadId);
  const pillSummary = resolveThreadSwarmPillSummary(
    {
      relevantBoard,
      threadSubagents: extraHttpSubagents,
      subagentRows: sharedSubagentRows,
      hasBoost: hasBoostSubagents,
    },
    resolveMessages,
  );

  const activeBoard =
    (selectedSwarmId !== null ? boards.find((board) => board.swarmId === selectedSwarmId) : null) ??
    relevantBoard ??
    activeBoards[0] ??
    completedBoards[0] ??
    null;
  const activeBoardIsLive = activeBoard !== null && isMobileSwarmBoardActive(activeBoard);
  const runningCount = pillSummary.runningCount;
  const isDark = props.appearance === "dark";
  const runningGreen = isDark ? "#4ADE80" : "#16A34A";
  const runningGreenBg = themeColorWithAlpha(runningGreen, isDark ? 0.16 : 0.12);
  const pillBg =
    runningCount > 0
      ? runningGreenBg
      : !pillSummary.live
        ? themeVariables["--color-subtle"]
        : isDark
          ? themeVariables["--color-card"]
          : themeVariables["--color-inline-skill-background"];
  const dotColor =
    runningCount > 0
      ? runningGreen
      : !pillSummary.live
        ? themeVariables["--color-foreground-muted"]
        : themeVariables["--color-primary"];
  const mutedDotColor = themeVariables["--color-foreground-muted"];

  const recentMessages = activeBoard ? [...activeBoard.messages].reverse() : [];
  const activeMembersList = activeBoard
    ? activeBoard.members.filter((member) => formatSwarmMemberPhaseLabel(member).tone !== "killed")
    : [];
  const killedMembersCount = activeBoard
    ? activeBoard.members.length - activeMembersList.length
    : 0;
  const visibleMembers = activeBoard
    ? !activeBoardIsLive || showKilledMembers || activeMembersList.length === 0
      ? activeBoard.members
      : activeMembersList
    : [];

  const closeSheet = () => {
    setSheetOpen(false);
    setSelectedSwarmId(null);
    setHistoryExpanded(false);
    setShowKilledMembers(false);
    setExpandedMessageKeys({});
    setCopiedMessageKey(null);
    if (copiedTimerRef.current !== null) {
      clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = null;
    }
  };

  const handleManualRefresh = () => {
    void Haptics.selectionAsync();
    void pollerRef.current?.refresh();
    if (connection && connectionKey) {
      void fetchMobileSubagentStatuses({
        connection,
        rootThreadId: props.threadId,
        limit: 120,
      }).then((result) => {
        if (result.ok) {
          setSubagentPayload({
            connectionKey,
            rootThreadId: props.threadId,
            subagents: result.subagents,
          });
        }
      });
    }
  };

  const handleOpenSubagentThread = (childThreadId: string) => {
    void Haptics.selectionAsync();
    closeSheet();
    selectWorkspaceDetail({
      name: "Thread",
      params: { environmentId: String(props.environmentId), threadId: childThreadId },
    });
  };

  const sheetItems: SwarmSheetListItem[] = [];
  if (activeBoard) {
    if (activeBoard.goal) {
      sheetItems.push({ key: `goal:${activeBoard.swarmId}`, kind: "goal", board: activeBoard });
    }
    sheetItems.push({
      key: `section-members:${activeBoard.swarmId}`,
      kind: "section-members",
      count: visibleMembers.length,
      showToggle: activeBoardIsLive && killedMembersCount > 0 && activeMembersList.length > 0,
      showKilled: showKilledMembers,
      killedCount: killedMembersCount,
    });
    for (const member of visibleMembers) {
      sheetItems.push({
        key: `member:${activeBoard.swarmId}:${member.name}`,
        kind: "member",
        member,
      });
    }
  }

  if (totalSubagentCount > 0) {
    sheetItems.push({
      key: "section-subagents",
      kind: "section-subagents",
      count: totalSubagentCount,
      runningCount: runningSubagentCount,
    });
    const emittedExtraIds = new Set<string>();
    const emitExtraDescendants = (
      parentThreadId: string | null,
      parentSubagentId: string | null,
      parentDepth: number,
    ) => {
      if (parentDepth >= 8) return;
      for (const entry of extraHttpSubagents) {
        if (emittedExtraIds.has(entry.subagentId)) continue;
        const matchesThread = parentThreadId !== null && entry.parentThreadId === parentThreadId;
        const matchesSubagent =
          parentSubagentId !== null && entry.parentSubagentId === parentSubagentId;
        if (!matchesThread && !matchesSubagent) continue;
        emittedExtraIds.add(entry.subagentId);
        const effectiveDepth = Math.max(parentDepth + 1, entry.depth);
        sheetItems.push({
          key: `subagent:${entry.subagentId}:${entry.childThreadId}`,
          kind: "subagent",
          entry: effectiveDepth === entry.depth ? entry : { ...entry, depth: effectiveDepth },
        });
        emitExtraDescendants(entry.childThreadId, entry.subagentId, effectiveDepth);
      }
    };
    for (const row of sharedSubagentRows) {
      const rowDepth =
        (row.subagentId !== null
          ? props.depthBySubagentId?.get(String(row.subagentId))
          : undefined) ??
        props.depthBySubagentId?.get(row.id) ??
        1;
      const rowIsBoost =
        isBoostSubagentEntry({ origin: row.origin, title: row.title }) ||
        (row.childThreadId !== null &&
          httpBoostByChildThreadId.get(String(row.childThreadId)) === true);
      sheetItems.push({
        key: `subagent-row:${row.id}`,
        kind: "subagent-row",
        row,
        depth: rowDepth,
        isBoost: rowIsBoost,
      });
      emitExtraDescendants(
        row.childThreadId !== null ? String(row.childThreadId) : null,
        row.subagentId !== null ? String(row.subagentId) : null,
        rowDepth,
      );
    }
    for (const entry of extraHttpSubagents) {
      if (emittedExtraIds.has(entry.subagentId)) continue;
      emittedExtraIds.add(entry.subagentId);
      sheetItems.push({
        key: `subagent:${entry.subagentId}:${entry.childThreadId}`,
        kind: "subagent",
        entry,
      });
    }
  }

  if (activeBoard) {
    sheetItems.push({
      key: `section-messages:${activeBoard.swarmId}`,
      kind: "section-messages",
      count: recentMessages.length,
    });
    if (recentMessages.length === 0) {
      sheetItems.push({ key: `empty-messages:${activeBoard.swarmId}`, kind: "empty-messages" });
    } else {
      for (const entry of recentMessages) {
        sheetItems.push({
          key: `msg:${activeBoard.swarmId}:${entry.seq}`,
          kind: "message",
          swarmId: activeBoard.swarmId,
          entry,
        });
      }
    }
  }

  if (completedBoards.length > 0) {
    sheetItems.push({
      key: "history-header",
      kind: "history-header",
      count: completedBoards.length,
      expanded: historyExpanded,
    });
    if (historyExpanded) {
      for (const board of completedBoards) {
        sheetItems.push({
          key: `history:${board.swarmId}`,
          kind: "history-board",
          board,
          selected: board.swarmId === activeBoard?.swarmId,
        });
      }
    }
  }

  const renderSheetItem = ({ item }: { readonly item: SwarmSheetListItem }) => {
    switch (item.kind) {
      case "goal":
        return item.board.goal ? (
          <View
            className="gap-1 rounded-2xl border border-border-subtle bg-card p-3.5"
            style={{ borderWidth: StyleSheet.hairlineWidth }}
          >
            <AppText textRole="micro" className="font-t3-semibold text-foreground-muted">
              {gt("Goal")}
            </AppText>
            <AppText textRole="body" className="font-t3-semibold text-sm text-foreground">
              {item.board.goal.title}
            </AppText>
            {item.board.goal.line.length > 0 ? (
              <AppText textRole="caption" className="leading-5 text-foreground-secondary">
                {item.board.goal.line}
              </AppText>
            ) : null}
          </View>
        ) : null;

      case "section-members":
        return (
          <View className="flex-row items-center justify-between gap-2 pt-1">
            <AppText textRole="caption" className="font-t3-semibold text-foreground-muted">
              {gt("Members ({count})", { count: item.count })}
            </AppText>
            {item.showToggle ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => setShowKilledMembers((prev) => !prev)}
                hitSlop={6}
              >
                <AppText textRole="micro" className="font-t3-medium text-foreground-muted">
                  {item.showKilled
                    ? gt("Hide finished")
                    : gt("Show finished ({count})", { count: item.killedCount })}
                </AppText>
              </Pressable>
            ) : null}
          </View>
        );

      case "member":
        return (
          <SwarmMemberCard
            member={item.member}
            runningGreen={runningGreen}
            runningGreenBg={runningGreenBg}
            themeVariables={themeVariables}
          />
        );

      case "section-subagents":
        return (
          <View className="flex-row items-center justify-between gap-2 pt-1">
            <AppText textRole="caption" className="font-t3-semibold text-foreground-muted">
              {gt("/boost & subagents ({count})", { count: item.count })}
            </AppText>
            {item.runningCount > 0 ? (
              <AppText textRole="micro" className="font-t3-medium text-foreground-muted">
                {gt("{count} running", { count: item.runningCount })}
              </AppText>
            ) : null}
          </View>
        );

      case "subagent-row": {
        const { row } = item;
        const canOpen =
          props.canOpenSubagentRow?.(row) ??
          (row.childThreadId !== null || row.remoteChild !== undefined);
        const handleOpenRow = () => {
          closeSheet();
          if (props.onOpenSubagentRow) {
            props.onOpenSubagentRow(row);
            return;
          }
          if (row.childThreadId !== null) {
            handleOpenSubagentThread(String(row.childThreadId));
          }
        };
        return (
          <ThreadSubagentRowCard
            row={row}
            appearance={props.appearance}
            variant="sheet"
            depth={item.depth}
            isBoost={item.isBoost}
            canOpen={canOpen}
            onOpen={canOpen ? handleOpenRow : undefined}
            onStop={props.onStopSubagentRow}
            isStopping={props.isSubagentRowStopping?.(row) ?? false}
          />
        );
      }

      case "subagent":
        return (
          <SwarmSubagentEntryCard
            entry={item.entry}
            providers={serverConfig?.providers}
            runningGreen={runningGreen}
            runningGreenBg={runningGreenBg}
            themeVariables={themeVariables}
            onOpenThread={handleOpenSubagentThread}
          />
        );

      case "section-messages":
        return (
          <AppText textRole="caption" className="pt-1 font-t3-semibold text-foreground-muted">
            {gt("Latest message board updates ({count})", { count: item.count })}
          </AppText>
        );

      case "empty-messages":
        return (
          <View className="rounded-xl border border-border-subtle bg-card px-3.5 py-4">
            <AppText textRole="caption" className="text-foreground-muted">
              {gt("No messages yet")}
            </AppText>
          </View>
        );

      case "message": {
        const messageKey = `${item.swarmId}:${item.entry.seq}`;
        return (
          <SwarmMessageCard
            swarmId={item.swarmId}
            entry={item.entry}
            isExpanded={expandedMessageKeys[messageKey] === true}
            isCopied={copiedMessageKey === messageKey}
            onCopy={(key, text) => void handleCopyMessage(key, text)}
            onToggleExpanded={handleToggleMessageExpanded}
          />
        );
      }

      case "history-header":
        return (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: item.expanded }}
            onPress={() => {
              void Haptics.selectionAsync();
              setHistoryExpanded((prev) => !prev);
            }}
            className="mt-1 flex-row items-center justify-between gap-2 rounded-2xl border border-border-subtle bg-card px-3.5 py-2.5 active:opacity-75"
            style={{ borderWidth: StyleSheet.hairlineWidth }}
          >
            <View className="flex-row items-center gap-1.5">
              <SymbolView
                name={item.expanded ? "chevron.down" : "chevron.right"}
                size={12}
                tintColorClassName="accent-icon-muted"
              />
              <AppText textRole="caption" className="font-t3-semibold text-foreground-muted">
                {gt("Past collaborations ({count})", { count: item.count })}
              </AppText>
            </View>
            <AppText textRole="micro" className="text-foreground-secondary">
              {item.expanded ? gt("Collapse") : gt("Expand")}
            </AppText>
          </Pressable>
        );

      case "history-board":
        return (
          <SwarmHistoryBoardRow
            board={item.board}
            selected={item.selected}
            mutedDotColor={mutedDotColor}
            selectedBgColor={themeVariables["--color-subtle-strong"]}
            onSelect={(swarmId) => {
              setSelectedSwarmId(swarmId);
              setShowKilledMembers(false);
            }}
          />
        );
    }
  };

  const sheetHeader = (
    <ThreadSwarmSheetHeader
      activeBoard={activeBoard}
      activeBoardIsLive={activeBoardIsLive}
      liveBoard={liveBoard}
      activeBoards={activeBoards}
      totalSubagentCount={totalSubagentCount}
      runningSubagentCount={runningSubagentCount}
      dotColor={dotColor}
      pillBg={pillBg}
      borderSubtleColor={themeVariables["--color-border-subtle"]}
      onSelectBoard={(swarmId) => {
        setSelectedSwarmId(swarmId);
        setShowKilledMembers(false);
      }}
      onRefresh={handleManualRefresh}
    />
  );

  return (
    <>
      {props.renderTrigger(() => {
        void Haptics.selectionAsync();
        setSheetOpen(true);
      })}
      {sheetOpen ? (
        <Sheet
          title={
            activeBoard?.title ||
            (hasBoostSubagents
              ? gt("Boost collaboration monitor")
              : gt("Swarm collaboration board"))
          }
          onClose={closeSheet}
        >
          {/* oxlint-disable-next-line t3code/require-registered-list-scroll -- rendered inside Sheet, not a header-owning screen */}
          <LegendList
            data={sheetItems}
            keyExtractor={(item) => item.key}
            renderItem={renderSheetItem}
            ListEmptyComponent={
              <AppText className="px-4 py-6 text-center text-foreground-muted">
                {gt("No collaboration activity yet")}
              </AppText>
            }
            extraData={{
              expandedMessageKeys,
              copiedMessageKey,
              showKilledMembers,
              historyExpanded,
              isDark,
              subagentRows: sharedSubagentRows,
            }}
            ListHeaderComponent={sheetHeader}
            contentInsetAdjustmentBehavior="automatic"
            contentContainerStyle={{
              paddingHorizontal: 16,
              paddingTop: 12,
              paddingBottom: 32,
              gap: 8,
            }}
            estimatedItemSize={76}
            drawDistance={320}
          />
        </Sheet>
      ) : null}
    </>
  );
}
