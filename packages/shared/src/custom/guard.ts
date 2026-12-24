// @effect-diagnostics globalTimers:off globalDate:off -- This React store runs outside Effect. Local display times and polling follow the screen lifecycle.
import { msg, mFallback } from "gt-i18n";
import type { MFunctionType } from "gt-i18n/types";
import {
  accountTitle,
  prepareGuardLoginImport,
  type GuardLoginImport,
} from "./guardLoginImport.ts";
export {
  accountTitle,
  guardImportConnectionAllowed,
  guardImportFileLimit,
  guardLoginMatcher,
} from "./guardLoginImport.ts";

const guardChinese = {
  "Refresh due": "待刷新",
  "Remaining quota": "剩余额度",
  "No quota information": "暂无额度信息",
  "Incomplete data": "数据不全",
  "Reset unknown": "重置时间未知",
  "Resets in {duration}": "{duration}后重置",
  "{days}d": "{days} 天",
  "{hours}h": "{hours} 小时",
  "{mins}m": "{mins} 分",
  "Resets {time}": "{time} 重置",
  "First reset {time}": "最早 {time} 重置",
  "{count} accounts": "{count} 个账号",
  "1 account": "1 个账号",
  "Account average": "账号均值",
  "Updated {time}": "{time} 更新",
  "Synced {time}": "{time} 同步",
  "Refresh quotas": "刷新额度",
  "Refreshing…": "刷新中…",
  "Quota check complete": "已查询额度",
  ", ": "、",
  "{providers} quotas did not fully update": "{providers} 额度未完全更新",
  "Update and restart Glimmer on the selected computer to refresh quotas.":
    "请在所选电脑上更新并重启微光，再刷新额度",
  "Needs attention": "待检查",
  "Slot status": "槽位状态",
  "No slots": "暂无槽位",
  "{count} guards online": "{count} 个守卫在线",
  "1 guard online": "1 个守卫在线",
  "Blocked count unknown": "阻断次数未知",
  "Warming up…": "预热中…",
  "Warm up all": "全部预热",
  "5 hours": "5 小时",
  "7 days": "7 天",
  "Collapse details": "收起详情",
  "Expand details": "展开详情",
  "Edit note": "编辑备注",
  Note: "备注",
  "Edit login": "编辑登录信息",
  "Save login": "保存登录信息",
  "Isolated browser": "隔离浏览器",
  "Warm up": "预热",
  "Find an account": "搜索账号或备注",
  "No matching accounts": "没有匹配的账号",
  "Clear search": "清除搜索",
  "No accounts": "暂无账号",
  "Refresh checks": "重新核验",
  "Exit verified": "出口已核验",
  "Check pending": "待核验",
  "Restart Claude": "请重开 Claude",
  "Check app path": "请检查应用路径",
  "Checking again": "正在复测",
  "Active connections": "活跃连接",
  "Total connections": "累计连接",
  "Total blocked": "累计阻断",
  "Saved logins": "已保存的登录信息",
  "Ready to warm up": "可预热",
  "Checking status…": "正在核验…",
  "No saved logins": "暂无登录信息",
  "Connecting time": "建连耗时",
  "Connection duration": "连接时长",
  "Log update failed": "未能更新日志",
  "Loading logs…": "正在读取日志…",
  Slot: "槽位",
  Time: "时间",
  Destination: "目标",
  Result: "结果",
  Duration: "耗时",
  Account: "账号",
  Mode: "方式",
  Event: "事件",
  Details: "详情",
  "Browser permissions": "浏览器权限",
  "Check permissions": "请检查浏览器权限",
  "Gateway online": "网关在线",
  "Gateway offline": "网关离线",
  "Guard offline": "守卫离线",
  "Wait for reconnection": "等待恢复连接",
  "Not verified": "未核验",
  "Use this exit": "采纳出口",
  "Edit policy": "编辑策略",
  "Live logs": "实时日志",
  "No records": "暂无记录",
  "Schedule and reminders": "定时与提醒",
  "Dry run": "演练",
  "Warm up cold accounts only": "仅预热冷号",
  "Warm-up history": "预热记录",
  "Add login": "添加登录信息",
  "Add password": "补填密码",
  "Enter a password.": "请填写密码",
  "Choose the password for {login}.": "请选择 {login} 的密码",
  "No password saved": "未存密码",
  "Backup and restore": "备份与还原",
  "Import passwords": "导入密码",
  "Choose CSV file": "选择 CSV 文件",
  "Confirm import": "确认导入",
  "Use a password manager CSV to fill in missing passwords and two-step verification for matching Guard accounts on {computer}. Existing values stay unchanged.":
    "选择密码管理器导出的 CSV，按网站和账号匹配「{computer}」上的守卫账号。只补缺少的密码和两步验证，保留已存内容。",
  "Matched {count} accounts. Skipped {skipped} rows. Matches will be checked again on import.":
    "匹配到 {count} 个账号，跳过 {skipped} 行。导入时会再次核对。",
  "Updated {count} accounts. Skipped {skipped} rows.": "已补全 {count} 个账号，跳过 {skipped} 行",
  "No accounts to update. Check the website and username. Existing or conflicting entries are skipped.":
    "没有可补全的账号。请核对网站和登录名，已保存或有冲突的记录会跳过。",
  "Choose a CSV under 2 MB with URL, Username and Password or OTPAuth columns.":
    "请选择 2 MB 以内的 CSV，需包含网址、用户名和密码或两步验证密钥列。",
  "Import on the host computer or use an encrypted connection.":
    "请在目标电脑上导入，或使用加密连接。",
  "Update and restart Glimmer on this computer to import passwords.":
    "请先在所选电脑上更新并重启微光，再导入密码。",
  "Could not import passwords. Check the accounts and select the file again.":
    "导入失败，请核对账号并重新选择文件。",
  "Encrypted backup": "加密备份",
  "Restore backup": "还原备份",
  Restore: "还原",
  Edit: "编辑",
  Delete: "删除",
  "Accounts without saved logins": "未保存登录信息",
  Add: "添加",
  "Save your username, password and two-step verification key here.":
    "可在这里保存登录账号、密码和两步验证密钥。",
  "Check the backup file.": "请检查备份文件",
  "Could not read the backup.": "无法读取备份",
  Cancel: "取消",
  "Confirm deletion": "确认删除",
  Save: "保存",
  Confirm: "确认",
  "This connection does not have administrator access.": "当前连接没有管理权限",
  "Check the login, two-step verification key and interval.": "请检查登录信息、两步验证密钥和周期",
  "Check the input, exit status or backup passphrase.": "请检查输入、出口状态或备份口令",
  "Check Glimmer and the guard service on the selected computer.":
    "请检查所选电脑上的微光和守卫服务",
  "Guard tools": "守卫功能",
  Refresh: "刷新",
  "Loading accounts…": "正在加载守卫…",
  Computer: "电脑",
  "Open Guard in the Glimmer desktop or mobile app.": "请在微光桌面端或手机端打开守卫。",
  Guard: "守卫",
  "Warm-up schedule and reminders": "定时预热与提醒",
  "After reset": "重置后",
  Reminders: "提醒",
  Off: "未开启",
  "File too large": "文件过大",
  "Computer disconnected": "电脑未连接",
  "Check the Glimmer version and guard status on the selected computer.":
    "请检查所选电脑上的微光版本和守卫状态",
  Retry: "重试",
  "Loading guard accounts": "加载守卫账号",
  "{count} reset tickets": "{count} 张重置券",
  "Blocked {count}": "已阻断 {count}",
  "Slot {id}": "槽位 {id}",
  "5-hour quota exhausted": "5 小时已用完",
  Expired: "已到期",
  " / {count} available": " / {count} 可用",
} as const;
export function guardText(locale: string | null | undefined) {
  const chinese = locale?.toLowerCase().startsWith("zh");
  return (key: keyof typeof guardChinese, values?: Record<string, string | number>) => {
    const text = chinese ? guardChinese[key] : key;
    if (!values) return text;
    return text.replace(/\{(\w+)\}/g, (match, name: string) => String(values[name] ?? match));
  };
}
export const guardWarmModel = "6.3 Astra";
export type GuardId = "claude1" | "claude2" | "codex";
export type GuardTab = "accounts" | "guards" | "warm" | "codes";
export const guardTabs = [
  { value: "accounts", label: "账号" },
  { value: "guards", label: "守卫" },
  { value: "warm", label: "预热" },
  { value: "codes", label: "密码库" },
] as const;
export interface GuardSlot {
  id: number;
  guard: GuardId;
  ip?: string;
  country?: string;
  node: string;
  mode: string;
  port: number;
  allowed?: string;
  ready: boolean;
  standby?: boolean;
  browserGrants?: string[] | null;
  rechecking?: boolean;
  restartRequired?: boolean;
  pathMismatch?: boolean;
  verified?: number;
  active: number;
  blocked: number;
  total: number;
  changes?: number;
  reason?: string;
  risk?: number;
  policy?: {
    allowedCountries?: string[];
    allowedAsns?: number[];
    allowedIpTypes?: string[];
    maxRiskScore?: number;
    maxChangesPer24h?: number;
    rejectHosting?: boolean;
    rejectProxy?: boolean;
  };
}
export interface GuardStatus {
  id: GuardId;
  name: string;
  online: boolean;
  blocked: number | null;
  slots: GuardSlot[];
}
export interface GuardWindow {
  used: number | null;
  resetsAt?: string;
  stale: boolean;
}
export interface GuardAccount {
  id: string;
  ref: string;
  name: string;
  provider: "codex" | "claude" | "devin";
  ready: boolean;
  state: string;
  plan?: string;
  until?: string;
  tickets?: number;
  five?: GuardWindow;
  week?: GuardWindow;
  slot?: GuardSlot;
  stats?: {
    count: number;
    success: number;
    limited: number;
    errors: number;
    recent?: { count: number; errors: number };
  };
}
export interface GuardLogin {
  id: string;
  label: string;
  account: string;
  loginHint: string;
  hasPassword: boolean;
  hasOtp: boolean;
  period: number;
  algorithm: string;
  digits: number;
}
export interface GuardSettings {
  daily: boolean;
  reset: boolean;
  notify: boolean;
  time: string;
  threshold: number;
  kind: string;
  configured: boolean;
}
export interface GuardLog {
  at: string | number;
  target: string;
  result: string;
  reason: string;
  slot?: number;
  ms?: number;
  connectMs?: number;
}
export interface GuardHistory {
  at: number;
  account: string;
  mode: string;
  dry: boolean;
  skip?: string;
  plan?: boolean;
  ok?: boolean;
  status?: number;
}
export interface GuardOverview {
  gateway: boolean;
  guards: GuardStatus[];
  accounts: GuardAccount[];
  quotaFailures?: GuardAccount["provider"][];
  codes: GuardLogin[];
  notes: Record<string, string>;
  config: GuardSettings;
  history: GuardHistory[];
  error?: string;
  busy: boolean;
}
export const guardBrands = { claude: "Claude", codex: "Codex", devin: "Devin" };
export const guardGroups = ["codex", "claude", "devin"] as const;
export const guardLogKinds = {
  connections: "连接",
  blocked: "阻断",
  checks: "核验",
  incidents: "事件",
  events: "事件",
};
export type GuardAction =
  | "status"
  | "refreshQuotas"
  | "loginDetail"
  | "guard"
  | "warm"
  | "note"
  | "saveLogin"
  | "importLogins"
  | "remove"
  | "config"
  | "export"
  | "import";
export type GuardPayload = Record<string, unknown>;
export type GuardForm =
  | { kind: "note"; account: GuardAccount }
  | {
      kind: "saveLogin";
      account?: GuardAccount | undefined;
      entry?: GuardLogin;
      login?: string;
      label?: string;
      passwordOnly?: boolean;
    }
  | { kind: "remove"; entry: GuardLogin }
  | { kind: "importLogins"; computer: string; count?: number; skipped?: number; reading?: boolean }
  | { kind: "config"; settings: GuardSettings }
  | { kind: "edit" | "adopt"; slot: GuardSlot }
  | { kind: "export" | "import" };
const formTitles = {
  note: "账号备注",
  saveLogin: "添加登录信息",
  remove: "删除登录信息",
  config: "自动预热与提醒",
  edit: "编辑出口",
  adopt: "采纳当前出口",
  export: "加密备份",
  import: "还原备份",
};
export function guardFormTitle(form: GuardForm, text = guardText("zh")) {
  if (form.kind === "importLogins") return text("Import passwords");
  if (form.kind === "saveLogin" && form.passwordOnly) return text("Add password");
  return form.kind === "saveLogin" && form.entry ? "编辑登录信息" : formTitles[form.kind];
}
const loginLabels = { login: "账号", password: "密码", otp: "验证码" };
type LoginField = keyof typeof loginLabels;
export function loginActions(entry: GuardLogin, copied: GuardView["copied"]) {
  const fields: LoginField[] = [];
  if (entry.loginHint) fields.push("login");
  if (entry.hasPassword) fields.push("password");
  if (entry.hasOtp) fields.push("otp");
  return fields.map((field) => ({
    field,
    label:
      copied?.id === entry.id && copied.field === field ? "已复制" : "复制" + loginLabels[field],
  }));
}
export function maskedLogin(login: string) {
  if (!login) return "";
  const [name = "", domain] = login.split("@");
  const chars = Array.from(name);
  const prefix = chars.length > 2 ? chars.slice(0, 2).join("") : "";
  const suffix = chars.length > 6 ? chars.slice(-2).join("") : "";
  return `${prefix}•••${suffix}${domain ? "@•••" : ""}`;
}
export function maskedLoginLabel(title: string, login: string) {
  return (login ? title.split(login) : [title])
    .map((part) => part.replace(/[^\s:]+@[^\s]+/g, maskedLogin))
    .join(maskedLogin(login));
}
export type GuardBrand = GuardAccount["provider"] | "antigravity";
function loginBrand(label: string): GuardBrand | undefined {
  const name = label
    .trim()
    .split(/\s*[·:：]/u, 1)[0]
    ?.toLowerCase();
  if (name === "chatgpt" || name === "openai") return "codex";
  if (name === "antigravity") return name;
  return guardGroups.find((id) => id === name);
}
export function guardLogins(data: GuardOverview) {
  const remaining = new Map(data.accounts.map((a) => [a.ref, a]));
  const saved = data.codes.map((entry) => {
    const account = entry.account ? remaining.get(entry.account) : undefined;
    if (account) remaining.delete(account.ref);
    const title = entry.label;
    const hint = title.includes(entry.loginHint) ? "" : entry.loginHint;
    return { provider: account?.provider ?? loginBrand(title), entry, title, hint };
  });
  const available = [...remaining.values()].map((account) => {
    const login = accountTitle(account);
    const title = maskedLoginLabel(data.notes[account.id] || login, login);
    return { account, title };
  });
  return { saved, available };
}
export function guardDate(value?: string | number) {
  if (!value) return "–";
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? date.toLocaleString("zh-CN", {
        month: "numeric",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      })
    : "–";
}
export function guardLogResult(result: string) {
  switch (result) {
    case "tunnel":
    case "connected":
    case "success":
      return "已连接";
    case "direct":
      return "直连";
    case "allow":
      return "已放行";
    case "block":
    case "blocked":
      return "已阻断";
    case "started":
      return "发生故障";
    case "gateway_started":
      return "网关已启动";
    case "slot_adopted":
      return "已采纳出口";
    case "slot_degraded":
      return "槽位异常";
    case "slot_recovered":
    case "recovered":
      return "已恢复";
    default:
      return result || "–";
  }
}

export function guardLogTime(value: string | number) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "–";
  return date.toDateString() === new Date().toDateString()
    ? date.toTimeString().slice(0, 8)
    : guardDate(value);
}

// Match the verification leases of the Claude and Codex gateways, independent of status polling.
function verificationLifetime(s: GuardSlot) {
  return s.guard === "codex" ? (s.standby ? 120_000 : 45_000) : 30_000;
}

function verificationAge(s: GuardSlot, now: number) {
  if (!s.verified || !Number.isFinite(s.verified) || s.verified < 0 || s.verified > now + 5000)
    return null;
  return Math.max(0, now - s.verified);
}

function slotState(s: GuardSlot, stale: boolean, now: number) {
  if (stale) return "pending";
  if (s.standby) return "standby";
  if (!s.ready) return "blocked";
  if (s.restartRequired) return "restart";
  if (s.pathMismatch) return "path";
  if (s.rechecking) return "checking";
  const age = verificationAge(s, now);
  if (age === null) return "pending";
  return age >= verificationLifetime(s) ? "expired" : "ready";
}

type SlotState = ReturnType<typeof slotState>;

export function guardSummary(
  data: Pick<GuardOverview, "guards" | "gateway">,
  stale: boolean,
  now: number,
  resolve: MFunctionType = mFallback,
) {
  const pending = { ok: false, text: resolve(msg("Verification pending")) };
  if (stale || !data.gateway || !data.guards.some((g) => g.online)) return pending;
  let active = false;
  let unverified = false;
  for (const g of data.guards) {
    if (!g.online) continue;
    if (!g.slots.length) {
      unverified = true;
      continue;
    }
    for (const s of g.slots) {
      if (s.standby) continue;
      active = true;
      const status = slotState(s, false, now);
      if (status === "blocked" || status === "path" || status === "restart")
        return { ok: false, text: resolve(msg("Partially blocked")) };
      if (status !== "ready") unverified = true;
    }
  }
  if (!active || unverified) return pending;
  if (data.guards.some((g) => !g.online))
    return { ok: false, text: resolve(msg("Partially blocked")) };
  return { ok: true, text: resolve(msg("Normal", { $context: "Overall guard status" })) };
}

function guardSlotLabel(
  status: SlotState,
  text: ReturnType<typeof guardText>,
  resolve: MFunctionType,
) {
  switch (status) {
    case "standby":
      return resolve(msg("Standby", { $context: "Guard slot status" }));
    case "blocked":
      return resolve(msg("Blocked", { $context: "Guard exit status" }));
    case "checking":
      return text("Checking again");
    case "ready":
      return text("Exit verified");
    case "expired":
      return resolve(msg("Verification expired"));
    case "path":
    case "restart":
      return text("Needs attention");
    case "pending":
      return text("Check pending");
  }
}

function guardSlotAction(
  status: SlotState,
  s: GuardSlot,
  text: ReturnType<typeof guardText>,
  resolve: MFunctionType,
) {
  if (status === "standby") return resolve(msg("Enable when needed"));
  if (status === "ready") return resolve(msg("Available now"));
  if (s.restartRequired) return text("Restart Claude");
  if (s.pathMismatch) return text("Check app path");
  if (s.rechecking) return resolve(msg("Wait for the check to finish"));
  if (status === "blocked" && s.reason?.trim())
    return resolve(msg("Check the exit and upstream node"));
  return resolve(msg("Verify the exit again"));
}

function verificationTime(age: number, resolve: MFunctionType) {
  if (age < 5_000) return resolve(msg("Verified just now"));
  if (age < 60_000)
    return resolve(msg("Verified {seconds} s ago", { seconds: Math.floor(age / 1000) }));
  if (age < 3_600_000)
    return resolve(msg("Verified {minutes} min ago", { minutes: Math.floor(age / 60_000) }));
  if (age < 86_400_000)
    return resolve(msg("Verified {hours} h ago", { hours: Math.floor(age / 3_600_000) }));
  return resolve(msg("Verified {days} d ago", { days: Math.floor(age / 86_400_000) }));
}

export function guardSlotDisplay(
  s: GuardSlot,
  stale: boolean,
  now: number,
  text: ReturnType<typeof guardText>,
  resolve: MFunctionType = mFallback,
) {
  const status = slotState(s, stale, now);
  const age = verificationAge(s, now);
  const expired = age !== null && age >= verificationLifetime(s);
  const reported = status === "blocked" ? s.reason?.trim() : "";
  const reason =
    reported?.replace(/^guard:\s*/iu, "").replace(/^出口核验失败[：:]?\s*/u, "") || reported;
  const tone =
    stale || s.standby
      ? "muted"
      : status === "ready"
        ? "ok"
        : status === "blocked"
          ? "bad"
          : "warn";
  return {
    tone,
    label: guardSlotLabel(status, text, resolve),
    action: stale
      ? resolve(msg("Wait for reconnection"))
      : guardSlotAction(status, s, text, resolve),
    reason,
    time: stale || age === null ? "" : verificationTime(age, resolve),
    expiry: !stale && expired && status !== "expired" ? resolve(msg("Verification expired")) : "",
    exit: stale
      ? ""
      : [s.ip, s.country, s.node].filter(Boolean).join(" · ") || text("Not verified"),
    risk: stale
      ? ""
      : [
          s.risk != null && resolve(msg("Risk score {score}", { score: s.risk })),
          s.changes != null && resolve(msg("IP changes in 24 h: {count}", { count: s.changes })),
        ]
          .filter(Boolean)
          .join(" · "),
  };
}

export function guardMetrics(s: GuardSlot, text = guardText("zh")) {
  const count = (n: number) => (Number.isSafeInteger(n) && n >= 0 ? n.toLocaleString() : "–");
  return [
    [text("Active connections"), count(s.active)],
    [text("Total connections"), count(s.total)],
    [text("Total blocked"), count(s.blocked)],
  ] as const;
}

function permissionSummary(s: GuardSlot) {
  const permissions = s.browserGrants;
  if (!Array.isArray(permissions)) return "未核验";
  const names = [
    permissions.includes("geolocation") && "位置",
    permissions.includes("media_stream_camera") && "相机",
    permissions.includes("media_stream_mic") && "麦克风",
  ].filter(Boolean);
  return names.length ? "有允许记录：" + names.join("、") : "未发现位置、相机或麦克风的允许记录";
}

export function guardIssue(a: GuardAccount) {
  if (!a.state) return null;
  if (a.state !== "运行中" && a.state !== "刚点火") {
    return { kind: a.state === "冷号" ? "unused" : "state", label: a.state } as const;
  }
  const recent = a.stats?.recent;
  if (recent?.count && recent.errors / recent.count >= 0.05) {
    return { kind: "busy", percent: Math.round((100 * recent.errors) / recent.count) } as const;
  }
  return null;
}
export function guardRemaining(w: GuardWindow, passed: boolean) {
  if (
    w.stale ||
    w.used == null ||
    !Number.isFinite(w.used) ||
    passed ||
    (w.resetsAt && !Number.isFinite(Date.parse(w.resetsAt)))
  )
    return null;
  return Math.max(0, Math.min(100, Math.round(100 - w.used)));
}
function reset(w: GuardWindow) {
  if (guardRemaining(w, false) === null) return "待刷新";
  if (!w.resetsAt) return "未开启";
  const mins = Math.ceil((Date.parse(w.resetsAt) - Date.now()) / 60000);
  if (!(mins > 0)) return "待刷新";
  return (
    guardDate(w.resetsAt) +
    " · " +
    (mins >= 1440 ? Math.floor(mins / 1440) + "天 " : "") +
    Math.floor((mins % 1440) / 60) +
    "小时" +
    (mins % 60) +
    "分"
  );
}
export function accountDetails(
  a: GuardAccount,
  visible: { title: string; plan: boolean; resets: boolean; status?: string },
  labels = { overload: "529 异常", limited: "429 限流" },
) {
  const stats = a.stats;
  const rows: string[][] = [];
  if (visible.title !== accountTitle(a)) rows.push(["账号", accountTitle(a)]);
  if (a.state && visible.status !== a.state) rows.push(["状态", a.state]);
  if (!visible.plan && a.plan) rows.push(["套餐", a.plan]);
  if (!visible.resets && a.five) rows.push(["5 小时重置", reset(a.five)]);
  if (!visible.resets && a.week) rows.push(["7 天重置", reset(a.week)]);
  if (a.until) rows.push(["到期时间", guardDate(a.until)]);
  if (a.tickets != null) rows.push(["重置券", String(a.tickets)]);
  if (a.slot)
    rows.push(
      ["出口", [a.slot.country, a.slot.ip].filter(Boolean).join(" · ") || "未核验"],
      ["节点", a.slot.node],
      ["槽位", String(a.slot.id)],
    );
  if (stats?.count)
    rows.push(
      ["近 24 小时", stats.count + " 次请求"],
      ["成功率", ((stats.success * 100) / stats.count).toFixed(1) + "%"],
      [labels.overload, ((stats.errors * 100) / stats.count).toFixed(1) + "%"],
      [labels.limited, stats.limited + " 次"],
    );
  return rows;
}
export function slotDetails(s: GuardSlot, stale = false) {
  const p = s.policy;
  const rows = [
    ["节点", s.node],
    ["允许出口", s.allowed || "–"],
    ["类型", s.mode === "dynamic_residential" ? "动态家宽" : "固定出口"],
    ["专用浏览器权限", stale ? "未核验" : permissionSummary(s)],
    ["手机硬件访问", "电脑守卫无法核验"],
  ];
  if (p)
    rows.push(
      ["国家", p.allowedCountries?.join("、") || "–"],
      ["网络", p.allowedAsns?.join("、") || "–"],
      ["允许类型", p.allowedIpTypes?.join("、") || "–"],
      ["风险 / 上限", (s.risk ?? "–") + " / " + (p.maxRiskScore ?? "–")],
      ["24h 变更", (s.changes ?? "–") + " / " + (p.maxChangesPer24h ?? "–")],
      [
        "限制",
        [p.rejectHosting ? "拒绝机房" : "", p.rejectProxy ? "拒绝代理" : ""]
          .filter(Boolean)
          .join("、") || "–",
      ],
    );
  if (!stale && s.reason && (s.ready || s.standby)) rows.push(["说明", s.reason]);
  return rows;
}
export function warmAvailable(a: GuardAccount) {
  return a.ready && a.provider === "codex" && ["冷号", "运行中"].includes(a.state);
}
export function warmResult(x: GuardHistory) {
  return (
    x.skip ?? (x.plan ? "可预热" : x.ok ? "已核实" : x.status === 200 ? "命中未核实" : "未成功")
  );
}
export function warmLabel(x: GuardHistory) {
  return x.dry
    ? "演练"
    : (({ one: "单号", daily: "定时", all: "全部", cold: "冷号" } as Record<string, string>)[
        x.mode
      ] ?? "历史");
}
function guardSubmission(
  form: Exclude<GuardForm, { kind: "importLogins" }>,
  fields: Record<string, string>,
  text: ReturnType<typeof guardText>,
  backup?: unknown,
): GuardPayload {
  switch (form.kind) {
    case "remove":
      return { id: form.entry.id };
    case "note":
      return { account: form.account?.id, note: fields.note || "" };
    case "saveLogin":
      if (form.passwordOnly && form.entry) {
        if (!fields.password) throw Error(text("Enter a password."));
        const login = fields.login?.trim();
        if (form.login && login?.toLowerCase() !== form.login.toLowerCase())
          throw Error(text("Choose the password for {login}.", { login: form.login }));
        return {
          id: form.entry.id,
          password: fields.password,
          ...(!form.login && login ? { login } : {}),
        };
      }
      if (
        !form.entry &&
        !fields.login?.trim() &&
        !fields.secret?.trim() &&
        !(fields.label?.trim() && fields.password)
      )
        throw Error("请填写登录账号或两步验证密钥");
      return {
        id: form.entry?.id,
        account: form.account?.id,
        label: fields.label?.trim() ?? "",
        login: fields.login?.trim() ?? "",
        password: fields.password || undefined,
        secret: fields.secret?.trim() || undefined,
        digits: Number(fields.digits || 6),
        period: Number(fields.period || 30),
        algorithm: fields.algorithm || "SHA1",
      };
    case "config":
      return {
        daily: fields.daily === "true",
        time: fields.time,
        reset: fields.reset === "true",
        notify: fields.notify === "true",
        url: fields.url || undefined,
        threshold: Number(fields.threshold),
        kind: fields.kind,
      };
    case "edit":
    case "adopt":
      return {
        action: form.kind,
        id: form.slot.guard,
        slot: form.slot.id,
        confirm: true,
        ip: fields.ip,
        node: fields.node,
        expected: form.slot.ip,
        expectedNode: form.slot.node,
      };
    case "export":
      if (fields.password !== fields.confirm) throw Error("两次口令不一致");
      return { password: fields.password };
    case "import":
      if (!backup) throw Error("请选择加密备份");
      return { password: fields.password, backup };
  }
}
export function guardDefaults(
  form: GuardForm,
  notes: Record<string, string>,
): Record<string, string> {
  if (form.kind === "config")
    return Object.fromEntries(Object.entries(form.settings).map(([k, v]) => [k, String(v)]));
  if (form.kind === "note") return { note: notes[form.account?.id ?? ""] ?? "" };
  if (form.kind === "saveLogin") {
    return {
      label:
        form.label ??
        (form.account ? notes[form.account.id] || guardBrands[form.account.provider] : ""),
      login: form.login ?? (form.account ? accountTitle(form.account) : ""),
      algorithm: form.entry?.algorithm ?? "SHA1",
      digits: String(form.entry?.digits ?? 6),
      period: String(form.entry?.period ?? 30),
    };
  }
  if (form.kind === "edit")
    return { ip: form.slot.allowed || form.slot.ip || "", node: form.slot.node };
  return {};
}
function guardFeedback(op: GuardAction, value: unknown) {
  if (op === "saveLogin") return "登录信息已保存";
  if (op === "warm" && Array.isArray(value))
    return (
      (value.some((x) => x.dry)
        ? "演练可用 " + value.filter((x) => x.plan).length
        : "已核实 " + value.filter((x) => x.ok).length) +
      " 个，跳过 " +
      value.filter((x) => x.skip).length +
      " 个，失败 " +
      value.filter((x) => !x.ok && !x.skip && !x.plan).length +
      " 个"
    );
  if (op === "export" && value && typeof value === "object" && "path" in value)
    return "备份已保存到电脑 " + String(value.path);
  return "已完成";
}

export interface GuardField {
  key: string;
  label: string;
  type?: "secret" | "toggle" | "file";
  autoComplete?: "username" | "current-password";
  options?: readonly string[];
  placeholder?: string;
}
export function guardFields(f: GuardForm, fields: Record<string, string>): GuardField[] {
  switch (f.kind) {
    case "importLogins":
      return [];
    case "note":
      return [{ key: "note", label: "备注" }];
    case "saveLogin": {
      const login: GuardField = {
        key: "login",
        label: "登录账号",
        placeholder: "邮箱或用户名",
        autoComplete: "username",
      };
      const password: GuardField = {
        key: "password",
        label: "密码",
        type: "secret",
        autoComplete: "current-password",
      };
      if (f.passwordOnly) return [login, password];
      const extra: GuardField[] =
        fields.secret?.trim() && !/^otpauth:/i.test(fields.secret.trim())
          ? [
              { key: "algorithm", label: "算法", options: ["SHA1", "SHA256", "SHA512"] },
              { key: "digits", label: "位数", options: ["6", "8"] },
              { key: "period", label: "周期（秒）", placeholder: "30" },
            ]
          : [];
      return [
        { key: "label", label: "名称", placeholder: "网站或应用名称" },
        login,
        {
          ...password,
          placeholder: f.entry?.hasPassword ? "已保存，留空保留原密码" : "选填",
        },
        {
          key: "secret",
          label: "两步验证密钥",
          type: "secret",
          placeholder: f.entry?.hasOtp ? "已保存，留空保留原密钥" : "选填，支持 otpauth 链接",
        },
        ...extra,
      ];
    }
    case "edit":
      return [
        ...(f.slot.guard === "codex" ? [{ key: "node", label: "节点" }] : []),
        { key: "ip", label: "允许的公网 IP" },
      ];
    case "config":
      return [
        { key: "daily", label: "每天定时预热", type: "toggle" },
        { key: "time", label: "时间", placeholder: "06:00" },
        { key: "reset", label: "5 小时重置后预热冷号", type: "toggle" },
        { key: "notify", label: "低额度提醒", type: "toggle" },
        { key: "threshold", label: "剩余额度低于或等于（%）" },
        { key: "kind", label: "通知方式", options: ["Webhook", "Bark"] },
        {
          key: "url",
          label: "通知地址",
          type: "secret",
          placeholder: f.settings.configured ? "已保存，留空不变" : "https://",
        },
      ];
    case "export":
      return [
        { key: "password", label: "备份口令（至少 10 位）", type: "secret" },
        { key: "confirm", label: "确认口令", type: "secret" },
      ];
    case "import":
      return [
        { key: "file", label: "选择加密备份", type: "file" },
        { key: "password", label: "备份口令", type: "secret" },
      ];
    default:
      return [];
  }
}
export function formDescription(f: GuardForm, text = guardText("zh")) {
  if (f.kind === "importLogins")
    return text(
      "Use a password manager CSV to fill in missing passwords and two-step verification for matching Guard accounts on {computer}. Existing values stay unchanged.",
      { computer: f.computer },
    );
  if (f.kind === "adopt")
    return [f.slot.node, f.slot.ip, "确认后更新此槽位的出口策略。"].join(" · ");
  if (f.kind === "remove")
    return `将删除「${f.entry.label}」的登录信息，包括已存的密码和两步验证密钥。请先确认有备份。`;
  if (f.kind === "import") return "还原将替换当前密码库、备注和设置。旧备份不包含后来保存的密码。";
  if (f.kind === "note") return f.account.name;
  return "";
}
export interface GuardView {
  statusStale: boolean;
  displayTime: number;
  showStandby: boolean;
  logError: boolean;
  refreshingQuotas: boolean;
  updatedAt?: number;
  logsUpdatedAt?: number | undefined;
  data: GuardOverview | null;
  tab: GuardTab;
  expanded: string;
  expandedAccount: string | null;
  selected: GuardId;
  channel: keyof typeof guardLogKinds;
  logs: GuardLog[];
  busy: boolean;
  error: string;
  message: string;
  copied: { id: string; field: LoginField } | null;
  form: GuardForm | null;
}
export type GuardRequest = (
  op: GuardAction,
  body: GuardPayload,
  signal: AbortSignal,
) => Promise<unknown>;
export type GuardText = ReturnType<typeof guardText>;
const statusIntervalSeconds = 30;
export function createGuardView(
  request: GuardRequest,
  text: GuardText,
  subscribeNetwork?: (notify: (online: boolean, changed?: boolean) => void) => () => void,
) {
  let state: GuardView = {
    statusStale: true,
    displayTime: 0,
    showStandby: false,
    logError: false,
    refreshingQuotas: false,
    data: null,
    tab: "accounts",
    expanded: "",
    expandedAccount: null,
    selected: "claude1",
    channel: "connections",
    logs: [],
    busy: false,
    error: "",
    message: "",
    copied: null,
    form: null,
  };
  const listeners = new Set<() => void>();
  function patch(change: Partial<GuardView>) {
    state = { ...state, ...change };
    listeners.forEach((fn) => fn());
  }
  let controller = new AbortController();
  let generation = 0;
  let logGeneration = 0;
  let pendingLog: number | null = null;
  let disconnected = false;
  let pollingPaused = false;
  let timer: ReturnType<typeof setInterval> | undefined;
  let lastStatusAt: number | null = null;
  let toast: ReturnType<typeof setTimeout> | undefined;
  const say = (message: string) => {
    clearTimeout(toast);
    patch({ message, copied: null });
    toast = setTimeout(() => patch({ message: "" }), 6000);
  };
  const fail = (e: unknown) => patch({ error: e instanceof Error ? e.message : "请检查电脑连接" });
  async function refresh(quotas = false) {
    if (disconnected || (quotas && (state.refreshingQuotas || state.busy))) return;
    const id = ++generation;
    const { signal } = controller;
    lastStatusAt = null;
    if (quotas) patch({ refreshingQuotas: true, message: "", error: "" });
    try {
      const data = (await request(
        quotas ? "refreshQuotas" : "status",
        {},
        signal,
      )) as GuardOverview;
      if (id === generation && !signal.aborted) {
        lastStatusAt = Date.now();
        patch({
          data,
          expandedAccount:
            Array.isArray(data.accounts) &&
            data.accounts.some((account) => account.id === state.expandedAccount)
              ? state.expandedAccount
              : null,
          statusStale: false,
          updatedAt: lastStatusAt,
          displayTime: lastStatusAt,
          error: state.form ? state.error : "",
        });
        if (quotas && state.tab === "accounts" && !state.form) {
          const missing = guardGroups.filter((p) => data.quotaFailures?.includes(p));
          say(
            missing.length
              ? text("{providers} quotas did not fully update", {
                  providers: missing.map((p) => guardBrands[p]).join(text(", ")),
                })
              : text("Quota check complete"),
          );
        }
      }
    } catch (e) {
      if (id === generation && !signal.aborted && !quotas) patch({ statusStale: true });
      if (
        id === generation &&
        !signal.aborted &&
        !state.form &&
        (!quotas || state.tab === "accounts")
      )
        fail(e);
    } finally {
      if (quotas && !signal.aborted) patch({ refreshingQuotas: false });
    }
  }
  async function logs() {
    if (disconnected || pollingPaused) return;
    const id = ++logGeneration;
    pendingLog = id;
    const { selected, channel } = state;
    const signal = controller.signal;
    try {
      const rows = (await request(
        "guard",
        { id: selected, action: "logs", channel },
        signal,
      )) as GuardLog[];
      if (!Array.isArray(rows)) throw Error();
      if (!signal.aborted && id === logGeneration)
        patch({ logs: rows, logError: false, logsUpdatedAt: Date.now() });
    } catch {
      if (!signal.aborted && id === logGeneration) patch({ logError: true });
    } finally {
      if (pendingLog === id) pendingLog = null;
    }
  }
  function recheck() {
    if (controller.signal.aborted || !listeners.size || disconnected) return;
    if (pollingPaused) {
      lastStatusAt = null;
      return;
    }
    if (!state.refreshingQuotas) {
      if (state.data) patch({ statusStale: true });
      void refresh();
    }
    if (state.tab === "guards" && pendingLog !== logGeneration) void logs();
  }
  function networkChanged(online: boolean, changed = false) {
    if (online) {
      const wasOffline = disconnected;
      disconnected = false;
      if (wasOffline || changed) recheck();
      return;
    }
    disconnected = true;
    generation++;
    logGeneration++;
    lastStatusAt = null;
    patch({
      statusStale: true,
      logError: true,
      error: !state.data ? text("Computer disconnected") : state.error,
    });
  }
  let loginRead: AbortController | undefined;
  let importItems: GuardLoginImport[] = [];
  async function pickLogins(read: () => Promise<string | null>) {
    if (state.busy || state.form?.kind !== "importLogins" || state.form.reading || !state.data)
      return;
    const { data, form: previous, error } = state;
    const form = { kind: "importLogins", computer: previous.computer } as const;
    const reading = { ...form, reading: true };
    patch({ form: reading, error: "" });
    try {
      const csv = await read();
      if (state.form !== reading) return;
      if (csv === null) {
        patch({ form: previous, error });
        return;
      }
      importItems = [];
      const { items, skipped } = prepareGuardLoginImport(csv, data.accounts, data.codes);
      if (!items.length) {
        patch({ form });
        fail(
          Error(
            text(
              "No accounts to update. Check the website and username. Existing or conflicting entries are skipped.",
            ),
          ),
        );
        return;
      }
      importItems = items;
      patch({ form: { ...form, count: items.length, skipped } });
    } catch {
      if (state.form === reading) {
        importItems = [];
        patch({ form });
        fail(
          Error(
            text("Choose a CSV under 2 MB with URL, Username and Password or OTPAuth columns."),
          ),
        );
      }
    }
  }
  async function readLogin(
    entry: GuardLogin,
    action: LoginField | "details" | "addPassword",
    write?: (value: string) => Promise<unknown>,
  ) {
    if (state.busy || controller.signal.aborted) return;
    loginRead?.abort();
    const read = new AbortController();
    loginRead = read;
    const field = action === "addPassword" ? "details" : action;
    try {
      const result = (await request("loginDetail", { id: entry.id, field }, read.signal)) as Record<
        string,
        unknown
      >;
      if (read.signal.aborted) return;
      if (field === "details") {
        if (typeof result.login !== "string" || typeof result.label !== "string") throw Error();
        patch({
          form: {
            kind: "saveLogin",
            entry,
            login: result.login,
            label: result.label,
            passwordOnly: action === "addPassword",
          },
          error: "",
          message: "",
        });
      } else {
        if (
          !write ||
          typeof result.value !== "string" ||
          !result.value ||
          (await write(result.value)) === false
        )
          throw Error();
        if (!read.signal.aborted) {
          clearTimeout(toast);
          patch({ copied: { id: entry.id, field }, error: "", message: "" });
          toast = setTimeout(() => patch({ copied: null }), 1500);
        }
      }
    } catch {
      if (!read.signal.aborted)
        fail(
          Error(field === "details" ? "无法打开登录信息，请刷新后重试" : "复制失败，请刷新后重试"),
        );
    } finally {
      if (loginRead === read) loginRead = undefined;
    }
  }
  async function run(op: GuardAction, body: GuardPayload) {
    if (state.busy || controller.signal.aborted) return;
    const signal = controller.signal;
    const form = state.form;
    patch({ busy: true, error: "", message: "" });
    try {
      const result = await request(op, body, signal);
      if (signal.aborted) return;
      if (op === "importLogins" && form?.kind === "importLogins") {
        const counts = result as { updated: number; skipped: number };
        if (
          !Number.isInteger(counts?.updated) ||
          !Number.isInteger(counts?.skipped) ||
          counts.updated + counts.skipped !== form.count
        )
          throw Error(
            text("Could not import passwords. Check the accounts and select the file again."),
          );
        importItems = [];
        say(
          text("Updated {count} accounts. Skipped {skipped} rows.", {
            count: counts.updated,
            skipped: counts.skipped + (form.skipped ?? 0),
          }),
        );
      } else say(guardFeedback(op, result));
      patch({ form: null });
      if (pollingPaused) lastStatusAt = null;
      else await refresh();
    } catch (e) {
      if (!signal.aborted) fail(e);
    } finally {
      if (!signal.aborted) patch({ busy: false });
    }
  }
  function startPolling() {
    if (pollingPaused || !listeners.size) return;
    const elapsed = lastStatusAt === null ? null : Math.floor((Date.now() - lastStatusAt) / 1000);
    let ticks = 0;
    let lastTick = Date.now();
    if (
      elapsed === null ||
      elapsed < 0 ||
      elapsed >= statusIntervalSeconds ||
      state.statusStale ||
      state.data?.busy
    ) {
      recheck();
    } else {
      ticks = elapsed;
      if (state.tab === "guards" && pendingLog !== logGeneration) void logs();
    }
    if (state.data) patch({ displayTime: lastTick });
    timer = setInterval(() => {
      const now = Date.now();
      const elapsedMs = now - lastTick;
      lastTick = now;
      if (elapsedMs >= statusIntervalSeconds * 1000 || elapsedMs < 0) {
        ticks = 0;
        recheck();
        return;
      }
      ticks++;
      if (
        !state.statusStale &&
        state.data?.guards?.some((g) =>
          g.slots.some((s) => {
            const age = verificationAge(s, now);
            if (age === null) return false;
            const previous = verificationAge(s, state.displayTime);
            if (
              previous === null ||
              (previous < verificationLifetime(s) && age >= verificationLifetime(s))
            )
              return true;
            if (
              state.tab !== "guards" ||
              state.selected !== g.id ||
              (s.standby && !state.showStandby)
            )
              return false;
            const interval = previous < 60_000 ? 5_000 : 60_000;
            return Math.floor(age / interval) !== Math.floor(previous / interval);
          }),
        )
      )
        patch({ displayTime: now });
      if (
        state.updatedAt &&
        now - state.updatedAt >= statusIntervalSeconds * 1000 &&
        !state.statusStale
      )
        patch({ statusStale: true });
      if (state.busy || state.form) return;
      if (ticks % statusIntervalSeconds === 0 && !state.refreshingQuotas) void refresh();
      if (ticks % 5 === 0 && state.tab === "guards" && pendingLog !== logGeneration) void logs();
    }, 1000);
  }
  function start() {
    controller = new AbortController();
    disconnected = false;
    startPolling();
    const unsubscribe = subscribeNetwork?.(networkChanged);
    return () => {
      unsubscribe?.();
      pendingLog = null;
      controller.abort();
      loginRead?.abort();
      importItems = [];
      clearInterval(timer);
      clearTimeout(toast);
      generation++;
      if (state.busy) lastStatusAt = null;
      if (state.form || state.busy || state.refreshingQuotas || state.message || state.copied)
        patch({ busy: false, refreshingQuotas: false, form: null, message: "", copied: null });
    };
  }
  let stop: (() => void) | undefined;
  return {
    snapshot: () => state,
    setText(nextText: GuardText) {
      text = nextText;
    },
    setPollingPaused(paused: boolean) {
      if (paused === pollingPaused) return;
      pollingPaused = paused;
      if (paused) clearInterval(timer);
      else startPolling();
    },
    subscribe(fn: () => void) {
      listeners.add(fn);
      if (listeners.size === 1) stop = start();
      return () => {
        listeners.delete(fn);
        if (!listeners.size) {
          stop?.();
          stop = undefined;
        }
      };
    },
    say,
    fail,
    refresh,
    manualRefresh() {
      if (state.tab === "guards") void logs();
      return refresh(state.tab === "accounts" && !!state.data);
    },
    run,
    pickLogins,
    copyLogin(entry: GuardLogin, field: LoginField, write: (value: string) => Promise<unknown>) {
      return readLogin(entry, field, write);
    },
    editLogin(entry: GuardLogin, action: "details" | "addPassword" = "details") {
      return readLogin(entry, action);
    },
    expand(key: string) {
      patch({ expanded: key === state.expanded ? "" : key });
    },
    toggleStandby() {
      patch({ showStandby: !state.showStandby, displayTime: Date.now(), expanded: "" });
    },
    toggleAccount(id: string) {
      patch({ expandedAccount: state.expandedAccount === id ? null : id });
    },
    tab(tab: GuardTab) {
      logGeneration++;
      loginRead?.abort();
      importItems = [];
      patch({
        tab,
        displayTime: Date.now(),
        showStandby: false,
        expanded: "",
        expandedAccount: null,
        message: "",
        error: "",
        copied: null,
        form: null,
      });
      if (tab === "guards") void logs();
    },
    guard(selected: GuardId, channel: GuardView["channel"] = "connections") {
      patch({
        selected,
        displayTime: Date.now(),
        showStandby: state.selected === selected && state.showStandby,
        channel,
        logError: false,
        logs: [],
        logsUpdatedAt: undefined,
        expanded: state.selected === selected ? state.expanded : "",
      });
      void logs();
    },
    form(form: GuardForm | null) {
      loginRead?.abort();
      importItems = [];
      patch({ form, error: "", message: "", copied: null });
    },
    submit(fields: Record<string, string>, backup?: unknown) {
      const form = state.form;
      if (!form) return;
      if (form.kind === "importLogins") {
        if (importItems.length && form.count === importItems.length)
          void run("importLogins", { items: importItems });
        return;
      }
      try {
        void run(
          form.kind === "edit" || form.kind === "adopt" ? "guard" : form.kind,
          guardSubmission(form, fields, text, backup),
        );
      } catch (e) {
        fail(e);
      }
    },
    warm(mode: "cold" | "all" | "one", account?: string, dry = false) {
      void run("warm", { mode, account, dry });
    },
    browser(s: GuardSlot) {
      void run("guard", { action: "browser", id: s.guard, slot: s.id });
    },
    probe() {
      if (state.busy || disconnected) return;
      generation++;
      patch({ statusStale: true });
      void run("guard", { action: "refresh", id: state.selected }).then(() => {
        if (!controller.signal.aborted && state.tab === "guards") void logs();
      });
    },
  };
}
export type GuardController = ReturnType<typeof createGuardView>;
