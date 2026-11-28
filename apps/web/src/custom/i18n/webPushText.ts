import { useLocale } from "gt-react";

import { readUiLocale, type UiLocale } from "~/i18n";
import { isChineseLocale } from "~/i18n/customLocale";

const WEB_PUSH_ZH_CN = {
  "Mobile background push": "手机后台推送",
  "Status enabled": "已开启",
  "Status disabled": "未开启",
  "Status add to home screen": "需添加到主屏幕",
  "Status unsupported": "暂不支持",
  "Receive task completed, failed, approval, and input alerts even when locked or closed.":
    "退出应用或锁屏时，也能收到任务完成、执行失败、需要审批和等待回复通知。",
  "In iOS Safari, tap Share and Add to Home Screen, then open the app from your home screen to enable push.":
    "在 iOS Safari 中点「分享 → 添加到主屏幕」，再从主屏幕图标打开即可开启后台推送。",
  "Background push requires opening the app over HTTPS.":
    "后台推送需要通过 HTTPS 安全地址打开应用。",
  "This browser does not support standard Web Push notifications.":
    "当前浏览器暂不支持标准 Web Push 后台推送。",
  "Enable push": "开启推送",
  "Enabling...": "开启中...",
  "Disable push": "关闭推送",
  "Disabling...": "关闭中...",
  "Send test notification": "发送测试通知",
  "Sending test...": "发送中...",
  "Background push enabled on this device.": "当前设备已开启后台推送。",
  "Background push disabled on this device.": "当前设备已关闭后台推送。",
  "Connected devices: {count}": "当前已订阅推送设备：{count} 台",
  "Notification permission is blocked. Allow notifications in system or browser settings first.":
    "通知权限已被拒绝，请先在系统或浏览器设置中允许通知。",
  "Unable to load push configuration from server.":
    "无法从服务端获取推送配置，请检查连接与登录状态。",
  "Push subscription is missing encryption keys.": "浏览器返回的推送订阅缺少加密密钥，请重试。",
  "Failed to save push subscription on server.": "保存推送订阅到服务端失败。",
  "Failed to send test notification.": "发送测试通知失败，请检查网络连接。",
  "Test notification sent (HTTP {status}).":
    "测试通知已发出（状态码 {status}），锁屏或切后台时将收到提醒。",
  "Test notification sent to {delivered}/{attempted} device(s).":
    "测试通知已投递到 {delivered}/{attempted} 台设备。",
  "Subscription expired on push service. Please enable push again.":
    "当前设备订阅已失效并自动清理，请重新点击「开启推送」。",
  "Push delivery failed (HTTP {status}).": "推送通道投递失败（状态码 {status}）。",
  "Push delivery failed: {detail}": "推送投递失败：{detail}",
  "Service Worker registration failed.": "Service Worker 注册失败，请确认页面在 HTTPS 下打开。",
} as const satisfies Record<string, string>;

export type WebPushCopyKey = keyof typeof WEB_PUSH_ZH_CN;

const WEB_PUSH_EN_OVERRIDES: Partial<Record<WebPushCopyKey, string>> = {
  "Status enabled": "Enabled",
  "Status disabled": "Off",
  "Status add to home screen": "Add to Home Screen",
  "Status unsupported": "Unsupported",
};

function interpolate(template: string, values?: Readonly<Record<string, unknown>>): string {
  if (!values) return template;
  return template.replace(/\{([A-Za-z0-9_]+)\}/gu, (placeholder, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : placeholder,
  );
}

export function webPushText(
  key: WebPushCopyKey,
  values?: Readonly<Record<string, unknown>>,
  locale: UiLocale = readUiLocale(),
): string {
  const template = locale === "zh-CN" ? WEB_PUSH_ZH_CN[key] : (WEB_PUSH_EN_OVERRIDES[key] ?? key);
  return interpolate(template, values);
}

export function useWebPushText() {
  const requestedLocale = useLocale();
  const locale: UiLocale = isChineseLocale(requestedLocale) ? "zh-CN" : "en";
  return {
    locale,
    t: (key: WebPushCopyKey, values?: Readonly<Record<string, unknown>>) =>
      webPushText(key, values, locale),
  };
}
