import { EnvironmentId, ProviderInstanceId, UsageLimitSourceId } from "@t3tools/contracts";
import { collectHttpQuotaSources, type LimitPresentations } from "@t3tools/shared/usageLimits";
import { expect, it } from "vite-plus/test";

import { buildHttpQuotaSourceCardModel } from "./httpQuotaSourceCardModel";

it("shows WorkBuddy credits alongside the existing Magpie Codex summary", () => {
  const checkedAt = "2026-12-16T00:00:00.000Z";
  const reset = "2026-12-31T15:59:59.000Z";
  const presentations: LimitPresentations = new Map([
    [
      EnvironmentId.make("env-1"),
      {
        entry: { target: { label: "Remote Mac" } },
        serverConfig: {
          providers: [],
          usageLimitSources: [
            {
              id: UsageLimitSourceId.make("magpie-codex-pool"),
              kind: "http",
              label: "Codex pool",
              checkedAt,
              accounts: [],
              quotaAccounts: [
                {
                  id: "magpie-codex",
                  label: "Magpie 智能换号 · 11/14 个账号有额度",
                  providerInstanceId: ProviderInstanceId.make("codex"),
                  windows: [{ id: "weekly", kind: "weekly", label: "Weekly", usedPercent: 25 }],
                },
              ],
            },
            {
              id: UsageLimitSourceId.make("magpie-workbuddy"),
              kind: "http",
              label: "Local external source",
              checkedAt,
              accounts: [],
              quotaAccounts: [
                {
                  id: "magpie-workbuddy",
                  label: "WorkBuddy · 2 个账号 · 1 个未更新",
                  windows: [
                    {
                      id: "credits",
                      kind: "monthly",
                      label: "Monthly credits",
                      resetsAt: reset,
                      usedPercent: 0,
                      amount: { used: 100, limit: 1000, unit: "credits" },
                    },
                    {
                      id: "extra-credits",
                      kind: "other",
                      label: "Extra credits",
                      usedPercent: 0,
                      amount: { used: 0, limit: 6053, unit: "credits" },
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
  const [codex, workBuddy] = collectHttpQuotaSources(presentations);
  expect(codex?.label).toBe("Magpie 智能");
  expect(buildHttpQuotaSourceCardModel(codex!)).toEqual({
    pool: { total: 14, available: 11 },
    pending: 0,
    creditTotal: null,
    accountCount: 1,
    creditWindows: null,
  });
  expect(workBuddy?.label).toBe("WorkBuddy");
  expect(buildHttpQuotaSourceCardModel(workBuddy!, "en-US")).toMatchObject({
    accountCount: 2,
    pending: 1,
    creditTotal: "6,953",
    creditWindows: [
      {
        label: "Monthly credits",
        remaining: 90,
        balanceLabel: "900 / 1,000 left",
        window: { resetsAt: reset },
      },
      { label: "Extra credits", remaining: 100, balanceLabel: "6,053 / 6,053 left" },
    ],
  });
});

it("does not construct a pool from an incomplete Magpie count", () => {
  const source = {
    id: UsageLimitSourceId.make("magpie-codex-pool"),
    kind: "http" as const,
    label: "Codex pool",
    checkedAt: "2026-12-16T00:00:00.000Z",
    accounts: [],
    quotaAccounts: [
      {
        id: "magpie-codex",
        label: "Magpie 智能换号 · 1 个未更新",
        providerInstanceId: ProviderInstanceId.make("codex"),
        windows: [],
      },
    ],
  };
  expect(buildHttpQuotaSourceCardModel(source)).toMatchObject({
    pool: null,
    pending: 0,
  });
});
