export function parseBarkErrorFromBody(status: number, rawText: string): string {
  const trimmed = rawText.trim();
  if (trimmed.length === 0) {
    return `Bark 服务返回 HTTP ${status}。`;
  }
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    if (typeof parsed.message === "string" && parsed.message.trim().length > 0) {
      return `Bark 服务返回错误（HTTP ${status}）：${parsed.message.trim().slice(0, 160)}`;
    }
  } catch {
    // Fall back to plain response text below.
  }
  return `Bark 服务返回 HTTP ${status}：${trimmed.slice(0, 160)}`;
}

function isAbortTimeoutError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  return error.name === "TimeoutError" || error.name === "AbortError";
}

function extractBarkHostLabel(targetUrl: string): string {
  try {
    return new URL(targetUrl).host || "目标服务器";
  } catch {
    return "目标服务器";
  }
}

export function collectErrorChainDetails(error: unknown): {
  readonly codes: ReadonlyArray<string>;
  readonly names: ReadonlyArray<string>;
  readonly messages: ReadonlyArray<string>;
} {
  const codes: string[] = [];
  const names: string[] = [];
  const messages: string[] = [];
  const seen = new Set<unknown>();
  const queue: unknown[] = [error];

  while (queue.length > 0 && seen.size < 12) {
    const current = queue.shift();
    if (current === null || current === undefined || seen.has(current)) {
      continue;
    }
    seen.add(current);

    if (typeof current === "object") {
      const record = current as {
        readonly name?: unknown;
        readonly code?: unknown;
        readonly errno?: unknown;
        readonly message?: unknown;
        readonly cause?: unknown;
        readonly errors?: unknown;
      };
      if (typeof record.name === "string" && record.name.trim().length > 0) {
        names.push(record.name.trim());
      }
      if (typeof record.code === "string" && record.code.trim().length > 0) {
        codes.push(record.code.trim().toUpperCase());
      } else if (typeof record.errno === "string" && record.errno.trim().length > 0) {
        codes.push(record.errno.trim().toUpperCase());
      }
      if (typeof record.message === "string" && record.message.trim().length > 0) {
        messages.push(record.message.trim());
      }
      if (record.cause !== undefined) {
        queue.push(record.cause);
      }
      if (Array.isArray(record.errors)) {
        for (const nested of record.errors) {
          queue.push(nested);
        }
      }
    } else if (typeof current === "string" && current.trim().length > 0) {
      messages.push(current.trim());
    }
  }

  return { codes, names, messages };
}

function isGenericFetchFailureMessage(message: string): boolean {
  const normalized = message.trim().toLowerCase();
  return (
    normalized.length === 0 ||
    normalized === "fetch failed" ||
    normalized === "typeerror: fetch failed" ||
    normalized === "network error" ||
    normalized === "failed to fetch"
  );
}

export function formatBarkNetworkError(error: unknown, targetUrl: string): string {
  const host = extractBarkHostLabel(targetUrl);
  const { codes, names, messages } = collectErrorChainDetails(error);
  const codeSet = new Set(codes);

  if (
    isAbortTimeoutError(error) ||
    names.includes("TimeoutError") ||
    names.includes("AbortError") ||
    codeSet.has("UND_ERR_CONNECT_TIMEOUT") ||
    codeSet.has("UND_ERR_HEADERS_TIMEOUT") ||
    codeSet.has("UND_ERR_BODY_TIMEOUT") ||
    codeSet.has("ETIMEDOUT") ||
    messages.some((msg) => /connect timeout|timed?\s*out/i.test(msg))
  ) {
    return `连接 Bark 服务器（${host}）超时，请检查本机代理分流或网络节点是否能访问该域名，或改用自建 Bark 地址。`;
  }

  if (codeSet.has("ENOTFOUND") || codeSet.has("EAI_AGAIN") || codeSet.has("EAI_NONAME")) {
    return `无法解析 Bark 服务器域名（${host}），请检查网络连接、DNS 设置或推送地址是否填写正确。`;
  }

  if (codeSet.has("ECONNREFUSED")) {
    return `Bark 服务器（${host}）拒绝连接，请检查推送地址端口是否正确，或确认自建 Bark 服务已正常启动。`;
  }

  if (
    codeSet.has("ECONNRESET") ||
    codeSet.has("EPIPE") ||
    codeSet.has("UND_ERR_SOCKET") ||
    messages.some((msg) => /other side closed|connection reset/i.test(msg))
  ) {
    return `连接 Bark 服务器（${host}）时连接被中途断开，请检查本机代理分流或节点稳定性后重试。`;
  }

  if (codeSet.has("EHOSTUNREACH") || codeSet.has("ENETUNREACH")) {
    return `当前网络无法访问 Bark 服务器（${host}），请检查本机网络连接或代理配置。`;
  }

  if (
    codes.some(
      (code) =>
        code.startsWith("CERT_") ||
        code.startsWith("ERR_TLS_") ||
        code.startsWith("ERR_SSL_") ||
        code === "UNABLE_TO_VERIFY_LEAF_SIGNATURE" ||
        code === "SELF_SIGNED_CERT_IN_CHAIN" ||
        code === "DEPTH_ZERO_SELF_SIGNED_CERT",
    )
  ) {
    return `连接 Bark 服务器（${host}）时安全证书校验失败，请检查代理软件证书或自建服务器的 HTTPS 证书配置。`;
  }

  if (messages.some((msg) => /redirect/i.test(msg))) {
    return "出于安全考虑，Bark 推送不支持重定向跳转，请填写最终直连的 Bark 推送地址。";
  }

  const specificDetail = [...messages].reverse().find((msg) => !isGenericFetchFailureMessage(msg));
  if (specificDetail !== undefined) {
    return `连接 Bark 服务器（${host}）失败（${specificDetail.slice(0, 120)}），请检查本机代理或网络连接后重试。`;
  }

  return `连接 Bark 服务器（${host}）失败，请检查本机代理分流、网络节点或推送地址是否正确。`;
}
