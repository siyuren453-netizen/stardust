import { useGT, useMessages } from "gt-react-native";
import type { MenuAction } from "@react-native-menu/menu";
import { toServerClock } from "@t3tools/client-runtime/clock";
import { displayThreadTitle } from "@t3tools/client-runtime/operations";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId, ServerConfig } from "@t3tools/contracts";
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import { useMemo } from "react";
import { Pressable, Text as RNText, View, type TextStyle } from "react-native";

import { ProviderIcon } from "../../components/ProviderIcon";
import { AppText } from "../../components/ui/AppText";
import { Menu } from "../../components/ui/Menu";
import { RunningStatusRing } from "../../components/ui/RunningStatusRing";
import type { BoardChildItem } from "../../custom/panoramicBoard";
import { m as resolveMessage, type MessageResolver } from "../../i18n/messages";
import { formatGlimmerClockDuration } from "../../lib/glimmerDepthSurface";
import { threadCanArchive } from "../home/threadArchive";
import { useVisibleSecondClock } from "../threads/use-visible-second-clock";
import {
  MIN_TOUCH_TARGET_HEIGHT,
  TABULAR_NUM_TEXT_STYLE,
  buildBoardSnoozePresets,
  resolveBoardChildIndentMetrics,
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

export function HighlightedTitleText(props: {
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

export function BoardLiveTimer(props: {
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

export function buildThreadContextMenuActions(
  thread: EnvironmentThreadShell,
  isRunning: boolean,
  nowMs: number,
  gt: ReturnType<typeof useGT>,
  resolve: MessageResolver,
): MenuAction[] {
  const snoozePresets = buildBoardSnoozePresets(nowMs, resolve);
  const canArchive = threadCanArchive(thread.runtime);
  const isSettled = thread.settledOverride === "settled";
  const isPinned = thread.pinnedAt != null;
  const isSnoozed = thread.snoozedUntil != null && Date.parse(thread.snoozedUntil) > nowMs;

  const actions: MenuAction[] = [];
  if (isRunning && (thread.runtime?.activeRunId ?? thread.latestRun?.runId)) {
    actions.push({
      id: "stop",
      title: gt("Stop running"),
      image: "stop.circle",
      attributes: { destructive: true },
    });
  }
  actions.push(
    isSettled
      ? {
          id: "unsettle",
          title: gt("Un-settle", { $context: "verb, thread action" }),
          image: "arrow.uturn.backward",
        }
      : {
          id: "settle",
          title: gt("Settle", { $context: "verb, thread action" }),
          image: "checkmark.circle",
        },
    {
      id: "archive",
      title: gt("Archive task"),
      image: "archivebox",
      attributes: { disabled: !canArchive },
    },
    isPinned
      ? { id: "unpin", title: gt("Unpin"), image: "pin.slash" }
      : { id: "pin", title: gt("Pin task"), image: "pin" },
    isSnoozed
      ? { id: "unsnooze", title: gt("Wake now"), image: "bell" }
      : {
          id: "snooze",
          title: gt("Snooze", { $context: "verb, thread action" }),
          image: "clock",
          subactions: snoozePresets.map((preset) => ({
            id: preset.id,
            title: preset.label,
          })),
        },
    { id: "rename", title: gt("Rename"), image: "square.and.pencil" },
    { id: "copy-title", title: gt("Copy title"), image: "doc.on.doc" },
  );
  return actions;
}

export function dispatchThreadMenuEvent(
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

export function BoardChildRow(props: {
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
    .join(" · ");
  const providerVisual = resolveBoardThreadProviderVisual(props.serverConfig, child.thread);
  const startedAt = isRunning ? resolveThreadRunningStartedAt(child.thread) : null;
  const frozenRefMs = resolveThreadFrozenReferenceMs(child.thread);
  const menuActions = useMemo(
    () => buildThreadContextMenuActions(child.thread, isRunning, props.nowMs, gt, m),
    [child.thread, gt, isRunning, m, props.nowMs],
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
