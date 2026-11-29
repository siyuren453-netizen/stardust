import { describe, expect, it } from "vite-plus/test";
import { stardustDisplayText } from "./stardustDisplayText";

describe("Stardust display labels", () => {
  it.each([
    ["T3 Stardust 源码", "星尘 源码"],
    ["T3 功能与维护", "星尘 功能与维护"],
    ["官方 T3 上游追踪", "官方 星尘 上游追踪"],
    ["更新T3 Code", "更新星尘"],
    ["T3 Stardust source", "Stardust source"],
    ["T3 星尘版", "星尘"],
    ["启用 T3 Connect", "启用 第三方远程连接"],
    ["AT3 and T30", "AT3 and T30"],
  ])("formats %s", (label, expected) => {
    expect(stardustDisplayText(label)).toBe(expected);
    expect(stardustDisplayText(expected)).toBe(expected);
  });
});
