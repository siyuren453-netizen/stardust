import { describe, expect, it } from "vite-plus/test";

import {
  compactCodexAccountName,
  formatCodexQuotaSwitchNotice,
  parseServerFallbackSwitchNotice,
} from "./codexQuotaSwitchNotice";
import { codexSwitchText, type CodexSwitchCopyKey } from "./i18n/codexSwitchText";

const zhTranslator = (key: CodexSwitchCopyKey, values?: Readonly<Record<string, unknown>>) => {
  const map: Partial<Record<CodexSwitchCopyKey, string>> = {
    "Switched Codex accounts from {from} to {to}.": "已自动换到 {to}（{from} 额度用完）",
    "Quota or rate limit reached. Switched Codex accounts from {from} to {to}.":
      "已自动换到 {to}（{from} 额度用完或请求太频繁）",
  };
  const template = map[key] ?? key;
  return template.replace(/\{([A-Za-z0-9_]+)\}/g, (match, name: string) =>
    values && Object.hasOwn(values, name) ? String(values[name]) : match,
  );
};

describe("codexQuotaSwitchNotice", () => {
  it("strips redundant Codex prefixes and plan/speed suffixes from account names", () => {
    expect(compactCodexAccountName("Codex · kvz2nb6zs4 (Business · Fast)")).toBe("kvz2nb6zs4");
    expect(compactCodexAccountName("Codex · 3456172159 (Business · Fast · 2x)")).toBe("3456172159");
    expect(compactCodexAccountName("Codex · 3456172159（Business · Fast）")).toBe("3456172159");
    expect(compactCodexAccountName("Codex · alice@example.com (Plus)")).toBe("alice@example.com");
    expect(compactCodexAccountName("Codex - team-work (Team · Ultrafast)")).toBe("team-work");
    expect(compactCodexAccountName("kvz2nb6zs4")).toBe("kvz2nb6zs4");
    expect(compactCodexAccountName("工作主号 (常用)")).toBe("工作主号 (常用)");
    expect(compactCodexAccountName("Codex")).toBe("Codex");
  });

  it("parses server fallback notices in both quota and rate-limit forms", () => {
    expect(
      parseServerFallbackSwitchNotice(
        "已从 Codex · kvz2nb6zs4 (Business · Fast) 自动切换到 Codex · 3456172159 (Business · Fast)",
      ),
    ).toEqual({
      from: "Codex · kvz2nb6zs4 (Business · Fast)",
      to: "Codex · 3456172159 (Business · Fast)",
      quotaOrRateLimit: false,
    });

    expect(
      parseServerFallbackSwitchNotice(
        "Codex · kvz2nb6zs4 (Business · Fast) 额度已用完或触发限流，已自动切到 Codex · 3456172159 (Business · Fast)",
      ),
    ).toEqual({
      from: "Codex · kvz2nb6zs4 (Business · Fast)",
      to: "Codex · 3456172159 (Business · Fast)",
      quotaOrRateLimit: true,
    });

    expect(parseServerFallbackSwitchNotice("Some unrelated notice")).toBeNull();
  });

  it("formats a complete, concise Chinese switch sentence without redundant provider labels", () => {
    const parsed = parseServerFallbackSwitchNotice(
      "已从 Codex · kvz2nb6zs4 (Business · Fast) 自动切换到 Codex · 3456172159 (Business · Fast)",
    );
    expect(parsed).not.toBeNull();
    expect(formatCodexQuotaSwitchNotice(parsed!, zhTranslator)).toBe(
      "已自动换到 3456172159（kvz2nb6zs4 额度用完）",
    );
    expect(
      formatCodexQuotaSwitchNotice(parsed!, (key, values) => codexSwitchText(key, values, "zh-CN")),
    ).toBe("已自动换到 3456172159（kvz2nb6zs4 额度用完）");
  });
});
