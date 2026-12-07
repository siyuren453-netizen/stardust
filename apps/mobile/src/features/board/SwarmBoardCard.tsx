import type { MenuAction } from "@react-native-menu/menu";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { type EnvironmentId } from "@t3tools/contracts";
import * as Clipboard from "expo-clipboard";
import { useGT, useMessages } from "gt-react-native";
import { useMemo } from "react";
import { Pressable, Text as RNText, View } from "react-native";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { RunningStatusRing } from "../../components/ui/RunningStatusRing";
import { Menu } from "../../components/ui/Menu";
import {
  formatBoardRelativeTime,
  formatSwarmMemberSummary,
  projectDisplayName,
  type BoardSwarmMember,
  type BoardSwarmSummary,
} from "../../custom/panoramicBoard";
import { useProjects } from "../../state/entities";
import { resolveSwarmMemberToneColors } from "./BoardSwarmDetailSheet";
import { BOARD_HORIZONTAL_INSET, TABULAR_NUM_TEXT_STYLE, type BoardSurface } from "./boardHelpers";
import { triggerLightSelectionHaptic } from "./boardHaptics";

function SwarmMemberBadge(props: {
  readonly member: BoardSwarmMember;
  readonly surface: BoardSurface;
}) {
  const { member, surface } = props;
  const tone = resolveSwarmMemberToneColors(member, surface);
  const ended = member.state === "killed" || member.state === "stopped";

  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 5,
        height: 24,
        paddingHorizontal: 9,
        borderRadius: 12,
        backgroundColor: tone.bg,
        opacity: ended ? 0.72 : 1,
      }}
    >
      {member.state === "running" ? (
        <RunningStatusRing appearance={surface.appearance} size={11} strokeWidth={1.6} />
      ) : (
        <View
          style={{
            width: 6,
            height: 6,
            borderRadius: 3,
            backgroundColor: tone.dot,
          }}
        />
      )}
      <AppText
        numberOfLines={1}
        style={{
          maxWidth: 124,
          fontSize: 12,
          lineHeight: 16,
          fontWeight: ended ? "400" : "500",
          color: tone.fg,
          includeFontPadding: false,
        }}
      >
        @{member.name}
      </AppText>
    </View>
  );
}

export function SwarmBoardCard(props: {
  readonly swarm: BoardSwarmSummary;
  readonly showHost: boolean;
  readonly matchedThread: EnvironmentThreadShell | null;
  readonly projectLabel?: string | null | undefined;
  readonly nowMs: number;
  readonly surface: BoardSurface;
  readonly onOpenDetail: (swarm: BoardSwarmSummary) => void;
  readonly onOpenThread: (environmentId: EnvironmentId, threadId: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const projects = useProjects();
  const { swarm, surface } = props;
  const { tokens } = surface;
  const isActive = swarm.status === "active";
  const hasRunning = swarm.runningMembers > 0;
  const updatedLabel = formatBoardRelativeTime(swarm.updatedAt, props.nowMs, m);
  const summaryText = formatSwarmMemberSummary(swarm, m);
  const matchedProject = props.matchedThread
    ? (projects.find(
        (project) =>
          project.environmentId === props.matchedThread!.environmentId &&
          project.id === props.matchedThread!.projectId,
      ) ?? null)
    : null;
  const linkedProjectLabel =
    props.projectLabel !== undefined
      ? props.projectLabel
      : props.matchedThread
        ? matchedProject
          ? projectDisplayName(matchedProject.title, matchedProject.isScratch, m)
          : gt("No project")
        : null;
  const visibleMembers = isActive
    ? swarm.members
        .filter((member) => member.state === "running" || member.state === "waiting")
        .slice(0, 6)
    : swarm.members.slice(0, 4);

  const menuActions = useMemo<MenuAction[]>(() => {
    const list: MenuAction[] = [
      { id: "detail", title: gt("View collaboration details"), image: "doc.text.magnifyingglass" },
    ];
    if (props.matchedThread) {
      list.push({
        id: "open-thread",
        title: gt("Open linked conversation"),
        image: "arrow.up.right.square",
      });
    }
    list.push({ id: "copy-swarm-id", title: gt("Copy collaboration ID"), image: "doc.on.doc" });
    if (swarm.conversationId) {
      list.push({ id: "copy-conv-id", title: gt("Copy conversation ID"), image: "link" });
    }
    return list;
  }, [gt, props.matchedThread, swarm.conversationId]);

  return (
    <Menu
      actions={menuActions}
      shouldOpenOnLongPress
      onPressAction={({ nativeEvent }) => {
        if (nativeEvent.event === "detail") {
          props.onOpenDetail(swarm);
        } else if (nativeEvent.event === "open-thread" && props.matchedThread) {
          props.onOpenThread(props.matchedThread.environmentId, props.matchedThread.id);
        } else if (nativeEvent.event === "copy-swarm-id") {
          void Clipboard.setStringAsync(swarm.swarmId).catch(() => undefined);
          triggerLightSelectionHaptic();
        } else if (nativeEvent.event === "copy-conv-id" && swarm.conversationId) {
          void Clipboard.setStringAsync(swarm.conversationId).catch(() => undefined);
          triggerLightSelectionHaptic();
        }
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt("View team {title}, {summary}", {
          title: swarm.title,
          summary: summaryText,
        })}
        onPress={() => {
          triggerLightSelectionHaptic();
          props.onOpenDetail(swarm);
        }}
        style={[
          surface.cardStyle,
          {
            marginHorizontal: BOARD_HORIZONTAL_INSET,
            marginBottom: 10,
            padding: 14,
            gap: 8,
            borderColor: hasRunning ? surface.accentBorderColor : tokens.line,
          },
        ]}
        className="active:opacity-75"
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          {hasRunning ? (
            <RunningStatusRing appearance={surface.appearance} size={12} strokeWidth={1.7} />
          ) : null}
          <AppText
            numberOfLines={1}
            style={{
              flex: 1,
              minWidth: 0,
              fontSize: 16,
              lineHeight: 22,
              fontWeight: "600",
              color: isActive ? tokens.t1 : tokens.t2,
              includeFontPadding: false,
            }}
          >
            {swarm.title}
          </AppText>
          <View
            style={{
              paddingHorizontal: 8,
              paddingVertical: 3,
              borderRadius: 999,
              backgroundColor: hasRunning ? tokens.statusAccentBg : tokens.seg,
              flexShrink: 0,
            }}
          >
            <RNText
              numberOfLines={1}
              style={[
                TABULAR_NUM_TEXT_STYLE,
                {
                  fontSize: 11.5,
                  lineHeight: 15,
                  fontWeight: "600",
                  color: hasRunning ? tokens.lampText : tokens.t3,
                },
              ]}
            >
              {hasRunning
                ? gt("{count} running", { count: swarm.runningMembers })
                : isActive
                  ? gt("Idle")
                  : gt("Completed")}
            </RNText>
          </View>
          <SymbolView name="chevron.right" size={11} tintColor={tokens.t3} />
        </View>

        {swarm.goalTitle || swarm.goalLine ? (
          <AppText
            numberOfLines={2}
            style={{
              fontSize: 13,
              lineHeight: 18,
              color: tokens.t2,
              includeFontPadding: false,
            }}
          >
            {swarm.goalTitle ?? swarm.goalLine}
          </AppText>
        ) : null}

        <RNText
          numberOfLines={2}
          style={[
            TABULAR_NUM_TEXT_STYLE,
            {
              fontSize: 12,
              lineHeight: 16,
              color: tokens.t3,
            },
          ]}
        >
          {[
            linkedProjectLabel,
            props.showHost && swarm.environmentLabel ? swarm.environmentLabel : null,
            summaryText,
            swarm.tasks.length > 0 ? gt("{count} tasks", { count: swarm.tasks.length }) : null,
            swarm.messageCount > 0 ? gt("{count} messages", { count: swarm.messageCount }) : null,
            updatedLabel || null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </RNText>

        {visibleMembers.length > 0 ? (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {visibleMembers.map((member) => (
              <SwarmMemberBadge
                key={`${swarm.environmentId ?? ""}:${swarm.swarmId}:${member.name}`}
                member={member}
                surface={surface}
              />
            ))}
          </View>
        ) : null}

        {swarm.latestMessage ? (
          <View
            style={{
              borderLeftWidth: 2,
              borderLeftColor: tokens.t4,
              paddingLeft: 10,
              gap: 2,
            }}
          >
            <AppText
              numberOfLines={1}
              style={{
                fontSize: 12,
                lineHeight: 16,
                fontWeight: "600",
                color: tokens.t3,
                includeFontPadding: false,
              }}
            >
              #{swarm.latestMessage.seq} @{swarm.latestMessage.agent}
            </AppText>
            <AppText
              numberOfLines={2}
              style={{
                fontSize: 13,
                lineHeight: 18,
                color: tokens.t2,
                includeFontPadding: false,
              }}
            >
              {swarm.latestMessage.text}
            </AppText>
          </View>
        ) : null}
      </Pressable>
    </Menu>
  );
}
