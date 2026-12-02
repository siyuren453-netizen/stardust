import { useLocale } from "gt-react";

import { readUiLocale, type UiLocale } from "~/i18n";
import { isChineseLocale } from "~/i18n/customLocale";

const VIAL_TRANSLATE_ZH_CN = {
  // Context liquid capsule & popover
  "Context liquid indicator": "上下文液面指示器",
  "Context & quota": "上下文与配额",
  "Context usage": "上下文占用",
  "Level normal": "健康",
  "Level warning": "偏高",
  "Level danger": "告急",
  "Used / Limit": "已用 / 上限",
  "Remaining context": "剩余上下文",
  "Auto-compact at {tokens}": "预计在 {tokens} 触发自动压缩",
  "Context actions": "快捷处置",
  "Context high hint": "上下文占用偏高，可一键压缩或总结并移交到新会话继续。",
  "Compact now (/compact)": "一键 /compact",
  "Compacting...": "压缩中…",
  "Compact dispatched": "已发送 /compact 压缩当前上下文",
  "Compact failed": "发送 /compact 失败",
  "Summarize & handoff": "总结并移交新会话",
  "Handoff sending...": "发起交接中…",
  "Handoff dispatched": "已发起总结交接，生成完成后可直接续接到新会话",
  "Handoff failed": "发起总结交接失败",
  "Fallback handoff prompt":
    "请停止扩展当前任务，简要总结本会话的目标、已完成进展、关键改动位置、未完成项与需要用户决定的事项，方便我直接移交到新会话继续。",
  "Context slices": "上下文构成切片",
  "Cached input": "缓存命中",
  "Fresh input": "新增输入",
  "Model output": "模型输出",
  "Reasoning output": "思考输出",
  "Cache hit": "缓存命中率",
  "No context window data yet": "暂无上下文窗口上报数据",
  "Quota & depletion": "配额余量与耗尽预测",
  "5h window": "5 小时窗口",
  "Weekly window": "周窗口",
  "{percent}% left": "剩余 {percent}%",
  "Resets in {duration}": "{duration} 后重置",
  "Resetting soon": "即将重置",
  "Depletes in ~{duration}": "按当前速率预计约 {duration} 后耗尽",
  "Safe until reset": "按当前速率重置前不会用完",
  "Quota exhausted": "当前窗口配额已耗尽",
  "Not enough usage to predict": "当前用量较少，暂不预测耗尽时间",
  "No quota limits reported": "当前提供方暂无配额窗口数据",
  "{days}d {hours}h": "{days} 天 {hours} 小时",
  "{days}d": "{days} 天",
  "{hours}h {minutes}m": "{hours} 小时 {minutes} 分",
  "{hours}h": "{hours} 小时",
  "{minutes}m": "{minutes} 分钟",

  // Thought translator runtime messages
  "Thought translation is turned off.": "思考过程翻译未开启。",
  "Nothing to translate.": "没有可翻译的内容。",
  "Empty translation returned.": "翻译接口返回了空内容。",
  "Translation endpoint reachable.": "翻译接口连通正常。",
  "Network error.": "网络连接异常。",

  // Backup validation messages
  "Backup file is not valid JSON.": "备份文件不是有效的 JSON 格式。",
  "Backup file root must be a JSON object.": "备份文件根节点必须是 JSON 对象。",
  "Unrecognized backup schema (expected {schema}).": "无法识别的备份结构（期望 {schema}）。",
  "Unsupported backup version: {version}.": "不支持的备份版本：{version}。",
  "Backup file is missing a valid entries object.": "备份文件缺少有效的配置条目字段。",
  "Backup contains no recognized personal configuration entries.": "备份中没有可识别的个人配置项。",

  // Thought translation block
  "Translated thought": "思考过程译文",
  "Bilingual view": "双语对照",
  "Immersive view": "沉浸译文",
  "Original thought": "查看原文",
  "Hide original": "收起原文",
  "Translating thought...": "正在翻译思考过程…",
  "Waiting for thought to finish...": "等待思考输出完成后自动翻译…",
  "Translate now": "立即翻译",
  "Retranslate block": "重译此块",
  "Translation failed": "翻译失败",
  "Retry translation": "重试翻译",
  "Open {path} in panel": "在右侧栏打开 {path}",
  "Referenced files": "提及的源码文件",

  // Thought translator settings card
  "Thought translation": "思考过程翻译",
  "Thought translation mode": "翻译模式",
  "Translate reasoning blocks on demand with zero overhead when turned off.":
    "按需翻译展开的思考过程，关闭时零请求、零性能开销。",
  "Mode off": "关闭（零开销）",
  "Mode machine": "免配置机器翻译",
  "Mode llm": "AI 模型转译（OpenAI 兼容 / 本地 Ollama）",
  "Display mode": "展示视图",
  "Choose between translated-only immersive reading or side-by-side bilingual text.":
    "选择仅看中文译文的沉浸视图，或原文与译文同屏的双语对照。",
  "Translate titles": "自动翻译标题",
  "Automatically translate English reasoning summaries and titles into Chinese.":
    "开启后将英文思考摘要与标题自动翻成中文，代码标识符保持原样。",
  "API Base URL": "接口地址 (Base URL)",
  "OpenAI-compatible endpoint or local Ollama URL (localhost requires no API key).":
    "支持 OpenAI 兼容接口或本机 Ollama 地址（localhost / 127.0.0.1 可免填 API Key）。",
  "Base URL placeholder": "http://127.0.0.1:11434/v1",
  "Model name": "模型名称",
  "Model used for technical thought translation.": "用于思考过程技术翻译的模型 ID。",
  "Model placeholder": "qwen2.5:7b 或 gpt-4o-mini",
  "API Key": "接口密钥 (API Key)",
  "Stored locally only and never included in sanitized config backups.":
    "仅保存在本机独立密钥槽，导出脱敏备份时绝不包含。",
  "API Key placeholder": "本机 Ollama 可留空",
  "Connection diagnostics": "连通性诊断",
  "Verify translation route connectivity and measure response latency.":
    "测试当前翻译配置是否可用，并实时反馈响应耗时与样例结果。",
  "Diagnose now": "一键诊断",
  "Diagnosing...": "诊断中…",
  "Diagnose passed ({ms} ms)": "连通正常（{ms} ms）",
  "Diagnose failed ({ms} ms)": "诊断失败（{ms} ms）",
  "Sample output": "样例译文",

  // Personal config backup card
  "Personal config backup": "个人配置脱敏备份与还原",
  "Export sanitized JSON": "导出脱敏配置",
  "Download personal preferences as versioned JSON with all API keys and tokens stripped.":
    "将侧栏偏好、像素宠物、额度切换、思考强度记忆与翻译配置打包导出，自动递归清除所有密钥。",
  "Export JSON": "导出备份",
  "Exported {count} configs ({stripped} sensitive fields stripped)":
    "已导出 {count} 项配置（自动剥离 {stripped} 处敏感字段，自检零密钥残留）",
  "Exported {count} configs (verified zero secrets)":
    "已导出 {count} 项配置（已自检确认零密钥残留）",
  "Import backup file": "导入备份文件",
  "Validate schema and preview changes before restoring. Supports one-click undo.":
    "导入前校验版本结构并展示变更预览，确认后再写入，支持一键撤销恢复。",
  "Choose JSON file": "选择备份文件",
  "Import preview": "导入变更预览",
  "Backup exported at {time}": "备份导出时间：{time}",
  "Summary: {added} added, {updated} updated, {unchanged} unchanged":
    "变更概览：新增 {added} 项 · 更新 {updated} 项 · 无变化 {unchanged} 项",
  "Status added": "新增",
  "Status updated": "更新",
  "Status unchanged": "无变化",
  "Confirm restore": "确认还原",
  Cancel: "取消",
  "Restored {count} personal configs": "已还原 {count} 项个人配置",
  "Undo restore": "撤销还原",
  "Restore undone": "已撤销上次还原并恢复原配置",
  "Undo finished. Later edits were kept.": "已撤销还原，保留了之后修改的设置。",
  "Could not download the backup": "备份下载未能启动，请重试。",
  "Could not export settings": "读取设置失败，未能导出备份。",
  "Could not save all settings. Check your storage and retry.":
    "设置未能全部保存，请检查本机存储后重试。",
  "Invalid backup file": "备份文件校验未通过",
  "Secrets are never imported or exported": "API Key / Token 等敏感凭据不会被导出或导入覆盖。",
  "Config personal preferences": "侧栏与常用提示词偏好",
  "Config pixel pet": "像素小宠物偏好",
  "Config model effort memory": "模型思考强度记忆",
  "Config thought translator": "思考过程翻译配置",
  "Config split workbench": "分屏工作台与边光偏好",
  "Config master orchestrator": "总控管家绑定与指令模板",
  "Config group rooms": "多模型群聊房间配置",
  "Config workspace spaces": "代码/轻聊双空间与文件夹",
  "Config ergonomics": "幽灵续写、性能预设与壁纸参数",
} as const satisfies Record<string, string>;

export type VialTranslateCopyKey = keyof typeof VIAL_TRANSLATE_ZH_CN;

const VIAL_TRANSLATE_EN_OVERRIDES: Partial<Record<VialTranslateCopyKey, string>> = {
  "Base URL placeholder": "http://127.0.0.1:11434/v1",
  "Model placeholder": "qwen2.5:7b or gpt-4o-mini",
  "API Key placeholder": "Optional for local Ollama",
  "Level normal": "Healthy",
  "Level warning": "Elevated",
  "Level danger": "Critical",
  "Context actions": "Quick actions",
  "Context high hint":
    "Context is getting full. Compact now or summarize and hand off to a new thread.",
  "Compact now (/compact)": "Compact (/compact)",
  "Compacting...": "Compacting…",
  "Compact dispatched": "Sent /compact to compress context",
  "Compact failed": "Failed to send /compact",
  "Summarize & handoff": "Summarize & handoff",
  "Handoff sending...": "Starting handoff…",
  "Handoff dispatched": "Handoff summary requested. Continue in a new thread once ready.",
  "Handoff failed": "Failed to start handoff",
  "Fallback handoff prompt":
    "Please pause further work and summarize the goal, completed progress, key file locations, remaining items, and open decisions so I can hand off cleanly to a new thread.",
  "Mode off": "Off (zero overhead)",
  "Mode machine": "Zero-config machine translate",
  "Mode llm": "AI model (OpenAI-compatible / Ollama)",
  "Status added": "Added",
  "Status updated": "Updated",
  "Status unchanged": "Unchanged",
  "Config personal preferences": "Sidebar & quick prompt preferences",
  "Config pixel pet": "Pixel pet preferences",
  "Config model effort memory": "Model effort memory",
  "Config thought translator": "Thought translator settings",
  "Config split workbench": "Split workbench & edge glow",
  "Config master orchestrator": "Master orchestrator & templates",
  "Config group rooms": "Multi-agent group rooms",
  "Config workspace spaces": "Code / Chat dual spaces & folders",
  "Config ergonomics": "Ghost text, performance preset & wallpaper",
};

function interpolate(template: string, values?: Readonly<Record<string, unknown>>): string {
  if (!values) return template;
  return template.replace(/\{([A-Za-z0-9_]+)\}/g, (placeholder, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : placeholder,
  );
}

export function vialTranslateText(
  key: VialTranslateCopyKey,
  values?: Readonly<Record<string, unknown>>,
  locale: UiLocale = readUiLocale(),
): string {
  const template =
    locale === "zh-CN" ? VIAL_TRANSLATE_ZH_CN[key] : (VIAL_TRANSLATE_EN_OVERRIDES[key] ?? key);
  return interpolate(template, values);
}

export function useVialTranslateText() {
  const requestedLocale = useLocale();
  const locale: UiLocale = isChineseLocale(requestedLocale) ? "zh-CN" : "en";
  return {
    locale,
    t: (key: VialTranslateCopyKey, values?: Readonly<Record<string, unknown>>) =>
      vialTranslateText(key, values, locale),
  };
}
