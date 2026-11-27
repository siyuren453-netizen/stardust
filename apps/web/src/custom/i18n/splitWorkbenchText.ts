import { useLocale } from "gt-react";

import { readUiLocale, type UiLocale } from "~/i18n";
import { isChineseLocale } from "~/i18n/customLocale";

const SPLIT_WORKBENCH_ZH_CN = {
  // Toolbar & layout selector
  "Split workbench": "分屏工作台",
  "Layout single": "单屏",
  "Layout two-col": "左右双屏",
  "Layout two-row": "上下双屏",
  "Layout three-pane": "三格分屏",
  "Layout grid-2x2": "四格 2×2",
  "Split pane count ({count})": "当前 {count} 格",
  "Close split view": "一键回单屏",
  "Split view paused on narrow screen": "当前窗口较窄，已自动收起为单屏（分屏状态已保留）",
  "Semantic edge glow": "语义状态边光",
  "Semantic edge glow hint": "按待确认、出错或后台完成显示静态边光",
  "Turn model footer": "单轮模型切换页脚",
  "Turn model footer hint": "在回复下方显示本轮模型与切换轨迹",

  // Semantic edge glow status labels
  "Edge glow attention": "等你确认",
  "Edge glow error": "运行出错",
  "Edge glow done": "后台刚完成",

  // Split pane header & picker
  "Primary pane": "主对话",
  "Split pane {index}": "副格 {index}",
  "Select a thread to compare": "选择要并排对照的会话",
  "Pick a thread from the list below to follow live updates side by side.":
    "选一个会话放在这里，即可与主对话实时并排对照。",
  "Switch thread": "切换会话",
  "Search threads...": "搜索会话或项目…",
  "No matching threads": "没有找到匹配的会话",
  "No threads available": "当前没有可选会话",
  "Active & attention": "运行中 / 待关注",
  "Recent threads": "近期会话",
  "Open in primary": "主屏打开（可输入）",
  "Swap with pane {index}": "与副格 {index} 互换",
  "Swap panes": "互换副格",
  "Maximize pane": "最大化此格",
  "Restore split layout": "还原分屏",
  "Close pane": "关闭副格",
  "Clear pane": "取消选择",
  "Read-only live mirror": "实时只读镜像",
  "Thread loading...": "正在同步会话内容…",
  "Thread unavailable": "会话暂时不可用",
  "Thread was deleted or disconnected.": "该会话可能已删除，或所属环境暂未连接。",
  "Untitled thread": "未命名会话",
  "In primary": "主屏中",
  "In split": "已分屏",
  Running: "运行中",
  Waiting: "等你确认",
  Error: "出错",
  Done: "刚完成",
  Idle: "空闲",
  Working: "正在生成",
  "Open in main chat to view this visual.": "切到主屏打开即可查看此可视化内容。",

  // Cross-model turn footer
  "Turn model details": "本轮模型与切换详情",
  "Model switched": "跨模型切换",
  "Same turn fallback": "本轮切换 / 回退",
  "Switched from previous turn": "相对上轮切换",
  "Current model": "本轮模型",
  "Switch path": "切换轨迹",
  Provider: "供应商",
  Duration: "耗时",
  Attempts: "尝试与回退",
  Status: "运行状态",
  "Run ID": "本轮 ID",
  "View usage": "查看额度统计",
  "Copy run ID": "复制 runId",
  Copied: "已复制",
  "Attempt count ({count})": "{count} 次尝试",
  "Fallback count ({count})": "含 {count} 次回退",
  "Single attempt": "单次完成",
  "Duration unavailable": "暂无记录",
  "Duration under 1s": "<1 秒",
  "Duration seconds ({seconds})": "{seconds} 秒",
  "Duration minutes ({minutes})": "{minutes} 分",
  "Duration minutes seconds ({minutes} {seconds})": "{minutes} 分 {seconds} 秒",
  "Duration hours minutes ({hours} {minutes})": "{hours} 小时 {minutes} 分",
  "Status completed": "已完成",
  "Status running": "运行中",
  "Status failed": "失败",
  "Status interrupted": "已中断",
  "Status cancelled": "已取消",
  "Status queued": "排队中",
  "Status waiting": "等待中",
  "Status starting": "启动中",
  "Status preparing": "准备中",
  "Status rolled_back": "已回滚",
  "Usage limit continuation": "额度自动续接",
  "Provider fallback": "供应商回退",
  "Restart continuation": "重启续接",
  "Manual continuation": "手动续接",
  "Context handoff": "跨模型交接",
} as const satisfies Record<string, string>;

export type SplitWorkbenchCopyKey = keyof typeof SPLIT_WORKBENCH_ZH_CN;

const SPLIT_WORKBENCH_EN_OVERRIDES: Partial<Record<SplitWorkbenchCopyKey, string>> = {
  "Layout single": "Single",
  "Layout two-col": "2 Columns",
  "Layout two-row": "2 Rows",
  "Layout three-pane": "3 Panes",
  "Layout grid-2x2": "2×2 Grid",
  "Split pane count ({count})": "{count} panes",
  "Semantic edge glow hint": "Static border glow for attention, error, or completed panes",
  "Turn model footer hint": "Show actual model and switch path beneath assistant replies",
  "Edge glow attention": "Needs attention",
  "Edge glow error": "Run failed",
  "Edge glow done": "Completed",
  "Attempt count ({count})": "{count} attempts",
  "Fallback count ({count})": "{count} fallbacks",
  "Duration under 1s": "<1s",
  "Duration seconds ({seconds})": "{seconds}s",
  "Duration minutes ({minutes})": "{minutes}m",
  "Duration minutes seconds ({minutes} {seconds})": "{minutes}m {seconds}s",
  "Duration hours minutes ({hours} {minutes})": "{hours}h {minutes}m",
  "Status completed": "Completed",
  "Status running": "Running",
  "Status failed": "Failed",
  "Status interrupted": "Interrupted",
  "Status cancelled": "Cancelled",
  "Status queued": "Queued",
  "Status waiting": "Waiting",
  "Status starting": "Starting",
  "Status preparing": "Preparing",
  "Status rolled_back": "Rolled back",
};

function interpolate(template: string, values?: Readonly<Record<string, unknown>>): string {
  if (!values) return template;
  return template.replace(/\{([A-Za-z0-9_]+)\}/g, (placeholder, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : placeholder,
  );
}

export function splitWorkbenchText(
  key: SplitWorkbenchCopyKey,
  values?: Readonly<Record<string, unknown>>,
  locale: UiLocale = readUiLocale(),
): string {
  const template =
    locale === "zh-CN" ? SPLIT_WORKBENCH_ZH_CN[key] : (SPLIT_WORKBENCH_EN_OVERRIDES[key] ?? key);
  return interpolate(template, values);
}

export function useSplitWorkbenchText() {
  const requestedLocale = useLocale();
  const locale: UiLocale = isChineseLocale(requestedLocale) ? "zh-CN" : "en";
  return {
    locale,
    t: (key: SplitWorkbenchCopyKey, values?: Readonly<Record<string, unknown>>) =>
      splitWorkbenchText(key, values, locale),
  };
}
