import { useSyncExternalStore } from "react";

import { readUiLocale, type UiLocale } from "~/i18n";

import { ergonomicsText, type ErgonomicsCopyKey } from "./i18n/ergonomicsText";

export const WORKSPACE_SPACES_STORAGE_KEY = "stardust.custom.workspaceSpaces.v1";

type WorkspaceSpaceMode = "code" | "chat";

export interface ChatSpaceFolder {
  readonly id: string;
  readonly name: string;
  readonly collapsed: boolean;
}

interface WorkspaceSpacesState {
  readonly enabled: boolean;
  readonly activeSpace: WorkspaceSpaceMode;
  readonly folders: readonly ChatSpaceFolder[];
  readonly threadFolderByKey: Readonly<Record<string, string>>;
}

const MAX_FOLDER_NAME_LENGTH = 40;

const DEFAULT_CHAT_SPACE_FOLDER_SPECS: ReadonlyArray<{
  readonly id: string;
  readonly key: ErgonomicsCopyKey;
}> = Object.freeze([
  Object.freeze({ id: "writing-papers", key: "Default folder writing" }),
  Object.freeze({ id: "study-research", key: "Default folder study" }),
  Object.freeze({ id: "daily-qa", key: "Default folder daily" }),
]);

const DEFAULT_CHAT_SPACE_FOLDERS_BY_LOCALE: Record<UiLocale, readonly ChatSpaceFolder[]> = {
  "zh-CN": Object.freeze(
    DEFAULT_CHAT_SPACE_FOLDER_SPECS.map((spec) =>
      Object.freeze({
        id: spec.id,
        name: ergonomicsText(spec.key, undefined, "zh-CN"),
        collapsed: false,
      }),
    ),
  ),
  en: Object.freeze(
    DEFAULT_CHAT_SPACE_FOLDER_SPECS.map((spec) =>
      Object.freeze({
        id: spec.id,
        name: ergonomicsText(spec.key, undefined, "en"),
        collapsed: false,
      }),
    ),
  ),
};

const DEFAULT_WORKSPACE_SPACES_STATE_BY_LOCALE: Record<UiLocale, WorkspaceSpacesState> = {
  "zh-CN": Object.freeze({
    enabled: false,
    activeSpace: "code",
    folders: DEFAULT_CHAT_SPACE_FOLDERS_BY_LOCALE["zh-CN"],
    threadFolderByKey: Object.freeze({}),
  }),
  en: Object.freeze({
    enabled: false,
    activeSpace: "code",
    folders: DEFAULT_CHAT_SPACE_FOLDERS_BY_LOCALE.en,
    threadFolderByKey: Object.freeze({}),
  }),
};

export function getDefaultChatSpaceFolders(
  locale: UiLocale = readUiLocale(),
): readonly ChatSpaceFolder[] {
  return DEFAULT_CHAT_SPACE_FOLDERS_BY_LOCALE[locale];
}

export function resolveChatSpaceFolderDisplayName(
  folder: Pick<ChatSpaceFolder, "id" | "name">,
  locale: UiLocale = readUiLocale(),
): string {
  const spec = DEFAULT_CHAT_SPACE_FOLDER_SPECS.find((item) => item.id === folder.id);
  if (!spec) return folder.name;
  const zhDefault = ergonomicsText(spec.key, undefined, "zh-CN");
  const enDefault = ergonomicsText(spec.key, undefined, "en");
  if (folder.name === zhDefault || folder.name === enDefault) {
    return ergonomicsText(spec.key, undefined, locale);
  }
  return folder.name;
}

export const DEFAULT_CHAT_SPACE_FOLDERS: readonly ChatSpaceFolder[] =
  DEFAULT_CHAT_SPACE_FOLDERS_BY_LOCALE[readUiLocale()];

export const DEFAULT_WORKSPACE_SPACES_STATE: WorkspaceSpacesState =
  DEFAULT_WORKSPACE_SPACES_STATE_BY_LOCALE[readUiLocale()];

const listeners = new Set<() => void>();
let cachedState: WorkspaceSpacesState | null = null;
let cachedStorageRaw: string | null | undefined;
let storageListenerAttached = false;
let folderSequence = 0;

function readStorageRaw(): string | null {
  if (typeof localStorage === "undefined") {
    return null;
  }
  try {
    return localStorage.getItem(WORKSPACE_SPACES_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeStorageRaw(serialized: string): boolean {
  if (typeof localStorage === "undefined") {
    return false;
  }
  try {
    localStorage.setItem(WORKSPACE_SPACES_STORAGE_KEY, serialized);
    return true;
  } catch {
    return false;
  }
}

function sanitizeFolderName(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw.trim().slice(0, MAX_FOLDER_NAME_LENGTH);
}

function sanitizeFolders(raw: unknown): readonly ChatSpaceFolder[] {
  if (!Array.isArray(raw)) {
    return getDefaultChatSpaceFolders(readUiLocale());
  }
  const seenIds = new Set<string>();
  const folders: ChatSpaceFolder[] = [];
  for (let index = 0; index < raw.length; index += 1) {
    const entry = raw[index];
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const name = sanitizeFolderName(record.name);
    if (name.length === 0) continue;
    const rawId = typeof record.id === "string" ? record.id.trim() : "";
    const id = rawId.length > 0 ? rawId : `folder-${index + 1}`;
    if (seenIds.has(id)) continue;
    seenIds.add(id);
    folders.push(
      Object.freeze({
        id,
        name,
        collapsed: typeof record.collapsed === "boolean" ? record.collapsed : false,
      }),
    );
  }
  return Object.freeze(folders);
}

function sanitizeThreadFolderMap(
  raw: unknown,
  validFolderIds: ReadonlySet<string>,
): Readonly<Record<string, string>> {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return Object.freeze({});
  }
  const clean: Record<string, string> = {};
  for (const [threadKey, folderId] of Object.entries(raw as Record<string, unknown>)) {
    const normalizedKey = threadKey.trim();
    if (normalizedKey.length === 0 || typeof folderId !== "string") continue;
    if (!validFolderIds.has(folderId)) continue;
    clean[normalizedKey] = folderId;
  }
  return Object.freeze(clean);
}

function parseWorkspaceSpacesState(raw: string | null): WorkspaceSpacesState {
  const defaultState = DEFAULT_WORKSPACE_SPACES_STATE_BY_LOCALE[readUiLocale()];
  if (raw === null || raw.trim().length === 0) {
    return defaultState;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return defaultState;
    }
    const record = parsed as Record<string, unknown>;
    const enabled = typeof record.enabled === "boolean" ? record.enabled : defaultState.enabled;
    const activeSpace: WorkspaceSpaceMode =
      record.activeSpace === "chat" || record.activeSpace === "code" ? record.activeSpace : "code";
    const folders = sanitizeFolders(record.folders);
    const validFolderIds = new Set(folders.map((folder) => folder.id));
    const threadFolderByKey = sanitizeThreadFolderMap(record.threadFolderByKey, validFolderIds);
    return Object.freeze({
      enabled,
      activeSpace,
      folders,
      threadFolderByKey,
    });
  } catch {
    return defaultState;
  }
}

function emitChange(): void {
  for (const listener of listeners) {
    listener();
  }
}

function handleStorageEvent(event: StorageEvent): void {
  if (event.key !== null && event.key !== WORKSPACE_SPACES_STORAGE_KEY) {
    return;
  }
  const nextRaw = event.key === null ? readStorageRaw() : event.newValue;
  if (nextRaw === cachedStorageRaw && cachedState !== null) {
    return;
  }
  cachedStorageRaw = nextRaw;
  cachedState = parseWorkspaceSpacesState(nextRaw);
  emitChange();
}

function ensureStorageListener(): void {
  if (storageListenerAttached || typeof window === "undefined") {
    return;
  }
  if (typeof window.addEventListener !== "function") {
    return;
  }
  window.addEventListener("storage", handleStorageEvent);
  storageListenerAttached = true;
}

function commitState(next: WorkspaceSpacesState): WorkspaceSpacesState {
  const validFolderIds = new Set(next.folders.map((folder) => folder.id));
  const normalized: WorkspaceSpacesState = Object.freeze({
    enabled: next.enabled,
    activeSpace: next.activeSpace,
    folders: Object.freeze(next.folders.map((folder) => Object.freeze({ ...folder }))),
    threadFolderByKey: sanitizeThreadFolderMap(next.threadFolderByKey, validFolderIds),
  });
  const serialized = JSON.stringify(normalized);
  if (cachedState !== null && serialized === JSON.stringify(cachedState)) {
    return cachedState;
  }
  cachedState = normalized;
  if (writeStorageRaw(serialized)) {
    cachedStorageRaw = serialized;
  }
  emitChange();
  return normalized;
}

export function getWorkspaceSpacesSnapshot(): WorkspaceSpacesState {
  if (cachedState !== null) {
    return cachedState;
  }
  const raw = readStorageRaw();
  cachedStorageRaw = raw;
  cachedState = parseWorkspaceSpacesState(raw);
  return cachedState;
}

export function reloadWorkspaceSpacesFromStorage(): WorkspaceSpacesState {
  const raw = readStorageRaw();
  cachedStorageRaw = raw;
  cachedState = parseWorkspaceSpacesState(raw);
  emitChange();
  return cachedState;
}

function subscribeWorkspaceSpaces(listener: () => void): () => void {
  ensureStorageListener();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useWorkspaceSpaces(): WorkspaceSpacesState {
  return useSyncExternalStore(
    subscribeWorkspaceSpaces,
    getWorkspaceSpacesSnapshot,
    () => DEFAULT_WORKSPACE_SPACES_STATE,
  );
}

export function isChatSpaceActive(state: WorkspaceSpacesState): boolean {
  return state.enabled && state.activeSpace === "chat";
}

export function setWorkspaceSpacesEnabled(enabled: boolean): WorkspaceSpacesState {
  const current = getWorkspaceSpacesSnapshot();
  if (current.enabled === enabled) {
    return current;
  }
  return commitState({
    ...current,
    enabled,
    activeSpace: enabled ? current.activeSpace : "code",
  });
}

export function setActiveWorkspaceSpace(activeSpace: WorkspaceSpaceMode): WorkspaceSpacesState {
  const current = getWorkspaceSpacesSnapshot();
  if (!current.enabled && activeSpace === "chat") {
    return current;
  }
  if (current.activeSpace === activeSpace) {
    return current;
  }
  return commitState({
    ...current,
    activeSpace,
  });
}

function createFolderId(existingIds: ReadonlySet<string>): string {
  const stamp = Date.now().toString(36);
  let candidate = `folder-${stamp}-${++folderSequence}`;
  while (existingIds.has(candidate)) {
    candidate = `folder-${stamp}-${++folderSequence}`;
  }
  return candidate;
}

export function createChatSpaceFolder(name: string): ChatSpaceFolder | null {
  const sanitizedName = sanitizeFolderName(name);
  if (sanitizedName.length === 0) {
    return null;
  }
  const current = getWorkspaceSpacesSnapshot();
  const existingIds = new Set(current.folders.map((folder) => folder.id));
  const created: ChatSpaceFolder = Object.freeze({
    id: createFolderId(existingIds),
    name: sanitizedName,
    collapsed: false,
  });
  commitState({
    ...current,
    folders: [...current.folders, created],
  });
  return created;
}

export function renameChatSpaceFolder(folderId: string, name: string): ChatSpaceFolder | null {
  const sanitizedName = sanitizeFolderName(name);
  if (sanitizedName.length === 0) {
    return null;
  }
  const current = getWorkspaceSpacesSnapshot();
  const existing = current.folders.find((folder) => folder.id === folderId);
  if (!existing) {
    return null;
  }
  if (existing.name === sanitizedName) {
    return existing;
  }
  const updated: ChatSpaceFolder = Object.freeze({
    ...existing,
    name: sanitizedName,
  });
  commitState({
    ...current,
    folders: current.folders.map((folder) => (folder.id === folderId ? updated : folder)),
  });
  return updated;
}

export function deleteChatSpaceFolder(folderId: string): boolean {
  const current = getWorkspaceSpacesSnapshot();
  const nextFolders = current.folders.filter((folder) => folder.id !== folderId);
  if (nextFolders.length === current.folders.length) {
    return false;
  }
  const nextAssignments: Record<string, string> = {};
  for (const [threadKey, assignedFolderId] of Object.entries(current.threadFolderByKey)) {
    if (assignedFolderId !== folderId) {
      nextAssignments[threadKey] = assignedFolderId;
    }
  }
  commitState({
    ...current,
    folders: nextFolders,
    threadFolderByKey: nextAssignments,
  });
  return true;
}

export function toggleChatSpaceFolderCollapsed(folderId: string): WorkspaceSpacesState {
  const current = getWorkspaceSpacesSnapshot();
  const existing = current.folders.find((folder) => folder.id === folderId);
  if (!existing) {
    return current;
  }
  return commitState({
    ...current,
    folders: current.folders.map((folder) =>
      folder.id === folderId ? { ...folder, collapsed: !folder.collapsed } : folder,
    ),
  });
}

export function assignThreadToChatFolder(
  threadKey: string,
  folderId: string | null,
): WorkspaceSpacesState {
  const normalizedKey = threadKey.trim();
  if (normalizedKey.length === 0) {
    return getWorkspaceSpacesSnapshot();
  }
  const current = getWorkspaceSpacesSnapshot();
  if (folderId !== null && !current.folders.some((folder) => folder.id === folderId)) {
    return current;
  }
  const existing = current.threadFolderByKey[normalizedKey] ?? null;
  if (existing === folderId) {
    return current;
  }
  const nextAssignments: Record<string, string> = { ...current.threadFolderByKey };
  if (folderId === null) {
    delete nextAssignments[normalizedKey];
  } else {
    nextAssignments[normalizedKey] = folderId;
  }
  return commitState({
    ...current,
    threadFolderByKey: nextAssignments,
  });
}

interface ChatSpaceFolderGroup<T> {
  readonly folder: ChatSpaceFolder;
  readonly threads: readonly T[];
}

interface ChatSpaceGroupedThreads<T> {
  readonly folders: readonly ChatSpaceFolderGroup<T>[];
  readonly uncategorized: readonly T[];
}

export function groupThreadsForChatSpace<T>(
  threads: readonly T[],
  getThreadKey: (thread: T) => string,
  state: WorkspaceSpacesState,
): ChatSpaceGroupedThreads<T> {
  const byFolderId = new Map<string, T[]>();
  for (const folder of state.folders) {
    byFolderId.set(folder.id, []);
  }
  const uncategorized: T[] = [];
  for (const thread of threads) {
    const assignedFolderId = state.threadFolderByKey[getThreadKey(thread)];
    const bucket = assignedFolderId ? byFolderId.get(assignedFolderId) : undefined;
    if (bucket) {
      bucket.push(thread);
    } else {
      uncategorized.push(thread);
    }
  }
  return {
    folders: state.folders.map((folder) => ({
      folder,
      threads: byFolderId.get(folder.id) ?? [],
    })),
    uncategorized,
  };
}

export function __resetWorkspaceSpacesForTests(): void {
  cachedState = null;
  cachedStorageRaw = undefined;
  listeners.clear();
  if (storageListenerAttached && typeof window !== "undefined") {
    if (typeof window.removeEventListener === "function") {
      window.removeEventListener("storage", handleStorageEvent);
    }
  }
  storageListenerAttached = false;
}
