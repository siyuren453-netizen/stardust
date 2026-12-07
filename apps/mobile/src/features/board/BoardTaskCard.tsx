import { useGT, useMessages } from "gt-react-native";
import { displayThreadTitle } from "@t3tools/client-runtime/operations";
import type { EnvironmentId, ServerConfig } from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { memo, useMemo } from "react";
import { Pressable, StyleSheet, Text as RNText, View } from "react-native";

import { ProviderIcon } from "../../components/ProviderIcon";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { RunningStatusRing } from "../../components/ui/RunningStatusRing";
import { Menu } from "../../components/ui/Menu";
import {
  formatBoardRelativeTime,
  summarizeBoardError,
  type BoardItem,
} from "../../custom/panoramicBoard";
import { ThreadSwipeable } from "../home/thread-swipe-actions";
import { threadCanArchive } from "../home/threadArchive";
import { threadHasUnseenCompletion } from "../threads/threadListV2";
import {
  BOARD_HORIZONTAL_INSET,
  DEFAULT_VISIBLE_TREE_CHILDREN,
  MIN_TOUCH_TARGET_HEIGHT,
  TABULAR_NUM_TEXT_STYLE,
  formatBoardMetaLine,
  formatBoardSubtaskProgress,
  resolveBoardItemRunningStartedAt,
  resolveBoardTaskPreview,
  resolveThreadFrozenReferenceMs,
  type BoardSurface,
} from "./boardHelpers";
import {
  BoardChildRow,
  BoardLiveTimer,
  HighlightedTitleText,
  buildThreadContextMenuActions,
  dispatchThreadMenuEvent,
  resolveBoardThreadProviderVisual,
  type BoardThreadActionHandlers,
} from "./BoardTaskCardParts";

export {
  resolveBoardThreadProviderVisual,
  type BoardThreadActionHandlers,
  type BoardThreadProviderVisual,
} from "./BoardTaskCardParts";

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
  const gt = useGT();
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
    m,
  );
  const hasUnread = isDone && threadHasUnseenCompletion(item.thread);
  const isAssistant =
    item.thread.assistantProfile !== undefined || item.thread.assistantConversationOf !== undefined;
  const assistantBadgeLabel =
    item.thread.assistantProfile?.kind === "butler"
      ? gt("Butler")
      : item.thread.assistantProfile?.role?.trim() || gt("Assistant");
  const metaLine = formatBoardMetaLine({
    item,
    hostLabel: props.hostLabel,
    showHost: props.showHost,
  });
  const previewText = resolveBoardTaskPreview(item);
  const subtaskProgress = formatBoardSubtaskProgress(item, m);
  const providerVisual = resolveBoardThreadProviderVisual(
    props.serverConfigs.get(item.thread.environmentId),
    item.thread,
  );

  const rawError =
    item.thread.runtime?.lastError ??
    item.childItems.find((child) => child.status === "error")?.thread.runtime?.lastError ??
    null;
  const errorSummary = isError ? summarizeBoardError(rawError, m) : null;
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
    () => buildThreadContextMenuActions(item.thread, isRunning, props.nowMs, gt, m),
    [gt, isRunning, item.thread, m, props.nowMs],
  );

  const canArchive = threadCanArchive(item.thread.runtime);
  const isSettled = item.thread.settledOverride === "settled";
  const primarySwipeAction = isRunning
    ? {
        accessibilityLabel: gt("Stop task {title}", { title: threadDisplayTitle }),
        icon: "stop.fill" as const,
        label: gt("Stop"),
        destructive: true,
        onPress: () => actions.onStopThread(item.thread),
      }
    : isNeedsYou
      ? {
          accessibilityLabel: gt("Review task {title}", { title: threadDisplayTitle }),
          icon: "checkmark.circle" as const,
          label: gt("Review", { $context: "verb, thread action" }),
          onPress: () => actions.onOpenThread(item.thread.environmentId, item.thread.id),
        }
      : isError
        ? {
            accessibilityLabel: gt("Retry task {title}", { title: threadDisplayTitle }),
            icon: "arrow.clockwise" as const,
            label: gt("Retry"),
            onPress: () => actions.onOpenThread(item.thread.environmentId, item.thread.id),
          }
        : {
            accessibilityLabel: gt("Archive task {title}", { title: threadDisplayTitle }),
            icon: "archivebox" as const,
            label: gt("Archive", { $context: "verb, thread action" }),
            onPress: () => {
              void actions.onArchiveThread(item.thread);
            },
          };

  const secondarySwipeAction = isRunning
    ? null
    : isDone
      ? isSettled
        ? {
            accessibilityLabel: gt("Restore task {title}", { title: threadDisplayTitle }),
            icon: "arrow.uturn.backward" as const,
            label: gt("Restore"),
            onPress: () => {
              void actions.onUnsettleThread(item.thread);
            },
          }
        : {
            accessibilityLabel: gt("Settle task {title}", { title: threadDisplayTitle }),
            icon: "checkmark" as const,
            label: gt("Settle", { $context: "verb, thread action" }),
            onPress: () => {
              void actions.onSettleThread(item.thread);
            },
          }
      : canArchive
        ? {
            accessibilityLabel: gt("Archive task {title}", { title: threadDisplayTitle }),
            icon: "archivebox" as const,
            label: gt("Archive", { $context: "verb, thread action" }),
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
              accessibilityLabel={gt("Open task {title}, {status}", {
                title: threadDisplayTitle,
                status: item.statusLabel,
              })}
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
                        accessibilityLabel={gt("Unread completed result")}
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
                  accessibilityLabel={
                    props.errorExpanded ? gt("Collapse error details") : gt("View error details")
                  }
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
                      {props.errorExpanded ? gt("Hide") : gt("Details")}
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
                    {props.childrenExpanded
                      ? gt("Hide subtasks")
                      : gt(
                          "Show {count, plural, one {{count} more subtask} other {{count} more subtasks}}",
                          { count: hiddenCount },
                        )}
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
