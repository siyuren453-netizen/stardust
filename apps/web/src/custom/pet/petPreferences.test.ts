import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import {
  CELEBRATE_DURATION_MS,
  IDLE_SLEEP_MS,
  MAX_STACK_LAYERS,
  PixelPetEngine,
  resolveEffectiveMotionMode,
} from "./petEngine";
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
  setEnabledPets,
  setPetMotionMode,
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

  it("persists mode changes and enforces keeping 1 to 4 enabled pets", () => {
    setPetMotionMode("quiet");
    expect(getPetPreferencesSnapshot().mode).toBe("quiet");
    expect(JSON.parse(localStorage.getItem(PET_PREFERENCES_STORAGE_KEY) ?? "{}")).toMatchObject({
      mode: "quiet",
    });

    togglePetEnabled("whale");
    togglePetEnabled("dragon");
    togglePetEnabled("cat");
    expect(getPetPreferencesSnapshot().enabledPets).toEqual(["crab"]);

    // Attempting to uncheck the final remaining pet keeps it enabled.
    togglePetEnabled("crab");
    expect(getPetPreferencesSnapshot().enabledPets).toEqual(["crab"]);

    // Re-enabling preserves canonical ordering.
    togglePetEnabled("whale");
    expect(getPetPreferencesSnapshot().enabledPets).toEqual(["crab", "whale"]);

    setEnabledPets(["cat", "cat", "dragon"]);
    expect(getPetPreferencesSnapshot().enabledPets).toEqual(["cat", "dragon"]);

    resetPetPreferences();
    expect(getPetPreferencesSnapshot()).toEqual(DEFAULT_PET_PREFERENCES);
  });
});

describe("resolvePetFaction and derivePetSessionActivity", () => {
  it("maps provider and model names to the four original pet factions", () => {
    expect(resolvePetFaction({ provider: "claudeAgent", model: "claude-opus-4-6" })).toBe("crab");
    expect(
      resolvePetFaction({ provider: "antigravity", model: "gemini-pro-orchestrator-neon" }),
    ).toBe("cat");
    expect(resolvePetFaction({ provider: "codex", model: "gpt-6.2-sol" })).toBe("dragon");
    expect(resolvePetFaction({ provider: "opencode", model: "deepseek-r1" })).toBe("whale");
    expect(resolvePetFaction({ provider: "opencode", model: "claude-sonnet-4" })).toBe("crab");
    expect(resolvePetFaction({ provider: "cursor", model: "gemini-2.5-pro" })).toBe("cat");
    expect(resolvePetFaction({ provider: "custom", model: "my-local-model" })).toBe("whale");

    expect(resolveOnDutyPetId("dragon", ["crab", "cat"])).toBe("crab");
    expect(resolveOnDutyPetId("cat", ["crab", "cat"])).toBe("cat");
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
  it("defines every original pet pose as an exact 16x10 discrete pixel matrix", () => {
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

describe("PixelPetEngine interactions and GPU power guardrails", () => {
  it("sleeps after 45s of inactivity and stops animation frames at 0fps", () => {
    const engine = new PixelPetEngine(1_000);
    engine.sync(
      {
        enabledPets: ALL_PET_IDS,
        factionPetId: "crab",
        sessionActivity: "idle",
        threadKey: "thread-1",
        latestRunStatus: null,
        mode: "vivid",
        reducedMotion: false,
        stageWidth: 600,
      },
      1_000,
    );

    expect(engine.isAsleep(1_000)).toBe(false);
    expect(engine.needsAnimationFrame(1_000)).toBe(false);

    const sleepAt = 1_000 + IDLE_SLEEP_MS;
    engine.step(sleepAt);
    expect(engine.isAsleep(sleepAt)).toBe(true);
    expect(engine.needsAnimationFrame(sleepAt)).toBe(false);
    expect(engine.nextWakeDelayMs(sleepAt)).toBeNull();

    const crab = engine.getActor("crab")!;
    const sleepPose = engine.resolveActorPose(crab, sleepAt);
    expect(sleepPose.pose).toBe("sleep");
    expect(sleepPose.showSleepZzz).toBe(true);
  });

  it("never schedules rAF in quiet mode, off mode, or prefers-reduced-motion", () => {
    expect(resolveEffectiveMotionMode("vivid", true)).toBe("quiet");
    expect(resolveEffectiveMotionMode("off", false)).toBe("off");

    const engine = new PixelPetEngine(1_000);
    engine.sync(
      {
        enabledPets: ALL_PET_IDS,
        factionPetId: "cat",
        sessionActivity: "running",
        threadKey: "thread-1",
        latestRunStatus: null,
        mode: "quiet",
        reducedMotion: false,
        stageWidth: 520,
      },
      1_000,
    );
    expect(engine.needsAnimationFrame(1_000)).toBe(false);

    engine.sync(
      {
        enabledPets: ALL_PET_IDS,
        factionPetId: "cat",
        sessionActivity: "running",
        threadKey: "thread-1",
        latestRunStatus: null,
        mode: "vivid",
        reducedMotion: true,
        stageWidth: 520,
      },
      2_000,
    );
    expect(engine.needsAnimationFrame(2_000)).toBe(false);

    engine.sync(
      {
        enabledPets: ALL_PET_IDS,
        factionPetId: "cat",
        sessionActivity: "idle",
        threadKey: "thread-1",
        latestRunStatus: null,
        mode: "off",
        reducedMotion: false,
        stageWidth: 520,
      },
      3_000,
    );
    expect(engine.needsAnimationFrame(3_000)).toBe(false);
    expect(engine.nextWakeDelayMs(3_000)).toBeNull();
  });

  it("celebrates for 2.5s on same-thread completion and handles model handoff", () => {
    const engine = new PixelPetEngine(1_000);
    engine.sync(
      {
        enabledPets: ALL_PET_IDS,
        factionPetId: "dragon",
        sessionActivity: "running",
        threadKey: "thread-a",
        latestRunStatus: "running",
        mode: "vivid",
        reducedMotion: false,
        stageWidth: 600,
      },
      1_000,
    );
    expect(engine.needsAnimationFrame(1_000)).toBe(true);

    // Same thread finishes cleanly -> celebrates for 2.5s.
    engine.sync(
      {
        enabledPets: ALL_PET_IDS,
        factionPetId: "dragon",
        sessionActivity: "idle",
        threadKey: "thread-a",
        latestRunStatus: "completed",
        mode: "vivid",
        reducedMotion: false,
        stageWidth: 600,
      },
      5_000,
    );
    expect(engine.isCelebrating(5_500)).toBe(true);
    expect(engine.resolveActorPose(engine.getActor("dragon")!, 5_500).pose).toBe("cheer");
    expect(engine.isCelebrating(5_000 + CELEBRATE_DURATION_MS + 10)).toBe(false);

    // Model switch from dragon -> whale triggers handoff reaction.
    engine.sync(
      {
        enabledPets: ALL_PET_IDS,
        factionPetId: "whale",
        sessionActivity: "idle",
        threadKey: "thread-a",
        latestRunStatus: "completed",
        mode: "vivid",
        reducedMotion: false,
        stageWidth: 600,
      },
      9_000,
    );
    expect(engine.getOnDutyPetId()).toBe("whale");
    expect(engine.getActor("whale")?.reaction).toBe("handoffIn");
    expect(engine.getActor("dragon")?.reaction).toBe("handoffOut");
    expect(engine.getActiveBubble(9_100)?.copyKey).toBe("Bubble handoff");
  });

  it("supports 4-poke sulking, head petting, treat calming, and 4-layer stacking", () => {
    const engine = new PixelPetEngine(1_000);
    engine.sync(
      {
        enabledPets: ALL_PET_IDS,
        factionPetId: "crab",
        sessionActivity: "idle",
        threadKey: "thread-1",
        latestRunStatus: null,
        mode: "vivid",
        reducedMotion: false,
        stageWidth: 600,
      },
      1_000,
    );

    engine.pokePet("crab", 1_500);
    expect(engine.getActor("crab")?.reaction).toBe("poke1");
    engine.pokePet("crab", 2_000);
    expect(engine.getActor("crab")?.reaction).toBe("poke2");
    engine.pokePet("crab", 2_500);
    expect(engine.getActor("crab")?.reaction).toBe("poke3");
    engine.pokePet("crab", 3_000);
    expect(engine.getActor("crab")?.reaction).toBe("angry");
    expect(engine.resolveActorPose(engine.getActor("crab")!, 3_100).showAngerMark).toBe(true);

    // Feeding donut calms an angry pet immediately.
    engine.feedPet("crab", "donut", 3_500);
    expect(engine.getActor("crab")?.reaction).toBe("donut");
    expect(engine.getActiveBubble(3_600)?.copyKey).toBe("Bubble calmed");

    // Long-press petting produces petted state.
    engine.petHead("cat", 4_000);
    expect(engine.getActor("cat")?.reaction).toBe("petted");

    // Stack cat -> dragon -> whale onto crab to reach 4 layers.
    const crabX = engine.getActor("crab")!.x;
    for (const id of ["cat", "dragon", "whale"] as const) {
      engine.startDrag(id, 5_000);
      engine.moveDrag(id, crabX + 4, 40, 5_050);
      engine.endDrag(id, 5_100);
    }

    expect(engine.getStackDepth("crab")).toBe(1);
    expect(engine.getStackDepth("cat")).toBe(2);
    expect(engine.getStackDepth("dragon")).toBe(3);
    expect(engine.getStackDepth("whale")).toBe(MAX_STACK_LAYERS);

    // Dragging a base pet detaches pets above it cleanly.
    engine.startDrag("crab", 6_000);
    expect(engine.getActor("cat")?.stackedOnId).toBeNull();
    engine.endDrag("crab", 6_100);
  });
});
