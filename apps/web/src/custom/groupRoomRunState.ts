import type { PendingThreadRequests } from "@t3tools/client-runtime/state/thread-requests";
import type { ScopedThreadRef } from "@t3tools/contracts";
import type { ActiveRoomRunSession } from "./groupRoomRuns";
import type { GroupRoomMessagePendingRequests, GroupRoomRunSnapshot } from "./groupRoomRunTypes";

export interface MutableRoomRunEntry {
  readonly roomId: string;
  session: ActiveRoomRunSession | null;
  stopping: boolean;
  currentRound: number;
  inProgressMessageIds: string[];
  liveReplyByMessageId: Record<string, string>;
  pendingRequestsByMessageId: Record<string, GroupRoomMessagePendingRequests>;
  recoverySubscriptions: Map<string, () => void>;
  snapshot: GroupRoomRunSnapshot;
}

const EMPTY_IN_PROGRESS_IDS: readonly string[] = Object.freeze([]);
const EMPTY_LIVE_REPLIES: Readonly<Record<string, string>> = Object.freeze({});
const EMPTY_PENDING_REQUESTS: Readonly<Record<string, GroupRoomMessagePendingRequests>> =
  Object.freeze({});

export const IDLE_ROOM_RUN_SNAPSHOT: GroupRoomRunSnapshot = Object.freeze({
  roomId: null,
  isRunning: false,
  stopping: false,
  currentRound: 0,
  inProgressMessageIds: EMPTY_IN_PROGRESS_IDS,
  liveReplyByMessageId: EMPTY_LIVE_REPLIES,
  pendingRequestsByMessageId: EMPTY_PENDING_REQUESTS,
});

function buildEntrySnapshot(entry: MutableRoomRunEntry): GroupRoomRunSnapshot {
  return Object.freeze({
    roomId: entry.roomId,
    isRunning: entry.session !== null,
    stopping: entry.stopping,
    currentRound: entry.currentRound,
    inProgressMessageIds:
      entry.inProgressMessageIds.length === 0
        ? EMPTY_IN_PROGRESS_IDS
        : Object.freeze([...entry.inProgressMessageIds]),
    liveReplyByMessageId:
      Object.keys(entry.liveReplyByMessageId).length === 0
        ? EMPTY_LIVE_REPLIES
        : Object.freeze({ ...entry.liveReplyByMessageId }),
    pendingRequestsByMessageId:
      Object.keys(entry.pendingRequestsByMessageId).length === 0
        ? EMPTY_PENDING_REQUESTS
        : Object.freeze({ ...entry.pendingRequestsByMessageId }),
  });
}

export function createGroupRoomRunState() {
  const entries = new Map<string, MutableRoomRunEntry>();
  const globalListeners = new Set<() => void>();
  const roomListeners = new Map<string, Set<() => void>>();

  const notifyRoom = (roomId: string) => {
    const scoped = roomListeners.get(roomId);
    if (scoped) {
      for (const listener of scoped) {
        listener();
      }
    }
    for (const listener of globalListeners) {
      listener();
    }
  };

  const getOrCreateEntry = (roomId: string): MutableRoomRunEntry => {
    const existing = entries.get(roomId);
    if (existing) return existing;
    const created: MutableRoomRunEntry = {
      roomId,
      session: null,
      stopping: false,
      currentRound: 0,
      inProgressMessageIds: [],
      liveReplyByMessageId: {},
      pendingRequestsByMessageId: {},
      recoverySubscriptions: new Map(),
      snapshot: IDLE_ROOM_RUN_SNAPSHOT,
    };
    created.snapshot = buildEntrySnapshot(created);
    entries.set(roomId, created);
    return created;
  };

  const disposeRecoverySubscriptions = (entry: MutableRoomRunEntry) => {
    for (const unsubscribe of entry.recoverySubscriptions.values()) {
      unsubscribe();
    }
    entry.recoverySubscriptions.clear();
  };

  const commitEntry = (entry: MutableRoomRunEntry) => {
    entry.snapshot = buildEntrySnapshot(entry);
    notifyRoom(entry.roomId);
  };

  const addInProgressMessage = (entry: MutableRoomRunEntry, messageId: string) => {
    if (entry.inProgressMessageIds.includes(messageId)) return;
    entry.inProgressMessageIds.push(messageId);
    commitEntry(entry);
  };

  const setLiveReply = (entry: MutableRoomRunEntry, messageId: string, text: string) => {
    if (entry.liveReplyByMessageId[messageId] === text) return;
    entry.liveReplyByMessageId[messageId] = text;
    commitEntry(entry);
  };

  const setPendingRequests = (
    entry: MutableRoomRunEntry,
    messageId: string,
    threadRef: ScopedThreadRef,
    pending: PendingThreadRequests,
  ) => {
    const hasPending = pending.approvals.length > 0 || pending.userInputs.length > 0;
    const prev = entry.pendingRequestsByMessageId[messageId];
    if (!hasPending) {
      if (!prev) return;
      delete entry.pendingRequestsByMessageId[messageId];
      commitEntry(entry);
      return;
    }
    const nextSignature = `${pending.approvals.map((item) => `${item.requestId}:${item.responseCapability}`).join(",")}|${pending.userInputs.map((item) => `${item.requestId}:${item.responseCapability}`).join(",")}`;
    const prevSignature = prev
      ? `${prev.approvals.map((item) => `${item.requestId}:${item.responseCapability}`).join(",")}|${prev.userInputs.map((item) => `${item.requestId}:${item.responseCapability}`).join(",")}`
      : "";
    if (prev && prevSignature === nextSignature) return;
    entry.pendingRequestsByMessageId[messageId] = {
      threadRef,
      approvals: pending.approvals,
      userInputs: pending.userInputs,
    };
    commitEntry(entry);
  };

  const clearInProgressMessage = (entry: MutableRoomRunEntry, messageId: string) => {
    const hadId = entry.inProgressMessageIds.includes(messageId);
    const hadText = Object.hasOwn(entry.liveReplyByMessageId, messageId);
    const hadPending = Object.hasOwn(entry.pendingRequestsByMessageId, messageId);
    if (!hadId && !hadText && !hadPending) return;
    if (hadId) {
      entry.inProgressMessageIds = entry.inProgressMessageIds.filter((id) => id !== messageId);
    }
    if (hadText) {
      delete entry.liveReplyByMessageId[messageId];
    }
    if (hadPending) {
      delete entry.pendingRequestsByMessageId[messageId];
    }
    commitEntry(entry);
  };

  const finalizeSession = (
    roomId: string,
    session: ActiveRoomRunSession,
    completedRounds: number,
  ) => {
    const entry = entries.get(roomId);
    if (!entry || entry.session !== session) return;
    entry.session = null;
    entry.currentRound = completedRounds;
    entry.inProgressMessageIds = [];
    entry.liveReplyByMessageId = {};
    entry.pendingRequestsByMessageId = {};
    commitEntry(entry);
  };

  const createSessionForRoom = (
    roomId: string,
  ): {
    readonly entry: MutableRoomRunEntry;
    readonly session: ActiveRoomRunSession;
  } | null => {
    const entry = getOrCreateEntry(roomId);
    if (entry.session !== null || entry.stopping) {
      return null;
    }
    const session: ActiveRoomRunSession = {
      roomId,
      aborted: false,
      offlineNotified: false,
      abortController: new AbortController(),
      activeThreads: new Map(),
    };
    disposeRecoverySubscriptions(entry);
    entry.session = session;
    entry.stopping = false;
    entry.currentRound = 0;
    entry.inProgressMessageIds = [];
    entry.liveReplyByMessageId = {};
    entry.pendingRequestsByMessageId = {};
    commitEntry(entry);
    return { entry, session };
  };

  const resetIdleRoom = (roomId: string) => {
    const entry = entries.get(roomId);
    if (!entry || entry.session !== null || entry.stopping) return;
    disposeRecoverySubscriptions(entry);
    removeEntry(roomId);
  };

  const getRoomSnapshot = (roomId: string | null): GroupRoomRunSnapshot => {
    if (roomId === null) return IDLE_ROOM_RUN_SNAPSHOT;
    return entries.get(roomId)?.snapshot ?? IDLE_ROOM_RUN_SNAPSHOT;
  };

  const subscribe = (listener: () => void, roomId?: string | null): (() => void) => {
    if (roomId === null) {
      return () => {};
    }
    if (roomId === undefined) {
      globalListeners.add(listener);
      return () => {
        globalListeners.delete(listener);
      };
    }
    let listeners = roomListeners.get(roomId);
    if (!listeners) {
      listeners = new Set();
      roomListeners.set(roomId, listeners);
    }
    listeners.add(listener);
    return () => {
      const current = roomListeners.get(roomId);
      if (!current) return;
      current.delete(listener);
      if (current.size === 0) {
        roomListeners.delete(roomId);
      }
    };
  };

  const removeEntry = (roomId: string) => {
    entries.delete(roomId);
    notifyRoom(roomId);
  };

  return {
    getOrCreateEntry,
    disposeRecoverySubscriptions,
    commitEntry,
    addInProgressMessage,
    setLiveReply,
    setPendingRequests,
    clearInProgressMessage,
    finalizeSession,
    createSessionForRoom,
    resetIdleRoom,
    getRoomSnapshot,
    subscribe,
    removeEntry,
  };
}

export type GroupRoomRunState = ReturnType<typeof createGroupRoomRunState>;
