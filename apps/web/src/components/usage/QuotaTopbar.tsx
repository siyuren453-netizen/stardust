import { ProviderDriverKind } from "@t3tools/contracts";
import { useGT, useLocale } from "gt-react";
import { useAtomValue } from "@effect/atom-react";
import { remainingPercent } from "@t3tools/shared/usageLimits";
import {
  ArrowUpRightIcon,
  ChartNoAxesColumnIcon,
  ChevronRightIcon,
  GaugeIcon,
  GlobeIcon,
} from "lucide-react";
import { Suspense, lazy, use, useEffect, useRef, useState } from "react";
import { useUiText } from "../../i18n/useUiText";
import { useNavigate, useParams } from "@tanstack/react-router";
import { resolveThreadProviderStack } from "@t3tools/client-runtime/state/models";
import { useQuietThreadShell } from "../../state/entities";
import { useConnectedEnvironmentIds } from "../../state/environments";
import { resolveThreadRouteRef } from "../../threadRoutes";
import { readUiLocale, uiText as copy } from "~/i18n";
import { useCodexSwitchText } from "../../custom/i18n/codexSwitchText";
import { environmentPresentations } from "../../state/presentation";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { Popover, PopoverTrigger } from "../ui/popover";
import {
  CODEX_QUOTA_POOL_ID,
  DEFAULT_QUOTA_PREFERENCES,
  QUOTA_PREFERENCES_KEY,
  QuotaPreferencesSchema,
  QUOTA_TOPBAR_FRESH_MS,
  QUOTA_TOPBAR_REFRESH_MS,
  SIDEBAR_QUOTA_WARNING_REMAINING_PERCENT,
  buildSidebarHttpQuotaCards,
  buildSidebarQuotaCards,
  buildSidebarQuotaSummaryRows,
  codexQuotaPool,
  collectCustomApiBalanceProviders,
  createQuotaTopbarSelector,
  hasQuotaDetails,
  isCodexPoolMemberAccount,
  mergeCodexQuotaPins,
  migrateQuotaPreferences,
  pinnedQuotaIdentity,
  quotaShownIds,
  quotaState,
  quotaWindow,
  selectQuotaTopbarCapsuleAccounts,
  selectQuotaTopbarPrimaryAccount,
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
import { useAutoCustomApiBalances } from "../../custom/CustomApiBalanceCard";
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
import { quotaPanelText, useQuotaPanelText } from "../../custom/i18n/quotaPanelText";
import { primaryEnvironmentIdAtom } from "../../state/primaryEnvironment";

const LazyQuotaTopbarPopover = lazy(() =>
  import("./QuotaTopbarPopover").then((mod) => ({ default: mod.QuotaTopbarPopover })),
);
const LazySidebarQuotaSummaryPopover = lazy(() =>
  import("./QuotaTopbarPopover").then((mod) => ({ default: mod.SidebarQuotaSummaryPopover })),
);

const RING_RADIUS = 5;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

/** The popup's open settle duration; deferred refresh runs after it settles. */
const QUOTA_OPEN_SETTLE_MS = 320;
const QUOTA_ROUNDED_NUM_CLASS = "glimmer-num tabular-nums";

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

function poolRemaining(account: QuotaAccount, kind: "session" | "weekly") {
  const window = account.limits?.windows.find((candidate) => candidate.kind === kind);
  const value = window ? remainingPercent(window) : null;
  return value === null ? "–" : `${value}%`;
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
  httpCards = [],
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
  readonly httpCards?: readonly SidebarHttpQuotaCardItem[];
  readonly openOnHover?: boolean;
}) {
  const t = useCodexSwitchText();
  const { t: qt } = useQuotaPanelText();
  const [open, setOpen] = useState(false);
  const [popoverMounted, setPopoverMounted] = useState(false);
  const topbarRef = useRef<HTMLDivElement>(null);
  const originRef = useRef<HTMLElement | null>(null);
  const refreshTimerRef = useRef<number | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the deferred open-refresh timeout on unmount
  useEffect(
    () => () => {
      if (refreshTimerRef.current !== null) window.clearTimeout(refreshTimerRef.current);
    },
    [],
  );

  const accounts = reportedAccounts.map((account) => pinnedQuotaIdentity(account, preferences));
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

  const handleOpenChange = (next: boolean) => {
    if (next && !popoverMounted) {
      setPopoverMounted(true);
    }
    setOpen(next);
    onOpenChange?.(next);
    if (next) {
      if (refreshTimerRef.current !== null) window.clearTimeout(refreshTimerRef.current);
      refreshTimerRef.current = window.setTimeout(() => {
        refreshTimerRef.current = null;
        onRefresh(true);
      }, QUOTA_OPEN_SETTLE_MS);
    }
  };

  const followedId = primary?.account.id ?? shown.followedId;
  const initialExpandedId = primary?.account.id ?? capsuleItems[0]?.account.id ?? null;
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
        {open || popoverMounted ? (
          <Suspense fallback={null}>
            <LazyQuotaTopbarPopover
              open={open}
              accounts={accounts}
              now={now}
              preferences={preferences}
              onPreferences={onPreferences}
              onRefresh={onRefresh}
              refreshing={refreshing}
              onUsage={onUsage}
              onClose={() => setOpen(false)}
              current={current}
              codexPool={codexPool}
              customApiBalanceProviders={customApiBalanceProviders}
              httpCards={httpCards}
              followedId={followedId}
              initialExpandedId={initialExpandedId}
              topbarRef={topbarRef}
              originRef={originRef}
            />
          </Suspense>
        ) : null}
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
  httpCards: readonly SidebarHttpQuotaCardItem[],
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
      .concat(
        httpCards.flatMap((card) =>
          card.stale || !card.windows.length
            ? []
            : [
                Date.parse(card.checkedAt) + QUOTA_TOPBAR_FRESH_MS + 1,
                ...card.windows.map((window) => Date.parse(window.resetsAt ?? "")),
              ],
        ),
      )
      .filter((at) => Number.isFinite(at) && at > time);
    if (!expiries.length) return;
    const timer = window.setTimeout(() => setNow(Date.now()), Math.min(...expiries) - time);
    return () => window.clearTimeout(timer);
  }, [accounts, codexPool, httpCards, open, now, setNow]);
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
  const httpCards = buildSidebarHttpQuotaCards(presentations, now);
  useQuotaClock(open, now, setNow, accounts, codexPool, httpCards);
  const { refresh, refreshing, failed } = useQuotaRefresh(() => setNow(Date.now()));
  if (
    !codexPool &&
    !accounts.some((account) => hasQuotaDetails(account) || account.failed) &&
    customApiBalanceProviders.length === 0 &&
    httpCards.length === 0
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
        httpCards={httpCards}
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
  if (row.remainingPercent !== null) {
    return row.probeFailed && row.lastReadMinutesAgo !== undefined
      ? `${row.remainingPercent}% · ${copy("Read {minutes} minutes ago", { minutes: row.lastReadMinutesAgo })}`
      : `${row.remainingPercent}%`;
  }
  return row.health === "error" ? "!" : "–";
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
  readonly variant?: "shell";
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
  const gt = useGT();
  const text = useUiText();
  const { t: qt } = useQuotaPanelText();
  const customBalances = useAutoCustomApiBalances(customApiBalanceProviders);
  const [popoverMounted, setPopoverMounted] = useState(open);
  const cardRef = useRef<HTMLDivElement>(null);

  if (open && !popoverMounted) {
    setPopoverMounted(true);
  }

  const canCustomize = Boolean(reportedAccounts && preferences && onPreferences);
  const settingsAccounts =
    reportedAccounts && preferences
      ? reportedAccounts.map((account) => pinnedQuotaIdentity(account, preferences))
      : [];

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

  const triggerAriaLabel = `${qt("Quota")} · ${rows.map((row) => (httpCards.some((card) => card.id === row.id && card.stale) ? `${row.tooltip} · ${text("Cached")}` : row.tooltip)).join(" · ")}${customBalances.summary ? ` · ${customBalances.summary}` : ""}`;
  const handleOpenChange = (next: boolean) => {
    if (next && !popoverMounted) {
      setPopoverMounted(true);
    }
    onOpenChange(next);
    if (next) {
      onRefresh(true);
    }
  };

  return (
    <div
      ref={cardRef}
      data-sidebar-quota-summary=""
      data-state="ready"
      className={cn(
        variant ? "flex min-w-0 items-center" : styles["quota-sidebar-card"],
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
                variant
                  ? "shell-quota max-w-full cursor-pointer focus-visible:outline-ring"
                  : styles["quota-sidebar-trigger"]
              }
            />
          }
        >
          {variant ? (
            <>
              <span className="shell-quota-heading inline-flex shrink-0 items-center gap-1.5">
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
                    data-magpie={row.isMagpie || undefined}
                    data-stale={httpCard?.stale || undefined}
                    className="shell-quota-service"
                  >
                    {row.provider === "custom" && !row.isMagpie ? (
                      <GlobeIcon aria-hidden size={12} className="shrink-0" />
                    ) : (
                      <ProviderInstanceIcon
                        driverKind={
                          row.provider === "custom"
                            ? ProviderDriverKind.make("codex")
                            : row.provider
                        }
                        className="shell-quota-icon"
                        displayName={row.shortLabel}
                        showBadge={false}
                        size="compact"
                        iconClassName="size-3"
                      />
                    )}
                    <span className="shell-quota-service-name">{row.shortLabel}</span>
                    {httpCard?.stale ? (
                      <span className="text-warning-foreground">{text("Cached")}</span>
                    ) : null}
                    {(row.health === "error" && row.remainingPercent === null) ||
                    windows.length === 0 ? (
                      <span>
                        {row.probeFailed ? text("Quota read failed") : text("Unavailable")}
                      </span>
                    ) : (
                      windows.slice(0, 2).map(({ window, remainingPercent: percent }, index) => (
                        <span
                          key={`${window.kind}:${window.id}`}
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
                    {row.probeFailed && row.lastReadMinutesAgo !== undefined ? (
                      <span className="text-warning-foreground">
                        {copy("Read {minutes} minutes ago", { minutes: row.lastReadMinutesAgo })}
                      </span>
                    ) : null}
                  </span>
                );
              })}
              {customBalances.summary ? (
                <span className="max-w-40 shrink-0 truncate">{customBalances.summary}</span>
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
        {open || popoverMounted ? (
          <Suspense fallback={null}>
            <LazySidebarQuotaSummaryPopover
              open={open}
              rows={rows}
              cards={cards}
              httpCards={httpCards}
              customApiBalanceProviders={customApiBalanceProviders}
              customBalancesChecking={customBalances.checking}
              onRefreshCustomBalances={customBalances.refresh}
              settingsAccounts={settingsAccounts}
              canCustomize={canCustomize}
              preferences={preferences}
              onPreferences={onPreferences}
              current={current}
              now={now}
              onOpenChange={onOpenChange}
              onRefresh={onRefresh}
              refreshing={refreshing}
              onOpenUsage={onOpenUsage}
              updatedLabel={updatedLabel}
              side={side}
              align={align}
              refreshFailed={refreshFailed}
              cardRef={cardRef}
            />
          </Suspense>
        ) : null}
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

  const httpCards = buildSidebarHttpQuotaCards(presentations, now);
  useQuotaClock(open, now, setNow, accounts, codexPool, httpCards);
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
  const allRows = buildSidebarQuotaSummaryRows({ accounts, codexPool, httpCards, now });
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
  const updatedLabel = httpCards.some((card) => card.stale || card.error)
    ? undefined
    : formatRelativeRefreshLabel(
        Math.max(
          latestCheckedTimestamp(accounts),
          ...httpCards
            .filter((card) => card.windows.length)
            .map((card) => Date.parse(card.checkedAt)),
        ),
        now,
        gt,
      );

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
      variant="shell"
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
