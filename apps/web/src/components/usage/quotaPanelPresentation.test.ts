import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import { collectLimitAccounts, collectLimitPools } from "@t3tools/shared/usageLimits";
import { describe, expect, it } from "vite-plus/test";
import {
  formatQuotaDuration,
  quotaPanelText,
  type QuotaPanelTranslator,
} from "../../custom/i18n/quotaPanelText";
import {
  collectUnavailablePoolAccounts,
  filterRedundantLimitNotices,
  formatLimitNoticeProvider,
  formatQuotaAccountIdentity,
  formatQuotaResetCountdown,
  partitionWindowRows,
  quotaRemainingTone,
  quotaWindowDisplayTitle,
  resolveAccountUnavailableReason,
} from "./quotaPanelPresentation";

const zhT: QuotaPanelTranslator = (key, values) => quotaPanelText(key, values, "zh-CN");
const enT: QuotaPanelTranslator = (key, values) => quotaPanelText(key, values, "en");
const now = Date.parse("2026-10-25T12:00:00.000Z");

function codexProvider(overrides: Partial<ServerProvider> = {}): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make("codex-1"),
    driver: ProviderDriverKind.make("codex"),
    displayName: "Codex · 3456172159 (Business · Fast)",
    enabled: true,
    installed: true,
    version: "1.0.0",
    status: "ready",
    auth: { status: "authenticated", label: "ChatGPT Business Subscription" },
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
          label: "Session",
          usedPercent: 4,
          windowDurationMins: 300,
          resetsAt: new Date(now + (4 * 60 + 8) * 60_000).toISOString(),
        },
        {
          id: "secondary",
          kind: "weekly",
          label: "Weekly",
          usedPercent: 29,
          windowDurationMins: 10080,
          resetsAt: new Date(now + (6 * 24 + 14) * 3_600_000).toISOString(),
        },
      ],
    },
    ...overrides,
  };
}

describe("quotaPanelPresentation", () => {
  it("keeps notes and masks email addresses outside account details", () => {
    const account = { email: "dianu12345@gmail.com", fallbackKey: "k" };
    expect(formatQuotaAccountIdentity(account)).toMatchObject({
      name: "dianu•••@gmail.com",
      fullName: account.email,
    });
    expect(formatQuotaAccountIdentity({ ...account, displayName: "Work" }).name).toBe("Work");
  });
  it("shortens Codex account names cleanly and distinguishes same-name plans", () => {
    expect(
      formatQuotaAccountIdentity({
        displayName: "Codex · 3456172159 (Business · Fast)",
        plan: "ChatGPT Business Subscription",
        driverLabel: "Codex",
        fallbackKey: "k1",
      }),
    ).toEqual({
      name: "3456172159",
      plan: "Business",
      fullName: "Codex · 3456172159 (Business · Fast)",
    });

    expect(
      formatQuotaAccountIdentity({
        displayName: "Codex · siyuren453 (Business · Fast)",
        plan: undefined,
        driverLabel: "Codex",
        fallbackKey: "k2",
      }),
    ).toEqual({
      name: "siyuren453",
      plan: "Business",
      fullName: "Codex · siyuren453 (Business · Fast)",
    });

    expect(
      formatQuotaAccountIdentity({
        displayName: "Codex · siyuren453 (Plus)",
        plan: undefined,
        driverLabel: "Codex",
        fallbackKey: "k3",
      }),
    ).toEqual({
      name: "siyuren453",
      plan: "Plus",
      fullName: "Codex · siyuren453 (Plus)",
    });

    // Preserves simple non-prefixed display names such as "Codex Plus" or "Claude 小号 3".
    expect(
      formatQuotaAccountIdentity({
        displayName: "Codex Plus",
        plan: undefined,
        driverLabel: "Codex",
        fallbackKey: "k4",
      }).name,
    ).toBe("Codex Plus");

    expect(
      formatQuotaAccountIdentity({
        displayName: "Claude 小号 3",
        plan: "Claude Pro",
        driverLabel: "Claude",
        fallbackKey: "k5",
      }),
    ).toEqual({
      name: "Claude 小号 3",
      plan: "Pro",
      fullName: "Claude 小号 3",
    });
  });

  it("formats Chinese durations and reset labels without English unit abbreviations", () => {
    expect(formatQuotaDuration((4 * 60 + 8) * 60_000, zhT)).toBe("4 小时 8 分");
    expect(formatQuotaDuration((6 * 24 + 14) * 3_600_000, zhT)).toBe("6 天 14 小时");
    expect(formatQuotaDuration(30 * 60_000, zhT)).toBe("30 分钟");
    expect(formatQuotaDuration(20_000, zhT)).toBe("不到 1 分钟");

    expect(formatQuotaDuration((4 * 60 + 8) * 60_000, enT)).toBe("4h 8m");
    expect(formatQuotaDuration((6 * 24 + 14) * 3_600_000, enT)).toBe("6d 14h");

    const sampleWindow = codexProvider().usageLimits!.windows[0]!;
    expect(formatQuotaResetCountdown(sampleWindow, now, zhT, "header")).toBe("4 小时 8 分后重置");
    expect(formatQuotaResetCountdown(sampleWindow, now, zhT, "row")).toBe("4 小时 8 分后");
    expect(formatQuotaResetCountdown(sampleWindow, now, enT, "header")).toBe("Resets in 4h 8m");
  });

  it("maps remaining percentages to consistent 3-tier tones and window titles", () => {
    expect(quotaRemainingTone(96)).toBe("healthy");
    expect(quotaRemainingTone(31)).toBe("healthy");
    expect(quotaRemainingTone(30)).toBe("warning");
    expect(quotaRemainingTone(11)).toBe("warning");
    expect(quotaRemainingTone(10)).toBe("critical");
    expect(quotaRemainingTone(0)).toBe("critical");
    expect(quotaRemainingTone(null)).toBe("unavailable");

    expect(
      quotaWindowDisplayTitle({ kind: "session", label: "Session" }, undefined, "zh-CN", zhT),
    ).toBe("5 小时内");
    expect(
      quotaWindowDisplayTitle({ kind: "weekly", label: "Weekly" }, undefined, "zh-CN", zhT),
    ).toBe("本周");
    expect(
      quotaWindowDisplayTitle({ kind: "weekly", label: "7 days" }, undefined, "zh-CN", zhT),
    ).toBe("本周");
    expect(
      quotaWindowDisplayTitle({ kind: "other", label: "7 days" }, undefined, "zh-CN", zhT),
    ).toBe("7 天");
    expect(
      quotaWindowDisplayTitle({ kind: "session", label: "5-hour" }, undefined, "en", enT),
    ).toBe("5-hour");
  });

  it("resolves unavailable reasons and moves exhausted or blocked accounts to the bottom", () => {
    expect(
      resolveAccountUnavailableReason({
        limits: {
          checkedAt: new Date(now).toISOString(),
          windows: [],
          access: { status: "creditsDepleted", checkedAt: new Date(now).toISOString() },
        },
      }),
    ).toEqual({ key: "Credits exhausted", severity: "error" });

    expect(
      resolveAccountUnavailableReason({
        authStatus: "unauthenticated",
        message: "OAuth token expired (401)",
      }),
    ).toEqual({
      key: "Session expired",
      severity: "muted",
      rawDetail: "OAuth token expired (401)",
    });

    expect(
      resolveAccountUnavailableReason({
        authStatus: "unauthenticated",
      }),
    ).toEqual({
      key: "Not signed in",
      severity: "muted",
      rawDetail: undefined,
    });

    const healthy = codexProvider({
      instanceId: ProviderInstanceId.make("codex-ok"),
      displayName: "Codex · healthy (Business · Fast)",
      auth: { status: "authenticated", email: "ok@example.invalid" },
    });
    const exhausted = codexProvider({
      instanceId: ProviderInstanceId.make("codex-zero"),
      displayName: "Codex · exhausted (Plus)",
      auth: { status: "authenticated", email: "zero@example.invalid" },
      usageLimits: {
        checkedAt: new Date(now).toISOString(),
        windows: [
          {
            id: "primary",
            kind: "session",
            label: "Session",
            usedPercent: 100,
            windowDurationMins: 300,
            resetsAt: new Date(now + 60 * 60_000).toISOString(),
          },
        ],
      },
    });
    const loggedOut = codexProvider({
      instanceId: ProviderInstanceId.make("codex-out"),
      displayName: "Codex · loggedout (Plus)",
      auth: { status: "unauthenticated", label: "ChatGPT Plus Subscription" },
      message: "Refresh token expired",
      usageLimits: undefined,
    });
    const blocked = codexProvider({
      instanceId: ProviderInstanceId.make("codex-blocked"),
      displayName: "Codex · blocked (Business · Fast)",
      auth: { status: "authenticated", email: "blocked@example.invalid" },
      usageLimits: {
        checkedAt: new Date(now).toISOString(),
        windows: [],
        access: { status: "creditsDepleted", checkedAt: new Date(now).toISOString() },
      },
    });

    const presentations = new Map([
      [
        EnvironmentId.make("env"),
        {
          entry: { target: { label: "Desk" } },
          serverConfig: { providers: [exhausted, healthy, loggedOut, blocked] },
        },
      ],
    ]);
    const pool = collectLimitPools(collectLimitAccounts(presentations), now)[0]!;
    const sessionWindow = pool.windows.find((w) => w.kind === "session")!;
    const partitioned = partitionWindowRows(sessionWindow);
    expect(partitioned.active.map((m) => m.account.displayName)).toEqual([
      "Codex · healthy (Business · Fast)",
    ]);
    expect(partitioned.unavailable).toHaveLength(1);
    expect(partitioned.unavailable[0]?.kind).toBe("exhausted");

    const unavailable = collectUnavailablePoolAccounts(pool, presentations);
    expect(unavailable.map((item) => [item.displayName, item.reason.key])).toEqual([
      ["Codex · blocked (Business · Fast)", "Credits exhausted"],
      ["Codex · loggedout (Plus)", "Session expired"],
    ]);
  });

  it("filters bottom notices already surfaced in pool cards and shortens remaining provider names", () => {
    const displayed = [
      {
        key: "env:codex-expired",
        displayName: "Codex · kvz2nb6zs4 (Business · Fast)",
        email: "kvz2nb6zs4@example.invalid",
        plan: "ChatGPT Business Subscription",
        reason: { key: "Session expired" as const, severity: "muted" as const },
      },
    ];
    const envLabels = new Set(["Desk"]);
    const rawNotices = [
      "Codex · kvz2nb6zs4 (Business · Fast): Sign in again to continue using this account.",
      "Desk · Codex · kvz2nb6zs4 (Business · Fast): Sign in again to continue using this account.",
      "Antigravity: Not authenticated.",
      "Codex · another123 (Plus · Fast): Could not read limits.",
    ];

    expect(filterRedundantLimitNotices(rawNotices, displayed, envLabels)).toEqual([
      "Antigravity: Not authenticated.",
      "Codex · another123 (Plus · Fast): Could not read limits.",
    ]);

    expect(formatLimitNoticeProvider("Antigravity", envLabels)).toBe("Antigravity");
    expect(formatLimitNoticeProvider("Codex · another123 (Plus · Fast)", envLabels)).toBe(
      "another123",
    );
    expect(formatLimitNoticeProvider("Desk · Codex · another123 (Plus · Fast)", envLabels)).toBe(
      "Desk · another123",
    );
  });
});
