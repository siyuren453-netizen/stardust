import { describe, expect, it } from "vite-plus/test";

import {
  ALL_PET_IDS,
  DEFAULT_PET_PREFERENCES,
  PET_SPRITE_WIDTH,
  PET_SPRITE_HEIGHT,
  PET_SPRITES,
  MICRO_EFFECT_SPRITES,
  MOBILE_PET_LAYOUT,
  getPetSpriteColorPaths,
  getMicroEffectColorPaths,
  sanitizePetPreferences,
  derivePetSessionActivity,
  resolvePetFaction,
  PET_METADATA,
  ATTENTION_BURST_DURATION_MS,
  BUBBLE_MAX_WIDTH_PX,
  CELEBRATE_DURATION_MS,
  clampBubbleX,
  ERROR_BURST_DURATION_MS,
  IDLE_SLEEP_MS,
  MAX_STACK_LAYERS,
  PET_HEIGHT_PX,
  PixelPetEngine,
  resolveEffectiveMotionMode,
  STROLL_MAX_DURATION_MS,
  WORKING_BURST_DURATION_MS,
  type PetEngineSyncInput,
} from "@t3tools/shared/custom/pixel-pet";

function makeSyncInput(overrides: Partial<PetEngineSyncInput> = {}): PetEngineSyncInput {
  return {
    enabledPets: ALL_PET_IDS,
    factionPetId: "fox",
    sessionActivity: "idle",
    threadKey: "thread-1",
    latestRunStatus: null,
    mode: "vivid",
    reducedMotion: false,
    stageWidth: 600,
    ...overrides,
  };
}

describe("PixelPetEngine zero-continuous-repaint guardrails", () => {
  it("reports needsAnimation=false in off, quiet, reduced-motion, and sleeping states", () => {
    expect(resolveEffectiveMotionMode("vivid", true)).toBe("quiet");
    expect(resolveEffectiveMotionMode("off", false)).toBe("off");

    const engine = new PixelPetEngine(1_000);
    engine.sync(makeSyncInput({ sessionActivity: "running", mode: "off" }), 1_000);
    expect(engine.needsAnimation(1_000)).toBe(false);
    expect(engine.nextWakeDelayMs(1_000)).toBeNull();

    engine.sync(makeSyncInput({ sessionActivity: "running", mode: "quiet" }), 2_000);
    expect(engine.needsAnimation(2_000)).toBe(false);

    engine.sync(
      makeSyncInput({ sessionActivity: "approval", mode: "vivid", reducedMotion: true }),
      3_000,
    );
    expect(engine.needsAnimation(3_000)).toBe(false);

    const sleepEngine = new PixelPetEngine(1_000);
    sleepEngine.sync(makeSyncInput({ sessionActivity: "idle", mode: "vivid" }), 1_000);
    const sleepAt = 1_000 + IDLE_SLEEP_MS;
    sleepEngine.step(sleepAt);
    expect(sleepEngine.isAsleep(sleepAt)).toBe(true);
    expect(sleepEngine.needsAnimation(sleepAt)).toBe(false);
    expect(sleepEngine.nextWakeDelayMs(sleepAt)).toBeNull();

    const fox = sleepEngine.getActor("fox")!;
    const sleepPose = sleepEngine.resolveActorPose(fox, sleepAt);
    expect(sleepPose.pose).toBe("sleep");
    expect(sleepPose.showSleepZzz).toBe(true);
  });

  it("stops working, attention, and error burst animations automatically after bounded durations", () => {
    const engine = new PixelPetEngine(1_000);
    engine.sync(makeSyncInput({ sessionActivity: "idle" }), 1_000);

    // 1. Working state: animates for WORKING_BURST_DURATION_MS then settles to static workA at 0fps.
    engine.sync(
      makeSyncInput({
        sessionActivity: "running",
        factionPetId: "owl",
        latestRunStatus: "running",
      }),
      2_000,
    );
    expect(engine.needsAnimation(2_100)).toBe(true);
    const afterWorkBurst = 2_000 + WORKING_BURST_DURATION_MS + 10;
    engine.step(afterWorkBurst);
    expect(engine.needsAnimation(afterWorkBurst)).toBe(false);
    expect(engine.nextWakeDelayMs(afterWorkBurst)).toBeNull();
    const settledWorkPose = engine.resolveActorPose(engine.getActor("owl")!, afterWorkBurst);
    expect(settledWorkPose.pose).toBe("workA");
    expect(settledWorkPose.jumpPx).toBe(0);

    // 2. Attention (approval) state: animates for ATTENTION_BURST_DURATION_MS then settles statically.
    engine.sync(makeSyncInput({ sessionActivity: "approval", factionPetId: "owl" }), 10_000);
    expect(engine.needsAnimation(10_100)).toBe(true);
    const afterAttentionBurst = 10_000 + ATTENTION_BURST_DURATION_MS + 10;
    engine.step(afterAttentionBurst);
    expect(engine.needsAnimation(afterAttentionBurst)).toBe(false);
    expect(engine.nextWakeDelayMs(afterAttentionBurst)).toBeNull();
    const settledApprovalPose = engine.resolveActorPose(
      engine.getActor("owl")!,
      afterAttentionBurst,
    );
    expect(settledApprovalPose.pose).toBe("approval");
    expect(settledApprovalPose.jumpPx).toBe(0);
    expect(settledApprovalPose.showQuestionSign).toBe(true);

    // 3. Error state: animates for ERROR_BURST_DURATION_MS then settles statically at 0fps.
    engine.sync(
      makeSyncInput({ sessionActivity: "error", factionPetId: "owl", latestRunStatus: "failed" }),
      20_000,
    );
    expect(engine.needsAnimation(20_100)).toBe(true);
    const afterErrorBurst = 20_000 + ERROR_BURST_DURATION_MS + 10;
    engine.step(afterErrorBurst);
    expect(engine.needsAnimation(afterErrorBurst)).toBe(false);
    expect(engine.nextWakeDelayMs(afterErrorBurst)).toBeNull();
    const settledErrorPose = engine.resolveActorPose(engine.getActor("owl")!, afterErrorBurst);
    expect(settledErrorPose.pose).toBe("angry");
    expect(settledErrorPose.jumpPx).toBe(0);
    expect(settledErrorPose.showAngerMark).toBe(true);
  });

  it("caps idle stroll duration and returns to 0fps once stroll completes or times out", () => {
    const engine = new PixelPetEngine(1_000);
    engine.sync(makeSyncInput({ sessionActivity: "idle" }), 1_000);

    // Advance in discrete jumps until at least one pet starts strolling before idle sleep.
    let strollStartedAt: number | null = null;
    for (let t = 4_000; t < 44_000; t += 1_000) {
      engine.step(t);
      const anyStrolling = ALL_PET_IDS.some((id) => engine.getActor(id)?.targetX !== null);
      if (anyStrolling) {
        strollStartedAt = t;
        break;
      }
    }

    expect(strollStartedAt).not.toBeNull();
    expect(engine.needsAnimation(strollStartedAt!)).toBe(true);

    const afterStrollCap = strollStartedAt! + STROLL_MAX_DURATION_MS + 100;
    engine.step(afterStrollCap);
    for (const id of ALL_PET_IDS) {
      expect(engine.getActor(id)?.targetX).toBeNull();
    }
    expect(engine.needsAnimation(afterStrollCap)).toBe(false);
  });
});

describe("PixelPetEngine interactions, stacking order, and bubble clamping", () => {
  it("celebrates on clean same-thread completion and handles model handoff", () => {
    const engine = new PixelPetEngine(1_000);
    engine.sync(
      makeSyncInput({
        factionPetId: "owl",
        sessionActivity: "running",
        threadKey: "thread-a",
        latestRunStatus: "running",
      }),
      1_000,
    );

    engine.sync(
      makeSyncInput({
        factionPetId: "owl",
        sessionActivity: "idle",
        threadKey: "thread-a",
        latestRunStatus: "completed",
      }),
      5_000,
    );
    expect(engine.isCelebrating(5_500)).toBe(true);
    expect(engine.resolveActorPose(engine.getActor("owl")!, 5_500).pose).toBe("cheer");

    const afterCelebrate = 5_000 + CELEBRATE_DURATION_MS + 1_200;
    engine.step(afterCelebrate);
    expect(engine.isCelebrating(afterCelebrate)).toBe(false);
    expect(engine.needsAnimation(afterCelebrate)).toBe(false);

    // Switching faction triggers handoff reaction.
    engine.sync(
      makeSyncInput({
        factionPetId: "penguin",
        sessionActivity: "idle",
        threadKey: "thread-a",
        latestRunStatus: "completed",
      }),
      10_000,
    );
    expect(engine.getOnDutyPetId()).toBe("penguin");
    expect(engine.getActor("penguin")?.reaction).toBe("handoffIn");
    expect(engine.getActor("owl")?.reaction).toBe("handoffOut");
    expect(engine.getActiveBubble(10_100)?.copyKey).toBe("Bubble handoff");
  });

  it("supports 4-poke sulking, petting, treat calming, and bounded sulk animation", () => {
    const engine = new PixelPetEngine(1_000);
    engine.sync(makeSyncInput(), 1_000);

    engine.pokePet("fox", 1_500);
    expect(engine.getActor("fox")?.reaction).toBe("poke1");
    engine.pokePet("fox", 2_000);
    expect(engine.getActor("fox")?.reaction).toBe("poke2");
    engine.pokePet("fox", 2_500);
    expect(engine.getActor("fox")?.reaction).toBe("poke3");
    engine.pokePet("fox", 3_000);
    expect(engine.getActor("fox")?.reaction).toBe("angry");
    expect(engine.resolveActorPose(engine.getActor("fox")!, 3_100).showAngerMark).toBe(true);

    // Sulk animation stops after a short burst even while the pet keeps its sulking pose.
    engine.step(6_000);
    expect(engine.getActor("fox")?.reaction).toBe("angry");
    expect(engine.needsAnimation(6_000)).toBe(false);

    engine.feedPet("fox", "donut", 6_500);
    expect(engine.getActor("fox")?.reaction).toBe("donut");
    expect(engine.getActiveBubble(6_600)?.copyKey).toBe("Bubble calmed");

    engine.petHead("cat", 7_000);
    expect(engine.getActor("cat")?.reaction).toBe("petted");
  });

  it("orders hitboxes and zIndex by stackLevel so top stacked pets always win hit-testing", () => {
    const engine = new PixelPetEngine(1_000);
    engine.sync(makeSyncInput(), 1_000);

    const foxX = engine.getActor("fox")!.x;
    for (const id of ["cat", "owl", "penguin"] as const) {
      engine.startDrag(id, 5_000);
      engine.moveDrag(id, foxX + 4, 40, 5_050);
      engine.endDrag(id, 5_100);
    }

    expect(engine.getStackDepth("fox")).toBe(1);
    expect(engine.getStackDepth("cat")).toBe(2);
    expect(engine.getStackDepth("owl")).toBe(3);
    expect(engine.getStackDepth("penguin")).toBe(MAX_STACK_LAYERS);

    const hitboxes = engine.getHitboxRects(5_100);
    expect(hitboxes.map((rect) => rect.id)).toEqual(["fox", "cat", "owl", "penguin"]);
    expect(hitboxes.map((rect) => rect.stackLevel)).toEqual([0, 1, 2, 3]);
    expect(hitboxes.map((rect) => rect.zIndex)).toEqual([10, 11, 12, 13]);

    // Dragging a pet lifts its zIndex above every stacked layer.
    engine.startDrag("fox", 6_000);
    expect(engine.getActor("cat")?.stackedOnId).toBeNull();
    const draggingHitboxes = engine.getHitboxRects(6_000);
    const foxRect = draggingHitboxes.at(-1)!;
    expect(foxRect.id).toBe("fox");
    expect(foxRect.dragging).toBe(true);
    expect(foxRect.zIndex).toBeGreaterThan(13);
    engine.endDrag("fox", 6_100);
  });

  it("moves the hitbox with the sprite on each frame of a reaction", () => {
    const engine = new PixelPetEngine(1_000);
    engine.sync(makeSyncInput({ enabledPets: ["fox"] }), 1_000);
    engine.pokePet("fox", 1_200);
    const baseline = engine.getActor("fox")!.y - PET_HEIGHT_PX;
    expect(engine.getHitboxRects(1_200)[0]!.y).toBe(baseline - 4);
    expect(engine.getHitboxRects(1_350)[0]!.y).toBe(baseline - 1);
  });

  it("clamps bubble horizontal position within the stage for edge pets and narrow widths", () => {
    const halfMax = BUBBLE_MAX_WIDTH_PX / 2;

    // Wide stage: left and right edge bubbles never overflow outside [0, stageWidth].
    const leftClamped = clampBubbleX(12, 560);
    expect(leftClamped - halfMax).toBeGreaterThanOrEqual(0);

    const rightClamped = clampBubbleX(548, 560);
    expect(rightClamped + halfMax).toBeLessThanOrEqual(560);

    // Narrow stage (< 180px + padding): bubble centers inside the stage.
    expect(clampBubbleX(8, 160)).toBe(80);
    expect(clampBubbleX(152, 160)).toBe(80);

    // Engine bubbles produced near the left edge stay clamped to stage bounds.
    const engine = new PixelPetEngine(1_000);
    engine.sync(makeSyncInput({ stageWidth: 320 }), 1_000);
    engine.startDrag("fox", 1_100);
    engine.moveDrag("fox", 0, 122, 1_120);
    engine.endDrag("fox", 1_150);
    engine.pokePet("fox", 1_200);

    const bubble = engine.getActiveBubble(1_250);
    expect(bubble).not.toBeNull();
    expect(bubble!.x - halfMax).toBeGreaterThanOrEqual(0);
    expect(bubble!.x + halfMax).toBeLessThanOrEqual(320);
  });
});

it("uses the phone stage geometry and emits thinking sparks only for the active pet", () => {
  const engine = new PixelPetEngine(0, MOBILE_PET_LAYOUT);
  const sessionActivity = derivePetSessionActivity({ isThinking: true, isRunning: true });
  engine.sync(makeSyncInput({ sessionActivity, stageWidth: 300 }), 0);
  engine.step(1500);
  const snapshot = engine.getSnapshot(1500);
  expect(snapshot.stageHeight).toBe(68);
  expect(
    snapshot.actors.filter((actor) => actor.showThinkingSpark).map((actor) => actor.id),
  ).toEqual(["fox"]);
  expect(snapshot.actors[0]).toMatchObject({ width: 40, height: 25 });
  expect(snapshot.particles.some((particle) => particle.kind === "spark")).toBe(true);
  expect(derivePetSessionActivity({ hasPendingApproval: true, isThinking: true })).toBe("approval");
});

it("resolves old skins and produces mirrored paths from the same palettes", () => {
  expect(
    sanitizePetPreferences({ mode: "lively", enabledPets: ["crab", "fox", "whale"] }).enabledPets,
  ).toEqual(["fox", "penguin"]);
  const pet = resolvePetFaction({ model: "Gemini Neon" });
  expect(pet).toBe("cat");
  expect(PET_METADATA[pet].name).toBeTruthy();
  expect(getPetSpriteColorPaths(pet, "workA", true)).not.toEqual(
    getPetSpriteColorPaths(pet, "workA"),
  );
  expect(getMicroEffectColorPaths("spark").length).toBeGreaterThan(0);
});

it("each pose and effect fits its declared grid and palette", () => {
  expect(sanitizePetPreferences({ enabledPets: ["removed"] }).enabledPets).toEqual(
    DEFAULT_PET_PREFERENCES.enabledPets,
  );
  for (const sheet of Object.values(PET_SPRITES)) {
    for (const rows of Object.values(sheet.poses)) {
      expect(rows).toHaveLength(PET_SPRITE_HEIGHT);
      for (const row of rows) {
        expect(row).toHaveLength(PET_SPRITE_WIDTH);
        expect([...row].every((pixel) => pixel === "." || pixel in sheet.palette)).toBe(true);
      }
    }
  }
  for (const effect of Object.values(MICRO_EFFECT_SPRITES)) {
    expect(effect.matrix).toHaveLength(effect.height);
    expect(effect.matrix.every((row) => row.length === effect.width)).toBe(true);
  }
});
