import { describe, expect, it } from "vite-plus/test";
import { stardustDisplayText } from "./stardustDisplayText.ts";

describe("Stardust display labels", () => {
  it.each([
    ["T3 Stardust 源码", "微光 源码"],
    ["T3 功能与维护", "微光 功能与维护"],
    ["官方 T3 上游追踪", "官方 微光 上游追踪"],
    ["更新T3 Code", "更新微光"],
    ["T3 Stardust source", "Glimmer source"],
    ["T3 星尘版", "微光"],
    ["启用 T3 Connect", "启用 第三方远程连接"],
    ["AT3 and T30", "AT3 and T30"],
  ])("formats %s", (label, expected) => {
    expect(stardustDisplayText(label)).toBe(expected);
    expect(stardustDisplayText(expected)).toBe(expected);
  });
});
