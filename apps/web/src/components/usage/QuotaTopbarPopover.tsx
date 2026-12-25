import { UsageSegments } from "./UsageSegments";
import { Toggle } from "../ui/toggle-group";
import { useGT, useMessages } from "gt-react";
import { formatUsageErrorForClient } from "@t3tools/shared/usageFormatCopy";
import { ProviderDriverKind, type ServerProviderUsageWindow } from "@t3tools/contracts";
import { paceRemainingPercent, remainingPercent } from "@t3tools/shared/usageLimits";
import {
  ArrowDownIcon,
  ArrowLeftIcon,
  ArrowLeftRightIcon,
  ArrowUpIcon,
  ArrowUpRightIcon,
  ChevronRightIcon,
  GlobeIcon,
  RefreshCwIcon,
  SlidersHorizontalIcon,
} from "lucide-react";
import { useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { usePrimarySettings } from "../../hooks/useSettings";
import { formatDateTimeTimestamp } from "../../timestampFormat";
import { useUiText } from "../../i18n/useUiText";
import { readUiLocale, uiText as copy, type UiLocale } from "~/i18n";
import { useCodexSwitchText } from "../../custom/i18n/codexSwitchText";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { PopoverPopup, PopoverTitle } from "../ui/popover";
import { Switch } from "../ui/switch";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import {
  CODEX_QUOTA_POOL_ID,
  SIDEBAR_QUOTA_CRITICAL_REMAINING_PERCENT,
  SIDEBAR_QUOTA_WARNING_REMAINING_PERCENT,
  codexPoolAuthSummary,
  hasQuotaDetails,
  orderAccountQuotaWindows,
  quotaBlockReason,
  quotaPins,
  quotaShownIds,
  quotaState,
  quotaWindow,
  resolveQuotaVisualTone,
  shortQuotaAccountLabel,
  sortQuotaAccounts,
  type CodexQuotaPool,
  type CustomApiBalanceProviderEntry,
  type QuotaAccount,
  type QuotaPreferences,
  type SidebarHttpQuotaCardItem,
  type SidebarQuotaCardItem,
  type SidebarQuotaSummaryRow,
} from "./quotaTopbarModel";
import { CustomApiBalanceList, useAutoCustomApiBalances } from "../../custom/CustomApiBalanceCard";
import styles from "./quotaTopbar.module.css";
import { useStableCallback } from "../../hooks/useStableCallback";
import { cn } from "../../lib/utils";
import {
  quotaPlanLabel,
  quotaWindowLabel,
  summaryQuotaWindowLabel,
} from "./usageQuotaPresentation";
import {
  quotaPanelText,
  useQuotaPanelText,
  type QuotaPanelTranslator,
} from "../../custom/i18n/quotaPanelText";
import {
  formatQuotaAccountIdentity,
  formatQuotaResetCountdown,
  resolveAccountUnavailableReason,
  type QuotaRemainingTone,
} from "./quotaPanelPresentation";

const QUOTA_ROUNDED_NUM_CLASS = "glimmer-num tabular-nums";

const POOL_BAR_TONE_CLASS: Record<QuotaRemainingTone, string> = {
  healthy: "bg-success",
  warning: "bg-warning",
  critical: "bg-destructive",
  unavailable: "bg-muted-foreground/35",
};

const POOL_TEXT_TONE_CLASS: Record<QuotaRemainingTone, string> = {
  healthy: "text-foreground",
  warning: "text-warning-foreground",
  critical: "text-destructive-foreground",
  unavailable: "text-muted-foreground",
};

const POOL_DOT_TONE_CLASS: Record<QuotaRemainingTone, string> = {
  healthy: "bg-success",
  warning: "bg-warning",
  critical: "bg-destructive",
  unavailable: "bg-muted-foreground/45",
};

const COMPACT_SESSION_LABEL_PATTERN = /^(?:session|5h|5[- ]hours?|five[- ]hours?|current window)$/i;
const COMPACT_WEEKLY_LABEL_PATTERN = /^(?:weekly|week|7d|7[- ]days?)$/i;
const COMPACT_MONTHLY_LABEL_PATTERN = /^(?:monthly|month|30d)$/i;
const ANTIGRAVITY_GEMINI_PREFIX_PATTERN = /^Gemini\s*·\s*/i;

function windowName(window: NonNullable<ReturnType<typeof quotaWindow>>, compact = false) {
  if (window.id === "3p-weekly") return copy("Claude/GPT shared · wk");
  if (compact && window.id.startsWith("gemini-")) {
    if (window.kind === "weekly" && /^Gemini\s*·\s*Weekly$/i.test(window.label)) {
      return quotaPanelText("Gemini · {window}", { window: copy("wk") });
    }
    if (
      window.kind === "session" &&
      window.windowDurationMins &&
      /^Gemini\s*·\s*(?:session|5h|5[- ]hours?|five[- ]hours?)$/i.test(window.label)
    ) {
      return quotaPanelText("Gemini · {window}", {
        window: copy("{count}h", { count: window.windowDurationMins / 60 }),
      });
    }
  }
  if (window.kind === "weekly" && /^(weekly|week)$/i.test(window.label))
    return copy(compact ? "wk" : "Weekly");
  if (window.kind === "monthly" && /^(monthly|month)$/i.test(window.label))
    return copy(compact ? "mo" : "Monthly");
  if (
    window.kind === "session" &&
    window.windowDurationMins &&
    /^(session|5h|5 hours?|five hour)$/i.test(window.label)
  )
    return copy("{count}h", { count: window.windowDurationMins / 60 });
  return quotaWindowLabel(window.label, readUiLocale() === "zh-CN");
}

function compactQuotaWindowLabel(
  usageWindow: ServerProviderUsageWindow,
  driver: string,
  locale: UiLocale,
  qt: QuotaPanelTranslator,
): string {
  const isAntigravity = driver === "antigravity";
  const isDefaultGemini =
    isAntigravity && ANTIGRAVITY_GEMINI_PREFIX_PATTERN.test(usageWindow.label);
  if (isAntigravity && !isDefaultGemini) {
    return usageWindow.id.startsWith("3p-")
      ? windowName(usageWindow, true)
      : quotaWindowLabel(usageWindow.label, locale === "zh-CN");
  }
  const raw = isDefaultGemini
    ? usageWindow.label.replace(ANTIGRAVITY_GEMINI_PREFIX_PATTERN, "").trim()
    : usageWindow.label.trim();
  if (usageWindow.kind === "session" && (COMPACT_SESSION_LABEL_PATTERN.test(raw) || raw === "")) {
    return summaryQuotaWindowLabel(usageWindow, qt);
  }
  if (usageWindow.kind === "weekly" && (COMPACT_WEEKLY_LABEL_PATTERN.test(raw) || raw === "")) {
    return qt("Weekly");
  }
  if (usageWindow.kind === "monthly" && (COMPACT_MONTHLY_LABEL_PATTERN.test(raw) || raw === "")) {
    return qt("Monthly");
  }
  return quotaWindowLabel(raw || usageWindow.label, locale === "zh-CN");
}

function shortHudWindowTag(window: ServerProviderUsageWindow): string {
  if (window.kind === "session") {
    const hours = window.windowDurationMins ? Math.round(window.windowDurationMins / 60) : 5;
    return `${hours}h`;
  }
  if (window.kind === "weekly") return copy("Weekly");
  if (window.kind === "monthly") return copy("Monthly");
  return quotaWindowLabel(window.label, readUiLocale() === "zh-CN");
}

function fullName(account: QuotaAccount) {
  return account.title === account.label ? account.label : `${account.title} · ${account.label}`;
}

function stateLabel(state: ReturnType<typeof quotaState>["state"]) {
  return state === "unknown"
    ? copy("Quota unavailable")
    : state === "reset"
      ? copy("Refresh due")
      : state === "stale"
        ? copy("Cached")
        : "";
}

function latestCheckedTimestamp(accounts: readonly QuotaAccount[]): number {
  return Math.max(...accounts.map((a) => Date.parse(a.limits?.checkedAt ?? "") || 0), 0);
}

function formatRelativeRefreshLabel(
  checkedMs: number,
  now: number,
  gt: ReturnType<typeof useGT>,
): string {
  if (!checkedMs || !Number.isFinite(checkedMs)) return "";
  const ageMs = Math.max(0, now - checkedMs);
  if (ageMs < 90_000) return gt("Just updated");
  if (ageMs < 60 * 60_000) {
    return gt("Updated {minutes}m ago", { minutes: Math.max(1, Math.floor(ageMs / 60_000)) });
  }
  const time = new Date(checkedMs).toLocaleTimeString(readUiLocale(), {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  return gt("Updated {time}", { time });
}

function poolWindowTone(percent: number | null): QuotaRemainingTone {
  if (percent === null || !Number.isFinite(percent)) return "unavailable";
  if (percent <= SIDEBAR_QUOTA_CRITICAL_REMAINING_PERCENT) return "critical";
  if (percent <= SIDEBAR_QUOTA_WARNING_REMAINING_PERCENT) return "warning";
  return "healthy";
}

function placeQuotaPopupOrigin(
  popup: HTMLElement | null,
  host: HTMLElement | null,
  origin: HTMLElement | null,
): boolean {
  const width = popup?.offsetWidth ?? 0;
  if (!popup || !host || !origin || !width) return false;
  // Measure the unscaled positioner wrapper so mid-transition scale() never shifts originX.
  const posRect = popup.parentElement?.getBoundingClientRect();
  const hostRect = host.getBoundingClientRect();
  const isPositioned =
    posRect !== undefined && posRect.width > 0 && (posRect.left > 0 || posRect.top > 0);
  const popLeft = isPositioned ? posRect.left : Math.max(0, hostRect.right - width);
  const originRect = origin.getBoundingClientRect();
  const x = Math.max(24, Math.min(width - 24, originRect.left + originRect.width / 2 - popLeft));
  popup.style.setProperty("transform-origin", `${Math.round(x)}px -16px`);
  return true;
}

function buildOverviewAccounts({
  accounts,
  codexPool,
  preferences,
  now,
  followedId,
}: {
  readonly accounts: readonly QuotaAccount[];
  readonly codexPool: CodexQuotaPool | null;
  readonly preferences: QuotaPreferences;
  readonly now: number;
  readonly followedId: string | null;
}): readonly QuotaAccount[] {
  const detailed = accounts.filter((account) => hasQuotaDetails(account) || account.failed);
  const list =
    codexPool && !detailed.some((account) => account.id === CODEX_QUOTA_POOL_ID)
      ? [...detailed, codexPool.account]
      : detailed;
  return sortQuotaAccounts(list, preferences, now, followedId);
}

function pickHudPrimaryWindow(
  account: QuotaAccount,
  windows: readonly ServerProviderUsageWindow[],
  preferences: QuotaPreferences,
): ServerProviderUsageWindow | null {
  if (windows.length === 0) return null;
  const wanted = preferences.windows[account.id];
  if (wanted) {
    const matched = windows.find((w) => `${w.kind}:${w.id}` === wanted);
    if (matched) return matched;
  }
  return windows.find((w) => w.kind === "session") ?? windows[0] ?? null;
}

function NameTip({ account, label }: { readonly account: QuotaAccount; readonly label?: string }) {
  const full = fullName(account);
  const shown = label ?? account.title;
  if (full === shown) {
    return <strong className={styles["qh-row-title"]}>{shown}</strong>;
  }
  return (
    <Tooltip>
      <TooltipTrigger render={<strong className={styles["qh-row-title"]} />}>
        {shown}
      </TooltipTrigger>
      <TooltipPopup side="top">{full}</TooltipPopup>
    </Tooltip>
  );
}

function pacePercentForWindow(
  usageWindow: ServerProviderUsageWindow | null | undefined,
  now: number,
): number | null {
  if (!usageWindow) return null;
  const resetAt =
    usageWindow.resetsAt === undefined ? Number.NaN : Date.parse(usageWindow.resetsAt);
  if (resetAt <= now) return null;
  return paceRemainingPercent(usageWindow, now);
}

function CodexPoolWindowBar({
  window: usageWindow,
  now,
  delayMs,
}: {
  readonly window: ServerProviderUsageWindow;
  readonly now: number;
  readonly delayMs: number;
}) {
  const { locale, t: qt } = useQuotaPanelText();
  const resetAt =
    usageWindow.resetsAt === undefined ? Number.NaN : Date.parse(usageWindow.resetsAt);
  const percent = resetAt <= now ? 100 : remainingPercent(usageWindow);
  const paceLeft = pacePercentForWindow(usageWindow, now);
  const tone = poolWindowTone(percent);
  const label = compactQuotaWindowLabel(usageWindow, "codex", locale, qt);
  const resetsIn = formatQuotaResetCountdown(usageWindow, now, qt, "row");
  return (
    <div className="flex flex-col gap-1 text-2xs leading-tight tabular-nums">
      <div className="flex min-w-0 items-baseline justify-between gap-2">
        <span className="min-w-0 truncate text-muted-foreground">{label}</span>
        <span className="flex shrink-0 items-baseline gap-1.5 whitespace-nowrap">
          <span className={cn("font-semibold", POOL_TEXT_TONE_CLASS[tone])}>{percent}%</span>
          {resetsIn ? <span className="text-muted-foreground">{resetsIn}</span> : null}
        </span>
      </div>
      <div className="flex w-full">
        <span
          className="quota-account-track quota-account-track-fluid"
          role="progressbar"
          aria-label={qt("{percent}% remaining", { percent })}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
        >
          <span
            className={cn("quota-account-fill", POOL_BAR_TONE_CLASS[tone])}
            style={
              {
                width: percent > 0 ? `max(3px, ${percent}%)` : "0%",
                "--quota-bar-delay": `${delayMs}ms`,
              } as CSSProperties
            }
          />
          {paceLeft !== null ? (
            <span
              aria-hidden
              data-usage-pace={paceLeft}
              className="quota-account-pace-tick"
              style={{ left: `${paceLeft}%` }}
            />
          ) : null}
        </span>
      </div>
    </div>
  );
}

function CodexPoolDetails({
  pool,
  now,
  expanded,
  onExpandedChange,
  showSummary = true,
}: {
  readonly pool: CodexQuotaPool;
  readonly now: number;
  readonly expanded: boolean;
  readonly onExpandedChange: (expanded: boolean) => void;
  readonly showSummary?: boolean;
}) {
  const t = useCodexSwitchText();
  const { t: qt } = useQuotaPanelText();
  const sortedAccounts = pool.accounts.toSorted((a, b) => {
    const aUnusable =
      Boolean(a.blocked) ||
      !pool.account.connected ||
      !a.available ||
      a.provider.usageLimits?.unavailable !== undefined ||
      a.exhausted;
    const bUnusable =
      Boolean(b.blocked) ||
      !pool.account.connected ||
      !b.available ||
      b.provider.usageLimits?.unavailable !== undefined ||
      b.exhausted;
    if (aUnusable !== bUnusable) return Number(aUnusable) - Number(bUnusable);
    return (
      Number(b.provider.instanceId === pool.activeInstanceId) -
      Number(a.provider.instanceId === pool.activeInstanceId)
    );
  });

  const poolAuthIssue = codexPoolAuthSummary(pool);
  const summaryWindows = pool.account.limits?.windows ?? [];
  const collapsible = sortedAccounts.length > 1;
  const showAccountList = !collapsible || expanded;

  const accountList = showAccountList ? (
    <ul className="flex flex-col gap-1">
      {sortedAccounts.map(
        (
          {
            provider,
            available,
            authIssue,
            blocked,
            windows,
            usingCredits,
            exhausted,
            resetCredits,
            inPool,
            needsRefresh,
          },
          index,
        ) => {
          const active = provider.instanceId === pool.activeInstanceId;
          const unavailable =
            !pool.account.connected ||
            !available ||
            provider.usageLimits?.unavailable !== undefined;
          const unusable = Boolean(authIssue) || Boolean(blocked) || unavailable || exhausted;
          const identity = formatQuotaAccountIdentity({
            displayName: provider.displayName,
            email: provider.auth.email,
            plan: provider.auth.label,
            driverLabel: "Codex",
            fallbackKey: provider.instanceId,
          });
          const minRemaining =
            !unusable && windows.length > 0
              ? Math.min(
                  ...windows.map((w) => {
                    const resetAt = w.resetsAt === undefined ? Number.NaN : Date.parse(w.resetsAt);
                    return resetAt <= now ? 100 : remainingPercent(w);
                  }),
                )
              : null;
          const dotTone = unusable ? "unavailable" : poolWindowTone(minRemaining);
          const resolvedUnavailable = resolveAccountUnavailableReason({
            limits: provider.usageLimits,
            authStatus: provider.auth.status,
            available: pool.account.connected && available,
            message: provider.message,
            unavailableReason: provider.unavailableReason,
          });
          const unusableReason = authIssue
            ? t(authIssue)
            : blocked
              ? t(blocked)
              : exhausted
                ? qt("Quota exhausted")
                : resolvedUnavailable
                  ? qt(resolvedUnavailable.key)
                  : t("Unavailable");
          const rawReasonDetail = resolvedUnavailable?.rawDetail;
          const rowDelay = `${Math.min(index, 7) * 28}ms`;
          const barDelay = 50 + Math.min(index, 7) * 28;

          return (
            <li
              key={provider.instanceId}
              className={cn(
                "quota-panel-reveal flex flex-col gap-1 rounded-lg border border-border/50 bg-muted/20 px-2.5 py-1.5 transition-[background-color,transform] duration-150 ease-out motion-reduce:transition-none",
                unusable ? "opacity-55" : "hover:bg-accent/55",
              )}
              style={{ "--quota-row-delay": rowDelay } as CSSProperties}
            >
              <div className="flex items-center gap-1.5">
                <span
                  className={cn("size-1.5 shrink-0 rounded-full", POOL_DOT_TONE_CLASS[dotTone])}
                  aria-hidden
                />
                <span className="min-w-0 truncate text-xs font-medium text-foreground">
                  {identity.name}
                </span>
                {identity.plan ? <span className="quota-plan-tag">{identity.plan}</span> : null}
                {resetCredits && !unusable ? (
                  <Tooltip>
                    <TooltipTrigger render={<span className="quota-credit-tag" />}>
                      {qt("Reset ×{count}", { count: resetCredits })}
                    </TooltipTrigger>
                    <TooltipPopup data-usage-portal side="top">
                      {qt("{count} reset credits available to refill quota early.", {
                        count: resetCredits,
                      })}
                    </TooltipPopup>
                  </Tooltip>
                ) : null}
                <span className="ms-auto flex shrink-0 items-center gap-1">
                  {active ? (
                    <Badge size="sm" variant="secondary">
                      {t("Primary account")}
                    </Badge>
                  ) : null}
                  {!inPool ? (
                    <Badge size="sm" variant="outline">
                      {t("Outside the pool")}
                    </Badge>
                  ) : null}
                  {unusable ? (
                    rawReasonDetail ? (
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <span
                              className={cn(
                                "text-2xs font-medium whitespace-nowrap",
                                authIssue || blocked || exhausted
                                  ? "text-destructive-foreground"
                                  : "text-muted-foreground",
                              )}
                            />
                          }
                        >
                          {unusableReason}
                        </TooltipTrigger>
                        <TooltipPopup data-usage-portal side="top">
                          {qt("Details: {reason}", { reason: rawReasonDetail })}
                        </TooltipPopup>
                      </Tooltip>
                    ) : (
                      <span
                        className={cn(
                          "text-2xs font-medium whitespace-nowrap",
                          authIssue || blocked || exhausted
                            ? "text-destructive-foreground"
                            : "text-muted-foreground",
                        )}
                      >
                        {unusableReason}
                      </span>
                    )
                  ) : usingCredits ? (
                    <Badge size="sm" variant="secondary">
                      {t("Using workspace credits")}
                    </Badge>
                  ) : null}
                </span>
              </div>
              {!unusable
                ? windows.map((window) => (
                    <CodexPoolWindowBar
                      key={window.id}
                      window={window}
                      now={now}
                      delayMs={barDelay}
                    />
                  ))
                : null}
              {!unusable && needsRefresh ? (
                <small className="text-2xs text-muted-foreground">{copy("Refresh due")}</small>
              ) : null}
              {!unusable && windows.length === 0 && !needsRefresh ? (
                <small className="text-2xs text-muted-foreground">{t("No quota data")}</small>
              ) : null}
            </li>
          );
        },
      )}
    </ul>
  ) : null;

  if (!collapsible) return accountList;

  return (
    <div className="flex flex-col gap-1.5">
      {showSummary ? (
        <div
          data-codex-pool-summary=""
          className="flex flex-col gap-1 rounded-lg border border-border/50 bg-muted/20 px-2.5 py-2"
        >
          {poolAuthIssue ? (
            <span className="text-xs font-medium text-destructive-foreground">
              {t(poolAuthIssue)}
            </span>
          ) : summaryWindows.length > 0 ? (
            summaryWindows.map((window, index) => (
              <CodexPoolWindowBar
                key={window.id}
                window={window}
                now={now}
                delayMs={30 + index * 25}
              />
            ))
          ) : (
            <span className="text-2xs text-muted-foreground">{t("No quota data")}</span>
          )}
        </div>
      ) : null}
      <button
        type="button"
        data-codex-pool-toggle=""
        aria-expanded={expanded}
        onClick={() => onExpandedChange(!expanded)}
        className="flex min-h-6 w-full cursor-pointer items-center gap-1 rounded-md px-1 text-xs font-medium text-muted-foreground outline-none transition-colors hover:bg-accent/60 hover:text-foreground focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <ChevronRightIcon
          aria-hidden
          className={cn(
            "size-3 shrink-0 transition-transform duration-150 ease-out motion-reduce:transition-none",
            expanded && "rotate-90",
          )}
        />
        <span>
          {expanded
            ? qt("Hide {count} accounts", { count: sortedAccounts.length })
            : qt("Show {count} accounts", { count: sortedAccounts.length })}
        </span>
      </button>
      {accountList}
    </div>
  );
}

function QuotaSettingsPanel({
  accounts,
  selected,
  pins,
  preferences,
  onChoose,
  onMove,
  onUpdate,
  onDone,
}: {
  readonly accounts: readonly QuotaAccount[];
  readonly selected: readonly QuotaAccount[];
  readonly pins: readonly string[];
  readonly preferences: QuotaPreferences;
  readonly onChoose: (id: string, checked: boolean) => void;
  readonly onMove: (id: string, delta: number) => void;
  readonly onUpdate: (patch: Partial<QuotaPreferences>) => void;
  readonly onDone: () => void;
}) {
  const t = useCodexSwitchText();
  return (
    <>
      <div className={styles["quota-list"]}>
        {[...selected, ...accounts.filter((a) => !selected.includes(a))].map((account) => {
          const checked = pins.includes(account.id),
            index = pins.indexOf(account.id),
            window = quotaWindow(account, preferences);
          const blocked = quotaBlockReason(account.limits);
          return (
            <div className={styles["quota-pick"]} key={account.id}>
              <Checkbox
                id={`quota-pin-${account.id}`}
                checked={checked}
                onCheckedChange={(value) => onChoose(account.id, value)}
              />
              <div className={styles["quota-pick-content"]}>
                <label htmlFor={`quota-pin-${account.id}`}>
                  <span className="sr-only">{copy("Pin ")}</span>
                  <ProviderInstanceIcon
                    driverKind={account.driver}
                    displayName={account.title}
                    className="size-4 shrink-0"
                    iconClassName="size-3.5"
                  />
                  <span className="min-w-0 flex-1">
                    {account.id === CODEX_QUOTA_POOL_ID ? (
                      <strong>{t("Codex smart account pool")}</strong>
                    ) : (
                      <NameTip account={account} />
                    )}
                    {account.id !== CODEX_QUOTA_POOL_ID ? (
                      <small>
                        {copy("Account ")}
                        {quotaPlanLabel(account.alias)}
                      </small>
                    ) : null}
                  </span>
                </label>
                {blocked ? (
                  <small>{t(blocked)}</small>
                ) : checked && account.limits?.windows.length ? (
                  <UsageSegments
                    aria-label={
                      copy("Quota window ") +
                      (account.alias ? `${account.title} · ${account.alias}` : account.title)
                    }
                    value={window ? [`${window.kind}:${window.id}`] : []}
                    onValueChange={(values) => {
                      if (values[0])
                        onUpdate({
                          windows: { ...preferences.windows, [account.id]: values[0] },
                        });
                    }}
                  >
                    {orderAccountQuotaWindows(account.driver, account.limits.windows).map((w) => (
                      <Toggle
                        key={`${w.kind}:${w.id}`}
                        value={`${w.kind}:${w.id}`}
                        aria-pressed={window === w}
                      >
                        {windowName(w)} · {Math.round(100 - w.usedPercent)}%
                      </Toggle>
                    ))}
                  </UsageSegments>
                ) : null}
              </div>
              {checked ? (
                <div className={styles["quota-order"]}>
                  <Button
                    variant="ghost-muted"
                    size="icon-xs"
                    disabled={index === 0}
                    aria-label={copy("Move up ") + account.title + " · " + account.alias}
                    onClick={() => onMove(account.id, -1)}
                  >
                    <ArrowUpIcon />
                  </Button>
                  <Button
                    variant="ghost-muted"
                    size="icon-xs"
                    disabled={index === pins.length - 1}
                    aria-label={copy("Move down ") + account.title + " · " + account.alias}
                    onClick={() => onMove(account.id, 1)}
                  >
                    <ArrowDownIcon />
                  </Button>
                </div>
              ) : null}
            </div>
          );
        })}
        {pins
          .filter((id) => !accounts.some((a) => a.id === id))
          .map((id) => (
            <div className={styles["quota-missing"]} key={id}>
              <span>{copy("Pinned account unavailable")}</span>
              <Button variant="ghost-muted" size="xs" onClick={() => onChoose(id, false)}>
                {copy("Unpin.")}
              </Button>
            </div>
          ))}
        {!accounts.length ? (
          <p className={styles["quota-empty"]}>
            {copy("Connect an environment to choose accounts.")}
          </p>
        ) : null}
      </div>
      <div className={styles["quota-name-setting"]}>
        <label htmlFor="quota-sort-remaining">{copy("Sort by remaining quota")}</label>
        <Switch
          id="quota-sort-remaining"
          size="sm"
          checked={preferences.sortByRemaining !== false}
          onCheckedChange={(value) => onUpdate({ sortByRemaining: value })}
        />
      </div>
      <div className={styles["quota-name-setting"]}>
        <label htmlFor="quota-follow-session">{copy("Follow the open thread's account")}</label>
        <Switch
          id="quota-follow-session"
          size="sm"
          checked={preferences.followSession !== false}
          onCheckedChange={(value) => onUpdate({ followSession: value })}
        />
      </div>
      <div className={styles["quota-panel-footer"]}>
        <span>{copy("Saved on this device")}</span>
        <Button size="sm" onClick={onDone}>
          {copy("Finish setup")}
        </Button>
      </div>
    </>
  );
}

function SidebarQuotaWindowRow({
  window: usageWindow,
  driver,
  now,
  delayMs,
}: {
  readonly window: ServerProviderUsageWindow;
  readonly driver: SidebarQuotaCardItem["driver"] | "custom";
  readonly now: number;
  readonly delayMs: number;
}) {
  const { locale, t: qt } = useQuotaPanelText();
  const resetAt =
    usageWindow.resetsAt === undefined ? Number.NaN : Date.parse(usageWindow.resetsAt);
  const percent = resetAt <= now ? 100 : remainingPercent(usageWindow);
  const paceLeft = pacePercentForWindow(usageWindow, now);
  const tone = poolWindowTone(percent);
  const barTone = resolveQuotaVisualTone({ remaining: percent });
  const label = compactQuotaWindowLabel(usageWindow, driver, locale, qt);
  const resetsIn = formatQuotaResetCountdown(usageWindow, now, qt, "row");
  return (
    <div
      data-sidebar-quota-window={`${usageWindow.kind}:${usageWindow.id}`}
      className="flex flex-col gap-1 text-2xs leading-tight tabular-nums"
    >
      <div className="flex min-w-0 items-baseline justify-between gap-2">
        <span data-sidebar-quota-window-label="" className="min-w-0 truncate text-muted-foreground">
          {label}
        </span>
        <span className="flex shrink-0 items-baseline gap-1.5 whitespace-nowrap">
          <span className={cn("font-semibold", POOL_TEXT_TONE_CLASS[tone])}>{percent}%</span>
          {resetsIn ? <span className="text-muted-foreground">{resetsIn}</span> : null}
        </span>
      </div>
      <span
        className={cn(styles["qh-bar-track"], "w-full")}
        role="progressbar"
        aria-label={qt("{percent}% remaining", { percent })}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
      >
        <span
          className={styles["qh-bar-fill"]}
          data-driver={driver}
          data-tone={barTone}
          style={
            {
              width: percent > 0 ? `max(3px, ${percent}%)` : "0%",
              "--quota-bar-delay": `${delayMs}ms`,
            } as CSSProperties
          }
        />
        {paceLeft !== null ? (
          <span
            aria-hidden
            data-usage-pace={paceLeft}
            className={styles["qh-pace-tick"]}
            style={{ left: `${paceLeft}%` }}
          />
        ) : null}
      </span>
    </div>
  );
}

function HttpQuotaCard({
  source,
  now,
}: {
  readonly source: SidebarHttpQuotaCardItem;
  readonly now: number;
}) {
  const text = useUiText();
  const messages = useMessages();
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const providerName = "Codex";
  return (
    <div
      role="group"
      aria-label={source.label}
      data-sidebar-quota-card={source.id}
      data-sidebar-quota-layout="compact"
      className="flex min-w-0 flex-col gap-1.5 py-2.5 first:pt-1 last:pb-1"
    >
      <div className="flex items-center gap-1.5">
        {source.magpieSummary ? (
          <ProviderInstanceIcon
            driverKind={ProviderDriverKind.make("codex")}
            displayName={providerName}
            showBadge={false}
            className="size-4 shrink-0"
            iconClassName="size-3.5"
          />
        ) : (
          <GlobeIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        )}
        <span className="min-w-0 wrap-anywhere text-xs font-medium text-foreground">
          {source.label}
        </span>
        {source.magpieSummary ? (
          <span className="text-2xs text-muted-foreground">{providerName}</span>
        ) : null}
        {source.accountCount > 1 ? (
          <span
            data-sidebar-quota-account-count=""
            className={cn(
              QUOTA_ROUNDED_NUM_CLASS,
              "ml-auto shrink-0 text-2xs font-medium text-muted-foreground",
            )}
          >
            {text("{count} accounts", { count: source.accountCount })}
          </span>
        ) : null}
      </div>
      {source.magpieSummary ? (
        <span className="text-2xs text-muted-foreground tabular-nums">{source.magpieSummary}</span>
      ) : null}
      {source.stale ? (
        <p role="status" className="text-2xs text-warning-foreground">
          {source.error ? `${text("Quota read failed")} · ` : null}
          {text("Last checked")}{" "}
          <time dateTime={source.checkedAt}>
            {formatDateTimeTimestamp(source.checkedAt, timestampFormat)}
          </time>
        </p>
      ) : null}
      {source.windows.length ? (
        source.windows.map((window, index) => (
          <SidebarQuotaWindowRow
            key={`${window.kind}:${window.id}`}
            window={window}
            driver="custom"
            now={now}
            delayMs={30 + index * 20}
          />
        ))
      ) : source.error ? (
        <p className="text-xs text-destructive-foreground">
          {formatUsageErrorForClient(source.error, messages)}
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">{text("No quota data")}</p>
      )}
    </div>
  );
}

export interface QuotaTopbarPopoverProps {
  readonly open: boolean;
  readonly accounts: readonly QuotaAccount[];
  readonly now: number;
  readonly preferences: QuotaPreferences;
  readonly onPreferences: (preferences: QuotaPreferences) => void;
  readonly onRefresh: (automatic: boolean) => void;
  readonly refreshing: boolean;
  readonly refreshFailed: boolean;
  readonly onUsage: () => void;
  readonly onClose: () => void;
  readonly current: { readonly environmentId: string; readonly instanceId: string } | null;
  readonly codexPool: CodexQuotaPool | null;
  readonly customApiBalanceProviders: readonly CustomApiBalanceProviderEntry[];
  readonly httpCards: readonly SidebarHttpQuotaCardItem[];
  readonly followedId: string | null;
  readonly initialExpandedId: string | null;
  readonly topbarRef: RefObject<HTMLDivElement | null>;
  readonly originRef: RefObject<HTMLElement | null>;
}

export function QuotaTopbarPopover({
  open,
  accounts,
  now,
  preferences,
  onPreferences,
  onRefresh,
  refreshing,
  refreshFailed,
  onUsage,
  onClose,
  current,
  codexPool,
  customApiBalanceProviders,
  httpCards,
  followedId,
  initialExpandedId,
  topbarRef,
  originRef,
}: QuotaTopbarPopoverProps) {
  const gt = useGT();
  const text = useUiText();
  const t = useCodexSwitchText();
  const { locale, t: qt } = useQuotaPanelText();
  const customBalances = useAutoCustomApiBalances(customApiBalanceProviders);
  const [prevOpen, setPrevOpen] = useState(open);
  const [view, setView] = useState<"overview" | "all" | "settings">("overview");
  const [expanded, setExpanded] = useState<string | null>(initialExpandedId);
  const [codexAccountsExpanded, setCodexAccountsExpanded] = useState(false);
  const [relayExpanded, setRelayExpanded] = useState(false);
  const [feedback, setFeedback] = useState("");
  const popupRef = useRef<HTMLDivElement>(null);

  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setView("overview");
      setExpanded(initialExpandedId);
      setCodexAccountsExpanded(false);
      setFeedback("");
    } else {
      setCodexAccountsExpanded(false);
    }
  }

  const syncPopupOrigin = useStableCallback(() =>
    placeQuotaPopupOrigin(
      popupRef.current,
      topbarRef.current,
      originRef.current ?? topbarRef.current,
    ),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the popup DOM node's transform-origin aligned with the capsule trigger
  useLayoutEffect(() => {
    if (!open) {
      syncPopupOrigin();
      return;
    }
    let frame = 0;
    const retry = { left: 6 };
    const place = () => {
      if (!syncPopupOrigin() && retry.left > 0) {
        retry.left -= 1;
        frame = requestAnimationFrame(place);
      }
    };
    place();
    return () => cancelAnimationFrame(frame);
  }, [open, syncPopupOrigin]);

  const pins = quotaPins(preferences, accounts);
  const shown = quotaShownIds(preferences, accounts, current);
  const selected = sortQuotaAccounts(
    shown.ids.flatMap((id) => accounts.find((a) => a.id === id) ?? []),
    preferences,
    now,
    shown.followedId,
  ).slice(0, 4);

  const update = (patch: Partial<QuotaPreferences>) => onPreferences({ ...preferences, ...patch });
  const choose = (id: string, checked: boolean) => {
    if (checked && pins.length >= 4) {
      setFeedback(copy("Unpin an item before adding a fifth."));
      return;
    }
    setFeedback("");
    update({ pins: checked ? [...pins, id] : pins.filter((pin) => pin !== id), pinsEdited: true });
  };
  const move = (id: string, delta: number) => {
    const next = [...pins],
      index = next.indexOf(id),
      target = index + delta;
    if (index < 0 || target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target]!, next[index]!];
    update({ pins: next, pinsEdited: true, sortByRemaining: false });
  };

  const overviewCandidates = buildOverviewAccounts({
    accounts,
    codexPool,
    preferences,
    now,
    followedId,
  });
  const displayAccounts =
    view === "all" ? sortQuotaAccounts(accounts, preferences, now, followedId) : overviewCandidates;
  const latestCheckedMs = latestCheckedTimestamp(
    displayAccounts.filter((account) => account.id !== CODEX_QUOTA_POOL_ID),
  );
  const retry = refreshFailed || httpCards.some((card) => card.stale || card.error);
  const relativeUpdated = retry ? "" : formatRelativeRefreshLabel(latestCheckedMs, now, gt);

  return (
    <PopoverPopup
      ref={popupRef}
      anchor={topbarRef}
      initialFocus={popupRef}
      sideOffset={8}
      data-usage-portal
      data-liquid-quota-popup=""
      align="end"
      width="md"
      padding="compact"
      keepMounted
      touchBackdrop
    >
      <div className={styles["quota-panel"]}>
        <div className={styles["qh-head"]}>
          <div className={styles["qh-head-left"]}>
            {view !== "overview" ? (
              <Button
                variant="ghost-muted"
                size="icon-xs"
                aria-label={copy("Back to quotas")}
                onClick={() => {
                  setView("overview");
                  setFeedback("");
                }}
              >
                <ArrowLeftIcon />
              </Button>
            ) : null}
            <PopoverTitle>
              {view === "settings"
                ? copy("Pinned quotas")
                : view === "all"
                  ? copy("All quotas")
                  : gt("Live quota & reset countdown")}
            </PopoverTitle>
          </div>
          {view === "settings" ? (
            <span className={styles["quota-counter"]}>{pins.length} / 4</span>
          ) : (
            <div className={styles["qh-head-right"]}>
              {refreshing ? <span className={styles["qh-sub"]}>{text("Refreshing…")}</span> : null}
              {relativeUpdated ? <span className={styles["qh-sub"]}>{relativeUpdated}</span> : null}
              <Button
                variant="ghost-muted"
                size={retry ? "xs" : "icon-xs"}
                disabled={refreshing || (customBalances.checking && !retry)}
                aria-label={retry ? text("Retry") : copy("Refresh quotas")}
                onClick={() => {
                  onRefresh(false);
                  customBalances.refresh();
                }}
              >
                <RefreshCwIcon />
                {retry ? text("Retry") : null}
              </Button>
            </div>
          )}
        </div>

        {view !== "settings" && refreshFailed ? (
          <button
            type="button"
            role="status"
            className="mt-2 w-full rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-left text-xs text-destructive hover:bg-destructive/15"
            onClick={() => onRefresh(false)}
          >
            {text("Quota refresh failed; keeping previous data.")}
          </button>
        ) : null}

        {view === "settings" ? (
          <QuotaSettingsPanel
            accounts={accounts}
            selected={selected}
            pins={pins}
            preferences={preferences}
            onChoose={choose}
            onMove={move}
            onUpdate={update}
            onDone={() => setView("overview")}
          />
        ) : (
          <>
            <div className={styles["quota-list"]} data-quota-list="">
              {httpCards.map((source) => (
                <HttpQuotaCard key={source.id} source={source} now={now} />
              ))}
              {displayAccounts.map((account) => {
                if (account.id === CODEX_QUOTA_POOL_ID && codexPool) {
                  const poolAuthIssue = codexPoolAuthSummary(codexPool);
                  const poolWindows = codexPool.account.limits?.windows ?? [];
                  const primaryPoolWindow = pickHudPrimaryWindow(
                    codexPool.account,
                    poolWindows,
                    preferences,
                  );
                  const primaryPoolStatus = quotaState(codexPool.account, primaryPoolWindow, now);
                  const poolTone = resolveQuotaVisualTone({
                    remaining: primaryPoolStatus.remaining,
                    state: primaryPoolStatus.state,
                    hasError: Boolean(poolAuthIssue),
                  });
                  const poolReset = primaryPoolWindow
                    ? formatQuotaResetCountdown(primaryPoolWindow, now, qt, "header")
                    : null;
                  const isMultiCodex = codexPool.accounts.length >= 2;
                  const headingText = isMultiCodex
                    ? gt(
                        "Codex pool ({count, plural, one {{count} account} other {{count} accounts}})",
                        { count: codexPool.accounts.length },
                      )
                    : primaryPoolWindow
                      ? gt("{provider} · {window} window", {
                          provider: "Codex",
                          window: shortHudWindowTag(primaryPoolWindow),
                        })
                      : "Codex";
                  const extraWindows = poolWindows.filter((w) => w !== primaryPoolWindow);
                  const rightStat = poolAuthIssue
                    ? t(poolAuthIssue)
                    : primaryPoolStatus.remaining !== null
                      ? `${primaryPoolStatus.remaining}%${poolReset ? ` · ${poolReset}` : ""}`
                      : t("No quota data");
                  const primaryPoolPaceLeft =
                    !isMultiCodex &&
                    primaryPoolStatus.state !== "stale" &&
                    primaryPoolStatus.state !== "reset"
                      ? pacePercentForWindow(primaryPoolWindow, now)
                      : null;
                  return (
                    <div
                      key={account.id}
                      className={styles["qh-account"]}
                      data-focused={expanded === account.id || undefined}
                      role="group"
                      aria-label={t("Codex smart account pool")}
                    >
                      {isMultiCodex ? (
                        <button
                          type="button"
                          className={styles["qh-row-title-btn"]}
                          aria-expanded={codexAccountsExpanded}
                          onClick={() => setCodexAccountsExpanded((value) => !value)}
                        >
                          <strong className={styles["qh-row-title"]}>{headingText}</strong>
                          <span className={styles["qh-row-stat"]} data-tone={poolTone}>
                            {rightStat}
                          </span>
                        </button>
                      ) : (
                        <div className={styles["qh-row-top"]}>
                          <strong className={styles["qh-row-title"]}>{headingText}</strong>
                          <span className={styles["qh-row-stat"]} data-tone={poolTone}>
                            {rightStat}
                          </span>
                        </div>
                      )}
                      <span
                        className={styles["qh-bar-track"]}
                        data-quota-window=""
                        role="progressbar"
                        aria-label={qt("{percent}% remaining", {
                          percent: primaryPoolStatus.remaining ?? 0,
                        })}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={primaryPoolStatus.remaining ?? 0}
                      >
                        <span
                          className={styles["qh-bar-fill"]}
                          data-driver="codex"
                          data-tone={poolTone}
                          style={{
                            width:
                              primaryPoolStatus.remaining !== null &&
                              primaryPoolStatus.remaining > 0
                                ? `max(3px, ${primaryPoolStatus.remaining}%)`
                                : "0%",
                          }}
                        />
                        {primaryPoolPaceLeft !== null ? (
                          <span
                            aria-hidden
                            data-usage-pace={primaryPoolPaceLeft}
                            className={styles["qh-pace-tick"]}
                            style={{ left: `${primaryPoolPaceLeft}%` }}
                          />
                        ) : null}
                      </span>
                      {extraWindows.length > 0 ? (
                        <div className={styles["qh-sub-windows"]}>
                          {extraWindows.map((extra) => {
                            const left = Math.max(
                              0,
                              Math.min(100, Math.round(100 - extra.usedPercent)),
                            );
                            const extraTone = resolveQuotaVisualTone({ remaining: left });
                            const extraReset = formatQuotaResetCountdown(extra, now, qt, "row");
                            const extraPaceLeft =
                              !isMultiCodex &&
                              primaryPoolStatus.state !== "stale" &&
                              primaryPoolStatus.state !== "reset"
                                ? pacePercentForWindow(extra, now)
                                : null;
                            return (
                              <div
                                key={`${extra.kind}:${extra.id}`}
                                className={styles["qh-sub-window"]}
                                data-quota-window=""
                              >
                                <span className={styles["qh-sub-window-label"]}>
                                  {compactQuotaWindowLabel(extra, "codex", locale, qt)}
                                </span>
                                <span className={styles["qh-bar-track"]}>
                                  <span
                                    className={styles["qh-bar-fill"]}
                                    data-driver="codex"
                                    data-tone={extraTone}
                                    style={{ width: left > 0 ? `max(3px, ${left}%)` : "0%" }}
                                  />
                                  {extraPaceLeft !== null ? (
                                    <span
                                      aria-hidden
                                      data-usage-pace={extraPaceLeft}
                                      className={styles["qh-pace-tick"]}
                                      style={{ left: `${extraPaceLeft}%` }}
                                    />
                                  ) : null}
                                </span>
                                <span className={styles["qh-sub-window-pct"]} data-tone={extraTone}>
                                  {left}%
                                </span>
                                <span className={styles["qh-sub-window-reset"]}>
                                  {extraReset ?? ""}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      ) : null}
                      {isMultiCodex ? (
                        <CodexPoolDetails
                          pool={codexPool}
                          now={now}
                          expanded={codexAccountsExpanded}
                          onExpandedChange={setCodexAccountsExpanded}
                          showSummary={false}
                        />
                      ) : null}
                    </div>
                  );
                }

                const blocked = quotaBlockReason(account.limits);
                const rawWindows =
                  account.limits?.unavailable?.reason === "unsupported"
                    ? []
                    : (account.limits?.windows ?? []);
                const windows = orderAccountQuotaWindows(account.driver, rawWindows);
                const primaryWin = pickHudPrimaryWindow(account, windows, preferences);
                const primaryStatus = quotaState(account, primaryWin, now);
                const primaryTone = resolveQuotaVisualTone({
                  remaining: primaryStatus.remaining,
                  state: primaryStatus.state,
                  blocked: Boolean(blocked),
                });
                const displayName = shortQuotaAccountLabel(account);
                const rowHeading = primaryWin
                  ? gt("{provider} · {window} window", {
                      provider: displayName,
                      window: shortHudWindowTag(primaryWin),
                    })
                  : displayName;
                const primaryReset = primaryWin
                  ? formatQuotaResetCountdown(primaryWin, now, qt, "header")
                  : null;
                const statText = blocked
                  ? t(blocked)
                  : primaryStatus.remaining === null
                    ? account.failed
                      ? copy("Quota read failed")
                      : stateLabel(primaryStatus.state)
                    : primaryStatus.state === "stale"
                      ? `${primaryStatus.remaining}% · ${copy("Cached")}`
                      : primaryStatus.state === "reset"
                        ? `${primaryStatus.remaining}% · ${copy("Refresh due")}`
                        : `${primaryStatus.remaining}%${primaryReset ? ` · ${primaryReset}` : ""}`;
                const extraWindows = windows.filter((w) => w !== primaryWin);
                const primaryPaceLeft =
                  primaryStatus.state !== "stale" && primaryStatus.state !== "reset"
                    ? pacePercentForWindow(primaryWin, now)
                    : null;
                const note = !account.connected
                  ? copy("Offline · showing cached data")
                  : account.failed
                    ? copy("Probe failed; showing cached data")
                    : "";

                return (
                  <div
                    className={styles["qh-account"]}
                    data-focused={expanded === account.id || undefined}
                    key={account.id}
                    role="group"
                    aria-label={copy("{provider} · {plan} quota", {
                      provider: fullName(account),
                      plan: quotaPlanLabel(account.alias),
                    })}
                  >
                    <div className={styles["qh-row-top"]}>
                      <NameTip account={account} label={rowHeading} />
                      <span className={styles["qh-row-stat"]} data-tone={primaryTone}>
                        {statText}
                      </span>
                    </div>
                    {primaryWin && !blocked && primaryStatus.remaining !== null ? (
                      <span
                        className={styles["qh-bar-track"]}
                        data-quota-window=""
                        role="progressbar"
                        aria-label={qt("{percent}% remaining", {
                          percent: primaryStatus.remaining,
                        })}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={primaryStatus.remaining}
                      >
                        <span
                          className={styles["qh-bar-fill"]}
                          data-driver={account.driver}
                          data-tone={primaryTone}
                          style={{
                            width:
                              primaryStatus.remaining > 0
                                ? `max(3px, ${primaryStatus.remaining}%)`
                                : "0%",
                          }}
                        />
                        {primaryPaceLeft !== null ? (
                          <span
                            aria-hidden
                            data-usage-pace={primaryPaceLeft}
                            className={styles["qh-pace-tick"]}
                            style={{ left: `${primaryPaceLeft}%` }}
                          />
                        ) : null}
                      </span>
                    ) : null}
                    {!blocked && extraWindows.length > 0 ? (
                      <div className={styles["qh-sub-windows"]}>
                        {extraWindows.map((w) => {
                          const left = Math.max(0, Math.min(100, Math.round(100 - w.usedPercent)));
                          const wTone = resolveQuotaVisualTone({
                            remaining: left,
                            state: primaryStatus.state,
                          });
                          const wReset = formatQuotaResetCountdown(w, now, qt, "row");
                          const wPaceLeft =
                            primaryStatus.state !== "stale" && primaryStatus.state !== "reset"
                              ? pacePercentForWindow(w, now)
                              : null;
                          return (
                            <div
                              className={styles["qh-sub-window"]}
                              key={`${w.kind}:${w.id}`}
                              data-quota-window=""
                            >
                              <span className={styles["qh-sub-window-label"]}>
                                {compactQuotaWindowLabel(w, account.driver, locale, qt)}
                              </span>
                              <span className={styles["qh-bar-track"]}>
                                <span
                                  className={styles["qh-bar-fill"]}
                                  data-driver={account.driver}
                                  data-tone={wTone}
                                  style={{ width: left > 0 ? `max(3px, ${left}%)` : "0%" }}
                                />
                                {wPaceLeft !== null ? (
                                  <span
                                    aria-hidden
                                    data-usage-pace={wPaceLeft}
                                    className={styles["qh-pace-tick"]}
                                    style={{ left: `${wPaceLeft}%` }}
                                  />
                                ) : null}
                              </span>
                              <span className={styles["qh-sub-window-pct"]} data-tone={wTone}>
                                {left}%
                              </span>
                              <span className={styles["qh-sub-window-reset"]}>{wReset ?? ""}</span>
                            </div>
                          );
                        })}
                      </div>
                    ) : null}
                    {note ? <span className={styles["qh-note"]}>{note}</span> : null}
                  </div>
                );
              })}
              {!displayAccounts.length &&
              customApiBalanceProviders.length === 0 &&
              httpCards.length === 0 ? (
                <p className={styles["quota-empty"]}>
                  {accounts.length
                    ? copy("Choose pinned accounts in settings.")
                    : copy("No quota sources yet. Connect or refresh to check.")}
                </p>
              ) : null}
            </div>

            {customApiBalanceProviders.length > 0 ? (
              <div className={styles["qh-relay-section"]} data-quota-relay-footer="">
                <button
                  type="button"
                  className={styles["qh-relay-trigger"]}
                  aria-expanded={relayExpanded || displayAccounts.length === 0}
                  onClick={() => setRelayExpanded((value) => !value)}
                >
                  <span className={styles["qh-relay-label"]}>
                    <ChevronRightIcon
                      aria-hidden="true"
                      className={cn(
                        "size-3 shrink-0 transition-transform duration-150 motion-reduce:transition-none",
                        (relayExpanded || displayAccounts.length === 0) && "rotate-90",
                      )}
                    />
                    <span className="truncate">
                      {customBalances.siteNames ?? gt("Relay balance (custom API)")}
                    </span>
                  </span>
                  <span className={styles["qh-bal"]} data-quota-relay-total="">
                    {customBalances.totalAmount ?? (customBalances.checking ? "…" : "–")}
                  </span>
                </button>
                {relayExpanded || displayAccounts.length === 0 ? (
                  <CustomApiBalanceList providers={customApiBalanceProviders} bordered={false} />
                ) : null}
              </div>
            ) : null}

            <div className={styles["quota-panel-footer"]}>
              <div className="flex min-w-0 flex-wrap items-center gap-1">
                <Button variant="ghost-muted" size="xs" onClick={() => setView("settings")}>
                  <SlidersHorizontalIcon />
                  {copy("Customize")}
                </Button>
                {accounts.length > overviewCandidates.length || view === "all" ? (
                  <Button
                    variant="ghost-muted"
                    size="xs"
                    onClick={() => setView(view === "all" ? "overview" : "all")}
                  >
                    {view === "all"
                      ? copy("Pinned.")
                      : copy("All {count} sources", { count: accounts.length })}
                  </Button>
                ) : null}
              </div>
              <Button
                variant="ghost-muted"
                size="xs"
                className="ms-auto"
                onClick={() => {
                  onClose();
                  onUsage();
                }}
              >
                <span>{copy("Full usage and costs")}</span>
                <ArrowUpRightIcon aria-hidden />
              </Button>
            </div>
          </>
        )}
        {feedback ? (
          <p className={styles["quota-feedback"]} role="status">
            {feedback}
          </p>
        ) : null}
      </div>
    </PopoverPopup>
  );
}

export interface SidebarQuotaSummaryPopoverProps {
  readonly open: boolean;
  readonly rows: readonly SidebarQuotaSummaryRow[];
  readonly cards: readonly SidebarQuotaCardItem[];
  readonly httpCards: readonly SidebarHttpQuotaCardItem[];
  readonly customApiBalanceProviders: readonly CustomApiBalanceProviderEntry[];
  readonly customBalancesChecking: boolean;
  readonly onRefreshCustomBalances: () => void;
  readonly settingsAccounts: readonly QuotaAccount[];
  readonly canCustomize: boolean;
  readonly preferences: QuotaPreferences | undefined;
  readonly onPreferences: ((preferences: QuotaPreferences) => void) | undefined;
  readonly current: { readonly environmentId: string; readonly instanceId: string } | null;
  readonly now: number;
  readonly onOpenChange: (open: boolean) => void;
  readonly onRefresh: (automatic: boolean) => void;
  readonly refreshing: boolean;
  readonly onOpenUsage: () => void;
  readonly updatedLabel: string | undefined;
  readonly side: "top" | "bottom" | "left" | "right";
  readonly align: "start" | "center" | "end";
  readonly refreshFailed: boolean | undefined;
  readonly cardRef: RefObject<HTMLDivElement | null>;
}

export function SidebarQuotaSummaryPopover({
  open,
  rows,
  cards,
  httpCards,
  customApiBalanceProviders,
  customBalancesChecking,
  onRefreshCustomBalances,
  settingsAccounts,
  canCustomize,
  preferences,
  onPreferences,
  current,
  now,
  onOpenChange,
  onRefresh,
  refreshing,
  onOpenUsage,
  updatedLabel,
  side,
  align,
  refreshFailed,
  cardRef,
}: SidebarQuotaSummaryPopoverProps) {
  const messages = useMessages();
  const gt = useGT();
  const text = useUiText();
  const t = useCodexSwitchText();
  const [prevOpen, setPrevOpen] = useState(open);
  const [view, setView] = useState<"overview" | "all" | "settings">("overview");
  const [feedback, setFeedback] = useState("");
  const [codexAccountsExpanded, setCodexAccountsExpanded] = useState(false);

  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setView("overview");
      setFeedback("");
    } else {
      setCodexAccountsExpanded(false);
    }
  }

  const pins = preferences ? quotaPins(preferences, settingsAccounts) : [];
  const shown = preferences
    ? quotaShownIds(preferences, settingsAccounts, current)
    : { ids: [] as string[], followedId: null };
  const selectedForSettings = preferences
    ? sortQuotaAccounts(
        shown.ids.flatMap((id) => settingsAccounts.find((a) => a.id === id) ?? []),
        preferences,
        now,
        shown.followedId,
      ).slice(0, 4)
    : [];

  const updatePreferences = (patch: Partial<QuotaPreferences>) => {
    if (!preferences || !onPreferences) return;
    onPreferences({ ...preferences, ...patch });
  };
  const choosePin = (id: string, checked: boolean) => {
    if (!preferences || !onPreferences) return;
    if (checked && pins.length >= 4) {
      setFeedback(copy("Unpin an item before adding a fifth."));
      return;
    }
    setFeedback("");
    updatePreferences({
      pins: checked ? [...pins, id] : pins.filter((pin) => pin !== id),
      pinsEdited: true,
    });
  };
  const movePin = (id: string, delta: number) => {
    if (!preferences || !onPreferences) return;
    const next = [...pins],
      index = next.indexOf(id),
      target = index + delta;
    if (index < 0 || target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target]!, next[index]!];
    updatePreferences({ pins: next, pinsEdited: true, sortByRemaining: false });
  };

  const missingRows = rows.filter(
    (row) =>
      !cards.some((card) => card.id === row.id) && !httpCards.some((card) => card.id === row.id),
  );
  const shownIdsSet = new Set(shown.ids);
  const overviewCards =
    view === "overview" && preferences?.pinsEdited
      ? cards.filter((card) => shownIdsSet.has(card.id))
      : cards;
  const overviewMissingRows =
    view === "overview" && preferences?.pinsEdited
      ? missingRows.filter((row) => shownIdsSet.has(row.id))
      : missingRows;
  const coveredAccountIds = new Set([
    ...overviewCards.map((card) => card.id),
    ...overviewMissingRows.map((row) => row.id),
  ]);
  const extraAllAccounts =
    view === "all" ? settingsAccounts.filter((account) => !coveredAccountIds.has(account.id)) : [];
  const hasHiddenSources = settingsAccounts.some((account) => !coveredAccountIds.has(account.id));
  const retry = refreshFailed || httpCards.some((card) => card.stale || card.error);
  const hasPopoverCards =
    overviewCards.length > 0 ||
    overviewMissingRows.length > 0 ||
    extraAllAccounts.length > 0 ||
    httpCards.length > 0 ||
    customApiBalanceProviders.length > 0;

  return (
    <PopoverPopup
      anchor={cardRef}
      side={side}
      align={align}
      sideOffset={8}
      width="md"
      className="w-[348px] max-w-[calc(100vw-24px)]"
      padding="compact"
      data-usage-portal
      data-sidebar-quota-popup=""
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          {view !== "overview" ? (
            <Button
              variant="ghost-muted"
              size="icon-xs"
              aria-label={copy("Back to quotas")}
              onClick={() => {
                setView("overview");
                setFeedback("");
              }}
            >
              <ArrowLeftIcon />
            </Button>
          ) : null}
          <PopoverTitle>
            {view === "settings"
              ? copy("Pinned quotas")
              : view === "all"
                ? copy("All quotas")
                : gt("Live quota & reset countdown")}
          </PopoverTitle>
        </div>
        {view === "settings" ? (
          <span className={styles["quota-counter"]}>{pins.length} / 4</span>
        ) : (
          <div className="flex shrink-0 items-center gap-1.5">
            {refreshing ? (
              <span className="text-2xs text-muted-foreground" role="status">
                {text("Refreshing…")}
              </span>
            ) : null}
            {updatedLabel ? (
              <span className="truncate text-2xs text-muted-foreground tabular-nums">
                {updatedLabel}
              </span>
            ) : null}
            <Button
              variant="ghost-muted"
              size={retry ? "xs" : "icon-xs"}
              disabled={refreshing || (customBalancesChecking && !retry)}
              aria-label={retry ? text("Retry") : copy("Refresh quotas")}
              title={retry ? text("Retry") : copy("Refresh quotas")}
              onClick={() => {
                onRefresh(false);
                onRefreshCustomBalances();
              }}
            >
              <RefreshCwIcon />
              {retry ? text("Retry") : null}
            </Button>
          </div>
        )}
      </div>

      {view === "settings" && preferences ? (
        <div className={cn(styles["quota-panel"], "mt-2")}>
          <QuotaSettingsPanel
            accounts={settingsAccounts}
            selected={selectedForSettings}
            pins={pins}
            preferences={preferences}
            onChoose={choosePin}
            onMove={movePin}
            onUpdate={updatePreferences}
            onDone={() => setView("overview")}
          />
          {feedback ? (
            <p className={styles["quota-feedback"]} role="status">
              {feedback}
            </p>
          ) : null}
        </div>
      ) : (
        <>
          {refreshFailed ? (
            <button
              type="button"
              role="status"
              className="mt-2 w-full rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-left text-xs text-destructive hover:bg-destructive/15"
              onClick={() => onRefresh(false)}
            >
              {text("Quota refresh failed; keeping previous data.")}
            </button>
          ) : null}
          <div className="mt-2 flex max-h-80 flex-col divide-y divide-border overflow-x-hidden overflow-y-auto pr-0.5">
            {hasPopoverCards ? (
              <>
                {httpCards.map((source) => (
                  <HttpQuotaCard key={source.id} source={source} now={now} />
                ))}
                {overviewCards.map((card, cardIndex) => {
                  const row = rows.find(({ id }) => id === card.id);
                  const isMultiCodex = card.isCodexPool && (card.totalCount ?? 0) >= 2;
                  const displayTitle =
                    isMultiCodex && card.codexPoolEnabled
                      ? t("Codex smart account pool")
                      : card.title;
                  const codexThresholdLabel =
                    isMultiCodex && card.codexPoolEnabled
                      ? card.codexPoolThreshold === 100
                        ? t("When quota runs out")
                        : `${t("Switch threshold")} ${card.codexPoolThreshold ?? 90}%`
                      : null;
                  return (
                    <div
                      key={card.id}
                      data-sidebar-quota-card={card.id}
                      data-sidebar-quota-layout="compact"
                      className="flex flex-col gap-1.5 py-2.5 first:pt-1 last:pb-1"
                    >
                      <div className="flex items-center gap-1.5">
                        <ProviderInstanceIcon
                          driverKind={card.driver}
                          displayName={displayTitle}
                          className="size-4 shrink-0"
                          iconClassName="size-3.5"
                        />
                        <span className="min-w-0 truncate text-xs font-medium text-foreground">
                          {displayTitle}
                        </span>
                        <span className="ml-auto flex shrink-0 items-center gap-1.5">
                          {codexThresholdLabel ? (
                            <span className="inline-flex items-center gap-1 text-2xs font-medium text-muted-foreground tabular-nums">
                              <ArrowLeftRightIcon aria-hidden className="size-2.5" />
                              <span>{codexThresholdLabel}</span>
                            </span>
                          ) : null}
                          {isMultiCodex ? (
                            <span
                              className={cn(
                                QUOTA_ROUNDED_NUM_CLASS,
                                "text-xs font-medium text-muted-foreground",
                              )}
                            >
                              {card.usableCount ?? 0}/{card.totalCount ?? 0}
                            </span>
                          ) : null}
                        </span>
                      </div>

                      {card.authIssue ? (
                        <p className="text-xs font-medium text-destructive-foreground">
                          {t(card.authIssue)}
                        </p>
                      ) : card.blocked ? (
                        <p className="text-xs font-medium text-destructive-foreground">
                          {t(card.blocked as Parameters<typeof t>[0])}
                        </p>
                      ) : row?.probeFailed ? (
                        <p className="text-xs text-muted-foreground">
                          {text("Quota read failed")} ·{" "}
                          {formatUsageErrorForClient(row.statusMessage ?? "", messages)}
                        </p>
                      ) : card.windows.length > 0 ? (
                        <div className="flex flex-col gap-1.5">
                          {card.windows.map((entry, windowIndex) => (
                            <SidebarQuotaWindowRow
                              key={`${entry.kind}:${entry.id}`}
                              window={entry.window}
                              driver={card.driver}
                              now={now}
                              delayMs={30 + (cardIndex * 2 + windowIndex) * 20}
                            />
                          ))}
                        </div>
                      ) : (
                        <p className="text-xs text-muted-foreground">{t("No quota data")}</p>
                      )}
                      {card.codexPool && (isMultiCodex || row?.probeFailed) ? (
                        <div className="pt-0.5">
                          <CodexPoolDetails
                            pool={card.codexPool}
                            now={now}
                            expanded={codexAccountsExpanded}
                            onExpandedChange={setCodexAccountsExpanded}
                            showSummary={false}
                          />
                        </div>
                      ) : null}
                    </div>
                  );
                })}
                {overviewMissingRows.map((row) => (
                  <div key={row.id} className="flex flex-col gap-1 py-2">
                    <span className="text-xs font-medium">{row.shortLabel}</span>
                    <span className="text-xs text-muted-foreground">
                      {row.statusMessage
                        ? formatUsageErrorForClient(row.statusMessage, messages)
                        : text("No quota data")}
                    </span>
                  </div>
                ))}
                {extraAllAccounts.map((account) => (
                  <div
                    key={account.id}
                    data-sidebar-quota-card={account.id}
                    className="flex flex-col gap-1 py-2.5 first:pt-1 last:pb-1"
                  >
                    <div className="flex items-center gap-1.5">
                      <ProviderInstanceIcon
                        driverKind={account.driver}
                        displayName={account.title}
                        className="size-4 shrink-0"
                        iconClassName="size-3.5"
                      />
                      <span className="min-w-0 truncate text-xs font-medium text-foreground">
                        {shortQuotaAccountLabel(account)}
                      </span>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {account.failed ? copy("Quota read failed") : copy("Quota unavailable")}
                    </p>
                  </div>
                ))}
                {customApiBalanceProviders.length > 0 ? (
                  <div className="py-2.5 first:pt-1 last:pb-1">
                    <CustomApiBalanceList providers={customApiBalanceProviders} bordered={false} />
                  </div>
                ) : null}
              </>
            ) : (
              <p className="px-1 py-4 text-center text-xs text-muted-foreground">
                {settingsAccounts.length > 0
                  ? copy("Choose pinned accounts in settings.")
                  : copy("No quota sources yet. Connect or refresh to check.")}
              </p>
            )}
          </div>

          <div className={cn(styles["quota-panel-footer"], "mt-2.5")}>
            {canCustomize ? (
              <div className="flex min-w-0 flex-wrap items-center gap-1">
                <Button variant="ghost-muted" size="xs" onClick={() => setView("settings")}>
                  <SlidersHorizontalIcon />
                  {copy("Customize")}
                </Button>
                {hasHiddenSources || view === "all" ? (
                  <Button
                    variant="ghost-muted"
                    size="xs"
                    onClick={() => setView(view === "all" ? "overview" : "all")}
                  >
                    {view === "all"
                      ? copy("Pinned.")
                      : copy("All {count} sources", { count: settingsAccounts.length })}
                  </Button>
                ) : null}
              </div>
            ) : null}
            <Button
              variant="ghost-muted"
              size="xs"
              className="ms-auto"
              onClick={() => {
                onOpenChange(false);
                setCodexAccountsExpanded(false);
                onOpenUsage();
              }}
            >
              <span>{copy("Full usage and costs")}</span>
              <ArrowUpRightIcon aria-hidden />
            </Button>
          </div>
        </>
      )}
    </PopoverPopup>
  );
}
