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

export type ActivePetMotionMode = "vivid" | "quiet";
export type PetMotionMode = ActivePetMotionMode | "off";
export type MobilePetSessionStatus = "idle" | "thinking" | "running" | "approval" | "error";
export type PetTreatKind = "donut" | "coffee";

export interface PetPreferences {
  readonly enabled: boolean;
  readonly mode: PetMotionMode;
  readonly lastActiveMode: ActivePetMotionMode;
  readonly enabledPets: readonly PetId[];
}

export interface PetPreferencesStorageAdapter {
  readonly read: () => string | null;
  readonly write: (serialized: string) => void;
}

export const PET_PREFERENCES_STORAGE_KEY = "stardust:mobile:pixel-pet:v1";

export const DEFAULT_PET_PREFERENCES: PetPreferences = Object.freeze({
  enabled: true,
  mode: "vivid",
  lastActiveMode: "vivid",
  enabledPets: Object.freeze([...ALL_PET_IDS]),
});

export const MOBILE_PET_PIXEL_SIZE = 2.5;
export const MOBILE_PET_WIDTH_PX = PET_SPRITE_WIDTH * MOBILE_PET_PIXEL_SIZE;
export const MOBILE_PET_HEIGHT_PX = PET_SPRITE_HEIGHT * MOBILE_PET_PIXEL_SIZE;
export const MOBILE_PET_STAGE_HEIGHT_PX = 68;
export const MOBILE_BUBBLE_MAX_WIDTH_PX = 168;
export const MOBILE_FRAME_INTERVAL_MS = 120;

export const IDLE_SLEEP_MS = 45_000;
export const CELEBRATE_DURATION_MS = 2_500;
export const THINKING_BURST_DURATION_MS = 4_000;
export const WORKING_BURST_DURATION_MS = 3_500;
export const ATTENTION_BURST_DURATION_MS = 3_200;
export const ERROR_BURST_DURATION_MS = 3_200;
export const STROLL_MAX_DURATION_MS = 2_600;

const HANDOFF_DURATION_MS = 950;
const POKE_WINDOW_MS = 8_000;
const POKE_REACTION_DURATION_MS = 1_100;
const SULK_DURATION_MS = 18_000;
const SULK_ANIM_DURATION_MS = 2_400;
const PETTED_DURATION_MS = 1_800;
const TREAT_DURATION_MS = 2_000;
const BUBBLE_DURATION_MS = 2_600;
const BUBBLE_EDGE_PADDING_PX = 8;
const IDLE_ACTION_MIN_GAP_MS = 6_000;
const IDLE_ACTION_JITTER_MS = 3_000;

const STAGE_LEFT_PAD_PX = 14;
const STAGE_RIGHT_CONTROL_RESERVE_PX = 38;
const STROLL_SPEED_PX_PER_SEC = 24;

const PET_ID_SET: ReadonlySet<string> = new Set(ALL_PET_IDS);
const LEGACY_PET_ID_MAP: Readonly<Record<string, PetId>> = {
  crab: "fox",
  dragon: "owl",
  whale: "penguin",
};

const preferenceListeners = new Set<() => void>();
let storageAdapter: PetPreferencesStorageAdapter | null = null;
let cachedPreferences: PetPreferences = DEFAULT_PET_PREFERENCES;

function normalizePetId(value: unknown): PetId | null {
  if (typeof value !== "string") return null;
  if (PET_ID_SET.has(value)) return value as PetId;
  return LEGACY_PET_ID_MAP[value] ?? null;
}

function normalizeActiveMode(value: unknown): ActivePetMotionMode | null {
  if (value === "vivid" || value === "lively") return "vivid";
  if (value === "quiet") return "quiet";
  return null;
}

function normalizeMotionMode(value: unknown): PetMotionMode | null {
  if (value === "off") return "off";
  return normalizeActiveMode(value);
}

function normalizeEnabledPets(raw: unknown): readonly PetId[] {
  if (!Array.isArray(raw)) {
    return DEFAULT_PET_PREFERENCES.enabledPets;
  }
  const seen = new Set<PetId>();
  const normalized: PetId[] = [];
  for (const entry of raw) {
    const mapped = normalizePetId(entry);
    if (!mapped || seen.has(mapped)) continue;
    seen.add(mapped);
    normalized.push(mapped);
  }
  return normalized.length > 0 ? Object.freeze(normalized) : DEFAULT_PET_PREFERENCES.enabledPets;
}

function sanitizePetPreferences(raw: unknown): PetPreferences {
  if (typeof raw !== "object" || raw === null) {
    return DEFAULT_PET_PREFERENCES;
  }
  const record = raw as Record<string, unknown>;
  const mode = normalizeMotionMode(record.mode) ?? DEFAULT_PET_PREFERENCES.mode;
  const storedLastActive = normalizeActiveMode(record.lastActiveMode);
  const lastActiveMode: ActivePetMotionMode =
    mode === "off" ? (storedLastActive ?? DEFAULT_PET_PREFERENCES.lastActiveMode) : mode;

  return Object.freeze({
    enabled: mode !== "off",
    mode,
    lastActiveMode,
    enabledPets: normalizeEnabledPets(record.enabledPets),
  });
}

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

export function resolvePetFaction(input: {
  readonly provider?: string | null | undefined;
  readonly model?: string | null | undefined;
  readonly instanceId?: string | null | undefined;
}): PetId {
  const modelText = (input.model ?? "").toLowerCase();
  const providerText = (input.provider ?? "").toLowerCase();
  const instanceText = (input.instanceId ?? "").toLowerCase();

  if (
    modelText.includes("claude") ||
    modelText.includes("sonnet") ||
    modelText.includes("opus") ||
    modelText.includes("haiku")
  ) {
    return "fox";
  }
  if (
    modelText.includes("gemini") ||
    modelText.includes("antigravity") ||
    modelText.includes("gemma") ||
    modelText.includes("neon") ||
    modelText.includes("carbon") ||
    modelText.includes("hydrogen")
  ) {
    return "cat";
  }
  if (
    modelText.includes("deepseek") ||
    modelText.includes("qwen") ||
    modelText.includes("glm") ||
    modelText.includes("kimi") ||
    modelText.includes("moonshot") ||
    modelText.includes("minimax") ||
    modelText.includes("doubao") ||
    modelText.includes("ollama") ||
    modelText.includes("custom")
  ) {
    return "penguin";
  }
  if (
    modelText.includes("gpt") ||
    modelText.includes("codex") ||
    modelText.includes("astra") ||
    modelText.includes("sol") ||
    /\bo[134](?:[-_.]|$)/.test(modelText)
  ) {
    return "owl";
  }

  const combinedProvider = `${providerText} ${instanceText}`;
  if (combinedProvider.includes("claude")) return "fox";
  if (combinedProvider.includes("antigravity") || combinedProvider.includes("gemini")) return "cat";
  if (
    combinedProvider.includes("deepseek") ||
    combinedProvider.includes("opencode") ||
    combinedProvider.includes("ollama") ||
    combinedProvider.includes("custom") ||
    combinedProvider.includes("pi") ||
    combinedProvider.includes("muse")
  ) {
    return "penguin";
  }
  if (
    combinedProvider.includes("codex") ||
    combinedProvider.includes("openai") ||
    combinedProvider.includes("cursor") ||
    combinedProvider.includes("grok") ||
    combinedProvider.includes("kiro") ||
    combinedProvider.includes("fx") ||
    combinedProvider.includes("devin")
  ) {
    return "owl";
  }

  return "penguin";
}

export function resolveOnDutyPetId(faction: PetId, enabledPets: readonly PetId[]): PetId {
  if (enabledPets.includes(faction)) {
    return faction;
  }
  return enabledPets[0] ?? faction;
}

export function deriveMobilePetSessionStatus(input: {
  readonly phase?: string | null | undefined;
  readonly isThinking?: boolean | undefined;
  readonly isRunning?: boolean | undefined;
  readonly isStreaming?: boolean | undefined;
  readonly isSendBusy?: boolean | undefined;
  readonly hasPendingApproval?: boolean | undefined;
  readonly hasPendingUserInput?: boolean | undefined;
  readonly hasError?: boolean | undefined;
  readonly latestRunStatus?: string | null | undefined;
}): MobilePetSessionStatus {
  if (input.hasPendingApproval || input.hasPendingUserInput) {
    return "approval";
  }
  if (input.isThinking) {
    return "thinking";
  }
  if (
    input.isRunning ||
    input.isStreaming ||
    input.isSendBusy ||
    input.phase === "running" ||
    input.phase === "connecting"
  ) {
    return "running";
  }
  const runStatus = input.latestRunStatus ?? null;
  const cancelled =
    runStatus === "interrupted" || runStatus === "cancelled" || runStatus === "rolled_back";
  if (!cancelled && (input.hasError || runStatus === "failed")) {
    return "error";
  }
  return "idle";
}

export function resolveEffectiveMotionMode(
  mode: PetMotionMode,
  reducedMotion: boolean,
): PetMotionMode {
  if (mode === "off") return "off";
  if (reducedMotion || mode === "quiet") return "quiet";
  return "vivid";
}

function clampNumber(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.max(min, Math.min(max, value));
}

export function clampBubbleX(
  rawX: number,
  stageWidth: number,
  bubbleMaxWidth = MOBILE_BUBBLE_MAX_WIDTH_PX,
): number {
  const safeWidth = Math.max(0, stageWidth);
  const halfSpan = Math.min(bubbleMaxWidth / 2 + BUBBLE_EDGE_PADDING_PX, safeWidth / 2);
  const minX = halfSpan;
  const maxX = Math.max(minX, safeWidth - halfSpan);
  return Math.round(clampNumber(rawX, minX, maxX));
}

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
  | "handoffOut";

interface PetActorState {
  readonly id: PetId;
  x: number;
  y: number;
  homeX: number;
  targetX: number | null;
  strollUntil: number;
  facing: 1 | -1;
  reaction: PetReactionKind;
  reactionUntil: number;
  reactionAnimUntil: number;
  pokeCount: number;
  lastPokeAt: number;
  blinkUntil: number;
}

interface PetParticle {
  readonly id: number;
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

const HOME_ANCHOR_RATIOS: Readonly<Record<number, readonly number[]>> = {
  1: [0.24],
  2: [0.22, 0.72],
  3: [0.16, 0.44, 0.74],
  4: [0.13, 0.34, 0.56, 0.78],
};

function statusBurstDurationMs(status: MobilePetSessionStatus): number {
  if (status === "thinking") return THINKING_BURST_DURATION_MS;
  if (status === "running") return WORKING_BURST_DURATION_MS;
  if (status === "approval") return ATTENTION_BURST_DURATION_MS;
  if (status === "error") return ERROR_BURST_DURATION_MS;
  return 0;
}

export class PixelPetEngine {
  private actors = new Map<PetId, PetActorState>();
  private enabledPets: readonly PetId[] = ALL_PET_IDS;
  private onDutyPetId: PetId = "fox";
  private status: MobilePetSessionStatus = "idle";
  private threadKey = "";
  private mode: PetMotionMode = "vivid";
  private reducedMotion = false;
  private stageWidth = 340;

  private lastActivityAt: number;
  private lastTickAt: number;
  private celebrateUntil = 0;
  private activityBurstUntil = 0;
  private nextIdleActionAt = 0;
  private errorCalmed = false;
  private particles: PetParticle[] = [];
  private nextParticleId = 1;
  private bubble: PetBubbleState | null = null;
  private seed = 17;
  private initialized = false;
  private lastCheerBurstAt = 0;
  private lastThinkingSparkAt = 0;

  constructor(initialNow = 0) {
    this.lastActivityAt = initialNow;
    this.lastTickAt = initialNow;
    this.nextIdleActionAt = initialNow + IDLE_ACTION_MIN_GAP_MS;
  }

  private nextRand(): number {
    this.seed = (this.seed * 1664525 + 1013904223) >>> 0;
    return this.seed / 0xffffffff;
  }

  private scheduleNextIdleAction(baseTime: number): void {
    this.nextIdleActionAt =
      baseTime + IDLE_ACTION_MIN_GAP_MS + Math.round(this.nextRand() * IDLE_ACTION_JITTER_MS);
  }

  private stageMinX(): number {
    return STAGE_LEFT_PAD_PX + MOBILE_PET_WIDTH_PX / 2;
  }

  private stageMaxX(): number {
    return Math.max(
      this.stageMinX(),
      this.stageWidth - STAGE_RIGHT_CONTROL_RESERVE_PX - MOBILE_PET_WIDTH_PX / 2,
    );
  }

  private computeHomeX(index: number, count: number): number {
    const ratios = HOME_ANCHOR_RATIOS[count] ?? HOME_ANCHOR_RATIOS[4]!;
    const ratio = ratios[index] ?? 0.24;
    return clampNumber(this.stageWidth * ratio, this.stageMinX(), this.stageMaxX());
  }

  public getEffectiveMode(): PetMotionMode {
    return resolveEffectiveMotionMode(this.mode, this.reducedMotion);
  }

  public getOnDutyPetId(): PetId {
    return this.onDutyPetId;
  }

  public getStatus(): MobilePetSessionStatus {
    return this.status;
  }

  public isCelebrating(now: number): boolean {
    return this.celebrateUntil > now;
  }

  public isAsleep(now: number): boolean {
    if (this.status !== "idle" || this.celebrateUntil > now) {
      return false;
    }
    for (const id of this.enabledPets) {
      const actor = this.actors.get(id);
      if (!actor) continue;
      if (actor.reaction !== "none" && actor.reactionUntil > now) return false;
    }
    return now - this.lastActivityAt >= IDLE_SLEEP_MS;
  }

  private spawnParticle(
    kind: MicroEffectKind,
    x: number,
    y: number,
    vx: number,
    vy: number,
    now: number,
    lifetimeMs: number,
    pixelSize = MOBILE_PET_PIXEL_SIZE,
  ): void {
    if (this.getEffectiveMode() !== "vivid") return;
    if (this.particles.length >= 16) {
      this.particles.shift();
    }
    this.particles.push({
      id: this.nextParticleId++,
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
    text: string,
    now: number,
    durationMs = BUBBLE_DURATION_MS,
  ): void {
    const actor = this.actors.get(petId);
    if (!actor) return;
    this.bubble = {
      petId,
      text,
      x: clampBubbleX(actor.x, this.stageWidth),
      y: Math.max(8, actor.y - MOBILE_PET_HEIGHT_PX - 6),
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
      y: Math.max(8, actor.y - MOBILE_PET_HEIGHT_PX - 6),
    };
  }

  private emitCheerParticles(now: number): void {
    for (const id of this.enabledPets) {
      const actor = this.actors.get(id);
      if (!actor) continue;
      const topY = actor.y - MOBILE_PET_HEIGHT_PX - 3;
      if (id === "owl") {
        this.spawnParticle("spark", actor.x - 8, topY + 2, -10, -20, now, 750);
        this.spawnParticle("star", actor.x + 8, topY + 2, 10, -20, now, 850);
      } else if (id === "penguin") {
        this.spawnParticle("dropletA", actor.x - 4, topY - 2, -10, -24, now, 800);
        this.spawnParticle("dropletB", actor.x + 4, topY - 2, 10, -24, now, 800);
      } else if (id === "cat") {
        this.spawnParticle("star", actor.x - 6, topY - 1, -6, -20, now, 850);
        this.spawnParticle("star", actor.x + 6, topY - 3, 6, -22, now, 900);
      } else {
        this.spawnParticle("heart", actor.x, topY - 2, 0, -20, now, 900);
        this.spawnParticle("spark", actor.x + 7, topY - 1, 6, -18, now, 750);
      }
    }
    this.lastCheerBurstAt = now;
  }

  private startActivityBurst(status: MobilePetSessionStatus, now: number): void {
    const burstMs = statusBurstDurationMs(status);
    this.activityBurstUntil =
      burstMs > 0 && this.getEffectiveMode() === "vivid" ? now + burstMs : 0;
  }

  public sync(input: MobilePetEngineSyncInput, now: number): boolean {
    const prevMode = this.getEffectiveMode();
    const prevOnDuty = this.onDutyPetId;
    const prevStatus = this.status;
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
    this.status = input.status;

    const count = this.enabledPets.length;
    for (let index = 0; index < count; index += 1) {
      const id = this.enabledPets[index]!;
      const homeX = this.computeHomeX(index, count);
      const existing = this.actors.get(id);
      if (!existing) {
        this.actors.set(id, {
          id,
          x: homeX,
          y: MOBILE_PET_STAGE_HEIGHT_PX - 2,
          homeX,
          targetX: null,
          strollUntil: 0,
          facing: index >= Math.ceil(count / 2) ? -1 : 1,
          reaction: "none",
          reactionUntil: 0,
          reactionAnimUntil: 0,
          pokeCount: 0,
          lastPokeAt: 0,
          blinkUntil: 0,
        });
      } else {
        const previousHomeX = existing.homeX;
        existing.homeX = homeX;
        existing.y = MOBILE_PET_STAGE_HEIGHT_PX - 2;
        if (widthChanged) {
          const offset = existing.x - previousHomeX;
          existing.x = clampNumber(homeX + offset, this.stageMinX(), this.stageMaxX());
        } else {
          existing.x = clampNumber(existing.x, this.stageMinX(), this.stageMaxX());
        }
      }
    }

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
      this.startActivityBurst(input.status, now);
      return true;
    }

    let dirty =
      widthChanged || prevMode !== effectiveMode || prevEnabledKey !== this.enabledPets.join(",");

    if (prevMode !== "vivid" && effectiveMode === "vivid" && input.status !== "idle") {
      this.startActivityBurst(input.status, now);
    }

    if (prevStatus !== input.status) {
      dirty = true;
      this.lastActivityAt = now;
      this.errorCalmed = false;
      this.startActivityBurst(input.status, now);

      const wasActive =
        prevStatus === "thinking" || prevStatus === "running" || prevStatus === "approval";
      const finishedCleanly =
        sameThread &&
        wasActive &&
        input.status === "idle" &&
        input.latestRunStatus !== "failed" &&
        input.latestRunStatus !== "interrupted" &&
        input.latestRunStatus !== "cancelled" &&
        input.latestRunStatus !== "rolled_back";

      if (finishedCleanly) {
        this.celebrateUntil = now + CELEBRATE_DURATION_MS;
        this.scheduleNextIdleAction(this.celebrateUntil);
        this.emitCheerParticles(now);
        this.showBubble(this.onDutyPetId, "大功告成！", now, CELEBRATE_DURATION_MS);
      } else if (input.status === "thinking") {
        const onDuty = this.actors.get(this.onDutyPetId);
        if (onDuty) {
          this.spawnParticle(
            "spark",
            onDuty.x + 8,
            onDuty.y - MOBILE_PET_HEIGHT_PX - 3,
            4,
            -14,
            now,
            850,
          );
          this.lastThinkingSparkAt = now;
        }
        this.showBubble(this.onDutyPetId, "认真思考中…", now, 2_000);
      } else if (input.status === "approval") {
        this.showBubble(this.onDutyPetId, "等你确认一下~", now);
      } else if (input.status === "error") {
        this.showBubble(this.onDutyPetId, "呜，出错啦…", now);
      }

      if (input.status === "idle" && !finishedCleanly) {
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
        this.spawnParticle(
          "spark",
          newActor.x,
          newActor.y - MOBILE_PET_HEIGHT_PX - 3,
          0,
          -16,
          now,
          750,
        );
        this.showBubble(nextOnDuty, `${PET_METADATA[nextOnDuty].name}来当班！`, now, 2_200);
      }
      if (this.status !== "idle" && !(this.status === "error" && this.errorCalmed)) {
        this.startActivityBurst(this.status, now);
      }
    }

    return dirty;
  }

  public pokePet(petId: PetId, now: number): void {
    const actor = this.actors.get(petId);
    if (!actor || !this.enabledPets.includes(petId)) return;
    this.lastActivityAt = now;
    this.scheduleNextIdleAction(now);

    if (this.status === "error" && petId === this.onDutyPetId && !this.errorCalmed) {
      this.errorCalmed = true;
      this.activityBurstUntil = 0;
      actor.reaction = "petted";
      actor.reactionUntil = now + PETTED_DURATION_MS;
      actor.reactionAnimUntil = now + PETTED_DURATION_MS;
      actor.pokeCount = 0;
      this.spawnParticle("heart", actor.x, actor.y - MOBILE_PET_HEIGHT_PX - 3, 0, -18, now, 900);
      this.showBubble(petId, "好吧，原谅你啦~", now);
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
      this.spawnParticle(
        "anger",
        actor.x + 6,
        actor.y - MOBILE_PET_HEIGHT_PX - 3,
        3,
        -12,
        now,
        1_100,
      );
      this.showBubble(petId, "哼！要投喂才哄得好！", now, 3_000);
      return;
    }

    if (nextCount === 1) {
      actor.reaction = "poke1";
      actor.reactionUntil = now + POKE_REACTION_DURATION_MS;
      actor.reactionAnimUntil = now + POKE_REACTION_DURATION_MS;
      this.spawnParticle(
        petId === "cat" ? "star" : "spark",
        actor.x,
        actor.y - MOBILE_PET_HEIGHT_PX - 3,
        0,
        -16,
        now,
        750,
      );
      this.showBubble(petId, PET_METADATA[petId].pokeOneCopy, now);
      return;
    }

    if (nextCount === 2) {
      actor.reaction = "poke2";
      actor.reactionUntil = now + POKE_REACTION_DURATION_MS;
      actor.reactionAnimUntil = now + POKE_REACTION_DURATION_MS;
      this.spawnParticle(
        petId === "cat" ? "star" : "heart",
        actor.x,
        actor.y - MOBILE_PET_HEIGHT_PX - 3,
        0,
        -18,
        now,
        850,
      );
      this.showBubble(petId, "痒痒的别闹啦~", now);
      return;
    }

    actor.reaction = "poke3";
    actor.reactionUntil = now + POKE_REACTION_DURATION_MS;
    actor.reactionAnimUntil = now + POKE_REACTION_DURATION_MS;
    this.spawnParticle("spark", actor.x - 5, actor.y - MOBILE_PET_HEIGHT_PX - 3, -6, -15, now, 750);
    this.showBubble(petId, "再戳我可要生气咯！", now);
  }

  public petHead(petId: PetId, now: number): void {
    const actor = this.actors.get(petId);
    if (!actor || !this.enabledPets.includes(petId)) return;
    this.lastActivityAt = now;
    this.scheduleNextIdleAction(now);

    const wasUpset =
      actor.reaction === "angry" ||
      (this.status === "error" && petId === this.onDutyPetId && !this.errorCalmed);
    if (this.status === "error" && petId === this.onDutyPetId) {
      this.errorCalmed = true;
      this.activityBurstUntil = 0;
    }
    actor.pokeCount = 0;
    actor.reaction = "petted";
    actor.reactionUntil = now + PETTED_DURATION_MS;
    actor.reactionAnimUntil = now + PETTED_DURATION_MS;
    this.spawnParticle("heart", actor.x - 4, actor.y - MOBILE_PET_HEIGHT_PX - 3, -5, -18, now, 950);
    this.spawnParticle(
      petId === "cat" ? "star" : "heart",
      actor.x + 5,
      actor.y - MOBILE_PET_HEIGHT_PX - 5,
      5,
      -20,
      now,
      1_050,
    );
    this.showBubble(petId, wasUpset ? "好吧，原谅你啦~" : "呼噜噜~ 好舒服", now);
  }

  public feedPet(petId: PetId, treat: PetTreatKind, now: number): void {
    const actor = this.actors.get(petId);
    if (!actor || !this.enabledPets.includes(petId)) return;
    this.lastActivityAt = now;
    this.scheduleNextIdleAction(now);
    const wasAngry = actor.reaction === "angry";
    if (this.status === "error" && petId === this.onDutyPetId) {
      this.errorCalmed = true;
      this.activityBurstUntil = 0;
    }
    actor.pokeCount = 0;
    actor.reaction = treat;
    actor.reactionUntil = now + TREAT_DURATION_MS;
    actor.reactionAnimUntil = now + TREAT_DURATION_MS;
    this.spawnParticle(treat, actor.x, actor.y - MOBILE_PET_HEIGHT_PX - 10, 0, -8, now, 1_250);
    this.spawnParticle(
      petId === "cat" ? "star" : "heart",
      actor.x + 8,
      actor.y - MOBILE_PET_HEIGHT_PX - 5,
      6,
      -18,
      now,
      950,
    );
    this.showBubble(
      petId,
      wasAngry ? "好吧，原谅你啦~" : treat === "donut" ? "甜甜圈超好吃！" : "热咖啡续命成功！",
      now,
    );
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
      now - this.lastCheerBurstAt >= 850
    ) {
      this.emitCheerParticles(now);
    }

    if (
      effectiveMode === "vivid" &&
      this.status === "thinking" &&
      this.activityBurstUntil > now &&
      now - this.lastThinkingSparkAt >= 1_200
    ) {
      const onDuty = this.actors.get(this.onDutyPetId);
      if (onDuty) {
        this.spawnParticle(
          "spark",
          onDuty.x + 7,
          onDuty.y - MOBILE_PET_HEIGHT_PX - 2,
          4,
          -14,
          now,
          800,
        );
        this.lastThinkingSparkAt = now;
      }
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

      if (
        effectiveMode !== "vivid" ||
        asleep ||
        this.status !== "idle" ||
        this.celebrateUntil > now
      ) {
        actor.targetX = null;
        actor.strollUntil = 0;
        continue;
      }

      if (actor.targetX !== null) {
        if (actor.strollUntil <= now) {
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
      this.status === "idle" &&
      this.celebrateUntil <= now &&
      !anyActiveIdleMotion &&
      now >= this.nextIdleActionAt &&
      this.enabledPets.length > 0
    ) {
      const eligible = this.enabledPets
        .map((id) => this.actors.get(id))
        .filter(
          (actor): actor is PetActorState => actor !== undefined && actor.reaction === "none",
        );
      if (eligible.length > 0) {
        const chosen = eligible[Math.floor(this.nextRand() * eligible.length)]!;
        const roll = this.nextRand();
        if (roll < 0.5) {
          chosen.blinkUntil = now + 240;
          this.scheduleNextIdleAction(now + 240);
        } else {
          const roamRadius = Math.min(36, this.stageWidth * 0.11);
          const candidateX = clampNumber(
            chosen.homeX + (this.nextRand() * 2 - 1) * roamRadius,
            this.stageMinX(),
            this.stageMaxX(),
          );
          if (Math.abs(candidateX - chosen.x) >= 8) {
            chosen.targetX = candidateX;
            chosen.strollUntil = now + STROLL_MAX_DURATION_MS;
          } else {
            chosen.blinkUntil = now + 240;
            this.scheduleNextIdleAction(now + 240);
          }
        }
      } else {
        this.scheduleNextIdleAction(now);
      }
    }
  }

  public needsAnimation(now: number): boolean {
    if (this.getEffectiveMode() !== "vivid") {
      return false;
    }
    if (this.celebrateUntil > now || this.particles.length > 0 || this.activityBurstUntil > now) {
      return true;
    }
    if (this.isAsleep(now)) {
      return false;
    }
    for (const id of this.enabledPets) {
      const actor = this.actors.get(id);
      if (!actor) continue;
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

    if (effectiveMode === "vivid" && !asleep && this.status === "idle") {
      const nextAction = this.nextIdleActionAt > now ? this.nextIdleActionAt : now + 2_500;
      if (nextAction < sleepAt) {
        consider(nextAction);
      }
    }

    if (this.status === "idle" && !asleep) {
      consider(sleepAt);
    }

    if (!Number.isFinite(earliest)) {
      return null;
    }
    return Math.max(60, Math.ceil(earliest - now));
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
    readonly showThinkingSpark: boolean;
  } {
    const vivid = this.getEffectiveMode() === "vivid";
    const beat = vivid ? Math.floor(now / 280) : 0;
    const slowBeat = vivid ? Math.floor(now / 440) : 0;
    const fastBeat = vivid ? Math.floor(now / 160) : 0;
    const burstActive = vivid && this.activityBurstUntil > now;

    if (actor.reaction === "angry" && actor.reactionUntil > now) {
      return {
        pose: "angry",
        jumpPx: vivid && actor.reactionAnimUntil > now && fastBeat % 4 === 0 ? 1 : 0,
        showQuestionSign: false,
        showAngerMark: true,
        showSleepZzz: false,
        showThinkingSpark: false,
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
        showThinkingSpark: false,
      };
    }

    if (
      (actor.reaction === "poke1" ||
        actor.reaction === "poke2" ||
        actor.reaction === "poke3" ||
        actor.reaction === "handoffIn" ||
        actor.reaction === "handoffOut") &&
      actor.reactionUntil > now
    ) {
      return {
        pose: actor.reaction === "poke3" ? "approval" : "cheer",
        jumpPx: vivid && actor.reactionAnimUntil > now ? (fastBeat % 2 === 0 ? 4 : 1) : 2,
        showQuestionSign: false,
        showAngerMark: false,
        showSleepZzz: false,
        showThinkingSpark: false,
      };
    }

    if (this.celebrateUntil > now) {
      return {
        pose: "cheer",
        jumpPx: vivid ? (fastBeat % 2 === 0 ? 4 : 1) : 2,
        showQuestionSign: false,
        showAngerMark: false,
        showSleepZzz: false,
        showThinkingSpark: false,
      };
    }

    const isOnDuty = actor.id === this.onDutyPetId;

    if (this.status === "approval" && isOnDuty) {
      return {
        pose: "approval",
        jumpPx: burstActive && beat % 2 === 0 ? 2 : 0,
        showQuestionSign: true,
        showAngerMark: false,
        showSleepZzz: false,
        showThinkingSpark: false,
      };
    }

    if (this.status === "error" && isOnDuty && !this.errorCalmed) {
      return {
        pose: "angry",
        jumpPx: burstActive && fastBeat % 3 === 0 ? 2 : 0,
        showQuestionSign: false,
        showAngerMark: true,
        showSleepZzz: false,
        showThinkingSpark: false,
      };
    }

    if (this.status === "thinking") {
      if (isOnDuty) {
        return {
          pose: burstActive && slowBeat % 2 === 1 ? "workB" : "workA",
          jumpPx: 0,
          showQuestionSign: false,
          showAngerMark: false,
          showSleepZzz: false,
          showThinkingSpark: true,
        };
      }
      return {
        pose: actor.blinkUntil > now ? "blink" : "idle",
        jumpPx: 0,
        showQuestionSign: false,
        showAngerMark: false,
        showSleepZzz: false,
        showThinkingSpark: false,
      };
    }

    if (this.status === "running") {
      if (isOnDuty) {
        return {
          pose: burstActive && beat % 2 === 1 ? "workB" : "workA",
          jumpPx: 0,
          showQuestionSign: false,
          showAngerMark: false,
          showSleepZzz: false,
          showThinkingSpark: false,
        };
      }
      return {
        pose: actor.blinkUntil > now ? "blink" : "idle",
        jumpPx: 0,
        showQuestionSign: false,
        showAngerMark: false,
        showSleepZzz: false,
        showThinkingSpark: false,
      };
    }

    if (this.isAsleep(now)) {
      return {
        pose: "sleep",
        jumpPx: 0,
        showQuestionSign: false,
        showAngerMark: false,
        showSleepZzz: true,
        showThinkingSpark: false,
      };
    }

    if (actor.targetX !== null && actor.strollUntil > now) {
      return {
        pose: fastBeat % 2 === 0 ? "walkA" : "walkB",
        jumpPx: 0,
        showQuestionSign: false,
        showAngerMark: false,
        showSleepZzz: false,
        showThinkingSpark: false,
      };
    }

    if (actor.blinkUntil > now) {
      return {
        pose: "blink",
        jumpPx: 0,
        showQuestionSign: false,
        showAngerMark: false,
        showSleepZzz: false,
        showThinkingSpark: false,
      };
    }

    return {
      pose: "idle",
      jumpPx: 0,
      showQuestionSign: false,
      showAngerMark: false,
      showSleepZzz: false,
      showThinkingSpark: false,
    };
  }

  public getSnapshot(now: number): PetStageRenderSnapshot {
    const effectiveMode = this.getEffectiveMode();
    if (effectiveMode === "off") {
      return {
        stageWidth: this.stageWidth,
        stageHeight: MOBILE_PET_STAGE_HEIGHT_PX,
        effectiveMode,
        status: this.status,
        onDutyPetId: this.onDutyPetId,
        asleep: false,
        celebrating: false,
        actors: [],
        particles: [],
        bubble: null,
      };
    }

    const onDutyActor = this.actors.get(this.onDutyPetId);
    const actors: PetActorRenderItem[] = [];

    for (const id of this.enabledPets) {
      const actor = this.actors.get(id);
      if (!actor) continue;
      const state = this.resolveActorPose(actor, now);
      const drawX = Math.round(actor.x - MOBILE_PET_WIDTH_PX / 2);
      const drawY = Math.round(actor.y - MOBILE_PET_HEIGHT_PX - state.jumpPx);

      let flipX = actor.facing < 0;
      if (
        (this.status === "running" || this.status === "thinking") &&
        actor.id !== this.onDutyPetId &&
        onDutyActor
      ) {
        flipX = onDutyActor.x < actor.x;
      }

      actors.push({
        id: actor.id,
        x: actor.x,
        y: actor.y,
        drawX,
        drawY,
        pose: state.pose,
        flipX,
        jumpPx: state.jumpPx,
        isOnDuty: actor.id === this.onDutyPetId,
        showQuestionSign: state.showQuestionSign,
        showAngerMark: state.showAngerMark,
        showSleepZzz: state.showSleepZzz,
        showThinkingSpark: state.showThinkingSpark,
      });
    }

    const particles: PetParticleRenderItem[] = [];
    for (const particle of this.particles) {
      if (particle.expiresAt <= now) continue;
      const sprite = MICRO_EFFECT_SPRITES[particle.kind];
      const halfW = (sprite.width * particle.pixelSize) / 2;
      const halfH = (sprite.height * particle.pixelSize) / 2;
      particles.push({
        id: particle.id,
        kind: particle.kind,
        drawX: Math.round(particle.x - halfW),
        drawY: Math.round(particle.y - halfH),
        pixelSize: particle.pixelSize,
      });
    }

    return {
      stageWidth: this.stageWidth,
      stageHeight: MOBILE_PET_STAGE_HEIGHT_PX,
      effectiveMode,
      status: this.status,
      onDutyPetId: this.onDutyPetId,
      asleep: this.isAsleep(now),
      celebrating: this.isCelebrating(now),
      actors,
      particles,
      bubble: this.getActiveBubble(now),
    };
  }
}
