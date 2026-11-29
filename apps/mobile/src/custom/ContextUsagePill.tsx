import * as Haptics from "expo-haptics";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";

import { AppText } from "../components/ui/AppText";
import { Sheet } from "../components/ui/Sheet";
import type { MobileThemeAppearance } from "../lib/mobileTheme";
import {
  formatCompactTokenCount,
  getMobileContextPalette,
  type MobileContextLiquidLevel,
  type MobileContextLiquidState,
} from "./contextLiquid";

export interface ContextUsagePillProps {
  readonly state: MobileContextLiquidState;
  readonly appearance: MobileThemeAppearance;
}

const LEVEL_STATUS_LABEL: Readonly<Record<MobileContextLiquidLevel, string>> = {
  normal: "充裕",
  warning: "偏高，建议留意",
  danger: "接近上限，建议压缩",
};

export function ContextUsagePill(props: ContextUsagePillProps) {
  const [sheetOpen, setSheetOpen] = useState(false);

  if (!props.state.hasData || props.state.compactLabel.length === 0) {
    return null;
  }

  const palette = getMobileContextPalette(props.state.level, props.appearance);
  const fillWidthPercent = `${props.state.visualFillPercent}%` as const;

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`上下文占用 ${props.state.compactLabel}，点击查看详情`}
        onPress={() => {
          void Haptics.selectionAsync();
          setSheetOpen(true);
        }}
        hitSlop={4}
        className="h-[26px] shrink-0 flex-row items-center gap-1.5 rounded-full px-2.5 active:opacity-75"
        style={{
          backgroundColor: palette.background,
          borderColor: palette.border,
          borderWidth: StyleSheet.hairlineWidth,
        }}
      >
        <View
          style={{
            width: 18,
            height: 5,
            borderRadius: 999,
            backgroundColor: palette.track,
            overflow: "hidden",
          }}
        >
          <View
            style={{
              width: fillWidthPercent,
              height: "100%",
              borderRadius: 999,
              backgroundColor: palette.accent,
            }}
          />
        </View>
        <AppText
          textRole="micro"
          className="font-t3-semibold tabular-nums"
          style={{ color: palette.text }}
        >
          {props.state.compactLabel}
        </AppText>
      </Pressable>

      {sheetOpen ? (
        <Sheet title="上下文占用" onClose={() => setSheetOpen(false)}>
          <ScrollView
            contentInsetAdjustmentBehavior="automatic"
            contentContainerStyle={{
              paddingHorizontal: 16,
              paddingTop: 12,
              paddingBottom: 32,
              gap: 12,
            }}
          >
            <View
              className="gap-3 rounded-2xl border border-border-subtle bg-card p-4"
              style={{ borderWidth: StyleSheet.hairlineWidth }}
            >
              <View className="flex-row items-baseline justify-between gap-2">
                <AppText
                  textRole="body"
                  className="font-t3-bold text-2xl tabular-nums"
                  style={{ color: palette.text }}
                >
                  {props.state.compactLabel}
                </AppText>
                <View
                  className="rounded-full px-2.5 py-0.5"
                  style={{
                    backgroundColor: palette.background,
                    borderColor: palette.border,
                    borderWidth: StyleSheet.hairlineWidth,
                  }}
                >
                  <AppText
                    textRole="micro"
                    className="font-t3-medium"
                    style={{ color: palette.text }}
                  >
                    {LEVEL_STATUS_LABEL[props.state.level]}
                  </AppText>
                </View>
              </View>

              <View
                style={{
                  height: 8,
                  borderRadius: 999,
                  backgroundColor: palette.track,
                  overflow: "hidden",
                }}
              >
                <View
                  style={{
                    width: fillWidthPercent,
                    height: "100%",
                    borderRadius: 999,
                    backgroundColor: palette.accent,
                  }}
                />
              </View>

              <View className="gap-1.5 pt-1">
                <View className="flex-row items-center justify-between">
                  <AppText textRole="caption" className="text-foreground-muted">
                    当前已用
                  </AppText>
                  <AppText
                    textRole="caption"
                    className="font-t3-medium tabular-nums text-foreground"
                  >
                    {formatCompactTokenCount(props.state.usedTokens)}
                    {props.state.maxTokens !== null
                      ? ` / ${formatCompactTokenCount(props.state.maxTokens)}`
                      : " tokens"}
                  </AppText>
                </View>
                {props.state.remainingTokens !== null ? (
                  <View className="flex-row items-center justify-between">
                    <AppText textRole="caption" className="text-foreground-muted">
                      剩余可用
                    </AppText>
                    <AppText
                      textRole="caption"
                      className="font-t3-medium tabular-nums text-foreground"
                    >
                      {formatCompactTokenCount(props.state.remainingTokens)}
                    </AppText>
                  </View>
                ) : null}
                {props.state.cacheHitPercent !== null ? (
                  <View className="flex-row items-center justify-between">
                    <AppText textRole="caption" className="text-foreground-muted">
                      缓存命中率
                    </AppText>
                    <AppText
                      textRole="caption"
                      className="font-t3-medium tabular-nums text-foreground"
                    >
                      {props.state.cacheHitPercent}%
                    </AppText>
                  </View>
                ) : null}
                {props.state.autoCompactThreshold !== null ? (
                  <View className="flex-row items-center justify-between">
                    <AppText textRole="caption" className="text-foreground-muted">
                      自动压缩阈值
                    </AppText>
                    <AppText
                      textRole="caption"
                      className="font-t3-medium tabular-nums text-foreground"
                    >
                      {formatCompactTokenCount(props.state.autoCompactThreshold)}
                    </AppText>
                  </View>
                ) : null}
              </View>
            </View>
          </ScrollView>
        </Sheet>
      ) : null}
    </>
  );
}
