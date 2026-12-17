import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  UsageLimitSourceId,
  type ServerProvider,
  type ServerSettings,
  type UsageLimitSourceSnapshots,
} from "@t3tools/contracts";
import { collectLimitAccounts, collectLimitPools, limitPoolId } from "@t3tools/shared/usageLimits";
import { describe, expect, it } from "vite-plus/test";
import {
  CODEX_QUOTA_POOL_ID,
  DEFAULT_QUOTA_PREFERENCES,
  buildSidebarHttpQuotaCards,
  buildSidebarQuotaCards,
  buildSidebarQuotaSummaryRows,
  codexPoolAuthSummary,
  codexQuotaPool,
  collectCustomApiBalanceProviders,
  mergeCodexQuotaPins,
  orderAccountQuotaWindows,
  quotaAccounts,
  createQuotaAccountsSelector,
  createQuotaTopbarSelector,
  quotaBlockReason,
  migrateQuotaPreferences,
  pinnedQuotaIdentity,
  quotaPins,
  quotaShownIds,
  quotaState,
  quotaWindow,
  selectQuotaTopbarCapsuleAccounts,
  selectQuotaTopbarPrimaryAccount,
  shortQuotaAccountLabel,
  sidebarQuotaIndicatorTone,
  sidebarQuotaSummaryAlertHealth,
  sortQuotaAccounts,
  type QuotaPreferences,
} from "./quotaTopbarModel";

const now = Date.parse("2026-10-24T12:00:00Z");
function provider(overrides: Partial<ServerProvider> = {}): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make("codex"),
    driver: ProviderDriverKind.make("codex"),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated", email: "private@example.invalid" },
    checkedAt: new Date(now).toISOString(),
    models: [],
    slashCommands: [],
    skills: [],
    usageLimits: {
      checkedAt: new Date(now).toISOString(),
      windows: [
        {
          id: "primary",
          kind: "session",
          label: "5h",
          usedPercent: 28,
          resetsAt: new Date(now + 3600000).toISOString(),
          windowDurationMins: 300,
        },
        {
          id: "secondary",
          kind: "weekly",
          label: "Week",
          usedPercent: 38,
          resetsAt: new Date(now + 86400000).toISOString(),
        },
      ],
    },
    ...overrides,
  };
}
function present(
  providers: readonly ServerProvider[],
  phase = "connected",
  environment = "env",
  settings?: Pick<ServerSettings, "codexQuotaPoolEnabled" | "codexQuotaPoolThreshold">,
  usageLimitSources?: UsageLimitSourceSnapshots,
) {
  return new Map([
    [
      EnvironmentId.make(environment),
      {
        entry: { target: { label: "Test" } },
        connection: { phase },
        serverConfig: {
          providers,
          ...(settings ? { settings } : {}),
          ...(usageLimitSources ? { usageLimitSources } : {}),
        },
      },
    ],
  ]);
}
describe("quota topbar data", () => {
  it("uses one Codex pin and combines only current, usable readings from the selected environment", () => {
    const login = (id: string, session: number, weekly: number) => {
      const original = provider({
        instanceId: ProviderInstanceId.make(id),
        auth: { status: "authenticated", email: `${id}@example.invalid` },
        continuation: { groupKey: "shared-codex" },
      });
      return {
        ...original,
        usageLimits: {
          ...original.usageLimits!,
          windows: original.usageLimits!.windows.map((window) => ({
            ...window,
            usedPercent: window.kind === "session" ? session : weekly,
          })),
        },
      };
    };
    const first = login("primary", 20, 40);
    const second = login("backup", 40, 60);
    const stale = login("stale", 0, 0);
    const failed = login("failed", 0, 0);
    const excluded = login("excluded", 0, 0);
    const blocked = login("blocked", 5, 5);
    const poolMembers = [
      first,
      second,
      { ...stale, usageLimits: { ...stale.usageLimits, checkedAt: "2026-10-24T10:00:00Z" } },
      {
        ...failed,
        usageLimits: { ...failed.usageLimits, unavailable: { reason: "probeFailed" as const } },
      },
      { ...excluded, continuation: { groupKey: "other-codex" } },
      {
        ...blocked,
        usageLimits: {
          ...blocked.usageLimits,
          access: { status: "creditsDepleted" as const, checkedAt: blocked.usageLimits.checkedAt },
        },
      },
    ];
    const presentations = present(poolMembers);
    const environmentId = EnvironmentId.make("env");
    const pool = codexQuotaPool(presentations, environmentId, first.instanceId, now)!;
    expect(pool.account.limits?.windows.map((window) => window.usedPercent)).toEqual([30, 50]);
    expect(pool.account.limits?.windows.map((window) => window.resetsAt)).toEqual([
      new Date(now + 3600000).toISOString(),
      new Date(now + 86400000).toISOString(),
    ]);
    expect(pool.accounts.map(({ windows }) => windows.length)).toEqual([2, 2, 0, 0, 2, 0]);
    expect(
      pool.accounts.find(({ provider }) => provider.instanceId === excluded.instanceId)?.inPool,
    ).toBe(false);
    const poolCard = buildSidebarQuotaCards({
      accounts: quotaAccounts(presentations),
      codexPool: pool,
      now,
    })[0];
    expect(poolCard).toMatchObject({ totalCount: 6, usableCount: 2 });
    expect(
      pool.accounts.find(({ provider }) => provider.instanceId === blocked.instanceId)?.blocked,
    ).toBe("Credits exhausted");
    const select = createQuotaTopbarSelector();
    const selected = select(presentations);
    const settings = { codexQuotaPoolEnabled: false, codexQuotaPoolThreshold: 95 } as const;
    const changed = select(present(poolMembers, "connected", "env", settings));
    expect(changed.accounts).toBe(selected.accounts);
    expect(
      codexQuotaPool(changed.presentations, environmentId, first.instanceId, now)?.settings,
    ).toEqual(settings);
    const raw = quotaAccounts(presentations);
    const preferences = mergeCodexQuotaPins(
      {
        ...DEFAULT_QUOTA_PREFERENCES,
        pinsEdited: true,
        pins: [raw[0]!.id, raw[1]!.id, "other"],
      },
      raw,
    );
    expect(quotaPins(preferences, [pool.account])).toEqual([CODEX_QUOTA_POOL_ID, "other"]);
    expect(
      codexQuotaPool(present(poolMembers, "disconnected"), environmentId, first.instanceId, now)
        ?.account.limits,
    ).toBeUndefined();
    const expired = {
      ...first,
      usageLimits: {
        ...first.usageLimits,
        windows: first.usageLimits.windows.map((window) => ({
          ...window,
          resetsAt: new Date(now).toISOString(),
        })),
      },
    };
    expect(
      codexQuotaPool(present([expired]), null, undefined, now)?.account.limits,
    ).toBeUndefined();
  });

  it("keeps legacy Codex and Claude pins with nine Codex logins, four out of quota", () => {
    const codex = Array.from({ length: 9 }, (_, index) =>
      provider({
        instanceId: ProviderInstanceId.make(`codex-${index}`),
        auth: { status: "authenticated", email: `codex-${index}@example.invalid` },
      }),
    );
    const claude = provider({
      instanceId: ProviderInstanceId.make("claude"),
      driver: ProviderDriverKind.make("claudeAgent"),
    });
    const [legacyFirst, legacySecond] = quotaAccounts(present(codex));
    const [legacyClaude] = quotaAccounts(present([claude]));
    const legacy = {
      pinsEdited: true,
      pins: [legacyFirst!.id, legacyClaude!.id, legacySecond!.id],
      windows: { [legacyFirst!.id]: "session:primary", [legacyClaude!.id]: "weekly:secondary" },
      showNames: true,
      followSession: false,
      sortByRemaining: false,
    } satisfies QuotaPreferences;
    const blockedStatuses = ["creditsDepleted", "spendLimitReached", "rateLimitReached"] as const;
    const presentations = present([
      ...codex.map((login, index) => {
        const limits = login.usageLimits!;
        const status = blockedStatuses[index];
        return {
          ...login,
          usageLimits: {
            ...limits,
            ...(status ? { access: { status, checkedAt: limits.checkedAt } } : {}),
            windows: limits.windows.map((window) => ({
              ...window,
              usedPercent: index < 3 ? 5 : index === 3 ? 100 : window.usedPercent,
            })),
          },
        };
      }),
      claude,
    ]);
    const pool = codexQuotaPool(presentations, null, undefined, now)!;
    const raw = quotaAccounts(presentations);
    const visible = [pool.account, raw.find((account) => account.driver === "claudeAgent")!];
    const preferences = mergeCodexQuotaPins(legacy, raw);
    expect(quotaShownIds(preferences, visible, null).ids).toEqual([
      CODEX_QUOTA_POOL_ID,
      legacyClaude!.id,
    ]);
    expect(visible.map((account) => quotaWindow(account, preferences)?.kind)).toEqual([
      "session",
      "weekly",
    ]);
    expect(pool.account.limits?.windows.map((window) => window.usedPercent)).toEqual([28, 38]);
    expect(pool.accounts.map(({ windows }) => windows.length)).toEqual([0, 0, 0, 0, 2, 2, 2, 2, 2]);
    expect(pool.accounts.slice(0, 3).map(({ blocked }) => blocked)).toEqual([
      "Credits exhausted",
      "Spending limit reached",
      "Rate limit reached",
    ]);
    expect(pool.accounts[3]?.exhausted).toBe(true);
  });

  it("excludes expired and signed-out Codex logins from pool percentages and tags them clearly", () => {
    const healthy = provider({
      instanceId: ProviderInstanceId.make("codex-ok"),
      auth: { status: "authenticated", email: "ok@example.invalid" },
      continuation: { groupKey: "shared-codex" },
    });
    const expired = provider({
      instanceId: ProviderInstanceId.make("codex-expired"),
      status: "error",
      auth: {
        status: "unauthenticated",
        email: "expired@example.invalid",
        label: "ChatGPT Plus Subscription",
      },
      message:
        "Codex sign-in has expired or been revoked. Sign in again to continue using this account.",
      continuation: { groupKey: "shared-codex" },
      // Even if stale windows were still present, an unauthenticated account must never count.
      usageLimits: {
        checkedAt: new Date(now).toISOString(),
        windows: healthy.usageLimits!.windows.map((window) => ({ ...window, usedPercent: 0 })),
      },
    });
    const neverSignedIn = provider({
      instanceId: ProviderInstanceId.make("codex-unsigned"),
      status: "error",
      auth: { status: "unauthenticated" },
      message: "Codex CLI is not authenticated. Run `codex login` and try again.",
      continuation: { groupKey: "shared-codex" },
      usageLimits: undefined,
    });

    const mixed = codexQuotaPool(
      present([healthy, expired, neverSignedIn]),
      EnvironmentId.make("env"),
      healthy.instanceId,
      now,
    )!;
    expect(mixed.account.limits?.windows.map((window) => window.usedPercent)).toEqual([28, 38]);
    expect(
      mixed.accounts.map(({ authIssue, windows }) => ({ authIssue, count: windows.length })),
    ).toEqual([
      { authIssue: undefined, count: 2 },
      { authIssue: "Sign-in expired", count: 0 },
      { authIssue: "Not signed in", count: 0 },
    ]);
    expect(codexPoolAuthSummary(mixed)).toBeUndefined();

    const allExpired = codexQuotaPool(
      present([expired, neverSignedIn]),
      EnvironmentId.make("env"),
      expired.instanceId,
      now,
    )!;
    expect(allExpired.account.limits).toBeUndefined();
    expect(codexPoolAuthSummary(allExpired)).toBe("Sign-in expired");

    const allUnsigned = codexQuotaPool(
      present([neverSignedIn]),
      EnvironmentId.make("env"),
      neverSignedIn.instanceId,
      now,
    )!;
    expect(codexPoolAuthSummary(allUnsigned)).toBe("Not signed in");
  });

  it("excludes custom-endpoint and apiKey Codex instances from codexQuotaPool while listing custom API balance providers", () => {
    const official = provider({
      instanceId: ProviderInstanceId.make("codex-official"),
      displayName: "Codex Official",
      auth: { status: "authenticated", email: "official@example.invalid" },
      usageLimits: {
        checkedAt: new Date(now).toISOString(),
        windows: [
          {
            id: "primary",
            kind: "session",
            label: "5h",
            usedPercent: 20,
            resetsAt: new Date(now + 3_600_000).toISOString(),
          },
          {
            id: "secondary",
            kind: "weekly",
            label: "Week",
            usedPercent: 40,
            resetsAt: new Date(now + 86_400_000).toISOString(),
          },
        ],
      },
    });
    const customCodex = provider({
      instanceId: ProviderInstanceId.make("codex-bb"),
      displayName: "ChatGPT - BB",
      auth: {
        status: "authenticated",
        type: "customEndpoint",
        endpoint: "https://bb.example.test/v1",
      },
      usageLimits: {
        checkedAt: new Date(now).toISOString(),
        windows: [
          {
            id: "primary",
            kind: "session",
            label: "5h",
            usedPercent: 90,
            resetsAt: new Date(now + 3_600_000).toISOString(),
          },
        ],
      },
    });
    const apiKeyCodex = provider({
      instanceId: ProviderInstanceId.make("codex-apikey"),
      displayName: "Codex API Key",
      auth: { status: "authenticated", type: "apiKey" },
      usageLimits: undefined,
    });
    const customClaude = provider({
      instanceId: ProviderInstanceId.make("bb-claude"),
      driver: ProviderDriverKind.make("claudeAgent"),
      displayName: "BB Claude",
      auth: {
        status: "authenticated",
        type: "customEndpoint",
        endpoint: "https://bb.example.test",
      },
      usageLimits: undefined,
    });
    const disabledCustom = provider({
      instanceId: ProviderInstanceId.make("bb-disabled"),
      driver: ProviderDriverKind.make("customApi"),
      displayName: "Disabled Relay",
      enabled: false,
      auth: { status: "authenticated" },
      usageLimits: undefined,
    });

    const envId = EnvironmentId.make("env");
    expect(
      codexQuotaPool(present([customCodex, apiKeyCodex]), envId, customCodex.instanceId, now),
    ).toBeNull();

    const mixedPresentations = present([
      official,
      customCodex,
      apiKeyCodex,
      customClaude,
      disabledCustom,
    ]);
    const pool = codexQuotaPool(mixedPresentations, envId, official.instanceId, now)!;
    expect(pool.accounts.map(({ provider: p }) => p.instanceId)).toEqual([official.instanceId]);
    expect(pool.account.instances).toEqual([
      { environmentId: envId, instanceId: official.instanceId },
    ]);
    expect(pool.account.limits?.windows.map((window) => window.usedPercent)).toEqual([20, 40]);

    const rawAccounts = quotaAccounts(mixedPresentations);
    const officialAccount = rawAccounts.find((account) =>
      account.instances.some((item) => item.instanceId === official.instanceId),
    )!;
    const customCodexAccount = rawAccounts.find((account) =>
      account.instances.some((item) => item.instanceId === customCodex.instanceId),
    )!;
    const mergedPins = mergeCodexQuotaPins(
      {
        ...DEFAULT_QUOTA_PREFERENCES,
        pinsEdited: true,
        pins: [officialAccount.id, customCodexAccount.id],
      },
      rawAccounts,
      pool,
    );
    expect(mergedPins.pins).toEqual([CODEX_QUOTA_POOL_ID, customCodexAccount.id]);

    const cards = buildSidebarQuotaCards({ accounts: rawAccounts, codexPool: pool, now });
    const codexPoolCard = cards.find((card) => card.isCodexPool);
    expect(codexPoolCard?.totalCount).toBe(1);
    expect(codexPoolCard?.usableCount).toBe(1);

    expect(collectCustomApiBalanceProviders(mixedPresentations, envId)).toEqual([
      {
        environmentId: envId,
        instanceId: customCodex.instanceId,
        driver: customCodex.driver,
        displayName: "ChatGPT - BB",
        baseUrl: "https://bb.example.test/v1",
      },
      {
        environmentId: envId,
        instanceId: customClaude.instanceId,
        driver: customClaude.driver,
        displayName: "BB Claude",
        baseUrl: "https://bb.example.test",
      },
    ]);
  });

  it.each([true, false])(
    "keeps a blocked account visible without advertising quota (windows: %s)",
    (hasWindows) => {
      const original = provider();
      const limits = original.usageLimits!;
      const [account] = quotaAccounts(
        present([
          provider({
            usageLimits: {
              ...limits,
              windows: hasWindows
                ? limits.windows.map((window) => ({ ...window, usedPercent: 100 }))
                : [],
              access: { status: "creditsDepleted", checkedAt: limits.checkedAt },
            },
          }),
        ]),
      );
      expect(quotaBlockReason(account?.limits)).toBe("Credits exhausted");
      expect(quotaWindow(account!, DEFAULT_QUOTA_PREFERENCES)).toBeNull();
      expect(quotaPins(DEFAULT_QUOTA_PREFERENCES, [account!])).toEqual([account!.id]);
    },
  );
  it("does not offer a quota percentage when the account has a zero spending cap", () => {
    const original = provider();
    const [account] = quotaAccounts(
      present([{ ...original, usageLimits: { ...original.usageLimits!, zeroSpendCap: true } }]),
    );
    expect(quotaWindow(account!, DEFAULT_QUOTA_PREFERENCES)).toBeNull();
    expect(quotaBlockReason(account?.limits)).toBe("Spending limit reached");
  });
  it("restores four migrated pins, in order, together with their chosen windows", () => {
    const providers = ["one", "two", "three", "four"].map((id) =>
      provider({
        instanceId: ProviderInstanceId.make(id),
        auth: { status: "authenticated", email: `${id}@example.invalid` },
      }),
    );
    const previous = quotaAccounts(present(providers, "connected", "old"));
    const next = createQuotaAccountsSelector({ previous: "old", current: "new" })(
      present(providers, "connected", "new"),
    );
    const original = {
      ...DEFAULT_QUOTA_PREFERENCES,
      pinsEdited: true,
      sortByRemaining: false,
      pins: previous.map((account) => account.id).reverse(),
      windows: { [previous[1]!.id]: "session:primary" },
    };
    expect(migrateQuotaPreferences(original, previous)).toBe(original);
    const recovered = migrateQuotaPreferences(original, next);
    expect(recovered).toEqual({
      ...original,
      pins: next.map((account) => account.id).reverse(),
      windows: { [next[1]!.id]: "session:primary" },
    });
    expect(migrateQuotaPreferences(recovered, next)).toBe(recovered);
    expect(
      migrateQuotaPreferences(
        original,
        quotaAccounts(present(providers, "connected", "other"), {
          previous: "old",
          current: "new",
        }),
      ),
    ).toBe(original);
  });

  it("keeps the pinned machine across subscription pooling, reconnection order and remote disconnect", () => {
    const native = present([provider()], "connected", "local");
    const remote = present([provider()], "connected", "remote");
    const legacyId = quotaAccounts(present([provider()], "connected", "legacy"))[0]!.id;
    const localId = quotaAccounts(native)[0]!.id;
    const remoteId = quotaAccounts(remote)[0]!.id;
    const migration = { previous: "legacy", current: "local" };
    const saved = {
      ...DEFAULT_QUOTA_PREFERENCES,
      pinsEdited: true,
      pins: [legacyId],
      windows: { [legacyId]: "session:primary" },
    };
    const remotePin = { ...saved, pins: [remoteId], windows: { [remoteId]: "session:primary" } };
    const remoteFirst = quotaAccounts(new Map([...remote, ...native]), migration);
    const restored = migrateQuotaPreferences(saved, remoteFirst);
    expect(restored.pins).toEqual([localId]);
    for (const rows of [
      remoteFirst,
      quotaAccounts(new Map([...native, ...remote]), migration),
      quotaAccounts(native, migration),
    ]) {
      const display = rows.map((row) => pinnedQuotaIdentity(row, restored));
      expect(quotaPins(restored, display)).toEqual([localId]);
      expect(quotaWindow(display[0]!, restored)?.id).toBe("primary");
      expect(migrateQuotaPreferences(restored, rows)).toBe(restored);
    }
    for (const rows of [
      remoteFirst,
      quotaAccounts(new Map([...native, ...remote]), migration),
      quotaAccounts(remote, migration),
    ]) {
      const display = rows.map((row) => pinnedQuotaIdentity(row, remotePin));
      expect(display[0]!.id).toBe(remoteId);
      expect(migrateQuotaPreferences(remotePin, rows)).toBe(remotePin);
    }
    const unrelated = present(
      [provider({ auth: { status: "authenticated", email: "different@example.invalid" } })],
      "connected",
      "remote",
    );
    expect(migrateQuotaPreferences(saved, quotaAccounts(unrelated, migration))).toBe(saved);
  });

  it("keeps unknown and live pins, with already edited window selections taking priority", () => {
    const [account] = quotaAccounts(present([provider()]), { previous: "old", current: "env" });
    const previousId = account!.migratedIds![0]!.previous;
    const id = account!.id;
    const saved = {
      ...DEFAULT_QUOTA_PREFERENCES,
      pinsEdited: true,
      pins: ["offline", previousId, id],
      windows: { [id]: "weekly:secondary", [previousId]: "session:primary", offline: "other" },
    };
    expect(migrateQuotaPreferences(saved, [account!])).toEqual({
      ...saved,
      pins: ["offline", id],
      windows: { [id]: "weekly:secondary", offline: "other" },
    });
    expect(migrateQuotaPreferences(saved, [account!, { ...account!, id: previousId }])).toBe(saved);
  });

  it("ignores provider probes/catalogs but refreshes quota, account and connection changes", () => {
    const select = createQuotaAccountsSelector();
    const original = provider();
    const first = select(present([original]));
    expect(select(present([{ ...original, checkedAt: "2026-10-24T13:00:00Z", models: [] }]))).toBe(
      first,
    );
    const limits = { ...original.usageLimits!, windows: [] };
    const changed = select(present([{ ...original, usageLimits: limits }]));
    expect(changed).not.toBe(first);
    expect(changed[0]!.limits).toBe(limits);
    const renamed = select(present([{ ...original, displayName: "Other" }]));
    expect(renamed[0]!.alias).toContain("Other");
    const disconnected = select(present([original], "disconnected"));
    expect(disconnected[0]!.connected).toBe(false);
    const unavailable = select(present([{ ...original, availability: "unavailable" }]));
    expect(unavailable).not.toBe(first);
    expect(select(present([]))).toEqual([]);
    expect(select(new Map())).toEqual([]);
  });
  it("does not hide an unreadable workspace behind another workspace on the same email", () => {
    const accounts = quotaAccounts(
      present([
        provider({
          instanceId: ProviderInstanceId.make("one"),
          auth: { status: "authenticated", email: "same@example.invalid", workspaceId: "one" },
        }),
        provider({
          instanceId: ProviderInstanceId.make("two"),
          auth: { status: "authenticated", email: "same@example.invalid", workspaceId: "two" },
          usageLimits: undefined,
        }),
      ]),
    );
    expect(accounts).toHaveLength(2);
    expect(accounts.filter((a) => !a.limits)).toHaveLength(1);
  });
  it("merges the same subscription across environments without exposing account identifiers", () => {
    const accounts = quotaAccounts(
      new Map([
        ...present([provider()], "connected", "a"),
        ...present([provider()], "connected", "b"),
      ]),
    );
    expect(accounts).toHaveLength(1);
    expect(JSON.stringify(accounts)).not.toContain("private@example.invalid");
    expect(quotaPins(DEFAULT_QUOTA_PREFERENCES, accounts)).toEqual([accounts[0]!.id]);
  });
  it("keeps separate accounts and workspaces", () => {
    const accounts = quotaAccounts(
      present([
        provider({
          instanceId: ProviderInstanceId.make("one"),
          auth: { status: "authenticated", email: "same@example.invalid", workspaceId: "one" },
        }),
        provider({
          instanceId: ProviderInstanceId.make("two"),
          auth: { status: "authenticated", email: "same@example.invalid", workspaceId: "two" },
        }),
      ]),
    );
    expect(accounts).toHaveLength(2);
    expect(new Set(accounts.map((a) => a.id)).size).toBe(2);
  });
  it("preserves selected windows and never silently substitutes a missing window", () => {
    const a = quotaAccounts(present([provider()]))[0]!;
    expect(quotaWindow(a, DEFAULT_QUOTA_PREFERENCES)?.kind).toBe("weekly");
    expect(
      quotaWindow(a, { ...DEFAULT_QUOTA_PREFERENCES, windows: { [a.id]: "session:primary" } })
        ?.usedPercent,
    ).toBe(28);
    expect(
      quotaWindow(a, { ...DEFAULT_QUOTA_PREFERENCES, windows: { [a.id]: "weekly:removed" } }),
    ).toBeNull();
  });
  it("prefers Antigravity Gemini windows over exhausted shared third-party buckets", () => {
    const agy = provider({
      instanceId: ProviderInstanceId.make("antigravity"),
      driver: ProviderDriverKind.make("antigravity"),
      usageLimits: {
        checkedAt: new Date(now).toISOString(),
        windows: [
          {
            id: "3p-5h",
            kind: "session",
            label: "Claude & GPT (shared) · 5-hour",
            usedPercent: 0,
            windowDurationMins: 300,
          },
          {
            id: "gemini-5h",
            kind: "session",
            label: "Gemini · 5-hour",
            usedPercent: 1,
            windowDurationMins: 300,
            resetsAt: new Date(now + 3600000).toISOString(),
          },
          {
            id: "3p-weekly",
            kind: "weekly",
            label: "Claude & GPT (shared) · Weekly",
            usedPercent: 100,
            windowDurationMins: 10080,
            resetsAt: new Date(now + 86400000).toISOString(),
          },
          {
            id: "gemini-weekly",
            kind: "weekly",
            label: "Gemini · Weekly",
            usedPercent: 19,
            windowDurationMins: 10080,
            resetsAt: new Date(now + 2 * 86400000).toISOString(),
          },
        ],
      },
    });
    const [account] = quotaAccounts(present([agy]));
    const picked = quotaWindow(account!, DEFAULT_QUOTA_PREFERENCES);
    expect(picked?.id).toBe("gemini-weekly");
    expect(quotaState(account!, picked, now)).toEqual({ remaining: 81, state: "current" });
    expect(
      orderAccountQuotaWindows(account!.driver, account!.limits!.windows).map((w) => w.id),
    ).toEqual(["gemini-5h", "gemini-weekly", "3p-5h", "3p-weekly"]);
    // An explicit user window override is still respected.
    expect(
      quotaWindow(account!, {
        ...DEFAULT_QUOTA_PREFERENCES,
        windows: { [account!.id]: "weekly:3p-weekly" },
      })?.id,
    ).toBe("3p-weekly");
  });
  it("keeps cached windows after probe failure, but clears unsupported quotas", () => {
    const base = provider();
    const a = quotaAccounts(
      present([
        { ...base, usageLimits: { ...base.usageLimits!, unavailable: { reason: "probeFailed" } } },
      ]),
    )[0]!;
    expect(a.failed).toBe(true);
    expect(quotaState(a, quotaWindow(a, DEFAULT_QUOTA_PREFERENCES), now)).toEqual({
      remaining: 62,
      state: "stale",
    });
    const unsupported = quotaAccounts(
      present([
        { ...base, usageLimits: { ...base.usageLimits!, unavailable: { reason: "unsupported" } } },
      ]),
    )[0]!;
    expect(
      quotaState(unsupported, quotaWindow(unsupported, DEFAULT_QUOTA_PREFERENCES), now),
    ).toEqual({ remaining: null, state: "unknown" });
  });
  it("labels offline and old snapshots without inventing a balance", () => {
    const a = quotaAccounts(present([provider()], "disconnected"))[0]!;
    expect(quotaState(a, quotaWindow(a, DEFAULT_QUOTA_PREFERENCES), now).state).toBe("stale");
    const live = { ...a, connected: true };
    // The top bar refreshes every 10 minutes while visible, so readings stay current for 30.
    expect(quotaState(live, quotaWindow(live, DEFAULT_QUOTA_PREFERENCES), now + 660000).state).toBe(
      "current",
    );
    expect(
      quotaState(live, quotaWindow(live, DEFAULT_QUOTA_PREFERENCES), now + 31 * 60_000).state,
    ).toBe("stale");
  });
  it("keeps expired values marked refresh-due instead of resetting to 100", () => {
    const a = quotaAccounts(present([provider()]))[0]!;
    const w = {
      ...quotaWindow(a, DEFAULT_QUOTA_PREFERENCES)!,
      resetsAt: new Date(now - 1).toISOString(),
    };
    expect(quotaState(a, w, now)).toEqual({ remaining: 62, state: "reset" });
  });
  it("keeps explicit empty pins and does not replace a temporarily missing pinned account", () => {
    const a = quotaAccounts(present([provider()]));
    expect(quotaPins({ ...DEFAULT_QUOTA_PREFERENCES, pinsEdited: true, pins: [] }, a)).toEqual([]);
    expect(
      quotaPins(
        {
          ...DEFAULT_QUOTA_PREFERENCES,
          pinsEdited: true,
          pins: ["gone", "gone", "a", "b", "c", "d"],
        },
        a,
      ),
    ).toEqual(["gone", "a", "b", "c"]);
  });
  it("shows only the saved Claude and Antigravity pins when no thread is open", () => {
    const claude = provider({
      instanceId: ProviderInstanceId.make("claude"),
      driver: ProviderDriverKind.make("claudeAgent"),
    });
    const antigravity = provider({
      instanceId: ProviderInstanceId.make("antigravity"),
      driver: ProviderDriverKind.make("antigravity"),
    });
    const presentations = present([provider(), claude, antigravity]);
    const codex = codexQuotaPool(presentations, null, undefined, now)!.account;
    const nonCodex = quotaAccounts(presentations).filter(({ driver }) => driver !== "codex");
    const accounts = [codex, ...nonCodex];
    const pins = nonCodex.map(({ id }) => id);
    const preferences = { ...DEFAULT_QUOTA_PREFERENCES, pinsEdited: true, pins };

    expect(quotaShownIds(preferences, accounts, null)).toEqual({ ids: pins, followedId: null });
    expect(quotaShownIds(preferences, [codex], null)).toEqual({ ids: [], followedId: null });
  });
  it("includes unreadable enabled channels and excludes disabled ones", () => {
    const accounts = quotaAccounts(
      present([
        provider({ usageLimits: undefined }),
        provider({ instanceId: ProviderInstanceId.make("disabled"), enabled: false }),
      ]),
    );
    expect(accounts).toHaveLength(1);
    expect(quotaState(accounts[0]!, null, now)).toEqual({ remaining: null, state: "unknown" });
  });
  it("recomputes legacy automatic pins when another provider appears", () => {
    const accounts = quotaAccounts(present([provider()]));
    const base = accounts[0]!;
    const antigravity = {
      ...base,
      id: "new-google",
      driver: ProviderDriverKind.make("antigravity"),
    };
    const legacy = { ...DEFAULT_QUOTA_PREFERENCES, pins: [base.id], showNames: false };
    expect(quotaPins(legacy, [...accounts, antigravity])).toContain("new-google");
    expect(quotaPins({ ...legacy, pinsEdited: true }, [...accounts, antigravity])).toEqual([
      base.id,
    ]);
  });
  describe("two logins of one driver", () => {
    const claude = (instance: string, email: string, displayName?: string) =>
      provider({
        instanceId: ProviderInstanceId.make(instance),
        driver: ProviderDriverKind.make("claudeAgent"),
        auth: { status: "authenticated", email },
        ...(displayName ? { displayName } : {}),
      });
    const two = present([
      claude("claude-pro2", "a@example.invalid", "Claude 小号 Pro"),
      claude("claude-pro3", "b@example.invalid", "Claude 小号 3"),
    ]);

    it("titles each login by its instance name, and a lone login by its driver", () => {
      const accounts = quotaAccounts(two);
      expect(accounts.map((a) => a.title)).toEqual(["Claude 小号 Pro", "Claude 小号 3"]);
      expect(accounts.map((a) => a.label)).toEqual(["Claude", "Claude"]);
      expect(
        quotaAccounts(present([claude("claude-pro2", "a@example.invalid", "Mine")]))[0]!.title,
      ).toBe("Claude");
      const unnamed = quotaAccounts(
        present([claude("one", "a@example.invalid"), claude("two", "b@example.invalid", "Claude")]),
      );
      expect(unnamed.map((a) => a.title)).toEqual(["Claude 1", "Claude 2"]);
    });

    it("follows the open thread's login, only while it has quota and the setting is on", () => {
      const accounts = quotaAccounts(two);
      const [pro2, pro3] = accounts as [(typeof accounts)[0], (typeof accounts)[0]];
      const pinned = { ...DEFAULT_QUOTA_PREFERENCES, pinsEdited: true, pins: [pro2.id] };
      const on = (instanceId: string) => ({ environmentId: "env", instanceId });
      expect(quotaShownIds(pinned, accounts, on("claude-pro3"))).toEqual({
        ids: [pro3.id, pro2.id],
        followedId: pro3.id,
      });
      expect(quotaShownIds(pinned, accounts, on("claude-pro2"))).toEqual({
        ids: [pro2.id],
        followedId: pro2.id,
      });
      for (const current of [
        null,
        on("unknown"),
        { environmentId: "other", instanceId: "claude-pro3" },
      ])
        expect(quotaShownIds(pinned, accounts, current)).toEqual({
          ids: [pro2.id],
          followedId: null,
        });
      expect(
        quotaShownIds({ ...pinned, followSession: false }, accounts, on("claude-pro3")).followedId,
      ).toBeNull();
      const noQuota = quotaAccounts(
        present([
          claude("claude-pro2", "a@example.invalid"),
          { ...claude("claude-pro3", "b@example.invalid"), usageLimits: undefined },
        ]),
      );
      expect(quotaShownIds(pinned, noQuota, on("claude-pro3")).followedId).toBeNull();
      const restricted = {
        ...pro3,
        limits: {
          ...pro3.limits!,
          access: { status: "restricted" as const, checkedAt: pro3.limits!.checkedAt },
        },
      };
      expect(quotaShownIds(pinned, [pro2, restricted], on("claude-pro3"))).toEqual({
        ids: [pro2.id],
        followedId: null,
      });
    });

    it("gives each Claude login its own limits card instead of one averaged pool", () => {
      const accounts = collectLimitAccounts(two);
      const pooled = collectLimitPools(accounts, now);
      expect(pooled).toHaveLength(1);
      expect(pooled[0]!.accounts).toHaveLength(2);
      const separate = collectLimitPools(accounts, now, {
        separateDrivers: [ProviderDriverKind.make("claudeAgent")],
      });
      expect(
        separate.flatMap((pool) => pool.accounts.map((a) => a.displayName)).toSorted(),
      ).toEqual(["Claude 小号 3", "Claude 小号 Pro"]);
      expect(separate.every((pool) => pool.accounts.length === 1)).toBe(true);
      expect(new Set(separate.map(limitPoolId)).size).toBe(2);
      const lone = collectLimitPools(
        collectLimitAccounts(present([claude("a", "a@example.invalid")])),
        now,
        {
          separateDrivers: [ProviderDriverKind.make("claudeAgent")],
        },
      );
      expect(lone.map(limitPoolId)).toEqual(["claudeAgent"]);
    });
  });
});

describe("quota topbar order", () => {
  it("puts the usable followed account first and blocked accounts last", () => {
    const base = quotaAccounts(present([provider()]))[0]!;
    const withUsed = (id: string, used: number | null) => ({
      ...base,
      id,
      limits: {
        ...base.limits!,
        windows:
          used === null ? [] : base.limits!.windows.map((w) => ({ ...w, usedPercent: used })),
      },
    });
    const depleted = withUsed("depleted", 100);
    const accounts = [
      {
        ...depleted,
        limits: {
          ...depleted.limits,
          access: { status: "creditsDepleted" as const, checkedAt: depleted.limits.checkedAt },
        },
      },
      withUsed("a", 90),
      withUsed("b", 20),
      withUsed("c", null),
      withUsed("d", 50),
    ];
    const order = (followed: string | null, sortByRemaining = true) =>
      sortQuotaAccounts(
        accounts,
        { ...DEFAULT_QUOTA_PREFERENCES, sortByRemaining },
        now,
        followed,
      ).map(({ id }) => id);
    expect(order(null)).toEqual(["b", "d", "a", "c", "depleted"]);
    expect(order("a")).toEqual(["a", "b", "d", "c", "depleted"]);
    expect(order("depleted")).toEqual(["b", "d", "a", "c", "depleted"]);
    expect(order("depleted", false)).toEqual(["a", "b", "c", "d", "depleted"]);
    expect(order(null, false)).toEqual(accounts.map(({ id }) => id));
    expect(quotaPins(DEFAULT_QUOTA_PREFERENCES, accounts)).toEqual(["a"]);
  });

  it("picks the open thread's active provider for the single topbar line, or falls back to the tightest / preferred provider", () => {
    const codex = provider({
      instanceId: ProviderInstanceId.make("codex-main"),
      driver: ProviderDriverKind.make("codex"),
      displayName: "Codex",
      usageLimits: {
        checkedAt: new Date(now).toISOString(),
        windows: [
          {
            id: "weekly",
            kind: "weekly",
            label: "Weekly",
            usedPercent: 93,
            resetsAt: new Date(now + 86_400_000).toISOString(),
          },
        ],
      },
    });
    const claude = provider({
      instanceId: ProviderInstanceId.make("claude-main"),
      driver: ProviderDriverKind.make("claudeAgent"),
      displayName: "Claude",
      usageLimits: {
        checkedAt: new Date(now).toISOString(),
        windows: [
          {
            id: "weekly",
            kind: "weekly",
            label: "Weekly",
            usedPercent: 62,
            resetsAt: new Date(now + 86_400_000).toISOString(),
          },
        ],
      },
    });
    const agy = provider({
      instanceId: ProviderInstanceId.make("antigravity"),
      driver: ProviderDriverKind.make("antigravity"),
      displayName: "Antigravity",
      usageLimits: {
        checkedAt: new Date(now).toISOString(),
        windows: [
          {
            id: "gemini-weekly",
            kind: "weekly",
            label: "Gemini · Weekly",
            usedPercent: 44,
            resetsAt: new Date(now + 86_400_000).toISOString(),
          },
        ],
      },
    });
    const accounts = quotaAccounts(present([codex, claude, agy]));
    const codexAccount = accounts.find((a) => a.driver === "codex")!;
    const claudeAccount = accounts.find((a) => a.driver === "claudeAgent")!;
    const agyAccount = accounts.find((a) => a.driver === "antigravity")!;

    // When a thread uses Antigravity, the slim topbar shows Gemini even though Codex is tighter.
    const followed = selectQuotaTopbarPrimaryAccount({
      accounts,
      preferences: DEFAULT_QUOTA_PREFERENCES,
      current: { environmentId: "env", instanceId: "antigravity" },
      now,
    });
    expect(followed?.account.id).toBe(agyAccount.id);
    expect(followed?.followed).toBe(true);
    expect(followed?.remaining).toBe(56);
    expect(shortQuotaAccountLabel(followed!.account)).toBe("Gemini");

    // When no thread provider is active, automatic mode picks the tightest usable provider (Codex 7%).
    const tightest = selectQuotaTopbarPrimaryAccount({
      accounts,
      preferences: DEFAULT_QUOTA_PREFERENCES,
      current: null,
      now,
    });
    expect(tightest?.account.id).toBe(codexAccount.id);
    expect(tightest?.followed).toBe(false);
    expect(tightest?.remaining).toBe(7);

    // Manual pin order wins over remaining-quota sorting when no thread is followed.
    const manualPreferred = selectQuotaTopbarPrimaryAccount({
      accounts,
      preferences: {
        ...DEFAULT_QUOTA_PREFERENCES,
        pinsEdited: true,
        pins: [claudeAccount.id, codexAccount.id],
        sortByRemaining: false,
      },
      current: null,
      now,
    });
    expect(manualPreferred?.account.id).toBe(claudeAccount.id);
    expect(manualPreferred?.remaining).toBe(38);

    // Explicit empty pins with no followed thread leaves the topbar in its clean empty entry state.
    expect(
      selectQuotaTopbarPrimaryAccount({
        accounts,
        preferences: { ...DEFAULT_QUOTA_PREFERENCES, pinsEdited: true, pins: [] },
        current: null,
        now,
      }),
    ).toBeNull();
  });

  it("selects up to 3 topbar ring capsule items in Claude -> Codex -> Gemini order with tone thresholds", () => {
    const codex = provider({
      instanceId: ProviderInstanceId.make("codex-main"),
      driver: ProviderDriverKind.make("codex"),
      displayName: "Codex",
      usageLimits: {
        checkedAt: new Date(now).toISOString(),
        windows: [
          {
            id: "weekly",
            kind: "weekly",
            label: "Weekly",
            usedPercent: 8,
            resetsAt: new Date(now + 86_400_000).toISOString(),
          },
        ],
      },
    });
    const claude = provider({
      instanceId: ProviderInstanceId.make("claude-main"),
      driver: ProviderDriverKind.make("claudeAgent"),
      displayName: "Claude",
      usageLimits: {
        checkedAt: new Date(now).toISOString(),
        windows: [
          {
            id: "weekly",
            kind: "weekly",
            label: "Weekly",
            usedPercent: 22,
            resetsAt: new Date(now + 86_400_000).toISOString(),
          },
        ],
      },
    });
    const agy = provider({
      instanceId: ProviderInstanceId.make("antigravity"),
      driver: ProviderDriverKind.make("antigravity"),
      displayName: "Antigravity",
      usageLimits: {
        checkedAt: new Date(now).toISOString(),
        windows: [
          {
            id: "gemini-weekly",
            kind: "weekly",
            label: "Gemini · Weekly",
            usedPercent: 74,
            resetsAt: new Date(now + 86_400_000).toISOString(),
          },
        ],
      },
    });
    const cursor = provider({
      instanceId: ProviderInstanceId.make("cursor-main"),
      driver: ProviderDriverKind.make("cursor"),
      displayName: "Cursor",
      usageLimits: {
        checkedAt: new Date(now).toISOString(),
        windows: [
          {
            id: "monthly",
            kind: "monthly",
            label: "Monthly",
            usedPercent: 88,
            resetsAt: new Date(now + 86_400_000).toISOString(),
          },
        ],
      },
    });
    const accounts = quotaAccounts(present([codex, claude, agy, cursor]));
    const items = selectQuotaTopbarCapsuleAccounts({
      accounts,
      preferences: DEFAULT_QUOTA_PREFERENCES,
      current: { environmentId: "env", instanceId: "antigravity" },
      now,
    });
    expect(
      items.map((item) => ({
        driver: item.account.driver,
        name: item.displayName,
        remaining: item.remaining,
        tone: item.tone,
        followed: item.followed,
      })),
    ).toEqual([
      { driver: "claudeAgent", name: "Claude", remaining: 78, tone: "healthy", followed: false },
      { driver: "codex", name: "Codex", remaining: 92, tone: "healthy", followed: false },
      { driver: "antigravity", name: "Gemini", remaining: 26, tone: "warning", followed: true },
    ]);

    // Following a 4th provider (Cursor at 12% critical) brings it into the 3-ring capsule.
    const withCursor = selectQuotaTopbarCapsuleAccounts({
      accounts,
      preferences: DEFAULT_QUOTA_PREFERENCES,
      current: { environmentId: "env", instanceId: "cursor-main" },
      now,
    });
    expect(withCursor[0]).toMatchObject({
      displayName: "Cursor",
      remaining: 12,
      tone: "critical",
      followed: true,
    });
    expect(withCursor).toHaveLength(3);

    // Explicit empty pins with no followed thread returns empty capsule list.
    expect(
      selectQuotaTopbarCapsuleAccounts({
        accounts,
        preferences: { ...DEFAULT_QUOTA_PREFERENCES, pinsEdited: true, pins: [] },
        current: null,
        now,
      }),
    ).toEqual([]);
  });
});

describe("sidebar quota popover model", () => {
  it("deduplicates Codex into one pool card, prioritizes Gemini on Antigravity, and computes alert tone", () => {
    const codexA = provider({
      instanceId: ProviderInstanceId.make("codex-a"),
      auth: { status: "authenticated", email: "a@example.invalid" },
    });
    const codexB = provider({
      instanceId: ProviderInstanceId.make("codex-b"),
      auth: { status: "authenticated", email: "b@example.invalid" },
    });
    const claude = provider({
      instanceId: ProviderInstanceId.make("claude-main"),
      driver: ProviderDriverKind.make("claudeAgent"),
      displayName: "Claude",
      auth: { status: "authenticated", email: "c@example.invalid" },
    });
    const agy = provider({
      instanceId: ProviderInstanceId.make("antigravity"),
      driver: ProviderDriverKind.make("antigravity"),
      displayName: "Antigravity",
      auth: { status: "authenticated", email: "g@example.invalid" },
      usageLimits: {
        checkedAt: new Date(now).toISOString(),
        windows: [
          {
            id: "3p-weekly",
            kind: "weekly",
            label: "Claude & GPT (shared) · Weekly",
            usedPercent: 100,
            resetsAt: new Date(now + 86_400_000).toISOString(),
          },
          {
            id: "gemini-5h",
            kind: "session",
            label: "Gemini · 5-hour",
            usedPercent: 10,
            resetsAt: new Date(now + 3_600_000).toISOString(),
          },
          {
            id: "gemini-weekly",
            kind: "weekly",
            label: "Gemini · Weekly",
            usedPercent: 25,
            resetsAt: new Date(now + 2 * 86_400_000).toISOString(),
          },
        ],
      },
    });

    const presentations = present([agy, claude, codexA, codexB]);
    const pool = codexQuotaPool(presentations, EnvironmentId.make("env"), codexA.instanceId, now);
    const rawAccounts = quotaAccounts(presentations);
    const cards = buildSidebarQuotaCards({ accounts: rawAccounts, codexPool: pool, now });

    expect(cards.map((card) => card.driver)).toEqual(["codex", "claudeAgent", "antigravity"]);
    expect(cards[0]?.isCodexPool).toBe(true);
    expect(cards[0]?.totalCount).toBe(2);
    expect(cards[0]?.usableCount).toBe(2);
    expect(cards[2]?.title).toBe("Antigravity (Gemini)");
    expect(cards[2]?.windows.map((window) => window.id)).toEqual(["gemini-5h", "gemini-weekly"]);
    expect(cards[2]?.minRemaining).toBe(75);
    expect(sidebarQuotaIndicatorTone(cards)).toBeNull();

    const lowClaude = {
      ...claude,
      usageLimits: {
        ...claude.usageLimits!,
        windows: claude.usageLimits!.windows.map((window) => ({ ...window, usedPercent: 78 })),
      },
    };
    const warnCards = buildSidebarQuotaCards({
      accounts: quotaAccounts(present([lowClaude])),
      codexPool: null,
      now,
    });
    expect(sidebarQuotaIndicatorTone(warnCards)).toBe("warning");

    const criticalClaude = {
      ...claude,
      usageLimits: {
        ...claude.usageLimits!,
        windows: claude.usageLimits!.windows.map((window) => ({ ...window, usedPercent: 95 })),
      },
    };
    const criticalCards = buildSidebarQuotaCards({
      accounts: quotaAccounts(present([criticalClaude])),
      codexPool: null,
      now,
    });
    expect(sidebarQuotaIndicatorTone(criticalCards)).toBe("critical");
  });

  it("shows Magpie in Codex position, retaining both readings with their own age and machine", () => {
    const checkedAt = new Date(now).toISOString();
    const label = "Magpie 智能换号 · 1/3 个账号有额度 · 1 个未更新";
    const source = {
      id: UsageLimitSourceId.make("codex"),
      kind: "http" as const,
      checkedAt,
      label: "Local gateway",
      accounts: [],
      quotaAccounts: [
        {
          id: "magpie-codex",
          label,
          providerInstanceId: ProviderInstanceId.make("codex"),
          windows: provider().usageLimits!.windows,
        },
      ],
    };
    const claude = provider({
      driver: ProviderDriverKind.make("claudeAgent"),
      instanceId: ProviderInstanceId.make("claude"),
    });
    const presentations = present([claude], "connected", "mac", undefined, [source]);
    const rows = buildSidebarQuotaSummaryRows({
      accounts: quotaAccounts(presentations),
      codexPool: null,
      presentations,
      now,
    });
    expect(rows.map((row) => row.shortLabel)).toEqual(["Codex account pool", "Claude"]);
    expect(rows[0]?.tooltip).toContain("1/3 个账号有额度 · 1 个未更新");
    const [card] = buildSidebarHttpQuotaCards(presentations, now);
    expect(card).toMatchObject({
      stale: false,
      checkedAt,
      windows: [{ usedPercent: 28 }, { usedPercent: 38 }],
    });
    for (const [phase, error, time] of [
      ["disconnected", undefined, now],
      ["connected", "offline", now],
      ["connected", undefined, now + 31 * 60_000],
    ] as const) {
      const failed = present([], phase, "mac", undefined, [{ ...source, error }]);
      const other = present([], "connected", "pc", undefined, [{ ...source, quotaAccounts: [] }]);
      const both = new Map([...failed, ...other]);
      const cards = buildSidebarHttpQuotaCards(both, time);
      expect(cards).toMatchObject([
        { id: "custom:mac:codex", stale: true, checkedAt, minRemaining: 62 },
        { id: "custom:pc:codex", minRemaining: null },
      ]);
      const staleRows = buildSidebarQuotaSummaryRows({
        accounts: [],
        codexPool: null,
        presentations: both,
        now: time,
      });
      expect(staleRows[0]).toMatchObject({ remainingPercent: 62, health: "unknown" });
      expect(staleRows[1]?.remainingPercent).toBeNull();
      expect(staleRows[1]?.tooltip).not.toContain("1/3");
    }
  });

  it("summarizes multi-provider rows with stable order, Codex pool count, Gemini short label, and custom HTTP sources", () => {
    const codexA = provider({
      instanceId: ProviderInstanceId.make("codex-a"),
      auth: { status: "authenticated", email: "a@example.invalid" },
      continuation: { groupKey: "shared-codex" },
      usageLimits: {
        checkedAt: new Date(now).toISOString(),
        windows: [
          {
            id: "primary",
            kind: "session",
            label: "5h",
            usedPercent: 0,
            resetsAt: new Date(now + 3_600_000).toISOString(),
          },
          {
            id: "secondary",
            kind: "weekly",
            label: "Week",
            usedPercent: 31,
            resetsAt: new Date(now + 86_400_000).toISOString(),
          },
        ],
      },
    });
    const codexB = provider({
      instanceId: ProviderInstanceId.make("codex-b"),
      auth: { status: "authenticated", email: "b@example.invalid" },
      continuation: { groupKey: "shared-codex" },
      usageLimits: {
        checkedAt: new Date(now).toISOString(),
        windows: [
          {
            id: "primary",
            kind: "session",
            label: "5h",
            usedPercent: 0,
            resetsAt: new Date(now + 3_600_000).toISOString(),
          },
          {
            id: "secondary",
            kind: "weekly",
            label: "Week",
            usedPercent: 31,
            resetsAt: new Date(now + 86_400_000).toISOString(),
          },
        ],
      },
    });
    const claude = provider({
      instanceId: ProviderInstanceId.make("claude-main"),
      driver: ProviderDriverKind.make("claudeAgent"),
      displayName: "Claude",
      auth: { status: "authenticated", email: "c@example.invalid" },
      usageLimits: {
        checkedAt: new Date(now).toISOString(),
        windows: [
          {
            id: "five_hour",
            kind: "session",
            label: "5h",
            usedPercent: 15,
            resetsAt: new Date(now + 3_600_000).toISOString(),
          },
          {
            id: "seven_day",
            kind: "weekly",
            label: "Weekly",
            usedPercent: 79,
            resetsAt: new Date(now + 86_400_000).toISOString(),
          },
        ],
      },
    });
    const agy = provider({
      instanceId: ProviderInstanceId.make("antigravity"),
      driver: ProviderDriverKind.make("antigravity"),
      displayName: "Antigravity",
      auth: { status: "authenticated", email: "g@example.invalid" },
      usageLimits: {
        checkedAt: new Date(now).toISOString(),
        windows: [
          {
            id: "3p-weekly",
            kind: "weekly",
            label: "Claude & GPT (shared) · Weekly",
            usedPercent: 100,
            resetsAt: new Date(now + 86_400_000).toISOString(),
          },
          {
            id: "gemini-weekly",
            kind: "weekly",
            label: "Gemini · Weekly",
            usedPercent: 0,
            resetsAt: new Date(now + 86_400_000).toISOString(),
          },
        ],
      },
    });
    const cursor = provider({
      instanceId: ProviderInstanceId.make("cursor"),
      driver: ProviderDriverKind.make("cursor"),
      displayName: "Cursor",
      auth: { status: "authenticated", email: "u@example.invalid" },
      usageLimits: {
        checkedAt: new Date(now).toISOString(),
        windows: [
          {
            id: "totalPercentUsed",
            kind: "monthly",
            label: "Monthly",
            usedPercent: 85,
            resetsAt: new Date(now + 86_400_000).toISOString(),
          },
        ],
      },
    });
    const customSources: UsageLimitSourceSnapshots = [
      {
        id: UsageLimitSourceId.make("relay-http"),
        kind: "http",
        label: "Team Relay",
        checkedAt: new Date(now).toISOString(),
        accounts: [],
        quotaAccounts: [
          {
            id: "acct-1",
            label: "Pool 1",
            windows: [
              {
                id: "daily",
                kind: "other",
                label: "Daily",
                usedPercent: 40,
                resetsAt: new Date(now + 3_600_000).toISOString(),
              },
            ],
          },
          {
            id: "acct-2",
            label: "Pool 2",
            windows: [
              {
                id: "daily",
                kind: "other",
                label: "Daily",
                usedPercent: 60,
                resetsAt: new Date(now + 3_600_000).toISOString(),
              },
            ],
          },
        ],
      },
    ];

    const presentations = present(
      [cursor, agy, claude, codexA, codexB],
      "connected",
      "env",
      undefined,
      customSources,
    );
    const pool = codexQuotaPool(presentations, EnvironmentId.make("env"), codexA.instanceId, now);
    const rows = buildSidebarQuotaSummaryRows({
      accounts: quotaAccounts(presentations),
      codexPool: pool,
      presentations,
      now,
    });

    expect(
      rows.map((row) => ({
        provider: row.provider,
        shortLabel: row.shortLabel,
        remainingPercent: row.remainingPercent,
        health: row.health,
        accountCount: row.accountCount,
        usableAccountCount: row.usableAccountCount,
      })),
    ).toEqual([
      {
        provider: "codex",
        shortLabel: "Codex",
        remainingPercent: 69,
        health: "healthy",
        accountCount: 2,
        usableAccountCount: 2,
      },
      {
        provider: "claudeAgent",
        shortLabel: "Claude",
        remainingPercent: 21,
        health: "warning",
        accountCount: undefined,
        usableAccountCount: undefined,
      },
      {
        provider: "antigravity",
        shortLabel: "Gemini",
        remainingPercent: 100,
        health: "healthy",
        accountCount: undefined,
        usableAccountCount: undefined,
      },
      {
        provider: "cursor",
        shortLabel: "Cursor",
        remainingPercent: 15,
        health: "critical",
        accountCount: undefined,
        usableAccountCount: undefined,
      },
      {
        provider: "custom",
        shortLabel: "Team Relay",
        remainingPercent: 50,
        health: "healthy",
        accountCount: 2,
        usableAccountCount: undefined,
      },
    ]);
    expect(rows[0]?.tooltip).toContain("Codex (2/2)");
    expect(rows[0]?.tooltip).toContain("69%");
    expect(rows[1]?.tooltip).toContain("Claude");
    expect(rows[1]?.tooltip).toContain("21%");
    expect(sidebarQuotaSummaryAlertHealth(rows)).toBe("critical");
  });

  it("classifies warning/critical thresholds and separates error, unknown, and empty states", () => {
    const withUsed = (id: string, driver: string, usedPercent: number) =>
      provider({
        instanceId: ProviderInstanceId.make(id),
        driver: ProviderDriverKind.make(driver),
        auth: { status: "authenticated", email: `${id}@example.invalid` },
        usageLimits: {
          checkedAt: new Date(now).toISOString(),
          windows: [
            {
              id: "weekly",
              kind: "weekly",
              label: "Weekly",
              usedPercent,
              resetsAt: new Date(now + 86_400_000).toISOString(),
            },
          ],
        },
      });

    const thresholdPresentations = present([
      withUsed("claude-31", "claudeAgent", 69),
      withUsed("claude-30", "claudeAgent", 70),
      withUsed("claude-16", "claudeAgent", 84),
      withUsed("claude-15", "claudeAgent", 85),
    ]);
    const thresholdRows = buildSidebarQuotaSummaryRows({
      accounts: quotaAccounts(thresholdPresentations),
      codexPool: null,
      presentations: thresholdPresentations,
      now,
    });
    expect(thresholdRows.map((row) => [row.remainingPercent, row.health])).toEqual([
      [31, "healthy"],
      [30, "warning"],
      [16, "warning"],
      [15, "critical"],
    ]);
    expect(sidebarQuotaSummaryAlertHealth(thresholdRows.slice(0, 1))).toBeNull();
    expect(sidebarQuotaSummaryAlertHealth(thresholdRows.slice(0, 3))).toBe("warning");
    expect(sidebarQuotaSummaryAlertHealth(thresholdRows)).toBe("critical");

    const expiredCodex = provider({
      instanceId: ProviderInstanceId.make("codex-expired"),
      status: "error",
      auth: { status: "unauthenticated", email: "expired@example.invalid" },
      message: "Codex sign-in has expired.",
      usageLimits: undefined,
    });
    const blockedClaude = provider({
      instanceId: ProviderInstanceId.make("claude-blocked"),
      driver: ProviderDriverKind.make("claudeAgent"),
      auth: { status: "authenticated", email: "blocked@example.invalid" },
      usageLimits: {
        checkedAt: new Date(now).toISOString(),
        windows: [],
        access: { status: "creditsDepleted", checkedAt: new Date(now).toISOString() },
      },
    });
    const failedGemini = provider({
      instanceId: ProviderInstanceId.make("gemini-failed"),
      driver: ProviderDriverKind.make("antigravity"),
      auth: { status: "authenticated", email: "failed@example.invalid" },
      usageLimits: {
        checkedAt: new Date(now).toISOString(),
        windows: [],
        unavailable: { reason: "probeFailed", message: "Upstream 503" },
      },
    });
    const unknownGrok = provider({
      instanceId: ProviderInstanceId.make("grok-unknown"),
      driver: ProviderDriverKind.make("grok"),
      auth: { status: "authenticated", email: "unknown@example.invalid" },
      usageLimits: {
        checkedAt: new Date(now).toISOString(),
        windows: [],
      },
    });
    const brokenHttpSource: UsageLimitSourceSnapshots = [
      {
        id: UsageLimitSourceId.make("broken-http"),
        kind: "http",
        label: "Broken Proxy",
        checkedAt: new Date(now).toISOString(),
        accounts: [],
        error: "Connection refused",
      },
    ];
    const errorPresentations = present(
      [expiredCodex, blockedClaude, failedGemini, unknownGrok],
      "connected",
      "env",
      undefined,
      brokenHttpSource,
    );
    const errorPool = codexQuotaPool(
      errorPresentations,
      EnvironmentId.make("env"),
      expiredCodex.instanceId,
      now,
    );
    const errorRows = buildSidebarQuotaSummaryRows({
      accounts: quotaAccounts(errorPresentations),
      codexPool: errorPool,
      presentations: errorPresentations,
      now,
    });
    expect(
      errorRows.map((row) => ({
        shortLabel: row.shortLabel,
        remainingPercent: row.remainingPercent,
        health: row.health,
      })),
    ).toEqual([
      { shortLabel: "Codex", remainingPercent: null, health: "error" },
      { shortLabel: "Claude", remainingPercent: null, health: "error" },
      { shortLabel: "Gemini", remainingPercent: null, health: "error" },
      { shortLabel: "Grok", remainingPercent: null, health: "unknown" },
      { shortLabel: "Broken Proxy", remainingPercent: null, health: "error" },
    ]);
    expect(sidebarQuotaSummaryAlertHealth(errorRows)).toBe("critical");

    const geminiWithCachedWindows = present([
      {
        ...failedGemini,
        usageLimits: {
          ...failedGemini.usageLimits!,
          windows: [{ id: "gemini-weekly", kind: "weekly", label: "Weekly", usedPercent: 25 }],
        },
      },
    ]);
    expect(
      buildSidebarQuotaSummaryRows({
        accounts: quotaAccounts(geminiWithCachedWindows),
        codexPool: null,
        now,
      }),
    ).toMatchObject([
      {
        shortLabel: "Gemini",
        remainingPercent: 75,
        lastReadMinutesAgo: 0,
        health: "error",
        statusMessage: "Temporarily unreadable",
      },
    ]);
    expect(
      buildSidebarQuotaSummaryRows({
        accounts: quotaAccounts(present([{ ...failedGemini, usageLimits: undefined }])),
        codexPool: null,
        now,
      }),
    ).toMatchObject([{ shortLabel: "Gemini", remainingPercent: null, health: "unknown" }]);

    const disconnectedCodex = present([provider()], "disconnected");
    const unknownPool = codexQuotaPool(
      disconnectedCodex,
      EnvironmentId.make("env"),
      undefined,
      now,
    );
    const unknownOnlyRows = buildSidebarQuotaSummaryRows({
      accounts: quotaAccounts(disconnectedCodex),
      codexPool: unknownPool,
      presentations: disconnectedCodex,
      now,
    });
    expect(unknownOnlyRows).toHaveLength(1);
    expect(unknownOnlyRows[0]).toMatchObject({
      shortLabel: "Codex",
      remainingPercent: null,
      health: "unknown",
    });
    expect(sidebarQuotaSummaryAlertHealth(unknownOnlyRows)).toBeNull();

    const emptyRows = buildSidebarQuotaSummaryRows({
      accounts: [],
      codexPool: null,
      presentations: present([]),
      now,
    });
    expect(emptyRows).toEqual([]);
    expect(sidebarQuotaSummaryAlertHealth(emptyRows)).toBeNull();
  });
});
