import type { EnvironmentId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { memo, useEffect, useMemo, useState } from "react";
import { Pressable, Text as RNText, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { GlimmerLampDot } from "../../components/ui/GlimmerLampDot";
import {
  createMobileSystemMetricsPoller,
  parseMobileSystemMetricsPayload,
  resolveMobileSystemMetricsConnection,
  type SystemMetricsPayload,
  type SystemMetricsSnapshot,
} from "../../custom/systemMetrics";
import { useAppActive } from "../../lib/appState";
import { cn } from "../../lib/cn";
import {
  GLIMMER_TABULAR_NUM_STYLE,
  getGlimmerDepthTokens,
  getGlimmerLargeTitleStyle,
} from "../../lib/glimmerDepthSurface";
import { useEnvironments } from "../../state/environments";
import { usePreparedConnection } from "../../state/session";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";

export const HOME_GLIMMER_STATUS_POLL_INTERVAL_MS = 10_000;

const METRIC_LABEL_CPU = "CPU";
const METRIC_LABEL_GPU = "GPU";

export interface HomeGlimmerMetricsReadout {
  readonly cpuValue: string;
  readonly secondaryKind: "gpu" | "memory";
  readonly secondaryValue: string;
}

export function shouldPollHomeGlimmerStatusBar(input: {
  readonly visible: boolean;
  readonly appActive: boolean;
  readonly hasConnection: boolean;
  readonly sidebar?: boolean | undefined;
}): boolean {
  return input.visible && input.appActive && input.hasConnection && input.sidebar !== true;
}

export function extractHomeGlimmerMetricsReadout(
  snapshot: SystemMetricsSnapshot,
): HomeGlimmerMetricsReadout {
  const cpuPercent = Math.round(Math.max(0, Math.min(100, snapshot.cpu.usagePercent)));
  if (snapshot.gpu !== null && snapshot.gpu.temperatureC !== null) {
    const gpuTemp = Math.round(snapshot.gpu.temperatureC);
    return {
      cpuValue: `${cpuPercent}%`,
      secondaryKind: "gpu",
      secondaryValue: `${gpuTemp}°C`,
    };
  }
  const memoryPercent = Math.round(Math.max(0, Math.min(100, snapshot.memory.usagePercent)));
  return {
    cpuValue: `${cpuPercent}%`,
    secondaryKind: "memory",
    secondaryValue: `${memoryPercent}%`,
  };
}

export function formatHomeGlimmerMetricsSummary(snapshot: SystemMetricsSnapshot): string {
  const readout = extractHomeGlimmerMetricsReadout(snapshot);
  if (readout.secondaryKind === "gpu") {
    return `${METRIC_LABEL_CPU} ${readout.cpuValue} · ${METRIC_LABEL_GPU} ${readout.secondaryValue}`;
  }
  return `${METRIC_LABEL_CPU} ${readout.cpuValue} · 内存 ${readout.secondaryValue}`;
}

export function parseHomeGlimmerMetricsSummary(raw: unknown): string | null {
  const parsed = parseMobileSystemMetricsPayload(raw);
  return parsed ? formatHomeGlimmerMetricsSummary(parsed.snapshot) : null;
}

export interface HomeGlimmerStatusBarProps {
  readonly visible: boolean;
  readonly selectedEnvironmentId: EnvironmentId | null;
  readonly workingCount: number;
  readonly sidebar?: boolean;
  readonly embeddedInRow?: boolean;
  readonly onOpenSystemMetrics?: (() => void) | undefined;
  readonly onOpenEnvironments?: (() => void) | undefined;
}

export const HomeGlimmerStatusBar = memo(function HomeGlimmerStatusBar(
  props: HomeGlimmerStatusBarProps,
) {
  const gt = useGT();
  const { themeId, themeAppearance } = useAppearancePreferences();
  const isRainyWindow = props.sidebar !== true && themeId === "rainy-window";
  const tokens = getGlimmerDepthTokens(themeAppearance);
  const appActive = useAppActive();
  const { environments } = useEnvironments();

  const activeEnvironment = useMemo(() => {
    if (props.selectedEnvironmentId !== null) {
      const matched = environments.find(
        (entry) =>
          entry.environmentId === props.selectedEnvironmentId &&
          entry.connection.phase === "connected",
      );
      if (matched) return matched;
    }
    return environments.find((entry) => entry.connection.phase === "connected") ?? null;
  }, [environments, props.selectedEnvironmentId]);

  const activeEnvironmentId = activeEnvironment?.environmentId ?? null;
  const preparedOption = usePreparedConnection(activeEnvironmentId);
  const connection = useMemo(
    () => resolveMobileSystemMetricsConnection(Option.getOrNull(preparedOption)),
    [preparedOption],
  );
  const connectionKey = connection
    ? `${connection.httpBaseUrl}|${connection.authorizationHeader ?? ""}|${connection.bearerToken ?? ""}|${connection.dpop?.accessToken ?? ""}`
    : null;

  const [metricsState, setMetricsState] = useState<{
    readonly connectionKey: string;
    readonly payload: SystemMetricsPayload;
  } | null>(null);

  const shouldPoll = shouldPollHomeGlimmerStatusBar({
    visible: props.visible,
    appActive,
    hasConnection: connection !== null && connectionKey !== null,
    sidebar: props.sidebar,
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- manages 10s low-frequency host metrics polling only while Home is visible and app is foregrounded
  useEffect(() => {
    if (!shouldPoll || !connection || !connectionKey) return;
    const poller = createMobileSystemMetricsPoller({
      connection,
      intervalMs: HOME_GLIMMER_STATUS_POLL_INTERVAL_MS,
      onData: (payload) => {
        setMetricsState({ connectionKey, payload });
      },
    });
    poller.start();
    return () => {
      poller.dispose();
    };
  }, [connection, connectionKey, shouldPoll]);

  if (props.sidebar === true) {
    return null;
  }

  const currentSnapshot =
    metricsState !== null && metricsState.connectionKey === connectionKey
      ? metricsState.payload.snapshot
      : null;

  if (isRainyWindow) {
    const readout = currentSnapshot ? extractHomeGlimmerMetricsReadout(currentSnapshot) : null;
    const onlineAccessibilityLabel = currentSnapshot
      ? `${gt("电脑在线")}，${formatHomeGlimmerMetricsSummary(currentSnapshot)}`
      : gt("电脑在线");

    return (
      <View style={{ paddingHorizontal: 20, paddingTop: 2 }}>
        <RNText accessibilityRole="header" style={getGlimmerLargeTitleStyle(themeAppearance)}>
          {gt("微光")}
        </RNText>
        {activeEnvironment !== null ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={onlineAccessibilityLabel}
            accessibilityHint={gt("查看电脑实时性能")}
            disabled={props.onOpenSystemMetrics === undefined}
            hitSlop={6}
            onPress={() => {
              if (!props.onOpenSystemMetrics) return;
              void Haptics.selectionAsync();
              props.onOpenSystemMetrics();
            }}
            style={({ pressed }) => ({
              marginTop: 3,
              minHeight: 28,
              alignSelf: "flex-start",
              flexDirection: "row",
              alignItems: "center",
              flexWrap: "wrap",
              columnGap: 12,
              rowGap: 2,
              opacity: pressed ? 0.6 : 1,
            })}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
              <GlimmerLampDot appearance={themeAppearance} size="sm" />
              <RNText
                style={{
                  fontSize: 15,
                  lineHeight: 20,
                  fontWeight: "400",
                  color: tokens.t2,
                  includeFontPadding: false,
                }}
                numberOfLines={1}
              >
                {gt("电脑在线")}
              </RNText>
            </View>
            {readout !== null ? (
              <>
                <View style={{ flexDirection: "row", alignItems: "baseline", gap: 5 }}>
                  <RNText
                    style={{
                      fontSize: 12,
                      lineHeight: 20,
                      fontWeight: "500",
                      letterSpacing: 0.3,
                      color: tokens.t3,
                      includeFontPadding: false,
                    }}
                  >
                    {METRIC_LABEL_CPU}
                  </RNText>
                  <RNText
                    style={[
                      GLIMMER_TABULAR_NUM_STYLE,
                      {
                        fontSize: 15,
                        lineHeight: 20,
                        fontWeight: "600",
                        color: tokens.t1,
                      },
                    ]}
                  >
                    {readout.cpuValue}
                  </RNText>
                </View>
                <View style={{ flexDirection: "row", alignItems: "baseline", gap: 5 }}>
                  <RNText
                    style={{
                      fontSize: 12,
                      lineHeight: 20,
                      fontWeight: "500",
                      letterSpacing: 0.3,
                      color: tokens.t3,
                      includeFontPadding: false,
                    }}
                  >
                    {readout.secondaryKind === "gpu" ? METRIC_LABEL_GPU : gt("内存")}
                  </RNText>
                  <RNText
                    style={[
                      GLIMMER_TABULAR_NUM_STYLE,
                      {
                        fontSize: 15,
                        lineHeight: 20,
                        fontWeight: "600",
                        color: tokens.t1,
                      },
                    ]}
                  >
                    {readout.secondaryValue}
                  </RNText>
                </View>
              </>
            ) : null}
            {props.onOpenSystemMetrics ? (
              <SymbolView
                name="chevron.right"
                size={12}
                tintColor={tokens.t3}
                type="monochrome"
                weight="semibold"
                style={{ marginLeft: -4 }}
              />
            ) : null}
          </Pressable>
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("电脑离线")}
            accessibilityHint={gt("管理电脑连接")}
            disabled={props.onOpenEnvironments === undefined}
            hitSlop={6}
            onPress={() => {
              if (!props.onOpenEnvironments) return;
              void Haptics.selectionAsync();
              props.onOpenEnvironments();
            }}
            style={({ pressed }) => ({
              marginTop: 3,
              minHeight: 28,
              alignSelf: "flex-start",
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              opacity: pressed ? 0.6 : 1,
            })}
          >
            <RNText
              style={{
                fontSize: 15,
                lineHeight: 20,
                fontWeight: "400",
                color: tokens.t3,
                includeFontPadding: false,
              }}
              numberOfLines={1}
            >
              {gt("电脑离线")}
            </RNText>
            {props.onOpenEnvironments ? (
              <SymbolView
                name="chevron.right"
                size={11}
                tintColor={tokens.t4}
                type="monochrome"
                weight="semibold"
              />
            ) : null}
          </Pressable>
        )}
      </View>
    );
  }

  if (activeEnvironment === null) {
    return null;
  }

  const metricsSummary = currentSnapshot
    ? formatHomeGlimmerMetricsSummary(currentSnapshot)
    : gt("电脑性能");

  const hasWorking = props.workingCount > 0;
  const hostLabel = activeEnvironment.label.trim();
  const leadingLabel = hasWorking
    ? gt("{count} 个任务运行中", { count: props.workingCount })
    : hostLabel.length > 0
      ? hostLabel
      : gt("随时待命");

  const surfaceStyle = {
    borderWidth: 1,
    borderColor: tokens.groupCardSubtleBorder,
    borderTopColor: tokens.groupCardTopHighlight,
  };

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${leadingLabel}，${metricsSummary}`}
      accessibilityHint={gt("查看电脑实时性能")}
      disabled={props.onOpenSystemMetrics === undefined}
      onPress={() => {
        if (!props.onOpenSystemMetrics) return;
        void Haptics.selectionAsync();
        props.onOpenSystemMetrics();
      }}
      className={cn(
        "flex-row items-center justify-between gap-2.5 rounded-[14px] bg-card px-3.5 py-2",
        props.embeddedInRow ? "min-w-0 flex-1" : "mx-4 mt-1 mb-2.5",
      )}
      style={({ pressed }) => ({
        ...surfaceStyle,
        opacity: pressed ? 0.78 : 1,
      })}
    >
      <View className="min-w-0 flex-1 flex-row items-center gap-2">
        {hasWorking ? (
          <GlimmerLampDot appearance={themeAppearance} size="sm" />
        ) : (
          <View
            style={{
              width: 14,
              height: 14,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <View
              style={{
                position: "absolute",
                width: 12,
                height: 12,
                borderRadius: 999,
                backgroundColor: tokens.statusAccentBg,
              }}
            />
            <View
              style={{
                width: 6,
                height: 6,
                borderRadius: 999,
                backgroundColor: tokens.statusAccentColor,
              }}
            />
          </View>
        )}
        <Text
          className={cn(
            "shrink text-xs tabular-nums",
            hasWorking ? "font-t3-semibold" : "font-t3-medium text-foreground",
          )}
          style={hasWorking ? { color: tokens.statusLiveColor } : undefined}
          numberOfLines={1}
        >
          {leadingLabel}
        </Text>
      </View>
      <View className="shrink-0 flex-row items-center gap-1">
        <Text
          className="text-2xs font-t3-medium tabular-nums text-foreground-muted"
          numberOfLines={1}
        >
          {metricsSummary}
        </Text>
        {props.onOpenSystemMetrics ? (
          <SymbolView
            name="chevron.right"
            size={10}
            tintColorClassName="accent-foreground-tertiary"
            type="monochrome"
          />
        ) : null}
      </View>
    </Pressable>
  );
});
