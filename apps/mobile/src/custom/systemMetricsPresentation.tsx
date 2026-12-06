import Svg, { Path } from "react-native-svg";

import { getGlimmerDepthTokens } from "../lib/glimmerDepthSurface";
import type { MobileThemeAppearance } from "../lib/mobileTheme";
import type { TemperatureSeverity } from "./systemMetrics";

export interface ChartColors {
  readonly grid: string;
  readonly cpu: string;
  readonly cpuFill: string;
  readonly mem: string;
  readonly memFill: string;
  readonly gpu: string;
  readonly gpuFill: string;
  readonly netRx: string;
  readonly netRxFill: string;
  readonly netTx: string;
  readonly netTxFill: string;
  readonly warn: string;
  readonly crit: string;
  readonly trackBg: string;
}

export function resolveTemperatureColor(
  severity: TemperatureSeverity,
  colors: ChartColors,
): string {
  if (severity === "critical") return colors.crit;
  if (severity === "warning") return colors.warn;
  return colors.netRx;
}

export function ThermometerSvgIcon({
  color,
  size = 14,
}: {
  readonly color: string;
  readonly size?: number;
}) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M14 4v10.54a4 4 0 1 1-4 0V4a2 2 0 0 1 4 0Z"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

export function resolveChartColors(
  appearance: MobileThemeAppearance,
  isRainyWindow: boolean,
): ChartColors {
  if (isRainyWindow) {
    const tokens = getGlimmerDepthTokens(appearance);
    return {
      grid: tokens.line,
      cpu: tokens.accent,
      cpuFill: tokens.statusAccentBg,
      mem: tokens.avatarPalette.violet,
      memFill: tokens.isDark ? "rgba(169, 156, 245, 0.16)" : "rgba(134, 118, 226, 0.12)",
      gpu: tokens.warn,
      gpuFill: tokens.statusWarnBg,
      netRx: tokens.ok,
      netRxFill: tokens.statusLiveBg,
      netTx: tokens.accent,
      netTxFill: tokens.statusAccentBg,
      warn: tokens.warn,
      crit: tokens.bad,
      trackBg: tokens.line,
    };
  }
  if (appearance === "dark") {
    return {
      grid: "rgba(148, 163, 184, 0.22)",
      cpu: "#60A5FA",
      cpuFill: "rgba(96, 165, 250, 0.18)",
      mem: "#A78BFA",
      memFill: "rgba(167, 139, 250, 0.14)",
      gpu: "#FBBF24",
      gpuFill: "rgba(251, 191, 36, 0.14)",
      netRx: "#34D399",
      netRxFill: "rgba(52, 211, 153, 0.18)",
      netTx: "#38BDF8",
      netTxFill: "rgba(56, 189, 248, 0.14)",
      warn: "#F59E0B",
      crit: "#F87171",
      trackBg: "rgba(148, 163, 184, 0.18)",
    };
  }
  return {
    grid: "rgba(100, 116, 139, 0.2)",
    cpu: "#2563EB",
    cpuFill: "rgba(37, 99, 235, 0.15)",
    mem: "#7C3AED",
    memFill: "rgba(124, 58, 237, 0.12)",
    gpu: "#D97706",
    gpuFill: "rgba(217, 119, 6, 0.12)",
    netRx: "#059669",
    netRxFill: "rgba(5, 150, 105, 0.15)",
    netTx: "#0284C7",
    netTxFill: "rgba(2, 132, 199, 0.12)",
    warn: "#D97706",
    crit: "#DC2626",
    trackBg: "rgba(100, 116, 139, 0.16)",
  };
}
