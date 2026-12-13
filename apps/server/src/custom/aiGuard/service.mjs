import * as NodeOS from "node:os";
const { homedir } = NodeOS;
import * as NodePath from "node:path";
const { join } = NodePath;
import * as NodeFS from "node:fs";
const { existsSync } = NodeFS;
import { engine } from "./warm.mjs";
import { vault, requireValid, InputError, atomic } from "./vault.mjs";
import { guardAction } from "./guards.mjs";

export function createGuard(dir = join(homedir(), ".config/magpie")) {
  const store = join(dir, "magpie-ai-guard");
  const v = vault(store);
  const warm = engine(dir, store, v);
  return {
    tick: warm.tick,
    async run(operation, b) {
      try {
        switch (operation) {
          case "status":
            return { ...(await warm.status()), ...v.view(), ...warm.view() };
          case "codes":
            return v.codes();
          case "history":
            return warm.view();
          case "guard":
            return await guardAction(b);
          case "warm":
            requireValid(["all", "cold", "one"].includes(b.mode));
            return await warm.warm(b);
          case "add":
            return v.add(b);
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
      } catch (e) {
        if (e instanceof InputError) return { error: e.message };
        throw e;
      }
    },
  };
}
export function installed() {
  return existsSync(join(homedir(), ".config/magpie/magpie-ai-guard/config.json"));
}
