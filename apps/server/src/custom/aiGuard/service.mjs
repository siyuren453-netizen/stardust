import * as NodeOS from "node:os";
const { homedir } = NodeOS;
import * as NodePath from "node:path";
const { join } = NodePath;
import * as NodeFS from "node:fs";

import { engine } from "./warm.mjs";
import { vault, requireValid, InputError, atomic } from "./vault.mjs";
import { exitWatch, guardAction } from "./guards.mjs";
import { guardLoginTargets, refreshQuotas } from "./accounts.mjs";

export { InputError };
export const exitAlert = exitWatch();

const MAX_EXPORT_BACKUPS = 10;
const EXPORT_BACKUP_PATTERN = /^backup-(\d+)(?:-(\d+))?\.json$/i;

function nextBackupFilePath(store) {
  const stamp = Date.now();
  let candidate = join(store, "backup-" + stamp + ".json");
  let seq = 1;
  while (NodeFS.existsSync(candidate)) {
    candidate = join(store, "backup-" + stamp + "-" + seq++ + ".json");
  }
  return candidate;
}

async function pruneExportBackups(store) {
  const entries = await NodeFS.promises.readdir(store, { withFileTypes: true }).catch(() => []);
  const backups = [];
  for (const entry of entries) {
    const match =
      entry.isFile() && !entry.isSymbolicLink() ? EXPORT_BACKUP_PATTERN.exec(entry.name) : null;
    if (!match) continue;
    const filePath = join(store, entry.name);
    const stat = await NodeFS.promises.lstat(filePath, { bigint: true }).catch(() => null);
    if (!stat || !stat.isFile() || stat.isSymbolicLink()) continue;
    backups.push({
      filePath,
      mtimeNs: stat.mtimeNs,
      stamp: Number(match[1]),
      seq: match[2] ? Number(match[2]) : 0,
    });
  }
  if (backups.length <= MAX_EXPORT_BACKUPS) return;
  backups.sort((a, b) =>
    a.mtimeNs !== b.mtimeNs ? (a.mtimeNs < b.mtimeNs ? 1 : -1) : b.stamp - a.stamp || b.seq - a.seq,
  );
  for (const old of backups.slice(MAX_EXPORT_BACKUPS)) {
    await NodeFS.promises.rm(old.filePath, { force: true }).catch(() => undefined);
  }
}

export function createGuard(dir = join(homedir(), ".config/magpie"), { runMagpie, sendBark } = {}) {
  const store = join(dir, "magpie-ai-guard");
  const v = vault(store);
  const warm = engine(dir, store, v, { sendBark });
  const status = async () => ({ ...(await warm.status()), ...v.view(), ...warm.view() });
  let refreshing;
  async function refresh() {
    const quotaFailures = await refreshQuotas(dir, runMagpie);
    return { ...(await status()), quotaFailures };
  }
  return {
    tick: warm.tick,
    async run(operation, b) {
      switch (operation) {
        case "status":
          return status();
        case "refreshQuotas":
          return (refreshing ??= refresh().finally(() => {
            refreshing = undefined;
          }));
        case "codes":
          return v.codes();
        case "history":
          return warm.view();
        case "guard":
          return guardAction(b);
        case "warm":
          requireValid(["all", "cold", "one"].includes(b.mode));
          return warm.warm(b);
        case "add":
          return v.add(b);
        case "saveLogin":
          return v.saveLogin(b);
        case "importLogins":
          return v.importLogins(b.items, guardLoginTargets(dir));
        case "loginDetail":
          return v.loginDetail(b);
        case "remove":
          v.remove(b.id);
          break;
        case "note":
          v.note(b.account, b.note);
          break;
        case "config":
          v.configure(b);
          break;
        case "export": {
          const backup = await v.backup(b.password);
          const file = nextBackupFilePath(store);
          atomic(file, backup);
          await pruneExportBackups(store);
          return { path: file };
        }
        case "import":
          await v.restore(b.password, b.backup);
          break;
        default:
          throw new InputError("未知操作");
      }
      return { ok: true };
    },
  };
}
export async function installed() {
  const file = await NodeFS.promises
    .stat(join(homedir(), ".config/magpie/magpie-ai-guard/config.json"))
    .catch((error) => {
      if (error.code !== "ENOENT") throw error;
    });
  return file?.isFile() === true;
}
