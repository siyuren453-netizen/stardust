import { UsageSegments } from "./UsageSegments";
import { Toggle } from "../ui/toggle-group";
import { useLocale } from "gt-react";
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
  quotaPins,
  quotaShownIds,
  quotaState,
  quotaWindow,
  selectQuotaTopbarPrimaryAccount,
  shortQuotaAccountLabel,
  sidebarQuotaSummaryAlertHealth,
  sortQuotaAccounts,
  type CodexQuotaPool,
  type CustomApiBalanceProviderEntry,
  type QuotaAccount,
  type QuotaPreferences,
  type SidebarHttpQuotaCardItem,
  type SidebarQuotaCardItem,
  type SidebarQuotaHealthLevel,
  type SidebarQuotaSummaryRow,
} from "./quotaTopbarModel";
import { CustomApiBalanceList } from "../../custom/CustomApiBalanceCard";
import styles from "./quotaTopbar.module.css";
import { useStableCallback } from "../../hooks/useStableCallback";
import { cn } from "../../lib/utils";
import { quotaPlanLabel, quotaWindowLabel } from "./usageQuotaPresentation";
import { quotaPanelText, useQuotaPanelText } from "../../custom/i18n/quotaPanelText";
import {
  formatQuotaAccountIdentity,
  formatQuotaResetCountdown,
  resolveAccountUnavailableReason,
  type QuotaRemainingTone,
} from "./quotaPanelPresentation";
import { Badge } from "../ui/badge";
import { primaryEnvironmentIdAtom } from "../../state/primaryEnvironment";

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
function NameTip({ account }: { readonly account: QuotaAccount }) {
  return (
    <Tooltip>
      <TooltipTrigger render={<strong />}>{account.title}</TooltipTrigger>
      <TooltipPopup side="top">{fullName(account)}</TooltipPopup>
    </Tooltip>
  );
}
/** The name shown for a login, with its driver after it when they differ. */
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
/** When a window resets, as a plain time ("今天 02:20 重置"); countdowns live on the limits page. */
function resetLabel(window: ReturnType<typeof quotaWindow>, now: number, bare = false) {
  const reset = Date.parse(window?.resetsAt ?? "");
  if (!Number.isFinite(reset) || reset <= now) return "";
  const at = new Date(reset);
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const days = Math.floor((at.getTime() - today.getTime()) / 86_400_000);
  const locale = readUiLocale();
  const time = at.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit", hour12: false });
  const day =
    days === 0
      ? copy("Today")
      : days === 1
        ? copy("Tomorrow")
        : days < 7
          ? at.toLocaleDateString(locale, { weekday: "short" })
          : at.toLocaleDateString(locale, { month: "numeric", day: "numeric" });
  return bare ? `${day} ${time}` : copy("Resets {day} {time}", { day, time });
}
type QuotaWindowRow = NonNullable<ReturnType<typeof quotaWindow>>;
/** Splits "Gemini · 本周" into a group and a window so shared pools read as small groups. */
function windowParts(window: QuotaWindowRow) {
  if (window.id === "3p-weekly") return { group: copy("Claude/GPT shared"), name: copy("Weekly") };
  const name = windowName(window);
  const at = name.lastIndexOf(" · ");
  return at > 0 ? { group: name.slice(0, at), name: name.slice(at + 3) } : { group: "", name };
}
function groupedWindows(windows: readonly QuotaWindowRow[]) {
  const groups = new Map<string, Array<{ window: QuotaWindowRow; name: string }>>();
  for (const window of windows) {
    const { group, name } = windowParts(window);
    groups.set(group, [...(groups.get(group) ?? []), { window, name }]);
  }
  const order = (w: QuotaWindowRow) => (w.kind === "session" ? 0 : w.kind === "weekly" ? 1 : 2);
  return [...groups].map(([group, rows]) => ({
    group,
    rows: rows.toSorted((a, b) => order(a.window) - order(b.window)),
  }));
}
function latestStamp(accounts: readonly QuotaAccount[]) {
  const checked = Math.max(...accounts.map((a) => Date.parse(a.limits?.checkedAt ?? "") || 0), 0);
  return checked
    ? new Date(checked).toLocaleString(readUiLocale(), {
        month: "numeric",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "";
}
function QuotaIcon({
  account,
  remaining,
  dim = false,
  compact = false,
}: {
  readonly account: QuotaAccount;
  readonly remaining: number | null;
  readonly dim?: boolean;
  readonly compact?: boolean;
}) {
  return (
    <span
      className={styles["quota-ring"]}
      data-dim={dim || undefined}
      data-compact={compact || undefined}
      data-driver={account.driver}
      data-remaining={remaining ?? undefined}
      data-apple-low={remaining !== null && remaining <= 30 ? "" : undefined}
      data-critical={remaining !== null && remaining <= 10 ? "" : undefined}
      aria-hidden={compact || undefined}
      style={{ "--quota-progress": `${remaining ?? 0}%` } as CSSProperties}
    >
      {!compact ? (
        <ProviderInstanceIcon
          driverKind={account.driver}
          displayName={account.title}
          className="size-5"
          iconClassName="size-3.5"
        />
      ) : (
        <span />
      )}
    </span>
  );
}
/** The popup's open spring (apple.css, 360ms) plus a frame; deferred work starts after it settles. */
const QUOTA_OPEN_SETTLE_MS = 380;

/** Smoothly counts numeric percentage updates on the text node without triggering extra React renders. */
function SmoothPercent({ value }: { readonly value: number | null }) {
  const ref = useRef<HTMLSpanElement>(null);
  const previousRef = useRef<number | null>(value);
  const text = value === null ? "–" : `${value}%`;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives a finite 320ms rAF text-node transition only when the percentage changes
  useEffect(() => {
    const node = ref.current;
    const from = previousRef.current;
    previousRef.current = value;
    if (!node || value === null) return;
    if (
      from === null ||
      from === value ||
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    ) {
      node.textContent = `${value}%`;
      return;
    }
    const start = performance.now();
    const duration = 320;
    let frame = 0;
    const step = (now: number) => {
      const progress = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      node.textContent = `${Math.round(from + (value - from) * eased)}%`;
      if (progress < 1) {
        frame = requestAnimationFrame(step);
      }
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [value]);
  return <span ref={ref}>{text}</span>;
}

const QUOTA_ROUNDED_NUM_CLASS = "glimmer-num tabular-nums";

function splitRemainingTemplate(template: string): {
  readonly prefix: string;
  readonly suffix: string;
} {
  const token = "__PCT__%";
  const index = template.indexOf(token);
  if (index >= 0) {
    return {
      prefix: template.slice(0, index),
      suffix: template.slice(index + token.length),
    };
  }
  const fallback = "__PCT__";
  const fallbackIndex = template.indexOf(fallback);
  if (fallbackIndex >= 0) {
    return {
      prefix: template.slice(0, fallbackIndex),
      suffix: template.slice(fallbackIndex + fallback.length),
    };
  }
  return { prefix: "", suffix: "" };
}

function isCriticalRemaining(remaining: number | null): boolean {
  return (
    remaining !== null &&
    Number.isFinite(remaining) &&
    remaining <= SIDEBAR_QUOTA_CRITICAL_REMAINING_PERCENT
  );
}

const POOL_BAR_TONE_CLASS: Record<QuotaRemainingTone, string> = {
  healthy: "bg-foreground/82",
  warning: "bg-foreground/82",
  critical: "bg-(--glimmer-bad)",
  unavailable: "bg-muted-foreground/35",
};

const POOL_TEXT_TONE_CLASS: Record<QuotaRemainingTone, string> = {
  healthy: "text-foreground",
  warning: "text-foreground",
  critical: "text-(--glimmer-bad)",
  unavailable: "text-muted-foreground",
};

const POOL_DOT_TONE_CLASS: Record<QuotaRemainingTone, string> = {
  healthy: "bg-foreground/55",
  warning: "bg-foreground/55",
  critical: "bg-(--glimmer-bad)",
  unavailable: "bg-muted-foreground/45",
};

function poolWindowTone(percent: number | null): QuotaRemainingTone {
  if (percent === null || !Number.isFinite(percent)) return "unavailable";
  return isCriticalRemaining(percent) ? "critical" : "healthy";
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
        className="flex min-h-7 w-full cursor-pointer items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-muted-foreground outline-none transition-[background-color,color,transform] duration-150 ease-out hover:bg-accent/60 hover:text-foreground active:scale-[0.98] focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring pointer-coarse:min-h-9 motion-reduce:transition-colors motion-reduce:active:scale-100"
      >
        <ChevronRightIcon
          aria-hidden
          className={cn(
            "size-3.5 shrink-0 transition-transform duration-180 ease-out motion-reduce:transition-none",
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

function buildPrimaryAriaLabel({
  primary,
  primaryPoolAuthIssue,
  t,
}: {
  readonly primary: ReturnType<typeof selectQuotaTopbarPrimaryAccount>;
  readonly primaryPoolAuthIssue: ReturnType<typeof codexPoolAuthSummary>;
  readonly t: ReturnType<typeof useCodexSwitchText>;
}): string {
  if (primary === null) return copy("View quotas");
  if (primary.account.id === CODEX_QUOTA_POOL_ID) {
    return primaryPoolAuthIssue
      ? `${t("Codex smart account pool")} · ${t(primaryPoolAuthIssue)}`
      : `${t("Codex smart account pool")} · ${t("5 hours")} ${poolRemaining(primary.account, "session")} · ${t("This week")} ${poolRemaining(primary.account, "weekly")}`;
  }
  if (primary.blocked) {
    return `${fullName(primary.account)} · ${t(primary.blocked)}`;
  }
  const checkedAt = Date.parse(primary.account.limits?.checkedAt ?? "");
  const readTime =
    primary.state === "stale" && Number.isFinite(checkedAt)
      ? ` ${new Date(checkedAt).toLocaleTimeString(readUiLocale(), { hour: "2-digit", minute: "2-digit" })}`
      : "";
  return copy("{provider} · {plan} · {window} · {state}{time} · {remaining}%", {
    provider: fullName(primary.account),
    plan: quotaPlanLabel(primary.account.alias),
    window: primary.window ? windowName(primary.window) : "",
    state: stateLabel(primary.state),
    time: readTime,
    remaining: primary.remaining === null ? "–" : primary.remaining,
  });
}

export function QuotaTopbarView({
  accounts,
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
}) {
  const t = useCodexSwitchText();
  const { t: qt } = useQuotaPanelText();
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<"overview" | "all" | "settings">("overview");
  // Which top-bar chip opened the panel (for aria-expanded); rows no longer collapse.
  const [expanded, setExpanded] = useState<string | null>(null);
  const [codexAccountsExpanded, setCodexAccountsExpanded] = useState(false);
  const [feedback, setFeedback] = useState("");
  // V9: the panel grows out of (and shrinks back into) whichever chip or button opened it.
  const topbarRef = useRef<HTMLDivElement>(null);
  const originRef = useRef<HTMLElement | null>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  // V11 smoothness: the automatic quota probe re-renders provider state app-wide, so it starts
  // only after the 360ms open spring instead of competing with it for frames.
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
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the popup DOM node's transform-origin on the opening chip before the open transition paints
  useLayoutEffect(() => {
    if (!open) return;
    // The portal can mount (and get its width) a frame after `open` flips; retry briefly.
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
  const primary = selectQuotaTopbarPrimaryAccount({ accounts, preferences, current, now });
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
  const show = (id: string | null, from: HTMLElement | null) => {
    originRef.current = from;
    if (open && expanded === id && view === "overview") {
      applyTransformOrigin(from);
      setOpen(false);
      setCodexAccountsExpanded(false);
      onOpenChange?.(false);
      return;
    }
    setView("overview");
    setExpanded(id);
    if (id !== CODEX_QUOTA_POOL_ID) setCodexAccountsExpanded(false);
    if (open) {
      applyTransformOrigin(from);
      return;
    }
    setCodexAccountsExpanded(false);
    setOpen(true);
    onOpenChange?.(true);
    if (refreshTimerRef.current !== null) window.clearTimeout(refreshTimerRef.current);
    refreshTimerRef.current = window.setTimeout(() => {
      refreshTimerRef.current = null;
      onRefresh(true);
    }, QUOTA_OPEN_SETTLE_MS);
  };
  const title = copy("Quotas");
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
  const quotaStamp = latestStamp(
    displayAccounts.filter((account) => account.id !== CODEX_QUOTA_POOL_ID),
  );
  const remainingParts = splitRemainingTemplate(
    copy("{remaining}% left", { remaining: "__PCT__" }),
  );
  const primaryPoolAuthIssue =
    primary?.account.id === CODEX_QUOTA_POOL_ID ? codexPoolAuthSummary(codexPool) : undefined;
  const primaryDisplayName = primary ? shortQuotaAccountLabel(primary.account) : "";
  const primaryIsCritical =
    primary !== null &&
    (Boolean(primaryPoolAuthIssue) ||
      Boolean(primary.blocked) ||
      (primary.state === "current" && isCriticalRemaining(primary.remaining)));
  const primaryAriaLabel = buildPrimaryAriaLabel({ primary, primaryPoolAuthIssue, t });
  const triggerButton =
    primary !== null ? (
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              type="button"
              className={cn(
                styles["quota-mini-trigger"],
                primaryIsCritical && styles["quota-mini-critical"],
              )}
              data-quota-id={primary.account.id}
              data-quota-driver={primary.account.driver}
              data-current={primary.followed || undefined}
              data-critical={primaryIsCritical || undefined}
              data-stale={primary.state !== "current" || undefined}
              aria-label={primaryAriaLabel}
              aria-expanded={open}
              onPointerDown={(event) => {
                if (open) event.stopPropagation();
              }}
              onClick={(event) => show(primary.account.id, event.currentTarget)}
            />
          }
        >
          {preferences.showNames ? (
            <>
              <span className={styles["quota-mini-name"]} data-quota-name="">
                {primaryDisplayName}
              </span>{" "}
            </>
          ) : null}
          {primaryPoolAuthIssue ? (
            <span className={styles["quota-mini-value"]}>{t(primaryPoolAuthIssue)}</span>
          ) : primary.blocked ? (
            <span className={styles["quota-mini-value"]}>{t(primary.blocked)}</span>
          ) : primary.remaining !== null ? (
            <span className={styles["quota-mini-reading"]}>
              {remainingParts.prefix ? <span>{remainingParts.prefix}</span> : null}
              <b className={styles["quota-mini-value"]}>
                <SmoothPercent key={primary.account.id} value={primary.remaining} />
              </b>
              {remainingParts.suffix ? <span>{remainingParts.suffix}</span> : null}
            </span>
          ) : (
            <span className={styles["quota-mini-value"]}>–</span>
          )}
        </TooltipTrigger>
        <TooltipPopup side="bottom">{primaryAriaLabel}</TooltipPopup>
      </Tooltip>
    ) : (
      <button
        type="button"
        className={styles["quota-mini-trigger"]}
        aria-label={copy("View quotas")}
        aria-expanded={open}
        onPointerDown={(event) => {
          if (open) event.stopPropagation();
        }}
        onClick={(event) => show(null, event.currentTarget)}
      >
        <span>{qt("Quota")}</span>
      </button>
    );
  return (
    <div
      ref={topbarRef}
      className={cn(
        styles["quota-topbar"],
        "inline-flex! h-7! min-h-7! max-h-7! items-center! gap-0! rounded-lg! border-0! bg-transparent! p-0! shadow-none! backdrop-blur-none!",
      )}
      data-quota-topbar=""
      data-names={preferences.showNames}
      data-has-chips={primary !== null || undefined}
    >
      {triggerButton}
      <Popover
        open={open}
        onOpenChange={(next, eventDetails) => {
          if (
            !next &&
            eventDetails.reason === "outside-press" &&
            eventDetails.event?.target instanceof Node &&
            topbarRef.current?.contains(eventDetails.event.target)
          ) {
            eventDetails.cancel();
            return;
          }
          if (!next) {
            applyTransformOrigin();
            setCodexAccountsExpanded(false);
          }
          setOpen(next);
          onOpenChange?.(next);
          if (next) {
            setView("overview");
            setExpanded(primary?.account.id ?? null);
            setCodexAccountsExpanded(false);
            setFeedback("");
            onRefresh(true);
          }
        }}
      >
        <PopoverPopup
          ref={popupRef}
          anchor={topbarRef}
          initialFocus={popupRef}
          sideOffset={10}
          data-usage-portal
          data-liquid-quota-popup=""
          align="end"
          width="lg"
          padding="default"
          keepMounted
          touchBackdrop
        >
          <div className={styles["quota-panel"]}>
            <div className={styles["quota-panel-heading"]}>
              {view !== "overview" ? (
                <Button
                  variant="ghost-muted"
                  size="icon-sm"
                  aria-label={copy("Back to quotas")}
                  onClick={() => {
                    setView("overview");
                    setFeedback("");
                  }}
                >
                  <ArrowLeftIcon />
                </Button>
              ) : null}
              <div className={styles["quota-heading-copy"]}>
                <PopoverTitle>
                  {view === "settings"
                    ? copy("Pinned quotas")
                    : view === "all"
                      ? copy("All quotas")
                      : title}
                </PopoverTitle>
                <p>
                  {view === "settings"
                    ? copy("Choose accounts, windows and order")
                    : copy("Remaining · resets")}
                </p>
              </div>
              {view === "settings" ? (
                <span className={styles["quota-counter"]}>{pins.length} / 4</span>
              ) : (
                <div className={styles["quota-heading-actions"]}>
                  <Button
                    variant="ghost-muted"
                    size="icon-sm"
                    disabled={refreshing}
                    aria-label={copy("Refresh quotas")}
                    onClick={() => onRefresh(false)}
                  >
                    <RefreshCwIcon />
                  </Button>
                  <button
                    type="button"
                    className={styles["quota-done-btn"]}
                    onClick={() => {
                      applyTransformOrigin();
                      setOpen(false);
                      setCodexAccountsExpanded(false);
                      onOpenChange?.(false);
                    }}
                  >
                    {copy("Finish setup")}
                  </button>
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
                              <QuotaIcon account={account} remaining={null} />
                              <span>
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
                  <label htmlFor="quota-show-names">{copy("Show provider names")}</label>
                  <Switch
                    id="quota-show-names"
                    size="sm"
                    checked={preferences.showNames}
                    onCheckedChange={(value) => update({ showNames: value })}
                  />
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
                  {displayAccounts.map((account, accountIndex) => {
                    if (account.id === CODEX_QUOTA_POOL_ID && codexPool) {
                      return (
                        <div
                          key={account.id}
                          className={cn(styles["quota-account"], "quota-panel-reveal")}
                          style={
                            {
                              "--quota-row-delay": `${Math.min(accountIndex, 7) * 28}ms`,
                            } as CSSProperties
                          }
                          data-focused={expanded === account.id || undefined}
                          role="group"
                          aria-label={t("Codex smart account pool")}
                        >
                          <div className="flex items-center justify-between gap-2 px-1">
                            <span className="text-stardust-body font-semibold text-foreground">
                              {t("Codex smart account pool")}
                            </span>
                            <span className="text-xs text-muted-foreground">
                              {t(codexPool.settings.codexQuotaPoolEnabled ? "On" : "Off")}
                            </span>
                          </div>
                          <div className="mt-1.5">
                            <CodexPoolDetails
                              pool={codexPool}
                              now={now}
                              expanded={codexAccountsExpanded}
                              onExpandedChange={setCodexAccountsExpanded}
                            />
                          </div>
                        </div>
                      );
                    }
                    const window = quotaWindow(account, preferences),
                      status = quotaState(account, window, now);
                    const blocked = quotaBlockReason(account.limits);
                    const rawWindows =
                      account.limits?.unavailable?.reason === "unsupported"
                        ? []
                        : account.limits?.windows.length
                          ? account.limits.windows
                          : window
                            ? [window]
                            : [];
                    const windows = orderAccountQuotaWindows(account.driver, rawWindows);
                    const showRows = status.state !== "unknown" && windows.length > 0;
                    const note = !account.connected
                      ? copy("Offline · showing cached data")
                      : account.failed
                        ? copy("Probe failed; showing cached data")
                        : "";
                    return (
                      <div
                        className={cn(styles["quota-account"], "quota-panel-reveal")}
                        style={
                          {
                            "--quota-row-delay": `${Math.min(accountIndex, 7) * 28}ms`,
                          } as CSSProperties
                        }
                        data-focused={expanded === account.id || undefined}
                        key={account.id}
                        role="group"
                        aria-label={copy("{provider} · {plan} quota", {
                          provider: fullName(account),
                          plan: quotaPlanLabel(account.alias),
                        })}
                      >
                        <div className={styles["quota-account-row"]}>
                          <QuotaIcon
                            account={account}
                            remaining={status.remaining}
                            dim={status.state !== "current"}
                          />
                          <span className={styles["quota-identity"]}>
                            <NameTip account={account} />
                            <small>
                              <span className={styles["quota-account-prefix"]}>
                                {copy("Account ")}
                              </span>
                              {quotaPlanLabel(account.alias)}
                            </small>
                          </span>
                          <span
                            className={styles["quota-numbers"]}
                            data-critical={
                              (status.state === "current" &&
                                isCriticalRemaining(status.remaining)) ||
                              Boolean(blocked) ||
                              undefined
                            }
                          >
                            <strong>
                              {blocked
                                ? t(blocked)
                                : status.remaining === null
                                  ? stateLabel(status.state)
                                  : `${status.remaining}%`}
                            </strong>
                            {!blocked &&
                            (status.state === "stale" || status.state === "reset" || !showRows) ? (
                              <small>
                                {status.state === "stale"
                                  ? copy("Cached.")
                                  : status.state === "reset"
                                    ? stateLabel(status.state)
                                    : account.limits?.unavailable?.reason === "unsupported"
                                      ? copy("No quota interface for this channel")
                                      : copy("No verified quota available")}
                              </small>
                            ) : null}
                          </span>
                        </div>
                        {showRows ? (
                          <div className={styles["quota-detail"]}>
                            {groupedWindows(windows).map(({ group, rows }) => (
                              <div className={styles["quota-group"]} key={group || "main"}>
                                {group ? (
                                  <p className={styles["quota-group-name"]}>{group}</p>
                                ) : null}
                                {rows.map(({ window: w, name }) => {
                                  const left = Math.max(
                                    0,
                                    Math.min(100, Math.round(100 - w.usedPercent)),
                                  );
                                  const reset = resetLabel(w, now, true);
                                  return (
                                    <div
                                      className={styles["quota-window"]}
                                      key={`${w.kind}:${w.id}`}
                                      data-quota-window
                                    >
                                      <span>{name}</span>
                                      <span className={styles["quota-track"]}>
                                        <i
                                          data-critical={isCriticalRemaining(left) || undefined}
                                          style={{ width: `${left}%` }}
                                        />
                                      </span>
                                      <b>{left}%</b>
                                      <small className={styles["quota-window-reset"]}>
                                        {reset || copy("Not started")}
                                      </small>
                                    </div>
                                  );
                                })}
                              </div>
                            ))}
                            {note ? <p>{note}</p> : null}
                          </div>
                        ) : null}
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
                  {customApiBalanceProviders.length > 0 ? (
                    <CustomApiBalanceList
                      providers={customApiBalanceProviders}
                      bordered={displayAccounts.length > 0}
                    />
                  ) : null}
                </div>
                {quotaStamp ? (
                  <p className={styles["quota-stamp"]}>
                    {copy("Updated ")}
                    {quotaStamp}
                  </p>
                ) : null}
                <div className={styles["quota-panel-footer"]}>
                  <Button variant="ghost-muted" size="xs" onClick={() => setView("settings")}>
                    <SlidersHorizontalIcon />
                    {copy("Customize")}
                  </Button>
                  <Button
                    variant="ghost-muted"
                    size="xs"
                    onClick={() => setView(view === "all" ? "overview" : "all")}
                  >
                    {view === "all"
                      ? copy("Pinned.")
                      : copy("All {count} sources", { count: accounts.length })}
                  </Button>

                  <Button
                    variant="ghost-muted"
                    size="xs"
                    onClick={() => {
                      setOpen(false);
                      onUsage();
                    }}
                  >
                    {copy("Full usage and costs")}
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
  const [selectTopbar] = useState(createQuotaTopbarSelector);
  const { accounts, presentations } = useAtomValue(
    environmentPresentations.presentationsWithProvidersAtom,
    selectTopbar,
  );
  const [preferences, setPreferences] = useLocalStorage(
    QUOTA_PREFERENCES_KEY,
    DEFAULT_QUOTA_PREFERENCES,
    QuotaPreferencesSchema,
  );
  const [now, setNow] = useState(() => Date.now());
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
    // While the popup is open only the age labels advance; probes come from the visible-only refresh timer.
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
    // Every 10 minutes while the window is visible, and on return to it. `refreshUsageLimits`
    // already skips automatic refreshes within 5 minutes of the last one, so this never probes faster.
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
  // Until some login reports a quota (fresh install, nothing signed in, or no readable limits),
  // an empty "Remaining quota" pill is only clutter.
  if (!codexPool && !accounts.some(hasQuotaDetails)) return null;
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
      />
      {failed ? (
        <span className="sr-only" role="status">
          {copy("Quota refresh failed; keeping previous data.")}
        </span>
      ) : null}
    </div>
  );
}

const SUMMARY_BAR_CLASS: Record<SidebarQuotaHealthLevel, string> = {
  healthy: "bg-sidebar-foreground/82",
  warning: "bg-sidebar-foreground/82",
  critical: "bg-(--glimmer-bad)",
  error: "bg-(--glimmer-bad)",
  unknown: "bg-sidebar-muted-foreground/30",
};

const SUMMARY_LABEL_CLASS: Record<SidebarQuotaHealthLevel, string> = {
  healthy: "text-(--glimmer-t2)",
  warning: "text-(--glimmer-t2)",
  critical: "text-(--glimmer-bad)",
  error: "text-(--glimmer-bad)",
  unknown: "text-sidebar-muted-foreground",
};

const SUMMARY_PERCENT_CLASS: Record<SidebarQuotaHealthLevel, string> = {
  healthy: "text-sidebar-foreground",
  warning: "text-sidebar-foreground",
  critical: "text-(--glimmer-bad)",
  error: "text-(--glimmer-bad)",
  unknown: "text-sidebar-muted-foreground",
};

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
  const t = useCodexSwitchText();
  const { t: qt } = useQuotaPanelText();
  const [codexAccountsExpanded, setCodexAccountsExpanded] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);

  if (loading && rows.length === 0) {
    return (
      <div
        data-sidebar-quota-summary=""
        data-state="loading"
        aria-busy="true"
        aria-label={copy("Loading")}
        className={cn("flex flex-col gap-1 px-2 pt-1.5 pb-0.5", className)}
      >
        <div className="flex h-5.5 items-center justify-between gap-2">
          <span className="text-xs leading-5.5 text-sidebar-muted-foreground">
            {copy("Remaining quota")}
          </span>
        </div>
        <div className="flex flex-col" aria-hidden="true">
          <div className={styles["quota-summary-skeleton-row"]}>
            <span className="h-2.5 w-11 rounded bg-sidebar-foreground/10" />
            <span className="h-0.75 rounded-xs bg-sidebar-foreground/12" />
            <span className="ml-auto h-2.5 w-7 rounded bg-sidebar-foreground/10" />
          </div>
          <div className={styles["quota-summary-skeleton-row"]}>
            <span className="h-2.5 w-10 rounded bg-sidebar-foreground/8" />
            <span className="h-0.75 rounded-xs bg-sidebar-foreground/10" />
            <span className="ml-auto h-2.5 w-7 rounded bg-sidebar-foreground/8" />
          </div>
        </div>
      </div>
    );
  }

  if (rows.length === 0) {
    return (
      <button
        type="button"
        data-sidebar-quota-summary=""
        data-state="empty"
        onClick={onOpenUsage}
        className={cn(
          "flex h-7 w-full cursor-pointer items-center gap-2 rounded-lg px-2 text-left text-xs font-medium text-sidebar-muted-foreground outline-none transition-colors duration-(--motion-hover) hover:bg-(--glimmer-hover) hover:text-sidebar-foreground focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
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
  const triggerAriaLabel = `${qt("Quota")} · ${rows.map((row) => row.tooltip).join(" · ")}`;
  const hasPopoverCards =
    cards.length > 0 || httpCards.length > 0 || customApiBalanceProviders.length > 0;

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
      className={cn("relative pt-1", className)}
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
              aria-label={triggerAriaLabel}
              className={cn(
                "block w-full cursor-pointer rounded-lg text-left outline-none transition-colors duration-(--motion-hover) hover:bg-(--glimmer-hover) focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
                (active || open) && "bg-(--glimmer-hover)",
                collapsed ? "py-1 pl-2 pr-7" : "px-2 pt-1 pb-1.5",
              )}
            />
          }
        >
          {collapsed ? (
            <span
              data-sidebar-quota-collapsed-strip=""
              className="block min-w-0 truncate text-xs leading-5 text-sidebar-foreground/80"
            >
              {rows.map((row, index) => (
                <span key={row.id} data-sidebar-quota-compact-item={row.id} className="inline">
                  {index > 0 ? (
                    <span aria-hidden="true" className="mx-1.5 text-sidebar-muted-foreground/55">
                      ·
                    </span>
                  ) : null}
                  <span className={cn("font-normal", SUMMARY_LABEL_CLASS[row.health])}>
                    {row.shortLabel}
                  </span>{" "}
                  <span
                    className={cn(
                      QUOTA_ROUNDED_NUM_CLASS,
                      "font-semibold",
                      SUMMARY_PERCENT_CLASS[row.health],
                    )}
                  >
                    {formatSummaryPercentText(row)}
                  </span>
                </span>
              ))}
            </span>
          ) : (
            <>
              <div className="flex h-5.5 items-center gap-1.5 pr-6">
                {alertHealth === "critical" ? (
                  <span
                    aria-hidden="true"
                    data-sidebar-quota-alert="critical"
                    className="size-1.25 shrink-0 rounded-full bg-(--glimmer-bad)"
                  />
                ) : null}
                <span className="text-xs leading-5.5 font-normal text-sidebar-muted-foreground">
                  {copy("Remaining quota")}
                </span>
              </div>
              <div className="flex max-h-36 flex-col overflow-x-hidden overflow-y-auto">
                {rows.map((row) => {
                  const isHot = row.health === "critical" || row.health === "error";
                  return (
                    <div
                      key={row.id}
                      data-sidebar-quota-row={row.id}
                      data-health={row.health}
                      data-hot={isHot || undefined}
                      className={styles["quota-summary-row"]}
                    >
                      <span
                        className={cn(
                          "flex max-w-17 min-w-0 items-center gap-1 text-xs leading-4 font-normal",
                          SUMMARY_LABEL_CLASS[row.health],
                        )}
                      >
                        <span className="min-w-0 truncate">{row.shortLabel}</span>
                        {row.accountCount !== undefined && row.accountCount > 1 ? (
                          <span
                            data-sidebar-quota-count={row.accountCount}
                            className={cn(
                              QUOTA_ROUNDED_NUM_CLASS,
                              "shrink-0 text-2xs leading-none text-sidebar-muted-foreground",
                            )}
                          >
                            {row.accountCount}
                          </span>
                        ) : null}
                      </span>
                      <span
                        aria-hidden="true"
                        className="relative h-0.75 min-w-6 overflow-hidden rounded-xs bg-(--glimmer-line-strong)"
                      >
                        <span
                          data-sidebar-quota-bar={row.health}
                          className={cn(
                            "block h-full rounded-xs transition-[width] duration-200 motion-reduce:transition-none",
                            SUMMARY_BAR_CLASS[row.health],
                          )}
                          style={{
                            width:
                              row.remainingPercent !== null && row.remainingPercent > 0
                                ? `max(3px, ${row.remainingPercent}%)`
                                : "0%",
                          }}
                        />
                      </span>
                      <span
                        data-sidebar-quota-value=""
                        className={cn(
                          QUOTA_ROUNDED_NUM_CLASS,
                          "text-right text-xs leading-4 font-semibold",
                          SUMMARY_PERCENT_CLASS[row.health],
                        )}
                      >
                        {formatSummaryPercentText(row)}
                      </span>
                    </div>
                  );
                })}
              </div>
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
            <PopoverTitle>{qt("Quota")}</PopoverTitle>
            <Button
              variant="ghost-muted"
              size="icon-xs"
              disabled={refreshing}
              aria-label={copy("Refresh quotas")}
              title={copy("Refresh quotas")}
              onClick={() => onRefresh(false)}
            >
              <RefreshCwIcon />
            </Button>
          </div>

          <div className="mt-2 flex max-h-80 flex-col divide-y divide-(--glimmer-line) overflow-x-hidden overflow-y-auto pr-0.5">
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
                        <span className="min-w-0 truncate text-stardust-body font-semibold text-foreground">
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
                        <p className="text-xs font-medium text-(--glimmer-bad)">
                          {t(card.authIssue)}
                        </p>
                      ) : card.blocked ? (
                        <p className="text-xs font-medium text-(--glimmer-bad)">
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
                      <span className="min-w-0 truncate text-stardust-body font-semibold text-foreground">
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
                      <p className="text-xs font-medium text-(--glimmer-bad)">{source.error}</p>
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

          <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-(--glimmer-line) pt-2">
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
              className="absolute top-2 right-1.5 inline-flex size-5 cursor-pointer items-center justify-center rounded-md text-sidebar-muted-foreground outline-none transition-colors duration-(--motion-hover) hover:bg-(--glimmer-seg) hover:text-sidebar-foreground focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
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
