/* oxlint-disable t3code/no-untranslated-copy -- custom mobile panoramic board screen intentionally renders concise Chinese UI copy */
import { useAtomValue } from "@effect/atom-react";
import { LegendList } from "@legendapp/list/react-native";
import type { MenuAction } from "@react-native-menu/menu";
import { useIsFocused, useNavigation } from "@react-navigation/native";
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
import { GlimmerLampDot } from "../../components/ui/GlimmerLampDot";
import { Menu } from "../../components/ui/Menu";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { useContentBottomInset, useContentTopInset } from "../../components/ui/useBarInset";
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
  type BoardSwarmMember,
  type BoardSwarmSummary,
} from "../../custom/panoramicBoard";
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
import { threadEnvironment } from "../../state/threads";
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
  const { surface } = props;
  const { tokens } = surface;
  return (
    <View
      accessibilityRole="tablist"
      accessibilityLabel="看板分段"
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
            const isWarn = tile.tone === "warn";
            const isLive = tile.tone === "live";
            const isError = tile.tone === "error";
            const accentColor = isWarn
              ? tokens.warn
              : isLive
                ? tokens.lampText
                : isError
                  ? tile.count > 0 || selected
                    ? tokens.bad
                    : tokens.ok
                  : tokens.t1;
            const selectedBorderColor = isWarn
              ? surface.warnBorderColor
              : isLive
                ? surface.accentBorderColor
                : isError
                  ? surface.errorBorderColor
                  : surface.accentBorderColor;
            const selectedBgColor = isWarn
              ? tokens.statusWarnBg
              : isLive
                ? tokens.statusAccentBg
                : isError
                  ? tokens.statusErrorBg
                  : tokens.statusAccentBg;

            return (
              <Pressable
                key={tile.bucket}
                accessibilityRole="button"
                accessibilityLabel={`${tile.label} ${tile.count} 项${tile.totalCount !== undefined ? `，共 ${tile.totalCount} 项` : ""}${selected ? "，已筛选，再次点击查看全部" : ""}`}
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
                    borderColor: selected
                      ? selectedBorderColor
                      : isWarn && tile.count > 0
                        ? surface.warnBorderColor
                        : isError && tile.count > 0
                          ? surface.errorBorderColor
                          : tokens.line,
                    backgroundColor: selected ? selectedBgColor : tokens.sheet,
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
                      <GlimmerLampDot appearance={surface.appearance} size="sm" />
                    ) : (
                      <View
                        style={{
                          width: 7,
                          height: 7,
                          borderRadius: 4,
                          backgroundColor:
                            isWarn && tile.count > 0
                              ? tokens.warn
                              : isError && tile.count > 0
                                ? tokens.bad
                                : isError
                                  ? tokens.ok
                                  : tokens.t4,
                        }}
                      />
                    )}
                    <AppText
                      numberOfLines={1}
                      style={{
                        fontSize: 13,
                        lineHeight: 18,
                        fontWeight: "600",
                        color: selected
                          ? accentColor
                          : isWarn && tile.count > 0
                            ? tokens.warn
                            : isError && tile.count > 0
                              ? tokens.bad
                              : tokens.t2,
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
                        color:
                          tile.count === 0 && !selected && !isError
                            ? tokens.t3
                            : isError && tile.count === 0 && !selected
                              ? tokens.t2
                              : accentColor,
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
                    color: selected ? accentColor : tokens.t3,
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
            label="全部主机"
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
            label="全部项目"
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
          主机离线 · 展示缓存（计时已冻结）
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
            上次同步：{props.lastSyncLabel}
          </AppText>
        ) : null}
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="重试连接主机"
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
            重试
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
        搜索“{props.query.trim()}”命中 {props.hitCount} 项任务
      </AppText>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="清空搜索关键词"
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
          清空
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
  const { surface, state } = props;
  const { tokens } = surface;

  if (state === "initial_sync") {
    return <BoardSkeletonState surface={surface} />;
  }

  const config =
    state === "unpaired"
      ? {
          icon: "desktopcomputer" as const,
          title: "尚未配对电脑主机",
          description: "配对一台运行微光服务的电脑后，全部任务状态、委派树与团队协作会同步到这里。",
          actionLabel: "去配对主机",
          onAction: props.onPairHost,
        }
      : state === "offline_empty"
        ? {
            icon: "wifi.slash" as const,
            title: "主机暂未在线",
            description: "当前没有可用的本地任务缓存，连接恢复后会自动同步最新任务。",
            actionLabel: "重新连接",
            onAction: props.onRetryConnect,
          }
        : state === "filtered_empty"
          ? {
              icon: "line.3.horizontal.decrease.circle" as const,
              title: "当前筛选条件下没有匹配项",
              description:
                props.activeFilterLabels.length > 0
                  ? `已生效：${props.activeFilterLabels.join(" · ")}`
                  : "试试放宽时间范围、切换状态或清空搜索关键词。",
              actionLabel: "一键重置筛选",
              onAction: props.onResetFilters,
            }
          : {
              icon: "square.grid.2x2" as const,
              title: props.emptyTitle ?? "暂无任务记录",
              description:
                props.emptyDescription ?? "发起一次对话或任务后，实时进度与状态会汇总在这里。",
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
        <GlimmerLampDot appearance={surface.appearance} size="sm" />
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
      { id: "detail", title: "查看协作详情", image: "doc.text.magnifyingglass" },
    ];
    if (props.matchedThread) {
      list.push({ id: "open-thread", title: "打开关联对话", image: "arrow.up.right.square" });
    }
    list.push({ id: "copy-swarm-id", title: "复制协作 ID", image: "doc.on.doc" });
    if (swarm.conversationId) {
      list.push({ id: "copy-conv-id", title: "复制会话 ID", image: "link" });
    }
    return list;
  }, [props.matchedThread, swarm.conversationId]);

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
        accessibilityLabel={`查看协作团队 ${swarm.title}，${summaryText}`}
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
          {hasRunning ? <GlimmerLampDot appearance={surface.appearance} size="sm" /> : null}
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
              {hasRunning ? `${swarm.runningMembers} 运行中` : isActive ? "待命中" : "已完成"}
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
            swarm.tasks.length > 0 ? `${swarm.tasks.length} 项任务` : null,
            swarm.messageCount > 0 ? `${swarm.messageCount} 条消息` : null,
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

interface SwarmPollState {
  readonly batchKey: string;
  readonly boards: readonly BoardSwarmSummary[];
  readonly loading: boolean;
  readonly error: string | null;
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

function createScreenMultiHostSwarmController(
  setSwarmState: (updater: (previous: SwarmPollState) => SwarmPollState) => void,
  setNowMs: (nowMs: number) => void,
): MultiHostSwarmController {
  return createMultiHostSwarmController({
    fetchSnapshot: fetchSwarmBoardsSnapshot,
    onLoadingStart: (batchKey) => {
      setSwarmState((previous) => ({
        batchKey,
        boards: previous.batchKey === batchKey ? previous.boards : [],
        loading: true,
        error: previous.batchKey === batchKey ? previous.error : null,
      }));
    },
    onLoadingCancel: () => {
      setSwarmState((previous) => (previous.loading ? { ...previous, loading: false } : previous));
    },
    onResult: ({ batchKey, nowMs, boards, error, anySucceeded }) => {
      setNowMs(nowMs);
      setSwarmState((previous) => ({
        batchKey,
        boards: anySucceeded ? boards : previous.batchKey === batchKey ? previous.boards : [],
        loading: false,
        error,
      }));
    },
  });
}

export function PanoramicBoardScreen() {
  const isFocused = useIsFocused();
  const navigation = useNavigation();
  const tabActive = useContext(NativeWorkspaceTabActivityContext)?.active ?? true;
  const appActive = useAppActive();
  const screenVisible = isFocused && tabActive && appActive;
  const minuteNowMs = useNowMinuteMs(screenVisible);
  const insets = useSafeAreaInsets();
  const contentTopInset = useContentTopInset();
  const contentBottomInset = useContentBottomInset();
  const workspace = useWorkspaceTabs();
  const selectDetail = useSelectWorkspaceDetail();
  const { width: windowWidth } = useWindowDimensions();
  const { themeId, themeAppearance, themeVariables } = useAppearancePreferences();
  const { isReady: catalogReady, environments } = useEnvironments();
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

  const [segment, setSegment] = useState<BoardSegment>("overview");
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
        for (const env of environments) {
          if (env.connection.phase !== "connected") continue;
          const prepared = Option.getOrNull(
            get(environmentSession.preparedConnectionValueAtom(env.environmentId)),
          );
          const connection = resolveCustomServerConnectionFromPrepared(prepared);
          if (connection === null) continue;
          targets.push({
            environmentId: String(env.environmentId),
            environmentLabel: env.label,
            connection,
            connectionKey: `${env.environmentId}:${connection.httpBaseUrl}`,
          });
        }
        return targets;
      }),
    [environments],
  );
  const onlineSwarmTargets = useAtomValue(onlineSwarmTargetsAtom);
  const swarmBatchKey = useMemo(
    () => onlineSwarmTargets.map((target) => target.connectionKey).join("|"),
    [onlineSwarmTargets],
  );

  const [swarmState, setSwarmState] = useState<SwarmPollState>({
    batchKey: "",
    boards: [],
    loading: false,
    error: null,
  });

  const taskRefreshControllerRef = useRef<TaskBoardRefreshController | null>(null);
  const swarmControllerRef = useRef<MultiHostSwarmController | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- disposes active task-refresh subscriptions and in-flight swarm requests on unmount
  useEffect(() => {
    return () => {
      taskRefreshControllerRef.current?.dispose();
      taskRefreshControllerRef.current = null;
      swarmControllerRef.current?.dispose();
      swarmControllerRef.current = null;
    };
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- triggers one lightweight Swarm fetch on board entry to light up 协作 (N) and polls every 4s only while Collaboration tab is active
  useEffect(() => {
    if (!screenVisible || onlineSwarmTargets.length === 0) {
      swarmControllerRef.current?.cancel({ clearLoading: true });
      return;
    }

    if (swarmControllerRef.current === null) {
      swarmControllerRef.current = createScreenMultiHostSwarmController(setSwarmState, setNowMs);
    }
    const controller = swarmControllerRef.current;

    if (segment === "collaboration") {
      void controller.load({
        targets: onlineSwarmTargets,
        batchKey: swarmBatchKey,
        mode: "poll",
      });
      const timer = setInterval(() => {
        void controller.load({
          targets: onlineSwarmTargets,
          batchKey: swarmBatchKey,
          mode: "poll",
        });
      }, SWARM_POLL_INTERVAL_MS);
      return () => {
        clearInterval(timer);
        controller.cancel();
      };
    }

    void controller.load({
      targets: onlineSwarmTargets,
      batchKey: swarmBatchKey,
      mode: "initial",
    });
    return () => {
      controller.cancel();
    };
  }, [onlineSwarmTargets, screenVisible, segment, swarmBatchKey]);

  const overviewBoard = useMemo(
    () =>
      buildPanoramicBoard({
        threads,
        projects,
        range: overviewFilters.range,
        bucket: overviewFilters.bucket,
        environmentId: overviewFilters.environmentId,
        environmentLabels: environmentLabelById,
        projectKey: overviewFilters.projectKey,
        query: overviewFilters.query,
        now: effectiveNowMs,
      }),
    [effectiveNowMs, environmentLabelById, overviewFilters, projects, threads],
  );

  const treesBoard = useMemo(
    () =>
      buildPanoramicBoard({
        threads,
        projects,
        range: treesFilters.range,
        bucket: treesFilters.bucket,
        environmentId: treesFilters.environmentId,
        environmentLabels: environmentLabelById,
        projectKey: treesFilters.projectKey,
        query: treesFilters.query,
        now: effectiveNowMs,
      }),
    [effectiveNowMs, environmentLabelById, projects, threads, treesFilters],
  );

  const allSwarmBoards = swarmState.batchKey === swarmBatchKey ? swarmState.boards : [];
  const swarmError = swarmState.batchKey === swarmBatchKey ? swarmState.error : null;
  const swarmRefreshing = swarmState.batchKey === swarmBatchKey && swarmState.loading;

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

  const segmentOptions = useMemo<
    readonly { readonly value: BoardSegment; readonly label: string }[]
  >(
    () => [
      { value: "overview", label: "总览" },
      { value: "trees", label: "委派树" },
      {
        value: "collaboration",
        label: allActiveSwarms.length > 0 ? `协作 (${allActiveSwarms.length})` : "协作",
      },
    ],
    [allActiveSwarms.length],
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

  const treesItems = useMemo(
    () => treesBoard.delegationTrees.map((tree) => tree.root),
    [treesBoard.delegationTrees],
  );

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
      title: "停止运行任务？",
      message: `将中断“${thread.title}”当前正在执行的轮次。`,
      confirmText: "停止",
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
  };

  const handleSwarmRefresh = () => {
    setNowMs(Date.now());
    if (swarmControllerRef.current === null) {
      swarmControllerRef.current = createScreenMultiHostSwarmController(setSwarmState, setNowMs);
    }
    void swarmControllerRef.current.load({
      targets: onlineSwarmTargets,
      batchKey: swarmBatchKey,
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
        title: "时间范围",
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
        title: "更多筛选条件…",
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
              title: "重置全部筛选",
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
      title: `筛选 · ${currentRangeOption.shortLabel}`,
      icon: customized
        ? "line.3.horizontal.decrease.circle.fill"
        : "line.3.horizontal.decrease.circle",
      items,
    };
  }, [activeFilters, currentRangeOption.shortLabel, setActiveFilters]);

  const collabHostMenu: AppBarMenu | null = useMemo(() => {
    if (hostOptions.length <= 1) return null;
    const customized = collabHostId !== null;
    return {
      title: "筛选主机",
      icon: customized
        ? "line.3.horizontal.decrease.circle.fill"
        : "line.3.horizontal.decrease.circle",
      items: [
        {
          id: "collab-host:all",
          title: "全部在线主机",
          selected: collabHostId === null,
          onPress: () => setCollabHostId(null),
        },
        ...hostOptions.map((host) => ({
          id: `collab-host:${host.environmentId}`,
          title: host.label,
          subtitle: host.online ? "在线" : "离线",
          selected: collabHostId === host.environmentId,
          onPress: () => setCollabHostId(host.environmentId),
        })),
      ],
    };
  }, [collabHostId, hostOptions]);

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

  const emptySwarmTitle = swarmError
    ? "暂时无法读取协作状态"
    : onlineSwarmTargets.length === 0
      ? "当前没有在线主机"
      : collabQuery.trim().length > 0 || collabHostId !== null
        ? "当前条件下没有协作团队"
        : "当前没有运行中的协作团队";
  const emptySwarmDetail = swarmError
    ? swarmError
    : onlineSwarmTargets.length === 0
      ? "连接主机后即可实时追踪多智能体协作动态。"
      : collabQuery.trim().length > 0 || collabHostId !== null
        ? "试试切换主机或清空搜索关键词。"
        : "发起多智能体协作时，活跃成员与实时进展会自动出现在这里。";

  const iosTopContentInset = Platform.OS === "ios" ? { top: contentTopInset } : undefined;

  return (
    <View className={cn("flex-1", isRainyWindow ? "bg-transparent" : "bg-screen")}>
      {isRainyWindow ? <RainyWindowBackground appearance={themeAppearance} /> : null}

      <AppBar
        title="看板"
        titleContent={
          isRainyWindow ? (
            <GlimmerHeaderTitle title="看板" appearance={themeAppearance} fit />
          ) : undefined
        }
        iosTitleContent={
          isRainyWindow ? (
            <GlimmerHeaderTitle title="看板" appearance={themeAppearance} fit />
          ) : undefined
        }
        search={{
          value: activeSearchValue,
          onChangeText: handleActiveSearchChange,
          placeholder:
            segment === "collaboration" ? "搜索协作团队或成员" : "搜索任务、项目、分支或模型",
          accessibilityLabel: segment === "collaboration" ? "搜索协作团队" : "搜索任务",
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
                  accessibilityLabel: "刷新协作动态",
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
            renderScrollComponent={Platform.OS === "ios" ? NativeScrollView : undefined}
            contentInsetAdjustmentBehavior="never"
            automaticallyAdjustsScrollIndicatorInsets={Platform.OS === "ios"}
            contentInset={iosTopContentInset}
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
              <RefreshControl
                refreshing={taskRefreshing}
                onRefresh={handleTaskRefresh}
                progressViewOffset={Platform.OS === "ios" ? 60 : undefined}
              />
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
                      任务列表 ({overviewBoard.items.length})
                    </AppText>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="打开筛选条件"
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
            renderScrollComponent={Platform.OS === "ios" ? NativeScrollView : undefined}
            contentInsetAdjustmentBehavior="never"
            automaticallyAdjustsScrollIndicatorInsets={Platform.OS === "ios"}
            contentInset={iosTopContentInset}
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
              <RefreshControl
                refreshing={taskRefreshing}
                onRefresh={handleTaskRefresh}
                progressViewOffset={Platform.OS === "ios" ? 60 : undefined}
              />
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
                      委派树筛选：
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
                        重置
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
                    多级委派树 ({treesBoard.delegationTrees.length})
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
                      ? `${treesBoard.totalActiveSubagents} 个子任务运行中`
                      : "按父子前序排列"}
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
                emptyTitle="当前没有多级委派任务"
                emptyDescription="当主任务派生子代理、跨环境交办或流程步骤时，完整层级树会展示在这里。"
                surface={surface}
                onPairHost={handlePairHost}
                onRetryConnect={handleTaskRefresh}
                onResetFilters={() => setTreesFilters(DEFAULT_BOARD_TAB_FILTERS)}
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
            )}
          />
        </SwipeableScrollGateProvider>
      ) : (
        <NativeScrollView
          className="flex-1"
          contentInsetAdjustmentBehavior="never"
          automaticallyAdjustsScrollIndicatorInsets={Platform.OS === "ios"}
          contentInset={iosTopContentInset}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingBottom: bottomPadding }}
          refreshControl={
            <RefreshControl
              refreshing={swarmRefreshing}
              onRefresh={handleSwarmRefresh}
              progressViewOffset={Platform.OS === "ios" ? 60 : undefined}
            />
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
                label={`全部主机 (${onlineSwarmTargets.length} 在线)`}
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
                进行中的协作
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
              accessibilityLabel="刷新协作动态"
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
                刷新
              </AppText>
            </Pressable>
          </View>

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
          ) : (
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
          )}

          {completedSwarms.length > 0 ? (
            <View style={{ marginTop: 10 }}>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: historyExpanded }}
                accessibilityLabel={`历史协作 ${completedSwarms.length} 项`}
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
                  历史协作 ({completedSwarms.length})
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
