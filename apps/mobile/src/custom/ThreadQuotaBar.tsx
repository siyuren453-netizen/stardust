import { RegistryContext, useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentId,
  ModelSelection,
  ServerConfig as T3ServerConfig,
} from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { useGT, useLocale } from "gt-react-native";
import { use, useRef, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import Svg, { Path } from "react-native-svg";

import { ProviderIcon } from "../components/ProviderIcon";
import { AppText as Text } from "../components/ui/AppText";
import { PaneSheet } from "../components/ui/PaneSheet";
import { SheetHeader } from "../components/ui/SheetHeader";
import { formSheetDetents } from "../native/sheet-surface";
import {
  limitsRefreshingAnyAtom,
  refreshEnvironmentLimits,
} from "../features/usage/usageLimitsRefresh";
import { useNowMinuteMs } from "../lib/clock";
import { getGlimmerDepthTokens, GLIMMER_TABULAR_NUM_STYLE } from "../lib/glimmerDepthSurface";
import type { MobileThemeAppearance } from "../lib/mobileTheme";
import { isChineseLocale, useCodexQuotaPoolText } from "./codexQuotaPool";
import {
  buildQuotaPaceSummary,
  formatQuotaResetPhrase,
  type QuotaPaceItem,
  type QuotaPaceSummary,
} from "./quotaPaceModel";
import { buildThreadQuotaOverview } from "./threadQuota";

export interface ThreadQuotaBarProps {
  readonly environmentId: EnvironmentId;
  readonly serverConfig: T3ServerConfig | null;
  readonly activeSelection: ModelSelection | null;
  readonly connected?: boolean | undefined;
  readonly appearance: MobileThemeAppearance;
  readonly onOpenModelPicker?: (() => void) | undefined;
}

/**
 * Shared 3-provider quota progress tracks used by both the Thread Quota Detail sheet (手机-额度详情)
 * and the Overview Subscription Quota card (手机-04).
 */
export function SubscriptionQuotaTrackList(props: {
  readonly summary: QuotaPaceSummary;
  readonly appearance: MobileThemeAppearance;
  readonly variant?: "stacked" | "inline";
}) {
  const gt = useGT();
  const tokens = getGlimmerDepthTokens(props.appearance);
  const variant = props.variant ?? "stacked";

  const renderTrack = (item: QuotaPaceItem) => {
    const used = item.usedPercent ?? 0;
    const pace = item.pacePercent;
    const cappedFill = item.overPace && pace !== null ? pace : used;
    const overWidth = item.overPace && pace !== null ? Math.max(0, used - pace) : 0;

    return (
      <View
        style={{
          position: "relative",
          height: 6,
          borderRadius: 9999,
          backgroundColor: tokens.trackBg,
          flex: variant === "inline" ? 1 : undefined,
        }}
      >
        {cappedFill > 0 ? (
          <View
            style={{
              position: "absolute",
              left: 0,
              top: 0,
              bottom: 0,
              width: `${cappedFill}%`,
              backgroundColor: tokens.quotaFill,
              borderTopLeftRadius: 9999,
              borderBottomLeftRadius: 9999,
              borderTopRightRadius: overWidth > 0 ? 0 : 9999,
              borderBottomRightRadius: overWidth > 0 ? 0 : 9999,
            }}
          />
        ) : null}
        {overWidth > 0 && pace !== null ? (
          <View
            testID={`quota-over-segment-${item.key}`}
            style={{
              position: "absolute",
              left: `${pace}%`,
              top: 0,
              bottom: 0,
              width: `${overWidth}%`,
              backgroundColor: tokens.paceOver,
              borderTopRightRadius: 9999,
              borderBottomRightRadius: 9999,
            }}
          />
        ) : null}
        {pace !== null ? (
          <View
            style={{
              position: "absolute",
              left: `${pace}%`,
              top: -2,
              width: 2,
              height: 10,
              marginLeft: -1,
              borderRadius: 1,
              backgroundColor: tokens.paceLine,
            }}
          />
        ) : null}
      </View>
    );
  };

  if (variant === "inline") {
    return (
      <View style={{ gap: 9 }}>
        {props.summary.items.map((item) => (
          <View key={item.key} style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            <View style={{ width: 82, flexDirection: "row", alignItems: "center", gap: 7 }}>
              <ProviderIcon provider={item.driver} size={14} />
              <Text style={{ fontSize: 13.5, fontWeight: "500", color: tokens.t1 }}>
                {item.productName}
              </Text>
            </View>
            {renderTrack(item)}
            <View
              style={{
                minWidth: 68,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "flex-end",
                gap: 4,
              }}
            >
              <Text
                style={[
                  GLIMMER_TABULAR_NUM_STYLE,
                  {
                    fontSize: 12.5,
                    fontWeight: item.overPace ? "600" : "500",
                    color: item.overPace ? tokens.paceOverText : tokens.t2,
                  },
                ]}
              >
                {item.usedPercent !== null ? `${item.usedPercent}%` : "–"}
              </Text>
              {item.overPace ? (
                <Text
                  style={{
                    fontSize: 11.5,
                    fontWeight: "600",
                    color: tokens.paceOverText,
                  }}
                >
                  {gt("Ahead")}
                </Text>
              ) : null}
            </View>
          </View>
        ))}
      </View>
    );
  }

  return (
    <View style={{ gap: 14 }}>
      {props.summary.items.map((item) => (
        <View key={item.key} style={{ gap: 7 }}>
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: 7 }}>
              <ProviderIcon provider={item.driver} size={14} />
              <Text style={{ fontSize: 13.5, fontWeight: "500", color: tokens.t1 }}>
                {item.productName}
              </Text>
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
              <Text
                style={[
                  GLIMMER_TABULAR_NUM_STYLE,
                  {
                    fontSize: 13,
                    fontWeight: item.overPace ? "600" : "500",
                    color: item.overPace ? tokens.paceOverText : tokens.t2,
                  },
                ]}
              >
                {item.usedPercent !== null ? `${item.usedPercent}%` : "–"}
              </Text>
              {item.overPace ? (
                <Text
                  style={{
                    fontSize: 11.5,
                    fontWeight: "600",
                    color: tokens.paceOverText,
                  }}
                >
                  {gt("Ahead")}
                </Text>
              ) : null}
            </View>
          </View>
          {renderTrack(item)}
        </View>
      ))}
    </View>
  );
}

/**
 * Quota entry for the Android thread overlay.
 */
export function ThreadQuotaBar(props: ThreadQuotaBarProps) {
  const gt = useGT();
  const registry = use(RegistryContext);
  const nowMs = useNowMinuteMs();
  const tPool = useCodexQuotaPoolText();
  const tokens = getGlimmerDepthTokens(props.appearance);
  const [sheetOpen, setSheetOpen] = useState(false);

  const overview = buildThreadQuotaOverview({
    providers: props.serverConfig?.providers ?? [],
    settings: props.serverConfig?.settings,
    usageLimitSources: props.serverConfig?.usageLimitSources,
    activeSelection: props.activeSelection,
    now: nowMs,
    connected: props.connected ?? true,
    t: tPool,
  });
  const summary = buildQuotaPaceSummary(overview);

  const handleOpen = () => {
    void Haptics.selectionAsync().catch(() => undefined);
    setSheetOpen(true);
    void refreshEnvironmentLimits(registry, props.environmentId, { automatic: true });
  };

  return (
    <>
      <Pressable
        testID="thread-quota-bar"
        accessibilityRole="button"
        accessibilityState={{ expanded: sheetOpen }}
        accessibilityLabel={gt("Subscription quota, tap to view details")}
        onPress={handleOpen}
        hitSlop={{ top: 2, bottom: 2 }}
        style={({ pressed }) => ({
          minHeight: 44,
          justifyContent: "center",
          opacity: pressed ? 0.78 : 1,
        })}
      >
        <View
          style={{
            minHeight: 30,
            paddingVertical: 4,
            borderRadius: 9999,
            backgroundColor: tokens.isDark
              ? "rgba(255, 255, 255, 0.058)"
              : "rgba(18, 24, 34, 0.048)",
            paddingHorizontal: 11,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
          }}
        >
          <View
            style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 9 }}
          >
            <Text
              maxFontSizeMultiplier={1.25}
              style={{ fontSize: 12.5, fontWeight: "500", color: tokens.t3 }}
            >
              {gt("Quota")}
            </Text>
            <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 11 }}>
              {summary.items.map((item) => (
                <View
                  key={item.key}
                  testID={`thread-quota-item-${item.key}`}
                  style={{ flexDirection: "row", alignItems: "center", gap: 4, flexShrink: 1 }}
                >
                  <ProviderIcon provider={item.driver} size={14} />
                  <Text
                    numberOfLines={1}
                    maxFontSizeMultiplier={1.25}
                    style={[
                      GLIMMER_TABULAR_NUM_STYLE,
                      {
                        fontSize: 12.5,
                        fontWeight: item.overPace ? "600" : "500",
                        color: item.overPace ? tokens.paceOverText : tokens.t2,
                      },
                    ]}
                  >
                    {item.usedPercent !== null
                      ? item.overPace
                        ? `${item.usedPercent}% ${gt("Ahead")}`
                        : `${item.usedPercent}%`
                      : "–"}
                  </Text>
                </View>
              ))}
            </View>
          </View>

          <Svg width={13} height={13} viewBox="0 0 14 14" fill="none">
            <Path
              d="m5.5 3.5 3.5 3.5-3.5 3.5"
              stroke={tokens.t3}
              strokeWidth={1.55}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </Svg>
        </View>
      </Pressable>

      {sheetOpen ? <ThreadQuotaSheet {...props} onClose={() => setSheetOpen(false)} /> : null}
    </>
  );
}

export function ThreadQuotaSheet(props: ThreadQuotaBarProps & { readonly onClose: () => void }) {
  const gt = useGT();
  const zh = isChineseLocale(useLocale());
  const nowMs = useNowMinuteMs();
  const tPool = useCodexQuotaPoolText();
  const tokens = getGlimmerDepthTokens(props.appearance);
  const sharedRefreshing = useAtomValue(limitsRefreshingAnyAtom(props.environmentId));
  const [open, setOpen] = useState(true);
  const modelPickerAfterDismiss = useRef(false);
  const summary = buildQuotaPaceSummary(
    buildThreadQuotaOverview({
      providers: props.serverConfig?.providers ?? [],
      settings: props.serverConfig?.settings,
      usageLimitSources: props.serverConfig?.usageLimitSources,
      activeSelection: props.activeSelection,
      now: nowMs,
      connected: props.connected ?? true,
      t: tPool,
    }),
  );
  const resetPhrase = formatQuotaResetPhrase(summary.soonestResetMs, zh);
  const close = () => setOpen(false);
  const handleDismiss = () => {
    props.onClose();
    if (modelPickerAfterDismiss.current) {
      modelPickerAfterDismiss.current = false;
      props.onOpenModelPicker?.();
    }
  };

  return (
    <PaneSheet
      isOpen={open}
      detents={formSheetDetents(0.5)}
      prefersHorizontalBars
      onDismiss={handleDismiss}
      onNativeDismiss={handleDismiss}
    >
      <SheetHeader title={gt("Subscription quota")} presentation="inline" onClose={close} />
      <ScrollView
        testID="quota-detail-sheet"
        contentContainerStyle={{
          paddingHorizontal: 18,
          paddingTop: 12,
          paddingBottom: 24,
          gap: 14,
        }}
      >
        <SubscriptionQuotaTrackList summary={summary} appearance={props.appearance} />
        <View
          style={{
            borderTopWidth: 1,
            borderTopColor: tokens.line,
            paddingTop: 12,
            flexDirection: "row",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: 8,
          }}
        >
          <Text style={[GLIMMER_TABULAR_NUM_STYLE, { fontSize: 12.5, color: tokens.t3 }]}>
            {summary.referencePacePercent !== null
              ? gt("Time elapsed {percent}%", { percent: summary.referencePacePercent })
              : sharedRefreshing
                ? gt("Syncing limits…")
                : gt("Live from host")}
          </Text>
          {resetPhrase ? (
            <Text style={[GLIMMER_TABULAR_NUM_STYLE, { fontSize: 12.5, color: tokens.t2 }]}>
              {resetPhrase}
            </Text>
          ) : null}
        </View>
        {props.onOpenModelPicker ? (
          <Pressable
            testID="quota-detail-switch-model"
            accessibilityRole="button"
            onPress={() => {
              modelPickerAfterDismiss.current = true;
              close();
            }}
            className="min-h-[44px] justify-center self-start"
          >
            <Text style={{ color: tokens.accentText, fontWeight: "600" }}>
              {gt("Switch model")}
            </Text>
          </Pressable>
        ) : null}
      </ScrollView>
    </PaneSheet>
  );
}
