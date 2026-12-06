import { useSyncExternalStore } from "react";
import { readUiLocale } from "~/i18n";
import {
  type MasterOrchestratorState,
  type GroupRoomsState,
  getDefaultMasterOrchestratorState,
  DEFAULT_GROUP_ROOMS_STATE,
  parseMasterOrchestratorState,
  parseGroupRoomsState,
} from "./orchestratorRoomsModel";

export const MASTER_ORCHESTRATOR_STORAGE_KEY = "stardust.custom.masterOrchestrator.v1";
export const GROUP_ROOMS_STORAGE_KEY = "stardust.custom.groupRooms.v1";

const orchestratorListeners = new Set<() => void>();
const roomsListeners = new Set<() => void>();
const storageErrorListeners = new Set<() => void>();
const uiListeners = new Set<() => void>();

let cachedOrchestrator: MasterOrchestratorState | null = null;
let cachedOrchestratorRaw: string | null | undefined;

let cachedRooms: GroupRoomsState | null = null;
let cachedRoomsRaw: string | null | undefined;

let roomsStorageError: string | null = null;
let participantsPanelOpen = false;

let windowListenerAttached = false;
let idSequence = 0;

export function nextLocalId(prefix: string): string {
  idSequence += 1;
  return `${prefix}-${Date.now().toString(36)}-${idSequence.toString(36)}`;
}

function readStorageRaw(key: string): string | null {
  if (typeof localStorage === "undefined") return null;
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

type StorageWriteResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly unavailable: boolean;
      readonly quotaExceeded: boolean;
      readonly error: string;
    };

function isQuotaExceededError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const record = error as { name?: unknown; code?: unknown };
  return (
    record.name === "QuotaExceededError" ||
    record.name === "NS_ERROR_DOM_QUOTA_REACHED" ||
    record.code === 22 ||
    record.code === 1014
  );
}

function writeStorageRaw(key: string, serialized: string): StorageWriteResult {
  if (typeof localStorage === "undefined") {
    return { ok: false, unavailable: true, quotaExceeded: false, error: "" };
  }
  try {
    localStorage.setItem(key, serialized);
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      unavailable: false,
      quotaExceeded: isQuotaExceededError(error),
      error: error instanceof Error ? error.message || error.name : String(error),
    };
  }
}

function emitOrchestratorChange(): void {
  for (const listener of orchestratorListeners) {
    listener();
  }
}

function emitRoomsChange(): void {
  for (const listener of roomsListeners) {
    listener();
  }
}

function setRoomsStorageError(next: string | null): void {
  if (roomsStorageError === next) return;
  roomsStorageError = next;
  for (const listener of storageErrorListeners) {
    listener();
  }
}

function emitUiChange(): void {
  for (const listener of uiListeners) {
    listener();
  }
}

function handleStorageEvent(event: StorageEvent): void {
  if (event.key === null || event.key === MASTER_ORCHESTRATOR_STORAGE_KEY) {
    const nextRaw =
      event.key === null ? readStorageRaw(MASTER_ORCHESTRATOR_STORAGE_KEY) : event.newValue;
    if (nextRaw !== cachedOrchestratorRaw || cachedOrchestrator === null) {
      cachedOrchestratorRaw = nextRaw;
      cachedOrchestrator = parseMasterOrchestratorState(nextRaw);
      emitOrchestratorChange();
    }
  }
  if (event.key === null || event.key === GROUP_ROOMS_STORAGE_KEY) {
    const nextRaw = event.key === null ? readStorageRaw(GROUP_ROOMS_STORAGE_KEY) : event.newValue;
    if (nextRaw !== cachedRoomsRaw || cachedRooms === null) {
      cachedRoomsRaw = nextRaw;
      cachedRooms = parseGroupRoomsState(nextRaw);
      emitRoomsChange();
    }
  }
}

function ensureStorageListener(): void {
  if (windowListenerAttached || typeof window === "undefined") {
    return;
  }
  if (typeof window.addEventListener !== "function") {
    return;
  }
  window.addEventListener("storage", handleStorageEvent);
  windowListenerAttached = true;
}

export function getMasterOrchestratorSnapshot(): MasterOrchestratorState {
  if (cachedOrchestrator !== null) {
    return cachedOrchestrator;
  }
  const raw = readStorageRaw(MASTER_ORCHESTRATOR_STORAGE_KEY);
  cachedOrchestratorRaw = raw;
  cachedOrchestrator = parseMasterOrchestratorState(raw);
  return cachedOrchestrator;
}

export function getGroupRoomsSnapshot(): GroupRoomsState {
  if (cachedRooms !== null) {
    return cachedRooms;
  }
  const raw = readStorageRaw(GROUP_ROOMS_STORAGE_KEY);
  cachedRoomsRaw = raw;
  cachedRooms = parseGroupRoomsState(raw);
  return cachedRooms;
}

export function reloadOrchestratorRoomsFromStorage(): {
  readonly orchestrator: MasterOrchestratorState;
  readonly rooms: GroupRoomsState;
} {
  const nextOrchestratorRaw = readStorageRaw(MASTER_ORCHESTRATOR_STORAGE_KEY);
  cachedOrchestratorRaw = nextOrchestratorRaw;
  cachedOrchestrator = parseMasterOrchestratorState(nextOrchestratorRaw);
  emitOrchestratorChange();

  const nextRoomsRaw = readStorageRaw(GROUP_ROOMS_STORAGE_KEY);
  cachedRoomsRaw = nextRoomsRaw;
  cachedRooms = parseGroupRoomsState(nextRoomsRaw);
  emitRoomsChange();

  return {
    orchestrator: cachedOrchestrator,
    rooms: cachedRooms,
  };
}

export function subscribeMasterOrchestrator(listener: () => void): () => void {
  ensureStorageListener();
  orchestratorListeners.add(listener);
  return () => {
    orchestratorListeners.delete(listener);
  };
}

export function subscribeGroupRooms(listener: () => void): () => void {
  ensureStorageListener();
  roomsListeners.add(listener);
  return () => {
    roomsListeners.delete(listener);
  };
}

export function useMasterOrchestratorState(): MasterOrchestratorState {
  return useSyncExternalStore(subscribeMasterOrchestrator, getMasterOrchestratorSnapshot, () =>
    getDefaultMasterOrchestratorState(readUiLocale()),
  );
}

export function useGroupChatRoomsState(): GroupRoomsState {
  return useSyncExternalStore(
    subscribeGroupRooms,
    getGroupRoomsSnapshot,
    () => DEFAULT_GROUP_ROOMS_STATE,
  );
}

export function getGroupRoomsStorageError(): string | null {
  return roomsStorageError;
}

export function clearGroupRoomsStorageError(): void {
  setRoomsStorageError(null);
}

function subscribeGroupRoomsStorageError(listener: () => void): () => void {
  storageErrorListeners.add(listener);
  return () => {
    storageErrorListeners.delete(listener);
  };
}

export function useGroupRoomsStorageError(): string | null {
  return useSyncExternalStore(
    subscribeGroupRoomsStorageError,
    getGroupRoomsStorageError,
    () => null,
  );
}

function getGroupRoomParticipantsPanelOpen(): boolean {
  return participantsPanelOpen;
}

export function setGroupRoomParticipantsPanelOpen(open: boolean): void {
  if (participantsPanelOpen === open) return;
  participantsPanelOpen = open;
  emitUiChange();
}

function subscribeGroupRoomUi(listener: () => void): () => void {
  uiListeners.add(listener);
  return () => {
    uiListeners.delete(listener);
  };
}

export function useGroupRoomParticipantsPanelOpen(): boolean {
  return useSyncExternalStore(subscribeGroupRoomUi, getGroupRoomParticipantsPanelOpen, () => false);
}

function trimRoomsStateForStorageQuota(state: GroupRoomsState): GroupRoomsState {
  const trimmedRooms = state.rooms.map((room) => {
    const keepCount =
      room.messages.length > 1
        ? Math.max(1, Math.min(20, Math.floor(room.messages.length / 2)))
        : room.messages.length;
    const trimmedMessages = room.messages.slice(-keepCount).map((message) => {
      if (!message.attachments?.some((item) => item.previewDataUrl !== undefined)) {
        return message;
      }
      const strippedAttachments = message.attachments.map(({ previewDataUrl: _dropped, ...rest }) =>
        Object.freeze(rest),
      );
      return Object.freeze({
        ...message,
        attachments: Object.freeze(strippedAttachments),
      });
    });
    return Object.freeze({
      ...room,
      messages: Object.freeze(trimmedMessages),
    });
  });
  return Object.freeze({
    rooms: Object.freeze(trimmedRooms),
    activeRoomId: state.activeRoomId,
  });
}

export function commitOrchestratorState(next: MasterOrchestratorState): MasterOrchestratorState {
  const serialized = JSON.stringify(next);
  if (
    cachedOrchestrator !== null &&
    cachedOrchestratorRaw !== undefined &&
    serialized === cachedOrchestratorRaw
  ) {
    return cachedOrchestrator;
  }
  cachedOrchestrator = Object.freeze(next);
  const written = writeStorageRaw(MASTER_ORCHESTRATOR_STORAGE_KEY, serialized);
  if (written.ok) {
    cachedOrchestratorRaw = serialized;
  }
  emitOrchestratorChange();
  return cachedOrchestrator;
}

export function commitRoomsState(next: GroupRoomsState): GroupRoomsState {
  const activeRoomId =
    next.activeRoomId !== null && next.rooms.some((room) => room.id === next.activeRoomId)
      ? next.activeRoomId
      : (next.rooms[0]?.id ?? null);
  const normalized: GroupRoomsState = Object.freeze({
    rooms: Object.freeze(next.rooms),
    activeRoomId,
  });
  const serialized = JSON.stringify(normalized);
  if (cachedRooms !== null && cachedRoomsRaw !== undefined && serialized === cachedRoomsRaw) {
    return cachedRooms;
  }

  const written = writeStorageRaw(GROUP_ROOMS_STORAGE_KEY, serialized);
  if (written.ok) {
    cachedRooms = normalized;
    cachedRoomsRaw = serialized;
    setRoomsStorageError(null);
    emitRoomsChange();
    return cachedRooms;
  }

  if (written.quotaExceeded) {
    const trimmed = trimRoomsStateForStorageQuota(normalized);
    const trimmedSerialized = JSON.stringify(trimmed);
    const retried = writeStorageRaw(GROUP_ROOMS_STORAGE_KEY, trimmedSerialized);
    if (retried.ok) {
      cachedRooms = trimmed;
      cachedRoomsRaw = trimmedSerialized;
      setRoomsStorageError(null);
      emitRoomsChange();
      return cachedRooms;
    }
    cachedRooms = normalized;
    setRoomsStorageError(retried.error || written.error || "QuotaExceededError");
    emitRoomsChange();
    return cachedRooms;
  }

  cachedRooms = normalized;
  if (!written.unavailable && written.error.length > 0) {
    setRoomsStorageError(written.error);
  }
  emitRoomsChange();
  return cachedRooms;
}

export function __resetOrchestratorRoomsForTests(): void {
  cachedOrchestrator = null;
  cachedOrchestratorRaw = undefined;
  cachedRooms = null;
  cachedRoomsRaw = undefined;
  roomsStorageError = null;
  participantsPanelOpen = false;
  orchestratorListeners.clear();
  roomsListeners.clear();
  storageErrorListeners.clear();
  uiListeners.clear();
  if (windowListenerAttached && typeof window !== "undefined") {
    if (typeof window.removeEventListener === "function") {
      window.removeEventListener("storage", handleStorageEvent);
    }
  }
  windowListenerAttached = false;
  idSequence = 0;
}
