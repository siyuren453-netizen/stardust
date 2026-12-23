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
    const magpie = magpieQuotaSummary(source);
    const available = typeof magpie?.availableCount === "number" ? magpie.availableCount : null;
    const total = typeof magpie?.totalCount === "number" ? magpie.totalCount : null;
    const pending = typeof magpie?.pendingCount === "number" ? magpie.pendingCount : null;
    const summary = magpie?.summary;
    const counts = summary?.match(/\d+/g)?.map(Number);
    const [fallbackAvailable, fallbackTotal, fallbackPending] = counts ?? [];
    return {
      pool:
        available !== null && total !== null
          ? { available, total }
          : fallbackAvailable !== undefined && fallbackTotal !== undefined
            ? { available: fallbackAvailable, total: fallbackTotal }
            : null,
      pending: pending ?? fallbackPending ?? 0,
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
