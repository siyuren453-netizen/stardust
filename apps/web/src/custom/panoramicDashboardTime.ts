import type { UiLocale } from "~/i18n";

import { overviewText } from "./i18n/overviewText";
import type { PanoramicTimeRange } from "./panoramicDashboardTypes";

const DAY_MS = 86_400_000;

export function parseTimestampMs(raw: string | null | undefined): number {
  if (!raw) return 0;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function formatCanvasTimestamp(
  isoTimestamp: string | null | undefined,
  nowMs: number,
): string {
  const targetMs = parseTimestampMs(isoTimestamp);
  if (targetMs <= 0) return "";
  const target = new Date(targetMs);
  const now = new Date(nowMs);
  const hours = String(target.getHours()).padStart(2, "0");
  const minutes = String(target.getMinutes()).padStart(2, "0");
  const sameDay =
    target.getFullYear() === now.getFullYear() &&
    target.getMonth() === now.getMonth() &&
    target.getDate() === now.getDate();
  if (sameDay) {
    return `${hours}:${minutes}`;
  }
  const month = String(target.getMonth() + 1).padStart(2, "0");
  const day = String(target.getDate()).padStart(2, "0");
  return `${month}-${day} ${hours}:${minutes}`;
}

export function isWithinTimeRange(
  timestampMs: number,
  timeRange: PanoramicTimeRange,
  nowMs: number,
): boolean {
  if (timeRange === "all") return true;
  if (timestampMs <= 0) return false;
  if (timeRange === "today") {
    const startOfDay = new Date(nowMs);
    startOfDay.setHours(0, 0, 0, 0);
    return timestampMs >= startOfDay.getTime();
  }
  const windowDays = timeRange === "7d" ? 7 : 30;
  return timestampMs >= nowMs - windowDays * DAY_MS;
}

export function formatCompactRelativeTime(
  isoTimestamp: string | null | undefined,
  nowMs: number,
  locale: UiLocale,
): string {
  const targetMs = parseTimestampMs(isoTimestamp);
  if (targetMs <= 0) return "";
  const deltaSeconds = Math.max(0, Math.floor((nowMs - targetMs) / 1000));
  if (deltaSeconds < 45) return overviewText("Just now", undefined, locale);
  const minutes = Math.max(1, Math.floor(deltaSeconds / 60));
  if (minutes < 60) return overviewText("{count}m ago", { count: minutes }, locale);
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return overviewText("{count}h ago", { count: hours }, locale);
  const days = Math.floor(hours / 24);
  if (days < 30) return overviewText("{count}d ago", { count: days }, locale);
  const months = Math.floor(days / 30);
  return overviewText("{count}mo ago", { count: months }, locale);
}
