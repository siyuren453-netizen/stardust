import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";

import type { DailyTotals } from "@t3tools/shared/usageMerge";
import { formatTokensCompact, formatUsd } from "@t3tools/shared/usageFormat";

import { AppText as Text } from "../../components/ui/AppText";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import { usageAxisDayLabel, usageAxisHourLabel } from "./usageAxisLabels";
import { buildChartDays, type UsageChartMetric } from "./usageChartData";
import { PROVIDER_LABEL, useProviderColors } from "./usageProviders";

type UsageChartDay = ReturnType<typeof buildChartDays>[number];

export interface UsageDailyChartProps {
  readonly days: readonly string[];
  readonly daily: readonly DailyTotals[];
  readonly metric: UsageChartMetric;
  readonly height: number;
  readonly isPast24Hours?: boolean;
  readonly timeZone?: string;
}

export function toggleUsageChartSelectedDay(current: string | null, target: string): string | null {
  return current === target ? null : target;
}

function formatMetricValue(metric: UsageChartMetric, value: number, locale: string): string {
  if (metric === "cost") {
    return value > 0 && value < 0.005 ? `<${formatUsd(0.01, locale)}` : formatUsd(value, locale);
  }
  return formatTokensCompact(value, locale);
}

export function UsageDailyChartDetailCard({
  selectedDay,
  periodLabel,
  metric,
}: {
  readonly selectedDay: UsageChartDay;
  readonly periodLabel: string;
  readonly metric: UsageChartMetric;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const colors = useProviderColors();

  return (
    <View testID="usage-daily-chart-detail" className="gap-1.5 rounded-xl bg-subtle/80 px-3 py-2">
      <View className="flex-row items-center justify-between gap-2">
        <Text className="text-xs font-t3-semibold text-foreground">{periodLabel}</Text>
        <Text className="text-xs font-t3-semibold tabular-nums text-foreground">
          {formatMetricValue(metric, selectedDay.total, locale)}
        </Text>
      </View>
      {selectedDay.total > 0 ? (
        <View className="flex-row flex-wrap items-center gap-x-3 gap-y-1">
          {selectedDay.values
            .filter((entry) => entry.value > 0)
            .map((entry) => (
              <View key={entry.provider} className="flex-row items-center gap-1">
                <View
                  className="size-1.5 rounded-full"
                  style={{ backgroundColor: colors[entry.provider] }}
                />
                <Text className="text-[11px] text-foreground-secondary">
                  {PROVIDER_LABEL[entry.provider]}
                </Text>
                <Text className="text-[11px] tabular-nums text-foreground-muted">
                  {formatMetricValue(metric, entry.value, locale)}
                </Text>
              </View>
            ))}
        </View>
      ) : (
        <Text className="text-[11px] text-foreground-muted">{gt("No usage recorded")}</Text>
      )}
    </View>
  );
}

export function UsageDailyChart({
  days,
  daily,
  metric,
  height,
  isPast24Hours = false,
  timeZone,
}: UsageDailyChartProps) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const colors = useProviderColors();
  const chartDays = buildChartDays(days, daily, metric);
  const max = chartDays.reduce((peak, day) => Math.max(peak, day.total), 0);
  const [selectedDayKey, setSelectedDayKey] = useState<string | null>(null);
  const selectedDay =
    selectedDayKey !== null
      ? (chartDays.find((entry) => entry.day === selectedDayKey) ?? null)
      : null;

  const formatPeriodLabel = (dayKey: string) =>
    isPast24Hours
      ? usageAxisHourLabel(dayKey, locale, timeZone)
      : usageAxisDayLabel(dayKey, locale);

  return (
    <View className="gap-2">
      {selectedDay ? (
        <UsageDailyChartDetailCard
          selectedDay={selectedDay}
          periodLabel={formatPeriodLabel(selectedDay.day)}
          metric={metric}
        />
      ) : null}

      <View className="relative" style={{ height }}>
        <View
          pointerEvents="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          className="absolute inset-0 justify-between"
        >
          <View
            className="w-full border-border-subtle/50"
            style={{ borderTopWidth: StyleSheet.hairlineWidth }}
          />
          <View className="flex-row items-center gap-1.5">
            <View
              className="flex-1 border-border-subtle/60"
              style={{ borderTopWidth: StyleSheet.hairlineWidth, borderStyle: "dashed" }}
            />
            {max > 0 ? (
              <Text className="text-[10px] tabular-nums text-foreground-muted">
                {formatMetricValue(metric, max / 2, locale)}
              </Text>
            ) : null}
          </View>
          <View
            className="w-full border-border-subtle/70"
            style={{ borderTopWidth: StyleSheet.hairlineWidth }}
          />
        </View>

        <View
          style={{ height, gap: days.length <= 7 ? 6 : days.length <= 30 ? 2 : 1 }}
          className="flex-row items-end"
        >
          {/* Use column-reverse: provider values are bottom-first and Hermes lacks toReversed. */}
          {chartDays.map((day) => {
            const isSelected = selectedDay?.day === day.day;
            const dimmed = selectedDay !== null && !isSelected;
            const barHeight = max === 0 ? 0 : (day.total / max) * height;
            const periodLabel = formatPeriodLabel(day.day);
            const valueLabel = formatMetricValue(metric, day.total, locale);
            return (
              <Pressable
                key={day.day}
                testID={`usage-daily-bar-${day.day}`}
                accessibilityRole="button"
                accessibilityState={{ selected: isSelected }}
                accessibilityLabel={gt("{period}: {value}", {
                  period: periodLabel,
                  value: valueLabel,
                })}
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => undefined);
                  setSelectedDayKey((current) => toggleUsageChartSelectedDay(current, day.day));
                }}
                className="h-full flex-1 justify-end"
                style={{ opacity: dimmed ? 0.38 : 1 }}
              >
                <View
                  style={{ height: barHeight }}
                  className="w-full flex-col-reverse overflow-hidden rounded-t-sm"
                >
                  {day.values
                    .filter((entry) => entry.value > 0)
                    .map((entry) => (
                      <View
                        key={entry.provider}
                        style={{
                          height: max === 0 ? 0 : (entry.value / max) * height,
                          backgroundColor: colors[entry.provider],
                        }}
                      />
                    ))}
                </View>
              </Pressable>
            );
          })}
        </View>
      </View>
    </View>
  );
}
