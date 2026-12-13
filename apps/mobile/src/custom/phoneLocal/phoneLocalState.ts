import type {
  OrchestrationV2ArchivedShellSnapshot,
  OrchestrationV2ConversationMessage,
  OrchestrationV2DomainEvent,
  OrchestrationV2Run,
  OrchestrationV2ShellHttpSnapshot,
  OrchestrationV2ShellSnapshot,
  OrchestrationV2ShellStreamItem,
  OrchestrationV2ThreadBoundedSnapshot,
  OrchestrationV2ThreadDetailSnapshot,
  OrchestrationV2ThreadHistoryPage,
  OrchestrationV2ThreadProjection,
  OrchestrationV2ThreadShell,
  OrchestrationV2ThreadStreamItem,
  OrchestrationV2ThreadTranscript,
  OrchestrationV2TurnItem,
  ServerConfigStreamEvent,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import { hydratePersistedLocalAttachments } from "./phoneLocalAttachments";
import {
  listLocalMessages,
  listLocalMessagePreviews,
  type LocalThreadRecord,
  readLocalDispatchQueue,
  listLocalProviders,
  listLocalThreads,
  saveLocalThread,
  subscribeLocalProviders,
} from "./phoneLocalDb";
import {
  buildPhoneLocalProject,
  buildPhoneLocalServerConfig,
  buildThreadProjection,
  buildThreadShell,
  buildVisibleTurnItems,
  hydrateThreadFromDb,
  utcToIso,
  type ThreadRuntimeState,
} from "./phoneLocalProjection";

let globalSequence = 1;
let initialized = false;
let initPromise: Promise<void> | null = null;
let idCounter = 0;

export const threadStates = new Map<ThreadId, ThreadRuntimeState>();
const serverConfigListeners = new Set<(event: ServerConfigStreamEvent) => void>();
const shellListeners = new Set<(item: OrchestrationV2ShellStreamItem) => void>();
const threadListeners = new Map<ThreadId, Set<(item: OrchestrationV2ThreadStreamItem) => void>>();

export function isLiveThreadState(threadId: ThreadId, state: ThreadRuntimeState): boolean {
  return threadStates.get(threadId) === state && state.thread.deletedAt === null;
}

export function getGlobalSequence(): number {
  return globalSequence;
}

export function nextSequence(): number {
  globalSequence += 1;
  return globalSequence;
}

export function nextId(prefix: string): string {
  idCounter += 1;
  return `${prefix}_${Date.now().toString(36)}_${idCounter}`;
}

const coldThreads = new Map<ThreadId, LocalThreadRecord>();
const threadLoads = new Map<ThreadId, Promise<void>>();

export async function ensurePhoneLocalInitialized(): Promise<void> {
  if (initialized) return;
  if (initPromise !== null) return initPromise;
  initPromise = (async () => {
    await listLocalProviders();
    const threads = await listLocalThreads();
    const previews = await listLocalMessagePreviews();
    for (const record of threads) {
      const state = hydrateThreadFromDb(record, previews.get(record.id) ?? [], globalSequence);
      threadStates.set(state.thread.id, state);
      coldThreads.set(state.thread.id, record);
    }
    initialized = true;
  })().finally(() => {
    initPromise = null;
  });
  return initPromise;
}

// Shell startup never expands every transcript or decodes all historical images.
// Coalesce simultaneous RPC subscriptions and commands on the same thread.
export async function ensurePhoneLocalThreadLoaded(threadId: ThreadId): Promise<void> {
  await ensurePhoneLocalInitialized();
  const record = coldThreads.get(threadId);
  if (!record) return;
  const pending = threadLoads.get(threadId);
  if (pending) return pending;
  const load = (async () => {
    const messages = await listLocalMessages(record.id);
    const queued = await readLocalDispatchQueue(record.id);
    const attachmentIds = new Set<string>();
    for (const item of [...messages, ...queued]) {
      for (const att of item.attachments ?? []) {
        if (att.id) attachmentIds.add(att.id);
      }
    }
    await hydratePersistedLocalAttachments(attachmentIds);
    if (coldThreads.get(threadId) !== record) return;
    const state = hydrateThreadFromDb(record, messages, globalSequence);
    state.queuedDispatches = queued;
    // Restored work is visible but never silently sent after restart.
    state.queueHeld = queued.length > 0;
    threadStates.set(threadId, state);
    coldThreads.delete(threadId);
  })();
  threadLoads.set(threadId, load);
  try {
    await load;
  } finally {
    if (threadLoads.get(threadId) === load) threadLoads.delete(threadId);
  }
}

export function emitServerConfigEvent(event: ServerConfigStreamEvent): void {
  for (const listener of serverConfigListeners) {
    listener(event);
  }
}

export function emitShellItem(item: OrchestrationV2ShellStreamItem): void {
  for (const listener of shellListeners) {
    listener(item);
  }
}

export function emitLocalQueueSnapshot(state: ThreadRuntimeState): number {
  state.sequence = nextSequence();
  const listeners = threadListeners.get(state.thread.id);
  if (listeners?.size) {
    const item: OrchestrationV2ThreadStreamItem = {
      kind: "snapshot",
      snapshotSequence: state.sequence,
      projection: buildThreadProjection(state),
      historyCursor: null,
      hasMoreHistory: false,
      latestLocalTurnOrdinal: state.nextItemOrdinal > 0 ? state.nextItemOrdinal - 1 : null,
    };
    for (const listener of listeners) listener(item);
  }
  return state.sequence;
}

export function emitThreadEvent(
  state: ThreadRuntimeState,
  event: OrchestrationV2DomainEvent,
): number {
  const sequence = nextSequence();
  state.sequence = sequence;
  const listeners = threadListeners.get(state.thread.id);
  if (listeners) {
    const streamItem: OrchestrationV2ThreadStreamItem = {
      kind: "event",
      sequence,
      event,
    };
    for (const listener of listeners) {
      listener(streamItem);
    }
  }
  return sequence;
}

export function emitThreadShellUpdated(state: ThreadRuntimeState): number {
  const sequence = nextSequence();
  state.sequence = sequence;
  emitShellItem({
    kind: "thread.updated",
    sequence,
    location: state.thread.archivedAt ? "archive" : "active",
    thread: buildThreadShell(state),
  });
  return sequence;
}

export function persistThreadMetadata(state: ThreadRuntimeState): void {
  if (state.deleting || !isLiveThreadState(state.thread.id, state)) return;
  void saveLocalThread({
    id: state.thread.id,
    title: state.thread.title,
    modelSelection: state.thread.modelSelection,
    runtimeMode: state.thread.runtimeMode,
    interactionMode: state.thread.interactionMode,
    createdAt: utcToIso(state.thread.createdAt),
    updatedAt: utcToIso(state.thread.updatedAt),
    archivedAt: state.thread.archivedAt ? utcToIso(state.thread.archivedAt) : null,
    pinned: Boolean(state.thread.pinnedAt),
  });
}

export function upsertMessage(
  state: ThreadRuntimeState,
  message: OrchestrationV2ConversationMessage,
): void {
  const index = state.messages.findIndex((candidate) => candidate.id === message.id);
  if (index >= 0) {
    state.messages[index] = message;
  } else {
    state.messages.push(message);
  }
}

export function upsertTurnItem(state: ThreadRuntimeState, item: OrchestrationV2TurnItem): void {
  const index = state.turnItems.findIndex((candidate) => candidate.id === item.id);
  if (index >= 0) {
    state.turnItems[index] = item;
  } else {
    state.turnItems.push(item);
  }
}

export function upsertRun(state: ThreadRuntimeState, run: OrchestrationV2Run): void {
  const index = state.runs.findIndex((candidate) => candidate.id === run.id);
  if (index >= 0) {
    state.runs[index] = run;
  } else {
    state.runs.push(run);
  }
}

// Broadcast full config snapshot (settings + providers) & project defaults whenever local providers change.
subscribeLocalProviders(() => {
  emitServerConfigEvent({
    version: 1,
    type: "snapshot",
    config: buildPhoneLocalServerConfig(),
  });
  const sequence = nextSequence();
  emitShellItem({
    kind: "project.updated",
    sequence,
    project: buildPhoneLocalProject(),
  });
});

export function subscribePhoneLocalServerConfig(
  listener: (event: ServerConfigStreamEvent) => void,
): () => void {
  serverConfigListeners.add(listener);
  return () => {
    serverConfigListeners.delete(listener);
  };
}

export function subscribePhoneLocalShell(
  listener: (item: OrchestrationV2ShellStreamItem) => void,
): () => void {
  shellListeners.add(listener);
  return () => {
    shellListeners.delete(listener);
  };
}

export function subscribePhoneLocalThread(
  threadId: ThreadId,
  listener: (item: OrchestrationV2ThreadStreamItem) => void,
): () => void {
  const set = threadListeners.get(threadId) ?? new Set();
  set.add(listener);
  threadListeners.set(threadId, set);
  return () => {
    set.delete(listener);
    if (set.size === 0) {
      threadListeners.delete(threadId);
    }
  };
}

export async function getPhoneLocalShellSnapshot(): Promise<OrchestrationV2ShellHttpSnapshot> {
  await ensurePhoneLocalInitialized();
  const activeThreads: OrchestrationV2ThreadShell[] = [];
  const archivedThreads: OrchestrationV2ThreadShell[] = [];
  for (const state of threadStates.values()) {
    if (state.thread.deletedAt !== null) continue;
    const shell = buildThreadShell(state);
    if (state.thread.archivedAt !== null) {
      archivedThreads.push(shell);
    } else {
      activeThreads.push(shell);
    }
  }
  activeThreads.sort(
    (a, b) => DateTime.toEpochMillis(b.updatedAt) - DateTime.toEpochMillis(a.updatedAt),
  );
  archivedThreads.sort(
    (a, b) => DateTime.toEpochMillis(b.updatedAt) - DateTime.toEpochMillis(a.updatedAt),
  );
  const snapshot: OrchestrationV2ShellSnapshot = {
    schemaVersion: 1,
    snapshotSequence: globalSequence,
    projects: [buildPhoneLocalProject()],
    threads: activeThreads,
    archivedThreads,
  };
  return snapshot;
}

export async function getPhoneLocalArchivedShellSnapshot(): Promise<OrchestrationV2ArchivedShellSnapshot> {
  const shell = await getPhoneLocalShellSnapshot();
  return {
    schemaVersion: shell.schemaVersion,
    snapshotSequence: shell.snapshotSequence,
    projects: shell.projects,
    threads: shell.archivedThreads,
  };
}

export async function getPhoneLocalThreadProjection(
  threadId: ThreadId,
): Promise<OrchestrationV2ThreadProjection | null> {
  await ensurePhoneLocalThreadLoaded(threadId);
  const state = threadStates.get(threadId);
  if (!state || state.thread.deletedAt !== null) return null;
  return buildThreadProjection(state);
}

export async function getPhoneLocalThreadDetailSnapshot(
  threadId: ThreadId,
): Promise<OrchestrationV2ThreadDetailSnapshot | null> {
  await ensurePhoneLocalThreadLoaded(threadId);
  const state = threadStates.get(threadId);
  if (!state || state.thread.deletedAt !== null) return null;
  return {
    snapshotSequence: state.sequence,
    projection: buildThreadProjection(state),
    historyCursor: null,
    hasMoreHistory: false,
    latestLocalTurnOrdinal: state.nextItemOrdinal > 0 ? state.nextItemOrdinal - 1 : null,
  };
}

export async function getPhoneLocalThreadBoundedSnapshot(
  threadId: ThreadId,
): Promise<OrchestrationV2ThreadBoundedSnapshot | null> {
  await ensurePhoneLocalThreadLoaded(threadId);
  const state = threadStates.get(threadId);
  if (!state || state.thread.deletedAt !== null) return null;
  return {
    snapshotSequence: state.sequence,
    projection: buildThreadProjection(state),
    historyCursor: null,
    hasMoreHistory: false,
    latestLocalTurnOrdinal: state.nextItemOrdinal > 0 ? state.nextItemOrdinal - 1 : null,
  };
}

export async function getPhoneLocalThreadHistoryPage(
  threadId: ThreadId,
): Promise<OrchestrationV2ThreadHistoryPage | null> {
  await ensurePhoneLocalThreadLoaded(threadId);
  const state = threadStates.get(threadId);
  if (!state || state.thread.deletedAt !== null) return null;
  return {
    snapshotSequence: state.sequence,
    items: [],
    nextCursor: null,
    hasMoreHistory: false,
  };
}

export async function getPhoneLocalThreadTranscript(
  threadId: ThreadId,
): Promise<OrchestrationV2ThreadTranscript | null> {
  await ensurePhoneLocalThreadLoaded(threadId);
  const state = threadStates.get(threadId);
  if (!state || state.thread.deletedAt !== null) return null;
  return {
    threadId,
    title: state.thread.title,
    updatedAt: state.thread.updatedAt,
    items: buildVisibleTurnItems(threadId, state.turnItems),
  };
}

export async function getPhoneLocalThreadTitles(
  threadIds: ReadonlyArray<ThreadId>,
): Promise<Record<ThreadId, string>> {
  await ensurePhoneLocalInitialized();
  const out: Record<string, string> = {};
  for (const id of threadIds) {
    const state = threadStates.get(id);
    if (state && state.thread.deletedAt === null) {
      out[id] = state.thread.title;
    }
  }
  return out as Record<ThreadId, string>;
}

export async function getPhoneLocalTurnItem(
  threadId: ThreadId,
  itemId: TurnItemId,
): Promise<OrchestrationV2TurnItem | null> {
  await ensurePhoneLocalThreadLoaded(threadId);
  const state = threadStates.get(threadId);
  return state?.turnItems.find((item) => item.id === itemId) ?? null;
}

export function __resetPhoneLocalStateForTests(): void {
  for (const state of threadStates.values()) {
    state.abortController?.abort();
  }
  threadStates.clear();
  coldThreads.clear();
  threadLoads.clear();
  threadListeners.clear();
  shellListeners.clear();
  serverConfigListeners.clear();
  globalSequence = 1;
  initialized = false;
  initPromise = null;
  idCounter = 0;
}
