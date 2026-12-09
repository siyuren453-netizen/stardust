import { ProviderDriverKind } from "@t3tools/contracts";

type GtFn = (
  text: string,
  options?: Record<string, string | number | boolean | null | undefined>,
) => string;

/** Extract clean repository / folder display name (e.g. "owner/stardust" -> "stardust"). */
export function shortRepoName(raw: string | null | undefined): string {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed) return "";
  const normalized = trimmed.replaceAll("\\", "/").replace(/\/+$/, "");
  const parts = normalized.split("/").filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1]! : trimmed;
}

export function inferDirectionADriverKind(raw: string | null | undefined): ProviderDriverKind {
  const lower = (raw ?? "").toLowerCase();
  if (lower.includes("claude")) return ProviderDriverKind.make("claudeAgent");
  if (lower.includes("antigravity") || lower.includes("gemini")) {
    return ProviderDriverKind.make("antigravity");
  }
  if (lower.includes("devin") || lower.includes("acpregistry")) {
    return ProviderDriverKind.make("acpRegistry");
  }
  if (lower.includes("anthropic")) return ProviderDriverKind.make("anthropic");
  if (lower.includes("openrouter")) return ProviderDriverKind.make("openrouter");
  if (lower.includes("ollama")) return ProviderDriverKind.make("ollama");
  if (lower.includes("cursor")) return ProviderDriverKind.make("cursor");
  return ProviderDriverKind.make("codex");
}

export function shortProviderDisplayName(
  driverKind: ProviderDriverKind | string | null | undefined,
  fallbackDisplayName?: string | null,
): string {
  const raw = `${driverKind ?? ""} ${fallbackDisplayName ?? ""}`.toLowerCase();
  if (raw.includes("claude")) return "Claude";
  if (raw.includes("codex") || raw.includes("openai")) return "Codex";
  if (raw.includes("antigravity") || raw.includes("gemini")) return "Gemini";
  if (raw.includes("devin")) return "Devin";
  if (raw.includes("cursor")) return "Cursor";
  if (raw.includes("replay")) return "Replay";
  return fallbackDisplayName?.trim() || "Agent";
}

export function formatLocalizedDuration(totalSeconds: number, gt: GtFn): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  if (safe < 60) {
    return gt("{seconds}s", { seconds: safe });
  }
  const totalMinutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  if (totalMinutes < 60) {
    return seconds > 0
      ? gt("{minutes}m {seconds}s", { minutes: totalMinutes, seconds })
      : gt("{minutes}m", { minutes: totalMinutes });
  }
  const totalHours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (totalHours < 24) {
    return minutes > 0
      ? gt("{hours}h {minutes}m", { hours: totalHours, minutes })
      : gt("{hours}h", { hours: totalHours });
  }
  const days = Math.floor(totalHours / 24);
  const hours = totalHours % 24;
  return hours > 0 ? gt("{days}d {hours}h", { days, hours }) : gt("{days}d", { days });
}

export function formatLocalizedRelativeTime(
  iso: string | null | undefined,
  nowMs: number,
  gt: GtFn,
): string {
  if (!iso) return "";
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "";
  const deltaSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (deltaSec < 45) return gt("Just now");
  const minutes = Math.floor(deltaSec / 60);
  if (minutes < 60) return gt("{count} min ago", { count: Math.max(1, minutes) });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return gt("{count} hr ago", { count: hours });
  const days = Math.floor(hours / 24);
  if (days === 1) return gt("Yesterday");
  if (days < 30) return gt("{count} days ago", { count: days });
  const months = Math.floor(days / 30);
  return gt("{count} mo ago", { count: months });
}

export function formatLocalizedFutureTime(
  iso: string | null | undefined,
  nowMs: number,
  gt: GtFn,
): string {
  if (!iso) return "";
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "";
  const deltaSec = Math.floor((ts - nowMs) / 1000);
  if (deltaSec <= 60) return gt("Soon");
  const minutes = Math.round(deltaSec / 60);
  if (minutes < 60) return gt("In {count} min", { count: minutes });
  const target = new Date(ts);
  const now = new Date(nowMs);
  const hh = String(target.getHours()).padStart(2, "0");
  const mm = String(target.getMinutes()).padStart(2, "0");
  const timeStr = `${hh}:${mm}`;
  const sameDay =
    target.getFullYear() === now.getFullYear() &&
    target.getMonth() === now.getMonth() &&
    target.getDate() === now.getDate();
  if (sameDay) {
    return target.getHours() >= 18
      ? gt("Tonight {time}", { time: timeStr })
      : gt("Today {time}", { time: timeStr });
  }
  const tomorrow = new Date(nowMs + 86_400_000);
  const isTomorrow =
    target.getFullYear() === tomorrow.getFullYear() &&
    target.getMonth() === tomorrow.getMonth() &&
    target.getDate() === tomorrow.getDate();
  if (isTomorrow) return gt("Tomorrow {time}", { time: timeStr });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return gt("In {count} hr", { count: hours });
  return `${String(target.getMonth() + 1).padStart(2, "0")}-${String(target.getDate()).padStart(2, "0")} ${timeStr}`;
}

export function formatResetCountdown(
  iso: string | null | undefined,
  nowMs: number,
  gt: GtFn,
): string {
  if (!iso) return "";
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "";
  const deltaSec = Math.max(0, Math.floor((ts - nowMs) / 1000));
  if (deltaSec < 60) return gt("Resets soon");
  const duration = formatLocalizedDuration(deltaSec, gt);
  return gt("Resets in {duration}", { duration });
}

export function formatClockTime(iso: string | null | undefined, nowMs: number, gt: GtFn): string {
  if (!iso) return "";
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "";
  const d = new Date(ts);
  const now = new Date(nowMs);
  const timeStr = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const targetDayStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((dayStart - targetDayStart) / 86_400_000);
  if (diffDays === 0) return gt("Today {time}", { time: timeStr });
  if (diffDays === 1) return gt("Yesterday {time}", { time: timeStr });
  if (diffDays === 2) return gt("2 days ago {time}", { time: timeStr });
  return `${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")} ${timeStr}`;
}
