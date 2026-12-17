import {
  accountTitle,
  guardBrands,
  guardLoginMatcher,
  maskedLogin,
  maskedLoginLabel,
} from "@t3tools/shared/custom/guard";
import * as NodeCrypto from "node:crypto";
const {
  createHash,
  createHmac,
  createCipheriv,
  createDecipheriv,
  randomBytes,
  randomUUID,
  scrypt,
} = NodeCrypto;
import * as NodeFS from "node:fs";
const { existsSync, mkdirSync, readFileSync, statSync, writeFileSync, chmodSync, renameSync } =
  NodeFS;
import * as NodePath from "node:path";
const { join } = NodePath;

export function requireValid(ok, message = "输入无效") {
  if (!ok) throw new InputError(message);
}
export class InputError extends Error {}
export function atomic(path, data) {
  const tmp = path + "." + randomUUID();
  writeFileSync(tmp, JSON.stringify(data), { mode: 0o600, flag: "wx" });
  // After rename another writer could already have replaced the destination.
  const file = statSync(tmp);
  renameSync(tmp, path);
  return file;
}
function decode(secret) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let n = 0,
    bits = 0;
  const bytes = [];
  for (const char of secret) {
    const v = alphabet.indexOf(char);
    requireValid(v >= 0, "Base32 密钥字符有误");
    n = (n << 5) | v;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((n >>> bits) & 255);
    }
  }
  requireValid(bytes.length && bits < 5 && (n & ((1 << bits) - 1)) === 0, "密钥长度或末位有误");
  return Buffer.from(bytes);
}
export function parseOTP(input) {
  let { secret, label = "", account = "", digits = 6, period = 30, algorithm = "SHA1" } = input;
  requireValid(typeof secret === "string" && secret.length < 4096);
  secret = secret.trim();
  if (/^otpauth:/i.test(secret)) {
    let u;
    try {
      u = new URL(secret);
      label = label || decodeURIComponent(u.pathname.slice(1));
    } catch {
      throw new InputError("动态码链接无效");
    }
    requireValid(u.host === "totp" && !u.username && !u.password, "仅支持 TOTP");
    const q = u.searchParams;
    secret = q.get("secret") || "";
    digits = q.get("digits") ?? 6;
    period = q.get("period") ?? 30;
    algorithm = q.get("algorithm") ?? "SHA1";
  }
  secret = secret.toUpperCase().replace(/\s/g, "").replace(/=+$/, "");
  decode(secret);
  digits = Number(digits);
  period = Number(period);
  algorithm = String(algorithm).toUpperCase().replace("-", "");
  requireValid(
    [6, 8].includes(digits) &&
      Number.isInteger(period) &&
      period >= 1 &&
      period <= 86400 &&
      ["SHA1", "SHA256", "SHA512"].includes(algorithm),
    "请检查算法、位数和周期",
  );
  requireValid([label, account].every((v) => typeof v === "string" && v.length <= 240));
  requireValid(
    ![label, account].some((v) => v.toUpperCase().replace(/\s/g, "").includes(secret)),
    "备注或账号不能包含密钥",
  );
  return {
    secret,
    label: label.trim() || account || "独立条目",
    account,
    digits,
    period,
    algorithm,
  };
}
export function totp(entry, seconds = Math.floor(Date.now() / 1000)) {
  const { secret, algorithm, digits, period } = entry;
  const b = Buffer.alloc(8);
  b.writeBigUInt64BE(BigInt(Math.floor(seconds / period)));
  const mac = createHmac(algorithm, decode(secret)).update(b).digest();
  const v = mac.readUInt32BE(mac[mac.length - 1] & 15) & 0x7fffffff;
  return {
    code: String(v % 10 ** digits).padStart(digits, "0"),
    left: period - (seconds % period),
  };
}
function seal(data, key) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(data)), cipher.final()]);
  return {
    v: 1,
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    data: ciphertext.toString("base64"),
  };
}
function unseal(blob, key) {
  const buf = (s) => Buffer.from(s, "base64");
  if (blob.v !== 1 || buf(blob.iv).length !== 12 || buf(blob.tag).length !== 16) throw Error();
  const decipher = createDecipheriv("aes-256-gcm", key, buf(blob.iv));
  decipher.setAuthTag(buf(blob.tag));
  return JSON.parse(Buffer.concat([decipher.update(buf(blob.data)), decipher.final()]).toString());
}
async function derive(password, salt) {
  requireValid(
    typeof password === "string" && password.length >= 10 && password.length <= 1024,
    "备份口令至少 10 位",
  );
  return new Promise((resolve, reject) =>
    scrypt(password, salt, 32, { N: 65536, r: 8, p: 1, maxmem: 96 * 1024 * 1024 }, (e, k) =>
      e ? reject(e) : resolve(k),
    ),
  );
}
function settings(input) {
  const {
    daily = false,
    time = "06:00",
    reset = false,
    notify = false,
    threshold = 10,
    kind = "Webhook",
    url = "",
  } = input;
  requireValid(
    [daily, reset, notify].every((x) => typeof x === "boolean") &&
      /^([01]\d|2[0-3]):[0-5]\d$/.test(time),
  );
  requireValid(
    Number.isInteger(threshold) &&
      threshold >= 0 &&
      threshold <= 100 &&
      ["Webhook", "Bark"].includes(kind),
  );
  requireValid(typeof time === "string");
  requireValid(typeof url === "string" && url.length < 2048);
  if (url || notify) {
    requireValid(
      /^https:\/\/[a-z0-9.-]+(?::\d+)?\/[^\s"\\]*$/i.test(url) && URL.canParse(url),
      "请输入有效的 HTTPS 通知地址",
    );
  }
  return { daily, time, reset, notify, threshold, kind, url };
}
export function accountRef(account) {
  return account ? createHash("sha256").update(account).digest("hex") : "";
}
function loginName(entry) {
  return (
    entry.login ??
    entry.account.replace(/^(codex|claude|devin)\//i, "").replace(/\s*·\s*team$/iu, "")
  );
}
function loginRecord(input, previous) {
  const {
    label = previous?.label ?? "",
    login = previous ? loginName(previous) : "",
    password = "",
    secret = "",
  } = input;
  const account = previous?.account ?? input.account ?? "";
  requireValid([label, login, account].every((s) => typeof s === "string" && s.length <= 240));
  requireValid(typeof password === "string" && password.length <= 4096);
  requireValid(typeof secret === "string" && secret.length < 4096);
  const savedPassword = password || previous?.password || "";
  const otp = secret.trim()
    ? parseOTP({ ...input, account, label })
    : previous?.secret
      ? parseOTP({ ...previous, account, label })
      : null;
  const name = login.trim();
  requireValid(name || otp || (savedPassword && label.trim()), "请填写登录账号或两步验证密钥");
  if (otp)
    requireValid(!name.toUpperCase().replace(/\s/g, "").includes(otp.secret), "账号不能包含密钥");
  const title = label.trim() || (otp?.label !== account ? otp?.label : "") || "";
  requireValid(!savedPassword || !title.includes(savedPassword), "备注不能包含密码");
  return {
    ...otp,
    account,
    label: title === "独立条目" ? "" : title,
    login: name,
    password: savedPassword,
    id: previous?.id ?? randomUUID(),
  };
}
export function vault(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  const path = join(dir, "config.json"),
    keyPath = join(dir, "master.key");
  if (!existsSync(keyPath) && !existsSync(path))
    writeFileSync(keyPath, randomBytes(32), { flag: "wx", mode: 0o600 });
  chmodSync(keyPath, 0o600);
  const key = readFileSync(keyPath);
  let cached;
  function load() {
    const file = statSync(path, { throwIfNoEntry: false });
    if (!cached || file?.mtimeMs !== cached.file?.mtimeMs || file?.ino !== cached.file?.ino) {
      const state = file
        ? unseal(JSON.parse(readFileSync(path, "utf8")), key)
        : { entries: [], config: settings({}), notes: {} };
      cached = { file, state };
    }
    return cached.state;
  }
  function save(next) {
    const file = atomic(path, seal(next, key));
    cached = { file, state: next };
  }
  const initial = load();
  if (!cached.file) save(initial);
  else chmodSync(path, 0o600);
  function codes(entries) {
    return entries.map((e) => {
      const login = loginName(e);
      const loginHint = maskedLogin(login);
      const title = e.label === e.account ? "" : e.label;
      const label = maskedLoginLabel(title, login);
      return {
        id: e.id,
        label: label || loginHint || "两步验证",
        loginHint,
        account: accountRef(e.account),
        hasPassword: !!e.password,
        hasOtp: !!e.secret,
        period: e.period ?? 30,
        digits: e.digits ?? 6,
        algorithm: e.algorithm ?? "SHA1",
      };
    });
  }
  function findEntry(entries, id) {
    const entry = entries.find((e) => e.id === id);
    requireValid(entry, "条目不存在");
    return entry;
  }
  function saveLogin(input) {
    const state = load();
    const previous = input.id === undefined ? undefined : findEntry(state.entries, input.id);
    const entry = loginRecord(input, previous);
    requireValid(
      !entry.account || !state.entries.some((e) => e !== previous && e.account === entry.account),
      "该账号已绑定",
    );
    const entries = previous
      ? state.entries.map((e) => (e === previous ? entry : e))
      : [...state.entries, entry];
    save({ ...state, entries });
    return { id: entry.id };
  }
  function importLogins(items, accounts) {
    requireValid(Array.isArray(items) && items.length > 0 && items.length <= 1000);
    const state = load();
    const match = guardLoginMatcher(accounts);
    const seen = new Set();
    const entries = [...state.entries];
    const positions = new Map(entries.map((entry, index) => [entry.account, index]));
    let updated = 0;
    for (const item of items) {
      requireValid(
        item &&
          typeof item.account === "string" &&
          item.account.length <= 240 &&
          typeof item.site === "string" &&
          /^[a-z0-9.-]{1,100}$/.test(item.site) &&
          typeof item.login === "string" &&
          item.login.length <= 240 &&
          !seen.has(item.account),
      );
      seen.add(item.account);
      const account = match(item.site, item.login);
      if (!account || account.id !== item.account || accountTitle(account) !== item.login) continue;
      const index = positions.get(account.id);
      const previous = index === undefined ? undefined : entries[index];
      const login = (previous && loginName(previous)) || accountTitle(account);
      if (match(item.site, login)?.id !== account.id) continue;
      const password = previous?.password ? undefined : item.password;
      const secret = previous?.secret ? undefined : item.secret;
      if (!password && !secret) continue;
      try {
        const entry = loginRecord(
          {
            account: account.id,
            label: previous?.label ?? (state.notes[account.id] || guardBrands[account.provider]),
            login,
            password,
            secret,
          },
          previous,
        );
        entries[index ?? entries.length] = entry;
        updated++;
      } catch (error) {
        if (!(error instanceof InputError)) throw error;
      }
    }
    if (updated > 0) save({ ...state, entries });
    return { updated, skipped: items.length - updated };
  }
  return {
    codes() {
      return codes(load().entries);
    },
    saveLogin,
    importLogins,
    loginDetail({ id, field }) {
      const entry = findEntry(load().entries, id);
      if (field === "details") return { login: loginName(entry), label: entry.label };
      if (field === "login" && loginName(entry)) return { value: loginName(entry) };
      if (field === "password" && entry.password) return { value: entry.password };
      if (field === "otp" && entry.secret) return { value: totp(entry).code };
      throw new InputError("未保存这项登录信息");
    },
    get config() {
      return load().config;
    },
    view() {
      const state = load();
      const { url, ...config } = state.config;
      return {
        codes: codes(state.entries),
        config: { ...config, configured: !!url },
        notes: state.notes,
      };
    },
    add(input) {
      const entry = parseOTP(input);
      return saveLogin({ ...entry, login: loginName(entry) });
    },
    remove(id) {
      const state = load();
      requireValid(
        state.entries.some((e) => e.id === id),
        "条目不存在",
      );
      save({ ...state, entries: state.entries.filter((e) => e.id !== id) });
    },
    note(account, note) {
      requireValid(
        typeof account === "string" &&
          account.length <= 240 &&
          typeof note === "string" &&
          note.length <= 100,
      );
      const state = load();
      save({ ...state, notes: { ...state.notes, [account]: note.trim() } });
    },
    configure(input) {
      const state = load();
      save({ ...state, config: settings({ ...input, url: input.url ?? state.config.url }) });
    },
    async backup(password) {
      const salt = randomBytes(16);
      return { salt: salt.toString("base64"), ...seal(load(), await derive(password, salt)) };
    },
    async restore(password, blob) {
      try {
        const salt = Buffer.from(blob.salt, "base64");
        requireValid(salt.length === 16);
        const raw = unseal(blob, await derive(password, salt));
        const entries = raw.entries.map((e) => loginRecord({ ...e, login: loginName(e) }));
        const bound = entries.map((e) => e.account).filter(Boolean);
        requireValid(new Set(bound).size === bound.length);
        const notes = Object.fromEntries(
          Object.entries(raw.notes).filter(
            ([k, v]) => k.length <= 240 && typeof v === "string" && v.length <= 100,
          ),
        );
        save({ entries, config: settings(raw.config), notes });
      } catch {
        throw new InputError("无法还原，请检查口令和备份文件");
      }
    },
  };
}
