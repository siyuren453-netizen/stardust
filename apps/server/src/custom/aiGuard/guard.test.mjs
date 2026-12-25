import { test, vi } from "vite-plus/test";
import * as NodeAssert from "node:assert/strict";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
const { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } = NodeFS;
import * as NodeOS from "node:os";
const { tmpdir } = NodeOS;
import * as NodePath from "node:path";
const { join } = NodePath;
import { accountRef, InputError, parseOTP, totp, vault } from "./vault.mjs";
import { usage, portOf, classify, overview } from "./accounts.mjs";
import * as guardApi from "./guards.mjs";
import { engine, verified, schedule, eligible } from "./warm.mjs";
import { createGuard } from "./service.mjs";
vi.mock("node:fs", { spy: true });
const { command, normalize } = guardApi;
function temp(t) {
  const d = mkdtempSync(join(tmpdir(), "guard-"));
  t.onTestFinished(() => rmSync(d, { recursive: true, force: true }));
  return d;
}
function writeQuotas(dir, quotas, signedIn = Object.keys(quotas)) {
  writeFileSync(join(dir, "quotas.json"), JSON.stringify(quotas));
  writeFileSync(
    join(dir, "logins.json"),
    JSON.stringify(
      signedIn.map((id) => {
        const [provider, ...user] = id.split("/");
        return {
          agent: ["codex", "claude"].includes(provider) ? provider : "plugin:" + provider,
          user: user.join("/"),
        };
      }),
    ),
  );
}
function base32(text) {
  const bits = [...Buffer.from(text)].map((x) => x.toString(2).padStart(8, "0")).join("");
  return bits
    .match(/.{1,5}/g)
    .map((x) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"[parseInt(x.padEnd(5, "0"), 2)])
    .join("");
}
test("RFC 6238 Appendix B", () => {
  const times = [59, 1111111109, 1111111111, 1234567890, 2000000000, 20000000000];
  for (const [i, algorithm] of ["SHA1", "SHA256", "SHA512"].entries()) {
    const expected = [
      ["94287082", "07081804", "14050471", "89005924", "69279037", "65353130"],
      ["46119246", "68084774", "67062674", "91819424", "90698825", "77737706"],
      ["90693936", "25091201", "99943326", "93441116", "38618901", "47863826"],
    ][i];
    const secret = base32("1234567890".repeat(7).slice(0, [20, 32, 64][i]));
    NodeAssert.deepEqual(
      times.map((t) => totp(parseOTP({ secret, digits: 8, algorithm }), t).code),
      expected,
    );
  }
});
const sample = base32("example only");
test("动态码链接与异常参数", () => {
  const e = parseOTP({
    secret: "otpauth://totp/A%20B?secret=" + sample + "&period=45&algorithm=SHA256&digits=8",
  });
  NodeAssert.equal(e.label, "A B");
  NodeAssert.equal(e.algorithm, "SHA256");
  NodeAssert.equal(totp(e, 46).left, 44);
  NodeAssert.equal(totp(e).code.length, 8);
  for (const secret of [
    "!",
    "otpauth://hotp/x?secret=" + sample,
    "otpauth://totp/x?secret=" + sample + "&period=0",
  ])
    NodeAssert.throws(() => parseOTP({ secret }));
});
test("加密落盘、口令还原、错误口令和篡改", async (t) => {
  const d = temp(t),
    a = vault(d),
    b = vault(temp(t));
  a.add({ secret: sample, account: "test", label: "private@example.org" });
  a.note("test", "note");
  a.configure({ daily: true, url: "https://example.org/private" });
  const pass = "sample password",
    blob = await a.backup(pass);
  NodeAssert.equal(statSync(d).mode & 511, 448);
  for (const name of ["master.key", "config.json"])
    NodeAssert.equal(statSync(join(d, name)).mode & 511, 384);
  NodeAssert.ok(!readFileSync(join(d, "config.json"), "utf8").includes(sample));
  NodeAssert.ok(!JSON.stringify([a.view(), blob]).includes(sample));
  NodeAssert.ok(!JSON.stringify(a.view()).includes("private"));
  await NodeAssert.rejects(b.restore(pass + "x", blob));
  await NodeAssert.rejects(b.restore(pass, { ...blob, tag: "AA==" }));
  await b.restore(pass, blob);
  NodeAssert.deepEqual(b.config, a.config);
  NodeAssert.equal(b.view().notes.test, "note");
  NodeAssert.equal(b.codes().length, 1);
  NodeAssert.equal(vault(d).codes().length, 1);
});
test("vault refreshes before reads and preserves external edits before writes", (t) => {
  const dir = temp(t);
  const path = join(dir, "config.json");
  const first = vault(dir);
  NodeFS.utimesSync(path, 1, 1);
  const second = vault(dir);
  first.configure({ daily: true });
  NodeFS.utimesSync(path, 1, 1);
  NodeAssert.equal(second.config.daily, true);
  const { id } = first.saveLogin({ login: "fixture@example.org" });
  second.note("test", "shared");
  NodeAssert.equal(first.view().notes.test, "shared");
  NodeAssert.equal(vault(dir).codes()[0].id, id);
  first.remove(id);
  NodeAssert.throws(() => second.loginDetail({ id, field: "details" }), InputError);
});
test("vault reads an in-place edit once and reuses its own writes", (t) => {
  const dir = temp(t);
  const path = join(dir, "config.json");
  const store = vault(dir);
  const original = readFileSync(path);
  store.note("test", "local");
  readFileSync.mockClear();
  NodeAssert.equal(store.view().notes.test, "local");
  NodeAssert.equal(readFileSync.mock.calls.length, 0);
  writeFileSync(path, original);
  NodeFS.utimesSync(path, 1, 1);
  NodeAssert.deepEqual(store.view().notes, {});
  NodeAssert.deepEqual(store.codes(), []);
  NodeAssert.equal(store.config.daily, false);
  NodeAssert.equal(readFileSync.mock.calls.length, 1);
});
test("vault never serves stale data after corruption or removal", (t) => {
  const dir = temp(t);
  const path = join(dir, "config.json");
  const store = vault(dir);
  store.note("test", "saved");
  writeFileSync(path, "{");
  NodeFS.utimesSync(path, 1, 1);
  NodeAssert.throws(() => store.view(), SyntaxError);
  NodeAssert.throws(() => store.note("other", "new"), SyntaxError);
  rmSync(path);
  NodeAssert.deepEqual(store.view().notes, {});
});
test("原验证码可在同一条记录补全登录信息，列表与备份不含明文", async (t) => {
  const dir = temp(t);
  const store = vault(dir);
  const account = "codex/fixture@example.org";
  const login = "fixture.user@example.org";
  const password = `  ${NodeCrypto.randomUUID()}  `;
  const { id } = store.add({ account, secret: sample, period: 45, digits: 8, algorithm: "SHA256" });
  store.saveLogin({ id, login, password, label: "工作", secret: "", period: 30, digits: 6 });
  store.saveLogin({ id, login, password: "", label: "工作账号" });
  const reopened = vault(dir);
  const [record] = reopened.codes();
  NodeAssert.equal(reopened.codes().length, 1);
  NodeAssert.equal(record.account, accountRef(account));
  NodeAssert.equal(record.id, id);
  NodeAssert.equal(record.hasOtp, true);
  NodeAssert.equal(record.hasPassword, true);
  NodeAssert.equal(record.period, 45);
  NodeAssert.equal(record.digits, 8);
  NodeAssert.equal(record.algorithm, "SHA256");
  NodeAssert.ok(record.loginHint);
  NodeAssert.deepEqual(reopened.loginDetail({ id, field: "details" }), {
    login,
    label: "工作账号",
  });
  NodeAssert.equal(reopened.loginDetail({ id, field: "password" }).value, password);
  NodeAssert.equal(reopened.loginDetail({ id, field: "otp" }).value.length, 8);
  NodeAssert.equal(reopened.loginDetail({ id, field: "login" }).value, login);
  NodeAssert.throws(() => reopened.loginDetail({ id, field: "secret" }));
  NodeAssert.throws(() => reopened.loginDetail({ id: "*", field: "password" }));
  NodeAssert.throws(() => reopened.saveLogin({ id, secret: "!" }));
  NodeAssert.throws(() => reopened.saveLogin({ account, login }));
  NodeAssert.throws(() => reopened.saveLogin({ id: "unknown", login, password }));
  const passphrase = "test-backup-only";
  const backup = await reopened.backup(passphrase);
  for (const output of [
    reopened.view(),
    reopened.codes(),
    backup,
    readFileSync(join(dir, "config.json"), "utf8"),
  ]) {
    for (const privateValue of [login, password, sample, account])
      NodeAssert.ok(!JSON.stringify(output).includes(privateValue));
  }
  NodeAssert.ok(!("code" in record || "secret" in record || "password" in record));
  const restored = vault(temp(t));
  await restored.restore(passphrase, backup);
  const saved = restored.codes()[0];
  NodeAssert.equal(restored.loginDetail({ id: saved.id, field: "password" }).value, password);
  NodeAssert.equal(restored.loginDetail({ id: saved.id, field: "otp" }).value.length, 8);
});
test("同名的不同平台和同前缀的账号可分别识别，不公开登录名", (t) => {
  const store = vault(temp(t));
  const login = "example-alpha@example.org";
  const other = "example-beta@example.org";
  for (const provider of ["codex", "claude"]) {
    store.saveLogin({ account: `${provider}/${login}`, login, label: login });
  }
  store.saveLogin({ login: other });
  const [first, second, third] = store.codes();
  NodeAssert.notEqual(first.account, second.account);
  NodeAssert.equal(first.label, first.loginHint);
  NodeAssert.notEqual(first.loginHint, third.loginHint);
  NodeAssert.ok(!JSON.stringify(store.codes()).includes(login));
  NodeAssert.ok(!JSON.stringify(store.codes()).includes(other));
});
test("支持无动态码的独立登录信息，允许同名登录，拒绝空白和无效编辑", async (t) => {
  const store = vault(temp(t));
  const login = "fixture-user";
  const { id } = store.saveLogin({ login, label: "笔记", password: sample });
  store.saveLogin({ login, label: "图库" });
  NodeAssert.equal(store.codes().length, 2);
  NodeAssert.equal(store.codes()[0].hasOtp, false);
  NodeAssert.ok(!JSON.stringify(store.view()).includes(login));
  NodeAssert.throws(() => store.loginDetail({ id, field: "otp" }));
  NodeAssert.throws(() => store.saveLogin({ label: "仅备注" }));
  NodeAssert.throws(() => store.saveLogin({ login, password: {} }));
  const backup = await store.backup("test-backup-only");
  const restored = vault(temp(t));
  await restored.restore("test-backup-only", backup);
  const [first, second] = restored.codes();
  NodeAssert.equal(restored.loginDetail({ id: first.id, field: "password" }).value, sample);
  NodeAssert.throws(() => restored.loginDetail({ id: second.id, field: "password" }));
  restored.saveLogin({ id: first.id, secret: sample, login, label: "笔记" });
  NodeAssert.equal(restored.codes()[0].hasOtp, true);
  NodeAssert.equal(restored.codes()[0].hasPassword, true);
});
test("导入只补全当前守卫的匹配账号，保留已有登录信息，重复导入不重复写入", async (t) => {
  const dir = temp(t);
  const login = "synthetic@example.org";
  const codex = "codex/" + login + " · Team";
  const claude = "claude/" + login;
  const devin = "devin/other";
  const other = "codex/changed";
  const selected = [codex, claude, devin, other];
  writeQuotas(dir, Object.fromEntries(selected.map((id) => [id, { quota: {} }])));
  const service = createGuard(dir);
  const { id } = await service.run("saveLogin", {
    account: codex,
    login,
    label: "保留备注",
    secret: sample,
    digits: 8,
    period: 45,
  });
  const password = " " + NodeCrypto.randomUUID() + " ";
  await service.run("saveLogin", { account: devin, login: "other", password });
  await service.run("saveLogin", { account: other, login: "custom" });
  const items = [
    { account: codex, login, site: "auth.openai.com", password, secret: "invalid!" },
    { account: claude, login, site: "claude.ai", password, secret: sample },
    {
      account: devin,
      login: "other",
      site: "app.devin.ai",
      password: "replacement",
      secret: sample,
    },
    { account: other, login: "changed", site: "chatgpt.com", password },
  ];
  const result = await service.run("importLogins", { items });
  NodeAssert.deepEqual(result, { updated: 3, skipped: 1 });
  const path = join(dir, "magpie-ai-guard", "config.json");
  const encrypted = readFileSync(path, "utf8");
  NodeAssert.deepEqual(await service.run("importLogins", { items }), { updated: 0, skipped: 4 });
  NodeAssert.equal(readFileSync(path, "utf8"), encrypted);
  const reopened = createGuard(dir);
  const records = await reopened.run("codes", {});
  NodeAssert.equal(records.length, 4);
  const preserved = records.find((r) => r.id === id);
  NodeAssert.equal(preserved.label, "保留备注");
  NodeAssert.equal(preserved.period, 45);
  NodeAssert.equal(preserved.digits, 8);
  for (const account of [codex, claude, devin]) {
    const record = records.find((r) => r.account === accountRef(account));
    NodeAssert.ok(record.hasPassword && record.hasOtp);
    NodeAssert.equal(
      (await reopened.run("loginDetail", { id: record.id, field: "password" })).value,
      password,
    );
  }
  for (const value of [password, login, sample]) {
    NodeAssert.ok(!JSON.stringify([result, records, encrypted]).includes(value));
  }
});
test("导入跳过错站、失效绑定和无效密钥，不替换已有库", async (t) => {
  const dir = temp(t);
  writeQuotas(dir, { "codex/sample": { quota: {} } });
  const service = createGuard(dir);
  const item = {
    account: "codex/sample",
    site: "chatgpt.com",
    login: "sample",
    password: NodeCrypto.randomUUID(),
  };
  const items = [
    { ...item, site: "claude.ai" },
    { ...item, account: "codex/removed" },
    { ...item, login: "different" },
    { ...item, secret: "invalid!" },
  ];
  for (const row of items)
    NodeAssert.deepEqual(await service.run("importLogins", { items: [row] }), {
      updated: 0,
      skipped: 1,
    });
  await NodeAssert.rejects(service.run("importLogins", { items: [item, item] }));
  await NodeAssert.rejects(service.run("importLogins", { items: [item, null] }));
  NodeAssert.deepEqual(await service.run("codes", {}), []);
});
test("24 小时内独立统计 200、529 和 429，最近一小时单独计数", () => {
  const now = 1_735_689_600_000,
    events = [200, 529, 529, 429, 500].map((status, i) => ({
      status,
      provider: "codex",
      providerAccount: "A",
      t: new Date(now - [0, 3599999, 3600000, 1, 86400000][i]).toISOString(),
    }));
  const s = usage(events, now).get("codex/a");
  NodeAssert.deepEqual([s.count, s.success, s.errors, s.limited], [4, 1, 2, 1]);
  NodeAssert.deepEqual(s.recent, { count: 3, errors: 1 });
});
test("主动刷新只查询已有平台，共用一次读取，部分失败仍带回更新后的额度", async (t) => {
  const dir = temp(t);
  const guards = vi.spyOn(guardApi, "guards").mockResolvedValue([]);
  const listening = vi.spyOn(guardApi, "listening").mockResolvedValue(true);
  t.onTestFinished(() => {
    guards.mockRestore();
    listening.mockRestore();
  });
  NodeFS.writeFileSync(join(dir, "providers.json"), '{"providers":[]}');
  const quota = (used) => ({
    readAt: "2026-01-01T00:00:00Z",
    windows: [{ name: "7 days", used }],
  });
  const save = (used) =>
    writeQuotas(dir, {
      "codex/a": { quota: quota(used) },
      "codex/b": { quota: quota(used) },
      "claude/a": { quota: quota(43) },
      "devin/a": { quota: quota(33) },
      "other/not-allowed": { quota: quota(15) },
    });
  save(41);
  const runMagpie = vi.fn(async (_file, args) => {
    if (args[2] === "claude") throw new Error("private command output");
    if (args[2] === "devin") return { stdout: '[{"error":"private upstream error"}]' };
    save(52);
    return { stdout: JSON.stringify([quota(52), quota(52)]) };
  });
  const service = createGuard(dir, { runMagpie });
  NodeAssert.equal((await service.run("status", {})).accounts[0].week.used, 41);
  NodeAssert.equal(runMagpie.mock.calls.length, 0);
  const refresh = () => service.run("refreshQuotas", { provider: "other", action: "reset" });
  const [first, second] = await Promise.all([refresh(), refresh()]);
  NodeAssert.deepEqual(first, second);
  NodeAssert.equal(first.accounts[0].week.used, 52);
  NodeAssert.equal(first.accounts[2].week.used, 43);
  NodeAssert.deepEqual(first.quotaFailures.sort(), ["claude", "devin"]);
  NodeAssert.ok(!JSON.stringify(first).includes("private"));
  NodeAssert.deepEqual(
    runMagpie.mock.calls.map(([, args]) => args.join(" ")).sort(),
    ["claude", "codex", "devin"].map((p) => `quota refresh ${p} --json`),
  );
  runMagpie.mockImplementation(async () => ({ stdout: "[]" }));
  NodeAssert.deepEqual((await refresh()).quotaFailures.sort(), ["claude", "codex", "devin"]);
  runMagpie.mockImplementation(async () => ({
    stdout: JSON.stringify([
      { windows: [{ name: "5 hours", used: 0, notReadSince: "2026-01-01T00:00:00Z" }] },
    ]),
  }));
  NodeAssert.deepEqual((await refresh()).quotaFailures.sort(), ["claude", "codex", "devin"]);
});
test("Codex 和 Claude 使用相同出口地址时，各自保留真实状态，不给旧客户端发送重复标记", async (t) => {
  const dir = temp(t);
  const services = [
    { id: "claude1", online: true, slots: [{ id: 1, port: 12451, ip: "192.0.2.1", ready: true }] },
    { id: "codex", online: true, slots: [{ id: 1, port: 18901, ip: "192.0.2.1", ready: false }] },
  ];
  const guards = vi.spyOn(guardApi, "guards").mockResolvedValue(services);
  const listening = vi.spyOn(guardApi, "listening").mockResolvedValue(true);
  t.onTestFinished(() => {
    guards.mockRestore();
    listening.mockRestore();
  });
  const providers = services.map((g) => ({
    id: g.id === "claude1" ? "claude" : g.id,
    accountProxies: { sample: "http://127.0.0.1:" + g.slots[0].port },
  }));
  NodeFS.writeFileSync(join(dir, "providers.json"), JSON.stringify({ providers }));
  writeQuotas(dir, { "claude/sample": { quota: {} }, "codex/sample": { quota: {} } });
  const result = await overview(dir, []);
  NodeAssert.deepEqual(
    result.accounts.map((a) => a.state),
    ["运行中", "守卫未就绪"],
  );
  for (const slot of [
    ...result.guards.flatMap((g) => g.slots),
    ...result.accounts.map((a) => a.slot),
  ]) {
    NodeAssert.ok(!("duplicate" in slot));
  }
});
test("额度缓存里留着的已删账号不再出现在守卫列表", async (t) => {
  const dir = temp(t);
  const guards = vi.spyOn(guardApi, "guards").mockResolvedValue([]);
  const listening = vi.spyOn(guardApi, "listening").mockResolvedValue(true);
  t.onTestFinished(() => {
    guards.mockRestore();
    listening.mockRestore();
  });
  NodeFS.writeFileSync(join(dir, "providers.json"), '{"providers":[]}');
  writeQuotas(
    dir,
    { "codex/kept@example.org · Team": { quota: {} }, "codex/removed@example.org": { quota: {} } },
    ["codex/kept@example.org · team"],
  );
  const result = await overview(dir, []);
  NodeAssert.deepEqual(
    result.accounts.map((a) => a.name),
    ["kept@example.org · Team"],
  );
});
test("守卫命令仅允许指定槽位与日志", () => {
  const input = {
    id: "codex",
    slot: 3,
    action: "browser",
    channel: "",
    ip: "",
    node: "",
    confirm: false,
  };
  NodeAssert.deepEqual(command(input), ["browser-launch", "--slot", "3"]);
  NodeAssert.deepEqual(command({ ...input, slot: 12 }), ["browser-launch", "--slot", "12"]);
  for (const b of [
    { slot: 0 },
    { slot: 1.5 },
    { slot: "3" },
    { id: "../" },
    { action: "save-ip" },
    { action: "logs", channel: "stderr" },
  ])
    NodeAssert.throws(() => command({ ...input, ...b }));
  NodeAssert.equal(
    normalize("claude2", { snapshot: { gateway_port: 12453, healthy: true, ready: true } }).slots[0]
      .port,
    12453,
  );
  NodeAssert.equal(portOf("http://127.0.0.1:18901"), 18901);
  NodeAssert.equal(portOf("http://example.org:18901"), 0);
});
test("定时去重、冷号、限流、离线、核实请求", () => {
  const at = new Date(2025, 1, 1, 6),
    c = { daily: true, time: "06:00", reset: true };
  NodeAssert.equal(schedule(c, at, ""), "daily");
  NodeAssert.equal(schedule(c, at, at.toDateString()), "cold");
  const a = {
    provider: "codex",
    port: 18901,
    slot: { id: 1, port: 18901 },
    ready: true,
    week: { used: 1 },
    five: { used: 0, resetSecs: 18000 },
  };
  NodeAssert.equal(classify(a), "冷号");
  NodeAssert.equal(classify({ ...a, week: { used: 100 } }), "周额度用完");
  NodeAssert.equal(
    classify({ ...a, last: { status: 429, at: at.getTime() } }, at.getTime()),
    "429 限流",
  );
  NodeAssert.ok(!eligible({ ...a, state: "运行中" }, true));
  NodeAssert.ok(!eligible({ ...a, state: "冷号", ready: false }));
  NodeAssert.ok(eligible({ ...a, state: "冷号" }, true));
  const e = {
    provider: "codex",
    providerAccount: "x",
    model: "gpt-6.3-astra",
    status: 200,
    response_id: "r",
  };
  NodeAssert.ok(verified([e], "x", "r"));
  NodeAssert.ok(!verified([e], "y", "r"));
  NodeAssert.ok(!verified([e], "x", "z"));
  NodeAssert.ok(!verified([{ ...e, status: 429 }], "x", "r"));
});
test("旧额度快照不能解除限流，已核实的新窗口可以点火", () => {
  const now = 1_735_689_600_000,
    at = now - 3600000;
  const a = {
    provider: "codex",
    port: 18901,
    ready: true,
    week: { used: 1 },
    five: { used: 0, resetSecs: 18000 },
    last: { status: 429, at },
    readAt: new Date(at - 1).toISOString(),
  };
  NodeAssert.equal(classify(a, now), "429 限流");
  a.readAt = new Date(now).toISOString();
  NodeAssert.equal(classify(a, now), "冷号");
  NodeAssert.equal(classify({ ...a, last: { ...a.last, until: now + 60000 } }, now), "冷静期");
  NodeAssert.equal(classify({ ...a, last: { status: 200, ok: false, at: now } }, now), "待核实");
});
const fixtureAccount = {
  ref: "fixture",
  plan: "team",
  until: null,
  readAt: null,
  tickets: 0,
  five: undefined,
  week: { used: 93, resetsAt: null, resetSecs: null, stale: false },
  stats: undefined,
  last: undefined,
};
test("定时任务重启后不重复，自动巡检跳过热号、离线与限流，提醒仅跨阈值触发", async (t) => {
  const dir = temp(t);
  const v = vault(dir);
  v.configure({ daily: true, time: "06:00", notify: true, url: "https://example.org/hook" });
  const calls = [],
    alerts = [];
  const base = {
    ...fixtureAccount,
    provider: "codex",
    ready: true,
    port: 18901,
    slot: { port: 18901, id: 1 },
  };
  const accounts = ["冷号", "运行中", "429 限流", "守卫未就绪"].map((state, i) => ({
    ...base,
    id: "codex/" + i,
    name: String(i),
    ready: i !== 3,
    state,
  }));
  const adapters = {
    inspect: async () => ({ gateway: true, guards: [], accounts }),
    send: async (_, account) => {
      calls.push(account);
      return { ok: true, status: 200 };
    },
    alert: async (_, a) => {
      alerts.push(a.name);
    },
  };
  const start = () => engine(dir, dir, v, adapters);
  const at = new Date(2025, 5, 1, 6, 0);
  const first = start();
  await first.warm({ mode: "all", dry: true });
  NodeAssert.equal(calls.length, 0);
  await first.tick(at);
  await start().tick(at);
  NodeAssert.deepEqual(calls, ["0", "1"]);
  NodeAssert.deepEqual(alerts, ["0", "1", "2"]);
  v.configure({ reset: true });
  const next = start();
  await next.tick(at);
  NodeAssert.deepEqual(calls, ["0", "1", "0"]);
  accounts[0].ready = false;
  await next.tick(at);
  NodeAssert.equal(calls.length, 3);
  NodeAssert.equal(start().view().history[0].mode, "cold");
});
test("优先阻止检查后更换的代理槽位", async (t) => {
  const dir = temp(t);
  let count = 0;
  const inspect = async () => {
    const id = ++count;
    return {
      gateway: true,
      guards: [],
      accounts: [
        {
          ...fixtureAccount,
          id: "codex/x",
          provider: "codex",
          ready: true,
          name: "x",
          state: "冷号",
          port: 18900 + id,
          slot: { id, port: 18900 + id },
        },
      ],
    };
  };
  const runner = engine(dir, dir, vault(dir), {
    inspect,
    send: async () => {
      throw Error();
    },
  });
  const [row] = await runner.warm({ mode: "one", account: "codex/x" });
  NodeAssert.ok("skip" in row && row.skip === "出口变动");
});

test("offline snapshots and unrecognized permissions cannot report verified status", () => {
  for (const g of [
    normalize("claude1", {
      snapshot: { running: false, ready: true, healthy: true, browser_grants: ["private.example"] },
    }),
    normalize("codex", {
      gateway: { running: false, slots: [{ ready: true, browserGrants: ["private.example"] }] },
    }),
  ]) {
    NodeAssert.equal(g.slots[0].ready, false);
    NodeAssert.equal(g.slots[0].browserGrants, null);
    NodeAssert.ok(!JSON.stringify(g).includes("private.example"));
  }
});

test("历史日志只给界面传域名、结果和耗时，隐藏旧错误里的身份信息", () => {
  const row = guardApi.logRecord(
    {
      at: "2026-01-01T00:00:00.123456+00:00",
      slotId: 2,
      target: "long.service.example:443",
      reason: "读取失败 /Users/private/device 192.0.2.3",
      currentIp: "192.0.2.3",
      sessionId: "private-session",
      result: "block",
      connectMs: 0,
      durationMs: 140,
    },
    "blocked",
  );
  NodeAssert.equal(row.target, "long.service.example:443");
  NodeAssert.equal(row.slot, 2);
  NodeAssert.equal(guardApi.logRecord({ slotId: 12 }, "events").slot, 12);
  NodeAssert.equal(guardApi.logRecord({ slotId: 0 }, "events").slot, undefined);
  NodeAssert.equal(row.at, 1767225600123);
  NodeAssert.equal(row.result, "block");
  NodeAssert.equal(row.connectMs, 0);
  NodeAssert.equal(row.ms, 140);
  NodeAssert.doesNotMatch(JSON.stringify(row), /private|192\.0\.2|Users/);
  for (const bad of [
    "192.0.2.10:443",
    "[2001:db8::10]:443",
    "aa:bb:cc:dd:ee:ff",
    "/Users/private",
    "https://private.test/?session=1",
  ]) {
    const event = guardApi.logRecord(
      { host: bad, reason: bad, event: bad, at: bad, slotId: bad, connectMs: bad },
      "events",
    );
    NodeAssert.ok(!JSON.stringify(event).includes(bad));
  }
  NodeAssert.equal(guardApi.logRecord({ result: "allow" }, "checks").reason, "发送前核验");
  NodeAssert.equal(
    guardApi.logRecord({ result: "block", reason_zh: "目标域名已被策略拦截" }, "blocked").reason,
    "目标域名已被策略拦截",
  );
});

test("从守卫的状态文件读出在用的出口，状态停更就当守卫没有在运行", async (t) => {
  const base = temp(t);
  const now = 1800000000000;
  const write = (directory, state) => {
    mkdirSync(join(base, directory), { recursive: true });
    writeFileSync(join(base, directory, "egress-state.json"), state);
  };
  write(
    "codex-ip-guard",
    JSON.stringify({
      updatedAt: now - 4000,
      slots: [
        { slotId: 1, ready: true, standby: false, reason: "出口检查通过" },
        { slotId: 10, ready: false, standby: false, reason: "实际出口节点与锁定节点不一致" },
        { slotId: 11, ready: false, standby: true, reason: "备用槽位等待按需核验" },
        {
          slotId: 12,
          ready: false,
          standby: false,
          reason: "failed https://private.example 192.0.2.3",
        },
        { slotId: "13", ready: false, standby: false, reason: "无法完成出口核验" },
      ],
    }),
  );
  write("claude-ip-guard", JSON.stringify({ updatedAt: now - 91000, ready: true, reason: "" }));
  NodeAssert.deepEqual(await guardApi.exitStates(now, base), [
    { key: "claude1", label: "Claude 1 守卫", ready: false, reason: "没有在运行" },
    { key: "codex/1", label: "Codex 槽位 1", ready: true, reason: "出口检查通过" },
    {
      key: "codex/10",
      label: "Codex 槽位 10",
      ready: false,
      reason: "实际出口节点与锁定节点不一致",
    },
    { key: "codex/12", label: "Codex 槽位 12", ready: false, reason: "" },
  ]);
  write(
    "claude-ip-guard-2",
    JSON.stringify({ updatedAt: now, ready: false, reason: "实测出口 IP 与允许清单不一致" }),
  );
  write("claude-ip-guard", JSON.stringify({ updatedAt: now + 60000, ready: true }));
  write("codex-ip-guard", "{");
  NodeAssert.deepEqual(await guardApi.exitStates(now, base), [
    { key: "claude1", label: "Claude 1 守卫", ready: false, reason: "没有在运行" },
    { key: "claude2", label: "Claude 2", ready: false, reason: "实测出口 IP 与允许清单不一致" },
    { key: "codex", label: "Codex 守卫", ready: false, reason: "没有在运行" },
  ]);
  NodeAssert.deepEqual(await guardApi.exitStates(now, temp(t)), []);
});

test("出口连续被拦满 2 分钟才提醒，没送达会再提醒，同一次故障只提醒一次", async () => {
  const start = 1800000000000;
  const slot = (id, ready, reason = "无法完成出口核验") => ({
    key: "codex/" + id,
    label: "Codex 槽位 " + id,
    ready,
    reason,
  });
  let exits = [slot(3, false), slot(4, true)];
  const check = guardApi.exitWatch(() => exits);
  NodeAssert.equal(await check(start), undefined);
  NodeAssert.equal(await check(start + 90000), undefined);
  const alert = await check(start + 120000);
  NodeAssert.deepEqual(
    [alert.title, alert.body],
    ["AI 守卫 · 出口超过 2 分钟不能用", "Codex 槽位 3：无法完成出口核验"],
  );
  NodeAssert.equal((await check(start + 150000)).body, alert.body);
  (await check(start + 180000)).delivered();
  NodeAssert.equal(await check(start + 210000), undefined);

  exits = [slot(3, true)];
  NodeAssert.equal(await check(start + 240000), undefined);
  exits = [slot(3, false, "")];
  NodeAssert.equal(await check(start + 270000), undefined);
  NodeAssert.equal(await check(start + 330000), undefined);
  NodeAssert.equal((await check(start + 390000)).body, "Codex 槽位 3：出口未通过检查");
});

test("电脑睡眠或微光停过之后重新计时，已提醒过的故障不重复提醒", async () => {
  const start = 1800000000000;
  const night = 8 * 3600000;
  const exits = [{ key: "claude2", label: "Claude 2", ready: false, reason: "无法完成出口核验" }];
  const check = guardApi.exitWatch(() => exits);
  await check(start);
  NodeAssert.equal(await check(start + night), undefined);
  NodeAssert.equal(await check(start + night + 90000), undefined);
  (await check(start + night + 120000)).delivered();
  NodeAssert.equal(await check(start + 2 * night), undefined);
  NodeAssert.equal(await check(start + 2 * night + 60000), undefined);
  NodeAssert.equal(await check(start + 2 * night + 120000), undefined);
});

test("同时被拦的出口合成一条提醒", async () => {
  const start = 1800000000000;
  const blocked = (count) =>
    Array.from({ length: count }, (_, index) => ({
      key: "codex/" + (index + 1),
      label: "Codex 槽位 " + (index + 1),
      ready: false,
      reason: "无法完成出口核验",
    }));
  const after = async (exits) => {
    const check = guardApi.exitWatch(() => exits);
    await check(start);
    await check(start + 60000);
    return (await check(start + 120000)).body;
  };
  NodeAssert.equal(await after(blocked(2)), "Codex 槽位 1、Codex 槽位 2 不能用，请到守卫页查看");
  NodeAssert.equal(
    await after([
      ...blocked(4),
      { key: "claude1", label: "Claude 1 守卫", ready: false, reason: "没有在运行" },
    ]),
    "Codex 槽位 1、Codex 槽位 2、Codex 槽位 3 等 5 个出口不能用，请到守卫页查看",
  );
  NodeAssert.equal(
    await after([{ key: "codex", label: "Codex 守卫", ready: false, reason: "没有在运行" }]),
    "Codex 守卫：没有在运行",
  );
});

test("常规快照读取按 mtime 缓存 egress-state.json，避免重复读盘和冷启 Python", async (t) => {
  const base = temp(t);
  const now = 1800000000000;
  const codexDir = join(base, "codex-ip-guard");
  const claudeDir = join(base, "claude-ip-guard");
  mkdirSync(codexDir, { recursive: true });
  mkdirSync(claudeDir, { recursive: true });
  writeFileSync(
    join(codexDir, "egress-state.json"),
    JSON.stringify({
      updatedAt: now - 1000,
      blockedConnections: 3,
      slots: [
        {
          slotId: 1,
          listenPort: 18901,
          activeNode: "US-1",
          currentIp: "203.0.113.1",
          allowedIp: "203.0.113.1",
          countryCode: "US",
          guardMode: "fixed_ip",
          ready: true,
          standby: false,
          activeConnections: 1,
          blockedConnections: 0,
          totalConnections: 5,
          lastVerifiedAt: now - 500,
          reason: "出口检查通过",
        },
      ],
    }),
  );
  writeFileSync(
    join(claudeDir, "egress-state.json"),
    JSON.stringify({
      updatedAt: now - 1000,
      ready: true,
      listenPort: 12451,
      activeNode: "KR-1",
      pinnedNode: "KR-1",
      currentIp: "203.0.113.2",
      guardMode: "fixed_ip",
      activeConnections: 2,
      blockedConnections: 1,
      totalConnections: 10,
      lastVerifiedAt: now - 500,
      reason: "ok",
    }),
  );
  writeFileSync(join(claudeDir, "allowed-ip.json"), JSON.stringify({ allowedIp: "203.0.113.2" }));

  const readSpy = vi.spyOn(NodeFS.promises, "readFile");
  t.onTestFinished(() => readSpy.mockRestore());

  const firstCodex = await guardApi.readCachedSnapshot("codex", now, base);
  NodeAssert.equal(firstCodex.online, true);
  NodeAssert.equal(firstCodex.slots[0].ready, true);
  NodeAssert.equal(firstCodex.slots[0].ip, "203.0.113.1");

  const firstClaude = await guardApi.readCachedSnapshot("claude1", now, base);
  NodeAssert.equal(firstClaude.online, true);
  NodeAssert.equal(firstClaude.slots[0].allowed, "203.0.113.2");
  NodeAssert.equal(firstClaude.slots[0].ready, true);

  readSpy.mockClear();
  const secondCodex = await guardApi.readCachedSnapshot("codex", now + 1000, base);
  const secondClaude = await guardApi.readCachedSnapshot("claude1", now + 1000, base);
  NodeAssert.deepEqual(secondCodex, firstCodex);
  NodeAssert.deepEqual(secondClaude, firstClaude);
  NodeAssert.equal(readSpy.mock.calls.length, 0);

  // Stale state returns null so caller can fall back to CLI.
  NodeAssert.equal(await guardApi.readCachedSnapshot("codex", now + 120000, base), null);
});

test("预热循环复用快照减少重复巡检，且额度告警优先走统一 BarkPushService", async (t) => {
  const dir = temp(t);
  const v = vault(dir);
  v.configure({ daily: true, time: "06:00", notify: true, threshold: 20 });
  const base = {
    ...fixtureAccount,
    provider: "codex",
    ready: true,
    port: 18901,
    slot: { port: 18901, id: 1 },
  };
  const accounts = [1, 2, 3, 4].map((slotId) => ({
    ...base,
    id: `codex/acc-${slotId}`,
    name: `acc-${slotId}`,
    state: "冷号",
    port: 18900 + slotId,
    slot: { port: 18900 + slotId, id: slotId },
    week: { used: slotId === 4 ? 90 : 10, resetsAt: null, resetSecs: null, stale: false },
    ready: slotId !== 4,
  }));
  let inspectCalls = 0;
  const warmed = [];
  const barkSent = [];
  const runner = engine(dir, dir, v, {
    inspect: async () => {
      inspectCalls += 1;
      return { gateway: true, guards: [], accounts };
    },
    send: async (_, account) => {
      warmed.push(account);
      return { ok: true, status: 200 };
    },
  });
  await runner.tick(new Date(2025, 5, 2, 6, 0), {
    sendBark: async (notification) => {
      barkSent.push(notification);
      return { ok: true };
    },
  });
  // 3 eligible cold accounts share one verification snapshot instead of calling inspect per account.
  NodeAssert.deepEqual(warmed, ["acc-1", "acc-2", "acc-3"]);
  NodeAssert.equal(inspectCalls, 2);
  // Quota alert for acc-4 (even with ready=false) is delivered via unified BarkPushService.
  NodeAssert.equal(barkSent.length, 1);
  NodeAssert.equal(barkSent[0].title, "AI 守卫 · 额度提醒");
  NodeAssert.ok(barkSent[0].body.includes("剩余 10%"));
});

test("导出加密备份超过 10 份时自动清理最旧备份并保留最新 10 份", async (t) => {
  const dir = temp(t);
  const service = createGuard(dir);
  await service.run("saveLogin", { login: "backup-user@example.org", password: "secret-password" });
  const exported = [];
  for (let i = 0; i < 12; i += 1) {
    const res = await service.run("export", { password: "backup-passphrase-123" });
    exported.push(res.path);
  }
  const store = join(dir, "magpie-ai-guard");
  const remaining = NodeFS.readdirSync(store).filter((name) => /^backup-.*\.json$/u.test(name));
  NodeAssert.equal(remaining.length, 10);
  NodeAssert.equal(NodeFS.existsSync(exported[0]), false);
  NodeAssert.equal(NodeFS.existsSync(exported[1]), false);
  NodeAssert.equal(NodeFS.existsSync(exported[11]), true);
});
