import { useLocale } from "gt-react";

import { readUiLocale, type UiLocale } from "~/i18n";
import { isChineseLocale } from "~/i18n/customLocale";

const OVERVIEW_ZH_CN = {
  // Entry points & page title
  "Panoramic board": "全景看板",
  Threads: "会话",
  "Swarm collaboration": "Swarm 协作看板",

  // 4-column status headers & badges
  "Running column": "进行中",
  "Needs you column": "等你确认",
  "Done column": "已完成",
  "Error column": "出错",
  "Needs approval": "待审批",
  "Needs answer": "待回答",
  "Plan review": "待确认计划",
  Pending: "待处理",
  Starting: "启动中",
  Queued: "排队中",
  Waiting: "等待中",
  Running: "运行中",
  Background: "后台运行",
  "Run failed": "运行失败",
  "Connection error": "连接异常",
  Completed: "已完成",
  Stopped: "已停止",
  Settled: "已收尾",
  Idle: "空闲",

  // Filter bar & toggles
  "Search threads placeholder": "搜索会话标题、项目、模型或分支...",
  "Search threads": "搜索会话",
  "Clear search": "清空搜索",
  "All projects": "全部项目",
  "Filter by project": "按项目筛选",
  "Relationship graph": "关系图",
  "Status board": "状态看板",
  "Clear filters": "重置筛选",
  "Showing {shown} of {total} threads": "共 {total} 个会话，当前显示 {shown} 个",

  // Thread card & subagent tree
  "Untitled thread": "未命名会话",
  "No project": "无项目",
  "Open thread": "进入会话",
  "Open in split": "分屏打开",
  "From parent: {title}": "所属父会话：{title}",
  "No threads yet": "暂无会话",
  "No threads in this column": "暂无会话",
  "No matching threads": "没有符合筛选条件的会话",
  "No matching threads hint": "试试清空搜索关键词或切换筛选条件。",
  "Filter by status": "按状态筛选",
  "Filter by this project": "点击仅查看此项目",
  "Clear project filter": "点击取消项目筛选",
  "All statuses": "全部",
  "Running summary": "运行中",
  "Needs attention summary": "需要处理",
  "Completed summary": "已完成",
  "More completed children": "还有 {count} 个已完成",
  "Collapse completed children": "收起已完成",
  "Archive completed children": "归档已完成的子任务",
  "Archive completed children confirm": "将归档 {count} 个已完成的子任务，可在设置的已归档会话里恢复。",
  "Confirm archive": "确认归档",
  Cancel: "取消",
  "Archiving completed children": "归档中…",
  "Archive completed children failed": "部分子任务归档失败，请稍后重试。",

  // Swarm board view
  "Swarm boards list": "协作房间",
  "Swarm refresh": "手动刷新",
  "Swarm refreshing": "刷新中…",
  "Auto refresh 8s": "每 8 秒自动刷新",
  "Auto refresh paused hint": "切换标签页或隐藏窗口时自动暂停请求",
  "Last scanned {time}": "上次扫描：{time}",
  "No swarm boards found": "暂未发现本地 Swarm 协作记录",
  "No swarm boards hint":
    "当使用 /swarm 启动多智能体协作后，协作目标、成员状态与实时消息板会自动展示在这里。",
  "Swarm load failed": "读取 Swarm 看板失败",
  "Retry scan": "重试",
  "Goal banner": "协作目标",
  "Task groups": "任务分组",
  "Ungrouped tasks": "其他任务",
  "Members wall": "成员状态墙",
  "Active members {active}/{total}": "活跃 {active} / 总计 {total}",
  "Show killed members ({count})": "显示已结束成员 ({count})",
  "Hide killed members": "收起已结束成员",
  "Role coordinator": "总协调",
  "Role worker": "协作员",
  "Phase RUNNING": "运行中",
  "Phase WAITING": "待命中",
  "Phase STOPPED": "已暂停",
  "Phase KILLED": "已结束",
  "Phase UNKNOWN": "状态未知",
  "Last read #{seq}": "已读 #{seq}",
  "Live message stream": "实时消息流",
  "Filter messages placeholder": "筛选发送者或消息关键词...",
  "Newest first": "最新在前",
  "Oldest first": "时间正序",
  "Board truncated hint": "仅展示最近 {count} 条消息",
  "No messages yet": "消息板暂无记录",
  "Expand message": "展开全文",
  "Collapse message": "收起",
  "{count} messages": "{count} 条消息",
  "{count} active": "{count} 活跃",
  "Network error": "网络请求失败",

  // Relative time
  "Just now": "刚刚",
  "{count}m ago": "{count} 分钟前",
  "{count}h ago": "{count} 小时前",
  "{count}d ago": "{count} 天前",
  "{count}mo ago": "{count} 个月前",
} as const satisfies Record<string, string>;

export type OverviewCopyKey = keyof typeof OVERVIEW_ZH_CN;

const OVERVIEW_EN_OVERRIDES: Partial<Record<OverviewCopyKey, string>> = {
  "Running column": "Running",
  "Needs you column": "Needs You",
  "Done column": "Done",
  "Error column": "Error",
  "Search threads placeholder": "Search thread title, project, model, or branch...",
  "Auto refresh paused hint": "Pauses automatically when this tab or window is hidden",
  "No swarm boards hint":
    "Start a /swarm collaboration to inspect its goal, member wall, and live message stream here.",
  "Role coordinator": "Coordinator",
  "Role worker": "Worker",
  "Phase RUNNING": "Running",
  "Phase WAITING": "Waiting",
  "Phase STOPPED": "Stopped",
  "Phase KILLED": "Ended",
  "Phase UNKNOWN": "Unknown",
  "Board truncated hint": "Showing latest {count} messages",
  "Filter messages placeholder": "Filter sender or message text...",
  "Just now": "just now",
  "No matching threads hint": "Try clearing your search or switching filters.",
  "Filter by status": "Filter by status",
  "Filter by this project": "Filter to this project",
  "Clear project filter": "Show all projects",
  "All statuses": "All",
  "Running summary": "Running",
  "Needs attention summary": "Needs attention",
  "Completed summary": "Completed",
  "More completed children": "{count} more completed",
  "Collapse completed children": "Show fewer",
  "Archive completed children": "Archive completed sub-tasks",
  "Archive completed children confirm": "This will archive {count} completed sub-tasks. You can restore them from Archived threads in Settings.",
  "Confirm archive": "Archive",
  "Archiving completed children": "Archiving…",
  "Archive completed children failed": "Failed to archive some sub-tasks. Please try again.",
};

function interpolate(template: string, values?: Readonly<Record<string, unknown>>): string {
  if (!values) return template;
  return template.replace(/\{([A-Za-z0-9_]+)\}/g, (placeholder, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : placeholder,
  );
}

export function overviewText(
  key: OverviewCopyKey,
  values?: Readonly<Record<string, unknown>>,
  locale: UiLocale = readUiLocale(),
): string {
  const template = locale === "zh-CN" ? OVERVIEW_ZH_CN[key] : (OVERVIEW_EN_OVERRIDES[key] ?? key);
  return interpolate(template, values);
}

export function useOverviewText() {
  const requestedLocale = useLocale();
  const locale: UiLocale = isChineseLocale(requestedLocale) ? "zh-CN" : "en";
  return {
    locale,
    t: (key: OverviewCopyKey, values?: Readonly<Record<string, unknown>>) =>
      overviewText(key, values, locale),
  };
}
