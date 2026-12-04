import { describe, expect, it } from "vite-plus/test";
import type { MFunctionType } from "gt-i18n/types";

import {
  DEFAULT_THREAD_TITLE,
  displayThreadTitle,
  threadTitleTextFromPrompt,
} from "./threadTitle.ts";

describe("displayThreadTitle", () => {
  it("resolves the server default title through the message resolver", () => {
    const zhResolver = (() => "新会话") as unknown as MFunctionType;
    expect(displayThreadTitle(DEFAULT_THREAD_TITLE)).toBe("New thread");
    expect(displayThreadTitle(DEFAULT_THREAD_TITLE, zhResolver)).toBe("新会话");
    expect(displayThreadTitle("前端体验评估与优化建议", zhResolver)).toBe("前端体验评估与优化建议");
    expect(displayThreadTitle("New thread draft", zhResolver)).toBe("New thread draft");
  });
});

describe("threadTitleTextFromPrompt", () => {
  it("names a mentioned model by its slug, without the reference syntax", () => {
    expect(threadTitleTextFromPrompt("Delegate to model:codex/gpt-6.1-sol and report back")).toBe(
      "Delegate to gpt-6.1-sol and report back",
    );
    expect(
      threadTitleTextFromPrompt("model:opencode/anthropic/opus, then model:codex/gpt-5.4."),
    ).toBe("anthropic/opus, then gpt-5.4.");
  });

  it("composes NFD macOS paths mentioned in the prompt", () => {
    expect(threadTitleTextFromPrompt("Read @\u1109\u1175\u110b\u1161\u11ab/a.txt")).toBe(
      "Read @\uc2dc\uc548/a.txt",
    );
  });
});
