import type { UsageLimitSourceSnapshot } from "@t3tools/contracts";
import {
  magpieQuotaSummary,
  workBuddyQuotaAccount,
  workBuddyQuotaSummary,
} from "@t3tools/shared/usageLimits";
import {
  formatQuotaCreditBalance,
  workBuddyCreditWindowLabel,
} from "@t3tools/shared/usageLimitsCopy";
import type { MessageResolver } from "~/i18n/messages";

export function buildHttpQuotaSourceCardModel(
  source: UsageLimitSourceSnapshot,
  locale?: string,
  messages?: MessageResolver,
) {
  const account = workBuddyQuotaAccount(source);
  const credits = account && workBuddyQuotaSummary(account);
  if (!credits) {
    const summary = magpieQuotaSummary(source)?.summary;
    const counts = summary?.match(/\d+/g)?.map(Number);
    return {
      pool: counts ? { available: counts[0]!, total: counts[1]! } : null,
      pending: counts?.[2] ?? 0,
      creditWindows: null,
      creditTotal: null,
      accountCount: source.quotaAccounts?.length,
    };
  }

  const format = new Intl.NumberFormat(locale);
  return {
    pool: null,
    accountCount: credits.accountCount,
    pending: credits.pendingCount,
    creditTotal: format.format(credits.remaining),
    creditWindows: credits.windows.map((window) => ({
      window,
      key: `${window.kind}:${window.id}`,
      label: workBuddyCreditWindowLabel(window, messages),
      remaining: window.remainingPercent,
      balanceLabel: window.balance
        ? formatQuotaCreditBalance(window.balance, format, messages)
        : undefined,
    })),
  };
}
