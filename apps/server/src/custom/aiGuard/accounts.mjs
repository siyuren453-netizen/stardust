import * as NodeFS from "node:fs";
const { readFileSync } = NodeFS;
import * as NodePath from "node:path";
const { join } = NodePath;
import { accountRef } from "./vault.mjs";
import { guards, listening } from "./guards.mjs";

function rows(path) {
  let file;
  try {
    file = readFileSync(path, "utf8");
  } catch {
    return [];
  }
  return lines(file);
}
export function lines(file) {
  const result = [];
  for (const line of file.split("\n")) {
    try {
      if (line) result.push(JSON.parse(line));
    } catch {}
  }
  return result;
}
export function usage(data, now = Date.now()) {
  const stats = new Map();
  for (const x of data) {
    const t = Date.parse(x?.t);
    if (!(t > now - 86400000 && t <= now) || !x.providerAccount) continue;
    const key = (x.provider + "/" + x.providerAccount).toLowerCase();
    const s = stats.get(key) || {
      count: 0,
      success: 0,
      errors: 0,
      limited: 0,
      last429: 0,
      lastOK: 0,
    };
    s.count++;
    if (x.status === 200) {
      s.success++;
      s.lastOK = Math.max(t, s.lastOK);
    }
    if (x.status === 529) s.errors++;
    if (x.status === 429) {
      s.limited++;
      s.last429 = Math.max(t, s.last429);
    }
    stats.set(key, s);
  }
  return stats;
}
export function portOf(proxy) {
  const match = /^http:\/\/(?:127\.0\.0\.1|localhost):(\d{1,5})\/?$/.exec(proxy);
  return match ? Number(match[1]) : 0;
}
export function classify(a, now = Date.now()) {
  const { five, week, stats, last, readAt } = a;
  const fiveReset = Date.parse(five?.resetsAt);
  const empty = (w) => w?.used >= 100 && !(Date.parse(w.resetsAt) <= now);
  if (Date.parse(a.until) <= now) return "已到期";
  if (empty(week)) return "周额度用完";
  if (empty(five)) return "5h 限流";
  if (a.provider === "devin") return "运行中";
  if (!a.port) return "未绑守卫";
  if (!a.ready) return "守卫未就绪";
  if (a.provider !== "codex") return "运行中";
  if (!Number.isFinite(five?.used) || !Number.isFinite(week?.used)) return "额度未知";
  const limited = Math.max(stats?.last429 || 0, last?.status === 429 ? last.at : 0);
  if (last?.until > now) return "冷静期";
  if (limited > (stats?.lastOK || 0) && (limited > now - 600000 || !(Date.parse(readAt) > limited)))
    return "429 限流";
  if (last?.at > now - 600000 && !(Date.parse(readAt) > last.at)) {
    if (last.status === 200) return last.ok ? "刚点火" : "待核实";
    return "待刷新";
  }
  if (
    fiveReset <= now ||
    (five.used === 0 && (five.resetSecs == null || five.resetSecs >= 17940))
  ) {
    if (last?.at > now - 600000) return "待刷新";
    return "冷号";
  }
  return "运行中";
}
export async function overview(dir, history) {
  const [services, gateway] = await Promise.all([guards(), listening(3425)]);
  const all = services.flatMap((g) =>
    g.slots.map((s) => ({ ...s, guard: g.id, online: g.online })),
  );
  for (const s of all) s.duplicate = !!s.ip && all.some((x) => x !== s && x.ip === s.ip);
  for (const g of services) g.slots = all.filter((s) => s.guard === g.id);
  const json = (name) => JSON.parse(readFileSync(join(dir, name + ".json"), "utf8"));
  const proxies = new Map();
  for (const p of json("providers").providers || []) {
    for (const [name, value] of Object.entries(p.accountProxies || {}))
      proxies.set((p.id + "/" + name).toLowerCase(), portOf(value));
  }
  const stats = usage(rows(join(dir, "usage.jsonl")));
  const accounts = [];
  for (const [id, { quota: q }] of Object.entries(json("quotas"))) {
    const provider = id.split("/")[0];
    if (!q || !["claude", "codex", "devin"].includes(provider)) continue;
    const name = id.slice(provider.length + 1);
    const key = id.toLowerCase(),
      alias = (provider + "/" + q.user).toLowerCase();
    const port = proxies.get(key) ?? proxies.get(alias);
    const slot = all.find((s) => s.port === port && s.guard.startsWith(provider));
    const ready = !!(slot?.online && slot.ready && !slot.standby && (await listening(port)));
    const window = (name) => {
      const w = q.windows?.find((x) => x.name === name);
      if (w)
        return {
          used: w.used,
          resetsAt: w.resetsAt,
          resetSecs: w.resetSecs,
          stale: !!w.notReadSince,
        };
    };
    const a = {
      id,
      ref: accountRef(id),
      provider,
      name,
      port,
      slot,
      ready,
      plan: q.plan,
      until: q.until,
      readAt: q.readAt,
      tickets: q.resets?.count,
      five: window("5 hours"),
      week: window("7 days"),
      stats: stats.get(key) || stats.get(alias),
      last: history.find((x) => x.account === name && !x.skip && !x.dry),
    };
    accounts.push({ ...a, state: classify(a) });
  }
  return { gateway, guards: services, accounts };
}
