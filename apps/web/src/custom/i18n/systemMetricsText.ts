import { useLocale } from "gt-react";

import { readUiLocale, type UiLocale } from "~/i18n";
import { isChineseLocale } from "~/i18n/customLocale";

const SYSTEM_METRICS_ZH_CN = {
  // Header & controls
  "Nav stats": "性能",
  "System metrics": "电脑性能",
  "Close system metrics": "关闭电脑性能",
  "Status live": "实时监控中",
  "Status polling": "轮询监控中",
  "Status connecting": "正在连接",
  "Status reconnecting": "正在重连",
  "Status paused": "已暂停采样",
  "Status hidden": "暂时停止显示",
  Pause: "暂停",
  Resume: "继续",
  Refresh: "手动刷新",
  Retry: "重试",

  // Host ribbon
  "Select host": "切换主机",
  "Host fallback": "本机",
  "Host uptime": "已运行 {uptime}",
  "Last updated": "更新于 {time}",
  "Paused notice": "已暂停实时采集，服务端当前不消耗任何后台采样资源。",

  // KPI cards
  "CPU title": "处理器 (CPU)",
  "Memory title": "内存",
  "GPU title": "显卡 (GPU)",
  "Network title": "实时网络",
  "CPU cores detail": "{physical} 核 / {logical} 线程",
  "CPU logical only": "{logical} 逻辑线程",
  "Memory used detail": "已用 {used} / 共 {total}",
  "Glimmer footprint": "微光占用 {size}",
  "Glimmer processes": "{count} 个进程",
  "GPU vram detail": "显存 {used} / {total}",
  "GPU temp": "{temp}°C",
  "Thermal zone temp": "温区 {temp}",
  "GPU unavailable title": "未检测到独显 / 核显模式",
  "GPU unavailable hint": "当前主机无可用的 NVIDIA 显卡监控接口",
  "Network download": "下行",
  "Network upload": "上行",
  "Network totals": "累计 ↓ {rx} · ↑ {tx}",

  // Charts
  "Compute chart title": "60 秒核心负载趋势",
  "Network chart title": "60 秒网络吞吐趋势",
  "Temperature chart title": "60 秒温度趋势",
  "Chart legend CPU": "CPU",
  "Chart legend Memory": "内存",
  "Chart legend GPU": "GPU",
  "Chart legend Down": "下行",
  "Chart legend Up": "上行",
  "Chart peak": "峰值 {value}",
  "Chart waiting": "正在收集实时曲线...",

  // Disks
  "Disks title": "本地磁盘空间",
  "Disks count": "{count} 个卷",
  "Disk free detail": "可用 {free}",
  "Disk used detail": "已用 {used} / {total}",
  "Disks empty": "暂未检测到本地磁盘分区",

  // Processes
  "Top processes title": "高占用进程 Top 8",
  "Col process": "进程",
  "Col pid": "PID",
  "Col memory": "内存",
  "Col cpu": "CPU",
  "Glimmer badge": "微光",
  "Processes empty": "暂无进程采样数据",

  // Loading & errors
  "Loading metrics": "正在读取主机性能指标...",
  "Load error": "读取主机性能失败，请检查服务端连接。",
  "Network error": "无法连接到微光服务端，请检查网络。",
  "Auth error": "当前连接鉴权已失效，请重新连接后再试。",

  // Uptime units
  "Uptime days hours": "{days} 天 {hours} 小时",
  "Uptime hours minutes": "{hours} 小时 {minutes} 分钟",
  "Uptime minutes": "{minutes} 分钟",
  "Uptime under minute": "不足 1 分钟",
} as const satisfies Record<string, string>;

type SystemMetricsCopyKey = keyof typeof SYSTEM_METRICS_ZH_CN;

const SYSTEM_METRICS_EN_OVERRIDES: Partial<Record<SystemMetricsCopyKey, string>> = {
  "Nav stats": "Stats",
  "System metrics": "Host Performance",
  "Close system metrics": "Close host performance",
  "Status live": "Live",
  "Status polling": "Polling",
  "Status connecting": "Connecting",
  "Status reconnecting": "Reconnecting",
  "Status paused": "Paused",
  "Status hidden": "Paused in background",
  Refresh: "Refresh",
  "Select host": "Switch host",
  "Host fallback": "Host",
  "Host uptime": "Up {uptime}",
  "Last updated": "Updated {time}",
  "Paused notice": "Live sampling is paused; the host server is completely idle.",
  "CPU title": "Processor (CPU)",
  "Memory title": "Memory",
  "GPU title": "Graphics (GPU)",
  "Network title": "Live Network",
  "CPU cores detail": "{physical} cores / {logical} threads",
  "CPU logical only": "{logical} threads",
  "Memory used detail": "{used} / {total}",
  "Glimmer footprint": "Glimmer {size}",
  "Glimmer processes": "{count} procs",
  "GPU vram detail": "VRAM {used} / {total}",
  "GPU temp": "{temp}°C",
  "Thermal zone temp": "Zone {temp}",
  "GPU unavailable title": "Integrated / No NVIDIA GPU",
  "GPU unavailable hint": "No NVIDIA telemetry interface detected on this host",
  "Network download": "Download",
  "Network upload": "Upload",
  "Network totals": "Total ↓ {rx} · ↑ {tx}",
  "Compute chart title": "60s Compute Utilization",
  "Network chart title": "60s Network Throughput",
  "Temperature chart title": "60s Temperature Trend",
  "Chart legend CPU": "CPU",
  "Chart legend Memory": "Memory",
  "Chart legend GPU": "GPU",
  "Chart legend Down": "Down",
  "Chart legend Up": "Up",
  "Chart peak": "Peak {value}",
  "Chart waiting": "Collecting live telemetry...",
  "Disks title": "Local Storage",
  "Disks count": "{count} volumes",
  "Disk free detail": "{free} free",
  "Disk used detail": "{used} / {total}",
  "Disks empty": "No local storage volumes detected",
  "Top processes title": "Top 8 Processes",
  "Col process": "Process",
  "Col pid": "PID",
  "Col memory": "Memory",
  "Col cpu": "CPU",
  "Glimmer badge": "Glimmer",
  "Processes empty": "No process metrics available yet",
  "Loading metrics": "Reading host performance metrics...",
  "Load error": "Failed to load host metrics. Check the server connection.",
  "Network error": "Unable to reach the server. Check your network connection.",
  "Auth error": "Authorization expired. Reconnect and try again.",
  "Uptime days hours": "{days}d {hours}h",
  "Uptime hours minutes": "{hours}h {minutes}m",
  "Uptime minutes": "{minutes}m",
  "Uptime under minute": "< 1m",
};

function interpolate(template: string, values?: Readonly<Record<string, unknown>>): string {
  if (!values) return template;
  return template.replace(/\{([A-Za-z0-9_]+)\}/g, (placeholder, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : placeholder,
  );
}

export function systemMetricsText(
  key: SystemMetricsCopyKey,
  values?: Readonly<Record<string, unknown>>,
  locale: UiLocale = readUiLocale(),
): string {
  const template =
    locale === "zh-CN" ? SYSTEM_METRICS_ZH_CN[key] : (SYSTEM_METRICS_EN_OVERRIDES[key] ?? key);
  return interpolate(template, values);
}

export function useSystemMetricsText() {
  const requestedLocale = useLocale();
  const locale: UiLocale = isChineseLocale(requestedLocale) ? "zh-CN" : "en";
  return {
    locale,
    t: (key: SystemMetricsCopyKey, values?: Readonly<Record<string, unknown>>) =>
      systemMetricsText(key, values, locale),
  };
}
