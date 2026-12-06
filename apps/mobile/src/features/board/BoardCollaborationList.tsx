import { TouchSafeFilterChip } from "./BoardFilterControls";
import { SwarmBoardCard } from "./SwarmBoardCard";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { Platform, Pressable, ScrollView, Text as RNText, View } from "react-native";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { matchSwarmThreadTarget } from "../../custom/panoramicBoard";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import type { BoardFilterSheetHostOption } from "./BoardFilterSheet";
import {
  BOARD_HORIZONTAL_INSET,
  MIN_TOUCH_TARGET_HEIGHT,
  TABULAR_NUM_TEXT_STYLE,
  selectMultiHostSwarmState,
  type BoardSegment,
  type BoardSurface,
  type BoardSwarmHostTarget,
} from "./boardHelpers";
import { triggerLightSelectionHaptic } from "./boardHaptics";
import { BoardSegmentedControl } from "./BoardSegmentedControl";
import type { Dispatch, SetStateAction } from "react";
import type { BoardSwarmSummary } from "../../custom/panoramicBoard";

export function BoardCollaborationList({
  bottomPadding,
  effectiveNowMs,
  surface,
  segment,
  segmentOptions,
  hostOptions,
  handleSelectSegment,
  showHostMeta,
  openThread,
  swarmRefreshing,
  handleSwarmRefresh,
  onlineSwarmTargets,
  collabHostId,
  setCollabHostId,
  activeSwarms,
  visibleFailedHosts,
  threads,
  setSelectedSwarmKey,
  emptySwarmTitle,
  emptySwarmDetail,
  completedSwarms,
  historyExpanded,
  setHistoryExpanded,
}: {
  readonly bottomPadding: number;
  readonly effectiveNowMs: number;
  readonly surface: BoardSurface;
  readonly segment: BoardSegment;
  readonly segmentOptions: readonly { readonly value: BoardSegment; readonly label: string }[];
  readonly hostOptions: readonly BoardFilterSheetHostOption[];
  readonly handleSelectSegment: (next: BoardSegment) => void;
  readonly showHostMeta: boolean;
  readonly openThread: (environmentId: EnvironmentId, threadId: string) => void;
  readonly swarmRefreshing: boolean;
  readonly handleSwarmRefresh: () => void;
  readonly onlineSwarmTargets: readonly BoardSwarmHostTarget[];
  readonly collabHostId: string | null;
  readonly setCollabHostId: Dispatch<SetStateAction<string | null>>;
  readonly activeSwarms: readonly BoardSwarmSummary[];
  readonly visibleFailedHosts: ReturnType<typeof selectMultiHostSwarmState>["failedHosts"];
  readonly threads: readonly EnvironmentThreadShell[];
  readonly setSelectedSwarmKey: Dispatch<SetStateAction<string | null>>;
  readonly emptySwarmTitle: string;
  readonly emptySwarmDetail: string;
  readonly completedSwarms: readonly BoardSwarmSummary[];
  readonly historyExpanded: boolean;
  readonly setHistoryExpanded: Dispatch<SetStateAction<boolean>>;
}) {
  const gt = useGT();
  const { tokens } = surface;

  return (
    <NativeScrollView
      className="flex-1"
      contentInsetAdjustmentBehavior="automatic"
      automaticallyAdjustsScrollIndicatorInsets={Platform.OS === "ios"}
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
      contentContainerStyle={{ paddingBottom: bottomPadding }}
      refreshControl={
        <RefreshControl refreshing={swarmRefreshing} onRefresh={handleSwarmRefresh} />
      }
    >
      <BoardSegmentedControl
        options={segmentOptions}
        selected={segment}
        surface={surface}
        onSelect={handleSelectSegment}
      />

      {hostOptions.length > 1 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={{ marginTop: 6 }}
          contentContainerStyle={{
            paddingHorizontal: BOARD_HORIZONTAL_INSET,
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
          }}
        >
          <TouchSafeFilterChip
            label={gt("All hosts ({count} online)", { count: onlineSwarmTargets.length })}
            selected={collabHostId === null}
            surface={surface}
            onPress={() => setCollabHostId(null)}
          />
          {hostOptions.map((host) => (
            <TouchSafeFilterChip
              key={host.environmentId}
              label={host.label}
              dotColor={host.online ? tokens.ok : tokens.t4}
              selected={collabHostId === host.environmentId}
              surface={surface}
              onPress={() =>
                setCollabHostId((current) =>
                  current === host.environmentId ? null : host.environmentId,
                )
              }
            />
          ))}
        </ScrollView>
      ) : null}

      <View
        style={{
          marginTop: 14,
          marginBottom: 8,
          paddingHorizontal: BOARD_HORIZONTAL_INSET,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <AppText
            style={{
              fontSize: 13,
              lineHeight: 18,
              fontWeight: "600",
              color: tokens.t2,
              includeFontPadding: false,
            }}
          >
            {gt("Active collaboration")}
          </AppText>
          {activeSwarms.length > 0 ? (
            <RNText
              style={[
                TABULAR_NUM_TEXT_STYLE,
                {
                  fontSize: 13,
                  lineHeight: 18,
                  fontWeight: "600",
                  color: tokens.lampText,
                },
              ]}
            >
              {activeSwarms.length}
            </RNText>
          ) : null}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("Refresh collaboration")}
          onPress={() => {
            triggerLightSelectionHaptic();
            handleSwarmRefresh();
          }}
          style={{
            minHeight: MIN_TOUCH_TARGET_HEIGHT,
            flexDirection: "row",
            alignItems: "center",
            gap: 5,
            paddingHorizontal: 6,
          }}
          className="active:opacity-65"
        >
          {swarmRefreshing ? (
            <AppActivityIndicator color={tokens.lampText} />
          ) : (
            <SymbolView name="arrow.clockwise" size={13} tintColor={tokens.t3} />
          )}
          <AppText
            style={{
              fontSize: 13,
              lineHeight: 18,
              fontWeight: "500",
              color: tokens.t3,
              includeFontPadding: false,
            }}
          >
            {gt("Refresh")}
          </AppText>
        </Pressable>
      </View>

      {visibleFailedHosts.length > 0 ? (
        <AppText
          accessibilityLiveRegion="polite"
          style={{
            marginHorizontal: BOARD_HORIZONTAL_INSET,
            marginBottom: 8,
            fontSize: 13,
            color: tokens.t2,
          }}
        >
          {gt("Could not refresh collaboration for {hosts}.", {
            hosts: visibleFailedHosts.map((host) => host.environmentLabel).join(", "),
          })}
        </AppText>
      ) : null}

      {activeSwarms.length > 0 ? (
        activeSwarms.map((swarm) => (
          <SwarmBoardCard
            key={`${swarm.environmentId ?? ""}:${swarm.swarmId}`}
            swarm={swarm}
            showHost={showHostMeta}
            matchedThread={matchSwarmThreadTarget(
              swarm.conversationId,
              threads,
              swarm.environmentId,
            )}
            nowMs={effectiveNowMs}
            surface={surface}
            onOpenDetail={(target) =>
              setSelectedSwarmKey(`${target.environmentId ?? ""}:${target.swarmId}`)
            }
            onOpenThread={openThread}
          />
        ))
      ) : visibleFailedHosts.length === 0 ? (
        <View
          style={[
            surface.cardStyle,
            {
              marginHorizontal: BOARD_HORIZONTAL_INSET,
              paddingHorizontal: 20,
              paddingVertical: 28,
              alignItems: "center",
              gap: 8,
            },
          ]}
        >
          <SymbolView name="person.2" size={24} tintColor={tokens.t3} />
          <AppText
            style={{
              fontSize: 15,
              lineHeight: 20,
              fontWeight: "600",
              color: tokens.t1,
              includeFontPadding: false,
            }}
          >
            {emptySwarmTitle}
          </AppText>
          <AppText
            style={{
              fontSize: 13,
              lineHeight: 18,
              color: tokens.t3,
              textAlign: "center",
              includeFontPadding: false,
            }}
          >
            {emptySwarmDetail}
          </AppText>
        </View>
      ) : null}

      {completedSwarms.length > 0 ? (
        <View style={{ marginTop: 10 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: historyExpanded }}
            accessibilityLabel={gt("Past collaborations ({count})", {
              count: completedSwarms.length,
            })}
            onPress={() => {
              triggerLightSelectionHaptic();
              setHistoryExpanded((current) => !current);
            }}
            style={{
              minHeight: MIN_TOUCH_TARGET_HEIGHT,
              paddingHorizontal: BOARD_HORIZONTAL_INSET,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
            }}
            className="active:opacity-65"
          >
            <AppText
              style={{
                fontSize: 13,
                lineHeight: 18,
                fontWeight: "600",
                color: tokens.t2,
                includeFontPadding: false,
              }}
            >
              {gt("Past collaborations ({count})", { count: completedSwarms.length })}
            </AppText>
            <SymbolView
              name={historyExpanded ? "chevron.down" : "chevron.right"}
              size={11}
              tintColor={tokens.t3}
            />
          </Pressable>

          {historyExpanded
            ? completedSwarms.map((swarm) => (
                <SwarmBoardCard
                  key={`${swarm.environmentId ?? ""}:${swarm.swarmId}`}
                  swarm={swarm}
                  showHost={showHostMeta}
                  matchedThread={matchSwarmThreadTarget(
                    swarm.conversationId,
                    threads,
                    swarm.environmentId,
                  )}
                  nowMs={effectiveNowMs}
                  surface={surface}
                  onOpenDetail={(target) =>
                    setSelectedSwarmKey(`${target.environmentId ?? ""}:${target.swarmId}`)
                  }
                  onOpenThread={openThread}
                />
              ))
            : null}
        </View>
      ) : null}
    </NativeScrollView>
  );
}
