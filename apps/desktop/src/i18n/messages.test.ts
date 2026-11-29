import { describe, expect, it } from "vite-plus/test";
import { m } from "./messages.ts";

describe("desktop recovery messages", () => {
  it("brands the message and preserves commands, variables and URLs used for recovery", () => {
    expect(
      m("Restart T3 Code, then run `t3 update` at {path}. See https://t3.codes/help.", {
        path: "/tmp/T3 Code",
      }),
    ).toBe("Restart Stardust, then run `t3 update` at /tmp/T3 Code. See https://t3.codes/help.");
  });
});
