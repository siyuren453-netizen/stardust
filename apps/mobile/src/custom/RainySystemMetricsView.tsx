import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";

import { AppActivityIndicator } from "../components/ui/AppActivityIndicator";
import { SymbolView } from "../components/ui/AppSymbol";
import { AppText } from "../components/ui/AppText";
import { Notice } from "../components/ui/Notice";
import { RefreshControl } from "../components/ui/RefreshControl";
import { ScreenScrollView } from "../components/ui/ScreenScrollView";
import { useWorkspaceScrollInsets } from "../features/layout/workspace/useWorkspaceScrollInsets";
import { WorkspacePageBar } from "../features/layout/workspace/WorkspacePageBar";
import { GLIMMER_TABULAR_NUM_STYLE, type GlimmerDepthTokens } from "../lib/glimmerDepthSurface";
import { HeavyLoadQueueSettingsCard } from "./HeavyLoadQueueSettingsCard";
import type { CustomServerConnection } from "./customHttp";
import {
  formatHostUptime,
  formatMetricBytes,
  formatNetworkSpeed,
  formatPercent,
  formatPlatformLabel,
  resolveTemperatureSeverity,
  type SystemMetricsHistoryPoint,
  type SystemMetricsPayload,
  type TemperatureSeverity,
} from "./systemMetrics";
import type { SystemMetricsScreenProps } from "./systemMetricsPresentation";
import type { ChartColors } from "./systemMetricsPresentation";
import { DiskItemRow, ProcessItemRow } from "./SystemMetricsCards";
import { METRICS_CHART_WINDOW_MS, MetricsChart } from "./SystemMetricsV3Charts";

export { buildMetricsChartSeries } from "./SystemMetricsV3Charts";

function shortenCpuModel(model: string): string {
  return model
    .replace(/Intel\(R\)\s*Core\(TM\)\s*/i, "")
    .replace(/AMD\s*Ryzen\s*/i, "Ryzen ")
    .replace(/\s+CPU\s*@.*$/i, "")
    .replace(/\s+\d+-Core Processor$/i, "")
    .trim();
}

function temperatureStatusWord(
  severity: TemperatureSeverity,
  gt: ReturnType<typeof useGT>,
): string {
  if (severity === "critical") return gt("High", { $context: "temperature status, too hot" });
  if (severity === "warning") return gt("Warm", { $context: "temperature status, elevated" });
  return gt("Steady", { $context: "temperature status, normal steady temperature" });
}

export function RainySystemMetricsView({
  props,
  rainyTokens,
  colors,
  isConnected,
  paused,
  errorMessage,
  snapshot,
  history,
  manualRefreshing,
  initialLoading,
  handleTogglePause,
  handleManualRefresh,
  connection,
}: {
  readonly props: SystemMetricsScreenProps;
  readonly rainyTokens: GlimmerDepthTokens;
  readonly colors: ChartColors;
  readonly isConnected: boolean;
  readonly paused: boolean;
  readonly errorMessage: string | null;
  readonly snapshot: SystemMetricsPayload["snapshot"] | null;
  readonly history: readonly SystemMetricsHistoryPoint[];
  readonly manualRefreshing: boolean;
  readonly initialLoading: boolean;
  readonly handleTogglePause: () => void;
  readonly handleManualRefresh: () => Promise<void>;
  readonly connection: CustomServerConnection | null;
}) {
  const gt = useGT();
  const scrollInsets = useWorkspaceScrollInsets();
  const latest = history.at(-1);
  const samples = latest
    ? history.filter((sample) => sample.ts >= latest.ts - METRICS_CHART_WINDOW_MS)
    : [];
  const timestamps = samples.length ? samples.map((sample) => sample.ts) : [0];
  const peakNetSpeed = samples.reduce(
    (peak, point) => Math.max(peak, point.rxBytesPerSec, point.txBytesPerSec),
    Math.max(snapshot?.network.rxBytesPerSec ?? 0, snapshot?.network.txBytesPerSec ?? 0),
  );
  const netScaleMax = Math.max(1024, Math.ceil(peakNetSpeed * 1.15));

  const hostSummaryLine = !isConnected
    ? null
    : paused
      ? gt("Monitoring paused")
      : snapshot
        ? `${snapshot.hostname || props.environmentLabel || gt("Remote", { $context: "machine location" })} · ${formatPlatformLabel(snapshot.platform)} · ${gt("Up {uptime}", { uptime: formatHostUptime(snapshot.uptimeSec) })}`
        : errorMessage
          ? null
          : gt("Connecting to computer…");

  const gpuTemp = snapshot?.gpu?.temperatureC ?? latest?.gpuTempC;
  const activeTempC = gpuTemp ?? snapshot?.cpu.temperatureC ?? latest?.cpuTempC ?? null;
  const activeTempSeverity = resolveTemperatureSeverity(
    activeTempC,
    gpuTemp != null ? "gpu" : "cpu",
  );

  const cpuShortName = snapshot ? shortenCpuModel(snapshot.cpu.model) : "";
  const cpuSubtitle = snapshot
    ? cpuShortName
      ? gt("{threads} threads · {model}", {
          threads: snapshot.cpu.logicalCores,
          model: cpuShortName,
        })
      : gt("{threads} threads", { threads: snapshot.cpu.logicalCores })
    : "";

  const environments = props.environments ?? [];
  const showHostSwitcher = environments.length > 1 && props.onSelectEnvironment !== undefined;

  const scrollHosts = environments.length > 3;
  const hostTabs = (
    <View
      accessibilityRole="tablist"
      style={{
        flexDirection: "row",
        gap: 3,
        padding: 3,
        borderRadius: 12,
        backgroundColor: rainyTokens.seg,
      }}
    >
      {environments.map((env) => {
        const selected = env.environmentId === props.selectedEnvironmentId;
        return (
          <Pressable
            key={env.environmentId}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            hitSlop={{ top: 5, bottom: 5 }}
            onPress={() => {
              void Haptics.selectionAsync();
              props.onSelectEnvironment?.(env.environmentId);
            }}
            style={({ pressed }) => ({
              flex: scrollHosts ? undefined : 1,
              minHeight: 34,
              paddingVertical: 5,
              paddingHorizontal: scrollHosts ? 14 : 8,
              borderRadius: 9,
              alignItems: "center",
              justifyContent: "center",
              opacity: pressed ? 0.78 : 1,
              backgroundColor: selected ? rainyTokens.segOn : "transparent",
            })}
          >
            <AppText
              numberOfLines={1}
              ellipsizeMode="middle"
              style={{
                fontSize: 13,
                fontWeight: selected ? "600" : "500",
                color: selected ? rainyTokens.accentText : rainyTokens.t2,
              }}
            >
              {env.label}
            </AppText>
          </Pressable>
        );
      })}
    </View>
  );
  const blue = rainyTokens.isDark ? rainyTokens.accentText : rainyTokens.accent;
  const memoryAvailable = snapshot && snapshot.memory.totalBytes > 0;
  return (
    <View collapsable={false} style={{ flex: 1, backgroundColor: rainyTokens.bgCanvas }}>
      <WorkspacePageBar
        onBack={props.onBack}
        title={gt("System metrics")}
        actions={[
          {
            accessibilityLabel: paused ? gt("Resume") : gt("Pause"),
            icon: paused ? "play" : "pause",
            disabled: !isConnected && !paused,
            onPress: handleTogglePause,
          },
          {
            accessibilityLabel: gt("Refresh"),
            icon: "arrow.clockwise",
            disabled: !isConnected || manualRefreshing,
            loading: manualRefreshing,
            onPress: () => void handleManualRefresh(),
          },
        ]}
      />

      <ScreenScrollView
        style={scrollInsets}
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        refreshControl={
          <RefreshControl
            refreshing={manualRefreshing}
            onRefresh={() => void handleManualRefresh()}
            enabled={isConnected}
          />
        }
        contentContainerStyle={{
          paddingHorizontal: 16,
          paddingTop: 4,
          paddingBottom: 12,
          gap: 12,
        }}
      >
        {showHostSwitcher ? (
          scrollHosts ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              {hostTabs}
            </ScrollView>
          ) : (
            hostTabs
          )
        ) : null}
        {hostSummaryLine ? (
          <AppText
            style={[
              GLIMMER_TABULAR_NUM_STYLE,
              { paddingHorizontal: 2, fontSize: 13, color: rainyTokens.t3 },
            ]}
          >
            {hostSummaryLine}
          </AppText>
        ) : null}

        {!isConnected ? (
          <View
            style={{
              backgroundColor: rainyTokens.surfaceCard,
              borderRadius: 16,
              paddingHorizontal: 20,
              paddingVertical: 32,
              alignItems: "center",
              gap: 8,
            }}
          >
            <SymbolView name="wifi.slash" size={24} tintColor={rainyTokens.t3} />
            <AppText style={{ fontSize: 15, fontWeight: "500", color: rainyTokens.t1 }}>
              {gt("No computer connected")}
            </AppText>
            <AppText
              style={{
                textAlign: "center",
                fontSize: 13,
                lineHeight: 19,
                color: rainyTokens.t3,
              }}
            >
              {gt("Connect a computer to view real-time memory, CPU, GPU, and network metrics.")}
            </AppText>
          </View>
        ) : (
          <>
            {errorMessage ? (
              <Notice message={errorMessage} tone="danger" icon="exclamationmark.triangle" />
            ) : null}

            {initialLoading ? (
              <View
                style={{
                  backgroundColor: rainyTokens.surfaceCard,
                  borderRadius: 16,
                  paddingVertical: 36,
                  alignItems: "center",
                  gap: 10,
                }}
              >
                <AppActivityIndicator color={rainyTokens.t2} />
                <AppText style={{ fontSize: 13, color: rainyTokens.t3 }}>
                  {gt("Collecting metrics…")}
                </AppText>
              </View>
            ) : snapshot ? (
              <>
                <View className="gap-2.5 rounded-2xl bg-grouped-card p-3.5">
                  <AppText className="text-base font-t3-semibold text-foreground">
                    {gt("60s core load")}
                  </AppText>
                  <MetricsChart
                    tokens={rainyTokens}
                    timestamps={timestamps}
                    series={[
                      {
                        label: gt("Memory"),
                        value: memoryAvailable ? formatPercent(snapshot.memory.usagePercent) : "–",
                        color: blue,
                        values: samples.length
                          ? samples.map((point) => (memoryAvailable ? point.memoryPercent : null))
                          : [memoryAvailable ? snapshot.memory.usagePercent : null],
                      },
                      {
                        label: gt("CPU"),
                        value: formatPercent(snapshot.cpu.usagePercent),
                        color: colors.cpu,
                        dash: "6 3.5",
                        values: samples.length
                          ? samples.map((point) => point.cpuPercent)
                          : [snapshot.cpu.usagePercent],
                      },
                      {
                        label: gt("GPU"),
                        value: snapshot.gpu ? formatPercent(snapshot.gpu.utilizationPercent) : "–",
                        color: colors.gpu,
                        dash: "2 3.5",
                        values: samples.length
                          ? samples.map((point) => point.gpuPercent)
                          : [snapshot.gpu?.utilizationPercent ?? null],
                      },
                    ]}
                  />
                  <View
                    className="gap-1 border-border-subtle pt-2"
                    style={{ borderTopWidth: StyleSheet.hairlineWidth }}
                  >
                    <AppText className="text-[13px] tabular-nums text-foreground-muted">
                      {cpuSubtitle}
                    </AppText>
                    <View className="flex-row flex-wrap justify-between gap-x-2 gap-y-1">
                      {memoryAvailable ? (
                        <AppText className="text-[13px] tabular-nums text-foreground-muted">
                          {gt("Memory")} {formatMetricBytes(snapshot.memory.usedBytes)} /{" "}
                          {formatMetricBytes(snapshot.memory.totalBytes)}
                        </AppText>
                      ) : null}
                      <AppText className="max-w-full text-[13px] tabular-nums text-foreground-muted">
                        {snapshot.gpu
                          ? gt("VRAM {used} / {total}", {
                              used:
                                snapshot.gpu.memoryTotalBytes > 0
                                  ? formatMetricBytes(snapshot.gpu.memoryUsedBytes)
                                  : "–",
                              total:
                                snapshot.gpu.memoryTotalBytes > 0
                                  ? formatMetricBytes(snapshot.gpu.memoryTotalBytes)
                                  : "–",
                            })
                          : gt("No discrete GPU")}
                      </AppText>
                    </View>
                    {activeTempC !== null ? (
                      <View className="flex-row flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
                        <AppText className="text-[13px] text-foreground-muted">
                          {gpuTemp != null
                            ? gt("GPU temperature (0–100°C)")
                            : gt("CPU temperature (0–100°C)")}
                        </AppText>
                        <AppText
                          className="text-[13px] font-t3-medium tabular-nums"
                          style={{
                            color:
                              activeTempSeverity === "critical"
                                ? rainyTokens.bad
                                : activeTempSeverity === "warning"
                                  ? rainyTokens.warn
                                  : rainyTokens.t1,
                          }}
                        >
                          {gt("Now {temp}°C · {status}", {
                            temp: Math.round(activeTempC),
                            status: temperatureStatusWord(activeTempSeverity, gt),
                          })}
                        </AppText>
                      </View>
                    ) : null}
                  </View>
                </View>

                <View className="gap-2.5 rounded-2xl bg-grouped-card p-3.5">
                  <View className="flex-row flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
                    <AppText className="text-base font-t3-semibold text-foreground">
                      {gt("60s network throughput")}
                    </AppText>
                    <AppText className="text-[13px] tabular-nums text-foreground-muted">
                      {gt("Peak {speed}", { speed: formatNetworkSpeed(peakNetSpeed) })}
                    </AppText>
                  </View>
                  <View accessibilityLabel={gt("Live network")}>
                    <MetricsChart
                      tokens={rainyTokens}
                      timestamps={timestamps}
                      networkScale={netScaleMax}
                      series={[
                        {
                          label: gt("Down"),
                          value: formatNetworkSpeed(snapshot.network.rxBytesPerSec),
                          color: blue,
                          values: samples.length
                            ? samples.map((point) => point.rxBytesPerSec)
                            : [snapshot.network.rxBytesPerSec],
                        },
                        {
                          label: gt("Up"),
                          value: formatNetworkSpeed(snapshot.network.txBytesPerSec),
                          color: colors.cpu,
                          dash: "6 3.5",
                          values: samples.length
                            ? samples.map((point) => point.txBytesPerSec)
                            : [snapshot.network.txBytesPerSec],
                        },
                      ]}
                    />
                  </View>
                </View>

                <HeavyLoadQueueSettingsCard
                  environmentId={props.selectedEnvironmentId ?? null}
                  connection={connection}
                />

                <View className="rounded-2xl bg-grouped-card px-3.5 pt-3 pb-1">
                  <View className="flex-row flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
                    <AppText className="text-base font-t3-semibold text-foreground">
                      {gt("Local disks")}
                    </AppText>
                    <AppText
                      style={[GLIMMER_TABULAR_NUM_STYLE, { fontSize: 12, color: rainyTokens.t3 }]}
                    >
                      {gt("{count, plural, one {{count} volume} other {{count} volumes}}", {
                        count: snapshot.disks.length,
                      })}
                    </AppText>
                  </View>
                  {snapshot.disks.length === 0 ? (
                    <AppText style={{ paddingVertical: 12, fontSize: 13, color: rainyTokens.t3 }}>
                      {gt("No local disk partitions detected")}
                    </AppText>
                  ) : (
                    snapshot.disks.map((disk, index) => (
                      <DiskItemRow
                        key={disk.mount}
                        disk={disk}
                        tokens={rainyTokens}
                        isFirst={index === 0}
                      />
                    ))
                  )}
                </View>

                <View className="rounded-2xl bg-grouped-card px-3.5 pt-3 pb-1">
                  <View className="flex-row flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
                    <AppText className="text-base font-t3-semibold text-foreground">
                      {gt("Top 8 processes")}
                    </AppText>
                    <AppText
                      style={[GLIMMER_TABULAR_NUM_STYLE, { fontSize: 12, color: rainyTokens.t3 }]}
                    >
                      {gt("Glimmer {size}", {
                        size:
                          snapshot.memory.glimmerProcessCount > 0 ||
                          snapshot.memory.glimmerBytes > 0
                            ? formatMetricBytes(snapshot.memory.glimmerBytes)
                            : "–",
                      })}
                    </AppText>
                  </View>
                  {snapshot.topProcesses.length === 0 ? (
                    <AppText style={{ paddingVertical: 12, fontSize: 13, color: rainyTokens.t3 }}>
                      {gt("No process data yet")}
                    </AppText>
                  ) : (
                    snapshot.topProcesses.map((proc, index) => (
                      <ProcessItemRow
                        key={`${proc.pid}-${proc.name}`}
                        proc={proc}
                        isLast={index === snapshot.topProcesses.length - 1}
                        tokens={rainyTokens}
                      />
                    ))
                  )}
                </View>
              </>
            ) : null}
          </>
        )}
      </ScreenScrollView>
    </View>
  );
}
