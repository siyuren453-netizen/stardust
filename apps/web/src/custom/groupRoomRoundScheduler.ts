import { resolveGroupHandoffTargets } from "./botGroupMentionHandoff";
import type { UploadChatImageAttachment } from "@t3tools/contracts";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import type { UiLocale } from "~/i18n";
import type { ActiveRoomRunSession } from "./groupRoomRuns";
import { orchestratorRoomsText } from "./i18n/orchestratorRoomsText";
import {
  appendGroupRoomMessage,
  canAdvanceGroupRoomRound,
  getGroupRoomsSnapshot,
  isGroupRoomPassReply,
  type GroupChatRoom,
  type GroupRoomMessage,
  type GroupRoomParticipant,
} from "./orchestratorRooms";
import type { GroupRoomRunState, MutableRoomRunEntry } from "./groupRoomRunState";
import type {
  RunGroupRoomParticipantTurn,
  SingleTurnExecutionResult,
} from "./groupRoomParticipantTurn";

export const resolveSummaryHost = (
  room: GroupChatRoom,
  preferredParticipants: readonly GroupRoomParticipant[],
  hostParticipantId: string | undefined,
  fatallyFailedIds: ReadonlySet<string>,
): GroupRoomParticipant | null => {
  const isEligible = (member: GroupRoomParticipant | undefined): member is GroupRoomParticipant =>
    member !== undefined && !member.muted && !fatallyFailedIds.has(member.id);
  if (hostParticipantId) {
    const preferred = room.participants.find((member) => member.id === hostParticipantId);
    if (isEligible(preferred)) return preferred;
  }
  for (const candidate of preferredParticipants) {
    const live = room.participants.find((member) => member.id === candidate.id);
    if (isEligible(live)) return live;
  }
  return room.participants.find((member) => isEligible(member)) ?? null;
};

export const sliceCurrentDiscussionMessages = (
  messages: readonly GroupRoomMessage[],
): { readonly topic: string; readonly messages: readonly GroupRoomMessage[] } => {
  let lastUserIndex = -1;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index]?.topicReset) return { topic: "", messages: messages.slice(index + 1) };
    if (messages[index]?.role === "user") {
      lastUserIndex = index;
      break;
    }
  }
  if (lastUserIndex < 0) {
    return { topic: "", messages };
  }
  return {
    topic: messages[lastUserIndex]!.text,
    messages: messages.slice(lastUserIndex),
  };
};

export function createGroupRoomRoundRunner(
  runSingleParticipantTurn: RunGroupRoomParticipantTurn,
  commitEntry: GroupRoomRunState["commitEntry"],
  parallelSoftTimeoutMs: number,
) {
  const runMentionHandoffs = async (params: {
    readonly entry: MutableRoomRunEntry;
    readonly session: ActiveRoomRunSession;
    readonly roomId: string;
    readonly project: EnvironmentProject;
    readonly userMessage: string;
    readonly attachments?: readonly UploadChatImageAttachment[] | undefined;
    readonly roundNumber: number;
    readonly isContinueRound?: boolean | undefined;
    readonly locale: UiLocale;
    readonly transcript: GroupRoomMessage[];
    readonly roundReplies: GroupRoomMessage[];
    readonly fatallyFailedParticipantIds: Set<string>;
    readonly handoffUnavailable: Set<string>;
  }) => {
    const {
      entry,
      session,
      roomId,
      project,
      userMessage,
      attachments,
      roundNumber,
      isContinueRound,
      locale,
      transcript,
      roundReplies,
      fatallyFailedParticipantIds,
      handoffUnavailable,
    } = params;
    for (const reply of roundReplies) {
      if (reply.participantId && (reply.status === "error" || reply.status === "aborted")) {
        handoffUnavailable.add(reply.participantId);
      }
    }
    const handoffVisited = new Set<string>();
    let queue = roundReplies.map((reply) => ({ reply, path: new Set<string>() }));
    for (let depth = 0; queue.length > 0 && !session.aborted; depth++) {
      const next: typeof queue = [];
      for (const { reply, path } of queue) {
        if (session.aborted || reply.status !== "done" || reply.isPass || !reply.participantId)
          continue;
        const room = getGroupRoomsSnapshot().rooms.find(({ id }) => id === roomId);
        if (!room) break;
        const branch = new Set([...path, reply.participantId]);
        const targets = resolveGroupHandoffTargets(
          reply.text,
          room.participants,
          new Set([...handoffVisited, ...branch]),
          new Set([...handoffUnavailable, ...fatallyFailedParticipantIds]),
          depth,
        );
        for (const target of targets) {
          if (session.aborted) break;
          const liveMember = getGroupRoomsSnapshot()
            .rooms.find(({ id }) => id === roomId)
            ?.participants.find(({ id }) => id === target.id);
          if (!liveMember || liveMember.muted) continue;
          handoffVisited.add(liveMember.id);
          const outcome = await runSingleParticipantTurn({
            entry,
            session,
            roomId,
            roomSnapshot: room,
            project,
            participant: liveMember,
            userMessage,
            attachments,
            roundNumber,
            recentTranscript: [...transcript],
            isContinueRound,
            locale,
          });
          if (outcome.fatal) fatallyFailedParticipantIds.add(liveMember.id);
          if (!outcome.message) continue;
          transcript.push(outcome.message);
          roundReplies.push(outcome.message);
          if (outcome.message.status === "done")
            next.push({ reply: outcome.message, path: branch });
          else handoffUnavailable.add(liveMember.id);
        }
      }
      queue = next;
    }
  };

  const runRoundsAndSummary = async (params: {
    readonly entry: MutableRoomRunEntry;
    readonly session: ActiveRoomRunSession;
    readonly roomId: string;
    readonly project: EnvironmentProject;
    readonly userMessage: string;
    readonly attachments?: readonly UploadChatImageAttachment[] | undefined;
    readonly targetParticipants: readonly GroupRoomParticipant[];
    readonly hostParticipantId?: string | undefined;
    readonly autoSummary?: boolean | undefined;
    readonly startRoundOffset: number;
    readonly roundsToRun: number;
    readonly effectiveMaxRounds: number;
    readonly isContinueRound: boolean;
    readonly initialTranscript: GroupRoomMessage[];
    readonly locale: UiLocale;
  }): Promise<number> => {
    const {
      entry,
      session,
      roomId,
      project,
      userMessage,
      attachments,
      targetParticipants,
      hostParticipantId,
      autoSummary,
      startRoundOffset,
      roundsToRun,
      effectiveMaxRounds,
      isContinueRound,
      initialTranscript,
      locale,
    } = params;

    const transcript = initialTranscript;
    const fatallyFailedParticipantIds = new Set<string>();
    const handoffUnavailable = new Set<string>();
    let completedSteps = 0;
    let lastCompletedRound = startRoundOffset;
    let stoppedByConsensusPass = false;

    while (
      canAdvanceGroupRoomRound({
        currentRound: completedSteps,
        maxRounds: roundsToRun,
        aborted: session.aborted,
      })
    ) {
      const roundNumber = startRoundOffset + completedSteps + 1;
      if (entry.session === session) {
        entry.currentRound = roundNumber;
        commitEntry(entry);
      }

      // Refresh live room members without resurrecting removed participants or fatally failed members.
      const latestRoom = getGroupRoomsSnapshot().rooms.find((candidate) => candidate.id === roomId);
      if (!latestRoom) break;

      const activeParticipants = targetParticipants
        .map((target) => latestRoom.participants.find((member) => member.id === target.id))
        .filter(
          (member): member is GroupRoomParticipant =>
            member !== undefined && !fatallyFailedParticipantIds.has(member.id),
        );
      if (activeParticipants.length === 0) break;

      const roundRoomSnapshot =
        isContinueRound && roundNumber > latestRoom.maxRounds
          ? { ...latestRoom, maxRounds: roundNumber }
          : latestRoom;

      const roundReplies: GroupRoomMessage[] = [];
      if (latestRoom.mode === "parallel") {
        let parallelBatch = activeParticipants;
        if (
          roundNumber === 1 &&
          !isContinueRound &&
          latestRoom.scoutFirst === true &&
          activeParticipants.length >= 2
        ) {
          const scout =
            (hostParticipantId
              ? activeParticipants.find((member) => member.id === hostParticipantId)
              : undefined) ?? activeParticipants[0]!;
          const scoutOutcome = await runSingleParticipantTurn({
            entry,
            session,
            roomId: latestRoom.id,
            roomSnapshot: roundRoomSnapshot,
            project,
            participant: scout,
            userMessage,
            attachments,
            roundNumber,
            recentTranscript: [...transcript],
            isContinueRound,
            isScoutTurn: true,
            locale,
          });
          if (scoutOutcome.fatal) {
            fatallyFailedParticipantIds.add(scout.id);
          }
          if (scoutOutcome.message) {
            transcript.push(scoutOutcome.message);
            roundReplies.push(scoutOutcome.message);
          }
          parallelBatch = activeParticipants.filter((member) => member.id !== scout.id);
        }

        if (!session.aborted && parallelBatch.length > 0) {
          const roundBaselineTranscript = [...transcript];
          const roundSoftAbortController =
            parallelBatch.length >= 2 && parallelSoftTimeoutMs > 0 ? new AbortController() : null;
          let softGuardTimer: ReturnType<typeof setTimeout> | null = null;
          const armSoftGuardOnFirstPeerComplete = () => {
            if (
              roundSoftAbortController === null ||
              softGuardTimer !== null ||
              session.aborted ||
              roundSoftAbortController.signal.aborted
            ) {
              return;
            }
            softGuardTimer = setTimeout(() => {
              roundSoftAbortController.abort();
            }, parallelSoftTimeoutMs);
          };

          let results: SingleTurnExecutionResult[];
          try {
            results = await Promise.all(
              parallelBatch.map((participant) =>
                runSingleParticipantTurn({
                  entry,
                  session,
                  roomId: latestRoom.id,
                  roomSnapshot: roundRoomSnapshot,
                  project,
                  participant,
                  userMessage,
                  attachments,
                  roundNumber,
                  recentTranscript: roundBaselineTranscript,
                  isContinueRound,
                  locale,
                  softAbortSignal: roundSoftAbortController?.signal,
                }).then((outcome) => {
                  if (outcome.message?.status === "done") {
                    armSoftGuardOnFirstPeerComplete();
                  }
                  return outcome;
                }),
              ),
            );
          } finally {
            if (softGuardTimer !== null) {
              clearTimeout(softGuardTimer);
            }
          }

          for (let index = 0; index < results.length; index += 1) {
            const outcome = results[index];
            const participant = parallelBatch[index];
            if (!outcome) continue;
            if (outcome.fatal && participant) {
              fatallyFailedParticipantIds.add(participant.id);
            }
            if (outcome.message) {
              transcript.push(outcome.message);
              roundReplies.push(outcome.message);
            }
          }
        }
      } else {
        for (const participant of activeParticipants) {
          if (
            session.aborted ||
            !canAdvanceGroupRoomRound({
              currentRound: completedSteps,
              maxRounds: roundsToRun,
              aborted: session.aborted,
            })
          ) {
            break;
          }
          const outcome = await runSingleParticipantTurn({
            entry,
            session,
            roomId: latestRoom.id,
            roomSnapshot: roundRoomSnapshot,
            project,
            participant,
            userMessage,
            attachments,
            roundNumber,
            recentTranscript: [...transcript],
            isContinueRound,
            locale,
          });
          if (outcome.fatal) {
            fatallyFailedParticipantIds.add(participant.id);
          }
          if (outcome.message) {
            transcript.push(outcome.message);
            roundReplies.push(outcome.message);
          }
        }
      }

      await runMentionHandoffs({
        entry,
        session,
        roomId,
        project,
        userMessage,
        attachments,
        roundNumber,
        isContinueRound,
        locale,
        transcript,
        roundReplies,
        fatallyFailedParticipantIds,
        handoffUnavailable,
      });

      completedSteps += 1;
      lastCompletedRound = roundNumber;
      if (session.aborted) break;

      if (
        roundReplies.length > 0 &&
        roundReplies.every((reply) => reply.status === "done" && reply.isPass === true)
      ) {
        stoppedByConsensusPass = true;
        break;
      }

      // Avoid a single targeted model talking to itself across extra rounds.
      if (activeParticipants.length < 2) break;
    }

    if (!session.aborted && completedSteps > 0) {
      const latestRoomAfterRounds = getGroupRoomsSnapshot().rooms.find(
        (candidate) => candidate.id === roomId,
      );
      if (latestRoomAfterRounds) {
        const discussion = sliceCurrentDiscussionMessages(latestRoomAfterRounds.messages);
        const substantiveReplies = discussion.messages.filter(
          (message) =>
            message.role === "assistant" &&
            message.kind !== "summary" &&
            message.status === "done" &&
            message.isPass !== true &&
            message.text.trim().length > 0 &&
            !isGroupRoomPassReply(message.text),
        );
        const distinctSpeakers = new Set(
          substantiveReplies.map((message) => message.participantId ?? message.authorName),
        ).size;
        const shouldSummarize = autoSummary ?? distinctSpeakers >= 2;
        if (shouldSummarize && substantiveReplies.length > 0) {
          const host = resolveSummaryHost(
            latestRoomAfterRounds,
            targetParticipants,
            hostParticipantId,
            fatallyFailedParticipantIds,
          );
          if (host) {
            await runSingleParticipantTurn({
              entry,
              session,
              roomId,
              roomSnapshot: latestRoomAfterRounds,
              project,
              participant: host,
              userMessage: discussion.topic || userMessage,
              roundNumber: lastCompletedRound,
              recentTranscript: discussion.messages,
              isSummaryTurn: true,
              summaryTotalRounds: lastCompletedRound,
              locale,
            });
          }
        }
      }

      if (!session.aborted) {
        const usedRoundBudget =
          !stoppedByConsensusPass &&
          !isContinueRound &&
          completedSteps >= effectiveMaxRounds &&
          targetParticipants.length >= 2;
        appendGroupRoomMessage(roomId, {
          role: "system",
          authorName: orchestratorRoomsText("System label", undefined, locale),
          text: stoppedByConsensusPass
            ? orchestratorRoomsText("System pass consensus notice", undefined, locale)
            : usedRoundBudget
              ? orchestratorRoomsText(
                  "System budget finished notice",
                  { max: effectiveMaxRounds },
                  locale,
                )
              : orchestratorRoomsText("System discussion finished notice", undefined, locale),
          round: lastCompletedRound,
          status: "done",
          discussionCompleted: true,
        });
      }
    }

    return lastCompletedRound;
  };

  return { runRoundsAndSummary, runMentionHandoffs };
}
