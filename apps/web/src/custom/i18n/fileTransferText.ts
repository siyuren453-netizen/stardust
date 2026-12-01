import { useLocale } from "gt-react";

import { readUiLocale, type UiLocale } from "~/i18n";
import { isChineseLocale } from "~/i18n/customLocale";

const FILE_TRANSFER_ZH_CN = {
  // Entry & header
  "File transfer": "文件互传",
  "Close file transfer": "关闭文件互传",
  "Tab host files": "电脑文件",
  "Tab dropbox": "中转箱",
  "Status connected": "实时同步中",
  "Status connecting": "正在连接",
  "Status reconnecting": "正在重连",
  "Status paused": "后台已暂停",
  Refresh: "刷新",
  "Clear expired": "清空过期",
  "Clear all": "清空全部",

  // Drop & upload zone
  "Drop overlay title": "松手立即上传",
  "Drop overlay subtitle": "支持一次拖入多个文件或截图",
  "Upload title": "拖入文件，或点击选择上传",
  "Upload subtitle": "支持多选与 Ctrl+V 粘贴截图，单文件最大 {limit}",
  "Choose files": "选择文件",
  "Choose files aria": "选择要上传的文件",

  // Text snippet composer
  "Text placeholder": "输入或粘贴文字片段，跨设备同步复制...",
  "Text input aria": "文字片段内容",
  "Shortcut hint": "Ctrl+Enter 发送",
  "Send text": "发送文字",
  "Sending text": "发送中...",
  "Pasted into text box": "已将剪贴板文字填入输入框，按 Ctrl+Enter 即可发送",

  // Upload queue
  "Upload queue heading": "正在上传 ({count})",
  "Upload queued": "等待上传",
  "Upload canceled": "已取消上传",
  "Upload failed": "上传失败",
  "Cancel upload": "取消",
  "Dismiss upload": "移除",

  // List summary & empty / error states
  "List summary": "共 {count} 条记录，自动保留 {days} 天",
  "Loading items": "正在加载传输记录...",
  Retry: "重试",
  "Empty title": "还没有传输记录",
  "Empty hint": "拖入文件、粘贴截图或发送文字，即可在电脑和手机之间同步。",

  // Item card
  "Text badge": "文字",
  "Image preview aria": "查看图片 {name}",
  "Copy text": "复制",
  Copied: "已复制",
  Download: "下载",
  "Open folder": "打开文件夹",
  Delete: "删除",
  "Expand text": "展开全文",
  "Collapse text": "收起",
  "{count} chars": "{count} 字",

  // Source client labels
  "Source windows desktop": "Windows 桌面",
  "Source desktop": "桌面端",
  "Source web": "网页端",
  "Source ios": "iPhone",
  "Source android": "Android",
  "Source unknown": "其他设备",

  // Time & expiry
  "Just now": "刚刚",
  "{count}m ago": "{count} 分钟前",
  "{count}h ago": "{count} 小时前",
  Expired: "已过期",
  "Expires soon": "即将自动清理",
  "Expires in minutes": "约 {count} 分钟后自动清理",
  "Expires in hours": "约 {count} 小时后自动清理",
  "Expires in days": "{count} 天后自动清理",

  // Confirm dialogs & media preview
  "Clear all dialog title": "清空全部传输记录？",
  "Clear all dialog description": "会删除当前列表里的所有文件和文字片段，删除后无法恢复。",
  Cancel: "取消",
  "Confirm clear all": "确认清空",
  "Clearing...": "清空中...",
  "Preview image unavailable": "图片预览加载失败",

  // Toasts & error messages
  "File too large": "「{name}」超过 {limit} 上限，无法上传。",
  "Upload succeeded": "已上传「{name}」",
  "Upload network error": "上传失败，请检查网络连接。",
  "Upload auth error": "当前连接鉴权已失效，请重新连接后再试。",
  "Upload server error": "上传失败，服务端返回异常响应。",
  "List load error": "加载传输记录失败，请检查服务连接。",
  "List network error": "加载传输记录失败，请检查网络连接。",
  "Text send empty": "请先输入要发送的文字内容。",
  "Text sent": "文字片段已同步",
  "Text send error": "发送文字失败，请稍后重试。",
  "Copy failed": "复制失败，请手动选中复制。",
  "Delete succeeded": "已删除记录",
  "Delete error": "删除失败，请稍后重试。",
  "Clear expired succeeded": "已清理 {count} 条过期记录",
  "Clear expired none": "当前没有需要清理的过期记录",
  "Clear all succeeded": "已清空全部传输记录",
  "Clear error": "清理失败，请稍后重试。",
  "Download failed": "下载失败，请稍后重试。",
  "Desktop large file hint":
    "该文件超过 {limit}，为避免占用内存，建议直接打开本地文件夹查看原文件。",
  "Reveal succeeded": "已在文件夹中定位该文件",
  "Reveal failed": "打开所在文件夹失败，请确认文件仍在本地。",
  "Insert into composer": "引用到输入框",
  "Inserted into composer": "已引用到当前输入框",
  "No active composer target": "请先打开一个会话或助手页面后再引用。",

  // Host filesystem browser ("电脑文件")
  "Root downloads": "下载",
  "Root desktop": "桌面",
  "Root documents": "文档",
  "Root home": "主目录",
  "Breadcrumb aria": "当前路径导航",
  "Parent folder": "返回上级",
  "Upload to folder": "上传到此目录",
  "Choose host upload files aria": "选择要上传到当前电脑目录的文件",
  "Search folder placeholder": "搜索当前目录...",
  "Search folder aria": "搜索当前目录文件",
  "Clear search": "清空搜索",
  "Sort latest": "最新优先",
  "Sort name": "按名称",
  "Host roots loading": "正在加载电脑目录...",
  "Host list loading": "正在读取目录内容...",
  "Host empty folder": "这个目录是空的",
  "Host empty search": "没有匹配的文件或文件夹",
  "Host summary": "共 {count} 项",
  "Host summary skipped": "共 {count} 项（已跳过 {skipped} 个无权限项）",
  "Host drop title": "松手上传到当前目录",
  "Host drop subtitle": "保存到「{folder}」，同名文件会自动编号",
  "Host roots error": "加载电脑快捷目录失败，请检查服务连接。",
  "Host list error": "读取目录失败，请稍后重试。",
  "Host upload queue heading": "正在上传到此目录 ({count})",
  "Host upload saved as": "已保存为「{name}」（原文件名已存在）",
  "Host downloading": "正在下载",
  "Cancel download": "取消",
  "Download canceled": "已取消下载",
  "Folder label": "文件夹",
} as const satisfies Record<string, string>;

type FileTransferCopyKey = keyof typeof FILE_TRANSFER_ZH_CN;

const FILE_TRANSFER_EN_OVERRIDES: Partial<Record<FileTransferCopyKey, string>> = {
  "Status connected": "Live sync",
  "Status connecting": "Connecting",
  "Status reconnecting": "Reconnecting",
  "Status paused": "Paused in background",
  "Drop overlay title": "Drop to upload",
  "Drop overlay subtitle": "Drop one or more files or screenshots",
  "Upload title": "Drop files here or choose files to upload",
  "Upload subtitle": "Supports multi-select and Ctrl+V paste, up to {limit} per file",
  "Choose files aria": "Choose files to upload",
  "Text placeholder": "Type or paste a text snippet to sync across devices...",
  "Text input aria": "Text snippet content",
  "Shortcut hint": "Ctrl+Enter to send",
  "Sending text": "Sending...",
  "Pasted into text box": "Pasted clipboard text into the input. Press Ctrl+Enter to send.",
  "Upload queue heading": "Uploading ({count})",
  "Upload queued": "Queued",
  "Upload canceled": "Upload canceled",
  "Dismiss upload": "Dismiss",
  "List summary": "{count} items, kept for {days} days",
  "Loading items": "Loading transfers...",
  "Empty title": "No transfers yet",
  "Empty hint": "Drop files, paste screenshots, or send text snippets to sync across devices.",
  "Text badge": "Text",
  "Image preview aria": "Preview image {name}",
  "Copy text": "Copy",
  "Expand text": "Show more",
  "Collapse text": "Show less",
  "Source windows desktop": "Windows Desktop",
  "Source desktop": "Desktop",
  "Source web": "Web",
  "Source ios": "iPhone",
  "Source android": "Android",
  "Source unknown": "Other device",
  "Just now": "Just now",
  "Expires soon": "Expires soon",
  "Expires in minutes": "Expires in {count}m",
  "Expires in hours": "Expires in {count}h",
  "Expires in days": "Expires in {count}d",
  "Clear all dialog title": "Clear all transfer items?",
  "Clear all dialog description":
    "This deletes every file and text snippet in the list and cannot be undone.",
  "Confirm clear all": "Clear all",
  "Preview image unavailable": "Failed to load image preview",
  "File too large": '"{name}" exceeds the {limit} limit.',
  "Upload succeeded": 'Uploaded "{name}"',
  "Upload network error": "Upload failed. Check your network connection.",
  "Upload auth error": "Authorization expired. Reconnect and try again.",
  "Upload server error": "Upload failed. The server returned an invalid response.",
  "List load error": "Failed to load transfers. Check the server connection.",
  "List network error": "Failed to load transfers. Check your network connection.",
  "Text send empty": "Enter text before sending.",
  "Text sent": "Text snippet synced",
  "Text send error": "Failed to send text snippet.",
  "Copy failed": "Failed to copy text.",
  "Delete succeeded": "Item deleted",
  "Delete error": "Failed to delete item.",
  "Clear expired succeeded": "Removed {count} expired items",
  "Clear expired none": "No expired items to remove",
  "Clear all succeeded": "Cleared all transfer items",
  "Clear error": "Failed to clear items.",
  "Download failed": "Download failed. Try again.",
  "Desktop large file hint":
    "This file is larger than {limit}. Open its folder directly to avoid loading it into memory.",
  "Reveal succeeded": "Revealed file in folder",
  "Reveal failed": "Could not open the containing folder.",
  "Tab host files": "Host files",
  "Tab dropbox": "Transfer box",
  "Root downloads": "Downloads",
  "Root desktop": "Desktop",
  "Root documents": "Documents",
  "Root home": "Home",
  "Breadcrumb aria": "Current folder path",
  "Parent folder": "Up",
  "Upload to folder": "Upload here",
  "Choose host upload files aria": "Choose files to upload to this folder",
  "Search folder placeholder": "Filter this folder...",
  "Search folder aria": "Filter files in current folder",
  "Clear search": "Clear filter",
  "Sort latest": "Newest",
  "Sort name": "Name",
  "Host roots loading": "Loading host folders...",
  "Host list loading": "Loading folder...",
  "Host empty folder": "This folder is empty",
  "Host empty search": "No matching files or folders",
  "Host summary": "{count} items",
  "Host summary skipped": "{count} items ({skipped} skipped)",
  "Host drop title": "Drop to upload here",
  "Host drop subtitle": 'Saves into "{folder}" without overwriting existing files',
  "Host roots error": "Failed to load host folders. Check the server connection.",
  "Host list error": "Failed to load folder contents.",
  "Host upload queue heading": "Uploading to folder ({count})",
  "Host upload saved as": 'Saved as "{name}" (original name already existed)',
  "Host downloading": "Downloading",
  "Cancel download": "Cancel",
  "Download canceled": "Download canceled",
  "Folder label": "Folder",
  "Insert into composer": "Insert into composer",
  "Inserted into composer": "Inserted into active composer",
  "No active composer target": "Open a session or assistant first to insert a reference.",
};

function interpolate(template: string, values?: Readonly<Record<string, unknown>>): string {
  if (!values) return template;
  return template.replace(/\{([A-Za-z0-9_]+)\}/g, (placeholder, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : placeholder,
  );
}

export function fileTransferText(
  key: FileTransferCopyKey,
  values?: Readonly<Record<string, unknown>>,
  locale: UiLocale = readUiLocale(),
): string {
  const template =
    locale === "zh-CN" ? FILE_TRANSFER_ZH_CN[key] : (FILE_TRANSFER_EN_OVERRIDES[key] ?? key);
  return interpolate(template, values);
}

export function useFileTransferText() {
  const requestedLocale = useLocale();
  const locale: UiLocale = isChineseLocale(requestedLocale) ? "zh-CN" : "en";
  return {
    locale,
    t: (key: FileTransferCopyKey, values?: Readonly<Record<string, unknown>>) =>
      fileTransferText(key, values, locale),
  };
}
