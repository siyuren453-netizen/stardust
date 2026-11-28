import { useLocale } from "gt-react";

import type { UiLocale } from "~/i18n";
import { isChineseLocale } from "~/i18n/customLocale";

const SWARM_NATIVE_ZH_CN = {
  "Native board": "原生看板",
  "Classic view": "经典视图",
  "Starting native board": "正在打开原生 Swarm 看板…",
  "Native board title": "Antigravity Swarm 看板",
  "Native board failed": "原生 Swarm 看板没能打开，先为你显示经典视图",
  "Retry native board": "重试原生看板",
  "Conversation ID copied": "已复制对话 ID",
  "Conversation ID copied hint": "这个成员的对话在 Antigravity 里，可以用这个 ID 找到它",
  "Conversation ID copy failed": "没能复制对话 ID",
} as const satisfies Record<string, string>;

type SwarmNativeCopyKey = keyof typeof SWARM_NATIVE_ZH_CN;

const SWARM_NATIVE_EN: Record<SwarmNativeCopyKey, string> = {
  "Native board": "Native board",
  "Classic view": "Classic view",
  "Starting native board": "Opening the native swarm board…",
  "Native board title": "Antigravity swarm board",
  "Native board failed": "The native swarm board could not open, so the classic view is shown",
  "Retry native board": "Retry native board",
  "Conversation ID copied": "Conversation ID copied",
  "Conversation ID copied hint":
    "This member's conversation lives in Antigravity; use the ID to find it there",
  "Conversation ID copy failed": "Could not copy the conversation ID",
};

export function useSwarmNativeText() {
  const locale: UiLocale = isChineseLocale(useLocale()) ? "zh-CN" : "en";
  return (key: SwarmNativeCopyKey) =>
    locale === "zh-CN" ? SWARM_NATIVE_ZH_CN[key] : SWARM_NATIVE_EN[key];
}
