import * as NodeFS from "node:fs";
import { BOT_MASCOT_IDS } from "@t3tools/shared/custom/orca-bot-mascots";
import { expect, it } from "vite-plus/test";
import { MOBILE_BOT_MASCOTS } from "./mobileBotMascots";

it("includes every mascot as a Metro static WebP asset", () => {
  const source = NodeFS.readFileSync(new URL("./mobileBotMascots.ts", import.meta.url), "utf8");
  expect(Object.keys(MOBILE_BOT_MASCOTS)).toEqual([...BOT_MASCOT_IDS]);
  expect(BOT_MASCOT_IDS).toHaveLength(20);
  for (const id of BOT_MASCOT_IDS) {
    const path = `../../assets/bot-mascots/${id}.webp`;
    expect(source).toContain(`require("${path}")`);
    expect(NodeFS.existsSync(new URL(path, import.meta.url))).toBe(true);
    expect(NodeFS.readFileSync(new URL(path, import.meta.url)).toString("ascii", 8, 12)).toBe(
      "WEBP",
    );
  }
});
