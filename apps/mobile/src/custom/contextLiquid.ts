import {
  deriveLatestContextWindowSnapshot,
  latestProviderTurnTokenUsage,
  type ContextWindowSnapshot,
} from "@t3tools/client-runtime/state/context-window";
import type { ThreadStructure } from "@t3tools/client-runtime/state/models";

import {
  DEFAULT_MOBILE_THEME_ID,
  getMobileThemeVariables,
  themeColorWithAlpha,
  type MobileThemeAppearance,
  type MobileThemeVariables,
} from "../lib/mobileTheme";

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

function resolveContextLiquidPalette(
  level: MobileContextLiquidLevel,
  appearance: MobileThemeAppearance,
  themeVariables?: Partial<MobileThemeVariables>,
): MobileContextLiquidPalette {
  const vars = {
    ...getMobileThemeVariables(DEFAULT_MOBILE_THEME_ID, appearance),
    ...themeVariables,
  };
  switch (level) {
    case "warning": {
      const accent = vars["--color-warning-foreground"];
      return {
        accent,
        text: accent,
        background: vars["--color-warning"],
        border: vars["--color-warning-border"],
        track: themeColorWithAlpha(accent, appearance === "dark" ? 0.22 : 0.18),
      };
    }
    case "danger": {
      const accent = vars["--color-danger-foreground"];
      return {
        accent,
        text: accent,
        background: vars["--color-danger"],
        border: vars["--color-danger-border"],
        track: themeColorWithAlpha(accent, appearance === "dark" ? 0.22 : 0.18),
      };
    }
    default: {
      const accent = vars["--color-primary"];
      return {
        accent,
        text: vars["--color-primary-text"],
        background:
          appearance === "dark" ? vars["--color-card"] : vars["--color-inline-skill-background"],
        border:
          appearance === "dark"
            ? vars["--color-border-subtle"]
            : vars["--color-inline-skill-border"],
        track: vars["--color-subtle-strong"],
      };
    }
  }
}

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
  themeVariables?: Partial<MobileThemeVariables>,
): MobileContextLiquidPalette {
  return resolveContextLiquidPalette(level, appearance, themeVariables);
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

export function shouldHighlightCompactAction(
  state: Pick<MobileContextLiquidState, "hasData" | "level">,
): boolean {
  return state.hasData && (state.level === "warning" || state.level === "danger");
}
