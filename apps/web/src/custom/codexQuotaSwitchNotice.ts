import type { CodexSwitchCopyKey } from "./i18n/codexSwitchText";

export interface ParsedFallbackSwitchNotice {
  readonly from: string;
  readonly to: string;
  readonly quotaOrRateLimit: boolean;
}

const LEADING_CODEX_PREFIX_RE = /^codex\s*[·•:\-—]\s*/i;
const TRAILING_PARENS_RE = /\s*[（(]([^()（）]+)[）)]\s*$/;
const PLAN_OR_SPEED_TOKEN_RE =
  /^(?:chatgpt|business|team|plus|pro|enterprise|free|plan|personal|work|fast|ultrafast|standard|slow|auto|codex|\d+(?:\.\d+)?x)$/i;

function isPlanOrSpeedMeta(content: string): boolean {
  const parts = content
    .split(/[·•,/|\-\s]+/)
    .map((part) => part.trim())
    .filter(Boolean);
  return parts.length > 0 && parts.every((part) => PLAN_OR_SPEED_TOKEN_RE.test(part));
}

/** Strips redundant "Codex ·" prefixes and "(Business · Fast)" plan tags for compact notices. */
export function compactCodexAccountName(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return raw;

  let next = trimmed.replace(LEADING_CODEX_PREFIX_RE, "").trim();
  while (next.length > 0) {
    const match = TRAILING_PARENS_RE.exec(next);
    if (!match?.[1] || !isPlanOrSpeedMeta(match[1])) break;
    const candidate = next.slice(0, match.index).trim();
    if (!candidate) break;
    next = candidate;
  }

  return next || trimmed;
}

const SERVER_FALLBACK_PATTERNS: ReadonlyArray<{
  readonly pattern: RegExp;
  readonly quotaOrRateLimit: boolean;
}> = [
  {
    // oxlint-disable-next-line t3code/no-hardcoded-ui-han -- parses server-authored fallback notices from Orchestrator
    pattern: /^已从\s+(.+?)\s+自动切换到\s+(.+?)[。.]?$/,
    quotaOrRateLimit: false,
  },
  {
    // oxlint-disable-next-line t3code/no-hardcoded-ui-han -- parses server-authored fallback notices from Orchestrator
    pattern: /^(.+?)\s*额度已用完或触发限流，已自动切到\s+(.+?)[。.]?$/,
    quotaOrRateLimit: true,
  },
  {
    pattern:
      /^Quota or rate limit reached\.\s*Switched Codex accounts from\s+(.+?)\s+to\s+(.+?)\.?$/i,
    quotaOrRateLimit: true,
  },
  {
    pattern: /^Switched Codex accounts from\s+(.+?)\s+to\s+(.+?)\.?$/i,
    quotaOrRateLimit: false,
  },
];

export function parseServerFallbackSwitchNotice(
  message: string,
): ParsedFallbackSwitchNotice | null {
  const trimmed = message.trim();
  if (!trimmed) return null;
  for (const { pattern, quotaOrRateLimit } of SERVER_FALLBACK_PATTERNS) {
    const match = pattern.exec(trimmed);
    const from = match?.[1]?.trim();
    const to = match?.[2]?.trim();
    if (from && to) {
      return { from, to, quotaOrRateLimit };
    }
  }
  return null;
}

export function formatCodexQuotaSwitchNotice(
  input: ParsedFallbackSwitchNotice,
  t: (key: CodexSwitchCopyKey, values?: Readonly<Record<string, unknown>>) => string,
): string {
  return t(
    input.quotaOrRateLimit
      ? "Quota or rate limit reached. Switched Codex accounts from {from} to {to}."
      : "Switched Codex accounts from {from} to {to}.",
    {
      from: compactCodexAccountName(input.from),
      to: compactCodexAccountName(input.to),
    },
  );
}
