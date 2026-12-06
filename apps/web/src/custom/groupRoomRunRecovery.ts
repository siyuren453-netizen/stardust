import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { derivePendingThreadRequests } from "@t3tools/client-runtime/state/thread-requests";
import type { EnvironmentThreadState } from "@t3tools/client-runtime/state/threads";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import type { UiLocale } from "~/i18n";
import { orchestratorRoomsText } from "./i18n/orchestratorRoomsText";
import { getGroupRoomsSnapshot, updateGroupRoomMessage } from "./orchestratorRooms";
import { isGroupRoomThreadRunning, type GroupRoomThreadRuntime } from "./groupRoomThreadRuntime";
import type { GroupRoomRunState } from "./groupRoomRunState";
import { extractRunAssistantReply } from "./groupRoomParticipantTurn";

export function createGroupRoomRunRecovery(
  runtime: GroupRoomThreadRuntime,
  state: GroupRoomRunState,
) {
  const { readShell, getThreadState, subscribeThreadState } = runtime;
  const {
    getOrCreateEntry,
    clearInProgressMessage,
    setLiveReply,
    setPendingRequests,
    addInProgressMessage,
  } = state;

  const reconcileRoomAfterReload = (roomId: string, locale: UiLocale) => {
    const entry = getOrCreateEntry(roomId);
    if (entry.session !== null || entry.stopping) return;
    const latestRoom = getGroupRoomsSnapshot().rooms.find((room) => room.id === roomId);
    if (!latestRoom) return;

    for (const message of latestRoom.messages) {
      if (message.status !== "streaming" && message.status !== "pending") continue;
      if (entry.recoverySubscriptions.has(message.id)) continue;

      if (!message.threadRef) {
        updateGroupRoomMessage(roomId, message.id, {
          status: "aborted",
          ...(message.text.trim().length === 0
            ? { error: orchestratorRoomsText("Interrupted by page reload", undefined, locale) }
            : {}),
        });
        continue;
      }

      const envId = message.threadRef.environmentId as EnvironmentId;
      const threadId = message.threadRef.threadId as ThreadId;
      const threadRef = scopeThreadRef(envId, threadId);

      const reconcileProjection = (
        asyncState: AsyncResult.AsyncResult<EnvironmentThreadState, unknown>,
      ): boolean => {
        if (!AsyncResult.isSuccess(asyncState)) {
          const shell = readShell(threadRef);
          if (shell && !isGroupRoomThreadRunning(shell)) {
            updateGroupRoomMessage(roomId, message.id, {
              status: "aborted",
              ...(message.text.trim().length === 0
                ? { error: orchestratorRoomsText("Interrupted by page reload", undefined, locale) }
                : {}),
            });
            return true;
          }
          return false;
        }
        const threadState = asyncState.value;
        if (threadState.status === "deleted") {
          updateGroupRoomMessage(roomId, message.id, {
            status: "error",
            error: orchestratorRoomsText("System member deleted error", undefined, locale),
          });
          clearInProgressMessage(entry, message.id);
          return true;
        }
        const projection = Option.getOrNull(threadState.data);
        if (!projection) {
          const shell = readShell(threadRef);
          if (!shell || !isGroupRoomThreadRunning(shell)) {
            updateGroupRoomMessage(roomId, message.id, {
              status: "aborted",
              ...(message.text.trim().length === 0
                ? { error: orchestratorRoomsText("Interrupted by page reload", undefined, locale) }
                : {}),
            });
            clearInProgressMessage(entry, message.id);
            return true;
          }
          return false;
        }
        const matchedRun = message.sourceRunId
          ? projection.runs.find((candidate) => candidate.id === message.sourceRunId)
          : projection.runs.at(-1);
        if (!matchedRun) {
          updateGroupRoomMessage(roomId, message.id, {
            status: "aborted",
            ...(message.text.trim().length === 0
              ? { error: orchestratorRoomsText("Interrupted by page reload", undefined, locale) }
              : {}),
          });
          clearInProgressMessage(entry, message.id);
          return true;
        }

        const replyText = extractRunAssistantReply(projection, matchedRun.id);
        if (replyText.length > 0) {
          setLiveReply(entry, message.id, replyText);
        }
        const pendingRequests = derivePendingThreadRequests(projection);
        setPendingRequests(entry, message.id, threadRef, pendingRequests);

        if (matchedRun.status === "completed") {
          const finalText =
            replyText.trim().length > 0
              ? replyText.trim()
              : message.text.trim().length > 0
                ? message.text.trim()
                : orchestratorRoomsText("Empty reply fallback", undefined, locale);
          updateGroupRoomMessage(roomId, message.id, {
            text: finalText,
            status: "done",
            sourceRunId: matchedRun.id,
          });
          clearInProgressMessage(entry, message.id);
          return true;
        }
        if (matchedRun.status === "failed") {
          const shell = readShell(threadRef);
          const sessionError =
            projection.providerSessions.findLast((session) => session.lastError !== null)
              ?.lastError ?? undefined;
          updateGroupRoomMessage(roomId, message.id, {
            text: replyText.trim() || message.text,
            status: "error",
            error:
              shell?.runtime?.lastError ??
              sessionError ??
              orchestratorRoomsText("System run failed fallback", undefined, locale),
            sourceRunId: matchedRun.id,
          });
          clearInProgressMessage(entry, message.id);
          return true;
        }
        if (
          matchedRun.status === "interrupted" ||
          matchedRun.status === "cancelled" ||
          matchedRun.status === "rolled_back"
        ) {
          updateGroupRoomMessage(roomId, message.id, {
            text: replyText.trim() || message.text,
            status: "aborted",
            sourceRunId: matchedRun.id,
          });
          clearInProgressMessage(entry, message.id);
          return true;
        }
        addInProgressMessage(entry, message.id);
        return false;
      };

      if (reconcileProjection(getThreadState(envId, threadId))) {
        continue;
      }

      let unsubscribeRef: (() => void) | null = null;
      let doneEarly = false;
      unsubscribeRef = subscribeThreadState(envId, threadId, (nextState) => {
        if (reconcileProjection(nextState)) {
          doneEarly = true;
          entry.recoverySubscriptions.delete(message.id);
          unsubscribeRef?.();
        }
      });
      if (doneEarly) {
        unsubscribeRef();
      } else {
        entry.recoverySubscriptions.set(message.id, unsubscribeRef);
      }
    }
  };

  return reconcileRoomAfterReload;
}
