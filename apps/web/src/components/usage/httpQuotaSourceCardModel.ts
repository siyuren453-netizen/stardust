import type { UsageLimitSourceSnapshot } from "@t3tools/contracts";
import {
  magpieQuotaSummary,
  workBuddyQuotaAccount,
  workBuddyQuotaSummary,
} from "@t3tools/shared/usageLimits";
import {
  formatQuotaCreditBalance,
  formatWorkBuddyQuotaSummary,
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
  if (!credits) return { summary: magpieQuotaSummary(source)?.summary, creditWindows: null };

  const format = new Intl.NumberFormat(locale);
  return {
    summary: formatWorkBuddyQuotaSummary(credits, format, messages),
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
