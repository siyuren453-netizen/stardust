import { useGT } from "gt-react-native";
/* oxlint-disable t3code/no-untranslated-copy -- custom mobile in-thread Swarm sheet intentionally renders concise Chinese UI copy */
import { LegendList } from "@legendapp/list/react-native";
import type { ThreadSubagentRowModel } from "@t3tools/client-runtime/state/thread-subagent-rows";
import { ThreadId, type EnvironmentId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";

import { SymbolView } from "../components/ui/AppSymbol";
import { AppText } from "../components/ui/AppText";
import { Sheet } from "../components/ui/Sheet";
import { useSelectWorkspaceDetail } from "../features/layout/workspace/useSelectWorkspaceDetail";
import { ThreadSubagentRowCard } from "../features/threads/ThreadSubagentsBar";
import type { MobileThemeAppearance } from "../lib/mobileTheme";
import { useTabScreenActive } from "../lib/useTabScreenActive";
import { useThreadShell } from "../state/entities";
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
  formatMobileSubagentOriginLabel,
  formatMobileSubagentStatusLabel,
  formatSwarmMemberPhaseLabel,
  isBoostSubagentOrigin,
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

export const SWARM_OPEN_POLL_MS = 4_000;
const SWARM_MESSAGE_COLLAPSED_LINES = 4;
const SWARM_LONG_MESSAGE_CHAR_THRESHOLD = 96;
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
          }
        },
        () => {
          if (activeController === controller) {
            activeController = null;
          }
        },
      );
  };

  const stop = () => {
    running = false;
    currentTarget = null;
    clearTimer();
    abortInFlight();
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

function isLongSwarmMessage(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length > SWARM_LONG_MESSAGE_CHAR_THRESHOLD) return true;
  let lineBreaks = 0;
  for (let i = 0; i < trimmed.length; i += 1) {
    if (trimmed.charCodeAt(i) === 10) {
      lineBreaks += 1;
      if (lineBreaks >= SWARM_MESSAGE_COLLAPSED_LINES) return true;
    }
  }
  return false;
}

export interface ThreadSwarmPillSummary {
  readonly visible: boolean;
  readonly live: boolean;
  readonly label: string;
  readonly accessibilityLabel: string;
  readonly runningCount: number;
}

export function resolveThreadSwarmPillSummary(input: {
  readonly relevantBoard: MobileSwarmBoardSummary | null;
  readonly threadSubagents: ReadonlyArray<MobileSubagentStatusEntry>;
  readonly subagentRows?: ReadonlyArray<Pick<ThreadSubagentRowModel, "isActive" | "origin">>;
}): ThreadSwarmPillSummary {
  const { relevantBoard, threadSubagents, subagentRows = [] } = input;
  const boardIsLive = relevantBoard !== null && isMobileSwarmBoardActive(relevantBoard);
  const runningSubagents =
    subagentRows.filter((row) => row.isActive).length +
    threadSubagents.filter(isMobileSubagentRunning).length;
  const totalSubagents = subagentRows.length + threadSubagents.length;
  const hasBoost = threadSubagents.some((entry) => isBoostSubagentOrigin(entry.origin));

  if (boardIsLive && relevantBoard) {
    const runningCount = relevantBoard.counts.runningMembers + runningSubagents;
    return {
      visible: true,
      live: true,
      label: runningCount > 0 ? `Swarm · ${runningCount}` : "Swarm",
      accessibilityLabel:
        runningCount > 0 ? `打开 Swarm 看板，${runningCount} 位成员运行中` : "打开 Swarm 看板",
      runningCount,
    };
  }
  if (runningSubagents > 0) {
    const prefix = hasBoost ? "Boost" : "协作";
    return {
      visible: true,
      live: true,
      label: `${prefix} · ${runningSubagents}`,
      accessibilityLabel: `打开${prefix}监控，${runningSubagents} 个子任务运行中`,
      runningCount: runningSubagents,
    };
  }
  if (relevantBoard) {
    return {
      visible: true,
      live: false,
      label: "Swarm · 已完成",
      accessibilityLabel: "查看已完成的 Swarm 协作记录（只读）",
      runningCount: 0,
    };
  }
  if (totalSubagents > 0) {
    const prefix = hasBoost ? "Boost" : "协作";
    return {
      visible: true,
      live: false,
      label: `${prefix} · ${totalSubagents}`,
      accessibilityLabel: `查看${prefix}子任务记录（共 ${totalSubagents} 项）`,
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
  | { readonly key: string; readonly kind: "subagent-row"; readonly row: ThreadSubagentRowModel }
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
  readonly canOpenSubagentRow?: ((row: ThreadSubagentRowModel) => boolean) | undefined;
  readonly onOpenSubagentRow?: ((row: ThreadSubagentRowModel) => void) | undefined;
  readonly onStopSubagentRow?: ((row: ThreadSubagentRowModel) => void) | undefined;
  readonly isSubagentRowStopping?: ((row: ThreadSubagentRowModel) => boolean) | undefined;
  readonly renderTrigger: (onOpen: () => void) => React.ReactNode;
}

export function ThreadSwarmPill(props: ThreadSwarmPillProps) {
  const gt = useGT();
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

    const fetchAuxiliary = (includeCompletedReview: boolean) => {
      if (inFlight || controller.signal.aborted) return;
      inFlight = true;
      const subagentPromise = fetchMobileSubagentStatuses({
        connection,
        limit: 120,
        signal: controller.signal,
      }).then((result) => {
        if (!controller.signal.aborted && result.ok) {
          setSubagentPayload({ connectionKey, subagents: result.subagents });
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
            if (controller.signal.aborted || !result.ok) return;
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
    const timer = setInterval(() => {
      fetchAuxiliary(false);
    }, SWARM_OPEN_POLL_MS);
    return () => {
      clearInterval(timer);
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

  const threadSubagents = useMemo(() => {
    if (
      !subagentPayload ||
      connectionKey === null ||
      subagentPayload.connectionKey !== connectionKey
    ) {
      return [];
    }
    return filterSubagentsForThread(subagentPayload.subagents, props.threadId);
  }, [connectionKey, props.threadId, subagentPayload]);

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
  const extraHttpSubagents = threadSubagents.filter(
    (entry) =>
      !sharedChildThreadIds.has(entry.childThreadId) && !sharedSubagentIds.has(entry.subagentId),
  );
  const totalSubagentCount = sharedSubagentRows.length + extraHttpSubagents.length;
  const runningSubagentCount =
    sharedSubagentRows.filter((row) => row.isActive).length +
    extraHttpSubagents.filter(isMobileSubagentRunning).length;

  const activeBoards = boards.filter(isMobileSwarmBoardActive);
  const completedBoards = boards.filter((board) => !isMobileSwarmBoardActive(board));
  const liveBoard = selectRelevantSwarmBoard(activeBoards, props.threadId);
  const relevantBoard = selectRelevantSwarmBoardForReview(boards, props.threadId);
  const pillSummary = resolveThreadSwarmPillSummary({
    relevantBoard,
    threadSubagents: extraHttpSubagents,
    subagentRows: sharedSubagentRows,
  });

  const activeBoard =
    (selectedSwarmId !== null ? boards.find((board) => board.swarmId === selectedSwarmId) : null) ??
    relevantBoard ??
    activeBoards[0] ??
    completedBoards[0] ??
    null;
  const activeBoardIsLive = activeBoard !== null && isMobileSwarmBoardActive(activeBoard);
  const runningCount = pillSummary.runningCount;
  const isDark = props.appearance === "dark";
  const pillBg =
    runningCount > 0
      ? isDark
        ? "rgba(50, 213, 131, 0.14)"
        : "rgba(18, 148, 91, 0.085)"
      : !pillSummary.live
        ? isDark
          ? "rgba(148, 163, 184, 0.14)"
          : "rgba(100, 116, 139, 0.1)"
        : isDark
          ? "#191C22"
          : "rgba(0, 113, 227, 0.09)";
  const dotColor =
    runningCount > 0
      ? isDark
        ? "#32D583"
        : "#12945B"
      : !pillSummary.live
        ? isDark
          ? "#94A3B8"
          : "#64748B"
        : isDark
          ? "#3B9EFF"
          : "#0071E3";
  const mutedDotColor = isDark ? "#6E7685" : "#838B99";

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
      void fetchMobileSubagentStatuses({ connection, limit: 120 }).then((result) => {
        if (result.ok) {
          setSubagentPayload({ connectionKey, subagents: result.subagents });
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
    for (const row of sharedSubagentRows) {
      sheetItems.push({
        key: `subagent-row:${row.id}`,
        kind: "subagent-row",
        row,
      });
    }
    for (const entry of extraHttpSubagents) {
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
              协作目标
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
              成员状态（{item.count}）
            </AppText>
            {item.showToggle ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => setShowKilledMembers((prev) => !prev)}
                hitSlop={6}
              >
                <AppText textRole="micro" className="font-t3-medium text-foreground-muted">
                  {item.showKilled ? "收起已结束" : `显示已结束 (${item.killedCount})`}
                </AppText>
              </Pressable>
            ) : null}
          </View>
        );

      case "member": {
        const { member } = item;
        const status = formatSwarmMemberPhaseLabel(member);
        const badgeColor =
          status.tone === "running"
            ? isDark
              ? "#4ADE80"
              : "#16A34A"
            : status.tone === "waiting"
              ? isDark
                ? "#60A5FA"
                : "#2563EB"
              : isDark
                ? "#94A3B8"
                : "#64748B";
        const badgeBg =
          status.tone === "running"
            ? isDark
              ? "rgba(74, 222, 128, 0.16)"
              : "rgba(22, 163, 74, 0.12)"
            : status.tone === "waiting"
              ? isDark
                ? "rgba(96, 165, 250, 0.15)"
                : "rgba(37, 99, 235, 0.1)"
              : isDark
                ? "rgba(148, 163, 184, 0.14)"
                : "rgba(100, 116, 139, 0.1)";
        return (
          <View
            className="flex-row items-center justify-between gap-2 rounded-xl border border-border-subtle bg-card px-3 py-2"
            style={{ borderWidth: StyleSheet.hairlineWidth }}
          >
            <View className="min-w-0 flex-1 gap-0.5">
              <View className="flex-row items-center gap-1.5">
                <View
                  style={{
                    width: 7,
                    height: 7,
                    borderRadius: 999,
                    backgroundColor: badgeColor,
                  }}
                />
                <AppText
                  textRole="body"
                  numberOfLines={1}
                  className="font-t3-semibold text-sm text-foreground"
                >
                  @{member.name}
                </AppText>
              </View>
              {member.model ? (
                <AppText textRole="micro" numberOfLines={1} className="text-foreground-secondary">
                  {member.model}
                </AppText>
              ) : null}
            </View>
            <View className="rounded-full px-2 py-0.5" style={{ backgroundColor: badgeBg }}>
              <AppText textRole="micro" className="font-t3-medium" style={{ color: badgeColor }}>
                {status.label}
              </AppText>
            </View>
          </View>
        );
      }

      case "section-subagents":
        return (
          <View className="flex-row items-center justify-between gap-2 pt-1">
            <AppText textRole="caption" className="font-t3-semibold text-foreground-muted">
              /boost 与子代理（{item.count}）
            </AppText>
            {item.runningCount > 0 ? (
              <AppText textRole="micro" className="font-t3-medium text-foreground-muted">
                {item.runningCount} 运行中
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
            canOpen={canOpen}
            onOpen={canOpen ? handleOpenRow : undefined}
            onStop={props.onStopSubagentRow}
            isStopping={props.isSubagentRowStopping?.(row) ?? false}
          />
        );
      }

      case "subagent": {
        const { entry } = item;
        const statusInfo = formatMobileSubagentStatusLabel(entry.status);
        const originLabel = formatMobileSubagentOriginLabel(entry.origin);
        const indentLeft = Math.min(2, Math.max(0, entry.depth - 1)) * 14;
        const statusColor =
          statusInfo.tone === "running"
            ? isDark
              ? "#4ADE80"
              : "#16A34A"
            : statusInfo.tone === "waiting"
              ? isDark
                ? "#FBBF24"
                : "#D97706"
              : statusInfo.tone === "error"
                ? isDark
                  ? "#F97066"
                  : "#D9383A"
                : isDark
                  ? "#94A3B8"
                  : "#64748B";
        const statusBg =
          statusInfo.tone === "running"
            ? isDark
              ? "rgba(74, 222, 128, 0.16)"
              : "rgba(22, 163, 74, 0.12)"
            : statusInfo.tone === "waiting"
              ? isDark
                ? "rgba(251, 191, 36, 0.16)"
                : "rgba(217, 119, 6, 0.12)"
              : statusInfo.tone === "error"
                ? isDark
                  ? "rgba(249, 112, 102, 0.16)"
                  : "rgba(217, 56, 58, 0.1)"
                : isDark
                  ? "rgba(148, 163, 184, 0.14)"
                  : "rgba(100, 116, 139, 0.1)";
        const title = entry.title || entry.role || entry.subagentId;
        return (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`打开子代理对话 ${title}`}
            onPress={() => handleOpenSubagentThread(entry.childThreadId)}
            className="flex-row items-center justify-between gap-2 rounded-xl border border-border-subtle bg-card px-3 py-2.5 active:opacity-75"
            style={{ borderWidth: StyleSheet.hairlineWidth, marginLeft: indentLeft }}
          >
            <View className="min-w-0 flex-1 gap-0.5">
              <View className="flex-row items-center gap-1.5">
                <View
                  style={{
                    width: 7,
                    height: 7,
                    borderRadius: 999,
                    backgroundColor: statusColor,
                  }}
                />
                <AppText
                  textRole="body"
                  numberOfLines={1}
                  className="min-w-0 flex-1 font-t3-semibold text-sm text-foreground"
                >
                  {title}
                </AppText>
              </View>
              <AppText textRole="micro" numberOfLines={1} className="text-foreground-secondary">
                {[
                  entry.depth >= 2 ? `L${entry.depth}` : "",
                  originLabel,
                  entry.role && entry.role !== title ? entry.role : "",
                  entry.providerInstanceId ?? "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </AppText>
            </View>
            <View className="shrink-0 flex-row items-center gap-1.5">
              <View className="rounded-full px-2 py-0.5" style={{ backgroundColor: statusBg }}>
                <AppText textRole="micro" className="font-t3-medium" style={{ color: statusColor }}>
                  {statusInfo.label}
                </AppText>
              </View>
              <SymbolView
                name="chevron.right"
                size={11}
                tintColorClassName="accent-icon-muted"
                type="monochrome"
              />
            </View>
          </Pressable>
        );
      }

      case "section-messages":
        return (
          <AppText textRole="caption" className="pt-1 font-t3-semibold text-foreground-muted">
            最新消息板动态（{item.count}）
          </AppText>
        );

      case "empty-messages":
        return (
          <View className="rounded-xl border border-border-subtle bg-card px-3.5 py-4">
            <AppText textRole="caption" className="text-foreground-muted">
              暂无消息动态
            </AppText>
          </View>
        );

      case "message": {
        const { entry } = item;
        const messageKey = `${item.swarmId}:${entry.seq}`;
        const isLong = isLongSwarmMessage(entry.text);
        const isExpanded = expandedMessageKeys[messageKey] === true;
        const isCopied = copiedMessageKey === messageKey;
        const collapsedLines = isExpanded ? undefined : SWARM_MESSAGE_COLLAPSED_LINES;
        const toggleHintLabel = isExpanded ? "收起" : "展开全文";
        const toggleIconName = isExpanded ? "chevron.up" : "chevron.down";
        const copyIconName = isCopied ? "checkmark" : "doc.on.doc";
        const copyIconTint = isCopied ? "accent-primary" : "accent-icon-muted";
        const copyTextClass = isCopied
          ? "font-t3-medium text-primary-text"
          : "font-t3-medium text-foreground-muted";
        return (
          <View
            className="gap-1.5 rounded-xl border border-border-subtle bg-card px-3 py-2.5"
            style={{ borderWidth: StyleSheet.hairlineWidth }}
          >
            <View className="flex-row items-center justify-between gap-2">
              <AppText
                textRole="micro"
                numberOfLines={1}
                className="min-w-0 flex-1 font-t3-semibold text-foreground"
              >
                #{entry.seq} @{entry.agent}
              </AppText>
              <View className="shrink-0 flex-row items-center gap-2">
                {entry.time.length > 0 ? (
                  <AppText textRole="micro" className="tabular-nums text-foreground-secondary">
                    {entry.time}
                  </AppText>
                ) : null}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={isCopied ? "已复制消息内容" : `复制 #${entry.seq} 消息`}
                  onPress={() => void handleCopyMessage(messageKey, entry.text)}
                  hitSlop={6}
                  className="flex-row items-center gap-1 rounded-full bg-subtle px-2 py-0.5 active:opacity-70"
                >
                  <SymbolView name={copyIconName} size={11} tintColorClassName={copyIconTint} />
                  <AppText textRole="micro" className={copyTextClass}>
                    {isCopied ? "已复制" : "复制"}
                  </AppText>
                </Pressable>
              </View>
            </View>
            {isLong ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={isExpanded ? "收起消息正文" : "展开消息全文"}
                accessibilityState={{ expanded: isExpanded }}
                onPress={() => handleToggleMessageExpanded(messageKey)}
                className="gap-1 active:opacity-80"
              >
                <AppText
                  textRole="caption"
                  selectable={isExpanded}
                  numberOfLines={collapsedLines}
                  className="leading-5 text-foreground-secondary"
                >
                  {entry.text}
                </AppText>
                <View className="flex-row items-center gap-0.5 self-start pt-0.5">
                  <AppText textRole="micro" className="font-t3-medium text-primary-text">
                    {toggleHintLabel}
                  </AppText>
                  <SymbolView name={toggleIconName} size={10} tintColorClassName="accent-primary" />
                </View>
              </Pressable>
            ) : (
              <AppText
                textRole="caption"
                selectable
                className="leading-5 text-foreground-secondary"
              >
                {entry.text}
              </AppText>
            )}
          </View>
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
                历史协作（{item.count}）
              </AppText>
            </View>
            <AppText textRole="micro" className="text-foreground-secondary">
              {item.expanded ? "收起" : "展开查看"}
            </AppText>
          </Pressable>
        );

      case "history-board":
        return (
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              void Haptics.selectionAsync();
              setSelectedSwarmId(item.board.swarmId);
              setShowKilledMembers(false);
            }}
            className="flex-row items-center justify-between gap-2 rounded-xl border border-border-subtle bg-card px-3 py-2 active:opacity-75"
            style={{
              borderWidth: StyleSheet.hairlineWidth,
              ...(item.selected
                ? {
                    backgroundColor: isDark
                      ? "rgba(148, 163, 184, 0.14)"
                      : "rgba(100, 116, 139, 0.1)",
                  }
                : null),
            }}
          >
            <View className="min-w-0 flex-1 flex-row items-center gap-2">
              <View
                style={{
                  width: 6,
                  height: 6,
                  borderRadius: 999,
                  backgroundColor: mutedDotColor,
                }}
              />
              <AppText
                textRole="caption"
                numberOfLines={1}
                className="min-w-0 flex-1 font-t3-medium text-foreground"
              >
                {item.board.title}
              </AppText>
            </View>
            <AppText textRole="micro" className="shrink-0 tabular-nums text-foreground-secondary">
              {item.board.counts.totalMembers} 人 · {item.board.counts.messageCount} 消息
            </AppText>
          </Pressable>
        );
    }
  };

  const sheetHeader = (
    <View className="gap-3 pb-2">
      <View className="flex-row items-center justify-between gap-2">
        <AppText textRole="caption" className="min-w-0 flex-1 text-foreground-muted">
          {activeBoard === null
            ? totalSubagentCount > 0
              ? `共 ${totalSubagentCount} 个子任务 · ${runningSubagentCount} 运行中`
              : "当前没有运行中的协作团队"
            : activeBoardIsLive
              ? `${activeBoard.counts.runningMembers} 运行中 · ${activeBoard.counts.activeMembers} 活跃 · 共 ${activeBoard.counts.messageCount} 条消息`
              : `只读复盘 · 已完成 · ${activeBoard.counts.totalMembers} 位成员 · 共 ${activeBoard.counts.messageCount} 条消息`}
        </AppText>
        <View className="flex-row items-center gap-1.5">
          {!activeBoardIsLive && liveBoard ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="回到活跃协作"
              onPress={() => {
                void Haptics.selectionAsync();
                setSelectedSwarmId(liveBoard.swarmId);
                setShowKilledMembers(false);
              }}
              hitSlop={6}
              className="rounded-full border border-border-subtle bg-card px-2.5 py-1 active:opacity-70"
            >
              <AppText textRole="micro" className="font-t3-medium text-foreground">
                回到活跃
              </AppText>
            </Pressable>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="刷新 Swarm 看板"
            onPress={handleManualRefresh}
            hitSlop={6}
            className="flex-row items-center gap-1 rounded-full border border-border-subtle bg-card px-2.5 py-1 active:opacity-70"
          >
            <SymbolView name="arrow.clockwise" size={12} tintColorClassName="accent-icon-muted" />
            <AppText textRole="micro" className="font-t3-medium text-foreground-muted">
              刷新
            </AppText>
          </Pressable>
        </View>
      </View>

      {activeBoards.length > 1 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 6 }}
        >
          {activeBoards.map((board) => {
            const selected = board.swarmId === activeBoard?.swarmId;
            return (
              <Pressable
                key={board.swarmId}
                accessibilityRole="button"
                onPress={() => {
                  setSelectedSwarmId(board.swarmId);
                  setShowKilledMembers(false);
                }}
                className="rounded-full border px-2.5 py-1 active:opacity-75"
                style={{
                  borderWidth: StyleSheet.hairlineWidth,
                  borderColor: selected ? dotColor : "rgba(148, 163, 184, 0.3)",
                  backgroundColor: selected ? pillBg : "transparent",
                }}
              >
                <AppText
                  textRole="micro"
                  numberOfLines={1}
                  className="font-t3-medium text-foreground"
                >
                  {board.title}
                </AppText>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}
    </View>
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
            (threadSubagents.some((entry) => isBoostSubagentOrigin(entry.origin))
              ? "Boost 协作监控"
              : "Swarm 协作看板")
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
