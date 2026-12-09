import { useAtomValue } from "@effect/atom-react";
import {
  type EnvironmentId,
  type ServerProvider,
  type UsageProviderKind,
} from "@t3tools/contracts";
import {
  collectLimitAccounts,
  collectLimitPools,
  displayLimitWindows,
  limitPoolId,
  paceRemainingPercent,
  type LimitPool,
  type LimitPoolWindow,
} from "@t3tools/shared/usageLimits";
import { Link } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ChevronRightIcon } from "lucide-react";
import { useState } from "react";

import { formatResetCountdown, shortProviderDisplayName } from "../../custom/directionAFormat";
import { codexQuotaBlockCopy } from "../../custom/i18n/codexSwitchText";
import { environmentPresentations } from "../../state/presentation";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { PROVIDER_PRESENTATION } from "./usageProviders";

function windowElapsedPercent(win: LimitPoolWindow, now: number): number | null {
  const memberWindow = win.members[0]?.window;
  if (!memberWindow) return null;
  const remaining = paceRemainingPercent(memberWindow, now);
  if (remaining === null) return null;
  return Math.max(0, Math.min(100, Math.round(100 - remaining)));
}

function windowResetIso(win: LimitPoolWindow): string | null {
  const nextReset = win.resets[0]?.at;
  if (typeof nextReset === "number" && Number.isFinite(nextReset)) {
    return new Date(nextReset).toISOString();
  }
  for (const member of win.members) {
    if (member.window.resetsAt) return member.window.resetsAt;
  }
  return null;
}

function isFiveHourWindow(win: LimitPoolWindow): boolean {
  const lower = `${win.id} ${win.label}`.toLowerCase();
  return (
    lower.includes("5h") ||
    lower.includes("5 hour") ||
    lower.includes("primary") ||
    lower.includes("session")
  );
}

function isWeeklyWindow(win: LimitPoolWindow): boolean {
  const lower = `${win.id} ${win.label}`.toLowerCase();
  return lower.includes("week") || lower.includes("7d") || lower.includes("secondary");
}

function localizeWindowName(
  win: LimitPoolWindow,
  isPool: boolean,
  gt: ReturnType<typeof useGT>,
): string {
  if (isFiveHourWindow(win)) {
    return isPool ? gt("5-hour pool") : gt("5-hour window");
  }
  if (isWeeklyWindow(win)) {
    return isPool ? gt("Weekly pool") : gt("Weekly window");
  }
  return win.label || gt("Quota window");
}

function UsagePoolCard({ pool, now }: { readonly pool: LimitPool; readonly now: number }) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const windows = displayLimitWindows(pool);
  const isSharedPool = pool.accounts.length > 1;
  const brandName = shortProviderDisplayName(pool.driver);

  const windowStates = windows.map((win) => {
    const used = Math.max(0, Math.min(100, Math.round(win.usedPercent)));
    const elapsed = windowElapsedPercent(win, now);
    const overPace = elapsed !== null && used > elapsed;
    return { win, used, elapsed, overPace };
  });

  const fiveHourOver = windowStates.some((s) => isFiveHourWindow(s.win) && s.overPace);
  const anyOver = windowStates.some((s) => s.overPace);

  const statusLabel = fiveHourOver ? gt("5h ahead") : anyOver ? gt("Ahead") : gt("Plenty");

  return (
    <section
      className="a-usage-card"
      aria-label={
        isSharedPool
          ? gt("{provider} account pool limits", { provider: brandName })
          : gt("{provider} subscription limits", { provider: brandName })
      }
    >
      <div className="a-usage-card-head">
        <div className="a-usage-provider">
          <ProviderInstanceIcon
            driverKind={pool.driver}
            displayName={brandName}
            showBadge={false}
            iconClassName="size-4"
            className="size-4 shrink-0"
          />
          <span>{isSharedPool ? gt("{provider} pool", { provider: brandName }) : brandName}</span>
          <span className="a-usage-kind a-tnum">
            {isSharedPool
              ? gt("{count} accounts combined", { count: pool.accounts.length })
              : gt("Personal subscription")}
          </span>
        </div>
        <span className={`a-usage-status${anyOver ? " a-usage-status--over" : ""}`}>
          {statusLabel}
        </span>
      </div>

      <div className="a-usage-rows">
        {windowStates.map(({ win, used, elapsed, overPace }) => {
          const resetIso = windowResetIso(win);
          const resetText = formatResetCountdown(resetIso, now, gt);
          const cappedWidth = elapsed !== null ? Math.min(used, elapsed) : used;
          const overWidth = elapsed !== null && used > elapsed ? used - elapsed : 0;

          return (
            <div key={win.id} className="a-usage-bar-row">
              <div className="a-usage-bar-head">
                <span className="a-usage-bar-left">
                  <span className="a-usage-bar-name">
                    {localizeWindowName(win, isSharedPool, gt)}
                  </span>
                  {resetText ? <span className="a-usage-bar-reset a-tnum">{resetText}</span> : null}
                </span>
                <span
                  className={`a-usage-bar-val a-tnum${overPace ? " a-usage-bar-val--over" : ""}`}
                >
                  {elapsed !== null ? (
                    <>
                      {gt("Used {used}%", { used })} ·{" "}
                      <span className="a-pace-tip">{gt("Ref {pace}%", { pace: elapsed })}</span>
                    </>
                  ) : (
                    gt("Used {used}%", { used })
                  )}
                </span>
              </div>

              <div
                className="a-quota-track"
                role="progressbar"
                aria-valuenow={used}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label={gt("{provider} {window} {used}% used", {
                  provider: brandName,
                  window: localizeWindowName(win, isSharedPool, gt),
                  used,
                })}
              >
                {overPace && elapsed !== null ? (
                  <>
                    <div
                      className="a-quota-fill a-quota-fill--capped"
                      style={{ width: `${cappedWidth}%` }}
                    />
                    <div
                      className="a-quota-fill-over"
                      style={{ left: `${elapsed}%`, width: `${overWidth}%` }}
                    />
                  </>
                ) : (
                  <div className="a-quota-fill" style={{ width: `${used}%` }} />
                )}
                {elapsed !== null ? (
                  <div
                    className="a-quota-pace"
                    style={{ left: `${elapsed}%` }}
                    aria-hidden="true"
                  />
                ) : null}
              </div>
            </div>
          );
        })}
      </div>

      {isSharedPool ? (
        <>
          <button
            type="button"
            className="a-usage-expand-btn"
            aria-expanded={expanded}
            onClick={() => setExpanded((prev) => !prev)}
          >
            <ChevronRightIcon
              aria-hidden="true"
              className={`size-3 transition-transform ${expanded ? "rotate-90" : ""}`}
            />
            <span className="a-tnum">
              {expanded
                ? gt("Hide {count} accounts", { count: pool.accounts.length })
                : gt("Show {count} accounts", { count: pool.accounts.length })}
            </span>
          </button>

          {expanded ? (
            <div className="flex flex-col gap-1.5 border-t border-(--a-line) pt-2.5 text-xs text-(--a-t2)">
              {pool.accounts.map((acc) => {
                const primary = acc.limits.windows[0];
                const usedPct = primary ? Math.round(primary.usedPercent ?? 0) : null;
                const label = acc.email ?? acc.displayName ?? acc.sourceLabel ?? brandName;
                const accountKey = `${acc.driver}:${acc.email ?? ""}:${acc.displayName ?? ""}:${acc.sourceLabel ?? ""}:${acc.limits.checkedAt ?? ""}`;
                return (
                  <div key={accountKey} className="flex items-center justify-between gap-2">
                    <span className="truncate">{label}</span>
                    <span className="a-tnum shrink-0 text-(--a-t3)">
                      {usedPct !== null ? gt("Used {used}%", { used: usedPct }) : gt("No data")}
                    </span>
                  </div>
                );
              })}
            </div>
          ) : null}
        </>
      ) : null}
    </section>
  );
}

export function DirectionAUsageLimits({
  selectedEnvironmentIds,
  hiddenProviders,
  now,
}: {
  readonly selectedEnvironmentIds: ReadonlySet<EnvironmentId> | null;
  readonly hiddenProviders: ReadonlySet<UsageProviderKind>;
  readonly now: number;
}) {
  const gt = useGT();
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const hiddenDrivers = new Set<ServerProvider["driver"]>(
    [...hiddenProviders].map((provider) => PROVIDER_PRESENTATION[provider].driverKind),
  );
  const isVisible = (driver: ServerProvider["driver"]) => !hiddenDrivers.has(driver);

  const selected = new Map(
    [...presentations].flatMap(([id, presentation]) => {
      if (selectedEnvironmentIds !== null && !selectedEnvironmentIds.has(id)) return [];
      const config = presentation.serverConfig;
      if (hiddenDrivers.size === 0 || config === null) return [[id, presentation] as const];
      return [
        [
          id,
          {
            ...presentation,
            serverConfig: {
              ...config,
              providers: config.providers.filter((provider) => isVisible(provider.driver)),
              usageLimitSources: config.usageLimitSources?.flatMap((source) => {
                const accounts = source.accounts.filter((account) => isVisible(account.driver));
                return accounts.length === 0 && source.accounts.length > 0
                  ? []
                  : [{ ...source, accounts }];
              }),
            },
          },
        ] as const,
      ];
    }),
  );

  const accounts = collectLimitAccounts(selected).map((account) =>
    codexQuotaBlockCopy(account.limits)
      ? { ...account, limits: { ...account.limits, windows: [] } }
      : account,
  );
  const pools = collectLimitPools(accounts, now).filter(
    (pool) => displayLimitWindows(pool).length > 0,
  );

  const personalCount = pools.filter((pool) => pool.accounts.length === 1).length;
  const sharedPools = pools.filter((pool) => pool.accounts.length > 1);
  const sharedAccountTotal = sharedPools.reduce((sum, pool) => sum + pool.accounts.length, 0);

  // Collect enabled providers that did not report rate limits
  const reportedDrivers = new Set(pools.map((pool) => pool.driver));
  const unreportedNames = new Set<string>();
  for (const [, presentation] of selected) {
    for (const provider of presentation.serverConfig?.providers ?? []) {
      if (!provider.enabled || provider.status === "disabled") continue;
      if (provider.driver === "replay") continue;
      if (!reportedDrivers.has(provider.driver)) {
        unreportedNames.add(shortProviderDisplayName(provider.driver, provider.displayName));
      }
    }
  }

  const summaryParts: string[] = [];
  if (personalCount > 0) {
    summaryParts.push(gt("{count} personal subscriptions", { count: personalCount }));
  }
  if (sharedPools.length > 0) {
    summaryParts.push(
      gt("{pools} account pools ({accounts} accounts total)", {
        pools: sharedPools.length,
        accounts: sharedAccountTotal,
      }),
    );
  }

  if (pools.length === 0) {
    return (
      <div className="a-usage-card">
        <div className="flex items-center justify-between gap-3">
          <span className="text-sm text-(--a-t2)">
            {gt("No subscription rate limits reported yet")}
          </span>
          <Link to="/settings/providers" className="a-row-btn">
            {gt("Manage accounts")}
          </Link>
        </div>
      </div>
    );
  }

  return (
    <>
      {summaryParts.length > 0 ? (
        <div className="a-usage-summary-bar a-tnum">
          <span>{summaryParts.join(" · ")}</span>
        </div>
      ) : null}

      <div className="a-usage-cards">
        {pools.map((pool) => (
          <UsagePoolCard key={limitPoolId(pool)} pool={pool} now={now} />
        ))}
      </div>

      {unreportedNames.size > 0 ? (
        <div className="a-usage-footnote">
          {gt("Limits not reported: {providers} · Switch to Token usage to view logs", {
            providers: [...unreportedNames].join("、"),
          })}
        </div>
      ) : null}
    </>
  );
}
