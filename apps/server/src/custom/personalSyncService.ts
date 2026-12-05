// @effect-diagnostics nodeBuiltinImport:off -- Personal sync persistence and AES-256-GCM API key sealing require Node filesystem, path, and crypto APIs.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import { SECRET_REDACTED } from "../settingsSecrets.ts";

const PERSONAL_SYNC_FILE_NAME = "personal-sync.json";
const PERSONAL_SYNC_ENCRYPTION_KEY_NAME = "personal-sync-encryption-key";
const PERSONAL_SYNC_THOUGHT_API_KEY_NAME = "personal-sync-thought-translator-api-key";
const SEALED_SECRET_MAGIC = Buffer.from("GENC1", "ascii");
const SEALED_SECRET_IV_BYTES = 12;
const SEALED_SECRET_TAG_BYTES = 16;
const SEALED_SECRET_HEADER_BYTES =
  SEALED_SECRET_MAGIC.byteLength + SEALED_SECRET_IV_BYTES + SEALED_SECRET_TAG_BYTES;

const MAX_QUICK_PROMPTS = 200;
const MAX_QUICK_PROMPT_ID_LENGTH = 128;
const MAX_QUICK_PROMPT_TITLE_LENGTH = 120;
const MAX_QUICK_PROMPT_TAG_LENGTH = 64;
const MAX_QUICK_PROMPT_CONTENT_LENGTH = 8_000;
const MAX_TARGET_LANG_LENGTH = 24;
const MAX_BASE_URL_LENGTH = 2_048;
const MAX_MODEL_LENGTH = 256;
const MAX_API_KEY_LENGTH = 4_096;
const MAX_WATERMARK_ENTRIES = 5_000;
const MAX_WATERMARK_KEY_LENGTH = 256;

const TARGET_LANG_RE = /^[A-Za-z0-9_-]+$/u;
const MASKED_PLACEHOLDER_RE = /^[•*]{3,}$/u;

const translatorMode = Schema.Literals(["off", "machine", "llm"]);
const translatorView = Schema.Literals(["immersive", "bilingual"]);
export type PersonalSyncThoughtTranslatorMode = typeof translatorMode.Type;
export type PersonalSyncThoughtTranslatorView = typeof translatorView.Type;

const quickPrompt = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  tag: Schema.String,
  content: Schema.String,
});
export type PersonalSyncQuickPrompt = typeof quickPrompt.Type;

const translatorSettings = Schema.Struct({
  mode: Schema.optional(translatorMode),
  view: Schema.optional(translatorView),
  translateTitles: Schema.optional(Schema.Boolean),
  targetLang: Schema.optional(Schema.String),
  baseUrl: Schema.optional(Schema.String),
  model: Schema.optional(Schema.String),
});
export type PersonalSyncThoughtTranslatorStored = typeof translatorSettings.Type;

const publicTranslator = Schema.Struct({ ...translatorSettings.fields, hasApiKey: Schema.Boolean });
export type PersonalSyncThoughtTranslatorPublic = typeof publicTranslator.Type;

export interface PersonalSyncThoughtTranslatorPatch extends PersonalSyncThoughtTranslatorStored {
  readonly apiKey?: string | undefined;
  readonly clearApiKey?: boolean | undefined;
}

const publicState = Schema.Struct({
  version: Schema.Number,
  updatedAt: Schema.String,
  quickPrompts: Schema.optional(Schema.Array(quickPrompt)),
  thoughtTranslator: Schema.optional(publicTranslator),
  assistantReadWatermarks: Schema.Record(Schema.String, Schema.Number),
});
export type PersonalSyncPublicState = typeof publicState.Type;

export interface PersonalSyncPatchInput {
  readonly expectedVersion?: number;
  readonly quickPrompts?: ReadonlyArray<PersonalSyncQuickPrompt> | undefined;
  readonly thoughtTranslator?: PersonalSyncThoughtTranslatorPatch | undefined;
  readonly assistantReadWatermarks?: Readonly<Record<string, number>> | undefined;
}

export interface PersonalSyncThoughtTranslatorCredentials {
  readonly baseUrl: string;
  readonly model: string;
  readonly apiKey: string;
  readonly hasApiKey: boolean;
}

interface PersistedPersonalSyncRecord {
  readonly version: number;
  readonly updatedAt: string;
  readonly quickPrompts?: ReadonlyArray<PersonalSyncQuickPrompt> | undefined;
  readonly thoughtTranslator?: PersonalSyncThoughtTranslatorStored | undefined;
  readonly assistantReadWatermarks: Record<string, number>;
}

export class PersonalSyncValidationError extends Schema.TaggedError<PersonalSyncValidationError>()(
  "PersonalSyncValidationError",
  {
    message: Schema.String,
  },
) {}

export class PersonalSyncVersionConflict extends Schema.TaggedError<PersonalSyncVersionConflict>()(
  "PersonalSyncVersionConflict",
  { snapshot: publicState },
) {}

export class PersonalSyncPersistenceError extends Schema.TaggedError<PersonalSyncPersistenceError>()(
  "PersonalSyncPersistenceError",
  {
    message: Schema.String,
  },
) {}

export function isRedactedSecretPlaceholder(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed.length === 0) return false;
  return trimmed === SECRET_REDACTED || MASKED_PLACEHOLDER_RE.test(trimmed);
}

export function encryptPersonalSyncSecret(key: Uint8Array, plaintext: string): Uint8Array {
  const iv = NodeCrypto.randomBytes(SEALED_SECRET_IV_BYTES);
  const cipher = NodeCrypto.createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return new Uint8Array(Buffer.concat([SEALED_SECRET_MAGIC, iv, authTag, ciphertext]));
}

export function decryptPersonalSyncSecret(key: Uint8Array, sealed: Uint8Array): string | null {
  if (key.byteLength !== 32 || sealed.byteLength < SEALED_SECRET_HEADER_BYTES) {
    return null;
  }
  const buffer = Buffer.from(sealed.buffer, sealed.byteOffset, sealed.byteLength);
  if (!buffer.subarray(0, SEALED_SECRET_MAGIC.byteLength).equals(SEALED_SECRET_MAGIC)) {
    return null;
  }
  const ivStart = SEALED_SECRET_MAGIC.byteLength;
  const tagStart = ivStart + SEALED_SECRET_IV_BYTES;
  const ciphertextStart = tagStart + SEALED_SECRET_TAG_BYTES;
  const iv = buffer.subarray(ivStart, tagStart);
  const authTag = buffer.subarray(tagStart, ciphertextStart);
  const ciphertext = buffer.subarray(ciphertextStart);
  try {
    const decipher = NodeCrypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString(
      "utf8",
    );
    return decrypted;
  } catch {
    return null;
  }
}

function nowIsoString(): string {
  return DateTime.formatIso(DateTime.nowUnsafe());
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isWindowsRenamePermissionError(error: unknown): boolean {
  if (typeof error !== "object" || error === null || !("code" in error)) {
    return false;
  }
  const code = (error as { readonly code?: unknown }).code;
  return code === "EPERM" || code === "EACCES";
}

async function writeJsonAtomically(filePath: string, payload: unknown): Promise<void> {
  const directory = NodePath.dirname(filePath);
  await NodeFSP.mkdir(directory, { recursive: true });
  const tempPath = `${filePath}.${NodeCrypto.randomBytes(6).toString("hex")}.tmp`;
  const serialized = `${JSON.stringify(payload, null, 2)}\n`;
  await NodeFSP.writeFile(tempPath, serialized, { encoding: "utf8", mode: 0o600 });
  await NodeFSP.chmod(tempPath, 0o600).catch(() => undefined);
  try {
    await NodeFSP.rename(tempPath, filePath);
  } catch (error) {
    await NodeFSP.rm(tempPath, { force: true }).catch(() => undefined);
    // Windows rejects rename-over-target when another handle briefly holds the file.
    if (isWindowsRenamePermissionError(error)) {
      await NodeFSP.writeFile(filePath, serialized, { encoding: "utf8", mode: 0o600 });
      return;
    }
    throw error;
  }
}

function sanitizeStoredQuickPrompts(
  raw: unknown,
): ReadonlyArray<PersonalSyncQuickPrompt> | undefined {
  if (!Array.isArray(raw)) {
    return undefined;
  }
  const seenIds = new Set<string>();
  const prompts: PersonalSyncQuickPrompt[] = [];
  for (let index = 0; index < raw.length && prompts.length < MAX_QUICK_PROMPTS; index += 1) {
    const entry = raw[index];
    if (!isPlainRecord(entry)) continue;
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

function sanitizeStoredThoughtTranslator(
  raw: unknown,
): PersonalSyncThoughtTranslatorStored | undefined {
  if (!isPlainRecord(raw)) {
    return undefined;
  }
  const next: {
    mode?: PersonalSyncThoughtTranslatorMode;
    view?: PersonalSyncThoughtTranslatorView;
    translateTitles?: boolean;
    targetLang?: string;
    baseUrl?: string;
    model?: string;
  } = {};

  if (raw.mode === "off" || raw.mode === "machine" || raw.mode === "llm") {
    next.mode = raw.mode;
  }
  if (raw.view === "immersive" || raw.view === "bilingual") {
    next.view = raw.view;
  }
  if (typeof raw.translateTitles === "boolean") {
    next.translateTitles = raw.translateTitles;
  }
  if (typeof raw.targetLang === "string") {
    const trimmed = raw.targetLang.trim();
    if (
      trimmed.length > 0 &&
      trimmed.length <= MAX_TARGET_LANG_LENGTH &&
      TARGET_LANG_RE.test(trimmed)
    ) {
      next.targetLang = trimmed;
    }
  }
  if (typeof raw.baseUrl === "string") {
    const trimmed = raw.baseUrl.trim();
    if (trimmed.length <= MAX_BASE_URL_LENGTH) {
      next.baseUrl = trimmed;
    }
  }
  if (typeof raw.model === "string") {
    const trimmed = raw.model.trim();
    if (trimmed.length <= MAX_MODEL_LENGTH) {
      next.model = trimmed;
    }
  }

  return Object.keys(next).length > 0 ? next : undefined;
}

function pruneWatermarks(input: Readonly<Record<string, number>>): Record<string, number> {
  const entries = Object.entries(input);
  if (entries.length <= MAX_WATERMARK_ENTRIES) {
    return { ...input };
  }
  entries.sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]));
  return Object.fromEntries(entries.slice(0, MAX_WATERMARK_ENTRIES));
}

function sanitizeStoredWatermarks(raw: unknown): Record<string, number> {
  if (!isPlainRecord(raw)) {
    return {};
  }
  const result: Record<string, number> = {};
  for (const [rawKey, rawValue] of Object.entries(raw)) {
    const key = rawKey.trim();
    if (key.length === 0 || key.length > MAX_WATERMARK_KEY_LENGTH) continue;
    if (typeof rawValue !== "number" || !Number.isFinite(rawValue) || rawValue < 0) continue;
    result[key] = Math.trunc(rawValue);
  }
  return pruneWatermarks(result);
}

export function mergeAssistantReadWatermarks(
  existing: Readonly<Record<string, number>>,
  incoming: Readonly<Record<string, number>>,
): { readonly merged: Record<string, number>; readonly changed: boolean } {
  const merged: Record<string, number> = { ...existing };
  let changed = false;
  for (const [key, value] of Object.entries(incoming)) {
    const current = merged[key];
    const nextValue = current === undefined ? value : Math.max(current, value);
    if (current === undefined || nextValue > current) {
      merged[key] = nextValue;
      changed = true;
    }
  }
  return { merged: pruneWatermarks(merged), changed };
}

export function validatePersonalSyncPatch(
  raw: unknown,
):
  | { readonly ok: true; readonly patch: PersonalSyncPatchInput }
  | { readonly ok: false; readonly message: string } {
  if (!isPlainRecord(raw)) {
    return { ok: false, message: "请求体必须是 JSON 对象。" };
  }

  const { expectedVersion } = raw;
  if (
    expectedVersion !== undefined &&
    (typeof expectedVersion !== "number" ||
      !Number.isSafeInteger(expectedVersion) ||
      expectedVersion < 0)
  ) {
    return { ok: false, message: "expectedVersion 必须是非负整数。" };
  }
  let quickPrompts: ReadonlyArray<PersonalSyncQuickPrompt> | undefined;
  if (raw.quickPrompts !== undefined) {
    if (!Array.isArray(raw.quickPrompts)) {
      return { ok: false, message: "quickPrompts 必须是数组。" };
    }
    if (raw.quickPrompts.length > MAX_QUICK_PROMPTS) {
      return {
        ok: false,
        message: `quickPrompts 数量不能超过 ${MAX_QUICK_PROMPTS} 条。`,
      };
    }
    const seenIds = new Set<string>();
    const normalized: PersonalSyncQuickPrompt[] = [];
    for (let index = 0; index < raw.quickPrompts.length; index += 1) {
      const entry = raw.quickPrompts[index];
      if (!isPlainRecord(entry)) {
        return { ok: false, message: "quickPrompts 中的每一项都必须是对象。" };
      }
      const title = typeof entry.title === "string" ? entry.title.trim() : "";
      const content = typeof entry.content === "string" ? entry.content.trim() : "";
      if (title.length === 0 || content.length === 0) {
        return { ok: false, message: "快捷提示词的标题和内容不能为空。" };
      }
      if (
        title.length > MAX_QUICK_PROMPT_TITLE_LENGTH ||
        content.length > MAX_QUICK_PROMPT_CONTENT_LENGTH
      ) {
        return { ok: false, message: "快捷提示词标题或内容超出长度限制。" };
      }
      if (entry.id !== undefined && typeof entry.id !== "string") {
        return { ok: false, message: "快捷提示词的 id 必须是字符串。" };
      }
      if (entry.tag !== undefined && typeof entry.tag !== "string") {
        return { ok: false, message: "快捷提示词的 tag 必须是字符串。" };
      }
      const rawId = typeof entry.id === "string" ? entry.id.trim() : "";
      if (rawId.length > MAX_QUICK_PROMPT_ID_LENGTH) {
        return { ok: false, message: "快捷提示词的 id 超出长度限制。" };
      }
      const id = rawId.length > 0 ? rawId : `custom-prompt-${index + 1}`;
      if (seenIds.has(id)) continue;
      seenIds.add(id);
      const tag =
        typeof entry.tag === "string" ? entry.tag.trim().slice(0, MAX_QUICK_PROMPT_TAG_LENGTH) : "";
      normalized.push({ id, title, tag, content });
    }
    quickPrompts = normalized;
  }

  let thoughtTranslator: PersonalSyncThoughtTranslatorPatch | undefined;
  if (raw.thoughtTranslator !== undefined) {
    if (!isPlainRecord(raw.thoughtTranslator)) {
      return { ok: false, message: "thoughtTranslator 必须是对象。" };
    }
    const tr = raw.thoughtTranslator;
    const patch: {
      mode?: PersonalSyncThoughtTranslatorMode;
      view?: PersonalSyncThoughtTranslatorView;
      translateTitles?: boolean;
      targetLang?: string;
      baseUrl?: string;
      model?: string;
      apiKey?: string;
      clearApiKey?: boolean;
    } = {};

    if (tr.mode !== undefined) {
      if (tr.mode !== "off" && tr.mode !== "machine" && tr.mode !== "llm") {
        return { ok: false, message: "thoughtTranslator.mode 仅支持 off、machine 或 llm。" };
      }
      patch.mode = tr.mode;
    }
    if (tr.view !== undefined) {
      if (tr.view !== "immersive" && tr.view !== "bilingual") {
        return { ok: false, message: "thoughtTranslator.view 仅支持 immersive 或 bilingual。" };
      }
      patch.view = tr.view;
    }
    if (tr.translateTitles !== undefined) {
      if (typeof tr.translateTitles !== "boolean") {
        return { ok: false, message: "thoughtTranslator.translateTitles 必须是布尔值。" };
      }
      patch.translateTitles = tr.translateTitles;
    }
    if (tr.targetLang !== undefined) {
      if (typeof tr.targetLang !== "string") {
        return { ok: false, message: "thoughtTranslator.targetLang 必须是字符串。" };
      }
      const trimmed = tr.targetLang.trim();
      if (
        trimmed.length === 0 ||
        trimmed.length > MAX_TARGET_LANG_LENGTH ||
        !TARGET_LANG_RE.test(trimmed)
      ) {
        return { ok: false, message: "thoughtTranslator.targetLang 格式无效。" };
      }
      patch.targetLang = trimmed;
    }
    if (tr.baseUrl !== undefined) {
      if (typeof tr.baseUrl !== "string") {
        return { ok: false, message: "thoughtTranslator.baseUrl 必须是字符串。" };
      }
      const trimmed = tr.baseUrl.trim();
      if (trimmed.length > MAX_BASE_URL_LENGTH) {
        return { ok: false, message: "thoughtTranslator.baseUrl 超出长度限制。" };
      }
      patch.baseUrl = trimmed;
    }
    if (tr.model !== undefined) {
      if (typeof tr.model !== "string") {
        return { ok: false, message: "thoughtTranslator.model 必须是字符串。" };
      }
      const trimmed = tr.model.trim();
      if (trimmed.length > MAX_MODEL_LENGTH) {
        return { ok: false, message: "thoughtTranslator.model 超出长度限制。" };
      }
      patch.model = trimmed;
    }
    if (tr.apiKey !== undefined) {
      if (typeof tr.apiKey !== "string") {
        return { ok: false, message: "thoughtTranslator.apiKey 必须是字符串。" };
      }
      const trimmed = tr.apiKey.trim();
      if (trimmed.length > MAX_API_KEY_LENGTH) {
        return { ok: false, message: "thoughtTranslator.apiKey 超出长度限制。" };
      }
      patch.apiKey = trimmed;
    }
    if (tr.clearApiKey !== undefined) {
      if (typeof tr.clearApiKey !== "boolean") {
        return { ok: false, message: "thoughtTranslator.clearApiKey 必须是布尔值。" };
      }
      patch.clearApiKey = tr.clearApiKey;
    }
    thoughtTranslator = patch;
  }

  let assistantReadWatermarks: Record<string, number> | undefined;
  if (raw.assistantReadWatermarks !== undefined) {
    if (!isPlainRecord(raw.assistantReadWatermarks)) {
      return { ok: false, message: "assistantReadWatermarks 必须是键值对象。" };
    }
    const normalized: Record<string, number> = {};
    for (const [rawKey, rawValue] of Object.entries(raw.assistantReadWatermarks)) {
      const key = rawKey.trim();
      if (key.length === 0 || key.length > MAX_WATERMARK_KEY_LENGTH) {
        return { ok: false, message: "assistantReadWatermarks 包含无效键名。" };
      }
      if (typeof rawValue !== "number" || !Number.isFinite(rawValue) || rawValue < 0) {
        return { ok: false, message: "assistantReadWatermarks 的值必须是非负有限数字。" };
      }
      normalized[key] = Math.trunc(rawValue);
    }
    assistantReadWatermarks = normalized;
  }

  return {
    ok: true,
    patch: {
      ...(expectedVersion === undefined ? {} : { expectedVersion }),
      ...(quickPrompts !== undefined ? { quickPrompts } : {}),
      ...(thoughtTranslator !== undefined ? { thoughtTranslator } : {}),
      ...(assistantReadWatermarks !== undefined ? { assistantReadWatermarks } : {}),
    },
  };
}

async function loadStoredPersonalSync(filePath: string): Promise<PersistedPersonalSyncRecord> {
  try {
    const raw = await NodeFSP.readFile(filePath, "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (!isPlainRecord(parsed)) {
      return {
        version: 0,
        updatedAt: nowIsoString(),
        assistantReadWatermarks: {},
      };
    }
    const version =
      typeof parsed.version === "number" && Number.isInteger(parsed.version) && parsed.version >= 0
        ? parsed.version
        : 0;
    const updatedAt =
      typeof parsed.updatedAt === "string" && parsed.updatedAt.trim().length > 0
        ? parsed.updatedAt
        : nowIsoString();
    const quickPrompts = sanitizeStoredQuickPrompts(parsed.quickPrompts);
    const thoughtTranslator = sanitizeStoredThoughtTranslator(parsed.thoughtTranslator);
    const assistantReadWatermarks = sanitizeStoredWatermarks(parsed.assistantReadWatermarks);
    return {
      version,
      updatedAt,
      ...(quickPrompts !== undefined ? { quickPrompts } : {}),
      ...(thoughtTranslator !== undefined ? { thoughtTranslator } : {}),
      assistantReadWatermarks,
    };
  } catch {
    return {
      version: 0,
      updatedAt: nowIsoString(),
      assistantReadWatermarks: {},
    };
  }
}

function quickPromptsEqual(
  left: ReadonlyArray<PersonalSyncQuickPrompt> | undefined,
  right: ReadonlyArray<PersonalSyncQuickPrompt> | undefined,
): boolean {
  if (left === right) return true;
  if (!left || !right || left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index]!;
    const b = right[index]!;
    if (a.id !== b.id || a.title !== b.title || a.tag !== b.tag || a.content !== b.content) {
      return false;
    }
  }
  return true;
}

function thoughtTranslatorEqual(
  left: PersonalSyncThoughtTranslatorStored | undefined,
  right: PersonalSyncThoughtTranslatorStored | undefined,
): boolean {
  if (left === right) return true;
  if (!left || !right) return false;
  return (
    left.mode === right.mode &&
    left.view === right.view &&
    left.translateTitles === right.translateTitles &&
    left.targetLang === right.targetLang &&
    left.baseUrl === right.baseUrl &&
    left.model === right.model
  );
}

function toPublicState(
  record: PersistedPersonalSyncRecord,
  hasApiKey: boolean,
): PersonalSyncPublicState {
  const thoughtTranslator: PersonalSyncThoughtTranslatorPublic | undefined =
    record.thoughtTranslator !== undefined || hasApiKey
      ? {
          ...(record.thoughtTranslator?.mode !== undefined
            ? { mode: record.thoughtTranslator.mode }
            : {}),
          ...(record.thoughtTranslator?.view !== undefined
            ? { view: record.thoughtTranslator.view }
            : {}),
          ...(record.thoughtTranslator?.translateTitles !== undefined
            ? { translateTitles: record.thoughtTranslator.translateTitles }
            : {}),
          ...(record.thoughtTranslator?.targetLang !== undefined
            ? { targetLang: record.thoughtTranslator.targetLang }
            : {}),
          ...(record.thoughtTranslator?.baseUrl !== undefined
            ? { baseUrl: record.thoughtTranslator.baseUrl }
            : {}),
          ...(record.thoughtTranslator?.model !== undefined
            ? { model: record.thoughtTranslator.model }
            : {}),
          hasApiKey,
        }
      : undefined;

  return {
    version: record.version,
    updatedAt: record.updatedAt,
    ...(record.quickPrompts !== undefined
      ? { quickPrompts: record.quickPrompts.map((item) => ({ ...item })) }
      : {}),
    ...(thoughtTranslator !== undefined ? { thoughtTranslator } : {}),
    assistantReadWatermarks: { ...record.assistantReadWatermarks },
  };
}

export class PersonalSyncService extends Context.Service<
  PersonalSyncService,
  {
    readonly getState: Effect.Effect<PersonalSyncPublicState>;
    readonly patchState: (
      input: PersonalSyncPatchInput,
    ) => Effect.Effect<
      PersonalSyncPublicState,
      PersonalSyncValidationError | PersonalSyncPersistenceError | PersonalSyncVersionConflict
    >;
    readonly getThoughtTranslatorCredentials: Effect.Effect<PersonalSyncThoughtTranslatorCredentials>;
  }
>()("t3/custom/personalSyncService") {}

export const makePersonalSyncServiceForDir = Effect.fn("PersonalSyncService.makeForDir")(function* (
  stateDir: string,
) {
  const secretStore = yield* ServerSecretStore.ServerSecretStore;
  const syncFilePath = NodePath.join(stateDir, PERSONAL_SYNC_FILE_NAME);
  const mutationLock = yield* Semaphore.make(1);

  let currentRecord: PersistedPersonalSyncRecord = yield* Effect.promise(() =>
    loadStoredPersonalSync(syncFilePath),
  );

  const loadPersistedApiKey = Effect.gen(function* () {
    const sealedOpt = yield* secretStore
      .get(PERSONAL_SYNC_THOUGHT_API_KEY_NAME)
      .pipe(Effect.orElseSucceed(() => Option.none<Uint8Array>()));
    if (Option.isNone(sealedOpt)) {
      return "";
    }
    const keyOpt = yield* secretStore
      .get(PERSONAL_SYNC_ENCRYPTION_KEY_NAME)
      .pipe(Effect.orElseSucceed(() => Option.none<Uint8Array>()));
    if (Option.isNone(keyOpt)) {
      yield* Effect.logWarning(
        "Personal sync thoughtTranslator encrypted key exists without master encryption key.",
      );
      return "";
    }
    const decrypted = decryptPersonalSyncSecret(keyOpt.value, sealedOpt.value);
    if (decrypted === null) {
      yield* Effect.logWarning("Failed to decrypt stored thoughtTranslator API key.");
      return "";
    }
    return decrypted.trim();
  });

  let cachedApiKey = yield* loadPersistedApiKey;

  const getState: PersonalSyncService["Service"]["getState"] = Effect.sync(() =>
    toPublicState(currentRecord, cachedApiKey.length > 0),
  );

  const getThoughtTranslatorCredentials: PersonalSyncService["Service"]["getThoughtTranslatorCredentials"] =
    Effect.sync(() => ({
      baseUrl: currentRecord.thoughtTranslator?.baseUrl ?? "",
      model: currentRecord.thoughtTranslator?.model ?? "",
      apiKey: cachedApiKey,
      hasApiKey: cachedApiKey.length > 0,
    }));

  const patchState: PersonalSyncService["Service"]["patchState"] = Effect.fn(
    "PersonalSyncService.patchState",
  )(function* (rawInput) {
    const validated = validatePersonalSyncPatch(rawInput);
    if (!validated.ok) {
      return yield* new PersonalSyncValidationError({ message: validated.message });
    }
    const patch = validated.patch;

    return yield* mutationLock.withPermits(1)(
      Effect.gen(function* () {
        if (
          patch.expectedVersion !== undefined &&
          patch.expectedVersion !== currentRecord.version
        ) {
          return yield* new PersonalSyncVersionConflict({
            snapshot: toPublicState(currentRecord, cachedApiKey.length > 0),
          });
        }
        let stateChanged = false;
        let nextQuickPrompts = currentRecord.quickPrompts;
        if (patch.quickPrompts !== undefined) {
          if (!quickPromptsEqual(currentRecord.quickPrompts, patch.quickPrompts)) {
            nextQuickPrompts = patch.quickPrompts;
            stateChanged = true;
          }
        }

        let nextThoughtTranslator = currentRecord.thoughtTranslator;
        let nextApiKey = cachedApiKey;
        let secretAction: "none" | "set" | "clear" = "none";

        if (patch.thoughtTranslator !== undefined) {
          const incoming = patch.thoughtTranslator;
          const mergedTranslator: PersonalSyncThoughtTranslatorStored = {
            ...currentRecord.thoughtTranslator,
            ...(incoming.mode !== undefined ? { mode: incoming.mode } : {}),
            ...(incoming.view !== undefined ? { view: incoming.view } : {}),
            ...(incoming.translateTitles !== undefined
              ? { translateTitles: incoming.translateTitles }
              : {}),
            ...(incoming.targetLang !== undefined ? { targetLang: incoming.targetLang } : {}),
            ...(incoming.baseUrl !== undefined ? { baseUrl: incoming.baseUrl } : {}),
            ...(incoming.model !== undefined ? { model: incoming.model } : {}),
          };

          if (
            Object.keys(mergedTranslator).length > 0 &&
            !thoughtTranslatorEqual(currentRecord.thoughtTranslator, mergedTranslator)
          ) {
            nextThoughtTranslator = mergedTranslator;
            stateChanged = true;
          }

          if (incoming.clearApiKey === true) {
            if (cachedApiKey.length > 0) {
              nextApiKey = "";
              secretAction = "clear";
              stateChanged = true;
            }
          } else if (
            incoming.apiKey !== undefined &&
            incoming.apiKey.length > 0 &&
            !isRedactedSecretPlaceholder(incoming.apiKey)
          ) {
            if (incoming.apiKey !== cachedApiKey) {
              nextApiKey = incoming.apiKey;
              secretAction = "set";
              stateChanged = true;
            }
          }
        }

        let nextWatermarks = currentRecord.assistantReadWatermarks;
        if (patch.assistantReadWatermarks !== undefined) {
          const mergedResult = mergeAssistantReadWatermarks(
            currentRecord.assistantReadWatermarks,
            patch.assistantReadWatermarks,
          );
          if (mergedResult.changed) {
            nextWatermarks = mergedResult.merged;
            stateChanged = true;
          }
        }

        if (!stateChanged) {
          return toPublicState(currentRecord, cachedApiKey.length > 0);
        }

        if (secretAction === "clear") {
          yield* secretStore.remove(PERSONAL_SYNC_THOUGHT_API_KEY_NAME).pipe(
            Effect.mapError(
              () =>
                new PersonalSyncPersistenceError({
                  message: "清除服务端托管的翻译密钥失败。",
                }),
            ),
          );
        } else if (secretAction === "set") {
          const masterKey = yield* secretStore
            .getOrCreateRandom(PERSONAL_SYNC_ENCRYPTION_KEY_NAME, 32)
            .pipe(
              Effect.mapError(
                () =>
                  new PersonalSyncPersistenceError({
                    message: "获取服务端加密主密钥失败。",
                  }),
              ),
            );
          const sealed = encryptPersonalSyncSecret(masterKey, nextApiKey);
          yield* secretStore.set(PERSONAL_SYNC_THOUGHT_API_KEY_NAME, sealed).pipe(
            Effect.mapError(
              () =>
                new PersonalSyncPersistenceError({
                  message: "保存服务端加密翻译密钥失败。",
                }),
            ),
          );
        }

        const nextRecord: PersistedPersonalSyncRecord = {
          version: currentRecord.version + 1,
          updatedAt: DateTime.formatIso(yield* DateTime.now),
          ...(nextQuickPrompts !== undefined ? { quickPrompts: nextQuickPrompts } : {}),
          ...(nextThoughtTranslator !== undefined
            ? { thoughtTranslator: nextThoughtTranslator }
            : {}),
          assistantReadWatermarks: nextWatermarks,
        };

        yield* Effect.tryPromise({
          try: () => writeJsonAtomically(syncFilePath, nextRecord),
          catch: () =>
            new PersonalSyncPersistenceError({
              message: "保存个人同步配置失败。",
            }),
        });

        currentRecord = nextRecord;
        cachedApiKey = nextApiKey;
        return toPublicState(currentRecord, cachedApiKey.length > 0);
      }),
    );
  });

  return PersonalSyncService.of({
    getState,
    patchState,
    getThoughtTranslatorCredentials,
  });
});

const makePersonalSyncService = Effect.fn("PersonalSyncService.make")(function* () {
  const config = yield* ServerConfig.ServerConfig;
  return yield* makePersonalSyncServiceForDir(config.stateDir);
});

export const layer = Layer.effect(PersonalSyncService, makePersonalSyncService());
