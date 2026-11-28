import { describe, expect, it } from "vite-plus/test";

import { translateSessionError } from "./sessionErrorTranslation";

describe("translateSessionError", () => {
  it("translates the concurrent Codex client lock error into clear Chinese while keeping original", () => {
    const raw =
      "This conversation is open in another Codex client, such as the Codex app, the Codex CLI, or an IDE extension. Codex lets one client write to this thread at a time.";
    const result = translateSessionError(raw, "zh-CN");
    expect(result).toEqual({
      summary: "这个会话同时在别的 Codex 客户端里打开了，Codex 只允许一处写入。关掉另一处后重试。",
      original: raw,
      translated: true,
    });
  });

  it("translates common provider, auth, quota, context, and network errors in Chinese", () => {
    expect(translateSessionError("Rate limit exceeded (429)", "zh-CN")).toMatchObject({
      summary: "请求过于频繁触发了限流，请稍等片刻后重试。",
      translated: true,
    });
    expect(
      translateSessionError(
        JSON.stringify({
          error: { message: "Your credit balance is too low to access the API." },
        }),
        "zh-CN",
      ),
    ).toMatchObject({
      summary: "当前账号额度已用完，请切换账号或等待额度重置后再试。",
      translated: true,
    });
    expect(
      translateSessionError("Error: maximum context length exceeded", "zh-CN"),
    ).toMatchObject({
      summary: "对话内容超出模型上下文上限，请新开会话或精简上下文后重试。",
      translated: true,
    });
    expect(translateSessionError("fetch failed: ECONNRESET", "zh-CN")).toMatchObject({
      summary: "网络连接中断，请检查网络或代理设置后重试。",
      translated: true,
    });
    expect(translateSessionError("Request timed out after 30s", "zh-CN")).toMatchObject({
      summary: "请求响应超时，请检查网络连接或稍后重试。",
      translated: true,
    });
  });

  it("keeps English errors intact in English locale and preserves unknown errors", () => {
    const raw =
      "This conversation is open in another Codex client. Codex lets one client write at a time.";
    expect(translateSessionError(raw, "en")).toEqual({
      summary: raw,
      original: raw,
      translated: false,
    });

    const unknown = "Custom provider diagnostics\nwith multiple lines";
    expect(translateSessionError(unknown, "zh-CN")).toEqual({
      summary: "Custom provider diagnostics with multiple lines",
      original: unknown,
      translated: false,
    });
  });
});
