import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import {
  __resetPetPreferencesCacheForTests,
  ALL_PET_IDS,
  DEFAULT_PET_PREFERENCES,
  derivePetSessionActivity,
  getPetPreferencesSnapshot,
  parsePetPreferences,
  PET_PREFERENCES_STORAGE_KEY,
  resetPetPreferences,
  resolveOnDutyPetId,
  resolvePetFaction,
  sanitizePetPreferences,
  setEnabledPets,
  setPetMotionMode,
  setPixelPetEnabled,
  togglePetEnabled,
  type PetThreadActivityInput,
} from "./petPreferences";
import {
  MICRO_EFFECT_SPRITES,
  PET_SPRITE_HEIGHT,
  PET_SPRITE_WIDTH,
  PET_SPRITES,
  type PetPose,
} from "./petSprites";

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
  };
}

function makeThread(overrides: Partial<PetThreadActivityInput> = {}): PetThreadActivityInput {
  return {
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    pendingSubagentRequest: null,
    hasActionableProposedPlan: false,
    interactionMode: "default",
    pendingBackgroundTasks: [],
    settledOverride: null,
    latestRun: null,
    runtime: null,
    ...overrides,
  };
}

const originalLocalStorage = globalThis.localStorage;

beforeEach(() => {
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: createMemoryStorage(),
  });
  __resetPetPreferencesCacheForTests();
});

afterEach(() => {
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: originalLocalStorage,
  });
  __resetPetPreferencesCacheForTests();
});

describe("petPreferences", () => {
  it("returns default preferences when storage is empty or corrupted", () => {
    expect(getPetPreferencesSnapshot()).toEqual(DEFAULT_PET_PREFERENCES);
    expect(parsePetPreferences(null)).toEqual(DEFAULT_PET_PREFERENCES);
    expect(parsePetPreferences("")).toEqual(DEFAULT_PET_PREFERENCES);
    expect(parsePetPreferences("{not-valid-json")).toEqual(DEFAULT_PET_PREFERENCES);
    expect(
      parsePetPreferences(JSON.stringify({ mode: "turbo", enabledPets: ["unknown"] })),
    ).toEqual(DEFAULT_PET_PREFERENCES);
  });

  it("remembers lastActiveMode and preserves quiet mode across setPixelPetEnabled toggles", () => {
    expect(getPetPreferencesSnapshot().lastActiveMode).toBe("vivid");

    setPetMotionMode("quiet");
    expect(getPetPreferencesSnapshot()).toMatchObject({
      mode: "quiet",
      lastActiveMode: "quiet",
    });

    // Disabling keeps lastActiveMode="quiet".
    setPixelPetEnabled(false);
    expect(getPetPreferencesSnapshot()).toMatchObject({
      mode: "off",
      lastActiveMode: "quiet",
    });
    expect(JSON.parse(localStorage.getItem(PET_PREFERENCES_STORAGE_KEY) ?? "{}")).toMatchObject({
      mode: "off",
      lastActiveMode: "quiet",
    });

    // Re-enabling restores "quiet" instead of resetting to "vivid".
    setPixelPetEnabled(true);
    expect(getPetPreferencesSnapshot()).toMatchObject({
      mode: "quiet",
      lastActiveMode: "quiet",
    });

    // Switching back to vivid updates lastActiveMode too.
    setPetMotionMode("vivid");
    setPetMotionMode("off");
    expect(getPetPreferencesSnapshot()).toMatchObject({
      mode: "off",
      lastActiveMode: "vivid",
    });
    setPixelPetEnabled(true);
    expect(getPetPreferencesSnapshot()).toMatchObject({
      mode: "vivid",
      lastActiveMode: "vivid",
    });
  });

  it("migrates legacy pet IDs (crab/dragon/whale) smoothly and deduplicates entries", () => {
    expect(
      sanitizePetPreferences({
        mode: "lively",
        enabledPets: ["crab", "cat", "dragon", "whale"],
      }),
    ).toEqual({
      mode: "vivid",
      lastActiveMode: "vivid",
      enabledPets: ["fox", "cat", "owl", "penguin"],
    });

    expect(
      parsePetPreferences(
        JSON.stringify({
          mode: "off",
          lastActiveMode: "quiet",
          enabledPets: ["crab", "fox", "whale", "penguin", "dragon"],
        }),
      ),
    ).toEqual({
      mode: "off",
      lastActiveMode: "quiet",
      enabledPets: ["fox", "penguin", "owl"],
    });

    // Legacy stored data without lastActiveMode derives it from active quiet mode.
    expect(
      parsePetPreferences(
        JSON.stringify({
          mode: "quiet",
          enabledPets: ["dragon"],
        }),
      ),
    ).toEqual({
      mode: "quiet",
      lastActiveMode: "quiet",
      enabledPets: ["owl"],
    });
  });

  it("persists pet roster toggles and keeps at least 1 enabled pet", () => {
    togglePetEnabled("penguin");
    togglePetEnabled("owl");
    togglePetEnabled("cat");
    expect(getPetPreferencesSnapshot().enabledPets).toEqual(["fox"]);

    // Attempting to uncheck the final remaining pet keeps it enabled.
    togglePetEnabled("fox");
    expect(getPetPreferencesSnapshot().enabledPets).toEqual(["fox"]);

    // Re-enabling preserves canonical ordering.
    togglePetEnabled("penguin");
    expect(getPetPreferencesSnapshot().enabledPets).toEqual(["fox", "penguin"]);

    setEnabledPets(["cat", "cat", "owl"]);
    expect(getPetPreferencesSnapshot().enabledPets).toEqual(["cat", "owl"]);

    resetPetPreferences();
    expect(getPetPreferencesSnapshot()).toEqual(DEFAULT_PET_PREFERENCES);
  });
});

describe("resolvePetFaction and derivePetSessionActivity", () => {
  it("maps provider and model names to the four original pet factions", () => {
    expect(resolvePetFaction({ provider: "claudeAgent", model: "claude-opus-4-6" })).toBe("fox");
    expect(
      resolvePetFaction({ provider: "antigravity", model: "gemini-pro-orchestrator-neon" }),
    ).toBe("cat");
    expect(resolvePetFaction({ provider: "codex", model: "gpt-6.2-sol" })).toBe("owl");
    expect(resolvePetFaction({ provider: "opencode", model: "deepseek-r1" })).toBe("penguin");
    expect(resolvePetFaction({ provider: "opencode", model: "claude-sonnet-4" })).toBe("fox");
    expect(resolvePetFaction({ provider: "cursor", model: "gemini-2.5-pro" })).toBe("cat");
    expect(resolvePetFaction({ provider: "custom", model: "my-local-model" })).toBe("penguin");

    expect(resolveOnDutyPetId("owl", ["fox", "cat"])).toBe("fox");
    expect(resolveOnDutyPetId("cat", ["fox", "cat"])).toBe("cat");
  });

  it("derives approval, running, error, and idle states from live session state", () => {
    expect(
      derivePetSessionActivity({
        phase: "running",
        isSendBusy: false,
        pendingApprovalCount: 1,
        pendingUserInputCount: 0,
      }),
    ).toBe("approval");

    expect(
      derivePetSessionActivity({
        phase: "ready",
        isSendBusy: false,
        pendingApprovalCount: 0,
        pendingUserInputCount: 0,
        activeThread: makeThread({
          interactionMode: "plan",
          hasActionableProposedPlan: true,
        }),
      }),
    ).toBe("approval");

    expect(
      derivePetSessionActivity({
        phase: "running",
        isSendBusy: false,
        pendingApprovalCount: 0,
        pendingUserInputCount: 0,
      }),
    ).toBe("running");

    expect(
      derivePetSessionActivity({
        phase: "ready",
        isSendBusy: false,
        pendingApprovalCount: 0,
        pendingUserInputCount: 0,
        activeThread: makeThread({
          latestRun: {
            runId: "run-1" as never,
            status: "failed",
            requestedAt: null,
            startedAt: null,
            completedAt: null,
            assistantMessageId: null,
          },
        }),
      }),
    ).toBe("error");

    expect(
      derivePetSessionActivity({
        phase: "ready",
        isSendBusy: false,
        pendingApprovalCount: 0,
        pendingUserInputCount: 0,
        activeThread: makeThread({
          settledOverride: "settled",
          latestRun: {
            runId: "run-2" as never,
            status: "failed",
            requestedAt: null,
            startedAt: null,
            completedAt: null,
            assistantMessageId: null,
          },
        }),
      }),
    ).toBe("idle");
  });
});

describe("petSprites", () => {
  it("defines every original pet pose as an exact 16x10 discrete pixel matrix without trademark colors", () => {
    const requiredPoses: readonly PetPose[] = [
      "idle",
      "blink",
      "walkA",
      "walkB",
      "workA",
      "workB",
      "sleep",
      "cheer",
      "angry",
      "petted",
      "dragged",
      "approval",
    ];

    for (const petId of ALL_PET_IDS) {
      const sheet = PET_SPRITES[petId];
      for (const color of Object.values(sheet.palette)) {
        expect(color.toUpperCase()).not.toBe("#D97757");
      }
      for (const pose of requiredPoses) {
        const matrix = sheet.poses[pose];
        expect(matrix).toHaveLength(PET_SPRITE_HEIGHT);
        for (const row of matrix) {
          expect(row).toHaveLength(PET_SPRITE_WIDTH);
          for (const pixel of row) {
            if (pixel !== ".") {
              expect(sheet.palette[pixel]).toBeDefined();
            }
          }
        }
      }
    }

    for (const effect of Object.values(MICRO_EFFECT_SPRITES)) {
      expect(effect.matrix).toHaveLength(effect.height);
      for (const row of effect.matrix) {
        expect(row).toHaveLength(effect.width);
        for (const pixel of row) {
          if (pixel !== ".") {
            expect(effect.palette[pixel]).toBeDefined();
          }
        }
      }
    }
  });
});
