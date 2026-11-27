import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import type { ServerProviderUsageWindow } from "@t3tools/contracts";
import type { UiLocale } from "~/i18n";

import { vialTranslateText } from "./i18n/vialTranslateText";

const CONTEXT_WARNING_THRESHOLD = 75;
const CONTEXT_DANGER_THRESHOLD = 90;

export type ContextLiquidLevel = "normal" | "warning" | "danger";

export type ContextTokenSliceKind = "cachedInput" | "freshInput" | "output" | "reasoning";

export interface ContextTokenSlice {
  readonly kind: ContextTokenSliceKind;
  readonly tokens: number;
  readonly shareOfUsed: number;
  readonly shareOfMax: number | null;
}

export interface ContextLiquidInput {
  readonly contextWindow: ContextWindowSnapshot | null;
  readonly fallbackInputTokens?: number | null | undefined;
  readonly fallbackCachedInputTokens?: number | null | undefined;
  readonly fallbackOutputTokens?: number | null | undefined;
  readonly fallbackCacheHitRate?: number | null | undefined;
}

export interface ContextLiquidState {
  readonly hasData: boolean;
  readonly usedTokens: number;
  readonly maxTokens: number | null;
  readonly remainingTokens: number | null;
  readonly usedPercent: number | null;
  readonly visualFillPercent: number;
  readonly level: ContextLiquidLevel;
  readonly cacheHitPercent: number | null;
  readonly autoCompactThreshold: number | null;
  readonly slices: readonly ContextTokenSlice[];
}

function finiteNonNegative(value: number | null | undefined): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Math.max(0, value);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function resolveContextLiquidLevel(usedPercent: number | null): ContextLiquidLevel {
  if (usedPercent === null) return "normal";
  if (usedPercent >= CONTEXT_DANGER_THRESHOLD) return "danger";
  if (usedPercent >= CONTEXT_WARNING_THRESHOLD) return "warning";
  return "normal";
}

export function buildContextTokenSlices(input: {
  readonly inputTokens: number | null;
  readonly cachedInputTokens: number | null;
  readonly outputTokens: number | null;
  readonly reasoningOutputTokens: number | null;
  readonly usedTokens: number;
  readonly maxTokens: number | null;
}): readonly ContextTokenSlice[] {
  const inputTotal = finiteNonNegative(input.inputTokens) ?? 0;
  const cachedRaw = finiteNonNegative(input.cachedInputTokens) ?? 0;
  const outputTotal = finiteNonNegative(input.outputTokens) ?? 0;
  const reasoningRaw = finiteNonNegative(input.reasoningOutputTokens) ?? 0;

  const cachedInput = inputTotal > 0 ? Math.min(cachedRaw, inputTotal) : cachedRaw;
  const freshInput = Math.max(0, inputTotal - cachedInput);
  const reasoning = outputTotal > 0 ? Math.min(reasoningRaw, outputTotal) : reasoningRaw;
  const output = Math.max(0, outputTotal - reasoning);

  const rawEntries: ReadonlyArray<readonly [ContextTokenSliceKind, number]> = [
    ["cachedInput", cachedInput],
    ["freshInput", freshInput],
    ["output", output],
    ["reasoning", reasoning],
  ];

  const nonZero = rawEntries.filter(([, tokens]) => tokens > 0);
  if (nonZero.length === 0) return [];

  const sumTokens = nonZero.reduce((sum, [, tokens]) => sum + tokens, 0);
  const denominator = Math.max(1, Math.max(input.usedTokens, sumTokens));
  const maxDenominator = input.maxTokens !== null && input.maxTokens > 0 ? input.maxTokens : null;

  return nonZero.map(([kind, tokens]) => ({
    kind,
    tokens,
    shareOfUsed: clamp((tokens / denominator) * 100, 0, 100),
    shareOfMax: maxDenominator !== null ? clamp((tokens / maxDenominator) * 100, 0, 100) : null,
  }));
}

export function computeContextLiquidState(input: ContextLiquidInput): ContextLiquidState {
  const snapshot = input.contextWindow;
  const inputTokens = finiteNonNegative(snapshot?.inputTokens ?? input.fallbackInputTokens);
  const cachedInputTokens = finiteNonNegative(
    snapshot?.cachedInputTokens ?? input.fallbackCachedInputTokens,
  );
  const outputTokens = finiteNonNegative(snapshot?.outputTokens ?? input.fallbackOutputTokens);
  const reasoningOutputTokens = finiteNonNegative(snapshot?.reasoningOutputTokens);

  const fallbackUsed =
    inputTokens !== null || outputTokens !== null ? (inputTokens ?? 0) + (outputTokens ?? 0) : null;
  const usedTokens = finiteNonNegative(snapshot?.usedTokens) ?? fallbackUsed ?? 0;
  const maxTokensRaw = finiteNonNegative(snapshot?.maxTokens);
  const maxTokens = maxTokensRaw !== null && maxTokensRaw > 0 ? maxTokensRaw : null;

  const hasData =
    snapshot !== null ||
    inputTokens !== null ||
    cachedInputTokens !== null ||
    outputTokens !== null;

  let usedPercent: number | null = null;
  if (maxTokens !== null) {
    usedPercent = clamp((usedTokens / maxTokens) * 100, 0, 100);
  } else if (
    snapshot?.usedPercentage !== null &&
    snapshot?.usedPercentage !== undefined &&
    Number.isFinite(snapshot.usedPercentage)
  ) {
    usedPercent = clamp(snapshot.usedPercentage, 0, 100);
  }

  const remainingTokens =
    maxTokens !== null ? Math.max(0, Math.round(maxTokens - usedTokens)) : null;

  const visualFillPercent =
    usedPercent === null
      ? usedTokens > 0
        ? 28
        : 0
      : usedPercent <= 0
        ? 0
        : Math.max(8, Math.min(100, Math.round(usedPercent)));

  let cacheHitPercent: number | null = null;
  if (inputTokens !== null && inputTokens > 0 && cachedInputTokens !== null) {
    cacheHitPercent = Math.round(clamp((cachedInputTokens / inputTokens) * 100, 0, 100));
  } else if (
    typeof input.fallbackCacheHitRate === "number" &&
    Number.isFinite(input.fallbackCacheHitRate)
  ) {
    cacheHitPercent = Math.round(clamp(input.fallbackCacheHitRate * 100, 0, 100));
  }

  const autoCompactThreshold = finiteNonNegative(snapshot?.autoCompactThreshold);

  const slices = buildContextTokenSlices({
    inputTokens,
    cachedInputTokens,
    outputTokens,
    reasoningOutputTokens,
    usedTokens,
    maxTokens,
  });

  return {
    hasData,
    usedTokens,
    maxTokens,
    remainingTokens,
    usedPercent,
    visualFillPercent,
    level: resolveContextLiquidLevel(usedPercent),
    cacheHitPercent,
    autoCompactThreshold:
      autoCompactThreshold !== null && autoCompactThreshold > 0 ? autoCompactThreshold : null,
    slices,
  };
}

export type QuotaWindowBucket = "five_hour" | "weekly" | "other";

export type QuotaDepletionStatus =
  | "exhausted"
  | "at_risk"
  | "safe"
  | "resetting"
  | "insufficient_data";

export interface QuotaWindowPredictionInput {
  readonly id?: string | undefined;
  readonly kind?: ServerProviderUsageWindow["kind"] | undefined;
  readonly label?: string | undefined;
  readonly usedPercent: number;
  readonly resetsAt?: string | null | undefined;
  readonly windowDurationMins?: number | null | undefined;
}

export interface QuotaDepletionPrediction {
  readonly bucket: QuotaWindowBucket;
  readonly status: QuotaDepletionStatus;
  readonly usedPercent: number;
  readonly remainingPercent: number;
  readonly timeUntilResetMs: number | null;
  readonly elapsedMs: number | null;
  readonly windowDurationMs: number | null;
  readonly burnRatePerHour: number | null;
  readonly depletesInMs: number | null;
  readonly depletesAtMs: number | null;
  readonly depletesBeforeReset: boolean;
  readonly projectedEndPercent: number | null;
}

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const FIVE_HOUR_MS = 5 * HOUR_MS;
const WEEK_MS = 7 * 24 * HOUR_MS;
const MONTH_MS = 30 * 24 * HOUR_MS;

export function classifyQuotaWindowBucket(window: {
  readonly id?: string | undefined;
  readonly kind?: ServerProviderUsageWindow["kind"] | undefined;
  readonly label?: string | undefined;
  readonly windowDurationMins?: number | null | undefined;
}): QuotaWindowBucket {
  const duration = finiteNonNegative(window.windowDurationMins);
  if (duration !== null && duration > 0) {
    if (duration <= 600) return "five_hour";
    if (duration >= 1440 && duration <= 14_400) return "weekly";
  }

  if (window.kind === "session") return "five_hour";
  if (window.kind === "weekly") return "weekly";

  const text = `${window.id ?? ""} ${window.label ?? ""}`.toLowerCase();
  if (/(5\s*h|5-?hour|five_?hour|primary|session)/.test(text)) {
    return "five_hour";
  }
  if (/(7\s*d|week|seven_?day|secondary)/.test(text)) {
    return "weekly";
  }
  return "other";
}

function resolveWindowDurationMs(
  window: QuotaWindowPredictionInput,
  bucket: QuotaWindowBucket,
): number | null {
  const explicitMins = finiteNonNegative(window.windowDurationMins);
  if (explicitMins !== null && explicitMins > 0) {
    return explicitMins * MINUTE_MS;
  }
  if (bucket === "five_hour") return FIVE_HOUR_MS;
  if (bucket === "weekly") return WEEK_MS;
  if (window.kind === "monthly") return MONTH_MS;
  return null;
}

export function predictQuotaDepletion(
  window: QuotaWindowPredictionInput,
  now: number,
): QuotaDepletionPrediction {
  const bucket = classifyQuotaWindowBucket(window);
  const usedPercent = Number.isFinite(window.usedPercent) ? clamp(window.usedPercent, 0, 100) : 0;
  const remainingPercent = Math.round(clamp(100 - usedPercent, 0, 100));
  const windowDurationMs = resolveWindowDurationMs(window, bucket);

  const resetsAtMs =
    typeof window.resetsAt === "string" && window.resetsAt.trim().length > 0
      ? Date.parse(window.resetsAt)
      : Number.NaN;
  const hasValidReset = Number.isFinite(resetsAtMs);
  const timeUntilResetMs = hasValidReset ? Math.max(0, resetsAtMs - now) : null;

  if (usedPercent >= 100) {
    return {
      bucket,
      status: "exhausted",
      usedPercent,
      remainingPercent: 0,
      timeUntilResetMs,
      elapsedMs:
        windowDurationMs !== null && timeUntilResetMs !== null
          ? clamp(windowDurationMs - timeUntilResetMs, 0, windowDurationMs)
          : null,
      windowDurationMs,
      burnRatePerHour: null,
      depletesInMs: 0,
      depletesAtMs: now,
      depletesBeforeReset: timeUntilResetMs === null || timeUntilResetMs > 0,
      projectedEndPercent: 100,
    };
  }

  if (hasValidReset && resetsAtMs <= now) {
    return {
      bucket,
      status: "resetting",
      usedPercent,
      remainingPercent,
      timeUntilResetMs: 0,
      elapsedMs: windowDurationMs,
      windowDurationMs,
      burnRatePerHour: null,
      depletesInMs: null,
      depletesAtMs: null,
      depletesBeforeReset: false,
      projectedEndPercent: Math.round(usedPercent),
    };
  }

  if (windowDurationMs === null || timeUntilResetMs === null) {
    return {
      bucket,
      status: "insufficient_data",
      usedPercent,
      remainingPercent,
      timeUntilResetMs,
      elapsedMs: null,
      windowDurationMs,
      burnRatePerHour: null,
      depletesInMs: null,
      depletesAtMs: null,
      depletesBeforeReset: false,
      projectedEndPercent: null,
    };
  }

  const elapsedMs = clamp(windowDurationMs - timeUntilResetMs, 0, windowDurationMs);
  if (elapsedMs < MINUTE_MS || usedPercent <= 0) {
    return {
      bucket,
      status: "insufficient_data",
      usedPercent,
      remainingPercent,
      timeUntilResetMs,
      elapsedMs,
      windowDurationMs,
      burnRatePerHour: null,
      depletesInMs: null,
      depletesAtMs: null,
      depletesBeforeReset: false,
      projectedEndPercent: null,
    };
  }

  const burnRatePerMs = usedPercent / elapsedMs;
  const burnRatePerHour = burnRatePerMs * HOUR_MS;
  const depletesInMs = Math.round((100 - usedPercent) / burnRatePerMs);
  const depletesAtMs = now + depletesInMs;
  const depletesBeforeReset = depletesInMs < timeUntilResetMs;
  const projectedEndPercent = Math.min(999, Math.round(burnRatePerMs * windowDurationMs));

  return {
    bucket,
    status: depletesBeforeReset ? "at_risk" : "safe",
    usedPercent,
    remainingPercent,
    timeUntilResetMs,
    elapsedMs,
    windowDurationMs,
    burnRatePerHour,
    depletesInMs,
    depletesAtMs,
    depletesBeforeReset,
    projectedEndPercent,
  };
}

export function selectPrimaryQuotaWindows<
  T extends {
    readonly id?: string | undefined;
    readonly kind?: ServerProviderUsageWindow["kind"] | undefined;
    readonly label?: string | undefined;
    readonly windowDurationMins?: number | null | undefined;
  },
>(windows: readonly T[]): readonly T[] {
  let fiveHour: T | null = null;
  let weekly: T | null = null;

  for (const window of windows) {
    const bucket = classifyQuotaWindowBucket(window);
    if (bucket === "five_hour" && fiveHour === null) {
      fiveHour = window;
    } else if (bucket === "weekly" && weekly === null) {
      weekly = window;
    }
  }

  const selected: T[] = [];
  if (fiveHour !== null) selected.push(fiveHour);
  if (weekly !== null) selected.push(weekly);
  if (selected.length > 0) return selected;
  return windows.slice(0, 2);
}

export function formatCompactEta(durationMs: number, locale: UiLocale): string {
  const clamped = Math.max(0, Math.round(durationMs));
  const totalMinutes = Math.max(1, Math.round(clamped / MINUTE_MS));
  const days = Math.floor(totalMinutes / (24 * 60));
  const hours = Math.floor((totalMinutes % (24 * 60)) / 60);
  const minutes = totalMinutes % 60;

  if (days > 0) {
    return hours > 0
      ? vialTranslateText("{days}d {hours}h", { days, hours }, locale)
      : vialTranslateText("{days}d", { days }, locale);
  }
  if (hours > 0) {
    return minutes > 0
      ? vialTranslateText("{hours}h {minutes}m", { hours, minutes }, locale)
      : vialTranslateText("{hours}h", { hours }, locale);
  }
  return vialTranslateText("{minutes}m", { minutes }, locale);
}
