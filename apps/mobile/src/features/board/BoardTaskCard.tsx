import { useGT, useMessages } from "gt-react-native";
/* oxlint-disable t3code/no-untranslated-copy -- custom mobile panoramic board task card intentionally uses concise Chinese UI copy */
import type { MenuAction } from "@react-native-menu/menu";
import { toServerClock } from "@t3tools/client-runtime/clock";
import { displayThreadTitle } from "@t3tools/client-runtime/operations";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId, ServerConfig } from "@t3tools/contracts";
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import { memo, useMemo } from "react";
import { Pressable, StyleSheet, Text as RNText, View, type TextStyle } from "react-native";

import { ProviderIcon } from "../../components/ProviderIcon";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { RunningStatusRing } from "../../components/ui/RunningStatusRing";
import { Menu } from "../../components/ui/Menu";
import {
  formatBoardRelativeTime,
  summarizeBoardError,
  type BoardChildItem,
  type BoardItem,
} from "../../custom/panoramicBoard";
import { formatGlimmerClockDuration } from "../../lib/glimmerDepthSurface";
import { m as resolveMessage } from "../../i18n/messages";
import { ThreadSwipeable } from "../home/thread-swipe-actions";
import { threadCanArchive } from "../home/threadArchive";
import { threadHasUnseenCompletion } from "../threads/threadListV2";
import { useVisibleSecondClock } from "../threads/use-visible-second-clock";
import {
  BOARD_HORIZONTAL_INSET,
  DEFAULT_VISIBLE_TREE_CHILDREN,
  MIN_TOUCH_TARGET_HEIGHT,
  TABULAR_NUM_TEXT_STYLE,
  buildBoardSnoozePresets,
  formatBoardMetaLine,
  formatBoardSubtaskProgress,
  resolveBoardChildIndentMetrics,
  resolveBoardItemRunningStartedAt,
  resolveBoardTaskPreview,
  resolveThreadFrozenReferenceMs,
  resolveThreadRunningStartedAt,
  splitSearchHighlightSegments,
  type BoardSurface,
} from "./boardHelpers";

export interface BoardThreadProviderVisual {
  readonly driver: string | null;
  readonly iconUrl?: string | null | undefined;
}

export function resolveBoardThreadProviderVisual(
  serverConfig: ServerConfig | undefined,
  thread: EnvironmentThreadShell,
): BoardThreadProviderVisual {
  const instanceId = thread.runtime?.providerInstanceId ?? thread.modelSelection.instanceId;
  const matched = serverConfig?.providers.find((provider) => provider.instanceId === instanceId);
  if (matched) {
    return { driver: matched.driver, iconUrl: matched.iconUrl };
  }
  const hints = [
    thread.runtime?.providerName,
    thread.modelSelection?.model,
    String(instanceId ?? ""),
  ]
    .filter((value): value is string => typeof value === "string" && value.trim().length > 0)
    .join(" ")
    .toLowerCase();
  if (hints.includes("claude")) return { driver: "claudeAgent" };
  if (hints.includes("antigravity") || hints.includes("gemini")) return { driver: "antigravity" };
  if (hints.includes("codex") || hints.includes("gpt") || hints.includes("openai")) {
    return { driver: "codex" };
  }
  if (hints.includes("cursor")) return { driver: "cursor" };
  if (hints.includes("grok")) return { driver: "grok" };
  if (hints.includes("opencode")) return { driver: "opencode" };
  if (hints.includes("kiro")) return { driver: "kiro" };
  return { driver: null };
}

export interface BoardThreadActionHandlers {
  readonly onOpenThread: (environmentId: EnvironmentId, threadId: string) => void;
  readonly onStopThread: (thread: EnvironmentThreadShell) => void;
  readonly onSettleThread: (thread: EnvironmentThreadShell) => Promise<boolean>;
  readonly onUnsettleThread: (thread: EnvironmentThreadShell) => Promise<boolean>;
  readonly onArchiveThread: (thread: EnvironmentThreadShell) => Promise<boolean>;
  readonly onDeleteThread: (thread: EnvironmentThreadShell) => void;
  readonly onPinThread: (thread: EnvironmentThreadShell) => Promise<boolean>;
  readonly onUnpinThread: (thread: EnvironmentThreadShell) => Promise<boolean>;
  readonly onSnoozeThread: (
    thread: EnvironmentThreadShell,
    snoozedUntil: string,
  ) => Promise<boolean>;
  readonly onUnsnoozeThread: (thread: EnvironmentThreadShell) => Promise<boolean>;
  readonly onRenameThread: (thread: EnvironmentThreadShell) => void;
}

function HighlightedTitleText(props: {
  readonly text: string;
  readonly query: string;
  readonly numberOfLines: number;
  readonly style: TextStyle;
  readonly surface: BoardSurface;
}) {
  const segments = splitSearchHighlightSegments(props.text, props.query);
  if (segments.length === 1 && !segments[0]?.matched) {
    return (
      <AppText numberOfLines={props.numberOfLines} style={props.style}>
        {props.text}
      </AppText>
    );
  }
  return (
    <AppText numberOfLines={props.numberOfLines} style={props.style}>
      {segments.map((segment) =>
        segment.matched ? (
          <RNText
            key={segment.offset}
            style={{
              backgroundColor: props.surface.searchHighlightBg,
              color: props.surface.searchHighlightText,
            }}
          >
            {segment.text}
          </RNText>
        ) : (
          segment.text
        ),
      )}
    </AppText>
  );
}

function BoardLiveTimer(props: {
  readonly environmentId: EnvironmentId;
  readonly startedAt: string | null;
  readonly frozenReferenceMs: number;
  readonly online: boolean;
  readonly enabled: boolean;
  readonly fallback: string;
  readonly style: TextStyle;
}) {
  const startedAtMs = Date.parse(props.startedAt ?? "");
  const hasStart = Number.isFinite(startedAtMs);
  const ticking = props.enabled && props.online && hasStart;
  const liveNowMs = useVisibleSecondClock(ticking);

  const text = !hasStart
    ? props.fallback
    : props.online
      ? formatGlimmerClockDuration(toServerClock(props.environmentId, liveNowMs) - startedAtMs)
      : formatGlimmerClockDuration(Math.max(0, props.frozenReferenceMs - startedAtMs));

  return (
    <RNText numberOfLines={1} style={[TABULAR_NUM_TEXT_STYLE, props.style]}>
      {text}
    </RNText>
  );
}

function buildThreadContextMenuActions(
  thread: EnvironmentThreadShell,
  isRunning: boolean,
  nowMs: number,
): MenuAction[] {
  const snoozePresets = buildBoardSnoozePresets(nowMs);
  const canArchive = threadCanArchive(thread.runtime);
  const isSettled = thread.settledOverride === "settled";
  const isPinned = thread.pinnedAt != null;
  const isSnoozed = thread.snoozedUntil != null && Date.parse(thread.snoozedUntil) > nowMs;

  const actions: MenuAction[] = [];
  if (isRunning && (thread.runtime?.activeRunId ?? thread.latestRun?.runId)) {
    actions.push({
      id: "stop",
      title: "停止运行",
      image: "stop.circle",
      attributes: { destructive: true },
    });
  }
  actions.push(
    isSettled
      ? { id: "unsettle", title: "取消完结", image: "arrow.uturn.backward" }
      : { id: "settle", title: "标记完结", image: "checkmark.circle" },
    {
      id: "archive",
      title: "归档任务",
      image: "archivebox",
      attributes: { disabled: !canArchive },
    },
    isPinned
      ? { id: "unpin", title: "取消置顶", image: "pin.slash" }
      : { id: "pin", title: "置顶任务", image: "pin" },
    isSnoozed
      ? { id: "unsnooze", title: "取消延后", image: "bell" }
      : {
          id: "snooze",
          title: "延后提醒",
          image: "clock",
          subactions: snoozePresets.map((preset) => ({
            id: preset.id,
            title: preset.label,
          })),
        },
    { id: "rename", title: "重命名", image: "square.and.pencil" },
    { id: "copy-title", title: "复制标题", image: "doc.on.doc" },
  );
  return actions;
}

function dispatchThreadMenuEvent(
  eventId: string,
  thread: EnvironmentThreadShell,
  nowMs: number,
  actions: BoardThreadActionHandlers,
) {
  if (eventId === "stop") {
    actions.onStopThread(thread);
    return;
  }
  if (eventId === "settle") {
    void actions.onSettleThread(thread);
    return;
  }
  if (eventId === "unsettle") {
    void actions.onUnsettleThread(thread);
    return;
  }
  if (eventId === "archive") {
    void actions.onArchiveThread(thread);
    return;
  }
  if (eventId === "pin") {
    void actions.onPinThread(thread);
    return;
  }
  if (eventId === "unpin") {
    void actions.onUnpinThread(thread);
    return;
  }
  if (eventId === "unsnooze") {
    void actions.onUnsnoozeThread(thread);
    return;
  }
  if (eventId.startsWith("snooze:")) {
    const preset = buildBoardSnoozePresets(nowMs).find((entry) => entry.id === eventId);
    if (preset) {
      void actions.onSnoozeThread(thread, preset.untilIso);
    }
    return;
  }
  if (eventId === "rename") {
    actions.onRenameThread(thread);
    return;
  }
  if (eventId === "copy-title") {
    void Clipboard.setStringAsync(displayThreadTitle(thread.title, resolveMessage)).catch(
      () => undefined,
    );
    void Haptics.selectionAsync().catch(() => undefined);
  }
}

function BoardChildRow(props: {
  readonly child: BoardChildItem;
  readonly isHostOnline: boolean;
  readonly timerActive: boolean;
  readonly nowMs: number;
  readonly query: string;
  readonly serverConfig: ServerConfig | undefined;
  readonly surface: BoardSurface;
  readonly actions: BoardThreadActionHandlers;
}) {
  const gt = useGT();
  const m = useMessages();
  const { child, surface } = props;
  const childTitle = displayThreadTitle(child.thread.title, m);
  const { tokens } = surface;
  const indent = resolveBoardChildIndentMetrics(child.depth);
  const isRunning = child.status === "running";
  const isNeedsYou = child.status === "needs_you";
  const isError = child.status === "error";
  const isDone = child.status === "done";
  const statusLabel = isRunning
    ? gt("Running")
    : isNeedsYou
      ? gt("Needs your input")
      : isError
        ? gt("Error", { $context: "task status" })
        : gt("Completed");
  const providerName = child.thread.runtime?.providerName || child.modelLabel;
  const metadata = [providerName, indent.showParentHint ? child.parentShortTitle : null]
    .filter(Boolean)
    .join(" ? ");
  const providerVisual = resolveBoardThreadProviderVisual(props.serverConfig, child.thread);
  const startedAt = isRunning ? resolveThreadRunningStartedAt(child.thread) : null;
  const frozenRefMs = resolveThreadFrozenReferenceMs(child.thread);
  const menuActions = useMemo(
    () => buildThreadContextMenuActions(child.thread, isRunning, props.nowMs),
    [child.thread, isRunning, props.nowMs],
  );

  return (
    <Menu
      actions={menuActions}
      shouldOpenOnLongPress
      onPressAction={({ nativeEvent }) =>
        dispatchThreadMenuEvent(nativeEvent.event, child.thread, props.nowMs, props.actions)
      }
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt("Open subtask {title}, {status}", {
          title: childTitle,
          status: statusLabel,
        })}
        onPress={() => {
          void Haptics.selectionAsync().catch(() => undefined);
          props.actions.onOpenThread(child.thread.environmentId, child.thread.id);
        }}
        style={{
          position: "relative",
          backgroundColor: tokens.sheet2,
          borderTopWidth: 1,
          borderTopColor: tokens.line,
          minHeight: MIN_TOUCH_TARGET_HEIGHT,
          paddingLeft: indent.indentLeft,
          paddingRight: 14,
          paddingVertical: 8,
          justifyContent: "center",
        }}
        className="active:opacity-65"
      >
        {indent.showGuideRail ? (
          <View
            pointerEvents="none"
            style={{
              position: "absolute",
              left: Math.max(12, indent.indentLeft - 10),
              top: 6,
              bottom: 6,
              width: indent.guideRailWidth,
              borderRadius: 1,
              backgroundColor: tokens.line,
            }}
          />
        ) : null}

        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <View
            style={{
              width: 16,
              height: 16,
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
            }}
          >
            <ProviderIcon
              provider={providerVisual.driver}
              iconUrl={providerVisual.iconUrl}
              size={14}
            />
          </View>

          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
              {indent.depthBadge ? (
                <View
                  style={{
                    paddingHorizontal: 5,
                    paddingVertical: 1,
                    borderRadius: 6,
                    backgroundColor: tokens.seg,
                    flexShrink: 0,
                  }}
                >
                  <RNText
                    style={[
                      TABULAR_NUM_TEXT_STYLE,
                      {
                        fontSize: 11,
                        lineHeight: 14,
                        fontWeight: "600",
                        color: tokens.t2,
                      },
                    ]}
                  >
                    {indent.depthBadge}
                  </RNText>
                </View>
              ) : null}
              <HighlightedTitleText
                text={childTitle}
                query={props.query}
                numberOfLines={1}
                surface={surface}
                style={{
                  flex: 1,
                  minWidth: 0,
                  fontSize: 14,
                  lineHeight: 19,
                  fontWeight: isDone ? "400" : "500",
                  color: isDone ? tokens.t2 : tokens.t1,
                  includeFontPadding: false,
                }}
              />
            </View>
            {metadata ? (
              <AppText
                numberOfLines={1}
                style={{
                  fontSize: 11.5,
                  lineHeight: 15,
                  color: tokens.t3,
                  includeFontPadding: false,
                }}
              >
                {metadata}
              </AppText>
            ) : null}
          </View>

          {isRunning ? (
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 5,
                paddingHorizontal: 8,
                paddingVertical: 3,
                borderRadius: 999,
                backgroundColor: tokens.statusAccentBg,
                flexShrink: 0,
              }}
            >
              {props.isHostOnline ? (
                <RunningStatusRing appearance={surface.appearance} size={12} strokeWidth={1.7} />
              ) : (
                <View
                  style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: tokens.t3 }}
                />
              )}
              <BoardLiveTimer
                environmentId={child.thread.environmentId}
                startedAt={startedAt}
                frozenReferenceMs={frozenRefMs}
                online={props.isHostOnline}
                enabled={props.timerActive}
                fallback={statusLabel}
                style={{
                  fontSize: 12,
                  lineHeight: 16,
                  fontWeight: "600",
                  color: props.isHostOnline ? tokens.lampText : tokens.t3,
                }}
              />
            </View>
          ) : isNeedsYou ? (
            <View
              style={{
                paddingHorizontal: 8,
                paddingVertical: 3,
                borderRadius: 999,
                backgroundColor: tokens.statusWarnBg,
                flexShrink: 0,
              }}
            >
              <AppText
                numberOfLines={1}
                style={{
                  fontSize: 11.5,
                  lineHeight: 15,
                  fontWeight: "600",
                  color: tokens.warn,
                  includeFontPadding: false,
                }}
              >
                {statusLabel}
              </AppText>
            </View>
          ) : isError ? (
            <View
              style={{
                paddingHorizontal: 8,
                paddingVertical: 3,
                borderRadius: 999,
                backgroundColor: tokens.statusErrorBg,
                flexShrink: 0,
              }}
            >
              <AppText
                numberOfLines={1}
                style={{
                  fontSize: 11.5,
                  lineHeight: 15,
                  fontWeight: "600",
                  color: tokens.bad,
                  includeFontPadding: false,
                }}
              >
                {statusLabel}
              </AppText>
            </View>
          ) : (
            <AppText
              numberOfLines={1}
              style={{
                maxWidth: 84,
                fontSize: 12,
                lineHeight: 16,
                color: tokens.t3,
                flexShrink: 0,
                includeFontPadding: false,
              }}
            >
              {statusLabel}
            </AppText>
          )}
        </View>
      </Pressable>
    </Menu>
  );
}

export interface BoardTaskCardProps {
  readonly item: BoardItem;
  readonly hostLabel: string | null;
  readonly showHost: boolean;
  readonly isHostOnline: boolean;
  readonly serverConfigs: ReadonlyMap<EnvironmentId, ServerConfig>;
  readonly onlineEnvironmentIds: ReadonlySet<string>;
  readonly nowMs: number;
  readonly timerActive: boolean;
  readonly query: string;
  readonly fullSwipeWidth: number;
  readonly expandAllChildrenByDefault?: boolean;
  readonly errorExpanded: boolean;
  readonly childrenExpanded: boolean;
  readonly surface: BoardSurface;
  readonly onToggleErrorDetail: (threadKey: string) => void;
  readonly onToggleExpandChildren: (threadKey: string) => void;
  readonly actions: BoardThreadActionHandlers;
}

export const BoardTaskCard = memo(function BoardTaskCard(props: BoardTaskCardProps) {
  const m = useMessages();
  const { item, surface, actions } = props;
  const threadDisplayTitle = displayThreadTitle(item.thread.title, m);
  const { tokens } = surface;
  const isRunning = item.status === "running";
  const isNeedsYou = item.status === "needs_you";
  const isError = item.status === "error";
  const isDone = item.status === "done";
  const startedAt = isRunning ? resolveBoardItemRunningStartedAt(item) : null;
  const frozenRefMs = resolveThreadFrozenReferenceMs(item.thread);
  const relativeTime = formatBoardRelativeTime(
    new Date(item.effectiveUpdatedAtMs).toISOString(),
    props.nowMs,
  );
  const hasUnread = isDone && threadHasUnseenCompletion(item.thread);
  const isAssistant =
    item.thread.assistantProfile !== undefined || item.thread.assistantConversationOf !== undefined;
  const assistantBadgeLabel =
    item.thread.assistantProfile?.kind === "butler"
      ? "管家"
      : item.thread.assistantProfile?.role?.trim() || "助手";
  const metaLine = formatBoardMetaLine({
    item,
    hostLabel: props.hostLabel,
    showHost: props.showHost,
  });
  const previewText = resolveBoardTaskPreview(item);
  const subtaskProgress = formatBoardSubtaskProgress(item);
  const providerVisual = resolveBoardThreadProviderVisual(
    props.serverConfigs.get(item.thread.environmentId),
    item.thread,
  );

  const rawError =
    item.thread.runtime?.lastError ??
    item.childItems.find((child) => child.status === "error")?.thread.runtime?.lastError ??
    null;
  const errorSummary = isError ? summarizeBoardError(rawError) : null;
  const canExpandErrorDetail =
    errorSummary !== null &&
    (errorSummary.matched || errorSummary.detail.length > 26 || errorSummary.detail.includes("\n"));

  const totalChildren = item.childItems.length;
  const expandByDefault = props.expandAllChildrenByDefault === true;
  const hasCollapsibleChildren = !expandByDefault && totalChildren > DEFAULT_VISIBLE_TREE_CHILDREN;
  const visibleChildren =
    props.childrenExpanded || !hasCollapsibleChildren
      ? item.childItems
      : item.childItems.slice(0, DEFAULT_VISIBLE_TREE_CHILDREN);
  const hiddenCount = totalChildren - visibleChildren.length;

  const menuActions = useMemo(
    () => buildThreadContextMenuActions(item.thread, isRunning, props.nowMs),
    [isRunning, item.thread, props.nowMs],
  );

  const canArchive = threadCanArchive(item.thread.runtime);
  const isSettled = item.thread.settledOverride === "settled";
  const primarySwipeAction = isRunning
    ? {
        accessibilityLabel: `停止任务 ${threadDisplayTitle}`,
        icon: "stop.fill" as const,
        label: "停止",
        destructive: true,
        onPress: () => actions.onStopThread(item.thread),
      }
    : isNeedsYou
      ? {
          accessibilityLabel: `处理任务 ${threadDisplayTitle}`,
          icon: "checkmark.circle" as const,
          label: "处理",
          onPress: () => actions.onOpenThread(item.thread.environmentId, item.thread.id),
        }
      : isError
        ? {
            accessibilityLabel: `重试任务 ${threadDisplayTitle}`,
            icon: "arrow.clockwise" as const,
            label: "重试",
            onPress: () => actions.onOpenThread(item.thread.environmentId, item.thread.id),
          }
        : {
            accessibilityLabel: `归档任务 ${threadDisplayTitle}`,
            icon: "archivebox" as const,
            label: "归档",
            onPress: () => {
              void actions.onArchiveThread(item.thread);
            },
          };

  const secondarySwipeAction = isRunning
    ? null
    : isDone
      ? isSettled
        ? {
            accessibilityLabel: `恢复任务 ${threadDisplayTitle}`,
            icon: "arrow.uturn.backward" as const,
            label: "恢复",
            onPress: () => {
              void actions.onUnsettleThread(item.thread);
            },
          }
        : {
            accessibilityLabel: `完结任务 ${threadDisplayTitle}`,
            icon: "checkmark" as const,
            label: "完结",
            onPress: () => {
              void actions.onSettleThread(item.thread);
            },
          }
      : canArchive
        ? {
            accessibilityLabel: `归档任务 ${threadDisplayTitle}`,
            icon: "archivebox" as const,
            label: "归档",
            onPress: () => {
              void actions.onArchiveThread(item.thread);
            },
          }
        : null;

  const cardBorderColor = isNeedsYou
    ? surface.warnBorderColor
    : isError
      ? surface.errorBorderColor
      : isRunning
        ? surface.accentBorderColor
        : tokens.line;

  return (
    <ThreadSwipeable
      backgroundColor={tokens.sheet}
      containerStyle={[
        surface.cardStyle,
        {
          marginHorizontal: BOARD_HORIZONTAL_INSET,
          marginBottom: 10,
          borderColor: cardBorderColor,
          overflow: "hidden",
        },
      ]}
      fullSwipeAction="primary"
      fullSwipeWidth={props.fullSwipeWidth}
      onDelete={() => actions.onDeleteThread(item.thread)}
      primaryAction={primarySwipeAction}
      secondaryAction={secondarySwipeAction}
      threadKey={item.threadKey}
      threadTitle={threadDisplayTitle}
    >
      {() => (
        <View style={{ position: "relative" }}>
          {isNeedsYou ? (
            <View
              pointerEvents="none"
              style={{
                position: "absolute",
                left: 0,
                top: 0,
                bottom: 0,
                width: 3.5,
                backgroundColor: tokens.warn,
              }}
            />
          ) : null}

          <Menu
            actions={menuActions}
            shouldOpenOnLongPress
            onPressAction={({ nativeEvent }) =>
              dispatchThreadMenuEvent(nativeEvent.event, item.thread, props.nowMs, actions)
            }
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`打开任务 ${threadDisplayTitle}，状态 ${item.statusLabel}`}
              onPress={() => {
                void Haptics.selectionAsync().catch(() => undefined);
                actions.onOpenThread(item.thread.environmentId, item.thread.id);
              }}
              style={{
                minHeight: MIN_TOUCH_TARGET_HEIGHT,
                paddingHorizontal: 14,
                paddingVertical: 13,
                gap: 6,
              }}
              className="active:opacity-70"
            >
              {/* Main row: ProviderIcon (16px) + Title + Status Capsule */}
              <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 9 }}>
                <View
                  style={{
                    width: 20,
                    height: 22,
                    alignItems: "center",
                    justifyContent: "center",
                    flexShrink: 0,
                  }}
                >
                  <ProviderIcon
                    provider={providerVisual.driver}
                    iconUrl={providerVisual.iconUrl}
                    size={16}
                  />
                </View>

                <HighlightedTitleText
                  text={threadDisplayTitle}
                  query={props.query}
                  numberOfLines={2}
                  surface={surface}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    fontSize: 16,
                    lineHeight: 22,
                    fontWeight: "600",
                    color: tokens.t1,
                    includeFontPadding: false,
                  }}
                />

                {isRunning ? (
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 5,
                      paddingHorizontal: 9,
                      paddingVertical: 3,
                      borderRadius: 999,
                      backgroundColor: tokens.statusAccentBg,
                      flexShrink: 0,
                      marginTop: 1,
                    }}
                  >
                    {props.isHostOnline ? (
                      <RunningStatusRing
                        appearance={surface.appearance}
                        size={12}
                        strokeWidth={1.7}
                      />
                    ) : (
                      <View
                        style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: tokens.t3 }}
                      />
                    )}
                    <BoardLiveTimer
                      environmentId={item.thread.environmentId}
                      startedAt={startedAt}
                      frozenReferenceMs={frozenRefMs}
                      online={props.isHostOnline}
                      enabled={props.timerActive}
                      fallback={item.statusLabel}
                      style={{
                        fontSize: 12.5,
                        lineHeight: 16,
                        fontWeight: "600",
                        color: props.isHostOnline ? tokens.lampText : tokens.t3,
                      }}
                    />
                  </View>
                ) : isNeedsYou ? (
                  <View
                    style={{
                      paddingHorizontal: 9,
                      paddingVertical: 3,
                      borderRadius: 999,
                      backgroundColor: tokens.statusWarnBg,
                      flexShrink: 0,
                      marginTop: 1,
                    }}
                  >
                    <AppText
                      numberOfLines={1}
                      style={{
                        fontSize: 12,
                        lineHeight: 16,
                        fontWeight: "600",
                        color: tokens.warn,
                        includeFontPadding: false,
                      }}
                    >
                      {item.statusLabel}
                    </AppText>
                  </View>
                ) : isError ? (
                  <View
                    style={{
                      paddingHorizontal: 9,
                      paddingVertical: 3,
                      borderRadius: 999,
                      backgroundColor: tokens.statusErrorBg,
                      flexShrink: 0,
                      marginTop: 1,
                    }}
                  >
                    <AppText
                      numberOfLines={1}
                      style={{
                        fontSize: 12,
                        lineHeight: 16,
                        fontWeight: "600",
                        color: tokens.bad,
                        includeFontPadding: false,
                      }}
                    >
                      {item.statusLabel}
                    </AppText>
                  </View>
                ) : (
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 5,
                      flexShrink: 0,
                      marginTop: 2,
                    }}
                  >
                    {hasUnread ? (
                      <View
                        accessibilityLabel="有未读完成结果"
                        style={{
                          width: 7,
                          height: 7,
                          borderRadius: 4,
                          backgroundColor: tokens.accent,
                        }}
                      />
                    ) : null}
                    {relativeTime.length > 0 ? (
                      <RNText
                        numberOfLines={1}
                        style={[
                          TABULAR_NUM_TEXT_STYLE,
                          {
                            fontSize: 12.5,
                            lineHeight: 18,
                            color: tokens.t3,
                          },
                        ]}
                      >
                        {relativeTime}
                      </RNText>
                    ) : null}
                  </View>
                )}
              </View>

              {/* Meta row: Project · Model · Branch · Host + Assistant badge */}
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingLeft: 29 }}>
                {isAssistant ? (
                  <View
                    style={{
                      paddingHorizontal: 6,
                      paddingVertical: 1.5,
                      borderRadius: 6,
                      backgroundColor: tokens.statusAccentBg,
                      flexShrink: 0,
                    }}
                  >
                    <AppText
                      numberOfLines={1}
                      style={{
                        fontSize: 11,
                        lineHeight: 14,
                        fontWeight: "600",
                        color: tokens.lampText,
                        includeFontPadding: false,
                      }}
                    >
                      {assistantBadgeLabel}
                    </AppText>
                  </View>
                ) : null}
                <AppText
                  numberOfLines={1}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    fontSize: 12.5,
                    lineHeight: 17,
                    color: tokens.t3,
                    includeFontPadding: false,
                  }}
                >
                  {metaLine}
                </AppText>
              </View>

              {/* Dynamic preview line: goal or assistant reply */}
              {previewText ? (
                <AppText
                  numberOfLines={1}
                  style={{
                    paddingLeft: 29,
                    fontSize: 13,
                    lineHeight: 18,
                    color: tokens.t2,
                    includeFontPadding: false,
                  }}
                >
                  {previewText}
                </AppText>
              ) : null}

              {/* Subtask progress bar & summary */}
              {subtaskProgress ? (
                <View style={{ paddingLeft: 29, paddingTop: 2, gap: 5 }}>
                  <View
                    style={{
                      height: 4,
                      borderRadius: 2,
                      backgroundColor: tokens.seg,
                      overflow: "hidden",
                      flexDirection: "row",
                      gap: 1,
                    }}
                  >
                    {subtaskProgress.done > 0 ? (
                      <View style={{ flex: subtaskProgress.done, backgroundColor: tokens.ok }} />
                    ) : null}
                    {subtaskProgress.running > 0 ? (
                      <View
                        style={{ flex: subtaskProgress.running, backgroundColor: tokens.accent }}
                      />
                    ) : null}
                    {subtaskProgress.needsYou > 0 ? (
                      <View
                        style={{ flex: subtaskProgress.needsYou, backgroundColor: tokens.warn }}
                      />
                    ) : null}
                    {subtaskProgress.error > 0 ? (
                      <View style={{ flex: subtaskProgress.error, backgroundColor: tokens.bad }} />
                    ) : null}
                  </View>
                  <RNText
                    numberOfLines={1}
                    style={[
                      TABULAR_NUM_TEXT_STYLE,
                      {
                        fontSize: 12,
                        lineHeight: 16,
                        color: tokens.t3,
                      },
                    ]}
                  >
                    {subtaskProgress.summaryText}
                  </RNText>
                </View>
              ) : null}
            </Pressable>
          </Menu>

          {/* Expandable error diagnostic bar */}
          {errorSummary !== null ? (
            <View style={{ paddingHorizontal: 14, paddingBottom: 10 }}>
              {canExpandErrorDetail ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded: props.errorExpanded }}
                  accessibilityLabel={props.errorExpanded ? "收起错误详情" : "查看错误详情"}
                  onPress={() => {
                    void Haptics.selectionAsync().catch(() => undefined);
                    props.onToggleErrorDetail(item.threadKey);
                  }}
                  style={{
                    minHeight: MIN_TOUCH_TARGET_HEIGHT,
                    borderRadius: 12,
                    paddingHorizontal: 11,
                    paddingVertical: 9,
                    backgroundColor: tokens.statusErrorBg,
                    justifyContent: "center",
                  }}
                  className="active:opacity-75"
                >
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 7 }}>
                    <SymbolView name="exclamationmark.triangle" size={13} tintColor={tokens.bad} />
                    <AppText
                      numberOfLines={props.errorExpanded ? undefined : 1}
                      style={{
                        flex: 1,
                        minWidth: 0,
                        fontSize: 12.5,
                        lineHeight: 17,
                        fontWeight: "500",
                        color: tokens.bad,
                        includeFontPadding: false,
                      }}
                    >
                      {errorSummary.summary}
                    </AppText>
                    <AppText
                      style={{
                        fontSize: 12,
                        lineHeight: 16,
                        fontWeight: "600",
                        color: tokens.bad,
                        includeFontPadding: false,
                      }}
                    >
                      {props.errorExpanded ? "收起" : "详情"}
                    </AppText>
                    <SymbolView
                      name={props.errorExpanded ? "chevron.up" : "chevron.down"}
                      size={10}
                      tintColor={tokens.bad}
                    />
                  </View>
                  {props.errorExpanded ? (
                    <View
                      style={{
                        marginTop: 8,
                        borderRadius: 8,
                        paddingHorizontal: 9,
                        paddingVertical: 7,
                        backgroundColor: tokens.seg,
                      }}
                    >
                      <AppText
                        numberOfLines={6}
                        selectable
                        style={{
                          fontSize: 12,
                          lineHeight: 17,
                          color: tokens.t2,
                          includeFontPadding: false,
                        }}
                      >
                        {errorSummary.detail}
                      </AppText>
                    </View>
                  ) : null}
                </Pressable>
              ) : (
                <View
                  style={{
                    minHeight: 36,
                    borderRadius: 12,
                    paddingHorizontal: 11,
                    paddingVertical: 8,
                    backgroundColor: tokens.statusErrorBg,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 7,
                  }}
                >
                  <SymbolView name="exclamationmark.triangle" size={13} tintColor={tokens.bad} />
                  <AppText
                    numberOfLines={1}
                    style={{
                      flex: 1,
                      minWidth: 0,
                      fontSize: 12.5,
                      lineHeight: 17,
                      fontWeight: "500",
                      color: tokens.bad,
                      includeFontPadding: false,
                    }}
                  >
                    {errorSummary.summary}
                  </AppText>
                </View>
              )}
            </View>
          ) : null}

          {/* DFS pre-order 3+ level delegation subtree */}
          {visibleChildren.length > 0 ? (
            <View
              style={{
                borderTopWidth: StyleSheet.hairlineWidth,
                borderTopColor: tokens.line,
                paddingVertical: 4,
              }}
            >
              {visibleChildren.map((child) => (
                <BoardChildRow
                  key={child.threadKey}
                  child={child}
                  isHostOnline={props.onlineEnvironmentIds.has(child.thread.environmentId)}
                  timerActive={props.timerActive}
                  nowMs={props.nowMs}
                  query={props.query}
                  serverConfig={props.serverConfigs.get(child.thread.environmentId)}
                  surface={surface}
                  actions={actions}
                />
              ))}

              {hasCollapsibleChildren ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    void Haptics.selectionAsync().catch(() => undefined);
                    props.onToggleExpandChildren(item.threadKey);
                  }}
                  style={{
                    minHeight: MIN_TOUCH_TARGET_HEIGHT,
                    paddingLeft: 20,
                    paddingRight: 14,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 6,
                  }}
                  className="active:opacity-65"
                >
                  <SymbolView
                    name={props.childrenExpanded ? "chevron.up" : "chevron.down"}
                    size={11}
                    tintColor={tokens.lampText}
                  />
                  <AppText
                    style={{
                      fontSize: 13,
                      lineHeight: 18,
                      fontWeight: "600",
                      color: tokens.lampText,
                      includeFontPadding: false,
                    }}
                  >
                    {props.childrenExpanded ? "收起子任务" : `展开其余 ${hiddenCount} 个子任务`}
                  </AppText>
                </Pressable>
              ) : null}
            </View>
          ) : null}
        </View>
      )}
    </ThreadSwipeable>
  );
});
