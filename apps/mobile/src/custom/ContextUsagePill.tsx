import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";

import { SymbolView } from "../components/ui/AppSymbol";
import { AppText } from "../components/ui/AppText";
import { Button } from "../components/ui/Button";
import { Sheet } from "../components/ui/Sheet";
import type { MobileThemeAppearance } from "../lib/mobileTheme";
import {
  formatCompactTokenCount,
  getMobileContextPalette,
  shouldHighlightCompactAction,
  type MobileContextLiquidLevel,
  type MobileContextLiquidState,
} from "./contextLiquid";

export { shouldHighlightCompactAction };

export interface ContextUsagePillProps {
  readonly state: MobileContextLiquidState;
  readonly appearance: MobileThemeAppearance;
  readonly inlineComposer?: boolean | undefined;
  readonly canCompact?: boolean | undefined;
  readonly isCompacting?: boolean | undefined;
  readonly onCompact?: (() => void | Promise<unknown>) | undefined;
}

export function ContextUsagePill(props: ContextUsagePillProps) {
  const gt = useGT();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [submittingCompact, setSubmittingCompact] = useState(false);

  if (!props.state.hasData || props.state.compactLabel.length === 0) {
    return null;
  }

  const palette = getMobileContextPalette(props.state.level, props.appearance);
  const fillWidthPercent = `${props.state.visualFillPercent}%` as const;
  const compactAlert = shouldHighlightCompactAction(props.state);
  const compactBusy = Boolean(props.isCompacting) || submittingCompact;
  const compactAvailable = Boolean(props.onCompact) && props.canCompact !== false && !compactBusy;

  const levelStatusLabel: Readonly<Record<MobileContextLiquidLevel, string>> = {
    normal: gt("Plenty of room"),
    warning: gt("High, keep an eye on it"),
    danger: gt("Near limit, compact recommended"),
  };

  const triggerCompact = () => {
    if (!props.onCompact || !compactAvailable) return;
    const onCompact = props.onCompact;
    void Haptics.selectionAsync();
    setSubmittingCompact(true);
    void Promise.resolve()
      .then(() => onCompact())
      .then(
        () => {
          setSheetOpen(false);
        },
        () => undefined,
      )
      .finally(() => {
        setSubmittingCompact(false);
      });
  };

  return (
    <>
      {props.inlineComposer ? (
        <View className="shrink-0 flex-row items-center gap-1 pr-1">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("Context usage {label}, tap for details", {
              label: props.state.compactLabel,
            })}
            onPress={() => {
              void Haptics.selectionAsync();
              setSheetOpen(true);
            }}
            hitSlop={6}
            className="h-8 shrink-0 flex-row items-center gap-1.5 rounded-full px-1.5 active:opacity-65"
          >
            <View
              style={{
                width: 18,
                height: 4,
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
              className="font-t3-medium tabular-nums"
              style={{
                color:
                  props.state.level === "normal"
                    ? props.appearance === "dark"
                      ? "#8E8E93"
                      : "#6E6E73"
                    : palette.text,
              }}
            >
              {props.state.compactLabel}
            </AppText>
          </Pressable>
          {compactAlert && compactAvailable ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt("Send /compact to compact context")}
              onPress={() => {
                void triggerCompact();
              }}
              hitSlop={4}
              className="h-6 shrink-0 flex-row items-center rounded-full px-1.5 active:opacity-75"
              style={{
                backgroundColor: palette.background,
                borderColor: palette.border,
                borderWidth: StyleSheet.hairlineWidth,
              }}
            >
              <SymbolView
                name="arrow.down.right.and.arrow.up.left"
                size={10}
                tintColor={palette.text}
              />
            </Pressable>
          ) : null}
        </View>
      ) : (
        <View className="shrink-0 flex-row items-center gap-1.5">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("Context usage {label}, tap for details", {
              label: props.state.compactLabel,
            })}
            onPress={() => {
              void Haptics.selectionAsync();
              setSheetOpen(true);
            }}
            hitSlop={4}
            className="h-[30px] shrink-0 flex-row items-center gap-1.5 rounded-full px-3 active:opacity-75"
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

          {compactAlert && compactAvailable ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt("Send /compact to compact context")}
              onPress={() => {
                void triggerCompact();
              }}
              hitSlop={4}
              className="h-[30px] shrink-0 flex-row items-center gap-1 rounded-full px-2.5 active:opacity-75"
              style={{
                backgroundColor: palette.background,
                borderColor: palette.border,
                borderWidth: StyleSheet.hairlineWidth,
              }}
            >
              <SymbolView
                name="arrow.down.right.and.arrow.up.left"
                size={11}
                tintColor={palette.text}
              />
              <AppText
                textRole="micro"
                className="font-t3-semibold"
                style={{ color: palette.text }}
              >
                /compact
              </AppText>
            </Pressable>
          ) : null}
        </View>
      )}

      {sheetOpen ? (
        <Sheet title={gt("Context usage")} onClose={() => setSheetOpen(false)}>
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
                    {levelStatusLabel[props.state.level]}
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
                    {gt("Used")}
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
                      {gt("Remaining")}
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
                      {gt("Cache hit rate")}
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
                      {gt("Auto-compact threshold")}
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

            {props.onCompact ? (
              <View
                className="gap-2.5 rounded-2xl border border-border-subtle bg-card p-4"
                style={{ borderWidth: StyleSheet.hairlineWidth }}
              >
                <AppText textRole="caption" className="leading-5 text-foreground-muted">
                  {compactAlert
                    ? gt(
                        "Context is close to the window limit. Sending /compact summarizes earlier turns and frees up space immediately.",
                      )
                    : gt(
                        "Send /compact anytime to summarize earlier turns, keep key decisions, and reduce response latency.",
                      )}
                </AppText>
                <Button
                  label={compactBusy ? gt("Compacting context…") : gt("Compact context (/compact)")}
                  icon="arrow.down.right.and.arrow.up.left"
                  tone={compactAlert ? "primary" : "secondary"}
                  fullWidth
                  loading={compactBusy}
                  disabled={!compactAvailable}
                  onPress={() => {
                    void triggerCompact();
                  }}
                />
              </View>
            ) : null}
          </ScrollView>
        </Sheet>
      ) : null}
    </>
  );
}
