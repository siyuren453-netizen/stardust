import { useLocale } from "gt-react";

import { readUiLocale, type UiLocale } from "~/i18n";
import { isChineseLocale } from "~/i18n/customLocale";

const BARK_PUSH_ZH_CN = {
  "Bark lock-screen push": "Bark 锁屏推送",
  "Status enabled": "已开启",
  "Status disabled": "未开启",
  "Send task completed, failed, approval, and reply-needed alerts to your phone lock screen via Bark. Tap a notification to open Glimmer.":
    "通过 Bark 将任务完成、执行失败、需要审批和等待回复通知推送到手机锁屏，点击通知可直接打开微光。",
  "Enable Bark lock-screen push": "启用 Bark 锁屏推送",
  "Show Bark push URL": "显示 Bark 推送地址",
  "Hide Bark push URL": "隐藏 Bark 推送地址",
  "Bark push URL": "Bark 推送地址",
  "Bark URL placeholder": "https://api.day.app/你的设备Key",
  Save: "保存",
  "Saving...": "保存中...",
  "Send test notification": "发送测试推送",
  "Sending...": "发送中...",
  "Unsaved changes. Click Save to apply.": "有尚未保存的修改，请点击保存。",
  "Enter your Bark push URL before enabling push.": "启用 Bark 推送前请先填写 Bark 推送地址。",
  "Bark push settings saved and enabled.": "Bark 推送设置已保存并启用。",
  "Bark push settings saved.": "Bark 推送设置已保存。",
  "Enable and save Bark push before sending a test notification.":
    "请先开启 Bark 推送并保存后再发送测试。",
  "Failed to load Bark push settings. Check the server connection.":
    "读取 Bark 推送设置失败，请检查服务连接。",
  "Failed to load Bark push settings. Check your network connection.":
    "读取 Bark 推送设置失败，请检查网络连接。",
  "Failed to save Bark push settings. Check that the URL is valid.":
    "保存 Bark 推送设置失败，请检查地址是否正确。",
  "Failed to save settings. Check your network connection.": "保存失败，请检查网络连接。",
  "Failed to send test notification. Server returned an invalid response.":
    "发送测试推送失败，服务端未返回有效结果。",
  "Test notification sent. Check your phone lock screen.": "测试推送已发送，请留意手机锁屏通知。",
  "Failed to send test notification. Check your network or Bark URL.":
    "测试推送失败，请检查网络或 Bark 推送地址。",
  "Failed to send test notification. Check your network connection.":
    "测试推送失败，请检查网络连接。",
} as const satisfies Record<string, string>;

export type BarkPushCopyKey = keyof typeof BARK_PUSH_ZH_CN;

const BARK_PUSH_EN_OVERRIDES: Partial<Record<BarkPushCopyKey, string>> = {
  "Status enabled": "Enabled",
  "Status disabled": "Off",
  "Bark URL placeholder": "https://api.day.app/your-device-key",
};

export function barkPushText(key: BarkPushCopyKey, locale: UiLocale = readUiLocale()): string {
  return locale === "zh-CN" ? BARK_PUSH_ZH_CN[key] : (BARK_PUSH_EN_OVERRIDES[key] ?? key);
}

export function useBarkPushText() {
  const requestedLocale = useLocale();
  const locale: UiLocale = isChineseLocale(requestedLocale) ? "zh-CN" : "en";
  return {
    locale,
    t: (key: BarkPushCopyKey) => barkPushText(key, locale),
  };
}
