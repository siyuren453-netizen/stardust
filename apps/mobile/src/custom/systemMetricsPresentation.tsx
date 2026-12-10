import type { EnvironmentId } from "@t3tools/contracts";
import type { CustomServerConnection } from "./customHttp";
import { getGlimmerDepthTokens } from "../lib/glimmerDepthSurface";
import type { MobileThemeAppearance } from "../lib/mobileTheme";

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

export function resolveChartColors(
  appearance: MobileThemeAppearance,
  _isRainyWindow?: boolean,
): ChartColors {
  const tokens = getGlimmerDepthTokens(appearance);
  if (appearance === "dark") {
    return {
      grid: "rgba(241, 245, 250, 0.08)",
      mem: "#F1F5FA",
      memFill: "rgba(241, 245, 250, 0.07)",
      cpu: "#5DC4CF",
      cpuFill: "rgba(93, 196, 207, 0.12)",
      gpu: "#D99F76",
      gpuFill: "rgba(217, 159, 118, 0.12)",
      netRx: "#5DC4CF",
      netRxFill: "rgba(93, 196, 207, 0.12)",
      netTx: "#F1F5FA",
      netTxFill: "rgba(241, 245, 250, 0.07)",
      warn: tokens.warn,
      crit: tokens.paceOver,
      trackBg: tokens.trackBg,
    };
  }
  return {
    grid: "rgba(18, 24, 34, 0.08)",
    mem: "#121822",
    memFill: "rgba(18, 24, 34, 0.06)",
    cpu: "#1D6E78",
    cpuFill: "rgba(29, 110, 120, 0.12)",
    gpu: "#9A5B34",
    gpuFill: "rgba(154, 91, 52, 0.12)",
    netRx: "#1D6E78",
    netRxFill: "rgba(29, 110, 120, 0.12)",
    netTx: "#121822",
    netTxFill: "rgba(18, 24, 34, 0.06)",
    warn: tokens.warn,
    crit: tokens.paceOver,
    trackBg: tokens.trackBg,
  };
}

export interface SystemMetricsEnvironmentOption {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly connected: boolean;
}

export interface SystemMetricsScreenProps {
  readonly connection: CustomServerConnection | null;
  readonly environmentLabel?: string | null | undefined;
  readonly environments?: ReadonlyArray<SystemMetricsEnvironmentOption> | undefined;
  readonly selectedEnvironmentId?: EnvironmentId | null | undefined;
  readonly onSelectEnvironment?: ((environmentId: EnvironmentId) => void) | undefined;
  readonly appearance: MobileThemeAppearance;
  readonly isRainyWindow?: boolean | undefined;
  readonly onBack?: (() => void) | undefined;
}
