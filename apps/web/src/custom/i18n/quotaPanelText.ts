import { useLocale } from "gt-react";

import { readUiLocale, type UiLocale } from "~/i18n";
import { isChineseLocale } from "~/i18n/customLocale";

const QUOTA_PANEL_ZH_CN = {
  // Topbar & headers
  Quota: "额度",
  "Based on average usage over the last {hours} hours": "按过去 {hours} 小时的平均速度推算",
  "Click a row for details": "点击任意行查看详情",

  // Window titles
  "5-hour": "5 小时内",
  Weekly: "本周",
  Monthly: "本月",
  Today: "今日",

  // Remaining & reset countdown
  Remaining: "剩余",
  "{percent}% remaining": "剩余 {percent}%",
  "Resets in {duration}": "{duration}后重置",
  "In {duration}": "{duration}后",
  "Resets now": "即将重置",
  "Resets soon": "即将重置",
  "{days}d {hours}h": "{days} 天 {hours} 小时",
  "{days}d": "{days} 天",
  "{hours}h {minutes}m": "{hours} 小时 {minutes} 分",
  "{hours}h": "{hours} 小时",
  "{minutes}m": "{minutes} 分钟",
  "<1m": "不到 1 分钟",

  // Pace & refill explanations
  "Time elapsed {percent}%": "时间已过 {percent}%",
  "At an even pace, {percent}% should remain": "按均匀速度，此时应剩余 {percent}%",
  "At the current pace, it will last until reset": "照现在的速度，重置前用不完",
  "Faster than time by {percent}%, may run out early": "比时间进度快 {percent}%，可能提前用完",
  "Faster than time by {percent}%, may run out early · ~{restore}% refills in {duration}":
    "比时间进度快 {percent}%，可能提前用完 · {duration}后最早回补约 {restore}%",
  "Next refill of ~{restore}% in {duration}": "{duration}后最早回补约 {restore}%",
  "When {account} resets in {duration}, pooled quota recovers by ~{restore}%":
    "{account} 将于 {duration}后重置，届时整体额度回升约 {restore}%",

  // Reset credits (replaces bare ticket icon + count)
  "Reset ×{count}": "重置卡 ×{count}",
  "{count} reset credits available. Click row to refill quota early.":
    "有 {count} 张额度重置卡，额度紧张时可点击本行提前回满。",
  "{count} reset credits available (earliest expiry {date}). Click row to refill quota early.":
    "有 {count} 张额度重置卡（最早 {date} 过期），额度紧张时可点击本行提前回满。",
  "{count} reset credits available to refill quota early.":
    "有 {count} 张额度重置卡，额度紧张时可在用量页手动提前回满。",

  // Unavailable / blocked account reasons
  "Credits exhausted": "余额已用完",
  "Spending limit reached": "已达支出上限",
  "Rate limit reached": "请求太频繁",
  "Account restricted": "账号受限",
  "Quota exhausted": "额度已用完",
  "Not signed in": "未登录",
  "Session expired": "登录已失效",
  "Temporarily unreadable": "暂时无法读取",
  Unavailable: "暂不可用",
  "Details: {reason}": "原始信息：{reason}",
  "Resets in {duration} · {time}": "{duration}后重置 · {time}",
  "Unavailable accounts": "暂不可用账号",

  // Accessibility & status
  "Plenty left": "充足",
  "Running low": "偏紧",
  "Almost used up": "快用完",
  "{account}: {percent}% remaining": "{account}：剩余 {percent}%",
  "{account}: {reason}": "{account}：{reason}",

  // Collapsible account lists
  "Show {count} accounts": "展开 {count} 个账号",
  "Hide {count} accounts": "收起 {count} 个账号",
  "Show 1 account": "展开 1 个账号",
  "Hide 1 account": "收起 1 个账号",
  "Show {count} unavailable accounts": "展开 {count} 个暂不可用账号",
  "Hide {count} unavailable accounts": "收起 {count} 个暂不可用账号",
  "Show 1 unavailable account": "展开 1 个暂不可用账号",
  "Hide 1 unavailable account": "收起 1 个暂不可用账号",
  "Gemini · {window}": "Gemini · {window}",
} as const satisfies Record<string, string>;

export type QuotaPanelCopyKey = keyof typeof QUOTA_PANEL_ZH_CN;

export type QuotaPanelTranslator = (
  key: QuotaPanelCopyKey,
  values?: Readonly<Record<string, unknown>>,
) => string;

function interpolate(template: string, values?: Readonly<Record<string, unknown>>): string {
  if (!values) return template;
  return template.replace(/\{([A-Za-z0-9_]+)\}/g, (placeholder, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : placeholder,
  );
}

export function quotaPanelText(
  key: QuotaPanelCopyKey,
  values?: Readonly<Record<string, unknown>>,
  locale: UiLocale = readUiLocale(),
): string {
  const template = locale === "zh-CN" ? QUOTA_PANEL_ZH_CN[key] : key;
  return interpolate(template, values);
}

export function useQuotaPanelText(): {
  readonly locale: UiLocale;
  readonly t: QuotaPanelTranslator;
} {
  const gtLocale = useLocale();
  const locale: UiLocale = isChineseLocale(gtLocale) || readUiLocale() === "zh-CN" ? "zh-CN" : "en";
  return {
    locale,
    t: (key, values) => quotaPanelText(key, values, locale),
  };
}

export function formatQuotaDuration(ms: number, t: QuotaPanelTranslator): string {
  const totalMinutes = Math.floor(Math.max(0, ms) / 60_000);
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
