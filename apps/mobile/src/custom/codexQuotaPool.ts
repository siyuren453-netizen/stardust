import {
  DEFAULT_MODEL_FALLBACK_CHAINS,
  DEFAULT_SERVER_SETTINGS,
  isCodexQuotaPoolEligibleProvider,
  isProviderAvailable,
  resolveProviderInstanceEnabled,
  type ModelFallbackChains,
  type ModelSelection,
  type ProviderInstanceConfig,
  type ProviderInstanceId,
  type ProviderUsageAccessStatus,
  type RunId,
  type ServerProvider,
  type ServerProviderUsageLimits,
  type ServerProviderUsageWindow,
  type ServerSettings,
} from "@t3tools/contracts";
import { resolveProviderInstanceDisplayName } from "@t3tools/client-runtime/state/provider-instance-display";
import {
  displayLimitWindows,
  remainingPercent,
  type LimitAccount,
  type LimitPool,
  type LimitPoolWindow,
} from "@t3tools/shared/usageLimits";
import { msg, useLocale, useMessages } from "gt-react-native";

import { quotaWindowDayCopy } from "../i18n/quotaWindowCopy";

export const CODEX_QUOTA_POOL_GROUP_KEY = "__codex_quota_pool__";
export const CODEX_QUOTA_POOL_THRESHOLDS = [80, 85, 90, 95, 100] as const;
export const CODEX_QUOTA_POOL_FRESH_MS = 30 * 60_000;
const CODEX_BOTTLENECK_TIE_BAND_PERCENT = 5;

const CODEX_POOL_ZH_CN = {
  ...quotaWindowDayCopy,
  "Codex (Smart Quota Pool · Auto-switch)": "Codex（智能额度池 · 自动切号）",
  "Codex Smart Quota Pool": "Codex 智能额度池",
  "Codex auto-switch": "Codex 智能切号",
  "Quota pool & fallback": "智能额度池与回退",
  "Smart pool": "智能池",
  "Smart pool · {threshold}%": "智能额度池 · 阈值 {threshold}%",
  "Smart pool · When empty": "智能额度池 · 用完再切",
  "Auto-switch off": "智能切号已关闭",
  "Auto-switch · {threshold}%": "自动切号 · 阈值 {threshold}%",
  "Auto-switch · When empty": "自动切号 · 用完再切",
  "{usable}/{total} ready": "{usable}/{total} 可用",
  "{count} accounts": "{count} 个账号",
  "Inspect accounts ({count})": "展开单号状态（{count} 个账号）",
  "Hide accounts": "收起单号状态",
  "Tap an available account to use it directly": "点按可用账号可直接指定使用",
  "Primary account": "当前主用",
  Active: "当前",
  Ready: "可用",
  Exhausted: "额度用完",
  Unavailable: "不可用",
  "Outside pool": "未参与轮换",
  "Sign-in expired": "登录已失效",
  "Not signed in": "未登录",
  "Credits exhausted": "余额已用完",
  "Spending limit reached": "已达支出上限",
  "Rate limit reached": "请求太频繁",
  "Using workspace credits": "使用余额",
  "Refresh due": "待刷新",
  "No quota data": "暂无额度数据",
  "5h": "5 小时",
  Weekly: "每周",
  Monthly: "每月",
  Daily: "今日",
  Overall: "总用量",
  "Cursor Models": "Cursor 模型",
  "Other Models": "第三方模型",
  "Claude / GPT (shared)": "Claude / GPT 共享",
  "External source": "外部额度源",
  "Running low": "偏少",
  "Almost out": "快用完",
  "Antigravity (Gemini)": "Antigravity (Gemini)",
  "5h {percent}%": "5h {percent}%",
  "Wk {percent}%": "周 {percent}%",
  "Resets in {duration}": "{duration}后重置",
  "Resets soon": "即将重置",
  "{days}d {hours}h": "{days}天{hours}小时",
  "{days}d": "{days}天",
  "{hours}h {minutes}m": "{hours}小时{minutes}分",
  "{hours}h": "{hours}小时",
  "{minutes}m": "{minutes}分钟",
  "<1m": "不到1分钟",
  "Switched to {to}": "已自动切到 {to}",
  "{from} reached quota or rate limit": "{from} 额度用完或触发限流，已自动续接对话",
  "{from} reached switch threshold": "{from} 达到切号阈值，已自动换用额度更充足的账号",
  "Dismiss Codex switch notice": "关闭自动切号提示",
  "Codex smart account pool": "Codex 智能额度池 / 自动切号",
  "When a Codex account runs low or hits a limit, automatically switch to another pooled account with more remaining quota (including background tasks).":
    "当 Codex 账号额度将耗尽或触发限流时，自动切换至池内额度更充足的账号继续对话（含后台任务）。",
  "Switch threshold": "提前切号阈值",
  "Switch to another account before starting a new turn once usage reaches this limit.":
    "当前账号用量达到阈值后，新一轮任务将优先切到剩余额度更高的池内账号。",
  "When empty": "用完再切",
  "Pooled Codex accounts": "池内 Codex 账号状态",
  "No enabled Codex accounts in this environment.": "当前环境暂无已启用的 Codex 账号。",
  "Add at least 2 enabled Codex accounts to enable smart multi-account switching.":
    "再添加 1 个以上已启用的 Codex 账号即可启用多号自动轮换。",
  "Auto-switch on quota or capacity limit": "额度用完或模型满载时自动切换",
  "Retries the current message on quota limits or model capacity errors. Capacity errors try backup models on the same account first, then backup providers.":
    "遇到额度耗尽、限流或单模型满载时自动重试当前消息并保留上下文。单模型满载优先同账号切备用模型，耗尽后再切备用通道。",
  "Model fallback chains": "模型满载回退链",
  "When a model is at capacity or rate-limited, automatically try backup models on the same account in order.":
    "单模型满载或限流时，优先在当前账号按顺序尝试备用模型；模型链耗尽后再切备用通道。",
  "Active fallback rules": "当前生效的回退规则",
  "No active model fallback rules": "当前未启用任何模型回退链",
  Default: "默认",
  "Source model": "源模型",
  "Restore default": "恢复默认",
  "Backup models": "备用模型顺序",
  "No backup models configured": "尚未设置备用模型",
  "Add from catalog": "从模型列表添加",
  "Custom model slug (e.g. gpt-6.1-terra)": "手动输入模型标识，如 gpt-6.1-terra",
  Add: "添加",
  "Provider fallback order": "备用通道回退顺序",
  "Set backup provider instances to try in order when the current provider runs out of quota or capacity.":
    "为当前通道配置备用通道顺序；若同模型不可用，将使用备用通道的默认模型。",
  "Source provider": "当前通道",
  "No backup providers configured": "尚未配置备用通道",
  "Add backup provider": "添加备用通道",
  "Usage-based": "按量计费",
  "No providers available in this environment.": "当前环境暂无可用通道。",
  "Select a connected environment.": "请选择一个已连接的环境。",
  "Read-only permissions": "只读权限",
  "This session can view {environment}''s quota pool settings but cannot modify them.":
    "当前连接仅可查看 {environment} 的额度池设置，无法修改。",
  "Managed by {organization}.": "由 {organization} 统一策略管理。",
  "Move up": "上移",
  "Move down": "下移",
  Remove: "移除",
  "Could not save settings": "无法保存设置",
  Environment: "环境",
  All: "全部",
  Favorites: "收藏",
  "Pinned favorites": "常用收藏",
  "Current model": "当前模型",
  "Tap a model to switch right away": "点按模型即刻切换",
  "Refresh limits": "刷新额度",
  "Refreshing…": "刷新中…",
  "Updated just now": "刚刚更新",
  "Updated at {time}": "更新于 {time}",
  "Pull or tap to refresh live limits": "下拉或点右侧按钮刷新实时额度",
  "Refresh failed": "刷新失败，显示上次数据",
} as const satisfies Record<string, string>;

export type CodexQuotaPoolCopyKey = keyof typeof CODEX_POOL_ZH_CN;
export type CodexQuotaPoolTranslator = (
  key: CodexQuotaPoolCopyKey,
  values?: Readonly<Record<string, unknown>>,
) => string;

export function isChineseLocale(locale: string | null | undefined): boolean {
  return typeof locale === "string" && locale.trim().toLowerCase().startsWith("zh");
}

function interpolateTemplate(template: string, values?: Readonly<Record<string, unknown>>): string {
  const unescaped = template.replace(/''/g, "'");
  if (!values) return unescaped;
  return unescaped.replace(/\{([A-Za-z0-9_]+)\}/g, (placeholder, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : placeholder,
  );
}

export function codexQuotaPoolText(
  key: CodexQuotaPoolCopyKey,
  values?: Readonly<Record<string, unknown>>,
  locale = "zh-CN",
): string {
  const template = isChineseLocale(locale) ? CODEX_POOL_ZH_CN[key] : key;
  return interpolateTemplate(template, values);
}

export function useCodexQuotaPoolText(): CodexQuotaPoolTranslator {
  const locale = useLocale();
  const zh = isChineseLocale(locale);
  const resolve = useMessages();
  return (key, values) => {
    if (key === "Running low") return resolve(msg("Running low"));
    if (key === "Almost out") return resolve(msg("Almost out"));
    return codexQuotaPoolText(key, values, zh ? "zh-CN" : "en");
  };
}

export function formatCodexResetDuration(ms: number, t: CodexQuotaPoolTranslator): string {
  if (!Number.isFinite(ms) || ms <= 0) return t("Resets soon");
  const totalMinutes = Math.floor(ms / 60_000);
  if (totalMinutes < 1) return t("<1m");
  const days = Math.floor(totalMinutes / (24 * 60));
  const hours = Math.floor((totalMinutes % (24 * 60)) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) {
    return hours > 0 ? t("{days}d {hours}h", { days, hours }) : t("{days}d", { days });
  }
  if (hours > 0) {
    return minutes > 0 ? t("{hours}h {minutes}m", { hours, minutes }) : t("{hours}h", { hours });
  }
  return t("{minutes}m", { minutes });
}

export type QuotaRemainingTone = "healthy" | "warning" | "critical" | "unavailable";

export function quotaRemainingTone(remaining: number | null): QuotaRemainingTone {
  if (remaining === null || !Number.isFinite(remaining)) return "unavailable";
  if (remaining <= 10) return "critical";
  if (remaining <= 30) return "warning";
  return "healthy";
}

type BlockedAccessStatus = Exclude<ProviderUsageAccessStatus, "allowed">;

const BLOCKED_QUOTA_COPY: Record<BlockedAccessStatus, CodexQuotaPoolCopyKey> = {
  creditsDepleted: "Credits exhausted",
  spendLimitReached: "Spending limit reached",
  rateLimitReached: "Rate limit reached",
  restricted: "Unavailable",
};

export function codexAccountBlockReason(
  limits: ServerProviderUsageLimits | undefined,
): CodexQuotaPoolCopyKey | undefined {
  const status = limits?.access?.status;
  if (status !== undefined && status !== "allowed") {
    return BLOCKED_QUOTA_COPY[status];
  }
  if (limits?.zeroSpendCap === true) {
    return BLOCKED_QUOTA_COPY.spendLimitReached;
  }
  return undefined;
}

export type CodexAccountAuthIssueKey = "Sign-in expired" | "Not signed in";

const AUTH_ISSUE_COPY = {
  expired: "Sign-in expired",
  signedOut: "Not signed in",
} as const satisfies Record<string, CodexAccountAuthIssueKey>;

export function codexAccountAuthIssue(
  provider: Pick<ServerProvider, "auth" | "message"> | undefined,
): CodexAccountAuthIssueKey | undefined {
  if (provider?.auth.status !== "unauthenticated") return undefined;
  if (
    provider.auth.email?.trim() ||
    /\b(?:expired|revoked|invalidated)\b/i.test(provider.message ?? "")
  ) {
    return AUTH_ISSUE_COPY.expired;
  }
  return AUTH_ISSUE_COPY.signedOut;
}

const LEADING_CODEX_PREFIX_RE = /^(?:codex|chatgpt)\s*[·•:\-|]\s*/i;
const TRAILING_PARENS_RE = /\s*[（(]([^()（）]+)[）)]\s*$/;
const PLAN_TOKEN_RE = /\b(Business|Plus|Pro(?:\s+\d+)?|Max|Team|Ultra|Enterprise|Free|Go)\b/i;
const PLAN_OR_SPEED_TOKEN_RE =
  /^(?:chatgpt|business|team|plus|pro|max|ultra|enterprise|free|go|plan|personal|work|fast|ultrafast|standard|slow|priority|turbo|speed|auto|codex|subscription|\d+(?:\.\d+)?x)$/i;
const PLAN_TIER_WITH_NUMBER_RE = /\b(?:pro|max|plus|ultra)\s+\d+\b/gi;
const TRAILING_SPEED_SUFFIX_RE = /\s*[·•|/]\s*(?:Fast|Slow|Standard|Priority)\s*$/i;

function isPlanOrSpeedMeta(content: string): boolean {
  const normalized = content.replace(PLAN_TIER_WITH_NUMBER_RE, "pro");
  const parts = normalized
    .split(/[·•,/|\-\s]+/)
    .map((part) => part.trim())
    .filter(Boolean);
  return parts.length > 0 && parts.every((part) => PLAN_OR_SPEED_TOKEN_RE.test(part));
}

function normalizePlanToken(raw: string | undefined): string | null {
  if (!raw) return null;
  const match = PLAN_TOKEN_RE.exec(raw);
  if (!match?.[1]) return null;
  return match[1]
    .split(/\s+/)
    .map((part) => (part[0] ? part[0].toUpperCase() + part.slice(1).toLowerCase() : part))
    .join(" ");
}

/** Strips redundant "Codex ·" prefixes and "(Business · Fast)" tags for compact mobile labels. */
export function compactCodexAccountName(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return raw;
  let next = trimmed.replace(LEADING_CODEX_PREFIX_RE, "").trim();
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

export interface CodexAccountIdentity {
  readonly name: string;
  readonly plan: string | null;
  readonly fullName: string;
}

export function formatCodexAccountIdentity(input: {
  readonly displayName?: string | null | undefined;
  readonly email?: string | null | undefined;
  readonly plan?: string | null | undefined;
  readonly fallbackKey: string;
}): CodexAccountIdentity {
  const rawDisplay = input.displayName?.trim() || "";
  const rawEmailPrefix = input.email?.trim().split("@")[0] || "";
  const fullName = rawDisplay || input.email?.trim() || input.fallbackKey;
  const base = rawDisplay || rawEmailPrefix || input.fallbackKey;
  let planFromName: string | null = null;
  const trailingParens = TRAILING_PARENS_RE.exec(base);
  if (trailingParens?.[1] && isPlanOrSpeedMeta(trailingParens[1])) {
    planFromName = normalizePlanToken(trailingParens[1]);
  }
  const name = compactCodexAccountName(base);
  const plan = planFromName ?? normalizePlanToken(input.plan ?? undefined);
  return { name, plan, fullName };
}

export interface CodexQuotaWindowReading {
  readonly id: string;
  readonly kind: ServerProviderUsageWindow["kind"];
  readonly label: string;
  readonly remainingPercent: number;
  readonly usedPercent: number;
  readonly exhausted: boolean;
  readonly resetsInMs: number | null;
  readonly resetsAt?: string | undefined;
  readonly windowDurationMins?: number | undefined;
}

export function readCodexQuotaWindow(
  window: ServerProviderUsageWindow,
  now: number,
): CodexQuotaWindowReading {
  const resetAt = window.resetsAt === undefined ? Number.NaN : Date.parse(window.resetsAt);
  const resetValid = Number.isFinite(resetAt);
  if (resetValid && resetAt <= now) {
    return {
      id: window.id,
      kind: window.kind,
      label: window.label,
      remainingPercent: 100,
      usedPercent: 0,
      exhausted: false,
      resetsInMs: null,
      resetsAt: window.resetsAt,
    };
  }
  const remaining = remainingPercent(window);
  const used = Math.max(0, Math.min(100, Math.round(window.usedPercent)));
  return {
    id: window.id,
    kind: window.kind,
    label: window.label,
    remainingPercent: remaining,
    usedPercent: used,
    exhausted: used >= 100,
    resetsInMs: resetValid ? resetAt - now : null,
    resetsAt: window.resetsAt,
    ...(window.windowDurationMins !== undefined
      ? { windowDurationMins: window.windowDurationMins }
      : {}),
  };
}

export interface CodexPoolAccountStatus {
  readonly provider: ServerProvider;
  readonly instanceId: ProviderInstanceId;
  readonly identity: CodexAccountIdentity;
  readonly available: boolean;
  readonly usable: boolean;
  readonly active: boolean;
  readonly inPool: boolean;
  readonly authIssue: CodexAccountAuthIssueKey | undefined;
  readonly blocked: CodexQuotaPoolCopyKey | undefined;
  readonly exhausted: boolean;
  readonly usingCredits: boolean;
  readonly needsRefresh: boolean;
  readonly windows: ReadonlyArray<CodexQuotaWindowReading>;
  readonly sessionWindow: CodexQuotaWindowReading | null;
  readonly weeklyWindow: CodexQuotaWindowReading | null;
  readonly bottleneckRemainingPercent: number | null;
  readonly soonestResetMs: number | null;
  readonly resetCredits: number | undefined;
}

const CODEX_PLAN_WEIGHT: Readonly<Record<string, number>> = {
  "ChatGPT Plus Subscription": 1,
  "ChatGPT Pro 100 Subscription": 5,
  "ChatGPT Pro 200 Subscription": 20,
};

function isLimitsFresh(
  limits: ServerProviderUsageLimits | undefined,
  now: number,
  connected: boolean,
): boolean {
  if (!connected || !limits || limits.unavailable !== undefined) return false;
  const checkedAt = Date.parse(limits.checkedAt);
  return Number.isFinite(checkedAt) && now - checkedAt <= CODEX_QUOTA_POOL_FRESH_MS;
}

export function evaluateCodexAccountQuota(
  provider: ServerProvider,
  now: number,
  options?: {
    readonly activeInstanceId?: ProviderInstanceId | null | undefined;
    readonly groupKey?: string | undefined;
    readonly connected?: boolean | undefined;
  },
): CodexPoolAccountStatus {
  const connected = options?.connected ?? true;
  const limits = provider.usageLimits;
  const authIssue = codexAccountAuthIssue(provider);
  const blocked = authIssue ? undefined : codexAccountBlockReason(limits);
  const available =
    connected &&
    provider.enabled &&
    provider.installed &&
    provider.auth.status === "authenticated" &&
    isProviderAvailable(provider);
  const reportedWindows = limits?.unavailable === undefined ? (limits?.windows ?? []) : [];
  const planWindows = reportedWindows.filter(
    (window) => window.kind === "session" || window.kind === "weekly",
  );
  const relevantWindows =
    planWindows.length > 0
      ? planWindows
      : reportedWindows.filter((window) => window.id !== "individual");
  const fresh = isLimitsFresh(limits, now, connected);
  const needsRefresh =
    available &&
    !blocked &&
    relevantWindows.some((window) => {
      const resetAt = window.resetsAt === undefined ? Number.NaN : Date.parse(window.resetsAt);
      return Number.isFinite(resetAt) && resetAt <= now;
    });
  const readings =
    available && !authIssue && !blocked
      ? relevantWindows
          .filter((window) => Number.isFinite(window.usedPercent))
          .map((window) => readCodexQuotaWindow(window, now))
      : [];
  const planExhausted = readings.some((reading) => reading.exhausted);
  const usingCredits = planExhausted && limits?.canUseCredits === true;
  const exhausted = limits?.zeroSpendCap === true || (planExhausted && !usingCredits);
  const sessionWindow = readings.find((reading) => reading.kind === "session") ?? null;
  const weeklyWindow = readings.find((reading) => reading.kind === "weekly") ?? null;

  let bottleneckRemainingPercent: number | null = null;
  let soonestResetMs: number | null = null;
  if (limits?.zeroSpendCap === true || blocked !== undefined) {
    bottleneckRemainingPercent = 0;
  } else if (readings.length > 0) {
    bottleneckRemainingPercent = Math.min(...readings.map((reading) => reading.remainingPercent));
    for (const reading of readings) {
      if (
        reading.resetsInMs !== null &&
        (soonestResetMs === null || reading.resetsInMs < soonestResetMs)
      ) {
        soonestResetMs = reading.resetsInMs;
      }
    }
  }

  const active =
    options?.activeInstanceId !== undefined &&
    options.activeInstanceId !== null &&
    provider.instanceId === options.activeInstanceId;
  const inPool =
    options?.groupKey === undefined ||
    active ||
    provider.continuation?.groupKey === options.groupKey;
  const usable = available && !authIssue && !blocked && !exhausted;

  return {
    provider,
    instanceId: provider.instanceId,
    identity: formatCodexAccountIdentity({
      displayName: provider.displayName,
      email: provider.auth.email,
      plan: provider.auth.label,
      fallbackKey: provider.instanceId,
    }),
    available,
    usable,
    active,
    inPool,
    authIssue,
    blocked,
    exhausted,
    usingCredits,
    needsRefresh,
    windows: readings,
    sessionWindow,
    weeklyWindow,
    bottleneckRemainingPercent,
    soonestResetMs,
    resetCredits: fresh ? limits?.resetCredits?.availableCount : undefined,
  };
}

export interface CodexQuotaPoolSummary {
  readonly enabled: boolean;
  readonly threshold: number;
  readonly isPooled: boolean;
  readonly totalCount: number;
  readonly availableCount: number;
  readonly usableCount: number;
  readonly activeInstanceId: ProviderInstanceId | null;
  readonly sessionRemainingPercent: number | null;
  readonly sessionResetsInMs: number | null;
  readonly weeklyRemainingPercent: number | null;
  readonly weeklyResetsInMs: number | null;
  readonly bottleneckRemainingPercent: number | null;
  readonly poolAuthIssue: CodexAccountAuthIssueKey | undefined;
  readonly accounts: ReadonlyArray<CodexPoolAccountStatus>;
}

function aggregatePooledWindow(
  accounts: ReadonlyArray<CodexPoolAccountStatus>,
  kind: "session" | "weekly",
): { readonly remainingPercent: number | null; readonly resetsInMs: number | null } {
  const entries: Array<{
    readonly reading: CodexQuotaWindowReading;
    readonly plan: string | undefined;
  }> = [];
  for (const account of accounts) {
    if (!account.inPool || !account.usable) continue;
    const reading = kind === "session" ? account.sessionWindow : account.weeklyWindow;
    if (!reading) continue;
    entries.push({ reading, plan: account.provider.auth.label });
  }
  if (entries.length === 0) {
    return { remainingPercent: null, resetsInMs: null };
  }
  const capacities = entries.map((entry) =>
    entry.plan ? CODEX_PLAN_WEIGHT[entry.plan] : undefined,
  );
  const usePlanWeights = capacities.every((value): value is number => value !== undefined);
  let totalWeight = 0;
  let weightedRemaining = 0;
  let soonestResetMs: number | null = null;
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]!;
    const weight = usePlanWeights ? capacities[i]! : 1;
    totalWeight += weight;
    weightedRemaining += entry.reading.remainingPercent * weight;
    if (
      entry.reading.resetsInMs !== null &&
      (soonestResetMs === null || entry.reading.resetsInMs < soonestResetMs)
    ) {
      soonestResetMs = entry.reading.resetsInMs;
    }
  }
  return {
    remainingPercent: totalWeight > 0 ? Math.round(weightedRemaining / totalWeight) : null,
    resetsInMs: soonestResetMs,
  };
}

export function isCodexQuotaPoolEnabled(
  settings: Pick<ServerSettings, "codexQuotaPoolEnabled"> | null | undefined,
): boolean {
  return settings?.codexQuotaPoolEnabled ?? DEFAULT_SERVER_SETTINGS.codexQuotaPoolEnabled;
}

export function buildCodexQuotaPoolSummary(input: {
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly settings?:
    | Pick<ServerSettings, "codexQuotaPoolEnabled" | "codexQuotaPoolThreshold">
    | null
    | undefined;
  readonly activeInstanceId?: ProviderInstanceId | null | undefined;
  readonly now: number;
  readonly connected?: boolean | undefined;
}): CodexQuotaPoolSummary | null {
  const codexProviders = input.providers.filter((provider) =>
    isCodexQuotaPoolEligibleProvider(provider),
  );
  if (codexProviders.length === 0) return null;

  const enabled = isCodexQuotaPoolEnabled(input.settings);
  const threshold =
    input.settings?.codexQuotaPoolThreshold ?? DEFAULT_SERVER_SETTINGS.codexQuotaPoolThreshold;
  const activeProvider =
    input.activeInstanceId !== null && input.activeInstanceId !== undefined
      ? codexProviders.find((provider) => provider.instanceId === input.activeInstanceId)
      : undefined;
  const groupKey = activeProvider?.continuation?.groupKey;

  const evaluated = codexProviders.map((provider) =>
    evaluateCodexAccountQuota(provider, input.now, {
      activeInstanceId: activeProvider?.instanceId,
      groupKey,
      connected: input.connected,
    }),
  );

  // Hermes lacks Array#toSorted; copy before sorting.
  const accounts = [...evaluated].sort((left, right) => {
    if (left.usable !== right.usable) return Number(right.usable) - Number(left.usable);
    if (left.active !== right.active) return Number(right.active) - Number(left.active);
    const leftRem = left.bottleneckRemainingPercent ?? -1;
    const rightRem = right.bottleneckRemainingPercent ?? -1;
    if (leftRem !== rightRem) return rightRem - leftRem;
    return left.identity.name.localeCompare(right.identity.name);
  });

  const session = aggregatePooledWindow(accounts, "session");
  const weekly = aggregatePooledWindow(accounts, "weekly");
  const availableCount = accounts.filter((account) => account.available).length;
  const usableCount = accounts.filter((account) => account.usable).length;
  const poolAuthIssue =
    accounts.length > 0 && accounts.every((account) => account.authIssue !== undefined)
      ? accounts.some((account) => account.authIssue === "Sign-in expired")
        ? ("Sign-in expired" as const)
        : ("Not signed in" as const)
      : undefined;

  const remainingCandidates = [session.remainingPercent, weekly.remainingPercent].filter(
    (value): value is number => value !== null,
  );
  const bottleneckRemainingPercent =
    remainingCandidates.length > 0 ? Math.min(...remainingCandidates) : null;

  return {
    enabled,
    threshold,
    isPooled: enabled && codexProviders.length >= 2,
    totalCount: accounts.length,
    availableCount,
    usableCount,
    activeInstanceId: activeProvider?.instanceId ?? null,
    sessionRemainingPercent: session.remainingPercent,
    sessionResetsInMs: session.resetsInMs,
    weeklyRemainingPercent: weekly.remainingPercent,
    weeklyResetsInMs: weekly.resetsInMs,
    bottleneckRemainingPercent,
    poolAuthIssue,
    accounts,
  };
}

/** Selects the best pooled Codex instance matching server smart-switch health ordering. */
export function pickBestCodexPoolInstance(input: {
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly candidateInstanceIds: ReadonlyArray<ProviderInstanceId>;
  readonly activeInstanceId?: ProviderInstanceId | null | undefined;
  readonly preferredInstanceId?: ProviderInstanceId | null | undefined;
  readonly threshold?: number | undefined;
  readonly now: number;
}): ProviderInstanceId | null {
  if (input.candidateInstanceIds.length === 0) return null;
  const providerById = new Map(input.providers.map((provider) => [provider.instanceId, provider]));
  const eligibleCandidateIds = input.candidateInstanceIds.filter((instanceId) => {
    const provider = providerById.get(instanceId);
    return provider === undefined || isCodexQuotaPoolEligibleProvider(provider);
  });
  if (eligibleCandidateIds.length === 0) return null;
  const candidateSet = new Set(eligibleCandidateIds);
  const threshold = input.threshold ?? DEFAULT_SERVER_SETTINGS.codexQuotaPoolThreshold;

  const evaluate = (instanceId: ProviderInstanceId): CodexPoolAccountStatus | null => {
    const provider = providerById.get(instanceId);
    if (!provider || !isCodexQuotaPoolEligibleProvider(provider)) return null;
    return evaluateCodexAccountQuota(provider, input.now, {
      activeInstanceId: input.activeInstanceId,
    });
  };

  if (input.preferredInstanceId && candidateSet.has(input.preferredInstanceId)) {
    const preferred = evaluate(input.preferredInstanceId);
    if (!preferred || preferred.usable) {
      return input.preferredInstanceId;
    }
  }

  if (input.activeInstanceId && candidateSet.has(input.activeInstanceId)) {
    const active = evaluate(input.activeInstanceId);
    if (active && active.usable) {
      const remaining = active.bottleneckRemainingPercent;
      const underThreshold = remaining === null || threshold === 100 || 100 - remaining < threshold;
      if (underThreshold) {
        return input.activeInstanceId;
      }
    }
  }

  const statuses = eligibleCandidateIds
    .map((instanceId, order) => ({ instanceId, order, status: evaluate(instanceId) }))
    .filter((entry) => entry.status !== null && entry.status.usable);

  if (statuses.length === 0) {
    return input.activeInstanceId && candidateSet.has(input.activeInstanceId)
      ? input.activeInstanceId
      : (eligibleCandidateIds[0] ?? null);
  }

  const known = statuses.filter(
    (entry) =>
      entry.status!.bottleneckRemainingPercent !== null &&
      entry.status!.bottleneckRemainingPercent > 0,
  );
  if (known.length > 0) {
    const maxRemaining = Math.max(
      ...known.map((entry) => entry.status!.bottleneckRemainingPercent ?? 0),
    );
    const bandFloor = maxRemaining - CODEX_BOTTLENECK_TIE_BAND_PERCENT;
    const ordered = [...known].sort((left, right) => {
      const leftRem = left.status!.bottleneckRemainingPercent ?? -1;
      const rightRem = right.status!.bottleneckRemainingPercent ?? -1;
      const leftInBand = leftRem >= bandFloor;
      const rightInBand = rightRem >= bandFloor;
      if (leftInBand !== rightInBand) return Number(rightInBand) - Number(leftInBand);
      if (leftInBand && rightInBand) {
        const leftReset = left.status!.soonestResetMs ?? Number.POSITIVE_INFINITY;
        const rightReset = right.status!.soonestResetMs ?? Number.POSITIVE_INFINITY;
        if (leftReset !== rightReset) return leftReset - rightReset;
      }
      if (leftRem !== rightRem) return rightRem - leftRem;
      return left.order - right.order;
    });
    return ordered[0]!.instanceId;
  }

  const creditOverage = statuses.find((entry) => entry.status!.usingCredits);
  if (creditOverage) return creditOverage.instanceId;

  return statuses[0]!.instanceId;
}

export interface PooledModelOptionLike {
  readonly key: string;
  readonly providerKey: string;
  readonly providerLabel: string;
  readonly providerDriver: string;
  readonly isUnavailable?: boolean | undefined;
  readonly isHidden?: boolean | undefined;
  readonly selection: {
    readonly instanceId: ProviderInstanceId;
    readonly model: string;
  };
}

export interface PooledProviderGroupLike<TModel extends PooledModelOptionLike> {
  readonly providerKey: string;
  readonly providerLabel: string;
  readonly models: ReadonlyArray<TModel>;
}

export interface CollapsedCodexGroupsResult<
  TModel extends PooledModelOptionLike,
  TGroup extends PooledProviderGroupLike<TModel>,
> {
  readonly groups: ReadonlyArray<TGroup>;
  readonly isPooled: boolean;
  readonly pooledCodexInstanceIds: ReadonlySet<ProviderInstanceId>;
  readonly pooledFavoriteKeys: ReadonlySet<string>;
  readonly favoriteInstanceIdsBySlug: ReadonlyMap<string, ReadonlyArray<ProviderInstanceId>>;
  readonly representativeInstanceId: ProviderInstanceId | undefined;
}

/**
 * Collapses >= 2 Codex provider groups into one unified Smart Quota Pool section
 * while preserving real `${instanceId}:${model}` keys on every model row.
 */
export function collapseCodexProviderGroups<
  TModel extends PooledModelOptionLike,
  TGroup extends PooledProviderGroupLike<TModel>,
>(input: {
  readonly groups: ReadonlyArray<TGroup>;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly settings?:
    | Pick<ServerSettings, "codexQuotaPoolEnabled" | "codexQuotaPoolThreshold">
    | null
    | undefined;
  readonly activeSelection?: Pick<ModelSelection, "instanceId" | "model"> | null | undefined;
  readonly preferredCodexInstanceId?: ProviderInstanceId | null | undefined;
  readonly favoriteKeys: ReadonlySet<string>;
  readonly now: number;
  readonly poolLabel: string;
}): CollapsedCodexGroupsResult<TModel, TGroup> {
  const eligibleCodexIds = new Set<ProviderInstanceId>(
    input.providers
      .filter((provider) => isCodexQuotaPoolEligibleProvider(provider))
      .map((provider) => provider.instanceId),
  );
  const isEligibleCodexGroup = (group: TGroup): boolean => {
    const firstModel = group.models[0];
    return (
      firstModel !== undefined &&
      firstModel.providerDriver === "codex" &&
      eligibleCodexIds.has(firstModel.selection.instanceId)
    );
  };
  const codexGroups = input.groups.filter(isEligibleCodexGroup);
  const enabled = isCodexQuotaPoolEnabled(input.settings);
  if (!enabled || codexGroups.length < 2) {
    return {
      groups: input.groups,
      isPooled: false,
      pooledCodexInstanceIds: new Set(),
      pooledFavoriteKeys: input.favoriteKeys,
      favoriteInstanceIdsBySlug: new Map(),
      representativeInstanceId: codexGroups[0]?.models[0]?.selection.instanceId,
    };
  }

  const pooledCodexInstanceIds = new Set<ProviderInstanceId>();
  const candidatesBySlug = new Map<string, TModel[]>();
  const slugOrder: string[] = [];
  for (const group of codexGroups) {
    for (const model of group.models) {
      pooledCodexInstanceIds.add(model.selection.instanceId);
      const slug = model.selection.model;
      const existing = candidatesBySlug.get(slug);
      if (existing) {
        existing.push(model);
      } else {
        slugOrder.push(slug);
        candidatesBySlug.set(slug, [model]);
      }
    }
  }

  const favoriteInstanceIdsBySlug = new Map<string, ProviderInstanceId[]>();
  for (const group of codexGroups) {
    for (const model of group.models) {
      if (!input.favoriteKeys.has(model.key)) continue;
      const slug = model.selection.model;
      const list = favoriteInstanceIdsBySlug.get(slug);
      if (list) {
        if (!list.includes(model.selection.instanceId)) list.push(model.selection.instanceId);
      } else {
        favoriteInstanceIdsBySlug.set(slug, [model.selection.instanceId]);
      }
    }
  }

  const threshold =
    input.settings?.codexQuotaPoolThreshold ?? DEFAULT_SERVER_SETTINGS.codexQuotaPoolThreshold;
  const unifiedModels: TModel[] = [];
  const pooledFavoriteKeys = new Set(input.favoriteKeys);

  for (const slug of slugOrder) {
    const candidates = candidatesBySlug.get(slug) ?? [];
    if (candidates.length === 0) continue;

    const usable = candidates.filter(
      (candidate) => !candidate.isUnavailable && !candidate.isHidden,
    );
    const poolCandidates = usable.length > 0 ? usable : candidates;

    const exactPreferred =
      input.preferredCodexInstanceId !== null && input.preferredCodexInstanceId !== undefined
        ? poolCandidates.find(
            (candidate) => candidate.selection.instanceId === input.preferredCodexInstanceId,
          )
        : undefined;
    const exactActive =
      input.activeSelection && input.activeSelection.model === slug
        ? candidates.find(
            (candidate) => candidate.selection.instanceId === input.activeSelection!.instanceId,
          )
        : undefined;

    let chosen: TModel;
    if (exactPreferred) {
      chosen = exactPreferred;
    } else if (exactActive) {
      chosen = exactActive;
    } else {
      const bestInstanceId = pickBestCodexPoolInstance({
        providers: input.providers,
        candidateInstanceIds: poolCandidates.map((candidate) => candidate.selection.instanceId),
        activeInstanceId: input.activeSelection?.instanceId,
        preferredInstanceId: input.preferredCodexInstanceId,
        threshold,
        now: input.now,
      });
      chosen =
        poolCandidates.find((candidate) => candidate.selection.instanceId === bestInstanceId) ??
        poolCandidates[0]!;
    }

    unifiedModels.push({
      ...chosen,
      providerKey: CODEX_QUOTA_POOL_GROUP_KEY,
      providerLabel: input.poolLabel,
    });

    if (favoriteInstanceIdsBySlug.has(slug)) {
      pooledFavoriteKeys.add(chosen.key);
    }
  }

  const representativeInstanceId =
    pickBestCodexPoolInstance({
      providers: input.providers,
      candidateInstanceIds: [...pooledCodexInstanceIds],
      activeInstanceId: input.activeSelection?.instanceId,
      preferredInstanceId: input.preferredCodexInstanceId,
      threshold,
      now: input.now,
    }) ?? unifiedModels[0]?.selection.instanceId;

  const firstCodexGroup = codexGroups[0]!;
  const unifiedGroup: TGroup = {
    ...firstCodexGroup,
    providerKey: CODEX_QUOTA_POOL_GROUP_KEY,
    providerLabel: input.poolLabel,
    models: unifiedModels,
  };

  let inserted = false;
  const groups: TGroup[] = [];
  for (const group of input.groups) {
    if (isEligibleCodexGroup(group)) {
      if (!inserted) {
        groups.push(unifiedGroup);
        inserted = true;
      }
      continue;
    }
    groups.push(group);
  }

  return {
    groups,
    isPooled: true,
    pooledCodexInstanceIds,
    pooledFavoriteKeys,
    favoriteInstanceIdsBySlug,
    representativeInstanceId,
  };
}

export function filterRedundantCodexNotices(
  notices: ReadonlyArray<string>,
  codexAccounts: ReadonlyArray<CodexPoolAccountStatus>,
): ReadonlyArray<string> {
  if (codexAccounts.length === 0 || notices.length === 0) return notices;
  const shown = new Set<string>();
  for (const account of codexAccounts) {
    const names = [
      account.provider.displayName,
      account.identity.name,
      account.identity.fullName,
      account.provider.instanceId,
      account.provider.auth.email,
    ];
    for (const candidate of names) {
      const normalized = candidate?.trim().toLowerCase();
      if (normalized) shown.add(normalized);
    }
  }
  return notices.filter((notice) => {
    const rawSubject = (notice.split(": ", 1)[0] ?? "").trim();
    if (!rawSubject) return true;
    const strippedEnv = rawSubject.includes(" · ")
      ? rawSubject.slice(rawSubject.indexOf(" · ") + 3).trim()
      : rawSubject;
    const compacted = compactCodexAccountName(strippedEnv).toLowerCase();
    return (
      !shown.has(rawSubject.toLowerCase()) &&
      !shown.has(strippedEnv.toLowerCase()) &&
      !shown.has(compacted)
    );
  });
}

export type CodexQuotaSwitchReason = "quota_or_rate_limit" | "threshold";

export interface CodexQuotaSwitchNotice {
  readonly id: string;
  readonly fromAccountName: string;
  readonly toAccountName: string;
  readonly fromInstanceId: ProviderInstanceId | null;
  readonly toInstanceId: ProviderInstanceId | null;
  readonly reason: CodexQuotaSwitchReason;
  readonly rawMessage?: string | undefined;
}

export interface CodexQuotaSwitchRunLike {
  readonly id: RunId | string;
  readonly ordinal: number;
  readonly status?: string | undefined;
  readonly providerInstanceId: ProviderInstanceId;
  readonly modelSelection?: ModelSelection | undefined;
  readonly providerFallbackOfRunId?: RunId | string | undefined;
  readonly codexQuotaPoolFromInstanceId?: ProviderInstanceId | undefined;
}

export interface CodexQuotaSwitchTurnItemLike {
  readonly id?: string | undefined;
  readonly type: string;
  readonly runId?: RunId | string | null | undefined;
  readonly message?: string | undefined;
}

export interface CodexQuotaSwitchMessageLike {
  readonly id: string;
  readonly role?: string | undefined;
  readonly text?: string | undefined;
  readonly message?: string | undefined;
}

export interface ExtractCodexQuotaSwitchNoticeInput {
  readonly runs?: ReadonlyArray<CodexQuotaSwitchRunLike> | undefined;
  readonly turnItems?: ReadonlyArray<CodexQuotaSwitchTurnItemLike> | undefined;
  readonly messages?: ReadonlyArray<CodexQuotaSwitchMessageLike> | undefined;
  readonly providers?: ReadonlyArray<ServerProvider> | undefined;
  readonly currentModelSelection?: ModelSelection | null | undefined;
}

export interface ParsedCodexSwitchMessage {
  readonly from: string;
  readonly to: string;
  readonly quotaOrRateLimit: boolean;
}

const MODEL_SLUG_ONLY_RE = /^[a-z0-9][a-z0-9._:/-]*$/i;
const QUOTA_OR_RATE_LIMIT_RE = /额度|限流|quota|rate[\s_-]*limit|429/i;

const CODEX_SWITCH_PATTERNS: ReadonlyArray<{
  readonly pattern: RegExp;
  readonly quotaOrRateLimit: boolean;
}> = [
  {
    pattern: /^(.+?)\s*额度已用完或触发限流，已自动切到\s+(.+?)[。.]?$/,
    quotaOrRateLimit: true,
  },
  {
    pattern: /^已从\s+(.+?)\s+自动切换到\s+(.+?)[。.]?$/,
    quotaOrRateLimit: false,
  },
  {
    pattern:
      /^Quota or rate limit reached\.\s*Switched Codex accounts from\s+(.+?)\s+to\s+(.+?)\.?$/i,
    quotaOrRateLimit: true,
  },
  {
    pattern: /^Switched Codex accounts from\s+(.+?)\s+to\s+(.+?)\.?$/i,
    quotaOrRateLimit: false,
  },
];

export function parseCodexQuotaSwitchMessage(message: string): ParsedCodexSwitchMessage | null {
  const trimmed = message.trim();
  if (!trimmed) return null;
  // Capacity switches on model slugs belong to ModelFallbackBanner, not account switches.
  if (trimmed.includes("当前满载或限流")) return null;
  for (const { pattern, quotaOrRateLimit } of CODEX_SWITCH_PATTERNS) {
    const match = pattern.exec(trimmed);
    const from = match?.[1]?.trim();
    const to = match?.[2]?.trim();
    if (!from || !to || from === to) continue;
    // Skip bare model-slug switches like "gpt-6.2-sol" -> "gpt-6.1-terra".
    if (
      !quotaOrRateLimit &&
      MODEL_SLUG_ONLY_RE.test(from) &&
      MODEL_SLUG_ONLY_RE.test(to) &&
      !/^codex(?:$|[-_.:])/i.test(from) &&
      !/^codex(?:$|[-_.:])/i.test(to)
    ) {
      continue;
    }
    // Skip cross-provider model notices with model parentheses like "A（m1）-> B（m2）" when models differ.
    const fromParen = TRAILING_PARENS_RE.exec(from)?.[1]?.trim();
    const toParen = TRAILING_PARENS_RE.exec(to)?.[1]?.trim();
    if (
      fromParen &&
      toParen &&
      !isPlanOrSpeedMeta(fromParen) &&
      !isPlanOrSpeedMeta(toParen) &&
      fromParen !== toParen
    ) {
      continue;
    }
    return {
      from: compactCodexAccountName(from),
      to: compactCodexAccountName(to),
      quotaOrRateLimit,
    };
  }
  return null;
}

export function extractLatestCodexQuotaSwitchNotice(
  input: ExtractCodexQuotaSwitchNoticeInput,
): CodexQuotaSwitchNotice | null {
  const { runs, turnItems, messages, providers } = input;
  const providerById = new Map(
    (providers ?? []).map((provider) => [provider.instanceId, provider]),
  );

  if (runs && runs.length > 0) {
    const runById = new Map<string, CodexQuotaSwitchRunLike>();
    let latestRun: CodexQuotaSwitchRunLike | null = null;
    for (const run of runs) {
      runById.set(String(run.id), run);
      if (run.status === "queued") continue;
      if (latestRun === null || run.ordinal > latestRun.ordinal) {
        latestRun = run;
      }
    }
    if (latestRun !== null) {
      const failedRun =
        latestRun.providerFallbackOfRunId !== undefined
          ? runById.get(String(latestRun.providerFallbackOfRunId))
          : undefined;
      const fromInstanceId =
        failedRun?.providerInstanceId ?? latestRun.codexQuotaPoolFromInstanceId;
      if (fromInstanceId !== undefined && fromInstanceId !== latestRun.providerInstanceId) {
        const fromProvider = providerById.get(fromInstanceId);
        const toProvider = providerById.get(latestRun.providerInstanceId);
        const isCodexPair =
          latestRun.codexQuotaPoolFromInstanceId !== undefined
            ? (fromProvider === undefined || isCodexQuotaPoolEligibleProvider(fromProvider)) &&
              (toProvider === undefined || isCodexQuotaPoolEligibleProvider(toProvider))
            : fromProvider !== undefined &&
              toProvider !== undefined &&
              isCodexQuotaPoolEligibleProvider(fromProvider) &&
              isCodexQuotaPoolEligibleProvider(toProvider);
        const modelChanged =
          failedRun?.modelSelection?.model !== undefined &&
          latestRun.modelSelection?.model !== undefined &&
          failedRun.modelSelection.model !== latestRun.modelSelection.model;
        if (isCodexPair && !modelChanged) {
          let rawMessage: string | undefined;
          if (turnItems) {
            for (const item of turnItems) {
              if (
                item.type === "system_notice" &&
                String(item.runId ?? "") === String(latestRun.id) &&
                item.message
              ) {
                rawMessage = item.message;
                break;
              }
            }
          }
          const quotaOrRateLimit =
            failedRun !== undefined ||
            (rawMessage !== undefined && QUOTA_OR_RATE_LIMIT_RE.test(rawMessage));
          return {
            id: `codex-quota-switch:run:${latestRun.id}`,
            fromAccountName: compactCodexAccountName(
              fromProvider?.displayName ?? fromProvider?.auth.email ?? fromInstanceId,
            ),
            toAccountName: compactCodexAccountName(
              toProvider?.displayName ?? toProvider?.auth.email ?? latestRun.providerInstanceId,
            ),
            fromInstanceId,
            toInstanceId: latestRun.providerInstanceId,
            reason: quotaOrRateLimit ? "quota_or_rate_limit" : "threshold",
            ...(rawMessage ? { rawMessage } : {}),
          };
        }
      }
      return null;
    }
  }

  const currentProvider =
    input.currentModelSelection?.instanceId !== undefined
      ? providerById.get(input.currentModelSelection.instanceId)
      : undefined;
  if (currentProvider !== undefined && !isCodexQuotaPoolEligibleProvider(currentProvider)) {
    return null;
  }

  if (turnItems && turnItems.length > 0) {
    for (let i = turnItems.length - 1; i >= 0; i--) {
      const item = turnItems[i];
      if (!item || item.type !== "system_notice" || !item.message) continue;
      const parsed = parseCodexQuotaSwitchMessage(item.message);
      if (!parsed) continue;
      return {
        id: item.id
          ? `codex-quota-switch:item:${item.id}`
          : `codex-quota-switch:item:${i}:${parsed.from}:${parsed.to}`,
        fromAccountName: parsed.from,
        toAccountName: parsed.to,
        fromInstanceId: null,
        toInstanceId: input.currentModelSelection?.instanceId ?? null,
        reason: parsed.quotaOrRateLimit ? "quota_or_rate_limit" : "threshold",
        rawMessage: item.message,
      };
    }
  }

  if (messages && messages.length > 0) {
    for (let i = messages.length - 1; i >= 0; i--) {
      const message = messages[i];
      const text = message?.message ?? message?.text;
      if (!message || !text) continue;
      const parsed = parseCodexQuotaSwitchMessage(text);
      if (!parsed) continue;
      return {
        id: `codex-quota-switch:msg:${message.id}`,
        fromAccountName: parsed.from,
        toAccountName: parsed.to,
        fromInstanceId: null,
        toInstanceId: input.currentModelSelection?.instanceId ?? null,
        reason: parsed.quotaOrRateLimit ? "quota_or_rate_limit" : "threshold",
        rawMessage: text,
      };
    }
  }

  return null;
}

export function isCodexQuotaSwitchNoticeActive(
  notice: CodexQuotaSwitchNotice | null,
  currentModelSelection?: ModelSelection | null,
  dismissedNoticeId?: string | null,
): notice is CodexQuotaSwitchNotice {
  if (notice === null) return false;
  if (
    dismissedNoticeId !== null &&
    dismissedNoticeId !== undefined &&
    dismissedNoticeId === notice.id
  ) {
    return false;
  }
  if (
    currentModelSelection !== null &&
    currentModelSelection !== undefined &&
    notice.toInstanceId !== null &&
    currentModelSelection.instanceId !== notice.toInstanceId
  ) {
    return false;
  }
  return true;
}

export function formatCodexQuotaSwitchBannerCopy(
  notice: CodexQuotaSwitchNotice,
  t: CodexQuotaPoolTranslator = codexQuotaPoolText,
): {
  readonly title: string;
  readonly detail: string;
  readonly dismissLabel: string;
} {
  return {
    title: t("Switched to {to}", { to: notice.toAccountName }),
    detail:
      notice.reason === "quota_or_rate_limit"
        ? t("{from} reached quota or rate limit", { from: notice.fromAccountName })
        : t("{from} reached switch threshold", { from: notice.fromAccountName }),
    dismissLabel: t("Dismiss Codex switch notice"),
  };
}

export interface FallbackModelCatalogOption {
  readonly slug: string;
  readonly label: string;
}

export interface EffectiveModelFallbackSummary {
  readonly source: string;
  readonly targets: ReadonlyArray<string>;
  readonly isDefault: boolean;
}

export function resolveEffectiveModelFallbackChain(
  configured: ModelFallbackChains | undefined,
  sourceModel: string,
): { readonly chain: ReadonlyArray<string>; readonly isDefault: boolean } {
  if (configured && Object.hasOwn(configured, sourceModel)) {
    return { chain: configured[sourceModel] ?? [], isDefault: false };
  }
  const builtIn = DEFAULT_MODEL_FALLBACK_CHAINS[sourceModel];
  return builtIn ? { chain: builtIn, isDefault: true } : { chain: [], isDefault: false };
}

export function collectEffectiveModelFallbackSummaries(
  configured: ModelFallbackChains | undefined,
): ReadonlyArray<EffectiveModelFallbackSummary> {
  const keys = new Set<string>([
    ...Object.keys(DEFAULT_MODEL_FALLBACK_CHAINS),
    ...Object.keys(configured ?? {}),
  ]);
  const summaries: EffectiveModelFallbackSummary[] = [];
  for (const source of keys) {
    const { chain, isDefault } = resolveEffectiveModelFallbackChain(configured, source);
    if (chain.length > 0) {
      summaries.push({ source, targets: chain, isDefault });
    }
  }
  return summaries;
}

export function collectFallbackModelCatalogOptions(
  providers: ReadonlyArray<ServerProvider>,
  configured: ModelFallbackChains | undefined,
): ReadonlyArray<FallbackModelCatalogOption> {
  const bySlug = new Map<string, string>();
  const register = (slug: string, name?: string) => {
    const trimmed = slug.trim();
    if (!trimmed) return;
    const existing = bySlug.get(trimmed);
    const displayName = name?.trim();
    if (
      existing === undefined ||
      (existing === trimmed && displayName && displayName !== trimmed)
    ) {
      bySlug.set(
        trimmed,
        displayName && displayName !== trimmed ? `${displayName} (${trimmed})` : trimmed,
      );
    }
  };
  for (const [source, targets] of Object.entries(DEFAULT_MODEL_FALLBACK_CHAINS)) {
    register(source);
    for (const target of targets) register(target);
  }
  for (const [source, targets] of Object.entries(configured ?? {})) {
    register(source);
    for (const target of targets) register(target);
  }
  for (const provider of providers) {
    if (!provider.enabled) continue;
    for (const model of provider.models) {
      register(model.slug, model.name);
    }
  }
  return [...bySlug.entries()].map(([slug, label]) => ({ slug, label }));
}

export function canRestoreModelFallbackDefault(
  configured: ModelFallbackChains | undefined,
  sourceModel: string | null,
): boolean {
  if (sourceModel === null) return false;
  const builtIn = DEFAULT_MODEL_FALLBACK_CHAINS[sourceModel];
  if (!builtIn) return false;
  const current = resolveEffectiveModelFallbackChain(configured, sourceModel).chain;
  return (
    current.length !== builtIn.length || current.some((slug, index) => slug !== builtIn[index])
  );
}

export function reorderFallbackItems<T>(
  items: ReadonlyArray<T>,
  index: number,
  offset: -1 | 1,
): ReadonlyArray<T> {
  const target = index + offset;
  if (index < 0 || index >= items.length || target < 0 || target >= items.length) {
    return items;
  }
  const next = [...items];
  const currentItem = next[index]!;
  next[index] = next[target]!;
  next[target] = currentItem;
  return next;
}

export function appendFallbackItem<T extends string>(
  items: ReadonlyArray<T>,
  rawCandidate: string,
  sourceKey: string | null,
): ReadonlyArray<T> {
  const candidate = rawCandidate.trim() as T;
  if (!candidate || candidate === sourceKey || items.includes(candidate)) {
    return items;
  }
  return [...items, candidate];
}

export function removeFallbackItemAt<T>(items: ReadonlyArray<T>, index: number): ReadonlyArray<T> {
  if (index < 0 || index >= items.length) return items;
  return items.filter((_, i) => i !== index);
}

export interface ProviderFallbackInstanceEntry {
  readonly instanceId: ProviderInstanceId;
  readonly label: string;
  readonly driver: string;
  readonly enabled: boolean;
  readonly billingMode: ProviderInstanceConfig["billingMode"];
}

export function resolveProviderFallbackInstances(
  providers: ReadonlyArray<ServerProvider>,
  settings: Pick<ServerSettings, "providerInstances">,
): ReadonlyArray<ProviderFallbackInstanceEntry> {
  const seen = new Set<ProviderInstanceId>();
  const entries: ProviderFallbackInstanceEntry[] = [];
  const snapshotById = new Map(providers.map((provider) => [provider.instanceId, provider]));

  const add = (
    instanceId: ProviderInstanceId,
    snapshot: ServerProvider | undefined,
    config: ProviderInstanceConfig | undefined,
  ) => {
    if (seen.has(instanceId)) return;
    const driver = snapshot?.driver ?? config?.driver;
    if (!driver) return;
    seen.add(instanceId);
    const label = resolveProviderInstanceDisplayName({
      instanceId,
      driver,
      displayName: snapshot?.displayName ?? config?.displayName,
    });
    const enabled = config ? resolveProviderInstanceEnabled(config) : (snapshot?.enabled ?? false);
    entries.push({
      instanceId,
      label,
      driver,
      enabled,
      billingMode: config?.billingMode ?? "subscription",
    });
  };

  for (const provider of providers) {
    add(provider.instanceId, provider, settings.providerInstances[provider.instanceId]);
  }
  for (const [id, config] of Object.entries(settings.providerInstances)) {
    const instanceId = id as ProviderInstanceId;
    add(instanceId, snapshotById.get(instanceId), config);
  }
  return entries;
}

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
}

export interface UnifiedQuotaDetailTarget {
  readonly accountKey: string;
  readonly windowId: string;
  readonly windowKind: ServerProviderUsageWindow["kind"];
}

export interface UnifiedQuotaAccountItem {
  readonly key: string;
  readonly name: string;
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

export function buildHttpQuotaSourceUnifiedCard(input: {
  readonly key: string;
  readonly label: string;
  readonly quotaAccounts: ReadonlyArray<{
    readonly id: string;
    readonly label: string;
    readonly windows: ReadonlyArray<ServerProviderUsageWindow>;
  }>;
  readonly now: number;
  readonly t?: CodexQuotaPoolTranslator;
}): UnifiedQuotaCardModel {
  const t = input.t ?? codexQuotaPoolText;
  const { quotaAccounts, now } = input;
  const accounts: UnifiedQuotaAccountItem[] = quotaAccounts.map((account) => {
    const readings = account.windows.map((window) => readCodexQuotaWindow(window, now));
    const minRemaining =
      readings.length > 0 ? Math.min(...readings.map((reading) => reading.remainingPercent)) : null;
    const exhausted = readings.some((reading) => reading.exhausted);
    return {
      key: account.id,
      name: account.label,
      plan: null,
      usable: !exhausted,
      dotTone: exhausted ? "unavailable" : quotaRemainingTone(minRemaining),
      statusLabel: exhausted ? t("Exhausted") : t("Ready"),
      isErrorStatus: exhausted,
      windows: readings.map((reading) => ({
        key: `${reading.kind}:${reading.id}`,
        label: formatUnifiedQuotaWindowLabel(reading, "http", t),
        percent: reading.remainingPercent,
        resetsInMs: reading.resetsInMs,
      })),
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
    driver: null,
    title: input.label,
    badges,
    windows,
    accounts,
  };
}
