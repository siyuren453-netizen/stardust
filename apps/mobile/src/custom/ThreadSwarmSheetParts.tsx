import { useGT } from "gt-react-native";
import { resolveProviderInstanceDisplayName } from "@t3tools/client-runtime/state/provider-instance-display";
import {
  PROVIDER_DISPLAY_NAMES,
  isProviderDriverKind,
  type ServerProvider,
} from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";

import { SymbolView } from "../components/ui/AppSymbol";
import { AppText } from "../components/ui/AppText";
import type { MobileThemeVariables } from "../lib/mobileTheme";
import { formatMobileModelDisplayName } from "../lib/modelOptions";
import {
  formatMobileSubagentStatusLabel,
  formatSwarmMemberPhaseLabel,
  isBoostSubagentEntry,
  type MobileSubagentStatusEntry,
  type MobileSwarmBoardSummary,
  type MobileSwarmMember,
  type MobileSwarmMessage,
} from "./threadSwarm";

const SWARM_MESSAGE_COLLAPSED_LINES = 4;
const SWARM_LONG_MESSAGE_CHAR_THRESHOLD = 96;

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

function humanizeInstanceSegment(value: string): string {
  return value
    .replace(/([a-z])([A-Z])/gu, "$1 $2")
    .replace(/[_-]+/gu, " ")
    .trim()
    .replace(/\b\w/gu, (char) => char.toUpperCase());
}

export function formatSwarmProviderInstanceLabel(
  instanceId: string | null | undefined,
  providers?: ReadonlyArray<Pick<ServerProvider, "instanceId" | "driver" | "displayName">>,
): string {
  const trimmed = instanceId?.trim();
  if (!trimmed) return "";
  const matched = providers?.find((candidate) => candidate.instanceId === trimmed);
  if (matched) {
    return resolveProviderInstanceDisplayName(matched);
  }
  const acpMatch = /^acpRegistry[:_](.+)$/u.exec(trimmed);
  if (acpMatch?.[1]) {
    return humanizeInstanceSegment(acpMatch[1]);
  }
  const colonIndex = trimmed.indexOf(":");
  if (colonIndex > 0) {
    const prefix = trimmed.slice(0, colonIndex);
    const suffix = trimmed.slice(colonIndex + 1);
    if (isProviderDriverKind(prefix)) {
      const driverLabel = PROVIDER_DISPLAY_NAMES[prefix] ?? humanizeInstanceSegment(prefix);
      const suffixLabel = humanizeInstanceSegment(suffix);
      return suffixLabel ? `${driverLabel} · ${suffixLabel}` : driverLabel;
    }
  }
  if (isProviderDriverKind(trimmed)) {
    return PROVIDER_DISPLAY_NAMES[trimmed] ?? humanizeInstanceSegment(trimmed);
  }
  return humanizeInstanceSegment(trimmed);
}

export function SwarmMemberCard(props: {
  readonly member: MobileSwarmMember;
  readonly runningGreen: string;
  readonly runningGreenBg: string;
  readonly themeVariables: MobileThemeVariables;
}) {
  const gt = useGT();
  const { member, runningGreen, runningGreenBg, themeVariables } = props;
  const status = formatSwarmMemberPhaseLabel(member);
  const statusLabel =
    status.tone === "running"
      ? gt("Running")
      : status.tone === "waiting"
        ? gt("Waiting")
        : status.tone === "killed"
          ? gt("Finished")
          : gt("Paused");
  const badgeColor =
    status.tone === "running"
      ? runningGreen
      : status.tone === "waiting"
        ? themeVariables["--color-primary-text"]
        : themeVariables["--color-foreground-muted"];
  const badgeBg =
    status.tone === "running"
      ? runningGreenBg
      : status.tone === "waiting"
        ? themeVariables["--color-inline-skill-background"]
        : themeVariables["--color-subtle"];
  const memberModelLabel = formatMobileModelDisplayName(member.model) ?? member.model;

  return (
    <View
      className="flex-row items-center justify-between gap-2 rounded-xl border border-border-subtle bg-card px-3 py-2"
      style={{ borderWidth: StyleSheet.hairlineWidth }}
    >
      <View className="min-w-0 flex-1 gap-0.5">
        <View className="flex-row items-center gap-1.5">
          <View
            style={{
              width: 3,
              height: 11,
              borderRadius: 1.5,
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
        {memberModelLabel ? (
          <AppText textRole="micro" numberOfLines={1} className="text-foreground-secondary">
            {memberModelLabel}
          </AppText>
        ) : null}
      </View>
      <View className="rounded-full px-2 py-0.5" style={{ backgroundColor: badgeBg }}>
        <AppText textRole="micro" className="font-t3-medium" style={{ color: badgeColor }}>
          {statusLabel}
        </AppText>
      </View>
    </View>
  );
}

export function SwarmSubagentEntryCard(props: {
  readonly entry: MobileSubagentStatusEntry;
  readonly providers?: ReadonlyArray<Pick<ServerProvider, "instanceId" | "driver" | "displayName">>;
  readonly runningGreen: string;
  readonly runningGreenBg: string;
  readonly themeVariables: MobileThemeVariables;
  readonly onOpenThread: (childThreadId: string) => void;
}) {
  const gt = useGT();
  const { entry, providers, runningGreen, runningGreenBg, themeVariables, onOpenThread } = props;
  const statusInfo = formatMobileSubagentStatusLabel(entry.status);
  const lowerStatus = entry.status.trim().toLowerCase();
  const statusLabel =
    statusInfo.tone === "running"
      ? gt("Running")
      : statusInfo.tone === "waiting"
        ? gt("Waiting")
        : statusInfo.tone === "error"
          ? lowerStatus === "cancelled" || lowerStatus === "interrupted" || lowerStatus === "killed"
            ? gt("Stopped")
            : gt("Failed")
          : gt("Completed");
  const originLabel = isBoostSubagentEntry(entry)
    ? "/boost"
    : entry.origin === "swarm"
      ? "Swarm"
      : gt("Subagent");
  const providerLabel = formatSwarmProviderInstanceLabel(entry.providerInstanceId, providers);
  const indentLeft = Math.min(3, Math.max(0, entry.depth - 1)) * 14;
  const statusColor =
    statusInfo.tone === "running"
      ? runningGreen
      : statusInfo.tone === "waiting"
        ? themeVariables["--color-warning-foreground"]
        : statusInfo.tone === "error"
          ? themeVariables["--color-danger-foreground"]
          : themeVariables["--color-foreground-muted"];
  const statusBg =
    statusInfo.tone === "running"
      ? runningGreenBg
      : statusInfo.tone === "waiting"
        ? themeVariables["--color-warning"]
        : statusInfo.tone === "error"
          ? themeVariables["--color-danger"]
          : themeVariables["--color-subtle"];
  const title = entry.title || entry.role || entry.subagentId;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt("Open subagent thread {title}", { title })}
      onPress={() => onOpenThread(entry.childThreadId)}
      className="flex-row items-center justify-between gap-2 rounded-xl border border-border-subtle bg-card px-3 py-2.5 active:opacity-75"
      style={{ borderWidth: StyleSheet.hairlineWidth, marginLeft: indentLeft }}
    >
      <View className="min-w-0 flex-1 gap-0.5">
        <View className="flex-row items-center gap-1.5">
          <View
            style={{
              width: 3,
              height: 11,
              borderRadius: 1.5,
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
            providerLabel,
          ]
            .filter(Boolean)
            .join(" · ")}
        </AppText>
      </View>
      <View className="shrink-0 flex-row items-center gap-1.5">
        <View className="rounded-full px-2 py-0.5" style={{ backgroundColor: statusBg }}>
          <AppText textRole="micro" className="font-t3-medium" style={{ color: statusColor }}>
            {statusLabel}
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

export function SwarmMessageCard(props: {
  readonly swarmId: string;
  readonly entry: MobileSwarmMessage;
  readonly isExpanded: boolean;
  readonly isCopied: boolean;
  readonly onCopy: (messageKey: string, text: string) => void;
  readonly onToggleExpanded: (messageKey: string) => void;
}) {
  const gt = useGT();
  const { swarmId, entry, isExpanded, isCopied, onCopy, onToggleExpanded } = props;
  const messageKey = `${swarmId}:${entry.seq}`;
  const isLong = isLongSwarmMessage(entry.text);
  const collapsedLines = isExpanded ? undefined : SWARM_MESSAGE_COLLAPSED_LINES;
  const toggleHintLabel = isExpanded ? gt("Collapse") : gt("Show full message");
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
            accessibilityLabel={
              isCopied ? gt("Message copied") : gt("Copy message #{seq}", { seq: entry.seq })
            }
            onPress={() => onCopy(messageKey, entry.text)}
            hitSlop={6}
            className="flex-row items-center gap-1 rounded-full bg-subtle px-2 py-0.5 active:opacity-70"
          >
            <SymbolView name={copyIconName} size={11} tintColorClassName={copyIconTint} />
            <AppText textRole="micro" className={copyTextClass}>
              {isCopied ? gt("Copied") : gt("Copy", { $context: "verb, copies text" })}
            </AppText>
          </Pressable>
        </View>
      </View>
      {isLong ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={isExpanded ? gt("Collapse message body") : gt("Expand full message")}
          accessibilityState={{ expanded: isExpanded }}
          onPress={() => onToggleExpanded(messageKey)}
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
        <AppText textRole="caption" selectable className="leading-5 text-foreground-secondary">
          {entry.text}
        </AppText>
      )}
    </View>
  );
}

export function SwarmHistoryBoardRow(props: {
  readonly board: MobileSwarmBoardSummary;
  readonly selected: boolean;
  readonly mutedDotColor: string;
  readonly selectedBgColor: string;
  readonly onSelect: (swarmId: string) => void;
}) {
  const gt = useGT();
  const { board, selected, mutedDotColor, selectedBgColor, onSelect } = props;

  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => {
        void Haptics.selectionAsync();
        onSelect(board.swarmId);
      }}
      className="flex-row items-center justify-between gap-2 rounded-xl border border-border-subtle bg-card px-3 py-2 active:opacity-75"
      style={{
        borderWidth: StyleSheet.hairlineWidth,
        ...(selected ? { backgroundColor: selectedBgColor } : null),
      }}
    >
      <View className="min-w-0 flex-1 flex-row items-center gap-2">
        <View
          style={{
            width: 3,
            height: 11,
            borderRadius: 1.5,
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
      <AppText textRole="micro" className="shrink-0 tabular-nums text-foreground-secondary">
        {gt("{members} members · {messages} messages", {
          members: board.counts.totalMembers,
          messages: board.counts.messageCount,
        })}
      </AppText>
    </Pressable>
  );
}

export function ThreadSwarmSheetHeader(props: {
  readonly activeBoard: MobileSwarmBoardSummary | null;
  readonly activeBoardIsLive: boolean;
  readonly liveBoard: MobileSwarmBoardSummary | null;
  readonly activeBoards: ReadonlyArray<MobileSwarmBoardSummary>;
  readonly totalSubagentCount: number;
  readonly runningSubagentCount: number;
  readonly dotColor: string;
  readonly pillBg: string;
  readonly borderSubtleColor: string;
  readonly onSelectBoard: (swarmId: string) => void;
  readonly onRefresh: () => void;
}) {
  const gt = useGT();
  const {
    activeBoard,
    activeBoardIsLive,
    liveBoard,
    activeBoards,
    totalSubagentCount,
    runningSubagentCount,
    dotColor,
    pillBg,
    borderSubtleColor,
    onSelectBoard,
    onRefresh,
  } = props;

  return (
    <View className="gap-3 pb-2">
      <View className="flex-row items-center justify-between gap-2">
        <AppText textRole="caption" className="min-w-0 flex-1 text-foreground-muted">
          {activeBoard === null
            ? totalSubagentCount > 0
              ? gt(
                  "{total, plural, one {{total} subtask · {running} running} other {{total} subtasks · {running} running}}",
                  { total: totalSubagentCount, running: runningSubagentCount },
                )
              : gt("No active collaboration team")
            : activeBoardIsLive
              ? gt("{running} running · {active} active · {messages} messages", {
                  running: activeBoard.counts.runningMembers,
                  active: activeBoard.counts.activeMembers,
                  messages: activeBoard.counts.messageCount,
                })
              : gt("Read-only review · Completed · {members} members · {messages} messages", {
                  members: activeBoard.counts.totalMembers,
                  messages: activeBoard.counts.messageCount,
                })}
        </AppText>
        <View className="flex-row items-center gap-1.5">
          {!activeBoardIsLive && liveBoard ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt("Back to active collaboration")}
              onPress={() => {
                void Haptics.selectionAsync();
                onSelectBoard(liveBoard.swarmId);
              }}
              hitSlop={6}
              className="rounded-full border border-border-subtle bg-card px-2.5 py-1 active:opacity-70"
            >
              <AppText textRole="micro" className="font-t3-medium text-foreground">
                {gt("Back to active")}
              </AppText>
            </Pressable>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("Refresh Swarm board")}
            onPress={onRefresh}
            hitSlop={6}
            className="flex-row items-center gap-1 rounded-full border border-border-subtle bg-card px-2.5 py-1 active:opacity-70"
          >
            <SymbolView name="arrow.clockwise" size={12} tintColorClassName="accent-icon-muted" />
            <AppText textRole="micro" className="font-t3-medium text-foreground-muted">
              {gt("Refresh")}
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
                onPress={() => onSelectBoard(board.swarmId)}
                className="rounded-full border px-2.5 py-1 active:opacity-75"
                style={{
                  borderWidth: StyleSheet.hairlineWidth,
                  borderColor: selected ? dotColor : borderSubtleColor,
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
}
