import { useGT } from "gt-react-native";
import { StyleSheet, View } from "react-native";

import { AppText } from "../components/ui/AppText";
import { cn } from "../lib/cn";
import { GLIMMER_TABULAR_NUM_STYLE, type GlimmerDepthTokens } from "../lib/glimmerDepthSurface";
import {
  formatMetricBytes,
  formatPercent,
  resolveDiskSeverity,
  type SystemDiskMetrics,
  type SystemProcessMetrics,
} from "./systemMetrics";
import type { ChartColors } from "./systemMetricsPresentation";

function formatProcessDisplayName(rawName: string): string {
  const trimmed = rawName.trim();
  if (!trimmed) return rawName;
  if (!trimmed.includes("/") && !trimmed.includes("\\")) {
    return trimmed;
  }
  const normalized = trimmed.replaceAll("\\", "/");
  // Strip trailing command arguments if path contains spaces after an executable name, keeping paths intact.
  const segments = normalized.split("/").filter((segment) => segment.length > 0);
  return segments.at(-1) ?? trimmed;
}

function DiskProgressBar({
  percent,
  color,
  trackBg,
}: {
  readonly percent: number;
  readonly color: string;
  readonly trackBg: string;
}) {
  const clamped = Math.max(0, Math.min(100, percent));
  return (
    <View
      className="h-1.5 w-full overflow-hidden rounded-full"
      style={{ backgroundColor: trackBg }}
    >
      <View
        className="h-full rounded-full"
        style={{ width: `${clamped}%`, backgroundColor: color }}
      />
    </View>
  );
}

export function DiskItemRow({
  disk,
  colors,
  tokens,
  isFirst,
}: {
  readonly disk: SystemDiskMetrics;
  readonly colors: ChartColors;
  readonly tokens: GlimmerDepthTokens | null;
  readonly isFirst: boolean;
}) {
  const gt = useGT();
  const severity = resolveDiskSeverity(disk.usagePercent);
  const clamped = Math.max(0, Math.min(100, disk.usagePercent));

  if (tokens) {
    const isHot = severity === "critical";
    return (
      <View
        style={{
          gap: 6,
          paddingVertical: 12,
          ...(!isFirst
            ? { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: tokens.hairline }
            : null),
        }}
      >
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
          }}
        >
          <View
            style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 6 }}
          >
            <AppText style={{ fontSize: 14, fontWeight: "500", color: tokens.t1 }}>
              {disk.mount}
            </AppText>
            {disk.label ? (
              <AppText numberOfLines={1} style={{ flex: 1, fontSize: 12, color: tokens.t3 }}>
                {disk.label}
              </AppText>
            ) : null}
          </View>
          <AppText
            style={[
              GLIMMER_TABULAR_NUM_STYLE,
              {
                fontSize: 13,
                fontWeight: "500",
                color: isHot ? tokens.paceOverText : tokens.t1,
              },
            ]}
          >
            {formatPercent(disk.usagePercent)}
          </AppText>
        </View>
        <View
          style={{
            height: 5,
            borderRadius: 9999,
            backgroundColor: tokens.trackBg,
            overflow: "hidden",
          }}
        >
          <View
            style={{
              width: `${clamped}%`,
              height: 5,
              borderRadius: 9999,
              backgroundColor: isHot ? tokens.paceOver : colors.mem,
            }}
          />
        </View>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
          }}
        >
          <AppText
            style={[GLIMMER_TABULAR_NUM_STYLE, { fontSize: 12, lineHeight: 16, color: tokens.t3 }]}
          >
            {gt("Available {size}", { size: formatMetricBytes(disk.freeBytes) })}
          </AppText>
          <AppText
            style={[GLIMMER_TABULAR_NUM_STYLE, { fontSize: 12, lineHeight: 16, color: tokens.t3 }]}
          >
            {formatMetricBytes(disk.usedBytes)} / {formatMetricBytes(disk.totalBytes)}
          </AppText>
        </View>
      </View>
    );
  }

  const barColor =
    severity === "critical" ? colors.crit : severity === "warning" ? colors.warn : colors.cpu;

  return (
    <View
      className="gap-2 rounded-xl border border-border-subtle bg-subtle px-3.5 py-2.5"
      style={{ borderWidth: StyleSheet.hairlineWidth }}
    >
      <View className="flex-row items-center justify-between gap-2">
        <View className="min-w-0 flex-1 flex-row items-center gap-1.5">
          <AppText textRole="footnote" className="font-t3-semibold text-foreground">
            {disk.mount}
          </AppText>
          {disk.label ? (
            <AppText textRole="micro" numberOfLines={1} className="flex-1 text-foreground-muted">
              {disk.label}
            </AppText>
          ) : null}
        </View>
        <AppText
          textRole="micro"
          className="font-t3-semibold tabular-nums"
          style={{ color: barColor }}
        >
          {formatPercent(disk.usagePercent)}
        </AppText>
      </View>
      <DiskProgressBar percent={disk.usagePercent} color={barColor} trackBg={colors.trackBg} />
      <View className="flex-row items-center justify-between gap-2">
        <AppText textRole="micro" className="tabular-nums text-foreground-muted">
          {gt("Available {size}", { size: formatMetricBytes(disk.freeBytes) })}
        </AppText>
        <AppText textRole="micro" className="tabular-nums text-foreground-tertiary">
          {formatMetricBytes(disk.usedBytes)} / {formatMetricBytes(disk.totalBytes)}
        </AppText>
      </View>
    </View>
  );
}

export function ProcessItemRow({
  proc,
  isLast,
  accentColor,
  tokens,
}: {
  readonly proc: SystemProcessMetrics;
  readonly isLast: boolean;
  readonly accentColor: string;
  readonly tokens: GlimmerDepthTokens | null;
}) {
  const gt = useGT();
  const displayName = formatProcessDisplayName(proc.name);
  if (tokens) {
    return (
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          paddingVertical: 11,
          ...(!isLast
            ? { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: tokens.hairline }
            : null),
        }}
      >
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 7 }}>
            <AppText
              numberOfLines={1}
              style={{
                flexShrink: 1,
                fontSize: 14,
                lineHeight: 20,
                fontWeight: "500",
                color: tokens.t1,
              }}
            >
              {displayName}
            </AppText>
            {proc.isGlimmer ? (
              <AppText
                style={{
                  fontSize: 11,
                  lineHeight: 16,
                  fontWeight: "500",
                  color: tokens.accent,
                }}
              >
                {gt("Glimmer", { $context: "app brand name" })}
              </AppText>
            ) : null}
          </View>
          <AppText
            style={[GLIMMER_TABULAR_NUM_STYLE, { fontSize: 12, lineHeight: 16, color: tokens.t3 }]}
          >
            PID {proc.pid}
          </AppText>
        </View>
        <View style={{ alignItems: "flex-end", gap: 2 }}>
          <AppText
            style={[
              GLIMMER_TABULAR_NUM_STYLE,
              { fontSize: 14, lineHeight: 20, fontWeight: "500", color: tokens.t1 },
            ]}
          >
            {formatMetricBytes(proc.memoryBytes)}
          </AppText>
          <AppText
            style={[GLIMMER_TABULAR_NUM_STYLE, { fontSize: 12, lineHeight: 16, color: tokens.t3 }]}
          >
            CPU {formatPercent(proc.cpuPercent)}
          </AppText>
        </View>
      </View>
    );
  }

  return (
    <View
      className={cn(
        "flex-row items-center justify-between gap-2 py-2.5",
        !isLast && "border-b border-border-subtle",
      )}
      style={!isLast ? { borderBottomWidth: StyleSheet.hairlineWidth } : undefined}
    >
      <View className="min-w-0 flex-1 gap-0.5">
        <View className="flex-row items-center gap-1.5">
          <AppText
            textRole="footnote"
            numberOfLines={1}
            className="shrink font-t3-medium text-foreground"
          >
            {displayName}
          </AppText>
          {proc.isGlimmer ? (
            <View
              className="rounded-full px-2 py-0.5"
              style={{ backgroundColor: `${accentColor}22` }}
            >
              <AppText textRole="micro" className="font-t3-semibold" style={{ color: accentColor }}>
                {gt("Glimmer", { $context: "app brand name" })}
              </AppText>
            </View>
          ) : null}
        </View>
        <AppText textRole="micro" className="tabular-nums text-foreground-tertiary">
          PID {proc.pid}
        </AppText>
      </View>
      <View className="items-end gap-0.5">
        <AppText textRole="footnote" className="font-t3-semibold tabular-nums text-foreground">
          {formatMetricBytes(proc.memoryBytes)}
        </AppText>
        <AppText textRole="micro" className="tabular-nums text-foreground-muted">
          CPU {formatPercent(proc.cpuPercent)}
        </AppText>
      </View>
    </View>
  );
}
