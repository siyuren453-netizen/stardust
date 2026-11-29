import {
  DEFAULT_SERVER_SETTINGS,
  isProviderAvailable,
  ProviderDriverKind,
  type EnvironmentId,
  type ProviderInstanceId,
  type ServerProviderUsageLimits,
  type ServerProviderUsageWindow,
  type ServerSettings,
} from "@t3tools/contracts";
import {
  collectLimitAccounts,
  collectLimitPools,
  quotaAccounts,
  type QuotaAccount,
} from "@t3tools/shared/usageLimits";
export { quotaAccounts, type QuotaAccount } from "@t3tools/shared/usageLimits";
import * as Schema from "effect/Schema";

import {
  CODEX_ACCOUNT_AUTH_ISSUE_COPY,
  codexAccountAuthIssueCopy,
  codexQuotaBlockCopy,
  type CodexAccountAuthIssueKey,
} from "../../custom/i18n/codexSwitchText";
import { quotaReadingStale } from "./usageQuotaPresentation";

export const QUOTA_PREFERENCES_KEY = "t3code:quota-topbar:v1";
/** The top bar refreshes readings every 10 minutes while visible, so a reading this young still counts as current. */
export const QUOTA_TOPBAR_FRESH_MS = 30 * 60_000;
export const QUOTA_TOPBAR_REFRESH_MS = 10 * 60_000;
export const CODEX_QUOTA_POOL_ID = "codex-pool";

type QuotaPresentation = NonNullable<ReturnType<Parameters<typeof quotaAccounts>[0]["get"]>>;
type QuotaTopbarPresentations = ReadonlyMap<
  EnvironmentId,
  QuotaPresentation & {
    readonly serverConfig:
      | (NonNullable<QuotaPresentation["serverConfig"]> & {
          readonly settings?: Pick<
            ServerSettings,
            "codexQuotaPoolEnabled" | "codexQuotaPoolThreshold"
          >;
        })
      | null;
  }
>;

export function codexQuotaPool(
  presentations: QuotaTopbarPresentations,
  environmentId: EnvironmentId | null,
  activeInstanceId: ProviderInstanceId | undefined,
  now: number,
) {
  const hasCodex = (p: ReturnType<typeof presentations.get>) =>
    p?.serverConfig?.providers.some((provider) => provider.driver === "codex" && provider.enabled);
  const preferred = environmentId === null ? undefined : presentations.get(environmentId);
  const availablePools = [...presentations].filter(([, p]) => hasCodex(p));
  const pair =
    preferred && environmentId !== null && hasCodex(preferred)
      ? ([environmentId, preferred] as const)
      : (availablePools.find(([, p]) => p.connection.phase === "connected") ?? availablePools[0]);
  if (!pair) return null;
  const [id, presentation] = pair;
  const serverConfig = presentation.serverConfig;
  if (!serverConfig) return null;
  const connected = presentation.connection.phase === "connected";
  const providers = serverConfig.providers.filter(
    (provider) => provider.driver === "codex" && provider.enabled,
  );
  const active =
    id === environmentId
      ? providers.find((provider) => provider.instanceId === activeInstanceId)
      : undefined;
  const groupKey = active?.continuation?.groupKey;
  const settings = serverConfig.settings ?? DEFAULT_SERVER_SETTINGS;
  const accounts = providers.map((provider) => {
    const limits = provider.usageLimits;
    const authIssue = codexAccountAuthIssueCopy(provider);
    const blocked = authIssue ? undefined : quotaBlockReason(limits);
    const available =
      provider.installed &&
      provider.auth.status === "authenticated" &&
      isProviderAvailable(provider);
    const fresh =
      limits?.unavailable === undefined &&
      !quotaReadingStale(limits, now - (QUOTA_TOPBAR_FRESH_MS - 10 * 60_000), connected);
    const planWindows =
      limits?.windows.filter(({ kind }) => kind === "session" || kind === "weekly") ?? [];
    const windows =
      available && fresh && !blocked
        ? planWindows.filter(
            (window) =>
              Number.isFinite(window.usedPercent) && !(Date.parse(window.resetsAt ?? "") <= now),
          )
        : [];
    const planExhausted = windows.some((window) => window.usedPercent >= 100);
    const usingCredits = planExhausted && limits?.canUseCredits === true;
    const exhausted = planExhausted && !usingCredits;
    return {
      provider,
      available,
      authIssue,
      blocked,
      windows: exhausted ? [] : windows,
      usingCredits,
      exhausted,
      resetCredits: fresh ? limits?.resetCredits?.availableCount : undefined,
      inPool:
        active === undefined ||
        provider.instanceId === active.instanceId ||
        (groupKey !== undefined && provider.continuation?.groupKey === groupKey),
      needsRefresh: fresh && planWindows.some((window) => Date.parse(window.resetsAt ?? "") <= now),
    };
  });
  const usable = accounts.flatMap(({ provider, inPool, windows }) =>
    inPool && provider.usageLimits && windows.length > 0
      ? [{ ...provider, usageLimits: { ...provider.usageLimits, windows } }]
      : [],
  );
  const limits = collectLimitAccounts(
    new Map([
      [
        id,
        {
          ...presentation,
          serverConfig: { ...serverConfig, providers: usable, usageLimitSources: [] },
        },
      ],
    ]),
  );
  const summary = collectLimitPools(limits, now)[0];
  const windows = (["session", "weekly"] as const).flatMap((kind): ServerProviderUsageWindow[] => {
    const window = summary?.windows.find((candidate) => candidate.kind === kind);
    if (!window) return [];
    const nextRefill = window.resets.find((reset) => reset.at > now && reset.restoresPercent > 0);
    const earliestReset = nextRefill ?? window.resets.find((reset) => reset.at > now);
    return [
      {
        id: kind,
        kind,
        label: window.label,
        usedPercent: window.usedPercent,
        ...(earliestReset ? { resetsAt: new Date(earliestReset.at).toISOString() } : {}),
      },
    ];
  });
  const account: QuotaAccount = {
    id: CODEX_QUOTA_POOL_ID,
    driver: ProviderDriverKind.make("codex"),
    title: "Codex",
    label: "Codex",
    name: "",
    alias: "",
    connected,
    failed: false,
    instances: providers.map(({ instanceId }) => ({ environmentId: id, instanceId })),
    limits: windows.length
      ? {
          checkedAt: new Date(now).toISOString(),
          windows,
        }
      : undefined,
  };
  return { account, accounts, activeInstanceId: active?.instanceId, settings };
}

export type CodexQuotaPool = NonNullable<ReturnType<typeof codexQuotaPool>>;

export function codexPoolAuthSummary(
  pool: Pick<CodexQuotaPool, "accounts"> | null | undefined,
): CodexAccountAuthIssueKey | undefined {
  if (!pool || pool.accounts.length === 0) return undefined;
  if (!pool.accounts.every((entry) => entry.authIssue !== undefined)) return undefined;
  return pool.accounts.some((entry) => entry.authIssue === CODEX_ACCOUNT_AUTH_ISSUE_COPY.expired)
    ? CODEX_ACCOUNT_AUTH_ISSUE_COPY.expired
    : CODEX_ACCOUNT_AUTH_ISSUE_COPY.unauthenticated;
}

export function mergeCodexQuotaPins(
  preferences: QuotaPreferences,
  accounts: readonly QuotaAccount[],
): QuotaPreferences {
  const codexIds = new Set(
    accounts
      .filter((account) => account.driver === "codex" && account.id !== CODEX_QUOTA_POOL_ID)
      .map(({ id }) => id),
  );
  const pins = preferences.pins && [
    ...new Set(preferences.pins.map((id) => (codexIds.has(id) ? CODEX_QUOTA_POOL_ID : id))),
  ];
  const legacyKind = [...(preferences.pins ?? []), ...codexIds]
    .filter((id) => codexIds.has(id))
    .map((id) => preferences.windows[id]?.split(":", 1)[0])
    .find((kind) => kind === "session" || kind === "weekly");
  const windows =
    preferences.windows[CODEX_QUOTA_POOL_ID] === undefined && legacyKind
      ? { ...preferences.windows, [CODEX_QUOTA_POOL_ID]: `${legacyKind}:${legacyKind}` }
      : preferences.windows;
  return { ...preferences, pins, windows };
}
export const QuotaPreferencesSchema = Schema.Struct({
  pins: Schema.NullOr(Schema.Array(Schema.String)),
  pinsEdited: Schema.optionalKey(Schema.Boolean),
  windows: Schema.Record(Schema.String, Schema.String),
  showNames: Schema.Boolean,
  followSession: Schema.optionalKey(Schema.Boolean),
  /** False once the user reorders pins by hand; their order then wins over remaining quota. */
  sortByRemaining: Schema.optionalKey(Schema.Boolean),
});
export type QuotaPreferences = typeof QuotaPreferencesSchema.Type;
export const DEFAULT_QUOTA_PREFERENCES: QuotaPreferences = {
  pins: null,
  pinsEdited: false,
  windows: {},
  showNames: true,
  followSession: true,
  sortByRemaining: true,
};

export function quotaBlockReason(limits: ServerProviderUsageLimits | undefined) {
  return (
    codexQuotaBlockCopy(limits) ??
    (limits?.zeroSpendCap === true
      ? codexQuotaBlockCopy({
          checkedAt: "",
          windows: [],
          access: { status: "spendLimitReached", checkedAt: "" },
        })
      : undefined)
  );
}

export function hasQuotaDetails(account: QuotaAccount): boolean {
  return (
    account.limits?.unavailable?.reason !== "unsupported" &&
    (account.id === CODEX_QUOTA_POOL_ID ||
      Boolean(account.limits?.windows.length || quotaBlockReason(account.limits)))
  );
}

export function quotaPins(
  preferences: QuotaPreferences,
  accounts: readonly QuotaAccount[],
): readonly string[] {
  if (preferences.pinsEdited === true && preferences.pins !== null)
    return [...new Set(preferences.pins)].slice(0, 4);
  const drivers = new Set<string>();
  const priority = ["codex", "claudeAgent", "antigravity"];
  const rank = (account: QuotaAccount) => {
    const index = priority.indexOf(account.driver);
    return index < 0 ? priority.length : index;
  };
  return [...accounts]
    .sort(
      (a, b) =>
        Number(Boolean(quotaBlockReason(a.limits))) - Number(Boolean(quotaBlockReason(b.limits))) ||
        rank(a) - rank(b),
    )
    .filter((a) => {
      if (!hasQuotaDetails(a) || drivers.has(a.driver)) return false;
      drivers.add(a.driver);
      return true;
    })
    .slice(0, 3)
    .map((a) => a.id);
}
/** The login the open thread's provider instance signs in with, when it has a quota to show. */
function followedQuotaAccount(
  accounts: readonly QuotaAccount[],
  current: { readonly environmentId: string; readonly instanceId: string } | null,
): QuotaAccount | null {
  if (current === null) return null;
  return (
    accounts.find(
      (account) =>
        hasQuotaDetails(account) &&
        account.instances.some(
          (instance) =>
            instance.environmentId === current.environmentId &&
            instance.instanceId === current.instanceId,
        ),
    ) ?? null
  );
}

/**
 * Matching pins and the open thread's account when it can be followed.
 * The extra chip is never saved, so it leaves with the thread.
 */
export function quotaShownIds(
  preferences: QuotaPreferences,
  accounts: readonly QuotaAccount[],
  current: { readonly environmentId: string; readonly instanceId: string } | null,
): { readonly ids: readonly string[]; readonly followedId: string | null } {
  const pins = quotaPins(preferences, accounts).filter((id) => accounts.some((a) => a.id === id));
  const followed =
    preferences.followSession === false ? null : followedQuotaAccount(accounts, current);
  if (followed === null) return { ids: pins, followedId: null };
  if (pins.includes(followed.id)) return { ids: pins, followedId: followed.id };
  if (quotaBlockReason(followed.limits)) return { ids: pins, followedId: null };
  return {
    ids: [followed.id, ...pins],
    followedId: followed.id,
  };
}
function isAntigravityGeminiWindow(window: Pick<ServerProviderUsageWindow, "id">): boolean {
  return window.id.startsWith("gemini-");
}

/** Antigravity runs Gemini in T3; keep Gemini windows ahead of shared third-party buckets. */
export function orderAccountQuotaWindows(
  driver: QuotaAccount["driver"],
  windows: readonly ServerProviderUsageWindow[],
): readonly ServerProviderUsageWindow[] {
  if (driver !== "antigravity") return windows;
  const gemini = windows.filter(isAntigravityGeminiWindow);
  if (gemini.length === 0 || gemini.length === windows.length) return windows;
  return [...gemini, ...windows.filter((window) => !isAntigravityGeminiWindow(window))];
}

export function quotaWindow(
  account: QuotaAccount,
  preferences: QuotaPreferences,
): ServerProviderUsageWindow | null {
  if (quotaBlockReason(account.limits) || account.limits?.unavailable?.reason === "unsupported")
    return null;
  const windows = account.limits?.windows ?? [];
  const wanted = preferences.windows[account.id];
  if (wanted) return windows.find((w) => `${w.kind}:${w.id}` === wanted) ?? null;
  const preferred =
    account.driver === "antigravity" ? windows.filter(isAntigravityGeminiWindow) : windows;
  const candidates = preferred.length > 0 ? preferred : windows;
  return candidates.find((w) => w.kind === "weekly") ?? candidates[0] ?? null;
}
export function quotaState(
  account: QuotaAccount,
  window: ServerProviderUsageWindow | null,
  now: number,
) {
  if (!window || !Number.isFinite(window.usedPercent))
    return { remaining: null, state: "unknown" as const };
  const reset = Date.parse(window.resetsAt ?? "");
  if (Number.isFinite(reset) && reset <= now)
    return { remaining: Math.round(100 - window.usedPercent), state: "reset" as const };
  // Shift `now` so the shared 10-minute rule becomes the top bar's 30-minute freshness window.
  const stale = quotaReadingStale(
    account.limits,
    now - (QUOTA_TOPBAR_FRESH_MS - 10 * 60_000),
    account.connected,
    account.failed,
  );
  return {
    remaining: Math.round(100 - Math.max(0, Math.min(100, window.usedPercent))),
    state: stale ? ("stale" as const) : ("current" as const),
  };
}

/** Keep quota derivation and subscribers asleep for catalog/status-only pushes. */
export function createQuotaAccountsSelector() {
  let previousInputs: readonly unknown[] | undefined;
  let previous: readonly QuotaAccount[] = [];
  return (presentations: Parameters<typeof quotaAccounts>[0]): readonly QuotaAccount[] => {
    const inputs = [...presentations].flatMap(([id, p]) => [
      id,
      p.entry.target.label,
      p.connection.phase,
      p.serverConfig === null,
      p.serverConfig?.usageLimitSources,
      p.serverConfig?.providers.length,
      ...(p.serverConfig?.providers ?? []).flatMap((provider) => [
        provider.instanceId,
        provider.driver,
        provider.enabled,
        provider.installed,
        provider.availability,
        provider.displayName,
        provider.accentColor,
        provider.auth,
        provider.message,
        provider.usageLimits,
      ]),
    ]);
    if (
      previousInputs?.length === inputs.length &&
      inputs.every((value, i) => value === previousInputs![i])
    )
      return previous;
    previousInputs = inputs;
    previous = quotaAccounts(presentations);
    return previous;
  };
}

export function createQuotaTopbarSelector() {
  const selectAccounts = createQuotaAccountsSelector();
  let previous:
    | {
        readonly accounts: readonly QuotaAccount[];
        readonly presentations: QuotaTopbarPresentations;
      }
    | undefined;
  let previousPoolInputs: readonly unknown[] | undefined;
  return (presentations: QuotaTopbarPresentations) => {
    const accounts = selectAccounts(presentations);
    const poolInputs = [...presentations.values()].flatMap(({ serverConfig }) => [
      serverConfig?.settings?.codexQuotaPoolEnabled,
      serverConfig?.settings?.codexQuotaPoolThreshold,
      ...(serverConfig?.providers ?? [])
        .filter(({ driver }) => driver === "codex")
        .map(({ continuation }) => continuation?.groupKey),
    ]);
    if (
      previous?.accounts === accounts &&
      previousPoolInputs?.length === poolInputs.length &&
      poolInputs.every((value, index) => value === previousPoolInputs?.[index])
    )
      return previous;
    previousPoolInputs = poolInputs;
    return (previous = { accounts, presentations });
  };
}

/**
 * Follow a usable account first, with blocked accounts behind the rest in automatic order.
 * Ties keep their original order.
 */
export function sortQuotaAccounts(
  accounts: readonly QuotaAccount[],
  preferences: QuotaPreferences,
  now: number,
  followedId: string | null,
): QuotaAccount[] {
  if (preferences.sortByRemaining === false && followedId === null) return [...accounts];
  const rank = (account: QuotaAccount) => {
    if (quotaBlockReason(account.limits)) return -2;
    if (account.id === followedId) return Number.POSITIVE_INFINITY;
    if (preferences.sortByRemaining === false) return 0;
    const { remaining } = quotaState(account, quotaWindow(account, preferences), now);
    return remaining ?? -1;
  };
  return accounts
    .map((account, index) => ({ account, index, rank: rank(account) }))
    .toSorted((a, b) => b.rank - a.rank || a.index - b.index)
    .map(({ account }) => account);
}

const SIDEBAR_QUOTA_DRIVER_ORDER = [
  "codex",
  "claudeAgent",
  "antigravity",
  "cursor",
  "grok",
] as const;

function sidebarQuotaDriverRank(driver: string): number {
  const index = SIDEBAR_QUOTA_DRIVER_ORDER.indexOf(
    driver as (typeof SIDEBAR_QUOTA_DRIVER_ORDER)[number],
  );
  return index < 0 ? SIDEBAR_QUOTA_DRIVER_ORDER.length : index;
}

export interface SidebarQuotaWindowItem {
  readonly id: string;
  readonly kind: ServerProviderUsageWindow["kind"];
  readonly label: string;
  readonly remainingPercent: number | null;
  readonly state: "current" | "stale" | "reset" | "unknown";
  readonly window: ServerProviderUsageWindow;
}

export interface SidebarQuotaCardItem {
  readonly id: string;
  readonly driver: ProviderDriverKind;
  readonly title: string;
  readonly isCodexPool: boolean;
  readonly codexPoolEnabled?: boolean | undefined;
  readonly codexPoolThreshold?: number | undefined;
  readonly usableCount?: number | undefined;
  readonly totalCount?: number | undefined;
  readonly authIssue?: CodexAccountAuthIssueKey | undefined;
  readonly blocked?: string | undefined;
  readonly minRemaining: number | null;
  readonly windows: ReadonlyArray<SidebarQuotaWindowItem>;
  readonly codexPool?: CodexQuotaPool | undefined;
}

/**
 * Builds a unified, deduplicated provider summary list for the compact sidebar quota popover.
 * Codex accounts collapse into one smart-pool entry, and Antigravity prioritizes Gemini windows.
 */
export function buildSidebarQuotaCards(input: {
  readonly accounts: readonly QuotaAccount[];
  readonly codexPool: CodexQuotaPool | null;
  readonly now: number;
}): readonly SidebarQuotaCardItem[] {
  const cards: SidebarQuotaCardItem[] = [];

  if (input.codexPool) {
    const { codexPool, now } = input;
    const authIssue = codexPoolAuthSummary(codexPool);
    const rawWindows = codexPool.account.limits?.windows ?? [];
    const windows: SidebarQuotaWindowItem[] = rawWindows.map((window) => {
      const status = quotaState(codexPool.account, window, now);
      return {
        id: window.id,
        kind: window.kind,
        label: window.label,
        remainingPercent: status.remaining,
        state: status.state,
        window,
      };
    });
    const usableCount = codexPool.accounts.filter(
      (entry) =>
        codexPool.account.connected &&
        entry.available &&
        !entry.authIssue &&
        !entry.blocked &&
        !entry.exhausted &&
        entry.provider.usageLimits?.unavailable === undefined,
    ).length;
    const finiteRemaining = windows
      .map((entry) => entry.remainingPercent)
      .filter((value): value is number => value !== null);
    const minRemaining = authIssue
      ? 0
      : finiteRemaining.length > 0
        ? Math.min(...finiteRemaining)
        : null;
    cards.push({
      id: CODEX_QUOTA_POOL_ID,
      driver: ProviderDriverKind.make("codex"),
      title: "Codex",
      isCodexPool: true,
      codexPoolEnabled: codexPool.settings.codexQuotaPoolEnabled,
      codexPoolThreshold: codexPool.settings.codexQuotaPoolThreshold,
      usableCount,
      totalCount: codexPool.accounts.length,
      authIssue,
      minRemaining,
      windows,
      codexPool,
    });
  }

  const nonCodexAccounts = input.accounts.filter(
    (account) =>
      hasQuotaDetails(account) &&
      account.id !== CODEX_QUOTA_POOL_ID &&
      !(input.codexPool && account.driver === "codex"),
  );

  for (const account of nonCodexAccounts) {
    const blocked = quotaBlockReason(account.limits);
    const ordered = orderAccountQuotaWindows(account.driver, account.limits?.windows ?? []);
    const antigravityGemini =
      account.driver === "antigravity" ? ordered.filter(isAntigravityGeminiWindow) : [];
    const chosenWindows = antigravityGemini.length > 0 ? antigravityGemini : ordered;
    const windows: SidebarQuotaWindowItem[] = blocked
      ? []
      : chosenWindows.map((window) => {
          const status = quotaState(account, window, input.now);
          return {
            id: window.id,
            kind: window.kind,
            label: window.label,
            remainingPercent: status.remaining,
            state: status.state,
            window,
          };
        });
    const finiteRemaining = windows
      .map((entry) => entry.remainingPercent)
      .filter((value): value is number => value !== null);
    const minRemaining = blocked
      ? 0
      : finiteRemaining.length > 0
        ? Math.min(...finiteRemaining)
        : null;
    cards.push({
      id: account.id,
      driver: account.driver,
      title:
        account.driver === "antigravity" && account.title === "Antigravity"
          ? // oxlint-disable-next-line t3code/no-untranslated-copy -- proper provider brand name
            "Antigravity (Gemini)"
          : account.title,
      isCodexPool: false,
      blocked,
      minRemaining,
      windows,
    });
  }

  return cards
    .map((card, index) => ({ card, index }))
    .toSorted(
      (left, right) =>
        sidebarQuotaDriverRank(left.card.driver) - sidebarQuotaDriverRank(right.card.driver) ||
        left.index - right.index,
    )
    .map(({ card }) => card);
}

/** Returns a subtle badge tone only when at least one provider needs attention. */
export function sidebarQuotaIndicatorTone(
  cards: readonly SidebarQuotaCardItem[],
): "warning" | "critical" | null {
  let hasWarning = false;
  for (const card of cards) {
    if (card.authIssue || card.blocked || (card.minRemaining !== null && card.minRemaining <= 10)) {
      return "critical";
    }
    if (card.minRemaining !== null && card.minRemaining <= 30) {
      hasWarning = true;
    }
  }
  return hasWarning ? "warning" : null;
}
