import { isBotMascotAvatar } from "@t3tools/shared/custom/orca-bot-mascots";
import {
  normalizeWebGroupRoom as sanitizeRoom,
  type GroupRoomMode,
  type GroupRoomExecutionMode,
  type GroupRoomThreadBinding,
  type GroupRoomMessageAttachment,
  type GroupRoomParticipant,
  type GroupChatRoom,
} from "@t3tools/shared/custom/group-rooms";
import type { ProviderOptionSelection } from "@t3tools/contracts";
import { readUiLocale, type UiLocale } from "~/i18n";
import {
  getDefaultOrchestratorTemplates,
  type OrchestratorQuickTemplate,
} from "./i18n/orchestratorRoomsText";

export const GROUP_ROOM_MIN_ROUNDS = 1;
export const GROUP_ROOM_DEFAULT_ROUNDS = 2;
export const GROUP_ROOM_MAX_ROUNDS = 6;
export const GROUP_ROOM_MAX_PARTICIPANTS = 5;

export const MAX_ROOM_MESSAGES = 200;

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

export interface GroupRoomsState {
  readonly rooms: readonly GroupChatRoom[];
  readonly activeRoomId: string | null;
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

export function getDefaultMasterOrchestratorState(
  locale: UiLocale = readUiLocale(),
): MasterOrchestratorState {
  return DEFAULT_MASTER_ORCHESTRATOR_BY_LOCALE[locale];
}

export const DEFAULT_GROUP_ROOMS_STATE: GroupRoomsState = Object.freeze({
  rooms: Object.freeze([]),
  activeRoomId: null,
});

export const VALID_MODES = new Set<GroupRoomMode>(["parallel", "turn-based"]);
export const VALID_EXECUTION_MODES = new Set<GroupRoomExecutionMode>(["readonly", "collaborative"]);
const MAX_PERSISTED_ATTACHMENT_PREVIEW_CHARS = 48_000;
export const MAX_ASSISTANT_ROLE_PROMPT_CHARS = 1600;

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

export function sanitizeThreadBinding(raw: unknown): ScopedThreadBinding | null {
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

export function sanitizeRoomThreadRef(raw: unknown): GroupRoomThreadBinding | undefined {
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

export function parseMasterOrchestratorState(raw: string | null): MasterOrchestratorState {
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

export function sanitizeModelOptions(raw: unknown): readonly ProviderOptionSelection[] | undefined {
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

export function sanitizeMessageAttachments(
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

export function sanitizeParticipant(raw: unknown, index: number): GroupRoomParticipant | null {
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
  const assistantThreadId =
    typeof record.assistantThreadId === "string" ? record.assistantThreadId.trim() : "";
  const botId = typeof record.botId === "string" ? record.botId.trim() : "";
  const botAvatar =
    record.botAvatar === "custom" || isBotMascotAvatar(record.botAvatar)
      ? record.botAvatar
      : undefined;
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
    ...(assistantThreadId ? { assistantThreadId } : {}),
    ...(botId ? { botId } : {}),
    ...(botAvatar ? { botAvatar } : {}),
    ...(threadRef !== undefined ? { threadRef } : {}),
    ...(lastSeenMessageId !== undefined ? { lastSeenMessageId } : {}),
    ...(muted !== undefined ? { muted } : {}),
  });
}

export function parseGroupRoomsState(raw: string | null): GroupRoomsState {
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
