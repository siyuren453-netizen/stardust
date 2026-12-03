import { readUiLocale } from "~/i18n";
import { quotaPanelText, type QuotaPanelTranslator } from "../../custom/i18n/quotaPanelText";
import { uiText as copy } from "~/i18n";
import type { LimitPool, LimitPoolWindow } from "@t3tools/shared/usageLimits";
import { displayLimitWindows, quotaReadingStale } from "@t3tools/shared/usageLimits";
import type { ServerProviderUsageLimits, ServerProviderUsageWindow } from "@t3tools/contracts";

export function quotaForecast(window: ServerProviderUsageWindow, now: number) {
  const resetAt = Date.parse(window.resetsAt ?? "");
  const duration = (window.windowDurationMins ?? 0) * 60_000;
  const startAt = resetAt - duration;
  const elapsed =
    duration > 0 && Number.isFinite(resetAt) && now >= startAt && now < resetAt
      ? (now - startAt) / duration
      : null;
  const used = Math.max(0, Math.min(100, window.usedPercent));
  const remaining = 100 - used;
  const projected = elapsed !== null && elapsed > 0.12 && used > 0 ? used / elapsed : null;
  const runOutAt = projected === null ? null : startAt + (duration * 100) / projected;
  return { elapsed, remaining, projected, runOutAt };
}

export function quotaForecastState(windows: readonly ServerProviderUsageWindow[], now: number) {
  const active = windows.filter((w) => !w.resetsAt || Date.parse(w.resetsAt) > now);
  const forecasts = active.map((w) => quotaForecast(w, now));
  const projected = Math.max(0, ...forecasts.map((f) => f.projected ?? 0));
  const left = Math.min(100, ...forecasts.map((f) => f.remaining));
  return projected >= 130 || left < 10 ? "early" : projected >= 95 || left < 30 ? "tight" : "ample";
}

/**
 * Selects the upcoming reset anchor for a pooled window: prefers the earliest future
 * reset that actually restores quota, falling back to any future reset.
 */
export function selectPoolAnchorReset(
  group: LimitPoolWindow,
  now: number,
  options?: { readonly ignoreStale?: boolean },
): LimitPoolWindow["resets"][number] | undefined {
  const upcoming = group.resets.filter((reset) => {
    if (!(reset.at > now)) return false;
    if (options?.ignoreStale && quotaReadingStale(reset.member.account.limits, now)) return false;
    return true;
  });
  return upcoming.find((reset) => reset.restoresPercent > 0) ?? upcoming[0];
}

/**
 * Produces one forecast window representing an aggregated pool window.
 * Single-account pools keep their exact member window; multi-account pools use
 * the pooled usage anchored to the earliest upcoming refill/reset so one low
 * account does not mark a healthy multi-account pool as running out early.
 */
export function pooledForecastWindow(
  group: LimitPoolWindow,
  now: number,
): ServerProviderUsageWindow | null {
  if (group.members.length === 0) return null;
  if (group.members.length === 1) {
    const only = group.members[0]!;
    if (quotaReadingStale(only.account.limits, now)) return null;
    return only.window;
  }
  const hasFreshMember = group.members.some(
    (member) => !quotaReadingStale(member.account.limits, now),
  );
  if (!hasFreshMember) return null;
  const anchor = selectPoolAnchorReset(group, now, { ignoreStale: true });
  return {
    id: group.id,
    kind: group.kind,
    label: group.label,
    usedPercent: group.usedPercent,
    ...(anchor?.member.window.resetsAt !== undefined
      ? { resetsAt: anchor.member.window.resetsAt }
      : {}),
    ...(anchor?.member.window.windowDurationMins !== undefined
      ? { windowDurationMins: anchor.member.window.windowDurationMins }
      : {}),
  };
}

export function pooledQuotaForecastState(
  windows: readonly LimitPoolWindow[],
  now: number,
): ReturnType<typeof quotaForecastState> {
  const aggregated = windows.flatMap((group) => {
    const forecastWindow = pooledForecastWindow(group, now);
    return forecastWindow ? [forecastWindow] : [];
  });
  return quotaForecastState(aggregated, now);
}

export function quotaWindowLabel(label: string, chinese: boolean): string {
  if (!chinese) return label;
  return label
    .replace(/Claude\s*&\s*GPT\s*\(shared\)/gi, copy("Claude/GPT shared", undefined, "zh-CN"))
    .replace(/Claude\s*\/\s*GPT\s*shared/gi, copy("Claude/GPT shared", undefined, "zh-CN"))
    .replace(/\bWeekly\b/gi, copy("Weekly", undefined, "zh-CN"))
    .replace(/\bMonthly\b/gi, copy("Monthly", undefined, "zh-CN"))
    .replace(/\bDaily\b/gi, copy("Today", undefined, "zh-CN"))
    .replace(/\b(\d+)[ -]hours?\b/gi, copy("$1 hours", undefined, "zh-CN"))
    .replace(/\b(\d+)[ -]days?\b/gi, (_, count: string) =>
      quotaPanelText("{count} days", { count }, "zh-CN"),
    )
    .replace(/\bSession\b/gi, copy("Current window", undefined, "zh-CN"));
}

export { quotaReadingStale } from "@t3tools/shared/usageLimits";
export function quotaReadingLabel(limits: ServerProviderUsageLimits | undefined) {
  const checked = Date.parse(limits?.checkedAt ?? "");
  const stamp = Number.isFinite(checked)
    ? new Date(checked).toLocaleTimeString(readUiLocale(), {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      })
    : copy("Unknown time");
  return copy("Last reading {time} · Forecast unavailable", { time: stamp });
}

export function quotaPlanLabel(plan: string) {
  if (readUiLocale() !== "zh-CN") return plan;
  return plan
    .replace(/Subscription/gi, copy("Subscription"))
    .replace(/Grok account/gi, copy("Grok account"))
    .replace(/Google account/gi, copy("Google account."))
    .replace(/ChatGPT Pro (\d+) Subscription/gi, copy("ChatGPT Pro $1 Subscription"));
}

/** Antigravity only exposes Gemini to T3. Keep the shared third-party bucket informational. */
export function t3LimitWindows(pool: LimitPool) {
  return displayLimitWindows(pool).filter(
    (w) => pool.driver !== "antigravity" || w.id.startsWith("gemini-"),
  );
}

export function leastRemainingWindow<
  T extends { readonly kind: ServerProviderUsageWindow["kind"] },
>(windows: readonly T[], remaining: (window: T) => number | null): T | undefined {
  let best: T | undefined;
  let lowest = Infinity;
  for (const window of windows) {
    const left = remaining(window);
    if (left === null || !Number.isFinite(left)) continue;
    if (
      left < lowest ||
      (left === lowest && window.kind === "session" && best?.kind !== "session")
    ) {
      best = window;
      lowest = left;
    }
  }
  return best;
}

export function summaryQuotaWindowLabel(
  window: Pick<ServerProviderUsageWindow, "kind" | "label" | "windowDurationMins">,
  text: QuotaPanelTranslator = quotaPanelText,
): string {
  if (window.kind === "weekly") return text("Weekly");
  if (window.kind === "monthly") return text("Monthly");
  if (window.kind === "session") {
    const hours = (window.windowDurationMins ?? 300) / 60;
    return hours === 5 ? text("5 hours") : text("{count} hours", { count: hours });
  }
  return quotaWindowLabel(window.label, text("Weekly") !== "Weekly");
}
