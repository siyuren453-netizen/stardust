import type { EnvironmentId } from "@t3tools/contracts";
import type { CustomServerConnection } from "./customHttp";
import type { GlimmerDepthTokens } from "../lib/glimmerDepthSurface";
import { themeColorWithAlpha, type MobileThemeAppearance } from "../lib/mobileTheme";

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

export function resolveChartColors(tokens: GlimmerDepthTokens): ChartColors {
  const primary = tokens.quotaFill;
  const secondary = tokens.avatarPalette.coral;
  const neutral = tokens.t1;
  return {
    grid: tokens.hairline,
    mem: neutral,
    memFill: themeColorWithAlpha(neutral, 0.06),
    cpu: primary,
    cpuFill: themeColorWithAlpha(primary, 0.12),
    gpu: secondary,
    gpuFill: themeColorWithAlpha(secondary, 0.12),
    netRx: primary,
    netRxFill: themeColorWithAlpha(primary, 0.12),
    netTx: neutral,
    netTxFill: themeColorWithAlpha(neutral, 0.06),
    warn: tokens.warn,
    crit: tokens.bad,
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
