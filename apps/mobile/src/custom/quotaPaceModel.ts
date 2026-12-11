import { msg } from "gt-react-native";

import { m } from "../i18n/messages";
import type { ThreadQuotaOverview, ThreadQuotaProviderCard } from "./threadQuota";

export type CanonicalQuotaProviderKey = "claudeAgent" | "codex" | "antigravity";

export interface QuotaPaceItem {
  readonly key: CanonicalQuotaProviderKey;
  readonly driver: CanonicalQuotaProviderKey;
  readonly productName: "Claude" | "Codex" | "Gemini";
  readonly remainingPercent: number | null;
  readonly usedPercent: number | null;
  readonly pacePercent: number | null;
  readonly overPace: boolean;
  readonly resetsInMs: number | null;
  readonly card: ThreadQuotaProviderCard | null;
}

export interface QuotaPaceSummary {
  readonly items: readonly QuotaPaceItem[];
  readonly referencePacePercent: number | null;
  readonly soonestResetMs: number | null;
  readonly hasAnyLiveData: boolean;
}

const CANONICAL_PROVIDERS: ReadonlyArray<{
  readonly driver: CanonicalQuotaProviderKey;
  readonly productName: "Claude" | "Codex" | "Gemini";
}> = [
  { driver: "claudeAgent", productName: "Claude" },
  { driver: "codex", productName: "Codex" },
  { driver: "antigravity", productName: "Gemini" },
];

const FIVE_HOURS_MS = 5 * 60 * 60 * 1000;
const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Estimates elapsed percentage of a rate-limit window from its remaining reset duration.
 * Session windows default to 5h; longer windows infer 24h or 7d so pace markers stay sensible.
 */
export function inferWindowPacePercent(
  resetsInMs: number | null,
  windowKey?: string | null,
): number | null {
  if (resetsInMs === null || !Number.isFinite(resetsInMs) || resetsInMs < 0) return null;
  const key = (windowKey ?? "").toLowerCase();
  let durationMs = FIVE_HOURS_MS;
  if (
    key.includes("weekly") ||
    key.includes("seven") ||
    key.includes("7d") ||
    resetsInMs > TWENTY_FOUR_HOURS_MS
  ) {
    durationMs = SEVEN_DAYS_MS;
  } else if (key.includes("daily") || key.includes("24h") || resetsInMs > FIVE_HOURS_MS) {
    durationMs = TWENTY_FOUR_HOURS_MS;
  }
  const elapsed = Math.max(0, Math.min(1, 1 - resetsInMs / durationMs));
  return Math.round(elapsed * 100);
}

export function buildQuotaPaceSummary(overview: ThreadQuotaOverview): QuotaPaceSummary {
  const cardByDriver = new Map<string, ThreadQuotaProviderCard>();
  for (const card of overview.cards) {
    if (!card.driver) continue;
    const existing = cardByDriver.get(card.driver);
    if (!existing || (existing.headlinePercent === null && card.headlinePercent !== null)) {
      cardByDriver.set(card.driver, card);
    }
  }

  let referencePacePercent: number | null = null;
  let soonestResetMs: number | null = null;
  let hasAnyLiveData = false;

  const items: QuotaPaceItem[] = CANONICAL_PROVIDERS.map(({ driver, productName }) => {
    const card = cardByDriver.get(driver) ?? null;
    const primaryWindow = card?.primaryWindows[0] ?? null;
    const rawRemaining = card?.headlinePercent ?? null;
    const remainingPercent =
      rawRemaining !== null && Number.isFinite(rawRemaining) ? rawRemaining : null;
    const usedPercent =
      remainingPercent === null
        ? null
        : Math.max(0, Math.min(100, Math.round(100 - remainingPercent)));
    const resetsInMs = primaryWindow?.resetsInMs ?? card?.soonestResetMs ?? null;
    const pacePercent = inferWindowPacePercent(resetsInMs, primaryWindow?.key);

    if (usedPercent !== null) hasAnyLiveData = true;
    if (pacePercent !== null && referencePacePercent === null) {
      referencePacePercent = pacePercent;
    }
    if (resetsInMs !== null && (soonestResetMs === null || resetsInMs < soonestResetMs)) {
      soonestResetMs = resetsInMs;
    }

    const overPace =
      usedPercent !== null &&
      ((pacePercent !== null && usedPercent > pacePercent) || usedPercent >= 85);

    return {
      key: driver,
      driver,
      productName,
      remainingPercent,
      usedPercent,
      pacePercent,
      overPace,
      resetsInMs,
      card,
    };
  });

  // Backfill shared pace marker across providers that report usage without an individual reset timestamp.
  const normalizedItems = items.map((item) => {
    const pace = item.pacePercent ?? referencePacePercent;
    const overPace =
      item.usedPercent !== null &&
      ((pace !== null && item.usedPercent > pace) || item.usedPercent >= 85);
    return {
      ...item,
      pacePercent: pace,
      overPace,
    };
  });

  return {
    items: normalizedItems,
    referencePacePercent,
    soonestResetMs,
    hasAnyLiveData,
  };
}

/** Formats durations in natural Chinese or compact English per locale (e.g. "1 分 14 秒", "52 秒"). */
export function formatNaturalDuration(durationMs: number, zh: boolean): string {
  const totalSeconds = Math.max(0, Math.round(durationMs / 1000));
  if (totalSeconds < 60) {
    return zh ? `${totalSeconds} 秒` : `${totalSeconds}s`;
  }
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes < 60) {
    if (seconds === 0) return zh ? `${minutes} 分钟` : `${minutes}m`;
    return zh ? `${minutes} 分 ${seconds} 秒` : `${minutes}m ${seconds}s`;
  }
  const hours = Math.floor(minutes / 60);
  const remMinutes = minutes % 60;
  if (remMinutes === 0) return zh ? `${hours} 小时` : `${hours}h`;
  return zh ? `${hours} 小时 ${remMinutes} 分钟` : `${hours}h ${remMinutes}m`;
}

/** Formats reset countdown matching 手机-04 & 手机-额度详情 (e.g. "约 2 小时后重置"). */
export function formatQuotaResetPhrase(resetsInMs: number | null, zh: boolean): string {
  if (resetsInMs === null || !Number.isFinite(resetsInMs)) {
    return "";
  }
  if (resetsInMs <= 0) {
    return zh ? "即将重置" : m(msg("Resets soon"));
  }
  const totalMinutes = Math.max(1, Math.round(resetsInMs / 60_000));
  if (totalMinutes < 60) {
    return zh
      ? `约 ${totalMinutes} 分钟后重置`
      : m(msg("Resets in ~{minutes}m", { minutes: String(totalMinutes) }));
  }
  const hours = Math.round(totalMinutes / 60);
  if (hours < 24) {
    return zh ? `约 ${hours} 小时后重置` : m(msg("Resets in ~{hours}h", { hours: String(hours) }));
  }
  const days = Math.round(hours / 24);
  return zh ? `约 ${days} 天后重置` : m(msg("Resets in ~{days}d", { days: String(days) }));
}

/** Formats relative past timestamps matching 手机-04/07/08 (e.g. "刚刚", "18 分钟前", "昨天"). */
export function formatNaturalRelativeTime(timestampMs: number, nowMs: number, zh: boolean): string {
  if (!Number.isFinite(timestampMs)) return zh ? "刚刚" : m(msg("Just now"));
  const diffMs = Math.max(0, nowMs - timestampMs);
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 1) return zh ? "刚刚" : m(msg("Just now"));
  if (minutes < 60) return zh ? `${minutes} 分钟前` : `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return zh ? `${hours} 小时前` : `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return zh ? "昨天" : m(msg("Yesterday"));
  return zh ? `${days} 天前` : `${days}d ago`;
}
