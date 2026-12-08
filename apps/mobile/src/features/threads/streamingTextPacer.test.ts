import { describe, expect, it } from "vite-plus/test";

import { StreamingTextPacer, slicePacedStreamingText } from "./streamingTextPacer";

describe("streamingTextPacer", () => {
  it("paces lumpy streaming text chunks smoothly and catches up without trailing forever", () => {
    const pacer = new StreamingTextPacer(0);
    pacer.arrive(120, 1000);
    expect(pacer.hasPending).toBe(true);

    const first = pacer.step(0.016);
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThan(120);

    for (let i = 0; i < 65 && pacer.hasPending; i += 1) {
      pacer.step(0.016);
    }
    expect(pacer.hasPending).toBe(false);
    expect(pacer.shownLength).toBe(120);
  });

  it("never splits UTF-16 surrogate pairs when slicing paced streaming text", () => {
    const text = "你好🚀世界";
    // "你好" = 2 code units; "🚀" occupies indices 2 and 3 (high + low surrogate).
    expect(slicePacedStreamingText(text, 3)).toBe("你好🚀");
    expect(slicePacedStreamingText(text, 2)).toBe("你好");
    expect(slicePacedStreamingText(text, 20)).toBe(text);
  });

  it("resets immediately when text shrinks or restarts", () => {
    const pacer = new StreamingTextPacer(50);
    pacer.arrive(10, 2000);
    expect(pacer.shownLength).toBe(10);
    expect(pacer.hasPending).toBe(false);
  });
});
