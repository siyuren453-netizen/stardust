import { useCallback } from "react";
import type {
  ProviderUsageAccessStatus,
  ServerProvider,
  ServerProviderUsageLimits,
} from "@t3tools/contracts";
import { msg, useLocale, useMessages } from "gt-react-native";
import { quotaWindowDayCopy } from "../i18n/quotaWindowCopy";

const CODEX_POOL_ZH_CN = {
  ...quotaWindowDayCopy,
  "Codex (Smart Quota Pool · Auto-switch)": "Codex（智能额度池 · 自动切号）",
  "Codex account pool": "Codex 账号池",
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
  "Allowance {percent}%": "额度 {percent}%",
  "Allowance · {status}": "额度 · {status}",
  "Allowance {label} {percent}%": "额度 {label} {percent}%",
  Allowance: "额度",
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
  return useCallback<CodexQuotaPoolTranslator>(
    (key, values) => {
      if (key === "Codex account pool") return resolve(msg("Codex account pool"));
      if (key === "Running low") return resolve(msg("Running low"));
      if (key === "Almost out") return resolve(msg("Almost out"));
      return codexQuotaPoolText(key, values, zh ? "zh-CN" : "en");
    },
    [resolve, zh],
  );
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

export const TRAILING_PARENS_RE = /\s*[（(]([^()（）]+)[）)]\s*$/;

const PLAN_TOKEN_RE = /\b(Business|Plus|Pro(?:\s+\d+)?|Max|Team|Ultra|Enterprise|Free|Go)\b/i;

const PLAN_OR_SPEED_TOKEN_RE =
  /^(?:chatgpt|business|team|plus|pro|max|ultra|enterprise|free|go|plan|personal|work|fast|ultrafast|standard|slow|priority|turbo|speed|auto|codex|subscription|\d+(?:\.\d+)?x)$/i;

const PLAN_TIER_WITH_NUMBER_RE = /\b(?:pro|max|plus|ultra)\s+\d+\b/gi;

export const TRAILING_SPEED_SUFFIX_RE = /\s*[·•|/]\s*(?:Fast|Slow|Standard|Priority)\s*$/i;

export function isPlanOrSpeedMeta(content: string): boolean {
  const normalized = content.replace(PLAN_TIER_WITH_NUMBER_RE, "pro");
  const parts = normalized
    .split(/[·•,/|\-\s]+/)
    .map((part) => part.trim())
    .filter(Boolean);
  return parts.length > 0 && parts.every((part) => PLAN_OR_SPEED_TOKEN_RE.test(part));
}

export function normalizePlanToken(raw: string | undefined): string | null {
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
