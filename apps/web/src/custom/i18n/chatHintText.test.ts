import { describe, expect, it } from "vite-plus/test";

import { chatHintText } from "./chatHintText";

describe("chatHintText", () => {
  it("provides plain Chinese copy for handoff and account switch details", () => {
    expect(
      chatHintText(
        "Model switched · next message carries earlier conversation",
        undefined,
        "zh-CN",
      ),
    ).toBe("已切换模型，下一条消息会自动带上前面的对话");
    expect(chatHintText("Model switched with earlier conversation", undefined, "zh-CN")).toBe(
      "已切换模型，并带上了前面的对话",
    );
    expect(chatHintText("Account switch details", undefined, "zh-CN")).toBe("自动换号详情");
    expect(chatHintText("Switch reason", undefined, "zh-CN")).toBe("切换原因");
  });

  it("provides clean English copy with no Chinese characters", () => {
    const samples = [
      chatHintText("Model switched · next message carries earlier conversation", undefined, "en"),
      chatHintText("Model switched with earlier conversation", undefined, "en"),
      chatHintText("Couldn't carry earlier conversation to the new model", undefined, "en"),
      chatHintText("Account switch details", undefined, "en"),
      chatHintText("Previous account", undefined, "en"),
      chatHintText("Current account", undefined, "en"),
      chatHintText("Switch reason", undefined, "en"),
      chatHintText("Quota reached on the previous account", undefined, "en"),
      chatHintText("Quota or rate limit reached on the previous account", undefined, "en"),
    ];
    expect(samples[6]).toBe("Reason");
    for (const sample of samples) {
      expect(sample).not.toMatch(/\p{Script=Han}/u);
    }
  });
});
