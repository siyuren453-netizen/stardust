import { useLocale } from "gt-react-native";

import { isChineseLocale } from "../codexQuotaPool";

const PHONE_CONTROL_ZH_CN = {
  "On-Device & Phone Control": "本机运行与操控手机",
  "Phone Local": "手机本机",
  "On-Device Local Runtime": "手机本地运行",
  "Run local environment on this phone": "启用「手机本机」离线环境",
  "Chat directly with API models and run phone-control tools offline without a connected PC.":
    "无需连接电脑，直接在手机端通过直连模型聊天并执行本机文件与操控手机工具。",
  "Direct API Providers": "直连模型通道",
  "Add Provider": "添加通道",
  "Edit Provider": "编辑通道",
  "No local API providers configured yet.": "还没有配置直连模型通道。",
  "Add an OpenAI, Anthropic, Gemini, or Ollama endpoint to start chatting offline.":
    "添加 OpenAI 兼容、Anthropic 兼容、Gemini 或 Ollama 接口后即可离线对话。",
  "Provider Name": "通道名称",
  Protocol: "接口协议",
  "OpenAI Compatible": "OpenAI 兼容",
  "Anthropic Compatible": "Anthropic 兼容",
  Gemini: "Gemini",
  Ollama: "Ollama",
  "Base URL": "接口地址 (Base URL)",
  "API Key (stored in device keychain)": "API Key（仅存系统安全钥匙串）",
  "Saved in Keychain (leave blank to keep)": "已保存在钥匙串（留空保持不变）",
  "Base URL domain changed. Re-enter API Key for security.":
    "接口域名已变更，出于安全原因不会自动沿用旧密钥，请重新输入 API Key。",
  "Re-enter API Key after changing domain": "域名已变更，请重新输入 API Key",
  "Please re-enter the API Key because the Base URL domain changed.":
    "接口域名已变更，请重新输入 API Key 后再继续。",
  "Model IDs (comma or newline separated)": "模型 ID（逗号或换行分隔）",
  "Scan Models": "扫描模型",
  "Test Connection": "测试连通",
  Save: "保存",
  Cancel: "取消",
  Delete: "删除",
  Edit: "编辑",
  Enabled: "已启用",
  Disabled: "已停用",
  "Key Saved": "已存密钥",
  "No Key": "无密钥",
  "{count} models": "{count} 个模型",
  "Connection succeeded ({latencyMs}ms)": "连通成功（{latencyMs}ms）",
  "Connection failed: {error}": "连通失败：{error}",
  "Found {count} models": "已扫描到 {count} 个模型",
  "Scan failed: {error}": "扫描失败：{error}",
  "Delete this provider?": "确定删除此模型通道？",
  "The provider configuration and its saved API key will be removed from this phone.":
    "将同时删除此通道配置及钥匙串中保存的 API Key。",
  "Phone Control Capabilities": "操控手机能力",
  "Control Mode": "操控通道",
  "Android Accessibility": "Android 无障碍服务",
  "iOS WDA Bridge": "iOS WDA 桥接",
  "iOS Shortcuts Only": "仅 iOS 快捷指令",
  Unavailable: "暂不可用",
  Ready: "已就绪",
  "Needs Setup": "需配置",
  "Open System Accessibility Settings": "打开系统无障碍设置",
  "WDA Bridge URL": "WDA 桥接地址",
  "Default http://127.0.0.1:8100, or reuse a WDA/DDI bridge already mounted on your computer (LAN/Tailscale). Newer iPhone models should not use outdated third-party DDI images.":
    "默认 http://127.0.0.1:8100，支持直接复用电脑外部挂载好的 WDA/DDI 桥接地址（局域网或 Tailscale）；新机型请勿使用旧版第三方 DDI 镜像。",
  "Run Diagnostics": "运行诊断体检",
  "Checking…": "检查中…",
  "Supported Capabilities": "当前支持能力",
  Issues: "发现的问题",
  Guidance: "操作指引",
  "Tap Run Diagnostics to inspect permissions and bridge connectivity.":
    "点按「运行诊断体检」检查无障碍权限或 WDA 桥接连通状态。",
  "Safety Guard & PC Remote Control": "安全护栏与电脑远控",
  "Confirmation Policy": "操作确认策略",
  "Always Ask": "每次确认",
  "Sensitive Only": "仅高危确认",
  Trusted: "受信免确认",
  "Always Ask prompts on every tap, swipe, type, or app launch. Sensitive Only prompts for payment, delete, password, and system settings. Trusted skips prompts unless Emergency Stop is active.":
    "「每次确认」对所有交互操作弹窗；「仅高危确认」拦截支付、删除、密码与系统设置；「受信免确认」仅在紧急停止时拦截。",
  "Allow PC Glimmer Agent to Control Phone": "允许电脑端微光智能体远程操控本机",
  "Stream commands from connected desktop hosts to this phone over your authenticated connection.":
    "开启后，已连接的电脑端微光智能体可通过加密通道向本机发送操控指令（仍受上方安全护栏保护）。",
  "Remote Bridge Status": "电脑远控连接状态",
  Off: "未开启",
  "Stopped by Emergency Stop": "已因紧急停止暂停",
  "Waiting for connected PC": "等待已连接的电脑主机",
  "Connected to {count} PC host(s)": "已接入 {count} 台电脑主机",
  "Device Display Name": "本机显示名称",
  "Emergency Stop": "紧急停止",
  "Resume Phone Control": "恢复操控",
  "Emergency Stop Active": "紧急停止已激活",
  "All local and remote phone-control actions are blocked immediately until resumed.":
    "所有本机与电脑远程操控指令均已被立即拦截，点击「恢复操控」后才会重新放行。",
  "Phone Control Confirmation": "操控手机确认",
  "Sensitive Action": "高危操作",
  "Action Request": "操作请求",
  Caller: "发起方",
  "Foreground App": "当前前台应用",
  "Screen Element": "屏幕真实控件",
  Action: "操作内容",
  Target: "目标详情",
  Purpose: "说明原因",
  "Screen verification note": "安全核验提示",
  "Unknown error": "未知错误",
  "My Phone": "我的手机",
  "Allow Once": "允许本次",
  Deny: "拒绝",
  "+{count} more pending": "还有 {count} 条待确认",
  "On-Device Agent": "手机本机智能体",
  "Desktop Agent": "电脑端微光智能体",
} as const satisfies Record<string, string>;

export type PhoneControlCopyKey = keyof typeof PHONE_CONTROL_ZH_CN;

export type PhoneControlTranslator = (
  key: PhoneControlCopyKey,
  values?: Readonly<Record<string, unknown>>,
) => string;

function interpolate(template: string, values?: Readonly<Record<string, unknown>>): string {
  if (!values) return template;
  return template.replace(/\{([A-Za-z0-9_]+)\}/g, (match, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : match,
  );
}

export function phoneControlText(
  key: PhoneControlCopyKey,
  values?: Readonly<Record<string, unknown>>,
  locale = "zh-CN",
): string {
  const template = isChineseLocale(locale) ? PHONE_CONTROL_ZH_CN[key] : key;
  return interpolate(template, values);
}

export function usePhoneControlCopy(): PhoneControlTranslator {
  const locale = useLocale();
  const zh = isChineseLocale(locale);
  return (key, values) => phoneControlText(key, values, zh ? "zh-CN" : "en");
}
