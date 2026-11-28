import { useLocale } from "gt-react";

import { readUiLocale, type UiLocale } from "~/i18n";
import { isChineseLocale } from "~/i18n/customLocale";

const CHAT_HINT_ZH_CN = {
  // Model context handoff divider
  "Model switched · next message carries earlier conversation":
    "已切换模型，下一条消息会自动带上前面的对话",
  "Model switched with earlier conversation": "已切换模型，并带上了前面的对话",
  "Couldn't carry earlier conversation to the new model": "切换模型时未能带上前面的对话",

  // Auto-switch notice expanded details
  "Account switch details": "自动换号详情",
  "Previous account": "原账号",
  "Current account": "当前账号",
  "Switch reason": "切换原因",
  "Quota reached on the previous account": "原账号额度已用完，已自动切换到可用账号继续对话",
  "Quota or rate limit reached on the previous account":
    "原账号额度已用完或请求太频繁，已自动切换到可用账号继续对话",

  // Composer footer session stats bar (clean human-readable labels & hover details)
  "Conversation round: 1": "已对话 1 轮",
  "Conversation rounds: {count}": "已对话 {count} 轮",
  "Round {count}": "第 {count} 轮",
  "Context used {percent}%": "上下文已用 {percent}%",
  "Used {tokens} tokens": "已用 {tokens} 令牌",
  "Average speed {rate} tok/s": "输出速率 {rate} 令牌/秒",
  "Total {tokens} tokens": "累计 {tokens} 令牌",
  "Cache hit {percent}%": "缓存命中 {percent}%",
  "{count} step": "共 {count} 步",
  "{count} steps": "共 {count} 步",
  "Click for details": "点击查看详情",
  "Reported after this turn": "本轮结束后统计",
  "In progress": "进行中",
  Preparing: "准备中",
  "Connecting to the model": "连接模型中",
  Queued: "排队中",
  Waiting: "等待中",
  Disconnected: "连接已断开",
  "Elapsed {duration}": "已用 {duration}",
  "{seconds}s": "{seconds} 秒",
  "{minutes}m": "{minutes} 分",
  "{minutes}m {seconds}s": "{minutes} 分 {seconds} 秒",
  "{hours}h {minutes}m": "{hours} 小时 {minutes} 分",
  "Session total tokens": "本会话累计",
  "Cache read": "缓存读取",
} as const satisfies Record<string, string>;

export type ChatHintCopyKey = keyof typeof CHAT_HINT_ZH_CN;

const CHAT_HINT_EN_OVERRIDES: Partial<Record<ChatHintCopyKey, string>> = {
  "Switch reason": "Reason",
  "Conversation round: 1": "1 round",
  "Conversation rounds: {count}": "{count} rounds",
  "Context used {percent}%": "Context {percent}%",
  "Average speed {rate} tok/s": "Output {rate} tok/s",
  "Reported after this turn": "Stats appear after this turn",
  "Connecting to the model": "Connecting",
  "Session total tokens": "Session total",
};

function interpolate(template: string, values?: Readonly<Record<string, unknown>>): string {
  if (!values) return template;
  return template.replace(/\{([A-Za-z0-9_]+)\}/g, (placeholder, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : placeholder,
  );
}

export function chatHintText(
  key: ChatHintCopyKey,
  values?: Readonly<Record<string, unknown>>,
  locale: UiLocale = readUiLocale(),
): string {
  const template =
    locale === "zh-CN" ? CHAT_HINT_ZH_CN[key] : (CHAT_HINT_EN_OVERRIDES[key] ?? key);
  return interpolate(template, values);
}

export function useChatHintText() {
  const requestedLocale = useLocale();
  const locale: UiLocale = isChineseLocale(requestedLocale) ? "zh-CN" : "en";
  return (key: ChatHintCopyKey, values?: Readonly<Record<string, unknown>>) =>
    chatHintText(key, values, locale);
}
