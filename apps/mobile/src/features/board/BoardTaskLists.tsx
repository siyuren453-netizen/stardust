import { BoardHostAndProjectStrip } from "./BoardFilterControls";
import { OfflineCachedBanner, BoardSearchHitBanner, BoardStateEmptyCard } from "./BoardStatusCards";
import { BoardKpiGrid } from "./BoardKpiGrid";
import { LegendList } from "@legendapp/list/react-native";
import type { EnvironmentId, ServerConfig } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { Platform, Pressable, Text as RNText, View } from "react-native";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { ActiveWaitsBanner } from "../../custom/ActiveWaitsBanner";
import { BuildProgressBanner } from "../../custom/BuildProgressBanner";
import { buildPanoramicBoard, type BoardBucket, type BoardItem } from "../../custom/panoramicBoard";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { SwipeableScrollGateProvider, useSwipeableScrollGate } from "../home/thread-swipe-actions";
import type { BoardFilterSheetHostOption } from "./BoardFilterSheet";
import { BoardTaskCard, type BoardThreadActionHandlers } from "./BoardTaskCard";
import {
  BOARD_HORIZONTAL_INSET,
  DEFAULT_BOARD_TAB_FILTERS,
  MIN_TOUCH_TARGET_HEIGHT,
  TABULAR_NUM_TEXT_STYLE,
  describeActiveBoardFilters,
  resolveBoardRangeOption,
  resolveBoardScreenState,
  resolveBoardTreeProjectHeaderLabel,
  type selectBoardKpiTiles,
  type BoardSegment,
  type BoardSurface,
  type BoardTabFilters,
} from "./boardHelpers";
import { triggerLightSelectionHaptic } from "./boardHaptics";
import { BoardSegmentedControl } from "./BoardSegmentedControl";
import type { Dispatch, SetStateAction } from "react";
import type { MobileThemeAppearance } from "../../lib/mobileTheme";

function taskKeyExtractor(item: BoardItem): string {
  return item.threadKey;
}

export function BoardTaskLists({
  bottomPadding,
  effectiveNowMs,
  surface,
  segment,
  segmentOptions,
  hostOptions,
  handleSelectSegment,
  showHostMeta,
  openThread,
  swipeEnabled,
  scrollGateHandlers,
  overviewBoard,
  treesBoard,
  treesItems,
  listExtraData,
  taskRefreshing,
  handleTaskRefresh,
  overviewScreenState,
  treesScreenState,
  lastSyncLabel,
  kpiTiles,
  overviewFilters,
  treesFilters,
  handleSelectOverviewBucket,
  bannerEnvironmentId,
  themeAppearance,
  screenVisible,
  setOverviewFilters,
  setTreesFilters,
  setFilterSheetOpen,
  environmentLabelById,
  activeProjectNameByKey,
  handlePairHost,
  onlineEnvironmentIds,
  serverConfigs,
  fullSwipeWidth,
  expandedErrorKeySet,
  expandedTreeKeySet,
  handleToggleErrorDetail,
  handleToggleExpandChildren,
  threadActions,
  treesHasFilter,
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
  readonly swipeEnabled: boolean;
  readonly scrollGateHandlers: ReturnType<typeof useSwipeableScrollGate>["scrollGateHandlers"];
  readonly overviewBoard: ReturnType<typeof buildPanoramicBoard>;
  readonly treesBoard: ReturnType<typeof buildPanoramicBoard>;
  readonly treesItems: readonly BoardItem[];
  readonly listExtraData: string;
  readonly taskRefreshing: boolean;
  readonly handleTaskRefresh: () => void;
  readonly overviewScreenState: ReturnType<typeof resolveBoardScreenState>;
  readonly treesScreenState: ReturnType<typeof resolveBoardScreenState>;
  readonly lastSyncLabel: string;
  readonly kpiTiles: ReturnType<typeof selectBoardKpiTiles>;
  readonly overviewFilters: BoardTabFilters;
  readonly treesFilters: BoardTabFilters;
  readonly handleSelectOverviewBucket: (target: BoardBucket) => void;
  readonly bannerEnvironmentId: EnvironmentId | null;
  readonly themeAppearance: MobileThemeAppearance;
  readonly screenVisible: boolean;
  readonly setOverviewFilters: Dispatch<SetStateAction<BoardTabFilters>>;
  readonly setTreesFilters: Dispatch<SetStateAction<BoardTabFilters>>;
  readonly setFilterSheetOpen: Dispatch<SetStateAction<boolean>>;
  readonly environmentLabelById: ReadonlyMap<string, string>;
  readonly activeProjectNameByKey: ReadonlyMap<string, string>;
  readonly handlePairHost: () => void;
  readonly onlineEnvironmentIds: ReadonlySet<string>;
  readonly serverConfigs: ReadonlyMap<EnvironmentId, ServerConfig>;
  readonly fullSwipeWidth: number;
  readonly expandedErrorKeySet: ReadonlySet<string>;
  readonly expandedTreeKeySet: ReadonlySet<string>;
  readonly handleToggleErrorDetail: (threadKey: string) => void;
  readonly handleToggleExpandChildren: (threadKey: string) => void;
  readonly threadActions: BoardThreadActionHandlers;
  readonly treesHasFilter: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const { tokens } = surface;

  return segment === "overview" ? (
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
                    {resolveBoardRangeOption(overviewFilters.range, m).label}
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
            activeFilterLabels={describeActiveBoardFilters(
              {
                filters: overviewFilters,
                environmentLabelById,
                projectNameByKey: activeProjectNameByKey,
              },
              m,
            )}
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
  ) : (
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
                  {gt("Delegation filters: {summary}", {
                    summary: describeActiveBoardFilters(
                      {
                        filters: treesFilters,
                        environmentLabelById,
                        projectNameByKey: activeProjectNameByKey,
                      },
                      m,
                    ).join(" · "),
                  })}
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
            activeFilterLabels={describeActiveBoardFilters(
              {
                filters: treesFilters,
                environmentLabelById,
                projectNameByKey: activeProjectNameByKey,
              },
              m,
            )}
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
                {resolveBoardTreeProjectHeaderLabel({
                  item,
                  allItems: treesItems,
                  environmentLabelById,
                  projectNameByKey: activeProjectNameByKey,
                  resolve: m,
                })}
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
  );
}
