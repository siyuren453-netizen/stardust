import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import { backgroundWorkHoldsCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import { useSyncExternalStore } from "react";

import type { SessionPhase, Thread } from "~/types";

export const ALL_PET_IDS = ["fox", "cat", "owl", "penguin"] as const;
export type PetId = (typeof ALL_PET_IDS)[number];

export type ActivePetMotionMode = "vivid" | "quiet";
export type PetMotionMode = ActivePetMotionMode | "off";

export interface PetPreferences {
  readonly mode: PetMotionMode;
  readonly lastActiveMode: ActivePetMotionMode;
  readonly enabledPets: readonly PetId[];
}

export type PetSessionActivity = "idle" | "running" | "approval" | "error";

export const PET_PREFERENCES_STORAGE_KEY = "stardust:custom:pixel-pet:v1";

export const DEFAULT_PET_PREFERENCES: PetPreferences = Object.freeze({
  mode: "vivid",
  lastActiveMode: "vivid",
  enabledPets: Object.freeze([...ALL_PET_IDS]),
});

const PET_ID_SET: ReadonlySet<string> = new Set(ALL_PET_IDS);
const LEGACY_PET_ID_MAP: Readonly<Record<string, PetId>> = {
  crab: "fox",
  dragon: "owl",
  whale: "penguin",
};

const listeners = new Set<() => void>();
let cachedSnapshot: PetPreferences | null = null;
let cachedRaw: string | null | undefined;
let storageListenerAttached = false;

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

function readStorageRaw(): string | null {
  if (typeof localStorage === "undefined") {
    return null;
  }
  try {
    return localStorage.getItem(PET_PREFERENCES_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeStorageRaw(serialized: string): boolean {
  if (typeof localStorage === "undefined") {
    return false;
  }
  try {
    localStorage.setItem(PET_PREFERENCES_STORAGE_KEY, serialized);
    return true;
  } catch {
    // Keep the in-memory snapshot usable when storage quota or private mode blocks writes.
    return false;
  }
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
  if (normalized.length === 0) {
    return DEFAULT_PET_PREFERENCES.enabledPets;
  }
  return Object.freeze(normalized);
}

export function sanitizePetPreferences(raw: unknown): PetPreferences {
  if (typeof raw !== "object" || raw === null) {
    return DEFAULT_PET_PREFERENCES;
  }
  const record = raw as Record<string, unknown>;
  const mode = normalizeMotionMode(record.mode) ?? DEFAULT_PET_PREFERENCES.mode;
  const storedLastActive = normalizeActiveMode(record.lastActiveMode);
  const lastActiveMode: ActivePetMotionMode =
    mode === "off" ? (storedLastActive ?? DEFAULT_PET_PREFERENCES.lastActiveMode) : mode;

  return Object.freeze({
    mode,
    lastActiveMode,
    enabledPets: normalizeEnabledPets(record.enabledPets),
  });
}

export function parsePetPreferences(raw: string | null): PetPreferences {
  if (raw === null || raw.trim().length === 0) {
    return DEFAULT_PET_PREFERENCES;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    return sanitizePetPreferences(parsed);
  } catch {
    return DEFAULT_PET_PREFERENCES;
  }
}

function emitChange(): void {
  for (const listener of listeners) {
    listener();
  }
}

function handleStorageEvent(event: StorageEvent): void {
  if (event.key !== null && event.key !== PET_PREFERENCES_STORAGE_KEY) {
    return;
  }
  const nextRaw = event.newValue ?? readStorageRaw();
  if (nextRaw === cachedRaw && cachedSnapshot !== null) {
    return;
  }
  cachedRaw = nextRaw;
  cachedSnapshot = parsePetPreferences(nextRaw);
  emitChange();
}

function ensureStorageListener(): void {
  if (storageListenerAttached || typeof window === "undefined") {
    return;
  }
  window.addEventListener("storage", handleStorageEvent);
  storageListenerAttached = true;
}

export function getPetPreferencesSnapshot(): PetPreferences {
  const raw = readStorageRaw();
  if (cachedSnapshot !== null && raw === cachedRaw) {
    return cachedSnapshot;
  }
  cachedRaw = raw;
  cachedSnapshot = parsePetPreferences(raw);
  return cachedSnapshot;
}

function subscribePetPreferences(listener: () => void): () => void {
  ensureStorageListener();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function usePetPreferences(): PetPreferences {
  return useSyncExternalStore(
    subscribePetPreferences,
    getPetPreferencesSnapshot,
    () => DEFAULT_PET_PREFERENCES,
  );
}

function commitPetPreferences(next: PetPreferences): PetPreferences {
  const lastActiveMode: ActivePetMotionMode = next.mode === "off" ? next.lastActiveMode : next.mode;
  const frozen: PetPreferences = Object.freeze({
    mode: next.mode,
    lastActiveMode,
    enabledPets: Object.freeze([...next.enabledPets]),
  });
  const serialized = JSON.stringify(frozen);
  cachedSnapshot = frozen;
  const persisted = writeStorageRaw(serialized);
  cachedRaw = persisted ? serialized : readStorageRaw();
  emitChange();
  return frozen;
}

export function setPetMotionMode(mode: PetMotionMode): PetPreferences {
  const current = getPetPreferencesSnapshot();
  const nextLastActiveMode: ActivePetMotionMode = mode === "off" ? current.lastActiveMode : mode;
  if (current.mode === mode && current.lastActiveMode === nextLastActiveMode) {
    return current;
  }
  return commitPetPreferences({
    ...current,
    mode,
    lastActiveMode: nextLastActiveMode,
  });
}

export function setPixelPetEnabled(enabled: boolean): PetPreferences {
  const current = getPetPreferencesSnapshot();
  if (enabled) {
    if (current.mode !== "off") {
      return current;
    }
    return commitPetPreferences({
      ...current,
      mode: current.lastActiveMode,
    });
  }
  if (current.mode === "off") {
    return current;
  }
  return commitPetPreferences({
    ...current,
    mode: "off",
    lastActiveMode: current.mode,
  });
}

export function setEnabledPets(petIds: readonly PetId[]): PetPreferences {
  const current = getPetPreferencesSnapshot();
  const normalized = normalizeEnabledPets(petIds);
  if (
    normalized.length === current.enabledPets.length &&
    normalized.every((id, index) => current.enabledPets[index] === id)
  ) {
    return current;
  }
  return commitPetPreferences({ ...current, enabledPets: normalized });
}

export function togglePetEnabled(petId: PetId): PetPreferences {
  const current = getPetPreferencesSnapshot();
  const alreadyEnabled = current.enabledPets.includes(petId);
  if (alreadyEnabled) {
    // At least one pet stays active; users can switch mode to "off" to hide the stage.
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
  return commitPetPreferences({ ...current, enabledPets: ordered });
}

export function resetPetPreferences(): PetPreferences {
  return commitPetPreferences(DEFAULT_PET_PREFERENCES);
}

export function __resetPetPreferencesCacheForTests(): void {
  cachedSnapshot = null;
  cachedRaw = undefined;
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
  if (combinedProvider.includes("claude")) {
    return "fox";
  }
  if (combinedProvider.includes("antigravity") || combinedProvider.includes("gemini")) {
    return "cat";
  }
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

export type PetThreadActivityInput = Pick<
  Thread,
  | "hasPendingApprovals"
  | "hasPendingUserInput"
  | "pendingSubagentRequest"
  | "hasActionableProposedPlan"
  | "interactionMode"
  | "pendingBackgroundTasks"
  | "settledOverride"
  | "latestRun"
  | "runtime"
>;

export function derivePetSessionActivity(input: {
  readonly phase: SessionPhase;
  readonly isSendBusy: boolean;
  readonly pendingApprovalCount: number;
  readonly pendingUserInputCount: number;
  readonly activeThread?: PetThreadActivityInput | undefined;
}): PetSessionActivity {
  const thread = input.activeThread;

  if (
    input.pendingApprovalCount > 0 ||
    input.pendingUserInputCount > 0 ||
    thread?.hasPendingApprovals ||
    thread?.hasPendingUserInput ||
    thread?.pendingSubagentRequest === "approval" ||
    thread?.pendingSubagentRequest === "user_input" ||
    (thread?.interactionMode === "plan" && thread.hasActionableProposedPlan)
  ) {
    return "approval";
  }

  if (
    input.phase === "running" ||
    input.phase === "connecting" ||
    input.isSendBusy ||
    threadRuntimeIsActive(thread?.runtime) ||
    backgroundWorkHoldsCompletion(thread?.pendingBackgroundTasks ?? [])
  ) {
    return "running";
  }

  if (thread && thread.settledOverride !== "settled") {
    const runStatus = thread.latestRun?.status ?? null;
    const cancelled =
      runStatus === "interrupted" || runStatus === "cancelled" || runStatus === "rolled_back";
    if (!cancelled && runStatus !== "completed") {
      if (runStatus === "failed" || thread.runtime?.status === "failed") {
        return "error";
      }
      if (thread.runtime?.lastError != null) {
        return "error";
      }
    }
  }

  return "idle";
}
