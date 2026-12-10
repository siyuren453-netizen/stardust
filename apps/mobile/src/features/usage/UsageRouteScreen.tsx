import { isLocalUsageAddress } from "./usageSourceLabels";
import { useAtomValue } from "@effect/atom-react";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { ChatGptUsageSummary } from "./ChatGptUsageSummary";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import {
  EnvironmentId,
  isPhoneLocalEnvironmentId,
  ProviderInstanceId,
  USAGE_CONTRACT_VERSION,
  type ServerProvider,
  type UsageProviderKind,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import {
  type RouteProp,
  type StaticScreenProps,
  useNavigation,
  useRoute,
} from "@react-navigation/native";
import { Menu } from "../../components/ui/Menu";
import { WorkspacePageBar } from "../layout/workspace/WorkspacePageBar";
import { pushSettings } from "../settings/push-settings";
import Svg, { Path } from "react-native-svg";
import { Pressable } from "react-native";
import {
  updatingProvidersLabel,
  usageEnvironmentProgress,
  usageProgress,
} from "@t3tools/client-runtime/state/usage-progress";
import {
  isCompatibleUsageContractVersion,
  isModelCostUnknown,
  type DailyTotals,
  type MergedUsage,
} from "@t3tools/shared/usageMerge";
import {
  enumerateDays,
  enumerateHourStarts,
  formatCount,
  formatPercent,
  formatTokensCompact,
  formatUsd,
  makeWindow,
} from "@t3tools/shared/usageFormat";
import {
  formatUsageContractMismatch,
  formatUsageErrorForClient,
  usageSourceMessages,
} from "@t3tools/shared/usageFormatCopy";
import { msg, T, useGT, useMessages, Var } from "gt-react-native";
import * as Haptics from "expo-haptics";
import { use, useEffect, useRef, useState, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { RefreshControl } from "../../components/ui/RefreshControl";
import Animated, { FadeIn, ReduceMotion } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ProviderIcon, resolveAgentProductName } from "../../components/ProviderIcon";
import { SymbolView } from "../../components/ui/AppSymbol";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { useReduceMotionEnabled } from "../../lib/appState";
import { useTabScreenActive } from "../../lib/useTabScreenActive";
import { AppText as Text } from "../../components/ui/AppText";
import { useWorkspaceSettledContentWidth } from "../layout/workspace-content-width";
import { cn } from "../../lib/cn";
import { formatMobileModelDisplayName } from "../../lib/modelOptions";
import {
  GLIMMER_TABULAR_NUM_STYLE,
  getGlimmerDepthTokens,
  type GlimmerDepthTokens,
} from "../../lib/glimmerDepthSurface";
import {
  extractCustomApiProviderMetadata,
  groupCustomApiBalanceProviders,
  isCustomApiBalanceEligibleProvider,
  type CustomApiBalanceProviderGroup,
  type CustomApiBalanceProviderMetadata,
} from "@t3tools/shared/customApiBalance";
import { CustomApiBalancePanel } from "../../custom/CustomApiBalancePanel";
import {
  CUSTOM_API_BALANCE_TTL_MS,
  fetchCachedCustomApiBalance,
  getLatestGroupCachedCustomApiBalance,
} from "../../custom/customApiBalanceStore";
import { resolveMobileCustomApiConnection } from "../../custom/customApiClient";
import type { MessageResolver } from "../../i18n/messages";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";
import { environmentPresentations } from "../../state/presentation";
import { usePreparedConnection } from "../../state/session";
import { useUsage, type EnvironmentUsageStatus } from "../../state/usage";
import { SettingsSection } from "../settings/components/SettingsSection";
import { usageAxisDayLabel, usageAxisHourLabel } from "./usageAxisLabels";
import { UsageDailyChart } from "./UsageDailyChart";
import { toggleUsageEnvironment } from "./usageEnvironmentSelection";
import { useRefreshLimits } from "./UsageLimitsSection";
import { UsageLimitsSection } from "./UsageLimitsPooled";
import { UsageAccountNavigationContext } from "./UsageV3LimitsCard";
import type { UsageChartMetric } from "./usageChartData";
import { PROVIDER_LABEL, useProviderColors, useUsageMixColors } from "./usageProviders";

type UsageView = UsageChartMetric | "limits";
const VIEW_OPTIONS = [
  { value: "limits", label: msg("Limits", { $context: "usage view tab, subscription limits" }) },
  { value: "tokens", label: msg("Text usage", { $context: "usage view tab, tokens" }) },
  { value: "cost", label: msg("Cost", { $context: "usage view tab" }) },
] as const satisfies readonly { value: UsageView; label: string }[];

const WINDOW_OPTIONS = [
  {
    value: 1,
    label: msg("24h", { $context: "short label for the past 24 hours" }),
    accessibilityLabel: msg("Past 24 hours"),
  },
  {
    value: 7,
    label: msg("7d", { $context: "short label for the past 7 days" }),
    accessibilityLabel: msg("Past 7 days"),
  },
  {
    value: 30,
    label: msg("30d", { $context: "short label for the past 30 days" }),
    accessibilityLabel: msg("Past 30 days"),
  },
  {
    value: 90,
    label: msg("90d", { $context: "short label for the past 90 days" }),
    accessibilityLabel: msg("Past 90 days"),
  },
] as const;

const CHART_HEIGHT = 180;
const WIDE_CHART_HEIGHT = 260;
// Below this the page keeps the phone's single column.
const WIDE_WIDTH = 600;
const MAX_CONTENT_WIDTH = 1080;
const providerLabel = (provider: UsageProviderKind) => PROVIDER_LABEL[provider];

type UsageRouteParams = {
  readonly tab?: string;
  readonly environmentId?: EnvironmentId | undefined;
};

export function UsageRouteScreen(
  props: StaticScreenProps<UsageRouteParams | undefined> | { readonly workspace: true },
) {
  const route = useRoute<RouteProp<{ Usage: UsageRouteParams | undefined }, "Usage">>();
  return (
    <UsageScreen
      workspace={"workspace" in props && props.workspace}
      tabParam={route.params?.tab}
      environmentIdParam={route.params?.environmentId}
    />
  );
}

function UsageScreen(props: {
  readonly workspace?: boolean;
  readonly tabParam: string | undefined;
  readonly environmentIdParam: EnvironmentId | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { themeId, themeAppearance } = useAppearancePreferences();
  const isRainyWindow = themeId === "rainy-window";
  const tokens = getGlimmerDepthTokens(themeAppearance);
  const rainyTokens = isRainyWindow ? tokens : null;
  const viewOptions = VIEW_OPTIONS.map((option) => ({
    ...option,
    label: m(option.label),
  }));
  const windowOptions = WINDOW_OPTIONS.map((option) => ({
    ...option,
    label: m(option.label),
    accessibilityLabel: m(option.accessibilityLabel),
  }));
  const largeTitle = gt("Usage", { $context: "screen title" });
  const headerOnly = use(NativeWorkspaceTabActivityContext)?.headerOnly === true;
  const [providerFilter, setProviderFilter] = useState<string>("all");
  const [selection, setSelection] = useState(() => ({
    params: props.tabParam,
    view: (props.tabParam === "usage" ? "cost" : "limits") as UsageView,
  }));
  if (selection.params !== props.tabParam) {
    setSelection({
      params: props.tabParam,
      view: props.tabParam === "usage" ? "cost" : "limits",
    });
  }
  const { view } = selection;
  const setView = (view: UsageView) => setSelection({ params: props.tabParam, view });
  const [measuredWidth, setWidth] = useState(0);
  // A workspace pane knows its width in the render that resizes it; measuring lags a frame.
  const width = useWorkspaceSettledContentWidth() ?? measuredWidth;
  const wide = width >= WIDE_WIDTH;
  const [windowSelection, setWindowSelection] = useState(() => ({
    days: 30,
    window: makeWindow(30),
  }));
  const { days: windowDays, window } = windowSelection;
  const isPast24Hours = windowDays === 1;
  const [selectedEnvironmentIds, setSelectedEnvironmentIds] =
    useState<ReadonlySet<EnvironmentId> | null>(() =>
      props.environmentIdParam ? new Set([props.environmentIdParam]) : null,
    );
  const screenActive = useTabScreenActive();
  const { merged, environments, selectedEnvironments, isPending, refresh } = useUsage(
    window,
    selectedEnvironmentIds,
    screenActive,
  );
  const effectiveEnvironmentIds =
    selectedEnvironmentIds ?? new Set(environments.map((environment) => environment.environmentId));
  const limits = useRefreshLimits(effectiveEnvironmentIds, screenActive && view === "limits");
  const showEnvironmentNames =
    environments.filter((environment) => environment.isConnected).length > 1;
  const sourceMessages = usageSourceMessages(
    selectedEnvironments.flatMap((environment) => environment.summary?.sources ?? []),
    m,
  );
  const canReadDiagnostics = selectedEnvironments.some(
    (environment) => environment.canReadDiagnostics,
  );

  const days = enumerateDays(window.sinceDay, window.untilDay);
  const chartDays =
    isPast24Hours && window.sinceTime !== undefined && window.untilTime !== undefined
      ? enumerateHourStarts(window.sinceTime, window.untilTime)
      : days;
  const chartTotals: readonly DailyTotals[] = isPast24Hours
    ? merged.hourly.map((hour) => ({
        day: hour.hourStart,
        costUsd: hour.costUsd,
        totalTokens: hour.totalTokens,
        byProvider: hour.byProvider,
      }))
    : merged.daily;

  const [refreshingUsage, setRefreshingUsage] = useState(false);
  const refreshingRef = useRef(false);
  const showingLimits = view === "limits";
  const metric: UsageChartMetric = view === "tokens" ? "tokens" : "cost";
  const progress = usageProgress(
    selectedEnvironments,
    {
      refreshing: refreshingUsage,
      providerLabel,
    },
    m,
  );
  const selectWindow = (days: number) => {
    setWindowSelection({
      days,
      window: makeWindow(days, undefined, days === 1 ? "hour" : "day"),
    });
  };
  const refreshWindow = () => {
    if (refreshingRef.current) return;
    const nextWindow = makeWindow(windowDays, undefined, isPast24Hours ? "hour" : "day");
    if (
      nextWindow.sinceDay !== window.sinceDay ||
      nextWindow.untilDay !== window.untilDay ||
      nextWindow.sinceTime !== window.sinceTime ||
      nextWindow.untilTime !== window.untilTime
    ) {
      setWindowSelection({ days: windowDays, window: nextWindow });
    }
    refreshingRef.current = true;
    setRefreshingUsage(true);
    void refresh(nextWindow).finally(() => {
      refreshingRef.current = false;
      setRefreshingUsage(false);
    });
  };

  const chart = {
    merged,
    days: chartDays,
    daily: chartTotals,
    metric,
    sinceDay: window.sinceDay,
    untilDay: window.untilDay,
    isPast24Hours,
    timeZone: window.timeZone,
  };
  const providers = <ProviderSection merged={merged} metric={metric} compact={wide} />;

  const selectEnvironment = (value: string) => {
    if (value === "all") {
      setSelectedEnvironmentIds(null);
      return;
    }
    const id = EnvironmentId.make(value);
    setSelectedEnvironmentIds((selected) => toggleUsageEnvironment(selected, environments, id));
  };
  const environmentMenu = {
    title: gt("Filter usage environments"),
    icon:
      selectedEnvironmentIds === null
        ? ("line.3.horizontal.decrease" as const)
        : ("line.3.horizontal.decrease.circle.fill" as const),
    items: [
      {
        id: "all",
        title: gt("All environments"),
        selected: selectedEnvironmentIds === null,
        onPress: () => selectEnvironment("all"),
      },
      ...environments.map((environment) => ({
        id: environment.environmentId,
        title: environment.label,
        subtitle: usageEnvironmentStatus(environment, refreshingUsage, m),
        selected:
          selectedEnvironmentIds === null || selectedEnvironmentIds.has(environment.environmentId),
        onPress: () => selectEnvironment(environment.environmentId),
      })),
    ],
  };

  const canRefreshCurrentView = showingLimits
    ? limits.hasConnectedEnvironments
    : canReadDiagnostics;
  const isRefreshingCurrentView = showingLimits ? limits.refreshing : refreshingUsage;

  const selectedEnvLabel =
    selectedEnvironmentIds === null
      ? gt("All computers")
      : selectedEnvironmentIds.size === 1
        ? (environments.find((env) => selectedEnvironmentIds.has(env.environmentId))?.label ??
          gt("1 computer"))
        : gt("{count} computers", { count: selectedEnvironmentIds.size });

  const providerFilterOptions = [
    { id: "all", label: gt("All providers") },
    { id: "claudeAgent", label: resolveAgentProductName({ provider: "claudeAgent" }) },
    { id: "antigravity", label: resolveAgentProductName({ provider: "antigravity" }) },
    { id: "codex", label: resolveAgentProductName({ provider: "codex" }) },
  ] as const;
  const selectedProviderLabel =
    providerFilterOptions.find((entry) => entry.id === providerFilter)?.label ??
    gt("All providers");

  const bottomPadding = Math.max(insets.bottom, 20) + 28;

  const refreshBtn = (
    <Pressable
      testID="usage-refresh-button"
      accessibilityRole="button"
      accessibilityLabel={showingLimits ? gt("Refresh limits") : gt("Refresh usage")}
      disabled={!canRefreshCurrentView || isRefreshingCurrentView}
      onPress={() => {
        void Haptics.selectionAsync();
        if (showingLimits) void limits.refresh();
        else refreshWindow();
      }}
      style={({ pressed }) => ({
        width: 44,
        height: 44,
        borderRadius: 9999,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: tokens.pillBg,
        borderWidth: 1,
        borderColor: tokens.line,
        opacity: !canRefreshCurrentView || isRefreshingCurrentView ? 0.45 : pressed ? 0.78 : 1,
        ...tokens.cardShadow,
      })}
    >
      <Svg width={16} height={16} viewBox="0 0 16 16" fill="none">
        <Path
          d="M13.2 8a5.2 5.2 0 1 1-1.4-3.5M13.2 2.8v2.5h-2.5"
          stroke={tokens.t1}
          strokeWidth={1.55}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </Svg>
    </Pressable>
  );

  return (
    <View style={{ flex: 1, backgroundColor: tokens.bgCanvas }}>
      <WorkspacePageBar title={largeTitle} trailing={refreshBtn} />
      {headerOnly ? null : (
        <ScrollView
          maxContentWidth={null}
          showsVerticalScrollIndicator={false}
          className="flex-1"
          contentContainerStyle={{
            paddingHorizontal: 16,
            paddingTop: 4,
            paddingBottom: bottomPadding,
            gap: 12,
          }}
          onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
          refreshControl={
            showingLimits || canReadDiagnostics ? (
              <RefreshControl
                refreshing={showingLimits ? limits.refreshing : refreshingUsage}
                onRefresh={showingLimits ? () => void limits.refresh() : refreshWindow}
              />
            ) : undefined
          }
        >
          <View className="w-full self-center" style={{ maxWidth: MAX_CONTENT_WIDTH, gap: 12 }}>
            {/* 3-segment switcher matching 手机-10-用量.html (m-seg): 限额 / 文本用量 / 费用 */}
            <View
              testID="usage-v3-segment-control"
              style={{
                flexDirection: "row",
                padding: 4,
                gap: 4,
                borderRadius: 15,
                backgroundColor: tokens.surfaceSubtle,
              }}
            >
              {viewOptions.map((option) => {
                const active = view === option.value;
                return (
                  <Pressable
                    key={option.value}
                    testID={`usage-tab-${option.value}`}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: active }}
                    hitSlop={{ top: 4, bottom: 4 }}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setView(option.value);
                    }}
                    style={({ pressed }) => ({
                      flex: 1,
                      minHeight: 40,
                      paddingVertical: 7,
                      paddingHorizontal: 6,
                      borderRadius: 11,
                      alignItems: "center",
                      justifyContent: "center",
                      opacity: pressed ? 0.78 : 1,
                      backgroundColor: active
                        ? tokens.isDark
                          ? "#232C3B"
                          : tokens.surfaceCardSolid
                        : "transparent",
                      ...(active && !tokens.isDark
                        ? {
                            shadowColor: "#0F1724",
                            shadowOffset: { width: 0, height: 1 },
                            shadowOpacity: 0.08,
                            shadowRadius: 4,
                            elevation: 1,
                          }
                        : null),
                    })}
                  >
                    <Text
                      numberOfLines={1}
                      maxFontSizeMultiplier={1.25}
                      style={{
                        fontSize: 14,
                        fontWeight: active ? "500" : "400",
                        color: active ? tokens.t1 : tokens.t2,
                      }}
                    >
                      {option.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            {/* Filter & Manage accounts row matching 手机-10-用量.html (m-filter-row) */}
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
              }}
            >
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 1 }}>
                <Menu
                  actions={environmentMenu.items.map((item) => ({
                    id: item.id,
                    title: item.title,
                    state: item.selected ? "on" : "off",
                  }))}
                  onPressAction={({ nativeEvent }) => selectEnvironment(nativeEvent.event)}
                >
                  <Pressable
                    accessibilityRole="button"
                    hitSlop={{ top: 5, bottom: 5, left: 4, right: 4 }}
                    style={({ pressed }) => ({
                      minHeight: 34,
                      paddingHorizontal: 10,
                      paddingVertical: 6,
                      borderRadius: 9999,
                      backgroundColor: tokens.surfaceCard,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 4,
                      opacity: pressed ? 0.78 : 1,
                    })}
                  >
                    <Text
                      numberOfLines={1}
                      maxFontSizeMultiplier={1.25}
                      style={{ fontSize: 13, color: tokens.t1 }}
                    >
                      {selectedEnvLabel}
                    </Text>
                    <Svg width={11} height={11} viewBox="0 0 12 12" fill="none">
                      <Path
                        d="M3 4.5 6 7.5l3-3"
                        stroke={tokens.t2}
                        strokeWidth={1.5}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </Svg>
                  </Pressable>
                </Menu>

                {showingLimits ? (
                  <Menu
                    actions={providerFilterOptions.map((option) => ({
                      id: option.id,
                      title: option.label,
                      state: providerFilter === option.id ? "on" : "off",
                    }))}
                    onPressAction={({ nativeEvent }) => {
                      void Haptics.selectionAsync();
                      setProviderFilter(nativeEvent.event);
                    }}
                  >
                    <Pressable
                      accessibilityRole="button"
                      hitSlop={{ top: 5, bottom: 5, left: 4, right: 4 }}
                      style={({ pressed }) => ({
                        minHeight: 34,
                        paddingHorizontal: 10,
                        paddingVertical: 6,
                        borderRadius: 9999,
                        backgroundColor: tokens.surfaceCard,
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 4,
                        opacity: pressed ? 0.78 : 1,
                      })}
                    >
                      <Text
                        numberOfLines={1}
                        maxFontSizeMultiplier={1.25}
                        style={{ fontSize: 13, color: tokens.t1 }}
                      >
                        {selectedProviderLabel}
                      </Text>
                      <Svg width={11} height={11} viewBox="0 0 12 12" fill="none">
                        <Path
                          d="M3 4.5 6 7.5l3-3"
                          stroke={tokens.t2}
                          strokeWidth={1.5}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </Svg>
                    </Pressable>
                  </Menu>
                ) : null}
              </View>

              <Pressable
                testID="usage-manage-accounts-button"
                accessibilityRole="button"
                hitSlop={{ top: 5, bottom: 5, left: 6, right: 6 }}
                onPress={() => {
                  void Haptics.selectionAsync();
                  pushSettings(navigation, "SettingsProviderAccounts");
                }}
                style={({ pressed }) => ({
                  minHeight: 34,
                  paddingHorizontal: 6,
                  justifyContent: "center",
                  opacity: pressed ? 0.65 : 1,
                })}
              >
                <Text maxFontSizeMultiplier={1.25} style={{ fontSize: 13, color: tokens.t2 }}>
                  {gt("Manage accounts")}
                </Text>
              </Pressable>
            </View>

            <Animated.View
              key={showingLimits ? "limits" : view}
              entering={FadeIn.duration(160).reduceMotion(ReduceMotion.System)}
              style={{ gap: 12 }}
            >
              {showingLimits ? (
                <UsageAccountNavigationContext.Provider
                  value={(target, environmentIds) =>
                    pushSettings(navigation, "SettingsUsageAccount", { ...target, environmentIds })
                  }
                >
                  <UsageLimitsSection
                    now={limits.now}
                    failedLabels={limits.failedLabels}
                    selectedEnvironmentIds={effectiveEnvironmentIds}
                    wide={wide}
                    refreshing={limits.refreshing}
                    lastRefreshedAt={limits.lastRefreshedAt}
                    providerFilter={providerFilter}
                    onSwitchToTokens={() => setView("tokens")}
                    onRefresh={
                      limits.hasConnectedEnvironments ? () => void limits.refresh() : undefined
                    }
                  />
                </UsageAccountNavigationContext.Provider>
              ) : (
                <>
                  {wide ? null : (
                    <View style={isRainyWindow ? { marginHorizontal: 16 } : undefined}>
                      <SegmentedControl
                        options={windowOptions}
                        selected={windowDays}
                        onSelect={selectWindow}
                        size="compact"
                      />
                    </View>
                  )}
                  <View style={isRainyWindow ? { paddingHorizontal: 16 } : undefined}>
                    <ChatGptUsageSummary selectedEnvironmentIds={effectiveEnvironmentIds} />
                  </View>
                  {merged.duplicateSources.length > 0 ? (
                    <Text
                      className="text-sm text-foreground-muted"
                      style={
                        rainyTokens ? { paddingHorizontal: 16, color: rainyTokens.t3 } : undefined
                      }
                    >
                      <T>
                        Counted once across environments sharing a transcript directory:{" "}
                        <Var>{merged.duplicateSources.join(", ")}</Var>
                      </T>
                    </Text>
                  ) : null}
                  {isPending ? (
                    <Text
                      className="py-16 text-center text-base text-foreground-muted"
                      style={rainyTokens ? { color: rainyTokens.t3 } : undefined}
                    >
                      <T>Scanning provider transcripts…</T>
                    </Text>
                  ) : selectedEnvironments.length === 0 ? (
                    <Text
                      className="py-16 text-center text-base text-foreground-muted"
                      style={rainyTokens ? { color: rainyTokens.t3 } : undefined}
                    >
                      {environments.length === 0
                        ? gt("Connect an environment to see usage.")
                        : gt("Select an environment to see usage.")}
                    </Text>
                  ) : !canReadDiagnostics ? (
                    <View className="gap-2 px-5 py-16">
                      {selectedEnvironments.map((environment) => (
                        <Text
                          key={environment.environmentId}
                          className="text-center text-base text-foreground-muted"
                          style={rainyTokens ? { color: rainyTokens.t3 } : undefined}
                        >
                          {showEnvironmentNames ? `${environment.label}: ` : null}
                          {environment.error
                            ? formatUsageErrorForClient(environment.error, m)
                            : null}
                        </Text>
                      ))}
                    </View>
                  ) : (
                    <>
                      {sourceMessages.map((message) => (
                        <Text
                          key={message}
                          className="text-sm text-foreground-muted"
                          style={
                            rainyTokens
                              ? { paddingHorizontal: 16, color: rainyTokens.t3 }
                              : undefined
                          }
                        >
                          {message}
                        </Text>
                      ))}
                      <UsageUpdating dimmed={progress.dimmed} label={progress.label}>
                        {wide ? (
                          <View
                            className="flex-row gap-6"
                            style={isRainyWindow ? { paddingHorizontal: 16 } : undefined}
                          >
                            <View className="w-72 gap-6">
                              <View
                                className={cn(
                                  !isRainyWindow &&
                                    "rounded-[20px] border-continuous bg-grouped-card p-4",
                                )}
                              >
                                <UsageSummary merged={merged} metric={metric} />
                              </View>
                              {providers}
                            </View>
                            <View className="min-w-0 flex-1">
                              <ChartCard
                                {...chart}
                                height={WIDE_CHART_HEIGHT}
                                fill
                                title={
                                  isPast24Hours
                                    ? metric === "cost"
                                      ? gt("Hourly cost")
                                      : gt("Hourly processed tokens")
                                    : metric === "cost"
                                      ? gt("Daily cost")
                                      : gt("Daily processed tokens")
                                }
                              />
                            </View>
                          </View>
                        ) : (
                          <>
                            <ChartCard {...chart} height={CHART_HEIGHT} />
                            {providers}
                          </>
                        )}
                        <TotalsSection
                          merged={merged}
                          isPast24Hours={isPast24Hours}
                          columns={width >= 900 ? 6 : wide ? 3 : 2}
                        />
                        <CostSection merged={merged} wide={wide} />
                        <ModelsSection merged={merged} metric={metric} columns={wide ? 2 : 1} />
                      </UsageUpdating>
                    </>
                  )}
                </>
              )}
            </Animated.View>
            <CustomApiBalancesSection
              selectedEnvironmentIds={effectiveEnvironmentIds}
              active={screenActive}
            />
          </View>
        </ScrollView>
      )}
    </View>
  );
}

function UsageUpdating({
  dimmed,
  label,
  children,
}: {
  readonly dimmed: boolean;
  readonly label: string | null;
  readonly children: ReactNode;
}) {
  const reduceMotion = useReduceMotionEnabled();
  // The delay keeps a quick refresh from flashing the content.
  const dimStyle = {
    opacity: dimmed ? 0.5 : 1,
    transitionProperty: "opacity",
    transitionDuration: reduceMotion ? 0 : 150,
    transitionDelay: dimmed ? 150 : 0,
  } as const;

  return (
    <View>
      <Animated.View style={dimStyle} className="gap-6" accessibilityState={{ busy: dimmed }}>
        {children}
      </Animated.View>
      {label !== null ? (
        <Animated.View
          entering={FadeIn.delay(150).duration(150).reduceMotion(ReduceMotion.System)}
          accessibilityLiveRegion="polite"
          pointerEvents="none"
          className="absolute right-4 top-4 h-5 max-w-[55%] flex-row items-center gap-1.5"
        >
          <AppActivityIndicator size="small" colorClassName="accent-primary" />
          <Text className="shrink text-sm text-primary-text" numberOfLines={1}>
            {label}
          </Text>
        </Animated.View>
      ) : null}
    </View>
  );
}

interface UsageCustomApiBalanceMember extends CustomApiBalanceProviderMetadata {
  readonly environmentLabel: string;
  readonly provider: ServerProvider;
}

type UsageCustomApiBalanceSiteGroup = CustomApiBalanceProviderGroup<UsageCustomApiBalanceMember>;

function UsageCustomApiBalanceRow(props: {
  readonly site: UsageCustomApiBalanceSiteGroup;
  readonly showEnvironmentLabel: boolean;
  readonly active: boolean;
  readonly isFirst: boolean;
  readonly isRainyWindow: boolean;
  readonly rainyLineColor: string | null;
  readonly rainyT1: string | null;
  readonly rainyT3: string | null;
}) {
  const { site, isRainyWindow } = props;
  const primary = site.primaryProvider;
  const preparedOption = usePreparedConnection(primary.environmentId);
  const connection = resolveMobileCustomApiConnection(Option.getOrNull(preparedOption));
  const memberInstanceIds = site.providers
    .filter((member) => member.environmentId === primary.environmentId)
    .map((member) => member.instanceId);
  const memberKey = memberInstanceIds.join("|");

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- auto-fetches stale site balance once under the 5-minute TTL cache when opening Usage directly
  useEffect(() => {
    if (!props.active || !connection) return;
    const ids = memberKey
      .split("|")
      .filter((id) => id.length > 0)
      .map((id) => ProviderInstanceId.make(id));
    const latest = getLatestGroupCachedCustomApiBalance(primary.environmentId, ids);
    const nowMs = Date.now();
    const fresh =
      latest !== null &&
      (latest.loading ||
        (latest.fetchedAt > 0 && nowMs - latest.fetchedAt < CUSTOM_API_BALANCE_TTL_MS));
    if (!fresh) {
      void fetchCachedCustomApiBalance({
        environmentId: primary.environmentId,
        instanceId: primary.instanceId,
        connection,
      });
    }
  }, [props.active, connection, memberKey, primary.environmentId, primary.instanceId]);

  const showHost =
    site.host !== null &&
    !isLocalUsageAddress(site.host) &&
    site.host.toLowerCase() !== site.siteName.trim().toLowerCase();
  const gt = useGT();
  const siteName = isLocalUsageAddress(site.siteName) ? gt("Service balance") : site.siteName;
  const serviceNames = [...new Set(site.providers.map((member) => member.displayName))].filter(
    (name) => !isLocalUsageAddress(name),
  );
  const subtitleParts = [
    serviceNames.length > 1
      ? gt("Used by {services}", { services: serviceNames.join(" · ") })
      : null,
    showHost ? site.host : null,
    props.showEnvironmentLabel ? primary.environmentLabel : null,
  ].filter((part): part is string => Boolean(part));

  const header = (
    <View className="min-w-0 gap-0.5">
      <View className="flex-row items-center gap-2">
        {primary.provider.driver === "customApi" ? (
          <SymbolView
            name="cable.connector"
            size={14}
            tintColor={props.rainyT3 ?? undefined}
            tintColorClassName={isRainyWindow ? undefined : "accent-icon-muted"}
            type="monochrome"
          />
        ) : (
          <ProviderIcon
            iconUrl={primary.provider.iconUrl}
            provider={primary.provider.driver}
            size={15}
          />
        )}
        <Text
          numberOfLines={1}
          className={cn(
            "min-w-0 flex-1 text-sm font-t3-semibold",
            !isRainyWindow && "text-foreground",
          )}
          style={
            props.rainyT1
              ? { fontSize: 15, lineHeight: 20, fontWeight: "600", color: props.rainyT1 }
              : undefined
          }
        >
          {siteName}
        </Text>
      </View>
      {subtitleParts.length > 0 ? (
        <Text
          className={cn("pl-[23px] text-2xs", !isRainyWindow && "text-foreground-muted")}
          style={props.rainyT3 ? { fontSize: 12, lineHeight: 16, color: props.rainyT3 } : undefined}
        >
          {subtitleParts.join(" · ")}
        </Text>
      ) : null}
    </View>
  );

  return (
    <View
      className={cn(
        !isRainyWindow && "px-4 py-3",
        !isRainyWindow && !props.isFirst && "border-t border-border-subtle",
      )}
      style={
        isRainyWindow
          ? {
              paddingHorizontal: 16,
              paddingVertical: 12,
              ...(!props.isFirst && props.rainyLineColor
                ? { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: props.rainyLineColor }
                : null),
            }
          : undefined
      }
    >
      <CustomApiBalancePanel
        environmentId={primary.environmentId}
        connection={connection}
        queryInput={{ instanceId: primary.provider.instanceId }}
        memberInstanceIds={memberInstanceIds}
        providerLabel={siteName}
        header={header}
        flatRainySurface={isRainyWindow}
      />
    </View>
  );
}

function CustomApiBalancesSection(props: {
  readonly selectedEnvironmentIds: ReadonlySet<EnvironmentId> | null;
  readonly active: boolean;
}) {
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const gt = useGT();
  const { themeId, themeAppearance } = useAppearancePreferences();
  const isRainyWindow = themeId === "rainy-window";
  const rainyTokens = isRainyWindow ? getGlimmerDepthTokens(themeAppearance) : null;

  const selected =
    props.selectedEnvironmentIds === null
      ? presentations
      : new Map([...presentations].filter(([id]) => props.selectedEnvironmentIds!.has(id)));

  const members: UsageCustomApiBalanceMember[] = [];
  for (const [environmentId, presentation] of selected) {
    if (isPhoneLocalEnvironmentId(environmentId)) continue;
    const serverConfig = presentation.serverConfig;
    if (!serverConfig) continue;
    const providerInstances = serverConfig.settings?.providerInstances;
    for (const provider of serverConfig.providers) {
      if (!isCustomApiBalanceEligibleProvider(provider, providerInstances)) continue;
      members.push({
        ...extractCustomApiProviderMetadata(provider, environmentId, providerInstances),
        environmentLabel: presentation.entry.target.label,
        provider,
      });
    }
  }

  const sites = groupCustomApiBalanceProviders(members);
  if (sites.length === 0) return null;

  // Hermes lacks Array#toSorted; copy before sorting.
  const ordered = [...sites].sort((left, right) => {
    const envDiff = left.primaryProvider.environmentLabel.localeCompare(
      right.primaryProvider.environmentLabel,
    );
    if (envDiff !== 0) return envDiff;
    return left.siteName.localeCompare(right.siteName);
  });
  const showEnvironmentLabel =
    [...presentations.entries()].filter(
      ([environmentId, presentation]) =>
        !isPhoneLocalEnvironmentId(environmentId) && presentation.connection.phase === "connected",
    ).length > 1;

  const rows = ordered.map((site, index) => (
    <UsageCustomApiBalanceRow
      key={site.key}
      site={site}
      showEnvironmentLabel={showEnvironmentLabel}
      active={props.active}
      isFirst={index === 0}
      isRainyWindow={isRainyWindow}
      rainyLineColor={rainyTokens?.line ?? null}
      rainyT1={rainyTokens?.t1 ?? null}
      rainyT3={rainyTokens?.t3 ?? null}
    />
  ));

  if (rainyTokens) {
    return (
      <View style={{ marginTop: 14 }}>
        <RainyUsageFlatSection title={gt("Third-party balances")} tokens={rainyTokens}>
          {rows}
        </RainyUsageFlatSection>
      </View>
    );
  }

  return (
    <SettingsSection
      title={gt("Third-party balances")}
      titleIcon={
        <SymbolView
          name="cable.connector"
          size={14}
          tintColorClassName="accent-icon-muted"
          type="monochrome"
        />
      }
    >
      {rows}
    </SettingsSection>
  );
}

function RainyUsageFlatSection(props: {
  readonly title: string;
  readonly tokens: GlimmerDepthTokens;
  readonly children: ReactNode;
}) {
  return (
    <View style={{ gap: 8 }}>
      <Text
        style={{
          paddingHorizontal: 20,
          fontSize: 13,
          lineHeight: 18,
          fontWeight: "600",
          letterSpacing: 0.2,
          color: props.tokens.t2,
        }}
      >
        {props.title}
      </Text>
      <View
        style={{
          marginHorizontal: 16,
          borderRadius: 16,
          backgroundColor: props.tokens.sheet,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: props.tokens.line,
          overflow: "hidden",
          ...(!props.tokens.isDark
            ? {
                shadowColor: "#0F1724",
                shadowOffset: { width: 0, height: 1 },
                shadowOpacity: 0.04,
                shadowRadius: 6,
                elevation: 1,
              }
            : null),
        }}
      >
        {props.children}
      </View>
    </View>
  );
}

function ChartCard(props: {
  readonly merged: MergedUsage;
  readonly days: readonly string[];
  readonly daily: readonly DailyTotals[];
  readonly metric: UsageChartMetric;
  readonly sinceDay: string;
  readonly untilDay: string;
  readonly isPast24Hours: boolean;
  readonly timeZone: string;
  readonly height: number;
  /** Replaces the summary when it sits beside the chart. */
  readonly title?: string;
  /** Grows the chart past `height` to match a taller neighbouring column. */
  readonly fill?: boolean;
}) {
  const { merged, metric } = props;
  const colors = useProviderColors();
  const locale = useFormattingLocale();
  const { themeId, themeAppearance } = useAppearancePreferences();
  const isRainyWindow = themeId === "rainy-window";
  const tokens = isRainyWindow ? getGlimmerDepthTokens(themeAppearance) : null;
  const hasActivity = props.daily.some((period) => period.totalTokens > 0);
  const [fillHeight, setFillHeight] = useState(0);
  const height = props.fill ? Math.max(fillHeight, props.height) : props.height;
  const chart = hasActivity ? (
    <UsageDailyChart days={props.days} daily={props.daily} metric={metric} height={height} />
  ) : (
    <View style={{ height }} className="items-center justify-center">
      <Text
        className="text-base text-foreground-muted"
        style={tokens ? { color: tokens.t3 } : undefined}
      >
        <T>No activity in this window.</T>
      </Text>
    </View>
  );

  return (
    <View
      className={cn(
        "gap-4",
        !isRainyWindow && "rounded-[20px] border-continuous bg-grouped-card p-4",
        props.fill && "flex-1",
      )}
      style={
        tokens
          ? {
              marginHorizontal: props.fill ? 0 : 16,
              padding: 16,
              borderRadius: 16,
              backgroundColor: tokens.sheet,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: tokens.line,
              ...(!tokens.isDark
                ? {
                    shadowColor: "#0F1724",
                    shadowOffset: { width: 0, height: 1 },
                    shadowOpacity: 0.04,
                    shadowRadius: 6,
                    elevation: 1,
                  }
                : null),
            }
          : undefined
      }
    >
      {props.title ? (
        <Text
          className="text-sm font-t3-medium text-foreground"
          style={tokens ? { color: tokens.t2 } : undefined}
        >
          {props.title}
        </Text>
      ) : (
        <UsageSummary merged={merged} metric={metric} />
      )}

      {props.fill ? (
        // Absolute so the measured slot can shrink again when the neighbour gets shorter.
        <View
          className="flex-1"
          style={{ minHeight: props.height }}
          onLayout={(event) => setFillHeight(event.nativeEvent.layout.height)}
        >
          <View className="absolute inset-0">{chart}</View>
        </View>
      ) : (
        chart
      )}

      <View className="gap-2">
        <View className="flex-row items-center justify-between">
          <Text
            className="text-xs text-foreground-tertiary"
            style={tokens ? { color: tokens.t3 } : undefined}
          >
            {props.isPast24Hours
              ? usageAxisHourLabel(props.days[0] ?? "", locale, props.timeZone)
              : usageAxisDayLabel(props.sinceDay, locale)}
          </Text>
          <Text
            className="text-xs text-foreground-tertiary"
            style={tokens ? { color: tokens.t3 } : undefined}
          >
            {props.isPast24Hours
              ? usageAxisHourLabel(props.days[props.days.length - 1] ?? "", locale, props.timeZone)
              : usageAxisDayLabel(props.untilDay, locale)}
          </Text>
        </View>
        <View className="flex-row flex-wrap items-center gap-x-4 gap-y-1">
          {merged.providers.map((provider) => (
            <View key={provider.provider} className="flex-row items-center gap-1.5">
              <View
                className="size-2 rounded-full"
                style={{ backgroundColor: colors[provider.provider] }}
              />
              <Text
                className="text-xs text-foreground-muted"
                style={tokens ? { color: tokens.t2 } : undefined}
              >
                {PROVIDER_LABEL[provider.provider]}
              </Text>
            </View>
          ))}
        </View>
      </View>
    </View>
  );
}

function UsageSummary(props: { readonly merged: MergedUsage; readonly metric: UsageChartMetric }) {
  const { merged, metric } = props;
  const gt = useGT();
  const formattingLocale = useFormattingLocale();
  const formatUsageTokens = (value: number) => formatTokensCompact(value, formattingLocale);
  const { themeId, themeAppearance } = useAppearancePreferences();
  const tokens = themeId === "rainy-window" ? getGlimmerDepthTokens(themeAppearance) : null;
  return (
    <View className="gap-0.5">
      <Text
        className="text-sm text-foreground-muted"
        style={tokens ? { fontSize: 13, lineHeight: 18, color: tokens.t2 } : undefined}
      >
        {metric === "cost" ? gt("Raw token cost") : gt("Processed tokens")}
      </Text>
      <Text
        className="text-4xl font-t3-bold tabular-nums text-foreground"
        style={tokens ? [GLIMMER_TABULAR_NUM_STYLE, { color: tokens.t1 }] : undefined}
      >
        {metric === "cost"
          ? `${formatUsd(merged.costUsd, formattingLocale)}*`
          : formatUsageTokens(merged.totalTokens)}
      </Text>
      <Text
        className="text-sm text-foreground-muted"
        style={tokens ? { fontSize: 12, lineHeight: 16, color: tokens.t3 } : undefined}
      >
        {metric === "cost"
          ? gt("* if billed at full API rate")
          : gt(
              "{count, plural, one {Across {sessions} session} other {Across {sessions} sessions}}",
              {
                count: merged.sessions,
                sessions: formatCount(merged.sessions, formattingLocale),
              },
            )}
      </Text>
    </View>
  );
}

function ProviderSection(props: {
  readonly merged: MergedUsage;
  readonly metric: UsageChartMetric;
  /** Drops the share bar so the list fits beside the chart. */
  readonly compact: boolean;
}) {
  const { merged, metric } = props;
  const colors = useProviderColors();
  const gt = useGT();
  const formattingLocale = useFormattingLocale();
  const formatUsageTokens = (value: number) => formatTokensCompact(value, formattingLocale);
  const { themeId, themeAppearance } = useAppearancePreferences();
  const isRainyWindow = themeId === "rainy-window";
  if (merged.providers.length === 0) return null;

  // Hermes lacks toSorted.
  const ordered = [...merged.providers].sort((a, b) =>
    metric === "cost" ? b.costUsd - a.costUsd : b.totalTokens - a.totalTokens,
  );

  if (isRainyWindow) {
    const tokens = getGlimmerDepthTokens(themeAppearance);
    return (
      <RainyUsageFlatSection title={gt("Providers")} tokens={tokens}>
        {ordered.map((provider, index) => {
          const share = metric === "cost" ? provider.costShare : provider.tokenShare;
          return (
            <View
              key={provider.provider}
              style={{
                paddingHorizontal: props.compact ? 12 : 16,
                paddingVertical: props.compact ? 10 : 12,
                gap: props.compact ? 3 : 8,
                ...(index > 0
                  ? { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: tokens.line }
                  : null),
              }}
            >
              <View className="flex-row items-baseline justify-between gap-3">
                <View className="flex-row items-center gap-2">
                  <View
                    className="size-2 rounded-full"
                    style={{ backgroundColor: colors[provider.provider] }}
                  />
                  <Text
                    style={{
                      fontSize: props.compact ? 15 : 17,
                      lineHeight: 22,
                      fontWeight: "600",
                      color: tokens.t1,
                    }}
                  >
                    {PROVIDER_LABEL[provider.provider]}
                  </Text>
                </View>
                <Text
                  style={[
                    GLIMMER_TABULAR_NUM_STYLE,
                    {
                      fontSize: props.compact ? 15 : 16,
                      lineHeight: 20,
                      fontWeight: "600",
                      color: tokens.t1,
                    },
                  ]}
                >
                  {metric === "cost"
                    ? formatUsd(provider.costUsd, formattingLocale)
                    : formatUsageTokens(provider.totalTokens)}
                </Text>
              </View>
              {props.compact ? null : (
                <View
                  style={{
                    height: 6,
                    borderRadius: 3,
                    backgroundColor: tokens.line,
                    overflow: "hidden",
                    flexDirection: "row",
                  }}
                >
                  <View
                    style={{
                      flex: share,
                      height: 6,
                      borderRadius: 3,
                      backgroundColor: tokens.t1,
                      opacity: 0.86,
                    }}
                  />
                  <View style={{ flex: Math.max(0, 1 - share) }} />
                </View>
              )}
              <Text style={{ fontSize: 12, lineHeight: 16, color: tokens.t3 }}>
                {metric === "cost"
                  ? gt("{share} of cost · {tokens} tokens", {
                      share: formatPercent(share),
                      tokens: formatUsageTokens(provider.totalTokens),
                    })
                  : gt("{share} of tokens · {cost}", {
                      share: formatPercent(share),
                      cost: formatUsd(provider.costUsd, formattingLocale),
                    })}
              </Text>
            </View>
          );
        })}
      </RainyUsageFlatSection>
    );
  }

  return (
    <SettingsSection title={gt("Providers")}>
      {ordered.map((provider, index) => {
        const share = metric === "cost" ? provider.costShare : provider.tokenShare;
        return (
          <View
            key={provider.provider}
            className={cn(
              props.compact ? "gap-0.5 px-4 py-3" : "gap-2 p-4",
              index > 0 && "border-t border-border-subtle",
            )}
          >
            <View className="flex-row items-baseline justify-between gap-3">
              <View className="flex-row items-center gap-2">
                <View
                  className="size-2.5 rounded-full"
                  style={{ backgroundColor: colors[provider.provider] }}
                />
                <Text
                  className={
                    props.compact ? "text-base text-foreground" : "text-lg text-foreground"
                  }
                >
                  {PROVIDER_LABEL[provider.provider]}
                </Text>
              </View>
              <Text
                className={
                  props.compact
                    ? "text-base tabular-nums text-foreground"
                    : "text-lg tabular-nums text-foreground"
                }
              >
                {metric === "cost"
                  ? formatUsd(provider.costUsd, formattingLocale)
                  : formatUsageTokens(provider.totalTokens)}
              </Text>
            </View>
            {props.compact ? null : (
              <View className="h-1.5 flex-row overflow-hidden rounded-full bg-subtle">
                <View
                  className="h-full rounded-full"
                  style={{ flex: share, backgroundColor: colors[provider.provider] }}
                />
                <View style={{ flex: 1 - share }} />
              </View>
            )}
            <Text className="text-sm text-foreground-muted">
              {metric === "cost"
                ? gt("{share} of cost · {tokens} tokens", {
                    share: formatPercent(share),
                    tokens: formatUsageTokens(provider.totalTokens),
                  })
                : gt("{share} of tokens · {cost}", {
                    share: formatPercent(share),
                    cost: formatUsd(provider.costUsd, formattingLocale),
                  })}
            </Text>
          </View>
        );
      })}
    </SettingsSection>
  );
}

function TotalsSection(props: {
  readonly merged: MergedUsage;
  readonly isPast24Hours: boolean;
  readonly columns: number;
}) {
  const { merged } = props;
  const gt = useGT();
  const formattingLocale = useFormattingLocale();
  const formatUsageTokens = (value: number) => formatTokensCompact(value, formattingLocale);
  const { themeId, themeAppearance } = useAppearancePreferences();
  const isRainyWindow = themeId === "rainy-window";
  const activePeriods = (props.isPast24Hours ? merged.hourly : merged.daily).filter(
    (period) => period.totalTokens > 0,
  ).length;
  const periodAverage = activePeriods === 0 ? 0 : merged.totalTokens / activePeriods;
  const observedInput = merged.uncachedInputTokens + merged.cachedInputTokens;
  const cachedShare = observedInput === 0 ? 0 : merged.cachedInputTokens / observedInput;

  const cells = (
    <View
      className="flex-row flex-wrap"
      style={isRainyWindow ? { paddingHorizontal: 12 } : undefined}
    >
      <MetricCell
        columns={props.columns}
        label={gt("Processed tokens")}
        value={formatUsageTokens(merged.totalTokens)}
        detail={
          props.isPast24Hours
            ? gt("{tokens} per active hour", { tokens: formatUsageTokens(periodAverage) })
            : gt("{tokens} per active day", { tokens: formatUsageTokens(periodAverage) })
        }
      />
      <MetricCell
        columns={props.columns}
        label={gt("Cache savings")}
        value={formatUsd(merged.costQuality.cacheSavingsUsd, formattingLocale)}
        detail={
          merged.costUsd > 0
            ? gt("{ratio}x the raw cost", {
                ratio: (merged.costQuality.cacheSavingsUsd / merged.costUsd).toFixed(1),
              })
            : gt("vs full input rates", {
                $context: "detail under the cache savings amount, compared with full input prices",
              })
        }
      />
      <MetricCell
        columns={props.columns}
        label={gt("Cached input")}
        value={formatUsageTokens(merged.cachedInputTokens)}
        detail={gt("{share} of observed input", { share: formatPercent(cachedShare) })}
      />
      <MetricCell
        columns={props.columns}
        label={gt("Uncached input")}
        value={formatUsageTokens(merged.uncachedInputTokens)}
        detail={gt("{tokens} cache writes", {
          tokens: formatUsageTokens(merged.cacheCreationTokens),
        })}
      />
      <MetricCell
        columns={props.columns}
        label={gt("Output", { $context: "output tokens" })}
        value={formatUsageTokens(merged.outputTokens)}
        detail={gt("incl. {tokens} reasoning", {
          tokens: formatUsageTokens(merged.reasoningTokens),
        })}
      />
      <MetricCell
        columns={props.columns}
        label={gt("Unpriced", { $context: "share of usage records with no known price" })}
        value={formatPercent(merged.costQuality.unpricedShare)}
        detail={gt("of records, excluded from cost", {
          $context: "detail under a percentage of usage records that have no known price",
        })}
      />
    </View>
  );

  if (isRainyWindow) {
    const tokens = getGlimmerDepthTokens(themeAppearance);
    return (
      <RainyUsageFlatSection title={gt("Totals")} tokens={tokens}>
        {cells}
      </RainyUsageFlatSection>
    );
  }

  return <SettingsSection title={gt("Totals")}>{cells}</SettingsSection>;
}

function CostSection(props: { readonly merged: MergedUsage; readonly wide: boolean }) {
  const locale = useFormattingLocale();
  const { categoryCost, speedCost } = props.merged;
  const colors = useUsageMixColors();
  const gt = useGT();
  const { themeId, themeAppearance } = useAppearancePreferences();
  const isRainyWindow = themeId === "rainy-window";
  const tokens = isRainyWindow ? getGlimmerDepthTokens(themeAppearance) : null;
  const byType = [
    {
      label: gt("Input", { $context: "input tokens" }),
      value: categoryCost.input,
      color: colors.input,
    },
    { label: gt("Cache read"), value: categoryCost.cacheRead, color: colors.cacheRead },
    { label: gt("Cache write"), value: categoryCost.cacheWrite, color: colors.cacheWrite },
    {
      label: gt("Output", { $context: "output tokens" }),
      value: categoryCost.output,
      color: colors.output,
    },
    // Reported cost with no rates to split it, or from older servers. Below a
    // cent it is rounding, not usage.
    {
      label: gt("Other", { $context: "cost category" }),
      value: categoryCost.unsplit >= 0.005 ? categoryCost.unsplit : 0,
      color: colors.other,
    },
  ];
  const bySpeed = [
    {
      label: gt("Standard", { $context: "model speed tier" }),
      value: speedCost.standard,
      color: colors.standard,
    },
    {
      label: gt("Fast", { $context: "model speed tier" }),
      value: speedCost.fast,
      color: colors.fast,
    },
    {
      label: gt("Ultrafast", { $context: "model speed tier" }),
      value: speedCost.ultrafast,
      color: colors.ultrafast,
    },
  ];
  if (props.merged.costUsd <= 0) return null;

  const content = (
    <View className={props.wide ? "flex-row" : undefined}>
      <View className={props.wide ? "min-w-0 flex-1" : undefined}>
        <ShareBar label={gt("By type")} segments={byType} />
      </View>
      {speedCost.fast + speedCost.ultrafast > 0 ? (
        <View
          className={cn(
            props.wide ? "min-w-0 flex-1" : undefined,
            !isRainyWindow &&
              (props.wide ? "border-l border-border-subtle" : "border-t border-border-subtle"),
          )}
          style={
            tokens
              ? props.wide
                ? { borderLeftWidth: 1, borderLeftColor: tokens.line }
                : { borderTopWidth: 1, borderTopColor: tokens.line }
              : undefined
          }
        >
          <ShareBar
            label={gt("By speed")}
            segments={bySpeed}
            aside={gt("{cost} premium", { cost: formatUsd(speedCost.premium, locale) })}
          />
        </View>
      ) : null}
    </View>
  );

  if (tokens) {
    return (
      <RainyUsageFlatSection title={gt("Cost", { $context: "section heading" })} tokens={tokens}>
        {content}
      </RainyUsageFlatSection>
    );
  }

  return (
    <SettingsSection title={gt("Cost", { $context: "section heading" })}>{content}</SettingsSection>
  );
}

function ShareBar(props: {
  readonly label: string;
  readonly segments: readonly { label: string; value: number; color: string }[];
  readonly aside?: string;
}) {
  const locale = useFormattingLocale();
  const { themeId, themeAppearance } = useAppearancePreferences();
  const tokens = themeId === "rainy-window" ? getGlimmerDepthTokens(themeAppearance) : null;
  const visible = props.segments.filter((segment) => segment.value > 0);
  if (visible.length === 0) return null;

  return (
    <View
      className={cn("gap-3", !tokens && "p-4")}
      style={tokens ? { paddingHorizontal: 16, paddingVertical: 12 } : undefined}
    >
      <View className="flex-row items-baseline justify-between gap-3">
        <Text
          className="text-sm text-foreground-muted"
          style={tokens ? { fontSize: 13, lineHeight: 18, color: tokens.t2 } : undefined}
        >
          {props.label}
        </Text>
        {props.aside ? (
          <Text
            className="text-sm tabular-nums text-foreground-muted"
            style={
              tokens
                ? [GLIMMER_TABULAR_NUM_STYLE, { fontSize: 13, lineHeight: 18, color: tokens.t3 }]
                : undefined
            }
          >
            {props.aside}
          </Text>
        ) : null}
      </View>
      <View className="flex-row gap-0.5" style={{ height: tokens ? 6 : 8 }}>
        {visible.map((segment) => (
          <View
            key={segment.label}
            className="h-full rounded-sm"
            style={{ flex: segment.value, backgroundColor: segment.color }}
          />
        ))}
      </View>
      <View className="flex-row flex-wrap gap-x-4 gap-y-1.5">
        {visible.map((segment) => (
          <View key={segment.label} className="flex-row items-center gap-1.5">
            <View className="size-2 rounded-sm" style={{ backgroundColor: segment.color }} />
            <Text
              className="text-sm text-foreground-muted"
              style={tokens ? { fontSize: 13, lineHeight: 18, color: tokens.t2 } : undefined}
            >
              {segment.label}
            </Text>
            <Text
              className="text-sm tabular-nums text-foreground"
              style={
                tokens
                  ? [
                      GLIMMER_TABULAR_NUM_STYLE,
                      { fontSize: 13, lineHeight: 18, fontWeight: "500", color: tokens.t1 },
                    ]
                  : undefined
              }
            >
              {formatUsd(segment.value, locale)}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

function MetricCell(props: {
  readonly label: string;
  readonly value: string;
  readonly detail: string;
  readonly columns: number;
}) {
  const { themeId, themeAppearance } = useAppearancePreferences();
  const tokens = themeId === "rainy-window" ? getGlimmerDepthTokens(themeAppearance) : null;
  return (
    <View
      className={cn("gap-0.5", !tokens && "p-4")}
      style={{
        width: `${100 / props.columns}%`,
        ...(tokens ? { paddingHorizontal: 8, paddingVertical: 10 } : null),
      }}
    >
      <Text
        className="text-sm text-foreground-muted"
        style={tokens ? { fontSize: 13, lineHeight: 18, color: tokens.t2 } : undefined}
      >
        {props.label}
      </Text>
      <Text
        className="text-xl font-t3-medium tabular-nums text-foreground"
        style={
          tokens
            ? [
                GLIMMER_TABULAR_NUM_STYLE,
                { fontSize: 22, lineHeight: 28, fontWeight: "600", color: tokens.t1 },
              ]
            : undefined
        }
      >
        {props.value}
      </Text>
      <Text
        className="text-xs text-foreground-tertiary"
        style={tokens ? { fontSize: 12, lineHeight: 16, color: tokens.t3 } : undefined}
      >
        {props.detail}
      </Text>
    </View>
  );
}

function ModelsSection(props: {
  readonly merged: MergedUsage;
  readonly metric: UsageChartMetric;
  readonly columns: 1 | 2;
}) {
  const { merged, metric } = props;
  const colors = useProviderColors();
  const gt = useGT();
  const formattingLocale = useFormattingLocale();
  const formatUsageTokens = (value: number) => formatTokensCompact(value, formattingLocale);
  const { themeId, themeAppearance } = useAppearancePreferences();
  const isRainyWindow = themeId === "rainy-window";
  const tokens = isRainyWindow ? getGlimmerDepthTokens(themeAppearance) : null;
  if (merged.models.length === 0) return null;

  // Hermes lacks toSorted.
  const ordered = [...merged.models].sort((a, b) =>
    metric === "cost"
      ? b.costUsd - a.costUsd || b.totalTokens - a.totalTokens
      : b.totalTokens - a.totalTokens || b.costUsd - a.costUsd,
  );

  const grid = (
    <View className="flex-row flex-wrap">
      {ordered.map((model, index) => (
        <View
          key={`${model.provider}:${model.model}`}
          className={cn(
            "flex-row items-center gap-3",
            !isRainyWindow && "p-4",
            !isRainyWindow && index >= props.columns && "border-t border-border-subtle",
            !isRainyWindow && index % props.columns === 1 && "border-l border-border-subtle",
          )}
          style={[
            { width: `${100 / props.columns}%` },
            tokens ? { paddingHorizontal: 16, paddingVertical: 12 } : undefined,
            tokens && index >= props.columns
              ? { borderTopWidth: 1, borderTopColor: tokens.line }
              : undefined,
            tokens && index % props.columns === 1
              ? { borderLeftWidth: 1, borderLeftColor: tokens.line }
              : undefined,
          ]}
        >
          <View
            className="size-2 shrink-0 rounded-full"
            style={{ backgroundColor: colors[model.provider] }}
          />
          <View className="min-w-0 flex-1 gap-0.5">
            <Text
              className="text-base text-foreground"
              numberOfLines={1}
              style={
                tokens
                  ? { fontSize: 15, lineHeight: 20, fontWeight: "500", color: tokens.t1 }
                  : undefined
              }
            >
              {formatMobileModelDisplayName(model.model) ?? model.model}
            </Text>
            <Text
              className="text-sm text-foreground-muted"
              style={tokens ? { fontSize: 12, lineHeight: 16, color: tokens.t3 } : undefined}
            >
              {metric === "tokens"
                ? isModelCostUnknown(model)
                  ? gt("{share} of tokens · no known rates", {
                      share: formatPercent(model.tokenShare),
                    })
                  : gt("{share} of tokens · {cost}", {
                      share: formatPercent(model.tokenShare),
                      cost: formatUsd(model.costUsd, formattingLocale),
                    })
                : isModelCostUnknown(model)
                  ? gt("no known rates · {tokens} tokens", {
                      tokens: formatUsageTokens(model.totalTokens),
                    })
                  : gt("{share} of cost · {tokens} tokens", {
                      share: formatPercent(model.costShare),
                      tokens: formatUsageTokens(model.totalTokens),
                    })}
            </Text>
          </View>
          <Text
            className="text-base tabular-nums text-foreground"
            style={
              tokens
                ? [
                    GLIMMER_TABULAR_NUM_STYLE,
                    { fontSize: 15, lineHeight: 20, fontWeight: "600", color: tokens.t1 },
                  ]
                : undefined
            }
          >
            {metric === "tokens"
              ? formatUsageTokens(model.totalTokens)
              : isModelCostUnknown(model)
                ? gt("Unpriced", { $context: "model with no known price" })
                : formatUsd(model.costUsd, formattingLocale)}
          </Text>
        </View>
      ))}
    </View>
  );

  if (tokens) {
    return (
      <RainyUsageFlatSection title={gt("By model")} tokens={tokens}>
        {grid}
      </RainyUsageFlatSection>
    );
  }

  return <SettingsSection title={gt("By model")}>{grid}</SettingsSection>;
}

function usageEnvironmentStatus(
  environment: EnvironmentUsageStatus,
  refreshing: boolean,
  resolve: MessageResolver,
): string {
  if (
    environment.summary &&
    !isCompatibleUsageContractVersion(environment.summary.contractVersion, USAGE_CONTRACT_VERSION)
  ) {
    return formatUsageContractMismatch(
      environment.label,
      {
        direction:
          environment.summary.contractVersion < USAGE_CONTRACT_VERSION
            ? "serverBehind"
            : "clientBehind",
      },
      resolve,
    );
  }
  if (environment.error)
    return environment.summary
      ? resolve(
          msg("{error} Showing saved totals.", {
            error: formatUsageErrorForClient(environment.error, resolve),
          }),
        )
      : formatUsageErrorForClient(environment.error, resolve);
  if (!environment.isConnected)
    return environment.summary
      ? resolve(msg("Disconnected · showing saved usage"))
      : resolve(msg("Waiting for connection…"));
  const progress = usageEnvironmentProgress(environment, refreshing);
  if (progress.phase === "loading") return resolve(msg("Loading usage…"));
  if (progress.phase === "stale") return resolve(msg("Updating usage…"));
  if (progress.phase === "partway")
    return updatingProvidersLabel(progress.providers, providerLabel, resolve);
  return resolve(msg("Usage up to date"));
}
