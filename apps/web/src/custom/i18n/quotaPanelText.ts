import { useLocale } from "gt-react";

import { readUiLocale, type UiLocale } from "~/i18n";
import { isChineseLocale } from "~/i18n/customLocale";

const QUOTA_PANEL_ZH_CN = {
  // Topbar & headers
  Quota: "额度",
  "Codex account pool": "Codex 账号池",
  "Quota advice": "额度建议",
  "Average remaining quota": "平均剩余额度",
  "Account quotas": "账号额度",
  "View account quotas": "查看账号额度",
  "{count} ample account": "{count} 个充足",
  "{count} ample accounts": "{count} 个充足",
  "{count} tight account": "{count} 个紧张",
  "{count} tight accounts": "{count} 个紧张",
  "No fresh quota readings": "暂时没有最新额度",
  "{provider} is running low; no backup has enough quota.":
    "{provider} 额度紧张，暂时没有额度充足的备用账号。",
  "No backup with fresh quota readings.": "暂时没有可用的备用账号。",
  "No usage-based charges were recorded for this period. See your provider's bill for subscription charges.":
    "这段时间没有记录到按量费用，订阅费用请查看服务商账单。",
  "5 hours": "5 小时",
  "{count} days": "{count} 天",
  "{count} hours": "{count} 小时",
  "{window} remaining": "{window}剩余",
  "{count} environments": "{count} 个环境",
  "{count} providers": "{count} 个服务商",
  "{count} day gap": "约 {count} 天没有额度",
  "{count} days gap": "约 {count} 天没有额度",
  "{count} hour gap": "约 {count} 小时没有额度",
  "{count} hours gap": "约 {count} 小时没有额度",
  Tokens: "文本用量",
  "Total tokens processed": "文本总用量",
  "Token details by model": "各模型的文本用量",
  "7×24 token activity": "一周内各时段的文本用量",
  "Total tokens": "文本总量",
  "Tokens by type": "文本用量构成",
  "Token breakdown": "文本用量构成",
  "Hourly processed tokens": "每小时文本用量",
  "Daily processed tokens": "每天文本用量",
  "{share} of cost · {tokens} tokens": "费用占比 {share} · 文本用量 {tokens}",
  "{share} of tokens · {cost}": "文本用量占比 {share} · 费用 {cost}",
  "Hourly tokens": "每小时文本用量",
  "Daily tokens": "每天文本用量",
  "Peak: {day} {hour} · {value} tokens": "用量最高：{day} {hour} · {value}",
  "{day} {hour} · {value} tokens · Hit {rate}": "{day} {hour} · 文本用量 {value} · 缓存命中 {rate}",
  "{day} {hour} · {value} tokens": "{day} {hour} · 文本用量 {value}",
  "{period} · Est. {cost} · {tokens} tokens": "{period} · 估算费用 {cost} · 文本用量 {tokens}",
  "Average throughput {rate} tok/s": "每秒平均输出 {rate} 个文本单位",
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
