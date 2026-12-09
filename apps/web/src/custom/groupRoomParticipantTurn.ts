import { loadedBotMemoryLines } from "@t3tools/shared/custom/orca-bot-soul";
import { readGroupBot } from "./botGroupClient";
import type { UploadChatImageAttachment } from "@t3tools/contracts";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import {
  derivePendingThreadRequests,
  type PendingThreadRequests,
} from "@t3tools/client-runtime/state/thread-requests";
import type { EnvironmentThreadState } from "@t3tools/client-runtime/state/threads";
import {
  DEFAULT_SERVER_SETTINGS,
  type EnvironmentId,
  type MessageId,
  type ModelSelection,
  type OrchestrationV2Run,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2TurnItem,
  type ProviderInstanceId,
  type ThreadId,
} from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { msg } from "gt-react";
import { uiText, type UiLocale } from "~/i18n";
import { m } from "~/i18n/messages";
import { DEFAULT_INTERACTION_MODE, DEFAULT_RUNTIME_MODE } from "../types";
import type { ActiveRoomRunSession } from "./groupRoomRuns";
import {
  GROUP_ROOM_FATAL_ERROR_LOCALIZED_TOKENS,
  orchestratorRoomsText,
} from "./i18n/orchestratorRoomsText";
import {
  appendGroupRoomMessage,
  bindGroupRoomParticipantThread,
  buildRoomSummaryPrompt,
  buildRoomTurnPrompt,
  isGroupRoomPassReply,
  updateGroupRoomMessage,
  updateGroupRoomParticipant,
  type GroupChatRoom,
  type GroupRoomMessage,
  type GroupRoomParticipant,
} from "./orchestratorRooms";
import type { StartParticipantTurnOutcome } from "./groupRoomRunTypes";
import {
  GROUP_ROOM_TURN_IDLE_TIMEOUT_MS,
  GROUP_ROOM_TURN_MAX_DURATION_MS,
  type GroupRoomThreadRuntime,
} from "./groupRoomThreadRuntime";
import type { GroupRoomRunState, MutableRoomRunEntry } from "./groupRoomRunState";

interface TurnWaitResult {
  readonly outcome: "done" | "error" | "aborted";
  readonly text: string;
  readonly runId?: string | undefined;
  readonly error?: string | undefined;
  readonly reason?: "timeout" | "offline" | undefined;
  readonly timeoutKind?: "idle" | "max-duration" | undefined;
  readonly threadDeleted?: true | undefined;
}

export interface SingleTurnExecutionResult {
  readonly message: GroupRoomMessage | null;
  readonly fatal: boolean;
}

const FATAL_PARTICIPANT_ERROR_PATTERN =
  /\b(401|403|429)\b|unauthoriz|unauthenticat|invalid api key|forbidden|permission|operate scope|quota|rate.?limit|usage.?limit|billing|insufficient|credit|thread.*deleted|not found/i;

function isFatalParticipantError(error: string | undefined, threadDeleted = false): boolean {
  if (threadDeleted) return true;
  if (!error) return false;
  if (FATAL_PARTICIPANT_ERROR_PATTERN.test(error)) return true;
  return GROUP_ROOM_FATAL_ERROR_LOCALIZED_TOKENS.some((token) => error.includes(token));
}

function formatMinutesLabel(ms: number, locale: UiLocale): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  return uiText("{minutes}m", { minutes }, locale);
}

function formatTurnGuardNotice(
  reason: "idle-timeout" | "max-duration" | "offline",
  locale: UiLocale,
  participantName?: string,
  timeoutMs?: number,
): string {
  if (reason === "offline") {
    return orchestratorRoomsText("Room environment offline", undefined, locale);
  }
  const timedOut = m(msg("Timed out"));
  const fallback = orchestratorRoomsText("System run failed fallback", undefined, locale);
  const duration = formatMinutesLabel(
    timeoutMs ??
      (reason === "max-duration"
        ? GROUP_ROOM_TURN_MAX_DURATION_MS
        : GROUP_ROOM_TURN_IDLE_TIMEOUT_MS),
    locale,
  );
  const detail =
    reason === "max-duration"
      ? uiText("{duration} max", { duration }, locale)
      : `${duration} ${orchestratorRoomsText("Status idle", undefined, locale)}`;
  const summary = `${timedOut} (${detail}) · ${fallback}`;
  return participantName ? `${participantName}: ${summary}` : summary;
}

function timestampToken(value: DateTime.Utc | null | undefined): string {
  if (value == null) return "";
  return String(DateTime.toEpochMillis(value));
}

function formatTurnItemActivity(item: OrchestrationV2TurnItem): string {
  const base = `${item.id}:${item.type}:${item.status}:${timestampToken(item.updatedAt)}`;
  switch (item.type) {
    case "assistant_message":
      return `${base}:t${item.text.length}:${item.streaming ? 1 : 0}`;
    case "reasoning":
      return `${base}:r${item.text.length}:${item.streaming ? 1 : 0}`;
    case "proposed_plan":
      return `${base}:p${item.markdown.length}:${item.streaming ? 1 : 0}`;
    case "command_execution":
      return `${base}:o${item.output?.length ?? 0}:e${item.exitCode ?? ""}`;
    case "file_change":
      return `${base}:d${item.diffStr?.length ?? 0}:c${item.changes?.length ?? 0}:+${item.additions ?? 0}:-${item.deletions ?? 0}`;
    case "file_search":
    case "web_search":
      return `${base}:s${item.results?.length ?? 0}`;
    case "subagent":
      return `${base}:g${item.progress?.length ?? 0}:res${item.result?.length ?? 0}`;
    case "todo_list":
      return `${base}:todo${item.steps.map((step) => `${step.id}=${step.status}`).join(",")}`;
    case "dynamic_tool":
      return `${base}:out${item.output !== undefined ? 1 : 0}`;
    default:
      return base;
  }
}

function computeRunActivitySignature(
  projection: OrchestrationV2ThreadProjection,
  run: OrchestrationV2Run,
): string {
  const parts: string[] = [
    `run:${run.id}:${run.status}:${run.activeAttemptId ?? ""}:${timestampToken(run.startedAt)}:${timestampToken(run.workStartedAt)}`,
  ];

  const seenItemIds = new Set<string>();
  for (const row of projection.visibleTurnItems) {
    if (row.item.runId !== run.id) continue;
    seenItemIds.add(row.item.id);
    parts.push(`vi:${formatTurnItemActivity(row.item)}`);
  }
  for (const item of projection.turnItems) {
    if (item.runId !== run.id || seenItemIds.has(item.id)) continue;
    seenItemIds.add(item.id);
    parts.push(`ti:${formatTurnItemActivity(item)}`);
  }

  for (const message of projection.messages) {
    if (message.runId !== run.id) continue;
    parts.push(
      `msg:${message.id}:${message.role}:${message.text.length}:${message.streaming ? 1 : 0}:${timestampToken(message.updatedAt)}`,
    );
  }

  for (const subagent of projection.subagents) {
    if (subagent.runId !== run.id) continue;
    parts.push(
      `sub:${subagent.id}:${subagent.status}:${subagent.progress?.length ?? 0}:${subagent.result?.length ?? 0}:${timestampToken(subagent.updatedAt)}`,
    );
  }

  for (const attempt of projection.attempts) {
    if (attempt.runId !== run.id) continue;
    parts.push(`att:${attempt.id}:${attempt.status}`);
  }

  for (const node of projection.nodes) {
    if (node.runId !== run.id) continue;
    parts.push(`node:${node.id}:${node.status}`);
  }

  for (const plan of projection.plans) {
    if (plan.runId !== run.id) continue;
    const size = plan.kind === "proposed_plan" ? plan.markdown.length : plan.steps.length;
    parts.push(`plan:${plan.id}:${plan.status}:${size}`);
  }

  for (const request of projection.runtimeRequests ?? []) {
    parts.push(`req:${request.id}:${request.kind}:${request.status}`);
  }

  return parts.join("|");
}

export function extractRunAssistantReply(
  projection: OrchestrationV2ThreadProjection,
  runId: string,
): string {
  const itemTexts: string[] = [];
  for (const row of projection.visibleTurnItems) {
    if (row.item.type === "assistant_message" && row.item.runId === runId) {
      const trimmed = row.item.text.trim();
      if (trimmed.length > 0) {
        itemTexts.push(trimmed);
      }
    }
  }
  if (itemTexts.length > 0) {
    return itemTexts.join("\n\n");
  }
  const messageTexts: string[] = [];
  for (const message of projection.messages) {
    if (message.role === "assistant" && message.runId === runId) {
      const trimmed = message.text.trim();
      if (trimmed.length > 0) {
        messageTexts.push(trimmed);
      }
    }
  }
  return messageTexts.join("\n\n");
}

export function createGroupRoomParticipantTurnRunner(
  runtime: GroupRoomThreadRuntime,
  state: GroupRoomRunState,
) {
  const {
    idleTimeoutMs,
    maxDurationMs,
    createThreadId,
    createMessageId,
    readShell,
    getServerConfig,
    startTurn,
    interruptThread,
    subscribeThreadState,
    getThreadState,
    subscribeConnectedEnvironments,
    getConnectedEnvironments,
  } = runtime;
  const { addInProgressMessage, setLiveReply, setPendingRequests, clearInProgressMessage } = state;

  const waitForParticipantTurnOutcome = (input: {
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
    readonly userMessageId: MessageId;
    readonly signal: AbortSignal;
    readonly locale: UiLocale;
    readonly onStreamText: (text: string) => void;
    readonly onRunId: (runId: string) => void;
    readonly onPendingRequests?: (pending: PendingThreadRequests) => void;
  }): Promise<TurnWaitResult> => {
    if (input.signal.aborted) {
      return Promise.resolve({ outcome: "aborted", text: "" });
    }

    const threadRef = scopeThreadRef(input.environmentId, input.threadId);

    return new Promise<TurnWaitResult>((resolve) => {
      let settled = false;
      let latestText = "";
      let trackedRunId: string | undefined;
      let lastActivitySignature: string | null = null;
      let awaitingUserAction = false;
      let unsubscribeThread: (() => void) | null = null;
      let unsubscribeConnected: (() => void) | null = null;
      let unsubscribeThreadWhenReady = false;
      let unsubscribeConnectedWhenReady = false;
      let idleTimerId: ReturnType<typeof setTimeout> | null = null;
      let maxTimerId: ReturnType<typeof setTimeout> | null = null;

      const clearIdleTimer = () => {
        if (idleTimerId !== null) {
          clearTimeout(idleTimerId);
          idleTimerId = null;
        }
      };

      const finish = (result: TurnWaitResult) => {
        if (settled) return;
        settled = true;
        clearIdleTimer();
        if (maxTimerId !== null) {
          clearTimeout(maxTimerId);
          maxTimerId = null;
        }
        input.onPendingRequests?.({ approvals: [], userInputs: [] });
        input.signal.removeEventListener("abort", handleAbort);
        if (unsubscribeThread === null) {
          unsubscribeThreadWhenReady = true;
        } else {
          unsubscribeThread();
        }
        if (unsubscribeConnected === null) {
          unsubscribeConnectedWhenReady = true;
        } else {
          unsubscribeConnected();
        }
        resolve(result);
      };

      const armIdleTimer = () => {
        if (settled || awaitingUserAction) return;
        clearIdleTimer();
        idleTimerId = setTimeout(() => {
          finish({
            outcome: "error",
            text: latestText,
            ...(trackedRunId !== undefined ? { runId: trackedRunId } : {}),
            error: formatTurnGuardNotice("idle-timeout", input.locale, undefined, idleTimeoutMs),
            reason: "timeout",
            timeoutKind: "idle",
          });
        }, idleTimeoutMs);
      };

      const handleAbort = () => {
        finish({
          outcome: "aborted",
          text: latestText,
          ...(trackedRunId !== undefined ? { runId: trackedRunId } : {}),
        });
      };

      const inspectConnected = (connectedIds: ReadonlyArray<EnvironmentId>) => {
        if (settled) return;
        if (!connectedIds.includes(input.environmentId)) {
          finish({
            outcome: "error",
            text: latestText,
            ...(trackedRunId !== undefined ? { runId: trackedRunId } : {}),
            error: formatTurnGuardNotice("offline", input.locale),
            reason: "offline",
          });
        }
      };

      const inspect = (asyncState: AsyncResult.AsyncResult<EnvironmentThreadState, unknown>) => {
        if (settled) return;
        if (!AsyncResult.isSuccess(asyncState)) return;
        const threadState = asyncState.value;

        if (threadState.status === "deleted") {
          finish({
            outcome: "error",
            text: latestText,
            error: orchestratorRoomsText("System member deleted error", undefined, input.locale),
            threadDeleted: true,
          });
          return;
        }

        const projection = Option.getOrNull(threadState.data);
        if (!projection) return;

        const matchedRun = projection.runs.find(
          (candidate) => candidate.userMessageId === input.userMessageId,
        );
        if (!matchedRun) return;

        if (trackedRunId !== matchedRun.id) {
          trackedRunId = matchedRun.id;
          input.onRunId(matchedRun.id);
        }

        const pendingRequests = derivePendingThreadRequests(projection);
        const hasPendingPrompt =
          pendingRequests.approvals.length > 0 || pendingRequests.userInputs.length > 0;
        input.onPendingRequests?.(pendingRequests);

        // Pause the idle timer while waiting on user approval/input so the member is never timed out silently.
        if (hasPendingPrompt !== awaitingUserAction) {
          awaitingUserAction = hasPendingPrompt;
          if (awaitingUserAction) {
            clearIdleTimer();
          } else {
            armIdleTimer();
          }
        }

        const activitySignature = computeRunActivitySignature(projection, matchedRun);
        if (activitySignature !== lastActivitySignature) {
          lastActivitySignature = activitySignature;
          if (!awaitingUserAction) {
            armIdleTimer();
          }
        }

        const replyText = extractRunAssistantReply(projection, matchedRun.id);
        if (replyText.length > 0 && replyText !== latestText) {
          latestText = replyText;
          input.onStreamText(replyText);
        }

        if (matchedRun.status === "completed") {
          finish({
            outcome: "done",
            text: latestText,
            runId: matchedRun.id,
          });
          return;
        }

        if (matchedRun.status === "failed") {
          const shell = readShell(threadRef);
          const sessionError =
            projection.providerSessions.findLast((session) => session.lastError !== null)
              ?.lastError ?? undefined;
          finish({
            outcome: "error",
            text: latestText,
            runId: matchedRun.id,
            error:
              shell?.runtime?.lastError ??
              sessionError ??
              orchestratorRoomsText("System run failed fallback", undefined, input.locale),
          });
          return;
        }

        if (
          matchedRun.status === "interrupted" ||
          matchedRun.status === "cancelled" ||
          matchedRun.status === "rolled_back"
        ) {
          finish({
            outcome: "aborted",
            text: latestText,
            runId: matchedRun.id,
          });
        }
      };

      armIdleTimer();
      maxTimerId = setTimeout(() => {
        finish({
          outcome: "error",
          text: latestText,
          ...(trackedRunId !== undefined ? { runId: trackedRunId } : {}),
          error: formatTurnGuardNotice("max-duration", input.locale, undefined, maxDurationMs),
          reason: "timeout",
          timeoutKind: "max-duration",
        });
      }, maxDurationMs);

      input.signal.addEventListener("abort", handleAbort, { once: true });
      unsubscribeConnected = subscribeConnectedEnvironments(inspectConnected);
      if (unsubscribeConnectedWhenReady) {
        unsubscribeConnected();
        return;
      }
      inspectConnected(getConnectedEnvironments());
      if (settled) return;

      unsubscribeThread = subscribeThreadState(input.environmentId, input.threadId, inspect);
      if (unsubscribeThreadWhenReady) {
        unsubscribeThread();
        return;
      }
      inspect(getThreadState(input.environmentId, input.threadId));
    });
  };

  const runSingleParticipantTurn = async (params: {
    readonly entry: MutableRoomRunEntry;
    readonly session: ActiveRoomRunSession;
    readonly roomId: string;
    readonly roomSnapshot: Pick<
      GroupChatRoom,
      "name" | "mode" | "executionMode" | "maxRounds" | "participants"
    >;
    readonly project: EnvironmentProject;
    readonly participant: GroupRoomParticipant;
    readonly userMessage: string;
    readonly attachments?: readonly UploadChatImageAttachment[] | undefined;
    readonly roundNumber: number;
    readonly recentTranscript: readonly GroupRoomMessage[];
    readonly locale: UiLocale;
    readonly existingMessageId?: string | undefined;
    readonly isContinueRound?: boolean | undefined;
    readonly isScoutTurn?: boolean | undefined;
    readonly isSummaryTurn?: boolean | undefined;
    readonly summaryTotalRounds?: number | undefined;
    readonly softAbortSignal?: AbortSignal | undefined;
  }): Promise<SingleTurnExecutionResult> => {
    const {
      entry,
      session,
      roomId,
      roomSnapshot,
      project,
      participant,
      userMessage,
      attachments,
      roundNumber,
      recentTranscript,
      locale,
      existingMessageId,
      isContinueRound,
      isScoutTurn,
      isSummaryTurn,
      summaryTotalRounds,
      softAbortSignal,
    } = params;
    if (session.aborted || softAbortSignal?.aborted) return { message: null, fatal: false };

    const environmentId = project.environmentId;
    const existingBinding = participant.threadRef;
    const existingShell =
      existingBinding && existingBinding.environmentId === environmentId
        ? readShell(
            scopeThreadRef(
              existingBinding.environmentId as EnvironmentId,
              existingBinding.threadId as ThreadId,
            ),
          )
        : null;
    // Only reuse a live thread that still belongs to the room's current project.
    const reusableRef =
      existingBinding &&
      existingShell !== null &&
      existingShell.deletedAt == null &&
      existingShell.projectId === project.id
        ? scopeThreadRef(
            existingBinding.environmentId as EnvironmentId,
            existingBinding.threadId as ThreadId,
          )
        : null;

    const assistantId =
      participant.assistantRef?.environmentId === environmentId
        ? participant.assistantRef.threadId
        : participant.assistantRef === undefined
          ? participant.assistantThreadId
          : undefined;
    const assistantShell = assistantId
      ? readShell(scopeThreadRef(environmentId, assistantId as ThreadId))
      : null;
    if (
      assistantShell?.assistantProfile?.allowDelegation === false ||
      assistantShell?.archivedAt ||
      assistantShell?.deletedAt
    ) {
      return { message: null, fatal: true };
    }
    const bot = participant.botId
      ? await readGroupBot(environmentId, participant.botId, session.abortController.signal).catch(
          () => null,
        )
      : null;
    if (session.aborted || softAbortSignal?.aborted) return { message: null, fatal: false };
    const botContext =
      bot &&
      JSON.stringify({
        homeDir: bot.homeDir,
        soul: bot.soul.slice(0, 8000),
        memory: loadedBotMemoryLines(bot.memory).lines.join("\n").slice(0, 8000),
        skills: bot.skills.slice(0, 50).map(({ name }) => name),
      });

    const prompt = isSummaryTurn
      ? buildRoomSummaryPrompt({
          room: roomSnapshot,
          host: participant,
          userMessage,
          discussionMessages: recentTranscript,
          totalRounds: summaryTotalRounds ?? roundNumber,
          reuseThread: reusableRef !== null,
          lastSeenMessageId: participant.lastSeenMessageId,
          locale,
        })
      : buildRoomTurnPrompt({
          room: roomSnapshot,
          participant,
          userMessage,
          recentTranscript,
          round: roundNumber,
          reuseThread: reusableRef !== null,
          isContinueRound,
          isScoutTurn,
          lastSeenMessageId: participant.lastSeenMessageId,
          locale,
        });

    const targetThreadId: ThreadId = reusableRef ? reusableRef.threadId : createThreadId();
    const targetThreadRef = scopeThreadRef(environmentId, targetThreadId);
    const threadMapKey = scopedThreadKey(targetThreadRef);
    session.activeThreads.set(threadMapKey, targetThreadRef);

    const placeholder =
      existingMessageId !== undefined
        ? updateGroupRoomMessage(roomId, existingMessageId, {
            text: "",
            status: "streaming",
            error: null,
            isPass: null,
            threadRef: targetThreadRef,
          })
        : appendGroupRoomMessage(roomId, {
            role: "assistant",
            ...(isSummaryTurn ? { kind: "summary" as const } : {}),
            participantId: participant.id,
            authorName: participant.name,
            handle: participant.handle,
            model: participant.model,
            text: "",
            round: roundNumber,
            status: "streaming",
            threadRef: targetThreadRef,
          });
    if (!placeholder) {
      session.activeThreads.delete(threadMapKey);
      return { message: null, fatal: false };
    }

    addInProgressMessage(entry, placeholder.id);

    const serverConfig = getServerConfig(environmentId);
    const projectSettings = resolveProjectSettings(
      serverConfig?.settings ?? DEFAULT_SERVER_SETTINGS,
      project.id,
      project,
    );
    const isReadonlyMode = (roomSnapshot.executionMode ?? "readonly") === "readonly";
    const runtimeMode =
      isReadonlyMode || isSummaryTurn
        ? "approval-required"
        : (projectSettings.settings.defaultRuntimeMode ?? DEFAULT_RUNTIME_MODE);

    const effectiveModelOptions =
      participant.modelOptions && participant.modelOptions.length > 0
        ? participant.modelOptions
        : assistantShell?.modelSelection.options;
    const modelSelection: ModelSelection = {
      instanceId: participant.providerInstanceId as ProviderInstanceId,
      model: participant.model,
      ...(effectiveModelOptions && effectiveModelOptions.length > 0
        ? { options: effectiveModelOptions }
        : {}),
    };
    const userMessageId = createMessageId();
    const createdAt = new Date().toISOString();

    const startResult = await startTurn({
      environmentId,
      input: {
        threadId: targetThreadId,
        message: {
          messageId: userMessageId,
          role: "user",
          text: botContext
            ? `${orchestratorRoomsText("Group Bot context", undefined, locale)}\n${botContext}\n\n${prompt}`
            : prompt,
          attachments: !isSummaryTurn && roundNumber === 1 ? (attachments ?? []) : [],
        },
        modelSelection,
        titleSeed: `[${roomSnapshot.name}] ${participant.name}`,
        runtimeMode,
        interactionMode: DEFAULT_INTERACTION_MODE,
        ...(reusableRef === null
          ? {
              bootstrap: {
                createThread: {
                  projectId: project.id,
                  title: `[${roomSnapshot.name}] ${participant.name}`,
                  modelSelection,
                  runtimeMode,
                  interactionMode: DEFAULT_INTERACTION_MODE,
                  branch: null,
                  worktreePath: null,
                  createdAt,
                },
              },
            }
          : {}),
        createdAt,
      },
    }).catch((error): StartParticipantTurnOutcome => ({
      ok: false,
      error: error instanceof Error ? error.message : undefined,
    }));

    if (!startResult.ok) {
      session.activeThreads.delete(threadMapKey);
      if (session.aborted || session.abortController.signal.aborted) {
        const updated = updateGroupRoomMessage(roomId, placeholder.id, {
          status: "aborted",
        });
        clearInProgressMessage(entry, placeholder.id);
        return { message: updated, fatal: false };
      }
      const errorText =
        startResult.error ?? orchestratorRoomsText("System run failed fallback", undefined, locale);
      const updated = updateGroupRoomMessage(roomId, placeholder.id, {
        status: "error",
        error: errorText,
      });
      clearInProgressMessage(entry, placeholder.id);
      return { message: updated, fatal: isFatalParticipantError(errorText) };
    }

    if (reusableRef === null) {
      bindGroupRoomParticipantThread(roomId, participant.id, targetThreadRef);
    }

    // The first interrupt may have arrived before the server created the turn.
    if (session.aborted || session.abortController.signal.aborted) {
      session.activeThreads.delete(threadMapKey);
      await interruptThread(targetThreadRef).catch(() => undefined);
      const updated = updateGroupRoomMessage(roomId, placeholder.id, {
        status: "aborted",
      });
      clearInProgressMessage(entry, placeholder.id);
      return { message: updated, fatal: false };
    }

    let capturedRunId: string | undefined;
    const turnAbortController = new AbortController();
    const forwardAbort = () => turnAbortController.abort();
    if (session.abortController.signal.aborted || softAbortSignal?.aborted) {
      turnAbortController.abort();
    } else {
      session.abortController.signal.addEventListener("abort", forwardAbort, { once: true });
      softAbortSignal?.addEventListener("abort", forwardAbort, { once: true });
    }
    let waitResult: TurnWaitResult;
    try {
      waitResult = await waitForParticipantTurnOutcome({
        environmentId,
        threadId: targetThreadId,
        userMessageId,
        signal: turnAbortController.signal,
        locale,
        onRunId: (runId) => {
          capturedRunId = runId;
          updateGroupRoomMessage(roomId, placeholder.id, { sourceRunId: runId });
        },
        onStreamText: (text) => {
          setLiveReply(entry, placeholder.id, text);
        },
        onPendingRequests: (pending) => {
          setPendingRequests(entry, placeholder.id, targetThreadRef, pending);
        },
      });
    } finally {
      session.abortController.signal.removeEventListener("abort", forwardAbort);
      softAbortSignal?.removeEventListener("abort", forwardAbort);
    }

    session.activeThreads.delete(threadMapKey);

    const timedOutBySoftGuard =
      waitResult.outcome === "aborted" &&
      softAbortSignal?.aborted === true &&
      !session.aborted &&
      !session.abortController.signal.aborted;
    if (timedOutBySoftGuard) {
      void interruptThread(targetThreadRef).catch(() => undefined);
      const updated = updateGroupRoomMessage(roomId, placeholder.id, {
        text: waitResult.text.trim(),
        status: "error",
        error: orchestratorRoomsText("Soft timeout skipped", undefined, locale),
        isPass: null,
        ...((waitResult.runId ?? capturedRunId)
          ? { sourceRunId: waitResult.runId ?? capturedRunId }
          : {}),
      });
      clearInProgressMessage(entry, placeholder.id);
      return { message: updated, fatal: false };
    }

    if (waitResult.reason === "timeout") {
      void interruptThread(targetThreadRef).catch(() => undefined);
      const timeoutReason =
        waitResult.timeoutKind === "max-duration" ? "max-duration" : "idle-timeout";
      const timeoutLimit =
        waitResult.timeoutKind === "max-duration" ? maxDurationMs : idleTimeoutMs;
      appendGroupRoomMessage(roomId, {
        role: "system",
        authorName: orchestratorRoomsText("System label", undefined, locale),
        text: formatTurnGuardNotice(timeoutReason, locale, participant.name, timeoutLimit),
        round: roundNumber,
        status: "error",
      });
    } else if (waitResult.reason === "offline") {
      session.aborted = true;
      session.abortController.abort();
      if (!session.offlineNotified) {
        session.offlineNotified = true;
        appendGroupRoomMessage(roomId, {
          role: "system",
          authorName: orchestratorRoomsText("System label", undefined, locale),
          text: formatTurnGuardNotice("offline", locale),
          round: roundNumber,
          status: "error",
        });
      }
    }

    const trimmedReply = waitResult.text.trim();
    const isPass =
      waitResult.outcome === "done" && !isSummaryTurn && isGroupRoomPassReply(trimmedReply);
    const finalText = isPass
      ? "[PASS]"
      : trimmedReply.length > 0
        ? trimmedReply
        : waitResult.outcome === "done"
          ? orchestratorRoomsText("Empty reply fallback", undefined, locale)
          : "";

    const updated = updateGroupRoomMessage(roomId, placeholder.id, {
      text: finalText,
      status: waitResult.outcome,
      ...(waitResult.error ? { error: waitResult.error } : { error: null }),
      ...(isPass ? { isPass: true } : { isPass: null }),
      ...((waitResult.runId ?? capturedRunId)
        ? { sourceRunId: waitResult.runId ?? capturedRunId }
        : {}),
    });

    if (waitResult.outcome === "done") {
      let seenCursorId: string | undefined;
      for (let index = recentTranscript.length - 1; index >= 0; index -= 1) {
        const candidate = recentTranscript[index];
        if (candidate && candidate.id !== placeholder.id) {
          seenCursorId = candidate.id;
          break;
        }
      }
      updateGroupRoomParticipant(roomId, participant.id, {
        lastSeenMessageId: seenCursorId ?? placeholder.id,
      });
    }

    clearInProgressMessage(entry, placeholder.id);
    const fatal =
      waitResult.outcome === "error" &&
      isFatalParticipantError(waitResult.error, waitResult.threadDeleted);
    return { message: updated, fatal };
  };

  return runSingleParticipantTurn;
}

export type RunGroupRoomParticipantTurn = ReturnType<typeof createGroupRoomParticipantTurnRunner>;
