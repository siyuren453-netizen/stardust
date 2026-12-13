// @effect-diagnostics globalTimers:off globalDate:off -- This React store runs outside Effect. Local display times and polling follow the screen lifecycle.

export type GuardId = "claude1" | "claude2" | "codex";
export type GuardTab = "accounts" | "guards" | "warm" | "codes";
export const guardTabs = [
  { value: "accounts", label: "账号" },
  { value: "guards", label: "守卫" },
  { value: "warm", label: "预热" },
  { value: "codes", label: "验证码" },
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
  used: number;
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
  stats?: { count: number; success: number; limited: number; errors: number };
}
export interface GuardCode {
  id: string;
  label: string;
  account: string;
  code: string;
  left: number;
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
  codes: GuardCode[];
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
  | "codes"
  | "guard"
  | "warm"
  | "note"
  | "add"
  | "remove"
  | "config"
  | "export"
  | "import";
export type GuardPayload = Record<string, unknown>;
export type GuardForm =
  | { kind: "note" | "add"; account?: GuardAccount }
  | { kind: "remove"; entry: GuardCode }
  | { kind: "config"; settings: GuardSettings }
  | { kind: "edit" | "adopt"; slot: GuardSlot }
  | { kind: "export" | "import" };
export const formTitles = {
  note: "账号备注",
  add: "添加验证码",
  remove: "删除验证码",
  config: "自动预热与提醒",
  edit: "编辑出口",
  adopt: "采纳当前出口",
  export: "加密备份",
  import: "还原备份",
};
export function accountTitle(a: GuardAccount) {
  return a.name.replace(/\s*·\s*team$/iu, "");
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
export function guardSummary(data: GuardOverview) {
  const down = data.guards
    .filter((g) => !g.online || g.slots.some((s) => !s.ready && !s.standby))
    .map((g) => g.name);
  if (!data.gateway) down.unshift("网关");
  return down.length
    ? { ok: false, text: down.join("、") + " 待检查" }
    : { ok: true, text: data.guards.length + " 个守卫在线" };
}
export function guardSlotLabel(s: Pick<GuardSlot, "standby" | "ready">) {
  return s.standby ? "备用" : s.ready ? "正常" : "阻断";
}
export function guardIssue(a: GuardAccount) {
  if (!["运行中", "刚点火"].includes(a.state)) return a.state;
  const s = a.stats;
  if (s?.count && s.errors / s.count >= 0.05)
    return "529 异常 " + Math.round((100 * s.errors) / s.count) + "%";
  return "";
}
export function guardRemaining(w: GuardWindow) {
  return Math.max(0, Math.min(100, Math.round(100 - w.used)));
}
function reset(w: GuardWindow) {
  if (w.stale) return "待刷新";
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
export function accountDetails(a: GuardAccount) {
  const stats = a.stats;
  const rows = [
    ["账号", a.name],
    ["状态", a.state],
    ["套餐", a.plan ?? "–"],
  ];
  if (a.five) rows.push(["5 小时重置", reset(a.five)]);
  if (a.week) rows.push(["7 天重置", reset(a.week)]);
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
      ["529 异常", ((stats.errors * 100) / stats.count).toFixed(1) + "%"],
      ["429 限流", stats.limited + " 次"],
    );
  return rows;
}
export function slotDetails(s: GuardSlot) {
  const p = s.policy;
  const rows = [
    ["节点", s.node],
    ["允许出口", s.allowed || "–"],
    ["类型", s.mode === "dynamic_residential" ? "动态家宽" : "固定出口"],
    ["核验时间", guardDate(s.verified)],
    ["连接", "活跃 " + s.active + " · 累计 " + s.total + " · 阻断 " + s.blocked],
  ];
  if (p)
    rows.push(
      ["国家", p.allowedCountries?.join("、") || "–"],
      ["网络", p.allowedAsns?.join("、") || "–"],
      ["允许类型", p.allowedIpTypes?.join("、") || "–"],
      ["风险 / 上限", (s.risk ?? "–") + " / " + (p.maxRiskScore ?? "–")],
      ["24h 变更", (s.changes ?? 0) + " / " + (p.maxChangesPer24h ?? "–")],
      [
        "限制",
        [p.rejectHosting ? "拒绝机房" : "", p.rejectProxy ? "拒绝代理" : ""]
          .filter(Boolean)
          .join("、") || "–",
      ],
    );
  if (s.reason) rows.push(["说明", s.reason]);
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
  form: GuardForm,
  fields: Record<string, string>,
  backup?: unknown,
): GuardPayload {
  switch (form.kind) {
    case "remove":
      return { id: form.entry.id };
    case "note":
      return { account: form.account?.id, note: fields.note || "" };
    case "add":
      return {
        account: form.account?.id ?? fields.account ?? "",
        label: fields.label ?? "",
        secret: fields.secret,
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
  if (form.kind === "edit")
    return { ip: form.slot.allowed || form.slot.ip || "", node: form.slot.node };
  return {};
}
function guardFeedback(op: GuardAction, value: unknown) {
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
  options?: readonly string[];
  placeholder?: string;
}
export function guardFields(f: GuardForm): GuardField[] {
  switch (f.kind) {
    case "note":
      return [{ key: "note", label: "备注" }];
    case "add":
      return [
        { key: "secret", label: "密钥或 otpauth 链接", type: "secret" },
        { key: "label", label: "备注" },
        { key: "algorithm", label: "算法", options: ["SHA1", "SHA256", "SHA512"] },
        { key: "digits", label: "位数", options: ["6", "8"] },
        { key: "period", label: "周期（秒）", placeholder: "30" },
      ];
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
export function formDescription(f: GuardForm) {
  if (f.kind === "adopt")
    return [f.slot.node, f.slot.ip, "确认后更新此槽位的出口策略。"].join(" · ");
  if (f.kind === "remove") return "删除 " + f.entry.label + " 的验证码？请确认已保留密钥备份。";
  if (f.kind === "import") return "还原将替换当前密钥、备注和设置。";
  if (f.kind === "add" || f.kind === "note") return f.account?.name ?? "独立验证码";
  return "";
}
export interface GuardView {
  data: GuardOverview | null;
  tab: GuardTab;
  expanded: string;
  selected: GuardId;
  channel: keyof typeof guardLogKinds;
  logs: GuardLog[];
  busy: boolean;
  error: string;
  message: string;
  form: GuardForm | null;
}
export type GuardRequest = (
  op: GuardAction,
  body: GuardPayload,
  signal: AbortSignal,
) => Promise<unknown>;
const statusIntervalSeconds = 30;
export function createGuardView(request: GuardRequest) {
  let state: GuardView = {
    data: null,
    tab: "accounts",
    expanded: "",
    selected: "claude1",
    channel: "connections",
    logs: [],
    busy: false,
    error: "",
    message: "",
    form: null,
  };
  const listeners = new Set<() => void>();
  function patch(change: Partial<GuardView>) {
    state = { ...state, ...change };
    listeners.forEach((fn) => fn());
  }
  let controller = new AbortController();
  let generation = 0;
  let lastStatusAt: number | null = null;
  let toast: ReturnType<typeof setTimeout> | undefined;
  const say = (message: string) => {
    clearTimeout(toast);
    patch({ message });
    toast = setTimeout(() => patch({ message: "" }), 6000);
  };
  const fail = (e: unknown) => patch({ error: e instanceof Error ? e.message : "请检查电脑连接" });
  async function refresh() {
    const id = ++generation;
    lastStatusAt = null;
    try {
      const data = (await request("status", {}, controller.signal)) as GuardOverview;
      if (id === generation && !controller.signal.aborted) {
        lastStatusAt = Date.now();
        patch({ data, error: "" });
      }
    } catch (e) {
      if (id === generation && !controller.signal.aborted) fail(e);
    }
  }
  async function logs() {
    const { selected, channel } = state;
    const signal = controller.signal;
    try {
      const rows = (await request(
        "guard",
        { id: selected, action: "logs", channel },
        signal,
      )) as GuardLog[];
      if (!signal.aborted && state.selected === selected && state.channel === channel)
        patch({ logs: rows });
    } catch (e) {
      if (!signal.aborted) fail(e);
    }
  }
  let reading = false;
  async function codes() {
    if (!state.data?.codes.length || reading || state.busy || state.form) return;
    const id = generation,
      signal = controller.signal;
    reading = true;
    try {
      const list = (await request("codes", {}, signal)) as GuardCode[];
      if (id === generation && !signal.aborted && state.data)
        patch({ data: { ...state.data, codes: list } });
    } catch (e) {
      if (id === generation && !signal.aborted && state.data) {
        patch({ data: { ...state.data, codes: [] } });
        fail(e);
      }
    } finally {
      reading = false;
    }
  }
  async function run(op: GuardAction, body: GuardPayload) {
    if (state.busy) return;
    const signal = controller.signal;
    patch({ busy: true, error: "", message: "" });
    try {
      const result = await request(op, body, signal);
      if (signal.aborted) return;
      patch({ form: null });
      say(guardFeedback(op, result));
      await refresh();
    } catch (e) {
      if (!signal.aborted) fail(e);
    } finally {
      if (!signal.aborted) patch({ busy: false });
    }
  }
  return {
    snapshot: () => state,
    subscribe: (fn: () => void) => {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    start() {
      controller = new AbortController();
      const elapsed = lastStatusAt === null ? null : Math.floor((Date.now() - lastStatusAt) / 1000);
      let ticks = 0;
      if (
        elapsed === null ||
        elapsed < 0 ||
        elapsed >= statusIntervalSeconds ||
        state.error ||
        state.data?.busy
      ) {
        void refresh();
      } else {
        ticks = elapsed;
        if (state.tab === "accounts" || state.tab === "codes") void codes();
      }
      if (state.tab === "guards") void logs();
      const timer = setInterval(() => {
        ticks++;
        if (state.busy || state.form) return;
        if (ticks % statusIntervalSeconds === 0) void refresh();
        else if (state.tab === "accounts" || state.tab === "codes") void codes();
        if (ticks % 5 === 0 && state.tab === "guards") void logs();
      }, 1000);
      return () => {
        controller.abort();
        clearInterval(timer);
        clearTimeout(toast);
        generation++;
        if (state.busy) lastStatusAt = null;
        // Retained mobile tabs keep the list and its layout, never a reusable code or pending form.
        const { data } = state;
        if (data?.codes.length || state.form || state.busy || state.message) {
          patch({
            data: data?.codes.length
              ? { ...data, codes: data.codes.map((entry) => ({ ...entry, code: "", left: 0 })) }
              : data,
            busy: false,
            form: null,
            message: "",
          });
        }
      };
    },
    say,
    fail,
    refresh,
    run,
    expand(key: string) {
      patch({ expanded: key === state.expanded ? "" : key });
    },
    tab(tab: GuardTab) {
      patch({ tab, expanded: "", message: "", error: "" });
      if (tab === "guards") void logs();
    },
    guard(selected: GuardId, channel: GuardView["channel"] = "connections") {
      patch({ selected, channel, logs: [], expanded: "" });
      void logs();
    },
    form(form: GuardForm | null) {
      patch({ form, error: "", message: "" });
    },
    submit(fields: Record<string, string>, backup?: unknown) {
      const form = state.form;
      if (!form) return;
      try {
        void run(
          form.kind === "edit" || form.kind === "adopt" ? "guard" : form.kind,
          guardSubmission(form, fields, backup),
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
      void run("guard", { action: "refresh", id: state.selected });
    },
  };
}
export type GuardController = ReturnType<typeof createGuardView>;
