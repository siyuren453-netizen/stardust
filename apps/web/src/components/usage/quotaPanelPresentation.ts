import {
  isCodexQuotaPoolEligibleProvider,
  isProviderAvailable,
  type ServerProvider,
  type ServerProviderUsageLimits,
  type ServerProviderUsageWindow,
} from "@t3tools/contracts";
import {
  type LimitAccount,
  type LimitPool,
  type LimitPoolMember,
  type LimitPoolWindow,
  type LimitPresentations,
  remainingPercent,
  resetCountdown,
} from "@t3tools/shared/usageLimits";
import type { UiLocale } from "~/i18n";
import {
  formatQuotaDuration,
  type QuotaPanelCopyKey,
  type QuotaPanelTranslator,
} from "../../custom/i18n/quotaPanelText";
import { quotaWindowLabel } from "./usageQuotaPresentation";

export type QuotaRemainingTone = "healthy" | "warning" | "critical" | "unavailable";

export function quotaRemainingTone(remaining: number | null): QuotaRemainingTone {
  if (remaining === null || !Number.isFinite(remaining)) return "unavailable";
  if (remaining <= 10) return "critical";
  if (remaining <= 30) return "warning";
  return "healthy";
}

const PLAN_TOKEN_PATTERN = /\b(Business|Plus|Pro(?:\s+\d+)?|Max|Team|Ultra|Enterprise|Free|Go)\b/i;
const TRAILING_PARENS_PATTERN = /\s*\(([^()]+)\)\s*$/;
const SPEED_ONLY_TOKEN_PATTERN = /^(?:Fast|Slow|Standard|Priority|Turbo|Speed)$/i;
const TRAILING_SPEED_SUFFIX_PATTERN = /\s*[·•|/]\s*(?:Fast|Slow|Standard|Priority)\s*$/i;
const SESSION_LABEL_PATTERN = /^(?:session|5h|5[- ]hours?|five[- ]hours?|current window)$/i;
const WEEKLY_LABEL_PATTERN = /^(?:weekly|week|7d|7[- ]days?)$/i;
const MONTHLY_LABEL_PATTERN = /^(?:monthly|month|30d)$/i;
const DAILY_LABEL_PATTERN = /^(?:daily|day|today|24h)$/i;
const SESSION_EXPIRED_PATTERN =
  /expired|revoked|invalid[_ -]?grant|invalid[_ -]?token|re-?auth|sign in again|unauthorized|401/i;

function normalizePlanToken(raw: string | undefined): string | null {
  if (!raw) return null;
  const match = raw.match(PLAN_TOKEN_PATTERN);
  if (!match) return null;
  const token = match[1]!;
  return token
    .split(/\s+/)
    .map((part) => (part[0] ? part[0].toUpperCase() + part.slice(1).toLowerCase() : part))
    .join(" ");
}

function isPlanOrSpeedGroup(content: string): boolean {
  const parts = content
    .split(/[·•|/,-]+/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length === 0) return false;
  return parts.every(
    (part) =>
      SPEED_ONLY_TOKEN_PATTERN.test(part) ||
      PLAN_TOKEN_PATTERN.test(part) ||
      /^ChatGPT$/i.test(part) ||
      /^Claude$/i.test(part) ||
      /^Subscription$/i.test(part),
  );
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export interface QuotaAccountIdentity {
  readonly name: string;
  readonly plan: string | null;
  readonly fullName: string;
}

/** Shortens display names inside the quota panel only; stored settings stay untouched. */
export function maskQuotaEmail(value: string): string {
  return value.replace(
    /([^\s@,<>]+)@([^\s@,<>]+)/gu,
    (_, local: string, domain: string) =>
      `${local.slice(0, Math.min(5, Math.max(1, local.length - 2)))}•••@${domain}`,
  );
}

export function formatQuotaAccountIdentity(input: {
  readonly displayName?: string | null | undefined;
  readonly email?: string | null | undefined;
  readonly plan?: string | null | undefined;
  readonly driverLabel?: string | null | undefined;
  readonly fallbackKey: string;
}): QuotaAccountIdentity {
  const rawDisplay = input.displayName?.trim() || "";
  const email = input.email?.trim();
  const fullName = rawDisplay || input.email?.trim() || input.driverLabel || input.fallbackKey;
  let name = rawDisplay || email || input.driverLabel || input.fallbackKey;

  const prefixCandidates = ["Codex", "ChatGPT"];
  if (input.driverLabel && !prefixCandidates.includes(input.driverLabel)) {
    prefixCandidates.push(input.driverLabel);
  }
  const prefixPattern = new RegExp(
    `^(?:${prefixCandidates.map(escapeRegExp).join("|")})\\s*[·•:\\-|]\\s*`,
    "i",
  );
  const withoutPrefix = name.replace(prefixPattern, "").trim();
  if (withoutPrefix) name = withoutPrefix;

  let planFromName: string | null = null;
  const trailingParens = name.match(TRAILING_PARENS_PATTERN);
  if (trailingParens && isPlanOrSpeedGroup(trailingParens[1]!)) {
    planFromName = normalizePlanToken(trailingParens[1]!);
    const trimmed = name.slice(0, trailingParens.index).trim();
    if (trimmed) name = trimmed;
  }

  const withoutSpeed = name.replace(TRAILING_SPEED_SUFFIX_PATTERN, "").trim();
  if (withoutSpeed) name = withoutSpeed;

  const plan = planFromName ?? normalizePlanToken(input.plan ?? undefined);
  return { name: maskQuotaEmail(name), plan, fullName };
}

export function quotaWindowDisplayTitle(
  pool: Pick<LimitPoolWindow, "kind" | "label">,
  explicitLabel: string | null | undefined,
  locale: UiLocale,
  t: QuotaPanelTranslator,
): string | null {
  if (explicitLabel === null) return null;
  const raw = (explicitLabel ?? pool.label).trim();
  if (pool.kind === "session" && SESSION_LABEL_PATTERN.test(raw)) return t("5-hour");
  if (pool.kind === "weekly" && WEEKLY_LABEL_PATTERN.test(raw)) return t("Weekly");
  if (pool.kind === "monthly" && MONTHLY_LABEL_PATTERN.test(raw)) return t("Monthly");
  if (DAILY_LABEL_PATTERN.test(raw)) return t("Today");
  return quotaWindowLabel(raw, locale === "zh-CN");
}

export function formatQuotaResetCountdown(
  window: ServerProviderUsageWindow,
  now: number,
  t: QuotaPanelTranslator,
  style: "header" | "row" = "row",
): string | null {
  const countdown = resetCountdown(window, now);
  if (countdown === null) return null;
  if (countdown.kind === "now") return t("Resets now");
  if (countdown.kind === "momentarily") return t("Resets soon");
  const duration = formatQuotaDuration(countdown.ms, t);
  return style === "header"
    ? t("Resets in {duration}", { duration })
    : t("In {duration}", { duration });
}

export interface UnavailableReasonInfo {
  readonly key: QuotaPanelCopyKey;
  readonly severity: "error" | "muted";
  readonly rawDetail?: string | undefined;
}

export function resolveAccountUnavailableReason(input: {
  readonly limits?: ServerProviderUsageLimits | undefined;
  readonly authStatus?: ServerProvider["auth"]["status"] | undefined;
  readonly available?: boolean | undefined;
  readonly message?: string | undefined;
  readonly unavailableReason?: string | undefined;
}): UnavailableReasonInfo | null {
  const access = input.limits?.access?.status;
  if (access === "creditsDepleted") {
    return { key: "Credits exhausted", severity: "error" };
  }
  if (access === "spendLimitReached" || input.limits?.zeroSpendCap === true) {
    return { key: "Spending limit reached", severity: "error" };
  }
  if (access === "rateLimitReached") {
    return { key: "Rate limit reached", severity: "error" };
  }
  if (access === "restricted") {
    return { key: "Account restricted", severity: "error" };
  }

  const rawDetail =
    input.unavailableReason ?? input.message ?? input.limits?.unavailable?.message ?? undefined;

  if (input.authStatus === "unauthenticated") {
    const expired = rawDetail ? SESSION_EXPIRED_PATTERN.test(rawDetail) : false;
    return {
      key: expired ? "Session expired" : "Not signed in",
      severity: "muted",
      rawDetail,
    };
  }
  if (input.available === false) {
    return { key: "Unavailable", severity: "muted", rawDetail };
  }
  if (input.limits?.unavailable?.reason === "probeFailed" && input.limits.windows.length === 0) {
    return { key: "Temporarily unreadable", severity: "muted", rawDetail };
  }
  return null;
}

function isWindowMemberExhausted(member: LimitPoolMember): boolean {
  return remainingPercent(member.window) <= 0 && member.account.limits.canUseCredits !== true;
}

export interface PartitionedWindowRows {
  readonly active: readonly LimitPoolMember[];
  readonly unavailable: ReadonlyArray<
    | { readonly kind: "exhausted"; readonly member: LimitPoolMember }
    | { readonly kind: "zeroSpendCap"; readonly account: LimitAccount }
  >;
}

export function partitionWindowRows(pool: LimitPoolWindow): PartitionedWindowRows {
  const active: LimitPoolMember[] = [];
  const unavailable: Array<
    | { readonly kind: "exhausted"; readonly member: LimitPoolMember }
    | { readonly kind: "zeroSpendCap"; readonly account: LimitAccount }
  > = [];

  for (const column of pool.columns) {
    if (column.window) {
      if (isWindowMemberExhausted(column)) {
        unavailable.push({ kind: "exhausted", member: column });
      } else {
        active.push(column);
      }
    } else if (column.account.limits.zeroSpendCap === true) {
      unavailable.push({ kind: "zeroSpendCap", account: column.account });
    }
  }

  return { active, unavailable };
}

export interface UnavailablePoolAccount {
  readonly key: string;
  readonly displayName: string | null;
  readonly email: string | undefined;
  readonly plan: string | undefined;
  readonly reason: UnavailableReasonInfo;
}

/** Collects blocked, unauthenticated, or unreadable accounts belonging to an already-shown pool. */
export function collectUnavailablePoolAccounts(
  pool: LimitPool,
  presentations: LimitPresentations,
): readonly UnavailablePoolAccount[] {
  const results: UnavailablePoolAccount[] = [];
  const seenKeys = new Set<string>();
  const seenInstances = new Set<string>();

  for (const account of pool.accounts) {
    for (const instance of account.instances ?? []) {
      seenInstances.add(`${instance.environmentId}:${instance.instanceId}`);
    }
    const reason = resolveAccountUnavailableReason({ limits: account.limits });
    if (!reason) continue;
    seenKeys.add(account.key);
    results.push({
      key: account.key,
      displayName: account.displayName,
      email: account.email,
      plan: account.plan,
      reason,
    });
  }

  // Separate-login cards (like individual Claude logins) represent a single account only.
  if (pool.id !== undefined) return results;

  for (const [environmentId, presentation] of presentations) {
    for (const provider of presentation.serverConfig?.providers ?? []) {
      if (provider.driver !== pool.driver || !provider.enabled || !provider.installed) continue;
      if (pool.driver === "codex" && !isCodexQuotaPoolEligibleProvider(provider)) continue;
      const instanceKey = `${environmentId}:${provider.instanceId}`;
      if (seenInstances.has(instanceKey) || seenKeys.has(instanceKey)) continue;
      if (provider.usageLimits?.unavailable?.reason === "unsupported") continue;
      const reason = resolveAccountUnavailableReason({
        limits: provider.usageLimits,
        authStatus: provider.auth.status,
        available: isProviderAvailable(provider),
        message: provider.message,
        unavailableReason: provider.unavailableReason,
      });
      if (!reason) continue;
      seenKeys.add(instanceKey);
      results.push({
        key: instanceKey,
        displayName: provider.displayName?.trim() || null,
        email: provider.auth.email,
        plan: provider.auth.label,
        reason,
      });
    }
  }

  return results;
}

function splitEnvironmentPrefix(
  rawSubject: string,
  environmentLabels?: ReadonlySet<string>,
): { readonly envPrefix: string | null; readonly name: string } {
  const trimmed = rawSubject.trim();
  if (!environmentLabels || environmentLabels.size === 0) {
    return { envPrefix: null, name: trimmed };
  }
  for (const label of environmentLabels) {
    const prefix = `${label} · `;
    if (trimmed.startsWith(prefix)) {
      return { envPrefix: label, name: trimmed.slice(prefix.length).trim() };
    }
  }
  return { envPrefix: null, name: trimmed };
}

/** Formats a LimitNotices provider subject using the same clean short-name rules as quota rows. */
export function formatLimitNoticeProvider(
  rawProvider: string,
  environmentLabels?: ReadonlySet<string>,
): string {
  const { envPrefix, name } = splitEnvironmentPrefix(rawProvider, environmentLabels);
  const formatted = formatQuotaAccountIdentity({
    displayName: name,
    fallbackKey: name,
  }).name;
  return envPrefix ? `${envPrefix} · ${formatted}` : formatted;
}

/**
 * Drops bottom LimitNotices for accounts already surfaced in the unavailable footer of a
 * pool card above, while keeping unrelated provider notices (e.g. Antigravity) intact.
 */
export function filterRedundantLimitNotices(
  notices: readonly string[],
  displayedUnavailable: readonly UnavailablePoolAccount[],
  environmentLabels?: ReadonlySet<string>,
): readonly string[] {
  if (displayedUnavailable.length === 0) return notices;
  const shownNames = new Set<string>();
  for (const account of displayedUnavailable) {
    const raw = account.displayName?.trim();
    if (raw) {
      shownNames.add(raw.toLowerCase());
      const short = formatQuotaAccountIdentity({
        displayName: raw,
        email: account.email,
        plan: account.plan,
        fallbackKey: account.key,
      }).name;
      if (short) shownNames.add(short.toLowerCase());
    }
  }
  if (shownNames.size === 0) return notices;
  return notices.filter((notice) => {
    const rawSubject = notice.split(": ", 1)[0] ?? "";
    const { name } = splitEnvironmentPrefix(rawSubject, environmentLabels);
    const normalized = formatQuotaAccountIdentity({
      displayName: name,
      fallbackKey: name,
    }).name;
    return !shownNames.has(name.toLowerCase()) && !shownNames.has(normalized.toLowerCase());
  });
}
