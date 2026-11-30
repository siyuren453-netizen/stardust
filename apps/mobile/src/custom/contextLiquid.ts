import {
  deriveLatestContextWindowSnapshot,
  latestProviderTurnTokenUsage,
  type ContextWindowSnapshot,
} from "@t3tools/client-runtime/state/context-window";
import type { ThreadStructure } from "@t3tools/client-runtime/state/models";

import type { MobileThemeAppearance } from "../lib/mobileTheme";

export const MOBILE_CONTEXT_WARNING_THRESHOLD = 60;
export const MOBILE_CONTEXT_DANGER_THRESHOLD = 80;

export type MobileContextLiquidLevel = "normal" | "warning" | "danger";

export interface MobileContextLiquidPalette {
  readonly accent: string;
  readonly text: string;
  readonly background: string;
  readonly border: string;
  readonly track: string;
}

export interface MobileContextLiquidState {
  readonly hasData: boolean;
  readonly usedTokens: number;
  readonly maxTokens: number | null;
  readonly remainingTokens: number | null;
  readonly usedPercent: number | null;
  readonly displayPercent: number | null;
  readonly visualFillPercent: number;
  readonly level: MobileContextLiquidLevel;
  readonly cacheHitPercent: number | null;
  readonly autoCompactThreshold: number | null;
  readonly compactLabel: string;
}

const CONTEXT_PALETTE: Readonly<
  Record<
    MobileThemeAppearance,
    Readonly<Record<MobileContextLiquidLevel, MobileContextLiquidPalette>>
  >
> = {
  light: {
    normal: {
      accent: "#0D9488",
      text: "#0F766E",
      background: "rgba(13, 148, 136, 0.11)",
      border: "rgba(13, 148, 136, 0.24)",
      track: "rgba(13, 148, 136, 0.18)",
    },
    warning: {
      accent: "#D97706",
      text: "#B45309",
      background: "rgba(217, 119, 6, 0.12)",
      border: "rgba(217, 119, 6, 0.28)",
      track: "rgba(217, 119, 6, 0.18)",
    },
    danger: {
      accent: "#E11D48",
      text: "#BE123C",
      background: "rgba(225, 29, 72, 0.12)",
      border: "rgba(225, 29, 72, 0.28)",
      track: "rgba(225, 29, 72, 0.18)",
    },
  },
  dark: {
    normal: {
      accent: "#74C2FA",
      text: "#D6EAFC",
      background: "rgba(17, 32, 54, 0.85)",
      border: "rgba(155, 205, 250, 0.18)",
      track: "rgba(148, 198, 250, 0.2)",
    },
    warning: {
      accent: "#F2BC6E",
      text: "#F6D29B",
      background: "rgba(242, 188, 110, 0.14)",
      border: "rgba(242, 188, 110, 0.28)",
      track: "rgba(242, 188, 110, 0.2)",
    },
    danger: {
      accent: "#FB7185",
      text: "#FDA4AF",
      background: "rgba(251, 113, 133, 0.15)",
      border: "rgba(251, 113, 133, 0.3)",
      track: "rgba(251, 113, 133, 0.22)",
    },
  },
};

function finiteNonNegative(value: number | null | undefined): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Math.max(0, value);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function formatCompactTokenCount(tokens: number): string {
  const safe = Math.max(0, Math.round(tokens));
  if (safe >= 1_000_000) {
    return `${(safe / 1_000_000).toFixed(safe >= 10_000_000 ? 0 : 1)}M`;
  }
  if (safe >= 1_000) {
    return `${(safe / 1_000).toFixed(safe >= 100_000 ? 0 : 1)}K`;
  }
  return String(safe);
}

export function resolveMobileContextLevel(usedPercent: number | null): MobileContextLiquidLevel {
  if (usedPercent === null || !Number.isFinite(usedPercent)) return "normal";
  if (usedPercent >= MOBILE_CONTEXT_DANGER_THRESHOLD) return "danger";
  if (usedPercent >= MOBILE_CONTEXT_WARNING_THRESHOLD) return "warning";
  return "normal";
}

export function getMobileContextPalette(
  level: MobileContextLiquidLevel,
  appearance: MobileThemeAppearance,
): MobileContextLiquidPalette {
  return CONTEXT_PALETTE[appearance][level];
}

export function computeMobileContextLiquidState(
  snapshot: ContextWindowSnapshot | null,
): MobileContextLiquidState {
  if (snapshot === null) {
    return {
      hasData: false,
      usedTokens: 0,
      maxTokens: null,
      remainingTokens: null,
      usedPercent: null,
      displayPercent: null,
      visualFillPercent: 0,
      level: "normal",
      cacheHitPercent: null,
      autoCompactThreshold: null,
      compactLabel: "",
    };
  }

  const inputTokens = finiteNonNegative(snapshot.inputTokens);
  const cachedInputTokens = finiteNonNegative(snapshot.cachedInputTokens);
  const outputTokens = finiteNonNegative(snapshot.outputTokens);
  const fallbackUsed =
    inputTokens !== null || outputTokens !== null ? (inputTokens ?? 0) + (outputTokens ?? 0) : 0;
  const usedTokens = finiteNonNegative(snapshot.usedTokens) ?? fallbackUsed;
  const maxTokensRaw = finiteNonNegative(snapshot.maxTokens);
  const maxTokens = maxTokensRaw !== null && maxTokensRaw > 0 ? maxTokensRaw : null;

  let usedPercent: number | null = null;
  if (maxTokens !== null) {
    usedPercent = clamp((usedTokens / maxTokens) * 100, 0, 100);
  } else if (
    snapshot.usedPercentage !== null &&
    snapshot.usedPercentage !== undefined &&
    Number.isFinite(snapshot.usedPercentage)
  ) {
    usedPercent = clamp(snapshot.usedPercentage, 0, 100);
  }

  const hasData = usedPercent !== null || usedTokens > 0;
  const displayPercent = usedPercent !== null ? Math.round(usedPercent) : null;
  const remainingTokens =
    maxTokens !== null ? Math.max(0, Math.round(maxTokens - usedTokens)) : null;
  const visualFillPercent =
    usedPercent === null
      ? usedTokens > 0
        ? 24
        : 0
      : usedPercent <= 0
        ? 0
        : Math.max(8, Math.min(100, Math.round(usedPercent)));

  const cacheHitPercent =
    inputTokens !== null && inputTokens > 0 && cachedInputTokens !== null
      ? Math.round(clamp((cachedInputTokens / inputTokens) * 100, 0, 100))
      : null;

  const autoCompactRaw = finiteNonNegative(snapshot.autoCompactThreshold);
  const autoCompactThreshold =
    autoCompactRaw !== null && autoCompactRaw > 0 ? autoCompactRaw : null;

  const compactLabel =
    displayPercent !== null
      ? `${displayPercent}%`
      : usedTokens > 0
        ? formatCompactTokenCount(usedTokens)
        : "";

  return {
    hasData,
    usedTokens,
    maxTokens,
    remainingTokens,
    usedPercent,
    displayPercent,
    visualFillPercent,
    level: resolveMobileContextLevel(usedPercent),
    cacheHitPercent,
    autoCompactThreshold,
    compactLabel,
  };
}

export function deriveMobileContextWindowSnapshot(
  projection: ThreadStructure | null | undefined,
): ContextWindowSnapshot | null {
  if (!projection) return null;
  const activeProviderThreadId = projection.thread.activeProviderThreadId ?? null;
  const activeProviderThread =
    activeProviderThreadId !== null
      ? (projection.providerThreads.find((thread) => thread.id === activeProviderThreadId) ?? null)
      : null;
  const liveUsage = latestProviderTurnTokenUsage(
    projection.providerTurns,
    projection,
    activeProviderThread,
  );
  return deriveLatestContextWindowSnapshot(
    projection.visibleTurnItems,
    liveUsage,
    activeProviderThread,
  );
}

export function deriveMobileContextLiquidState(
  projection: ThreadStructure | null | undefined,
): MobileContextLiquidState {
  return computeMobileContextLiquidState(deriveMobileContextWindowSnapshot(projection));
}
