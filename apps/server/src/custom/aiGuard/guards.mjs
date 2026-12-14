import * as NodeOS from "node:os";
const { homedir } = NodeOS;
import * as NodeChildProcess from "node:child_process";
const { execFile } = NodeChildProcess;
import * as NodeUtil from "node:util";
const { promisify } = NodeUtil;
import * as NodePath from "node:path";
const { join } = NodePath;
import * as NodeFS from "node:fs";
const { readFileSync, copyFileSync, mkdirSync, chmodSync } = NodeFS;
import * as NodeNet from "node:net";
const { isIP, createConnection } = NodeNet;
import { requireValid, InputError } from "./vault.mjs";

const run = promisify(execFile);
const roots = { claude1: "claude-ip-guard", claude2: "claude-ip-guard-2", codex: "codex-ip-guard" };
const ports = { claude1: 12451, claude2: 12453 };
export function listening(port) {
  return new Promise((resolve) => {
    const s = createConnection({ host: "127.0.0.1", port });
    function end(ok) {
      s.destroy();
      resolve(ok);
    }
    s.setTimeout(1200, () => end(false))
      .once("error", () => end(false))
      .once("connect", () => end(true));
  });
}
function root(id) {
  requireValid(Object.hasOwn(roots, id));
  return join(homedir(), ".orca", roots[id]);
}
async function cli(id, args) {
  const dir = root(id);
  const script = join(dir, "run_cli.py");
  requireValid(
    JSON.parse(readFileSync(join(dir, "desktop-entry.json"), "utf8")).cliScript === script,
    "守卫入口已变更",
  );
  try {
    const r = await run(join(homedir(), ".local/bin/python3"), ["-B", script, ...args], {
      timeout: args[0] === "snapshot" && !args.includes("--refresh") ? 6000 : 90000,
      maxBuffer: 4194304,
      env: {
        HOME: homedir(),
        PATH: homedir() + "/.local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin",
        LANG: "en_US.UTF-8",
      },
    });
    const data = JSON.parse(r.stdout);
    if (!data.ok) throw Error();
    return data;
  } catch {
    throw new InputError("守卫未完成操作，请检查服务与出口状态");
  }
}
function safe(value) {
  return typeof value === "string"
    ? value
        .replace(/\S+:\/\/\S+|\S+@\S+|(?:bearer|token|password|secret|api[_-]?key)\b.*/gi, "•••")
        .slice(0, 180)
    : "";
}
const logResults = new Set([
  "tunnel",
  "connected",
  "allow",
  "block",
  "blocked",
  "direct",
  "success",
  "recovered",
  "started",
  "slot_recovered",
  "slot_degraded",
  "slot_adopted",
  "gateway_started",
]);
function safeReason(value) {
  if (typeof value !== "string" || !value || value === "ok") return "";
  if (value === "local_oauth_callback") return "本机登录回调";
  // Old records can contain raw exception details. Keep only bounded messages without identifiers.
  return /^[\u3400-\u9fff，。；：、（） ]{1,96}$/u.test(
    value.replace(/IP|HTTPS|Surge Verge|443/g, ""),
  )
    ? value.slice(0, 120)
    : "已隐藏详细信息";
}
export function logRecord(record, channel) {
  const raw = record.host || record.target;
  const target =
    typeof raw === "string" &&
    raw.length <= 259 &&
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}(?::\d{1,5})?$/i.test(raw)
      ? raw
      : "";
  const result = record.result || record.action || record.event || record.type;
  const time = record.at ?? record.ts;
  const timestamp =
    typeof time === "number"
      ? time
      : typeof time === "string" && /^\d{4}-\d\d-\d\dT[\d:.+Z-]+$/.test(time)
        ? Date.parse(time)
        : NaN;
  const duration = (ms) => (Number.isSafeInteger(ms) && ms >= 0 ? ms : undefined);
  return {
    at: Number.isFinite(timestamp) ? timestamp : "",
    slot:
      Number.isInteger(record.slotId) && record.slotId >= 1 && record.slotId <= 7
        ? record.slotId
        : undefined,
    target,
    result: result === "dynamic_ip_change" ? "出口已变更" : logResults.has(result) ? result : "",
    reason:
      channel === "checks"
        ? "发送前核验"
        : safeReason(record.reason_zh || record.reason || record.message || record.detail),
    ms: duration(record.durationMs),
    connectMs: duration(record.connectMs),
  };
}
function browserGrants(value) {
  const permissions = ["geolocation", "media_stream_camera", "media_stream_mic"];
  return Array.isArray(value) && value.every((key) => permissions.includes(key))
    ? permissions.filter((key) => value.includes(key))
    : null;
}

export function normalize(id, r) {
  if (id === "codex") {
    const g = r.gateway;
    return {
      id,
      name: "Codex",
      online: !!g.running,
      blocked: g.blockedConnections,
      slots: g.slots.map((s) => ({
        id: s.slotId,
        port: s.listenPort,
        node: safe(s.activeNode || s.pinnedNode),
        ip: s.currentIp,
        country: s.countryCode,
        policy: s.dynamicPolicy,
        changes: s.dynamicChanges24h,
        allowed: s.allowedIp,
        mode: s.guardMode,
        ready: g.running === true && s.ready === true,
        browserGrants: browserGrants(s.browserGrants),
        verified: s.lastVerifiedAt,
        active: s.activeConnections,
        blocked: s.blockedConnections,
        total: s.totalConnections,
        standby: s.standby,
        reason: safeReason(s.reason),
        risk: s.dynamicIntel?.riskScore,
      })),
    };
  }
  const s = r.snapshot;
  return {
    id,
    name: "Claude " + id.slice(-1),
    online: !!s.running,
    blocked: s.blocked,
    slots: [
      {
        id: Number(id.slice(-1)),
        port: s.gateway_port,
        node: safe(s.active_node || s.node),
        ip: s.current_ip,
        country: s.country_code || (/韩国|🇰🇷/.test(s.node) ? "KR · 节点标注" : ""),
        allowed: s.allowed_ip,
        mode: s.guard_mode,
        ready: s.running === true && s.healthy === true && s.ready === true,
        browserGrants: browserGrants(s.browser_grants),
        rechecking: s.probe_degraded === true,
        restartRequired: s.claude_restart_required === true,
        pathMismatch: s.claude_path_mismatch === true,
        verified: s.last_verified_at,
        active: s.connections,
        blocked: s.blocked,
        total: s.total,
        reason: safeReason(s.reason),
      },
    ],
  };
}
async function snapshot(id, refresh = false) {
  if (refresh && id !== "codex") {
    root(id);
    const r = await fetch("http://127.0.0.1:" + ports[id] + "/status?refresh=1", {
      redirect: "error",
      signal: AbortSignal.timeout(20000),
    });
    await r.arrayBuffer();
    requireValid(r.ok, "探测失败");
  }
  return normalize(
    id,
    await cli(id, refresh && id === "codex" ? ["snapshot", "--refresh"] : ["snapshot"]),
  );
}
export async function guards() {
  return Promise.all(
    Object.keys(roots).map(async (id) => {
      try {
        return await snapshot(id);
      } catch {
        return {
          id,
          name: id === "codex" ? "Codex" : "Claude " + id.slice(-1),
          online: false,
          blocked: null,
          slots: [],
        };
      }
    }),
  );
}
export function command({ id, action, slot, channel, ip, node, confirm }) {
  root(id);
  const codex = id === "codex";
  const args = [];
  if (codex && slot != null) {
    requireValid(Number.isInteger(slot) && slot >= 1 && slot <= 7);
    args.push("--slot", String(slot));
  }
  if (action === "logs") {
    requireValid(
      ["connections", "blocked", ...(codex ? ["events"] : ["checks", "incidents"])].includes(
        channel,
      ),
    );
    return ["logs", "--channel", channel, "--limit", "80", ...args];
  }
  requireValid(!codex || args.length > 0);
  if (action === "browser") return ["browser-launch", ...args];
  requireValid(confirm === true && ["adopt", "edit"].includes(action), "请确认变更");
  requireValid(
    typeof ip === "string" &&
      isIP(ip) > 0 &&
      !/^(0\.|127\.|10\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|::|f[cd]|fe80)/i.test(ip),
    "请输入公网 IP",
  );
  if (!codex && action === "edit") return ["save-ip", "--ip", ip];
  requireValid(
    typeof node === "string" && node.length && node.length <= 240 && !/[\r\n\0]/.test(node),
  );
  return [codex ? "adopt-slot" : "adopt-exit", ...args, "--node=" + node, "--ip", ip];
}
export async function guardAction(input) {
  const { id, action, slot } = input;
  if (action === "refresh") return snapshot(id, true);
  if (["edit", "adopt", "browser"].includes(action)) {
    const g = await snapshot(id);
    const s = g.slots.find((x) => x.id === slot);
    requireValid(g.online && s, "该守卫不可用");
    if (action === "browser") requireValid(s.ready, "出口尚未就绪");
    if (action === "adopt") {
      requireValid(
        input.expected === s.ip && input.expectedNode === s.node,
        "出口已变化，请刷新后重试",
      );
      input = { ...input, ip: s.ip, node: s.node };
    }
  }
  const args = command(input);
  if (["edit", "adopt"].includes(action)) {
    const dir = join(
      homedir(),
      ".config-backups",
      new Date().toISOString().slice(0, 10) + "-magpie-ai-guard-plugin",
      id + "-" + Date.now(),
    );
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    for (const file of id === "codex"
      ? ["slots-policy.json", "allowed-ips.json"]
      : ["network-policy.json", "allowed-ip.json"]) {
      copyFileSync(join(root(id), file), join(dir, file));
      chmodSync(join(dir, file), 0o600);
    }
  }
  const r = await cli(id, args);
  if (action === "logs") return r.records.map((record) => logRecord(record, input.channel));
  return { ok: true };
}
