import { useLocale } from "gt-react";
import type {
  ProviderUsageAccessStatus,
  ServerProvider,
  ServerProviderUsageLimits,
} from "@t3tools/contracts";

import { readUiLocale, type UiLocale } from "~/i18n";
import { isChineseLocale } from "~/i18n/customLocale";

const CODEX_SWITCH_ZH_CN = {
  "Codex auto-switch": "Codex 智能切号",
  "Codex smart account pool": "Codex 智能账号池",
  "Primary account": "当前主用",
  "Standby account": "备用",
  "Outside the pool": "未参与轮换",
  "5 hours": "5 小时",
  "This week": "本周",
  "Smart switch": "智能切号",
  Auto: "自动",
  Off: "已关闭",
  On: "已开启",
  Active: "当前",
  Exhausted: "额度用完",
  Unavailable: "不可用",
  "Sign-in expired": "登录已失效",
  "Not signed in": "未登录",
  "Credits exhausted": "余额已用完",
  "Spending limit reached": "已达支出上限",
  "Rate limit reached": "请求太频繁",
  "Auto-switches on send": "发送时自动换号",
  "Credits exhausted. If another Codex account is available, it will switch automatically when you send.":
    "余额已用完。如果有其他可用的 Codex 账号，发送消息时会自动切换。",
  "Spending limit reached. If another Codex account is available, it will switch automatically when you send.":
    "已达支出上限。如果有其他可用的 Codex 账号，发送消息时会自动切换。",
  "Rate limit reached. If another Codex account is available, it will switch automatically when you send.":
    "请求太频繁。如果有其他可用的 Codex 账号，发送消息时会自动切换。",
  "This account is unavailable. If another Codex account is available, it will switch automatically when you send.":
    "当前账号暂不可用。如果有其他可用的 Codex 账号，发送消息时会自动切换。",
  "Credits exhausted. Smart switching is off, so it will not switch accounts when you send.":
    "余额已用完。智能切号已关闭，发送前不会自动换号。",
  "Spending limit reached. Smart switching is off, so it will not switch accounts when you send.":
    "已达支出上限。智能切号已关闭，发送前不会自动换号。",
  "Rate limit reached. Smart switching is off, so it will not switch accounts when you send.":
    "请求太频繁。智能切号已关闭，发送前不会自动换号。",
  "This account is unavailable. Smart switching is off, so it will not switch accounts when you send.":
    "当前账号暂不可用。智能切号已关闭，发送前不会自动换号。",
  "Using workspace credits": "可继续使用余额",
  "No quota data": "暂无额度数据",
  "Can continue {canTakeOver}/{total} · Available {usable}/{totalAccounts}":
    "可接手 {canTakeOver}/{total} · 总计可用 {usable}/{totalAccounts}",
  "Quota unknown · {count}": "额度未知 · {count}",
  "Enable Codex smart switching": "开启 Codex 智能切号",
  "When a Codex account runs out of quota, another account with more quota can continue the same conversation, including background tasks.":
    "Codex 账号额度用完时，会换到能继续当前对话、额度更充足的账号。后台任务也会自动切换。",
  "Switch threshold": "提前切号",
  "When quota runs out": "额度用完时",
  "Before starting new work, switch if the current account's usage reaches this limit.":
    "达到这个用量后，新一轮任务会优先改用额度更充足的账号。",
  "Codex accounts": "Codex 账号",
  "No enabled Codex accounts found.": "当前没有已启用的 Codex 账号。",
  "Only 1 Codex account connected. Add another account to switch automatically.":
    "当前只有 1 个 Codex 账号，添加第二个账号后即可自动切换。",
  "5h": "5 小时",
  Weekly: "每周",
  "Resets in {duration}": "{duration}后重置",
  "{hours}h {minutes}m": "{hours} 小时 {minutes} 分",
  "{hours}h": "{hours} 小时",
  "{minutes}m": "{minutes} 分钟",
  "{days}d {hours}h": "{days} 天 {hours} 小时",
  "{days}d": "{days} 天",
  "<1m": "不到 1 分钟",
  "Switched Codex accounts from {from} to {to}.": "已自动换到 {to}（{from} 额度用完）",
  "Quota or rate limit reached. Switched Codex accounts from {from} to {to}.":
    "已自动换到 {to}（{from} 额度用完或请求太频繁）",
} as const satisfies Record<string, string>;

export type CodexSwitchCopyKey = keyof typeof CODEX_SWITCH_ZH_CN;
export type CodexSwitchText = (
  key: CodexSwitchCopyKey,
  values?: Readonly<Record<string, unknown>>,
) => string;

type BlockedAccessStatus = Exclude<ProviderUsageAccessStatus, "allowed">;

const BLOCKED_QUOTA_COPY = {
  creditsDepleted: "Credits exhausted",
  spendLimitReached: "Spending limit reached",
  rateLimitReached: "Rate limit reached",
  restricted: "Unavailable",
} as const satisfies Record<BlockedAccessStatus, CodexSwitchCopyKey>;

const AUTO_SWITCH_BLOCKED_TOOLTIP_COPY = {
  creditsDepleted:
    "Credits exhausted. If another Codex account is available, it will switch automatically when you send.",
  spendLimitReached:
    "Spending limit reached. If another Codex account is available, it will switch automatically when you send.",
  rateLimitReached:
    "Rate limit reached. If another Codex account is available, it will switch automatically when you send.",
  restricted:
    "This account is unavailable. If another Codex account is available, it will switch automatically when you send.",
} as const satisfies Record<BlockedAccessStatus, CodexSwitchCopyKey>;

const MANUAL_BLOCKED_TOOLTIP_COPY = {
  creditsDepleted:
    "Credits exhausted. Smart switching is off, so it will not switch accounts when you send.",
  spendLimitReached:
    "Spending limit reached. Smart switching is off, so it will not switch accounts when you send.",
  rateLimitReached:
    "Rate limit reached. Smart switching is off, so it will not switch accounts when you send.",
  restricted:
    "This account is unavailable. Smart switching is off, so it will not switch accounts when you send.",
} as const satisfies Record<BlockedAccessStatus, CodexSwitchCopyKey>;

export function codexQuotaBlockCopy(limits: ServerProviderUsageLimits | undefined) {
  const status = limits?.access?.status;
  return status !== undefined && status !== "allowed" ? BLOCKED_QUOTA_COPY[status] : undefined;
}

export const CODEX_ACCOUNT_AUTH_ISSUE_COPY = {
  expired: "Sign-in expired",
  unauthenticated: "Not signed in",
} as const satisfies Record<"expired" | "unauthenticated", CodexSwitchCopyKey>;

export type CodexAccountAuthIssueKey =
  (typeof CODEX_ACCOUNT_AUTH_ISSUE_COPY)[keyof typeof CODEX_ACCOUNT_AUTH_ISSUE_COPY];

export function codexAccountAuthIssueCopy(
  provider: Pick<ServerProvider, "auth" | "message"> | undefined,
): CodexAccountAuthIssueKey | undefined {
  if (provider?.auth.status !== "unauthenticated") return undefined;
  if (
    provider.auth.email?.trim() ||
    /\b(?:expired|revoked|invalidated)\b/i.test(provider.message ?? "")
  ) {
    return CODEX_ACCOUNT_AUTH_ISSUE_COPY.expired;
  }
  return CODEX_ACCOUNT_AUTH_ISSUE_COPY.unauthenticated;
}

export function codexQuotaAutoSwitchHint(
  limits: ServerProviderUsageLimits | undefined,
  autoSwitchEnabled: boolean,
  t: CodexSwitchText = codexSwitchText,
): { readonly label: string; readonly tooltip?: string } | null {
  const status = limits?.access?.status;
  if (status === undefined || status === "allowed") return null;
  if (autoSwitchEnabled) {
    return {
      label: t("Auto-switches on send"),
      tooltip: t(AUTO_SWITCH_BLOCKED_TOOLTIP_COPY[status]),
    };
  }
  return {
    label: t(BLOCKED_QUOTA_COPY[status]),
  };
}

export function codexAutoSwitchCapsuleStatus(input: {
  readonly enabled: boolean;
  readonly limits: ServerProviderUsageLimits | undefined;
  readonly available: boolean;
  readonly percent: number | null;
  readonly authIssue?: CodexAccountAuthIssueKey | undefined;
  readonly t?: CodexSwitchText;
}): { readonly status: string; readonly tooltip: string } {
  const t = input.t ?? codexSwitchText;
  const status = input.authIssue ? undefined : input.limits?.access?.status;
  const blocked = status !== undefined && status !== "allowed" ? status : undefined;
  if (!input.enabled) {
    if (input.authIssue !== undefined) {
      return {
        status: `${t("Off")} · ${t(input.authIssue)}`,
        tooltip: t(input.authIssue),
      };
    }
    if (blocked !== undefined) {
      return {
        status: `${t("Off")} · ${t(BLOCKED_QUOTA_COPY[blocked])}`,
        tooltip: t(MANUAL_BLOCKED_TOOLTIP_COPY[blocked]),
      };
    }
    return { status: t("Off"), tooltip: t("Codex auto-switch") };
  }
  if (input.authIssue !== undefined) {
    return {
      status: t(input.authIssue),
      tooltip: t(input.authIssue),
    };
  }
  if (blocked !== undefined) {
    return {
      status: t("Auto-switches on send"),
      tooltip: t(AUTO_SWITCH_BLOCKED_TOOLTIP_COPY[blocked]),
    };
  }
  return {
    status: input.available && input.percent !== null ? `${input.percent}%` : t("Auto"),
    tooltip: t("Codex auto-switch"),
  };
}

function interpolate(template: string, values?: Readonly<Record<string, unknown>>): string {
  if (!values) return template;
  return template.replace(/\{([A-Za-z0-9_]+)\}/g, (placeholder, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : placeholder,
  );
}

export function codexSwitchText(
  key: CodexSwitchCopyKey,
  values?: Readonly<Record<string, unknown>>,
  locale: UiLocale = readUiLocale(),
): string {
  const template = locale === "zh-CN" ? CODEX_SWITCH_ZH_CN[key] : key;
  return interpolate(template, values);
}

export function useCodexSwitchText(): CodexSwitchText {
  const requestedLocale = useLocale();
  const locale: UiLocale = isChineseLocale(requestedLocale) ? "zh-CN" : "en";
  return (key, values) => codexSwitchText(key, values, locale);
}
