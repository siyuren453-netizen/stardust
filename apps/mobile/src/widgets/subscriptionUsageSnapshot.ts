import { normalizeProviderAccentColor } from "@t3tools/client-runtime/state/provider-instance-display";
import type { ServerProviderUsageWindow, UsageProviderKind } from "@t3tools/contracts";
import {
  collectHttpQuotaSources,
  workBuddyQuotaAccount,
  collectLimitAccounts,
  collectLimitPools,
  remainingPercent,
  type LimitAccount,
  type LimitPoolWindow,
  type LimitPresentations,
} from "@t3tools/shared/usageLimits";
import { msg } from "gt-react-native";

import { isChineseLocale } from "../custom/codexQuotaPool";
import { isLocalUsageAddress } from "../features/usage/usageSourceLabels";
import { m, type MessageResolver } from "../i18n/messages";

import { providerColors } from "../features/usage/providerColors";
import type { WidgetTheme } from "./widgetTheme";

/**
 * Copy for the widget, which runs without the app's catalogs. `{name}` tokens are filled in by the
 * widget; `moreInApp` is keyed by count.
 */
export interface SubscriptionUsageText {
  refresh: string;
  noSessionLimit: string;
  noWeeklyLimit: string;
  subscriptionRemaining: string;
  percentLeft: string;
  windowPercentLeft: string;
  left: string;
  notApplicable: string;
  openApp: string;
  noLimits: string;
  asOf: string;
  tapToConnect: string;
  providerAccessibility: string;
  windowAccessibility: string;
  moreInApp: Record<string, string>;
}

export interface WidgetLimitAccount {
  name: string;
  color?: string;
  /** Absent when this account does not report the window. */
  remaining?: number;
  refill?: number;
  resetsAt?: number;
  reset?: string;
  durationMs?: number;
}

export interface SubscriptionUsageSnapshot {
  theme?: WidgetTheme;
  url?: string;
  text?: SubscriptionUsageText;
  checkedAt: number;
  locale?: string;
  providers: Array<{
    name: string;
    colors?: { light: string; dark: string };
    detail: string;
    windows: Array<{
      kind?: string;
      label: string;
      remaining: number;
      reset: string;
      accounts?: WidgetLimitAccount[];
    }>;
    expiresAt: number;
    totalWindows: number;
  }>;
}

// Snapshots expire after 15 minutes; suspended refresh requires a separate authenticated transport.
const SNAPSHOT_MAX_AGE = 15 * 60_000;
export const WIDGET_REFRESH_INTERVAL = 5 * 60_000;

export function createWidgetRefresher<Id>(refresh: (id: Id) => Promise<unknown>) {
  const attempted = new Map<Id, number>();
  const pending = new Set<Id>();
  return async (connected: readonly Id[], now: number) => {
    await Promise.allSettled(
      connected.map(async (id) => {
        if (pending.has(id) || now - (attempted.get(id) ?? -Infinity) < WIDGET_REFRESH_INTERVAL)
          return;
        attempted.set(id, now);
        pending.add(id);
        try {
          await refresh(id);
        } finally {
          pending.delete(id);
        }
      }),
    );
  };
}

// Widget snapshots must not persist account emails.
function accountName(account: LimitAccount, resolve: MessageResolver) {
  if (account.displayName && !account.displayName.includes("@")) return account.displayName;
  const email = account.email ?? account.displayName;
  if (!email?.includes("@"))
    return resolve(msg("Account", { $context: "an unnamed provider account" }));
  const [local = "", domain = ""] = email.split("@");
  return `${local[0] ?? ""}${domain[0] ?? ""}`.toUpperCase();
}

function clockLabel(at: number, from: number, locale?: string) {
  const time = { hour: "numeric", minute: "2-digit" } as const;
  if (new Date(at).toDateString() === new Date(from).toDateString())
    return new Date(at).toLocaleTimeString(locale, time);
  return new Date(at).toLocaleString(
    locale,
    at - from < 6 * 86_400_000 ? { weekday: "short", ...time } : { month: "short", day: "numeric" },
  );
}

function widgetAccounts(
  window: LimitPoolWindow,
  resolve: MessageResolver,
  locale?: string,
): WidgetLimitAccount[] {
  const seen = new Map<string, number>();
  return window.columns.map((column) => {
    // Redacted initials can collide, and the widget keys segments by name.
    const base = accountName(column.account, resolve);
    const count = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);
    const color = normalizeProviderAccentColor(column.account.accentColor);
    // expo-widgets cannot convert an explicit undefined into a Kotlin value.
    const account = { name: count > 1 ? `${base}${count}` : base, ...(color && { color }) };
    if (column.window === null) return account;
    const checkedAt = Date.parse(column.account.limits.checkedAt);
    const resetsAt = column.window.resetsAt ? Date.parse(column.window.resetsAt) : NaN;
    // A reset at or before the observation already happened.
    const reset = resetsAt > checkedAt;
    return {
      ...account,
      remaining: remainingPercent(column.window),
      refill: reset ? column.refillPercent : 0,
      ...(reset && {
        resetsAt,
        reset: clockLabel(resetsAt, checkedAt, locale),
      }),
      ...(column.window.windowDurationMins && {
        durationMs: column.window.windowDurationMins * 60_000,
      }),
    };
  });
}

// A reset at or before its account's observation already happened, so it cannot expire the snapshot.
const isUpcoming = (reset: LimitPoolWindow["resets"][number]) =>
  reset.at > Date.parse(reset.member.account.limits.checkedAt);

const resetTime = (at: number, locale?: string) =>
  new Date(at).toLocaleString(locale, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

function resolveWidgetAppName(locale?: string): string {
  // oxlint-disable-next-line t3code/no-untranslated-copy -- product name
  return locale && isChineseLocale(locale) ? "微光" : "Glimmer";
}

function isAntigravity3pWindow(window: Pick<ServerProviderUsageWindow, "id" | "label">): boolean {
  return window.id.startsWith("3p-") || /claude\s*[&/]\s*gpt/i.test(window.label);
}

function isAntigravityGeminiWindow(
  window: Pick<ServerProviderUsageWindow, "id" | "label">,
): boolean {
  return window.id.startsWith("gemini-") || /^gemini\b/i.test(window.label);
}

/**
 * Keeps Antigravity Gemini and 3P shared pools strictly isolated: a 0% 3P weekly cap never
 * suppresses healthy Gemini windows, while each pool's own exhausted weekly cap suppresses its 5h window.
 */
function normalizeWidgetAccountWindows(account: LimitAccount): LimitAccount {
  if (account.driver !== "antigravity" || account.limits.windows.length === 0) return account;
  const windows = account.limits.windows;
  const hasExhaustedWeekly = (
    predicate: (candidate: ServerProviderUsageWindow) => boolean,
  ): ServerProviderUsageWindow | undefined =>
    windows.find(
      (candidate) =>
        candidate.kind === "weekly" && remainingPercent(candidate) <= 0 && predicate(candidate),
    );
  let changed = false;
  const normalized = windows.map((window) => {
    if (window.kind !== "session" || remainingPercent(window) <= 0) return window;
    const blockingWeekly = isAntigravity3pWindow(window)
      ? hasExhaustedWeekly((candidate) => isAntigravity3pWindow(candidate))
      : isAntigravityGeminiWindow(window)
        ? hasExhaustedWeekly((candidate) => isAntigravityGeminiWindow(candidate))
        : undefined;
    if (!blockingWeekly) return window;
    changed = true;
    return {
      ...window,
      usedPercent: 100,
      ...(blockingWeekly.resetsAt !== undefined ? { resetsAt: blockingWeekly.resetsAt } : {}),
    };
  });
  return changed ? { ...account, limits: { ...account.limits, windows: normalized } } : account;
}

function redactWidgetLabel(label: string, resolve: MessageResolver): string {
  const trimmed = label.trim();
  if (!trimmed) return resolve(msg("Account", { $context: "an unnamed provider account" }));
  if (!trimmed.includes("@")) return trimmed;
  const [local = "", domain = ""] = trimmed.split("@");
  return `${local[0] ?? ""}${domain[0] ?? ""}`.toUpperCase();
}

const SUPPORTED_WIDGET_DRIVERS = ["codex", "claudeAgent", "antigravity"] as const;
type SupportedWidgetDriver = (typeof SUPPORTED_WIDGET_DRIVERS)[number];

const WIDGET_DRIVER_META: Record<
  SupportedWidgetDriver,
  { readonly name: string; readonly colorKind: UsageProviderKind }
> = {
  codex: { name: "Codex", colorKind: "codex" },
  claudeAgent: { name: "Claude", colorKind: "claude" },
  antigravity: { name: "Antigravity", colorKind: "antigravity" },
};

function widgetDriverColors(driver: string | null): { light: string; dark: string } {
  if (driver === "codex" || driver === "claudeAgent" || driver === "antigravity") {
    const kind = WIDGET_DRIVER_META[driver].colorKind;
    return { light: providerColors("light")[kind], dark: providerColors("dark")[kind] };
  }
  return { light: "#FFB629", dark: "#FFB629" };
}

function subscriptionUsageText(
  resolve: MessageResolver,
  maxHiddenWindows: number,
  appName: string,
): SubscriptionUsageText {
  return {
    refresh: resolve(msg("Open {app} to refresh", { app: appName })),
    noSessionLimit: resolve(msg("No session limit reported")),
    noWeeklyLimit: resolve(msg("No weekly limit reported")),
    subscriptionRemaining: resolve(msg("Subscription remaining")),
    percentLeft: resolve(msg("{remaining}% left", { remaining: "{remaining}" })),
    windowPercentLeft: resolve(
      msg("{window} · {remaining}% left", { window: "{window}", remaining: "{remaining}" }),
    ),
    left: resolve(msg("left", { $context: "follows a bold percentage, as in 40% left" })),
    notApplicable: resolve(msg("N/A", { $context: "no usage limit for the chosen period" })),
    openApp: resolve(msg("Open {app}", { app: appName })),
    noLimits: resolve(msg("No subscription limits available.")),
    asOf: resolve(msg("As of {time}", { time: "{time}" })),
    tapToConnect: resolve(msg("Tap to connect in {app}", { app: appName })),
    providerAccessibility: resolve(
      // oxlint-disable-next-line t3code/no-untranslated-copy -- placeholders the widget fills in
      msg("{provider}. {detail}.", { provider: "{provider}", detail: "{detail}" }),
    ),
    windowAccessibility: resolve(
      msg("{provider}, {window}, {remaining} percent remaining. {reset}. {detail}.", {
        provider: "{provider}",
        window: "{window}",
        remaining: "{remaining}",
        reset: "{reset}",
        // oxlint-disable-next-line t3code/no-untranslated-copy -- placeholders the widget fills in
        detail: "{detail}",
      }),
    ),
    moreInApp: Object.fromEntries(
      Array.from({ length: maxHiddenWindows }, (_, index) => [
        String(index + 1),
        resolve(
          msg("{count, plural, one {{count} more in {app}} other {{count} more in {app}}}", {
            count: index + 1,
            app: appName,
          }),
        ),
      ]),
    ),
  };
}

function buildHttpQuotaWidgetProviders(input: {
  readonly presentations: LimitPresentations;
  readonly now: number;
  readonly maxWindowsPerProvider: number;
  readonly resolve: MessageResolver;
  readonly appName: string;
  readonly locale?: string | undefined;
}): {
  readonly checkedTimes: readonly number[];
  readonly providers: SubscriptionUsageSnapshot["providers"];
} {
  const sources = collectHttpQuotaSources(input.presentations).filter(
    (source) => !workBuddyQuotaAccount(source),
  );
  const driverByInstanceId = new Map<string, string>();
  for (const presentation of input.presentations.values()) {
    for (const provider of presentation.serverConfig?.providers ?? []) {
      driverByInstanceId.set(String(provider.instanceId), provider.driver);
    }
  }

  const checkedTimes: number[] = [];
  const providers: SubscriptionUsageSnapshot["providers"] = [];

  for (const source of sources) {
    if (source.error !== undefined) continue;
    const quotaAccounts = source.quotaAccounts ?? [];
    if (quotaAccounts.length === 0) continue;

    const checkedAt = Date.parse(source.checkedAt);
    if (Number.isFinite(checkedAt)) checkedTimes.push(checkedAt);

    const inferredDriver =
      quotaAccounts
        .map((account) =>
          account.providerInstanceId
            ? (driverByInstanceId.get(String(account.providerInstanceId)) ?? null)
            : null,
        )
        .find((driver): driver is string => driver !== null) ?? null;
    const colors = widgetDriverColors(inferredDriver);

    const grouped = new Map<
      string,
      {
        readonly kind: string;
        readonly label: string;
        readonly remainingValues: number[];
        readonly resetTimes: number[];
        readonly accounts: WidgetLimitAccount[];
      }
    >();
    const upcomingResets: number[] = [];

    for (const account of quotaAccounts) {
      const safeName = redactWidgetLabel(account.label, input.resolve);
      for (const window of account.windows) {
        const key = `${window.kind}:${window.id}`;
        const remaining = remainingPercent(window);
        const resetsAt = window.resetsAt ? Date.parse(window.resetsAt) : NaN;
        const upcoming =
          Number.isFinite(resetsAt) && Number.isFinite(checkedAt) && resetsAt > checkedAt;
        if (upcoming) upcomingResets.push(resetsAt);

        const durationMins =
          "windowDurationMins" in window && typeof window.windowDurationMins === "number"
            ? window.windowDurationMins
            : undefined;
        const widgetAccount: WidgetLimitAccount = {
          name: safeName,
          remaining,
          refill: upcoming ? 100 - remaining : 0,
          ...(upcoming
            ? {
                resetsAt,
                reset: clockLabel(resetsAt, checkedAt, input.locale),
              }
            : {}),
          ...(durationMins ? { durationMs: durationMins * 60_000 } : {}),
        };

        const existing = grouped.get(key);
        if (existing) {
          existing.remainingValues.push(remaining);
          if (Number.isFinite(resetsAt)) existing.resetTimes.push(resetsAt);
          existing.accounts.push(widgetAccount);
        } else {
          grouped.set(key, {
            kind: window.kind,
            label: window.label,
            remainingValues: [remaining],
            resetTimes: Number.isFinite(resetsAt) ? [resetsAt] : [],
            accounts: [widgetAccount],
          });
        }
      }
    }

    const windowEntries = [...grouped.values()].map((entry) => {
      const avgRemaining = Math.round(
        entry.remainingValues.reduce((sum, value) => sum + value, 0) / entry.remainingValues.length,
      );
      const upcomingForWindow = entry.resetTimes
        .filter((at) => Number.isFinite(checkedAt) && at > checkedAt)
        .sort((a, b) => a - b);
      const earliestReset =
        upcomingForWindow[0] ?? [...entry.resetTimes].sort((a, b) => a - b)[0] ?? null;
      const resetLabel =
        earliestReset !== null
          ? Number.isFinite(checkedAt) && earliestReset > checkedAt
            ? input.resolve(
                msg("Next reset {time}", { time: resetTime(earliestReset, input.locale) }),
              )
            : input.resolve(msg("Reset {time}", { time: resetTime(earliestReset, input.locale) }))
          : input.resolve(msg("Reset time unavailable"));
      return {
        kind: entry.kind,
        label: entry.label,
        remaining: avgRemaining,
        reset: resetLabel,
        accounts: entry.accounts,
      };
    });

    const sortedWindows = [...windowEntries].sort((a, b) => a.remaining - b.remaining);
    const selectedWindows = [
      ...new Set([
        sortedWindows.find((window) => window.kind === "session"),
        sortedWindows.find((window) => window.kind === "weekly"),
        ...sortedWindows,
      ]),
    ]
      .filter((window): window is (typeof windowEntries)[number] => window !== undefined)
      .slice(0, input.maxWindowsPerProvider)
      .sort((a, b) => a.remaining - b.remaining);

    const expiresAt = Number.isFinite(checkedAt)
      ? Math.min(checkedAt + SNAPSHOT_MAX_AGE, ...upcomingResets)
      : 0;
    const fresh = Number.isFinite(expiresAt) && expiresAt > input.now;

    providers.push({
      name: isLocalUsageAddress(source.label)
        ? input.resolve(msg("External limits source"))
        : source.label,
      colors,
      detail: !fresh
        ? input.resolve(msg("Open {app} to refresh", { app: input.appName }))
        : quotaAccounts.length > 1
          ? input.resolve(
              msg(
                "{count, plural, one {{count} account · pooled} other {{count} accounts · pooled}}",
                { count: quotaAccounts.length },
              ),
            )
          : input.resolve(msg("Subscription remaining")),
      expiresAt: fresh ? expiresAt : 0,
      totalWindows: fresh ? windowEntries.length : 0,
      windows: fresh ? selectedWindows : [],
    });
  }

  return { checkedTimes, providers };
}

function subscriptionUsageProps(
  presentations: LimitPresentations,
  accounts: readonly LimitAccount[],
  now: number,
  configuredDrivers: ReadonlySet<string>,
  maxWindowsPerProvider: number,
  resolve: MessageResolver,
  appName: string,
  locale?: string,
): SubscriptionUsageSnapshot {
  const normalizedAccounts = accounts.map(normalizeWidgetAccountWindows);
  const pools = collectLimitPools(normalizedAccounts, now);
  const httpPools = buildHttpQuotaWidgetProviders({
    presentations,
    now,
    maxWindowsPerProvider,
    resolve,
    appName,
    locale,
  });
  const supportedSet = new Set<string>(SUPPORTED_WIDGET_DRIVERS);
  const checked = [
    ...normalizedAccounts
      .filter((account) => supportedSet.has(account.driver))
      .map((account) => Date.parse(account.limits.checkedAt)),
    ...httpPools.checkedTimes,
  ];
  const nativeProviders = SUPPORTED_WIDGET_DRIVERS.filter(
    (driver) =>
      configuredDrivers.has(driver) ||
      normalizedAccounts.some((account) => account.driver === driver),
  ).map((driver) => {
    const pool = pools.find((candidate) => candidate.driver === driver);
    const { name, colorKind } = WIDGET_DRIVER_META[driver];
    const colors = {
      light: providerColors("light")[colorKind],
      dark: providerColors("dark")[colorKind],
    };
    if (!pool)
      return {
        name,
        colors,
        detail: resolve(msg("No limits available")),
        windows: [],
        expiresAt: 0,
        totalWindows: 0,
      };
    const checkedAt = Math.min(...pool.accounts.map((a) => Date.parse(a.limits.checkedAt)));
    const expiresAt = Math.min(
      checkedAt + SNAPSHOT_MAX_AGE,
      ...pool.windows.flatMap((window) =>
        window.resets.filter(isUpcoming).map((reset) => reset.at),
      ),
    );
    const fresh = Number.isFinite(expiresAt) && expiresAt > now;

    const selectPoolWindows = (): readonly LimitPoolWindow[] => {
      if (driver === "antigravity") {
        // Keep primary Gemini windows ahead of 3P shared pools so an exhausted 3P pool never
        // displaces healthy Gemini remaining percentages in compact widget layouts.
        const primary = pool.windows.filter((window) => !isAntigravity3pWindow(window));
        const thirdParty = pool.windows.filter((window) => isAntigravity3pWindow(window));
        const sortByKindThenRemaining = (list: readonly LimitPoolWindow[]) => {
          const rank = (kind: string) => (kind === "session" ? 0 : kind === "weekly" ? 1 : 2);
          return [...list].sort(
            (a, b) => rank(a.kind) - rank(b.kind) || a.remainingPercent - b.remainingPercent,
          );
        };
        return [...sortByKindThenRemaining(primary), ...sortByKindThenRemaining(thirdParty)].slice(
          0,
          maxWindowsPerProvider,
        );
      }
      const sortedWindows = [...pool.windows].sort(
        (a, b) => a.remainingPercent - b.remainingPercent,
      );
      return [
        ...new Set([
          sortedWindows.find((window) => window.kind === "session"),
          sortedWindows.find((window) => window.kind === "weekly"),
          ...sortedWindows,
        ]),
      ]
        .filter((window) => window !== undefined)
        .slice(0, maxWindowsPerProvider)
        .sort((a, b) => a.remainingPercent - b.remainingPercent);
    };

    const selectedWindows = selectPoolWindows();
    return {
      name,
      colors,
      detail: !fresh
        ? resolve(msg("Open {app} to refresh", { app: appName }))
        : pool.accounts.length > 1
          ? resolve(
              msg(
                "{count, plural, one {{count} account · pooled} other {{count} accounts · pooled}}",
                {
                  count: pool.accounts.length,
                },
              ),
            )
          : resolve(msg("Subscription remaining")),
      expiresAt: fresh ? expiresAt : 0,
      totalWindows: fresh ? pool.windows.length : 0,
      windows: fresh
        ? selectedWindows.map((window) => ({
            kind:
              driver === "antigravity" && isAntigravity3pWindow(window)
                ? "third_party"
                : window.kind,
            label: window.label,
            remaining: Math.round(window.remainingPercent),
            reset: window.resets[0]
              ? isUpcoming(window.resets[0])
                ? resolve(
                    msg("Next reset {time}", { time: resetTime(window.resets[0].at, locale) }),
                  )
                : resolve(msg("Reset {time}", { time: resetTime(window.resets[0].at, locale) }))
              : resolve(msg("Reset time unavailable")),
            accounts: widgetAccounts(window, resolve, locale),
          }))
        : [],
    };
  });

  return {
    checkedAt: checked.length > 0 && checked.every(Number.isFinite) ? Math.min(...checked) : 0,
    providers: [...nativeProviders, ...httpPools.providers],
  };
}

export function buildSubscriptionUsageSnapshot(
  presentations: LimitPresentations,
  url: string,
  maxWindowsPerProvider = 6,
  resolve: MessageResolver = m,
  locale?: string,
): SubscriptionUsageSnapshot {
  const appName = resolveWidgetAppName(locale);
  const configuredDrivers = new Set(
    [...presentations.values()].flatMap((presentation) =>
      (presentation.serverConfig?.providers ?? [])
        // Servers report default-enabled drivers even when their CLI is missing.
        .filter(
          (provider) =>
            provider.enabled &&
            provider.installed &&
            provider.usageLimits?.unavailable?.reason !== "unsupported" &&
            provider.usageLimits?.coveredByHttpPool !== true,
        )
        .map((provider) => provider.driver),
    ),
  );
  const props = subscriptionUsageProps(
    presentations,
    collectLimitAccounts(presentations),
    0,
    configuredDrivers,
    maxWindowsPerProvider,
    resolve,
    appName,
    locale,
  );
  return {
    ...props,
    ...(locale ? { locale } : {}),
    url,
    // The Android widget counts hidden rows across providers, a note row included.
    text: subscriptionUsageText(
      resolve,
      props.providers.reduce((sum, provider) => sum + Math.max(1, provider.totalWindows), 0),
      appName,
    ),
  };
}

export function subscriptionUsageTimeline(snapshot: SubscriptionUsageSnapshot, now: number) {
  const deadlines = [...new Set(snapshot.providers.map((p) => p.expiresAt))]
    .filter((deadline) => deadline > now)
    .sort((a, b) => a - b);
  return [now, ...deadlines].map((date) => ({
    date: new Date(date),
    props: {
      ...snapshot,
      providers: snapshot.providers.map((provider) =>
        provider.windows.length > 0 && provider.expiresAt <= date
          ? {
              ...provider,
              detail: snapshot.text?.refresh ?? m(msg("Open {app} to refresh", { app: "Glimmer" })),
              windows: [],
              totalWindows: 0,
            }
          : provider,
      ),
    },
  }));
}
