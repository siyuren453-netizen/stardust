import { useLocale } from "gt-react";

import { isChineseLocale } from "~/i18n/customLocale";
import { readUiLocale, type UiLocale } from "~/i18n";

const CUSTOM_API_ZH_CN = {
  // Protocols & fields
  "Custom API": "自定义 API",
  Protocol: "接口协议",
  "Wire protocol spoken by this API endpoint.": "该接口使用的通信协议。",
  "OpenAI-compatible": "OpenAI 兼容",
  "Anthropic-compatible": "Anthropic 兼容",
  "Ollama (local / self-hosted)": "Ollama（本地 / 自托管）",
  "Base URL": "接口地址（Base URL）",
  "API root URL, such as https://api.openai.com/v1 or http://127.0.0.1:11434 for local Ollama.":
    "填写接口根地址，例如 https://api.openai.com/v1 或本机 Ollama 的 http://127.0.0.1:11434。",
  "Will normalize to {url}": "请求时将自动规范化为：{url}",
  "Enter a valid http:// or https:// Base URL.":
    "请填写有效的 http:// 或 https:// 接口地址（Base URL）。",
  "Base URL must not include embedded credentials.":
    "接口地址不能包含内嵌账号或密码，请将密钥填在 API 密钥栏。",
  "Base URL must not include query parameters or fragments.":
    "接口地址不能包含查询参数（?）或锚点（#），请填写纯接口根地址。",
  "API key": "API 密钥",
  "Stored separately on the host. Optional for local Ollama endpoints.":
    "密钥单独安全保存在主机上；本机 Ollama 可留空。",
  "Optional for local Ollama": "本机 Ollama 可留空",
  "Clear API key": "清空 API 密钥",

  // Claude Code / Codex integration
  "Third-party API connection": "第三方自定义接口",
  "Leave the address empty to use the official service.":
    "留空时使用官方接口。更换地址后，请重新填写密钥。",
  "Claude authentication": "Claude 验证方式",
  "Codex API format": "Codex 接口格式",
  "Bearer token": "Bearer 令牌（Authorization）",
  "API key header": "API 密钥（x-api-key）",
  "Save API settings": "保存接口设置",
  "Save API settings before scanning.": "请先保存接口设置，再扫描模型。",
  "Clear and restore official defaults": "清空恢复官方默认",
  "Could not save API settings. Try again.": "未能保存接口设置，请重试。",
  "Scan available models": "扫描可用模型",
  "No available models were returned.": "接口未返回可用模型。",
  "Connect to Claude Code": "接入 Claude Code 使用",
  "Connect to Codex": "接入 Codex 使用",
  "Created provider: {name}": "已接入：{name}",
  "Synced {count} models": "已同步 {count} 个模型",
  "Could not connect this API. Check its settings and try again.":
    "接入失败，请检查第三方 API 设置后重试。",
  "This connection does not have permission to create providers.": "当前连接没有创建提供商的权限。",

  // Model scanning
  "Model catalog": "模型列表",
  "Scan available models from the endpoint or add model IDs manually.":
    "可一键扫描接口可用模型并勾选启用，也可手动补充模型 ID。",
  "Scan models": "扫描模型",
  "Scanning...": "正在扫描...",
  "Scan failed": "扫描失败",
  "Connection unavailable. Reconnect and try again.": "当前连接不可用，请重连后再试。",
  "Authorization expired. Reconnect and try again.": "登录凭证已失效，请重新连接后再试。",
  "This connection does not have permission to scan models.": "当前连接没有扫描模型的权限。",
  "Enter a valid Base URL before scanning.": "请先填写有效的接口地址（Base URL）。",
  "Scanned {count} models": "已扫描到 {count} 个模型",
  "Endpoint returned no models. You can still add model IDs manually below.":
    "接口未返回模型列表，你仍可在下方手动添加模型 ID。",
  "Filter scanned models...": "筛选扫描到的模型...",
  "Select all": "全选",
  "Select matching": "全选匹配项",
  "Selected only": "仅看已选",
  "Clear selection": "清空勾选",
  "No models match the current filter.": "没有符合当前筛选条件的模型。",
  "{selected} of {total} enabled": "已启用 {selected} / {total}",

  // Manual models
  "Configured models": "已配置模型",
  "Add model manually": "手动添加模型",
  "Model ID (e.g. deepseek-reasoner)": "模型 ID（例如 deepseek-reasoner）",
  "Display name (optional)": "显示名称（可选）",
  Add: "添加",
  "Remove {model}": "移除 {model}",
  "No models configured yet. Click Scan models or add a model ID manually.":
    "暂未配置模型。点击「扫描模型」自动获取，或在下方手动添加模型 ID。",

  // Cascading model picker
  "Reasoning effort": "思考强度",
  "Cascading effort options": "级联思考档位",
  "No reasoning tiers": "不支持调节思考档位",
  "Hover or select a model": "悬停或选择左侧模型",
  Remembered: "上次使用",
  Default: "默认",

  // Balance check
  Balance: "余额",
  "Check balance": "查询余额",
  "Refresh balance": "刷新余额",
  "Checking...": "查询中...",
  Unlimited: "不限量",
  "Remaining balance": "剩余余额",
  Plan: "套餐",
  Used: "已用",
  Total: "总额",
  Today: "今日花费",
  "Total spent": "累计花费",
  "{count} reqs": "{count} 次",
  Expires: "到期",
  "Expires in {days}d": "{days} 天后到期",
  "Expires today": "今日到期",
  Expired: "已到期",
  "Third-party API balances": "第三方接口余额",
  "Could not query balance.": "查询余额失败。",
  "Balance query timed out. Try again later.": "查询超时，请稍后重试。",
  "Unexpected balance response from server.": "服务端返回的余额数据格式异常。",
  "This connection does not have permission to check balance.": "当前连接没有查询余额的权限。",
  "5H": "5 小时",
  Daily: "今日",
  Weekly: "本周",
  Monthly: "本月",
  "Resets {time}": "{time} 重置",
  "{percent}% remaining": "剩余 {percent}%",
} as const satisfies Record<string, string>;

export type CustomApiCopyKey = keyof typeof CUSTOM_API_ZH_CN;

function interpolate(template: string, values?: Readonly<Record<string, unknown>>): string {
  if (!values) return template;
  return template.replace(/\{([A-Za-z0-9_]+)\}/g, (placeholder, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : placeholder,
  );
}

export function customApiText(
  key: CustomApiCopyKey,
  values?: Readonly<Record<string, unknown>>,
  locale: UiLocale = readUiLocale(),
): string {
  const template = locale === "zh-CN" ? CUSTOM_API_ZH_CN[key] : key;
  return interpolate(template, values);
}

export function useCustomApiText() {
  const requestedLocale = useLocale();
  const locale: UiLocale = isChineseLocale(requestedLocale) ? "zh-CN" : "en";
  return (key: CustomApiCopyKey, values?: Readonly<Record<string, unknown>>) =>
    customApiText(key, values, locale);
}
