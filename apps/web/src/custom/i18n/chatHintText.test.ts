import { describe, expect, it } from "vite-plus/test";

import { chatHintText } from "./chatHintText";

describe("chatHintText", () => {
  it("provides plain Chinese copy for handoff and composer stats", () => {
    expect(
      chatHintText("Model switched · next message carries earlier conversation", undefined, "zh-CN"),
    ).toBe("已切换模型，下一条消息会自动带上前面的对话");
    expect(chatHintText("Model switched with earlier conversation", undefined, "zh-CN")).toBe(
      "已切换模型，并带上了前面的对话",
    );
    expect(chatHintText("Conversation round: 1", undefined, "zh-CN")).toBe("已对话 1 轮");
    expect(chatHintText("Conversation rounds: {count}", { count: 4 }, "zh-CN")).toBe("已对话 4 轮");
    expect(chatHintText("Context used {percent}%", { percent: 6 }, "zh-CN")).toBe("上下文已用 6%");
    expect(chatHintText("Average speed {rate} tok/s", { rate: 12 }, "zh-CN")).toBe(
      "输出速率 12 令牌/秒",
    );
    expect(chatHintText("{hours}h {minutes}m", { hours: 4, minutes: 8 }, "zh-CN")).toBe(
      "4 小时 8 分",
    );
  });

  it("provides clean English copy with no Chinese characters", () => {
    const samples = [
      chatHintText("Model switched · next message carries earlier conversation", undefined, "en"),
      chatHintText("Model switched with earlier conversation", undefined, "en"),
      chatHintText("Couldn't carry earlier conversation to the new model", undefined, "en"),
      chatHintText("Conversation round: 1", undefined, "en"),
      chatHintText("Conversation rounds: {count}", { count: 3 }, "en"),
      chatHintText("Context used {percent}%", { percent: 6 }, "en"),
      chatHintText("Used {tokens} tokens", { tokens: "30.4K" }, "en"),
      chatHintText("Total {tokens} tokens", { tokens: "30.4K" }, "en"),
      chatHintText("Cache hit {percent}%", { percent: 80 }, "en"),
      chatHintText("Click for details", undefined, "en"),
    ];
    expect(samples[3]).toBe("1 round");
    expect(samples[5]).toBe("Context 6%");
    for (const sample of samples) {
      expect(sample).not.toMatch(/\p{Script=Han}/u);
    }
  });
});
