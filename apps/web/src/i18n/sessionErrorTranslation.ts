import type { UiLocale } from "./index";

export interface TranslatedSessionError {
  readonly summary: string;
  readonly original: string;
  readonly translated: boolean;
}

interface SessionErrorRule {
  readonly pattern: RegExp;
  readonly zhCN: string;
}

const SESSION_ERROR_RULES: readonly SessionErrorRule[] = [
  {
    pattern: /conversation is open in another codex client|codex lets one client write/i,
    zhCN: "这个会话同时在别的 Codex 客户端里打开了，Codex 只允许一处写入。关掉另一处后重试。",
  },
  {
    pattern:
      /usage limit|spend(?:ing)? limit|credit balance is too low|insufficient[_ ]quota|out of credits|quota exceeded|plan limit|reached your .*limit/i,
    zhCN: "当前账号额度已用完，请切换账号或等待额度重置后再试。",
  },
  {
    pattern: /rate[ -]?limit|too many requests|\b429\b/i,
    zhCN: "请求过于频繁触发了限流，请稍等片刻后重试。",
  },
  {
    pattern:
      /not logged in|authentication failed|invalid api key|unauthorized|token.*expired|session expired|re-?authenticate|sign in again|\b401\b/i,
    zhCN: "账号登录已失效或凭据无效，请在设置里重新登录后重试。",
  },
  {
    pattern: /forbidden|access denied|permission denied|\b403\b/i,
    zhCN: "没有访问权限，请检查账号或工作区权限设置。",
  },
  {
    pattern:
      /context length|maximum context|too many tokens|prompt is too long|context window|input is too long/i,
    zhCN: "对话内容超出模型上下文上限，请新开会话或精简上下文后重试。",
  },
  {
    pattern:
      /model .* not (?:supported|found|available)|unsupported[_ ]model|does not have access to .*model|model_not_found/i,
    zhCN: "当前账号暂不支持所选模型，请切换其他模型后重试。",
  },
  {
    pattern:
      /overloaded|high demand|temporarily unavailable|service unavailable|at capacity|\b503\b|\b529\b/i,
    zhCN: "模型服务当前繁忙，请稍后重试。",
  },
  {
    pattern: /timed out|timeout|deadline exceeded|etimedout/i,
    zhCN: "请求响应超时，请检查网络连接或稍后重试。",
  },
  {
    pattern:
      /econnrefused|econnreset|enotfound|network error|failed to fetch|fetch failed|connection (?:refused|reset|closed|lost)|socket hang up|disconnected/i,
    zhCN: "网络连接中断，请检查网络或代理设置后重试。",
  },
  {
    pattern: /internal server error|bad gateway|gateway timeout|\b500\b|\b502\b|\b504\b/i,
    zhCN: "模型服务端发生临时错误，请稍后重试。",
  },
  {
    pattern: /mcp server requires oauth/i,
    zhCN: "该扩展服务需要重新登录授权，请完成登录后重试。",
  },
  {
    pattern: /(?:session|conversation|thread) .* not found|no such (?:session|conversation)/i,
    zhCN: "对应的服务端会话已失效或不存在，请新开会话重试。",
  },
  {
    pattern: /exited with code|process crashed|spawn .* enoent|command not found/i,
    zhCN: "本地工具进程异常退出或未找到，请检查提供方配置后重试。",
  },
];

function unwrapErrorMessage(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("{")) {
    return trimmed;
  }
  try {
    const payload: unknown = JSON.parse(trimmed);
    if (typeof payload !== "object" || payload === null) {
      return trimmed;
    }
    if ("error" in payload) {
      const nested = (payload as { error?: unknown }).error;
      if (
        typeof nested === "object" &&
        nested !== null &&
        "message" in nested &&
        typeof (nested as { message?: unknown }).message === "string"
      ) {
        const message = (nested as { message: string }).message.trim();
        if (message.length > 0) return message;
      }
    }
    if ("message" in payload && typeof (payload as { message?: unknown }).message === "string") {
      const message = (payload as { message: string }).message.trim();
      if (message.length > 0) return message;
    }
  } catch {
    return trimmed;
  }
  return trimmed;
}

function collapseSingleLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

export function translateSessionError(
  rawError: string,
  locale: UiLocale,
): TranslatedSessionError {
  const original = rawError.trim();
  const unwrapped = unwrapErrorMessage(original);
  const singleLine = collapseSingleLine(unwrapped);

  if (locale === "zh-CN") {
    for (const rule of SESSION_ERROR_RULES) {
      if (rule.pattern.test(unwrapped)) {
        return {
          summary: rule.zhCN,
          original,
          translated: true,
        };
      }
    }
  }

  return {
    summary: singleLine,
    original,
    translated: false,
  };
}
