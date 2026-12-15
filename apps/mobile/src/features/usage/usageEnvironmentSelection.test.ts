import { EnvironmentId, USAGE_CONTRACT_VERSION } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { toggleUsageEnvironment, usageReportState } from "./usageEnvironmentSelection";

const a = EnvironmentId.make("a");
const b = EnvironmentId.make("b");
const c = EnvironmentId.make("c");
const removed = EnvironmentId.make("removed");
const environments = [a, b, c].map((environmentId) => ({ environmentId }));

describe("usage environment selection", () => {
  it("can exclude an environment from all, then select all again", () => {
    const selected = toggleUsageEnvironment(null, environments, b);
    expect(selected).toEqual(new Set([a, c]));
    expect(toggleUsageEnvironment(selected, environments, b)).toBeNull();
  });

  it("does not count removed IDs toward selecting all current environments", () => {
    expect(toggleUsageEnvironment(new Set([a, removed]), environments, b)).toEqual(new Set([a, b]));
  });

  it("returns to all mode despite stale IDs when every current environment is selected", () => {
    expect(toggleUsageEnvironment(new Set([a, c, removed]), environments, b)).toBeNull();
  });

  it("includes newly connected environments only in all mode", () => {
    const expanded = [...environments, { environmentId: removed }];
    expect(toggleUsageEnvironment(null, expanded, a)).toEqual(new Set([b, c, removed]));
    expect(toggleUsageEnvironment(new Set([a, b, c]), expanded, a)).toEqual(new Set([b, c]));
  });
});

describe("usage reports", () => {
  const ready = {
    isConnected: true,
    canReadDiagnostics: true,
    isPending: false,
    summary: { contractVersion: USAGE_CONTRACT_VERSION },
    error: null,
  };
  const failed = { ...ready, summary: null, error: "Failed" };
  const incompatible = { ...ready, summary: { contractVersion: USAGE_CONTRACT_VERSION + 1 } };

  it("does not present missing or excluded reports as zero usage", () => {
    const result = usageReportState([failed, incompatible]);
    expect(result.hasTotals).toBe(false);
    expect(result.issues).toEqual([failed, incompatible]);
    expect(result.canRefresh).toBe(true);
    expect(result.canRetry).toBe(true);
  });

  it("keeps saved totals with a warning, without offering a retry on an offline computer", () => {
    const saved = { ...ready, isConnected: false };
    const denied = { ...failed, canReadDiagnostics: false };
    const result = usageReportState([saved, denied]);
    expect(result.hasTotals).toBe(true);
    expect(result.issues).toEqual([saved, denied]);
    expect(result.canRefresh).toBe(false);
    expect(usageReportState([ready, denied]).canRetry).toBe(false);
  });

  it("waits for the first usable report, then keeps partial totals visible", () => {
    const pending = { ...ready, summary: null, isPending: true };
    expect(usageReportState([incompatible, pending]).loading).toBe(true);
    const result = usageReportState([ready, failed, pending]);
    expect(result.loading).toBe(false);
    expect(result.hasTotals).toBe(true);
    expect(result.issues).toEqual([failed]);
  });
});
