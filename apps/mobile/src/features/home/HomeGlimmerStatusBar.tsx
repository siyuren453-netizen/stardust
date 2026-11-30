import type { EnvironmentId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { memo, useEffect, useMemo, useState } from "react";
import { Animated, Easing, Pressable, useAnimatedValue, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import {
  createMobileSystemMetricsPoller,
  parseMobileSystemMetricsPayload,
  resolveMobileSystemMetricsConnection,
  type SystemMetricsPayload,
  type SystemMetricsSnapshot,
} from "../../custom/systemMetrics";
import { useAppActive, useReduceMotionEnabled } from "../../lib/appState";
import { cn } from "../../lib/cn";
import { getGlimmerDepthTokens } from "../../lib/glimmerDepthSurface";
import { useEnvironments } from "../../state/environments";
import { usePreparedConnection } from "../../state/session";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";

export const HOME_GLIMMER_STATUS_POLL_INTERVAL_MS = 10_000;

export function shouldPollHomeGlimmerStatusBar(input: {
  readonly visible: boolean;
  readonly appActive: boolean;
  readonly hasConnection: boolean;
  readonly sidebar?: boolean | undefined;
}): boolean {
  return input.visible && input.appActive && input.hasConnection && input.sidebar !== true;
}

export function formatHomeGlimmerMetricsSummary(snapshot: SystemMetricsSnapshot): string {
  const cpuPercent = Math.round(Math.max(0, Math.min(100, snapshot.cpu.usagePercent)));
  if (snapshot.gpu !== null && snapshot.gpu.temperatureC !== null) {
    const gpuTemp = Math.round(snapshot.gpu.temperatureC);
    return `CPU ${cpuPercent}% · GPU ${gpuTemp}°C`;
  }
  const memoryPercent = Math.round(Math.max(0, Math.min(100, snapshot.memory.usagePercent)));
  return `CPU ${cpuPercent}% · 内存 ${memoryPercent}%`;
}

export function parseHomeGlimmerMetricsSummary(raw: unknown): string | null {
  const parsed = parseMobileSystemMetricsPayload(raw);
  return parsed ? formatHomeGlimmerMetricsSummary(parsed.snapshot) : null;
}

const StatusPulseDot = memo(function StatusPulseDot(props: {
  readonly color: string;
  readonly active: boolean;
  readonly reducedMotion: boolean;
}) {
  const pulse = useAnimatedValue(0, { useNativeDriver: true });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives native-driver Animated.loop only while Home is visible and foregrounded
  useEffect(() => {
    pulse.setValue(0);
    if (!props.active || props.reducedMotion) return;
    const loop = Animated.loop(
      Animated.timing(pulse, {
        toValue: 1,
        duration: 1500,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => {
      loop.stop();
      pulse.setValue(0);
    };
  }, [props.active, props.reducedMotion, pulse]);

  const ringScale = pulse.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 2.1],
  });
  const ringOpacity = pulse.interpolate({
    inputRange: [0, 1],
    outputRange: [0.58, 0],
  });

  return (
    <View
      pointerEvents="none"
      style={{
        width: 14,
        height: 14,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {props.active && !props.reducedMotion ? (
        <Animated.View
          style={{
            position: "absolute",
            width: 8,
            height: 8,
            borderRadius: 999,
            backgroundColor: props.color,
            opacity: ringOpacity,
            transform: [{ scale: ringScale }],
          }}
        />
      ) : (
        <View
          style={{
            position: "absolute",
            width: 12,
            height: 12,
            borderRadius: 999,
            backgroundColor: props.color,
            opacity: 0.24,
          }}
        />
      )}
      <View
        style={{
          width: 7,
          height: 7,
          borderRadius: 999,
          backgroundColor: props.color,
        }}
      />
    </View>
  );
});

export interface HomeGlimmerStatusBarProps {
  readonly visible: boolean;
  readonly selectedEnvironmentId: EnvironmentId | null;
  readonly workingCount: number;
  readonly sidebar?: boolean;
  readonly embeddedInRow?: boolean;
  readonly onOpenSystemMetrics?: (() => void) | undefined;
}

export const HomeGlimmerStatusBar = memo(function HomeGlimmerStatusBar(
  props: HomeGlimmerStatusBarProps,
) {
  const gt = useGT();
  const { themeId, themeAppearance } = useAppearancePreferences();
  const isRainyWindow = props.sidebar !== true && themeId === "rainy-window";
  const tokens = getGlimmerDepthTokens(themeAppearance);
  const appActive = useAppActive();
  const reducedMotion = useReduceMotionEnabled();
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

  if (activeEnvironment === null || props.sidebar === true) {
    return null;
  }

  const currentSnapshot =
    metricsState !== null && metricsState.connectionKey === connectionKey
      ? metricsState.payload.snapshot
      : null;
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

  const surfaceStyle = hasWorking
    ? {
        backgroundColor: tokens.pulseBarBg,
        borderWidth: 1,
        borderColor: tokens.groupCardSubtleBorder,
        borderTopColor: tokens.pulseBarBorder,
      }
    : isRainyWindow
      ? {
          backgroundColor: tokens.groupCardBg,
          borderWidth: 1,
          borderColor: tokens.groupCardSubtleBorder,
          borderTopColor: tokens.groupCardTopHighlight,
        }
      : {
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
        "flex-row items-center justify-between gap-2.5 rounded-[14px] px-3.5 py-2",
        props.embeddedInRow ? "min-w-0 flex-1" : "mx-4 mt-1 mb-2.5",
        !hasWorking && !isRainyWindow && "bg-card",
      )}
      style={({ pressed }) => ({
        ...surfaceStyle,
        opacity: pressed ? 0.78 : 1,
      })}
    >
      <View className="min-w-0 flex-1 flex-row items-center gap-2">
        {hasWorking ? (
          <StatusPulseDot
            color={tokens.statusLiveColor}
            active={props.visible && appActive}
            reducedMotion={reducedMotion}
          />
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
