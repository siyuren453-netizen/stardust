import type { HttpQuotaAmount, ServerProviderUsageWindow } from "@t3tools/contracts";
import {
  displayLimitWindows,
  magpieQuotaSummary,
  workBuddyQuotaAccount,
  workBuddyQuotaSummary,
  type LimitAccount,
  type LimitPool,
  type LimitPoolWindow,
} from "@t3tools/shared/usageLimits";
import {
  formatQuotaCreditBalance,
  workBuddyCreditWindowLabel,
} from "@t3tools/shared/usageLimitsCopy";
import type { MessageResolver } from "../i18n/messages";
import {
  type CodexQuotaPoolTranslator,
  codexQuotaPoolText,
  type QuotaRemainingTone,
  quotaRemainingTone,
  codexAccountBlockReason,
  TRAILING_PARENS_RE,
  TRAILING_SPEED_SUFFIX_RE,
  isPlanOrSpeedMeta,
  normalizePlanToken,
  type CodexAccountIdentity,
} from "./codexQuotaPoolText";
import { readCodexQuotaWindow, type CodexQuotaPoolSummary } from "./codexQuotaPoolAccounts";

const SESSION_WINDOW_LABEL_RE = /^(?:session|5h|5[- ]hours?|five[- ]hours?|current window)$/i;

const WEEKLY_WINDOW_LABEL_RE = /^(?:weekly|week|7d|7[- ]days?)$/i;

const MONTHLY_WINDOW_LABEL_RE = /^(?:monthly|month|30d)$/i;

const DAILY_WINDOW_LABEL_RE = /^(?:daily|day|today|24h)$/i;

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function compactProviderAccountName(raw: string, driverLabel?: string | null): string {
  const trimmed = raw.trim();
  if (!trimmed) return raw;
  const prefixes = ["Codex", "ChatGPT"];
  if (driverLabel && !prefixes.includes(driverLabel)) {
    prefixes.push(driverLabel);
  }
  const prefixRe = new RegExp(`^(?:${prefixes.map(escapeRegex).join("|")})\\s*[·•:\\-|]\\s*`, "i");
  let next = trimmed.replace(prefixRe, "").trim() || trimmed;
  while (next.length > 0) {
    const match = TRAILING_PARENS_RE.exec(next);
    if (!match?.[1] || !isPlanOrSpeedMeta(match[1])) break;
    const candidate = next.slice(0, match.index).trim();
    if (!candidate) break;
    next = candidate;
  }
  const withoutSpeed = next.replace(TRAILING_SPEED_SUFFIX_RE, "").trim();
  return withoutSpeed || next || trimmed;
}

export function formatProviderAccountIdentity(input: {
  readonly displayName?: string | null | undefined;
  readonly email?: string | null | undefined;
  readonly plan?: string | null | undefined;
  readonly driverLabel?: string | null | undefined;
  readonly fallbackKey: string;
}): CodexAccountIdentity {
  const rawDisplay = input.displayName?.trim() || "";
  const rawEmailPrefix = input.email?.trim().split("@")[0] || "";
  const fullName = rawDisplay || input.email?.trim() || input.driverLabel || input.fallbackKey;
  const base = rawDisplay || rawEmailPrefix || input.driverLabel || input.fallbackKey;
  let planFromName: string | null = null;
  const trailingParens = TRAILING_PARENS_RE.exec(base);
  if (trailingParens?.[1] && isPlanOrSpeedMeta(trailingParens[1])) {
    planFromName = normalizePlanToken(trailingParens[1]);
  }
  const name = compactProviderAccountName(base, input.driverLabel);
  const plan = planFromName ?? normalizePlanToken(input.plan ?? undefined);
  return { name, plan, fullName };
}

export function unifiedQuotaProviderTitle(
  driver: string,
  fallbackLabel: string,
  options?: { readonly isCodexPooled?: boolean | undefined; readonly t?: CodexQuotaPoolTranslator },
): string {
  if (driver === "codex") {
    return options?.isCodexPooled
      ? (options.t ?? codexQuotaPoolText)("Codex Smart Quota Pool")
      : "Codex";
  }
  if (driver === "antigravity") return (options?.t ?? codexQuotaPoolText)("Antigravity (Gemini)");
  if (driver === "claudeAgent") return "Claude";
  if (driver === "cursor") return "Cursor";
  return fallbackLabel || driver;
}

export function orderProviderLimitWindows<T extends { readonly id: string }>(
  driver: string,
  windows: readonly T[],
): readonly T[] {
  if (driver !== "antigravity") return windows;
  const gemini = windows.filter((window) => window.id.startsWith("gemini-"));
  if (gemini.length === 0 || gemini.length === windows.length) return windows;
  return [...gemini, ...windows.filter((window) => !window.id.startsWith("gemini-"))];
}

export function formatUnifiedQuotaWindowLabel(
  window: Pick<ServerProviderUsageWindow, "id" | "kind" | "label">,
  driver: string,
  t: CodexQuotaPoolTranslator = codexQuotaPoolText,
  explicitLabel?: string | null,
): string {
  const raw = (explicitLabel ?? window.label)
    .trim()
    .replace(/\b(\d+)[ -]days?\b/gi, (_, count: string) => t("{count} days", { count }));
  if (driver === "cursor") {
    if (window.id === "totalPercentUsed" || /^overall$/i.test(raw)) return t("Overall");
    if (window.id === "autoPercentUsed" || /^cursor models$/i.test(raw)) return t("Cursor Models");
    if (window.id === "apiPercentUsed" || /^other models$/i.test(raw)) return t("Other Models");
  }
  if (driver === "antigravity") {
    const isShared = window.id.startsWith("3p-") || /claude\s*[&/]\s*gpt/i.test(raw);
    const isGemini = window.id.startsWith("gemini-") || /^gemini\b/i.test(raw);
    if (isShared || isGemini) {
      const prefix = isShared ? t("Claude / GPT (shared)") : "Gemini";
      const suffix =
        window.kind === "session"
          ? t("5h")
          : window.kind === "weekly"
            ? t("Weekly")
            : window.kind === "monthly"
              ? t("Monthly")
              : "";
      if (
        suffix &&
        (window.id === "gemini-5h" ||
          window.id === "gemini-weekly" ||
          window.id === "3p-5h" ||
          window.id === "3p-weekly" ||
          /^(?:gemini|claude\s*[&/]\s*gpt(?:\s*\(shared\)|-oss\s+shared)?)\s*[·•:-]?\s*(?:session|5h|5[- ]hours?|five[- ]hours?|weekly|week|monthly|month)$/i.test(
            raw,
          ))
      ) {
        return `${prefix} · ${suffix}`;
      }
      if (isShared) {
        return raw
          .replace(/Claude\s*&\s*GPT\s*\(shared\)/gi, t("Claude / GPT (shared)"))
          .replace(/Claude\s*\/\s*GPT(?:-OSS)?\s*shared/gi, t("Claude / GPT (shared)"))
          .replace(/\bWeekly\b/gi, t("Weekly"))
          .replace(/\b5[- ]hours?\b|\b5h\b/gi, t("5h"));
      }
    }
  }
  if (window.kind === "session" && SESSION_WINDOW_LABEL_RE.test(raw)) return t("5h");
  if (window.kind === "weekly" && WEEKLY_WINDOW_LABEL_RE.test(raw)) return t("Weekly");
  if (window.kind === "monthly" && MONTHLY_WINDOW_LABEL_RE.test(raw)) return t("Monthly");
  if (DAILY_WINDOW_LABEL_RE.test(raw)) return t("Daily");
  return raw
    .replace(/\bWeekly\b/gi, t("Weekly"))
    .replace(/\bMonthly\b/gi, t("Monthly"))
    .replace(/\bDaily\b/gi, t("Daily"))
    .replace(/\b5[- ]hours?\b/gi, t("5h"));
}

export interface UnifiedQuotaWindowItem {
  readonly key: string;
  readonly label: string;
  readonly percent: number | null;
  readonly resetsInMs: number | null;
  readonly description?: string | undefined;
  readonly balanceLabel?: string | undefined;
}

export type UnifiedQuotaDetailTarget =
  | {
      readonly accountKey: string;
      readonly windowId: string;
      readonly windowKind: ServerProviderUsageWindow["kind"];
    }
  | { readonly quotaSourceKey: string };

export interface UnifiedQuotaAccountItem {
  readonly key: string;
  readonly name: string;
  readonly environmentLabel?: string | null | undefined;
  readonly identityLabel?: string | null | undefined;
  readonly plan: string | null;
  readonly usable: boolean;
  readonly active?: boolean | undefined;
  readonly inPool?: boolean | undefined;
  readonly dotTone: QuotaRemainingTone;
  readonly statusLabel: string;
  readonly isErrorStatus: boolean;
  readonly resetCredits?: number | undefined;
  readonly needsRefresh?: boolean | undefined;
  readonly windows: ReadonlyArray<UnifiedQuotaWindowItem>;
  readonly detailTarget?: UnifiedQuotaDetailTarget | undefined;
}

export interface UnifiedQuotaBadge {
  readonly text: string;
  readonly icon?: "pool" | undefined;
  readonly tone?: "primary" | "healthy" | "warning" | "critical" | "muted" | undefined;
}

export interface UnifiedQuotaCardModel {
  readonly id: string;
  readonly driver: string | null;
  readonly title: string;
  readonly environmentLabel?: string | null | undefined;
  readonly badges: ReadonlyArray<UnifiedQuotaBadge>;
  readonly authIssue?: string | undefined;
  readonly workBuddy?: {
    readonly remaining: string;
    readonly accountCount: number | null;
    readonly pendingCount: number;
    readonly balances: ReadonlyArray<{ id: string; label: string; amount: string }>;
  };
  readonly magpie?: {
    readonly total: number;
    readonly available: number;
    readonly pending: number;
  };
  readonly windows: ReadonlyArray<UnifiedQuotaWindowItem>;
  readonly accounts: ReadonlyArray<UnifiedQuotaAccountItem>;
  readonly singleAccountDetailTarget?: UnifiedQuotaDetailTarget | undefined;
  readonly singleAccountResetCredits?: number | undefined;
}

function resolveStatusBadge(
  minRemaining: number | null,
  usable: boolean,
  t: CodexQuotaPoolTranslator,
): UnifiedQuotaBadge {
  if (!usable) return { text: t("Exhausted"), tone: "critical" };
  const tone = quotaRemainingTone(minRemaining);
  if (tone === "critical") return { text: t("Almost out"), tone: "critical" };
  if (tone === "warning") return { text: t("Running low"), tone: "warning" };
  if (tone === "healthy") return { text: t("Ready"), tone: "healthy" };
  return { text: t("Unavailable"), tone: "muted" };
}

function buildDetailTargetForLimitAccount(
  account: LimitAccount,
  poolWindows?: ReadonlyArray<LimitPoolWindow>,
): UnifiedQuotaDetailTarget | undefined {
  const matched = poolWindows?.find((window) =>
    window.members.some((member) => member.account.key === account.key),
  );
  const fallback = account.limits.windows[0];
  const windowId = matched?.id ?? fallback?.id;
  const windowKind = matched?.kind ?? fallback?.kind;
  if (!windowId || !windowKind) return undefined;
  return { accountKey: account.key, windowId, windowKind };
}

export function buildCodexUnifiedQuotaCard(input: {
  readonly environmentId: string;
  readonly environmentLabel: string | null;
  readonly summary: CodexQuotaPoolSummary;
  readonly limitAccountByInstanceId: ReadonlyMap<string, LimitAccount>;
  readonly codexPoolWindows: ReadonlyArray<LimitPoolWindow>;
  readonly t?: CodexQuotaPoolTranslator;
}): UnifiedQuotaCardModel {
  const t = input.t ?? codexQuotaPoolText;
  const { summary } = input;
  const isMulti = summary.totalCount >= 2;
  const badges: UnifiedQuotaBadge[] = [];
  if (isMulti) {
    badges.push({
      text: summary.enabled
        ? summary.threshold === 100
          ? t("Smart pool · When empty")
          : t("Smart pool · {threshold}%", { threshold: summary.threshold })
        : t("Auto-switch off"),
      icon: "pool",
      tone: summary.enabled ? "primary" : "muted",
    });
    badges.push({
      text: t("{usable}/{total} ready", {
        usable: summary.usableCount,
        total: summary.totalCount,
      }),
      tone: summary.usableCount > 0 ? "muted" : "critical",
    });
  } else {
    const sole = summary.accounts[0];
    if (sole?.authIssue) {
      badges.push({ text: t(sole.authIssue), tone: "critical" });
    } else if (sole?.blocked) {
      badges.push({ text: t(sole.blocked), tone: "critical" });
    } else if (sole && !sole.available) {
      // A missing or disabled Codex has no quota to run out of.
      badges.push({ text: t("Unavailable"), tone: "muted" });
    } else {
      badges.push(
        resolveStatusBadge(summary.bottleneckRemainingPercent, summary.usableCount > 0, t),
      );
    }
  }

  const windows: UnifiedQuotaWindowItem[] = [];
  if (summary.sessionRemainingPercent !== null) {
    windows.push({
      key: "session",
      label: t("5h"),
      percent: summary.sessionRemainingPercent,
      resetsInMs: summary.sessionResetsInMs,
    });
  }
  if (summary.weeklyRemainingPercent !== null) {
    windows.push({
      key: "weekly",
      label: t("Weekly"),
      percent: summary.weeklyRemainingPercent,
      resetsInMs: summary.weeklyResetsInMs,
    });
  }
  if (windows.length === 0 && summary.accounts.length === 1) {
    for (const reading of summary.accounts[0]?.windows ?? []) {
      windows.push({
        key: `${reading.kind}:${reading.id}`,
        label: formatUnifiedQuotaWindowLabel(reading, "codex", t),
        percent: reading.remainingPercent,
        resetsInMs: reading.resetsInMs,
      });
    }
  }

  const accounts: UnifiedQuotaAccountItem[] = summary.accounts.map((account) => {
    const limitAccount = input.limitAccountByInstanceId.get(
      `${input.environmentId}:${account.instanceId}`,
    );
    const detailTarget = limitAccount
      ? buildDetailTargetForLimitAccount(limitAccount, input.codexPoolWindows)
      : undefined;
    const statusLabel = account.authIssue
      ? t(account.authIssue)
      : account.blocked
        ? t(account.blocked)
        : !account.available
          ? t("Unavailable")
          : account.exhausted
            ? t("Exhausted")
            : account.usingCredits
              ? t("Using workspace credits")
              : t("Ready");
    return {
      key: account.instanceId,
      name: account.identity.name,
      environmentLabel: input.environmentLabel,
      identityLabel: limitAccount?.email,
      plan: account.identity.plan,
      usable: account.usable,
      active: account.active,
      inPool: account.inPool,
      dotTone: !account.usable
        ? "unavailable"
        : quotaRemainingTone(account.bottleneckRemainingPercent),
      statusLabel,
      isErrorStatus: Boolean(account.authIssue || account.blocked || account.exhausted),
      resetCredits: account.resetCredits,
      needsRefresh: account.needsRefresh,
      windows: account.windows.map((reading) => ({
        key: `${reading.kind}:${reading.id}`,
        label: formatUnifiedQuotaWindowLabel(reading, "codex", t),
        percent: reading.remainingPercent,
        resetsInMs: reading.resetsInMs,
      })),
      detailTarget,
    };
  });

  return {
    id: `codex-pool:${input.environmentId}`,
    driver: "codex",
    title: unifiedQuotaProviderTitle("codex", "Codex", {
      isCodexPooled: summary.isPooled,
      t,
    }),
    environmentLabel: input.environmentLabel,
    badges,
    authIssue: summary.poolAuthIssue ? t(summary.poolAuthIssue) : undefined,
    windows,
    accounts,
    singleAccountDetailTarget: accounts.length === 1 ? accounts[0]?.detailTarget : undefined,
    singleAccountResetCredits: accounts.length === 1 ? accounts[0]?.resetCredits : undefined,
  };
}

export function buildLimitPoolUnifiedQuotaCard(input: {
  readonly pool: LimitPool;
  readonly driverLabel: string;
  readonly now: number;
  readonly t?: CodexQuotaPoolTranslator;
  readonly windowDetail?: (window: LimitPoolWindow) =>
    | {
        readonly label?: string | null | undefined;
        readonly description?: string | undefined;
      }
    | undefined;
}): UnifiedQuotaCardModel {
  const t = input.t ?? codexQuotaPoolText;
  const { pool, now } = input;
  const rawOrdered = orderProviderLimitWindows(pool.driver, displayLimitWindows(pool));
  const antigravity3pWeeklyExhausted =
    pool.driver === "antigravity" &&
    rawOrdered.some(
      (window) =>
        window.kind === "weekly" &&
        window.remainingPercent <= 0 &&
        (window.id.startsWith("3p-") || /claude\s*[&/]\s*gpt/i.test(window.label)),
    );
  const antigravityGeminiWeeklyExhausted =
    pool.driver === "antigravity" &&
    rawOrdered.some(
      (window) =>
        window.kind === "weekly" &&
        window.remainingPercent <= 0 &&
        (window.id.startsWith("gemini-") || /^gemini\b/i.test(window.label)),
    );
  const orderedWindows = rawOrdered.map((window) => {
    if (pool.driver !== "antigravity" || window.kind !== "session") return window;
    const is3p = window.id.startsWith("3p-") || /claude\s*[&/]\s*gpt/i.test(window.label);
    const isGemini = window.id.startsWith("gemini-") || /^gemini\b/i.test(window.label);
    if ((is3p && antigravity3pWeeklyExhausted) || (isGemini && antigravityGeminiWeeklyExhausted)) {
      return { ...window, remainingPercent: 0, usedPercent: 100 };
    }
    return window;
  });
  const antigravityGeminiWindows =
    pool.driver === "antigravity"
      ? orderedWindows.filter(
          (window) => window.id.startsWith("gemini-") || /^gemini\b/i.test(window.label),
        )
      : [];
  const primaryPoolWindows =
    antigravityGeminiWindows.length > 0 ? antigravityGeminiWindows : orderedWindows;

  const windows: UnifiedQuotaWindowItem[] = primaryPoolWindows.map((window) => {
    const detail = input.windowDetail?.(window);
    const nextRefill = window.resets.find((reset) => reset.at > now && reset.restoresPercent > 0);
    const earliestReset = nextRefill ?? window.resets.find((reset) => reset.at > now);
    const resetsInMs = earliestReset ? Math.max(0, earliestReset.at - now) : null;
    return {
      key: `${window.kind}:${window.id}`,
      label: formatUnifiedQuotaWindowLabel(
        { id: window.id, kind: window.kind, label: window.label },
        pool.driver,
        t,
        detail?.label,
      ),
      percent: window.remainingPercent,
      resetsInMs,
      description: detail?.description,
    };
  });

  const accounts: UnifiedQuotaAccountItem[] = pool.accounts.map((account) => {
    const blocked = codexAccountBlockReason(account.limits);
    const orderedAccountWindows = orderProviderLimitWindows(pool.driver, account.limits.windows);
    const accountGeminiWindows =
      pool.driver === "antigravity"
        ? orderedAccountWindows.filter((window) => window.id.startsWith("gemini-"))
        : [];
    const effectiveAccountWindows =
      accountGeminiWindows.length > 0 ? accountGeminiWindows : orderedAccountWindows;
    const readings = effectiveAccountWindows.map((window) => readCodexQuotaWindow(window, now));
    const planExhausted = readings.some((reading) => reading.exhausted);
    const usingCredits = planExhausted && account.limits.canUseCredits === true;
    const exhausted = account.limits.zeroSpendCap === true || (planExhausted && !usingCredits);
    const usable = !blocked && !exhausted;
    const minRemaining =
      readings.length > 0 ? Math.min(...readings.map((reading) => reading.remainingPercent)) : null;
    const identity = formatProviderAccountIdentity({
      displayName: account.displayName,
      email: account.email,
      plan: account.plan,
      driverLabel: input.driverLabel,
      fallbackKey: account.key,
    });
    const statusLabel = blocked
      ? t(blocked)
      : exhausted
        ? t("Exhausted")
        : usingCredits
          ? t("Using workspace credits")
          : t("Ready");
    return {
      key: account.key,
      name: identity.name,
      environmentLabel: account.environments.map(({ label }) => label).join(" · "),
      identityLabel: account.email ?? account.sourceLabel,
      plan: identity.plan,
      usable,
      dotTone: !usable ? "unavailable" : quotaRemainingTone(minRemaining),
      statusLabel,
      isErrorStatus: Boolean(blocked || exhausted),
      resetCredits: account.limits.resetCredits?.availableCount,
      windows: readings.map((reading) => ({
        key: `${reading.kind}:${reading.id}`,
        label: formatUnifiedQuotaWindowLabel(reading, pool.driver, t),
        percent: reading.remainingPercent,
        resetsInMs: reading.resetsInMs,
      })),
      detailTarget: buildDetailTargetForLimitAccount(account, primaryPoolWindows),
    };
  });

  const usableCount = accounts.filter((account) => account.usable).length;
  const totalCount = accounts.length;
  const minWindowRemaining =
    windows.length > 0
      ? Math.min(
          ...windows
            .map((window) => window.percent)
            .filter((value): value is number => value !== null),
        )
      : null;

  const badges: UnifiedQuotaBadge[] = [];
  if (totalCount >= 2) {
    badges.push({ text: t("{count} accounts", { count: totalCount }), tone: "muted" });
    if (usableCount < totalCount) {
      badges.push({
        text: t("{usable}/{total} ready", { usable: usableCount, total: totalCount }),
        tone: usableCount > 0 ? "warning" : "critical",
      });
    } else {
      badges.push(resolveStatusBadge(minWindowRemaining, true, t));
    }
  } else {
    const sole = accounts[0];
    if (sole?.isErrorStatus) {
      badges.push({ text: sole.statusLabel, tone: "critical" });
    } else {
      badges.push(resolveStatusBadge(minWindowRemaining, usableCount > 0 || totalCount === 0, t));
    }
  }

  return {
    id: `pool:${pool.id ?? pool.driver}`,
    driver: pool.driver,
    title: unifiedQuotaProviderTitle(pool.driver, input.driverLabel, { t }),
    badges,
    windows,
    accounts,
    singleAccountDetailTarget: accounts.length === 1 ? accounts[0]?.detailTarget : undefined,
    singleAccountResetCredits: accounts.length === 1 ? accounts[0]?.resetCredits : undefined,
  };
}

// Shared Magpie copy validates the aggregate before we read its counts.
function magpieCounts(summary: string) {
  const [available = 0, total = 0, pending = 0] = (summary.match(/[0-9]+/g) ?? []).map(Number);
  return { available, total, pending };
}

const CANONICAL_HTTP_QUOTA_DRIVERS = new Set(["claudeAgent", "codex", "antigravity", "cursor"]);

export function buildHttpQuotaSourceUnifiedCard(input: {
  readonly key: string;
  readonly label: string;
  readonly quotaAccounts: ReadonlyArray<{
    readonly id: string;
    readonly label: string;
    readonly providerInstanceId?: string | null | undefined;
    readonly windows: ReadonlyArray<
      ServerProviderUsageWindow & { readonly amount?: HttpQuotaAmount | undefined }
    >;
  }>;
  readonly now: number;
  readonly t?: CodexQuotaPoolTranslator;
  readonly locale?: string | undefined;
  readonly messages?: MessageResolver;
}): UnifiedQuotaCardModel {
  const t = input.t ?? codexQuotaPoolText;
  const { quotaAccounts, now } = input;
  const source = { kind: "http", quotaAccounts } as const;
  const workBuddy = workBuddyQuotaAccount(source);
  const credits = workBuddy && workBuddyQuotaSummary(workBuddy);
  if (credits) {
    const format = new Intl.NumberFormat(input.locale);
    return {
      id: `http-source:${input.key}`,
      driver: null,
      title: input.label,
      workBuddy: {
        remaining: format.format(credits.remaining),
        accountCount: credits.accountCount,
        pendingCount: credits.pendingCount,
        balances: credits.windows.flatMap((window) =>
          window.balance
            ? [
                {
                  id: window.id,
                  label: workBuddyCreditWindowLabel(window, input.messages),
                  amount: format.format(window.balance.remaining),
                },
              ]
            : [],
        ),
      },
      badges: [],
      windows: credits.windows.map((window) => ({
        key: `${window.kind}:${window.id}`,
        label: workBuddyCreditWindowLabel(window, input.messages),
        percent: window.remainingPercent,
        resetsInMs: readCodexQuotaWindow(window, now).resetsInMs,
        balanceLabel: window.balance
          ? formatQuotaCreditBalance(window.balance, format, input.messages)
          : undefined,
      })),
      accounts: [],
    };
  }
  const magpie = magpieQuotaSummary(source);
  const inferredDriver =
    quotaAccounts
      .map((account) => account.providerInstanceId?.trim() ?? null)
      .find((id): id is string => id !== null && CANONICAL_HTTP_QUOTA_DRIVERS.has(id)) ?? null;
  const accounts: UnifiedQuotaAccountItem[] = quotaAccounts.map((account) => {
    const readings = account.windows.map((window) => readCodexQuotaWindow(window, now));
    const minRemaining =
      readings.length > 0 ? Math.min(...readings.map((reading) => reading.remainingPercent)) : null;
    const exhausted = readings.some((reading) => reading.exhausted);
    return {
      key: account.id,
      name: account.label,
      identityLabel: account.providerInstanceId,
      plan: null,
      usable: !exhausted,
      dotTone: exhausted ? "unavailable" : quotaRemainingTone(minRemaining),
      statusLabel: exhausted ? t("Exhausted") : t("Ready"),
      isErrorStatus: exhausted,
      windows: readings.map((reading) => ({
        key: `${reading.kind}:${reading.id}`,
        label: formatUnifiedQuotaWindowLabel(reading, inferredDriver ?? "http", t),
        percent: reading.remainingPercent,
        resetsInMs: reading.resetsInMs,
      })),
      detailTarget: magpie ? { quotaSourceKey: input.key } : undefined,
    };
  });

  // Aggregate windows across HTTP source accounts by key when there are multiple accounts.
  const windowGroups = new Map<
    string,
    { label: string; percents: number[]; soonestResetMs: number | null }
  >();
  for (const account of accounts) {
    for (const window of account.windows) {
      if (window.percent === null) continue;
      const existing = windowGroups.get(window.key);
      if (existing) {
        existing.percents.push(window.percent);
        if (
          window.resetsInMs !== null &&
          (existing.soonestResetMs === null || window.resetsInMs < existing.soonestResetMs)
        ) {
          existing.soonestResetMs = window.resetsInMs;
        }
      } else {
        windowGroups.set(window.key, {
          label: window.label,
          percents: [window.percent],
          soonestResetMs: window.resetsInMs,
        });
      }
    }
  }
  const windows: UnifiedQuotaWindowItem[] = [...windowGroups.entries()].map(([key, group]) => ({
    key,
    label: group.label,
    percent: Math.round(
      group.percents.reduce((sum, value) => sum + value, 0) / group.percents.length,
    ),
    resetsInMs: group.soonestResetMs,
  }));

  const usableCount = accounts.filter((account) => account.usable).length;
  const badges: UnifiedQuotaBadge[] =
    accounts.length >= 2
      ? [
          { text: t("{count} accounts", { count: accounts.length }), tone: "muted" },
          {
            text: t("{usable}/{total} ready", { usable: usableCount, total: accounts.length }),
            tone: usableCount > 0 ? "muted" : "critical",
          },
        ]
      : [{ text: t("External source"), tone: "muted" }];

  return {
    id: `http-source:${input.key}`,
    driver: inferredDriver,
    title: magpie ? t("Codex account pool") : input.label,
    ...(magpie ? { magpie: magpieCounts(magpie.summary) } : {}),
    badges,
    windows,
    accounts,
  };
}
