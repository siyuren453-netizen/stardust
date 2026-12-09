import { UsageSegments } from "./UsageSegments";
import { Toggle } from "../ui/toggle-group";
import { useGT, useLocale, useMessages } from "gt-react";
import { formatUsageErrorForClient } from "@t3tools/shared/usageFormatCopy";
import { useAtomValue } from "@effect/atom-react";
import { type ServerProviderUsageWindow } from "@t3tools/contracts";
import { collectHttpQuotaSources, remainingPercent } from "@t3tools/shared/usageLimits";
import {
  ArrowDownIcon,
  ArrowLeftIcon,
  ArrowLeftRightIcon,
  ArrowUpIcon,
  ArrowUpRightIcon,
  ChartNoAxesColumnIcon,
  ChevronRightIcon,
  GaugeIcon,
  GlobeIcon,
  RefreshCwIcon,
  SlidersHorizontalIcon,
} from "lucide-react";
import { use, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { useUiText } from "../../i18n/useUiText";
import { useNavigate, useParams } from "@tanstack/react-router";
import { resolveThreadProviderStack } from "@t3tools/client-runtime/state/models";
import { useQuietThreadShell } from "../../state/entities";
import { useConnectedEnvironmentIds } from "../../state/environments";
import { resolveThreadRouteRef } from "../../threadRoutes";
import { readUiLocale, uiText as copy, type UiLocale } from "~/i18n";
import { useCodexSwitchText } from "../../custom/i18n/codexSwitchText";
import { environmentPresentations } from "../../state/presentation";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../ui/popover";
import { Switch } from "../ui/switch";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import {
  CODEX_QUOTA_POOL_ID,
  DEFAULT_QUOTA_PREFERENCES,
  QUOTA_PREFERENCES_KEY,
  QuotaPreferencesSchema,
  QUOTA_TOPBAR_FRESH_MS,
  QUOTA_TOPBAR_REFRESH_MS,
  SIDEBAR_QUOTA_CRITICAL_REMAINING_PERCENT,
  SIDEBAR_QUOTA_WARNING_REMAINING_PERCENT,
  buildSidebarHttpQuotaCards,
  buildSidebarQuotaCards,
  buildSidebarQuotaSummaryRows,
  codexPoolAuthSummary,
  codexQuotaPool,
  collectCustomApiBalanceProviders,
  createQuotaTopbarSelector,
  hasQuotaDetails,
  isCodexPoolMemberAccount,
  mergeCodexQuotaPins,
  migrateQuotaPreferences,
  orderAccountQuotaWindows,
  quotaBlockReason,
  pinnedQuotaIdentity,
  quotaPins,
  quotaShownIds,
  quotaState,
  quotaWindow,
  resolveQuotaVisualTone,
  selectQuotaTopbarCapsuleAccounts,
  selectQuotaTopbarPrimaryAccount,
  shortQuotaAccountLabel,
  sortQuotaAccounts,
  summarizeHttpQuotaSource,
  type CodexQuotaPool,
  type CustomApiBalanceProviderEntry,
  type QuotaAccount,
  type QuotaPreferences,
  type QuotaTopbarCapsuleItem,
  type QuotaVisualTone,
  type SidebarHttpQuotaCardItem,
  type SidebarQuotaCardItem,
  type SidebarQuotaHealthLevel,
  type SidebarQuotaSummaryRow,
} from "./quotaTopbarModel";
import { CustomApiBalanceList, useAutoCustomApiBalances } from "../../custom/CustomApiBalanceCard";
import styles from "./quotaTopbar.module.css";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useIsMobile } from "../../hooks/useMediaQuery";
import { KeepAliveHiddenContext } from "../chat/backgroundThread";
import { useQuotaRefresh } from "./useQuotaRefresh";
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
import { Badge } from "../ui/badge";
import { primaryEnvironmentIdAtom } from "../../state/primaryEnvironment";

const RING_RADIUS = 5;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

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

const COMPACT_SESSION_LABEL_PATTERN = /^(?:session|5h|5[- ]hours?|five[- ]hours?|current window)$/i;
const COMPACT_WEEKLY_LABEL_PATTERN = /^(?:weekly|week|7d|7[- ]days?)$/i;
const COMPACT_MONTHLY_LABEL_PATTERN = /^(?:monthly|month|30d)$/i;
const ANTIGRAVITY_GEMINI_PREFIX_PATTERN = /^Gemini\s*·\s*/i;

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
    return copy("{hours}h", { hours });
  }
  if (window.kind === "weekly") return copy("Weekly");
  if (window.kind === "monthly") return copy("Monthly");
  return quotaWindowLabel(window.label, readUiLocale() === "zh-CN");
}

function computeWindowElapsedPercent(
  usageWindow: ServerProviderUsageWindow,
  now: number,
): number | null {
  if (!usageWindow.resetsAt) return null;
  const resetAt = Date.parse(usageWindow.resetsAt);
  if (!Number.isFinite(resetAt)) return null;
  const durationMins =
    usageWindow.windowDurationMins ??
    (usageWindow.kind === "session"
      ? 300
      : usageWindow.kind === "weekly"
        ? 10_080
        : usageWindow.kind === "monthly"
          ? 43_200
          : null);
  if (!durationMins || durationMins <= 0) return null;
  const durationMs = durationMins * 60_000;
  const remainingMs = Math.max(0, Math.min(durationMs, resetAt - now));
  return Math.round(((durationMs - remainingMs) / durationMs) * 100);
}

function computeWindowPace(usageWindow: ServerProviderUsageWindow, now: number) {
  const resetAt =
    usageWindow.resetsAt === undefined ? Number.NaN : Date.parse(usageWindow.resetsAt);
  const usedPercent =
    resetAt <= now ? 0 : Math.max(0, Math.min(100, Math.round(usageWindow.usedPercent)));
  const elapsedPercent = computeWindowElapsedPercent(usageWindow, now);
  const isPaceOver =
    (elapsedPercent !== null && usedPercent > elapsedPercent + 5 && usedPercent >= 25) ||
    usedPercent >= 85;
  return { usedPercent, elapsedPercent, isPaceOver };
}

function fullName(account: QuotaAccount) {
  return account.title === account.label ? account.label : `${account.title} · ${account.label}`;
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

function QuotaRingGauge({
  driver,
  remaining,
  tone,
}: {
  readonly driver: QuotaAccount["driver"];
  readonly remaining: number | null;
  readonly tone: QuotaVisualTone;
}) {
  const clamped = remaining === null ? 0 : Math.max(0, Math.min(100, remaining));
  const dashOffset = RING_CIRCUMFERENCE * (1 - clamped / 100);
  return (
    <svg
      className={styles["qs-ring"]}
      width="13"
      height="13"
      viewBox="0 0 14 14"
      aria-hidden="true"
      data-quota-ring=""
      data-driver={driver}
      data-tone={tone}
    >
      <circle
        className={styles["qs-ring-track"]}
        cx="7"
        cy="7"
        r={RING_RADIUS}
        fill="none"
        strokeWidth="2.2"
      />
      {clamped > 0 ? (
        <circle
          className={styles["qs-ring-fill"]}
          cx="7"
          cy="7"
          r={RING_RADIUS}
          fill="none"
          strokeWidth="2.2"
          strokeDasharray={RING_CIRCUMFERENCE}
          strokeDashoffset={dashOffset}
          strokeLinecap={clamped < 100 ? "round" : "butt"}
          transform="rotate(-90 7 7)"
        />
      ) : null}
    </svg>
  );
}

/** The popup's open settle duration; deferred refresh runs after it settles. */
const QUOTA_OPEN_SETTLE_MS = 320;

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

function poolWindowTone(percent: number | null): QuotaRemainingTone {
  if (percent === null || !Number.isFinite(percent)) return "unavailable";
  if (percent <= SIDEBAR_QUOTA_CRITICAL_REMAINING_PERCENT) return "critical";
  if (percent <= SIDEBAR_QUOTA_WARNING_REMAINING_PERCENT) return "warning";
  return "healthy";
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

function poolRemaining(account: QuotaAccount, kind: "session" | "weekly") {
  const window = account.limits?.windows.find((candidate) => candidate.kind === kind);
  const value = window ? remainingPercent(window) : null;
  return value === null ? "–" : `${value}%`;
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

function buildCapsuleItemAriaLabel(
  item: QuotaTopbarCapsuleItem,
  t: ReturnType<typeof useCodexSwitchText>,
): string {
  if (item.account.id === CODEX_QUOTA_POOL_ID) {
    return item.poolAuthIssue
      ? `${t("Codex smart account pool")} · ${t(item.poolAuthIssue)}`
      : `${t("Codex smart account pool")} · ${t("5 hours")} ${poolRemaining(item.account, "session")} · ${t("This week")} ${poolRemaining(item.account, "weekly")}`;
  }
  if (item.blocked) {
    return `${fullName(item.account)} · ${t(item.blocked)}`;
  }
  const checkedAt = Date.parse(item.account.limits?.checkedAt ?? "");
  const readTime =
    item.state === "stale" && Number.isFinite(checkedAt)
      ? ` ${new Date(checkedAt).toLocaleTimeString(readUiLocale(), { hour: "2-digit", minute: "2-digit" })}`
      : "";
  return copy("{provider} · {plan} · {window} · {state}{time} · {remaining}%", {
    provider: fullName(item.account),
    plan: quotaPlanLabel(item.account.alias),
    window: item.window ? windowName(item.window) : "",
    state: stateLabel(item.state),
    time: readTime,
    remaining: item.remaining === null ? "–" : item.remaining,
  });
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

export function QuotaTopbarView({
  accounts: reportedAccounts,
  now,
  preferences,
  onPreferences,
  onRefresh,
  refreshing = false,
  onUsage,
  onOpenChange,
  current = null,
  codexPool = null,
  customApiBalanceProviders = [],
  httpSources = [],
  openOnHover = false,
}: {
  readonly accounts: readonly QuotaAccount[];
  readonly now: number;
  readonly preferences: QuotaPreferences;
  readonly onPreferences: (preferences: QuotaPreferences) => void;
  readonly onRefresh: (automatic: boolean) => void;
  readonly refreshing?: boolean;
  readonly onUsage: () => void;
  readonly onOpenChange?: (open: boolean) => void;
  /** The open thread's provider instance, whose login is shown first while following is on. */
  readonly current?: { readonly environmentId: string; readonly instanceId: string } | null;
  readonly codexPool?: CodexQuotaPool | null;
  readonly customApiBalanceProviders?: readonly CustomApiBalanceProviderEntry[];
  readonly httpSources?: ReturnType<typeof collectHttpQuotaSources>;
  readonly openOnHover?: boolean;
}) {
  const messages = useMessages();
  const gt = useGT();
  const text = useUiText();
  const t = useCodexSwitchText();
  const { locale, t: qt } = useQuotaPanelText();
  const customBalances = useAutoCustomApiBalances(customApiBalanceProviders);
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<"overview" | "all" | "settings">("overview");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [codexAccountsExpanded, setCodexAccountsExpanded] = useState(false);
  const [relayExpanded, setRelayExpanded] = useState(false);
  const [feedback, setFeedback] = useState("");
  const topbarRef = useRef<HTMLDivElement>(null);
  const originRef = useRef<HTMLElement | null>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const refreshTimerRef = useRef<number | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the deferred open-refresh timeout on unmount
  useEffect(
    () => () => {
      if (refreshTimerRef.current !== null) window.clearTimeout(refreshTimerRef.current);
    },
    [],
  );
  const applyTransformOrigin = (originEl?: HTMLElement | null): boolean =>
    placeQuotaPopupOrigin(
      popupRef.current,
      topbarRef.current,
      originEl ?? originRef.current ?? topbarRef.current,
    );
  const syncPopupOrigin = useStableCallback(() => applyTransformOrigin());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the popup DOM node's transform-origin aligned with the capsule trigger
  useLayoutEffect(() => {
    if (!open) return;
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

  const accounts = reportedAccounts.map((account) => pinnedQuotaIdentity(account, preferences));
  const pins = quotaPins(preferences, accounts);
  const shown = quotaShownIds(preferences, accounts, current);
  const primary = selectQuotaTopbarPrimaryAccount({ accounts, preferences, current, now });
  const capsuleItems = selectQuotaTopbarCapsuleAccounts({
    accounts,
    preferences,
    current,
    codexPool,
    now,
    limit: 3,
  });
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

  const handleOpenChange = (next: boolean) => {
    if (!next) {
      applyTransformOrigin();
      setCodexAccountsExpanded(false);
    }
    setOpen(next);
    onOpenChange?.(next);
    if (next) {
      setView("overview");
      setExpanded(primary?.account.id ?? capsuleItems[0]?.account.id ?? null);
      setCodexAccountsExpanded(false);
      setFeedback("");
      if (refreshTimerRef.current !== null) window.clearTimeout(refreshTimerRef.current);
      refreshTimerRef.current = window.setTimeout(() => {
        refreshTimerRef.current = null;
        onRefresh(true);
      }, QUOTA_OPEN_SETTLE_MS);
    }
  };

  const followedId = primary?.account.id ?? shown.followedId;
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
  const relativeUpdated = formatRelativeRefreshLabel(latestCheckedMs, now, gt);
  const triggerAriaLabel =
    capsuleItems.length > 0
      ? capsuleItems.map((item) => buildCapsuleItemAriaLabel(item, t)).join(" · ")
      : copy("View quotas");

  return (
    <div
      ref={topbarRef}
      className={styles["quota-topbar"]}
      data-quota-topbar=""
      data-names={preferences.showNames}
      data-has-chips={capsuleItems.length > 0 || undefined}
    >
      <Popover open={open} onOpenChange={handleOpenChange}>
        <PopoverTrigger
          openOnHover={openOnHover}
          delay={240}
          closeDelay={180}
          render={
            <button
              type="button"
              className={styles["quota-strip-btn"]}
              data-quota-capsule-trigger=""
              aria-label={triggerAriaLabel}
              onClick={(event) => {
                originRef.current = event.currentTarget;
                applyTransformOrigin(event.currentTarget);
              }}
            />
          }
        >
          {capsuleItems.length > 0 ? (
            capsuleItems.map((item) => {
              const isAlertText = Boolean(item.poolAuthIssue || item.blocked);
              return (
                <span
                  key={item.account.id}
                  className={styles["qs-item"]}
                  data-quota-id={item.account.id}
                  data-quota-driver={item.account.driver}
                  data-current={item.followed || undefined}
                  data-low={item.tone === "warning" || undefined}
                  data-critical={item.tone === "critical" || undefined}
                  data-stale={item.state !== "current" || undefined}
                >
                  <span className={styles["qs-icon"]} data-quota-capsule-icon="" aria-hidden="true">
                    <ProviderInstanceIcon
                      driverKind={item.account.driver}
                      displayName={item.account.title}
                      className="size-[13px] shrink-0"
                      iconClassName="size-[13px]"
                    />
                  </span>
                  <span className={styles["qs-name"]} data-quota-capsule-label="">
                    {item.displayName}
                  </span>
                  <QuotaRingGauge
                    driver={item.account.driver}
                    remaining={item.remaining}
                    tone={item.tone}
                  />
                  {item.window && item.remaining !== null && !isAlertText ? (
                    <span data-quota-capsule-window="">
                      {summaryQuotaWindowLabel(item.window, qt)}
                    </span>
                  ) : null}
                  <span className={styles["qs-val"]} data-tone={item.tone}>
                    {isAlertText ? (
                      "!"
                    ) : item.remaining !== null ? (
                      <span>{item.remaining}%</span>
                    ) : (
                      "–"
                    )}
                  </span>
                </span>
              );
            })
          ) : (
            <span>{qt("Quota")}</span>
          )}
        </PopoverTrigger>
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
                  {relativeUpdated ? (
                    <span className={styles["qh-sub"]}>{relativeUpdated}</span>
                  ) : null}
                  <Button
                    variant="ghost-muted"
                    size="icon-xs"
                    disabled={refreshing || customBalances.checking}
                    aria-label={copy("Refresh quotas")}
                    onClick={() => {
                      onRefresh(false);
                      customBalances.refresh();
                    }}
                  >
                    <RefreshCwIcon />
                  </Button>
                </div>
              )}
            </div>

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
                  {displayAccounts.map((account) => {
                    if (account.id === CODEX_QUOTA_POOL_ID && codexPool) {
                      const poolAuthIssue = codexPoolAuthSummary(codexPool);
                      const poolWindows = codexPool.account.limits?.windows ?? [];
                      const primaryPoolWindow = pickHudPrimaryWindow(
                        codexPool.account,
                        poolWindows,
                        preferences,
                      );
                      const primaryPoolStatus = quotaState(
                        codexPool.account,
                        primaryPoolWindow,
                        now,
                      );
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
                                    </span>
                                    <span
                                      className={styles["qh-sub-window-pct"]}
                                      data-tone={extraTone}
                                    >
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
                          </span>
                        ) : null}
                        {!blocked && extraWindows.length > 0 ? (
                          <div className={styles["qh-sub-windows"]}>
                            {extraWindows.map((w) => {
                              const left = Math.max(
                                0,
                                Math.min(100, Math.round(100 - w.usedPercent)),
                              );
                              const wTone = resolveQuotaVisualTone({
                                remaining: left,
                                state: primaryStatus.state,
                              });
                              const wReset = formatQuotaResetCountdown(w, now, qt, "row");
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
                                  </span>
                                  <span className={styles["qh-sub-window-pct"]} data-tone={wTone}>
                                    {left}%
                                  </span>
                                  <span className={styles["qh-sub-window-reset"]}>
                                    {wReset ?? ""}
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        ) : null}
                        {note ? <span className={styles["qh-note"]}>{note}</span> : null}
                      </div>
                    );
                  })}
                  {httpSources.map((rawSource) => {
                    const source = summarizeHttpQuotaSource(rawSource, now);
                    const primaryWin = source.windows[0] ?? null;
                    const primaryRemaining = primaryWin ? remainingPercent(primaryWin) : null;
                    const primaryTone = resolveQuotaVisualTone({
                      remaining: primaryRemaining,
                      hasError: Boolean(source.error),
                    });
                    const primaryReset = primaryWin
                      ? formatQuotaResetCountdown(primaryWin, now, qt, "header")
                      : null;
                    const extraWindows = primaryWin ? source.windows.slice(1) : [];
                    const statText = source.error
                      ? formatUsageErrorForClient(source.error, messages)
                      : primaryRemaining !== null
                        ? `${primaryRemaining}%${primaryReset ? ` · ${primaryReset}` : ""}`
                        : t("No quota data");
                    return (
                      <div
                        key={source.id}
                        className={styles["qh-account"]}
                        role="group"
                        aria-label={source.label}
                      >
                        <div className={styles["qh-row-top"]}>
                          <span className="flex min-w-0 items-baseline gap-1.5">
                            <strong className={styles["qh-row-title"]}>{source.label}</strong>
                            {source.accountCount > 1 ? (
                              <span className="shrink-0 text-2xs font-medium text-muted-foreground tabular-nums">
                                {text("{count} accounts", { count: source.accountCount })}
                              </span>
                            ) : null}
                          </span>
                          <span className={styles["qh-row-stat"]} data-tone={primaryTone}>
                            {statText}
                          </span>
                        </div>
                        {primaryWin && primaryRemaining !== null ? (
                          <span
                            className={styles["qh-bar-track"]}
                            data-quota-window=""
                            role="progressbar"
                            aria-label={qt("{percent}% remaining", { percent: primaryRemaining })}
                            aria-valuemin={0}
                            aria-valuemax={100}
                            aria-valuenow={primaryRemaining}
                          >
                            <span
                              className={styles["qh-bar-fill"]}
                              data-driver="custom"
                              data-tone={primaryTone}
                              style={{
                                width:
                                  primaryRemaining > 0 ? `max(3px, ${primaryRemaining}%)` : "0%",
                              }}
                            />
                          </span>
                        ) : null}
                        {extraWindows.length > 0 ? (
                          <div className={styles["qh-sub-windows"]}>
                            {extraWindows.map((w) => {
                              const left = remainingPercent(w);
                              const wTone = resolveQuotaVisualTone({ remaining: left });
                              const wReset = formatQuotaResetCountdown(w, now, qt, "row");
                              return (
                                <div
                                  className={styles["qh-sub-window"]}
                                  key={`${w.kind}:${w.id}`}
                                  data-quota-window=""
                                >
                                  <span className={styles["qh-sub-window-label"]}>
                                    {compactQuotaWindowLabel(w, "custom", locale, qt)}
                                  </span>
                                  <span className={styles["qh-bar-track"]}>
                                    <span
                                      className={styles["qh-bar-fill"]}
                                      data-driver="custom"
                                      data-tone={wTone}
                                      style={{ width: left > 0 ? `max(3px, ${left}%)` : "0%" }}
                                    />
                                  </span>
                                  <span className={styles["qh-sub-window-pct"]} data-tone={wTone}>
                                    {left}%
                                  </span>
                                  <span className={styles["qh-sub-window-reset"]}>
                                    {wReset ?? ""}
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                  {!displayAccounts.length &&
                  customApiBalanceProviders.length === 0 &&
                  httpSources.length === 0 ? (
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
                      <CustomApiBalanceList
                        providers={customApiBalanceProviders}
                        bordered={false}
                      />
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
                      setOpen(false);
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
      </Popover>
    </div>
  );
}

function useQuotaClock(
  open: boolean,
  now: number,
  setNow: (now: number) => void,
  accounts: readonly QuotaAccount[],
  codexPool: CodexQuotaPool | null,
) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Maintain the visibility listener and minute timer that advance quota age labels.
  useEffect(() => {
    if (!open) return;
    const advance = () => {
      if (!document.hidden) setNow(Date.now());
    };
    const timer = window.setInterval(advance, 60_000);
    document.addEventListener("visibilitychange", advance);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", advance);
    };
  }, [open, setNow]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Schedule only the next reading-expiry boundary while the native quota popup is closed.
  useEffect(() => {
    if (open) return;
    const time = Math.max(now, Date.now());
    const expiries = accounts
      .flatMap((account) => [
        Date.parse(account.limits?.checkedAt ?? "") + QUOTA_TOPBAR_FRESH_MS + 1,
        ...(isCodexPoolMemberAccount(account, codexPool)
          ? (account.limits?.windows ?? []).map((window) => Date.parse(window.resetsAt ?? ""))
          : []),
      ])
      .filter((at) => Number.isFinite(at) && at > time);
    if (!expiries.length) return;
    const timer = window.setTimeout(() => setNow(Date.now()), Math.min(...expiries) - time);
    return () => window.clearTimeout(timer);
  }, [accounts, codexPool, open, now, setNow]);
}

export function QuotaTopbar() {
  const hidden = use(KeepAliveHiddenContext);
  return hidden ? null : <ActiveQuotaTopbar />;
}

function useQuotaPreferences(
  accounts: readonly QuotaAccount[],
  setSelectTopbar: (next: () => ReturnType<typeof createQuotaTopbarSelector>) => void,
) {
  const [storedPreferences, setPreferences] = useLocalStorage(
    QUOTA_PREFERENCES_KEY,
    DEFAULT_QUOTA_PREFERENCES,
    QuotaPreferencesSchema,
  );
  const preferences = migrateQuotaPreferences(storedPreferences, accounts);
  const needsLookup =
    accounts.length > 0 &&
    (Boolean(storedPreferences.pins?.length) || Object.keys(storedPreferences.windows).length > 0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Recover preferences from the desktop profile only after the new host has connected.
  useEffect(() => {
    if (!needsLookup) return;
    let active = true;
    void window.desktopBridge
      ?.getQuotaProfileMigration?.()
      .then((result) => {
        if (active && result) setSelectTopbar(() => createQuotaTopbarSelector(result));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [needsLookup, setSelectTopbar]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Persist proven ID changes, re-reading current edits before the write.
  useEffect(() => {
    if (preferences !== storedPreferences)
      setPreferences((latest) => migrateQuotaPreferences(latest, accounts));
  }, [accounts, preferences, storedPreferences, setPreferences]);
  return { preferences, setPreferences };
}

function ActiveQuotaTopbar() {
  useLocale();
  const isMobile = useIsMobile();
  const [selectTopbar, setSelectTopbar] = useState(() => createQuotaTopbarSelector());
  const { accounts, presentations } = useAtomValue(
    environmentPresentations.presentationsWithProvidersAtom,
    selectTopbar,
  );
  const { preferences, setPreferences } = useQuotaPreferences(accounts, setSelectTopbar);
  const [now, setNow] = useState(() => Date.now());
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const params = useParams({ strict: false });
  const routeThread = resolveThreadRouteRef(params);
  const threadShell = useQuietThreadShell(routeThread);
  const instanceId = threadShell ? resolveThreadProviderStack(threadShell).at(-1) : undefined;
  const current =
    routeThread && instanceId ? { environmentId: routeThread.environmentId, instanceId } : null;
  const primaryEnvironmentId = useAtomValue(primaryEnvironmentIdAtom);
  const preferredEnvironmentId = routeThread?.environmentId ?? primaryEnvironmentId;
  const codexPool = codexQuotaPool(presentations, preferredEnvironmentId, current?.instanceId, now);
  const customApiBalanceProviders = collectCustomApiBalanceProviders(
    presentations,
    preferredEnvironmentId,
  );
  useQuotaClock(open, now, setNow, accounts, codexPool);
  const { refresh, refreshing, failed } = useQuotaRefresh(() => setNow(Date.now()));
  const httpSources = collectHttpQuotaSources(presentations);
  if (
    !codexPool &&
    !accounts.some((account) => hasQuotaDetails(account) || account.failed) &&
    customApiBalanceProviders.length === 0 &&
    httpSources.length === 0
  ) {
    return null;
  }
  const visibleAccounts = codexPool
    ? [
        codexPool.account,
        ...accounts.filter((account) => !isCodexPoolMemberAccount(account, codexPool)),
      ]
    : accounts;
  return (
    <div className={styles["quota-topbar-host"]}>
      <QuotaTopbarView
        onOpenChange={(value) => {
          setOpen(value);
          if (value) setNow(Date.now());
        }}
        accounts={visibleAccounts}
        codexPool={codexPool}
        customApiBalanceProviders={customApiBalanceProviders}
        httpSources={httpSources}
        current={current}
        now={now}
        preferences={
          codexPool ? mergeCodexQuotaPins(preferences, accounts, codexPool) : preferences
        }
        onPreferences={setPreferences}
        onRefresh={(automatic) => void refresh(automatic)}
        refreshing={refreshing}
        onUsage={() => void navigate({ to: "/usage" })}
        openOnHover={!isMobile}
      />
      {failed ? (
        <span className="sr-only" role="status">
          {copy("Quota refresh failed; keeping previous data.")}
        </span>
      ) : null}
    </div>
  );
}

function sidebarRowTone(health: SidebarQuotaHealthLevel): QuotaVisualTone {
  if (health === "critical" || health === "error") return "critical";
  if (health === "warning") return "warning";
  if (health === "unknown") return "unknown";
  return "healthy";
}

function formatSummaryPercentText(row: SidebarQuotaSummaryRow): string {
  if (row.remainingPercent !== null) return `${row.remainingPercent}%`;
  return row.health === "error" ? "!" : "–";
}

function SidebarQuotaWindowRow({
  window: usageWindow,
  driver,
  now,
  delayMs,
  dockMode = false,
}: {
  readonly window: ServerProviderUsageWindow;
  readonly driver: SidebarQuotaCardItem["driver"] | "custom";
  readonly now: number;
  readonly delayMs: number;
  readonly dockMode?: boolean;
}) {
  const gt = useGT();
  const { locale, t: qt } = useQuotaPanelText();
  const resetAt =
    usageWindow.resetsAt === undefined ? Number.NaN : Date.parse(usageWindow.resetsAt);
  const percent = resetAt <= now ? 100 : remainingPercent(usageWindow);
  const tone = poolWindowTone(percent);
  const barTone = resolveQuotaVisualTone({ remaining: percent });
  const label = compactQuotaWindowLabel(usageWindow, driver, locale, qt);
  const resetsIn = formatQuotaResetCountdown(usageWindow, now, qt, "row");

  if (dockMode) {
    const { usedPercent, elapsedPercent, isPaceOver } = computeWindowPace(usageWindow, now);
    const neutralWidth =
      elapsedPercent !== null && isPaceOver ? Math.min(usedPercent, elapsedPercent) : usedPercent;
    const overStart = elapsedPercent !== null && isPaceOver ? elapsedPercent : 0;
    const overWidth =
      elapsedPercent !== null && isPaceOver ? Math.max(0, usedPercent - elapsedPercent) : 0;
    return (
      <div
        data-sidebar-quota-window={`${usageWindow.kind}:${usageWindow.id}`}
        data-pace-over={isPaceOver || undefined}
        className="flex flex-col gap-1.5 text-xs leading-tight tabular-nums"
      >
        <div className="flex min-w-0 items-baseline justify-between gap-2">
          <span
            data-sidebar-quota-window-label=""
            className="min-w-0 truncate text-(--a-t3,var(--muted-foreground))"
          >
            {label}
          </span>
          <span className="flex shrink-0 items-baseline gap-1.5 whitespace-nowrap">
            <span
              className={cn(
                "font-semibold",
                isPaceOver ? "text-(--a-pace-over-text)" : "text-(--a-t1,var(--foreground))",
              )}
            >
              {usedPercent}%
            </span>
            {isPaceOver ? (
              <span className="text-2xs font-medium text-(--a-pace-over-text)">{gt("Ahead")}</span>
            ) : null}
            {resetsIn ? (
              <span className="text-2xs text-(--a-t3,var(--muted-foreground))">{resetsIn}</span>
            ) : null}
          </span>
        </div>
        <span
          className="a-quota-bar-track"
          role="progressbar"
          aria-label={qt("{percent}% remaining", { percent })}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={usedPercent}
        >
          <span
            className="a-quota-bar-fill"
            data-driver={driver}
            data-tone={barTone}
            style={{ width: `${neutralWidth}%` }}
          />
          {overWidth > 0 ? (
            <span
              className="a-quota-bar-over"
              style={{ left: `${overStart}%`, width: `${overWidth}%` }}
            />
          ) : null}
          {elapsedPercent !== null ? (
            <span
              aria-hidden="true"
              className="a-quota-bar-pace"
              style={{ left: `${elapsedPercent}%` }}
            />
          ) : null}
        </span>
      </div>
    );
  }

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
      </span>
    </div>
  );
}

interface SidebarQuotaSummaryCardViewProps {
  readonly rows: readonly SidebarQuotaSummaryRow[];
  readonly cards: readonly SidebarQuotaCardItem[];
  readonly httpCards?: readonly SidebarHttpQuotaCardItem[] | undefined;
  readonly customApiBalanceProviders?: readonly CustomApiBalanceProviderEntry[] | undefined;
  readonly accounts?: readonly QuotaAccount[] | undefined;
  readonly preferences?: QuotaPreferences | undefined;
  readonly onPreferences?: ((preferences: QuotaPreferences) => void) | undefined;
  readonly current?:
    | { readonly environmentId: string; readonly instanceId: string }
    | null
    | undefined;
  readonly now: number;
  readonly loading?: boolean | undefined;
  readonly active?: boolean | undefined;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onRefresh: (automatic: boolean) => void;
  readonly refreshing?: boolean | undefined;
  readonly onOpenUsage: () => void;
  readonly updatedLabel?: string | undefined;
  readonly side?: "top" | "bottom" | "left" | "right" | undefined;
  readonly align?: "start" | "center" | "end" | undefined;
  readonly className?: string | undefined;
  readonly variant?: "shell" | "dock";
  readonly refreshFailed?: boolean;
}

export function SidebarQuotaSummaryCardView({
  rows,
  cards,
  httpCards = [],
  customApiBalanceProviders = [],
  accounts: reportedAccounts,
  preferences,
  onPreferences,
  current = null,
  now,
  loading = false,
  active = false,
  open,
  onOpenChange,
  onRefresh,
  refreshing = false,
  onOpenUsage,
  updatedLabel,
  side = "right",
  align = "end",
  className,
  variant,
  refreshFailed,
}: SidebarQuotaSummaryCardViewProps) {
  const messages = useMessages();
  const gt = useGT();
  const text = useUiText();
  const t = useCodexSwitchText();
  const { t: qt } = useQuotaPanelText();
  const customBalances = useAutoCustomApiBalances(customApiBalanceProviders);
  const [view, setView] = useState<"overview" | "all" | "settings">("overview");
  const [feedback, setFeedback] = useState("");
  const [codexAccountsExpanded, setCodexAccountsExpanded] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);

  const canCustomize = Boolean(reportedAccounts && preferences && onPreferences);
  const settingsAccounts =
    reportedAccounts && preferences
      ? reportedAccounts.map((account) => pinnedQuotaIdentity(account, preferences))
      : [];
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

  if (loading && rows.length === 0 && customApiBalanceProviders.length === 0) {
    return (
      <div
        data-sidebar-quota-summary=""
        data-state="loading"
        aria-busy="true"
        aria-label={copy("Loading")}
        className={cn(
          styles["quota-sidebar-card"],
          "flex min-h-7 items-center gap-2 px-2 text-xs text-sidebar-muted-foreground",
          className,
        )}
      >
        <ChartNoAxesColumnIcon aria-hidden className="size-3.5 shrink-0" />
        {gt("Subscription quota")}
      </div>
    );
  }

  if (!variant && rows.length === 0 && customApiBalanceProviders.length === 0) {
    return (
      <button
        type="button"
        data-sidebar-quota-summary=""
        data-state="empty"
        onClick={onOpenUsage}
        className={cn(
          "flex h-7 w-full cursor-pointer items-center gap-2 rounded-lg px-2 text-left text-xs font-medium text-sidebar-muted-foreground outline-none transition-colors duration-(--motion-hover) hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
          active && "text-sidebar-foreground",
          className,
        )}
      >
        <ChartNoAxesColumnIcon aria-hidden className="size-3.5 shrink-0" />
        <span className="min-w-0 flex-1 truncate">{copy("Open usage")}</span>
        <ArrowUpRightIcon aria-hidden className="size-3 shrink-0 opacity-70" />
      </button>
    );
  }

  const triggerAriaLabel = `${qt("Quota")} · ${rows.map((row) => row.tooltip).join(" · ")}${customBalances.summary ? ` · ${customBalances.summary}` : ""}`;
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
  const hasPopoverCards =
    overviewCards.length > 0 ||
    overviewMissingRows.length > 0 ||
    extraAllAccounts.length > 0 ||
    httpCards.length > 0 ||
    customApiBalanceProviders.length > 0;
  const handleOpenChange = (next: boolean) => {
    if (!next) setCodexAccountsExpanded(false);
    onOpenChange(next);
    if (next) {
      setView("overview");
      setFeedback("");
      onRefresh(true);
    }
  };

  const isDock = variant === "dock";
  const dockRows = (() => {
    if (!isDock) return [];
    const items: Array<{
      readonly id: string;
      readonly driver: SidebarQuotaCardItem["driver"] | "custom";
      readonly name: string;
      readonly window: ServerProviderUsageWindow | null;
      readonly errorLabel: string | null;
    }> = [];
    for (const card of overviewCards) {
      const row = rows.find(({ id }) => id === card.id);
      const sessionEntry =
        card.windows.find((entry) => entry.window.kind === "session") ?? card.windows[0];
      const shortName =
        card.driver === "claudeAgent"
          ? "Claude"
          : card.driver === "codex"
            ? "Codex"
            : card.driver === "antigravity"
              ? "Gemini"
              : card.title;
      const errorLabel = card.authIssue
        ? t(card.authIssue)
        : card.blocked
          ? t(card.blocked as Parameters<typeof t>[0])
          : row?.probeFailed
            ? text("Quota read failed")
            : null;
      items.push({
        id: card.id,
        driver: card.driver,
        name: shortName,
        window: sessionEntry?.window ?? null,
        errorLabel,
      });
    }
    for (const source of httpCards) {
      const sessionWin =
        source.windows.find((w) => w.kind === "session") ?? source.windows[0] ?? null;
      items.push({
        id: source.id,
        driver: "custom",
        name: source.label,
        window: sessionWin,
        errorLabel: source.error ? formatUsageErrorForClient(source.error, messages) : null,
      });
    }
    return items;
  })();

  const dockReferenceWindow = (() => {
    let best: { window: ServerProviderUsageWindow; remainingMs: number } | null = null;
    for (const item of dockRows) {
      if (!item.window?.resetsAt) continue;
      const resetAt = Date.parse(item.window.resetsAt);
      if (!Number.isFinite(resetAt)) continue;
      const remainingMs = Math.max(0, resetAt - now);
      if (best === null || remainingMs < best.remainingMs) {
        best = { window: item.window, remainingMs };
      }
    }
    return best;
  })();

  const dockElapsedPercent = (() => {
    if (dockReferenceWindow) {
      const elapsed = computeWindowElapsedPercent(dockReferenceWindow.window, now);
      if (elapsed !== null) return elapsed;
    }
    for (const item of dockRows) {
      if (!item.window) continue;
      const elapsed = computeWindowElapsedPercent(item.window, now);
      if (elapsed !== null) return elapsed;
    }
    return null;
  })();

  const dockResetLabel = (() => {
    if (!dockReferenceWindow) return null;
    const totalMinutes = Math.round(dockReferenceWindow.remainingMs / 60_000);
    if (totalMinutes <= 1) return gt("Resets soon");
    if (totalMinutes < 60) {
      return gt("Resets in about {count}m", { count: totalMinutes });
    }
    const hours = Math.max(1, Math.round(totalMinutes / 60));
    return gt("Resets in about {count}h", { count: hours });
  })();

  return (
    <div
      ref={cardRef}
      data-sidebar-quota-summary=""
      data-state="ready"
      className={cn(
        isDock
          ? "flex w-full min-w-0 items-center"
          : variant
            ? "flex min-w-0 items-center"
            : styles["quota-sidebar-card"],
        className,
      )}
    >
      <Popover open={open} onOpenChange={handleOpenChange}>
        <PopoverTrigger
          render={
            <button
              type="button"
              data-sidebar-quota-trigger=""
              aria-label={triggerAriaLabel}
              className={
                isDock
                  ? "a-quota-dock focus-visible:outline-ring"
                  : variant
                    ? "shell-quota max-w-full cursor-pointer focus-visible:outline-ring"
                    : styles["quota-sidebar-trigger"]
              }
            />
          }
        >
          {isDock ? (
            <>
              <span className="a-quota-dock-head">
                <span>{gt("Subscription quota")}</span>
                <ChevronRightIcon aria-hidden="true" className="size-3.5 shrink-0" />
              </span>
              {rows.length > 0 || customBalances.summary ? (
                <span className="a-quota-dock-items">
                  {rows.map((row) => {
                    const card = cards.find(({ id }) => id === row.id);
                    const httpCard = httpCards.find(({ id }) => id === row.id);
                    const primaryWindow = card?.windows[0]?.window ?? httpCard?.windows[0] ?? null;
                    const pace = primaryWindow ? computeWindowPace(primaryWindow, now) : null;
                    const isUnavailable = pace === null && row.remainingPercent === null;
                    const valueText =
                      pace !== null
                        ? `${pace.usedPercent}%`
                        : row.remainingPercent !== null
                          ? `${Math.max(0, 100 - row.remainingPercent)}%`
                          : "–";
                    const itemContent = (
                      <>
                        {row.provider === "custom" ? (
                          <GlobeIcon aria-hidden size={14} className="shrink-0" />
                        ) : (
                          <ProviderInstanceIcon
                            driverKind={row.provider}
                            displayName={row.shortLabel}
                            showBadge={false}
                            size="compact"
                            iconClassName="size-3.5"
                          />
                        )}
                        <span className={isUnavailable ? "text-(--a-t3)" : undefined}>
                          {valueText}
                          {pace?.isPaceOver ? ` ${gt("Ahead")}` : ""}
                        </span>
                      </>
                    );
                    if (isUnavailable) {
                      return (
                        <Tooltip key={row.id}>
                          <TooltipTrigger
                            render={
                              <span
                                data-shell-quota-service={row.id}
                                data-quota-unavailable="true"
                                className="a-quota-dock-item"
                              />
                            }
                          >
                            {itemContent}
                          </TooltipTrigger>
                          <TooltipPopup side="top">
                            {gt("Quota temporarily unavailable")}
                          </TooltipPopup>
                        </Tooltip>
                      );
                    }
                    return (
                      <span
                        key={row.id}
                        data-shell-quota-service={row.id}
                        data-pace-over={pace?.isPaceOver || undefined}
                        className="a-quota-dock-item"
                      >
                        {itemContent}
                      </span>
                    );
                  })}
                  {customBalances.summary ? (
                    <span className="a-quota-dock-item text-(--a-t2)">
                      {customBalances.summary}
                    </span>
                  ) : null}
                </span>
              ) : null}
            </>
          ) : variant ? (
            <>
              <span className="inline-flex shrink-0 items-center gap-1.5">
                <GaugeIcon aria-hidden="true" size={13} className="shrink-0" />
                <span>{text("Remaining quota")}</span>
              </span>
              {rows.map((row) => {
                const card = cards.find(({ id }) => id === row.id);
                const httpCard = httpCards.find(({ id }) => id === row.id);
                const windows =
                  card?.windows ??
                  httpCard?.windows.map((window) => ({
                    window,
                    remainingPercent: remainingPercent(window),
                  })) ??
                  [];
                return (
                  <span
                    key={row.id}
                    data-shell-quota-service={row.id}
                    className="shell-quota-service"
                  >
                    {row.provider === "custom" ? (
                      <GlobeIcon aria-hidden size={12} className="shrink-0" />
                    ) : (
                      <ProviderInstanceIcon
                        driverKind={row.provider}
                        displayName={row.shortLabel}
                        showBadge={false}
                        size="compact"
                        iconClassName="size-3"
                      />
                    )}
                    <span className="shell-quota-service-name">{row.shortLabel}</span>
                    {row.health === "error" || windows.length === 0 ? (
                      <span>
                        {row.probeFailed ? text("Quota read failed") : text("Unavailable")}
                      </span>
                    ) : (
                      windows.slice(0, 2).map(({ window, remainingPercent: percent }, index) => (
                        <span
                          key={window.id}
                          className="shell-quota-window"
                          data-low={
                            (percent !== null &&
                              percent <= SIDEBAR_QUOTA_WARNING_REMAINING_PERCENT) ||
                            undefined
                          }
                        >
                          <span>{summaryQuotaWindowLabel(window, qt)}</span>
                          <b>{percent === null ? text("Unavailable") : `${percent}%`}</b>
                          {index === 0 && percent !== null ? (
                            <i aria-hidden="true">
                              <i style={{ width: `${percent}%` }} />
                            </i>
                          ) : null}
                        </span>
                      ))
                    )}
                  </span>
                );
              })}
              {customBalances.summary ? (
                <span className="shrink-0">{customBalances.summary}</span>
              ) : null}
            </>
          ) : (
            <>
              <span className="flex max-h-9 min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5 overflow-hidden">
                {rows.map((row) => {
                  const tone = sidebarRowTone(row.health);
                  return (
                    <span
                      key={row.id}
                      data-sidebar-quota-row={row.id}
                      data-health={row.health}
                      className="inline-flex max-w-full items-baseline gap-1"
                    >
                      <span
                        className={cn(styles["quota-summary-label"], "truncate")}
                        data-tone={tone}
                      >
                        {row.shortLabel}
                      </span>
                      <span
                        data-sidebar-quota-value=""
                        className={cn(QUOTA_ROUNDED_NUM_CLASS, styles["quota-summary-pct"])}
                        data-tone={tone}
                      >
                        {formatSummaryPercentText(row)}
                      </span>
                    </span>
                  );
                })}
                {customBalances.summary ? (
                  <strong
                    data-sidebar-quota-balance=""
                    className="max-w-full truncate font-medium tabular-nums"
                  >
                    {rows.length > 0 ? customBalances.summary : customBalances.totalAmount}
                  </strong>
                ) : null}
                {rows.length === 0 ? (
                  <span className="min-w-0 truncate">
                    {customBalances.siteNames ?? gt("Subscription quota")}
                  </span>
                ) : null}
              </span>
              <ChevronRightIcon
                aria-hidden
                className="size-3.5 shrink-0 text-sidebar-muted-foreground"
              />
            </>
          )}
        </PopoverTrigger>
        <PopoverPopup
          anchor={cardRef}
          side={side}
          align={align}
          sideOffset={8}
          width={isDock ? "auto" : "md"}
          className={
            isDock ? "w-[270px] max-w-[calc(100vw-24px)]" : "w-[348px] max-w-[calc(100vw-24px)]"
          }
          padding={isDock ? "none" : "compact"}
          data-usage-portal
          data-sidebar-quota-popup=""
        >
          {isDock ? (
            <div className="a-quota-pop-inner" role="region" aria-label={gt("Subscription quota")}>
              <div className="a-quota-pop-head">
                <PopoverTitle>
                  <span className="a-quota-pop-title">{gt("Subscription quota")}</span>
                </PopoverTitle>
                {dockResetLabel ? (
                  <span className="a-quota-pop-reset tabular-nums">{dockResetLabel}</span>
                ) : null}
              </div>

              {dockRows.length > 0 ? (
                <div className="a-quota-stack">
                  {dockRows.map((item) => {
                    const pace = item.window ? computeWindowPace(item.window, now) : null;
                    const usedPercent = pace?.usedPercent ?? 0;
                    const elapsedPercent = pace?.elapsedPercent ?? null;
                    const isPaceOver = pace?.isPaceOver ?? false;
                    const showOverSegment =
                      isPaceOver && elapsedPercent !== null && usedPercent > elapsedPercent;
                    return (
                      <div key={item.id} className="a-quota-item" data-sidebar-quota-card={item.id}>
                        <div className="a-quota-item-head">
                          <span className="a-quota-item-label">
                            {item.driver === "custom" ? (
                              <GlobeIcon aria-hidden="true" className="size-3.5 shrink-0" />
                            ) : (
                              <ProviderInstanceIcon
                                driverKind={item.driver}
                                displayName={item.name}
                                showBadge={false}
                                size="compact"
                                iconClassName="size-3.5"
                              />
                            )}
                            <span className="truncate">{item.name}</span>
                          </span>
                          {item.errorLabel ? (
                            <span className="text-2xs text-muted-foreground">
                              {item.errorLabel}
                            </span>
                          ) : pace !== null ? (
                            <span
                              className={cn(
                                "a-quota-item-val tabular-nums",
                                isPaceOver && "a-quota-item-val--over",
                              )}
                            >
                              <span>{usedPercent}%</span>
                              {isPaceOver ? <span>{gt("Ahead")}</span> : null}
                            </span>
                          ) : (
                            <span className="text-2xs text-muted-foreground">
                              {t("No quota data")}
                            </span>
                          )}
                        </div>
                        {pace !== null ? (
                          <div
                            className="a-quota-track"
                            role="progressbar"
                            aria-label={`${item.name} ${usedPercent}%`}
                            aria-valuenow={usedPercent}
                            aria-valuemin={0}
                            aria-valuemax={100}
                          >
                            {showOverSegment ? (
                              <>
                                <div
                                  className="a-quota-fill a-quota-fill--capped"
                                  style={{ width: `${elapsedPercent}%` }}
                                />
                                <div
                                  className="a-quota-fill-over"
                                  style={{
                                    left: `${elapsedPercent}%`,
                                    width: `${Math.max(0, usedPercent - elapsedPercent)}%`,
                                  }}
                                />
                              </>
                            ) : (
                              <div
                                className={cn("a-quota-fill", isPaceOver && "a-quota-fill--danger")}
                                style={{ width: `${usedPercent}%` }}
                              />
                            )}
                            {elapsedPercent !== null ? (
                              <div
                                className="a-quota-pace"
                                style={{ left: `${elapsedPercent}%` }}
                                aria-hidden="true"
                              />
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="py-3 text-center text-xs text-muted-foreground">
                  {copy("No quota sources yet. Connect or refresh to check.")}
                </p>
              )}

              <div className="a-quota-pop-foot tabular-nums">
                <span>
                  {dockElapsedPercent !== null
                    ? gt("{percent}% of this window elapsed", { percent: dockElapsedPercent })
                    : ""}
                </span>
                <button
                  type="button"
                  className="a-quota-pop-link"
                  onClick={() => {
                    onOpenChange(false);
                    setCodexAccountsExpanded(false);
                    onOpenUsage();
                  }}
                >
                  <span>{gt("View usage")}</span>
                  <ChevronRightIcon aria-hidden="true" className="size-3" />
                </button>
              </div>
            </div>
          ) : (
            <>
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
                    {updatedLabel ? (
                      <span className="truncate text-2xs text-muted-foreground tabular-nums">
                        {updatedLabel}
                      </span>
                    ) : null}
                    <Button
                      variant="ghost-muted"
                      size="icon-xs"
                      disabled={refreshing || customBalances.checking}
                      aria-label={copy("Refresh quotas")}
                      title={copy("Refresh quotas")}
                      onClick={() => {
                        onRefresh(false);
                        customBalances.refresh();
                      }}
                    >
                      <RefreshCwIcon />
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
                    <p role="status" className="mt-2 text-xs text-muted-foreground">
                      {text("Quota refresh failed; keeping previous data.")}
                    </p>
                  ) : null}
                  <div className="mt-2 flex max-h-80 flex-col divide-y divide-border overflow-x-hidden overflow-y-auto pr-0.5">
                    {hasPopoverCards ? (
                      <>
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
                                      dockMode={isDock}
                                    />
                                  ))}
                                </div>
                              ) : (
                                <p className="text-xs text-muted-foreground">
                                  {t("No quota data")}
                                </p>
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
                              {account.failed
                                ? copy("Quota read failed")
                                : copy("Quota unavailable")}
                            </p>
                          </div>
                        ))}
                        {httpCards.map((source, sourceIndex) => (
                          <div
                            key={source.id}
                            data-sidebar-quota-card={source.id}
                            data-sidebar-quota-layout="compact"
                            className="flex flex-col gap-1.5 py-2.5 first:pt-1 last:pb-1"
                          >
                            <div className="flex items-center gap-1.5">
                              <span className="inline-flex size-4 shrink-0 items-center justify-center text-muted-foreground">
                                <GlobeIcon aria-hidden className="size-3.5" />
                              </span>
                              <span className="min-w-0 truncate text-xs font-medium text-foreground">
                                {source.label}
                              </span>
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
                            {source.error ? (
                              <p className="text-xs font-medium text-destructive-foreground">
                                {formatUsageErrorForClient(source.error, messages)}
                              </p>
                            ) : source.windows.length > 0 ? (
                              <div className="flex flex-col gap-1.5">
                                {source.windows.map((window, windowIndex) => (
                                  <SidebarQuotaWindowRow
                                    key={`${window.kind}:${window.id}`}
                                    window={window}
                                    driver="custom"
                                    now={now}
                                    delayMs={
                                      30 +
                                      ((overviewCards.length + sourceIndex) * 2 + windowIndex) * 20
                                    }
                                    dockMode={isDock}
                                  />
                                ))}
                              </div>
                            ) : (
                              <p className="text-xs text-muted-foreground">{t("No quota data")}</p>
                            )}
                          </div>
                        ))}
                        {customApiBalanceProviders.length > 0 ? (
                          <div className="py-2.5 first:pt-1 last:pb-1">
                            <CustomApiBalanceList
                              providers={customApiBalanceProviders}
                              bordered={false}
                            />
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

                  {isDock && dockElapsedPercent !== null ? (
                    <p className="mt-2 border-t border-(--a-divider-soft) pt-2 text-2xs text-(--a-t3) tabular-nums">
                      {gt("{percent}% of this window elapsed", { percent: dockElapsedPercent })}
                    </p>
                  ) : null}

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
            </>
          )}
        </PopoverPopup>
      </Popover>
    </div>
  );
}

export function ShellQuotaSummary() {
  useLocale();
  const gt = useGT();
  const [selectTopbar, setSelectTopbar] = useState(() => createQuotaTopbarSelector());
  const { accounts, presentations } = useAtomValue(
    environmentPresentations.presentationsWithProvidersAtom,
    selectTopbar,
  );
  const { preferences, setPreferences } = useQuotaPreferences(accounts, setSelectTopbar);
  const [now, setNow] = useState(() => Date.now());
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const params = useParams({ strict: false });
  const routeThread = resolveThreadRouteRef(params);
  const threadShell = useQuietThreadShell(routeThread);
  const activeInstanceId =
    routeThread && threadShell ? resolveThreadProviderStack(threadShell).at(-1) : undefined;
  const current =
    routeThread && activeInstanceId
      ? { environmentId: routeThread.environmentId, instanceId: activeInstanceId }
      : null;
  const primaryEnvironmentId = useAtomValue(primaryEnvironmentIdAtom);
  const preferredEnvironmentId = routeThread?.environmentId ?? primaryEnvironmentId;
  const codexPool = codexQuotaPool(presentations, preferredEnvironmentId, activeInstanceId, now);
  const customApiBalanceProviders = collectCustomApiBalanceProviders(
    presentations,
    preferredEnvironmentId,
  );

  useQuotaClock(open, now, setNow, accounts, codexPool);
  const { refresh, refreshing, failed } = useQuotaRefresh(() => setNow(Date.now()));
  const autoRefresh = useStableCallback(() => refresh(true));
  const connectedEnvironments = useConnectedEnvironmentIds();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Own the visible-only periodic quota refresh timer so sidebar readings stay current without opening the popover.
  useEffect(() => {
    if (!connectedEnvironments.length) return;
    const tick = () => {
      if (!document.hidden) void autoRefresh();
    };
    tick();
    const timer = window.setInterval(tick, QUOTA_TOPBAR_REFRESH_MS);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [autoRefresh, connectedEnvironments]);

  const visibleAccounts = codexPool
    ? [
        codexPool.account,
        ...accounts.filter((account) => !isCodexPoolMemberAccount(account, codexPool)),
      ]
    : accounts;
  const effectivePreferences = codexPool
    ? mergeCodexQuotaPins(preferences, accounts, codexPool)
    : preferences;
  const rawCards = buildSidebarQuotaCards({ accounts, codexPool, now });
  const cards = rawCards.map((card) => {
    const preferredWindowKey = effectivePreferences.windows[card.id];
    if (!preferredWindowKey) return card;
    const preferred = card.windows.find(
      (entry) => `${entry.kind}:${entry.id}` === preferredWindowKey,
    );
    if (!preferred) return card;
    return {
      ...card,
      windows: [preferred, ...card.windows.filter((entry) => entry !== preferred)],
    };
  });
  const httpCards = buildSidebarHttpQuotaCards(presentations, now);
  const allRows = buildSidebarQuotaSummaryRows({ accounts, codexPool, presentations, now });
  const shown = quotaShownIds(
    effectivePreferences,
    visibleAccounts.map((account) => pinnedQuotaIdentity(account, effectivePreferences)),
    current,
  );
  const shownIdSet = new Set(shown.ids);
  const rows = effectivePreferences.pinsEdited
    ? allRows.filter((row) => row.provider === "custom" || shownIdSet.has(row.id))
    : allRows;
  const loading =
    rows.length === 0 &&
    [...presentations.values()].some(
      (presentation) =>
        presentation.serverConfig === null && presentation.connection.phase !== "disconnected",
    );
  const updatedLabel = formatRelativeRefreshLabel(latestCheckedTimestamp(accounts), now, gt);

  return (
    <SidebarQuotaSummaryCardView
      rows={rows}
      cards={cards}
      httpCards={httpCards}
      customApiBalanceProviders={customApiBalanceProviders}
      accounts={visibleAccounts}
      preferences={effectivePreferences}
      onPreferences={setPreferences}
      current={current}
      now={now}
      loading={loading}
      variant="dock"
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setNow(Date.now());
      }}
      onRefresh={(automatic) => void refresh(automatic)}
      refreshing={refreshing}
      refreshFailed={failed}
      onOpenUsage={() => void navigate({ to: "/usage" })}
      updatedLabel={updatedLabel || undefined}
      side="top"
      align="start"
    />
  );
}
