import type { PersonalSyncQuickPrompt as QuickPromptItem } from "@t3tools/shared/custom/personal-sync";
export type { QuickPromptItem };
import { useLocale } from "gt-react";

import { isChineseLocale } from "~/i18n/customLocale";
import { readUiLocale, type UiLocale } from "~/i18n";

export const DEFAULT_QUICK_PROMPTS: readonly QuickPromptItem[] = Object.freeze([
  Object.freeze({
    id: "debug-root-cause",
    title: "排查 Bug 找根因",
    tag: "调试",
    content:
      "请先查看报错信息和相关源码，定位真正的根因再动手修改。动手前用几句话说明根因与修复思路，改完后跑定向检查确认问题已解决。",
  }),
  Object.freeze({
    id: "paper-polish",
    title: "改论文降 AI 味",
    tag: "写作",
    content:
      "只修改我指定的段落，保持原格式和学术严谨度不变。删掉空泛套话和模板式过渡词，把论点改得更具体自然，避免生硬的排比和破折号。",
  }),
  Object.freeze({
    id: "data-analysis-chart",
    title: "数据分析与画图",
    tag: "数据",
    content:
      "先检查数据字段、缺失值和异常值，再编写可复现的 Python 脚本完成统计分析和画图。图表标题、坐标轴和图例要清晰可读，所有结论数字必须来自实际运行结果。",
  }),
  Object.freeze({
    id: "change-self-check",
    title: "改动自查与收尾",
    tag: "验收",
    content:
      "请复查本次所有改动，核对是否遗漏同类入口、深浅色与窄屏兼容、边界条件或文案，再跑类型检查、lint 和相关测试，最后简短汇总改动内容与验证结果。",
  }),
]);

const CUSTOM_ZH_CN = {
  // Model picker labels
  "Cyber Access": "完全访问",
  Standard: "标准",
  Fast: "快速",
  Ultra: "极高",

  // Active status labels
  "Needs approval": "待审批",
  "Needs answer": "待回答",
  "Plan review": "待确认计划",
  Pending: "待处理",
  Starting: "启动中",
  Queued: "排队中",
  Waiting: "等待任务",
  Running: "运行中",
  Background: "后台任务",
  "Run failed": "运行异常",
  "Connection error": "连接异常",

  // Sidebar personal deck & filter
  Active: "活跃速览",
  "Active only": "仅看活跃",
  "Active threads only": "仅看活跃会话",
  "Active threads overview": "活跃会话速览",
  "Close active threads filter": "关闭仅看活跃会话过滤",
  "Show only running, pending, or failed threads": "左侧栏只保留运行中、待处理与异常会话",
  "Running {count}": "运行中 {count}",
  "Attention {count}": "待处理 {count}",
  "Errors {count}": "异常 {count}",
  "All idle": "全部空闲",
  "Untitled thread": "未命名会话",
  "No running, pending, or failed threads right now": "当前没有运行中、待处理或异常的会话",
  "No active or pending threads right now": "当前没有运行中或待处理的会话",
  "Show all threads": "显示全部会话",
  Prompts: "提示词",

  // Quick prompts popover
  "Quick prompts": "常用提示词",
  Add: "新增",
  "Reset default prompts": "恢复默认模板",
  "Confirm reset?": "确认恢复？",
  Undo: "撤销",
  "Changes undone": "已撤销更改",
  "Prompt title placeholder": "模板标题，如：排查 Bug 找根因",
  "Prompt title": "模板标题",
  Tag: "标签",
  "Prompt tag": "模板标签",
  "Prompt content placeholder": "输入点击后追加到对话框的提示词内容...",
  "Prompt content": "模板内容",
  Cancel: "取消",
  "Add prompt": "添加模板",
  "Save changes": "保存修改",
  "Search prompts placeholder": "搜索标题、标签或内容...",
  "Search quick prompts": "搜索提示词模板",
  "Clear prompt search": "清空模板搜索",
  "Edit {title}": "编辑「{title}」",
  "Edit prompt": "编辑模板",
  "Delete {title}": "删除「{title}」",
  "Delete prompt": "删除模板",
  "No quick prompts yet": "暂无提示词模板",
  "No matching prompts found": "没有找到匹配的模板",
  "Clear search": "清空搜索",
  "Prompt added": "已添加提示词模板",
  "Prompt updated": "已更新提示词模板",
  "Prompt deleted": "已删除提示词模板",
  "Default prompts restored": "已恢复默认提示词模板",
  "Inserted into composer": "已写入输入框",
  "Created draft with prompt": "已新建草稿并写入",
  "No project available": "暂无可用项目",
  "Add a project or open a thread first.": "请先添加项目或打开会话后再写入模板。",

  // Sidebar footer more menu
  Guard: "守卫",
  "AI Guard": "AI 守卫",
  "Connecting to AI Guard…": "正在连接守卫…",
  "Open Magpie on this computer and enable AI Guard.": "请在这台电脑上打开 Magpie 并启用 AI 守卫。",
  "Reconnect guard": "重新连接",
  "Open AI Guard in the Glimmer desktop or mobile app.": "请在微光桌面端或手机端打开守卫。",
  "Tools (updates available)": "工具（有更新提醒）",
  "Updates & notices": "更新与提醒",
  "Archived threads": "归档会话",
  "Master orchestrator": "总控管家",
  "Group chat rooms": "助手群聊",
  "Compact footer": "底栏精简模式",
  "Top quick bar": "顶部快捷条",
  "Pixel pets": "像素小宠物",

  // Settings sidebar compact navigation
  "More settings": "更多设置",
  "Show all": "展开全部",
  "Keep compact": "保持精简",
  // Mail butler
  Mail: "邮箱",
  "Daemon running": "守护运行中",
  "Daemon stopped": "守护未运行",
  "Mail folders": "邮箱分类",
  Folders: "分类",
  "Load more": "加载更多",
  Account: "账号",
  "All accounts": "全部账号",
  "Search all mail": "搜索所有邮箱",
  Sync: "同步",
  Syncing: "同步中…",
  Unread: "未读",
  Starred: "星标",
  Retry: "重试",
  "Loading mail": "正在加载邮箱",
  "Loading message": "正在加载邮件",
  "Mail request failed. Try again": "邮箱请求失败，请重试",
  "Mail Butler is not installed. Install and start Mail Butler to see your messages.":
    "邮箱管家还没有安装。安装并启动邮箱管家后，这里会显示你的邮件。",
  "Mail action failed. Try again": "邮箱操作失败，请重试",
  "Sync failed. Try again": "同步失败，请重试",
  "All mail": "全部邮件",
  Todo: "待办",
  "Bills and orders": "账单订单",
  Security: "安全",
  "Build notifications": "构建通知",
  Promotions: "推广简报",
  "Archive mail": "其他归档",
  "Has attachments": "有附件",
  "No subject": "无主题",
  Updating: "正在更新",
  "Not synced": "未同步",
  "No messages found": "没有找到邮件",
  "Select a message to read it": "选择一封邮件查看详情",
  "Back to list": "返回列表",
  "This message mentions Anthropic or Claude. Avoid opening verification links in a regular browser because it can trigger account IP risk controls.":
    "这封邮件提到了 Anthropic 或 Claude。请不要在普通浏览器中直接点击邮件里的验证链接，以免触发账号串 IP 风控。",
  From: "发件人",
  To: "收件人",
  Cc: "抄送",
  "Remove star": "取消星标",
  "Mark unread": "标为未读",
  "Mark read": "标为已读",
  Archive: "归档",
  "Archive to": "归档到",
  "Move to inbox": "移回收件箱",
  Copied: "已复制",
  "Copy mail reference": "复制邮件引用",
  "Give to Mail Butler": "交给邮箱管家处理",
  Attachments: "附件",
  Message: "正文",
  "HTML view": "HTML 视图",
  "Plain text view": "纯文本视图",
  "Message body": "邮件正文",
  Translate: "翻译",
  Translating: "翻译中…",
  Original: "原文",
  Translated: "译文",
  Bilingual: "双语",
  "Translation view": "翻译视图",
  "Translation failed. Try again": "翻译失败，请重试",
  "Retry translation": "重试翻译",
} as const satisfies Record<string, string>;

export type CustomCopyKey = keyof typeof CUSTOM_ZH_CN;

function interpolate(template: string, values?: Readonly<Record<string, unknown>>): string {
  if (!values) return template;
  return template.replace(/\{([A-Za-z0-9_]+)\}/g, (placeholder, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : placeholder,
  );
}

const CUSTOM_EN_OVERRIDES: Partial<Record<CustomCopyKey, string>> = {
  "Prompt title placeholder": "Title, e.g. Debug root cause",
  "Prompt content placeholder": "Prompt text appended to the composer when clicked...",
  "Search prompts placeholder": "Search title, tag, or content...",
};

export function customText(
  key: CustomCopyKey,
  values?: Readonly<Record<string, unknown>>,
  locale: UiLocale = readUiLocale(),
): string {
  const template = locale === "zh-CN" ? CUSTOM_ZH_CN[key] : (CUSTOM_EN_OVERRIDES[key] ?? key);
  return interpolate(template, values);
}

export function useCustomText() {
  const requestedLocale = useLocale();
  const locale: UiLocale = isChineseLocale(requestedLocale) ? "zh-CN" : "en";
  return (key: CustomCopyKey, values?: Readonly<Record<string, unknown>>) =>
    customText(key, values, locale);
}
