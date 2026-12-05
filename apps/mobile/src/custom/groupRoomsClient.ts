import {
  mapRemoteRecordToDiscussionRoom,
  serializeDiscussionRoomToRemoteRecord,
  parseGroupRoomsSnapshotPayload,
  parseGroupRoomsConflictPayload,
  mergeGroupRoomsByUpdatedAt as mergeDiscussionRoomsByUpdatedAt,
  type GroupRoomsRemoteSnapshot,
} from "@t3tools/shared/custom/group-rooms";
export {
  mapRemoteRecordToDiscussionRoom,
  serializeDiscussionRoomToRemoteRecord,
  parseGroupRoomsSnapshotPayload,
  parseGroupRoomsConflictPayload,
  mergeGroupRoomsByUpdatedAt as mergeDiscussionRoomsByUpdatedAt,
  type GroupRoomsRemoteSnapshot,
} from "@t3tools/shared/custom/group-rooms";
import type { EnvironmentId } from "@t3tools/contracts";

import type { DiscussionRoom } from "@t3tools/shared/custom/group-rooms";
import { buildCustomApiUrl, fetchCustomApi, type CustomServerConnection } from "./customHttp";

export const MOBILE_GROUP_ROOMS_PATH = "/api/custom/group-rooms";

export type GroupRoomsFetchResult =
  | { readonly ok: true; readonly snapshot: GroupRoomsRemoteSnapshot }
  | { readonly ok: false; readonly unsupported: true; readonly statusCode: 404 }
  | {
      readonly ok: false;
      readonly unsupported?: false | undefined;
      readonly statusCode?: number | undefined;
      readonly error: string;
    };

export type GroupRoomsPutResult =
  | { readonly ok: true; readonly snapshot: GroupRoomsRemoteSnapshot }
  | {
      readonly ok: false;
      readonly conflict: true;
      readonly statusCode: 409;
      readonly snapshot: GroupRoomsRemoteSnapshot;
    }
  | { readonly ok: false; readonly unsupported: true; readonly statusCode: 404 }
  | {
      readonly ok: false;
      readonly conflict?: false | undefined;
      readonly unsupported?: false | undefined;
      readonly statusCode?: number | undefined;
      readonly error: string;
    };

export type GroupRoomsSyncMode = "synced" | "local-only";

export interface GroupRoomsSyncResult {
  readonly ok: boolean;
  readonly mode: GroupRoomsSyncMode;
  readonly version?: number | undefined;
  readonly rooms: readonly DiscussionRoom[];
  readonly changedLocal: boolean;
  readonly pushedRemote: boolean;
  readonly retriedConflict?: boolean | undefined;
  readonly error?: string | undefined;
}

export interface GroupRoomsPushResult {
  readonly ok: boolean;
  readonly mode: GroupRoomsSyncMode;
  readonly version?: number | undefined;
  readonly rooms: readonly DiscussionRoom[];
  readonly retriedConflict?: boolean | undefined;
  readonly error?: string | undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function parseIsoMs(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return Math.trunc(value);
  }
  if (typeof value !== "string") return 0;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.trunc(parsed) : 0;
}

function readErrorMessage(payload: unknown, status: number): string {
  if (isRecord(payload)) {
    const serverError = nonEmptyString(payload.error) ?? nonEmptyString(payload.message);
    if (serverError) return serverError;
  }
  return `HTTP ${status}`;
}

export async function fetchMobileGroupRooms(input: {
  readonly connection: CustomServerConnection | null | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<GroupRoomsFetchResult> {
  if (
    !input.connection ||
    !buildCustomApiUrl(input.connection.httpBaseUrl, MOBILE_GROUP_ROOMS_PATH)
  ) {
    return { ok: false, error: "disconnected" };
  }

  try {
    const response = await fetchCustomApi({
      connection: input.connection,
      pathname: MOBILE_GROUP_ROOMS_PATH,
      method: "GET",
      fetchImpl: input.fetchImpl,
      signal: input.signal,
    });
    if (response.status === 404) {
      return { ok: false, unsupported: true, statusCode: 404 };
    }
    const payload: unknown = await response.json().catch(() => null);
    const snapshot = response.ok ? parseGroupRoomsSnapshotPayload(payload) : null;
    if (!snapshot) {
      return {
        ok: false,
        statusCode: response.status,
        error: readErrorMessage(payload, response.status),
      };
    }
    return { ok: true, snapshot };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

export async function putMobileGroupRooms(input: {
  readonly connection: CustomServerConnection | null | undefined;
  readonly expectedVersion?: number | undefined;
  readonly rooms: ReadonlyArray<Record<string, unknown>>;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<GroupRoomsPutResult> {
  if (
    !input.connection ||
    !buildCustomApiUrl(input.connection.httpBaseUrl, MOBILE_GROUP_ROOMS_PATH)
  ) {
    return { ok: false, error: "disconnected" };
  }

  try {
    const response = await fetchCustomApi({
      connection: input.connection,
      pathname: MOBILE_GROUP_ROOMS_PATH,
      method: "PUT",
      includeJsonContentType: true,
      body: JSON.stringify({
        ...(input.expectedVersion !== undefined ? { expectedVersion: input.expectedVersion } : {}),
        rooms: input.rooms,
      }),
      fetchImpl: input.fetchImpl,
      signal: input.signal,
    });
    if (response.status === 404) {
      return { ok: false, unsupported: true, statusCode: 404 };
    }
    const payload: unknown = await response.json().catch(() => null);
    if (response.status === 409) {
      const conflictSnapshot = parseGroupRoomsConflictPayload(payload);
      if (conflictSnapshot) {
        return { ok: false, conflict: true, statusCode: 409, snapshot: conflictSnapshot };
      }
      return {
        ok: false,
        statusCode: 409,
        error: readErrorMessage(payload, 409),
      };
    }
    const snapshot = response.ok ? parseGroupRoomsSnapshotPayload(payload) : null;
    if (!snapshot) {
      return {
        ok: false,
        statusCode: response.status,
        error: readErrorMessage(payload, response.status),
      };
    }
    return { ok: true, snapshot };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

export function resolveDiscussionRoomUpdatedAtMs(room: DiscussionRoom): number {
  const explicit = parseIsoMs(room.updatedAt);
  if (explicit > 0) return explicit;
  let latestRound = 0;
  for (const round of room.rounds) {
    const ms = parseIsoMs(round.createdAt);
    if (ms > latestRound) latestRound = ms;
  }
  if (latestRound > 0) return latestRound;
  return parseIsoMs(room.createdAt);
}

interface EnvironmentGroupRoomsSyncState {
  connectionKey: string | null;
  version: number | undefined;
  unsupported404: boolean;
  remoteRawById: Map<string, Record<string, unknown>>;
  syncedRoomIds: Set<string>;
  deletedAtById: Map<string, number>;
}

function buildConnectionKey(connection: CustomServerConnection | null | undefined): string | null {
  if (!connection) return null;
  return `${connection.httpBaseUrl.trim().replace(/\/+$/u, "")}\0${
    connection.authorizationHeader ?? connection.dpop?.accessToken ?? connection.bearerToken ?? ""
  }`;
}

export function createGroupRoomsSyncCoordinator() {
  const states = new Map<EnvironmentId, EnvironmentGroupRoomsSyncState>();

  function getOrCreateState(
    environmentId: EnvironmentId,
    connection: CustomServerConnection | null | undefined,
  ): EnvironmentGroupRoomsSyncState {
    const nextKey = buildConnectionKey(connection);
    let state = states.get(environmentId);
    if (!state) {
      state = {
        connectionKey: nextKey,
        version: undefined,
        unsupported404: false,
        remoteRawById: new Map(),
        syncedRoomIds: new Set(),
        deletedAtById: new Map(),
      };
      states.set(environmentId, state);
      return state;
    }
    if (nextKey !== null && state.connectionKey !== nextKey) {
      state.connectionKey = nextKey;
      state.unsupported404 = false;
    }
    return state;
  }

  function recordRemoteSnapshot(
    state: EnvironmentGroupRoomsSyncState,
    snapshot: GroupRoomsRemoteSnapshot,
  ): DiscussionRoom[] {
    state.version = snapshot.version;
    state.unsupported404 = false;
    const nextRaw = new Map<string, Record<string, unknown>>();
    const mapped: DiscussionRoom[] = [];
    for (const raw of snapshot.rooms) {
      const room = mapRemoteRecordToDiscussionRoom(raw);
      if (!room) continue;
      nextRaw.set(room.id, raw);
      mapped.push(room);
    }
    state.remoteRawById = nextRaw;
    state.syncedRoomIds = new Set(mapped.map((room) => room.id));
    return mapped;
  }

  function serializeRooms(
    state: EnvironmentGroupRoomsSyncState,
    environmentId: EnvironmentId,
    rooms: readonly DiscussionRoom[],
  ): Record<string, unknown>[] {
    return rooms.map((room) =>
      serializeDiscussionRoomToRemoteRecord(room, environmentId, state.remoteRawById.get(room.id)),
    );
  }

  async function pushToServer(input: {
    readonly environmentId: EnvironmentId;
    readonly connection: CustomServerConnection | null | undefined;
    readonly rooms: readonly DiscussionRoom[];
    readonly deletedRoomIds?: readonly string[] | undefined;
    readonly applyMergedRooms?: ((rooms: readonly DiscussionRoom[]) => void) | undefined;
    readonly fetchImpl?: typeof fetch | undefined;
    readonly signal?: AbortSignal | undefined;
    readonly nowMs?: (() => number) | undefined;
  }): Promise<GroupRoomsPushResult> {
    const state = getOrCreateState(input.environmentId, input.connection);
    const nowEpoch = (input.nowMs ?? Date.now)();
    for (const deletedId of input.deletedRoomIds ?? []) {
      state.deletedAtById.set(deletedId, nowEpoch);
    }
    for (const room of input.rooms) {
      state.deletedAtById.delete(room.id);
    }

    if (!input.connection || state.unsupported404) {
      return { ok: true, mode: "local-only", rooms: input.rooms };
    }

    const firstPut = await putMobileGroupRooms({
      connection: input.connection,
      expectedVersion: state.version,
      rooms: serializeRooms(state, input.environmentId, input.rooms),
      fetchImpl: input.fetchImpl,
      signal: input.signal,
    });

    if (firstPut.ok) {
      recordRemoteSnapshot(state, firstPut.snapshot);
      return {
        ok: true,
        mode: "synced",
        version: firstPut.snapshot.version,
        rooms: input.rooms,
      };
    }

    if ("unsupported" in firstPut && firstPut.unsupported) {
      state.unsupported404 = true;
      return { ok: true, mode: "local-only", rooms: input.rooms };
    }

    if ("conflict" in firstPut && firstPut.conflict) {
      const remoteRooms = recordRemoteSnapshot(state, firstPut.snapshot);
      const merged = mergeDiscussionRoomsByUpdatedAt({
        localRooms: input.rooms,
        remoteRooms,
        deletedAtById: state.deletedAtById,
        preferLocalOnTie: true,
      });
      if (merged.changedLocal) {
        input.applyMergedRooms?.(merged.merged);
      }

      const retryPut = await putMobileGroupRooms({
        connection: input.connection,
        expectedVersion: firstPut.snapshot.version,
        rooms: serializeRooms(state, input.environmentId, merged.merged),
        fetchImpl: input.fetchImpl,
        signal: input.signal,
      });

      if (retryPut.ok) {
        recordRemoteSnapshot(state, retryPut.snapshot);
        return {
          ok: true,
          mode: "synced",
          version: retryPut.snapshot.version,
          rooms: merged.merged,
          retriedConflict: true,
        };
      }

      if ("unsupported" in retryPut && retryPut.unsupported) {
        state.unsupported404 = true;
        return {
          ok: true,
          mode: "local-only",
          rooms: merged.merged,
          retriedConflict: true,
        };
      }

      return {
        ok: false,
        mode: "local-only",
        rooms: merged.merged,
        retriedConflict: true,
        error: "error" in retryPut ? retryPut.error : "version_conflict",
      };
    }

    return {
      ok: false,
      mode: "local-only",
      rooms: input.rooms,
      error: firstPut.error,
    };
  }

  async function syncFromServer(input: {
    readonly environmentId: EnvironmentId;
    readonly connection: CustomServerConnection | null | undefined;
    readonly snapshot?: GroupRoomsRemoteSnapshot | undefined;
    readonly readLocalRooms: () => readonly DiscussionRoom[];
    readonly applyMergedRooms: (rooms: readonly DiscussionRoom[]) => void;
    readonly fetchImpl?: typeof fetch | undefined;
    readonly signal?: AbortSignal | undefined;
    readonly nowMs?: (() => number) | undefined;
  }): Promise<GroupRoomsSyncResult> {
    const state = getOrCreateState(input.environmentId, input.connection);
    const localRooms = input.readLocalRooms();

    if (!input.connection || state.unsupported404) {
      return {
        ok: true,
        mode: "local-only",
        rooms: localRooms,
        changedLocal: false,
        pushedRemote: false,
      };
    }

    const fetched = input.snapshot
      ? { ok: true as const, snapshot: input.snapshot }
      : await fetchMobileGroupRooms({
          connection: input.connection,
          fetchImpl: input.fetchImpl,
          signal: input.signal,
        });

    if (!fetched.ok) {
      if ("unsupported" in fetched && fetched.unsupported) {
        state.unsupported404 = true;
        return {
          ok: true,
          mode: "local-only",
          rooms: localRooms,
          changedLocal: false,
          pushedRemote: false,
        };
      }
      return {
        ok: false,
        mode: "local-only",
        rooms: localRooms,
        changedLocal: false,
        pushedRemote: false,
        error: fetched.error,
      };
    }

    if (
      input.signal?.aborted ||
      (state.version !== undefined && fetched.snapshot.version < state.version)
    )
      return {
        ok: true,
        mode: "synced",
        rooms: input.readLocalRooms(),
        changedLocal: false,
        pushedRemote: false,
      };
    const previousSyncedIds = new Set(state.syncedRoomIds);
    const remoteRooms = recordRemoteSnapshot(state, fetched.snapshot);
    const latestLocalRooms = input.readLocalRooms();
    const { merged, changedLocal, differsFromRemote } = mergeDiscussionRoomsByUpdatedAt({
      localRooms: latestLocalRooms,
      remoteRooms,
      deletedAtById: state.deletedAtById,
      previouslySyncedIds: previousSyncedIds,
      remoteSnapshotUpdatedAtMs: parseIsoMs(fetched.snapshot.updatedAt),
      preferLocalOnTie: false,
    });

    if (changedLocal) {
      input.applyMergedRooms(merged);
    }

    if (differsFromRemote && !input.signal?.aborted) {
      const pushed = await pushToServer({
        environmentId: input.environmentId,
        connection: input.connection,
        rooms: merged,
        applyMergedRooms: input.applyMergedRooms,
        fetchImpl: input.fetchImpl,
        signal: input.signal,
        nowMs: input.nowMs,
      });
      return {
        ok: pushed.ok,
        mode: pushed.mode,
        version: pushed.version ?? state.version,
        rooms: pushed.rooms,
        changedLocal: changedLocal || pushed.rooms !== merged,
        pushedRemote: pushed.mode === "synced",
        ...(pushed.retriedConflict ? { retriedConflict: true } : {}),
        ...(pushed.error ? { error: pushed.error } : {}),
      };
    }

    return {
      ok: true,
      mode: "synced",
      version: fetched.snapshot.version,
      rooms: merged,
      changedLocal,
      pushedRemote: false,
    };
  }

  return {
    syncFromServer,
    pushToServer,
    resetForTests() {
      states.clear();
    },
    getVersionForTests(environmentId: EnvironmentId) {
      return states.get(environmentId)?.version;
    },
    isUnsupportedForTests(environmentId: EnvironmentId) {
      return states.get(environmentId)?.unsupported404 ?? false;
    },
  };
}

export const mobileGroupRoomsSync = createGroupRoomsSyncCoordinator();
