import { useGT } from "gt-react-native";
import { StyleSheet, View } from "react-native";

import { AppText } from "../components/ui/AppText";
import { GLIMMER_TABULAR_NUM_STYLE, type GlimmerDepthTokens } from "../lib/glimmerDepthSurface";
import {
  formatMetricBytes,
  formatPercent,
  resolveDiskSeverity,
  type SystemDiskMetrics,
  type SystemProcessMetrics,
} from "./systemMetrics";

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

export function DiskItemRow({
  disk,
  tokens,
  isFirst,
}: {
  readonly disk: SystemDiskMetrics;
  readonly tokens: GlimmerDepthTokens;
  readonly isFirst: boolean;
}) {
  const gt = useGT();
  const measured = disk.totalBytes > 0;
  const severity = resolveDiskSeverity(disk.usagePercent);
  const color =
    severity === "critical" ? tokens.bad : severity === "warning" ? tokens.warn : tokens.quotaFill;
  const readoutColor = severity === "normal" ? tokens.t1 : color;
  return (
    <View
      className="gap-1.5 border-border-subtle py-2.5"
      style={{ borderTopWidth: isFirst ? 0 : StyleSheet.hairlineWidth }}
    >
      <View className="flex-row items-center gap-2">
        <View className="min-w-0 flex-1 flex-row flex-wrap items-baseline gap-x-1.5">
          <AppText className="shrink text-sm font-t3-medium text-foreground">{disk.mount}</AppText>
          {disk.label ? (
            <AppText className="shrink text-xs text-foreground-muted">{disk.label}</AppText>
          ) : null}
        </View>
        <AppText
          className="text-[15px] font-t3-semibold"
          style={[GLIMMER_TABULAR_NUM_STYLE, { color: measured ? readoutColor : tokens.t3 }]}
        >
          {measured ? formatPercent(disk.usagePercent) : "–"}
        </AppText>
      </View>
      {measured ? (
        <>
          <View
            className="overflow-hidden rounded-full"
            style={{ height: 4, backgroundColor: tokens.trackBg }}
          >
            <View
              className="h-full rounded-full"
              style={{
                width: `${Math.max(0, Math.min(100, disk.usagePercent))}%`,
                backgroundColor: color,
              }}
            />
          </View>
          <View className="flex-row flex-wrap justify-between gap-x-2 gap-y-1">
            <AppText
              className="max-w-full text-xs text-foreground-muted"
              style={GLIMMER_TABULAR_NUM_STYLE}
            >
              {gt("Available {size}", { size: formatMetricBytes(disk.freeBytes) })}
            </AppText>
            <AppText
              className="max-w-full text-xs text-foreground-muted"
              style={GLIMMER_TABULAR_NUM_STYLE}
            >
              {formatMetricBytes(disk.usedBytes)} / {formatMetricBytes(disk.totalBytes)}
            </AppText>
          </View>
        </>
      ) : null}
    </View>
  );
}

export function ProcessItemRow({
  proc,
  isLast,
  tokens,
}: {
  readonly proc: SystemProcessMetrics;
  readonly isLast: boolean;
  readonly tokens: GlimmerDepthTokens;
}) {
  const gt = useGT();
  const displayName = formatProcessDisplayName(proc.name);
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 12,
        paddingVertical: 8,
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
              fontSize: 13,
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
                fontSize: 12,
                lineHeight: 16,
                fontWeight: "500",
                color: tokens.accentText,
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
      <View style={{ maxWidth: "45%", alignItems: "flex-end", gap: 2 }}>
        <AppText
          numberOfLines={1}
          adjustsFontSizeToFit
          style={[
            GLIMMER_TABULAR_NUM_STYLE,
            { fontSize: 15, lineHeight: 20, fontWeight: "600", color: tokens.t1 },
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
