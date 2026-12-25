import { useLocale } from "gt-react";

import { isChineseLocale } from "~/i18n/customLocale";

const SESSION_DATA_COPY = {
  title: ["会话数据管理", "Session data management"],
  refresh: ["刷新", "Refresh"],
  loading: ["正在读取会话数据…", "Reading session data…"],
  loadFailed: [
    "暂时无法读取会话数据，请刷新重试。",
    "Could not read session data. Try refreshing.",
  ],
  total: ["数据总占用", "Total data usage"],
  database: ["数据库", "Database"],
  history: ["Agent 历史数据", "Agent history"],
  supportingFiles: ["附件与日志", "Attachments and logs"],
  transfers: ["中转箱", "File transfers"],
  compact: ["一键在线清理", "Clean up online"],
  reclaim: ["预约下次重启时缩容一次", "Reclaim space once on next restart"],
  scheduled: ["已预约下次重启时缩容", "Space reclamation scheduled for next restart"],
  external: ["外置数据目录", "External data directory"],
  mounted: ["已挂载", "Mounted"],
  unmounted: ["外置盘未挂载", "External drive not mounted"],
  defaultPath: ["使用默认目录", "Using the default directory"],
  activePath: ["当前目录 {path}", "Current directory {path}"],
  databaseUsage: [
    "数据库占用 {size}，其中事件历史占用 {events}",
    "Database uses {size}, including {events} of event history",
  ],
  clean: ["清理过期缓存与历史记录", "Clean up old caches and history"],
  cleanSelected: ["清理已选类别", "Clean selected categories"],
  cacheAge: ["清理时间范围", "Cache age threshold"],
  useDefaults: ["各类别默认", "Category defaults"],
  days: ["{days} 天", "{days} days"],
  bucketStats: [
    "默认清理 {days} 天前的数据，可清理 {count} 项（{size}）",
    "Default age: {days} days. {count} eligible items ({size})",
  ],
  bucketTotal: ["共 {count} 项，占用 {size}", "{count} items using {size}"],
  nothingCleanable: ["当前没有可清理的类别。", "No categories can be cleaned right now."],
  "antigravity-conversations": ["Antigravity 对话缓存", "Antigravity conversation cache"],
  "antigravity-brain": ["Antigravity 思考与产物", "Antigravity work and artifacts"],
  "antigravity-tmp": ["Antigravity 临时文件", "Antigravity temporary files"],
  "codex-cache": ["Codex 缓存与残留文件", "Codex cache and leftover files"],
  logs: ["轮转日志", "Rotated logs"],
  "orphan-attachments": ["未被会话引用的附件", "Unreferenced attachments"],
  ranking: ["会话占用排行", "Session storage ranking"],
  search: ["搜索会话或项目", "Search sessions or projects"],
  sort: ["排序", "Sort order"],
  size: ["占用从大到小", "Largest first"],
  recent: ["最近活跃优先", "Most recently active"],
  all: ["全部", "All"],
  archived: ["仅已归档", "Archived only"],
  subagents: ["仅子智能体", "Subagents only"],
  selectThread: ["选择会话 {title}", "Select session {title}"],
  unknownThread: ["未命名会话", "Untitled session"],
  pinned: ["置顶", "Pinned"],
  active: ["运行中", "Running"],
  archivedStatus: ["已归档", "Archived"],
  isSubagent: ["子智能体", "Subagent"],
  protectedAssistant: ["受保护助手", "Protected assistant"],
  protected: ["受保护", "Protected"],
  messageCount: ["{count} 条消息", "{count} messages"],
  updated: ["最后活跃 {time}", "Last active {time}"],
  emptyThreads: ["没有符合条件的会话。", "No matching sessions."],
  more: ["显示更多", "Show more"],
  selection: [
    "已选 {count} 个会话，估算占用 {size}",
    "{count} sessions selected, using about {size}",
  ],
  delete: ["删除已选会话", "Delete selected sessions"],
  archiveAge: ["归档会话保留天数", "Archived session age threshold"],
  deleteArchived: [
    "清理超过 {days} 天的已归档会话",
    "Delete archived sessions older than {days} days",
  ],
  automatic: ["自动定期清理", "Automatic cleanup"],
  automaticArchived: [
    "自动清理 {days} 天前的已归档会话",
    "Automatically delete archived sessions after {days} days",
  ],
  automaticProvider: [
    "自动清理 {days} 天前的 Agent 历史缓存",
    "Automatically clean Agent history after {days} days",
  ],
  automaticArchiveDays: ["自动清理归档会话的保留天数", "Automatic archived session retention"],
  automaticProviderDays: ["自动清理历史缓存的保留天数", "Automatic Agent history retention"],
  cancel: ["取消", "Cancel"],
  confirm: ["确认清理", "Confirm cleanup"],
  confirmDelete: ["永久删除", "Delete permanently"],
  cleanConfirmDefault: [
    "按各类别的默认时间范围永久清理以下数据：{buckets}。",
    "Permanently remove data from these categories using their default age limits: {buckets}.",
  ],
  cleanConfirmDays: [
    "永久清理以下类别中超过 {days} 天的数据：{buckets}。",
    "Permanently remove data older than {days} days from: {buckets}.",
  ],
  deleteConfirm: [
    "将永久删除 {count} 个会话及其消息，无法恢复。这些会话估算占用 {size}。",
    "Permanently delete {count} sessions and their messages. This cannot be undone. Estimated usage: {size}.",
  ],
  archivedConfirm: [
    "将永久删除超过 {days} 天的已归档会话及其消息。置顶、运行中和受保护助手会话会保留。",
    "Permanently delete archived sessions older than {days} days and their messages. Pinned, running, and protected assistant sessions are kept.",
  ],
  pending: ["正在处理会话数据…", "Working on session data…"],
  failed: [
    "操作未完成，请刷新查看最新状态。",
    "The operation did not finish. Refresh to check the current state.",
  ],
  settingsFailed: ["未能保存自动清理设置。", "Could not save automatic cleanup settings."],
  compacted: ["数据库已压缩，释放 {size}", "Database compacted. Freed {size}"],
  cleaned: [
    "已清理 {count} 项，释放 {size}，跳过 {skipped} 项",
    "Cleaned {count} items, freed {size}, skipped {skipped}",
  ],
  deleted: [
    "已删除 {count} 个会话，跳过 {skipped} 个，附件释放 {size}",
    "Deleted {count} sessions, skipped {skipped}, freed {size} of attachments",
  ],
} as const;

export type SessionDataCopyKey = keyof typeof SESSION_DATA_COPY;
export type SessionDataCopy = (
  key: SessionDataCopyKey,
  values?: Readonly<Record<string, number | string>>,
) => string;

export function useSessionDataText() {
  const locale = useLocale();
  const isZh = isChineseLocale(locale);
  const language = isZh ? 0 : 1;
  const t: SessionDataCopy = (key, values) =>
    SESSION_DATA_COPY[key][language].replace(/\{(\w+)\}/gu, (match, name: string) =>
      String(values?.[name] ?? match),
    );
  return { t, isZh, locale };
}
