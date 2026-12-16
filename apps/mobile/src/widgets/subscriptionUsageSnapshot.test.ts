import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  UsageLimitSourceId,
  type ServerProvider,
} from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import {
  buildSubscriptionUsageSnapshot,
  createWidgetRefresher,
  WIDGET_REFRESH_INTERVAL,
} from "./subscriptionUsageSnapshot";

const checkedAt = "2026-09-05T12:00:00.000Z";
const now = Date.parse(checkedAt);
const window = {
  id: "session",
  kind: "session",
  label: "5 hours",
  usedPercent: 40,
  resetsAt: "2026-09-05T12:10:00.000Z",
} as const;
const limits = { checkedAt, windows: [window] };
const deepLink = "t3code-dev://settings/usage?tab=limits";
function provider(overrides: Partial<ServerProvider> = {}): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make("codex"),
    driver: ProviderDriverKind.make("codex"),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated", email: "private@example.com" },
    checkedAt,
    models: [],
    slashCommands: [],
    skills: [],
    usageLimits: limits,
    ...overrides,
  };
}
function presentations(providers: readonly ServerProvider[] = [provider()]) {
  return new Map([
    [
      EnvironmentId.make("env"),
      { entry: { target: { label: "Remote" } }, serverConfig: { providers } },
    ],
  ]);
}

describe("subscription widget snapshots", () => {
  it("uses provider data and its observation time without exposing account emails", () => {
    const snapshot = buildSubscriptionUsageSnapshot(
      presentations([provider({ displayName: "private@example.com" })]),
      deepLink,
    );
    expect(snapshot.checkedAt).toBe(now);
    expect(snapshot.providers[0]).toMatchObject({
      name: "Codex",
      windows: [{ remaining: 60 }],
      expiresAt: now + 10 * 60_000,
    });
    expect(snapshot.url).toBe(deepLink);
    expect(JSON.stringify(snapshot)).not.toContain("private@example.com");
  });
  it("splits a pooled window by account without exposing emails", () => {
    const claude = (id: string, overrides: Partial<ServerProvider>) =>
      provider({
        instanceId: ProviderInstanceId.make(id),
        driver: ProviderDriverKind.make("claudeAgent"),
        auth: { status: "authenticated", email: `${id}@example.com` },
        ...overrides,
      });
    const snapshot = buildSubscriptionUsageSnapshot(
      presentations([
        claude("smol", {
          displayName: "smol",
          accentColor: "#4c6ef5",
          usageLimits: {
            checkedAt,
            windows: [{ ...window, usedPercent: 29, windowDurationMins: 300 }],
          },
        }),
        claude("relay", {
          displayName: "relay@example.com",
          usageLimits: {
            checkedAt,
            windows: [{ ...window, id: "seven_day", kind: "weekly", label: "Weekly" }],
          },
        }),
        claude("rex", {
          usageLimits: {
            checkedAt,
            windows: [{ ...window, resetsAt: "2026-09-05T11:50:00.000Z" }],
          },
        }),
      ]),
      deepLink,
    );
    const session = snapshot.providers[0]?.windows.find((w) => w.kind === "session");
    expect(session?.accounts).toStrictEqual([
      { name: "RE", remaining: 60, refill: 0 },
      {
        name: "smol",
        color: "#4c6ef5",
        remaining: 71,
        refill: 29,
        resetsAt: Date.parse(window.resetsAt),
        reset: expect.any(String),
        durationMs: 300 * 60_000,
      },
      { name: "RE2" },
    ]);
    expect(JSON.stringify(snapshot)).not.toContain("example.com");
  });
  it("uses upstream deduplication for a native account also present in a proxy hub", () => {
    const input = new Map([
      [
        EnvironmentId.make("env"),
        {
          entry: { target: { label: "Remote" } },
          serverConfig: {
            providers: [provider()],
            usageLimitSources: [
              {
                id: UsageLimitSourceId.make("hub"),
                kind: "cliproxy" as const,
                label: "Hub",
                checkedAt,
                accounts: [
                  {
                    id: "account",
                    driver: ProviderDriverKind.make("codex"),
                    email: " PRIVATE@example.com ",
                    usageLimits: limits,
                  },
                ],
              },
            ],
          },
        },
      ],
    ]);
    expect(buildSubscriptionUsageSnapshot(input, deepLink).providers[0]?.detail).toBe(
      "Subscription remaining",
    );
    input.get(EnvironmentId.make("env"))!.serverConfig.providers = [];
    const snapshot = buildSubscriptionUsageSnapshot(input, deepLink);
    expect(snapshot.providers[0]?.name).toBe("Codex");
    expect(JSON.stringify(snapshot)).not.toContain("example.com");
  });
  it("bounds OS storage and puts the most constrained windows first", () => {
    const windows = Array.from({ length: 20 }, (_, index) => ({
      ...window,
      id: `${index}`,
      usedPercent: index * 5,
    }));
    const snapshot = buildSubscriptionUsageSnapshot(
      presentations([provider({ usageLimits: { checkedAt, windows } })]),
      deepLink,
    );
    expect(snapshot.providers[0]?.windows).toHaveLength(6);
    expect(snapshot.providers[0]?.totalWindows).toBe(20);
    expect(snapshot.providers[0]?.windows[0]?.remaining).toBe(5);
  });
  it("uses the freshest copy of an account across environments before pooling", () => {
    const input = presentations();
    input.set(EnvironmentId.make("other"), {
      entry: { target: { label: "Other" } },
      serverConfig: {
        providers: [
          provider({
            usageLimits: {
              checkedAt: new Date(now + 60_000).toISOString(),
              windows: [{ ...window, usedPercent: 80 }],
            },
          }),
        ],
      },
    });
    const snapshot = buildSubscriptionUsageSnapshot(input, deepLink);
    expect(snapshot.providers[0]?.detail).toBe("Subscription remaining");
    expect(snapshot.providers[0]?.windows[0]?.remaining).toBe(20);
  });

  it("replaces user-visible T3 copy with Glimmer or 微光 by locale without leaking T3", () => {
    const en = buildSubscriptionUsageSnapshot(presentations(), deepLink, 6, undefined, "en-US");
    expect(en.text?.openApp).toBe("Open Glimmer");
    expect(en.text?.refresh).toBe("Open Glimmer to refresh");
    expect(en.text?.tapToConnect).toBe("Tap to connect in Glimmer");
    expect(en.text?.moreInApp["1"]).toBe("1 more in Glimmer");
    expect(JSON.stringify(en.text)).not.toContain("T3");

    const zh = buildSubscriptionUsageSnapshot(presentations(), deepLink, 6, undefined, "zh-CN");
    expect(zh.text?.openApp).toContain("微光");
    expect(zh.text?.refresh).toContain("微光");
    expect(zh.text?.tapToConnect).toContain("微光");
    expect(zh.text?.moreInApp["1"]).toContain("微光");
    expect(JSON.stringify(zh.text)).not.toContain("T3");
  });

  it("includes Antigravity Gemini & 3P pools without letting 0% 3P drag healthy Gemini to 0%, and includes external HTTP pools", () => {
    const antigravity = provider({
      instanceId: ProviderInstanceId.make("antigravity"),
      driver: ProviderDriverKind.make("antigravity"),
      usageLimits: {
        checkedAt,
        windows: [
          {
            id: "gemini-5h",
            kind: "session",
            label: "Gemini 5h",
            usedPercent: 2,
            resetsAt: "2026-09-05T15:00:00.000Z",
          },
          {
            id: "gemini-weekly",
            kind: "weekly",
            label: "Gemini Weekly",
            usedPercent: 2,
            resetsAt: "2026-09-10T12:00:00.000Z",
          },
          {
            id: "3p-weekly",
            kind: "weekly",
            label: "Claude & GPT Weekly",
            usedPercent: 100,
            resetsAt: "2026-09-10T12:00:00.000Z",
          },
        ],
      },
    });
    const coveredClaude = provider({
      instanceId: ProviderInstanceId.make("claude-magpie"),
      driver: ProviderDriverKind.make("claudeAgent"),
      usageLimits: {
        checkedAt,
        windows: [],
        coveredByHttpPool: true,
      },
    });
    const input = new Map([
      [
        EnvironmentId.make("env"),
        {
          entry: { target: { label: "Remote" } },
          serverConfig: {
            providers: [antigravity, coveredClaude],
            usageLimitSources: [
              {
                id: UsageLimitSourceId.make("magpie"),
                kind: "http" as const,
                label: "Magpie",
                checkedAt,
                accounts: [],
                quotaAccounts: [
                  {
                    id: "acct-1",
                    label: "secret@example.com",
                    providerInstanceId: ProviderInstanceId.make("claude-magpie"),
                    windows: [
                      {
                        id: "5h",
                        kind: "session" as const,
                        label: "5h",
                        usedPercent: 25,
                        resetsAt: "2026-09-05T14:00:00.000Z",
                      },
                    ],
                  },
                ],
              },
              {
                id: UsageLimitSourceId.make("workbuddy"),
                kind: "http" as const,
                label: "WorkBuddy",
                checkedAt,
                accounts: [],
                quotaAccounts: [
                  {
                    id: "magpie-workbuddy",
                    label: "WorkBuddy · 2 个账号",
                    windows: [
                      {
                        id: "credits",
                        kind: "monthly" as const,
                        label: "Monthly credits",
                        usedPercent: 0,
                        amount: { used: 0, limit: 1000, unit: "credits" as const },
                      },
                    ],
                  },
                ],
              },
            ],
          },
        },
      ],
    ]);

    const snapshot = buildSubscriptionUsageSnapshot(input, deepLink);
    expect(snapshot.providers.map((entry) => entry.name)).toEqual(["Antigravity", "Magpie"]);
    const ag = snapshot.providers[0]!;
    expect(ag.windows.map((entry) => ({ kind: entry.kind, remaining: entry.remaining }))).toEqual([
      { kind: "session", remaining: 98 },
      { kind: "weekly", remaining: 98 },
      { kind: "third_party", remaining: 0 },
    ]);
    const magpie = snapshot.providers[1]!;
    expect(magpie.windows[0]).toMatchObject({ kind: "session", label: "5h", remaining: 75 });
    expect(JSON.stringify(snapshot)).not.toContain("secret@example.com");
  });
});

describe("subscription widget expiry", () => {
  const maxAgeDeadline = now + 15 * 60_000;
  function single(resetsAt: string) {
    return buildSubscriptionUsageSnapshot(
      presentations([provider({ usageLimits: { checkedAt, windows: [{ ...window, resetsAt }] } })]),
      deepLink,
    ).providers[0];
  }

  it.each(["2026-09-05T11:50:00.000Z", checkedAt])(
    "keeps usage whose reset at %s already happened when observed",
    (resetsAt) => {
      expect(single(resetsAt)).toMatchObject({
        detail: "Subscription remaining",
        expiresAt: maxAgeDeadline,
        windows: [{ remaining: 60, reset: expect.stringMatching(/^Reset /) }],
      });
    },
  );

  it.each([
    { resetAccount: 1, expiresAt: maxAgeDeadline, label: /^Reset / },
    { resetAccount: 0, expiresAt: now + 2 * 60_000, label: /^Next reset / },
  ])(
    "compares a pooled reset with its own account's observation (account $resetAccount)",
    ({ resetAccount, expiresAt, label }) => {
      // Account 0 was observed at 12:00, account 1 at 12:05; the pooled reset is at 12:02.
      const snapshot = buildSubscriptionUsageSnapshot(
        presentations(
          [checkedAt, "2026-09-05T12:05:00.000Z"].map((accountCheckedAt, index) =>
            provider({
              instanceId: ProviderInstanceId.make(`codex-${index}`),
              auth: { status: "authenticated", email: `account-${index}@example.com` },
              usageLimits: {
                checkedAt: accountCheckedAt,
                windows: [
                  {
                    ...window,
                    resetsAt:
                      index === resetAccount
                        ? "2026-09-05T12:02:00.000Z"
                        : "2026-09-05T13:00:00.000Z",
                  },
                ],
              },
            }),
          ),
        ),
        deepLink,
      );
      expect(snapshot.providers[0]).toMatchObject({
        detail: "2 accounts · pooled",
        expiresAt,
        windows: [{ remaining: 60, reset: expect.stringMatching(label) }],
      });
    },
  );
});

describe("widget refresh probes", () => {
  it("does not overlap a slow probe even after the refresh interval", async () => {
    let finish!: () => void;
    const probe = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const refresh = createWidgetRefresher(probe);
    const first = refresh(["one", "one"], now);
    await refresh(["one"], now + WIDGET_REFRESH_INTERVAL);
    expect(probe).toHaveBeenCalledTimes(1);
    finish();
    await first;
  });
});
