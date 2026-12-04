import { describe, expect, it } from "vite-plus/test";

import {
  isSensitiveTransferText,
  maskSensitiveTransferText,
  maskTransferPreviewSnippet,
  summarizeTransferTextTitle,
} from "./fileTransferSensitiveText";

describe("fileTransferSensitiveText", () => {
  it("detects and masks API keys, Bearer tokens, JWTs, and KEY=VALUE secrets", () => {
    const openAiKey = "sk-proj-abcdefghijklmnopqrstuvwxyz123456";
    const jwt =
      "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c";
    const envBlock = `OPENAI_API_KEY=${openAiKey}\nAuthorization: Bearer topSecretBearerValue12345\nJWT=${jwt}`;

    expect(isSensitiveTransferText(openAiKey)).toBe(true);
    expect(isSensitiveTransferText(jwt)).toBe(true);
    expect(isSensitiveTransferText(envBlock)).toBe(true);

    const masked = maskSensitiveTransferText(envBlock);
    expect(masked).not.toContain(openAiKey);
    expect(masked).not.toContain("topSecretBearerValue12345");
    expect(masked).not.toContain("SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c");
    expect(masked).toContain("OPENAI_API_KEY=");
    expect(masked).toContain("Bearer ");
    expect(masked).toContain("••••");
  });

  it("never uses raw secret strings as card titles", () => {
    const rawToken = "ghp_1234567890abcdefghijklmnopqrstuvwxyz";
    const title = summarizeTransferTextTitle(rawToken, rawToken);
    expect(title).not.toContain(rawToken);
    expect(title).toContain("已脱敏");

    const kvTitle = summarizeTransferTextTitle("BOT_TOKEN=secret_token_value_123456", "note.txt");
    expect(kvTitle).toBe("BOT_TOKEN（已脱敏）");
  });

  it("leaves ordinary non-secret text and URLs unmasked", () => {
    const normal =
      "今天下午两点一起复查移动端深浅色截图。\nhttps://example.com/assets/release-v2.9.1/changelog";
    expect(isSensitiveTransferText(normal)).toBe(false);
    expect(maskSensitiveTransferText(normal)).toBe(normal);
    expect(maskTransferPreviewSnippet(normal)).toContain("今天下午两点一起复查移动端深浅色截图");
  });
});
