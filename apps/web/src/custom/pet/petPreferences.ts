import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import { backgroundWorkHoldsCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import { useSyncExternalStore } from "react";

import type { SessionPhase, Thread } from "~/types";

export const ALL_PET_IDS = ["crab", "cat", "dragon", "whale"] as const;
export type PetId = (typeof ALL_PET_IDS)[number];

export type PetMotionMode = "vivid" | "quiet" | "off";

export interface PetPreferences {
  readonly mode: PetMotionMode;
  readonly enabledPets: readonly PetId[];
}

export type PetSessionActivity = "idle" | "running" | "approval" | "error";

export const PET_PREFERENCES_STORAGE_KEY = "stardust:custom:pixel-pet:v1";

export const DEFAULT_PET_PREFERENCES: PetPreferences = Object.freeze({
  mode: "vivid",
  enabledPets: Object.freeze([...ALL_PET_IDS]),
});

const PET_ID_SET: ReadonlySet<string> = new Set(ALL_PET_IDS);
const listeners = new Set<() => void>();
let cachedSnapshot: PetPreferences | null = null;
let cachedRaw: string | null | undefined;
let storageListenerAttached = false;

function isPetId(value: unknown): value is PetId {
  return typeof value === "string" && PET_ID_SET.has(value);
}

function isPetMotionMode(value: unknown): value is PetMotionMode {
  return value === "vivid" || value === "quiet" || value === "off";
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

function writeStorageRaw(serialized: string): void {
  if (typeof localStorage === "undefined") {
    return;
  }
  try {
    localStorage.setItem(PET_PREFERENCES_STORAGE_KEY, serialized);
  } catch {
    // Ignore storage quota or private browsing restrictions so in-memory state stays usable.
  }
}

function normalizeEnabledPets(raw: unknown): readonly PetId[] {
  if (!Array.isArray(raw)) {
    return DEFAULT_PET_PREFERENCES.enabledPets;
  }
  const seen = new Set<PetId>();
  const normalized: PetId[] = [];
  for (const entry of raw) {
    if (!isPetId(entry) || seen.has(entry)) continue;
    seen.add(entry);
    normalized.push(entry);
  }
  if (normalized.length === 0) {
    return DEFAULT_PET_PREFERENCES.enabledPets;
  }
  return Object.freeze(normalized);
}

export function parsePetPreferences(raw: string | null): PetPreferences {
  if (raw === null || raw.trim().length === 0) {
    return DEFAULT_PET_PREFERENCES;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) {
      return DEFAULT_PET_PREFERENCES;
    }
    const record = parsed as Record<string, unknown>;
    return Object.freeze({
      mode: isPetMotionMode(record.mode) ? record.mode : DEFAULT_PET_PREFERENCES.mode,
      enabledPets: normalizeEnabledPets(record.enabledPets),
    });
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
  const frozen: PetPreferences = Object.freeze({
    mode: next.mode,
    enabledPets: Object.freeze([...next.enabledPets]),
  });
  const serialized = JSON.stringify(frozen);
  cachedSnapshot = frozen;
  cachedRaw = serialized;
  writeStorageRaw(serialized);
  emitChange();
  return frozen;
}

export function setPetMotionMode(mode: PetMotionMode): PetPreferences {
  const current = getPetPreferencesSnapshot();
  if (current.mode === mode) {
    return current;
  }
  return commitPetPreferences({ ...current, mode });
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
    return "crab";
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
    return "whale";
  }
  if (
    modelText.includes("gpt") ||
    modelText.includes("codex") ||
    modelText.includes("astra") ||
    modelText.includes("sol") ||
    /\bo[134](?:[-_.]|$)/.test(modelText)
  ) {
    return "dragon";
  }

  const combinedProvider = `${providerText} ${instanceText}`;
  if (combinedProvider.includes("claude")) {
    return "crab";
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
    return "whale";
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
    return "dragon";
  }

  return "whale";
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
