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
} as const satisfies Record<string, string>;

export type ChatHintCopyKey = keyof typeof CHAT_HINT_ZH_CN;

const CHAT_HINT_EN_OVERRIDES: Partial<Record<ChatHintCopyKey, string>> = {
  "Switch reason": "Reason",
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
  const template = locale === "zh-CN" ? CHAT_HINT_ZH_CN[key] : (CHAT_HINT_EN_OVERRIDES[key] ?? key);
  return interpolate(template, values);
}

export function useChatHintText() {
  const requestedLocale = useLocale();
  const locale: UiLocale = isChineseLocale(requestedLocale) ? "zh-CN" : "en";
  return (key: ChatHintCopyKey, values?: Readonly<Record<string, unknown>>) =>
    chatHintText(key, values, locale);
}
