import { useLocale } from "gt-react";

import { readUiLocale, type UiLocale } from "~/i18n";
import { isChineseLocale } from "~/i18n/customLocale";

const CODEX_SWITCH_ZH_CN = {
  // Capsule & status
  "Codex auto-switch": "Codex 智能切号",
  "Codex smart switching": "Codex 智能切号",
  "Codex smart account pool": "Codex 智能账号池",
  "Primary account": "当前主用",
  "Standby account": "备用",
  "Outside the pool": "未参与轮换",
  "5 hours": "5 小时",
  "This week": "本周",
  "Smart switch": "智能切号",
  Auto: "自动",
  Locked: "已锁定",
  Off: "已关闭",
  On: "已开启",
  Active: "当前",
  Exhausted: "已用尽",
  Unavailable: "不可用",
  "No quota data": "暂无配额数据",

  // Settings & controls
  "Codex smart quota switching": "Codex 智能配额切号",
  "Automatically select a healthier Codex account before sending or when a usage limit is reached.":
    "发送前或触发限额时，自动挑选 5 小时与周配额更健康的 Codex 账号无缝切换。",
  "Enable Codex smart switching": "开启 Codex 智能切号",
  "Switch strategy": "切换策略",
  Threshold: "按阈值切换",
  Healthiest: "始终选最健康",
  "Keep the current Codex account while both 5h and weekly windows stay below the threshold.":
    "当前账号双窗余量充足时保持不变，触达阈值再自动切到更健康账号。",
  "Pick the Codex account with the most remaining quota headroom before every message.":
    "每次发送前自动选出配额余量最充裕的 Codex 账号。",
  "Switch threshold": "触发切换阈值",
  "Switch when 5h or weekly usage reaches {threshold}% ({remaining}% or less left).":
    "当 5 小时或周窗口用量达到 {threshold}%（剩余 ≤ {remaining}%）时自动切换。",
  "Account pool": "参与轮换的账号池",
  "All enabled Codex accounts": "全部已启用 Codex 账号",
  "{selected} of {total} selected": "已选 {selected} / {total} 个账号",
  "Select all": "全选",
  "No enabled Codex accounts found.": "当前暂无已启用的 Codex 账号。",
  "Add another Codex account above to enable automatic quota rotation across accounts.":
    "在上方添加第二个 Codex 账号后，即可启用多账号智能配额轮换。",

  // Thread lock
  "Lock current thread": "锁定当前对话账号",
  "Unlock current thread": "解锁当前对话账号",
  "Skip automatic switching for this conversation until unlocked.":
    "锁定期间本对话不自动切号，随时可一键解锁恢复。",
  "Auto-switch is paused for this conversation.": "当前对话已单次锁定，暂不自动切换 Codex 账号。",
  Lock: "锁定",
  Unlock: "解锁",

  // Quota window formatting
  "5h": "5h",
  Weekly: "周",
  "5h {percent}% left": "5h 剩余 {percent}%",
  "Weekly {percent}% left": "周剩余 {percent}%",
  "5h {fiveHour}% left · Weekly {weekly}% left": "5h 剩余 {fiveHour}% · 周剩余 {weekly}%",
  "Resets in {duration}": "{duration} 后重置",
  "{hours}h {minutes}m": "{hours} 小时 {minutes} 分",
  "{hours}h": "{hours} 小时",
  "{minutes}m": "{minutes} 分钟",
  "{days}d {hours}h": "{days} 天 {hours} 小时",
  "{days}d": "{days} 天",
  "<1m": "1 分钟内",

  // Pre-send toast
  "Auto-switched to {account}": "已自动切至 {account}",
  "Selected based on live quota headroom.": "已根据实时配额余量自动选用更健康账号。",

  // Runtime usage_limit banner
  "Switching Codex account ({from} → {to}) and continuing context...":
    "正在自动切换 Codex 账号（{from} → {to}）并续接上下文…",
  "Switched Codex account ({from} → {to})": "已自动切换 Codex 账号（{from} → {to}）",
  "Continuing this conversation on the healthier account.":
    "正在更健康的账号上自动续跑当前上下文。",
  "Could not auto-switch Codex account": "无法自动切换 Codex 账号",
  "All available Codex accounts in the pool have been tried or are out of quota.":
    "账号池内所有可用 Codex 账号均已尝试或配额已用尽。",
  "Auto-switch failed ({from} → {to})": "自动切换 Codex 账号失败（{from} → {to}）",
  Dismiss: "关闭",
} as const satisfies Record<string, string>;

export type CodexSwitchCopyKey = keyof typeof CODEX_SWITCH_ZH_CN;

function interpolate(template: string, values?: Readonly<Record<string, unknown>>): string {
  if (!values) return template;
  return template.replace(/\{([A-Za-z0-9_]+)\}/g, (placeholder, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : placeholder,
  );
}

function codexSwitchText(
  key: CodexSwitchCopyKey,
  values?: Readonly<Record<string, unknown>>,
  locale: UiLocale = readUiLocale(),
): string {
  const template = locale === "zh-CN" ? CODEX_SWITCH_ZH_CN[key] : key;
  return interpolate(template, values);
}

export function useCodexSwitchText() {
  const requestedLocale = useLocale();
  const locale: UiLocale = isChineseLocale(requestedLocale) ? "zh-CN" : "en";
  return (key: CodexSwitchCopyKey, values?: Readonly<Record<string, unknown>>) =>
    codexSwitchText(key, values, locale);
}
