import { beforeEach, describe, expect, it } from "@effect/vitest";

import {
  DEFAULT_MOBILE_QUICK_PROMPTS,
  __resetQuickPromptsForTests,
  addMobileQuickPrompt,
  configureQuickPromptsStorage,
  flushMobileQuickPromptsPersistence,
  getMobileQuickPromptsSnapshot,
  hydrateMobileQuickPrompts,
  parseQuickPromptsJson,
  removeMobileQuickPrompt,
  resetMobileQuickPrompts,
  updateMobileQuickPrompt,
  updateMobileQuickPromptInList,
} from "./quickPrompts";

function createDeferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("mobile quick prompts editing & serialized persistence", () => {
  beforeEach(() => {
    __resetQuickPromptsForTests();
  });

  it("updates quick prompts in place via pure helper and store mutation", () => {
    const pureResult = updateMobileQuickPromptInList(
      DEFAULT_MOBILE_QUICK_PROMPTS,
      "debug-root-cause",
      {
        title: "  先抓日志再修 Bug  ",
        prompt: "  先复现并贴出关键日志，再定位根因。  ",
      },
    );
    expect(pureResult.updated).toEqual({
      id: "debug-root-cause",
      title: "先抓日志再修 Bug",
      tag: "调试",
      content: "先复现并贴出关键日志，再定位根因。",
      builtin: true,
    });
    expect(pureResult.prompts[0]).toEqual(pureResult.updated);
    expect(pureResult.prompts).toHaveLength(DEFAULT_MOBILE_QUICK_PROMPTS.length);
    // Original built-in list remains untouched.
    expect(DEFAULT_MOBILE_QUICK_PROMPTS[0]?.title).toBe("排查 Bug 找根因");

    let persistedRaw: string | null = null;
    configureQuickPromptsStorage({
      read: () => persistedRaw,
      write: (serialized) => {
        persistedRaw = serialized;
      },
    });

    const added = addMobileQuickPrompt({
      title: "初始标题",
      tag: "开发",
      content: "初始正文",
    });
    expect(added).not.toBeNull();

    // Invalid updates are rejected without mutating state.
    expect(updateMobileQuickPrompt(added!.id, { title: "   ", prompt: "正文" })).toBeNull();
    expect(updateMobileQuickPrompt(added!.id, { title: "标题", prompt: "   " })).toBeNull();
    expect(updateMobileQuickPrompt("missing-id", { title: "标题", prompt: "正文" })).toBeNull();
    expect(getMobileQuickPromptsSnapshot()[0]?.title).toBe("初始标题");

    const updated = updateMobileQuickPrompt(added!.id, {
      title: "改后的标题",
      prompt: "改后的提示词正文",
    });
    expect(updated).toEqual({
      id: added!.id,
      title: "改后的标题",
      tag: "开发",
      content: "改后的提示词正文",
    });
    expect(getMobileQuickPromptsSnapshot()[0]).toEqual(updated);

    // Explicit tag update works as well.
    const retagged = updateMobileQuickPrompt(added!.id, {
      title: "最终标题",
      content: "最终正文",
      tag: "验收",
    });
    expect(retagged?.tag).toBe("验收");
    expect(parseQuickPromptsJson(persistedRaw)?.[0]).toEqual(retagged);
  });

  it("serializes concurrent async disk writes in strict FIFO order without older writes overwriting newer state", async () => {
    const events: string[] = [];
    let diskContent: string | null = null;
    const writeGates = [createDeferred(), createDeferred(), createDeferred()];
    let callIndex = 0;

    configureQuickPromptsStorage({
      read: () => diskContent,
      write: async (serialized) => {
        const index = callIndex;
        callIndex += 1;
        const firstTitle = parseQuickPromptsJson(serialized)?.[0]?.title ?? "empty";
        events.push(`start:${index}:${firstTitle}`);
        await writeGates[index]!.promise;
        diskContent = serialized;
        events.push(`end:${index}:${firstTitle}`);
      },
    });

    // Fire 3 mutations back-to-back while the first write is still in flight.
    const created = addMobileQuickPrompt({
      title: "第一版",
      tag: "测试",
      content: "第一版正文",
    });
    expect(created).not.toBeNull();

    updateMobileQuickPrompt(created!.id, {
      title: "第二版",
      prompt: "第二版正文",
    });

    updateMobileQuickPrompt(created!.id, {
      title: "第三版",
      prompt: "第三版正文",
    });

    // Only the first write should have started so far.
    expect(events).toEqual(["start:0:第一版"]);

    // Resolve gates in reverse-ready order: even if gate 1 and 2 are already ready,
    // they must wait for write 0 to finish before starting.
    writeGates[2]!.resolve();
    writeGates[1]!.resolve();
    await Promise.resolve();
    expect(events).toEqual(["start:0:第一版"]);

    writeGates[0]!.resolve();
    await flushMobileQuickPromptsPersistence();

    expect(events).toEqual([
      "start:0:第一版",
      "end:0:第一版",
      "start:1:第二版",
      "end:1:第二版",
      "start:2:第三版",
      "end:2:第三版",
    ]);

    const finalSaved = parseQuickPromptsJson(diskContent);
    expect(finalSaved?.[0]?.title).toBe("第三版");
    expect(finalSaved?.[0]?.content).toBe("第三版正文");
  });

  it("continues draining queued writes even if an earlier write throws", async () => {
    let attempts = 0;
    let diskContent: string | null = null;
    const firstGate = createDeferred();

    configureQuickPromptsStorage({
      read: () => diskContent,
      write: async (serialized) => {
        attempts += 1;
        if (attempts === 1) {
          await firstGate.promise;
          throw new Error("disk temporarily busy");
        }
        diskContent = serialized;
      },
    });

    const created = addMobileQuickPrompt({
      title: "会失败的首条写入",
      content: "内容 1",
    });
    expect(created).not.toBeNull();
    expect(removeMobileQuickPrompt(created!.id)).toBe(true);
    resetMobileQuickPrompts();

    firstGate.resolve();
    await flushMobileQuickPromptsPersistence();

    expect(attempts).toBe(3);
    const saved = parseQuickPromptsJson(diskContent);
    expect(saved).toEqual(DEFAULT_MOBILE_QUICK_PROMPTS);

    __resetQuickPromptsForTests();
    configureQuickPromptsStorage({
      read: () => diskContent,
      write: () => undefined,
    });
    expect(await hydrateMobileQuickPrompts()).toEqual(DEFAULT_MOBILE_QUICK_PROMPTS);
  });
});
