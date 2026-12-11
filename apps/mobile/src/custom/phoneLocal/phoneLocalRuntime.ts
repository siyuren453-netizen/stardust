import {
  CommandId,
  EventId,
  MessageId,
  ThreadId,
  type OrchestrationV2AppThread,
  type OrchestrationV2Command,
  type OrchestrationV2ThreadLaunchInput,
  type OrchestrationV2ThreadLaunchResult,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import { deleteLocalAttachments } from "./phoneLocalAttachments";
import { deleteLocalThread } from "./phoneLocalDb";
import {
  buildThreadProjection,
  deriveTitleFromPrompt,
  toUtc,
  type ThreadRuntimeState,
} from "./phoneLocalProjection";
import {
  emitShellItem,
  emitThreadEvent,
  emitThreadShellUpdated,
  ensurePhoneLocalInitialized,
  getGlobalSequence,
  nextId,
  nextSequence,
  persistThreadMetadata,
  threadStates,
} from "./phoneLocalState";
import { interruptActiveLocalRun, startLocalAgentRun } from "./phoneLocalTurnRunner";

export {
  PHONE_LOCAL_ENVIRONMENT_ID,
  PHONE_LOCAL_PROJECT_ID,
  PHONE_LOCAL_WORKSPACE_ROOT,
  buildPhoneLocalAuthSession,
  buildPhoneLocalEnvironmentDescriptor,
  buildPhoneLocalServerConfig,
  buildPhoneLocalServerSettings,
  toLocalProviderInstanceId,
} from "./phoneLocalProjection";
export {
  ensurePhoneLocalInitialized,
  getPhoneLocalArchivedShellSnapshot,
  getPhoneLocalShellSnapshot,
  getPhoneLocalThreadBoundedSnapshot,
  getPhoneLocalThreadDetailSnapshot,
  getPhoneLocalThreadHistoryPage,
  getPhoneLocalThreadProjection,
  getPhoneLocalThreadTitles,
  getPhoneLocalThreadTranscript,
  getPhoneLocalTurnItem,
  subscribePhoneLocalServerConfig,
  subscribePhoneLocalShell,
  subscribePhoneLocalThread,
} from "./phoneLocalState";

export async function launchPhoneLocalThread(
  input: OrchestrationV2ThreadLaunchInput,
): Promise<OrchestrationV2ThreadLaunchResult> {
  await ensurePhoneLocalInitialized();
  const threadId = input.threadId ?? ThreadId.make(nextId("local_thread"));
  const existing = threadStates.get(threadId);
  const now = DateTime.nowUnsafe();

  let state: ThreadRuntimeState;
  let resumed = false;
  if (existing && input.reuseExistingThread === true && existing.thread.deletedAt === null) {
    state = existing;
    resumed = true;
  } else {
    const title =
      input.initialMessage?.text && input.title === "New thread"
        ? deriveTitleFromPrompt(input.initialMessage.text, input.title)
        : input.title;
    const thread: OrchestrationV2AppThread = {
      createdBy: "user",
      creationSource: input.creationSource ?? "mobile",
      id: threadId,
      projectId: input.projectId,
      title,
      providerInstanceId: input.modelSelection.instanceId,
      modelSelection: input.modelSelection,
      runtimeMode: input.runtimeMode,
      interactionMode: input.interactionMode,
      branch: null,
      worktreePath: null,
      activeProviderThreadId: null,
      lineage: {
        parentThreadId: null,
        relationshipToParent: null,
        rootThreadId: threadId,
      },
      forkedFrom: null,
      createdAt: now,
      updatedAt: now,
      archivedAt: null,
      settledOverride: null,
      settledAt: null,
      pinnedAt: null,
      lastVisitedAt: now,
      deletedAt: null,
    };
    state = {
      thread,
      runs: [],
      messages: [],
      turnItems: [],
      queuedDispatches: [],
      nextItemOrdinal: 0,
      nextRunOrdinal: 1,
      nextMessageSequence: 1,
      activeRunId: null,
      latestRunId: null,
      abortController: null,
      userStopped: false,
      lastError: null,
      sequence: nextSequence(),
    };
    threadStates.set(threadId, state);
    emitThreadEvent(state, {
      id: EventId.make(nextId("evt")),
      threadId,
      occurredAt: now,
      type: "thread.created",
      payload: thread,
    });
    emitThreadShellUpdated(state);
    persistThreadMetadata(state);
  }

  let sequence = state.sequence;
  if (input.initialMessage) {
    sequence = startLocalAgentRun(state, {
      messageId: input.initialMessage.messageId ?? MessageId.make(nextId("msg_u")),
      text: input.initialMessage.text,
      attachments: input.initialMessage.attachments,
      modelSelection: input.modelSelection,
    });
  }

  return {
    threadId,
    projection: buildThreadProjection(state),
    resumed,
    sequence,
  };
}

export async function forceStopPhoneLocalThread(threadId: ThreadId): Promise<{
  readonly outcome: "killed" | "released" | "releasing" | "shared";
  readonly sharedWithThreadIds: ReadonlyArray<ThreadId>;
}> {
  await ensurePhoneLocalInitialized();
  const state = threadStates.get(threadId);
  if (!state) {
    return { outcome: "released", sharedWithThreadIds: [] };
  }
  const stopped = interruptActiveLocalRun(state, { userRequested: true });
  return { outcome: stopped ? "killed" : "released", sharedWithThreadIds: [] };
}

export async function dispatchPhoneLocalCommand(
  command: OrchestrationV2Command,
): Promise<{ readonly sequence: number }> {
  await ensurePhoneLocalInitialized();
  const now = DateTime.nowUnsafe();
  const fallbackSequence = getGlobalSequence();

  switch (command.type) {
    case "thread.create": {
      const thread: OrchestrationV2AppThread = {
        createdBy: command.createdBy,
        creationSource: command.creationSource,
        id: command.threadId,
        projectId: command.projectId,
        title: command.title,
        providerInstanceId: command.modelSelection.instanceId,
        modelSelection: command.modelSelection,
        runtimeMode: command.runtimeMode,
        interactionMode: command.interactionMode,
        branch: command.branch,
        worktreePath: command.worktreePath,
        activeProviderThreadId: null,
        lineage: {
          parentThreadId: null,
          relationshipToParent: null,
          rootThreadId: command.threadId,
        },
        forkedFrom: null,
        createdAt: now,
        updatedAt: now,
        archivedAt: null,
        settledOverride: null,
        settledAt: null,
        pinnedAt: null,
        lastVisitedAt: now,
        deletedAt: null,
      };
      const state: ThreadRuntimeState = {
        thread,
        runs: [],
        messages: [],
        turnItems: [],
        queuedDispatches: [],
        nextItemOrdinal: 0,
        nextRunOrdinal: 1,
        nextMessageSequence: 1,
        activeRunId: null,
        latestRunId: null,
        abortController: null,
        userStopped: false,
        lastError: null,
        sequence: nextSequence(),
      };
      threadStates.set(command.threadId, state);
      const sequence = emitThreadEvent(state, {
        id: EventId.make(nextId("evt")),
        threadId: command.threadId,
        occurredAt: now,
        type: "thread.created",
        payload: thread,
      });
      emitThreadShellUpdated(state);
      persistThreadMetadata(state);
      if (command.initialMessage) {
        return {
          sequence: startLocalAgentRun(state, {
            messageId: command.initialMessage.messageId,
            text: command.initialMessage.text,
            attachments: command.initialMessage.attachments,
            modelSelection: command.modelSelection,
          }),
        };
      }
      return { sequence };
    }

    case "message.dispatch": {
      const state = threadStates.get(command.threadId);
      if (!state) return { sequence: fallbackSequence };
      const shouldQueue =
        state.activeRunId !== null &&
        (command.dispatchMode.type === "queue_after_active" ||
          command.dispatchMode.type === "defer_start" ||
          command.explicitQueue === true);
      if (shouldQueue) {
        state.queuedDispatches.push({
          messageId: command.messageId,
          text: command.text,
          attachments: command.attachments,
          modelSelection: command.modelSelection,
        });
        const seq = nextSequence();
        state.sequence = seq;
        return { sequence: seq };
      }
      const sequence = startLocalAgentRun(state, {
        messageId: command.messageId,
        text: command.text,
        attachments: command.attachments,
        modelSelection: command.modelSelection,
      });
      return { sequence };
    }

    case "thread.stop":
    case "run.interrupt": {
      const state = threadStates.get(command.threadId);
      if (state) {
        interruptActiveLocalRun(state, { userRequested: true, at: now });
      }
      return { sequence: state?.sequence ?? fallbackSequence };
    }

    case "thread.archive": {
      const state = threadStates.get(command.threadId);
      if (!state) return { sequence: fallbackSequence };
      state.queuedDispatches.length = 0;
      if (state.activeRunId !== null || state.abortController !== null) {
        interruptActiveLocalRun(state, { userRequested: true, at: now });
      }
      state.thread = { ...state.thread, archivedAt: now, updatedAt: now };
      emitThreadEvent(state, {
        id: EventId.make(nextId("evt")),
        threadId: state.thread.id,
        occurredAt: now,
        type: "thread.archived",
        payload: state.thread,
      });
      const seq = nextSequence();
      state.sequence = seq;
      emitShellItem({
        kind: "thread.removed",
        sequence: seq,
        location: "active",
        threadId: state.thread.id,
      });
      const updatedSeq = emitThreadShellUpdated(state);
      persistThreadMetadata(state);
      return { sequence: updatedSeq };
    }

    case "thread.unarchive": {
      const state = threadStates.get(command.threadId);
      if (!state) return { sequence: fallbackSequence };
      state.thread = { ...state.thread, archivedAt: null, updatedAt: now };
      emitThreadEvent(state, {
        id: EventId.make(nextId("evt")),
        threadId: state.thread.id,
        occurredAt: now,
        type: "thread.unarchived",
        payload: state.thread,
      });
      const seq = nextSequence();
      state.sequence = seq;
      emitShellItem({
        kind: "thread.removed",
        sequence: seq,
        location: "archive",
        threadId: state.thread.id,
      });
      const updatedSeq = emitThreadShellUpdated(state);
      persistThreadMetadata(state);
      return { sequence: updatedSeq };
    }

    case "thread.delete": {
      const state = threadStates.get(command.threadId);
      if (!state) return { sequence: fallbackSequence };
      const attachmentIds = new Set<string>();
      for (const msg of state.messages) {
        for (const att of msg.attachments) {
          if (att.id) attachmentIds.add(att.id);
        }
      }
      for (const item of state.turnItems) {
        if (
          (item.type === "user_message" || item.type === "assistant_message") &&
          item.attachments
        ) {
          for (const att of item.attachments) {
            if (att.id) attachmentIds.add(att.id);
          }
        }
      }
      for (const queued of state.queuedDispatches) {
        for (const att of queued.attachments) {
          if (att.id) attachmentIds.add(att.id);
        }
      }
      state.queuedDispatches.length = 0;
      state.userStopped = true;
      state.activeRunId = null;
      const wasArchived = state.thread.archivedAt !== null;
      state.thread = { ...state.thread, deletedAt: now, updatedAt: now };
      threadStates.delete(command.threadId);
      state.abortController?.abort();
      state.abortController = null;
      if (attachmentIds.size > 0) {
        for (const other of threadStates.values()) {
          for (const msg of other.messages) {
            for (const att of msg.attachments) {
              attachmentIds.delete(att.id);
            }
          }
        }
        if (attachmentIds.size > 0) {
          deleteLocalAttachments(attachmentIds);
        }
      }
      emitThreadEvent(state, {
        id: EventId.make(nextId("evt")),
        threadId: state.thread.id,
        occurredAt: now,
        type: "thread.deleted",
        payload: state.thread,
      });
      const seq = nextSequence();
      emitShellItem({
        kind: "thread.removed",
        sequence: seq,
        location: wasArchived ? "archive" : "active",
        threadId: state.thread.id,
      });
      void deleteLocalThread(command.threadId);
      return { sequence: seq };
    }

    case "thread.pin": {
      const state = threadStates.get(command.threadId);
      if (!state) return { sequence: fallbackSequence };
      state.thread = { ...state.thread, pinnedAt: now, updatedAt: now };
      emitThreadEvent(state, {
        id: EventId.make(nextId("evt")),
        threadId: state.thread.id,
        occurredAt: now,
        type: "thread.pinned",
        payload: state.thread,
      });
      const seq = emitThreadShellUpdated(state);
      persistThreadMetadata(state);
      return { sequence: seq };
    }

    case "thread.unpin": {
      const state = threadStates.get(command.threadId);
      if (!state) return { sequence: fallbackSequence };
      state.thread = { ...state.thread, pinnedAt: null, updatedAt: now };
      emitThreadEvent(state, {
        id: EventId.make(nextId("evt")),
        threadId: state.thread.id,
        occurredAt: now,
        type: "thread.unpinned",
        payload: state.thread,
      });
      const seq = emitThreadShellUpdated(state);
      persistThreadMetadata(state);
      return { sequence: seq };
    }

    case "thread.metadata.update": {
      const state = threadStates.get(command.threadId);
      if (!state) return { sequence: fallbackSequence };
      state.thread = {
        ...state.thread,
        ...(command.title !== undefined ? { title: command.title, titleRenamed: true } : {}),
        updatedAt: now,
      };
      emitThreadEvent(state, {
        id: EventId.make(nextId("evt")),
        threadId: state.thread.id,
        occurredAt: now,
        type: "thread.metadata-updated",
        payload: state.thread,
      });
      const seq = emitThreadShellUpdated(state);
      persistThreadMetadata(state);
      return { sequence: seq };
    }

    case "thread.model-selection.set": {
      const state = threadStates.get(command.threadId);
      if (!state) return { sequence: fallbackSequence };
      state.thread = {
        ...state.thread,
        providerInstanceId: command.modelSelection.instanceId,
        modelSelection: command.modelSelection,
        updatedAt: now,
      };
      emitThreadEvent(state, {
        id: EventId.make(nextId("evt")),
        threadId: state.thread.id,
        occurredAt: now,
        type: "thread.model-selection-updated",
        payload: state.thread,
      });
      const seq = emitThreadShellUpdated(state);
      persistThreadMetadata(state);
      return { sequence: seq };
    }

    case "thread.runtime-mode.set": {
      const state = threadStates.get(command.threadId);
      if (!state) return { sequence: fallbackSequence };
      state.thread = { ...state.thread, runtimeMode: command.runtimeMode, updatedAt: now };
      emitThreadEvent(state, {
        id: EventId.make(nextId("evt")),
        threadId: state.thread.id,
        occurredAt: now,
        type: "thread.runtime-mode-updated",
        payload: state.thread,
      });
      const seq = emitThreadShellUpdated(state);
      persistThreadMetadata(state);
      return { sequence: seq };
    }

    case "thread.interaction-mode.set": {
      const state = threadStates.get(command.threadId);
      if (!state) return { sequence: fallbackSequence };
      state.thread = {
        ...state.thread,
        interactionMode: command.interactionMode,
        updatedAt: now,
      };
      emitThreadEvent(state, {
        id: EventId.make(nextId("evt")),
        threadId: state.thread.id,
        occurredAt: now,
        type: "thread.interaction-mode-updated",
        payload: state.thread,
      });
      const seq = emitThreadShellUpdated(state);
      persistThreadMetadata(state);
      return { sequence: seq };
    }

    case "thread.visit": {
      const state = threadStates.get(command.threadId);
      if (!state) return { sequence: fallbackSequence };
      const visitedAt = toUtc(command.visitedAt);
      state.thread = { ...state.thread, lastVisitedAt: visitedAt };
      emitThreadEvent(state, {
        id: EventId.make(nextId("evt")),
        threadId: state.thread.id,
        occurredAt: now,
        type: "thread.visit-recorded",
        payload: { lastVisitedAt: visitedAt },
      });
      const seq = emitThreadShellUpdated(state);
      return { sequence: seq };
    }

    case "thread.mark-unread": {
      const state = threadStates.get(command.threadId);
      if (!state) return { sequence: fallbackSequence };
      state.thread = { ...state.thread, lastVisitedAt: null };
      emitThreadEvent(state, {
        id: EventId.make(nextId("evt")),
        threadId: state.thread.id,
        occurredAt: now,
        type: "thread.marked-unread",
        payload: state.thread,
      });
      const seq = emitThreadShellUpdated(state);
      return { sequence: seq };
    }

    case "thread.settle": {
      const state = threadStates.get(command.threadId);
      if (!state) return { sequence: fallbackSequence };
      state.thread = {
        ...state.thread,
        settledOverride: "settled",
        settledAt: command.settledAt ?? now,
        updatedAt: now,
      };
      emitThreadEvent(state, {
        id: EventId.make(nextId("evt")),
        threadId: state.thread.id,
        occurredAt: now,
        type: "thread.settled",
        payload: state.thread,
      });
      const seq = emitThreadShellUpdated(state);
      return { sequence: seq };
    }

    case "thread.unsettle": {
      const state = threadStates.get(command.threadId);
      if (!state) return { sequence: fallbackSequence };
      state.thread = {
        ...state.thread,
        settledOverride: "active",
        settledAt: null,
        updatedAt: now,
      };
      emitThreadEvent(state, {
        id: EventId.make(nextId("evt")),
        threadId: state.thread.id,
        occurredAt: now,
        type: "thread.unsettled",
        payload: state.thread,
      });
      const seq = emitThreadShellUpdated(state);
      return { sequence: seq };
    }

    default:
      throw new Error(`Unsupported command on phone-local runtime: ${command.type}`);
  }
}

export function __createDummyCommandIdForTests(): CommandId {
  return CommandId.make(nextId("cmd"));
}
