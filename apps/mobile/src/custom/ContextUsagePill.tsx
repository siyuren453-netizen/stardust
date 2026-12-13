import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import Svg, { Circle } from "react-native-svg";

import { AppText } from "../components/ui/AppText";
import * as Dialog from "../components/ui/Dialog";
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

const MINI_RING_SIZE = 14;
const MINI_RING_STROKE_WIDTH = 1.6;
const MINI_RING_CENTER = MINI_RING_SIZE / 2;
const MINI_RING_RADIUS = (MINI_RING_SIZE - MINI_RING_STROKE_WIDTH) / 2;
const MINI_RING_CIRCUMFERENCE = 2 * Math.PI * MINI_RING_RADIUS;

function resolveMiniRingColors(
  percent: number | null,
  appearance: MobileThemeAppearance,
): { readonly track: string; readonly stroke: string; readonly text: string } {
  const isDark = appearance === "dark";
  if (percent !== null && percent >= 92) {
    const color = isDark ? "#F87171" : "#DC2626";
    return {
      track: isDark ? "rgba(248, 113, 113, 0.22)" : "rgba(220, 38, 38, 0.16)",
      stroke: color,
      text: color,
    };
  }
  if (percent !== null && percent >= 80) {
    const color = isDark ? "#FBBF24" : "#D97706";
    return {
      track: isDark ? "rgba(251, 191, 36, 0.22)" : "rgba(217, 119, 6, 0.16)",
      stroke: color,
      text: color,
    };
  }
  return {
    track: isDark ? "rgba(255, 255, 255, 0.16)" : "rgba(15, 23, 36, 0.14)",
    stroke: isDark ? "rgba(255, 255, 255, 0.58)" : "rgba(15, 23, 36, 0.52)",
    text: isDark ? "#8E8E93" : "#6E6E73",
  };
}

function MiniContextRing(props: {
  readonly percent: number | null;
  readonly fallbackFillPercent: number;
  readonly trackColor: string;
  readonly strokeColor: string;
}) {
  const rawPercent = props.percent ?? props.fallbackFillPercent;
  const clamped = Math.min(100, Math.max(0, rawPercent));
  const fillRatio = clamped <= 0 ? 0 : Math.max(0.05, clamped / 100);
  const strokeDashoffset = MINI_RING_CIRCUMFERENCE * (1 - fillRatio);
  return (
    <Svg
      width={MINI_RING_SIZE}
      height={MINI_RING_SIZE}
      viewBox={`0 0 ${MINI_RING_SIZE} ${MINI_RING_SIZE}`}
    >
      <Circle
        cx={MINI_RING_CENTER}
        cy={MINI_RING_CENTER}
        r={MINI_RING_RADIUS}
        stroke={props.trackColor}
        strokeWidth={MINI_RING_STROKE_WIDTH}
        fill="none"
      />
      {fillRatio > 0 ? (
        <Circle
          cx={MINI_RING_CENTER}
          cy={MINI_RING_CENTER}
          r={MINI_RING_RADIUS}
          stroke={props.strokeColor}
          strokeWidth={MINI_RING_STROKE_WIDTH}
          strokeDasharray={`${MINI_RING_CIRCUMFERENCE} ${MINI_RING_CIRCUMFERENCE}`}
          strokeDashoffset={strokeDashoffset}
          strokeLinecap="round"
          origin={`${MINI_RING_CENTER}, ${MINI_RING_CENTER}`}
          rotation={-90}
          fill="none"
        />
      ) : null}
    </Svg>
  );
}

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
  const inFlight = useRef(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [submittingCompact, setSubmittingCompact] = useState(false);

  const displayLabel =
    props.state.hasData && props.state.compactLabel.length > 0 ? props.state.compactLabel : "–";

  const palette = getMobileContextPalette(props.state.level, props.appearance);
  const effectivePercent = props.state.usedPercent ?? props.state.displayPercent;
  const ringColors = resolveMiniRingColors(effectivePercent, props.appearance);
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
    if (!props.onCompact || !compactAvailable || inFlight.current) return;
    inFlight.current = true;
    const onCompact = props.onCompact;
    void Haptics.selectionAsync();
    setSubmittingCompact(true);
    void Promise.resolve()
      .then(() => onCompact())
      .then((result) => {
        if (result === null) throw Error();
        setSheetOpen(false);
      })
      .catch(() => Dialog.alert(gt("Message failed to send"), gt("Try again in a moment.")))
      .finally(() => {
        inFlight.current = false;
        setSubmittingCompact(false);
      });
  };

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          compactAvailable
            ? gt("Compact context (/compact)")
            : gt("Context usage {label}, tap for details", {
                label: displayLabel,
              })
        }
        accessibilityState={{ busy: compactBusy }}
        onPress={compactAvailable ? triggerCompact : () => setSheetOpen(true)}
        onLongPress={() => setSheetOpen(true)}
        hitSlop={6}
        className={
          props.inlineComposer
            ? "h-11 shrink-0 flex-row items-center gap-1 rounded-full px-1 active:opacity-65"
            : "h-[30px] shrink-0 flex-row items-center gap-1.5 rounded-full px-2 active:opacity-65"
        }
      >
        <MiniContextRing
          percent={effectivePercent}
          fallbackFillPercent={props.state.visualFillPercent}
          trackColor={ringColors.track}
          strokeColor={ringColors.stroke}
        />
        <AppText
          textRole="micro"
          className="font-t3-medium tabular-nums"
          style={{ color: ringColors.text }}
        >
          {compactBusy ? "…" : displayLabel}
        </AppText>
      </Pressable>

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
                  {compactBusy ? "…" : displayLabel}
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
