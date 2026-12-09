import { useLocale } from "gt-react";

import type { UiLocale } from "~/i18n";
import { isChineseLocale } from "~/i18n/customLocale";
import { platformShortcutText } from "~/lib/platformShortcutText";

const OUTLINE_ZH_CN = {
  Outline: "大纲",
  "{count} turns": "{count} 轮",
  "Conversation outline": "提示词大纲",
  "Search prompts...": "搜索提示词…",
  "Search conversation prompts": "搜索会话提示词",
  "Clear search": "清空搜索",
  "Previous turn (Alt+Up)": "上一轮 (Alt+↑)",
  "Next turn (Alt+Down)": "下一轮 (Alt+↓)",
  Current: "当前",
  "No matching turns": "没有找到匹配的轮次",
  "Shortcut hint": "Alt+↑ / Alt+↓ 快速切轮",
  "Collapse steps": "收起步骤",
  "Restore steps": "恢复展开",
  "Collapse expanded historical steps": "一键收起已展开的历史步骤",
  "Restore previously collapsed steps": "恢复刚才收起的历史步骤",
  "Attachment prompt": "（附件或空白提示词）",
  "Showing {matched} of {total}": "匹配 {matched} / {total} 轮",
  "Jump to turn #{index}: {summary}": "跳转到第 {index} 轮：{summary}",
} as const satisfies Record<string, string>;

type OutlineCopyKey = keyof typeof OUTLINE_ZH_CN;

const OUTLINE_EN_OVERRIDES: Partial<Record<OutlineCopyKey, string>> = {
  "Previous turn (Alt+Up)": "Previous turn (Alt+↑)",
  "Next turn (Alt+Down)": "Next turn (Alt+↓)",
  "Shortcut hint": "Alt+↑ / Alt+↓ to switch turns",
  "Attachment prompt": "(Attachment or empty prompt)",
};

function interpolate(template: string, values?: Readonly<Record<string, unknown>>): string {
  if (!values) return template;
  return template.replace(/\{([A-Za-z0-9_]+)\}/g, (placeholder, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : placeholder,
  );
}

function outlineText(
  key: OutlineCopyKey,
  values?: Readonly<Record<string, unknown>>,
  locale: UiLocale = "en",
): string {
  const template = locale === "zh-CN" ? OUTLINE_ZH_CN[key] : (OUTLINE_EN_OVERRIDES[key] ?? key);
  return platformShortcutText(interpolate(template, values));
}

export function useOutlineText() {
  const requestedLocale = useLocale();
  const locale: UiLocale = isChineseLocale(requestedLocale) ? "zh-CN" : "en";
  return (key: OutlineCopyKey, values?: Readonly<Record<string, unknown>>) =>
    outlineText(key, values, locale);
}
