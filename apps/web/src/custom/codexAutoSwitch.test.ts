import {
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  type ModelSelection,
  type OrchestrationV2Run,
  type ServerProvider,
  type ServerProviderUsageWindow,
} from "@t3tools/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  __resetCodexAutoSwitchStoreForTests,
  CODEX_AUTO_SWITCH_STORAGE_KEY,
  DEFAULT_CODEX_AUTO_SWITCH_CONFIG,
  evaluateCodexAccountHealth,
  getCodexAutoSwitchConfigSnapshot,
  hasCodexRunBeenSuperseded,
  isCodexAutoSwitchLocked,
  resolveCodexSwitchedModelSelection,
  selectOptimalCodexInstance,
  setCodexAutoSwitchEnabled,
  setCodexAutoSwitchLocked,
  setCodexAutoSwitchPoolInstanceIds,
  setCodexAutoSwitchStrategy,
  setCodexAutoSwitchThreshold,
  toggleCodexAutoSwitchLocked,
  toggleCodexAutoSwitchPoolInstance,
  type CodexAutoSwitchConfig,
} from "./codexAutoSwitch";

const id = ProviderInstanceId.make;
const NOW = Date.parse("2026-11-27T12:00:00.000Z");

function makeProvider(input: {
  readonly instanceId: string;
  readonly displayName?: string;
  readonly driver?: "codex" | "claudeAgent";
  readonly enabled?: boolean;
  readonly installed?: boolean;
  readonly authenticated?: boolean;
  readonly unavailableStatus?: boolean;
  readonly windows?: ReadonlyArray<ServerProviderUsageWindow>;
  readonly usageUnavailable?: { readonly reason: "unsupported" | "probeFailed" };
  readonly zeroSpendCap?: boolean;
  readonly models?: ReadonlyArray<{ readonly slug: string; readonly isDefault?: boolean }>;
}): ServerProvider {
  const driver = ProviderDriverKind.make(input.driver ?? "codex");
  return {
    provider: driver,
    driver,
    instanceId: id(input.instanceId),
    displayName: input.displayName ?? input.instanceId,
    enabled: input.enabled ?? true,
    installed: input.installed ?? true,
    version: "1.0.0",
    status: input.unavailableStatus ? "error" : "ready",
    auth: { status: input.authenticated === false ? "unauthenticated" : "authenticated" },
    checkedAt: "2026-11-27T12:00:00.000Z",
    ...(input.unavailableStatus
      ? { availability: { status: "unavailable", reason: "offline" } }
      : {}),
    models: (input.models ?? [{ slug: "gpt-5.4", isDefault: true }]).map((model) => ({
      slug: model.slug,
      name: model.slug,
      isCustom: false,
      isDefault: model.isDefault ?? false,
      capabilities: null,
    })),
    slashCommands: [],
    skills: [],
    ...(input.windows !== undefined ||
    input.usageUnavailable !== undefined ||
    input.zeroSpendCap !== undefined
      ? {
          usageLimits: {
            checkedAt: "2026-11-27T12:00:00.000Z",
            windows: [...(input.windows ?? [])],
            ...(input.usageUnavailable ? { unavailable: input.usageUnavailable } : {}),
            ...(input.zeroSpendCap ? { zeroSpendCap: true } : {}),
          },
        }
      : {}),
  } as unknown as ServerProvider;
}

describe("codexAutoSwitch config persistence and locks", () => {
  const memoryStorage = new Map<string, string>();
  const mockLocalStorage = {
    getItem: vi.fn((key: string) => memoryStorage.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => {
      memoryStorage.set(key, value);
    }),
    removeItem: vi.fn((key: string) => {
      memoryStorage.delete(key);
    }),
    clear: vi.fn(() => {
      memoryStorage.clear();
    }),
  };

  beforeEach(() => {
    memoryStorage.clear();
    mockLocalStorage.getItem.mockClear();
    mockLocalStorage.setItem.mockClear();
    mockLocalStorage.setItem.mockImplementation((key: string, value: string) => {
      memoryStorage.set(key, value);
    });
    vi.stubGlobal("localStorage", mockLocalStorage);
    __resetCodexAutoSwitchStoreForTests();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    __resetCodexAutoSwitchStoreForTests();
  });

  it("loads defaults and persists updates under stardust.custom.codexAutoSwitch.v1", () => {
    expect(getCodexAutoSwitchConfigSnapshot()).toEqual(DEFAULT_CODEX_AUTO_SWITCH_CONFIG);

    setCodexAutoSwitchEnabled(false);
    setCodexAutoSwitchStrategy("healthiest");
    setCodexAutoSwitchThreshold(85);
    setCodexAutoSwitchPoolInstanceIds(["codex-a", "codex-b", "codex-a", " "]);

    const raw = memoryStorage.get(CODEX_AUTO_SWITCH_STORAGE_KEY);
    expect(raw).toBeTruthy();
    expect(JSON.parse(raw!)).toEqual({
      enabled: false,
      strategy: "healthiest",
      switchThresholdPercent: 85,
      poolInstanceIds: ["codex-a", "codex-b"],
    });

    __resetCodexAutoSwitchStoreForTests();
    expect(getCodexAutoSwitchConfigSnapshot()).toEqual({
      enabled: false,
      strategy: "healthiest",
      switchThresholdPercent: 85,
      poolInstanceIds: ["codex-a", "codex-b"],
    });
  });

  it("keeps in-memory state authoritative when localStorage writes throw", () => {
    mockLocalStorage.setItem.mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });

    const updated = setCodexAutoSwitchThreshold(80);
    expect(updated.switchThresholdPercent).toBe(80);
    expect(getCodexAutoSwitchConfigSnapshot().switchThresholdPercent).toBe(80);
  });

  it("recovers safely from corrupted storage JSON and out-of-range values", () => {
    memoryStorage.set(CODEX_AUTO_SWITCH_STORAGE_KEY, "{broken json");
    expect(getCodexAutoSwitchConfigSnapshot()).toEqual(DEFAULT_CODEX_AUTO_SWITCH_CONFIG);

    __resetCodexAutoSwitchStoreForTests();
    memoryStorage.set(
      CODEX_AUTO_SWITCH_STORAGE_KEY,
      JSON.stringify({ enabled: "yes", strategy: "invalid", switchThresholdPercent: 120 }),
    );
    expect(getCodexAutoSwitchConfigSnapshot()).toEqual({
      enabled: true,
      strategy: "threshold",
      switchThresholdPercent: 99,
      poolInstanceIds: [],
    });
  });

  it("toggles pool membership cleanly between all-enabled and explicit subset", () => {
    const all = ["codex-a", "codex-b", "codex-c"];
    expect(toggleCodexAutoSwitchPoolInstance("codex-b", all).poolInstanceIds).toEqual([
      "codex-a",
      "codex-c",
    ]);
    // Re-enabling the last excluded account normalizes back to empty array ("all enabled").
    expect(toggleCodexAutoSwitchPoolInstance("codex-b", all).poolInstanceIds).toEqual([]);
  });

  it("supports per-thread lock and one-click unlock without persisting locks", () => {
    expect(isCodexAutoSwitchLocked("env:thread-1")).toBe(false);
    expect(toggleCodexAutoSwitchLocked("env:thread-1")).toBe(true);
    expect(isCodexAutoSwitchLocked("env:thread-1")).toBe(true);
    expect(isCodexAutoSwitchLocked("env:thread-2")).toBe(false);

    setCodexAutoSwitchLocked("env:thread-1", false);
    expect(isCodexAutoSwitchLocked("env:thread-1")).toBe(false);
  });
});

describe("selectOptimalCodexInstance", () => {
  const thresholdConfig: CodexAutoSwitchConfig = {
    enabled: true,
    strategy: "threshold",
    switchThresholdPercent: 90,
    poolInstanceIds: [],
  };

  it("keeps current account in threshold mode while both 5h and weekly windows stay below threshold", () => {
    const providers = [
      makeProvider({
        instanceId: "codex-a",
        windows: [
          {
            id: "primary",
            kind: "session",
            label: "Session",
            usedPercent: 89,
            resetsAt: "2026-11-27T15:00:00.000Z",
          },
          {
            id: "secondary",
            kind: "weekly",
            label: "Weekly",
            usedPercent: 50,
            resetsAt: "2026-12-01T12:00:00.000Z",
          },
        ],
      }),
      makeProvider({
        instanceId: "codex-b",
        windows: [
          {
            id: "primary",
            kind: "session",
            label: "Session",
            usedPercent: 5,
            resetsAt: "2026-11-27T16:00:00.000Z",
          },
          {
            id: "secondary",
            kind: "weekly",
            label: "Weekly",
            usedPercent: 10,
            resetsAt: "2026-12-01T12:00:00.000Z",
          },
        ],
      }),
    ];

    const decision = selectOptimalCodexInstance({
      providers,
      currentInstanceId: id("codex-a"),
      config: thresholdConfig,
      now: NOW,
    });

    expect(decision.shouldSwitch).toBe(false);
    expect(decision.reason).toBe("current-healthy");
    expect(decision.targetInstanceId).toBe("codex-a");
  });

  it("switches at threshold boundary (remaining <= 10%) to the account with higher bottleneck headroom", () => {
    const providers = [
      makeProvider({
        instanceId: "codex-a",
        windows: [
          {
            id: "primary",
            kind: "session",
            label: "Session",
            usedPercent: 90,
            resetsAt: "2026-11-27T15:00:00.000Z",
          },
          {
            id: "secondary",
            kind: "weekly",
            label: "Weekly",
            usedPercent: 20,
            resetsAt: "2026-12-01T12:00:00.000Z",
          },
        ],
      }),
      makeProvider({
        instanceId: "codex-b",
        windows: [
          {
            id: "primary",
            kind: "session",
            label: "Session",
            usedPercent: 5,
            resetsAt: "2026-11-27T15:00:00.000Z",
          },
          {
            id: "secondary",
            kind: "weekly",
            label: "Weekly",
            usedPercent: 60,
            resetsAt: "2026-12-01T12:00:00.000Z",
          },
        ],
      }),
      makeProvider({
        instanceId: "codex-c",
        windows: [
          {
            id: "primary",
            kind: "session",
            label: "Session",
            usedPercent: 20,
            resetsAt: "2026-11-27T15:00:00.000Z",
          },
          {
            id: "secondary",
            kind: "weekly",
            label: "Weekly",
            usedPercent: 22,
            resetsAt: "2026-12-01T12:00:00.000Z",
          },
        ],
      }),
    ];

    const decision = selectOptimalCodexInstance({
      providers,
      currentInstanceId: id("codex-a"),
      config: thresholdConfig,
      now: NOW,
    });

    // codex-b bottleneck is 40% (weekly), codex-c bottleneck is 78% (weekly).
    expect(decision.shouldSwitch).toBe(true);
    expect(decision.reason).toBe("threshold-exceeded");
    expect(decision.targetInstanceId).toBe("codex-c");
  });

  it("prefers consuming the soonest-resetting account when bottleneck headroom gap is tiny", () => {
    const providers = [
      makeProvider({
        instanceId: "codex-a",
        windows: [
          {
            id: "primary",
            kind: "session",
            label: "Session",
            usedPercent: 95,
            resetsAt: "2026-11-27T15:00:00.000Z",
          },
        ],
      }),
      makeProvider({
        instanceId: "codex-later",
        windows: [
          {
            id: "primary",
            kind: "session",
            label: "Session",
            usedPercent: 10,
            resetsAt: "2026-11-27T16:40:00.000Z",
          },
          {
            id: "secondary",
            kind: "weekly",
            label: "Weekly",
            usedPercent: 10,
            resetsAt: "2026-12-02T12:00:00.000Z",
          },
        ],
      }),
      makeProvider({
        instanceId: "codex-sooner",
        windows: [
          {
            id: "primary",
            kind: "session",
            label: "Session",
            usedPercent: 14,
            resetsAt: "2026-11-27T12:20:00.000Z",
          },
          {
            id: "secondary",
            kind: "weekly",
            label: "Weekly",
            usedPercent: 14,
            resetsAt: "2026-12-02T12:00:00.000Z",
          },
        ],
      }),
    ];

    const decision = selectOptimalCodexInstance({
      providers,
      currentInstanceId: id("codex-a"),
      config: thresholdConfig,
      now: NOW,
    });

    expect(decision.shouldSwitch).toBe(true);
    expect(decision.targetInstanceId).toBe("codex-sooner");
  });

  it("always selects the healthiest account in healthiest strategy", () => {
    const providers = [
      makeProvider({
        instanceId: "codex-a",
        windows: [
          {
            id: "primary",
            kind: "session",
            label: "Session",
            usedPercent: 45,
            resetsAt: "2026-11-27T16:00:00.000Z",
          },
          {
            id: "secondary",
            kind: "weekly",
            label: "Weekly",
            usedPercent: 40,
            resetsAt: "2026-12-01T12:00:00.000Z",
          },
        ],
      }),
      makeProvider({
        instanceId: "codex-b",
        windows: [
          {
            id: "primary",
            kind: "session",
            label: "Session",
            usedPercent: 12,
            resetsAt: "2026-11-27T16:00:00.000Z",
          },
          {
            id: "secondary",
            kind: "weekly",
            label: "Weekly",
            usedPercent: 18,
            resetsAt: "2026-12-01T12:00:00.000Z",
          },
        ],
      }),
    ];

    const decision = selectOptimalCodexInstance({
      providers,
      currentInstanceId: id("codex-a"),
      config: { ...thresholdConfig, strategy: "healthiest" },
      now: NOW,
    });

    expect(decision.shouldSwitch).toBe(true);
    expect(decision.reason).toBe("healthiest-selected");
    expect(decision.targetInstanceId).toBe("codex-b");
  });

  it("filters out exhausted, zeroSpendCap, probeFailed, and unavailable accounts", () => {
    const providers = [
      makeProvider({
        instanceId: "codex-a",
        windows: [
          {
            id: "primary",
            kind: "session",
            label: "Session",
            usedPercent: 95,
            resetsAt: "2026-11-27T15:00:00.000Z",
          },
        ],
      }),
      makeProvider({
        instanceId: "codex-exhausted",
        windows: [
          {
            id: "primary",
            kind: "session",
            label: "Session",
            usedPercent: 100,
            resetsAt: "2026-11-27T15:00:00.000Z",
          },
        ],
      }),
      makeProvider({
        instanceId: "codex-probe-failed",
        usageUnavailable: { reason: "probeFailed" },
      }),
      makeProvider({
        instanceId: "codex-zero-cap",
        zeroSpendCap: true,
      }),
      makeProvider({
        instanceId: "codex-unauth",
        authenticated: false,
      }),
      makeProvider({
        instanceId: "codex-offline",
        unavailableStatus: true,
      }),
      makeProvider({
        instanceId: "codex-healthy",
        windows: [
          {
            id: "primary",
            kind: "session",
            label: "Session",
            usedPercent: 30,
            resetsAt: "2026-11-27T15:00:00.000Z",
          },
        ],
      }),
    ];

    const decision = selectOptimalCodexInstance({
      providers,
      currentInstanceId: id("codex-a"),
      config: thresholdConfig,
      now: NOW,
    });

    expect(decision.shouldSwitch).toBe(true);
    expect(decision.targetInstanceId).toBe("codex-healthy");
  });

  it("respects per-thread lock, pool filter, and non-Codex providers", () => {
    const providers = [
      makeProvider({
        instanceId: "codex-a",
        windows: [
          {
            id: "primary",
            kind: "session",
            label: "Session",
            usedPercent: 95,
            resetsAt: "2026-11-27T15:00:00.000Z",
          },
        ],
      }),
      makeProvider({
        instanceId: "codex-b",
        windows: [
          {
            id: "primary",
            kind: "session",
            label: "Session",
            usedPercent: 10,
            resetsAt: "2026-11-27T15:00:00.000Z",
          },
        ],
      }),
      makeProvider({
        instanceId: "claude-main",
        driver: "claudeAgent",
      }),
    ];

    expect(
      selectOptimalCodexInstance({
        providers,
        currentInstanceId: id("codex-a"),
        config: thresholdConfig,
        locked: true,
        now: NOW,
      }),
    ).toMatchObject({ shouldSwitch: false, reason: "locked", targetInstanceId: "codex-a" });

    expect(
      selectOptimalCodexInstance({
        providers,
        currentInstanceId: id("codex-a"),
        config: { ...thresholdConfig, poolInstanceIds: ["codex-a"] },
        now: NOW,
      }),
    ).toMatchObject({
      shouldSwitch: false,
      reason: "already-optimal",
      targetInstanceId: "codex-a",
    });

    expect(
      selectOptimalCodexInstance({
        providers,
        currentInstanceId: id("claude-main"),
        config: thresholdConfig,
        now: NOW,
      }),
    ).toMatchObject({ shouldSwitch: false, reason: "not-codex", targetInstanceId: "claude-main" });
  });

  it("prevents infinite loops during runtime usage_limit failover via excludeInstanceIds", () => {
    const providers = [
      makeProvider({
        instanceId: "codex-a",
        windows: [
          {
            id: "primary",
            kind: "session",
            label: "Session",
            usedPercent: 10,
            resetsAt: "2026-11-27T15:00:00.000Z",
          },
        ],
      }),
      makeProvider({
        instanceId: "codex-b",
        windows: [
          {
            id: "primary",
            kind: "session",
            label: "Session",
            usedPercent: 20,
            resetsAt: "2026-11-27T15:00:00.000Z",
          },
        ],
      }),
    ];

    const firstHop = selectOptimalCodexInstance({
      providers,
      currentInstanceId: id("codex-a"),
      config: thresholdConfig,
      excludeInstanceIds: [id("codex-a")],
      forceSwitch: true,
      now: NOW,
    });
    expect(firstHop).toMatchObject({
      shouldSwitch: true,
      reason: "forced-switch",
      targetInstanceId: "codex-b",
    });

    const secondHop = selectOptimalCodexInstance({
      providers,
      currentInstanceId: id("codex-b"),
      config: thresholdConfig,
      excludeInstanceIds: [id("codex-a"), id("codex-b")],
      forceSwitch: true,
      now: NOW,
    });
    expect(secondHop).toMatchObject({
      shouldSwitch: false,
      reason: "no-better-candidate",
      targetInstanceId: null,
    });
  });

  it("treats past reset timestamps as refilled quota", () => {
    const health = evaluateCodexAccountHealth(
      makeProvider({
        instanceId: "codex-reset",
        windows: [
          {
            id: "primary",
            kind: "session",
            label: "Session",
            usedPercent: 100,
            resetsAt: "2026-11-27T11:50:00.000Z",
          },
          {
            id: "secondary",
            kind: "weekly",
            label: "Weekly",
            usedPercent: 30,
            resetsAt: "2026-12-01T12:00:00.000Z",
          },
        ],
      }),
      90,
      NOW,
    );
    expect(health.exhausted).toBe(false);
    expect(health.session?.remainingPercent).toBe(100);
    expect(health.bottleneckRemainingPercent).toBe(70);
    expect(health.healthyForThreshold).toBe(true);
  });

  it("preserves compatible model and options when switching, or falls back to target default", () => {
    const source: ModelSelection = {
      instanceId: id("codex-a"),
      model: "gpt-5.4",
      options: [{ id: "reasoningEffort", value: "high" }],
    };
    const sameModelTarget = makeProvider({
      instanceId: "codex-b",
      models: [{ slug: "gpt-5.4", isDefault: true }],
    });
    expect(resolveCodexSwitchedModelSelection(source, sameModelTarget, id("codex-b"))).toEqual({
      ...source,
      instanceId: "codex-b",
    });

    const differentModelTarget = makeProvider({
      instanceId: "codex-c",
      models: [
        { slug: "gpt-5.3-codex", isDefault: false },
        { slug: "gpt-5.5", isDefault: true },
      ],
    });
    expect(resolveCodexSwitchedModelSelection(source, differentModelTarget, id("codex-c"))).toEqual(
      {
        instanceId: "codex-c",
        model: "gpt-5.5",
      },
    );
  });

  it("detects when a failed run is superseded by server providerFallback or a newer run", () => {
    const failedRun = {
      id: RunId.make("run:1"),
      ordinal: 1,
      status: "failed",
      startedAt: "2026-11-27T11:58:00.000Z",
      completedAt: "2026-11-27T11:59:00.000Z",
    } as unknown as OrchestrationV2Run;
    const queuedFallbackRun = {
      id: RunId.make("run:2"),
      ordinal: 2,
      status: "queued",
      providerFallbackOfRunId: failedRun.id,
      startedAt: null,
      completedAt: null,
    } as unknown as OrchestrationV2Run;
    const preStartCancelledRun = {
      id: RunId.make("run:3"),
      ordinal: 2,
      status: "cancelled",
      startedAt: null,
      completedAt: "2026-11-27T11:59:30.000Z",
    } as unknown as OrchestrationV2Run;
    const runningFollowUp = {
      id: RunId.make("run:4"),
      ordinal: 2,
      status: "running",
      startedAt: "2026-11-27T11:59:30.000Z",
      completedAt: null,
    } as unknown as OrchestrationV2Run;

    expect(hasCodexRunBeenSuperseded([failedRun], failedRun.id)).toBe(false);
    expect(hasCodexRunBeenSuperseded([failedRun, preStartCancelledRun], failedRun.id)).toBe(false);
    expect(hasCodexRunBeenSuperseded([failedRun, queuedFallbackRun], failedRun.id)).toBe(true);
    expect(hasCodexRunBeenSuperseded([failedRun, runningFollowUp], failedRun.id)).toBe(true);
  });
});
