import { AuthOrchestrationReadScope, type EnvironmentId } from "@t3tools/contracts";
import { useEffect } from "react";

import { subscribeAtomChanges } from "../rpc/atomRegistry";
import { environmentSession, sessionHasScope } from "../state/session";
import { fetchWebCustomApi } from "./customHttpClient";
import { parseHeavyLoadQueueSseFrames } from "./heavyLoadQueueClient";
import {
  getGroupRoomsSnapshot,
  mergeGroupRoomsFromRemoteSnapshot,
  subscribeGroupRooms,
  type GroupChatRoom,
} from "./orchestratorRooms";

const API_BASE = "/api/custom/group-rooms";
const INITIAL_RETRY_MS = 1_500;
const MAX_RETRY_MS = 30_000;
const AUTH_RETRY_INITIAL_MS = 2_000;
const AUTH_RETRY_MAX_MS = 60_000;
const RECOVERY_DEBOUNCE_MS = 250;
const PUSH_DEBOUNCE_MS = 500;

export interface RemoteGroupRoomsSnapshot {
  readonly version: number;
  readonly updatedAt: string;
  readonly rooms: readonly unknown[];
}

function parseRemoteGroupRoomsSnapshot(value: unknown): RemoteGroupRoomsSnapshot | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (
    typeof record.version !== "number" ||
    !Number.isSafeInteger(record.version) ||
    record.version < 0 ||
    typeof record.updatedAt !== "string" ||
    !Array.isArray(record.rooms)
  ) {
    return null;
  }
  return {
    version: record.version,
    updatedAt: record.updatedAt,
    rooms: record.rooms,
  };
}

function serializeRoomsForServer(
  rooms: readonly GroupChatRoom[],
): readonly Record<string, unknown>[] {
  return rooms.map((room) => ({
    ...room,
    title: room.name,
  }));
}

function roomsSyncFingerprint(rooms: readonly GroupChatRoom[]): string {
  return JSON.stringify(rooms);
}

interface SyncHostState {
  readonly environmentId: EnvironmentId;
  readonly controller: AbortController;
  refCount: number;
  version: number | null;
  endpointMissing: boolean;
  connecting: boolean;
  authBlocked: boolean;
  authFailureCount: number;
  lastAuthFailureAtMs: number | null;
  retryDelayMs: number;
  retryTimer: ReturnType<typeof setTimeout> | undefined;
  pushTimer: ReturnType<typeof setTimeout> | undefined;
  pushInFlight: boolean;
  pendingPushAfterInFlight: boolean;
  lastSyncedFingerprint: string | null;
  unsubscribeSession: () => void;
  unsubscribeRooms: () => void;
  flushOnUnload: () => void;
}

const activeSyncHosts = new Map<EnvironmentId, SyncHostState>();

async function pushRoomsOnce(
  state: SyncHostState,
  rooms: readonly GroupChatRoom[],
  allowConflictRetry: boolean,
): Promise<void> {
  if (state.controller.signal.aborted || state.endpointMissing) return;
  const payload = serializeRoomsForServer(rooms);
  const fingerprint = roomsSyncFingerprint(rooms);
  if (fingerprint === state.lastSyncedFingerprint) return;

  try {
    const response = await fetchWebCustomApi(API_BASE, {
      method: "PUT",
      environmentId: state.environmentId,
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        ...(state.version !== null ? { expectedVersion: state.version } : {}),
        rooms: payload,
      }),
      signal: state.controller.signal,
    });
    if (response.status === 404) {
      state.endpointMissing = true;
      return;
    }
    const raw = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (response.ok) {
      const snapshot = parseRemoteGroupRoomsSnapshot(raw);
      if (snapshot) {
        state.version = snapshot.version;
      }
      state.lastSyncedFingerprint = fingerprint;
      return;
    }
    if (response.status === 409 && allowConflictRetry && raw && typeof raw === "object") {
      const conflictSnapshot = parseRemoteGroupRoomsSnapshot(raw.snapshot);
      if (conflictSnapshot) {
        state.version = conflictSnapshot.version;
        const merged = mergeGroupRoomsFromRemoteSnapshot(conflictSnapshot.rooms);
        await pushRoomsOnce(state, merged.rooms, false);
      }
    }
  } catch {
    // Offline or transient failures stay safe in localStorage and sync on reconnect.
  }
}

function flushSyncPush(state: SyncHostState): void {
  if (state.pushTimer !== undefined) {
    clearTimeout(state.pushTimer);
    state.pushTimer = undefined;
  }
  if (state.controller.signal.aborted || state.endpointMissing || state.authBlocked) return;
  if (state.pushInFlight) {
    state.pendingPushAfterInFlight = true;
    return;
  }
  const currentRooms = getGroupRoomsSnapshot().rooms;
  if (roomsSyncFingerprint(currentRooms) === state.lastSyncedFingerprint) return;

  state.pushInFlight = true;
  void pushRoomsOnce(state, currentRooms, true).finally(() => {
    state.pushInFlight = false;
    if (state.pendingPushAfterInFlight && !state.controller.signal.aborted) {
      state.pendingPushAfterInFlight = false;
      flushSyncPush(state);
    }
  });
}

function scheduleSyncPush(state: SyncHostState): void {
  if (state.controller.signal.aborted || state.endpointMissing || state.authBlocked) return;
  if (state.pushTimer !== undefined) {
    clearTimeout(state.pushTimer);
  }
  state.pushTimer = setTimeout(() => {
    state.pushTimer = undefined;
    flushSyncPush(state);
  }, PUSH_DEBOUNCE_MS);
}

function createSyncHostState(environmentId: EnvironmentId): SyncHostState {
  const controller = new AbortController();
  const signal = controller.signal;

  const state: SyncHostState = {
    environmentId,
    controller,
    refCount: 0,
    version: null,
    endpointMissing: false,
    connecting: false,
    authBlocked: false,
    authFailureCount: 0,
    lastAuthFailureAtMs: null,
    retryDelayMs: INITIAL_RETRY_MS,
    retryTimer: undefined,
    pushTimer: undefined,
    pushInFlight: false,
    pendingPushAfterInFlight: false,
    lastSyncedFingerprint: null,
    unsubscribeSession: () => undefined,
    unsubscribeRooms: () => undefined,
    flushOnUnload: () => undefined,
  };

  const applyRemoteSnapshot = (snapshot: RemoteGroupRoomsSnapshot) => {
    if (signal.aborted) return;
    if (state.version !== null && snapshot.version < state.version) return;
    state.version = snapshot.version;
    const beforeFingerprint = roomsSyncFingerprint(getGroupRoomsSnapshot().rooms);
    const merged = mergeGroupRoomsFromRemoteSnapshot(snapshot.rooms);
    const afterFingerprint = roomsSyncFingerprint(merged.rooms);
    const remoteNormalizedFingerprint =
      snapshot.rooms.length === merged.rooms.length ? afterFingerprint : null;
    if (remoteNormalizedFingerprint !== null) {
      state.lastSyncedFingerprint = remoteNormalizedFingerprint;
    }
    // If local had unsynced rooms that the server lacks, push the merged result back up once.
    if (merged.rooms.length > snapshot.rooms.length || beforeFingerprint !== afterFingerprint) {
      if (state.lastSyncedFingerprint !== afterFingerprint) {
        scheduleSyncPush(state);
      }
    }
  };

  const scheduleReconnect = (delayMs: number) => {
    if (signal.aborted || state.endpointMissing || state.connecting) return;
    clearTimeout(state.retryTimer);
    state.retryTimer = setTimeout(() => {
      state.retryTimer = undefined;
      void connect();
    }, delayMs);
  };

  const readEvents = async (body: ReadableStream<Uint8Array>) => {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let carry = "";
    try {
      while (!signal.aborted) {
        const chunk = await reader.read();
        if (chunk.done) break;
        const parsed = parseHeavyLoadQueueSseFrames(
          carry + decoder.decode(chunk.value, { stream: true }),
        );
        carry = parsed.rest;
        for (const frame of parsed.events) {
          if (frame.event !== "snapshot") continue;
          let payload: unknown;
          try {
            payload = JSON.parse(frame.data);
          } catch {
            continue;
          }
          const snapshot = parseRemoteGroupRoomsSnapshot(payload);
          if (!snapshot) continue;
          state.retryDelayMs = INITIAL_RETRY_MS;
          state.authBlocked = false;
          state.authFailureCount = 0;
          state.lastAuthFailureAtMs = null;
          applyRemoteSnapshot(snapshot);
        }
      }
    } finally {
      reader.releaseLock();
    }
  };

  const connect = async () => {
    if (signal.aborted || state.endpointMissing || state.connecting) return;
    state.connecting = true;
    try {
      const response = await fetchWebCustomApi(`${API_BASE}/events`, {
        environmentId,
        headers: { Accept: "text/event-stream" },
        signal,
      });
      if (response.ok && response.body && !signal.aborted) {
        state.authBlocked = false;
        state.authFailureCount = 0;
        state.lastAuthFailureAtMs = null;
        await readEvents(response.body);
      } else {
        void response.body?.cancel().catch(() => undefined);
        if (response.status === 404) {
          state.endpointMissing = true;
          return;
        }
        if (response.status === 401 || response.status === 403) {
          state.authBlocked = true;
          state.authFailureCount += 1;
          state.lastAuthFailureAtMs = Date.now();
          return;
        }
      }
    } catch {
      // Transient network interruption; reconnect with exponential backoff.
    } finally {
      state.connecting = false;
    }
    if (signal.aborted || state.endpointMissing || state.authBlocked) return;
    const delay = state.retryDelayMs;
    state.retryDelayMs = Math.min(MAX_RETRY_MS, state.retryDelayMs * 2);
    scheduleReconnect(delay);
  };

  state.unsubscribeSession = subscribeAtomChanges(
    environmentSession.sessionStateAtom(environmentId),
    (session) => {
      if (signal.aborted || state.endpointMissing || !state.authBlocked) return;
      if (!sessionHasScope(session, AuthOrchestrationReadScope)) return;
      const backoffMs = Math.min(
        AUTH_RETRY_MAX_MS,
        AUTH_RETRY_INITIAL_MS * 2 ** Math.max(0, state.authFailureCount - 1),
      );
      const elapsedMs =
        state.lastAuthFailureAtMs === null ? backoffMs : Date.now() - state.lastAuthFailureAtMs;
      const delayMs =
        state.authFailureCount === 1
          ? RECOVERY_DEBOUNCE_MS
          : Math.max(RECOVERY_DEBOUNCE_MS, backoffMs - elapsedMs);
      state.authBlocked = false;
      scheduleReconnect(delayMs);
    },
  );

  state.unsubscribeRooms = subscribeGroupRooms(() => {
    if (signal.aborted || state.endpointMissing || state.version === null) return;
    const currentFingerprint = roomsSyncFingerprint(getGroupRoomsSnapshot().rooms);
    if (currentFingerprint === state.lastSyncedFingerprint) return;
    scheduleSyncPush(state);
  });

  state.flushOnUnload = () => {
    if (state.pushTimer !== undefined) {
      flushSyncPush(state);
    }
  };

  if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    window.addEventListener("beforeunload", state.flushOnUnload);
    window.addEventListener("pagehide", state.flushOnUnload);
  }

  void connect();
  return state;
}

function acquireGroupRoomsSync(environmentId: EnvironmentId): () => void {
  let state = activeSyncHosts.get(environmentId);
  if (!state) {
    state = createSyncHostState(environmentId);
    activeSyncHosts.set(environmentId, state);
  }
  state.refCount += 1;

  let released = false;
  return () => {
    if (released) return;
    released = true;
    const current = activeSyncHosts.get(environmentId);
    if (!current || current !== state) return;
    current.refCount -= 1;
    if (current.refCount <= 0) {
      activeSyncHosts.delete(environmentId);
      clearTimeout(current.retryTimer);
      clearTimeout(current.pushTimer);
      current.controller.abort();
      current.unsubscribeSession();
      current.unsubscribeRooms();
      if (typeof window !== "undefined" && typeof window.removeEventListener === "function") {
        window.removeEventListener("beforeunload", current.flushOnUnload);
        window.removeEventListener("pagehide", current.flushOnUnload);
      }
    }
  };
}

export function useGroupRoomsServerSync(environmentId: EnvironmentId | null): void {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- maintains a shared SSE/PUT server sync lifecycle for cross-device group chat rooms
  useEffect(() => {
    if (!environmentId) return;
    return acquireGroupRoomsSync(environmentId);
  }, [environmentId]);
}
