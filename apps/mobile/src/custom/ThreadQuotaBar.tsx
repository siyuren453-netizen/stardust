import { RegistryContext, useAtomValue } from "@effect/atom-react";
import * as Haptics from "expo-haptics";
import { useGT, useLocale } from "gt-react-native";
import { use, useRef, useState, type ReactNode } from "react";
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
import { GLIMMER_TABULAR_NUM_STYLE } from "../lib/glimmerDepthSurface";
import type { MobileThemeAppearance } from "../lib/mobileTheme";
import { useGlimmerDepthTokens } from "../lib/useGlimmerDepthTokens";
import { isChineseLocale } from "./codexQuotaPool";
import {
  buildQuotaPaceSummary,
  formatQuotaResetPhrase,
  type QuotaPaceItem,
  type QuotaPaceSummary,
} from "./quotaPaceModel";
import type { ThreadQuotaOverview } from "./threadQuota";
import {
  ThreadQuotaDetails,
  useThreadQuotaOverview,
  type ThreadQuotaPillProps,
} from "./ThreadQuotaPill";

export interface ThreadQuotaBarProps extends Omit<
  ThreadQuotaPillProps,
  "compactRail" | "activeModelLabel"
> {
  readonly contextDetails?: ReactNode;
}

export function SubscriptionQuotaTrackList(props: {
  readonly summary: QuotaPaceSummary;
  readonly appearance: MobileThemeAppearance;
  readonly variant?: "stacked" | "inline";
}) {
  const gt = useGT();
  const tokens = useGlimmerDepthTokens(props.appearance);
  const variant = props.variant ?? "stacked";

  const renderTrack = (item: QuotaPaceItem) => {
    const remaining = item.remainingPercent ?? 0;
    const expectedRemaining = item.pacePercent === null ? null : 100 - item.pacePercent;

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
        {remaining > 0 ? (
          <View
            testID={`quota-remaining-fill-${item.key}`}
            style={{
              position: "absolute",
              left: 0,
              top: 0,
              bottom: 0,
              width: `${remaining}%`,
              backgroundColor: item.overPace ? tokens.paceOver : tokens.quotaFill,
              borderRadius: 9999,
            }}
          />
        ) : null}
        {expectedRemaining !== null ? (
          <View
            style={{
              position: "absolute",
              left: `${expectedRemaining}%`,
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
              <Text style={{ fontSize: 13, fontWeight: "500", color: tokens.t1 }}>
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
                    fontSize: 13,
                    fontWeight: item.overPace ? "600" : "500",
                    color: item.overPace ? tokens.paceOverText : tokens.t2,
                  },
                ]}
              >
                {item.remainingPercent !== null ? `${item.remainingPercent}%` : "–"}
              </Text>
              {item.overPace ? (
                <Text
                  style={{
                    fontSize: 11,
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
              <Text style={{ fontSize: 13, fontWeight: "500", color: tokens.t1 }}>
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
                {item.remainingPercent !== null ? `${item.remainingPercent}%` : "–"}
              </Text>
              {item.overPace ? (
                <Text
                  style={{
                    fontSize: 11,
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

export function ThreadQuotaBar(props: ThreadQuotaBarProps) {
  const gt = useGT();
  const registry = use(RegistryContext);
  const tokens = useGlimmerDepthTokens(props.appearance);
  const [sheetOpen, setSheetOpen] = useState(false);

  const overview = useThreadQuotaOverview(props);
  const summary = buildQuotaPaceSummary(overview);

  const handleOpen = () => {
    void Haptics.selectionAsync().catch(() => undefined);
    setSheetOpen(true);
    if (props.connected !== false) {
      void refreshEnvironmentLimits(registry, props.environmentId, { automatic: true });
    }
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
              style={{ fontSize: 13, fontWeight: "500", color: tokens.t3 }}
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
                        fontSize: 13,
                        fontWeight: item.overPace ? "600" : "500",
                        color: item.overPace ? tokens.paceOverText : tokens.t2,
                      },
                    ]}
                  >
                    {item.remainingPercent !== null
                      ? item.overPace
                        ? `${item.remainingPercent}% ${gt("Ahead")}`
                        : `${item.remainingPercent}%`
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

      {sheetOpen ? (
        <QuotaSheet {...props} overview={overview} onClose={() => setSheetOpen(false)} />
      ) : null}
    </>
  );
}

type ThreadQuotaSheetProps = ThreadQuotaBarProps & { readonly onClose: () => void };

export function ThreadQuotaSheet(props: ThreadQuotaSheetProps) {
  const overview = useThreadQuotaOverview(props);
  return <QuotaSheet {...props} overview={overview} />;
}

function QuotaSheet(props: ThreadQuotaSheetProps & { readonly overview: ThreadQuotaOverview }) {
  const gt = useGT();
  const [open, setOpen] = useState(true);
  const modelPickerAfterDismiss = useRef(false);
  const switchModel = props.onOpenModelPicker
    ? () => {
        modelPickerAfterDismiss.current = true;
        setOpen(false);
      }
    : undefined;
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
      detents={formSheetDetents(props.contextDetails ? 0.72 : props.activeSelection ? 0.65 : 0.5)}
      prefersHorizontalBars
      onDismiss={handleDismiss}
      onNativeDismiss={handleDismiss}
    >
      <SheetHeader
        title={props.contextDetails ? gt("Quota and context") : gt("Subscription quota")}
        presentation="inline"
        onClose={close}
      />
      {props.activeSelection ? (
        <ThreadQuotaDetails {...props} onOpenModelPicker={switchModel} />
      ) : (
        <QuotaSummary {...props} onOpenModelPicker={switchModel} />
      )}
    </PaneSheet>
  );
}

function QuotaSummary(props: ThreadQuotaBarProps & { readonly overview: ThreadQuotaOverview }) {
  const gt = useGT();
  const zh = isChineseLocale(useLocale());
  const tokens = useGlimmerDepthTokens(props.appearance);
  const sharedRefreshing = useAtomValue(limitsRefreshingAnyAtom(props.environmentId));
  const summary = buildQuotaPaceSummary(props.overview);
  const resetPhrase = formatQuotaResetPhrase(summary.soonestResetMs, zh);
  return (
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
        <Text style={[GLIMMER_TABULAR_NUM_STYLE, { fontSize: 13, color: tokens.t3 }]}>
          {props.connected === false
            ? gt("Offline")
            : summary.referencePacePercent !== null
              ? gt("Time elapsed {percent}%", { percent: summary.referencePacePercent })
              : sharedRefreshing
                ? gt("Syncing limits…")
                : gt("Live from host")}
        </Text>
        {resetPhrase ? (
          <Text style={[GLIMMER_TABULAR_NUM_STYLE, { fontSize: 13, color: tokens.t2 }]}>
            {resetPhrase}
          </Text>
        ) : null}
      </View>
      {props.onOpenModelPicker ? (
        <Pressable
          testID="quota-detail-switch-model"
          accessibilityRole="button"
          onPress={props.onOpenModelPicker}
          className="min-h-[44px] justify-center self-start"
        >
          <Text style={{ color: tokens.accentText, fontWeight: "600" }}>{gt("Switch model")}</Text>
        </Pressable>
      ) : null}
      {props.contextDetails}
    </ScrollView>
  );
}
