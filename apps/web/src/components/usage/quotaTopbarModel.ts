import {
  DEFAULT_SERVER_SETTINGS,
  isCodexQuotaPoolContinuationCompatible,
  isCodexQuotaPoolEligibleProvider,
  isProviderAvailable,
  ProviderDriverKind,
  type EnvironmentId,
  type ProviderInstanceId,
  type ServerProviderUsageLimits,
  type ServerProviderUsageWindow,
  type ServerSettings,
  type UsageLimitSourceSnapshot,
} from "@t3tools/contracts";
import {
  extractCustomApiProviderMetadata,
  isCustomApiBalanceEligibleProvider,
  type CustomApiBalanceProviderMetadata,
} from "@t3tools/shared/customApiBalance";
import {
  collectLimitAccounts,
  magpieQuotaSummary,
  workBuddyQuotaAccount,
  collectLimitPools,
  quotaAccounts,
  remainingPercent,
  type QuotaAccount as HostQuotaAccount,
} from "@t3tools/shared/usageLimits";
export { quotaAccounts } from "@t3tools/shared/usageLimits";
import * as Schema from "effect/Schema";

import {
  CODEX_ACCOUNT_AUTH_ISSUE_COPY,
  codexAccountAuthIssueCopy,
  codexQuotaBlockCopy,
  codexSwitchText,
  type CodexAccountAuthIssueKey,
  type CodexSwitchCopyKey,
} from "../../custom/i18n/codexSwitchText";
import { leastRemainingWindow } from "./usageQuotaPresentation";
import { quotaPanelText } from "../../custom/i18n/quotaPanelText";
import { quotaReadingStale } from "./usageQuotaPresentation";

// The workshop also runs on hosts that expose accounts without desktop migration metadata.
export type QuotaAccount = HostQuotaAccount & {
  readonly equivalentIds?: readonly string[];
  readonly migratedIds?: ReadonlyArray<{ readonly previous: string; readonly current: string }>;
};
export interface QuotaProfileMigration {
  readonly previous: string;
  readonly current: string;
}

const readAccounts: (
  presentations: Parameters<typeof quotaAccounts>[0],
  migration?: QuotaProfileMigration | null,
) => readonly QuotaAccount[] = quotaAccounts;

const antigravityDisplayName = "Antigravity (Gemini)";

export const QUOTA_PREFERENCES_KEY = "t3code:quota-topbar:v1";
/** Remaining percentage at or below which quota turns amber warning (used >= 70%). */
export const SIDEBAR_QUOTA_WARNING_REMAINING_PERCENT = 30;
/** Remaining percentage at or below which quota turns coral-red alert (used >= 85%). */
export const SIDEBAR_QUOTA_CRITICAL_REMAINING_PERCENT = 15;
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
          > & {
            readonly providerInstances?: ServerSettings["providerInstances"];
          };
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
    p?.serverConfig?.providers.some(isCodexQuotaPoolEligibleProvider);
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
  const providers = serverConfig.providers.filter(isCodexQuotaPoolEligibleProvider);
  const active =
    id === environmentId
      ? providers.find((provider) => provider.instanceId === activeInstanceId)
      : undefined;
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
        (settings.codexQuotaPoolEnabled &&
          available &&
          (active.continuation?.groupKey === undefined ||
            isCodexQuotaPoolContinuationCompatible(active, provider))),
      needsRefresh: fresh && planWindows.some((window) => Date.parse(window.resetsAt ?? "") <= now),
    };
  });
  const usable = accounts.flatMap(({ provider, inPool, windows }) =>
    inPool && provider.usageLimits && windows.length > 0
      ? [{ ...provider, usageLimits: { ...provider.usageLimits, windows } }]
      : [],
  );
  const activeAccount = accounts.find(({ provider }) => provider.instanceId === active?.instanceId);
  const totalUsableCount = accounts.filter(
    ({ available, authIssue, blocked, exhausted }) =>
      available && !authIssue && !blocked && !exhausted,
  ).length;
  const canSwitch =
    activeAccount !== undefined &&
    active?.continuation?.groupKey !== undefined &&
    (activeAccount.blocked !== undefined ||
      !activeAccount.available ||
      activeAccount.exhausted ||
      (activeAccount.windows.length > 0 &&
        settings.codexQuotaPoolThreshold !== 100 &&
        100 - Math.min(...activeAccount.windows.map((window) => remainingPercent(window))) >=
          settings.codexQuotaPoolThreshold));
  const takeoverCandidates = accounts.filter(
    ({ provider, inPool }) => inPool && provider.instanceId !== active?.instanceId,
  );
  const canTakeOverCount = canSwitch
    ? takeoverCandidates.filter(
        ({ available, authIssue, blocked, exhausted, windows }) =>
          available && !authIssue && !blocked && !exhausted && windows.length > 0,
      ).length
    : 0;
  const unknownCount = accounts.filter(
    ({ inPool, available, authIssue, blocked, exhausted, windows }) =>
      inPool && available && !authIssue && !blocked && !exhausted && windows.length === 0,
  ).length;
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
  return {
    account,
    accounts,
    activeInstanceId: active?.instanceId,
    settings,
    totalUsableCount,
    canTakeOverCount,
    takeOverCandidateCount: active === undefined ? 0 : takeoverCandidates.length,
    unknownCount,
  };
}

export type CodexQuotaPool = NonNullable<ReturnType<typeof codexQuotaPool>>;

export type CustomApiBalanceProviderEntry = CustomApiBalanceProviderMetadata;

export function collectCustomApiBalanceProviders(
  presentations: QuotaTopbarPresentations,
  environmentId: EnvironmentId | null,
): readonly CustomApiBalanceProviderEntry[] {
  const preferred = environmentId === null ? undefined : presentations.get(environmentId);
  const candidate =
    preferred?.serverConfig && environmentId !== null
      ? ([environmentId, preferred] as const)
      : ([...presentations].find(
          ([, p]) => p.connection.phase === "connected" && p.serverConfig !== null,
        ) ?? [...presentations].find(([, p]) => p.serverConfig !== null));
  if (!candidate) return [];
  const [resolvedEnvironmentId, presentation] = candidate;
  const providers = presentation.serverConfig?.providers ?? [];
  const providerInstances = presentation.serverConfig?.settings?.providerInstances;
  return providers
    .filter((provider) => isCustomApiBalanceEligibleProvider(provider, providerInstances))
    .map((provider) =>
      extractCustomApiProviderMetadata(provider, resolvedEnvironmentId, providerInstances),
    );
}

export function isCodexPoolMemberAccount(
  account: Pick<QuotaAccount, "id" | "driver" | "instances">,
  codexPool: CodexQuotaPool | null | undefined,
): boolean {
  if (!codexPool || account.driver !== "codex" || account.id === CODEX_QUOTA_POOL_ID) {
    return false;
  }
  if (account.instances.length === 0) {
    return true;
  }
  const pooledKeys = new Set(
    codexPool.account.instances.map(
      ({ environmentId, instanceId }) => `${environmentId}:${instanceId}`,
    ),
  );
  return account.instances.some(({ environmentId, instanceId }) =>
    pooledKeys.has(`${environmentId}:${instanceId}`),
  );
}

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
  codexPool?: CodexQuotaPool | null,
): QuotaPreferences {
  const codexIds = new Set(
    accounts
      .filter((account) =>
        codexPool !== undefined
          ? isCodexPoolMemberAccount(account, codexPool)
          : account.driver === "codex" && account.id !== CODEX_QUOTA_POOL_ID,
      )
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

/** Translate only proven source IDs. Keep offline pins recoverable and newer window edits intact. */
export function migrateQuotaPreferences(
  preferences: QuotaPreferences,
  accounts: readonly QuotaAccount[],
): QuotaPreferences {
  const current = new Set(
    accounts.flatMap((account) => [account.id, ...(account.equivalentIds ?? [])]),
  );
  const aliases = new Map<string, string>();
  for (const account of accounts) {
    for (const binding of account.migratedIds ?? []) {
      if (!current.has(binding.previous)) aliases.set(binding.previous, binding.current);
    }
  }
  const pins = preferences.pins;
  const changedPins = pins?.some((id) => aliases.has(id));
  const changedWindows = Object.keys(preferences.windows).some((id) => aliases.has(id));
  if (!changedPins && !changedWindows) return preferences;
  const windows = { ...preferences.windows };
  for (const [previous, id] of aliases) {
    if (Object.hasOwn(windows, previous)) {
      windows[id] ??= windows[previous]!;
      delete windows[previous];
    }
  }
  return {
    ...preferences,
    pins: changedPins && pins ? [...new Set(pins.map((id) => aliases.get(id) ?? id))] : pins,
    windows,
  };
}
/** Keep edits bound to the pinned machine when a pooled login changes its first reporting row. */
export function pinnedQuotaIdentity(
  account: QuotaAccount,
  preferences: QuotaPreferences,
): QuotaAccount {
  if (!account.equivalentIds?.length) return account;
  const ids = [account.id, ...account.equivalentIds];
  const selected =
    preferences.pins?.find((pin) => ids.includes(pin)) ??
    ids.find((id) => preferences.windows[id] !== undefined);
  return selected && selected !== account.id
    ? { ...account, id: selected, equivalentIds: ids.filter((id) => id !== selected) }
    : account;
}

export function quotaPins(
  preferences: QuotaPreferences,
  accounts: readonly QuotaAccount[],
): readonly string[] {
  if (preferences.pinsEdited === true && preferences.pins !== null)
    return [
      ...new Set(
        preferences.pins.map(
          (pin) =>
            accounts.find((account) => account.id === pin || account.equivalentIds?.includes(pin))
              ?.id ?? pin,
        ),
      ),
    ].slice(0, 4);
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

export interface QuotaTopbarPrimarySelection {
  readonly account: QuotaAccount;
  readonly followed: boolean;
  readonly window: ServerProviderUsageWindow | null;
  readonly remaining: number | null;
  readonly state: "current" | "stale" | "reset" | "unknown";
  readonly blocked: ReturnType<typeof quotaBlockReason>;
}

/**
 * Picks the single quota account displayed in the slim topbar line:
 * 1. The open thread's active provider when identifiable and session-following is enabled.
 * 2. Otherwise the preferred pin (when manually ordered) or the tightest usable provider.
 */
export function selectQuotaTopbarPrimaryAccount(input: {
  readonly accounts: readonly QuotaAccount[];
  readonly preferences: QuotaPreferences;
  readonly current: { readonly environmentId: string; readonly instanceId: string } | null;
  readonly now: number;
}): QuotaTopbarPrimarySelection | null {
  const describe = (account: QuotaAccount, followed: boolean): QuotaTopbarPrimarySelection => {
    const window = quotaWindow(account, input.preferences);
    const status = quotaState(account, window, input.now);
    const blocked = quotaBlockReason(account.limits);
    return {
      account,
      followed,
      window,
      remaining: status.remaining,
      state: status.state,
      blocked,
    };
  };

  if (input.preferences.followSession !== false) {
    const followed = followedQuotaAccount(input.accounts, input.current);
    if (followed !== null) {
      return describe(followed, true);
    }
  }

  const pins = quotaPins(input.preferences, input.accounts);
  if (input.preferences.pinsEdited === true && pins.length === 0) {
    return null;
  }

  const pinnedAccounts = pins
    .flatMap((id) => input.accounts.find((account) => account.id === id) ?? [])
    .filter(hasQuotaDetails);
  const candidates =
    pinnedAccounts.length > 0 ? pinnedAccounts : input.accounts.filter(hasQuotaDetails);
  if (candidates.length === 0) {
    return null;
  }

  if (input.preferences.pinsEdited === true && input.preferences.sortByRemaining === false) {
    return describe(candidates[0]!, false);
  }

  const evaluated = candidates.map((account) => describe(account, false));
  let tightest: QuotaTopbarPrimarySelection | null = null;
  for (const entry of evaluated) {
    if (entry.blocked || entry.remaining === null) continue;
    if (tightest === null || entry.remaining < tightest.remaining!) {
      tightest = entry;
    }
  }
  if (tightest !== null) {
    return tightest;
  }

  return evaluated.find((entry) => !entry.blocked) ?? evaluated[0]!;
}

export type QuotaVisualTone = "healthy" | "warning" | "critical" | "stale" | "unknown";

export interface QuotaTopbarCapsuleItem {
  readonly account: QuotaAccount;
  readonly displayName: string;
  readonly followed: boolean;
  readonly window: ServerProviderUsageWindow | null;
  readonly remaining: number | null;
  readonly state: "current" | "stale" | "reset" | "unknown";
  readonly blocked: ReturnType<typeof quotaBlockReason>;
  readonly poolAuthIssue: CodexAccountAuthIssueKey | undefined;
  readonly tone: QuotaVisualTone;
}

const CAPSULE_DRIVER_ORDER = ["claudeAgent", "codex", "antigravity", "cursor", "grok"] as const;

function capsuleDriverRank(driver: string): number {
  const index = CAPSULE_DRIVER_ORDER.indexOf(driver as (typeof CAPSULE_DRIVER_ORDER)[number]);
  return index < 0 ? CAPSULE_DRIVER_ORDER.length : index;
}

export function resolveQuotaVisualTone(input: {
  readonly remaining: number | null;
  readonly state?: "current" | "stale" | "reset" | "unknown" | undefined;
  readonly blocked?: boolean | undefined;
  readonly hasError?: boolean | undefined;
}): QuotaVisualTone {
  if (input.blocked || input.hasError) return "critical";
  if (input.remaining === null || !Number.isFinite(input.remaining)) return "unknown";
  if (input.state !== undefined && input.state !== "current") return "stale";
  if (input.remaining <= SIDEBAR_QUOTA_CRITICAL_REMAINING_PERCENT) return "critical";
  if (input.remaining <= SIDEBAR_QUOTA_WARNING_REMAINING_PERCENT) return "warning";
  return "healthy";
}

/**
 * Selects up to 3 active providers for the topbar ring capsule.
 * Automatic mode orders Claude -> Codex -> Gemini (keeping a followed non-default provider visible);
 * explicit pin customization respects the user's pins and order.
 */
export function selectQuotaTopbarCapsuleAccounts(input: {
  readonly accounts: readonly QuotaAccount[];
  readonly preferences: QuotaPreferences;
  readonly current: { readonly environmentId: string; readonly instanceId: string } | null;
  readonly codexPool?: CodexQuotaPool | null | undefined;
  readonly now: number;
  readonly limit?: number | undefined;
}): readonly QuotaTopbarCapsuleItem[] {
  const limit = input.limit ?? 3;
  const shown = quotaShownIds(input.preferences, input.accounts, input.current);
  if (input.preferences.pinsEdited === true && shown.ids.length === 0) {
    return [];
  }

  const resolved = shown.ids
    .flatMap((id) => input.accounts.find((account) => account.id === id) ?? [])
    .filter(hasQuotaDetails);

  let ordered: QuotaAccount[];
  if (input.preferences.pinsEdited === true) {
    ordered =
      input.preferences.sortByRemaining === false
        ? resolved
        : sortQuotaAccounts(resolved, input.preferences, input.now, shown.followedId);
  } else {
    ordered = resolved
      .map((account, index) => ({ account, index }))
      .toSorted(
        (a, b) =>
          Number(Boolean(quotaBlockReason(a.account.limits))) -
            Number(Boolean(quotaBlockReason(b.account.limits))) ||
          capsuleDriverRank(a.account.driver) - capsuleDriverRank(b.account.driver) ||
          a.index - b.index,
      )
      .map(({ account }) => account);
    if (
      shown.followedId !== null &&
      !ordered.slice(0, limit).some((account) => account.id === shown.followedId)
    ) {
      const followed = ordered.find((account) => account.id === shown.followedId);
      if (followed) {
        ordered = [followed, ...ordered.filter((account) => account.id !== shown.followedId)];
      }
    }
  }

  return ordered.slice(0, limit).map((account) => {
    const window = quotaWindow(account, input.preferences);
    const status = quotaState(account, window, input.now);
    const blocked = quotaBlockReason(account.limits);
    const poolAuthIssue =
      account.id === CODEX_QUOTA_POOL_ID ? codexPoolAuthSummary(input.codexPool) : undefined;
    return {
      account,
      displayName: shortQuotaAccountLabel(account),
      followed: account.id === shown.followedId,
      window,
      remaining: status.remaining,
      state: status.state,
      blocked,
      poolAuthIssue,
      tone: resolveQuotaVisualTone({
        remaining: status.remaining,
        state: status.state,
        blocked: Boolean(blocked),
        hasError: Boolean(poolAuthIssue),
      }),
    };
  });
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
  return (
    leastRemainingWindow(candidates, (window) =>
      Number.isFinite(window.usedPercent) ? remainingPercent(window) : null,
    ) ?? null
  );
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
  const stale = quotaReadingStale(
    account.limits,
    now,
    account.connected,
    account.failed,
    QUOTA_TOPBAR_FRESH_MS,
  );
  return {
    remaining: Math.round(100 - Math.max(0, Math.min(100, window.usedPercent))),
    state: stale ? ("stale" as const) : ("current" as const),
  };
}

/** Keep quota derivation and subscribers asleep for catalog/status-only pushes. */
export function createQuotaAccountsSelector(migration?: QuotaProfileMigration | null) {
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
    previous = readAccounts(presentations, migration);
    return previous;
  };
}

export function createQuotaTopbarSelector(migration?: QuotaProfileMigration) {
  const selectAccounts = createQuotaAccountsSelector(migration);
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
      serverConfig?.settings?.providerInstances,
      ...(serverConfig?.providers ?? [])
        .filter(isCodexQuotaPoolEligibleProvider)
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
  "opencode",
] as const;

function sidebarQuotaDriverRank(driver: string): number {
  if (driver === "custom") return SIDEBAR_QUOTA_DRIVER_ORDER.length + 1;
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
  readonly totalUsableCount?: number | undefined;
  readonly canTakeOverCount?: number | undefined;
  readonly takeOverCandidateCount?: number | undefined;
  readonly unknownCount?: number | undefined;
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
        entry.inPool &&
        entry.available &&
        !entry.authIssue &&
        !entry.blocked &&
        !entry.exhausted &&
        entry.windows.length > 0 &&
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
      totalUsableCount: codexPool.totalUsableCount,
      canTakeOverCount: codexPool.canTakeOverCount,
      takeOverCandidateCount: codexPool.takeOverCandidateCount,
      unknownCount: codexPool.unknownCount,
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
      !isCodexPoolMemberAccount(account, input.codexPool),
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
          ? antigravityDisplayName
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

export type SidebarQuotaHealthLevel = "healthy" | "warning" | "critical" | "error" | "unknown";

export interface SidebarQuotaSummaryRow {
  readonly id: string;
  readonly provider: ProviderDriverKind | "custom";
  readonly shortLabel: string;
  readonly isMagpie?: boolean;
  readonly remainingPercent: number | null;
  readonly window?: ServerProviderUsageWindow | undefined;
  readonly health: SidebarQuotaHealthLevel;
  readonly accountCount?: number | undefined;
  readonly usableAccountCount?: number | undefined;
  readonly statusMessage?: string | undefined;
  readonly probeFailed?: true;
  readonly lastReadMinutesAgo?: number | undefined;
  readonly tooltip: string;
}

function lastReadMinutesAgo(checkedAt: string | undefined, now: number): number | undefined {
  const checkedMs = Date.parse(checkedAt ?? "");
  if (!Number.isFinite(checkedMs)) return undefined;
  return Math.max(0, Math.floor(Math.max(0, now - checkedMs) / 60_000));
}

export interface SidebarHttpQuotaCardItem {
  readonly checkedAt: string;
  readonly stale: boolean;
  readonly magpieSummary: string | undefined;
  readonly id: string;
  readonly label: string;
  readonly accountCount: number;
  readonly error?: string | undefined;
  readonly minRemaining: number | null;
  readonly windows: readonly ServerProviderUsageWindow[];
}

function classifySidebarQuotaHealth(
  remaining: number | null,
  hasError: boolean,
): SidebarQuotaHealthLevel {
  if (hasError) return "error";
  if (remaining === null || !Number.isFinite(remaining)) return "unknown";
  if (remaining <= SIDEBAR_QUOTA_CRITICAL_REMAINING_PERCENT) return "critical";
  if (remaining <= SIDEBAR_QUOTA_WARNING_REMAINING_PERCENT) return "warning";
  return "healthy";
}

export function shortQuotaAccountLabel(account: Pick<QuotaAccount, "driver" | "title">): string {
  return shortLabelForAccount(account.driver, account.title);
}

function shortLabelForAccount(driver: ProviderDriverKind, title: string): string {
  const trimmed = title.trim();
  if (driver === "antigravity") {
    if (trimmed === "Antigravity" || trimmed === "Antigravity (Gemini)") {
      return "Gemini";
    }
    if (/^Antigravity\s+/i.test(trimmed)) {
      return `Gemini ${trimmed.replace(/^Antigravity\s+/i, "")}`;
    }
  }
  const bridgedSuffix = /^(?:Claude\s*Code|ChatGPT)\s*[-–—:|·/]+\s*(.+)$/i
    .exec(trimmed)?.[1]
    ?.trim();
  if (bridgedSuffix) return bridgedSuffix;
  return trimmed || String(driver);
}

function formatSummaryTooltip(input: {
  readonly label: string;
  readonly accountCount?: number | undefined;
  readonly usableAccountCount?: number | undefined;
  readonly remainingPercent: number | null;
  readonly statusMessage?: string | undefined;
}): string {
  const subject =
    input.accountCount !== undefined && input.accountCount > 1
      ? input.usableAccountCount !== undefined
        ? `${input.label} (${input.usableAccountCount}/${input.accountCount})`
        : `${input.label} (${input.accountCount})`
      : input.label;
  if (input.statusMessage) {
    return quotaPanelText("{account}: {reason}", {
      account: subject,
      reason: input.statusMessage,
    });
  }
  if (input.remainingPercent !== null) {
    return quotaPanelText("{account}: {percent}% remaining", {
      account: subject,
      percent: input.remainingPercent,
    });
  }
  return quotaPanelText("{account}: {reason}", {
    account: subject,
    reason: quotaPanelText("Unavailable"),
  });
}

function summarizeHttpQuotaSource(
  source: UsageLimitSourceSnapshot,
  environmentId: EnvironmentId,
  environmentLabel: string | undefined,
  connected: boolean,
  now: number,
): SidebarHttpQuotaCardItem {
  const quotaAccountsList = source.quotaAccounts ?? [];
  const magpie = magpieQuotaSummary(source);
  const name = magpie ? quotaPanelText("Codex account pool") : source.label;
  let resetPassed = false;
  const groups = new Map<
    string,
    {
      readonly id: string;
      readonly kind: ServerProviderUsageWindow["kind"];
      readonly label: string;
      readonly percents: number[];
      soonestResetAt: number;
      soonestResetsAt?: string | undefined;
    }
  >();
  for (const account of quotaAccountsList) {
    for (const window of account.windows) {
      if (!Number.isFinite(window.usedPercent)) continue;
      const key = `${window.kind}:${window.id}`;
      const left = remainingPercent(window);
      const resetAt = window.resetsAt ? Date.parse(window.resetsAt) : Number.POSITIVE_INFINITY;
      if (resetAt <= now) resetPassed = true;
      const normalizedReset =
        Number.isFinite(resetAt) && resetAt > now ? resetAt : Number.POSITIVE_INFINITY;
      const existing = groups.get(key);
      if (existing) {
        existing.percents.push(left);
        if (normalizedReset < existing.soonestResetAt) {
          existing.soonestResetAt = normalizedReset;
          existing.soonestResetsAt = window.resetsAt;
        }
      } else {
        groups.set(key, {
          id: window.id,
          kind: window.kind,
          label: window.label,
          percents: [left],
          soonestResetAt: normalizedReset,
          soonestResetsAt: normalizedReset < Number.POSITIVE_INFINITY ? window.resetsAt : undefined,
        });
      }
    }
  }
  const windows: ServerProviderUsageWindow[] = [...groups.values()].map((group) => {
    const avgRemaining = Math.round(
      group.percents.reduce((sum, value) => sum + value, 0) / group.percents.length,
    );
    return {
      id: group.id,
      kind: group.kind,
      label: group.label,
      usedPercent: Math.max(0, Math.min(100, 100 - avgRemaining)),
      ...(group.soonestResetsAt !== undefined ? { resetsAt: group.soonestResetsAt } : {}),
    };
  });
  const minRemaining =
    windows.length > 0 ? Math.min(...windows.map((window) => remainingPercent(window))) : null;
  return {
    id: `custom:${environmentId}:${source.id}`,
    label: environmentLabel ? `${name} · ${environmentLabel}` : name,
    magpieSummary: magpie?.summary,
    checkedAt: source.checkedAt,
    stale:
      windows.length > 0 &&
      (resetPassed ||
        quotaReadingStale(
          { checkedAt: source.checkedAt, windows },
          now,
          connected,
          !!source.error,
          QUOTA_TOPBAR_FRESH_MS,
        )),
    accountCount: quotaAccountsList.length,
    error: source.error,
    minRemaining,
    windows,
  };
}

export function buildSidebarHttpQuotaCards(
  presentations: QuotaTopbarPresentations | undefined,
  now: number,
): readonly SidebarHttpQuotaCardItem[] {
  if (!presentations) return [];
  const cards: SidebarHttpQuotaCardItem[] = [];
  for (const [environmentId, presentation] of presentations) {
    for (const source of presentation.serverConfig?.usageLimitSources ?? []) {
      if (source.kind !== "http" && (!source.error || source.accounts.length > 0)) continue;
      if (workBuddyQuotaAccount(source)) continue;
      cards.push(
        summarizeHttpQuotaSource(
          source,
          environmentId,
          presentations.size > 1 ? presentation.entry.target.label : undefined,
          presentation.connection.phase === "connected",
          now,
        ),
      );
    }
  }
  return cards.toSorted((a, b) => Number(!!b.magpieSummary) - Number(!!a.magpieSummary));
}

export function buildSidebarQuotaSummaryRows(input: {
  readonly accounts: readonly QuotaAccount[];
  readonly codexPool: CodexQuotaPool | null;
  readonly presentations?: QuotaTopbarPresentations | undefined;
  readonly httpCards?: readonly SidebarHttpQuotaCardItem[];
  readonly now: number;
}): readonly SidebarQuotaSummaryRow[] {
  const cards = buildSidebarQuotaCards({
    accounts: input.accounts,
    codexPool: input.codexPool,
    now: input.now,
  });
  const rows: SidebarQuotaSummaryRow[] = [];
  const coveredAccountIds = new Set<string>();

  for (const card of cards) {
    coveredAccountIds.add(card.id);
    const shortLabel = card.isCodexPool ? "Codex" : shortLabelForAccount(card.driver, card.title);
    const account = input.accounts.find(({ id }) => id === card.id);
    const failedPoolMember =
      card.windows.length === 0
        ? card.codexPool?.accounts.find(
            ({ provider }) => provider.usageLimits?.unavailable?.reason === "probeFailed",
          )
        : undefined;
    const probeFailed = !card.authIssue && !card.blocked && (account?.failed || failedPoolMember);
    const statusMessage = card.authIssue
      ? codexSwitchText(card.authIssue)
      : card.blocked
        ? codexSwitchText(card.blocked as CodexSwitchCopyKey)
        : probeFailed
          ? (account?.limits?.unavailable?.message ??
            failedPoolMember?.provider.usageLimits?.unavailable?.message ??
            quotaPanelText("Temporarily unreadable"))
          : undefined;
    const hasError = Boolean(statusMessage);
    const remaining =
      card.authIssue || card.blocked || (probeFailed && card.windows.length === 0)
        ? null
        : card.minRemaining;
    const tightestWindow = leastRemainingWindow(card.windows, (window) => window.remainingPercent);
    const accountCount =
      card.isCodexPool && card.totalCount !== undefined && card.totalCount > 1
        ? card.totalCount
        : undefined;
    const usableAccountCount = accountCount !== undefined ? card.usableCount : undefined;
    rows.push({
      id: card.id,
      provider: card.driver,
      shortLabel,
      remainingPercent: remaining,
      window: tightestWindow?.window,
      health: classifySidebarQuotaHealth(remaining, hasError),
      ...(probeFailed ? { probeFailed: true } : {}),
      ...(probeFailed && account?.limits?.checkedAt
        ? { lastReadMinutesAgo: lastReadMinutesAgo(account.limits.checkedAt, input.now) }
        : {}),
      ...(accountCount !== undefined ? { accountCount } : {}),
      ...(usableAccountCount !== undefined ? { usableAccountCount } : {}),
      ...(statusMessage !== undefined ? { statusMessage } : {}),
      tooltip: formatSummaryTooltip({
        label: shortLabel,
        accountCount,
        usableAccountCount,
        remainingPercent: remaining,
        statusMessage,
      }),
    });
  }

  // Keep failed or readable-but-empty non-Codex accounts visible instead of silently dropping them.
  for (const account of input.accounts) {
    if (coveredAccountIds.has(account.id)) continue;
    if (account.id === CODEX_QUOTA_POOL_ID) continue;
    if (isCodexPoolMemberAccount(account, input.codexPool)) continue;
    if (account.limits?.unavailable?.reason === "unsupported") continue;
    if (!account.failed && account.limits === undefined && account.driver !== "antigravity")
      continue;

    const shortLabel = shortLabelForAccount(account.driver, account.title);
    const statusMessage = account.failed
      ? (account.limits?.unavailable?.message ?? quotaPanelText("Temporarily unreadable"))
      : undefined;
    const hasError = account.failed;
    rows.push({
      id: account.id,
      provider: account.driver,
      shortLabel,
      remainingPercent: account.limits?.windows?.length
        ? (account.limits.windows
            .map(remainingPercent)
            .filter((value): value is number => value !== null)
            .sort((a, b) => a - b)[0] ?? null)
        : null,
      health: classifySidebarQuotaHealth(null, hasError),
      ...(hasError ? { probeFailed: true } : {}),
      ...(hasError && account.limits?.checkedAt
        ? { lastReadMinutesAgo: lastReadMinutesAgo(account.limits.checkedAt, input.now) }
        : {}),
      ...(statusMessage !== undefined ? { statusMessage } : {}),
      tooltip: formatSummaryTooltip({
        label: shortLabel,
        remainingPercent: null,
        statusMessage,
      }),
    });
  }

  for (const source of input.httpCards ??
    buildSidebarHttpQuotaCards(input.presentations, input.now)) {
    const remaining = source.minRemaining;
    const hasError = !!source.error && remaining === null;
    const accountCount = source.accountCount > 1 ? source.accountCount : undefined;
    rows.push({
      id: source.id,
      provider: "custom",
      shortLabel: source.label,
      isMagpie: !!source.magpieSummary,
      remainingPercent: remaining,
      window: leastRemainingWindow(source.windows, remainingPercent),
      health: source.stale ? "unknown" : classifySidebarQuotaHealth(remaining, hasError),
      ...(hasError ? { probeFailed: true } : {}),
      ...(accountCount !== undefined ? { accountCount } : {}),
      ...(source.error !== undefined ? { statusMessage: source.error } : {}),
      tooltip: formatSummaryTooltip({
        label: source.magpieSummary
          ? `${quotaPanelText("Codex account pool")} · ${source.magpieSummary}`
          : source.label,
        accountCount,
        remainingPercent: remaining,
        statusMessage: hasError ? source.error : undefined,
      }),
    });
  }

  return rows
    .map((row, index) => ({ row, index }))
    .toSorted(
      (left, right) =>
        Number(!!right.row.isMagpie) - Number(!!left.row.isMagpie) ||
        sidebarQuotaDriverRank(left.row.provider) - sidebarQuotaDriverRank(right.row.provider) ||
        left.index - right.index,
    )
    .map(({ row }) => row);
}

export function sidebarQuotaSummaryAlertHealth(
  rows: readonly SidebarQuotaSummaryRow[],
): "warning" | "critical" | null {
  let hasWarning = false;
  for (const row of rows) {
    if (row.health === "critical" || row.health === "error") {
      return "critical";
    }
    if (row.health === "warning") {
      hasWarning = true;
    }
  }
  return hasWarning ? "warning" : null;
}
