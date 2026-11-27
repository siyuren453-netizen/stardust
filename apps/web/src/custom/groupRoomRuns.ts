import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ScopedThreadRef, ThreadId } from "@t3tools/contracts";

import {
  getGroupRoomsSnapshot,
  type GroupChatRoom,
  type GroupRoomThreadBinding,
} from "./orchestratorRooms";

export interface ActiveRoomRunSession {
  readonly roomId: string;
  aborted: boolean;
  offlineNotified: boolean;
  readonly abortController: AbortController;
  readonly activeThreads: Map<string, ScopedThreadRef>;
}

type IsRunning = (ref: ScopedThreadRef) => boolean;

export function collectRunningGroupRoomThreads(
  room: GroupChatRoom,
  isRunning: IsRunning,
): ReadonlyMap<string, ScopedThreadRef> {
  const running = new Map<string, ScopedThreadRef>();
  const addIfRunning = (binding: GroupRoomThreadBinding | undefined) => {
    if (!binding) return;
    const ref = scopeThreadRef(
      binding.environmentId as EnvironmentId,
      binding.threadId as ThreadId,
    );
    const key = scopedThreadKey(ref);
    if (!running.has(key) && isRunning(ref)) running.set(key, ref);
  };

  for (const member of room.participants) {
    addIfRunning(member.threadRef);
  }
  for (const message of room.messages) {
    if (message.status === "pending" || message.status === "streaming") {
      addIfRunning(message.threadRef);
    }
  }
  return running;
}

export async function stopGroupRoomRuns(
  roomId: string,
  session: ActiveRoomRunSession | null,
  isRunning: IsRunning,
  interrupt: (ref: ScopedThreadRef) => Promise<unknown>,
): Promise<void> {
  const roomSession = session?.roomId === roomId ? session : null;
  if (roomSession) {
    roomSession.aborted = true;
    roomSession.abortController.abort();
  }
  const room = getGroupRoomsSnapshot().rooms.find((candidate) => candidate.id === roomId);
  const targets = new Map(room ? collectRunningGroupRoomThreads(room, isRunning) : []);
  if (roomSession) {
    for (const ref of roomSession.activeThreads.values()) {
      targets.set(scopedThreadKey(ref), ref);
    }
  }
  await Promise.all([...targets.values()].map(interrupt));
}
