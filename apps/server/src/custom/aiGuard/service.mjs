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

export function createGuard(dir = join(homedir(), ".config/magpie"), { runMagpie } = {}) {
  const store = join(dir, "magpie-ai-guard");
  const v = vault(store);
  const warm = engine(dir, store, v);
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
          const file = join(store, "backup-" + Date.now() + ".json");
          atomic(file, backup);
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
