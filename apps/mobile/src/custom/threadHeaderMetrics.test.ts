import type { ThreadStructure } from "@t3tools/client-runtime/state/models";
import { ProviderDriverKind, ProviderInstanceId, type ServerProvider } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { makeMagpieQuotaFixture } from "../test-fixtures";
import { buildThreadHeaderMetrics } from "./threadHeaderMetrics";

const instanceId = ProviderInstanceId.make("antigravity");
const now = Date.parse("2026-11-29T18:00:00.000Z");
const provider: ServerProvider = {
  instanceId,
  driver: ProviderDriverKind.make("antigravity"),
  version: null,
  status: "ready",
  checkedAt: new Date(now).toISOString(),
  displayName: "Antigravity",
  enabled: true,
  installed: true,
  availability: "available",
  auth: { status: "authenticated" },
  models: [],
  slashCommands: [],
  skills: [],
  usageLimits: {
    checkedAt: new Date(now).toISOString(),
    windows: [
      {
        id: "3p-weekly",
        kind: "weekly",
        label: "Claude & GPT (shared) · Weekly",
        usedPercent: 100,
      },
      { id: "gemini-weekly", kind: "weekly", label: "Gemini · Weekly", usedPercent: 42 },
    ],
  },
};
const base = {
  serverConfig: { providers: [provider] },
  now,
  connected: true,
  quotaText: undefined,
  hostLabel: "Mac Studio",
  text: {
    contextPercent: (percent: number) => `Context ${percent}%`,
    contextLabel: (label: string) => `Context ${label}`,
    remainingQuota: (percent: number) => `${percent}% left`,
    quotaPlaceholder: "Quota –",
  },
};

function contextProjection(maxTokens: number | null): ThreadStructure {
  return {
    thread: { activeProviderThreadId: "pt-1", forkedFrom: null },
    contextTransfers: [],
    providerThreads: [{ id: "pt-1", contextUsage: null }],
    providerTurns: [{ providerThreadId: "pt-1", tokenUsage: { usedTokens: 84_000, maxTokens } }],
    visibleTurnItems: [],
  } as unknown as ThreadStructure;
}

describe("thread header metrics", () => {
  it.each([
    ["claude-opus-5-5", "Claude 0% left"],
    ["antigravity/gpt-6.2-sol", "GPT 0% left"],
    ["gemini-4-neon", "Gemini 58% left"],
  ])("uses the active model’s quota for %s", (model, quota) => {
    const metrics = buildThreadHeaderMetrics({
      ...base,
      activeSelection: { instanceId, model },
      projection: contextProjection(100_000),
    });
    expect(metrics.subtitle).toBe(`${quota} · Context 84% · Mac Studio`);
    expect(metrics.iosSubtitle).toBe(metrics.subtitle);
  });

  it("shows the CLIProxy Codex quota in the header when the selected instance cannot report usage", () => {
    const { providers, usageLimitSources, instanceId, now } = makeMagpieQuotaFixture();
    const metrics = buildThreadHeaderMetrics({
      ...base,
      serverConfig: { providers, usageLimitSources },
      activeSelection: { instanceId, model: "gpt-6.2-sol" },
      now,
      projection: contextProjection(100_000),
    });
    expect(metrics.iosSubtitle).toBe("Codex 70% left · Context 84% · Mac Studio");
    expect(metrics.subtitle).toBe(metrics.iosSubtitle);
  });

  it("reports token counts when size is unknown and keeps the machine name without usage", () => {
    const metrics = buildThreadHeaderMetrics({
      ...base,
      serverConfig: null,
      activeSelection: null,
      projection: contextProjection(null),
    });
    expect(metrics.subtitle).toBe("Context 84.0K · Mac Studio");
    expect(metrics.iosSubtitle).toBe("Quota – · Context 84.0K · Mac Studio");
    const unknown = buildThreadHeaderMetrics({
      ...base,
      activeSelection: { instanceId: ProviderInstanceId.make("other"), model: "local" },
      projection: null,
      iosHostLabel: "Mac Mini",
    });
    expect(unknown.iosSubtitle).toBe("Quota – · Mac Mini");
    expect(unknown.quota).toBeNull();
    expect(
      buildThreadHeaderMetrics({
        ...base,
        activeSelection: null,
        projection: null,
      }).subtitle,
    ).toBe("Mac Studio");
  });
});
