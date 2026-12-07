import { ChatAttachmentId, EnvironmentId } from "@t3tools/contracts";
import { serializeWebGroupRoom } from "@t3tools/shared/custom/group-rooms";
import { randomUUID } from "../lib/utils";
import {
  startAttachmentUpload,
  awaitAttachmentUploads,
  getUploadedAttachments,
} from "../lib/attachmentUploadQueue";
import { groupRuntimeRequest } from "./botGroupClient";
import { parseRoomProjectKey, useGroupChatRoomsState } from "./orchestratorRooms";
import { useSyncExternalStore } from "react";
import type { UiLocale } from "~/i18n";
import { stopGroupRoomRuns } from "./groupRoomRuns";
import { orchestratorRoomsText } from "./i18n/orchestratorRoomsText";
import {
  appendGroupRoomMessage,
  clampGroupRoomMaxRounds,
  getGroupRoomsSnapshot,
  updateGroupRoomMessage,
  type GroupRoomMessage,
} from "./orchestratorRooms";
import type {
  GroupRoomRunSnapshot,
  StartGroupRoomRunInput,
  ContinueGroupRoomRunInput,
  RetryGroupRoomMessageInput,
  SummarizeGroupRoomInput,
  StopGroupRoomRunOptions,
  GroupRoomRunManagerDeps,
  GroupRoomRunManager,
} from "./groupRoomRunTypes";
import { isGroupRoomThreadRunning, resolveGroupRoomThreadRuntime } from "./groupRoomThreadRuntime";
import { IDLE_ROOM_RUN_SNAPSHOT, createGroupRoomRunState } from "./groupRoomRunState";
import { createGroupRoomParticipantTurnRunner } from "./groupRoomParticipantTurn";
import {
  createGroupRoomRoundRunner,
  resolveSummaryHost,
  sliceCurrentDiscussionMessages,
} from "./groupRoomRoundScheduler";
import { createGroupRoomRunRecovery } from "./groupRoomRunRecovery";

export {
  GROUP_ROOM_TURN_IDLE_TIMEOUT_MS,
  GROUP_ROOM_TURN_MAX_DURATION_MS,
  isGroupRoomThreadRunning,
} from "./groupRoomThreadRuntime";

export type {
  GroupRoomMessagePendingRequests,
  GroupRoomRunSnapshot,
  StartGroupRoomRunInput,
  ContinueGroupRoomRunInput,
  RetryGroupRoomMessageInput,
  SummarizeGroupRoomInput,
  StopGroupRoomRunOptions,
  StartParticipantTurnInput,
  StartParticipantTurnOutcome,
  GroupRoomRunManagerDeps,
  GroupRoomRunManager,
} from "./groupRoomRunTypes";

export function createGroupRoomRunManager(deps: GroupRoomRunManagerDeps = {}): GroupRoomRunManager {
  const runtime = resolveGroupRoomThreadRuntime(deps);
  const { readShell, interruptThread, parallelSoftTimeoutMs } = runtime;
  const state = createGroupRoomRunState();
  const {
    getOrCreateEntry,
    commitEntry,
    disposeRecoverySubscriptions,
    createSessionForRoom,
    finalizeSession,
    getRoomSnapshot,
    subscribe,
    removeEntry,
    resetIdleRoom,
  } = state;
  const runSingleParticipantTurn = createGroupRoomParticipantTurnRunner(runtime, state);
  const { runRoundsAndSummary, runMentionHandoffs } = createGroupRoomRoundRunner(
    runSingleParticipantTurn,
    commitEntry,
    parallelSoftTimeoutMs,
  );
  const reconcileRoomAfterReload = createGroupRoomRunRecovery(runtime, state);

  const startRoomRun = (input: StartGroupRoomRunInput): Promise<void> => {
    const {
      room,
      project,
      userMessage,
      attachments,
      messageAttachments,
      targetParticipants,
      hostParticipantId,
      autoSummary,
      locale,
    } = input;
    const started = createSessionForRoom(room.id);
    if (!started) return Promise.resolve();
    const { entry, session } = started;

    const latestInitialRoom =
      getGroupRoomsSnapshot().rooms.find((candidate) => candidate.id === room.id) ?? room;
    const userMsg = appendGroupRoomMessage(room.id, {
      role: "user",
      authorName: orchestratorRoomsText("You label", undefined, locale),
      text: userMessage,
      round: 0,
      status: "done",
      ...(messageAttachments && messageAttachments.length > 0
        ? { attachments: messageAttachments }
        : {}),
    });

    const effectiveMaxRounds = clampGroupRoomMaxRounds(
      input.maxRounds ?? latestInitialRoom.maxRounds,
    );
    const contextStart =
      latestInitialRoom.messages.findLastIndex((message) => message.topicReset) + 1;
    const initialTranscript: GroupRoomMessage[] = [
      ...latestInitialRoom.messages.slice(contextStart),
      ...(userMsg ? [userMsg] : []),
    ];

    let finalRound = 0;
    return runRoundsAndSummary({
      entry,
      session,
      roomId: room.id,
      project,
      userMessage,
      attachments,
      targetParticipants,
      hostParticipantId,
      autoSummary,
      startRoundOffset: 0,
      roundsToRun: effectiveMaxRounds,
      effectiveMaxRounds,
      isContinueRound: false,
      initialTranscript,
      locale,
    })
      .then((round) => {
        finalRound = round;
      })
      .catch(() => undefined)
      .then(() => {
        finalizeSession(room.id, session, finalRound);
      });
  };

  const continueRoomRun = (input: ContinueGroupRoomRunInput): Promise<void> => {
    const { room, project, targetParticipants, hostParticipantId, autoSummary, locale } = input;
    const latestInitialRoom =
      getGroupRoomsSnapshot().rooms.find((candidate) => candidate.id === room.id) ?? room;
    const discussion = sliceCurrentDiscussionMessages(latestInitialRoom.messages);
    if (discussion.topic.trim().length === 0) {
      return Promise.resolve();
    }

    const started = createSessionForRoom(room.id);
    if (!started) return Promise.resolve();
    const { entry, session } = started;

    const previousMaxRound = Math.max(0, ...discussion.messages.map((message) => message.round));
    const effectiveMaxRounds = Math.max(
      clampGroupRoomMaxRounds(latestInitialRoom.maxRounds),
      previousMaxRound + 1,
    );

    let finalRound = previousMaxRound;
    return runRoundsAndSummary({
      entry,
      session,
      roomId: room.id,
      project,
      userMessage: discussion.topic,
      targetParticipants,
      hostParticipantId,
      autoSummary,
      startRoundOffset: previousMaxRound,
      roundsToRun: 1,
      effectiveMaxRounds,
      isContinueRound: true,
      initialTranscript: latestInitialRoom.messages.slice(
        latestInitialRoom.messages.findLastIndex((message) => message.topicReset) + 1,
      ),
      locale,
    })
      .then((round) => {
        finalRound = round;
      })
      .catch(() => undefined)
      .then(() => {
        finalizeSession(room.id, session, finalRound);
      });
  };

  const retryParticipantMessage = (input: RetryGroupRoomMessageInput): Promise<void> => {
    const { room, project, messageId, locale } = input;
    const latestRoom =
      getGroupRoomsSnapshot().rooms.find((candidate) => candidate.id === room.id) ?? room;
    const targetIndex = latestRoom.messages.findIndex((message) => message.id === messageId);
    const contextStart = latestRoom.messages.findLastIndex((message) => message.topicReset) + 1;
    if (targetIndex < contextStart) return Promise.resolve();
    const targetMessage = latestRoom.messages[targetIndex]!;
    if (
      targetMessage.role !== "assistant" ||
      (targetMessage.status !== "error" && targetMessage.status !== "aborted")
    ) {
      return Promise.resolve();
    }
    const participant = targetMessage.participantId
      ? latestRoom.participants.find((member) => member.id === targetMessage.participantId)
      : undefined;
    if (!participant) return Promise.resolve();

    const started = createSessionForRoom(room.id);
    if (!started) return Promise.resolve();
    const { entry, session } = started;

    const priorMessages = latestRoom.messages.slice(contextStart, targetIndex);
    const discussion = sliceCurrentDiscussionMessages(priorMessages);
    const retryRound = Math.max(1, targetMessage.round || 1);
    entry.currentRound = retryRound;
    commitEntry(entry);

    return runSingleParticipantTurn({
      entry,
      session,
      roomId: latestRoom.id,
      roomSnapshot: latestRoom,
      project,
      participant,
      userMessage: discussion.topic,
      roundNumber: retryRound,
      recentTranscript: targetMessage.kind === "summary" ? discussion.messages : priorMessages,
      existingMessageId: targetMessage.id,
      isSummaryTurn: targetMessage.kind === "summary",
      summaryTotalRounds: retryRound,
      locale,
    })
      .then(({ message }) => {
        if (
          !message ||
          message.status !== "done" ||
          targetMessage.kind === "summary" ||
          session.aborted
        )
          return;
        const transcript = latestRoom.messages
          .slice(contextStart)
          .map((item) => (item.id === message.id ? message : item));
        return runMentionHandoffs({
          entry,
          session,
          roomId: latestRoom.id,
          project,
          userMessage: discussion.topic,
          roundNumber: retryRound,
          locale,
          transcript,
          roundReplies: [message],
          fatallyFailedParticipantIds: new Set(),
          handoffUnavailable: new Set(
            latestRoom.messages
              .slice(contextStart)
              .flatMap((item) =>
                item.round === retryRound &&
                item.id !== message.id &&
                item.status === "error" &&
                item.participantId
                  ? [item.participantId]
                  : [],
              ),
          ),
        });
      })
      .catch(() => undefined)
      .then(() => {
        finalizeSession(room.id, session, retryRound);
      });
  };

  const summarizeRoom = (input: SummarizeGroupRoomInput): Promise<void> => {
    const { room, project, hostParticipantId, retryMessageId, locale } = input;
    const latestRoom =
      getGroupRoomsSnapshot().rooms.find((candidate) => candidate.id === room.id) ?? room;
    const discussion = sliceCurrentDiscussionMessages(latestRoom.messages);
    const substantiveReplies = discussion.messages.filter(
      (message) =>
        message.role === "assistant" &&
        message.kind !== "summary" &&
        message.status === "done" &&
        message.isPass !== true &&
        message.text.trim().length > 0,
    );
    if (substantiveReplies.length === 0) return Promise.resolve();
    const host = resolveSummaryHost(
      latestRoom,
      latestRoom.participants,
      hostParticipantId,
      new Set(),
    );
    if (!host) return Promise.resolve();

    const started = createSessionForRoom(room.id);
    if (!started) return Promise.resolve();
    const { entry, session } = started;

    const totalRounds = Math.max(1, ...discussion.messages.map((message) => message.round));
    entry.currentRound = totalRounds;
    commitEntry(entry);

    return runSingleParticipantTurn({
      entry,
      session,
      roomId: latestRoom.id,
      roomSnapshot: latestRoom,
      project,
      participant: host,
      userMessage: discussion.topic,
      roundNumber: totalRounds,
      recentTranscript: discussion.messages,
      existingMessageId: retryMessageId,
      isSummaryTurn: true,
      summaryTotalRounds: totalRounds,
      locale,
    })
      .catch(() => undefined)
      .then(() => {
        finalizeSession(room.id, session, totalRounds);
      });
  };

  const stopRoom = async (
    roomId: string,
    options: StopGroupRoomRunOptions = {},
  ): Promise<boolean> => {
    const entry = getOrCreateEntry(roomId);
    if (entry.stopping) return false;

    const session = entry.session;
    const round = entry.currentRound;
    const capturedLiveReplies = { ...entry.liveReplyByMessageId };

    entry.stopping = true;
    commitEntry(entry);

    await stopGroupRoomRuns(
      roomId,
      session,
      (ref) => isGroupRoomThreadRunning(readShell(ref)),
      (ref) => interruptThread(ref).catch(() => undefined),
    );

    const latestRoom = getGroupRoomsSnapshot().rooms.find((room) => room.id === roomId);
    if (latestRoom) {
      for (const message of latestRoom.messages) {
        if (message.status === "pending" || message.status === "streaming") {
          updateGroupRoomMessage(roomId, message.id, {
            status: "aborted",
            text: capturedLiveReplies[message.id] ?? message.text,
          });
        }
      }
      if (options.appendAbortNotice !== false) {
        appendGroupRoomMessage(roomId, {
          role: "system",
          authorName: orchestratorRoomsText("System label", undefined, options.locale),
          text: orchestratorRoomsText("System aborted notice", undefined, options.locale),
          round,
          status: "aborted",
        });
      }
    }

    disposeRecoverySubscriptions(entry);
    if (options.resetAfterStop) {
      removeEntry(roomId);
      return true;
    }

    entry.stopping = false;
    if (entry.session === session) {
      entry.session = null;
    }
    entry.inProgressMessageIds = [];
    entry.liveReplyByMessageId = {};
    entry.pendingRequestsByMessageId = {};
    commitEntry(entry);
    return true;
  };

  return {
    getRoomSnapshot,
    subscribe,
    startRoomRun,
    continueRoomRun,
    retryParticipantMessage,
    summarizeRoom,
    stopRoom,
    resetIdleRoom,
    reconcileRoomAfterReload,
  };
}

const defaultGroupRoomRunManager = createGroupRoomRunManager();

export function useActiveGroupRoomCount(roomIds: readonly string[]): number {
  const rooms = useGroupChatRoomsState().rooms;
  return useSyncExternalStore(
    (listener) => defaultGroupRoomRunManager.subscribe(listener),
    () =>
      roomIds.filter(
        (id) =>
          rooms.some((room) => room.id === id && room.runtime?.status === "running") ||
          defaultGroupRoomRunManager.getRoomSnapshot(id).isRunning,
      ).length,
    () => 0,
  );
}

export function useGroupRoomRunSnapshot(roomId: string | null): GroupRoomRunSnapshot {
  const state = useGroupChatRoomsState().rooms.find((room) => room.id === roomId)?.runtime;
  const local = useSyncExternalStore(
    (listener) => defaultGroupRoomRunManager.subscribe(listener, roomId),
    () => defaultGroupRoomRunManager.getRoomSnapshot(roomId),
    () => IDLE_ROOM_RUN_SNAPSHOT,
  );
  return state?.status === "running"
    ? { ...local, isRunning: true, currentRound: state.round }
    : local;
}

export async function startGroupRoomRun(input: StartGroupRoomRunInput): Promise<void> {
  const environmentId = input.project.environmentId;
  const files = input.files ?? [];
  if (files.length && !(await groupRuntimeRequest(environmentId, input.room.id, "runtime")))
    return defaultGroupRoomRunManager.startRoomRun(input);
  const images = files.map((file) => ({
    id: ChatAttachmentId.make(file.id),
    type: "image" as const,
    name: file.name,
    mimeType: file.mimeType,
    sizeBytes: file.sizeBytes,
    file: file.file,
    previewUrl: file.previewUrl ?? "",
  }));
  for (const image of images) startAttachmentUpload({ environmentId, image });
  if (images.length) await awaitAttachmentUploads(images.map((image) => image.id));
  const attachments = getUploadedAttachments({ environmentId, images });
  if (!attachments)
    throw new Error(orchestratorRoomsText("Could not attach images", undefined, input.locale));
  const supported = await groupRuntimeRequest(
    environmentId,
    input.room.id,
    "dispatch",
    {
      message: input.userMessage,
      messageId: randomUUID(),
      roomUpdatedAt: input.room.updatedAt,
      hostParticipantId: input.hostParticipantId,
      autoSummary: input.autoSummary,
      maxRounds: input.maxRounds,
      attachments,
      messageAttachments: input.messageAttachments,
    },
    () => serializeWebGroupRoom(input.room),
  );
  if (!supported) await defaultGroupRoomRunManager.startRoomRun(input);
}

export async function continueGroupRoomRun(input: ContinueGroupRoomRunInput): Promise<void> {
  const topic = input.room.messages.findLast((m) => m.role === "user" || m.topicReset);
  if (!topic || topic.role !== "user") return;
  const supported = await groupRuntimeRequest(
    input.project.environmentId,
    input.room.id,
    "dispatch",
    {
      message: topic.text,
      messageId: randomUUID(),
      continueRound: true,
      roomUpdatedAt: input.room.updatedAt,
      hostParticipantId: input.hostParticipantId,
      autoSummary: input.autoSummary,
    },
    () => serializeWebGroupRoom(input.room),
  );
  if (!supported) await defaultGroupRoomRunManager.continueRoomRun(input);
}

export function retryGroupRoomMessage(input: RetryGroupRoomMessageInput): Promise<void> {
  return defaultGroupRoomRunManager.retryParticipantMessage(input);
}

export function summarizeGroupRoom(input: SummarizeGroupRoomInput): Promise<void> {
  return defaultGroupRoomRunManager.summarizeRoom(input);
}

export async function stopGroupRoomRun(
  roomId: string,
  options?: StopGroupRoomRunOptions,
): Promise<boolean> {
  const room = getGroupRoomsSnapshot().rooms.find((r) => r.id === roomId);
  const owner = room && parseRoomProjectKey(room.projectKey);
  if (
    owner &&
    room?.runtime?.status === "running" &&
    (await groupRuntimeRequest(EnvironmentId.make(owner.environmentId), roomId, "stop", {}))
  )
    return true;
  return defaultGroupRoomRunManager.stopRoom(roomId, options);
}

export function resetIdleGroupRoomRun(roomId: string): void {
  defaultGroupRoomRunManager.resetIdleRoom(roomId);
}

export function reconcileGroupRoomAfterReload(roomId: string, locale: UiLocale): void {
  defaultGroupRoomRunManager.reconcileRoomAfterReload(roomId, locale);
}
