import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  PacedStreamingStore,
  StreamingTextPacer,
  repairPartialStreamingMarkdown,
  slicePacedStreamingText,
} from "./streamingTextPacer";

afterEach(() => {
  vi.unstubAllGlobals();
});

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

  it("paces the first arriving burst when mounted while streaming, without re-animating history", () => {
    const liveStore = new PacedStreamingStore("你好！我可以帮你处理这些事情。", true, 1000);
    expect(liveStore.getSnapshot()).toBe(0);

    const historyStore = new PacedStreamingStore("历史对话消息内容", false, 1000);
    expect(historyStore.getSnapshot()).toBe("历史对话消息内容".length);
  });

  it("keeps the rAF loop alive across rapid chunks and drains smoothly when streaming ends", () => {
    let nextId = 1;
    const scheduled = new Map<number, () => void>();
    const cancelSpy = vi.fn((id: number) => {
      scheduled.delete(id);
    });
    vi.stubGlobal("requestAnimationFrame", (cb: () => void) => {
      const id = nextId++;
      scheduled.set(id, cb);
      return id;
    });
    vi.stubGlobal("cancelAnimationFrame", cancelSpy);

    const store = new PacedStreamingStore("第一段内容先到", true, 1000);
    const notifications = vi.fn();
    const unsubscribe = store.subscribe(notifications);

    expect(store.isRunningLoop).toBe(true);
    expect(cancelSpy).not.toHaveBeenCalled();

    // Arriving chunks must NEVER cancel and restart the running rAF loop.
    store.sync("第一段内容先到，紧接着第二段内容到达", true, false, 1016);
    store.sync("第一段内容先到，紧接着第二段内容到达，第三段也来了", true, false, 1032);
    expect(cancelSpy).not.toHaveBeenCalled();
    expect(store.isRunningLoop).toBe(true);

    // Transitioning streaming true -> false drains remaining text instead of hard-snapping.
    const finalText = "第一段内容先到，紧接着第二段内容到达，第三段也来了！";
    store.sync(finalText, false, false, 1048);
    expect(store.isDraining).toBe(true);
    expect(store.getSnapshot()).toBeLessThan(finalText.length);

    let now = 1048;
    for (let i = 0; i < 40 && store.isDraining; i += 1) {
      now += 16;
      store.tickFrame(now);
    }
    expect(store.isDraining).toBe(false);
    expect(store.getSnapshot()).toBe(finalText.length);
    expect(notifications).toHaveBeenCalled();

    unsubscribe();
  });

  it("balances dangling bold, inline code, and incomplete links during partial streaming", () => {
    expect(repairPartialStreamingMarkdown("这是 **加粗中")).toBe("这是 **加粗中**");
    expect(repairPartialStreamingMarkdown("调用 `usePaced")).toBe("调用 `usePaced`");
    expect(repairPartialStreamingMarkdown("查看 [文档](https://exam")).toBe("查看 文档");
    expect(repairPartialStreamingMarkdown("开头 *")).toBe("开头 ");
    // Fenced code blocks remain untouched.
    expect(repairPartialStreamingMarkdown("```ts\nconst x = `abc")).toBe("```ts\nconst x = `abc");
    // While streaming is active, caught-up slices still repair partial Markdown tokens.
    expect(slicePacedStreamingText("这是 **加粗中", 8, true)).toBe("这是 **加粗中**");
    expect(slicePacedStreamingText("这是 **加粗中", 8, false)).toBe("这是 **加粗中");
  });
});
