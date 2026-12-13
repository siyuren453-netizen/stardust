import * as DateTime from "effect/DateTime";
import type { EnvironmentId } from "@t3tools/contracts";
import type { ThoughtTranslatorMode, ThoughtTranslatorView } from "./customStreams.ts";

export const PERSONAL_SYNC_API_PATH = "/api/custom/personal-sync";
export const PERSONAL_SYNC_MAX_QUICK_PROMPTS = 200;
const MAX_QUICK_PROMPT_ID_LENGTH = 128;
const MAX_QUICK_PROMPT_TITLE_LENGTH = 120;
const MAX_QUICK_PROMPT_TAG_LENGTH = 64;
const MAX_QUICK_PROMPT_CONTENT_LENGTH = 8_000;
const MAX_PERSISTED_ASSISTANT_VISITS = 2_000;

export interface PersonalSyncQuickPrompt {
  readonly id: string;
  readonly title: string;
  readonly tag: string;
  readonly content: string;
}

export interface PersonalSyncThoughtTranslatorState {
  readonly mode?: ThoughtTranslatorMode | undefined;
  readonly view?: ThoughtTranslatorView | undefined;
  readonly translateTitles?: boolean | undefined;
  readonly targetLang?: string | undefined;
  readonly baseUrl?: string | undefined;
  readonly model?: string | undefined;
  readonly hasApiKey: boolean;
}

export interface PersonalSyncThoughtTranslatorPatch {
  readonly mode?: ThoughtTranslatorMode | undefined;
  readonly view?: ThoughtTranslatorView | undefined;
  readonly translateTitles?: boolean | undefined;
  readonly targetLang?: string | undefined;
  readonly baseUrl?: string | undefined;
  readonly model?: string | undefined;
  readonly apiKey?: string | undefined;
  readonly clearApiKey?: boolean | undefined;
}

export interface PersonalSyncSnapshot {
  readonly ok: true;
  readonly version: number;
  readonly updatedAt: string;
  readonly quickPrompts?: ReadonlyArray<PersonalSyncQuickPrompt> | undefined;
  readonly thoughtTranslator?: PersonalSyncThoughtTranslatorState | undefined;
  readonly assistantReadWatermarks: Readonly<Record<string, number>>;
}

export interface PersonalSyncPatch {
  readonly expectedVersion?: number;
  readonly quickPrompts?: ReadonlyArray<PersonalSyncQuickPrompt> | undefined;
  readonly thoughtTranslator?: PersonalSyncThoughtTranslatorPatch | undefined;
  readonly assistantReadWatermarks?: Readonly<Record<string, number>> | undefined;
}

export interface MergedAssistantReadWatermarksResult {
  readonly mergedVisits: Readonly<Record<string, string>>;
  readonly changedLocal: boolean;
  readonly missingOrNewerForRemote: Readonly<Record<string, number>>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeIsoTimestampToMs(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value <= 8.64e15 && value > 0) {
    return Math.trunc(value);
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed.length === 0) return null;
    const parsed = Date.parse(trimmed);
    return Number.isFinite(parsed) && parsed > 0 ? Math.trunc(parsed) : null;
  }
  return null;
}

export function sanitizeSyncQuickPrompts(
  raw: unknown,
): ReadonlyArray<PersonalSyncQuickPrompt> | undefined {
  if (!Array.isArray(raw)) {
    return undefined;
  }
  const seenIds = new Set<string>();
  const prompts: PersonalSyncQuickPrompt[] = [];
  for (
    let index = 0;
    index < raw.length && prompts.length < PERSONAL_SYNC_MAX_QUICK_PROMPTS;
    index += 1
  ) {
    const entry = raw[index];
    if (!isRecord(entry)) continue;
    const title = typeof entry.title === "string" ? entry.title.trim() : "";
    const content = typeof entry.content === "string" ? entry.content.trim() : "";
    if (
      title.length === 0 ||
      title.length > MAX_QUICK_PROMPT_TITLE_LENGTH ||
      content.length === 0 ||
      content.length > MAX_QUICK_PROMPT_CONTENT_LENGTH
    ) {
      continue;
    }
    const rawId = typeof entry.id === "string" ? entry.id.trim() : "";
    const id =
      rawId.length > 0 && rawId.length <= MAX_QUICK_PROMPT_ID_LENGTH
        ? rawId
        : `custom-prompt-${index + 1}`;
    if (seenIds.has(id)) continue;
    seenIds.add(id);
    const rawTag = typeof entry.tag === "string" ? entry.tag.trim() : "";
    const tag = rawTag.slice(0, MAX_QUICK_PROMPT_TAG_LENGTH);
    prompts.push({ id, title, tag, content });
  }
  return prompts;
}

function sanitizeSyncThoughtTranslator(
  raw: unknown,
): PersonalSyncThoughtTranslatorState | undefined {
  if (!isRecord(raw)) return undefined;
  const mode: ThoughtTranslatorMode | undefined =
    raw.mode === "off" || raw.mode === "machine" || raw.mode === "llm" ? raw.mode : undefined;
  const view: ThoughtTranslatorView | undefined =
    raw.view === "immersive" || raw.view === "bilingual" ? raw.view : undefined;
  const translateTitles =
    typeof raw.translateTitles === "boolean" ? raw.translateTitles : undefined;
  const targetLang =
    typeof raw.targetLang === "string" && raw.targetLang.trim().length > 0
      ? raw.targetLang.trim()
      : undefined;
  const baseUrl = typeof raw.baseUrl === "string" ? raw.baseUrl.trim() : undefined;
  const model = typeof raw.model === "string" ? raw.model.trim() : undefined;
  return Object.freeze({
    ...(mode !== undefined ? { mode } : {}),
    ...(view !== undefined ? { view } : {}),
    ...(translateTitles !== undefined ? { translateTitles } : {}),
    ...(targetLang !== undefined ? { targetLang } : {}),
    ...(baseUrl !== undefined ? { baseUrl } : {}),
    ...(model !== undefined ? { model } : {}),
    hasApiKey: raw.hasApiKey === true,
  });
}

function sanitizeReadWatermarksRecord(raw: unknown): Readonly<Record<string, number>> {
  if (!isRecord(raw)) return Object.freeze({});
  const result: Record<string, number> = Object.create(null);
  for (const [rawKey, rawValue] of Object.entries(raw)) {
    const key = rawKey.trim();
    if (key.length === 0) continue;
    const ms = normalizeIsoTimestampToMs(rawValue);
    if (ms === null) continue;
    const previous = result[key];
    if (previous === undefined || ms > previous) {
      result[key] = ms;
    }
  }
  return Object.freeze(result);
}

export function parsePersonalSyncPayload(raw: unknown): PersonalSyncSnapshot | null {
  if (!isRecord(raw) || raw.ok !== true) return null;
  const version =
    typeof raw.version === "number" && Number.isFinite(raw.version) && raw.version >= 0
      ? Math.trunc(raw.version)
      : 0;
  const updatedAt = typeof raw.updatedAt === "string" ? raw.updatedAt : "";
  const quickPrompts = sanitizeSyncQuickPrompts(raw.quickPrompts);
  const thoughtTranslator = sanitizeSyncThoughtTranslator(raw.thoughtTranslator);
  const assistantReadWatermarks = sanitizeReadWatermarksRecord(raw.assistantReadWatermarks);
  return Object.freeze({
    ok: true,
    version,
    updatedAt,
    ...(quickPrompts !== undefined ? { quickPrompts } : {}),
    ...(thoughtTranslator !== undefined ? { thoughtTranslator } : {}),
    assistantReadWatermarks,
  });
}

function pruneAssistantVisits(visits: Record<string, string>): Readonly<Record<string, string>> {
  const entries = Object.entries(visits);
  if (entries.length <= MAX_PERSISTED_ASSISTANT_VISITS) {
    return Object.freeze({ ...visits });
  }
  entries.sort((left, right) => {
    const rightMs = normalizeIsoTimestampToMs(right[1]) ?? 0;
    const leftMs = normalizeIsoTimestampToMs(left[1]) ?? 0;
    return rightMs - leftMs || left[0].localeCompare(right[0]);
  });
  return Object.freeze(Object.fromEntries(entries.slice(0, MAX_PERSISTED_ASSISTANT_VISITS)));
}

function resolveRemoteWatermarkLocalKey(
  rawKey: string,
  environmentId?: EnvironmentId | null,
): string {
  const trimmed = rawKey.trim();
  if (!trimmed) return "";
  if (trimmed.includes(":")) {
    return trimmed;
  }
  if (environmentId !== undefined && environmentId !== null) {
    return `${environmentId}:${trimmed}`;
  }
  return trimmed;
}

export function mergeAssistantReadWatermarks(
  localVisitsByKey: Readonly<Record<string, string>>,
  remoteWatermarks: Readonly<Record<string, number>>,
  environmentId?: EnvironmentId | null,
): MergedAssistantReadWatermarksResult {
  const next: Record<string, string> = { ...localVisitsByKey };
  const remoteByLocalKey = new Map<string, number>();
  let changedLocal = false;

  for (const [rawKey, rawEpochMs] of Object.entries(remoteWatermarks)) {
    const remoteMs = normalizeIsoTimestampToMs(rawEpochMs);
    if (remoteMs === null) continue;
    const localKey = resolveRemoteWatermarkLocalKey(rawKey, environmentId);
    if (localKey.length === 0) continue;
    const prevRemoteMs = remoteByLocalKey.get(localKey) ?? 0;
    if (remoteMs > prevRemoteMs) {
      remoteByLocalKey.set(localKey, remoteMs);
    }

    const existingIso = next[localKey];
    const existingMs =
      existingIso !== undefined ? (normalizeIsoTimestampToMs(existingIso) ?? 0) : 0;
    if (existingIso === undefined || remoteMs > existingMs) {
      next[localKey] = DateTime.formatIso(DateTime.makeUnsafe(remoteMs));
      changedLocal = true;
    }
  }

  const missingOrNewerForRemote: Record<string, number> = {};
  const envPrefix =
    environmentId !== undefined && environmentId !== null ? `${environmentId}:` : null;
  for (const [key, localIso] of Object.entries(next)) {
    if (envPrefix !== null && !key.startsWith(envPrefix)) {
      continue;
    }
    const localMs = normalizeIsoTimestampToMs(localIso);
    if (localMs === null) continue;
    const remoteMs = remoteByLocalKey.get(key) ?? 0;
    if (localMs > remoteMs) {
      missingOrNewerForRemote[key] = localMs;
    }
  }

  return {
    mergedVisits: changedLocal ? pruneAssistantVisits(next) : localVisitsByKey,
    changedLocal,
    missingOrNewerForRemote: Object.freeze(missingOrNewerForRemote),
  };
}
export function parsePersonalSyncConflict(raw: unknown): PersonalSyncSnapshot | null {
  if (!isRecord(raw) || raw.errorCode !== "version_conflict" || !isRecord(raw.snapshot))
    return null;
  return parsePersonalSyncPayload({ ...raw.snapshot, ok: true });
}

function mergeQuickPromptEdits(
  base: readonly PersonalSyncQuickPrompt[],
  local: readonly PersonalSyncQuickPrompt[],
  remote: readonly PersonalSyncQuickPrompt[],
) {
  const original = new Map(base.map((item) => [item.id, item]));
  const latest = new Map(remote.map((item) => [item.id, item]));
  const result: PersonalSyncQuickPrompt[] = [];
  for (const item of local) {
    const prev = original.get(item.id);
    const edited =
      !prev || prev.title !== item.title || prev.tag !== item.tag || prev.content !== item.content;
    const merged = edited ? item : latest.get(item.id);
    if (merged) result.push(merged);
    latest.delete(item.id);
  }
  for (const item of latest.values()) if (!original.has(item.id)) result.push(item);
  if (result.length > PERSONAL_SYNC_MAX_QUICK_PROMPTS) {
    throw new RangeError(
      `合并后的快捷提示词超过 ${PERSONAL_SYNC_MAX_QUICK_PROMPTS} 条，请整理后重试。`,
    );
  }
  return sanitizeSyncQuickPrompts(result);
}

export function rebasePersonalSyncPatch(
  base: PersonalSyncSnapshot,
  patch: PersonalSyncPatch,
  remote: PersonalSyncSnapshot,
): PersonalSyncPatch {
  const watermarks = Object.entries(patch.assistantReadWatermarks ?? {}).filter(
    ([key, ms]) => Number.isFinite(ms) && ms > (remote.assistantReadWatermarks[key] ?? 0),
  );
  return {
    expectedVersion: remote.version,
    ...(patch.quickPrompts === undefined
      ? {}
      : {
          quickPrompts: mergeQuickPromptEdits(
            base.quickPrompts ?? [],
            patch.quickPrompts,
            remote.quickPrompts ?? [],
          ),
        }),
    ...(patch.thoughtTranslator === undefined
      ? {}
      : { thoughtTranslator: patch.thoughtTranslator }),
    ...(watermarks.length ? { assistantReadWatermarks: Object.fromEntries(watermarks) } : {}),
  };
}
