import { EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts";

import type {
  DiscussionRoom,
  DiscussionRoomMember,
  DiscussionRoomReply,
  DiscussionRoomRound,
} from "../features/assistants/room-store";
import { buildCustomApiUrl, fetchCustomApi, type CustomServerConnection } from "./customHttp";

export const MOBILE_GROUP_ROOMS_PATH = "/api/custom/group-rooms";

export interface GroupRoomsRemoteSnapshot {
  readonly version: number;
  readonly updatedAt: string;
  readonly rooms: ReadonlyArray<Record<string, unknown>>;
}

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

function readSnapshotRecord(raw: unknown): GroupRoomsRemoteSnapshot | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.version !== "number" || !Number.isFinite(raw.version) || raw.version < 0) {
    return null;
  }
  if (!Array.isArray(raw.rooms)) return null;
  const rooms = raw.rooms.filter((entry): entry is Record<string, unknown> => isRecord(entry));
  const updatedAt = typeof raw.updatedAt === "string" ? raw.updatedAt : "";
  return {
    version: Math.trunc(raw.version),
    updatedAt,
    rooms,
  };
}

export function parseGroupRoomsSnapshotPayload(raw: unknown): GroupRoomsRemoteSnapshot | null {
  if (!isRecord(raw) || raw.ok !== true) return null;
  return readSnapshotRecord(raw);
}

export function parseGroupRoomsConflictPayload(raw: unknown): GroupRoomsRemoteSnapshot | null {
  if (!isRecord(raw) || raw.ok !== false || raw.errorCode !== "version_conflict") {
    return null;
  }
  return readSnapshotRecord(raw.snapshot);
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

function readThreadBindingId(value: unknown): string | null {
  if (!isRecord(value)) return null;
  return nonEmptyString(value.threadId);
}

function mapNativeMembers(raw: unknown): DiscussionRoomMember[] | null {
  if (!Array.isArray(raw)) return null;
  const members: DiscussionRoomMember[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const assistantId = nonEmptyString(item.assistantId);
    const threadId = nonEmptyString(item.threadId);
    const name = nonEmptyString(item.name);
    if (!assistantId || !threadId || !name) continue;
    members.push({
      assistantId: ThreadId.make(assistantId),
      threadId: ThreadId.make(threadId),
      name,
    });
  }
  return members;
}

function mapWebParticipantsToMembers(raw: unknown): {
  readonly members: DiscussionRoomMember[];
  readonly assistantIdByParticipantId: ReadonlyMap<string, ThreadId>;
} {
  if (!Array.isArray(raw)) {
    return { members: [], assistantIdByParticipantId: new Map() };
  }
  const members: DiscussionRoomMember[] = [];
  const assistantIdByParticipantId = new Map<string, ThreadId>();
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const participantId = nonEmptyString(item.id);
    const assistantRefId = readThreadBindingId(item.assistantRef);
    const threadRefId = readThreadBindingId(item.threadRef);
    const resolvedAssistantId = assistantRefId ?? threadRefId ?? participantId;
    const resolvedThreadId = threadRefId ?? assistantRefId ?? participantId;
    const name =
      nonEmptyString(item.name) ?? nonEmptyString(item.handle) ?? resolvedAssistantId ?? null;
    if (!resolvedAssistantId || !resolvedThreadId || !name) continue;
    const assistantId = ThreadId.make(resolvedAssistantId);
    const threadId = ThreadId.make(resolvedThreadId);
    members.push({ assistantId, threadId, name });
    if (participantId) {
      assistantIdByParticipantId.set(participantId, assistantId);
    }
  }
  return { members, assistantIdByParticipantId };
}

function mapNativeRounds(raw: unknown): DiscussionRoomRound[] | null {
  if (!Array.isArray(raw)) return null;
  const rounds: DiscussionRoomRound[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const id = nonEmptyString(item.id);
    const prompt = typeof item.prompt === "string" ? item.prompt : null;
    const createdAt = nonEmptyString(item.createdAt);
    if (!id || prompt === null || !createdAt) continue;
    const replies: DiscussionRoomReply[] = [];
    if (Array.isArray(item.replies)) {
      for (const reply of item.replies) {
        if (!isRecord(reply)) continue;
        const memberId = nonEmptyString(reply.memberId);
        const messageId = nonEmptyString(reply.messageId);
        if (!memberId || !messageId) continue;
        const error = nonEmptyString(reply.error);
        const text = nonEmptyString(reply.text);
        replies.push({
          memberId: ThreadId.make(memberId),
          messageId: MessageId.make(messageId),
          ...(error ? { error } : {}),
          ...(text ? { text } : {}),
        });
      }
    }
    const summaryMessageId = nonEmptyString(item.summaryMessageId);
    const summaryText = nonEmptyString(item.summaryText);
    rounds.push({
      id,
      prompt,
      createdAt,
      replies,
      ...(summaryMessageId ? { summaryMessageId: MessageId.make(summaryMessageId) } : {}),
      ...(summaryText ? { summaryText } : {}),
    });
  }
  return rounds;
}

function mapWebMessagesToRounds(
  rawMessages: unknown,
  members: readonly DiscussionRoomMember[],
  assistantIdByParticipantId: ReadonlyMap<string, ThreadId>,
): DiscussionRoomRound[] {
  if (!Array.isArray(rawMessages)) return [];
  const rounds: Array<{
    id: string;
    prompt: string;
    createdAt: string;
    replies: DiscussionRoomReply[];
    summaryMessageId?: MessageId;
    summaryText?: string;
  }> = [];

  for (const [index, raw] of rawMessages.entries()) {
    if (!isRecord(raw)) continue;
    const role = raw.role;
    const id = nonEmptyString(raw.id) ?? `remote-msg-${index + 1}`;
    const createdAt =
      nonEmptyString(raw.createdAt) ?? nonEmptyString(raw.updatedAt) ?? new Date(0).toISOString();
    const text = typeof raw.text === "string" ? raw.text : "";

    if (role === "user") {
      rounds.push({
        id,
        prompt: text,
        createdAt,
        replies: [],
      });
      continue;
    }

    if (role !== "assistant") continue;
    let currentRound = rounds.at(-1);
    if (!currentRound) {
      currentRound = {
        id: `remote-round-${index + 1}`,
        prompt: "",
        createdAt,
        replies: [],
      };
      rounds.push(currentRound);
    }

    if (raw.kind === "summary") {
      currentRound.summaryMessageId = MessageId.make(id);
      if (text.trim().length > 0) {
        currentRound.summaryText = text;
      }
      continue;
    }

    const participantId = nonEmptyString(raw.participantId);
    const threadRefId = readThreadBindingId(raw.threadRef);
    const authorName = nonEmptyString(raw.authorName);
    const matchedMemberId =
      (participantId ? assistantIdByParticipantId.get(participantId) : undefined) ??
      (threadRefId
        ? members.find(
            (m) => String(m.threadId) === threadRefId || String(m.assistantId) === threadRefId,
          )?.assistantId
        : undefined) ??
      (authorName ? members.find((m) => m.name === authorName)?.assistantId : undefined) ??
      members[0]?.assistantId ??
      (participantId ? ThreadId.make(participantId) : undefined) ??
      (threadRefId ? ThreadId.make(threadRefId) : undefined);

    if (!matchedMemberId) continue;
    const error = nonEmptyString(raw.error);
    const replyText = text.trim().length > 0 ? text : undefined;
    currentRound.replies.push({
      memberId: matchedMemberId,
      messageId: MessageId.make(id),
      ...(error ? { error } : {}),
      ...(replyText ? { text: replyText } : {}),
    });
  }

  return rounds.map((round) => ({
    id: round.id,
    prompt: round.prompt,
    createdAt: round.createdAt,
    replies: round.replies,
    ...(round.summaryMessageId ? { summaryMessageId: round.summaryMessageId } : {}),
    ...(round.summaryText ? { summaryText: round.summaryText } : {}),
  }));
}

export function mapRemoteRecordToDiscussionRoom(
  raw: Record<string, unknown>,
): DiscussionRoom | null {
  const id = nonEmptyString(raw.id);
  if (!id) return null;
  const title = nonEmptyString(raw.title) ?? nonEmptyString(raw.name);
  if (!title) return null;

  const nativeMembers = mapNativeMembers(raw.members);
  const webParticipants = mapWebParticipantsToMembers(raw.participants);
  const members =
    nativeMembers && nativeMembers.length > 0
      ? nativeMembers
      : webParticipants.members.length > 0
        ? webParticipants.members
        : (nativeMembers ?? []);

  const nativeRounds = mapNativeRounds(raw.rounds);
  const rounds =
    nativeRounds !== null
      ? nativeRounds
      : mapWebMessagesToRounds(raw.messages, members, webParticipants.assistantIdByParticipantId);

  const createdAt = nonEmptyString(raw.createdAt) ?? rounds[0]?.createdAt ?? undefined;
  const updatedAt =
    nonEmptyString(raw.updatedAt) ?? rounds.at(-1)?.createdAt ?? createdAt ?? undefined;

  return {
    id,
    title,
    members,
    rounds,
    ...(createdAt ? { createdAt } : {}),
    ...(updatedAt ? { updatedAt } : {}),
  };
}

export function serializeDiscussionRoomToRemoteRecord(
  room: DiscussionRoom,
  environmentId: EnvironmentId,
  previousRemoteRecord?: Record<string, unknown>,
): Record<string, unknown> {
  const nowIso = new Date().toISOString();
  const createdAt =
    room.createdAt ??
    nonEmptyString(previousRemoteRecord?.createdAt) ??
    room.rounds[0]?.createdAt ??
    nowIso;
  const updatedAt =
    room.updatedAt ??
    room.rounds.at(-1)?.createdAt ??
    nonEmptyString(previousRemoteRecord?.updatedAt) ??
    createdAt;

  const base: Record<string, unknown> = previousRemoteRecord ? { ...previousRemoteRecord } : {};
  if (!Array.isArray(base.participants)) {
    base.participants = room.members.map((member) => ({
      id: String(member.assistantId),
      name: member.name,
      handle: member.name,
      threadRef: { environmentId: String(environmentId), threadId: String(member.threadId) },
      assistantRef: { environmentId: String(environmentId), threadId: String(member.assistantId) },
    }));
  }

  return {
    ...base,
    id: room.id,
    title: room.title,
    name: room.title,
    createdAt,
    updatedAt,
    members: room.members,
    rounds: room.rounds,
  };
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

function roomCompletenessScore(room: DiscussionRoom): number {
  let score = room.rounds.length * 10 + room.members.length;
  for (const round of room.rounds) {
    score += round.replies.length * 2;
    if (round.summaryMessageId || round.summaryText) score += 3;
  }
  return score;
}

export function mergeDiscussionRoomsByUpdatedAt(input: {
  readonly localRooms: readonly DiscussionRoom[];
  readonly remoteRooms: readonly DiscussionRoom[];
  readonly deletedAtById?: ReadonlyMap<string, number> | undefined;
  readonly previouslySyncedIds?: ReadonlySet<string> | undefined;
  readonly remoteSnapshotUpdatedAtMs?: number | undefined;
  readonly preferLocalOnTie?: boolean | undefined;
}): {
  readonly merged: readonly DiscussionRoom[];
  readonly changedLocal: boolean;
  readonly differsFromRemote: boolean;
} {
  const localById = new Map<string, DiscussionRoom>();
  for (const room of input.localRooms) {
    localById.set(room.id, room);
  }
  const remoteById = new Map<string, DiscussionRoom>();
  for (const room of input.remoteRooms) {
    remoteById.set(room.id, room);
  }

  const orderedIds: string[] = [];
  const seen = new Set<string>();
  for (const room of input.localRooms) {
    if (!seen.has(room.id)) {
      seen.add(room.id);
      orderedIds.push(room.id);
    }
  }
  for (const room of input.remoteRooms) {
    if (!seen.has(room.id)) {
      seen.add(room.id);
      orderedIds.push(room.id);
    }
  }

  const merged: DiscussionRoom[] = [];
  for (const id of orderedIds) {
    const local = localById.get(id);
    const remote = remoteById.get(id);
    const deletedAtMs = input.deletedAtById?.get(id);

    if (!local && remote) {
      const remoteMs = resolveDiscussionRoomUpdatedAtMs(remote);
      if (deletedAtMs !== undefined && remoteMs <= deletedAtMs) {
        continue;
      }
      merged.push(remote);
      continue;
    }

    if (local && !remote) {
      const localMs = resolveDiscussionRoomUpdatedAtMs(local);
      const wasSyncedBefore = input.previouslySyncedIds?.has(id) === true;
      const snapshotMs = input.remoteSnapshotUpdatedAtMs ?? 0;
      if (wasSyncedBefore && snapshotMs > 0 && localMs <= snapshotMs) {
        continue;
      }
      merged.push(local);
      continue;
    }

    if (local && remote) {
      const localMs = resolveDiscussionRoomUpdatedAtMs(local);
      const remoteMs = resolveDiscussionRoomUpdatedAtMs(remote);
      if (remoteMs > localMs) {
        merged.push(remote);
      } else if (localMs > remoteMs) {
        merged.push(local);
      } else {
        const localScore = roomCompletenessScore(local);
        const remoteScore = roomCompletenessScore(remote);
        if (remoteScore > localScore) {
          merged.push(remote);
        } else if (localScore > remoteScore) {
          merged.push(local);
        } else {
          merged.push(input.preferLocalOnTie ? local : remote);
        }
      }
    }
  }

  merged.sort((left, right) => {
    const delta = resolveDiscussionRoomUpdatedAtMs(right) - resolveDiscussionRoomUpdatedAtMs(left);
    if (delta !== 0) return delta;
    return left.id.localeCompare(right.id);
  });

  const changedLocal = JSON.stringify(merged) !== JSON.stringify(input.localRooms);
  const differsFromRemote = JSON.stringify(merged) !== JSON.stringify(input.remoteRooms);
  return { merged, changedLocal, differsFromRemote };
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

    const fetched = await fetchMobileGroupRooms({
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
