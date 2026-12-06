import {
  isCodexQuotaPoolEligibleProvider,
  type ModelSelection,
  type ProviderInstanceId,
  type RunId,
  type ServerProvider,
} from "@t3tools/contracts";
import {
  type CodexQuotaPoolTranslator,
  codexQuotaPoolText,
  TRAILING_PARENS_RE,
  isPlanOrSpeedMeta,
  compactCodexAccountName,
} from "./codexQuotaPoolText";

export type CodexQuotaSwitchReason = "quota_or_rate_limit" | "threshold";

export interface CodexQuotaSwitchNotice {
  readonly id: string;
  readonly fromAccountName: string;
  readonly toAccountName: string;
  readonly fromInstanceId: ProviderInstanceId | null;
  readonly toInstanceId: ProviderInstanceId | null;
  readonly reason: CodexQuotaSwitchReason;
  readonly rawMessage?: string | undefined;
}

export interface CodexQuotaSwitchRunLike {
  readonly id: RunId | string;
  readonly ordinal: number;
  readonly status?: string | undefined;
  readonly providerInstanceId: ProviderInstanceId;
  readonly modelSelection?: ModelSelection | undefined;
  readonly providerFallbackOfRunId?: RunId | string | undefined;
  readonly codexQuotaPoolFromInstanceId?: ProviderInstanceId | undefined;
}

export interface CodexQuotaSwitchTurnItemLike {
  readonly id?: string | undefined;
  readonly type: string;
  readonly runId?: RunId | string | null | undefined;
  readonly message?: string | undefined;
}

export interface CodexQuotaSwitchMessageLike {
  readonly id: string;
  readonly role?: string | undefined;
  readonly text?: string | undefined;
  readonly message?: string | undefined;
}

export interface ExtractCodexQuotaSwitchNoticeInput {
  readonly runs?: ReadonlyArray<CodexQuotaSwitchRunLike> | undefined;
  readonly turnItems?: ReadonlyArray<CodexQuotaSwitchTurnItemLike> | undefined;
  readonly messages?: ReadonlyArray<CodexQuotaSwitchMessageLike> | undefined;
  readonly providers?: ReadonlyArray<ServerProvider> | undefined;
  readonly currentModelSelection?: ModelSelection | null | undefined;
}

export interface ParsedCodexSwitchMessage {
  readonly from: string;
  readonly to: string;
  readonly quotaOrRateLimit: boolean;
}

const MODEL_SLUG_ONLY_RE = /^[a-z0-9][a-z0-9._:/-]*$/i;

const QUOTA_OR_RATE_LIMIT_RE = /额度|限流|quota|rate[\s_-]*limit|429/i;

const CODEX_SWITCH_PATTERNS: ReadonlyArray<{
  readonly pattern: RegExp;
  readonly quotaOrRateLimit: boolean;
}> = [
  {
    pattern: /^(.+?)\s*额度已用完或触发限流，已自动切到\s+(.+?)[。.]?$/,
    quotaOrRateLimit: true,
  },
  {
    pattern: /^已从\s+(.+?)\s+自动切换到\s+(.+?)[。.]?$/,
    quotaOrRateLimit: false,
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

export function parseCodexQuotaSwitchMessage(message: string): ParsedCodexSwitchMessage | null {
  const trimmed = message.trim();
  if (!trimmed) return null;
  // Capacity switches on model slugs belong to ModelFallbackBanner, not account switches.
  if (trimmed.includes("当前满载或限流")) return null;
  for (const { pattern, quotaOrRateLimit } of CODEX_SWITCH_PATTERNS) {
    const match = pattern.exec(trimmed);
    const from = match?.[1]?.trim();
    const to = match?.[2]?.trim();
    if (!from || !to || from === to) continue;
    // Skip bare model-slug switches like "gpt-6.2-sol" -> "gpt-6.1-terra".
    if (
      !quotaOrRateLimit &&
      MODEL_SLUG_ONLY_RE.test(from) &&
      MODEL_SLUG_ONLY_RE.test(to) &&
      !/^codex(?:$|[-_.:])/i.test(from) &&
      !/^codex(?:$|[-_.:])/i.test(to)
    ) {
      continue;
    }
    // Skip cross-provider model notices with model parentheses like "A（m1）-> B（m2）" when models differ.
    const fromParen = TRAILING_PARENS_RE.exec(from)?.[1]?.trim();
    const toParen = TRAILING_PARENS_RE.exec(to)?.[1]?.trim();
    if (
      fromParen &&
      toParen &&
      !isPlanOrSpeedMeta(fromParen) &&
      !isPlanOrSpeedMeta(toParen) &&
      fromParen !== toParen
    ) {
      continue;
    }
    return {
      from: compactCodexAccountName(from),
      to: compactCodexAccountName(to),
      quotaOrRateLimit,
    };
  }
  return null;
}

export function extractLatestCodexQuotaSwitchNotice(
  input: ExtractCodexQuotaSwitchNoticeInput,
): CodexQuotaSwitchNotice | null {
  const { runs, turnItems, messages, providers } = input;
  const providerById = new Map(
    (providers ?? []).map((provider) => [provider.instanceId, provider]),
  );

  if (runs && runs.length > 0) {
    const runById = new Map<string, CodexQuotaSwitchRunLike>();
    let latestRun: CodexQuotaSwitchRunLike | null = null;
    for (const run of runs) {
      runById.set(String(run.id), run);
      if (run.status === "queued") continue;
      if (latestRun === null || run.ordinal > latestRun.ordinal) {
        latestRun = run;
      }
    }
    if (latestRun !== null) {
      const failedRun =
        latestRun.providerFallbackOfRunId !== undefined
          ? runById.get(String(latestRun.providerFallbackOfRunId))
          : undefined;
      const fromInstanceId =
        failedRun?.providerInstanceId ?? latestRun.codexQuotaPoolFromInstanceId;
      if (fromInstanceId !== undefined && fromInstanceId !== latestRun.providerInstanceId) {
        const fromProvider = providerById.get(fromInstanceId);
        const toProvider = providerById.get(latestRun.providerInstanceId);
        const isCodexPair =
          latestRun.codexQuotaPoolFromInstanceId !== undefined
            ? (fromProvider === undefined || isCodexQuotaPoolEligibleProvider(fromProvider)) &&
              (toProvider === undefined || isCodexQuotaPoolEligibleProvider(toProvider))
            : fromProvider !== undefined &&
              toProvider !== undefined &&
              isCodexQuotaPoolEligibleProvider(fromProvider) &&
              isCodexQuotaPoolEligibleProvider(toProvider);
        const modelChanged =
          failedRun?.modelSelection?.model !== undefined &&
          latestRun.modelSelection?.model !== undefined &&
          failedRun.modelSelection.model !== latestRun.modelSelection.model;
        if (isCodexPair && !modelChanged) {
          let rawMessage: string | undefined;
          if (turnItems) {
            for (const item of turnItems) {
              if (
                item.type === "system_notice" &&
                String(item.runId ?? "") === String(latestRun.id) &&
                item.message
              ) {
                rawMessage = item.message;
                break;
              }
            }
          }
          const quotaOrRateLimit =
            failedRun !== undefined ||
            (rawMessage !== undefined && QUOTA_OR_RATE_LIMIT_RE.test(rawMessage));
          return {
            id: `codex-quota-switch:run:${latestRun.id}`,
            fromAccountName: compactCodexAccountName(
              fromProvider?.displayName ?? fromProvider?.auth.email ?? fromInstanceId,
            ),
            toAccountName: compactCodexAccountName(
              toProvider?.displayName ?? toProvider?.auth.email ?? latestRun.providerInstanceId,
            ),
            fromInstanceId,
            toInstanceId: latestRun.providerInstanceId,
            reason: quotaOrRateLimit ? "quota_or_rate_limit" : "threshold",
            ...(rawMessage ? { rawMessage } : {}),
          };
        }
      }
      return null;
    }
  }

  const currentProvider =
    input.currentModelSelection?.instanceId !== undefined
      ? providerById.get(input.currentModelSelection.instanceId)
      : undefined;
  if (currentProvider !== undefined && !isCodexQuotaPoolEligibleProvider(currentProvider)) {
    return null;
  }

  if (turnItems && turnItems.length > 0) {
    for (let i = turnItems.length - 1; i >= 0; i--) {
      const item = turnItems[i];
      if (!item || item.type !== "system_notice" || !item.message) continue;
      const parsed = parseCodexQuotaSwitchMessage(item.message);
      if (!parsed) continue;
      return {
        id: item.id
          ? `codex-quota-switch:item:${item.id}`
          : `codex-quota-switch:item:${i}:${parsed.from}:${parsed.to}`,
        fromAccountName: parsed.from,
        toAccountName: parsed.to,
        fromInstanceId: null,
        toInstanceId: input.currentModelSelection?.instanceId ?? null,
        reason: parsed.quotaOrRateLimit ? "quota_or_rate_limit" : "threshold",
        rawMessage: item.message,
      };
    }
  }

  if (messages && messages.length > 0) {
    for (let i = messages.length - 1; i >= 0; i--) {
      const message = messages[i];
      const text = message?.message ?? message?.text;
      if (!message || !text) continue;
      const parsed = parseCodexQuotaSwitchMessage(text);
      if (!parsed) continue;
      return {
        id: `codex-quota-switch:msg:${message.id}`,
        fromAccountName: parsed.from,
        toAccountName: parsed.to,
        fromInstanceId: null,
        toInstanceId: input.currentModelSelection?.instanceId ?? null,
        reason: parsed.quotaOrRateLimit ? "quota_or_rate_limit" : "threshold",
        rawMessage: text,
      };
    }
  }

  return null;
}

export function isCodexQuotaSwitchNoticeActive(
  notice: CodexQuotaSwitchNotice | null,
  currentModelSelection?: ModelSelection | null,
  dismissedNoticeId?: string | null,
): notice is CodexQuotaSwitchNotice {
  if (notice === null) return false;
  if (
    dismissedNoticeId !== null &&
    dismissedNoticeId !== undefined &&
    dismissedNoticeId === notice.id
  ) {
    return false;
  }
  if (
    currentModelSelection !== null &&
    currentModelSelection !== undefined &&
    notice.toInstanceId !== null &&
    currentModelSelection.instanceId !== notice.toInstanceId
  ) {
    return false;
  }
  return true;
}

export function formatCodexQuotaSwitchBannerCopy(
  notice: CodexQuotaSwitchNotice,
  t: CodexQuotaPoolTranslator = codexQuotaPoolText,
): {
  readonly title: string;
  readonly detail: string;
  readonly dismissLabel: string;
} {
  return {
    title: t("Switched to {to}", { to: notice.toAccountName }),
    detail:
      notice.reason === "quota_or_rate_limit"
        ? t("{from} reached quota or rate limit", { from: notice.fromAccountName })
        : t("{from} reached switch threshold", { from: notice.fromAccountName }),
    dismissLabel: t("Dismiss Codex switch notice"),
  };
}
