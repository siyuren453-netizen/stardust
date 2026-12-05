import { useAtom, useAtomValue } from "@effect/atom-react";
import { LegendList } from "@legendapp/list/react-native";
import type { MenuAction } from "@react-native-menu/menu";
import { useIsFocused, useNavigation } from "@react-navigation/native";
import { displayThreadTitle } from "@t3tools/client-runtime/operations";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type ServerConfig,
} from "@t3tools/contracts";
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import * as Option from "effect/Option";
import { Atom } from "effect/reactivity";
import { useGT, useMessages } from "gt-react-native";
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text as RNText,
  View,
  useWindowDimensions,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar, type AppBarMenu, type AppBarMenuItem } from "../../components/ui/AppBar";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { GlimmerHeaderTitle } from "../../components/ui/GlimmerHeaderTitle";
import { RunningStatusRing } from "../../components/ui/RunningStatusRing";
import { Menu } from "../../components/ui/Menu";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { useContentBottomInset } from "../../components/ui/useBarInset";
import { environmentCatalog } from "../../connection/catalog";
import { ActiveWaitsBanner } from "../../custom/ActiveWaitsBanner";
import { BuildProgressBanner } from "../../custom/BuildProgressBanner";
import { resolveCustomServerConnectionFromPrepared } from "../../custom/customHttp";
import {
  buildPanoramicBoard,
  fetchSwarmBoardsSnapshot,
  formatBoardRelativeTime,
  formatSwarmMemberSummary,
  matchSwarmThreadTarget,
  partitionSwarmBoards,
  type BoardBucket,
  type BoardItem,
  type BoardProjectOption,
  type BoardRange,
  type BoardSubagentStatusRecord,
  type BoardSwarmMember,
  type BoardSwarmSummary,
} from "../../custom/panoramicBoard";
import { fetchMobileSubagentStatuses } from "../../custom/threadSwarm";
import { useAppActive } from "../../lib/appState";
import { useNowMinuteMs } from "../../lib/clock";
import { cn } from "../../lib/cn";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";
import { appAtomRegistry } from "../../state/atom-registry";
import { useProjects, useServerConfigs, useThreadShells } from "../../state/entities";
import { useEnvironments } from "../../state/environments";
import { environmentSession, readEnvironmentScope } from "../../state/session";
import { environmentShell, shellCachesReadAtom } from "../../state/shell";
import { threadEnvironment, threadFamilies } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { SwipeableScrollGateProvider, useSwipeableScrollGate } from "../home/thread-swipe-actions";
import { useThreadListActions } from "../home/useThreadListActions";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { useWorkspaceTabs } from "../layout/workspace/WorkspaceTabsContext";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { openSettings } from "../settings/settings-navigation";
import { RainyWindowBackground } from "../threads/RainyWindowBackground";
import { BoardFilterSheet, type BoardFilterSheetHostOption } from "./BoardFilterSheet";
import { BoardSwarmDetailSheet, resolveSwarmMemberToneColors } from "./BoardSwarmDetailSheet";
import { BoardTaskCard, type BoardThreadActionHandlers } from "./BoardTaskCard";
import {
  BOARD_HORIZONTAL_INSET,
  DEFAULT_BOARD_TAB_FILTERS,
  MIN_TOUCH_TARGET_HEIGHT,
  RANGE_OPTIONS,
  SWARM_POLL_INTERVAL_MS,
  TABULAR_NUM_TEXT_STYLE,
  TASK_REFRESH_TIMEOUT_MS,
  createMultiHostSubagentController,
  createMultiHostSwarmController,
  createTaskBoardRefreshController,
  describeActiveBoardFilters,
  formatBoardChildSourceLabel,
  formatBoardMetaLine,
  formatBoardSubtaskProgress,
  hasBoardFiltersActive,
  hasTaskShellRefreshSettled,
  resolveBoardBottomPadding,
  resolveBoardChildIndentMetrics,
  resolveBoardItemRunningStartedAt,
  resolveBoardKpiTileColors,
  resolveBoardScreenState,
  resolveBoardSurface,
  resolveThreadRunningStartedAt,
  selectBoardFamilyMountRoots,
  selectBoardKpiTiles,
  selectMultiHostSwarmState,
  selectTaskRefreshEnvironmentIds,
  shouldShowProjectFilterRow,
  splitSearchHighlightSegments,
  type BoardFamilyMountRoot,
  type BoardKpiTile,
  type BoardScreenState,
  panoramicBoardSegmentAtom,
  type BoardSegment,
  type BoardSurface,
  type BoardSwarmHostSnapshot,
  type BoardSwarmHostTarget,
  type BoardTabFilters,
  type MultiHostSubagentController,
  type MultiHostSwarmController,
  type SwarmSnapshotFetchResult,
  type TaskBoardRefreshController,
  type TaskShellObservation,
} from "./boardHelpers";

export {
  BOARD_HORIZONTAL_INSET,
  MIN_TOUCH_TARGET_HEIGHT,
  TASK_REFRESH_TIMEOUT_MS,
  createMultiHostSwarmController,
  createTaskBoardRefreshController,
  describeActiveBoardFilters,
  formatBoardChildSourceLabel,
  formatBoardMetaLine,
  formatBoardSubtaskProgress,
  hasBoardFiltersActive,
  hasTaskShellRefreshSettled,
  resolveBoardBottomPadding,
  resolveBoardChildIndentMetrics,
  resolveBoardItemRunningStartedAt,
  resolveBoardKpiTileColors,
  resolveBoardScreenState,
  resolveBoardSurface,
  resolveThreadRunningStartedAt,
  selectBoardKpiTiles,
  selectTaskRefreshEnvironmentIds,
  shouldShowProjectFilterRow,
  splitSearchHighlightSegments,
  type BoardKpiTile,
  type BoardScreenState,
  type BoardSegment,
  type BoardSurface,
  type BoardSwarmHostTarget,
  type BoardTabFilters,
  type MultiHostSwarmController,
  type SwarmSnapshotFetchResult,
  type TaskBoardRefreshController,
  type TaskShellObservation,
};

function triggerLightSelectionHaptic() {
  void Haptics.selectionAsync().catch(() => undefined);
}

function taskKeyExtractor(item: BoardItem): string {
  return item.threadKey;
}

function BoardSegmentedControl(props: {
  readonly options: readonly { readonly value: BoardSegment; readonly label: string }[];
  readonly selected: BoardSegment;
  readonly surface: BoardSurface;
  readonly onSelect: (next: BoardSegment) => void;
}) {
  const gt = useGT();
  const { surface } = props;
  const { tokens } = surface;
  return (
    <View
      accessibilityRole="tablist"
      accessibilityLabel={gt("Board view")}
      style={surface.segmentedTrackStyle}
    >
      {props.options.map((option) => {
        const selected = option.value === props.selected;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="tab"
            accessibilityLabel={option.label}
            accessibilityState={{ selected }}
            onPress={() => props.onSelect(option.value)}
            style={[
              {
                flex: 1,
                minHeight: MIN_TOUCH_TARGET_HEIGHT - 6,
                borderRadius: 11,
                alignItems: "center",
                justifyContent: "center",
                paddingHorizontal: 6,
              },
              selected ? surface.segmentedSelectedStyle : undefined,
            ]}
            className="active:opacity-75"
          >
            <AppText
              numberOfLines={1}
              style={{
                fontSize: 13.5,
                lineHeight: 18,
                fontWeight: selected ? "600" : "500",
                color: selected ? tokens.t1 : tokens.t2,
                includeFontPadding: false,
              }}
            >
              {option.label}
            </AppText>
          </Pressable>
        );
      })}
    </View>
  );
}

function BoardKpiGrid(props: {
  readonly tiles: readonly [BoardKpiTile, BoardKpiTile, BoardKpiTile, BoardKpiTile];
  readonly activeBucket: BoardBucket;
  readonly surface: BoardSurface;
  readonly onSelectBucket: (bucket: BoardBucket) => void;
}) {
  const gt = useGT();
  const { tiles, activeBucket, surface } = props;
  const { tokens } = surface;
  const hasFilter = activeBucket !== "all";
  const rows: readonly [
    readonly [BoardKpiTile, BoardKpiTile],
    readonly [BoardKpiTile, BoardKpiTile],
  ] = [
    [tiles[0], tiles[1]],
    [tiles[2], tiles[3]],
  ];

  return (
    <View style={{ marginHorizontal: BOARD_HORIZONTAL_INSET, marginTop: 12, gap: 10 }}>
      {rows.map((row) => (
        <View key={row[0].bucket} style={{ flexDirection: "row", gap: 10 }}>
          {row.map((tile) => {
            const selected = activeBucket === tile.bucket;
            const dimmed = hasFilter && !selected;
            const isLive = tile.tone === "live";
            const colors = resolveBoardKpiTileColors({ tile, selected, surface });

            return (
              <Pressable
                key={tile.bucket}
                accessibilityRole="button"
                accessibilityLabel={
                  tile.totalCount === undefined
                    ? gt("{status}: {count} tasks", { status: tile.label, count: tile.count })
                    : gt("{status}: {count} of {total} tasks", {
                        status: tile.label,
                        count: tile.count,
                        total: tile.totalCount,
                      })
                }
                accessibilityState={{ selected }}
                onPress={() => {
                  triggerLightSelectionHaptic();
                  props.onSelectBucket(tile.bucket);
                }}
                style={[
                  surface.tileStyle,
                  {
                    flex: 1,
                    minHeight: 78,
                    paddingHorizontal: 14,
                    paddingVertical: 11,
                    justifyContent: "space-between",
                    gap: 4,
                    borderColor: colors.borderColor,
                    backgroundColor: colors.backgroundColor,
                  },
                  dimmed ? { opacity: 0.54 } : undefined,
                ]}
                className="active:opacity-75"
              >
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 6,
                  }}
                >
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 6,
                      flex: 1,
                      minWidth: 0,
                    }}
                  >
                    {isLive && tile.count > 0 ? (
                      <RunningStatusRing
                        appearance={surface.appearance}
                        size={11}
                        strokeWidth={1.7}
                      />
                    ) : (
                      <View
                        style={{
                          width: 7,
                          height: 7,
                          borderRadius: 4,
                          backgroundColor: colors.dotColor,
                        }}
                      />
                    )}
                    <AppText
                      numberOfLines={1}
                      style={{
                        fontSize: 13,
                        lineHeight: 18,
                        fontWeight: "600",
                        color: colors.labelColor,
                        includeFontPadding: false,
                      }}
                    >
                      {tile.label}
                    </AppText>
                  </View>

                  {tile.badge ? (
                    <View
                      style={{
                        paddingHorizontal: 6,
                        paddingVertical: 1.5,
                        borderRadius: 6,
                        backgroundColor: tokens.seg,
                      }}
                    >
                      <AppText
                        numberOfLines={1}
                        style={{
                          fontSize: 11,
                          lineHeight: 14,
                          fontWeight: "500",
                          color: tokens.t3,
                          includeFontPadding: false,
                        }}
                      >
                        {tile.badge}
                      </AppText>
                    </View>
                  ) : null}
                </View>

                <View style={{ flexDirection: "row", alignItems: "baseline", gap: 4 }}>
                  <RNText
                    numberOfLines={1}
                    style={[
                      TABULAR_NUM_TEXT_STYLE,
                      {
                        fontSize: 24,
                        lineHeight: 28,
                        fontWeight: "700",
                        color: colors.countColor,
                      },
                    ]}
                  >
                    {tile.count}
                  </RNText>
                  {tile.totalCount !== undefined ? (
                    <RNText
                      numberOfLines={1}
                      style={[
                        TABULAR_NUM_TEXT_STYLE,
                        {
                          fontSize: 13,
                          lineHeight: 18,
                          fontWeight: "500",
                          color: tokens.t3,
                        },
                      ]}
                    >
                      / {tile.totalCount}
                    </RNText>
                  ) : null}
                </View>

                <AppText
                  numberOfLines={1}
                  style={{
                    fontSize: 11.5,
                    lineHeight: 15,
                    color: selected ? colors.accentColor : tokens.t3,
                    includeFontPadding: false,
                  }}
                >
                  {tile.subtitle}
                </AppText>
              </Pressable>
            );
          })}
        </View>
      ))}
    </View>
  );
}

function TouchSafeFilterChip(props: {
  readonly label: string;
  readonly count?: number | undefined;
  readonly dotColor?: string | undefined;
  readonly selected: boolean;
  readonly surface: BoardSurface;
  readonly onPress: () => void;
}) {
  const { tokens } = props.surface;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.count !== undefined ? `${props.label} ${props.count}` : props.label}
      accessibilityState={{ selected: props.selected }}
      onPress={() => {
        triggerLightSelectionHaptic();
        props.onPress();
      }}
      style={{
        minHeight: MIN_TOUCH_TARGET_HEIGHT,
        justifyContent: "center",
      }}
      className="active:opacity-70"
    >
      <View
        style={[
          {
            height: 32,
            borderRadius: 16,
            paddingHorizontal: 12,
            flexDirection: "row",
            alignItems: "center",
            gap: 5,
          },
          props.selected ? props.surface.selectedChipStyle : props.surface.chipStyle,
        ]}
      >
        {props.dotColor ? (
          <View
            style={{
              width: 6,
              height: 6,
              borderRadius: 3,
              backgroundColor: props.dotColor,
            }}
          />
        ) : null}
        <AppText
          numberOfLines={1}
          style={{
            maxWidth: 148,
            fontSize: 12.5,
            lineHeight: 16,
            fontWeight: props.selected ? "600" : "500",
            color: props.selected ? tokens.lampText : tokens.t2,
            includeFontPadding: false,
          }}
        >
          {props.label}
        </AppText>
        {props.count !== undefined ? (
          <RNText
            style={[
              TABULAR_NUM_TEXT_STYLE,
              {
                fontSize: 12,
                lineHeight: 16,
                fontWeight: props.selected ? "600" : "400",
                color: props.selected ? tokens.lampText : tokens.t3,
              },
            ]}
          >
            {props.count}
          </RNText>
        ) : null}
      </View>
    </Pressable>
  );
}

function BoardHostAndProjectStrip(props: {
  readonly hostOptions: readonly BoardFilterSheetHostOption[];
  readonly projectOptions: readonly BoardProjectOption[];
  readonly selectedEnvironmentId: string | null;
  readonly selectedProjectKey: string | null;
  readonly surface: BoardSurface;
  readonly onSelectEnvironmentId: (envId: string | null) => void;
  readonly onSelectProjectKey: (projectKey: string | null) => void;
}) {
  const gt = useGT();
  const showRow = shouldShowProjectFilterRow(
    props.projectOptions.length,
    props.selectedProjectKey,
    props.hostOptions.length,
  );
  if (!showRow) return null;
  const { tokens } = props.surface;
  const showHosts = props.hostOptions.length > 1;
  const showProjects = props.projectOptions.length > 1 || props.selectedProjectKey !== null;

  return (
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
      {showHosts ? (
        <>
          <TouchSafeFilterChip
            label={gt("All hosts")}
            selected={props.selectedEnvironmentId === null}
            surface={props.surface}
            onPress={() => props.onSelectEnvironmentId(null)}
          />
          {props.hostOptions.map((host) => (
            <TouchSafeFilterChip
              key={host.environmentId}
              label={host.label}
              dotColor={host.online ? tokens.ok : tokens.t4}
              selected={props.selectedEnvironmentId === host.environmentId}
              surface={props.surface}
              onPress={() =>
                props.onSelectEnvironmentId(
                  props.selectedEnvironmentId === host.environmentId ? null : host.environmentId,
                )
              }
            />
          ))}
        </>
      ) : null}

      {showHosts && showProjects ? (
        <View style={{ width: 1, height: 18, backgroundColor: tokens.line, marginHorizontal: 2 }} />
      ) : null}

      {showProjects ? (
        <>
          <TouchSafeFilterChip
            label={gt("All projects")}
            selected={props.selectedProjectKey === null}
            surface={props.surface}
            onPress={() => props.onSelectProjectKey(null)}
          />
          {props.projectOptions.map((option) => (
            <TouchSafeFilterChip
              key={option.projectKey}
              label={option.name}
              count={option.count}
              selected={props.selectedProjectKey === option.projectKey}
              surface={props.surface}
              onPress={() =>
                props.onSelectProjectKey(
                  props.selectedProjectKey === option.projectKey ? null : option.projectKey,
                )
              }
            />
          ))}
        </>
      ) : null}
    </ScrollView>
  );
}

function OfflineCachedBanner(props: {
  readonly lastSyncLabel: string;
  readonly refreshing: boolean;
  readonly surface: BoardSurface;
  readonly onRetry: () => void;
}) {
  const gt = useGT();
  const { tokens } = props.surface;
  return (
    <View
      style={{
        marginHorizontal: BOARD_HORIZONTAL_INSET,
        marginTop: 10,
        borderRadius: 14,
        backgroundColor: tokens.statusWarnBg,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: props.surface.warnBorderColor,
        paddingLeft: 12,
        paddingRight: 6,
        paddingVertical: 4,
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
      }}
    >
      <SymbolView name="wifi.slash" size={14} tintColor={tokens.warn} />
      <View style={{ flex: 1, minWidth: 0, paddingVertical: 6 }}>
        <AppText
          numberOfLines={1}
          style={{
            fontSize: 13,
            lineHeight: 18,
            fontWeight: "600",
            color: tokens.warn,
            includeFontPadding: false,
          }}
        >
          {gt("Host offline. Showing the last synced data.")}
        </AppText>
        {props.lastSyncLabel ? (
          <AppText
            numberOfLines={1}
            style={{
              fontSize: 11.5,
              lineHeight: 15,
              color: tokens.warn,
              includeFontPadding: false,
            }}
          >
            {gt("Last synced {time}", { time: props.lastSyncLabel })}
          </AppText>
        ) : null}
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt("Retry host connection")}
        onPress={() => {
          triggerLightSelectionHaptic();
          props.onRetry();
        }}
        style={{
          minHeight: MIN_TOUCH_TARGET_HEIGHT,
          paddingHorizontal: 10,
          alignItems: "center",
          justifyContent: "center",
        }}
        className="active:opacity-70"
      >
        {props.refreshing ? (
          <AppActivityIndicator color={tokens.warn} />
        ) : (
          <AppText
            style={{
              fontSize: 13,
              lineHeight: 18,
              fontWeight: "600",
              color: tokens.warn,
              includeFontPadding: false,
            }}
          >
            {gt("Retry")}
          </AppText>
        )}
      </Pressable>
    </View>
  );
}

function BoardSearchHitBanner(props: {
  readonly query: string;
  readonly hitCount: number;
  readonly surface: BoardSurface;
  readonly onClear: () => void;
}) {
  const gt = useGT();
  const { tokens } = props.surface;
  return (
    <View
      style={{
        marginHorizontal: BOARD_HORIZONTAL_INSET,
        marginTop: 8,
        marginBottom: 4,
        paddingLeft: 12,
        paddingRight: 6,
        borderRadius: 12,
        backgroundColor: tokens.statusAccentBg,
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
          fontWeight: "500",
          color: tokens.lampText,
          includeFontPadding: false,
        }}
      >
        {gt("{count} tasks match {query}", { query: props.query.trim(), count: props.hitCount })}
      </AppText>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt("Clear search")}
        onPress={() => {
          triggerLightSelectionHaptic();
          props.onClear();
        }}
        style={{
          minHeight: MIN_TOUCH_TARGET_HEIGHT,
          paddingHorizontal: 10,
          justifyContent: "center",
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
          {gt("Clear")}
        </AppText>
      </Pressable>
    </View>
  );
}

function BoardSkeletonState(props: { readonly surface: BoardSurface }) {
  const { tokens } = props.surface;
  return (
    <View style={{ paddingHorizontal: BOARD_HORIZONTAL_INSET, paddingTop: 12, gap: 10 }}>
      {[0, 1, 2].map((index) => (
        <View key={index} style={[props.surface.cardStyle, { padding: 14, gap: 10 }]}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            <View style={{ width: 16, height: 16, borderRadius: 8, backgroundColor: tokens.seg }} />
            <View style={{ flex: 1, height: 16, borderRadius: 6, backgroundColor: tokens.seg }} />
            <View
              style={{ width: 54, height: 22, borderRadius: 11, backgroundColor: tokens.seg }}
            />
          </View>
          <View
            style={{
              marginLeft: 26,
              width: "68%",
              height: 12,
              borderRadius: 6,
              backgroundColor: tokens.seg,
            }}
          />
          <View
            style={{
              marginLeft: 26,
              width: "44%",
              height: 10,
              borderRadius: 5,
              backgroundColor: tokens.seg,
            }}
          />
        </View>
      ))}
    </View>
  );
}

function BoardStateEmptyCard(props: {
  readonly state: BoardScreenState;
  readonly activeFilterLabels: readonly string[];
  readonly emptyTitle?: string | undefined;
  readonly emptyDescription?: string | undefined;
  readonly surface: BoardSurface;
  readonly onPairHost: () => void;
  readonly onRetryConnect: () => void;
  readonly onResetFilters: () => void;
}) {
  const gt = useGT();
  const { surface, state } = props;
  const { tokens } = surface;

  if (state === "initial_sync") {
    return <BoardSkeletonState surface={surface} />;
  }

  const config =
    state === "unpaired"
      ? {
          icon: "desktopcomputer" as const,
          title: gt("No environments connected"),
          description: gt(
            "Connect a computer running Glimmer to see tasks, delegations, and collaboration.",
          ),
          actionLabel: gt("Add environment"),
          onAction: props.onPairHost,
        }
      : state === "offline_empty"
        ? {
            icon: "wifi.slash" as const,
            title: gt("Host offline"),
            description: gt("Tasks will appear when the host reconnects."),
            actionLabel: gt("Reconnect"),
            onAction: props.onRetryConnect,
          }
        : state === "filtered_empty"
          ? {
              icon: "line.3.horizontal.decrease.circle" as const,
              title: gt("No matches for these filters"),
              description:
                props.activeFilterLabels.length > 0
                  ? gt("Filters: {filters}", { filters: props.activeFilterLabels.join(" · ") })
                  : gt("Try a wider time range, another status, or a different search."),
              actionLabel: gt("Reset filters"),
              onAction: props.onResetFilters,
            }
          : {
              icon: "square.grid.2x2" as const,
              title: props.emptyTitle ?? gt("No tasks yet"),
              description:
                props.emptyDescription ??
                gt("Start a conversation or task to see its progress here."),
              actionLabel: undefined,
              onAction: undefined,
            };

  return (
    <View
      style={[
        surface.cardStyle,
        {
          marginHorizontal: BOARD_HORIZONTAL_INSET,
          marginTop: 12,
          paddingHorizontal: 20,
          paddingVertical: 28,
          alignItems: "center",
          gap: 8,
        },
      ]}
    >
      <SymbolView name={config.icon} size={24} tintColor={tokens.t3} />
      <AppText
        style={{
          fontSize: 15.5,
          lineHeight: 21,
          fontWeight: "600",
          color: tokens.t1,
          textAlign: "center",
          includeFontPadding: false,
        }}
      >
        {config.title}
      </AppText>
      <AppText
        style={{
          fontSize: 13,
          lineHeight: 19,
          color: tokens.t3,
          textAlign: "center",
          includeFontPadding: false,
        }}
      >
        {config.description}
      </AppText>
      {config.actionLabel && config.onAction ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            triggerLightSelectionHaptic();
            config.onAction?.();
          }}
          style={{
            marginTop: 6,
            minHeight: MIN_TOUCH_TARGET_HEIGHT,
            borderRadius: 14,
            paddingHorizontal: 20,
            backgroundColor: tokens.statusAccentBg,
            alignItems: "center",
            justifyContent: "center",
          }}
          className="active:opacity-75"
        >
          <AppText
            style={{
              fontSize: 14,
              lineHeight: 19,
              fontWeight: "600",
              color: tokens.lampText,
              includeFontPadding: false,
            }}
          >
            {config.actionLabel}
          </AppText>
        </Pressable>
      ) : null}
    </View>
  );
}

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

function SwarmBoardCard(props: {
  readonly swarm: BoardSwarmSummary;
  readonly showHost: boolean;
  readonly matchedThread: EnvironmentThreadShell | null;
  readonly nowMs: number;
  readonly surface: BoardSurface;
  readonly onOpenDetail: (swarm: BoardSwarmSummary) => void;
  readonly onOpenThread: (environmentId: EnvironmentId, threadId: string) => void;
}) {
  const gt = useGT();
  const { swarm, surface } = props;
  const { tokens } = surface;
  const isActive = swarm.status === "active";
  const hasRunning = swarm.runningMembers > 0;
  const updatedLabel = formatBoardRelativeTime(swarm.updatedAt, props.nowMs);
  const summaryText = formatSwarmMemberSummary(swarm);
  const visibleMembers = isActive
    ? swarm.members.filter((m) => m.state === "running" || m.state === "waiting").slice(0, 6)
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
          {[
            summaryText,
            swarm.tasks.length > 0 ? gt("{count} tasks", { count: swarm.tasks.length }) : null,
            swarm.messageCount > 0 ? gt("{count} messages", { count: swarm.messageCount }) : null,
            props.showHost && swarm.environmentLabel ? swarm.environmentLabel : null,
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

function readTaskShellObservation(environmentId: EnvironmentId): TaskShellObservation {
  const shell = appAtomRegistry.get(environmentShell.stateValueAtom(environmentId));
  return {
    status: shell.status,
    generation: shell.generation,
    hasError: Option.isSome(shell.error),
  };
}

function createScreenTaskRefreshController(
  setTaskRefreshing: (refreshing: boolean) => void,
  setNowMs: (nowMs: number) => void,
): TaskBoardRefreshController {
  return createTaskBoardRefreshController({
    readShell: readTaskShellObservation,
    refreshShell: (environmentId) => {
      appAtomRegistry.refresh(environmentShell.stateAtom(environmentId));
    },
    subscribeShell: (environmentId, listener) =>
      appAtomRegistry.subscribe(environmentShell.stateValueAtom(environmentId), (shell) => {
        listener({
          status: shell.status,
          generation: shell.generation,
          hasError: Option.isSome(shell.error),
        });
      }),
    onRefreshingChange: setTaskRefreshing,
    onTimestamp: setNowMs,
  });
}

export function PanoramicBoardScreen() {
  const gt = useGT();
  const m = useMessages();
  const isFocused = useIsFocused();
  const navigation = useNavigation();
  const tabActive = useContext(NativeWorkspaceTabActivityContext)?.active ?? true;
  const appActive = useAppActive();
  const screenVisible = isFocused && tabActive && appActive;
  const minuteNowMs = useNowMinuteMs(screenVisible);
  const insets = useSafeAreaInsets();
  const contentBottomInset = useContentBottomInset();
  const workspace = useWorkspaceTabs();
  const selectDetail = useSelectWorkspaceDetail();
  const { width: windowWidth } = useWindowDimensions();
  const { themeId, themeAppearance, themeVariables } = useAppearancePreferences();
  const { isReady: catalogReady, environments, presentationById } = useEnvironments();
  const cachesRead = useAtomValue(shellCachesReadAtom);
  const serverConfigs: ReadonlyMap<EnvironmentId, ServerConfig> = useServerConfigs();
  const retryEnvironment = useAtomCommand(environmentCatalog.retryNow, "environment retry");
  const interruptTurn = useAtomCommand(threadEnvironment.interruptTurn, "board thread interrupt");
  const threads = useThreadShells();
  const projects = useProjects();
  const {
    archiveThread,
    confirmDeleteThread,
    settleThread,
    unsettleThread,
    pinThread,
    unpinThread,
    snoozeThread,
    unsnoozeThread,
    renameThread,
  } = useThreadListActions();

  const { swipeEnabled, scrollGateHandlers } = useSwipeableScrollGate();

  const [segment, setSegment] = useAtom(panoramicBoardSegmentAtom);
  const [overviewFilters, setOverviewFilters] =
    useState<BoardTabFilters>(DEFAULT_BOARD_TAB_FILTERS);
  const [treesFilters, setTreesFilters] = useState<BoardTabFilters>(DEFAULT_BOARD_TAB_FILTERS);
  const [collabHostId, setCollabHostId] = useState<string | null>(null);
  const [collabQuery, setCollabQuery] = useState("");
  const [filterSheetOpen, setFilterSheetOpen] = useState(false);
  const [selectedSwarmKey, setSelectedSwarmKey] = useState<string | null>(null);
  const [expandedErrorKeys, setExpandedErrorKeys] = useState<readonly string[]>([]);
  const [expandedTreeKeys, setExpandedTreeKeys] = useState<readonly string[]>([]);
  const [historyExpanded, setHistoryExpanded] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [taskRefreshing, setTaskRefreshing] = useState(false);

  const effectiveNowMs = Math.max(nowMs, minuteNowMs);

  const isRainyWindow = themeId === "rainy-window";
  const surface = useMemo(
    () => resolveBoardSurface(themeAppearance, isRainyWindow, themeVariables),
    [isRainyWindow, themeAppearance, themeVariables],
  );
  const { tokens } = surface;

  const hostOptions = useMemo<readonly BoardFilterSheetHostOption[]>(
    () =>
      environments.map((env) => ({
        environmentId: String(env.environmentId),
        label: env.label,
        online: env.connection.phase === "connected",
      })),
    [environments],
  );

  const environmentLabelById = useMemo(() => {
    const map = new Map<string, string>();
    for (const env of environments) {
      map.set(String(env.environmentId), env.label);
    }
    return map;
  }, [environments]);

  const onlineEnvironmentIds = useMemo(() => {
    const set = new Set<string>();
    for (const env of environments) {
      if (env.connection.phase === "connected") {
        set.add(String(env.environmentId));
      }
    }
    return set;
  }, [environments]);

  const anySynchronizingAtom = useMemo(
    () =>
      Atom.make((get) =>
        environments.some((env) => {
          if (!env.entry.enabled) return false;
          return get(environmentShell.stateValueAtom(env.environmentId)).status === "synchronizing";
        }),
      ),
    [environments],
  );
  const anySynchronizing = useAtomValue(anySynchronizingAtom);

  const onlineSwarmTargetsAtom = useMemo(
    () =>
      Atom.make((get) => {
        const targets: BoardSwarmHostTarget[] = [];
        for (const [environmentId, env] of presentationById) {
          if (!env.entry.enabled || env.connection.phase !== "connected") continue;
          const prepared = Option.getOrNull(
            get(environmentSession.preparedConnectionValueAtom(environmentId)),
          );
          const connection = resolveCustomServerConnectionFromPrepared(prepared);
          if (connection === null) continue;
          targets.push({
            environmentId: String(environmentId),
            environmentLabel: env.entry.target.label,
            connection,
            connectionKey: `${environmentId}:${connection.httpBaseUrl}`,
          });
        }
        return targets;
      }),
    [presentationById],
  );
  const knownEnvironmentIds = useMemo(
    () => new Set(environments.map((env) => String(env.environmentId))),
    [environments],
  );

  const onlineSwarmTargets = useAtomValue(onlineSwarmTargetsAtom);
  const [swarmSnapshots, setSwarmSnapshots] = useState<ReadonlyMap<string, BoardSwarmHostSnapshot>>(
    () => new Map(),
  );
  const [subagentStatuses, setSubagentStatuses] = useState<readonly BoardSubagentStatusRecord[]>(
    () => [],
  );

  const taskRefreshControllerRef = useRef<TaskBoardRefreshController | null>(null);
  const [swarmController] = useState(() =>
    createMultiHostSwarmController({
      fetchSnapshot: fetchSwarmBoardsSnapshot,
      onChange: setSwarmSnapshots,
    }),
  );
  const [subagentController] = useState<MultiHostSubagentController>(() =>
    createMultiHostSubagentController({
      fetchSubagents: fetchMobileSubagentStatuses,
      onChange: setSubagentStatuses,
    }),
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- stops requests when Activity hides the tab while preserving its last snapshots
  useEffect(() => {
    return () => {
      taskRefreshControllerRef.current?.dispose();
      taskRefreshControllerRef.current = null;
      swarmController.pause();
      subagentController.pause();
    };
  }, [subagentController, swarmController]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches completed/idle subagent statuses omitted by the shell stream while visible
  useEffect(() => {
    if (!screenVisible) {
      subagentController.load({
        targets: onlineSwarmTargets,
        knownEnvironmentIds,
        mode: "paused",
      });
      return;
    }
    subagentController.load({
      targets: onlineSwarmTargets,
      knownEnvironmentIds,
      mode: "initial",
    });
  }, [knownEnvironmentIds, onlineSwarmTargets, screenVisible, subagentController]);

  const lastSubagentRefreshThreadsRef = useRef(threads);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refreshes subagent records when shell threads change so freshly finished subagents omitted by omitIdleSubagents stay visible
  useEffect(() => {
    if (lastSubagentRefreshThreadsRef.current === threads) return;
    lastSubagentRefreshThreadsRef.current = threads;
    if (!screenVisible || segment === "collaboration" || onlineSwarmTargets.length === 0) return;
    subagentController.load({
      targets: onlineSwarmTargets,
      knownEnvironmentIds,
      mode: "refresh",
    });
  }, [
    knownEnvironmentIds,
    onlineSwarmTargets,
    screenVisible,
    segment,
    subagentController,
    threads,
  ]);

  const familyMountRoots = useMemo(
    () =>
      selectBoardFamilyMountRoots({
        threads,
        subagentStatuses,
        expandedThreadKeys: expandedTreeKeys,
      }),
    [expandedTreeKeys, subagentStatuses, threads],
  );
  const familyMountRootsKey = useMemo(() => JSON.stringify(familyMountRoots), [familyMountRoots]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mounts thread families for active delegation roots so omitted idle subagents hydrate full shells while this screen is visible
  useEffect(() => {
    if (!screenVisible || segment === "collaboration") return;
    const roots = JSON.parse(familyMountRootsKey) as readonly BoardFamilyMountRoot[];
    if (roots.length === 0) return;
    const releases = roots.map((ref) =>
      threadFamilies.mount(appAtomRegistry, ref.environmentId, ref.threadId),
    );
    return () => {
      for (const release of releases) release();
    };
  }, [familyMountRootsKey, screenVisible, segment]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reconciles connected hosts and schedules collaboration snapshot requests
  useEffect(() => {
    if (!screenVisible) {
      swarmController.load({ targets: onlineSwarmTargets, mode: "paused" });
      return;
    }

    swarmController.load({
      targets: onlineSwarmTargets,
      mode: segment === "collaboration" ? "resume" : "initial",
    });
    if (segment === "collaboration" && onlineSwarmTargets.length > 0) {
      const timer = setInterval(() => {
        swarmController.load({
          targets: onlineSwarmTargets,
          mode: "poll",
        });
      }, SWARM_POLL_INTERVAL_MS);
      return () => clearInterval(timer);
    }
  }, [onlineSwarmTargets, screenVisible, segment, swarmController]);

  const providersByEnvironment = useMemo(
    () =>
      new Map([...serverConfigs].map(([id, config]) => [id as string, config.providers] as const)),
    [serverConfigs],
  );
  const overviewBoard = useMemo(
    () =>
      buildPanoramicBoard({
        threads,
        projects,
        subagentStatuses,
        providersByEnvironment,
        range: overviewFilters.range,
        bucket: overviewFilters.bucket,
        environmentId: overviewFilters.environmentId,
        environmentLabels: environmentLabelById,
        projectKey: overviewFilters.projectKey,
        query: overviewFilters.query,
        now: effectiveNowMs,
      }),
    [
      effectiveNowMs,
      environmentLabelById,
      overviewFilters,
      projects,
      providersByEnvironment,
      subagentStatuses,
      threads,
    ],
  );

  const treesBoard = useMemo(
    () =>
      buildPanoramicBoard({
        threads,
        projects,
        subagentStatuses,
        providersByEnvironment,
        range: treesFilters.range,
        bucket: treesFilters.bucket,
        environmentId: treesFilters.environmentId,
        environmentLabels: environmentLabelById,
        projectKey: treesFilters.projectKey,
        query: treesFilters.query,
        now: effectiveNowMs,
      }),
    [
      effectiveNowMs,
      environmentLabelById,
      projects,
      providersByEnvironment,
      subagentStatuses,
      threads,
      treesFilters,
    ],
  );

  const {
    boards: allSwarmBoards,
    failedHosts,
    refreshing: swarmRefreshing,
  } = useMemo(
    () => selectMultiHostSwarmState(onlineSwarmTargets, swarmSnapshots),
    [onlineSwarmTargets, swarmSnapshots],
  );
  const visibleFailedHosts = failedHosts.filter(
    (host) => collabHostId === null || host.environmentId === collabHostId,
  );

  const filteredSwarmBoards = useMemo(() => {
    const q = collabQuery.trim().toLocaleLowerCase();
    return allSwarmBoards.filter((board) => {
      if (collabHostId !== null && board.environmentId !== collabHostId) return false;
      if (q.length === 0) return true;
      return (
        board.title.toLocaleLowerCase().includes(q) ||
        (board.goalTitle ?? "").toLocaleLowerCase().includes(q) ||
        (board.goalLine ?? "").toLocaleLowerCase().includes(q) ||
        (board.environmentLabel ?? "").toLocaleLowerCase().includes(q) ||
        board.members.some((m) => m.name.toLocaleLowerCase().includes(q)) ||
        (board.latestMessage?.text ?? "").toLocaleLowerCase().includes(q)
      );
    });
  }, [allSwarmBoards, collabHostId, collabQuery]);

  const { active: allActiveSwarms } = useMemo(
    () => partitionSwarmBoards(allSwarmBoards),
    [allSwarmBoards],
  );
  const { active: activeSwarms, completed: completedSwarms } = useMemo(
    () => partitionSwarmBoards(filteredSwarmBoards),
    [filteredSwarmBoards],
  );

  const selectedSwarm = useMemo(() => {
    if (!selectedSwarmKey) return null;
    return (
      allSwarmBoards.find(
        (board) => `${board.environmentId ?? ""}:${board.swarmId}` === selectedSwarmKey,
      ) ?? null
    );
  }, [allSwarmBoards, selectedSwarmKey]);
  if (selectedSwarmKey !== null && selectedSwarm === null) {
    setSelectedSwarmKey(null);
  }

  const segmentOptions = useMemo<
    readonly { readonly value: BoardSegment; readonly label: string }[]
  >(
    () => [
      { value: "overview", label: gt("Overview") },
      { value: "trees", label: gt("Delegation trees") },
      {
        value: "collaboration",
        label:
          allActiveSwarms.length > 0
            ? gt("Collaboration ({count})", { count: allActiveSwarms.length })
            : gt("Collaboration"),
      },
    ],
    [allActiveSwarms.length, gt],
  );

  const activeFilters = segment === "trees" ? treesFilters : overviewFilters;
  const setActiveFilters = segment === "trees" ? setTreesFilters : setOverviewFilters;
  const activeBoard = segment === "trees" ? treesBoard : overviewBoard;
  const currentRangeOption =
    RANGE_OPTIONS.find((option) => option.value === activeFilters.range) ?? RANGE_OPTIONS[3]!;

  const activeProjectNameByKey = useMemo(() => {
    const map = new Map<string, string>();
    for (const option of activeBoard.projectOptions) {
      map.set(option.projectKey, option.name);
    }
    return map;
  }, [activeBoard.projectOptions]);

  const overviewHasFilter = hasBoardFiltersActive(overviewFilters);
  const treesHasFilter = hasBoardFiltersActive(treesFilters);

  const overviewScreenState = resolveBoardScreenState({
    catalogReady,
    environmentCount: environments.length,
    onlineEnvironmentCount: onlineEnvironmentIds.size,
    totalThreadCount: threads.length,
    visibleItemCount: overviewBoard.items.length,
    cachesRead,
    anySynchronizing,
    hasActiveFilter: overviewHasFilter,
    query: overviewFilters.query,
  });

  const treesItems = useMemo(() => {
    const groups = new Map<string, BoardItem[]>();
    for (const { root } of treesBoard.delegationTrees) {
      const group = groups.get(root.projectKey);
      if (group) group.push(root);
      else groups.set(root.projectKey, [root]);
    }
    return Array.from(groups.values()).flat();
  }, [treesBoard.delegationTrees]);

  const treesScreenState = resolveBoardScreenState({
    catalogReady,
    environmentCount: environments.length,
    onlineEnvironmentCount: onlineEnvironmentIds.size,
    totalThreadCount: threads.length,
    visibleItemCount: treesItems.length,
    cachesRead,
    anySynchronizing,
    hasActiveFilter: treesHasFilter,
    query: treesFilters.query,
  });

  const lastSyncLabel = useMemo(() => {
    let latestMs = 0;
    for (const thread of threads) {
      const ms = Date.parse(thread.updatedAt);
      if (Number.isFinite(ms) && ms > latestMs) latestMs = ms;
    }
    return latestMs > 0
      ? formatBoardRelativeTime(new Date(latestMs).toISOString(), effectiveNowMs)
      : "";
  }, [effectiveNowMs, threads]);

  const bottomPadding = resolveBoardBottomPadding({
    contentBottomInset,
    safeAreaBottom: insets.bottom,
    workspaceBottomClearance: workspace?.bottomClearance,
  });

  const bannerEnvironmentId = useMemo<EnvironmentId | null>(() => {
    if (overviewFilters.environmentId) {
      const matched = environments.find(
        (env) => String(env.environmentId) === overviewFilters.environmentId,
      );
      if (matched && matched.connection.phase === "connected") {
        return matched.environmentId;
      }
    }
    return environments.find((env) => env.connection.phase === "connected")?.environmentId ?? null;
  }, [environments, overviewFilters.environmentId]);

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

  const handleStopThread = (thread: EnvironmentThreadShell) => {
    const runId = thread.runtime?.activeRunId ?? thread.latestRun?.runId ?? null;
    if (
      runId === null ||
      !readEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope)
    ) {
      openThread(thread.environmentId, thread.id);
      return;
    }
    Dialog.confirm({
      title: gt("Stop this task?"),
      message: gt("This will interrupt the current turn in {title}.", {
        title: displayThreadTitle(thread.title, m),
      }),
      confirmText: gt("Stop"),
      destructive: true,
      onConfirm: () => {
        void interruptTurn({
          environmentId: thread.environmentId,
          input: { threadId: thread.id, runId },
        });
      },
    });
  };

  const threadActions: BoardThreadActionHandlers = {
    onOpenThread: openThread,
    onStopThread: handleStopThread,
    onSettleThread: settleThread,
    onUnsettleThread: unsettleThread,
    onArchiveThread: archiveThread,
    onDeleteThread: confirmDeleteThread,
    onPinThread: pinThread,
    onUnpinThread: unpinThread,
    onSnoozeThread: snoozeThread,
    onUnsnoozeThread: unsnoozeThread,
    onRenameThread: renameThread,
  };

  const handleSelectOverviewBucket = (target: BoardBucket) => {
    setOverviewFilters((prev) => ({
      ...prev,
      bucket: target === "all" ? "all" : prev.bucket === target ? "all" : target,
    }));
  };

  const handleResetActiveFilters = () => {
    setActiveFilters(DEFAULT_BOARD_TAB_FILTERS);
  };

  const handleSelectSegment = (next: BoardSegment) => {
    triggerLightSelectionHaptic();
    Keyboard.dismiss();
    setSegment(next);
  };

  const handleTaskRefresh = () => {
    if (taskRefreshControllerRef.current === null) {
      taskRefreshControllerRef.current = createScreenTaskRefreshController(
        setTaskRefreshing,
        setNowMs,
      );
    }
    taskRefreshControllerRef.current.start({
      environmentIds: selectTaskRefreshEnvironmentIds(environments),
      retryEnvironment,
    });
    subagentController.load({
      targets: onlineSwarmTargets,
      knownEnvironmentIds,
      mode: "manual",
    });
    for (const ref of familyMountRoots) {
      threadFamilies.refresh(appAtomRegistry, ref.environmentId, ref.threadId);
    }
  };

  const handleSwarmRefresh = () => {
    setNowMs(Date.now());
    swarmController.load({
      targets: onlineSwarmTargets,
      mode: "manual",
    });
  };

  const handleToggleErrorDetail = (threadKey: string) => {
    setExpandedErrorKeys((current) =>
      current.includes(threadKey)
        ? current.filter((key) => key !== threadKey)
        : [...current, threadKey],
    );
  };

  const handleToggleExpandChildren = (threadKey: string) => {
    setExpandedTreeKeys((current) =>
      current.includes(threadKey)
        ? current.filter((key) => key !== threadKey)
        : [...current, threadKey],
    );
  };

  const handlePairHost = () => {
    openSettings(navigation as never, "SettingsEnvironmentNew");
  };

  const taskFilterMenu: AppBarMenu = useMemo(() => {
    const customized =
      activeFilters.range !== "all" ||
      activeFilters.environmentId !== null ||
      activeFilters.projectKey !== null ||
      activeFilters.bucket !== "all";
    const items: AppBarMenuItem[] = [
      {
        id: "range-group",
        title: gt("Time range"),
        inline: true,
        items: RANGE_OPTIONS.map((option) => ({
          id: `range:${option.value}`,
          title: option.label,
          selected: activeFilters.range === option.value,
          onPress: () => {
            triggerLightSelectionHaptic();
            setActiveFilters((prev) => ({ ...prev, range: option.value }));
            setNowMs(Date.now());
          },
        })),
      },
      {
        id: "open-filter-sheet",
        title: gt("More filters…"),
        icon: "slider.horizontal.3",
        onPress: () => {
          triggerLightSelectionHaptic();
          Keyboard.dismiss();
          setFilterSheetOpen(true);
        },
      },
      ...(customized
        ? [
            {
              id: "reset-filters",
              title: gt("Reset all filters"),
              icon: "arrow.counterclockwise",
              destructive: true,
              onPress: () => {
                triggerLightSelectionHaptic();
                setActiveFilters(DEFAULT_BOARD_TAB_FILTERS);
              },
            } satisfies AppBarMenuItem,
          ]
        : []),
    ];
    return {
      title: gt("Filters · {range}", { range: currentRangeOption.shortLabel }),
      icon: customized
        ? "line.3.horizontal.decrease.circle.fill"
        : "line.3.horizontal.decrease.circle",
      items,
    };
  }, [activeFilters, currentRangeOption.shortLabel, gt, setActiveFilters]);

  const collabHostMenu: AppBarMenu | null = useMemo(() => {
    if (hostOptions.length <= 1) return null;
    const customized = collabHostId !== null;
    return {
      title: gt("Filter hosts"),
      icon: customized
        ? "line.3.horizontal.decrease.circle.fill"
        : "line.3.horizontal.decrease.circle",
      items: [
        {
          id: "collab-host:all",
          title: gt("All online hosts"),
          selected: collabHostId === null,
          onPress: () => setCollabHostId(null),
        },
        ...hostOptions.map((host) => ({
          id: `collab-host:${host.environmentId}`,
          title: host.label,
          subtitle: host.online ? gt("Online") : gt("Offline"),
          selected: collabHostId === host.environmentId,
          onPress: () => setCollabHostId(host.environmentId),
        })),
      ],
    };
  }, [collabHostId, gt, hostOptions]);

  const activeSearchValue = segment === "collaboration" ? collabQuery : activeFilters.query;
  const handleActiveSearchChange = (value: string) => {
    if (segment === "collaboration") {
      setCollabQuery(value);
      return;
    }
    setActiveFilters((prev) => ({ ...prev, query: value }));
  };

  const expandedErrorKeySet = useMemo(() => new Set(expandedErrorKeys), [expandedErrorKeys]);
  const expandedTreeKeySet = useMemo(() => new Set(expandedTreeKeys), [expandedTreeKeys]);
  const fullSwipeWidth = Math.max(280, windowWidth - BOARD_HORIZONTAL_INSET * 2);
  const showHostMeta = environments.length > 1;
  const kpiTiles = useMemo(
    () =>
      selectBoardKpiTiles({
        counts: overviewBoard.counts,
        totalActiveSubagents: overviewBoard.totalActiveSubagents,
        rangeShortLabel: (
          RANGE_OPTIONS.find((opt) => opt.value === overviewFilters.range) ?? RANGE_OPTIONS[3]!
        ).shortLabel,
      }),
    [overviewBoard.counts, overviewBoard.totalActiveSubagents, overviewFilters.range],
  );

  const listExtraData = `${effectiveNowMs}:${screenVisible ? 1 : 0}:${isRainyWindow ? 1 : 0}:${surface.isDark ? 1 : 0}:${activeFilters.query}:${expandedErrorKeys.join("|")}:${expandedTreeKeys.join("|")}:${onlineEnvironmentIds.size}`;

  const emptySwarmTitle =
    onlineSwarmTargets.length === 0
      ? gt("No hosts online")
      : collabQuery.trim().length > 0 || collabHostId !== null
        ? gt("No teams match these filters")
        : gt("No active teams");
  const emptySwarmDetail =
    onlineSwarmTargets.length === 0
      ? gt("Connect a host to see agents working together.")
      : collabQuery.trim().length > 0 || collabHostId !== null
        ? gt("Try another host or clear the search.")
        : gt("Active members and progress appear here when agents work together.");

  return (
    <View className={cn("flex-1", isRainyWindow ? "bg-transparent" : "bg-screen")}>
      {isRainyWindow ? <RainyWindowBackground appearance={themeAppearance} /> : null}

      <AppBar
        title={gt("Board")}
        titleContent={
          isRainyWindow ? (
            <GlimmerHeaderTitle title={gt("Board")} appearance={themeAppearance} fit />
          ) : undefined
        }
        iosTitleContent={
          isRainyWindow ? (
            <GlimmerHeaderTitle title={gt("Board")} appearance={themeAppearance} fit />
          ) : undefined
        }
        search={{
          value: activeSearchValue,
          onChangeText: handleActiveSearchChange,
          placeholder:
            segment === "collaboration"
              ? gt("Search teams or members")
              : gt("Search tasks, projects, branches, or models"),
          accessibilityLabel: segment === "collaboration" ? gt("Search teams") : gt("Search tasks"),
          mode: "collapsible",
          compactToolbar: false,
        }}
        menus={
          segment === "collaboration"
            ? collabHostMenu
              ? [collabHostMenu]
              : undefined
            : [taskFilterMenu]
        }
        actions={
          segment === "collaboration"
            ? [
                {
                  accessibilityLabel: gt("Refresh collaboration"),
                  icon: "arrow.clockwise",
                  loading: swarmRefreshing,
                  onPress: handleSwarmRefresh,
                },
              ]
            : undefined
        }
        hideBottomBorder
      />

      {segment === "overview" ? (
        <SwipeableScrollGateProvider enabled={swipeEnabled}>
          <LegendList
            className="flex-1"
            renderScrollComponent={NativeScrollView}
            contentInsetAdjustmentBehavior="automatic"
            automaticallyAdjustsScrollIndicatorInsets={Platform.OS === "ios"}
            data={overviewBoard.items}
            extraData={listExtraData}
            keyExtractor={taskKeyExtractor}
            estimatedItemSize={148}
            drawDistance={500}
            recycleItems
            keyboardDismissMode="on-drag"
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            {...scrollGateHandlers}
            contentContainerStyle={{ paddingBottom: bottomPadding }}
            refreshControl={
              <RefreshControl refreshing={taskRefreshing} onRefresh={handleTaskRefresh} />
            }
            ListHeaderComponent={
              <View style={{ paddingBottom: 10 }}>
                <BoardSegmentedControl
                  options={segmentOptions}
                  selected={segment}
                  surface={surface}
                  onSelect={handleSelectSegment}
                />

                {overviewScreenState.showOfflineBanner ? (
                  <OfflineCachedBanner
                    lastSyncLabel={lastSyncLabel}
                    refreshing={taskRefreshing}
                    surface={surface}
                    onRetry={handleTaskRefresh}
                  />
                ) : null}

                {overviewScreenState.state !== "unpaired" &&
                overviewScreenState.state !== "offline_empty" ? (
                  <BoardKpiGrid
                    tiles={kpiTiles}
                    activeBucket={overviewFilters.bucket}
                    surface={surface}
                    onSelectBucket={handleSelectOverviewBucket}
                  />
                ) : null}

                {bannerEnvironmentId !== null ? (
                  <View style={{ marginTop: 2 }}>
                    <View style={{ marginHorizontal: BOARD_HORIZONTAL_INSET, marginTop: 8 }}>
                      <BuildProgressBanner
                        environmentId={bannerEnvironmentId}
                        appearance={themeAppearance}
                        visible={screenVisible}
                        variant="strip"
                        stacked
                      />
                    </View>
                    <ActiveWaitsBanner
                      environmentId={bannerEnvironmentId}
                      appearance={themeAppearance}
                      visible={screenVisible}
                      variant="card"
                      onNavigateThread={(threadId) => openThread(bannerEnvironmentId, threadId)}
                    />
                  </View>
                ) : null}

                <BoardHostAndProjectStrip
                  hostOptions={hostOptions}
                  projectOptions={overviewBoard.projectOptions}
                  selectedEnvironmentId={overviewFilters.environmentId}
                  selectedProjectKey={overviewFilters.projectKey}
                  surface={surface}
                  onSelectEnvironmentId={(envId) =>
                    setOverviewFilters((prev) => ({
                      ...prev,
                      environmentId: envId,
                      projectKey: null,
                    }))
                  }
                  onSelectProjectKey={(projectKey) =>
                    setOverviewFilters((prev) => ({ ...prev, projectKey }))
                  }
                />

                {overviewScreenState.state === "searching" ? (
                  <BoardSearchHitBanner
                    query={overviewFilters.query}
                    hitCount={overviewBoard.items.length}
                    surface={surface}
                    onClear={() => setOverviewFilters((prev) => ({ ...prev, query: "" }))}
                  />
                ) : null}

                {overviewBoard.items.length > 0 ? (
                  <View
                    style={{
                      marginTop: 14,
                      paddingHorizontal: BOARD_HORIZONTAL_INSET,
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                    }}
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
                      {gt("Tasks ({count})", { count: overviewBoard.items.length })}
                    </AppText>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={gt("Open filters")}
                      onPress={() => {
                        triggerLightSelectionHaptic();
                        setFilterSheetOpen(true);
                      }}
                      style={{
                        minHeight: MIN_TOUCH_TARGET_HEIGHT,
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 4,
                        paddingHorizontal: 4,
                      }}
                      className="active:opacity-65"
                    >
                      <AppText
                        style={{
                          fontSize: 12.5,
                          lineHeight: 17,
                          fontWeight: "500",
                          color: overviewFilters.range !== "all" ? tokens.lampText : tokens.t3,
                          includeFontPadding: false,
                        }}
                      >
                        {
                          (
                            RANGE_OPTIONS.find((opt) => opt.value === overviewFilters.range) ??
                            RANGE_OPTIONS[3]!
                          ).label
                        }
                      </AppText>
                      <SymbolView
                        name="chevron.down"
                        size={10}
                        tintColor={overviewFilters.range !== "all" ? tokens.lampText : tokens.t3}
                      />
                    </Pressable>
                  </View>
                ) : null}
              </View>
            }
            ListEmptyComponent={
              <BoardStateEmptyCard
                state={overviewScreenState.state}
                activeFilterLabels={describeActiveBoardFilters({
                  filters: overviewFilters,
                  environmentLabelById,
                  projectNameByKey: activeProjectNameByKey,
                })}
                surface={surface}
                onPairHost={handlePairHost}
                onRetryConnect={handleTaskRefresh}
                onResetFilters={() => setOverviewFilters(DEFAULT_BOARD_TAB_FILTERS)}
              />
            }
            renderItem={({ item }) => (
              <BoardTaskCard
                item={item}
                hostLabel={environmentLabelById.get(String(item.thread.environmentId)) ?? null}
                showHost={showHostMeta}
                isHostOnline={onlineEnvironmentIds.has(String(item.thread.environmentId))}
                serverConfigs={serverConfigs}
                onlineEnvironmentIds={onlineEnvironmentIds}
                nowMs={effectiveNowMs}
                timerActive={screenVisible}
                query={overviewFilters.query}
                fullSwipeWidth={fullSwipeWidth}
                errorExpanded={expandedErrorKeySet.has(item.threadKey)}
                childrenExpanded={expandedTreeKeySet.has(item.threadKey)}
                surface={surface}
                onToggleErrorDetail={handleToggleErrorDetail}
                onToggleExpandChildren={handleToggleExpandChildren}
                actions={threadActions}
              />
            )}
          />
        </SwipeableScrollGateProvider>
      ) : segment === "trees" ? (
        <SwipeableScrollGateProvider enabled={swipeEnabled}>
          <LegendList
            className="flex-1"
            renderScrollComponent={NativeScrollView}
            contentInsetAdjustmentBehavior="automatic"
            automaticallyAdjustsScrollIndicatorInsets={Platform.OS === "ios"}
            data={treesItems}
            extraData={listExtraData}
            keyExtractor={taskKeyExtractor}
            estimatedItemSize={210}
            drawDistance={500}
            recycleItems
            keyboardDismissMode="on-drag"
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            {...scrollGateHandlers}
            contentContainerStyle={{ paddingBottom: bottomPadding }}
            refreshControl={
              <RefreshControl refreshing={taskRefreshing} onRefresh={handleTaskRefresh} />
            }
            ListHeaderComponent={
              <View style={{ paddingBottom: 10 }}>
                <BoardSegmentedControl
                  options={segmentOptions}
                  selected={segment}
                  surface={surface}
                  onSelect={handleSelectSegment}
                />

                {treesScreenState.showOfflineBanner ? (
                  <OfflineCachedBanner
                    lastSyncLabel={lastSyncLabel}
                    refreshing={taskRefreshing}
                    surface={surface}
                    onRetry={handleTaskRefresh}
                  />
                ) : null}

                <BoardHostAndProjectStrip
                  hostOptions={hostOptions}
                  projectOptions={treesBoard.projectOptions}
                  selectedEnvironmentId={treesFilters.environmentId}
                  selectedProjectKey={treesFilters.projectKey}
                  surface={surface}
                  onSelectEnvironmentId={(envId) =>
                    setTreesFilters((prev) => ({
                      ...prev,
                      environmentId: envId,
                      projectKey: null,
                    }))
                  }
                  onSelectProjectKey={(projectKey) =>
                    setTreesFilters((prev) => ({ ...prev, projectKey }))
                  }
                />

                {treesHasFilter ? (
                  <View
                    style={{
                      marginHorizontal: BOARD_HORIZONTAL_INSET,
                      marginTop: 8,
                      paddingLeft: 12,
                      paddingRight: 6,
                      borderRadius: 12,
                      backgroundColor: tokens.seg,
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
                        color: tokens.t2,
                        includeFontPadding: false,
                      }}
                    >
                      {gt("Delegation filters")}
                      {describeActiveBoardFilters({
                        filters: treesFilters,
                        environmentLabelById,
                        projectNameByKey: activeProjectNameByKey,
                      }).join(" · ")}
                    </AppText>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => {
                        triggerLightSelectionHaptic();
                        setTreesFilters(DEFAULT_BOARD_TAB_FILTERS);
                      }}
                      style={{
                        minHeight: MIN_TOUCH_TARGET_HEIGHT,
                        paddingHorizontal: 10,
                        justifyContent: "center",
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
                        {gt("Reset")}
                      </AppText>
                    </Pressable>
                  </View>
                ) : null}

                <View
                  style={{
                    marginTop: 14,
                    paddingHorizontal: BOARD_HORIZONTAL_INSET,
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                  }}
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
                    {gt("Delegation trees ({count})", { count: treesBoard.delegationTrees.length })}
                  </AppText>
                  <RNText
                    style={[
                      TABULAR_NUM_TEXT_STYLE,
                      {
                        fontSize: 12.5,
                        lineHeight: 17,
                        fontWeight: "500",
                        color: treesBoard.totalActiveSubagents > 0 ? tokens.lampText : tokens.t3,
                      },
                    ]}
                  >
                    {treesBoard.totalActiveSubagents > 0
                      ? gt("{count} subtasks running", { count: treesBoard.totalActiveSubagents })
                      : gt("Grouped by parent conversation")}
                  </RNText>
                </View>
              </View>
            }
            ListEmptyComponent={
              <BoardStateEmptyCard
                state={treesScreenState.state}
                activeFilterLabels={describeActiveBoardFilters({
                  filters: treesFilters,
                  environmentLabelById,
                  projectNameByKey: activeProjectNameByKey,
                })}
                emptyTitle={gt("No delegation trees yet")}
                emptyDescription={gt("Delegated work appears here under its parent conversation.")}
                surface={surface}
                onPairHost={handlePairHost}
                onRetryConnect={handleTaskRefresh}
                onResetFilters={() => setTreesFilters(DEFAULT_BOARD_TAB_FILTERS)}
              />
            }
            renderItem={({ item, index }) => (
              <View>
                {treesItems[index - 1]?.projectKey !== item.projectKey ? (
                  <AppText className="mx-4 mb-1 mt-3 font-t3-semibold text-foreground">
                    {item.thread.projectId === null ? gt("No project") : item.projectName}
                  </AppText>
                ) : null}
                <BoardTaskCard
                  item={item}
                  hostLabel={environmentLabelById.get(String(item.thread.environmentId)) ?? null}
                  showHost={showHostMeta}
                  isHostOnline={onlineEnvironmentIds.has(String(item.thread.environmentId))}
                  serverConfigs={serverConfigs}
                  onlineEnvironmentIds={onlineEnvironmentIds}
                  nowMs={effectiveNowMs}
                  timerActive={screenVisible}
                  query={treesFilters.query}
                  fullSwipeWidth={fullSwipeWidth}
                  expandAllChildrenByDefault
                  errorExpanded={expandedErrorKeySet.has(item.threadKey)}
                  childrenExpanded
                  surface={surface}
                  onToggleErrorDetail={handleToggleErrorDetail}
                  onToggleExpandChildren={handleToggleExpandChildren}
                  actions={threadActions}
                />
              </View>
            )}
          />
        </SwipeableScrollGateProvider>
      ) : (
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
      )}

      <BoardFilterSheet
        open={filterSheetOpen}
        filters={activeFilters}
        hostOptions={hostOptions}
        projectOptions={activeBoard.projectOptions}
        showBucketSection={segment === "overview"}
        surface={surface}
        onChangeRange={(nextRange: BoardRange) => {
          setActiveFilters((prev) => ({ ...prev, range: nextRange }));
          setNowMs(Date.now());
        }}
        onChangeBucket={(nextBucket: BoardBucket) =>
          setActiveFilters((prev) => ({ ...prev, bucket: nextBucket }))
        }
        onChangeEnvironmentId={(envId) =>
          setActiveFilters((prev) => ({ ...prev, environmentId: envId, projectKey: null }))
        }
        onChangeProjectKey={(projectKey) => setActiveFilters((prev) => ({ ...prev, projectKey }))}
        onResetAll={handleResetActiveFilters}
        onClose={() => setFilterSheetOpen(false)}
      />

      <BoardSwarmDetailSheet
        swarm={selectedSwarm}
        threads={threads}
        nowMs={effectiveNowMs}
        surface={surface}
        onRefresh={handleSwarmRefresh}
        onOpenThread={openThread}
        onClose={() => setSelectedSwarmKey(null)}
      />
    </View>
  );
}
