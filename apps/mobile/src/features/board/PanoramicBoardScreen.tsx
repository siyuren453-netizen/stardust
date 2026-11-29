/* oxlint-disable t3code/no-untranslated-copy -- custom mobile panoramic board screen intentionally renders concise Chinese UI copy */
import type { EnvironmentId } from "@t3tools/contracts";
import { useIsFocused } from "@react-navigation/native";
import * as Option from "effect/Option";
import { useEffect, useMemo, useState } from "react";
import {
  AppState,
  Keyboard,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  View,
  type ViewStyle,
} from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText, AppTextInput } from "../../components/ui/AppText";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { useBarOverlap, useContentBottomInset } from "../../components/ui/useBarInset";
import {
  resolveCustomServerConnectionFromPrepared,
  type CustomServerConnection,
} from "../../custom/customHttp";
import {
  buildPanoramicBoard,
  fetchSwarmBoardsSnapshot,
  formatBoardRelativeTime,
  formatSwarmMemberSummary,
  partitionSwarmBoards,
  type BoardBucket,
  type BoardChildItem,
  type BoardDelegationTree,
  type BoardItem,
  type BoardRange,
  type BoardRelationKind,
  type BoardStatus,
  type BoardSwarmMember,
  type BoardSwarmSummary,
} from "../../custom/panoramicBoard";
import { useReduceMotionEnabled } from "../../lib/appState";
import { cn } from "../../lib/cn";
import { useProjects, useThreadShells } from "../../state/entities";
import { useEnvironments } from "../../state/environments";
import { usePreparedConnection } from "../../state/session";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { useWorkspaceTabs } from "../layout/workspace/WorkspaceTabsContext";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { RainyWindowBackground } from "../threads/RainyWindowBackground";

type BoardSegment = "tasks" | "collaboration";

const RANGE_OPTIONS: readonly {
  readonly value: BoardRange;
  readonly label: string;
  readonly shortLabel: string;
}[] = [
  { value: "today", label: "今天", shortLabel: "今天" },
  { value: "7d", label: "近 7 天", shortLabel: "7天" },
  { value: "30d", label: "近 30 天", shortLabel: "30天" },
  { value: "all", label: "全部时间", shortLabel: "全部" },
];

const RELATION_LABELS: Readonly<Record<BoardRelationKind, string>> = {
  subagent: "子代理",
  delegated: "交办任务",
  side_chat: "侧边对话",
  workflow_step: "流程步骤",
  assistant_conversation: "助手对话",
};

const SWARM_POLL_INTERVAL_MS = 4_000;

interface BoardCardSurface {
  readonly isRainyWindow: boolean;
  readonly isDark: boolean;
  readonly cardStyle: ViewStyle | undefined;
  readonly subtleCardStyle: ViewStyle | undefined;
  readonly inputStyle: ViewStyle | undefined;
  readonly pillStyle: ViewStyle | undefined;
}

function resolveCardSurface(isRainyWindow: boolean, isDark: boolean): BoardCardSurface {
  if (!isRainyWindow) {
    return {
      isRainyWindow: false,
      isDark,
      cardStyle: undefined,
      subtleCardStyle: undefined,
      inputStyle: undefined,
      pillStyle: undefined,
    };
  }
  return {
    isRainyWindow: true,
    isDark,
    cardStyle: {
      backgroundColor: isDark ? "#181B33D8" : "#F6F2EAD8",
      borderColor: isDark ? "rgba(165, 178, 225, 0.2)" : "rgba(120, 108, 92, 0.16)",
    },
    subtleCardStyle: {
      backgroundColor: isDark ? "#1F2342C8" : "#EFE8DBC8",
      borderColor: isDark ? "rgba(165, 178, 225, 0.16)" : "rgba(120, 108, 92, 0.14)",
    },
    inputStyle: {
      backgroundColor: isDark ? "#181B33CC" : "#F6F2EACC",
      borderColor: isDark ? "rgba(165, 178, 225, 0.22)" : "rgba(120, 108, 92, 0.18)",
    },
    pillStyle: {
      backgroundColor: isDark ? "#1B1F3ACC" : "#F3EDE2CC",
      borderColor: isDark ? "rgba(165, 178, 225, 0.18)" : "rgba(120, 108, 92, 0.16)",
    },
  };
}

function statusColors(status: BoardStatus, isDark: boolean) {
  switch (status) {
    case "running":
      return {
        dot: "#10B981",
        badgeBg: isDark ? "rgba(16, 185, 129, 0.18)" : "rgba(16, 185, 129, 0.12)",
        badgeText: isDark ? "#6EE7B7" : "#047857",
        activeBorder: isDark ? "rgba(16, 185, 129, 0.48)" : "rgba(16, 185, 129, 0.42)",
      };
    case "needs_you":
      return {
        dot: "#F59E0B",
        badgeBg: isDark ? "rgba(245, 158, 11, 0.18)" : "rgba(245, 158, 11, 0.13)",
        badgeText: isDark ? "#FCD34D" : "#B45309",
        activeBorder: isDark ? "rgba(245, 158, 11, 0.5)" : "rgba(217, 119, 6, 0.42)",
      };
    case "error":
      return {
        dot: "#EF4444",
        badgeBg: isDark ? "rgba(239, 68, 68, 0.18)" : "rgba(239, 68, 68, 0.12)",
        badgeText: isDark ? "#FCA5A5" : "#B91C1C",
        activeBorder: isDark ? "rgba(239, 68, 68, 0.5)" : "rgba(220, 38, 38, 0.42)",
      };
    case "done":
      return {
        dot: isDark ? "#94A3B8" : "#64748B",
        badgeBg: isDark ? "rgba(148, 163, 184, 0.14)" : "rgba(100, 116, 139, 0.1)",
        badgeText: isDark ? "#CBD5E1" : "#475569",
        activeBorder: isDark ? "rgba(148, 163, 184, 0.42)" : "rgba(100, 116, 139, 0.36)",
      };
  }
}

function PulseStatusDot(props: {
  readonly color: string;
  readonly pulsing: boolean;
  readonly size?: number | undefined;
}) {
  const size = props.size ?? 7;
  const reduceMotion = useReduceMotionEnabled();
  const shouldPulse = props.pulsing && !reduceMotion;
  const progress = useSharedValue(0);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives a Reanimated shared value pulse for active running indicators without React state updates
  useEffect(() => {
    if (!shouldPulse) {
      cancelAnimation(progress);
      progress.value = 0;
      return;
    }
    progress.value = 0;
    progress.value = withRepeat(
      withTiming(1, { duration: 1500, easing: Easing.out(Easing.ease) }),
      -1,
      false,
    );
    return () => {
      cancelAnimation(progress);
    };
  }, [progress, shouldPulse]);

  const haloStyle = useAnimatedStyle(() => ({
    opacity: shouldPulse ? (1 - progress.value) * 0.5 : 0,
    transform: [{ scale: shouldPulse ? 1 + progress.value * 1.45 : 1 }],
  }));

  return (
    <View style={{ width: size + 5, height: size + 5 }} className="items-center justify-center">
      {shouldPulse ? (
        <Animated.View
          pointerEvents="none"
          style={[
            {
              position: "absolute",
              width: size,
              height: size,
              borderRadius: size / 2,
              backgroundColor: props.color,
            },
            haloStyle,
          ]}
        />
      ) : null}
      <View
        style={{
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: props.color,
        }}
      />
    </View>
  );
}

function StatusFilterPill(props: {
  readonly label: string;
  readonly count: number;
  readonly dotColor?: string | undefined;
  readonly selected: boolean;
  readonly surface: BoardCardSurface;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${props.label} ${props.count} 项`}
      accessibilityState={{ selected: props.selected }}
      onPress={props.onPress}
      className={cn(
        "h-[34px] flex-row items-center gap-1.5 rounded-full border px-3 active:opacity-75",
        props.selected
          ? "border-primary bg-primary"
          : !props.surface.isRainyWindow && "border-border-subtle bg-card",
      )}
      style={!props.selected ? props.surface.pillStyle : undefined}
    >
      {props.dotColor ? (
        <View
          style={{
            width: 6,
            height: 6,
            borderRadius: 3,
            backgroundColor: props.selected ? "#FFFFFF" : props.dotColor,
          }}
        />
      ) : null}
      <AppText
        textRole="caption"
        className={cn(
          "font-t3-medium",
          props.selected ? "text-primary-foreground" : "text-foreground-secondary",
        )}
      >
        {props.label}
      </AppText>
      <AppText
        textRole="caption"
        className={cn(
          "font-t3-semibold tabular-nums",
          props.selected ? "text-primary-foreground" : "text-foreground",
        )}
      >
        {props.count}
      </AppText>
    </Pressable>
  );
}

function CompactFilterPill(props: {
  readonly label: string;
  readonly count?: number | undefined;
  readonly selected: boolean;
  readonly surface: BoardCardSurface;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.count !== undefined ? `${props.label} ${props.count}` : props.label}
      accessibilityState={{ selected: props.selected }}
      onPress={props.onPress}
      className={cn(
        "h-[30px] flex-row items-center gap-1 rounded-full border px-2.5 active:opacity-75",
        props.selected
          ? "border-primary bg-primary"
          : !props.surface.isRainyWindow && "border-border-subtle bg-subtle",
      )}
      style={!props.selected ? props.surface.pillStyle : undefined}
    >
      <AppText
        textRole="micro"
        numberOfLines={1}
        className={cn(
          "max-w-[130px] font-t3-medium",
          props.selected ? "text-primary-foreground" : "text-foreground-muted",
        )}
      >
        {props.label}
      </AppText>
      {props.count !== undefined ? (
        <AppText
          textRole="micro"
          className={cn(
            "tabular-nums",
            props.selected ? "text-primary-foreground/85" : "text-foreground-tertiary",
          )}
        >
          {props.count}
        </AppText>
      ) : null}
    </Pressable>
  );
}

function BoardTaskCard(props: {
  readonly item: BoardItem;
  readonly nowMs: number;
  readonly surface: BoardCardSurface;
  readonly onOpenThread: (environmentId: EnvironmentId, threadId: string) => void;
}) {
  const { item, surface } = props;
  const palette = statusColors(item.status, surface.isDark);
  const relativeTime = formatBoardRelativeTime(
    new Date(item.effectiveUpdatedAtMs).toISOString(),
    props.nowMs,
  );
  const childCount = item.childItems.length;
  const errorText = item.thread.runtime?.lastError?.trim() ?? "";

  const metaParts: string[] = [item.projectName];
  if (item.modelLabel) {
    metaParts.push(item.modelLabel);
  }
  if (childCount > 0) {
    metaParts.push(
      item.activeChildren > 0
        ? `${childCount} 子任务 (${item.activeChildren} 运行中)`
        : `${childCount} 子任务`,
    );
  }
  const metaLine = metaParts.join(" · ");

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`打开任务 ${item.thread.title}，状态${item.statusLabel}`}
      onPress={() => props.onOpenThread(item.thread.environmentId, item.thread.id)}
      className={cn(
        "gap-1.5 rounded-xl border px-3.5 py-2.5 active:opacity-80",
        !surface.isRainyWindow && "border-border-subtle bg-card",
      )}
      style={[
        surface.cardStyle,
        item.status === "running" || item.status === "needs_you"
          ? { borderColor: palette.activeBorder }
          : undefined,
      ]}
    >
      <View className="flex-row items-center gap-2">
        <PulseStatusDot color={palette.dot} pulsing={item.status === "running"} size={7} />
        <AppText
          textRole="body"
          numberOfLines={1}
          className="min-w-0 flex-1 font-t3-semibold text-foreground"
        >
          {item.thread.title}
        </AppText>
        <View
          className="shrink-0 rounded-full px-2 py-0.5"
          style={{ backgroundColor: palette.badgeBg }}
        >
          <AppText textRole="micro" className="font-t3-medium" style={{ color: palette.badgeText }}>
            {item.statusLabel}
          </AppText>
        </View>
      </View>

      <View className="flex-row items-center justify-between gap-2 pl-[19px]">
        <AppText
          textRole="micro"
          numberOfLines={1}
          className="min-w-0 flex-1 text-foreground-muted"
        >
          {metaLine}
        </AppText>
        {relativeTime.length > 0 ? (
          <AppText textRole="micro" className="shrink-0 tabular-nums text-foreground-tertiary">
            {relativeTime}
          </AppText>
        ) : null}
      </View>

      {item.status === "error" && errorText.length > 0 ? (
        <View className="ml-[19px] rounded-lg bg-danger px-2.5 py-1">
          <AppText textRole="micro" numberOfLines={1} className="text-danger-foreground">
            {errorText}
          </AppText>
        </View>
      ) : null}
    </Pressable>
  );
}

function DelegationChildRow(props: {
  readonly child: BoardChildItem;
  readonly nowMs: number;
  readonly surface: BoardCardSurface;
  readonly onOpenThread: (environmentId: EnvironmentId, threadId: string) => void;
}) {
  const { child, surface } = props;
  const palette = statusColors(child.status, surface.isDark);
  const indent = Math.min(child.depth - 1, 2) * 12;
  const relativeTime = formatBoardRelativeTime(
    new Date(child.updatedAtMs).toISOString(),
    props.nowMs,
  );
  const metaParts = [RELATION_LABELS[child.relation]];
  if (child.modelLabel) metaParts.push(child.modelLabel);
  if (relativeTime.length > 0) metaParts.push(relativeTime);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`打开子任务 ${child.thread.title}，状态${child.statusLabel}`}
      onPress={() => props.onOpenThread(child.thread.environmentId, child.thread.id)}
      className={cn(
        "flex-row items-center gap-2 rounded-xl border px-3 py-2 active:opacity-80",
        !surface.isRainyWindow && "border-border-subtle bg-subtle",
      )}
      style={[surface.subtleCardStyle, indent > 0 ? { marginLeft: indent } : undefined]}
    >
      <PulseStatusDot color={palette.dot} pulsing={child.status === "running"} size={6} />
      <View className="min-w-0 flex-1">
        <AppText textRole="footnote" numberOfLines={1} className="font-t3-medium text-foreground">
          {child.thread.title}
        </AppText>
        <AppText textRole="micro" numberOfLines={1} className="text-foreground-muted">
          {metaParts.join(" · ")}
        </AppText>
      </View>
      <View className="rounded-full px-2 py-0.5" style={{ backgroundColor: palette.badgeBg }}>
        <AppText textRole="micro" className="font-t3-medium" style={{ color: palette.badgeText }}>
          {child.statusLabel}
        </AppText>
      </View>
      <SymbolView name="chevron.right" size={11} tintColorClassName="accent-chevron" />
    </Pressable>
  );
}

function DelegationTreeCard(props: {
  readonly tree: BoardDelegationTree;
  readonly nowMs: number;
  readonly surface: BoardCardSurface;
  readonly onOpenThread: (environmentId: EnvironmentId, threadId: string) => void;
}) {
  const { tree, surface } = props;
  const [expandedAll, setExpandedAll] = useState(false);
  const rootPalette = statusColors(tree.root.status, surface.isDark);
  const visibleChildren =
    expandedAll || tree.children.length <= 3 ? tree.children : tree.children.slice(0, 3);
  const hiddenCount = tree.children.length - visibleChildren.length;

  return (
    <View
      className={cn(
        "gap-2 rounded-xl border p-3",
        !surface.isRainyWindow && "border-border-subtle bg-card",
      )}
      style={[
        surface.cardStyle,
        tree.runningChildren > 0 ? { borderColor: rootPalette.activeBorder } : undefined,
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`打开父任务 ${tree.root.thread.title}`}
        onPress={() => props.onOpenThread(tree.root.thread.environmentId, tree.root.thread.id)}
        className="flex-row items-center gap-2 active:opacity-75"
      >
        <PulseStatusDot color={rootPalette.dot} pulsing={tree.root.status === "running"} size={7} />
        <View className="min-w-0 flex-1">
          <AppText textRole="body" numberOfLines={1} className="font-t3-semibold text-foreground">
            {tree.root.thread.title}
          </AppText>
          <AppText textRole="micro" numberOfLines={1} className="text-foreground-muted">
            {tree.root.projectName} · {tree.totalChildren} 子任务
            {tree.runningChildren > 0 ? ` · ${tree.runningChildren} 运行中` : ""}
            {tree.needsYouChildren > 0 ? ` · ${tree.needsYouChildren} 待确认` : ""}
          </AppText>
        </View>
        <View className="rounded-full px-2 py-0.5" style={{ backgroundColor: rootPalette.badgeBg }}>
          <AppText
            textRole="micro"
            className="font-t3-medium"
            style={{ color: rootPalette.badgeText }}
          >
            {tree.root.statusLabel}
          </AppText>
        </View>
        <SymbolView name="chevron.right" size={12} tintColorClassName="accent-chevron" />
      </Pressable>

      <View className="gap-1.5 border-l-2 border-border pl-2.5">
        {visibleChildren.map((child) => (
          <DelegationChildRow
            key={child.threadKey}
            child={child}
            nowMs={props.nowMs}
            surface={surface}
            onOpenThread={props.onOpenThread}
          />
        ))}
        {hiddenCount > 0 || (expandedAll && tree.children.length > 3) ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => setExpandedAll((current) => !current)}
            className="self-start py-0.5 active:opacity-65"
          >
            <AppText textRole="micro" className="font-t3-medium text-primary-text">
              {expandedAll ? "收起部分子任务" : `展开其余 ${hiddenCount} 个子任务`}
            </AppText>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

function SwarmMemberBadge(props: {
  readonly member: BoardSwarmMember;
  readonly surface: BoardCardSurface;
}) {
  const { member, surface } = props;
  const memberStatus: BoardStatus =
    member.state === "running" ? "running" : member.state === "waiting" ? "needs_you" : "done";
  const palette = statusColors(memberStatus, surface.isDark);
  const ended = member.state === "killed" || member.state === "stopped";

  return (
    <View
      className={cn(
        "flex-row items-center gap-1 rounded-full border px-2 py-0.5",
        !surface.isRainyWindow && "border-border-subtle bg-subtle",
        ended && "opacity-65",
      )}
      style={[
        surface.subtleCardStyle,
        member.state === "running" ? { borderColor: palette.activeBorder } : undefined,
      ]}
    >
      <View
        style={{
          width: 6,
          height: 6,
          borderRadius: 3,
          backgroundColor: palette.dot,
        }}
      />
      <AppText
        textRole="micro"
        numberOfLines={1}
        className={cn(
          "max-w-[120px]",
          ended ? "text-foreground-muted" : "font-t3-medium text-foreground",
        )}
      >
        @{member.name}
      </AppText>
    </View>
  );
}

function ActiveSwarmCard(props: {
  readonly swarm: BoardSwarmSummary;
  readonly nowMs: number;
  readonly surface: BoardCardSurface;
}) {
  const { swarm, surface } = props;
  const [showAllMembers, setShowAllMembers] = useState(false);
  const hasRunning = swarm.runningMembers > 0;
  const runningPalette = statusColors("running", surface.isDark);
  const waitingPalette = statusColors("needs_you", surface.isDark);
  const headerPalette = hasRunning ? runningPalette : waitingPalette;
  const updatedLabel = formatBoardRelativeTime(swarm.updatedAt, props.nowMs);
  const summaryText = formatSwarmMemberSummary(swarm);

  const liveMembers = swarm.members.filter(
    (member) => member.state === "running" || member.state === "waiting",
  );
  const endedMembers = swarm.members.filter(
    (member) => member.state === "killed" || member.state === "stopped",
  );
  const displayedMembers = showAllMembers ? swarm.members : liveMembers;

  return (
    <View
      className={cn(
        "gap-2 rounded-xl border p-3.5",
        !surface.isRainyWindow && "border-border-subtle bg-card",
      )}
      style={[
        surface.cardStyle,
        hasRunning ? { borderColor: runningPalette.activeBorder } : undefined,
      ]}
    >
      <View className="flex-row items-center justify-between gap-2">
        <View className="min-w-0 flex-1 flex-row items-center gap-2">
          <PulseStatusDot color={headerPalette.dot} pulsing={hasRunning} size={8} />
          <AppText
            textRole="body"
            numberOfLines={1}
            className="min-w-0 flex-1 font-t3-semibold text-foreground"
          >
            {swarm.title}
          </AppText>
        </View>
        <View
          className="shrink-0 rounded-full px-2 py-0.5"
          style={{ backgroundColor: headerPalette.badgeBg }}
        >
          <AppText
            textRole="micro"
            className="font-t3-medium tabular-nums"
            style={{ color: headerPalette.badgeText }}
          >
            {hasRunning ? `${swarm.runningMembers} 运行中` : "协作中"}
          </AppText>
        </View>
      </View>

      {swarm.goalTitle || swarm.goalLine ? (
        <AppText textRole="caption" numberOfLines={1} className="text-foreground-secondary">
          {swarm.goalTitle ?? swarm.goalLine}
        </AppText>
      ) : null}

      <View className="flex-row items-center justify-between gap-2">
        <AppText textRole="micro" className="tabular-nums text-foreground-muted">
          {summaryText}
        </AppText>
        {endedMembers.length > 0 ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => setShowAllMembers((current) => !current)}
            hitSlop={6}
            className="active:opacity-65"
          >
            <AppText textRole="micro" className="font-t3-medium text-primary-text">
              {showAllMembers ? "收起已结束" : `查看全部成员 (${swarm.members.length})`}
            </AppText>
          </Pressable>
        ) : null}
      </View>

      {displayedMembers.length > 0 ? (
        <View className="flex-row flex-wrap gap-1.5">
          {displayedMembers.map((member) => (
            <SwarmMemberBadge
              key={`${swarm.swarmId}:${member.name}`}
              member={member}
              surface={surface}
            />
          ))}
        </View>
      ) : null}

      {swarm.latestMessage ? (
        <View
          className={cn(
            "gap-0.5 rounded-lg border px-2.5 py-2",
            !surface.isRainyWindow && "border-border-subtle bg-subtle",
          )}
          style={surface.subtleCardStyle}
        >
          <View className="flex-row items-center justify-between gap-2">
            <AppText textRole="micro" className="font-t3-medium text-foreground-muted">
              @{swarm.latestMessage.agent}
            </AppText>
            {updatedLabel.length > 0 ? (
              <AppText textRole="micro" className="tabular-nums text-foreground-tertiary">
                {updatedLabel}
              </AppText>
            ) : null}
          </View>
          <AppText textRole="caption" numberOfLines={2} className="text-foreground">
            {swarm.latestMessage.text}
          </AppText>
        </View>
      ) : null}
    </View>
  );
}

function CompletedSwarmRow(props: {
  readonly swarm: BoardSwarmSummary;
  readonly nowMs: number;
  readonly surface: BoardCardSurface;
  readonly isLast: boolean;
}) {
  const { swarm, surface } = props;
  const [expanded, setExpanded] = useState(false);
  const [showMembers, setShowMembers] = useState(false);
  const donePalette = statusColors("done", surface.isDark);
  const updatedLabel = formatBoardRelativeTime(swarm.updatedAt, props.nowMs);
  const summaryText = formatSwarmMemberSummary(swarm);

  return (
    <View className={cn(!props.isLast && "border-b border-border-subtle")}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        accessibilityLabel={`${swarm.title}，共 ${swarm.totalMembers} 人`}
        onPress={() => setExpanded((current) => !current)}
        className="flex-row items-center gap-2 px-3.5 py-2.5 active:opacity-75"
      >
        <View
          style={{
            width: 6,
            height: 6,
            borderRadius: 3,
            backgroundColor: donePalette.dot,
          }}
        />
        <AppText
          textRole="footnote"
          numberOfLines={1}
          className="min-w-0 flex-1 font-t3-medium text-foreground"
        >
          {swarm.title}
        </AppText>
        <AppText textRole="micro" className="shrink-0 tabular-nums text-foreground-tertiary">
          {swarm.totalMembers} 人{updatedLabel.length > 0 ? ` · ${updatedLabel}` : ""}
        </AppText>
        <SymbolView
          name={expanded ? "chevron.down" : "chevron.right"}
          size={11}
          tintColorClassName="accent-chevron"
        />
      </Pressable>

      {expanded ? (
        <View className="gap-2 px-3.5 pb-3 pl-[26px]">
          {swarm.goalTitle || swarm.goalLine ? (
            <AppText textRole="caption" numberOfLines={2} className="text-foreground-secondary">
              {swarm.goalTitle ?? swarm.goalLine}
            </AppText>
          ) : null}

          <View className="flex-row items-center justify-between gap-2">
            <AppText textRole="micro" className="tabular-nums text-foreground-muted">
              {summaryText}
            </AppText>
            {swarm.members.length > 0 ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => setShowMembers((current) => !current)}
                hitSlop={6}
                className="active:opacity-65"
              >
                <AppText textRole="micro" className="font-t3-medium text-primary-text">
                  {showMembers ? "收起成员" : `查看全部成员 (${swarm.members.length})`}
                </AppText>
              </Pressable>
            ) : null}
          </View>

          {showMembers && swarm.members.length > 0 ? (
            <View className="flex-row flex-wrap gap-1.5">
              {swarm.members.map((member) => (
                <SwarmMemberBadge
                  key={`${swarm.swarmId}:${member.name}`}
                  member={member}
                  surface={surface}
                />
              ))}
            </View>
          ) : null}

          {swarm.latestMessage ? (
            <View
              className={cn(
                "gap-0.5 rounded-lg border px-2.5 py-2",
                !surface.isRainyWindow && "border-border-subtle bg-subtle",
              )}
              style={surface.subtleCardStyle}
            >
              <AppText textRole="micro" className="font-t3-medium text-foreground-muted">
                最后动态 · @{swarm.latestMessage.agent}
              </AppText>
              <AppText textRole="caption" numberOfLines={2} className="text-foreground-secondary">
                {swarm.latestMessage.text}
              </AppText>
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

interface SwarmPollState {
  readonly connectionKey: string | null;
  readonly boards: readonly BoardSwarmSummary[];
  readonly loading: boolean;
  readonly error: string | null;
}

export function PanoramicBoardScreen() {
  const isFocused = useIsFocused();
  const insets = useSafeAreaInsets();
  const barOverlap = useBarOverlap();
  const contentBottomInset = useContentBottomInset();
  const workspace = useWorkspaceTabs();
  const selectDetail = useSelectWorkspaceDetail();
  const { themeId, themeAppearance } = useAppearancePreferences();
  const { environments } = useEnvironments();
  const threads = useThreadShells();
  const projects = useProjects();

  const [segment, setSegment] = useState<BoardSegment>("tasks");
  const [range, setRange] = useState<BoardRange>("all");
  const [bucket, setBucket] = useState<BoardBucket>("all");
  const [selectedProjectKey, setSelectedProjectKey] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [rangeMenuOpen, setRangeMenuOpen] = useState(false);
  const [historyExpanded, setHistoryExpanded] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [appActive, setAppActive] = useState(() => AppState.currentState === "active");

  const isRainyWindow = themeId === "rainy-window";
  const isDark = themeAppearance === "dark";
  const surface = useMemo(() => resolveCardSurface(isRainyWindow, isDark), [isDark, isRainyWindow]);

  const activeEnvironment = useMemo(
    () =>
      environments.find((entry) => entry.connection.phase === "connected") ??
      environments[0] ??
      null,
    [environments],
  );
  const activeEnvironmentId = activeEnvironment?.environmentId ?? null;

  const preparedOption = usePreparedConnection(activeEnvironmentId);
  const customConnection = useMemo<CustomServerConnection | null>(
    () => resolveCustomServerConnectionFromPrepared(Option.getOrNull(preparedOption)),
    [preparedOption],
  );
  const connectionKey = customConnection
    ? `${activeEnvironmentId ?? ""}:${customConnection.httpBaseUrl}`
    : null;

  const [swarmState, setSwarmState] = useState<SwarmPollState>({
    connectionKey: null,
    boards: [],
    loading: false,
    error: null,
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to AppState so swarm polling pauses while the app is backgrounded
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (nextState) => {
      setAppActive(nextState === "active");
    });
    return () => subscription.remove();
  }, []);

  const shouldPollSwarm =
    segment === "collaboration" && isFocused && appActive && customConnection !== null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls /api/custom/swarm-boards while the Collaboration view is visible and active, aborting on blur or unmount
  useEffect(() => {
    if (!shouldPollSwarm || customConnection === null) {
      return;
    }

    let cancelled = false;
    let activeController: AbortController | null = null;

    const loadSnapshot = async () => {
      activeController?.abort();
      const controller = new AbortController();
      activeController = controller;
      const result = await fetchSwarmBoardsSnapshot({
        connection: customConnection,
        limit: 12,
        boardTail: 8,
        signal: controller.signal,
      });
      if (cancelled || controller.signal.aborted) return;
      setNowMs(Date.now());
      setSwarmState((previous) => ({
        connectionKey,
        boards: result.ok
          ? result.boards
          : previous.connectionKey === connectionKey
            ? previous.boards
            : [],
        loading: false,
        error: result.ok ? null : result.error,
      }));
    };

    void loadSnapshot();
    const timer = setInterval(() => {
      void loadSnapshot();
    }, SWARM_POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      activeController?.abort();
      clearInterval(timer);
    };
  }, [connectionKey, customConnection, shouldPollSwarm]);

  const board = useMemo(
    () =>
      buildPanoramicBoard({
        threads,
        projects,
        range,
        bucket,
        projectKey: selectedProjectKey,
        query,
        now: nowMs,
      }),
    [bucket, nowMs, projects, query, range, selectedProjectKey, threads],
  );

  const visibleSwarmBoards = swarmState.connectionKey === connectionKey ? swarmState.boards : [];
  const swarmError = swarmState.connectionKey === connectionKey ? swarmState.error : null;
  const { active: activeSwarms, completed: completedSwarms } = useMemo(
    () => partitionSwarmBoards(visibleSwarmBoards),
    [visibleSwarmBoards],
  );

  const segmentOptions = useMemo<
    readonly { readonly value: BoardSegment; readonly label: string }[]
  >(
    () => [
      { value: "tasks", label: "全部任务" },
      {
        value: "collaboration",
        label: activeSwarms.length > 0 ? `协作追踪 (${activeSwarms.length})` : "协作追踪",
      },
    ],
    [activeSwarms.length],
  );

  const currentRangeOption =
    RANGE_OPTIONS.find((option) => option.value === range) ?? RANGE_OPTIONS[3]!;
  const hasActiveFilter =
    bucket !== "all" || selectedProjectKey !== null || range !== "all" || query.trim().length > 0;

  const bottomPadding =
    Math.max(insets.bottom, 18) +
    Math.max(contentBottomInset, workspace?.bottomClearance ?? 0) +
    32;

  const openThread = (environmentId: EnvironmentId, threadId: string) => {
    Keyboard.dismiss();
    selectDetail({
      name: "Thread",
      params: {
        environmentId: String(environmentId),
        threadId,
      },
    });
  };

  const selectBucket = (target: BoardBucket) => {
    if (target === "all") {
      setBucket("all");
      return;
    }
    setBucket((current) => (current === target ? "all" : target));
  };

  const resetAllFilters = () => {
    setBucket("all");
    setSelectedProjectKey(null);
    setRange("all");
    setQuery("");
  };

  const triggerManualRefresh = () => {
    setNowMs(Date.now());
    if (!customConnection) return;
    setSwarmState((previous) => ({ ...previous, loading: true }));
    void fetchSwarmBoardsSnapshot({
      connection: customConnection,
      limit: 12,
      boardTail: 8,
    }).then((result) => {
      setNowMs(Date.now());
      setSwarmState((previous) => ({
        connectionKey,
        boards: result.ok
          ? result.boards
          : previous.connectionKey === connectionKey
            ? previous.boards
            : [],
        loading: false,
        error: result.ok ? null : result.error,
      }));
    });
  };

  const runningPalette = statusColors("running", isDark);
  const needsYouPalette = statusColors("needs_you", isDark);
  const errorPalette = statusColors("error", isDark);
  const donePalette = statusColors("done", isDark);

  return (
    <View className={cn("flex-1", isRainyWindow ? "bg-transparent" : "bg-screen")}>
      {isRainyWindow ? <RainyWindowBackground appearance={themeAppearance} /> : null}

      {Platform.OS === "android" ? <AppBar title="看板" hideBottomBorder /> : null}

      <View
        className="px-4 pb-2.5"
        style={{
          paddingTop: Platform.OS === "ios" ? barOverlap + 14 : isRainyWindow ? 18 : 12,
        }}
      >
        <SegmentedControl
          options={segmentOptions}
          selected={segment}
          onSelect={setSegment}
          size="compact"
          role="tab"
        />
      </View>

      {segment === "tasks" ? (
        <ScrollView
          className="flex-1"
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          contentContainerClassName="gap-2.5 px-4 pt-0.5"
          contentContainerStyle={{ paddingBottom: bottomPadding }}
          refreshControl={<RefreshControl refreshing={false} onRefresh={triggerManualRefresh} />}
        >
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerClassName="flex-row items-center gap-1.5"
          >
            <StatusFilterPill
              label="全部"
              count={board.counts.total}
              selected={bucket === "all"}
              surface={surface}
              onPress={() => selectBucket("all")}
            />
            <StatusFilterPill
              label="运行中"
              count={board.counts.running}
              dotColor={runningPalette.dot}
              selected={bucket === "running"}
              surface={surface}
              onPress={() => selectBucket("running")}
            />
            <StatusFilterPill
              label="待确认"
              count={board.counts.needsYou}
              dotColor={needsYouPalette.dot}
              selected={bucket === "needs_you"}
              surface={surface}
              onPress={() => selectBucket("needs_you")}
            />
            <StatusFilterPill
              label="报错"
              count={board.counts.error}
              dotColor={errorPalette.dot}
              selected={bucket === "error"}
              surface={surface}
              onPress={() => selectBucket("error")}
            />
            <StatusFilterPill
              label="已完成"
              count={board.counts.done}
              dotColor={donePalette.dot}
              selected={bucket === "done"}
              surface={surface}
              onPress={() => selectBucket("done")}
            />
          </ScrollView>

          <View
            className={cn(
              "flex-row items-center gap-2 rounded-xl border px-3",
              !isRainyWindow && "border-input-border bg-input",
            )}
            style={surface.inputStyle}
          >
            <SymbolView name="magnifyingglass" size={14} tintColorClassName="accent-icon-muted" />
            <AppTextInput
              accessibilityLabel="搜索任务标题、项目或模型"
              value={query}
              onChangeText={setQuery}
              placeholder="搜索任务、项目或模型"
              returnKeyType="search"
              className="min-h-9 flex-1 border-0 bg-transparent px-0 py-1.5 text-sm"
            />
            {query.length > 0 ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="清空搜索"
                onPress={() => setQuery("")}
                hitSlop={8}
                className="p-0.5 active:opacity-60"
              >
                <SymbolView
                  name="xmark.circle.fill"
                  size={15}
                  tintColorClassName="accent-icon-muted"
                />
              </Pressable>
            ) : null}
          </View>

          <View className="flex-row items-center gap-2">
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              className="min-w-0 flex-1"
              contentContainerClassName="flex-row items-center gap-1.5 pr-1"
            >
              <CompactFilterPill
                label="全部"
                selected={selectedProjectKey === null}
                surface={surface}
                onPress={() => setSelectedProjectKey(null)}
              />
              {board.projectOptions.map((option) => (
                <CompactFilterPill
                  key={option.projectKey}
                  label={option.name}
                  count={option.count}
                  selected={selectedProjectKey === option.projectKey}
                  surface={surface}
                  onPress={() =>
                    setSelectedProjectKey((current) =>
                      current === option.projectKey ? null : option.projectKey,
                    )
                  }
                />
              ))}
            </ScrollView>

            <View className="h-4 w-px bg-border-subtle" />

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`切换时间范围，当前${currentRangeOption.label}`}
              onPress={() => {
                Keyboard.dismiss();
                setRangeMenuOpen(true);
              }}
              className={cn(
                "h-[30px] shrink-0 flex-row items-center gap-1 rounded-full border px-2.5 active:opacity-75",
                range !== "all"
                  ? "border-primary/45 bg-primary/12"
                  : !isRainyWindow && "border-border-subtle bg-subtle",
              )}
              style={range === "all" ? surface.pillStyle : undefined}
            >
              <AppText
                textRole="micro"
                className={cn(
                  "font-t3-medium",
                  range !== "all" ? "text-primary-text" : "text-foreground-muted",
                )}
              >
                {currentRangeOption.shortLabel}
              </AppText>
              <SymbolView
                name="chevron.down"
                size={10}
                tintColorClassName={range !== "all" ? "accent-primary" : "accent-icon-muted"}
              />
            </Pressable>
          </View>

          {board.items.length > 0 ? (
            <View className="gap-2 pt-0.5">
              {board.items.map((item) => (
                <BoardTaskCard
                  key={item.threadKey}
                  item={item}
                  nowMs={nowMs}
                  surface={surface}
                  onOpenThread={openThread}
                />
              ))}
            </View>
          ) : (
            <View
              className={cn(
                "items-center justify-center gap-2 rounded-xl border px-5 py-8",
                !isRainyWindow && "border-border-subtle bg-card",
              )}
              style={surface.cardStyle}
            >
              <SymbolView name="square.grid.2x2" size={22} tintColorClassName="accent-icon-muted" />
              <AppText textRole="footnote" className="font-t3-medium text-foreground">
                当前条件下没有任务
              </AppText>
              <AppText textRole="caption" className="text-center text-foreground-muted">
                {hasActiveFilter
                  ? "试试放宽时间范围、切换状态或清空搜索关键词。"
                  : "开始一次对话后，所有任务的实时状态会汇总在这里。"}
              </AppText>
              {hasActiveFilter ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={resetAllFilters}
                  className="mt-1 rounded-full bg-primary px-3.5 py-1.5 active:opacity-75"
                >
                  <AppText textRole="micro" className="font-t3-semibold text-primary-foreground">
                    重置筛选
                  </AppText>
                </Pressable>
              ) : null}
            </View>
          )}
        </ScrollView>
      ) : (
        <ScrollView
          className="flex-1"
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          contentContainerClassName="gap-3 px-4 pt-0.5"
          contentContainerStyle={{ paddingBottom: bottomPadding }}
          refreshControl={
            <RefreshControl refreshing={swarmState.loading} onRefresh={triggerManualRefresh} />
          }
        >
          <View className="gap-2">
            <View className="flex-row items-center justify-between">
              <View className="flex-row items-center gap-1.5">
                <AppText textRole="footnote" className="font-t3-semibold text-foreground">
                  进行中的协作
                </AppText>
                {activeSwarms.length > 0 ? (
                  <View
                    className="rounded-full px-1.5 py-0.5"
                    style={{ backgroundColor: runningPalette.badgeBg }}
                  >
                    <AppText
                      textRole="micro"
                      className="font-t3-semibold tabular-nums"
                      style={{ color: runningPalette.badgeText }}
                    >
                      {activeSwarms.length}
                    </AppText>
                  </View>
                ) : null}
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="刷新协作状态"
                onPress={triggerManualRefresh}
                hitSlop={8}
                className="flex-row items-center gap-1 rounded-full px-2 py-1 active:opacity-65"
              >
                {swarmState.loading ? (
                  <AppActivityIndicator colorClassName="accent-primary" />
                ) : (
                  <SymbolView
                    name="arrow.clockwise"
                    size={13}
                    tintColorClassName="accent-icon-muted"
                  />
                )}
                <AppText textRole="micro" className="text-foreground-muted">
                  刷新
                </AppText>
              </Pressable>
            </View>

            {activeSwarms.length > 0 ? (
              <View className="gap-2.5">
                {activeSwarms.map((swarm) => (
                  <ActiveSwarmCard
                    key={swarm.swarmId}
                    swarm={swarm}
                    nowMs={nowMs}
                    surface={surface}
                  />
                ))}
              </View>
            ) : (
              <View
                className={cn(
                  "items-center justify-center gap-1 rounded-xl border px-4 py-6",
                  !isRainyWindow && "border-border-subtle bg-card",
                )}
                style={surface.cardStyle}
              >
                <SymbolView name="person.2" size={20} tintColorClassName="accent-icon-muted" />
                <AppText textRole="footnote" className="font-t3-medium text-foreground">
                  {swarmError
                    ? "暂时无法读取协作状态"
                    : customConnection === null
                      ? "未连接到主机环境"
                      : "当前没有运行中的协作团队"}
                </AppText>
                <AppText textRole="micro" className="text-center text-foreground-muted">
                  {swarmError
                    ? swarmError
                    : customConnection === null
                      ? "连接主机后即可实时追踪多智能体协作动态。"
                      : "发起新的协作任务时，活跃成员和进度会实时出现在这里。"}
                </AppText>
              </View>
            )}
          </View>

          {board.delegationTrees.length > 0 ? (
            <View className="gap-2">
              <View className="flex-row items-center justify-between">
                <AppText textRole="footnote" className="font-t3-semibold text-foreground">
                  会话委派树
                </AppText>
                <AppText textRole="micro" className="tabular-nums text-foreground-muted">
                  {board.delegationTrees.length} 组
                  {board.totalActiveSubagents > 0 ? ` · ${board.totalActiveSubagents} 运行中` : ""}
                </AppText>
              </View>
              <View className="gap-2">
                {board.delegationTrees.map((tree) => (
                  <DelegationTreeCard
                    key={tree.root.threadKey}
                    tree={tree}
                    nowMs={nowMs}
                    surface={surface}
                    onOpenThread={openThread}
                  />
                ))}
              </View>
            </View>
          ) : null}

          {completedSwarms.length > 0 ? (
            <View
              className={cn(
                "overflow-hidden rounded-xl border",
                !isRainyWindow && "border-border-subtle bg-card",
              )}
              style={surface.cardStyle}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: historyExpanded }}
                accessibilityLabel={`历史协作 ${completedSwarms.length} 项`}
                onPress={() => setHistoryExpanded((current) => !current)}
                className={cn(
                  "flex-row items-center justify-between px-3.5 py-2.5 active:opacity-75",
                  historyExpanded && "border-b border-border-subtle",
                )}
              >
                <View className="flex-row items-center gap-1.5">
                  <SymbolView
                    name={historyExpanded ? "chevron.down" : "chevron.right"}
                    size={12}
                    tintColorClassName="accent-icon-muted"
                  />
                  <AppText textRole="footnote" className="font-t3-medium text-foreground-secondary">
                    历史协作 ({completedSwarms.length})
                  </AppText>
                </View>
                <AppText textRole="micro" className="text-foreground-tertiary">
                  {historyExpanded ? "收起" : "展开"}
                </AppText>
              </Pressable>

              {historyExpanded
                ? completedSwarms.map((swarm, index) => (
                    <CompletedSwarmRow
                      key={swarm.swarmId}
                      swarm={swarm}
                      nowMs={nowMs}
                      surface={surface}
                      isLast={index === completedSwarms.length - 1}
                    />
                  ))
                : null}
            </View>
          ) : null}
        </ScrollView>
      )}

      <Modal
        visible={rangeMenuOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setRangeMenuOpen(false)}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="关闭时间范围选择"
          onPress={() => setRangeMenuOpen(false)}
          className="flex-1 items-center justify-center bg-black/35 px-6"
        >
          <Pressable
            onPress={() => undefined}
            className="w-full max-w-xs overflow-hidden rounded-2xl border border-border-subtle bg-card"
          >
            <View className="border-b border-border-subtle px-4 py-3">
              <AppText textRole="footnote" className="font-t3-semibold text-foreground">
                筛选时间范围
              </AppText>
            </View>
            {RANGE_OPTIONS.map((option, index) => {
              const selected = option.value === range;
              return (
                <Pressable
                  key={option.value}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  onPress={() => {
                    setRange(option.value);
                    setNowMs(Date.now());
                    setRangeMenuOpen(false);
                  }}
                  className={cn(
                    "flex-row items-center justify-between px-4 py-3 active:opacity-70",
                    index < RANGE_OPTIONS.length - 1 && "border-b border-border-subtle",
                  )}
                >
                  <AppText
                    textRole="body"
                    className={selected ? "font-t3-semibold text-primary-text" : "text-foreground"}
                  >
                    {option.label}
                  </AppText>
                  {selected ? (
                    <SymbolView name="checkmark" size={15} tintColorClassName="accent-primary" />
                  ) : null}
                </Pressable>
              );
            })}
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}
