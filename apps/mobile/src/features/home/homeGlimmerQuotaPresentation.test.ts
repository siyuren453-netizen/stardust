import { describe, expect, it } from "vite-plus/test";

import {
  resolveAccountRowSubtitle,
  suppressDuplicateSubtitle,
} from "./homeGlimmerQuotaPresentation";

describe("resolveAccountRowSubtitle", () => {
  it("suppresses subtitle when displayName matches provider title and no other metadata exists", () => {
    expect(
      resolveAccountRowSubtitle({
        title: "Claude",
        displayName: "Claude",
      }),
    ).toBeNull();
    expect(
      resolveAccountRowSubtitle({
        title: "Codex",
        accountName: "Codex",
        displayName: "Codex",
      }),
    ).toBeNull();
  });

  it("shows plan and email metadata instead of repeating provider title", () => {
    expect(
      resolveAccountRowSubtitle({
        title: "Claude",
        displayName: "Claude",
        plan: "Claude Max Subscription",
        email: "dev@example.com",
      }),
    ).toBe("Claude Max · dev@example.com");

    expect(
      resolveAccountRowSubtitle({
        title: "Codex",
        accountName: "Codex",
        displayName: "Codex",
        plan: "ChatGPT Plus Subscription",
        email: "dev@example.com",
      }),
    ).toBe("ChatGPT Plus · dev@example.com");
  });

  it("avoids repeating email prefix alongside the full email", () => {
    expect(
      resolveAccountRowSubtitle({
        title: "Codex",
        accountName: "alice",
        displayName: "Codex",
        plan: "Plus",
        email: "alice@example.com",
      }),
    ).toBe("Plus · alice@example.com");
  });

  it("keeps informative non-duplicate display names such as Antigravity under Gemini", () => {
    expect(
      resolveAccountRowSubtitle({
        title: "Gemini",
        displayName: "Antigravity",
      }),
    ).toBe("Antigravity");

    expect(
      resolveAccountRowSubtitle({
        title: "Gemini",
        displayName: "Antigravity",
        email: "user@gmail.com",
      }),
    ).toBe("Antigravity · user@gmail.com");
  });

  it("falls back to statusText only when distinct from title and right-side redundant labels", () => {
    expect(
      resolveAccountRowSubtitle({
        title: "Claude",
        statusText: "未登录",
        redundantLabels: ["不可用"],
      }),
    ).toBe("未登录");

    expect(
      resolveAccountRowSubtitle({
        title: "Claude",
        statusText: "不可用",
        redundantLabels: ["不可用"],
      }),
    ).toBeNull();
  });
});

describe("suppressDuplicateSubtitle", () => {
  it("hides subtitle when identical to title ignoring case and whitespace", () => {
    expect(suppressDuplicateSubtitle("Claude", "  claude  ")).toBeNull();
    expect(suppressDuplicateSubtitle("Custom Relay", "自定义 API")).toBe("自定义 API");
  });
});
