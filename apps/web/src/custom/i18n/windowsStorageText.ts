import { useLocale } from "gt-react";

import { type UiLocale } from "~/i18n";
import { isChineseLocale } from "~/i18n/customLocale";

const WINDOWS_STORAGE_ZH_CN = {
  "Storage unsupported platform": "存储与清理目前支持 macOS 与 Windows",
  "Windows last cleanup staging": "上次清理：回收暂存中还有 {size}",
  "Windows undo staging window":
    "还剩 {days} 天可以一键撤销，到期后仅自动清空本应用创建的回收批次。",
  "Windows undo staging button": "撤销回收暂存里的部分",
  "Windows system caches step": "系统与应用缓存",
  "Windows storage note staging":
    "在 Windows 上，可安全重建的开发者缓存直接释放；「看一眼」项目会先移入本应用受控的回收暂存，7 天内随时可撤销；抢救归档可在资源管理器中打开。",
  "Windows storage note rules":
    "删除由固定安全规则决定，不会触碰系统目录、工作区未提交改动或聊天数据库。",
  "Windows result hint":
    "Windows 模式：看一眼项目会移入受控回收暂存（7 天内可撤销），抢救目录将通过资源管理器打开。",
  "Windows nothing restored":
    "没有内容可以恢复。对应条目可能已从回收暂存中清理，或原目录已发生变动。",

  // Subagent lossless archive card
  "Subagent archive title": "历史子代理无损归档",
  "Subagent archive subtitle":
    "仅扫描当前服务数据目录中超过 {days} 天未变动的旧子代理会话与临时工作目录。归档为无损移动，随时可一键还原，原路径已有文件时拒绝覆盖。",
  "Subagent archive refresh": "重新扫描",
  "Subagent archive scanning": "扫描中…",
  "Subagent candidates heading": "可归档历史目录",
  "Subagent archived heading": "已归档历史记录",
  "Subagent candidates empty": "当前没有超过 {days} 天未变动的旧子代理目录。",
  "Subagent archived empty": "暂无已归档的子代理记录。",
  "Subagent kind brain": "子代理会话",
  "Subagent kind scratch": "临时工作区",
  "Subagent archive action": "无损归档",
  "Subagent archiving": "归档中…",
  "Subagent restore action": "一键恢复",
  "Subagent restoring": "恢复中…",
  "Subagent delete action": "永久删除",
  "Subagent deleting": "删除中…",
  "Subagent delete confirm": "永久删除「{name}」（{size}）？删除后无法恢复。",
  "Subagent file count": "{count} 个文件",
  "Subagent age days": "{days} 天未变动",
  "Subagent archived at": "归档于 {time}",
  "Subagent original exists warning": "原位置已有内容，恢复操作不会覆盖这些文件。",
  "Subagent archive success": "已无损归档「{name}」（{size}），可随时从下方列表恢复。",
  "Subagent restore success": "已将「{name}」无损恢复至原路径。",
  "Subagent delete success": "已永久删除归档「{name}」，释放 {size}。",
  "Subagent load failed": "读取归档清单失败",
  "Subagent archive failed": "归档失败",
  "Subagent restore failed": "恢复失败",
  "Subagent delete failed": "永久删除失败",
  "Subagent restore cleanup incomplete":
    "文件已恢复到原位置，可以继续使用。还有一部分归档副本未清理。如需清理，请先确认恢复的文件齐全，再请微光服务器的管理员处理。",
  "Subagent restore conflict": "原路径已存在内容，为防止数据丢失已拒绝覆盖恢复。",
  "Subagent network error": "网络请求失败",
} as const satisfies Record<string, string>;

type WindowsStorageCopyKey = keyof typeof WINDOWS_STORAGE_ZH_CN;

const WINDOWS_STORAGE_EN: Record<WindowsStorageCopyKey, string> = {
  "Storage unsupported platform": "Storage & cleanup is currently supported on macOS and Windows",
  "Windows last cleanup staging": "Last cleanup: {size} is still in recycle staging",
  "Windows undo staging window":
    "You can undo it for {days} more days. After that, this app clears only its own staging batch.",
  "Windows undo staging button": "Undo staged items",
  "Windows system caches step": "System and app caches",
  "Windows storage note staging":
    "On Windows, rebuildable developer caches are freed directly; Take a look items move to managed recycle staging with 7-day undo, and rescue folders open in File Explorer.",
  "Windows storage note rules":
    "Deletion is decided by fixed safety rules and never touches system folders, uncommitted work, or chat databases.",
  "Windows result hint":
    "Windows mode: Take a look items move to managed recycle staging (7-day undo), and rescue folders open in File Explorer.",
  "Windows nothing restored":
    "Nothing could be restored. The staged batch may have expired or the original folder changed.",

  "Subagent archive title": "Lossless subagent archives",
  "Subagent archive subtitle":
    "Scans only stale subagent session and scratch folders older than {days} days inside this server's data directory. Archiving moves folders losslessly and restore refuses to overwrite existing paths.",
  "Subagent archive refresh": "Rescan",
  "Subagent archive scanning": "Scanning…",
  "Subagent candidates heading": "Stale folders ready to archive",
  "Subagent archived heading": "Archived history",
  "Subagent candidates empty": "No stale subagent folders older than {days} days were found.",
  "Subagent archived empty": "No archived subagent folders yet.",
  "Subagent kind brain": "Subagent session",
  "Subagent kind scratch": "Scratch workspace",
  "Subagent archive action": "Archive losslessly",
  "Subagent archiving": "Archiving…",
  "Subagent restore action": "Restore",
  "Subagent restoring": "Restoring…",
  "Subagent delete action": "Delete permanently",
  "Subagent deleting": "Deleting…",
  "Subagent delete confirm": "Permanently delete “{name}” ({size})? This cannot be undone.",
  "Subagent file count": "{count} files",
  "Subagent age days": "Idle {days}d",
  "Subagent archived at": "Archived {time}",
  "Subagent original exists warning":
    "The original location already contains data. Restoring will not overwrite it.",
  "Subagent archive success":
    "Archived “{name}” ({size}) losslessly. You can restore it anytime below.",
  "Subagent restore success": "Restored “{name}” back to its original path.",
  "Subagent delete success": "Permanently deleted “{name}”, freeing {size}.",
  "Subagent load failed": "Could not load subagent archives",
  "Subagent archive failed": "Archive failed",
  "Subagent restore failed": "Restore failed",
  "Subagent delete failed": "Delete failed",
  "Subagent restore cleanup incomplete":
    "Your files are back in their original location and ready to use. Part of the archive copy remains. To remove it, first check that all your files are there, then ask your Glimmer server administrator to clean up the archive.",
  "Subagent restore conflict":
    "Original path already exists. Restore was refused to avoid overwriting data.",
  "Subagent network error": "Network request failed",
};

function interpolate(template: string, values?: Readonly<Record<string, unknown>>): string {
  if (!values) return template;
  return template.replace(/\{([A-Za-z0-9_]+)\}/g, (placeholder, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : placeholder,
  );
}

export function useWindowsStorageText() {
  const requestedLocale = useLocale();
  const locale: UiLocale = isChineseLocale(requestedLocale) ? "zh-CN" : "en";
  return {
    locale,
    t: (key: WindowsStorageCopyKey, values?: Readonly<Record<string, unknown>>) => {
      const template = locale === "zh-CN" ? WINDOWS_STORAGE_ZH_CN[key] : WINDOWS_STORAGE_EN[key];
      return interpolate(template, values);
    },
  };
}
