import { PET_NAME_COPY_KEY, PET_POKE_ONE_COPY_KEY, type PetCopyKey } from "./i18n/petText";
import {
  ALL_PET_IDS,
  resolveOnDutyPetId,
  type PetId,
  type PetMotionMode,
  type PetSessionActivity,
} from "./petPreferences";
import {
  drawMicroEffect,
  drawPetSprite,
  MICRO_EFFECT_SPRITES,
  PET_SPRITE_HEIGHT,
  PET_SPRITE_WIDTH,
  type MicroEffectKind,
  type PetPose,
} from "./petSprites";

export const PET_PIXEL_SIZE = 2;
const PET_WIDTH_PX = PET_SPRITE_WIDTH * PET_PIXEL_SIZE;
export const PET_HEIGHT_PX = PET_SPRITE_HEIGHT * PET_PIXEL_SIZE;
const PET_STACK_STEP_PX = PET_HEIGHT_PX - 2 * PET_PIXEL_SIZE;
export const PET_STAGE_HEIGHT_PX = 122;
export const MAX_STACK_LAYERS = 4;
export const BUBBLE_MAX_WIDTH_PX = 180;

export const IDLE_SLEEP_MS = 45_000;
export const CELEBRATE_DURATION_MS = 2_500;
export const WORKING_BURST_DURATION_MS = 3_500;
export const ATTENTION_BURST_DURATION_MS = 3_200;
export const ERROR_BURST_DURATION_MS = 3_200;
export const STROLL_MAX_DURATION_MS = 2_800;
export const VIVID_FRAME_INTERVAL_MS = 62;

const HANDOFF_DURATION_MS = 950;
const POKE_WINDOW_MS = 8_000;
const POKE_REACTION_DURATION_MS = 1_100;
const SULK_DURATION_MS = 18_000;
const SULK_ANIM_DURATION_MS = 2_400;
const DRAG_ANIM_DURATION_MS = 1_200;
const PETTED_DURATION_MS = 1_800;
const TREAT_DURATION_MS = 2_000;
const BUBBLE_DURATION_MS = 2_800;
const BUBBLE_EDGE_PADDING_PX = 8;
const HITBOX_BASE_Z_INDEX = 10;
const IDLE_ACTION_MIN_GAP_MS = 6_000;
const IDLE_ACTION_JITTER_MS = 3_000;

const STAGE_LEFT_PAD_PX = 18;
const STAGE_RIGHT_GEAR_RESERVE_PX = 34;
const STACK_SNAP_DISTANCE_PX = 40;
const STROLL_SPEED_PX_PER_SEC = 28;

export type PetTreatKind = "donut" | "coffee";

type PetReactionKind =
  | "none"
  | "poke1"
  | "poke2"
  | "poke3"
  | "angry"
  | "petted"
  | "donut"
  | "coffee"
  | "handoffIn"
  | "handoffOut"
  | "stacked";

interface PetActorState {
  readonly id: PetId;
  x: number;
  y: number;
  homeX: number;
  targetX: number | null;
  strollUntil: number;
  facing: 1 | -1;
  stackedOnId: PetId | null;
  reaction: PetReactionKind;
  reactionUntil: number;
  reactionAnimUntil: number;
  pokeCount: number;
  lastPokeAt: number;
  blinkUntil: number;
  dragging: boolean;
  dragAnimUntil: number;
}

interface PetParticle {
  readonly kind: MicroEffectKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  readonly bornAt: number;
  readonly expiresAt: number;
  readonly pixelSize: number;
}

export interface PetBubbleState {
  readonly petId: PetId;
  readonly copyKey: PetCopyKey;
  readonly values?: Readonly<Record<string, unknown>> | undefined;
  readonly x: number;
  readonly y: number;
  readonly expiresAt: number;
}

interface PetHitboxRect {
  readonly id: PetId;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly stackLevel: number;
  readonly zIndex: number;
  readonly dragging: boolean;
}

export interface PetEngineSyncInput {
  readonly enabledPets: readonly PetId[];
  readonly factionPetId: PetId;
  readonly sessionActivity: PetSessionActivity;
  readonly threadKey: string;
  readonly latestRunStatus: string | null;
  readonly mode: PetMotionMode;
  readonly reducedMotion: boolean;
  readonly stageWidth: number;
}

export function resolveEffectiveMotionMode(
  mode: PetMotionMode,
  reducedMotion: boolean,
  quietPreset = false,
): PetMotionMode {
  if (mode === "off") return "off";
  if (reducedMotion || quietPreset || mode === "quiet") return "quiet";
  return "vivid";
}

function clampNumber(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.max(min, Math.min(max, value));
}

export function clampBubbleX(
  rawX: number,
  stageWidth: number,
  bubbleMaxWidth = BUBBLE_MAX_WIDTH_PX,
): number {
  const safeWidth = Math.max(0, stageWidth);
  const halfSpan = Math.min(bubbleMaxWidth / 2 + BUBBLE_EDGE_PADDING_PX, safeWidth / 2);
  const minX = halfSpan;
  const maxX = Math.max(minX, safeWidth - halfSpan);
  return Math.round(clampNumber(rawX, minX, maxX));
}

function activityBurstDurationMs(activity: PetSessionActivity): number {
  if (activity === "running") return WORKING_BURST_DURATION_MS;
  if (activity === "approval") return ATTENTION_BURST_DURATION_MS;
  if (activity === "error") return ERROR_BURST_DURATION_MS;
  return 0;
}

function petNameCopyKey(petId: PetId): PetCopyKey {
  return PET_NAME_COPY_KEY[petId];
}

function pokeOneCopyKey(petId: PetId): PetCopyKey {
  return PET_POKE_ONE_COPY_KEY[petId];
}

// Home positions leave the center clear for the composer's centered scroll-to-end button.
const HOME_ANCHOR_RATIOS: Readonly<Record<number, readonly number[]>> = {
  1: [0.22],
  2: [0.2, 0.78],
  3: [0.16, 0.32, 0.78],
  4: [0.14, 0.29, 0.69, 0.84],
};

export class PixelPetEngine {
  private actors = new Map<PetId, PetActorState>();
  private enabledPets: readonly PetId[] = ALL_PET_IDS;
  private onDutyPetId: PetId = "fox";
  private sessionActivity: PetSessionActivity = "idle";
  private threadKey = "";
  private mode: PetMotionMode = "vivid";
  private reducedMotion = false;
  private stageWidth = 560;

  private lastActivityAt: number;
  private lastTickAt: number;
  private celebrateUntil = 0;
  private activityBurstUntil = 0;
  private nextIdleActionAt = 0;
  private errorCalmed = false;
  private particles: PetParticle[] = [];
  private bubble: PetBubbleState | null = null;
  private seed = 17;
  private initialized = false;
  private lastCheerBurstAt = 0;

  constructor(initialNow = 0) {
    this.lastActivityAt = initialNow;
    this.lastTickAt = initialNow;
    this.nextIdleActionAt = initialNow + IDLE_ACTION_MIN_GAP_MS;
  }

  private scheduleNextIdleAction(baseTime: number): void {
    this.nextIdleActionAt =
      baseTime + IDLE_ACTION_MIN_GAP_MS + Math.round(this.nextRand() * IDLE_ACTION_JITTER_MS);
  }

  private nextRand(): number {
    this.seed = (this.seed * 1664525 + 1013904223) >>> 0;
    return this.seed / 0xffffffff;
  }

  private stageMinX(): number {
    return STAGE_LEFT_PAD_PX + PET_WIDTH_PX / 2;
  }

  private stageMaxX(): number {
    return Math.max(
      this.stageMinX(),
      this.stageWidth - STAGE_RIGHT_GEAR_RESERVE_PX - PET_WIDTH_PX / 2,
    );
  }

  private computeHomeX(index: number, count: number): number {
    const ratios = HOME_ANCHOR_RATIOS[count] ?? HOME_ANCHOR_RATIOS[4]!;
    const ratio = ratios[index] ?? 0.2;
    return clampNumber(this.stageWidth * ratio, this.stageMinX(), this.stageMaxX());
  }

  public getEffectiveMode(): PetMotionMode {
    return resolveEffectiveMotionMode(this.mode, this.reducedMotion);
  }

  public getOnDutyPetId(): PetId {
    return this.onDutyPetId;
  }

  public isCelebrating(now: number): boolean {
    return this.celebrateUntil > now;
  }

  public isAsleep(now: number): boolean {
    if (this.sessionActivity !== "idle" || this.celebrateUntil > now) {
      return false;
    }
    for (const id of this.enabledPets) {
      const actor = this.actors.get(id);
      if (!actor) continue;
      if (actor.dragging) return false;
      if (actor.reaction !== "none" && actor.reactionUntil > now) return false;
    }
    return now - this.lastActivityAt >= IDLE_SLEEP_MS;
  }

  public getActor(petId: PetId): Readonly<PetActorState> | undefined {
    return this.actors.get(petId);
  }

  public getStackDepth(petId: PetId): number {
    let depth = 1;
    let current = this.actors.get(petId);
    const visited = new Set<PetId>([petId]);
    while (current?.stackedOnId) {
      if (visited.has(current.stackedOnId)) break;
      visited.add(current.stackedOnId);
      const base = this.actors.get(current.stackedOnId);
      if (!base || !this.enabledPets.includes(base.id)) break;
      depth += 1;
      current = base;
    }
    return depth;
  }

  private getTopOfStack(petId: PetId): PetActorState | undefined {
    let current = this.actors.get(petId);
    if (!current) return undefined;
    const visited = new Set<PetId>([current.id]);
    while (true) {
      let above: PetActorState | undefined;
      for (const id of this.enabledPets) {
        const candidate = this.actors.get(id);
        if (candidate && candidate.stackedOnId === current.id && !visited.has(candidate.id)) {
          above = candidate;
          break;
        }
      }
      if (!above) return current;
      visited.add(above.id);
      current = above;
    }
  }

  private hasRider(petId: PetId): boolean {
    for (const id of this.enabledPets) {
      const candidate = this.actors.get(id);
      if (candidate?.stackedOnId === petId) return true;
    }
    return false;
  }

  private syncStackPositions(): void {
    const enabledSet = new Set(this.enabledPets);
    for (const id of this.enabledPets) {
      const actor = this.actors.get(id);
      if (!actor) continue;
      if (actor.stackedOnId && !enabledSet.has(actor.stackedOnId)) {
        actor.stackedOnId = null;
      }
    }
    // Sort by depth so bases settle before pets stacked above them.
    const ordered = [...this.enabledPets].sort(
      (left, right) => this.getStackDepth(left) - this.getStackDepth(right),
    );
    const minX = this.stageMinX();
    const maxX = this.stageMaxX();
    for (const id of ordered) {
      const actor = this.actors.get(id);
      if (!actor || actor.dragging) continue;
      if (actor.stackedOnId) {
        const base = this.actors.get(actor.stackedOnId);
        if (base && !base.dragging) {
          actor.x = clampNumber(base.x, minX, maxX);
          actor.y = Math.max(PET_HEIGHT_PX, base.y - PET_STACK_STEP_PX);
          actor.targetX = null;
          actor.strollUntil = 0;
          continue;
        }
        actor.stackedOnId = null;
      }
      actor.x = clampNumber(actor.x, minX, maxX);
      actor.y = PET_STAGE_HEIGHT_PX;
    }
  }

  private spawnParticle(
    kind: MicroEffectKind,
    x: number,
    y: number,
    vx: number,
    vy: number,
    now: number,
    lifetimeMs: number,
    pixelSize = PET_PIXEL_SIZE,
  ): void {
    if (this.getEffectiveMode() !== "vivid") {
      return;
    }
    if (this.particles.length >= 24) {
      this.particles.shift();
    }
    this.particles.push({
      kind,
      x,
      y,
      vx,
      vy,
      bornAt: now,
      expiresAt: now + lifetimeMs,
      pixelSize,
    });
  }

  private showBubble(
    petId: PetId,
    copyKey: PetCopyKey,
    now: number,
    values?: Readonly<Record<string, unknown>>,
    durationMs = BUBBLE_DURATION_MS,
  ): void {
    const actor = this.actors.get(petId);
    if (!actor) return;
    this.bubble = {
      petId,
      copyKey,
      values,
      x: clampBubbleX(actor.x, this.stageWidth),
      y: Math.max(18, actor.y - PET_HEIGHT_PX - 6),
      expiresAt: now + durationMs,
    };
  }

  public dismissBubble(): void {
    this.bubble = null;
  }

  public getActiveBubble(now: number): PetBubbleState | null {
    if (!this.bubble || this.bubble.expiresAt <= now) {
      return null;
    }
    const actor = this.actors.get(this.bubble.petId);
    if (!actor || !this.enabledPets.includes(actor.id)) {
      return null;
    }
    return {
      ...this.bubble,
      x: clampBubbleX(actor.x, this.stageWidth),
      y: Math.max(16, actor.y - PET_HEIGHT_PX - 6),
    };
  }

  private emitCheerParticles(now: number): void {
    for (const id of this.enabledPets) {
      const actor = this.actors.get(id);
      if (!actor) continue;
      const topY = actor.y - PET_HEIGHT_PX - 4;
      if (id === "owl") {
        this.spawnParticle("spark", actor.x - 10, topY + 2, -12, -24, now, 750);
        this.spawnParticle("star", actor.x + 10, topY + 2, 12, -24, now, 850);
      } else if (id === "penguin") {
        this.spawnParticle("dropletA", actor.x - 4, topY - 4, -12, -30, now, 800);
        this.spawnParticle("dropletB", actor.x + 4, topY - 4, 12, -30, now, 800);
      } else if (id === "cat") {
        this.spawnParticle("star", actor.x - 8, topY - 2, -6, -24, now, 850);
        this.spawnParticle("star", actor.x + 8, topY - 4, 8, -26, now, 900);
      } else {
        this.spawnParticle("heart", actor.x, topY - 3, 0, -24, now, 900);
        this.spawnParticle("spark", actor.x + 9, topY - 2, 8, -20, now, 750);
      }
    }
    this.lastCheerBurstAt = now;
  }

  private startActivityBurst(activity: PetSessionActivity, now: number): void {
    const burstMs = activityBurstDurationMs(activity);
    this.activityBurstUntil =
      burstMs > 0 && this.getEffectiveMode() === "vivid" ? now + burstMs : 0;
  }

  public sync(input: PetEngineSyncInput, now: number): boolean {
    const prevMode = this.getEffectiveMode();
    const prevOnDuty = this.onDutyPetId;
    const prevActivity = this.sessionActivity;
    const prevThreadKey = this.threadKey;
    const prevEnabledKey = this.enabledPets.join(",");

    this.mode = input.mode;
    this.reducedMotion = input.reducedMotion;
    const nextWidth = Math.max(160, Math.round(input.stageWidth));
    const widthChanged = nextWidth !== this.stageWidth;
    this.stageWidth = nextWidth;
    this.enabledPets = input.enabledPets.length > 0 ? input.enabledPets : ALL_PET_IDS;
    this.threadKey = input.threadKey;

    const nextOnDuty = resolveOnDutyPetId(input.factionPetId, this.enabledPets);
    this.onDutyPetId = nextOnDuty;
    this.sessionActivity = input.sessionActivity;

    const count = this.enabledPets.length;
    for (let index = 0; index < count; index += 1) {
      const id = this.enabledPets[index]!;
      const homeX = this.computeHomeX(index, count);
      const existing = this.actors.get(id);
      if (!existing) {
        this.actors.set(id, {
          id,
          x: homeX,
          y: PET_STAGE_HEIGHT_PX,
          homeX,
          targetX: null,
          strollUntil: 0,
          facing: index >= Math.ceil(count / 2) ? -1 : 1,
          stackedOnId: null,
          reaction: "none",
          reactionUntil: 0,
          reactionAnimUntil: 0,
          pokeCount: 0,
          lastPokeAt: 0,
          blinkUntil: 0,
          dragging: false,
          dragAnimUntil: 0,
        });
      } else {
        const previousHomeX = existing.homeX;
        existing.homeX = homeX;
        if (widthChanged && !existing.dragging && !existing.stackedOnId) {
          const offset = existing.x - previousHomeX;
          existing.x = clampNumber(homeX + offset, this.stageMinX(), this.stageMaxX());
        }
      }
    }

    this.syncStackPositions();

    const effectiveMode = this.getEffectiveMode();
    if (effectiveMode !== "vivid") {
      this.activityBurstUntil = 0;
      this.particles = [];
      for (const id of this.enabledPets) {
        const actor = this.actors.get(id);
        if (!actor) continue;
        actor.targetX = null;
        actor.strollUntil = 0;
        actor.blinkUntil = 0;
      }
      if (effectiveMode === "off") {
        this.celebrateUntil = 0;
        this.bubble = null;
      }
    }

    const sameThread = this.initialized && prevThreadKey === input.threadKey;

    if (!this.initialized) {
      this.initialized = true;
      this.lastActivityAt = now;
      this.lastTickAt = now;
      this.scheduleNextIdleAction(now);
      this.startActivityBurst(input.sessionActivity, now);
      return true;
    }

    let dirty =
      widthChanged || prevMode !== effectiveMode || prevEnabledKey !== this.enabledPets.join(",");

    if (prevMode !== "vivid" && effectiveMode === "vivid" && input.sessionActivity !== "idle") {
      this.startActivityBurst(input.sessionActivity, now);
    }

    if (prevActivity !== input.sessionActivity) {
      dirty = true;
      this.lastActivityAt = now;
      this.errorCalmed = false;
      this.startActivityBurst(input.sessionActivity, now);

      const finishedCleanly =
        sameThread &&
        (prevActivity === "running" || prevActivity === "approval") &&
        input.sessionActivity === "idle" &&
        input.latestRunStatus !== "failed" &&
        input.latestRunStatus !== "interrupted" &&
        input.latestRunStatus !== "cancelled" &&
        input.latestRunStatus !== "rolled_back";

      if (finishedCleanly) {
        this.celebrateUntil = now + CELEBRATE_DURATION_MS;
        this.scheduleNextIdleAction(this.celebrateUntil);
        this.emitCheerParticles(now);
        this.showBubble(
          this.onDutyPetId,
          "Bubble celebrate",
          now,
          undefined,
          CELEBRATE_DURATION_MS,
        );
      } else if (input.sessionActivity === "approval") {
        this.showBubble(this.onDutyPetId, "Bubble approval", now);
      } else if (input.sessionActivity === "error") {
        this.showBubble(this.onDutyPetId, "Bubble error", now);
      }

      if (input.sessionActivity === "idle" && !finishedCleanly) {
        this.scheduleNextIdleAction(now);
      }
    }

    if (prevOnDuty !== nextOnDuty) {
      dirty = true;
      this.lastActivityAt = now;
      const oldActor = this.actors.get(prevOnDuty);
      const newActor = this.actors.get(nextOnDuty);
      if (oldActor && this.enabledPets.includes(prevOnDuty)) {
        oldActor.reaction = "handoffOut";
        oldActor.reactionUntil = now + HANDOFF_DURATION_MS;
        oldActor.reactionAnimUntil = now + HANDOFF_DURATION_MS;
      }
      if (newActor) {
        newActor.reaction = "handoffIn";
        newActor.reactionUntil = now + HANDOFF_DURATION_MS;
        newActor.reactionAnimUntil = now + HANDOFF_DURATION_MS;
        this.spawnParticle("spark", newActor.x, newActor.y - PET_HEIGHT_PX - 4, 0, -18, now, 750);
        this.showBubble(
          nextOnDuty,
          "Bubble handoff",
          now,
          { nameKey: petNameCopyKey(nextOnDuty) },
          2_200,
        );
      }
      if (
        this.sessionActivity !== "idle" &&
        !(this.sessionActivity === "error" && this.errorCalmed)
      ) {
        this.startActivityBurst(this.sessionActivity, now);
      }
    }

    return dirty;
  }

  public pokePet(petId: PetId, now: number): void {
    const actor = this.actors.get(petId);
    if (!actor || !this.enabledPets.includes(petId)) return;
    this.lastActivityAt = now;
    this.scheduleNextIdleAction(now);

    if (this.sessionActivity === "error" && petId === this.onDutyPetId && !this.errorCalmed) {
      this.errorCalmed = true;
      this.activityBurstUntil = 0;
      actor.reaction = "petted";
      actor.reactionUntil = now + PETTED_DURATION_MS;
      actor.reactionAnimUntil = now + PETTED_DURATION_MS;
      actor.pokeCount = 0;
      this.spawnParticle("heart", actor.x, actor.y - PET_HEIGHT_PX - 4, 0, -22, now, 900);
      this.showBubble(petId, "Bubble calmed", now);
      return;
    }

    const withinWindow = now - actor.lastPokeAt <= POKE_WINDOW_MS;
    const nextCount = withinWindow ? actor.pokeCount + 1 : 1;
    actor.pokeCount = nextCount;
    actor.lastPokeAt = now;

    if (nextCount >= 4) {
      actor.reaction = "angry";
      actor.reactionUntil = now + SULK_DURATION_MS;
      actor.reactionAnimUntil = now + SULK_ANIM_DURATION_MS;
      this.spawnParticle("anger", actor.x + 8, actor.y - PET_HEIGHT_PX - 4, 4, -14, now, 1_100);
      this.showBubble(petId, "Bubble poke angry", now, undefined, 3_200);
      return;
    }

    if (nextCount === 1) {
      actor.reaction = "poke1";
      actor.reactionUntil = now + POKE_REACTION_DURATION_MS;
      actor.reactionAnimUntil = now + POKE_REACTION_DURATION_MS;
      this.spawnParticle(
        petId === "cat" ? "star" : "spark",
        actor.x,
        actor.y - PET_HEIGHT_PX - 4,
        0,
        -20,
        now,
        750,
      );
      this.showBubble(petId, pokeOneCopyKey(petId), now);
      return;
    }

    if (nextCount === 2) {
      actor.reaction = "poke2";
      actor.reactionUntil = now + POKE_REACTION_DURATION_MS;
      actor.reactionAnimUntil = now + POKE_REACTION_DURATION_MS;
      this.spawnParticle(
        petId === "cat" ? "star" : "heart",
        actor.x,
        actor.y - PET_HEIGHT_PX - 4,
        0,
        -22,
        now,
        850,
      );
      this.showBubble(petId, "Bubble poke 2", now);
      return;
    }

    actor.reaction = "poke3";
    actor.reactionUntil = now + POKE_REACTION_DURATION_MS;
    actor.reactionAnimUntil = now + POKE_REACTION_DURATION_MS;
    this.spawnParticle("spark", actor.x - 6, actor.y - PET_HEIGHT_PX - 4, -8, -18, now, 750);
    this.showBubble(petId, "Bubble poke 3", now);
  }

  public petHead(petId: PetId, now: number): void {
    const actor = this.actors.get(petId);
    if (!actor || !this.enabledPets.includes(petId)) return;
    this.lastActivityAt = now;
    this.scheduleNextIdleAction(now);
    const wasUpset =
      actor.reaction === "angry" ||
      (this.sessionActivity === "error" && petId === this.onDutyPetId && !this.errorCalmed);
    if (this.sessionActivity === "error" && petId === this.onDutyPetId) {
      this.errorCalmed = true;
      this.activityBurstUntil = 0;
    }
    actor.pokeCount = 0;
    actor.reaction = "petted";
    actor.reactionUntil = now + PETTED_DURATION_MS;
    actor.reactionAnimUntil = now + PETTED_DURATION_MS;
    this.spawnParticle("heart", actor.x - 5, actor.y - PET_HEIGHT_PX - 4, -6, -22, now, 1_000);
    this.spawnParticle(
      petId === "cat" ? "star" : "heart",
      actor.x + 6,
      actor.y - PET_HEIGHT_PX - 6,
      6,
      -26,
      now,
      1_100,
    );
    this.showBubble(petId, wasUpset ? "Bubble calmed" : "Bubble petted", now);
  }

  public feedPet(petId: PetId, treat: PetTreatKind, now: number): void {
    const actor = this.actors.get(petId);
    if (!actor || !this.enabledPets.includes(petId)) return;
    this.lastActivityAt = now;
    this.scheduleNextIdleAction(now);
    const wasAngry = actor.reaction === "angry";
    if (this.sessionActivity === "error" && petId === this.onDutyPetId) {
      this.errorCalmed = true;
      this.activityBurstUntil = 0;
    }
    actor.pokeCount = 0;
    actor.reaction = treat;
    actor.reactionUntil = now + TREAT_DURATION_MS;
    actor.reactionAnimUntil = now + TREAT_DURATION_MS;
    this.spawnParticle(treat, actor.x, actor.y - PET_HEIGHT_PX - 12, 0, -10, now, 1_300);
    this.spawnParticle(
      petId === "cat" ? "star" : "heart",
      actor.x + 10,
      actor.y - PET_HEIGHT_PX - 6,
      8,
      -24,
      now,
      1_000,
    );
    this.showBubble(
      petId,
      wasAngry ? "Bubble calmed" : treat === "donut" ? "Bubble donut" : "Bubble coffee",
      now,
    );
  }

  public startDrag(petId: PetId, now: number): void {
    const actor = this.actors.get(petId);
    if (!actor || !this.enabledPets.includes(petId)) return;
    this.lastActivityAt = now;
    actor.dragging = true;
    actor.dragAnimUntil = now + DRAG_ANIM_DURATION_MS;
    actor.targetX = null;
    actor.strollUntil = 0;
    actor.stackedOnId = null;
    // Detach any pet perched directly above so stacks never float in mid-air.
    for (const id of this.enabledPets) {
      const candidate = this.actors.get(id);
      if (candidate && candidate.stackedOnId === petId) {
        candidate.stackedOnId = null;
      }
    }
    this.syncStackPositions();
  }

  public moveDrag(petId: PetId, stageX: number, stageY: number, now: number): void {
    const actor = this.actors.get(petId);
    if (!actor || !actor.dragging) return;
    this.lastActivityAt = now;
    actor.x = clampNumber(stageX, this.stageMinX(), this.stageMaxX());
    actor.y = clampNumber(stageY, PET_HEIGHT_PX + 4, PET_STAGE_HEIGHT_PX);
  }

  public endDrag(petId: PetId, now: number): void {
    const actor = this.actors.get(petId);
    if (!actor || !actor.dragging) return;
    this.lastActivityAt = now;
    this.scheduleNextIdleAction(now);
    actor.dragging = false;
    actor.dragAnimUntil = 0;

    let nearest: PetActorState | null = null;
    let nearestDistance = Number.POSITIVE_INFINITY;
    for (const id of this.enabledPets) {
      if (id === petId) continue;
      const candidate = this.actors.get(id);
      if (!candidate || candidate.dragging) continue;
      const distance = Math.abs(candidate.x - actor.x);
      if (distance <= STACK_SNAP_DISTANCE_PX && distance < nearestDistance) {
        nearest = candidate;
        nearestDistance = distance;
      }
    }

    if (nearest) {
      const topPet = this.getTopOfStack(nearest.id);
      if (topPet && topPet.id !== petId) {
        const currentDepth = this.getStackDepth(topPet.id);
        if (currentDepth < MAX_STACK_LAYERS) {
          actor.stackedOnId = topPet.id;
          actor.reaction = "stacked";
          actor.reactionUntil = now + 900;
          actor.reactionAnimUntil = now + 900;
          this.syncStackPositions();
          this.spawnParticle("spark", actor.x, actor.y - PET_HEIGHT_PX - 4, 0, -20, now, 750);
          this.showBubble(petId, "Bubble stack", now, { count: currentDepth + 1 }, 2_200);
          return;
        }
        const sideOffset = actor.x >= topPet.x ? PET_WIDTH_PX + 4 : -(PET_WIDTH_PX + 4);
        actor.x = clampNumber(topPet.x + sideOffset, this.stageMinX(), this.stageMaxX());
        actor.y = PET_STAGE_HEIGHT_PX;
        actor.stackedOnId = null;
        this.showBubble(petId, "Bubble stack full", now, undefined, 2_200);
        return;
      }
    }

    actor.stackedOnId = null;
    actor.y = PET_STAGE_HEIGHT_PX;
    actor.x = clampNumber(actor.x, this.stageMinX(), this.stageMaxX());
  }

  public step(now: number): void {
    const dtMs = Math.max(0, Math.min(250, now - this.lastTickAt));
    const dtSec = dtMs / 1000;
    this.lastTickAt = now;

    if (this.activityBurstUntil > 0 && this.activityBurstUntil <= now) {
      this.activityBurstUntil = 0;
    }

    if (this.particles.length > 0) {
      const remaining: PetParticle[] = [];
      for (const particle of this.particles) {
        if (particle.expiresAt <= now) continue;
        particle.x += particle.vx * dtSec;
        particle.y += particle.vy * dtSec;
        remaining.push(particle);
      }
      this.particles = remaining;
    }

    if (this.bubble && this.bubble.expiresAt <= now) {
      this.bubble = null;
    }

    const effectiveMode = this.getEffectiveMode();
    if (
      effectiveMode === "vivid" &&
      this.celebrateUntil > now &&
      now - this.lastCheerBurstAt >= 800
    ) {
      this.emitCheerParticles(now);
    }

    const asleep = this.isAsleep(now);
    let anyActiveIdleMotion = false;

    for (const id of this.enabledPets) {
      const actor = this.actors.get(id);
      if (!actor) continue;

      if (actor.reaction !== "none" && actor.reactionUntil <= now) {
        actor.reaction = "none";
        actor.reactionAnimUntil = 0;
      }

      if (actor.dragging) continue;

      if (
        effectiveMode !== "vivid" ||
        asleep ||
        this.sessionActivity !== "idle" ||
        this.celebrateUntil > now
      ) {
        actor.targetX = null;
        actor.strollUntil = 0;
        continue;
      }

      if (actor.targetX !== null) {
        if (actor.stackedOnId !== null || this.hasRider(actor.id) || actor.strollUntil <= now) {
          actor.targetX = null;
          actor.strollUntil = 0;
          this.scheduleNextIdleAction(now);
          continue;
        }
        const delta = actor.targetX - actor.x;
        const maxMove = STROLL_SPEED_PX_PER_SEC * dtSec;
        if (Math.abs(delta) <= Math.max(1, maxMove)) {
          actor.x = actor.targetX;
          actor.targetX = null;
          actor.strollUntil = 0;
          this.scheduleNextIdleAction(now);
        } else {
          actor.facing = delta > 0 ? 1 : -1;
          actor.x = clampNumber(
            actor.x + Math.sign(delta) * maxMove,
            this.stageMinX(),
            this.stageMaxX(),
          );
          anyActiveIdleMotion = true;
        }
        continue;
      }

      if (actor.blinkUntil > now || actor.reactionAnimUntil > now) {
        anyActiveIdleMotion = true;
      }
    }

    if (
      effectiveMode === "vivid" &&
      !asleep &&
      this.sessionActivity === "idle" &&
      this.celebrateUntil <= now &&
      !anyActiveIdleMotion &&
      now >= this.nextIdleActionAt &&
      this.enabledPets.length > 0
    ) {
      const eligible = this.enabledPets
        .map((id) => this.actors.get(id))
        .filter(
          (actor): actor is PetActorState =>
            actor !== undefined && !actor.dragging && actor.reaction === "none",
        );
      if (eligible.length > 0) {
        const chosen = eligible[Math.floor(this.nextRand() * eligible.length)]!;
        const roll = this.nextRand();
        if (roll < 0.45 || chosen.stackedOnId !== null || this.hasRider(chosen.id)) {
          chosen.blinkUntil = now + 220;
          this.scheduleNextIdleAction(now + 220);
        } else {
          const roamRadius = Math.min(54, this.stageWidth * 0.12);
          const candidateX = clampNumber(
            chosen.homeX + (this.nextRand() * 2 - 1) * roamRadius,
            this.stageMinX(),
            this.stageMaxX(),
          );
          if (Math.abs(candidateX - chosen.x) >= 10) {
            chosen.targetX = candidateX;
            chosen.strollUntil = now + STROLL_MAX_DURATION_MS;
          } else {
            chosen.blinkUntil = now + 220;
            this.scheduleNextIdleAction(now + 220);
          }
        }
      } else {
        this.scheduleNextIdleAction(now);
      }
    }

    this.syncStackPositions();
  }

  public needsAnimation(now: number): boolean {
    if (this.getEffectiveMode() !== "vivid") {
      return false;
    }

    if (this.celebrateUntil > now || this.particles.length > 0) {
      return true;
    }

    if (this.activityBurstUntil > now) {
      return true;
    }

    if (this.isAsleep(now)) {
      return false;
    }

    for (const id of this.enabledPets) {
      const actor = this.actors.get(id);
      if (!actor) continue;
      if (actor.dragging && actor.dragAnimUntil > now) return true;
      if (actor.targetX !== null && actor.strollUntil > now) return true;
      if (actor.blinkUntil > now) return true;
      if (actor.reaction !== "none" && actor.reactionAnimUntil > now) return true;
    }

    return false;
  }

  public nextWakeDelayMs(now: number): number | null {
    const effectiveMode = this.getEffectiveMode();
    if (effectiveMode === "off" || this.needsAnimation(now)) {
      return null;
    }

    let earliest = Number.POSITIVE_INFINITY;
    const consider = (timestamp: number) => {
      if (timestamp > now && timestamp < earliest) {
        earliest = timestamp;
      }
    };

    if (this.bubble) consider(this.bubble.expiresAt);
    if (this.celebrateUntil > now) consider(this.celebrateUntil);
    for (const particle of this.particles) {
      consider(particle.expiresAt);
    }

    const asleep = this.isAsleep(now);
    const sleepAt = this.lastActivityAt + IDLE_SLEEP_MS;

    for (const id of this.enabledPets) {
      const actor = this.actors.get(id);
      if (!actor) continue;
      if (actor.reaction !== "none" && actor.reactionUntil > now) {
        consider(actor.reactionUntil);
      }
    }

    if (effectiveMode === "vivid" && !asleep && this.sessionActivity === "idle") {
      const nextAction = this.nextIdleActionAt > now ? this.nextIdleActionAt : now + 2_500;
      if (nextAction < sleepAt) {
        consider(nextAction);
      }
    }

    if (this.sessionActivity === "idle" && !asleep) {
      consider(sleepAt);
    }

    if (!Number.isFinite(earliest)) {
      return null;
    }
    return Math.max(50, Math.ceil(earliest - now));
  }

  public resolveActorPose(
    actor: Readonly<PetActorState>,
    now: number,
  ): {
    readonly pose: PetPose;
    readonly jumpPx: number;
    readonly showQuestionSign: boolean;
    readonly showAngerMark: boolean;
    readonly showSleepZzz: boolean;
  } {
    const effectiveMode = this.getEffectiveMode();
    const vivid = effectiveMode === "vivid";
    const beat = vivid ? Math.floor(now / 260) : 0;
    const fastBeat = vivid ? Math.floor(now / 150) : 0;
    const burstActive = vivid && this.activityBurstUntil > now;

    if (actor.dragging) {
      return {
        pose: "dragged",
        jumpPx: vivid && actor.dragAnimUntil > now ? (fastBeat % 2 === 0 ? 1 : -1) : 0,
        showQuestionSign: false,
        showAngerMark: false,
        showSleepZzz: false,
      };
    }

    if (actor.reaction === "angry" && actor.reactionUntil > now) {
      return {
        pose: "angry",
        jumpPx: vivid && actor.reactionAnimUntil > now && fastBeat % 4 === 0 ? 1 : 0,
        showQuestionSign: false,
        showAngerMark: true,
        showSleepZzz: false,
      };
    }

    if (
      (actor.reaction === "petted" || actor.reaction === "donut" || actor.reaction === "coffee") &&
      actor.reactionUntil > now
    ) {
      return {
        pose: "petted",
        jumpPx: vivid && actor.reactionAnimUntil > now && beat % 2 === 0 ? 2 : 0,
        showQuestionSign: false,
        showAngerMark: false,
        showSleepZzz: false,
      };
    }

    if (
      (actor.reaction === "poke1" ||
        actor.reaction === "poke2" ||
        actor.reaction === "poke3" ||
        actor.reaction === "handoffIn" ||
        actor.reaction === "handoffOut" ||
        actor.reaction === "stacked") &&
      actor.reactionUntil > now
    ) {
      return {
        pose: actor.reaction === "poke3" ? "approval" : "cheer",
        jumpPx: vivid && actor.reactionAnimUntil > now ? (fastBeat % 2 === 0 ? 4 : 1) : 2,
        showQuestionSign: false,
        showAngerMark: false,
        showSleepZzz: false,
      };
    }

    if (this.celebrateUntil > now) {
      return {
        pose: "cheer",
        jumpPx: vivid ? (fastBeat % 2 === 0 ? 5 : 1) : 2,
        showQuestionSign: false,
        showAngerMark: false,
        showSleepZzz: false,
      };
    }

    const isOnDuty = actor.id === this.onDutyPetId;

    if (this.sessionActivity === "approval" && isOnDuty) {
      return {
        pose: "approval",
        jumpPx: burstActive && beat % 2 === 0 ? 2 : 0,
        showQuestionSign: true,
        showAngerMark: false,
        showSleepZzz: false,
      };
    }

    if (this.sessionActivity === "error" && isOnDuty && !this.errorCalmed) {
      return {
        pose: "angry",
        jumpPx: burstActive && fastBeat % 3 === 0 ? 2 : 0,
        showQuestionSign: false,
        showAngerMark: true,
        showSleepZzz: false,
      };
    }

    if (this.sessionActivity === "running") {
      if (isOnDuty) {
        return {
          pose: burstActive && beat % 2 === 1 ? "workB" : "workA",
          jumpPx: 0,
          showQuestionSign: false,
          showAngerMark: false,
          showSleepZzz: false,
        };
      }
      return {
        pose: actor.blinkUntil > now ? "blink" : "idle",
        jumpPx: 0,
        showQuestionSign: false,
        showAngerMark: false,
        showSleepZzz: false,
      };
    }

    if (this.isAsleep(now)) {
      return {
        pose: "sleep",
        jumpPx: 0,
        showQuestionSign: false,
        showAngerMark: false,
        showSleepZzz: true,
      };
    }

    if (actor.targetX !== null && actor.strollUntil > now) {
      return {
        pose: fastBeat % 2 === 0 ? "walkA" : "walkB",
        jumpPx: 0,
        showQuestionSign: false,
        showAngerMark: false,
        showSleepZzz: false,
      };
    }

    if (actor.blinkUntil > now) {
      return {
        pose: "blink",
        jumpPx: 0,
        showQuestionSign: false,
        showAngerMark: false,
        showSleepZzz: false,
      };
    }

    return {
      pose: "idle",
      jumpPx: 0,
      showQuestionSign: false,
      showAngerMark: false,
      showSleepZzz: false,
    };
  }

  private getOrderedPetIds(): readonly PetId[] {
    return [...this.enabledPets].sort((left, right) => {
      const a = this.actors.get(left);
      const b = this.actors.get(right);
      if (a?.dragging !== b?.dragging) return a?.dragging ? 1 : -1;
      return this.getStackDepth(left) - this.getStackDepth(right);
    });
  }

  public getHitboxRects(now: number): readonly PetHitboxRect[] {
    const rects: PetHitboxRect[] = [];
    for (const id of this.getOrderedPetIds()) {
      const actor = this.actors.get(id);
      if (!actor) continue;
      const stackLevel = this.getStackDepth(id) - 1;
      rects.push({
        id,
        x: Math.round(actor.x - PET_WIDTH_PX / 2),
        y: Math.round(actor.y - PET_HEIGHT_PX - this.resolveActorPose(actor, now).jumpPx),
        width: PET_WIDTH_PX,
        height: PET_HEIGHT_PX,
        stackLevel,
        zIndex: actor.dragging
          ? HITBOX_BASE_Z_INDEX + MAX_STACK_LAYERS + 1
          : HITBOX_BASE_Z_INDEX + stackLevel,
        dragging: actor.dragging,
      });
    }
    return rects;
  }

  public render(ctx: CanvasRenderingContext2D, now: number, dpr: number): void {
    const width = this.stageWidth;
    const height = PET_STAGE_HEIGHT_PX;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, width, height);

    if (this.getEffectiveMode() === "off") {
      return;
    }

    const ordered = this.getOrderedPetIds();
    const onDutyActor = this.actors.get(this.onDutyPetId);

    for (const id of ordered) {
      const actor = this.actors.get(id);
      if (!actor) continue;
      const state = this.resolveActorPose(actor, now);
      const drawX = Math.round(actor.x - PET_WIDTH_PX / 2);
      const drawY = Math.round(actor.y - PET_HEIGHT_PX - state.jumpPx);

      // Subtle grounded contact shadow only when resting on the composer rim.
      if (!actor.dragging && actor.stackedOnId === null) {
        ctx.fillStyle = "rgba(15, 23, 42, 0.16)";
        ctx.fillRect(drawX + 4, height - 2, PET_WIDTH_PX - 8, 2);
      }

      let flipX = actor.facing < 0;
      if (
        this.sessionActivity === "running" &&
        actor.id !== this.onDutyPetId &&
        onDutyActor &&
        !actor.dragging
      ) {
        // Companion bystanders turn toward the on-duty pet while it works.
        flipX = onDutyActor.x < actor.x;
      }

      drawPetSprite(ctx, actor.id, state.pose, drawX, drawY, PET_PIXEL_SIZE, flipX);

      if (state.showQuestionSign) {
        const sign = MICRO_EFFECT_SPRITES.questionSign;
        drawMicroEffect(
          ctx,
          "questionSign",
          drawX + PET_WIDTH_PX - 4,
          drawY - sign.height * PET_PIXEL_SIZE + 4,
          PET_PIXEL_SIZE,
        );
      }

      if (state.showAngerMark) {
        drawMicroEffect(ctx, "anger", drawX + PET_WIDTH_PX - 6, drawY - 8, PET_PIXEL_SIZE);
      }

      if (state.showSleepZzz) {
        drawMicroEffect(ctx, "zzzSmall", drawX + PET_WIDTH_PX - 4, drawY - 4, 1);
        drawMicroEffect(ctx, "zzzBig", drawX + PET_WIDTH_PX + 2, drawY - 11, 1);
      }
    }

    for (const particle of this.particles) {
      if (particle.expiresAt <= now) continue;
      const sprite = MICRO_EFFECT_SPRITES[particle.kind];
      const halfW = (sprite.width * particle.pixelSize) / 2;
      const halfH = (sprite.height * particle.pixelSize) / 2;
      drawMicroEffect(
        ctx,
        particle.kind,
        Math.round(particle.x - halfW),
        Math.round(particle.y - halfH),
        particle.pixelSize,
      );
    }
  }
}
