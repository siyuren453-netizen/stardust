import type { EnvironmentId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Haptics from "expo-haptics";
import { useEffect, useRef, useState } from "react";
import { AppState, Pressable, ScrollView, StyleSheet, View } from "react-native";

import { SymbolView } from "../components/ui/AppSymbol";
import { AppText } from "../components/ui/AppText";
import { Sheet } from "../components/ui/Sheet";
import type { MobileThemeAppearance } from "../lib/mobileTheme";
import { usePreparedConnection } from "../state/session";
import { resolveCustomServerConnectionFromPrepared } from "./customHttp";
import {
  fetchMobileSwarmBoards,
  formatSwarmMemberPhaseLabel,
  selectRelevantSwarmBoard,
  type MobileSwarmBoardSummary,
} from "./threadSwarm";

const SWARM_IDLE_POLL_MS = 10_000;
const SWARM_OPEN_POLL_MS = 4_000;

export interface ThreadSwarmPillProps {
  readonly environmentId: EnvironmentId;
  readonly threadId: string;
  readonly appearance: MobileThemeAppearance;
  readonly enabled: boolean;
}

export function ThreadSwarmPill(props: ThreadSwarmPillProps) {
  const preparedOption = usePreparedConnection(props.environmentId);
  const connection = resolveCustomServerConnectionFromPrepared(Option.getOrNull(preparedOption));
  const httpBaseUrl = connection?.httpBaseUrl ?? null;
  const bearerToken = connection?.bearerToken ?? null;
  const authorizationHeader = connection?.authorizationHeader ?? null;
  const [sheetOpen, setSheetOpen] = useState(false);
  const manualRefreshRef = useRef<(() => void) | null>(null);
  const [appActive, setAppActive] = useState(() => AppState.currentState === "active");
  const [payload, setPayload] = useState<{
    readonly connectionKey: string;
    readonly boards: ReadonlyArray<MobileSwarmBoardSummary>;
  } | null>(null);
  const [selectedSwarmId, setSelectedSwarmId] = useState<string | null>(null);

  const connectionKey =
    httpBaseUrl !== null ? `${httpBaseUrl}\0${authorizationHeader ?? bearerToken ?? ""}` : null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to AppState so Swarm polling pauses when the app moves to the background
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (nextState) => {
      setAppActive(nextState === "active");
    });
    return () => {
      subscription.remove();
    };
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls the server's Swarm board endpoint while this thread is active and aborts requests on cleanup
  useEffect(() => {
    if (!props.enabled || !appActive || httpBaseUrl === null || connectionKey === null) {
      return;
    }
    const activeConnection = {
      httpBaseUrl,
      ...(bearerToken !== null ? { bearerToken } : {}),
      ...(authorizationHeader !== null ? { authorizationHeader } : {}),
    };
    let disposed = false;
    let activeController: AbortController | null = null;

    const loadBoards = () => {
      activeController?.abort();
      const controller = new AbortController();
      activeController = controller;
      void fetchMobileSwarmBoards({
        connection: activeConnection,
        limit: 8,
        boardTail: 25,
        signal: controller.signal,
      }).then((result) => {
        if (disposed || controller.signal.aborted) return;
        if (result.ok) {
          setPayload({ connectionKey, boards: result.boards });
        }
      });
    };

    loadBoards();
    manualRefreshRef.current = loadBoards;
    const timer = setInterval(loadBoards, sheetOpen ? SWARM_OPEN_POLL_MS : SWARM_IDLE_POLL_MS);
    return () => {
      disposed = true;
      manualRefreshRef.current = null;
      clearInterval(timer);
      activeController?.abort();
    };
  }, [
    appActive,
    authorizationHeader,
    bearerToken,
    connectionKey,
    httpBaseUrl,
    props.enabled,
    sheetOpen,
  ]);

  const boards =
    payload !== null && connectionKey !== null && payload.connectionKey === connectionKey
      ? payload.boards
      : [];
  const relevantBoard = selectRelevantSwarmBoard(boards, props.threadId);
  if (!relevantBoard) {
    return null;
  }

  const activeBoard =
    (selectedSwarmId !== null ? boards.find((board) => board.swarmId === selectedSwarmId) : null) ??
    relevantBoard;
  const runningCount = relevantBoard.counts.runningMembers;
  const isDark = props.appearance === "dark";
  const pillBg =
    runningCount > 0
      ? isDark
        ? "rgba(34, 197, 94, 0.16)"
        : "rgba(22, 163, 74, 0.12)"
      : isDark
        ? "rgba(45, 212, 191, 0.14)"
        : "rgba(13, 148, 136, 0.11)";
  const pillBorder =
    runningCount > 0
      ? isDark
        ? "rgba(74, 222, 128, 0.34)"
        : "rgba(22, 163, 74, 0.28)"
      : isDark
        ? "rgba(45, 212, 191, 0.28)"
        : "rgba(13, 148, 136, 0.24)";
  const dotColor =
    runningCount > 0 ? (isDark ? "#4ADE80" : "#16A34A") : isDark ? "#2DD4BF" : "#0D9488";
  const labelColor =
    runningCount > 0 ? (isDark ? "#86EFAC" : "#15803D") : isDark ? "#5EEAD4" : "#0F766E";

  const recentMessages = [...activeBoard.messages].reverse().slice(0, 15);

  return (
    <>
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
        className="h-[26px] shrink-0 flex-row items-center gap-1.5 rounded-full px-2.5 active:opacity-75"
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

      {sheetOpen ? (
        <Sheet title={activeBoard.title || "Swarm 协作看板"} onClose={() => setSheetOpen(false)}>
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
              <AppText textRole="caption" className="text-foreground-muted">
                {activeBoard.counts.runningMembers} 运行中 · {activeBoard.counts.activeMembers} 活跃
                · 共 {activeBoard.counts.messageCount} 条消息
              </AppText>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="刷新 Swarm 看板"
                onPress={() => {
                  void Haptics.selectionAsync();
                  manualRefreshRef.current?.();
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

            {boards.length > 1 ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ gap: 6 }}
              >
                {boards.map((board) => {
                  const selected = board.swarmId === activeBoard.swarmId;
                  return (
                    <Pressable
                      key={board.swarmId}
                      accessibilityRole="button"
                      onPress={() => setSelectedSwarmId(board.swarmId)}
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
              <AppText textRole="caption" className="font-t3-semibold text-foreground-muted">
                成员状态（{activeBoard.members.length}）
              </AppText>
              <View className="gap-1.5">
                {activeBoard.members.map((member) => {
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
                  {recentMessages.map((entry) => (
                    <View
                      key={entry.seq}
                      className="gap-1 rounded-xl border border-border-subtle bg-card px-3 py-2.5"
                      style={{ borderWidth: StyleSheet.hairlineWidth }}
                    >
                      <View className="flex-row items-center justify-between gap-2">
                        <AppText textRole="micro" className="font-t3-semibold text-foreground">
                          #{entry.seq} @{entry.agent}
                        </AppText>
                        {entry.time.length > 0 ? (
                          <AppText
                            textRole="micro"
                            className="tabular-nums text-foreground-secondary"
                          >
                            {entry.time}
                          </AppText>
                        ) : null}
                      </View>
                      <AppText
                        textRole="caption"
                        numberOfLines={4}
                        className="leading-5 text-foreground-secondary"
                      >
                        {entry.text}
                      </AppText>
                    </View>
                  ))}
                </View>
              )}
            </View>
          </ScrollView>
        </Sheet>
      ) : null}
    </>
  );
}
