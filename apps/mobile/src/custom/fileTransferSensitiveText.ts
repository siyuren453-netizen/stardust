const JWT_PATTERN = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{6,}\b/g;

const PREFIXED_SECRET_PATTERN =
  /\b(?:sk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{20,}|AIza[0-9A-Za-z_-]{20,}|xox[baprs]-[0-9A-Za-z-]{12,}|AKIA[0-9A-Z]{16}|glpat-[A-Za-z0-9_-]{16,}|npm_[A-Za-z0-9]{20,}|hf_[A-Za-z0-9]{20,}|sq0csp-[A-Za-z0-9_-]{20,})\b/g;

const BEARER_PATTERN = /\b(Bearer\s+)([A-Za-z0-9._~+/-]{12,}=*)/gi;

const KV_SECRET_PATTERN =
  /\b([A-Z0-9_]*(?:API_KEY|SECRET|TOKEN|PASSWORD|PASSWD|PRIVATE_KEY|ACCESS_KEY|AUTH_KEY)[A-Z0-9_]*\s*[=:]\s*)(["']?)([^\s"']{6,})(\2)/gi;

const PRIVATE_KEY_BLOCK_PATTERN =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g;

const HIGH_ENTROPY_TOKEN_PATTERN = /\b[A-Za-z0-9+/_-]{32,}={0,2}\b/g;

function maskTokenKeepEnds(token: string): string {
  const trimmed = token.trim();
  if (trimmed.length <= 8) return "••••";
  const prefixLen = Math.min(4, Math.max(2, Math.floor(trimmed.length / 6)));
  const suffixLen = Math.min(4, Math.max(2, Math.floor(trimmed.length / 8)));
  return `${trimmed.slice(0, prefixLen)}••••${trimmed.slice(-suffixLen)}`;
}

function isLikelyHighEntropySecret(token: string): boolean {
  if (/^[0-9a-f]{32,}$/i.test(token)) {
    return token.length >= 32;
  }
  const hasUpper = /[A-Z]/.test(token);
  const hasLower = /[a-z]/.test(token);
  const hasDigit = /\d/.test(token);
  if (hasUpper && hasLower && hasDigit) return true;
  if ((hasUpper || hasLower) && hasDigit && /[_+/-]/.test(token)) return true;
  return false;
}

export function isSensitiveTransferText(text: string): boolean {
  if (!text || text.trim().length === 0) return false;
  if (new RegExp(PRIVATE_KEY_BLOCK_PATTERN.source, "g").test(text)) return true;
  if (new RegExp(JWT_PATTERN.source, "g").test(text)) return true;
  if (new RegExp(PREFIXED_SECRET_PATTERN.source, "g").test(text)) return true;
  if (new RegExp(BEARER_PATTERN.source, "gi").test(text)) return true;
  if (new RegExp(KV_SECRET_PATTERN.source, "gi").test(text)) return true;

  for (const match of text.matchAll(new RegExp(HIGH_ENTROPY_TOKEN_PATTERN.source, "g"))) {
    const candidate = match[0];
    const start = match.index ?? 0;
    const before = text.slice(Math.max(0, start - 10), start);
    if (before.endsWith("://") || before.includes("/")) continue;
    if (isLikelyHighEntropySecret(candidate)) return true;
  }
  return false;
}

export function maskSensitiveTransferText(text: string): string {
  if (!text) return text;
  let masked = text.replace(
    PRIVATE_KEY_BLOCK_PATTERN,
    "-----BEGIN PRIVATE KEY-----\n••••••••\n-----END PRIVATE KEY-----",
  );
  masked = masked.replace(JWT_PATTERN, (jwt) => {
    const [head] = jwt.split(".");
    return `${(head ?? "eyJ").slice(0, 6)}••••.••••.••••`;
  });
  masked = masked.replace(PREFIXED_SECRET_PATTERN, (secret) => maskTokenKeepEnds(secret));
  masked = masked.replace(
    BEARER_PATTERN,
    (_full, scheme: string, token: string) => `${scheme}${maskTokenKeepEnds(token)}`,
  );
  masked = masked.replace(
    KV_SECRET_PATTERN,
    (_full, prefix: string, quote: string, secret: string) =>
      `${prefix}${quote}${maskTokenKeepEnds(secret)}${quote}`,
  );
  masked = masked.replace(
    HIGH_ENTROPY_TOKEN_PATTERN,
    (candidate, offset: number, whole: string) => {
      const before = whole.slice(Math.max(0, offset - 10), offset);
      if (before.endsWith("://") || before.includes("/")) return candidate;
      return isLikelyHighEntropySecret(candidate) ? maskTokenKeepEnds(candidate) : candidate;
    },
  );
  return masked;
}

export function maskTransferPreviewSnippet(text: string): string {
  return maskSensitiveTransferText(text).replace(/\s+/g, " ").trim();
}

export function summarizeTransferTextTitle(text: string, fallbackName: string): string {
  const safeFallback =
    fallbackName.trim() && !isSensitiveTransferText(fallbackName) ? fallbackName.trim() : "";
  if (!isSensitiveTransferText(text)) {
    const firstLine = text
      .split(/\r?\n/u)
      .map((line) => line.trim())
      .find((line) => line.length > 0);
    return firstLine ?? (safeFallback || "文本记录");
  }
  const kvMatch = text.match(
    /\b([A-Z0-9_]*(?:API_KEY|SECRET|TOKEN|PASSWORD|PASSWD|PRIVATE_KEY|ACCESS_KEY|AUTH_KEY)[A-Z0-9_]*)\s*[=:]/i,
  );
  if (kvMatch?.[1]) {
    return `${kvMatch[1]}（已脱敏）`;
  }
  if (/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(text)) {
    return "私钥内容（已脱敏）";
  }
  if (new RegExp(JWT_PATTERN.source).test(text)) {
    return "访问令牌 JWT（已脱敏）";
  }
  return safeFallback ? `${safeFallback}（已脱敏）` : "密钥/令牌（已脱敏）";
}
