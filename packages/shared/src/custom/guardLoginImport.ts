import { parseDelimitedPreview } from "../delimitedPreview.ts";
import { isLocalLoopbackHost } from "../hostClassification.ts";
import type { GuardAccount, GuardLogin } from "./guard.ts";

type Account = Pick<GuardAccount, "name" | "id" | "ref" | "provider">;
type Saved = Pick<GuardLogin, "account" | "hasPassword" | "hasOtp">;
export interface GuardLoginImport {
  account: string;
  site: string;
  login: string;
  password?: string;
  secret?: string;
}

const sites: Record<Account["provider"], readonly string[]> = {
  codex: [
    "openai.com",
    "auth.openai.com",
    "auth0.openai.com",
    "platform.openai.com",
    "chat.openai.com",
    "chatgpt.com",
    "www.chatgpt.com",
  ],
  claude: [
    "claude.ai",
    "www.claude.ai",
    "anthropic.com",
    "console.anthropic.com",
    "platform.claude.com",
  ],
  devin: ["devin.ai", "app.devin.ai", "auth.devin.ai"],
};
export const guardImportFileLimit = 2_000_000;
export function guardImportConnectionAllowed(base: string) {
  try {
    const url = new URL(base);
    return (
      url.protocol === "https:" || (url.protocol === "http:" && isLocalLoopbackHost(url.hostname))
    );
  } catch {
    return false;
  }
}
export function accountTitle(a: Pick<GuardAccount, "name">) {
  return a.name.replace(/\s*·\s*team$/iu, "");
}
function loginKey(value: string) {
  const name = value.trim();
  return name.includes("@") ? name.toLowerCase() : name;
}
export function guardLoginMatcher(accounts: readonly Account[]) {
  const index = new Map<string, Account | null>();
  for (const account of accounts) {
    const name = loginKey(accountTitle(account));
    if (!name) continue;
    for (const site of sites[account.provider] ?? []) {
      const key = site + "\n" + name;
      index.set(key, index.has(key) ? null : account);
    }
  }
  return (site: string, login: string) => index.get(site + "\n" + loginKey(login));
}
function loginSite(value: string) {
  try {
    const url = new URL(value);
    if (url.protocol === "https:" && !url.port && !url.username && !url.password)
      return url.hostname.toLowerCase();
  } catch {
    return;
  }
}
export function prepareGuardLoginImport(
  csv: string,
  accounts: readonly Account[],
  saved: readonly Saved[],
) {
  if (!csv || csv.length > guardImportFileLimit || /[\u0000\uFFFD]/u.test(csv)) throw Error();
  const { rows, truncated } = parseDelimitedPreview(csv, ",", {
    maxRows: 20001,
    maxColumns: 64,
    maxCellLength: 65536,
    strictQuotes: true,
  });
  const [first, ...body] = rows;
  if (!first || truncated) throw Error();
  const headers = first.map((s) => s.trim().toLowerCase());
  const column = (...names: string[]) => {
    const index = headers.findIndex((h) => names.includes(h));
    if (index >= 0 && headers.slice(index + 1).some((h) => names.includes(h))) throw Error();
    return index;
  };
  const url = column("url", "网址", "网站");
  const username = column("username", "用户名", "用户名称");
  const password = column("password", "密码");
  const otp = column("otpauth", "totp");
  if (url < 0 || username < 0 || (password < 0 && otp < 0)) throw Error();
  const match = guardLoginMatcher(accounts);
  const existing = new Map(saved.map((entry) => [entry.account, entry]));
  const candidates = new Map<string, GuardLoginImport | null>();
  let skipped = 0;
  const contributions = new Map<string, number>();
  for (const row of body) {
    if (row.every((v) => !v)) continue;
    if (row.length !== headers.length) throw Error();
    skipped++;
    const site = loginSite(row[url] ?? "");
    if (!site) continue;
    const account = match(site, row[username] ?? "");
    if (!account) continue;
    const stored = existing.get(account.ref);
    const value = stored?.hasPassword ? "" : row[password];
    const secret = stored?.hasOtp ? "" : row[otp]?.trim();
    if (!value && !secret) continue;
    const previous = candidates.get(account.id);
    if (previous === null) continue;
    if (
      (previous?.password && value && previous.password !== value) ||
      (previous?.secret && secret && previous.secret !== secret)
    ) {
      candidates.set(account.id, null);
      skipped += contributions.get(account.id) ?? 0;
      continue;
    }
    if (previous && (!value || previous.password) && (!secret || previous.secret)) continue;
    skipped--;
    contributions.set(account.id, (contributions.get(account.id) ?? 0) + 1);
    candidates.set(account.id, {
      ...previous,
      account: account.id,
      login: accountTitle(account),
      site,
      ...(value ? { password: value } : {}),
      ...(secret ? { secret } : {}),
    });
  }
  const items = [...candidates.values()].filter((item) => item !== null);
  return { items, skipped };
}
