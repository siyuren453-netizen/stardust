import { useSyncExternalStore } from "react";

import {
  ALL_PET_IDS,
  MICRO_EFFECT_SPRITES,
  PET_METADATA,
  PET_SPRITE_HEIGHT,
  PET_SPRITE_WIDTH,
  type MicroEffectKind,
  type PetId,
  type PetPose,
} from "./petSprites";

import {
  DEFAULT_PET_PREFERENCES,
  MOBILE_PET_LAYOUT,
  PixelPetEngine as SharedPetEngine,
  sanitizePetPreferences,
  clampBubbleX as clampSharedBubbleX,
  type ActivePetMotionMode,
  type PetMotionMode,
  type PetPreferences,
  type PetTreatKind,
  type PetSessionActivity as MobilePetSessionStatus,
  type PetBubbleState as SharedBubble,
} from "@t3tools/shared/custom/pixel-pet";
export {
  DEFAULT_PET_PREFERENCES,
  resolvePetFaction,
  derivePetSessionActivity as deriveMobilePetSessionStatus,
  resolveEffectiveMotionMode,
  IDLE_SLEEP_MS,
  CELEBRATE_DURATION_MS,
  ATTENTION_BURST_DURATION_MS,
  ERROR_BURST_DURATION_MS,
  WORKING_BURST_DURATION_MS,
  type ActivePetMotionMode,
  type PetMotionMode,
  type PetPreferences,
  type PetTreatKind,
  type PetSessionActivity as MobilePetSessionStatus,
} from "@t3tools/shared/custom/pixel-pet";

export interface PetPreferencesStorageAdapter {
  readonly read: () => string | null;
  readonly write: (serialized: string) => void;
}

export const PET_PREFERENCES_STORAGE_KEY = "stardust:mobile:pixel-pet:v1";

export const MOBILE_PET_PIXEL_SIZE = MOBILE_PET_LAYOUT.pixelSize;
export const MOBILE_PET_WIDTH_PX = PET_SPRITE_WIDTH * MOBILE_PET_PIXEL_SIZE;
export const MOBILE_PET_HEIGHT_PX = PET_SPRITE_HEIGHT * MOBILE_PET_PIXEL_SIZE;
export const MOBILE_PET_STAGE_HEIGHT_PX = MOBILE_PET_LAYOUT.stageHeight;
export const MOBILE_BUBBLE_MAX_WIDTH_PX = MOBILE_PET_LAYOUT.bubbleWidth;
export const MOBILE_FRAME_INTERVAL_MS = MOBILE_PET_LAYOUT.frameInterval;
export const THINKING_BURST_DURATION_MS = 4_000;
export const STROLL_MAX_DURATION_MS = MOBILE_PET_LAYOUT.strollDuration;

const preferenceListeners = new Set<() => void>();
let storageAdapter: PetPreferencesStorageAdapter | null = null;
let cachedPreferences: PetPreferences = DEFAULT_PET_PREFERENCES;

function emitPreferencesChange(): void {
  for (const listener of preferenceListeners) {
    listener();
  }
}

function commitPetPreferences(next: PetPreferences): PetPreferences {
  const lastActiveMode: ActivePetMotionMode = next.mode === "off" ? next.lastActiveMode : next.mode;
  const frozen: PetPreferences = Object.freeze({
    enabled: next.mode !== "off",
    mode: next.mode,
    lastActiveMode,
    enabledPets: Object.freeze([...next.enabledPets]),
  });
  cachedPreferences = frozen;
  if (storageAdapter) {
    try {
      storageAdapter.write(JSON.stringify(frozen));
    } catch {
      // Keep in-memory state usable if persistence fails.
    }
  }
  emitPreferencesChange();
  return frozen;
}

export function configurePetPreferencesStorage(adapter: PetPreferencesStorageAdapter | null): void {
  storageAdapter = adapter;
  if (!adapter) return;
  try {
    const raw = adapter.read();
    if (raw && raw.trim().length > 0) {
      cachedPreferences = sanitizePetPreferences(JSON.parse(raw));
      emitPreferencesChange();
    }
  } catch {
    // Ignore corrupt persisted data and keep defaults.
  }
}

export function getPetPreferencesSnapshot(): PetPreferences {
  return cachedPreferences;
}

function subscribePetPreferences(listener: () => void): () => void {
  preferenceListeners.add(listener);
  return () => {
    preferenceListeners.delete(listener);
  };
}

export function usePetPreferences(): PetPreferences {
  return useSyncExternalStore(
    subscribePetPreferences,
    getPetPreferencesSnapshot,
    () => DEFAULT_PET_PREFERENCES,
  );
}

export function setPetMotionMode(mode: PetMotionMode): PetPreferences {
  const current = getPetPreferencesSnapshot();
  const nextLastActiveMode: ActivePetMotionMode = mode === "off" ? current.lastActiveMode : mode;
  if (current.mode === mode && current.lastActiveMode === nextLastActiveMode) {
    return current;
  }
  return commitPetPreferences({
    ...current,
    enabled: mode !== "off",
    mode,
    lastActiveMode: nextLastActiveMode,
  });
}

export function setPixelPetEnabled(enabled: boolean): PetPreferences {
  const current = getPetPreferencesSnapshot();
  if (enabled) {
    if (current.mode !== "off") return current;
    return commitPetPreferences({
      ...current,
      enabled: true,
      mode: current.lastActiveMode,
    });
  }
  if (current.mode === "off") return current;
  return commitPetPreferences({
    ...current,
    enabled: false,
    mode: "off",
    lastActiveMode: current.mode,
  });
}

export function togglePixelPetEnabled(): PetPreferences {
  const current = getPetPreferencesSnapshot();
  return setPixelPetEnabled(!current.enabled);
}

export function togglePetEnabled(petId: PetId): PetPreferences {
  const current = getPetPreferencesSnapshot();
  const alreadyEnabled = current.enabledPets.includes(petId);
  if (alreadyEnabled) {
    if (current.enabledPets.length <= 1) {
      return current;
    }
    return commitPetPreferences({
      ...current,
      enabledPets: current.enabledPets.filter((id) => id !== petId),
    });
  }
  const nextSet = new Set<PetId>([...current.enabledPets, petId]);
  const ordered = ALL_PET_IDS.filter((id) => nextSet.has(id));
  return commitPetPreferences({
    ...current,
    enabledPets: ordered,
  });
}

export function __resetPetPreferencesForTests(): void {
  storageAdapter = null;
  cachedPreferences = DEFAULT_PET_PREFERENCES;
  emitPreferencesChange();
}

export function resolveOnDutyPetId(faction: PetId, enabledPets: readonly PetId[]): PetId {
  if (enabledPets.includes(faction)) {
    return faction;
  }
  return enabledPets[0] ?? faction;
}

export function clampBubbleX(x: number, width: number, bubbleWidth = MOBILE_BUBBLE_MAX_WIDTH_PX) {
  return clampSharedBubbleX(x, width, bubbleWidth);
}

export interface PetBubbleState {
  readonly petId: PetId;
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly expiresAt: number;
}

export interface PetActorRenderItem {
  readonly id: PetId;
  readonly x: number;
  readonly y: number;
  readonly drawX: number;
  readonly drawY: number;
  readonly pose: PetPose;
  readonly flipX: boolean;
  readonly jumpPx: number;
  readonly isOnDuty: boolean;
  readonly showQuestionSign: boolean;
  readonly showAngerMark: boolean;
  readonly showSleepZzz: boolean;
  readonly showThinkingSpark: boolean;
}

export interface PetParticleRenderItem {
  readonly id: number;
  readonly kind: MicroEffectKind;
  readonly drawX: number;
  readonly drawY: number;
  readonly pixelSize: number;
}

export interface PetStageRenderSnapshot {
  readonly stageWidth: number;
  readonly stageHeight: number;
  readonly effectiveMode: PetMotionMode;
  readonly status: MobilePetSessionStatus;
  readonly onDutyPetId: PetId;
  readonly asleep: boolean;
  readonly celebrating: boolean;
  readonly actors: readonly PetActorRenderItem[];
  readonly particles: readonly PetParticleRenderItem[];
  readonly bubble: PetBubbleState | null;
}

export interface MobilePetEngineSyncInput {
  readonly enabledPets: readonly PetId[];
  readonly factionPetId: PetId;
  readonly status: MobilePetSessionStatus;
  readonly threadKey: string;
  readonly latestRunStatus?: string | null | undefined;
  readonly mode: PetMotionMode;
  readonly reducedMotion: boolean;
  readonly stageWidth: number;
}

const bubbleText: Partial<Record<SharedBubble["copyKey"], string>> = {
  "Bubble approval": "等你确认一下~",
  "Bubble error": "呜，出错啦…",
  "Bubble celebrate": "大功告成！",
  "Bubble calmed": "好吧，原谅你啦~",
  "Bubble petted": "呼噜噜~ 好舒服",
  "Bubble poke angry": "哼！要投喂才哄得好！",
  "Bubble poke 2": "痒痒的别闹啦~",
  "Bubble poke 3": "再戳我可要生气咯！",
  "Bubble coffee": "热咖啡续命成功！",
  "Bubble donut": "甜甜圈超好吃！",
};
const thinkingBubbleText = "认真思考中…";

export class PixelPetEngine {
  private readonly engine: SharedPetEngine;
  private status: MobilePetSessionStatus = "idle";
  private thinkingUntil = 0;

  constructor(now = 0) {
    this.engine = new SharedPetEngine(now, MOBILE_PET_LAYOUT);
  }

  sync(input: MobilePetEngineSyncInput, now: number) {
    if (input.status !== this.status)
      this.thinkingUntil = input.status === "thinking" ? now + 2000 : 0;
    this.status = input.status;
    return this.engine.sync(
      { ...input, sessionActivity: input.status, latestRunStatus: input.latestRunStatus ?? null },
      now,
    );
  }

  getStatus() {
    return this.status;
  }
  getEffectiveMode() {
    return this.engine.getEffectiveMode();
  }
  getOnDutyPetId() {
    return this.engine.getOnDutyPetId();
  }
  isCelebrating(now: number) {
    return this.engine.isCelebrating(now);
  }
  isAsleep(now: number) {
    return this.engine.isAsleep(now);
  }
  dismissBubble() {
    this.thinkingUntil = 0;
    this.engine.dismissBubble();
  }
  step(now: number) {
    this.engine.step(now);
  }
  needsAnimation(now: number) {
    return this.engine.needsAnimation(now);
  }
  nextWakeDelayMs(now: number) {
    const wake = this.engine.nextWakeDelayMs(now);
    return this.thinkingUntil > now ? Math.min(this.thinkingUntil - now, wake ?? Infinity) : wake;
  }
  pokePet(id: PetId, now: number) {
    this.thinkingUntil = 0;
    this.engine.pokePet(id, now);
  }
  petHead(id: PetId, now: number) {
    this.thinkingUntil = 0;
    this.engine.petHead(id, now);
  }
  feedPet(id: PetId, treat: PetTreatKind, now: number) {
    this.thinkingUntil = 0;
    this.engine.feedPet(id, treat, now);
  }

  getActiveBubble(now: number): PetBubbleState | null {
    const bubble = this.engine.getActiveBubble(now);
    if (bubble && (bubble.copyKey !== "Bubble handoff" || this.thinkingUntil <= now)) {
      const meta = PET_METADATA[bubble.petId];
      const text = bubble.copyKey.startsWith("Bubble poke 1")
        ? meta.pokeOneCopy
        : bubble.copyKey === "Bubble handoff"
          ? meta.name + "来当班！"
          : bubbleText[bubble.copyKey];
      return text ? { ...bubble, text } : null;
    }
    if (now >= this.thinkingUntil) return null;
    const petId = this.getOnDutyPetId();
    const actor = this.engine.getActor(petId);
    return actor
      ? {
          petId,
          text: thinkingBubbleText,
          x: actor.x,
          y: actor.y - MOBILE_PET_HEIGHT_PX,
          expiresAt: this.thinkingUntil,
        }
      : null;
  }

  getSnapshot(now: number): PetStageRenderSnapshot {
    const snap = this.engine.getSnapshot(now);
    const onDutyPetId = this.getOnDutyPetId();
    const effectiveMode = this.getEffectiveMode();
    return {
      stageWidth: snap.stageWidth,
      stageHeight: snap.stageHeight,
      effectiveMode,
      onDutyPetId,
      status: this.status,
      asleep: effectiveMode !== "off" && this.isAsleep(now),
      celebrating: effectiveMode !== "off" && this.isCelebrating(now),
      bubble: effectiveMode === "off" ? null : this.getActiveBubble(now),
      actors: snap.actors.map((actor) => ({
        ...actor,
        x: actor.x + MOBILE_PET_WIDTH_PX / 2,
        y: actor.y + MOBILE_PET_HEIGHT_PX + actor.jumpPx,
        drawX: actor.x,
        drawY: actor.y,
        isOnDuty: actor.id === onDutyPetId,
      })),
      particles: snap.particles.map((particle, index) => {
        const sprite = MICRO_EFFECT_SPRITES[particle.kind];
        return {
          ...particle,
          id: index,
          drawX: Math.round(particle.x - (sprite.width * particle.pixelSize) / 2),
          drawY: Math.round(particle.y - (sprite.height * particle.pixelSize) / 2),
        };
      }),
    };
  }
}
