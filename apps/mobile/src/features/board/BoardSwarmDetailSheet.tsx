/* oxlint-disable t3code/no-untranslated-copy -- custom mobile Swarm detail sheet intentionally uses concise Chinese UI copy */
import { LegendList } from "@legendapp/list/react-native";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId } from "@t3tools/contracts";
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, Text as RNText, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { RunningStatusRing } from "../../components/ui/RunningStatusRing";
import { Sheet } from "../../components/ui/Sheet";
import {
  formatBoardRelativeTime,
  formatSwarmMemberSummary,
  matchSwarmThreadTarget,
  type BoardSwarmMember,
  type BoardSwarmMessage,
  type BoardSwarmSummary,
  type BoardSwarmTask,
  type BoardSwarmThreadGroup,
} from "../../custom/panoramicBoard";
import {
  BOARD_HORIZONTAL_INSET,
  MIN_TOUCH_TARGET_HEIGHT,
  TABULAR_NUM_TEXT_STYLE,
  type BoardSurface,
} from "./boardHelpers";

const MESSAGE_COLLAPSED_LINES = 4;
const LONG_MESSAGE_CHARS = 96;
const COPIED_RESET_MS = 1_800;

function isLongMessage(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length > LONG_MESSAGE_CHARS) return true;
  let breaks = 0;
  for (let i = 0; i < trimmed.length; i += 1) {
    if (trimmed.charCodeAt(i) === 10) {
      breaks += 1;
      if (breaks >= MESSAGE_COLLAPSED_LINES) return true;
    }
  }
  return false;
}

type DetailItem =
  | { readonly key: string; readonly kind: "overview" }
  | { readonly key: string; readonly kind: "goal" }
  | {
      readonly key: string;
      readonly kind: "section";
      readonly title: string;
      readonly meta?: string | undefined;
      readonly actionLabel?: string | undefined;
      readonly onAction?: (() => void) | undefined;
    }
  | {
      readonly key: string;
      readonly kind: "thread-group";
      readonly group: BoardSwarmThreadGroup;
      readonly taskDescriptions: ReadonlyMap<string, string>;
    }
  | { readonly key: string; readonly kind: "task"; readonly task: BoardSwarmTask }
  | { readonly key: string; readonly kind: "member"; readonly member: BoardSwarmMember }
  | { readonly key: string; readonly kind: "message"; readonly message: BoardSwarmMessage }
  | { readonly key: string; readonly kind: "empty-messages" };

export interface BoardSwarmDetailSheetProps {
  readonly swarm: BoardSwarmSummary | null;
  readonly threads: readonly EnvironmentThreadShell[];
  readonly nowMs: number;
  readonly surface: BoardSurface;
  readonly onRefresh: () => void;
  readonly onOpenThread: (environmentId: EnvironmentId, threadId: string) => void;
  readonly onClose: () => void;
}

export function resolveSwarmMemberToneColors(
  member: Pick<BoardSwarmMember, "state">,
  surface: BoardSurface,
): { readonly bg: string; readonly fg: string; readonly dot: string } {
  const { tokens } = surface;
  if (member.state === "running") {
    return {
      bg: tokens.statusLiveBg,
      fg: tokens.statusLiveColor,
      dot: tokens.statusLiveColor,
    };
  }
  if (member.state === "waiting") {
    return {
      bg: tokens.seg,
      fg: tokens.t1,
      dot: tokens.t2,
    };
  }
  return {
    bg: tokens.seg,
    fg: tokens.t3,
    dot: tokens.t4,
  };
}

export function BoardSwarmDetailSheet(props: BoardSwarmDetailSheetProps) {
  const { swarm, surface } = props;
  const { tokens } = surface;
  const [selectedAgent, setSelectedAgent] = useState<string | null>(null);
  const [showEndedMembers, setShowEndedMembers] = useState(false);
  const [expandedMessageKeys, setExpandedMessageKeys] = useState<Readonly<Record<string, true>>>(
    {},
  );
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSwarmKeyRef = useRef<string | null>(null);

  const swarmKey = swarm ? `${swarm.environmentId ?? ""}:${swarm.swarmId}` : null;
  if (lastSwarmKeyRef.current !== swarmKey) {
    lastSwarmKeyRef.current = swarmKey;
    if (selectedAgent !== null) setSelectedAgent(null);
    if (showEndedMembers) setShowEndedMembers(false);
    if (Object.keys(expandedMessageKeys).length > 0) setExpandedMessageKeys({});
    if (copiedKey !== null) setCopiedKey(null);
  }

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the temporary clipboard confirmation timer on unmount
  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) {
        clearTimeout(copiedTimerRef.current);
        copiedTimerRef.current = null;
      }
    };
  }, []);

  const matchedRootThread = useMemo(
    () =>
      swarm
        ? matchSwarmThreadTarget(swarm.conversationId, props.threads, swarm.environmentId)
        : null,
    [props.threads, swarm],
  );

  const taskDescriptions = useMemo(() => {
    const map = new Map<string, string>();
    if (!swarm) return map;
    for (const task of swarm.tasks) {
      map.set(task.id, task.description);
    }
    return map;
  }, [swarm]);

  if (!swarm) return null;

  const handleCopy = async (key: string, value: string) => {
    try {
      await Clipboard.setStringAsync(value);
    } catch {
      return;
    }
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    setCopiedKey(key);
    if (copiedTimerRef.current !== null) clearTimeout(copiedTimerRef.current);
    copiedTimerRef.current = setTimeout(() => {
      copiedTimerRef.current = null;
      setCopiedKey((current) => (current === key ? null : current));
    }, COPIED_RESET_MS);
  };

  const toggleMessage = (key: string) => {
    void Haptics.selectionAsync().catch(() => undefined);
    setExpandedMessageKeys((current) => {
      if (current[key]) {
        const next = { ...current };
        delete next[key];
        return next;
      }
      return { ...current, [key]: true };
    });
  };

  const liveMembers = swarm.members.filter(
    (member) => member.state === "running" || member.state === "waiting",
  );
  const endedCount = swarm.members.length - liveMembers.length;
  const displayedMembers =
    swarm.status === "completed" || showEndedMembers || liveMembers.length === 0
      ? swarm.members
      : liveMembers;

  const allMessagesNewestFirst = [...swarm.messages].reverse();
  const filteredMessages =
    selectedAgent !== null
      ? allMessagesNewestFirst.filter((msg) => msg.agent === selectedAgent)
      : allMessagesNewestFirst;

  const items: DetailItem[] = [{ key: "overview", kind: "overview" }];
  if (swarm.goalTitle || swarm.goalLine) {
    items.push({ key: "goal", kind: "goal" });
  }
  if (swarm.threads.length > 0) {
    items.push({
      key: "section-groups",
      kind: "section",
      title: `任务分组 (${swarm.threads.length})`,
    });
    for (const group of swarm.threads) {
      items.push({
        key: `group:${group.id}`,
        kind: "thread-group",
        group,
        taskDescriptions,
      });
    }
  } else if (swarm.tasks.length > 0) {
    items.push({
      key: "section-tasks",
      kind: "section",
      title: `计划任务 (${swarm.tasks.length})`,
    });
    for (const task of swarm.tasks) {
      items.push({ key: `task:${task.id}`, kind: "task", task });
    }
  }

  items.push({
    key: "section-members",
    kind: "section",
    title: `成员 (${displayedMembers.length})`,
    meta: "点击成员可按人筛选消息",
    actionLabel:
      swarm.status === "active" && endedCount > 0 && liveMembers.length > 0
        ? showEndedMembers
          ? "隐藏已结束"
          : `显示已结束 (${endedCount})`
        : undefined,
    onAction:
      swarm.status === "active" && endedCount > 0 && liveMembers.length > 0
        ? () => setShowEndedMembers((current) => !current)
        : undefined,
  });
  for (const member of displayedMembers) {
    items.push({ key: `member:${member.name}`, kind: "member", member });
  }

  items.push({
    key: "section-messages",
    kind: "section",
    title:
      selectedAgent !== null
        ? `@${selectedAgent} 的消息 (${filteredMessages.length})`
        : `消息板动态 (${filteredMessages.length}/${swarm.messageCount})`,
    actionLabel: selectedAgent !== null ? "查看全部消息" : undefined,
    onAction: selectedAgent !== null ? () => setSelectedAgent(null) : undefined,
  });
  if (filteredMessages.length === 0) {
    items.push({ key: "empty-messages", kind: "empty-messages" });
  } else {
    for (const message of filteredMessages) {
      items.push({ key: `msg:${message.seq}:${message.agent}`, kind: "message", message });
    }
  }

  const updatedLabel = formatBoardRelativeTime(swarm.updatedAt, props.nowMs);

  const renderItem = ({ item }: { readonly item: DetailItem }) => {
    switch (item.kind) {
      case "overview": {
        const copyIdValue = swarm.conversationId || swarm.swarmId;
        const copyIdKey = `swarm-id:${swarm.swarmId}`;
        const copied = copiedKey === copyIdKey;
        return (
          <View style={[surface.cardStyle, { padding: 14, gap: 10 }]}>
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
              }}
            >
              <View
                style={{ flexDirection: "row", alignItems: "center", gap: 7, flex: 1, minWidth: 0 }}
              >
                {swarm.runningMembers > 0 ? (
                  <RunningStatusRing appearance={surface.appearance} size={12} strokeWidth={1.7} />
                ) : null}
                <AppText
                  numberOfLines={1}
                  style={{
                    fontSize: 13,
                    lineHeight: 18,
                    fontWeight: "600",
                    color: swarm.status === "active" ? tokens.lampText : tokens.t3,
                    includeFontPadding: false,
                  }}
                >
                  {swarm.status === "active"
                    ? formatSwarmMemberSummary(swarm)
                    : `已完成 · 共 ${swarm.totalMembers} 人`}
                </AppText>
              </View>
              {updatedLabel ? (
                <RNText
                  style={[
                    TABULAR_NUM_TEXT_STYLE,
                    { fontSize: 12, lineHeight: 16, color: tokens.t3 },
                  ]}
                >
                  {updatedLabel}
                </RNText>
              ) : null}
            </View>

            {swarm.environmentLabel ? (
              <AppText
                style={{
                  fontSize: 12,
                  lineHeight: 16,
                  color: tokens.t3,
                  includeFontPadding: false,
                }}
              >
                所在主机：{swarm.environmentLabel}
              </AppText>
            ) : null}

            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {matchedRootThread ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`打开关联对话 ${matchedRootThread.title}`}
                  onPress={() => {
                    void Haptics.selectionAsync().catch(() => undefined);
                    props.onClose();
                    props.onOpenThread(matchedRootThread.environmentId, matchedRootThread.id);
                  }}
                  style={{
                    minHeight: MIN_TOUCH_TARGET_HEIGHT,
                    borderRadius: 12,
                    paddingHorizontal: 14,
                    backgroundColor: tokens.statusAccentBg,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 6,
                  }}
                  className="active:opacity-75"
                >
                  <SymbolView name="arrow.up.right" size={14} tintColor={tokens.lampText} />
                  <AppText
                    style={{
                      fontSize: 13,
                      lineHeight: 18,
                      fontWeight: "600",
                      color: tokens.lampText,
                      includeFontPadding: false,
                    }}
                  >
                    打开关联对话
                  </AppText>
                </Pressable>
              ) : null}

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="复制协作会话 ID"
                onPress={() => void handleCopy(copyIdKey, copyIdValue)}
                style={{
                  minHeight: MIN_TOUCH_TARGET_HEIGHT,
                  borderRadius: 12,
                  paddingHorizontal: 14,
                  backgroundColor: tokens.seg,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 6,
                }}
                className="active:opacity-75"
              >
                <SymbolView
                  name={copied ? "checkmark" : "doc.on.doc"}
                  size={13}
                  tintColor={copied ? tokens.lampText : tokens.t2}
                />
                <AppText
                  style={{
                    fontSize: 13,
                    lineHeight: 18,
                    fontWeight: "500",
                    color: copied ? tokens.lampText : tokens.t1,
                    includeFontPadding: false,
                  }}
                >
                  {copied ? "已复制 ID" : "复制会话 ID"}
                </AppText>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="刷新协作详情"
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => undefined);
                  props.onRefresh();
                }}
                style={{
                  minHeight: MIN_TOUCH_TARGET_HEIGHT,
                  borderRadius: 12,
                  paddingHorizontal: 14,
                  backgroundColor: tokens.seg,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 6,
                }}
                className="active:opacity-75"
              >
                <SymbolView name="arrow.clockwise" size={13} tintColor={tokens.t2} />
                <AppText
                  style={{
                    fontSize: 13,
                    lineHeight: 18,
                    fontWeight: "500",
                    color: tokens.t1,
                    includeFontPadding: false,
                  }}
                >
                  刷新
                </AppText>
              </Pressable>
            </View>
          </View>
        );
      }

      case "goal":
        return (
          <View style={[surface.cardStyle, { padding: 14, gap: 4 }]}>
            <AppText
              style={{
                fontSize: 12,
                lineHeight: 16,
                fontWeight: "600",
                color: tokens.t3,
                includeFontPadding: false,
              }}
            >
              协作目标
            </AppText>
            {swarm.goalTitle ? (
              <AppText
                style={{
                  fontSize: 15,
                  lineHeight: 21,
                  fontWeight: "600",
                  color: tokens.t1,
                  includeFontPadding: false,
                }}
              >
                {swarm.goalTitle}
              </AppText>
            ) : null}
            {swarm.goalLine && swarm.goalLine !== swarm.goalTitle ? (
              <AppText
                style={{
                  fontSize: 13,
                  lineHeight: 19,
                  color: tokens.t2,
                  includeFontPadding: false,
                }}
              >
                {swarm.goalLine}
              </AppText>
            ) : null}
          </View>
        );

      case "section":
        return (
          <View
            style={{
              paddingTop: 6,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
            }}
          >
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <AppText
                style={{
                  fontSize: 13,
                  lineHeight: 18,
                  fontWeight: "600",
                  color: tokens.t2,
                  includeFontPadding: false,
                }}
              >
                {item.title}
              </AppText>
              {item.meta ? (
                <AppText
                  style={{
                    fontSize: 11,
                    lineHeight: 15,
                    color: tokens.t3,
                    includeFontPadding: false,
                  }}
                >
                  {item.meta}
                </AppText>
              ) : null}
            </View>
            {item.actionLabel && item.onAction ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => undefined);
                  item.onAction?.();
                }}
                style={{
                  minHeight: MIN_TOUCH_TARGET_HEIGHT,
                  justifyContent: "center",
                  paddingHorizontal: 8,
                }}
                className="active:opacity-70"
              >
                <AppText
                  style={{
                    fontSize: 13,
                    lineHeight: 18,
                    fontWeight: "600",
                    color: tokens.lampText,
                    includeFontPadding: false,
                  }}
                >
                  {item.actionLabel}
                </AppText>
              </Pressable>
            ) : null}
          </View>
        );

      case "thread-group":
        return (
          <View style={[surface.cardStyle, { padding: 12, gap: 6 }]}>
            <AppText
              style={{
                fontSize: 14,
                lineHeight: 19,
                fontWeight: "600",
                color: tokens.t1,
                includeFontPadding: false,
              }}
            >
              {item.group.title}
            </AppText>
            {item.group.goal ? (
              <AppText
                style={{
                  fontSize: 12.5,
                  lineHeight: 18,
                  color: tokens.t2,
                  includeFontPadding: false,
                }}
              >
                {item.group.goal}
              </AppText>
            ) : null}
            {item.group.tasks.length > 0 ? (
              <View style={{ gap: 4, paddingTop: 2 }}>
                {item.group.tasks.map((taskId) => {
                  const desc = item.taskDescriptions.get(taskId);
                  return (
                    <AppText
                      key={taskId}
                      numberOfLines={2}
                      style={{
                        fontSize: 12,
                        lineHeight: 17,
                        color: tokens.t3,
                        includeFontPadding: false,
                      }}
                    >
                      · {desc ? `${taskId}: ${desc}` : taskId}
                    </AppText>
                  );
                })}
              </View>
            ) : null}
          </View>
        );

      case "task":
        return (
          <View style={[surface.cardStyle, { paddingHorizontal: 12, paddingVertical: 10, gap: 2 }]}>
            <AppText
              style={{
                fontSize: 13,
                lineHeight: 18,
                fontWeight: "600",
                color: tokens.t1,
                includeFontPadding: false,
              }}
            >
              {item.task.id}
            </AppText>
            {item.task.description ? (
              <AppText
                style={{
                  fontSize: 12.5,
                  lineHeight: 18,
                  color: tokens.t2,
                  includeFontPadding: false,
                }}
              >
                {item.task.description}
              </AppText>
            ) : null}
          </View>
        );

      case "member": {
        const { member } = item;
        const tone = resolveSwarmMemberToneColors(member, surface);
        const isFiltered = selectedAgent === member.name;
        const matchedMemberThread = matchSwarmThreadTarget(
          member.conversationId,
          props.threads,
          swarm.environmentId,
        );
        const copyMemberKey = `member-id:${member.name}`;
        const copied = copiedKey === copyMemberKey;

        return (
          <View
            style={[
              surface.cardStyle,
              {
                paddingHorizontal: 12,
                paddingVertical: 6,
                borderColor: isFiltered ? surface.accentBorderColor : tokens.line,
              },
            ]}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: isFiltered }}
                accessibilityLabel={
                  isFiltered ? `取消按 @${member.name} 筛选消息` : `按 @${member.name} 筛选消息`
                }
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => undefined);
                  setSelectedAgent((current) => (current === member.name ? null : member.name));
                }}
                style={{
                  flex: 1,
                  minWidth: 0,
                  minHeight: MIN_TOUCH_TARGET_HEIGHT,
                  justifyContent: "center",
                  gap: 2,
                }}
                className="active:opacity-70"
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <View
                    style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: tone.dot }}
                  />
                  <AppText
                    numberOfLines={1}
                    style={{
                      fontSize: 14,
                      lineHeight: 19,
                      fontWeight: "600",
                      color: tokens.t1,
                      includeFontPadding: false,
                    }}
                  >
                    @{member.name}
                  </AppText>
                  <View
                    style={{
                      borderRadius: 999,
                      paddingHorizontal: 7,
                      paddingVertical: 2,
                      backgroundColor: tone.bg,
                    }}
                  >
                    <AppText
                      style={{
                        fontSize: 11,
                        lineHeight: 14,
                        fontWeight: "600",
                        color: tone.fg,
                        includeFontPadding: false,
                      }}
                    >
                      {member.stateLabel}
                    </AppText>
                  </View>
                </View>
                <AppText
                  numberOfLines={1}
                  style={{
                    fontSize: 12,
                    lineHeight: 16,
                    color: tokens.t3,
                    includeFontPadding: false,
                  }}
                >
                  {[
                    member.role === "coordinator" ? "总控" : "执行成员",
                    member.model,
                    isFiltered ? "已按此成员过滤消息" : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </AppText>
              </Pressable>

              {matchedMemberThread ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`打开 @${member.name} 对话`}
                  onPress={() => {
                    void Haptics.selectionAsync().catch(() => undefined);
                    props.onClose();
                    props.onOpenThread(matchedMemberThread.environmentId, matchedMemberThread.id);
                  }}
                  style={{
                    minHeight: MIN_TOUCH_TARGET_HEIGHT,
                    paddingHorizontal: 10,
                    justifyContent: "center",
                    alignItems: "center",
                  }}
                  className="active:opacity-70"
                >
                  <AppText
                    style={{
                      fontSize: 12.5,
                      lineHeight: 17,
                      fontWeight: "600",
                      color: tokens.lampText,
                      includeFontPadding: false,
                    }}
                  >
                    进入对话
                  </AppText>
                </Pressable>
              ) : member.conversationId ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`复制 @${member.name} 会话 ID`}
                  onPress={() => void handleCopy(copyMemberKey, member.conversationId!)}
                  style={{
                    minHeight: MIN_TOUCH_TARGET_HEIGHT,
                    paddingHorizontal: 10,
                    justifyContent: "center",
                    alignItems: "center",
                  }}
                  className="active:opacity-70"
                >
                  <AppText
                    style={{
                      fontSize: 12.5,
                      lineHeight: 17,
                      fontWeight: "500",
                      color: copied ? tokens.lampText : tokens.t3,
                      includeFontPadding: false,
                    }}
                  >
                    {copied ? "已复制" : "复制 ID"}
                  </AppText>
                </Pressable>
              ) : null}
            </View>
          </View>
        );
      }

      case "empty-messages":
        return (
          <View style={[surface.cardStyle, { padding: 16, alignItems: "center" }]}>
            <AppText
              style={{ fontSize: 13, lineHeight: 18, color: tokens.t3, includeFontPadding: false }}
            >
              {selectedAgent !== null ? `@${selectedAgent} 暂无消息` : "暂无消息动态"}
            </AppText>
          </View>
        );

      case "message": {
        const { message } = item;
        const msgKey = `${swarm.swarmId}:${message.seq}`;
        const isLong = isLongMessage(message.text);
        const expanded = expandedMessageKeys[msgKey] === true;
        const copied = copiedKey === msgKey;
        return (
          <View style={[surface.cardStyle, { padding: 12, gap: 6 }]}>
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
              }}
            >
              <AppText
                numberOfLines={1}
                style={{
                  flex: 1,
                  minWidth: 0,
                  fontSize: 12.5,
                  lineHeight: 17,
                  fontWeight: "600",
                  color: tokens.t1,
                  includeFontPadding: false,
                }}
              >
                #{message.seq} @{message.agent}
              </AppText>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexShrink: 0 }}>
                {message.time ? (
                  <RNText
                    style={[
                      TABULAR_NUM_TEXT_STYLE,
                      { fontSize: 11.5, lineHeight: 16, color: tokens.t3 },
                    ]}
                  >
                    {message.time}
                  </RNText>
                ) : null}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={copied ? "已复制消息" : `复制 #${message.seq} 消息`}
                  onPress={() => void handleCopy(msgKey, message.text)}
                  hitSlop={10}
                  style={{
                    minHeight: 32,
                    paddingHorizontal: 8,
                    borderRadius: 999,
                    backgroundColor: tokens.seg,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 4,
                  }}
                  className="active:opacity-70"
                >
                  <SymbolView
                    name={copied ? "checkmark" : "doc.on.doc"}
                    size={11}
                    tintColor={copied ? tokens.lampText : tokens.t3}
                  />
                  <AppText
                    style={{
                      fontSize: 11.5,
                      lineHeight: 15,
                      fontWeight: "500",
                      color: copied ? tokens.lampText : tokens.t3,
                      includeFontPadding: false,
                    }}
                  >
                    {copied ? "已复制" : "复制"}
                  </AppText>
                </Pressable>
              </View>
            </View>

            {isLong ? (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded }}
                onPress={() => toggleMessage(msgKey)}
                style={{ gap: 4 }}
                className="active:opacity-80"
              >
                <AppText
                  numberOfLines={expanded ? undefined : MESSAGE_COLLAPSED_LINES}
                  selectable={expanded}
                  style={{
                    fontSize: 13,
                    lineHeight: 19,
                    color: tokens.t2,
                    includeFontPadding: false,
                  }}
                >
                  {message.text}
                </AppText>
                <View style={{ minHeight: 32, justifyContent: "center" }}>
                  <AppText
                    style={{
                      fontSize: 12,
                      lineHeight: 16,
                      fontWeight: "600",
                      color: tokens.lampText,
                      includeFontPadding: false,
                    }}
                  >
                    {expanded ? "收起全文" : "展开全文"}
                  </AppText>
                </View>
              </Pressable>
            ) : (
              <AppText
                selectable
                style={{
                  fontSize: 13,
                  lineHeight: 19,
                  color: tokens.t2,
                  includeFontPadding: false,
                }}
              >
                {message.text}
              </AppText>
            )}
          </View>
        );
      }
    }
  };

  return (
    <Sheet title={swarm.title} onClose={props.onClose}>
      {/* oxlint-disable-next-line t3code/require-registered-list-scroll -- rendered inside Sheet, not a header-owning screen */}
      <LegendList
        data={items}
        keyExtractor={(item) => item.key}
        renderItem={renderItem}
        extraData={{
          selectedAgent,
          showEndedMembers,
          expandedMessageKeys,
          copiedKey,
          isDark: surface.isDark,
        }}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{
          paddingHorizontal: BOARD_HORIZONTAL_INSET,
          paddingTop: 12,
          paddingBottom: 36,
          gap: 8,
        }}
        estimatedItemSize={82}
        drawDistance={360}
      />
    </Sheet>
  );
}
