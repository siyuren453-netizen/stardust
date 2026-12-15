import {
  ALL_PET_IDS,
  DEFAULT_PET_PREFERENCES as sharedDefaults,
  sanitizePetPreferences,
  type ActivePetMotionMode,
  type PetId,
  type PetMotionMode,
  type PetPreferences as SharedPetPreferences,
} from "@t3tools/shared/custom/pixel-pet";
export {
  ALL_PET_IDS,
  resolvePetFaction,
  type PetId,
  type PetMotionMode,
} from "@t3tools/shared/custom/pixel-pet";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import { backgroundWorkHoldsCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import { useSyncExternalStore } from "react";

import type { SessionPhase, Thread } from "~/types";

type PetPreferences = Omit<SharedPetPreferences, "enabled">;

export type PetSessionActivity = "idle" | "running" | "approval" | "error";

export const PET_PREFERENCES_STORAGE_KEY = "stardust:custom:pixel-pet:v1";

export const DEFAULT_PET_PREFERENCES: PetPreferences = Object.freeze({
  mode: sharedDefaults.mode,
  lastActiveMode: sharedDefaults.lastActiveMode,
  enabledPets: sharedDefaults.enabledPets,
});

const listeners = new Set<() => void>();
let cachedSnapshot: PetPreferences | null = null;
let cachedRaw: string | null | undefined;
let storageListenerAttached = false;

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

function parsePetPreferences(raw: string | null): PetPreferences {
  if (raw === null || raw.trim().length === 0) {
    return DEFAULT_PET_PREFERENCES;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    const { mode, lastActiveMode, enabledPets } = sanitizePetPreferences(parsed);
    return Object.freeze({ mode, lastActiveMode, enabledPets });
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
