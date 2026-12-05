import type { ProviderOptionSelection } from "@t3tools/contracts";
import { useSyncExternalStore } from "react";

import { readUiLocale, type UiLocale } from "~/i18n";

import {
  getDefaultOrchestratorTemplates,
  GROUP_ROOM_ALL_MENTION_TOKENS,
  orchestratorRoomsText,
  type OrchestratorQuickTemplate,
} from "./i18n/orchestratorRoomsText";

export type { OrchestratorQuickTemplate };

export const MASTER_ORCHESTRATOR_STORAGE_KEY = "stardust.custom.masterOrchestrator.v1";
export const GROUP_ROOMS_STORAGE_KEY = "stardust.custom.groupRooms.v1";

export const GROUP_ROOM_MIN_ROUNDS = 1;
export const GROUP_ROOM_DEFAULT_ROUNDS = 2;
export const GROUP_ROOM_MAX_ROUNDS = 6;
export const GROUP_ROOM_MAX_PARTICIPANTS = 5;

const MAX_ROOM_MESSAGES = 200;
const MAX_TRANSCRIPT_ITEMS = 8;
const MAX_TRANSCRIPT_ENTRY_CHARS = 800;

export interface ScopedThreadBinding {
  readonly environmentId: string;
  readonly threadId: string;
  readonly projectKey?: string | undefined;
  readonly title?: string | undefined;
}

export interface MasterOrchestratorState {
  readonly pinnedThreadRef: ScopedThreadBinding | null;
  readonly templates: readonly OrchestratorQuickTemplate[];
}

export type GroupRoomMode = "parallel" | "turn-based";

export type GroupRoomExecutionMode = "readonly" | "collaborative";

export type GroupRoomMessageStatus = "pending" | "streaming" | "done" | "error" | "aborted";

export type GroupRoomMessageKind = "reply" | "summary" | "notice";

export interface GroupRoomThreadBinding {
  readonly environmentId: string;
  readonly threadId: string;
}

export interface GroupRoomMessageAttachment {
  readonly id: string;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly previewDataUrl?: string | undefined;
}

export interface GroupRoomParticipant {
  readonly id: string;
  readonly name: string;
  readonly handle: string;
  readonly providerInstanceId: string;
  readonly model: string;
  readonly modelOptions?: readonly ProviderOptionSelection[] | undefined;
  readonly rolePrompt: string;
  readonly threadRef?: GroupRoomThreadBinding | undefined;
  readonly assistantRef?: GroupRoomThreadBinding | undefined;
  readonly lastSeenMessageId?: string | undefined;
  readonly muted?: boolean | undefined;
}

export interface GroupRoomMessage {
  readonly id: string;
  readonly role: "user" | "assistant" | "system";
  readonly kind?: GroupRoomMessageKind | undefined;
  readonly participantId?: string | undefined;
  readonly authorName: string;
  readonly handle?: string | undefined;
  readonly model?: string | undefined;
  readonly text: string;
  readonly round: number;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly status: GroupRoomMessageStatus;
  readonly error?: string | undefined;
  readonly threadRef?: GroupRoomThreadBinding | undefined;
  readonly sourceRunId?: string | undefined;
  readonly discussionCompleted?: true | undefined;
  readonly isPass?: true | undefined;
  readonly attachments?: readonly GroupRoomMessageAttachment[] | undefined;
}

export interface GroupChatRoom {
  readonly id: string;
  readonly name: string;
  readonly projectKey: string;
  readonly mode: GroupRoomMode;
  readonly executionMode: GroupRoomExecutionMode;
  readonly scoutFirst?: boolean | undefined;
  readonly maxRounds: number;
  readonly participants: readonly GroupRoomParticipant[];
  readonly messages: readonly GroupRoomMessage[];
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface GroupRoomsState {
  readonly rooms: readonly GroupChatRoom[];
  readonly activeRoomId: string | null;
}

export interface GroupRoomRoundGuardInput {
  readonly currentRound: number;
  readonly maxRounds: number;
  readonly aborted: boolean;
}

export interface BuildRoomTurnPromptInput {
  readonly room: Pick<GroupChatRoom, "name" | "mode" | "maxRounds" | "participants"> & {
    readonly executionMode?: GroupRoomExecutionMode | undefined;
  };
  readonly participant: Pick<
    GroupRoomParticipant,
    "id" | "name" | "handle" | "model" | "rolePrompt"
  > & {
    readonly lastSeenMessageId?: string | undefined;
  };
  readonly userMessage: string;
  readonly recentTranscript: readonly (Pick<
    GroupRoomMessage,
    "role" | "participantId" | "authorName" | "handle" | "model" | "text" | "round" | "status"
  > & {
    readonly id?: string | undefined;
    readonly kind?: GroupRoomMessageKind | undefined;
    readonly isPass?: true | undefined;
  })[];
  readonly round: number;
  readonly reuseThread?: boolean | undefined;
  readonly isContinueRound?: boolean | undefined;
  readonly isScoutTurn?: boolean | undefined;
  readonly lastSeenMessageId?: string | undefined;
  readonly locale?: UiLocale | undefined;
}

export interface BuildRoomSummaryPromptInput {
  readonly room: Pick<GroupChatRoom, "name" | "mode" | "maxRounds" | "participants"> & {
    readonly executionMode?: GroupRoomExecutionMode | undefined;
  };
  readonly host: Pick<GroupRoomParticipant, "id" | "name" | "handle" | "model" | "rolePrompt"> & {
    readonly lastSeenMessageId?: string | undefined;
  };
  readonly userMessage: string;
  readonly discussionMessages: readonly (Pick<
    GroupRoomMessage,
    "role" | "participantId" | "authorName" | "handle" | "model" | "text" | "round" | "status"
  > & {
    readonly id?: string | undefined;
    readonly kind?: GroupRoomMessageKind | undefined;
    readonly isPass?: true | undefined;
  })[];
  readonly totalRounds: number;
  readonly reuseThread?: boolean | undefined;
  readonly lastSeenMessageId?: string | undefined;
  readonly locale?: UiLocale | undefined;
}

export interface ActiveMentionQuery {
  readonly start: number;
  readonly end: number;
  readonly query: string;
}

export interface OrchestratorSituationItem {
  readonly kind: "running" | "attention" | "error";
  readonly projectTitle: string;
  readonly threadTitle: string;
}

export interface OrchestratorSituationSummary {
  readonly runningCount: number;
  readonly attentionCount: number;
  readonly errorCount: number;
  readonly items: readonly OrchestratorSituationItem[];
}

const DEFAULT_MASTER_ORCHESTRATOR_BY_LOCALE: Record<UiLocale, MasterOrchestratorState> = {
  "zh-CN": Object.freeze({
    pinnedThreadRef: null,
    templates: getDefaultOrchestratorTemplates("zh-CN"),
  }),
  en: Object.freeze({
    pinnedThreadRef: null,
    templates: getDefaultOrchestratorTemplates("en"),
  }),
};

function getDefaultMasterOrchestratorState(
  locale: UiLocale = readUiLocale(),
): MasterOrchestratorState {
  return DEFAULT_MASTER_ORCHESTRATOR_BY_LOCALE[locale];
}

const DEFAULT_GROUP_ROOMS_STATE: GroupRoomsState = Object.freeze({
  rooms: Object.freeze([]),
  activeRoomId: null,
});

const VALID_MODES = new Set<GroupRoomMode>(["parallel", "turn-based"]);
const VALID_EXECUTION_MODES = new Set<GroupRoomExecutionMode>(["readonly", "collaborative"]);
const VALID_MESSAGE_ROLES = new Set<GroupRoomMessage["role"]>(["user", "assistant", "system"]);
const VALID_MESSAGE_KINDS = new Set<GroupRoomMessageKind>(["reply", "summary", "notice"]);
const VALID_MESSAGE_STATUSES = new Set<GroupRoomMessageStatus>([
  "pending",
  "streaming",
  "done",
  "error",
  "aborted",
]);
const MAX_PERSISTED_ATTACHMENT_PREVIEW_CHARS = 48_000;
const MAX_ASSISTANT_ROLE_PROMPT_CHARS = 1600;

const ALL_MENTION_TOKENS = new Set(GROUP_ROOM_ALL_MENTION_TOKENS);

const orchestratorListeners = new Set<() => void>();
const roomsListeners = new Set<() => void>();
const storageErrorListeners = new Set<() => void>();
const uiListeners = new Set<() => void>();

let cachedOrchestrator: MasterOrchestratorState | null = null;
let cachedOrchestratorRaw: string | null | undefined;

let cachedRooms: GroupRoomsState | null = null;
let cachedRoomsRaw: string | null | undefined;

let roomsStorageError: string | null = null;
let participantsPanelOpen = false;

let windowListenerAttached = false;
let idSequence = 0;

function nextLocalId(prefix: string): string {
  idSequence += 1;
  return `${prefix}-${Date.now().toString(36)}-${idSequence.toString(36)}`;
}

function readStorageRaw(key: string): string | null {
  if (typeof localStorage === "undefined") return null;
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

type StorageWriteResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly unavailable: boolean;
      readonly quotaExceeded: boolean;
      readonly error: string;
    };

function isQuotaExceededError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const record = error as { name?: unknown; code?: unknown };
  return (
    record.name === "QuotaExceededError" ||
    record.name === "NS_ERROR_DOM_QUOTA_REACHED" ||
    record.code === 22 ||
    record.code === 1014
  );
}

function writeStorageRaw(key: string, serialized: string): StorageWriteResult {
  if (typeof localStorage === "undefined") {
    return { ok: false, unavailable: true, quotaExceeded: false, error: "" };
  }
  try {
    localStorage.setItem(key, serialized);
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      unavailable: false,
      quotaExceeded: isQuotaExceededError(error),
      error: error instanceof Error ? error.message || error.name : String(error),
    };
  }
}

function emitOrchestratorChange(): void {
  for (const listener of orchestratorListeners) {
    listener();
  }
}

function emitRoomsChange(): void {
  for (const listener of roomsListeners) {
    listener();
  }
}

function setRoomsStorageError(next: string | null): void {
  if (roomsStorageError === next) return;
  roomsStorageError = next;
  for (const listener of storageErrorListeners) {
    listener();
  }
}

function emitUiChange(): void {
  for (const listener of uiListeners) {
    listener();
  }
}

export function clampGroupRoomMaxRounds(raw: unknown): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) {
    return GROUP_ROOM_DEFAULT_ROUNDS;
  }
  const rounded = Math.floor(raw);
  if (rounded < GROUP_ROOM_MIN_ROUNDS) return GROUP_ROOM_MIN_ROUNDS;
  if (rounded > GROUP_ROOM_MAX_ROUNDS) return GROUP_ROOM_MAX_ROUNDS;
  return rounded;
}

export function normalizeParticipantHandle(raw: string, fallbackName = ""): string {
  const cleaned = raw
    .trim()
    .replace(/^@+/, "")
    .replace(/\s+/g, "-")
    .replace(/[,，。:：;；!?！？()（）[\]【】@]/g, "")
    .toLowerCase();
  if (cleaned.length > 0) {
    return cleaned.slice(0, 32);
  }
  const fallback = fallbackName
    .trim()
    .replace(/^@+/, "")
    .replace(/\s+/g, "-")
    .replace(/[,，。:：;；!?！？()（）[\]【】@]/g, "")
    .toLowerCase();
  return fallback.length > 0 ? fallback.slice(0, 32) : "member";
}

export function parseRoomProjectKey(
  projectKey: string,
): { readonly environmentId: string; readonly projectId: string } | null {
  const trimmed = projectKey.trim();
  const separator = trimmed.indexOf(":");
  if (separator <= 0 || separator >= trimmed.length - 1) {
    return null;
  }
  const environmentId = trimmed.slice(0, separator).trim();
  const projectId = trimmed.slice(separator + 1).trim();
  if (environmentId.length === 0 || projectId.length === 0) {
    return null;
  }
  return { environmentId, projectId };
}

function sanitizeThreadBinding(raw: unknown): ScopedThreadBinding | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return null;
  }
  const record = raw as Record<string, unknown>;
  const environmentId = typeof record.environmentId === "string" ? record.environmentId.trim() : "";
  const threadId = typeof record.threadId === "string" ? record.threadId.trim() : "";
  if (environmentId.length === 0 || threadId.length === 0) {
    return null;
  }
  const projectKey =
    typeof record.projectKey === "string" && record.projectKey.trim().length > 0
      ? record.projectKey.trim()
      : undefined;
  const title =
    typeof record.title === "string" && record.title.trim().length > 0
      ? record.title.trim()
      : undefined;
  return Object.freeze({
    environmentId,
    threadId,
    ...(projectKey !== undefined ? { projectKey } : {}),
    ...(title !== undefined ? { title } : {}),
  });
}

function sanitizeRoomThreadRef(raw: unknown): GroupRoomThreadBinding | undefined {
  const binding = sanitizeThreadBinding(raw);
  if (binding === null) return undefined;
  return Object.freeze({
    environmentId: binding.environmentId,
    threadId: binding.threadId,
  });
}

function sanitizeTemplate(raw: unknown, index: number): OrchestratorQuickTemplate | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return null;
  }
  const record = raw as Record<string, unknown>;
  const title = typeof record.title === "string" ? record.title.trim() : "";
  const content = typeof record.content === "string" ? record.content.trim() : "";
  if (title.length === 0 || content.length === 0) {
    return null;
  }
  const rawId = typeof record.id === "string" ? record.id.trim() : "";
  const id = rawId.length > 0 ? rawId : `orch-tpl-${index + 1}`;
  const tag = typeof record.tag === "string" ? record.tag.trim() : "";
  const includeSituationContext =
    typeof record.includeSituationContext === "boolean" ? record.includeSituationContext : true;
  return Object.freeze({
    id,
    title,
    tag,
    content,
    includeSituationContext,
  });
}

function normalizeTemplates(raw: unknown): readonly OrchestratorQuickTemplate[] {
  if (!Array.isArray(raw)) {
    return getDefaultOrchestratorTemplates(readUiLocale());
  }
  const seen = new Set<string>();
  const normalized: OrchestratorQuickTemplate[] = [];
  for (let index = 0; index < raw.length; index += 1) {
    const template = sanitizeTemplate(raw[index], index);
    if (!template || seen.has(template.id)) continue;
    seen.add(template.id);
    normalized.push(template);
  }
  return Object.freeze(normalized);
}

function parseMasterOrchestratorState(raw: string | null): MasterOrchestratorState {
  if (raw === null || raw.trim().length === 0) {
    return getDefaultMasterOrchestratorState(readUiLocale());
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return getDefaultMasterOrchestratorState(readUiLocale());
    }
    const record = parsed as Record<string, unknown>;
    return Object.freeze({
      pinnedThreadRef: sanitizeThreadBinding(record.pinnedThreadRef),
      templates: normalizeTemplates(record.templates),
    });
  } catch {
    return getDefaultMasterOrchestratorState(readUiLocale());
  }
}

function sanitizeModelOptions(raw: unknown): readonly ProviderOptionSelection[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const seen = new Set<string>();
  const normalized: ProviderOptionSelection[] = [];
  for (const item of raw) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) continue;
    const record = item as Record<string, unknown>;
    const id = typeof record.id === "string" ? record.id.trim() : "";
    if (id.length === 0 || seen.has(id)) continue;
    if (typeof record.value === "string") {
      const trimmed = record.value.trim();
      if (trimmed.length === 0) continue;
      seen.add(id);
      normalized.push(Object.freeze({ id, value: trimmed }));
    } else if (typeof record.value === "boolean") {
      seen.add(id);
      normalized.push(Object.freeze({ id, value: record.value }));
    }
  }
  return normalized.length > 0 ? Object.freeze(normalized) : undefined;
}

function sanitizeMessageAttachments(
  raw: unknown,
): readonly GroupRoomMessageAttachment[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const seen = new Set<string>();
  const normalized: GroupRoomMessageAttachment[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const item = raw[i];
    if (typeof item !== "object" || item === null || Array.isArray(item)) continue;
    const record = item as Record<string, unknown>;
    const name = typeof record.name === "string" ? record.name.trim() : "";
    const mimeType = typeof record.mimeType === "string" ? record.mimeType.trim() : "";
    if (name.length === 0 || mimeType.length === 0) continue;
    const rawId = typeof record.id === "string" ? record.id.trim() : "";
    const id = rawId.length > 0 ? rawId : `att-${i + 1}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const sizeBytes =
      typeof record.sizeBytes === "number" &&
      Number.isFinite(record.sizeBytes) &&
      record.sizeBytes >= 0
        ? Math.floor(record.sizeBytes)
        : 0;
    const previewDataUrl =
      typeof record.previewDataUrl === "string" &&
      record.previewDataUrl.startsWith("data:image/") &&
      record.previewDataUrl.length <= MAX_PERSISTED_ATTACHMENT_PREVIEW_CHARS
        ? record.previewDataUrl
        : undefined;
    normalized.push(
      Object.freeze({
        id,
        name,
        mimeType,
        sizeBytes,
        ...(previewDataUrl !== undefined ? { previewDataUrl } : {}),
      }),
    );
  }
  return normalized.length > 0 ? Object.freeze(normalized) : undefined;
}

function sanitizeParticipant(raw: unknown, index: number): GroupRoomParticipant | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return null;
  }
  const record = raw as Record<string, unknown>;
  const name = typeof record.name === "string" ? record.name.trim() : "";
  const providerInstanceId =
    typeof record.providerInstanceId === "string" ? record.providerInstanceId.trim() : "";
  const model = typeof record.model === "string" ? record.model.trim() : "";
  if (name.length === 0 || providerInstanceId.length === 0 || model.length === 0) {
    return null;
  }
  const rawId = typeof record.id === "string" ? record.id.trim() : "";
  const id = rawId.length > 0 ? rawId : `member-${index + 1}`;
  const rawHandle = typeof record.handle === "string" ? record.handle : "";
  const handle = normalizeParticipantHandle(rawHandle, name);
  const rolePrompt = typeof record.rolePrompt === "string" ? record.rolePrompt.trim() : "";
  const modelOptions = sanitizeModelOptions(record.modelOptions);
  const assistantRef = sanitizeRoomThreadRef(record.assistantRef);
  const threadRef = sanitizeRoomThreadRef(record.threadRef);
  const lastSeenMessageId =
    typeof record.lastSeenMessageId === "string" && record.lastSeenMessageId.trim().length > 0
      ? record.lastSeenMessageId.trim()
      : undefined;
  const muted = record.muted === true ? true : undefined;

  return Object.freeze({
    id,
    name,
    handle,
    providerInstanceId,
    model,
    ...(modelOptions !== undefined ? { modelOptions } : {}),
    rolePrompt,
    ...(assistantRef !== undefined ? { assistantRef } : {}),
    ...(threadRef !== undefined ? { threadRef } : {}),
    ...(lastSeenMessageId !== undefined ? { lastSeenMessageId } : {}),
    ...(muted !== undefined ? { muted } : {}),
  });
}

function sanitizeMessage(raw: unknown, index: number): GroupRoomMessage | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return null;
  }
  const record = raw as Record<string, unknown>;
  const role =
    typeof record.role === "string" &&
    VALID_MESSAGE_ROLES.has(record.role as GroupRoomMessage["role"])
      ? (record.role as GroupRoomMessage["role"])
      : null;
  if (role === null) return null;

  const rawId = typeof record.id === "string" ? record.id.trim() : "";
  const id = rawId.length > 0 ? rawId : `room-msg-${index + 1}`;
  const kind =
    typeof record.kind === "string" && VALID_MESSAGE_KINDS.has(record.kind as GroupRoomMessageKind)
      ? (record.kind as GroupRoomMessageKind)
      : undefined;
  const authorName = typeof record.authorName === "string" ? record.authorName.trim() : "";
  const text = typeof record.text === "string" ? record.text : "";
  const round =
    typeof record.round === "number" && Number.isFinite(record.round) && record.round >= 0
      ? Math.floor(record.round)
      : 0;
  const createdAt =
    typeof record.createdAt === "string" && record.createdAt.trim().length > 0
      ? record.createdAt
      : new Date(0).toISOString();
  const updatedAt =
    typeof record.updatedAt === "string" && record.updatedAt.trim().length > 0
      ? record.updatedAt
      : createdAt;
  const status =
    typeof record.status === "string" &&
    VALID_MESSAGE_STATUSES.has(record.status as GroupRoomMessageStatus)
      ? (record.status as GroupRoomMessageStatus)
      : "done";

  const participantId =
    typeof record.participantId === "string" && record.participantId.trim().length > 0
      ? record.participantId.trim()
      : undefined;
  const handle =
    typeof record.handle === "string" && record.handle.trim().length > 0
      ? record.handle.trim()
      : undefined;
  const model =
    typeof record.model === "string" && record.model.trim().length > 0
      ? record.model.trim()
      : undefined;
  const error =
    typeof record.error === "string" && record.error.trim().length > 0
      ? record.error.trim()
      : undefined;
  const sourceRunId =
    typeof record.sourceRunId === "string" && record.sourceRunId.trim().length > 0
      ? record.sourceRunId.trim()
      : undefined;
  const threadRef = sanitizeRoomThreadRef(record.threadRef);
  const attachments = sanitizeMessageAttachments(record.attachments);

  return Object.freeze({
    id,
    role,
    ...(kind !== undefined ? { kind } : {}),
    ...(participantId !== undefined ? { participantId } : {}),
    authorName,
    ...(handle !== undefined ? { handle } : {}),
    ...(model !== undefined ? { model } : {}),
    text,
    round,
    createdAt,
    updatedAt,
    status,
    ...(error !== undefined ? { error } : {}),
    ...(threadRef !== undefined ? { threadRef } : {}),
    ...(sourceRunId !== undefined ? { sourceRunId } : {}),
    ...(role === "system" && record.discussionCompleted === true
      ? { discussionCompleted: true }
      : {}),
    ...(role === "assistant" && record.isPass === true ? { isPass: true } : {}),
    ...(attachments !== undefined ? { attachments } : {}),
  });
}

function sanitizeRoom(raw: unknown, index: number): GroupChatRoom | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return null;
  }
  const record = raw as Record<string, unknown>;
  const rawName =
    typeof record.name === "string" && record.name.trim().length > 0
      ? record.name.trim()
      : typeof record.title === "string"
        ? record.title.trim()
        : "";
  const name = rawName;
  if (name.length === 0) return null;

  const rawId = typeof record.id === "string" ? record.id.trim() : "";
  const id = rawId.length > 0 ? rawId : `room-${index + 1}`;
  const projectKey = typeof record.projectKey === "string" ? record.projectKey.trim() : "";
  const mode: GroupRoomMode =
    typeof record.mode === "string" && VALID_MODES.has(record.mode as GroupRoomMode)
      ? (record.mode as GroupRoomMode)
      : "parallel";
  const executionMode: GroupRoomExecutionMode =
    typeof record.executionMode === "string" &&
    VALID_EXECUTION_MODES.has(record.executionMode as GroupRoomExecutionMode)
      ? (record.executionMode as GroupRoomExecutionMode)
      : "readonly";
  const scoutFirst = record.scoutFirst === true ? true : undefined;
  const maxRounds = clampGroupRoomMaxRounds(record.maxRounds);

  const parsedProject = parseRoomProjectKey(projectKey);
  const rawParticipants = Array.isArray(record.participants) ? record.participants : [];
  const seenParticipantIds = new Set<string>();
  const participants: GroupRoomParticipant[] = [];
  for (let i = 0; i < rawParticipants.length; i += 1) {
    if (participants.length >= GROUP_ROOM_MAX_PARTICIPANTS) break;
    const member = sanitizeParticipant(rawParticipants[i], i);
    if (!member || seenParticipantIds.has(member.id)) continue;
    seenParticipantIds.add(member.id);
    if (
      parsedProject !== null &&
      member.threadRef !== undefined &&
      member.threadRef.environmentId !== parsedProject.environmentId
    ) {
      const { threadRef: _stale, lastSeenMessageId: _staleCursor, ...rest } = member;
      participants.push(Object.freeze(rest));
      continue;
    }
    participants.push(member);
  }

  const rawMessages = Array.isArray(record.messages) ? record.messages : [];
  const seenMessageIds = new Set<string>();
  const messages: GroupRoomMessage[] = [];
  for (let i = 0; i < rawMessages.length; i += 1) {
    const message = sanitizeMessage(rawMessages[i], i);
    if (!message || seenMessageIds.has(message.id)) continue;
    seenMessageIds.add(message.id);
    messages.push(message);
  }
  const trimmedMessages =
    messages.length > MAX_ROOM_MESSAGES ? messages.slice(-MAX_ROOM_MESSAGES) : messages;

  const createdAt =
    typeof record.createdAt === "string" && record.createdAt.trim().length > 0
      ? record.createdAt
      : new Date(0).toISOString();
  const updatedAt =
    typeof record.updatedAt === "string" && record.updatedAt.trim().length > 0
      ? record.updatedAt
      : createdAt;

  return Object.freeze({
    id,
    name,
    projectKey,
    mode,
    executionMode,
    ...(scoutFirst !== undefined ? { scoutFirst } : {}),
    maxRounds,
    participants: Object.freeze(participants),
    messages: Object.freeze(trimmedMessages),
    createdAt,
    updatedAt,
  });
}

function parseGroupRoomsState(raw: string | null): GroupRoomsState {
  if (raw === null || raw.trim().length === 0) {
    return DEFAULT_GROUP_ROOMS_STATE;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return DEFAULT_GROUP_ROOMS_STATE;
    }
    const record = parsed as Record<string, unknown>;
    const rawRooms = Array.isArray(record.rooms) ? record.rooms : [];
    const seenIds = new Set<string>();
    const rooms: GroupChatRoom[] = [];
    for (let i = 0; i < rawRooms.length; i += 1) {
      const room = sanitizeRoom(rawRooms[i], i);
      if (!room || seenIds.has(room.id)) continue;
      seenIds.add(room.id);
      rooms.push(room);
    }
    const requestedActiveId =
      typeof record.activeRoomId === "string" && record.activeRoomId.trim().length > 0
        ? record.activeRoomId.trim()
        : null;
    const activeRoomId =
      requestedActiveId !== null && rooms.some((room) => room.id === requestedActiveId)
        ? requestedActiveId
        : (rooms[0]?.id ?? null);

    return Object.freeze({
      rooms: Object.freeze(rooms),
      activeRoomId,
    });
  } catch {
    return DEFAULT_GROUP_ROOMS_STATE;
  }
}

function handleStorageEvent(event: StorageEvent): void {
  if (event.key === null || event.key === MASTER_ORCHESTRATOR_STORAGE_KEY) {
    const nextRaw =
      event.key === null ? readStorageRaw(MASTER_ORCHESTRATOR_STORAGE_KEY) : event.newValue;
    if (nextRaw !== cachedOrchestratorRaw || cachedOrchestrator === null) {
      cachedOrchestratorRaw = nextRaw;
      cachedOrchestrator = parseMasterOrchestratorState(nextRaw);
      emitOrchestratorChange();
    }
  }
  if (event.key === null || event.key === GROUP_ROOMS_STORAGE_KEY) {
    const nextRaw = event.key === null ? readStorageRaw(GROUP_ROOMS_STORAGE_KEY) : event.newValue;
    if (nextRaw !== cachedRoomsRaw || cachedRooms === null) {
      cachedRoomsRaw = nextRaw;
      cachedRooms = parseGroupRoomsState(nextRaw);
      emitRoomsChange();
    }
  }
}

function ensureStorageListener(): void {
  if (windowListenerAttached || typeof window === "undefined") {
    return;
  }
  if (typeof window.addEventListener !== "function") {
    return;
  }
  window.addEventListener("storage", handleStorageEvent);
  windowListenerAttached = true;
}

export function getMasterOrchestratorSnapshot(): MasterOrchestratorState {
  if (cachedOrchestrator !== null) {
    return cachedOrchestrator;
  }
  const raw = readStorageRaw(MASTER_ORCHESTRATOR_STORAGE_KEY);
  cachedOrchestratorRaw = raw;
  cachedOrchestrator = parseMasterOrchestratorState(raw);
  return cachedOrchestrator;
}

export function getGroupRoomsSnapshot(): GroupRoomsState {
  if (cachedRooms !== null) {
    return cachedRooms;
  }
  const raw = readStorageRaw(GROUP_ROOMS_STORAGE_KEY);
  cachedRoomsRaw = raw;
  cachedRooms = parseGroupRoomsState(raw);
  return cachedRooms;
}

export function reloadOrchestratorRoomsFromStorage(): {
  readonly orchestrator: MasterOrchestratorState;
  readonly rooms: GroupRoomsState;
} {
  const nextOrchestratorRaw = readStorageRaw(MASTER_ORCHESTRATOR_STORAGE_KEY);
  cachedOrchestratorRaw = nextOrchestratorRaw;
  cachedOrchestrator = parseMasterOrchestratorState(nextOrchestratorRaw);
  emitOrchestratorChange();

  const nextRoomsRaw = readStorageRaw(GROUP_ROOMS_STORAGE_KEY);
  cachedRoomsRaw = nextRoomsRaw;
  cachedRooms = parseGroupRoomsState(nextRoomsRaw);
  emitRoomsChange();

  return {
    orchestrator: cachedOrchestrator,
    rooms: cachedRooms,
  };
}

export function subscribeMasterOrchestrator(listener: () => void): () => void {
  ensureStorageListener();
  orchestratorListeners.add(listener);
  return () => {
    orchestratorListeners.delete(listener);
  };
}

export function subscribeGroupRooms(listener: () => void): () => void {
  ensureStorageListener();
  roomsListeners.add(listener);
  return () => {
    roomsListeners.delete(listener);
  };
}

export function useMasterOrchestratorState(): MasterOrchestratorState {
  return useSyncExternalStore(subscribeMasterOrchestrator, getMasterOrchestratorSnapshot, () =>
    getDefaultMasterOrchestratorState(readUiLocale()),
  );
}

export function useGroupChatRoomsState(): GroupRoomsState {
  return useSyncExternalStore(
    subscribeGroupRooms,
    getGroupRoomsSnapshot,
    () => DEFAULT_GROUP_ROOMS_STATE,
  );
}

export function getGroupRoomsStorageError(): string | null {
  return roomsStorageError;
}

export function clearGroupRoomsStorageError(): void {
  setRoomsStorageError(null);
}

function subscribeGroupRoomsStorageError(listener: () => void): () => void {
  storageErrorListeners.add(listener);
  return () => {
    storageErrorListeners.delete(listener);
  };
}

export function useGroupRoomsStorageError(): string | null {
  return useSyncExternalStore(
    subscribeGroupRoomsStorageError,
    getGroupRoomsStorageError,
    () => null,
  );
}

function getGroupRoomParticipantsPanelOpen(): boolean {
  return participantsPanelOpen;
}

export function setGroupRoomParticipantsPanelOpen(open: boolean): void {
  if (participantsPanelOpen === open) return;
  participantsPanelOpen = open;
  emitUiChange();
}

function subscribeGroupRoomUi(listener: () => void): () => void {
  uiListeners.add(listener);
  return () => {
    uiListeners.delete(listener);
  };
}

export function useGroupRoomParticipantsPanelOpen(): boolean {
  return useSyncExternalStore(subscribeGroupRoomUi, getGroupRoomParticipantsPanelOpen, () => false);
}

function trimRoomsStateForStorageQuota(state: GroupRoomsState): GroupRoomsState {
  const trimmedRooms = state.rooms.map((room) => {
    const keepCount =
      room.messages.length > 1
        ? Math.max(1, Math.min(20, Math.floor(room.messages.length / 2)))
        : room.messages.length;
    const trimmedMessages = room.messages.slice(-keepCount).map((message) => {
      if (!message.attachments?.some((item) => item.previewDataUrl !== undefined)) {
        return message;
      }
      const strippedAttachments = message.attachments.map(({ previewDataUrl: _dropped, ...rest }) =>
        Object.freeze(rest),
      );
      return Object.freeze({
        ...message,
        attachments: Object.freeze(strippedAttachments),
      });
    });
    return Object.freeze({
      ...room,
      messages: Object.freeze(trimmedMessages),
    });
  });
  return Object.freeze({
    rooms: Object.freeze(trimmedRooms),
    activeRoomId: state.activeRoomId,
  });
}

function commitOrchestratorState(next: MasterOrchestratorState): MasterOrchestratorState {
  const serialized = JSON.stringify(next);
  if (
    cachedOrchestrator !== null &&
    cachedOrchestratorRaw !== undefined &&
    serialized === cachedOrchestratorRaw
  ) {
    return cachedOrchestrator;
  }
  cachedOrchestrator = Object.freeze(next);
  const written = writeStorageRaw(MASTER_ORCHESTRATOR_STORAGE_KEY, serialized);
  if (written.ok) {
    cachedOrchestratorRaw = serialized;
  }
  emitOrchestratorChange();
  return cachedOrchestrator;
}

function commitRoomsState(next: GroupRoomsState): GroupRoomsState {
  const activeRoomId =
    next.activeRoomId !== null && next.rooms.some((room) => room.id === next.activeRoomId)
      ? next.activeRoomId
      : (next.rooms[0]?.id ?? null);
  const normalized: GroupRoomsState = Object.freeze({
    rooms: Object.freeze(next.rooms),
    activeRoomId,
  });
  const serialized = JSON.stringify(normalized);
  if (cachedRooms !== null && cachedRoomsRaw !== undefined && serialized === cachedRoomsRaw) {
    return cachedRooms;
  }

  const written = writeStorageRaw(GROUP_ROOMS_STORAGE_KEY, serialized);
  if (written.ok) {
    cachedRooms = normalized;
    cachedRoomsRaw = serialized;
    setRoomsStorageError(null);
    emitRoomsChange();
    return cachedRooms;
  }

  if (written.quotaExceeded) {
    const trimmed = trimRoomsStateForStorageQuota(normalized);
    const trimmedSerialized = JSON.stringify(trimmed);
    const retried = writeStorageRaw(GROUP_ROOMS_STORAGE_KEY, trimmedSerialized);
    if (retried.ok) {
      cachedRooms = trimmed;
      cachedRoomsRaw = trimmedSerialized;
      setRoomsStorageError(null);
      emitRoomsChange();
      return cachedRooms;
    }
    cachedRooms = normalized;
    setRoomsStorageError(retried.error || written.error || "QuotaExceededError");
    emitRoomsChange();
    return cachedRooms;
  }

  cachedRooms = normalized;
  if (!written.unavailable && written.error.length > 0) {
    setRoomsStorageError(written.error);
  }
  emitRoomsChange();
  return cachedRooms;
}

export function setPinnedOrchestratorThread(
  binding: ScopedThreadBinding | null,
): MasterOrchestratorState {
  const current = getMasterOrchestratorSnapshot();
  const sanitized = binding === null ? null : sanitizeThreadBinding(binding);
  return commitOrchestratorState({
    ...current,
    pinnedThreadRef: sanitized,
  });
}

export function addOrchestratorTemplate(input: {
  readonly title: string;
  readonly tag?: string | undefined;
  readonly content: string;
  readonly includeSituationContext?: boolean | undefined;
}): OrchestratorQuickTemplate | null {
  const title = input.title.trim();
  const content = input.content.trim();
  if (title.length === 0 || content.length === 0) {
    return null;
  }
  const current = getMasterOrchestratorSnapshot();
  const created: OrchestratorQuickTemplate = Object.freeze({
    id: nextLocalId("orch-tpl"),
    title,
    tag: (input.tag ?? "").trim(),
    content,
    includeSituationContext: input.includeSituationContext ?? true,
  });
  commitOrchestratorState({
    ...current,
    templates: Object.freeze([created, ...current.templates]),
  });
  return created;
}

export function deleteOrchestratorTemplate(templateId: string): boolean {
  const current = getMasterOrchestratorSnapshot();
  const nextTemplates = current.templates.filter((template) => template.id !== templateId);
  if (nextTemplates.length === current.templates.length) {
    return false;
  }
  commitOrchestratorState({
    ...current,
    templates: Object.freeze(nextTemplates),
  });
  return true;
}

export function resetOrchestratorTemplates(
  locale: UiLocale = readUiLocale(),
): readonly OrchestratorQuickTemplate[] {
  const current = getMasterOrchestratorSnapshot();
  const defaults = getDefaultOrchestratorTemplates(locale).map((item) =>
    Object.freeze({ ...item }),
  );
  const next = commitOrchestratorState({
    ...current,
    templates: Object.freeze(defaults),
  });
  return next.templates;
}

export function buildOrchestratorDispatchPrompt(input: {
  readonly templateContent: string;
  readonly includeSituationContext: boolean;
  readonly situation: OrchestratorSituationSummary;
  readonly locale?: UiLocale | undefined;
}): string {
  const content = input.templateContent.trim();
  if (!input.includeSituationContext) {
    return content;
  }
  const locale = input.locale ?? readUiLocale();
  const lines: string[] = [
    orchestratorRoomsText("Situation snapshot heading", undefined, locale),
    orchestratorRoomsText(
      "Situation counts line",
      {
        running: input.situation.runningCount,
        attention: input.situation.attentionCount,
        error: input.situation.errorCount,
      },
      locale,
    ),
  ];

  if (input.situation.items.length === 0) {
    lines.push(orchestratorRoomsText("Situation all idle line", undefined, locale));
  } else {
    for (const item of input.situation.items.slice(0, 12)) {
      const statusLabel =
        item.kind === "attention"
          ? orchestratorRoomsText("Needs attention", undefined, locale)
          : item.kind === "error"
            ? orchestratorRoomsText("Status error", undefined, locale)
            : orchestratorRoomsText("Status running", undefined, locale);
      lines.push(
        orchestratorRoomsText(
          "Situation item line",
          {
            status: statusLabel,
            project: item.projectTitle,
            title: item.threadTitle,
          },
          locale,
        ),
      );
    }
  }

  return content.length > 0 ? `${content}\n\n${lines.join("\n")}` : lines.join("\n");
}

/**
 * Hard anti-infinite-loop guardrail.
 * Every round transition must pass this check; once aborted or the clamped budget
 * (1..6, default 2) is reached, no further model turn may be scheduled.
 */
export function canAdvanceGroupRoomRound(input: GroupRoomRoundGuardInput): boolean {
  if (input.aborted) {
    return false;
  }
  if (!Number.isFinite(input.currentRound) || !Number.isFinite(input.maxRounds)) {
    return false;
  }
  if (input.currentRound < 0) {
    return false;
  }
  const effectiveMax = clampGroupRoomMaxRounds(input.maxRounds);
  return Math.floor(input.currentRound) < effectiveMax;
}

/**
 * Resolves @mentions (@name, @handle, @all) in user text.
 * - Matches @all / @everyone / @所有人 / @全员 -> returns all participants.
 * - Matches @handle or @name (case-insensitive, supports names with spaces and CJK) -> returns matched participants deduplicated in mention order.
 * - When no participant is mentioned -> falls back to all participants.
 */
export function resolveMentionedParticipants<
  T extends Pick<GroupRoomParticipant, "id" | "name" | "handle"> & {
    readonly muted?: boolean | undefined;
  },
>(text: string, participants: readonly T[]): readonly T[] {
  if (participants.length === 0) {
    return [];
  }
  const unmutedParticipants = participants.filter((member) => member.muted !== true);
  const trimmed = text.trim();
  if (trimmed.length === 0 || !trimmed.includes("@")) {
    return unmutedParticipants;
  }

  const boundaryPrefix = /(?:^|[\s,，。:：;；!?！？(（[【])/;
  const tokenPattern = /(?:^|[\s,，。:：;；!?！？(（[【])@([^\s@,;，。:：;；!?！？)）\]】]+)/gu;

  let mentionAll = false;
  const matchedById = new Map<string, T>();
  const matchedOrder: T[] = [];
  const recordMatch = (member: T) => {
    if (matchedById.has(member.id)) return;
    matchedById.set(member.id, member);
    matchedOrder.push(member);
  };

  // Match @token occurrences (handles @all, @handle, and single-token @name).
  for (const match of trimmed.matchAll(tokenPattern)) {
    const rawToken = match[1]?.trim();
    if (!rawToken) continue;
    const lowered = rawToken.toLowerCase();
    if (ALL_MENTION_TOKENS.has(lowered)) {
      mentionAll = true;
      break;
    }
    const exactMatches = participants.filter(
      (member) =>
        member.handle.toLowerCase() === lowered || member.name.trim().toLowerCase() === lowered,
    );
    for (const exactMatch of exactMatches) {
      recordMatch(exactMatch);
    }
  }

  if (mentionAll) {
    return unmutedParticipants;
  }

  // Also support multi-word participant names such as "@Architect Claude".
  const lowerText = trimmed.toLowerCase();
  const multiWordMembers = participants
    .filter((member) => member.name.trim().includes(" "))
    .toSorted((left, right) => right.name.trim().length - left.name.trim().length);
  for (const member of multiWordMembers) {
    const target = `@${member.name.trim().toLowerCase()}`;
    let searchFrom = 0;
    while (searchFrom < lowerText.length) {
      const foundAt = lowerText.indexOf(target, searchFrom);
      if (foundAt < 0) break;
      const preceding = foundAt === 0 ? "" : trimmed.slice(foundAt - 1, foundAt);
      const after = trimmed.slice(foundAt + target.length, foundAt + target.length + 1);
      const validBefore = foundAt === 0 || boundaryPrefix.test(preceding);
      const validAfter = after.length === 0 || /[\s,，。:：;；!?！？)）\]】]/.test(after);
      if (validBefore && validAfter) {
        recordMatch(member);
        break;
      }
      searchFrom = foundAt + target.length;
    }
  }

  return matchedOrder.length > 0 ? matchedOrder : unmutedParticipants;
}

export function isGroupRoomPassReply(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length === 0) return false;
  return /^`?\[PASS\]`?[.。!！\s]*$/i.test(trimmed);
}

export function buildAssistantRoomRolePrompt(
  profile: {
    readonly role?: string | undefined;
    readonly instructions?: string | undefined;
    readonly rules?: string | undefined;
    readonly references?: string | undefined;
  },
  locale: UiLocale = readUiLocale(),
): string {
  const role = profile.role?.trim() ?? "";
  const instructions = profile.instructions?.trim() ?? "";
  const rules = profile.rules?.trim() ?? "";
  const references = profile.references?.trim() ?? "";

  const parts: string[] = [];
  if (role.length > 0 && !instructions.startsWith(role)) {
    parts.push(role);
  }
  if (instructions.length > 0) {
    parts.push(instructions);
  }
  if (rules.length > 0) {
    const label = orchestratorRoomsText("Prompt rules heading", undefined, locale);
    parts.push(`${label}\n${rules}`);
  }
  if (references.length > 0) {
    const label = orchestratorRoomsText("Prompt references heading", undefined, locale);
    parts.push(`${label}\n${references}`);
  }
  const combined = parts.join("\n\n").trim();
  if (combined.length <= MAX_ASSISTANT_ROLE_PROMPT_CHARS) {
    return combined;
  }
  return `${combined.slice(0, MAX_ASSISTANT_ROLE_PROMPT_CHARS).trimEnd()}…`;
}

export function findActiveMentionQuery(
  text: string,
  caretPosition: number,
): ActiveMentionQuery | null {
  const safeCaret = Math.max(0, Math.min(text.length, Math.floor(caretPosition)));
  const beforeCaret = text.slice(0, safeCaret);
  const atIndex = beforeCaret.lastIndexOf("@");
  if (atIndex < 0) return null;
  if (atIndex > 0) {
    const prevChar = beforeCaret.slice(atIndex - 1, atIndex);
    if (!/[\s,，。:：;；!?！？(（[【]/.test(prevChar)) {
      return null;
    }
  }
  const query = beforeCaret.slice(atIndex + 1);
  if (/[\s@,;，。:：;；!?！？)）\]】]/.test(query)) {
    return null;
  }
  return {
    start: atIndex,
    end: safeCaret,
    query,
  };
}

export function applyMentionSuggestion(
  text: string,
  match: Pick<ActiveMentionQuery, "start" | "end">,
  token: string,
): { readonly text: string; readonly caretPosition: number } {
  const prefix = text.slice(0, match.start);
  const suffix = text.slice(match.end);
  const inserted = `@${token} `;
  const normalizedSuffix = suffix.startsWith(" ") ? suffix.slice(1) : suffix;
  return {
    text: `${prefix}${inserted}${normalizedSuffix}`,
    caretPosition: prefix.length + inserted.length,
  };
}

function truncateTranscriptText(text: string, maxChars = MAX_TRANSCRIPT_ENTRY_CHARS): string {
  const normalized = text.trim();
  if (normalized.length <= maxChars) return normalized;
  return `${normalized.slice(0, maxChars).trimEnd()}…`;
}

function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function sanitizePeerMessageBody(text: string): string {
  return text.replace(/<\/peer_message\s*>/gi, "&lt;/peer_message&gt;");
}

function formatPeerMessageXml(entry: {
  readonly authorName: string;
  readonly handle?: string | undefined;
  readonly round: number;
  readonly text: string;
}): string {
  const speaker = escapeXmlAttr(entry.authorName || "Peer");
  const handle = escapeXmlAttr(entry.handle ?? "");
  const round = escapeXmlAttr(String(entry.round));
  const body = sanitizePeerMessageBody(truncateTranscriptText(entry.text));
  return `<peer_message speaker="${speaker}" handle="${handle}" round="${round}">\n${body}\n</peer_message>`;
}

function sliceTranscriptAfterCursor<
  T extends {
    readonly id?: string | undefined;
    readonly role: GroupRoomMessage["role"];
    readonly participantId?: string | undefined;
  },
>(entries: readonly T[], participantId: string, cursorId: string | undefined): readonly T[] {
  if (cursorId) {
    const cursorIndex = entries.findIndex((entry) => entry.id === cursorId);
    if (cursorIndex >= 0) {
      return entries.slice(cursorIndex + 1);
    }
  }
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    if (entry && entry.role === "assistant" && entry.participantId === participantId) {
      return entries.slice(index + 1);
    }
  }
  return entries;
}

export function buildRoomTurnPrompt(input: BuildRoomTurnPromptInput): string {
  const locale = input.locale ?? readUiLocale();
  const baseMaxRounds = clampGroupRoomMaxRounds(input.room.maxRounds);
  const rawRound = Math.max(1, Math.floor(input.round));
  const effectiveMaxRounds = input.isContinueRound
    ? Math.max(baseMaxRounds, rawRound)
    : baseMaxRounds;
  const clampedRound = Math.min(effectiveMaxRounds, rawRound);
  const executionMode: GroupRoomExecutionMode = input.room.executionMode ?? "readonly";

  const isUsablePeerEntry = (
    entry: BuildRoomTurnPromptInput["recentTranscript"][number],
  ): boolean =>
    entry.role === "assistant" &&
    entry.kind !== "summary" &&
    entry.participantId !== input.participant.id &&
    entry.status !== "error" &&
    entry.status !== "aborted" &&
    entry.isPass !== true &&
    entry.text.trim().length > 0 &&
    !isGroupRoomPassReply(entry.text);

  // Reused threads already have the static identity, role, rules, and self turns in provider history.
  if (input.reuseThread) {
    const cursorId = input.lastSeenMessageId ?? input.participant.lastSeenMessageId;
    const unseen = sliceTranscriptAfterCursor(
      input.recentTranscript,
      input.participant.id,
      cursorId,
    );
    const unseenUserMessages = unseen.filter(
      (entry) => entry.role === "user" && entry.text.trim().length > 0,
    );
    const unseenPeers = unseen.filter(isUsablePeerEntry).slice(-MAX_TRANSCRIPT_ITEMS);

    const sections: string[] = [];
    const latestNewUser = unseenUserMessages.at(-1);
    if (latestNewUser) {
      sections.push(
        orchestratorRoomsText(
          "Prompt new user topic",
          { userMessage: latestNewUser.text.trim() },
          locale,
        ),
      );
    }

    if (unseenPeers.length > 0) {
      if (sections.length > 0) sections.push("");
      sections.push(orchestratorRoomsText("Prompt delta heading", undefined, locale));
      for (const entry of unseenPeers) {
        sections.push(formatPeerMessageXml(entry));
      }
    }

    if (sections.length > 0) sections.push("");
    sections.push(
      orchestratorRoomsText(
        "Prompt round status",
        { round: clampedRound, maxRounds: effectiveMaxRounds },
        locale,
      ),
    );
    if (input.isScoutTurn) {
      sections.push(orchestratorRoomsText("Prompt scout cue", undefined, locale));
    } else if (input.isContinueRound) {
      sections.push(orchestratorRoomsText("Prompt continue cue", { round: clampedRound }, locale));
    } else if (unseenPeers.length > 0) {
      sections.push(
        orchestratorRoomsText("Prompt rule follow up", { round: clampedRound }, locale),
      );
    } else {
      sections.push(orchestratorRoomsText("Prompt rule round 1", undefined, locale));
    }
    if (clampedRound >= effectiveMaxRounds) {
      sections.push(orchestratorRoomsText("Prompt rule final round", undefined, locale));
    }
    return sections.join("\n");
  }

  const modeLabel =
    input.room.mode === "parallel"
      ? orchestratorRoomsText("Mode parallel", undefined, locale)
      : orchestratorRoomsText("Mode turn-based", undefined, locale);
  const executionModeLabel =
    executionMode === "collaborative"
      ? orchestratorRoomsText("Execution mode collaborative", undefined, locale)
      : orchestratorRoomsText("Execution mode readonly", undefined, locale);

  const peers = input.room.participants
    .filter((member) => member.id !== input.participant.id)
    .map((member) => `${member.name} (@${member.handle}, ${member.model})`)
    .join(" / ");

  // Layer 1 (Stable): room identity, member identity, role instructions, and static safety/protocol rules.
  const sections: string[] = [
    orchestratorRoomsText(
      "Prompt static header",
      {
        roomName: input.room.name,
        mode: modeLabel,
        executionMode: executionModeLabel,
      },
      locale,
    ),
    orchestratorRoomsText(
      "Prompt identity",
      {
        name: input.participant.name,
        handle: input.participant.handle,
        model: input.participant.model,
      },
      locale,
    ),
  ];

  if (input.participant.rolePrompt.trim().length > 0) {
    sections.push(
      orchestratorRoomsText(
        "Prompt role",
        { rolePrompt: input.participant.rolePrompt.trim() },
        locale,
      ),
    );
  }

  sections.push(
    orchestratorRoomsText(
      executionMode === "collaborative" ? "Prompt rule collaborative" : "Prompt rule readonly",
      undefined,
      locale,
    ),
    orchestratorRoomsText("Prompt rule xml isolation", undefined, locale),
    orchestratorRoomsText("Prompt rule pass protocol", undefined, locale),
  );

  // Layer 2 (Context): room peer roster and current user topic.
  sections.push("");
  if (peers.length > 0) {
    sections.push(orchestratorRoomsText("Prompt peers", { peers }, locale));
  }
  sections.push(
    orchestratorRoomsText("Prompt user topic", { userMessage: input.userMessage.trim() }, locale),
  );

  // Layer 3 (Volatile): latest peer messages wrapped in XML tags and dynamic round cue.
  const peerEntries = input.recentTranscript.filter(isUsablePeerEntry).slice(-MAX_TRANSCRIPT_ITEMS);

  if (peerEntries.length > 0) {
    sections.push("", orchestratorRoomsText("Prompt transcript heading", undefined, locale));
    for (const entry of peerEntries) {
      sections.push(formatPeerMessageXml(entry));
    }
  }

  sections.push(
    "",
    orchestratorRoomsText(
      "Prompt round status",
      { round: clampedRound, maxRounds: effectiveMaxRounds },
      locale,
    ),
  );
  if (input.isScoutTurn) {
    sections.push(orchestratorRoomsText("Prompt scout cue", undefined, locale));
  } else if (input.isContinueRound) {
    sections.push(orchestratorRoomsText("Prompt continue cue", { round: clampedRound }, locale));
  } else if (clampedRound <= 1 && peerEntries.length === 0) {
    sections.push(orchestratorRoomsText("Prompt rule round 1", undefined, locale));
  } else {
    sections.push(orchestratorRoomsText("Prompt rule follow up", { round: clampedRound }, locale));
  }
  if (clampedRound >= effectiveMaxRounds) {
    sections.push(orchestratorRoomsText("Prompt rule final round", undefined, locale));
  }

  return sections.join("\n");
}

export function buildRoomSummaryPrompt(input: BuildRoomSummaryPromptInput): string {
  const locale = input.locale ?? readUiLocale();
  const rounds = Math.max(1, Math.floor(input.totalRounds));
  const isUsableDiscussionReply = (
    entry: BuildRoomSummaryPromptInput["discussionMessages"][number],
  ): boolean =>
    entry.role === "assistant" &&
    entry.kind !== "summary" &&
    entry.status === "done" &&
    entry.isPass !== true &&
    entry.text.trim().length > 0 &&
    !isGroupRoomPassReply(entry.text);

  if (input.reuseThread) {
    const cursorId = input.lastSeenMessageId ?? input.host.lastSeenMessageId;
    const unseen = sliceTranscriptAfterCursor(
      input.discussionMessages,
      input.host.id,
      cursorId,
    ).filter((entry) => isUsableDiscussionReply(entry) && entry.participantId !== input.host.id);

    const sections: string[] = [];
    if (unseen.length > 0) {
      sections.push(orchestratorRoomsText("Prompt delta heading", undefined, locale));
      for (const entry of unseen.slice(-MAX_TRANSCRIPT_ITEMS)) {
        sections.push(formatPeerMessageXml(entry));
      }
      sections.push("");
    }
    sections.push(
      orchestratorRoomsText("Prompt summary intro", { rounds }, locale),
      orchestratorRoomsText("Prompt summary template", undefined, locale),
    );
    return sections.join("\n");
  }

  const modeLabel =
    input.room.mode === "parallel"
      ? orchestratorRoomsText("Mode parallel", undefined, locale)
      : orchestratorRoomsText("Mode turn-based", undefined, locale);
  const executionModeLabel = orchestratorRoomsText("Execution mode readonly", undefined, locale);

  const sections: string[] = [
    orchestratorRoomsText(
      "Prompt static header",
      {
        roomName: input.room.name,
        mode: modeLabel,
        executionMode: executionModeLabel,
      },
      locale,
    ),
    orchestratorRoomsText(
      "Prompt identity",
      {
        name: input.host.name,
        handle: input.host.handle,
        model: input.host.model,
      },
      locale,
    ),
    orchestratorRoomsText("Prompt rule readonly", undefined, locale),
    orchestratorRoomsText("Prompt rule xml isolation", undefined, locale),
    "",
    orchestratorRoomsText("Prompt user topic", { userMessage: input.userMessage.trim() }, locale),
  ];

  const replies = input.discussionMessages.filter(isUsableDiscussionReply);
  if (replies.length > 0) {
    sections.push("", orchestratorRoomsText("Prompt transcript heading", undefined, locale));
    for (const entry of replies.slice(-(MAX_TRANSCRIPT_ITEMS * 2))) {
      sections.push(formatPeerMessageXml(entry));
    }
  }

  sections.push(
    "",
    orchestratorRoomsText("Prompt summary intro", { rounds }, locale),
    orchestratorRoomsText("Prompt summary template", undefined, locale),
  );
  return sections.join("\n");
}

export function createGroupRoom(input: {
  readonly name: string;
  readonly projectKey?: string | undefined;
  readonly mode?: GroupRoomMode | undefined;
  readonly executionMode?: GroupRoomExecutionMode | undefined;
  readonly maxRounds?: number | undefined;
  readonly participants?: readonly Omit<GroupRoomParticipant, "id">[] | undefined;
}): GroupChatRoom | null {
  const name = input.name.trim();
  if (name.length === 0) return null;

  const now = new Date().toISOString();
  const participants: GroupRoomParticipant[] = [];
  for (const raw of (input.participants ?? []).slice(0, GROUP_ROOM_MAX_PARTICIPANTS)) {
    const member = sanitizeParticipant(
      {
        ...raw,
        id: nextLocalId("member"),
      },
      participants.length,
    );
    if (member) {
      participants.push(member);
    }
  }

  const created: GroupChatRoom = Object.freeze({
    id: nextLocalId("room"),
    name,
    projectKey: (input.projectKey ?? "").trim(),
    mode: input.mode && VALID_MODES.has(input.mode) ? input.mode : "parallel",
    executionMode:
      input.executionMode && VALID_EXECUTION_MODES.has(input.executionMode)
        ? input.executionMode
        : "readonly",
    maxRounds: clampGroupRoomMaxRounds(input.maxRounds),
    participants: Object.freeze(participants),
    messages: Object.freeze([]),
    createdAt: now,
    updatedAt: now,
  });

  const current = getGroupRoomsSnapshot();
  commitRoomsState({
    rooms: [created, ...current.rooms],
    activeRoomId: created.id,
  });
  return created;
}

export function updateGroupRoom(
  roomId: string,
  patch: {
    readonly name?: string | undefined;
    readonly projectKey?: string | undefined;
    readonly mode?: GroupRoomMode | undefined;
    readonly executionMode?: GroupRoomExecutionMode | undefined;
    readonly scoutFirst?: boolean | undefined;
    readonly maxRounds?: number | undefined;
  },
): GroupChatRoom | null {
  const current = getGroupRoomsSnapshot();
  const existing = current.rooms.find((room) => room.id === roomId);
  if (!existing) return null;

  const nextName = patch.name !== undefined ? patch.name.trim() : existing.name;
  if (nextName.length === 0) return null;

  const nextProjectKey =
    patch.projectKey !== undefined ? patch.projectKey.trim() : existing.projectKey;
  const projectChanged = nextProjectKey !== existing.projectKey;
  const nextScoutFirst = patch.scoutFirst !== undefined ? patch.scoutFirst : existing.scoutFirst;

  const { scoutFirst: _prevScoutFirst, ...baseExisting } = existing;
  const updated: GroupChatRoom = Object.freeze({
    ...baseExisting,
    name: nextName,
    projectKey: nextProjectKey,
    mode: patch.mode && VALID_MODES.has(patch.mode) ? patch.mode : existing.mode,
    executionMode:
      patch.executionMode && VALID_EXECUTION_MODES.has(patch.executionMode)
        ? patch.executionMode
        : existing.executionMode,
    ...(nextScoutFirst === true ? { scoutFirst: true } : {}),
    maxRounds:
      patch.maxRounds !== undefined ? clampGroupRoomMaxRounds(patch.maxRounds) : existing.maxRounds,
    // Project change invalidates bound member threads and delta cursors on the old project.
    participants: projectChanged
      ? Object.freeze(
          existing.participants.map((member) => {
            const { threadRef: _dropped, lastSeenMessageId: _droppedCursor, ...rest } = member;
            return Object.freeze(rest);
          }),
        )
      : existing.participants,
    updatedAt: new Date().toISOString(),
  });

  commitRoomsState({
    ...current,
    rooms: current.rooms.map((room) => (room.id === roomId ? updated : room)),
  });
  return updated;
}

export function collectOrphanedGroupRoomThreadRefs(
  rooms: readonly GroupChatRoom[],
  deletingRoomId: string,
): readonly GroupRoomThreadBinding[] {
  const targetRoom = rooms.find((room) => room.id === deletingRoomId);
  if (!targetRoom) return [];
  const referencedElsewhere = new Set<string>();
  for (const room of rooms) {
    if (room.id === deletingRoomId) continue;
    for (const participant of room.participants) {
      if (participant.threadRef) {
        referencedElsewhere.add(
          `${participant.threadRef.environmentId}:${participant.threadRef.threadId}`,
        );
      }
    }
  }
  const orphaned: GroupRoomThreadBinding[] = [];
  const seen = new Set<string>();
  for (const participant of targetRoom.participants) {
    const ref = participant.threadRef;
    if (!ref) continue;
    const key = `${ref.environmentId}:${ref.threadId}`;
    if (seen.has(key) || referencedElsewhere.has(key)) continue;
    seen.add(key);
    orphaned.push(ref);
  }
  return orphaned;
}

export function deleteGroupRoom(roomId: string): boolean {
  const current = getGroupRoomsSnapshot();
  const nextRooms = current.rooms.filter((room) => room.id !== roomId);
  if (nextRooms.length === current.rooms.length) {
    return false;
  }
  const nextActiveId =
    current.activeRoomId === roomId ? (nextRooms[0]?.id ?? null) : current.activeRoomId;
  commitRoomsState({
    rooms: nextRooms,
    activeRoomId: nextActiveId,
  });
  return true;
}

export function setActiveGroupRoom(roomId: string | null): GroupRoomsState {
  const current = getGroupRoomsSnapshot();
  if (current.activeRoomId === roomId) return current;
  return commitRoomsState({
    ...current,
    activeRoomId: roomId,
  });
}

export function addGroupRoomParticipant(
  roomId: string,
  input: {
    readonly name: string;
    readonly handle?: string | undefined;
    readonly providerInstanceId: string;
    readonly model: string;
    readonly modelOptions?: readonly ProviderOptionSelection[] | undefined;
    readonly assistantRef?: GroupRoomThreadBinding | undefined;
    readonly rolePrompt?: string | undefined;
    readonly lastSeenMessageId?: string | undefined;
  },
): GroupRoomParticipant | null {
  const current = getGroupRoomsSnapshot();
  const room = current.rooms.find((candidate) => candidate.id === roomId);
  if (!room || room.participants.length >= GROUP_ROOM_MAX_PARTICIPANTS) {
    return null;
  }
  const created = sanitizeParticipant(
    {
      id: nextLocalId("member"),
      name: input.name,
      handle: input.handle ?? "",
      providerInstanceId: input.providerInstanceId,
      model: input.model,
      modelOptions: input.modelOptions,
      assistantRef: input.assistantRef,
      rolePrompt: input.rolePrompt ?? "",
      lastSeenMessageId: input.lastSeenMessageId,
    },
    room.participants.length,
  );
  if (!created) return null;

  const updatedRoom: GroupChatRoom = Object.freeze({
    ...room,
    participants: Object.freeze([...room.participants, created]),
    updatedAt: new Date().toISOString(),
  });
  commitRoomsState({
    ...current,
    rooms: current.rooms.map((candidate) => (candidate.id === roomId ? updatedRoom : candidate)),
  });
  return created;
}

export function updateGroupRoomParticipant(
  roomId: string,
  participantId: string,
  patch: {
    readonly name?: string | undefined;
    readonly handle?: string | undefined;
    readonly providerInstanceId?: string | undefined;
    readonly model?: string | undefined;
    readonly modelOptions?: readonly ProviderOptionSelection[] | null | undefined;
    readonly rolePrompt?: string | undefined;
    readonly threadRef?: GroupRoomThreadBinding | null | undefined;
    readonly assistantRef?: GroupRoomThreadBinding | null | undefined;
    readonly lastSeenMessageId?: string | null | undefined;
    readonly muted?: boolean | undefined;
  },
): GroupRoomParticipant | null {
  const current = getGroupRoomsSnapshot();
  const room = current.rooms.find((candidate) => candidate.id === roomId);
  if (!room) return null;
  const existing = room.participants.find((member) => member.id === participantId);
  if (!existing) return null;

  const nextName = patch.name !== undefined ? patch.name.trim() : existing.name;
  const nextProviderInstanceId =
    patch.providerInstanceId !== undefined
      ? patch.providerInstanceId.trim()
      : existing.providerInstanceId;
  const nextModel = patch.model !== undefined ? patch.model.trim() : existing.model;
  if (nextName.length === 0 || nextProviderInstanceId.length === 0 || nextModel.length === 0) {
    return null;
  }

  const nextHandle =
    patch.handle !== undefined
      ? normalizeParticipantHandle(patch.handle, nextName)
      : existing.handle;
  const nextRolePrompt =
    patch.rolePrompt !== undefined ? patch.rolePrompt.trim() : existing.rolePrompt;
  const nextModelOptions =
    patch.modelOptions === null
      ? undefined
      : patch.modelOptions !== undefined
        ? sanitizeModelOptions(patch.modelOptions)
        : existing.modelOptions;
  const nextAssistantRef =
    patch.assistantRef === null
      ? undefined
      : patch.assistantRef !== undefined
        ? sanitizeRoomThreadRef(patch.assistantRef)
        : existing.assistantRef;
  const nextThreadRef =
    patch.threadRef === null
      ? undefined
      : patch.threadRef !== undefined
        ? sanitizeRoomThreadRef(patch.threadRef)
        : existing.threadRef;
  const threadChanged =
    patch.threadRef !== undefined &&
    (nextThreadRef?.environmentId !== existing.threadRef?.environmentId ||
      nextThreadRef?.threadId !== existing.threadRef?.threadId);
  const nextLastSeenMessageId =
    patch.lastSeenMessageId === null
      ? undefined
      : patch.lastSeenMessageId !== undefined
        ? patch.lastSeenMessageId.trim() || undefined
        : threadChanged
          ? undefined
          : existing.lastSeenMessageId;

  const nextMuted = patch.muted !== undefined ? (patch.muted ? true : undefined) : existing.muted;

  const updatedMember: GroupRoomParticipant = Object.freeze({
    id: existing.id,
    name: nextName,
    handle: nextHandle,
    providerInstanceId: nextProviderInstanceId,
    model: nextModel,
    ...(nextModelOptions !== undefined ? { modelOptions: nextModelOptions } : {}),
    rolePrompt: nextRolePrompt,
    ...(nextAssistantRef !== undefined ? { assistantRef: nextAssistantRef } : {}),
    ...(nextThreadRef !== undefined ? { threadRef: nextThreadRef } : {}),
    ...(nextLastSeenMessageId !== undefined ? { lastSeenMessageId: nextLastSeenMessageId } : {}),
    ...(nextMuted !== undefined ? { muted: nextMuted } : {}),
  });

  const updatedRoom: GroupChatRoom = Object.freeze({
    ...room,
    participants: Object.freeze(
      room.participants.map((member) => (member.id === participantId ? updatedMember : member)),
    ),
    updatedAt: new Date().toISOString(),
  });
  commitRoomsState({
    ...current,
    rooms: current.rooms.map((candidate) => (candidate.id === roomId ? updatedRoom : candidate)),
  });
  return updatedMember;
}

export function removeGroupRoomParticipant(roomId: string, participantId: string): boolean {
  const current = getGroupRoomsSnapshot();
  const room = current.rooms.find((candidate) => candidate.id === roomId);
  if (!room) return false;
  const nextParticipants = room.participants.filter((member) => member.id !== participantId);
  if (nextParticipants.length === room.participants.length) return false;

  const updatedRoom: GroupChatRoom = Object.freeze({
    ...room,
    participants: Object.freeze(nextParticipants),
    updatedAt: new Date().toISOString(),
  });
  commitRoomsState({
    ...current,
    rooms: current.rooms.map((candidate) => (candidate.id === roomId ? updatedRoom : candidate)),
  });
  return true;
}

export function bindGroupRoomParticipantThread(
  roomId: string,
  participantId: string,
  threadRef: GroupRoomThreadBinding | null,
): GroupRoomParticipant | null {
  return updateGroupRoomParticipant(roomId, participantId, { threadRef });
}

export function appendGroupRoomMessage(
  roomId: string,
  input: Omit<GroupRoomMessage, "id" | "createdAt" | "updatedAt"> & {
    readonly id?: string | undefined;
    readonly createdAt?: string | undefined;
  },
): GroupRoomMessage | null {
  const current = getGroupRoomsSnapshot();
  const room = current.rooms.find((candidate) => candidate.id === roomId);
  if (!room) return null;

  const now = input.createdAt ?? new Date().toISOString();
  const attachments = sanitizeMessageAttachments(input.attachments);
  const message: GroupRoomMessage = Object.freeze({
    id: input.id ?? nextLocalId("room-msg"),
    role: input.role,
    ...(input.kind !== undefined ? { kind: input.kind } : {}),
    ...(input.participantId !== undefined ? { participantId: input.participantId } : {}),
    authorName: input.authorName,
    ...(input.handle !== undefined ? { handle: input.handle } : {}),
    ...(input.model !== undefined ? { model: input.model } : {}),
    text: input.text,
    round: input.round,
    createdAt: now,
    updatedAt: now,
    status: input.status,
    ...(input.error !== undefined ? { error: input.error } : {}),
    ...(input.threadRef !== undefined ? { threadRef: input.threadRef } : {}),
    ...(input.sourceRunId !== undefined ? { sourceRunId: input.sourceRunId } : {}),
    ...(input.role === "system" && input.discussionCompleted ? { discussionCompleted: true } : {}),
    ...(input.role === "assistant" && input.isPass ? { isPass: true } : {}),
    ...(attachments !== undefined ? { attachments } : {}),
  });

  const combined = [...room.messages, message];
  const bounded =
    combined.length > MAX_ROOM_MESSAGES ? combined.slice(-MAX_ROOM_MESSAGES) : combined;

  const updatedRoom: GroupChatRoom = Object.freeze({
    ...room,
    messages: Object.freeze(bounded),
    updatedAt: now,
  });
  commitRoomsState({
    ...current,
    rooms: current.rooms.map((candidate) => (candidate.id === roomId ? updatedRoom : candidate)),
  });
  return message;
}

export function updateGroupRoomMessage(
  roomId: string,
  messageId: string,
  patch: {
    readonly text?: string | undefined;
    readonly status?: GroupRoomMessageStatus | undefined;
    readonly error?: string | null | undefined;
    readonly threadRef?: GroupRoomThreadBinding | undefined;
    readonly sourceRunId?: string | undefined;
    readonly isPass?: true | null | undefined;
    readonly kind?: GroupRoomMessageKind | undefined;
  },
): GroupRoomMessage | null {
  const current = getGroupRoomsSnapshot();
  const room = current.rooms.find((candidate) => candidate.id === roomId);
  if (!room) return null;

  let updatedMessage: GroupRoomMessage | null = null;
  const now = new Date().toISOString();
  const nextMessages = room.messages.map((message) => {
    if (message.id !== messageId) return message;
    const { error: prevError, isPass: prevIsPass, ...baseMessage } = message;
    const nextError =
      patch.error === null ? undefined : patch.error !== undefined ? patch.error : prevError;
    const nextIsPass =
      patch.isPass === null ? undefined : patch.isPass !== undefined ? patch.isPass : prevIsPass;
    updatedMessage = Object.freeze({
      ...baseMessage,
      ...(patch.kind !== undefined ? { kind: patch.kind } : {}),
      ...(patch.text !== undefined ? { text: patch.text } : {}),
      ...(patch.status !== undefined ? { status: patch.status } : {}),
      ...(nextError !== undefined ? { error: nextError } : {}),
      ...(patch.threadRef !== undefined ? { threadRef: patch.threadRef } : {}),
      ...(patch.sourceRunId !== undefined ? { sourceRunId: patch.sourceRunId } : {}),
      ...(message.role === "assistant" && nextIsPass === true ? { isPass: true } : {}),
      updatedAt: now,
    });
    return updatedMessage;
  });

  if (updatedMessage === null) return null;

  const updatedRoom: GroupChatRoom = Object.freeze({
    ...room,
    messages: Object.freeze(nextMessages),
    updatedAt: now,
  });
  commitRoomsState({
    ...current,
    rooms: current.rooms.map((candidate) => (candidate.id === roomId ? updatedRoom : candidate)),
  });
  return updatedMessage;
}

export function clearGroupRoomMessages(roomId: string): boolean {
  const current = getGroupRoomsSnapshot();
  const room = current.rooms.find((candidate) => candidate.id === roomId);
  if (!room || room.messages.length === 0) return false;

  const updatedRoom: GroupChatRoom = Object.freeze({
    ...room,
    participants: Object.freeze(
      room.participants.map((member) => {
        if (member.lastSeenMessageId === undefined) return member;
        const { lastSeenMessageId: _cleared, ...rest } = member;
        return Object.freeze(rest);
      }),
    ),
    messages: Object.freeze([]),
    updatedAt: new Date().toISOString(),
  });
  commitRoomsState({
    ...current,
    rooms: current.rooms.map((candidate) => (candidate.id === roomId ? updatedRoom : candidate)),
  });
  return true;
}

function compareIsoTimestampDesc(left: string, right: string): number {
  const leftMs = Date.parse(left);
  const rightMs = Date.parse(right);
  if (Number.isFinite(leftMs) && Number.isFinite(rightMs) && leftMs !== rightMs) {
    return rightMs - leftMs;
  }
  return right.localeCompare(left);
}

/**
 * Merges rooms received from the server `/api/custom/group-rooms` snapshot with local rooms.
 * Newer `updatedAt` wins per room id while preserving local unsynced rooms and active selection.
 */
export function mergeGroupRoomsFromRemoteSnapshot(
  rawRemoteRooms: readonly unknown[],
): GroupRoomsState {
  const current = getGroupRoomsSnapshot();
  const mergedById = new Map<string, GroupChatRoom>();
  for (const localRoom of current.rooms) {
    mergedById.set(localRoom.id, localRoom);
  }
  for (let index = 0; index < rawRemoteRooms.length; index += 1) {
    const remoteRoom = sanitizeRoom(rawRemoteRooms[index], index);
    if (!remoteRoom) continue;
    const localRoom = mergedById.get(remoteRoom.id);
    if (!localRoom) {
      mergedById.set(remoteRoom.id, remoteRoom);
      continue;
    }
    const localMs = Date.parse(localRoom.updatedAt);
    const remoteMs = Date.parse(remoteRoom.updatedAt);
    const remoteIsNewer =
      Number.isFinite(remoteMs) && Number.isFinite(localMs)
        ? remoteMs > localMs
        : remoteRoom.updatedAt > localRoom.updatedAt;
    if (remoteIsNewer) {
      mergedById.set(remoteRoom.id, remoteRoom);
    }
  }
  const mergedRooms = Array.from(mergedById.values()).toSorted((left, right) =>
    compareIsoTimestampDesc(left.updatedAt, right.updatedAt),
  );
  return commitRoomsState({
    rooms: mergedRooms,
    activeRoomId: current.activeRoomId,
  });
}

export function __resetOrchestratorRoomsForTests(): void {
  cachedOrchestrator = null;
  cachedOrchestratorRaw = undefined;
  cachedRooms = null;
  cachedRoomsRaw = undefined;
  roomsStorageError = null;
  participantsPanelOpen = false;
  orchestratorListeners.clear();
  roomsListeners.clear();
  storageErrorListeners.clear();
  uiListeners.clear();
  if (windowListenerAttached && typeof window !== "undefined") {
    if (typeof window.removeEventListener === "function") {
      window.removeEventListener("storage", handleStorageEvent);
    }
  }
  windowListenerAttached = false;
  idSequence = 0;
}
