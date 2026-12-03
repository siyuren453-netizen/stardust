import { describe, expect, it } from "vite-plus/test";
import { m } from "./messages.ts";

describe("desktop recovery messages", () => {
  it("brands the message and preserves commands, variables and URLs used for recovery", () => {
    const path = "/tmp/T3 Code";
    const message = m(
      "Restart T3 Code, then run `t3 update` at {path}. See https://t3.codes/help.",
      {
        path,
      },
    );
    expect(message).toMatch(/^Restart Glimmer,/);
    expect(message).toContain("`t3 update` at " + path);
    expect(message).toContain("https://t3.codes/help");
  });
});
