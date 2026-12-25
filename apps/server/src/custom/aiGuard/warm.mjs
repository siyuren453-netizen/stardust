import * as NodePath from "node:path";
const { join } = NodePath;
import * as NodeFS from "node:fs";
const { existsSync, readFileSync } = NodeFS;
import * as NodeFSP from "node:fs/promises";
import * as NodeChildProcess from "node:child_process";
const { spawn } = NodeChildProcess;
import * as NodeTimersPromises from "node:timers/promises";
const { setTimeout: delay } = NodeTimersPromises;
import { overview, lines } from "./accounts.mjs";
import { atomic, requireValid } from "./vault.mjs";

const model = "codex/gpt-6.3-astra";
export function eligible(a, cold = false) {
  return (
    a.provider === "codex" &&
    a.ready &&
    a.slot?.port === 18900 + a.slot?.id &&
    (a.state === "冷号" || (!cold && a.state === "运行中"))
  );
}
export function schedule(config, date, previous) {
  const day = date.toDateString();
  const time = [date.getHours(), date.getMinutes()]
    .map((x) => String(x).padStart(2, "0"))
    .join(":");
  if (config.daily && time === config.time && previous !== day) return "daily";
  if (config.reset) return "cold";
}
function curl(args, stdin) {
  return new Promise((resolve, reject) => {
    const p = spawn("/usr/bin/curl", ["-q", "-s", "--max-time", "45", ...args], {
      stdio: ["pipe", "pipe", "ignore"],
    });
    let data = "";
    p.stdout.setEncoding("utf8");
    p.stdout.on("data", (x) => {
      data += x;
      if (data.length > 1048576) p.kill();
    });
    p.stdin.on("error", () => {});
    p.once("error", reject);
    p.once("close", (code) => (code ? reject(Error()) : resolve(data)));
    p.stdin.end(stdin);
  });
}
export function verified(entries, account, responseId) {
  return (
    !!responseId &&
    entries.some(
      (e) =>
        e.provider === "codex" &&
        e.providerAccount === account &&
        e.status === 200 &&
        [model, model.slice(6)].includes(e.model) &&
        e.response_id === responseId,
    )
  );
}
async function ignite(path, account) {
  requireValid(!/[\r\n\0]/.test(account));
  const offset = (await NodeFSP.stat(path)).size;
  const body = JSON.stringify({
    model,
    input: "Reply with OK.",
    reasoning: { effort: "low" },
    max_output_tokens: 16,
  });
  // curl 保留账号名中间点的 UTF-8 字节。网关标记是本机协议固定值。
  const raw = String(
    await curl(
      [
        "--noproxy",
        "*",
        "-w",
        "\n%{http_code}",
        "-H",
        "Content-Type: application/json",
        "-H",
        "Authorization: Bearer magpie",
        "-H",
        "X-Magpie-Account: " + account,
        "-H",
        "X-Magpie-Agent: codex-warmup-bot",
        "--data-binary",
        "@-",
        "http://127.0.0.1:3425/v1/responses",
      ],
      body,
    ),
  );
  const status = Number(raw.slice(-3));
  if (status !== 200) {
    const until = Date.parse(raw.match(/rests until ([0-9T:+Z.-]+)/)?.[1] || "");
    return { status, ok: false, ...(Number.isFinite(until) ? { until } : {}) };
  }
  let id;
  try {
    id = JSON.parse(raw.slice(0, -4)).id;
  } catch {}
  if (!id) return { status, ok: false };
  for (let i = 0; i < 8; i++) {
    await delay(300);
    const handle = await NodeFSP.open(path, "r");
    try {
      const buffer = Buffer.alloc(262144);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, offset);
      if (verified(lines(buffer.toString("utf8", 0, bytesRead)), account, id))
        return { status, ok: true };
    } finally {
      await handle.close();
    }
  }
  return { status, ok: false };
}
async function notify(config, a, remaining) {
  const title = "AI 守卫 · 额度提醒",
    body = a.provider + " · 槽位 " + (a.slot?.id || "–") + " 剩余 " + remaining + "%";
  const url = new URL(config.url);
  if (config.kind === "Bark")
    url.pathname =
      url.pathname.replace(/\/$/, "") +
      "/" +
      encodeURIComponent(title) +
      "/" +
      encodeURIComponent(body);
  const args =
    config.kind === "Bark"
      ? []
      : ["-H", "Content-Type: application/json", "--data", JSON.stringify({ title, body })];
  // 通知地址可能含私密路径，不能出现在命令行。
  await curl(
    [
      "--fail",
      "--noproxy",
      "",
      "--proxy",
      "http://127.0.0.1:" + a.port,
      "-o",
      "/dev/null",
      ...args,
      "-K",
      "-",
    ],
    'url = "' + url.href + '"\n',
  );
}
const WARM_SNAPSHOT_REUSE_MS = 30_000;

export function engine(
  dir,
  store,
  v,
  { inspect = overview, send = ignite, alert = notify, sendBark } = {},
) {
  const file = join(store, "history.json");
  const state = existsSync(file)
    ? JSON.parse(readFileSync(file, "utf8"))
    : { history: [], alerts: {} };
  const save = () => atomic(file, state);
  if (!existsSync(file)) save();
  let busy = false,
    ticking = false,
    lastInspectionAt = -Infinity;
  const status = () => inspect(dir, state.history);
  async function warm({ mode, account = "", dry = false }, auto = false, initialSnapshot) {
    requireValid(!busy, "已有预热任务进行中");
    requireValid(["all", "cold", "one", "daily"].includes(mode) && typeof dry === "boolean");
    busy = true;
    try {
      const snapshot = initialSnapshot ?? (await status());
      const results = [];
      const list = snapshot.accounts.filter(
        (a) => a.provider === "codex" && (mode !== "one" || a.id === account),
      );
      requireValid(list.length, "未找到账号");
      let verifiedSnapshot = dry ? snapshot : null;
      let verifiedAt = dry ? Date.now() : 0;
      for (const target of list) {
        if (auto && !(mode === "cold" ? v.config.reset : v.config.daily)) break;
        if (auto && mode === "cold" && !eligible(target, true)) continue;
        const item = { at: Date.now(), account: target.name, mode, dry };
        let result;
        if (!snapshot.gateway || !eligible(target, mode === "cold")) {
          if (auto && mode === "cold") continue;
          result = {
            skip: !snapshot.gateway ? "网关离线" : target.state,
          };
        } else if (dry) {
          result = { plan: true };
        } else {
          if (!verifiedSnapshot || Date.now() - verifiedAt >= WARM_SNAPSHOT_REUSE_MS) {
            verifiedSnapshot = await status();
            verifiedAt = Date.now();
          }
          const a = verifiedSnapshot.accounts.find((x) => x.id === target.id);
          if (
            !verifiedSnapshot.gateway ||
            !a ||
            !eligible(a, mode === "cold") ||
            a.port !== target.port
          ) {
            if (auto && mode === "cold") continue;
            result = {
              skip: !verifiedSnapshot.gateway
                ? "网关离线"
                : a?.port === target.port
                  ? a?.state
                  : "出口变动",
            };
          } else {
            try {
              result = await send(join(dir, "usage.jsonl"), a.name);
            } catch {
              result = { status: 0, ok: false };
              verifiedSnapshot = null;
            }
          }
        }
        const row = { ...item, ...result };
        results.push(row);
        state.history.unshift(row);
        state.history.length = Math.min(state.history.length, 200);
        save();
      }
      return results;
    } finally {
      busy = false;
    }
  }
  async function deliverQuotaAlert(config, a, remaining, activeSendBark) {
    if (alert !== notify) {
      if (!a.ready) {
        state.error = "有账号未绑定在线守卫，已跳过该账号的通知";
        return false;
      }
      await alert(config, a, remaining);
      return true;
    }
    const title = "AI 守卫 · 额度提醒";
    const body = a.provider + " · 槽位 " + (a.slot?.id || "–") + " 剩余 " + remaining + "%";
    if (activeSendBark) {
      const delivery = await activeSendBark({ title, body, url: "glimmer://" });
      if (delivery?.ok) return true;
      if (!config.url) throw Error("Bark push delivery failed");
    }
    if (!config.url) throw Error("Missing notification target");
    if (!a.ready) {
      state.error = "有账号未绑定在线守卫，已跳过该账号的通知";
      return false;
    }
    await notify(config, a, remaining);
    return true;
  }
  async function tick(date = new Date(), options = {}) {
    const c = v.config;
    if (ticking || busy || !(c.daily || c.reset || c.notify)) return;
    ticking = true;
    state.error = "";
    const activeSendBark = options?.sendBark ?? sendBark;
    try {
      const mode = schedule(c, date, state.day);
      if (mode === "daily") {
        state.day = date.toDateString();
        save();
      }
      if (!mode && !c.notify) return;
      if (mode !== "daily" && date.getTime() - lastInspectionAt < 5 * 60 * 1000) return;
      lastInspectionAt = date.getTime();
      const snapshot = await status();
      if (mode) await warm({ mode }, true, snapshot);
      if (c.notify) {
        for (const a of snapshot.accounts) {
          const remaining = 100 - Math.max(a.five?.used ?? 0, a.week?.used ?? 0);
          const level = remaining <= 0 ? 2 : remaining <= c.threshold ? 1 : 0;
          if (level && level !== state.alerts[a.id]) {
            const sent = await deliverQuotaAlert(c, a, remaining, activeSendBark);
            if (!sent) continue;
          }
          if (state.alerts[a.id] !== level) {
            state.alerts[a.id] = level;
            save();
          }
        }
      }
    } catch {
      state.error = "自动任务未完成，请检查守卫、额度和通知地址";
    } finally {
      ticking = false;
    }
  }
  return { status, warm, tick, view: () => ({ busy, history: state.history, error: state.error }) };
}
