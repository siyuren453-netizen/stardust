import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeChildProcess from "node:child_process";
import * as NodeOS from "node:os";
import * as NodeUtil from "node:util";
const { readFileSync } = NodeFS;
import * as NodePath from "node:path";
const { join } = NodePath;
import { accountRef } from "./vault.mjs";
import { guards, listening } from "./guards.mjs";

const run = NodeUtil.promisify(NodeChildProcess.execFile);
const providers = ["codex", "claude", "devin"];
function signedIn(dir) {
  const logins = JSON.parse(readFileSync(join(dir, "logins.json"), "utf8"));
  return new Set(
    logins.map((login) =>
      `${String(login.agent).replace(/^plugin:/, "")}/${login.user}`.toLowerCase(),
    ),
  );
}
function quotaEntries(dir) {
  const quotas = JSON.parse(readFileSync(join(dir, "quotas.json"), "utf8"));
  const active = signedIn(dir);
  return Object.entries(quotas).filter(
    ([id, entry]) =>
      entry?.quota && providers.includes(id.split("/")[0]) && active.has(id.toLowerCase()),
  );
}
function accountIdentity(id) {
  const slash = id.indexOf("/");
  return { id, ref: accountRef(id), provider: id.slice(0, slash), name: id.slice(slash + 1) };
}
export function guardLoginTargets(dir) {
  return quotaEntries(dir).map(([id]) => accountIdentity(id));
}
function hasCurrentQuota(card, now) {
  if (card?.error || !Array.isArray(card?.windows)) return false;
  const windows = card.windows.filter((w) => w.name === "5 hours" || w.name === "7 days");
  return (
    windows.length > 0 &&
    windows.every(
      (w) =>
        !w.notReadSince &&
        Number.isFinite(w.used) &&
        w.used >= 0 &&
        (!w.resetsAt || Date.parse(w.resetsAt) > now),
    )
  );
}
export async function refreshQuotas(dir, runMagpie = run) {
  const entries = quotaEntries(dir);
  const home = NodeOS.homedir();
  const results = await Promise.all(
    providers.map(async (provider) => {
      const expected = entries.filter(([id]) => id.startsWith(provider + "/")).length;
      if (!expected) return;
      try {
        const { stdout } = await runMagpie(
          join(home, ".local/bin/magpie"),
          ["quota", "refresh", provider, "--json"],
          {
            timeout: 60000,
            env: {
              HOME: home,
              PATH: home + "/.local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin",
              LANG: "en_US.UTF-8",
            },
          },
        );
        const cards = JSON.parse(stdout);
        const now = Date.now();
        if (
          !Array.isArray(cards) ||
          cards.length < expected ||
          cards.some((card) => !hasCurrentQuota(card, now))
        )
          return provider;
      } catch {
        return provider;
      }
    }),
  );
  return results.filter(Boolean);
}

const usageFileCache = new Map();
async function rows(path) {
  try {
    const stat = await NodeFSP.stat(path);
    const cached = usageFileCache.get(path);
    if (cached?.size === stat.size && cached.mtimeMs === stat.mtimeMs) return cached.rows;
    const maxBytes = 2 * 1024 * 1024;
    const start = Math.max(0, stat.size - maxBytes);
    const handle = await NodeFSP.open(path, "r");
    try {
      const buffer = Buffer.alloc(stat.size - start);
      let offset = 0;
      while (offset < buffer.length) {
        const { bytesRead } = await handle.read(
          buffer,
          offset,
          buffer.length - offset,
          start + offset,
        );
        if (bytesRead === 0) break;
        offset += bytesRead;
      }
      const text = buffer.toString("utf8");
      const rows = lines(start === 0 ? text : text.slice(text.indexOf("\n") + 1));
      usageFileCache.set(path, { size: stat.size, mtimeMs: stat.mtimeMs, rows });
      return rows;
    } finally {
      await handle.close();
    }
  } catch {
    return [];
  }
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
  const recentSince = now - 3600000;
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
      recent: { count: 0, errors: 0 },
    };
    s.count++;
    if (x.status === 200) {
      s.success++;
      s.lastOK = Math.max(t, s.lastOK);
    }
    if (x.status === 529) s.errors++;
    if (t > recentSince) {
      s.recent.count++;
      if (x.status === 529) s.recent.errors++;
    }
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
  const [snapshots, gateway] = await Promise.all([guards(), listening(3425)]);
  const services = snapshots.map((g) => ({
    ...g,
    slots: g.slots.map((s) => ({ ...s, guard: g.id, online: g.online })),
  }));
  const all = services.flatMap((g) => g.slots);
  const json = (name) => JSON.parse(readFileSync(join(dir, name + ".json"), "utf8"));
  const proxies = new Map();
  for (const p of json("providers").providers || []) {
    for (const [name, value] of Object.entries(p.accountProxies || {}))
      proxies.set((p.id + "/" + name).toLowerCase(), portOf(value));
  }
  const stats = usage(await rows(join(dir, "usage.jsonl")));
  const accounts = [];
  for (const [id, { quota: q }] of quotaEntries(dir)) {
    const identity = accountIdentity(id);
    const { provider, name } = identity;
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
      ...identity,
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
