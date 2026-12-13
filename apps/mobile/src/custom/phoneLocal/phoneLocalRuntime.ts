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

import { deleteLocalThread, saveLocalDispatchQueue } from "./phoneLocalDb";
import {
  buildThreadProjection,
  localQueueRunId,
  type QueuedLocalDispatch,
  deriveTitleFromPrompt,
  toUtc,
  type ThreadRuntimeState,
} from "./phoneLocalProjection";
import {
  emitShellItem,
  emitLocalQueueSnapshot,
  ensurePhoneLocalThreadLoaded,
  emitThreadEvent,
  emitThreadShellUpdated,
  ensurePhoneLocalInitialized,
  getGlobalSequence,
  nextId,
  nextSequence,
  persistThreadMetadata,
  threadStates,
} from "./phoneLocalState";
import {
  drainNextQueuedDispatch,
  interruptActiveLocalRun,
  startLocalAgentRun,
} from "./phoneLocalTurnRunner";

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
  await ensurePhoneLocalThreadLoaded(threadId);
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
  await ensurePhoneLocalThreadLoaded(threadId);
  const state = threadStates.get(threadId);
  if (!state) {
    return { outcome: "released", sharedWithThreadIds: [] };
  }
  if (state.queuedDispatches.length) await replaceQueue(state, []);
  const stopped = interruptActiveLocalRun(state, { userRequested: true });
  return { outcome: stopped ? "killed" : "released", sharedWithThreadIds: [] };
}

async function replaceQueue(
  state: ThreadRuntimeState,
  entries: QueuedLocalDispatch[],
): Promise<number> {
  state.queueWriting = true;
  try {
    await saveLocalDispatchQueue(state.thread.id, entries);
    state.queuedDispatches = entries;
    if (!entries.length) state.queueHeld = false;
  } finally {
    state.queueWriting = false;
    // A run may have finished while SQLite was committing the new queue.
    drainNextQueuedDispatch(state);
  }
  return emitLocalQueueSnapshot(state);
}

const commandTails = new Map<ThreadId, Promise<void>>();

export async function dispatchPhoneLocalCommand(
  command: OrchestrationV2Command,
): Promise<{ readonly sequence: number }> {
  if (!("threadId" in command) || !command.threadId) {
    return dispatchCommand(command);
  }
  const threadId = command.threadId;
  const previous = commandTails.get(threadId) ?? Promise.resolve();
  const result = previous.then(async () => {
    await ensurePhoneLocalThreadLoaded(threadId);
    return dispatchCommand(command);
  });
  const tail = result.then(
    () => undefined,
    () => undefined,
  );
  commandTails.set(threadId, tail);
  try {
    return await result;
  } finally {
    if (commandTails.get(threadId) === tail) commandTails.delete(threadId);
  }
}

async function dispatchCommand(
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
      if (
        state.messages.some((msg) => msg.id === command.messageId) ||
        state.queuedDispatches.some((msg) => msg.messageId === command.messageId)
      ) {
        return { sequence: state.sequence };
      }
      const shouldQueue =
        (state.activeRunId !== null || state.queueHeld === true) &&
        (command.dispatchMode.type === "queue_after_active" ||
          command.dispatchMode.type === "defer_start" ||
          command.explicitQueue === true);
      if (shouldQueue) {
        const sequence = await replaceQueue(state, [
          ...state.queuedDispatches,
          {
            messageId: command.messageId,
            text: command.text,
            attachments: command.attachments,
            modelSelection: command.modelSelection,
          },
        ]);
        return { sequence };
      }
      const sequence = startLocalAgentRun(state, {
        messageId: command.messageId,
        text: command.text,
        attachments: command.attachments,
        modelSelection: command.modelSelection,
      });
      return { sequence };
    }

    case "queue.resume":
    case "queued-run.start":
    case "queued-run.edit":
    case "queued-run.cancel":
    case "queued-run.reorder": {
      const state = threadStates.get(command.threadId);
      if (!state) return { sequence: fallbackSequence };
      if (command.type === "queue.resume") {
        state.userStopped = false;
        state.queueHeld = false;
        drainNextQueuedDispatch(state);
        return { sequence: emitLocalQueueSnapshot(state) };
      }
      const entries = [...state.queuedDispatches];
      const index = entries.findIndex((msg) => localQueueRunId(msg) === command.runId);
      if (index < 0) return { sequence: state.sequence };
      const entry = entries.splice(index, 1)[0]!;
      if (command.type === "queued-run.start") {
        if (state.activeRunId || state.thread.archivedAt) throw new Error("Thread is unavailable");
        state.queuedDispatches = entries;
        if (!entries.length) state.queueHeld = false;
        startLocalAgentRun(state, entry);
        return { sequence: emitLocalQueueSnapshot(state) };
      }
      if (command.type === "queued-run.edit") {
        entries.splice(index, 0, {
          ...entry,
          text: command.text,
          attachments: command.attachments ?? entry.attachments,
          modelSelection: command.modelSelection ?? entry.modelSelection,
        });
      } else if (command.type === "queued-run.reorder") {
        const before = entries.findIndex((msg) => localQueueRunId(msg) === command.beforeRunId);
        entries.splice(before < 0 ? entries.length : before, 0, entry);
      }
      return { sequence: await replaceQueue(state, entries) };
    }

    case "thread.stop":
    case "run.interrupt": {
      const state = threadStates.get(command.threadId);
      if (state) {
        if (state.queuedDispatches.length) await replaceQueue(state, []);
        interruptActiveLocalRun(state, { userRequested: true, at: now });
      }
      return { sequence: state?.sequence ?? fallbackSequence };
    }

    case "thread.archive": {
      const state = threadStates.get(command.threadId);
      if (!state) return { sequence: fallbackSequence };
      if (state.queuedDispatches.length) await replaceQueue(state, []);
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
      // Only change memory, abort the run or notify observers after COMMIT.
      state.deleting = true;
      try {
        await deleteLocalThread(command.threadId, attachmentIds);
      } catch (error) {
        // Restore normal metadata and queue handling if a run finished while we waited.
        state.deleting = false;
        persistThreadMetadata(state);
        drainNextQueuedDispatch(state);
        throw error;
      }
      state.queuedDispatches.length = 0;
      state.userStopped = true;
      state.activeRunId = null;
      const wasArchived = state.thread.archivedAt !== null;
      state.thread = { ...state.thread, deletedAt: now, updatedAt: now };
      threadStates.delete(command.threadId);
      state.abortController?.abort();
      state.abortController = null;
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
