import { UsageSegments } from "./UsageSegments";
import { Toggle } from "../ui/toggle-group";
import { useGT, useLocale, useMessages } from "gt-react";
import { formatUsageErrorForClient } from "@t3tools/shared/usageFormatCopy";
import { useAtomValue } from "@effect/atom-react";
import { AuthProvidersManageScope, type ServerProviderUsageWindow } from "@t3tools/contracts";
import { remainingPercent } from "@t3tools/shared/usageLimits";
import { refreshUsageLimits } from "@t3tools/client-runtime/state/usage";
import * as Schema from "effect/Schema";
import {
  ArrowDownIcon,
  ArrowLeftIcon,
  ArrowLeftRightIcon,
  ArrowUpIcon,
  ArrowUpRightIcon,
  ChartNoAxesColumnIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ChevronUpIcon,
  GlobeIcon,
  RefreshCwIcon,
  SlidersHorizontalIcon,
} from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { useNavigate, useParams } from "@tanstack/react-router";
import { resolveThreadProviderStack } from "@t3tools/client-runtime/state/models";
import { useQuietThreadShell } from "../../state/entities";
import { useConnectedEnvironmentIds } from "../../state/environments";
import { resolveThreadRouteRef } from "../../threadRoutes";
import { readUiLocale, uiText as copy } from "~/i18n";
import { useCodexSwitchText } from "../../custom/i18n/codexSwitchText";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useIsMobile } from "../../hooks/useMediaQuery";
import { environmentPresentations } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { readEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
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
  QUOTA_TOPBAR_FRESH_MS,
  QUOTA_TOPBAR_REFRESH_MS,
  QuotaPreferencesSchema,
  SIDEBAR_QUOTA_COLLAPSED_KEY,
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
  orderAccountQuotaWindows,
  quotaBlockReason,
  migrateQuotaPreferences,
  pinnedQuotaIdentity,
  quotaPins,
  quotaShownIds,
  quotaState,
  quotaWindow,
  resolveQuotaVisualTone,
  selectQuotaTopbarCapsuleAccounts,
  selectQuotaTopbarPrimaryAccount,
  shortQuotaAccountLabel,
  sidebarQuotaSummaryAlertHealth,
  sortQuotaAccounts,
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
  type QuotaProfileMigration,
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
import { quotaPanelText, useQuotaPanelText } from "../../custom/i18n/quotaPanelText";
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

function latestStamp(accounts: readonly QuotaAccount[]) {
  const checked = latestCheckedTimestamp(accounts);
  return checked
    ? new Date(checked).toLocaleString(readUiLocale(), {
        month: "numeric",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "";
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
  return new Date(checkedMs).toLocaleTimeString(readUiLocale(), {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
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
  const label =
    usageWindow.kind === "session"
      ? qt("5-hour")
      : usageWindow.kind === "weekly"
        ? qt("Weekly")
        : quotaWindowLabel(usageWindow.label, locale === "zh-CN");
  const resetsIn = formatQuotaResetCountdown(usageWindow, now, qt, "row");
  return (
    <div className="flex items-center gap-2 text-2xs leading-tight tabular-nums">
      <span className="w-12 shrink-0 truncate text-muted-foreground">{label}</span>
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
      <span className={cn("w-8 shrink-0 text-right font-semibold", POOL_TEXT_TONE_CLASS[tone])}>
        {percent}%
      </span>
      {resetsIn ? (
        <span className="w-19 shrink-0 text-right whitespace-nowrap text-muted-foreground">
          {resetsIn}
        </span>
      ) : null}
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
  const detailed = accounts.filter(hasQuotaDetails);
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
  readonly openOnHover?: boolean;
}) {
  const gt = useGT();
  const t = useCodexSwitchText();
  const { t: qt } = useQuotaPanelText();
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
              <>
                <div className={styles["quota-list"]}>
                  {[...selected, ...accounts.filter((a) => !selected.includes(a))].map(
                    (account) => {
                      const checked = pins.includes(account.id),
                        index = pins.indexOf(account.id),
                        window = quotaWindow(account, preferences);
                      const blocked = quotaBlockReason(account.limits);
                      return (
                        <div className={styles["quota-pick"]} key={account.id}>
                          <Checkbox
                            id={`quota-pin-${account.id}`}
                            checked={checked}
                            onCheckedChange={(value) => choose(account.id, value)}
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
                                  (account.alias
                                    ? `${account.title} · ${account.alias}`
                                    : account.title)
                                }
                                value={window ? [`${window.kind}:${window.id}`] : []}
                                onValueChange={(values) => {
                                  if (values[0])
                                    update({
                                      windows: { ...preferences.windows, [account.id]: values[0] },
                                    });
                                }}
                              >
                                {orderAccountQuotaWindows(
                                  account.driver,
                                  account.limits.windows,
                                ).map((w) => (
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
                                aria-label={
                                  copy("Move up ") + account.title + " · " + account.alias
                                }
                                onClick={() => move(account.id, -1)}
                              >
                                <ArrowUpIcon />
                              </Button>
                              <Button
                                variant="ghost-muted"
                                size="icon-xs"
                                disabled={index === pins.length - 1}
                                aria-label={
                                  copy("Move down ") + account.title + " · " + account.alias
                                }
                                onClick={() => move(account.id, 1)}
                              >
                                <ArrowDownIcon />
                              </Button>
                            </div>
                          ) : null}
                        </div>
                      );
                    },
                  )}
                  {pins
                    .filter((id) => !accounts.some((a) => a.id === id))
                    .map((id) => (
                      <div className={styles["quota-missing"]} key={id}>
                        <span>{copy("Pinned account unavailable")}</span>
                        <Button variant="ghost-muted" size="xs" onClick={() => choose(id, false)}>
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
                    onCheckedChange={(value) => update({ sortByRemaining: value })}
                  />
                </div>
                <div className={styles["quota-name-setting"]}>
                  <label htmlFor="quota-follow-session">
                    {copy("Follow the open thread's account")}
                  </label>
                  <Switch
                    id="quota-follow-session"
                    size="sm"
                    checked={preferences.followSession !== false}
                    onCheckedChange={(value) => update({ followSession: value })}
                  />
                </div>
                <div className={styles["quota-panel-footer"]}>
                  <span>{copy("Saved on this device")}</span>
                  <Button size="sm" onClick={() => setView("overview")}>
                    {copy("Finish setup")}
                  </Button>
                </div>
              </>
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
                                      {windowName(extra, true)}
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
                        ? stateLabel(primaryStatus.state)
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
                                    {windowName(w, true)}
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
                  {!displayAccounts.length && customApiBalanceProviders.length === 0 ? (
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
                  <div className="flex items-center gap-1">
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

export function QuotaTopbar() {
  useLocale();
  const isMobile = useIsMobile();
  const [selectTopbar, setSelectTopbar] = useState(() => createQuotaTopbarSelector());
  const { accounts, presentations } = useAtomValue(
    environmentPresentations.presentationsWithProvidersAtom,
    selectTopbar,
  );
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
    const bridge:
      | (NonNullable<typeof window.desktopBridge> & {
          getQuotaProfileMigration?: () => Promise<QuotaProfileMigration | null>;
        })
      | undefined = window.desktopBridge;
    void bridge
      ?.getQuotaProfileMigration?.()
      .then((result) => {
        if (active && result) setSelectTopbar(() => createQuotaTopbarSelector(result));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [needsLookup]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Persist proven ID changes, re-reading current edits before the write.
  useEffect(() => {
    if (preferences !== storedPreferences)
      setPreferences((latest) => migrateQuotaPreferences(latest, accounts));
  }, [accounts, preferences, storedPreferences, setPreferences]);
  const [now, setNow] = useState(() => Date.now());
  const connectedEnvironments = useConnectedEnvironmentIds();
  const [panelOpen, setPanelOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [failed, setFailed] = useState(false);
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const navigate = useNavigate();
  const params = useParams({ strict: false });
  const routeThread = resolveThreadRouteRef(params);
  const threadShell = useQuietThreadShell(routeThread);
  const current =
    routeThread && threadShell
      ? {
          environmentId: routeThread.environmentId,
          instanceId: resolveThreadProviderStack(threadShell).at(-1)!,
        }
      : null;
  const primaryEnvironmentId = useAtomValue(primaryEnvironmentIdAtom);
  const preferredEnvironmentId = routeThread?.environmentId ?? primaryEnvironmentId;
  const codexPool = codexQuotaPool(presentations, preferredEnvironmentId, current?.instanceId, now);
  const customApiBalanceProviders = collectCustomApiBalanceProviders(
    presentations,
    preferredEnvironmentId,
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Maintain the visibility listener and minute timer that advance quota age labels.
  useEffect(() => {
    if (!panelOpen) return;
    const advance = () => {
      if (!document.hidden) setNow(Date.now());
    };
    const timer = window.setInterval(advance, 60_000);
    document.addEventListener("visibilitychange", advance);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", advance);
    };
  }, [panelOpen]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Schedule only the next reading-expiry boundary while the native quota popup is closed.
  useEffect(() => {
    if (panelOpen) return;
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
  }, [accounts, codexPool, panelOpen, now]);
  const refresh = async (automatic: boolean) => {
    if (refreshing) return;
    setRefreshing(true);
    setFailed(false);
    await (async () => {
      try {
        const results = await Promise.all(
          [...appAtomRegistry.get(environmentPresentations.presentationsWithProvidersAtom)].map(
            ([environmentId, p]) => {
              if (
                p.connection.phase !== "connected" ||
                !readEnvironmentScope(environmentId, AuthProvidersManageScope)
              )
                return;
              return refreshUsageLimits(
                environmentId,
                () => refreshProviders({ environmentId, input: {} }),
                automatic,
              );
            },
          ),
        );
        if (results.some((result) => result?._tag === "Failure")) setFailed(true);
      } catch {
        setFailed(true);
      }
    })().finally(() => {
      setNow(Date.now());
      setRefreshing(false);
    });
  };
  const autoRefresh = useStableCallback(() => refresh(true));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Own the visible-only quota refresh timer so readings stay current without opening the popup.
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
  const nextReset = Math.min(
    ...accounts.flatMap((account) =>
      account.connected
        ? (account.limits?.windows ?? [])
            .map((window) => Date.parse(window.resetsAt ?? ""))
            .filter((at) => at > now && at <= now + QUOTA_TOPBAR_REFRESH_MS)
        : [],
    ),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Wake once at an upcoming reset; the regular probe covers later windows.
  useEffect(() => {
    const delay = nextReset - Date.now();
    if (!Number.isFinite(delay)) return;
    const timer = window.setTimeout(
      () => {
        if (!document.hidden) void autoRefresh();
      },
      Math.max(0, delay),
    );
    return () => window.clearTimeout(timer);
  }, [autoRefresh, nextReset]);
  if (!codexPool && !accounts.some(hasQuotaDetails) && customApiBalanceProviders.length === 0) {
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
          setPanelOpen(value);
          if (value) setNow(Date.now());
        }}
        accounts={visibleAccounts}
        codexPool={codexPool}
        customApiBalanceProviders={customApiBalanceProviders}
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
  const tone = poolWindowTone(percent);
  const barTone = resolveQuotaVisualTone({ remaining: percent });
  const label =
    driver === "antigravity"
      ? windowName(usageWindow, true)
      : usageWindow.kind === "session"
        ? qt("5-hour")
        : usageWindow.kind === "weekly"
          ? qt("Weekly")
          : usageWindow.kind === "monthly"
            ? qt("Monthly")
            : quotaWindowLabel(usageWindow.label, locale === "zh-CN");
  const resetsIn = formatQuotaResetCountdown(usageWindow, now, qt, "row");
  return (
    <div className="flex items-center gap-2 text-2xs leading-tight tabular-nums">
      <span className="w-18 shrink-0 truncate text-muted-foreground">{label}</span>
      <span
        className={cn(styles["qh-bar-track"], "flex-1")}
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
      <span className={cn("w-8 shrink-0 text-right font-semibold", POOL_TEXT_TONE_CLASS[tone])}>
        {percent}%
      </span>
      {resetsIn ? (
        <span className="w-16 shrink-0 text-right whitespace-nowrap text-muted-foreground">
          {resetsIn}
        </span>
      ) : null}
    </div>
  );
}

interface SidebarQuotaSummaryCardViewProps {
  readonly rows: readonly SidebarQuotaSummaryRow[];
  readonly cards: readonly SidebarQuotaCardItem[];
  readonly httpCards?: readonly SidebarHttpQuotaCardItem[] | undefined;
  readonly customApiBalanceProviders?: readonly CustomApiBalanceProviderEntry[] | undefined;
  readonly now: number;
  readonly loading?: boolean | undefined;
  readonly active?: boolean | undefined;
  readonly collapsed: boolean;
  readonly onCollapsedChange: (collapsed: boolean) => void;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onRefresh: (automatic: boolean) => void;
  readonly refreshing?: boolean | undefined;
  readonly onOpenUsage: () => void;
  readonly updatedLabel?: string | undefined;
  readonly side?: "top" | "bottom" | "left" | "right" | undefined;
  readonly align?: "start" | "center" | "end" | undefined;
  readonly openOnHover?: boolean | undefined;
  readonly className?: string | undefined;
}

export function SidebarQuotaSummaryCardView({
  rows,
  cards,
  httpCards = [],
  customApiBalanceProviders = [],
  now,
  loading = false,
  active = false,
  collapsed,
  onCollapsedChange,
  open,
  onOpenChange,
  onRefresh,
  refreshing = false,
  onOpenUsage,
  updatedLabel,
  side = "right",
  align = "end",
  openOnHover = true,
  className,
}: SidebarQuotaSummaryCardViewProps) {
  const messages = useMessages();
  const gt = useGT();
  const t = useCodexSwitchText();
  const { t: qt } = useQuotaPanelText();
  const customBalances = useAutoCustomApiBalances(customApiBalanceProviders);
  const [codexAccountsExpanded, setCodexAccountsExpanded] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);

  if (loading && rows.length === 0) {
    return (
      <div
        data-sidebar-quota-summary=""
        data-state="loading"
        aria-busy="true"
        aria-label={copy("Loading")}
        className={cn(styles["quota-sidebar-card"], "flex flex-col gap-1.5 px-2.5 py-2", className)}
      >
        <div className="flex h-4 items-center justify-between gap-2">
          <span className="text-2xs text-sidebar-muted-foreground">{gt("Subscription quota")}</span>
        </div>
        <div className="flex flex-col gap-1" aria-hidden="true">
          <div className={styles["quota-summary-skeleton-row"]}>
            <span className="h-2.5 w-11 rounded bg-sidebar-foreground/10" />
            <span className="h-0.75 rounded-full bg-sidebar-foreground/12" />
            <span className="ml-auto h-2.5 w-7 rounded bg-sidebar-foreground/10" />
          </div>
          <div className={styles["quota-summary-skeleton-row"]}>
            <span className="h-2.5 w-10 rounded bg-sidebar-foreground/8" />
            <span className="h-0.75 rounded-full bg-sidebar-foreground/10" />
            <span className="ml-auto h-2.5 w-7 rounded bg-sidebar-foreground/8" />
          </div>
        </div>
      </div>
    );
  }

  if (rows.length === 0 && customApiBalanceProviders.length === 0) {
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

  const alertHealth = sidebarQuotaSummaryAlertHealth(rows);
  const triggerAriaLabel = `${qt("Quota")} · ${rows.map((row) => row.tooltip).join(" · ")}${customBalances.summary ? ` · ${customBalances.summary}` : ""}`;
  const hasPopoverCards =
    cards.length > 0 || httpCards.length > 0 || customApiBalanceProviders.length > 0;
  const headerTitle =
    rows.length > 0
      ? gt("Subscription quota")
      : (customBalances.siteNames ?? gt("Subscription quota"));
  const headerBalance =
    rows.length > 0
      ? customBalances.summary
      : (customBalances.totalAmount ?? (customBalances.checking ? "…" : null));

  const handleOpenChange = (next: boolean) => {
    if (!next) setCodexAccountsExpanded(false);
    onOpenChange(next);
    if (next) onRefresh(true);
  };

  return (
    <div
      ref={cardRef}
      data-sidebar-quota-summary=""
      data-state="ready"
      data-collapsed={collapsed ? "true" : "false"}
      className={cn(styles["quota-sidebar-card"], className)}
    >
      <Popover open={open} onOpenChange={handleOpenChange}>
        <PopoverTrigger
          openOnHover={openOnHover}
          delay={180}
          closeDelay={160}
          render={
            <button
              type="button"
              data-sidebar-quota-trigger=""
              data-collapsed={collapsed ? "true" : "false"}
              aria-label={triggerAriaLabel}
              className={styles["quota-sidebar-trigger"]}
            />
          }
        >
          {collapsed ? (
            <span
              data-sidebar-quota-collapsed-strip=""
              className="block min-w-0 truncate text-2xs leading-4.5 text-sidebar-foreground/85"
            >
              {rows.map((row, index) => {
                const tone = sidebarRowTone(row.health);
                return (
                  <span key={row.id} data-sidebar-quota-compact-item={row.id} className="inline">
                    {index > 0 ? (
                      <span aria-hidden="true" className="mx-1.5 text-sidebar-muted-foreground/55">
                        ·
                      </span>
                    ) : null}
                    <span className={styles["quota-summary-label"]} data-tone={tone}>
                      {row.shortLabel}
                    </span>{" "}
                    {row.window && row.remainingPercent !== null ? (
                      <span>{summaryQuotaWindowLabel(row.window, qt)} </span>
                    ) : null}
                    <span
                      className={cn(QUOTA_ROUNDED_NUM_CLASS, styles["quota-summary-pct"])}
                      data-tone={tone}
                    >
                      {formatSummaryPercentText(row)}
                    </span>
                  </span>
                );
              })}
              {customBalances.summary ? (
                <>
                  {rows.length > 0 ? (
                    <span aria-hidden="true" className="mx-1.5 text-sidebar-muted-foreground/55">
                      ·
                    </span>
                  ) : null}
                  <strong className={styles["quota-sidebar-balance"]}>
                    {customBalances.summary}
                  </strong>
                </>
              ) : null}
            </span>
          ) : (
            <>
              <div className={styles["quota-sidebar-head"]}>
                <span className={styles["quota-sidebar-title"]}>
                  {alertHealth === "critical" ? (
                    <span
                      aria-hidden="true"
                      data-sidebar-quota-alert="critical"
                      className="size-1.25 shrink-0 rounded-full bg-destructive"
                    />
                  ) : null}
                  <span className="truncate">{headerTitle}</span>
                </span>
                {headerBalance ? (
                  <strong data-sidebar-quota-balance="" className={styles["quota-sidebar-balance"]}>
                    {headerBalance}
                  </strong>
                ) : null}
              </div>
              {rows.length > 0 ? (
                <div className={styles["quota-summary-rows"]}>
                  {rows.map((row) => {
                    const tone = sidebarRowTone(row.health);
                    const isHot = row.health === "critical" || row.health === "error";
                    return (
                      <div
                        key={row.id}
                        data-sidebar-quota-row={row.id}
                        data-health={row.health}
                        data-hot={isHot || undefined}
                        className={styles["quota-summary-row"]}
                      >
                        <span className={styles["quota-summary-label"]} data-tone={tone}>
                          <span className="min-w-0 truncate">{row.shortLabel}</span>
                          {row.accountCount !== undefined && row.accountCount > 1 ? (
                            <span
                              data-sidebar-quota-count={row.accountCount}
                              className={cn(
                                QUOTA_ROUNDED_NUM_CLASS,
                                "shrink-0 text-3xs leading-none text-sidebar-muted-foreground",
                              )}
                            >
                              {row.accountCount}
                            </span>
                          ) : null}
                        </span>
                        <span aria-hidden="true" className={styles["qh-bar-track"]}>
                          <span
                            data-sidebar-quota-bar={row.health}
                            data-driver={row.provider}
                            data-tone={tone}
                            className={styles["qh-bar-fill"]}
                            style={{
                              width:
                                row.remainingPercent !== null && row.remainingPercent > 0
                                  ? `max(3px, ${row.remainingPercent}%)`
                                  : "0%",
                            }}
                          />
                        </span>
                        <span className="flex items-center gap-1 whitespace-nowrap">
                          {row.window && row.remainingPercent !== null ? (
                            <span data-sidebar-quota-window="">
                              {summaryQuotaWindowLabel(row.window, qt)}
                            </span>
                          ) : null}
                          <span
                            data-sidebar-quota-value=""
                            data-tone={tone}
                            className={cn(QUOTA_ROUNDED_NUM_CLASS, styles["quota-summary-pct"])}
                          >
                            {formatSummaryPercentText(row)}
                          </span>
                        </span>
                      </div>
                    );
                  })}
                </div>
              ) : null}
            </>
          )}
        </PopoverTrigger>
        <PopoverPopup
          anchor={cardRef}
          side={side}
          align={align}
          sideOffset={8}
          width="md"
          padding="compact"
          data-usage-portal
          data-sidebar-quota-popup=""
        >
          <div className="flex items-center justify-between gap-2">
            <PopoverTitle>{gt("Live quota & reset countdown")}</PopoverTitle>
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

          <div className="mt-2 flex max-h-80 flex-col divide-y divide-border overflow-x-hidden overflow-y-auto pr-0.5">
            {hasPopoverCards ? (
              <>
                {cards.map((card, cardIndex) => {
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
                      ) : card.windows.length > 0 ? (
                        <div className="flex flex-col gap-1">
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

                      {card.isCodexPool && card.codexPool && card.codexPool.accounts.length >= 2 ? (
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
                {httpCards.map((source, sourceIndex) => (
                  <div
                    key={source.id}
                    data-sidebar-quota-card={source.id}
                    className="flex flex-col gap-1.5 py-2.5 first:pt-1 last:pb-1"
                  >
                    <div className="flex items-center gap-1.5">
                      <GlobeIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                      <span className="min-w-0 truncate text-xs font-medium text-foreground">
                        {source.label}
                      </span>
                      {source.accountCount > 1 ? (
                        <span
                          className={cn(
                            QUOTA_ROUNDED_NUM_CLASS,
                            "ml-auto shrink-0 text-xs font-medium text-muted-foreground",
                          )}
                        >
                          {source.accountCount}
                        </span>
                      ) : null}
                    </div>
                    {source.error ? (
                      <p className="text-xs font-medium text-destructive-foreground">
                        {formatUsageErrorForClient(source.error, messages)}
                      </p>
                    ) : source.windows.length > 0 ? (
                      <div className="flex flex-col gap-1">
                        {source.windows.map((window, windowIndex) => (
                          <SidebarQuotaWindowRow
                            key={`${window.kind}:${window.id}`}
                            window={window}
                            driver="custom"
                            now={now}
                            delayMs={30 + ((cards.length + sourceIndex) * 2 + windowIndex) * 20}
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
                    <CustomApiBalanceList providers={customApiBalanceProviders} bordered={false} />
                  </div>
                ) : null}
              </>
            ) : (
              <p className="px-1 py-4 text-center text-xs text-muted-foreground">
                {copy("No quota sources yet. Connect or refresh to check.")}
              </p>
            )}
          </div>

          <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-border pt-2">
            <span className="truncate text-xs text-muted-foreground tabular-nums">
              {updatedLabel ? `${copy("Updated ")}${updatedLabel}` : ""}
            </span>
            <Button
              variant="ghost-muted"
              size="xs"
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
        </PopoverPopup>
      </Popover>

      <Tooltip>
        <TooltipTrigger
          render={
            <button
              type="button"
              data-sidebar-quota-collapse-toggle=""
              aria-expanded={!collapsed}
              aria-label={collapsed ? copy("Expand") : copy("Collapse")}
              onPointerDown={(event) => {
                event.stopPropagation();
              }}
              onClick={(event) => {
                event.stopPropagation();
                if (open) onOpenChange(false);
                onCollapsedChange(!collapsed);
              }}
              className="absolute top-1.5 right-1.5 inline-flex size-5 cursor-pointer items-center justify-center rounded-md text-sidebar-muted-foreground outline-none transition-colors hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
            />
          }
        >
          {collapsed ? (
            <ChevronUpIcon aria-hidden className="size-3.5" />
          ) : (
            <ChevronDownIcon aria-hidden className="size-3.5" />
          )}
        </TooltipTrigger>
        <TooltipPopup side="top">{collapsed ? copy("Expand") : copy("Collapse")}</TooltipPopup>
      </Tooltip>
    </div>
  );
}

interface SidebarQuotaSummaryCardProps {
  readonly active?: boolean | undefined;
  readonly onOpenUsage?: (() => void) | undefined;
  readonly className?: string | undefined;
}

export function SidebarQuotaSummaryCard({
  active = false,
  onOpenUsage,
  className,
}: SidebarQuotaSummaryCardProps = {}) {
  useLocale();
  const isMobile = useIsMobile();
  const [selectTopbar] = useState(createQuotaTopbarSelector);
  const { accounts, presentations } = useAtomValue(
    environmentPresentations.presentationsWithProvidersAtom,
    selectTopbar,
  );
  const [collapsed, setCollapsed] = useLocalStorage(
    SIDEBAR_QUOTA_COLLAPSED_KEY,
    false,
    Schema.Boolean,
  );
  const [now, setNow] = useState(() => Date.now());
  const [open, setOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const navigate = useNavigate();
  const params = useParams({ strict: false });
  const routeThread = resolveThreadRouteRef(params);
  const threadShell = useQuietThreadShell(routeThread);
  const activeInstanceId =
    routeThread && threadShell ? resolveThreadProviderStack(threadShell).at(-1) : undefined;
  const primaryEnvironmentId = useAtomValue(primaryEnvironmentIdAtom);
  const preferredEnvironmentId = routeThread?.environmentId ?? primaryEnvironmentId;
  const codexPool = codexQuotaPool(presentations, preferredEnvironmentId, activeInstanceId, now);
  const customApiBalanceProviders = collectCustomApiBalanceProviders(
    presentations,
    preferredEnvironmentId,
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keep reset countdowns fresh once per minute only while the sidebar quota popover is open.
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
  }, [open]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Advance the clock at the next reading-expiry boundary so always-visible sidebar quota rows stay accurate.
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
  }, [accounts, codexPool, open, now]);

  const refresh = async (automatic: boolean) => {
    if (refreshing) return;
    setRefreshing(true);
    await (async () => {
      try {
        await Promise.all(
          [...appAtomRegistry.get(environmentPresentations.presentationsWithProvidersAtom)].map(
            ([environmentId, p]) => {
              if (
                p.connection.phase !== "connected" ||
                !readEnvironmentScope(environmentId, AuthProvidersManageScope)
              )
                return;
              return refreshUsageLimits(
                environmentId,
                () => refreshProviders({ environmentId, input: {} }),
                automatic,
              );
            },
          ),
        );
      } catch {
        // Keep last-known readings visible when a background probe fails.
      }
    })().finally(() => {
      setNow(Date.now());
      setRefreshing(false);
    });
  };

  const autoRefresh = useStableCallback(() => refresh(true));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Own the visible-only periodic quota refresh timer so sidebar readings stay current without opening the popover.
  useEffect(() => {
    const tick = () => {
      if (!document.hidden) void autoRefresh();
    };
    const timer = window.setInterval(tick, QUOTA_TOPBAR_REFRESH_MS);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [autoRefresh]);

  const cards = buildSidebarQuotaCards({ accounts, codexPool, now });
  const httpCards = buildSidebarHttpQuotaCards(presentations, now);
  const rows = buildSidebarQuotaSummaryRows({ accounts, codexPool, presentations, now });
  const loading =
    rows.length === 0 &&
    [...presentations.values()].some(
      (presentation) =>
        presentation.serverConfig === null && presentation.connection.phase !== "disconnected",
    );
  const updatedLabel = latestStamp(accounts);

  return (
    <SidebarQuotaSummaryCardView
      rows={rows}
      cards={cards}
      httpCards={httpCards}
      customApiBalanceProviders={customApiBalanceProviders}
      now={now}
      loading={loading}
      active={active}
      collapsed={collapsed}
      onCollapsedChange={setCollapsed}
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setNow(Date.now());
      }}
      onRefresh={(automatic) => void refresh(automatic)}
      refreshing={refreshing}
      onOpenUsage={onOpenUsage ?? (() => void navigate({ to: "/usage" }))}
      updatedLabel={updatedLabel || undefined}
      side={isMobile ? "top" : "right"}
      align={isMobile ? "center" : "end"}
      openOnHover={!isMobile}
      className={className}
    />
  );
}
