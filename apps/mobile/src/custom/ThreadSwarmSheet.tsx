/* oxlint-disable t3code/no-untranslated-copy -- custom mobile in-thread Swarm sheet intentionally renders concise Chinese UI copy */
import { ThreadId, type EnvironmentId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";

import { SymbolView } from "../components/ui/AppSymbol";
import { AppText } from "../components/ui/AppText";
import { Sheet } from "../components/ui/Sheet";
import { useAppActive } from "../lib/appState";
import type { MobileThemeAppearance } from "../lib/mobileTheme";
import { useThreadShell } from "../state/entities";
import { usePreparedConnection } from "../state/session";
import {
  resolveCustomServerConnectionFromPrepared,
  type CustomServerConnection,
} from "./customHttp";
import {
  fetchMobileSwarmBoards,
  formatSwarmMemberPhaseLabel,
  isMobileSwarmBoardActive,
  selectRelevantSwarmBoard,
  type FetchMobileSwarmBoardsResult,
  type MobileSwarmBoardSummary,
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

export interface ThreadSwarmPillProps {
  readonly environmentId: EnvironmentId;
  readonly threadId: string;
  readonly appearance: MobileThemeAppearance;
  readonly enabled: boolean;
  readonly active?: boolean | undefined;
}

export function ThreadSwarmPill(props: ThreadSwarmPillProps) {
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
  const appActive = useAppActive();
  const [payload, setPayload] = useState<{
    readonly connectionKey: string;
    readonly boards: ReadonlyArray<MobileSwarmBoardSummary>;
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
    appActive,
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
        onBoards: setPayload,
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

  const boards =
    payload !== null && connectionKey !== null && payload.connectionKey === connectionKey
      ? payload.boards
      : [];
  const activeBoards = boards.filter(isMobileSwarmBoardActive);
  const completedBoards = boards.filter((board) => !isMobileSwarmBoardActive(board));
  const relevantBoard = selectRelevantSwarmBoard(activeBoards, props.threadId);
  if (!relevantBoard && !sheetOpen) {
    return null;
  }

  const activeBoard =
    (selectedSwarmId !== null ? boards.find((board) => board.swarmId === selectedSwarmId) : null) ??
    relevantBoard ??
    activeBoards[0] ??
    completedBoards[0] ??
    null;
  const activeBoardIsLive = activeBoard !== null && isMobileSwarmBoardActive(activeBoard);
  const runningCount = relevantBoard?.counts.runningMembers ?? 0;
  const isDark = props.appearance === "dark";
  const pillBg =
    runningCount > 0
      ? isDark
        ? "rgba(50, 213, 131, 0.14)"
        : "rgba(18, 148, 91, 0.085)"
      : isDark
        ? "#191C22"
        : "rgba(0, 113, 227, 0.09)";
  const pillBorder =
    runningCount > 0
      ? isDark
        ? "rgba(50, 213, 131, 0.28)"
        : "rgba(18, 148, 91, 0.22)"
      : isDark
        ? "rgba(255, 255, 255, 0.08)"
        : "rgba(0, 113, 227, 0.22)";
  const dotColor =
    runningCount > 0 ? (isDark ? "#32D583" : "#12945B") : isDark ? "#3B9EFF" : "#0071E3";
  const labelColor =
    runningCount > 0 ? (isDark ? "#F3F5F8" : "#12945B") : isDark ? "#F3F5F8" : "#0071E3";
  const mutedDotColor = isDark ? "#6E7685" : "#838B99";

  const recentMessages = activeBoard ? [...activeBoard.messages].reverse().slice(0, 15) : [];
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

  return (
    <>
      {relevantBoard ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            runningCount > 0 ? `打开 Swarm 看板，${runningCount} 位成员运行中` : "打开 Swarm 看板"
          }
          onPress={() => {
            void Haptics.selectionAsync();
            setSheetOpen(true);
          }}
          hitSlop={4}
          className="h-[30px] shrink-0 flex-row items-center gap-1.5 rounded-full px-3 active:opacity-75"
          style={{
            backgroundColor: pillBg,
            borderColor: pillBorder,
            borderWidth: StyleSheet.hairlineWidth,
          }}
        >
          <View
            style={{
              width: 6,
              height: 6,
              borderRadius: 999,
              backgroundColor: dotColor,
            }}
          />
          <AppText
            textRole="micro"
            className="font-t3-semibold tabular-nums"
            style={{ color: labelColor }}
          >
            {runningCount > 0 ? `Swarm · ${runningCount}` : "Swarm"}
          </AppText>
        </Pressable>
      ) : null}

      {sheetOpen ? (
        <Sheet
          title={activeBoard?.title || "Swarm 协作看板"}
          onClose={() => {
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
          }}
        >
          <ScrollView
            contentInsetAdjustmentBehavior="automatic"
            contentContainerStyle={{
              paddingHorizontal: 16,
              paddingTop: 12,
              paddingBottom: 32,
              gap: 12,
            }}
          >
            <View className="flex-row items-center justify-between gap-2">
              <AppText textRole="caption" className="min-w-0 flex-1 text-foreground-muted">
                {activeBoard === null
                  ? "当前没有运行中的协作团队"
                  : activeBoardIsLive
                    ? `${activeBoard.counts.runningMembers} 运行中 · ${activeBoard.counts.activeMembers} 活跃 · 共 ${activeBoard.counts.messageCount} 条消息`
                    : `已完成 · ${activeBoard.counts.totalMembers} 位成员 · 共 ${activeBoard.counts.messageCount} 条消息`}
              </AppText>
              <View className="flex-row items-center gap-1.5">
                {!activeBoardIsLive && relevantBoard ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="回到活跃协作"
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setSelectedSwarmId(relevantBoard.swarmId);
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
                  onPress={() => {
                    void Haptics.selectionAsync();
                    void pollerRef.current?.refresh();
                  }}
                  hitSlop={6}
                  className="flex-row items-center gap-1 rounded-full border border-border-subtle bg-card px-2.5 py-1 active:opacity-70"
                >
                  <SymbolView
                    name="arrow.clockwise"
                    size={12}
                    tintColorClassName="accent-icon-muted"
                  />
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

            {activeBoard ? (
              <>
                {activeBoard.goal ? (
                  <View
                    className="gap-1 rounded-2xl border border-border-subtle bg-card p-3.5"
                    style={{ borderWidth: StyleSheet.hairlineWidth }}
                  >
                    <AppText textRole="micro" className="font-t3-semibold text-foreground-muted">
                      协作目标
                    </AppText>
                    <AppText textRole="body" className="font-t3-semibold text-sm text-foreground">
                      {activeBoard.goal.title}
                    </AppText>
                    {activeBoard.goal.line.length > 0 ? (
                      <AppText textRole="caption" className="leading-5 text-foreground-secondary">
                        {activeBoard.goal.line}
                      </AppText>
                    ) : null}
                  </View>
                ) : null}

                <View className="gap-2">
                  <View className="flex-row items-center justify-between gap-2">
                    <AppText textRole="caption" className="font-t3-semibold text-foreground-muted">
                      成员状态（{visibleMembers.length}）
                    </AppText>
                    {activeBoardIsLive && killedMembersCount > 0 && activeMembersList.length > 0 ? (
                      <Pressable
                        accessibilityRole="button"
                        onPress={() => setShowKilledMembers((prev) => !prev)}
                        hitSlop={6}
                      >
                        <AppText textRole="micro" className="font-t3-medium text-foreground-muted">
                          {showKilledMembers ? "收起已结束" : `显示已结束 (${killedMembersCount})`}
                        </AppText>
                      </Pressable>
                    ) : null}
                  </View>
                  <View className="gap-1.5">
                    {visibleMembers.map((member) => {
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
                          key={member.name}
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
                              <AppText
                                textRole="micro"
                                numberOfLines={1}
                                className="text-foreground-secondary"
                              >
                                {member.model}
                              </AppText>
                            ) : null}
                          </View>
                          <View
                            className="rounded-full px-2 py-0.5"
                            style={{ backgroundColor: badgeBg }}
                          >
                            <AppText
                              textRole="micro"
                              className="font-t3-medium"
                              style={{ color: badgeColor }}
                            >
                              {status.label}
                            </AppText>
                          </View>
                        </View>
                      );
                    })}
                  </View>
                </View>

                <View className="gap-2">
                  <AppText textRole="caption" className="font-t3-semibold text-foreground-muted">
                    最新消息板动态
                  </AppText>
                  {recentMessages.length === 0 ? (
                    <View className="rounded-xl border border-border-subtle bg-card px-3.5 py-4">
                      <AppText textRole="caption" className="text-foreground-muted">
                        暂无消息动态
                      </AppText>
                    </View>
                  ) : (
                    <View className="gap-2">
                      {recentMessages.map((entry) => {
                        const messageKey = `${activeBoard.swarmId}:${entry.seq}`;
                        const isLong = isLongSwarmMessage(entry.text);
                        const isExpanded = expandedMessageKeys[messageKey] === true;
                        const isCopied = copiedMessageKey === messageKey;
                        const collapsedLines = isExpanded
                          ? undefined
                          : SWARM_MESSAGE_COLLAPSED_LINES;
                        const toggleHintLabel = isExpanded ? "收起" : "展开全文";
                        const toggleIconName = isExpanded ? "chevron.up" : "chevron.down";
                        const copyIconName = isCopied ? "checkmark" : "doc.on.doc";
                        const copyIconTint = isCopied ? "accent-primary" : "accent-icon-muted";
                        const copyTextClass = isCopied
                          ? "font-t3-medium text-primary-text"
                          : "font-t3-medium text-foreground-muted";
                        return (
                          <View
                            key={messageKey}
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
                                  <AppText
                                    textRole="micro"
                                    className="tabular-nums text-foreground-secondary"
                                  >
                                    {entry.time}
                                  </AppText>
                                ) : null}
                                <Pressable
                                  accessibilityRole="button"
                                  accessibilityLabel={
                                    isCopied ? "已复制消息内容" : `复制 #${entry.seq} 消息`
                                  }
                                  onPress={() => void handleCopyMessage(messageKey, entry.text)}
                                  hitSlop={6}
                                  className="flex-row items-center gap-1 rounded-full bg-subtle px-2 py-0.5 active:opacity-70"
                                >
                                  <SymbolView
                                    name={copyIconName}
                                    size={11}
                                    tintColorClassName={copyIconTint}
                                  />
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
                                  <AppText
                                    textRole="micro"
                                    className="font-t3-medium text-primary-text"
                                  >
                                    {toggleHintLabel}
                                  </AppText>
                                  <SymbolView
                                    name={toggleIconName}
                                    size={10}
                                    tintColorClassName="accent-primary"
                                  />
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
                      })}
                    </View>
                  )}
                </View>
              </>
            ) : null}

            {completedBoards.length > 0 ? (
              <View
                className="overflow-hidden rounded-2xl border border-border-subtle bg-card"
                style={{ borderWidth: StyleSheet.hairlineWidth }}
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded: historyExpanded }}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setHistoryExpanded((prev) => !prev);
                  }}
                  className="flex-row items-center justify-between gap-2 px-3.5 py-2.5 active:opacity-75"
                >
                  <View className="flex-row items-center gap-1.5">
                    <SymbolView
                      name={historyExpanded ? "chevron.down" : "chevron.right"}
                      size={12}
                      tintColorClassName="accent-icon-muted"
                    />
                    <AppText textRole="caption" className="font-t3-semibold text-foreground-muted">
                      历史协作（{completedBoards.length}）
                    </AppText>
                  </View>
                  <AppText textRole="micro" className="text-foreground-secondary">
                    {historyExpanded ? "收起" : "展开查看"}
                  </AppText>
                </Pressable>

                {historyExpanded ? (
                  <View
                    className="border-t border-border-subtle px-2 py-1.5"
                    style={{ borderTopWidth: StyleSheet.hairlineWidth }}
                  >
                    {completedBoards.map((board) => {
                      const selected = board.swarmId === activeBoard?.swarmId;
                      return (
                        <Pressable
                          key={board.swarmId}
                          accessibilityRole="button"
                          onPress={() => {
                            void Haptics.selectionAsync();
                            setSelectedSwarmId(board.swarmId);
                            setShowKilledMembers(false);
                          }}
                          className="flex-row items-center justify-between gap-2 rounded-xl px-2.5 py-2 active:opacity-75"
                          style={
                            selected
                              ? {
                                  backgroundColor: isDark
                                    ? "rgba(148, 163, 184, 0.14)"
                                    : "rgba(100, 116, 139, 0.1)",
                                }
                              : undefined
                          }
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
                              {board.title}
                            </AppText>
                          </View>
                          <AppText
                            textRole="micro"
                            className="shrink-0 tabular-nums text-foreground-secondary"
                          >
                            {board.counts.totalMembers} 人 · {board.counts.messageCount} 消息
                          </AppText>
                        </Pressable>
                      );
                    })}
                  </View>
                ) : null}
              </View>
            ) : null}
          </ScrollView>
        </Sheet>
      ) : null}
    </>
  );
}
