import {
  PHONE_LOCAL_PROVIDER_PROTOCOLS,
  type ChatAttachment,
  type ModelSelection,
  type PhoneLocalProviderProtocol,
  type ProviderInteractionMode,
  type RuntimeMode,
} from "@t3tools/contracts";
import type { SQLiteDatabase } from "expo-sqlite";
import { msg } from "gt-react-native";

import { m } from "../../i18n/messages";
import { deleteLocalAttachments } from "./phoneLocalAttachments";
import type { QueuedLocalDispatch } from "./phoneLocalProjection";

const DATABASE_NAME = "glimmer-phone-local.db";
const SECURE_STORE_KEY_PREFIX = "glimmer.phone-local.provider.";

export interface LocalProviderRecord {
  readonly id: string;
  readonly name: string;
  readonly protocol: PhoneLocalProviderProtocol;
  readonly baseUrl: string;
  readonly models: ReadonlyArray<string>;
  readonly enabled: boolean;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly hasApiKey: boolean;
  readonly apiKeyOrigin: string | null;
}

export function normalizeProviderOrigin(baseUrl: string): string | null {
  const trimmed = baseUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.origin.toLowerCase();
    }
    return `${parsed.protocol.toLowerCase()}//${parsed.host.toLowerCase()}`;
  } catch {
    const hostLike = trimmed
      .replace(/^[a-z]+:\/\//iu, "")
      .split(/[/?#]/u)[0]
      ?.trim()
      .toLowerCase();
    return hostLike && hostLike.length > 0 ? hostLike : null;
  }
}

export interface UpsertLocalProviderInput {
  readonly id?: string | undefined;
  readonly name: string;
  readonly protocol: PhoneLocalProviderProtocol;
  readonly baseUrl: string;
  readonly models: ReadonlyArray<string>;
  readonly enabled: boolean;
  readonly apiKey?: string | null | undefined;
}

export interface LocalThreadRecord {
  readonly id: string;
  readonly title: string;
  readonly modelSelection: ModelSelection | null;
  readonly runtimeMode?: RuntimeMode | undefined;
  readonly interactionMode?: ProviderInteractionMode | undefined;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly archivedAt: string | null;
  readonly pinned: boolean;
}

export interface LocalToolCallRecord {
  readonly id: string;
  readonly name: string;
  readonly input: unknown;
  readonly output?: unknown;
  readonly status: "running" | "completed" | "failed" | "interrupted";
  readonly startedAt: string;
  readonly completedAt?: string | null | undefined;
}

export interface LocalAssistantRoundSegment {
  readonly messageId?: string | undefined;
  readonly reasoning: string;
  readonly text: string;
  readonly toolCalls: ReadonlyArray<LocalToolCallRecord>;
  readonly phase?: "commentary" | "partial_answer" | "final_answer" | undefined;
  readonly status?: "completed" | "failed" | "interrupted" | undefined;
  readonly createdAt?: string | undefined;
}

export interface LocalMessageRecord {
  readonly id: string;
  readonly threadId: string;
  readonly role: "user" | "assistant" | "system";
  readonly text: string;
  readonly reasoning: string;
  readonly toolCalls: ReadonlyArray<LocalToolCallRecord>;
  readonly attachments?: ReadonlyArray<ChatAttachment> | undefined;
  readonly segments?: ReadonlyArray<LocalAssistantRoundSegment> | undefined;
  readonly createdAt: string;
  readonly sequence: number;
}

type ProviderRow = {
  readonly id: string;
  readonly name: string;
  readonly protocol: string;
  readonly base_url: string;
  readonly models_json: string;
  readonly enabled: number;
  readonly created_at: string;
  readonly updated_at: string;
  readonly api_key_origin: string | null;
};

type ThreadRow = {
  readonly id: string;
  readonly title: string;
  readonly model_selection_json: string | null;
  readonly runtime_mode?: string | null;
  readonly interaction_mode?: string | null;
  readonly created_at: string;
  readonly updated_at: string;
  readonly archived_at: string | null;
  readonly pinned: number;
};

type MessageRow = {
  readonly id: string;
  readonly thread_id: string;
  readonly role: string;
  readonly text: string;
  readonly reasoning: string;
  readonly tool_calls_json: string;
  readonly attachments_json?: string | null;
  readonly segments_json?: string | null;
  readonly created_at: string;
  readonly sequence: number;
};

const VALID_PROTOCOLS = new Set<string>(PHONE_LOCAL_PROVIDER_PROTOCOLS);
const VALID_RUNTIME_MODES = new Set<string>([
  "approval-required",
  "auto-accept-edits",
  "auto",
  "full-access",
]);
const VALID_INTERACTION_MODES = new Set<string>(["default", "plan"]);

function normalizeProtocol(value: string): PhoneLocalProviderProtocol {
  return VALID_PROTOCOLS.has(value) ? (value as PhoneLocalProviderProtocol) : "openai-compatible";
}

function normalizeRuntimeMode(value: string | null | undefined): RuntimeMode {
  return value && VALID_RUNTIME_MODES.has(value) ? (value as RuntimeMode) : "full-access";
}

function normalizeInteractionMode(value: string | null | undefined): ProviderInteractionMode {
  return value && VALID_INTERACTION_MODES.has(value)
    ? (value as ProviderInteractionMode)
    : "default";
}

function sanitizeProviderKeySegment(id: string): string {
  return id.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 80) || "default";
}

function providerApiKeyStorageKey(id: string): string {
  return `${SECURE_STORE_KEY_PREFIX}${sanitizeProviderKeySegment(id)}.apiKey`;
}

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function normalizeModelList(models: ReadonlyArray<string>): ReadonlyArray<string> {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of models) {
    const trimmed = raw.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

// In-memory fallback used when expo-sqlite or expo-secure-store is unavailable (Node unit tests).
const memoryKv = new Map<string, string>();
const memoryProviders = new Map<string, LocalProviderRecord>();
const memoryThreads = new Map<string, LocalThreadRecord>();
const memoryMessages = new Map<string, LocalMessageRecord[]>();
const memoryApiKeys = new Map<string, string>();
const memoryQueues = new Map<string, readonly QueuedLocalDispatch[]>();

let dbPromise: Promise<SQLiteDatabase | null> | null = null;
let databaseOverrideForTests: SQLiteDatabase | null = null;
let providersHydrated = false;
let cachedProvidersSnapshot: ReadonlyArray<LocalProviderRecord> = Object.freeze([]);
const providerListeners = new Set<() => void>();

export function __setDatabaseOverrideForTests(override: SQLiteDatabase | null): void {
  databaseOverrideForTests = override;
  dbPromise = null;
}

function emitProvidersChanged(next: ReadonlyArray<LocalProviderRecord>): void {
  cachedProvidersSnapshot = Object.freeze([...next]);
  for (const listener of providerListeners) {
    listener();
  }
}

async function openDatabase(): Promise<SQLiteDatabase | null> {
  if (databaseOverrideForTests !== null) return databaseOverrideForTests;
  if (dbPromise !== null) return dbPromise;
  dbPromise = (async () => {
    try {
      const SQLite = await import("expo-sqlite");
      if (typeof SQLite.openDatabaseAsync !== "function") return null;
      const db = await SQLite.openDatabaseAsync(DATABASE_NAME);
      await db.execAsync(`
        PRAGMA journal_mode = WAL;
        PRAGMA foreign_keys = ON;
        CREATE TABLE IF NOT EXISTS kv_store (
          key TEXT PRIMARY KEY NOT NULL,
          value_json TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS local_providers (
          id TEXT PRIMARY KEY NOT NULL,
          name TEXT NOT NULL,
          protocol TEXT NOT NULL,
          base_url TEXT NOT NULL,
          models_json TEXT NOT NULL,
          enabled INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          api_key_origin TEXT
        );
        CREATE TABLE IF NOT EXISTS local_threads (
          id TEXT PRIMARY KEY NOT NULL,
          title TEXT NOT NULL,
          model_selection_json TEXT,
          runtime_mode TEXT NOT NULL DEFAULT 'full-access',
          interaction_mode TEXT NOT NULL DEFAULT 'default',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          archived_at TEXT,
          pinned INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS local_messages (
          id TEXT PRIMARY KEY NOT NULL,
          thread_id TEXT NOT NULL,
          role TEXT NOT NULL,
          text TEXT NOT NULL,
          reasoning TEXT NOT NULL DEFAULT '',
          tool_calls_json TEXT NOT NULL DEFAULT '[]',
          attachments_json TEXT NOT NULL DEFAULT '[]',
          segments_json TEXT,
          created_at TEXT NOT NULL,
          sequence INTEGER NOT NULL,
          FOREIGN KEY (thread_id) REFERENCES local_threads(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS local_messages_thread_seq
          ON local_messages (thread_id, sequence ASC);
        CREATE TABLE IF NOT EXISTS local_queued_dispatches (
          thread_id TEXT NOT NULL REFERENCES local_threads(id) ON DELETE CASCADE,
          message_id TEXT NOT NULL,
          position INTEGER NOT NULL,
          dispatch_json TEXT NOT NULL,
          PRIMARY KEY (thread_id, message_id)
        );
        CREATE TRIGGER IF NOT EXISTS consume_local_dispatch
          AFTER INSERT ON local_messages WHEN NEW.role = 'user'
          BEGIN
            DELETE FROM local_queued_dispatches
              WHERE thread_id = NEW.thread_id AND message_id = NEW.id;
          END;
      `);
      for (const migration of [
        "ALTER TABLE local_providers ADD COLUMN api_key_origin TEXT;",
        "ALTER TABLE local_threads ADD COLUMN runtime_mode TEXT NOT NULL DEFAULT 'full-access';",
        "ALTER TABLE local_threads ADD COLUMN interaction_mode TEXT NOT NULL DEFAULT 'default';",
        "ALTER TABLE local_messages ADD COLUMN attachments_json TEXT NOT NULL DEFAULT '[]';",
        "ALTER TABLE local_messages ADD COLUMN segments_json TEXT;",
      ]) {
        try {
          await db.execAsync(migration);
        } catch {
          // Column already exists on fresh or migrated databases.
        }
      }
      return db;
    } catch {
      return null;
    }
  })();
  return dbPromise;
}

interface SecureStoreLike {
  readonly getItemAsync?: (key: string) => Promise<string | null>;
  readonly setItemAsync?: (key: string, value: string) => Promise<void>;
  readonly deleteItemAsync?: (key: string) => Promise<void>;
}

let secureStoreOverrideForTests: SecureStoreLike | null = null;

export function __setSecureStoreOverrideForTests(override: SecureStoreLike | null): void {
  secureStoreOverrideForTests = override;
}

async function loadSecureStore(): Promise<SecureStoreLike | null> {
  if (secureStoreOverrideForTests !== null) {
    return secureStoreOverrideForTests;
  }
  try {
    const mod = await import("expo-secure-store");
    if (
      mod &&
      typeof mod.getItemAsync === "function" &&
      typeof mod.setItemAsync === "function" &&
      typeof mod.deleteItemAsync === "function"
    ) {
      return mod;
    }
    return null;
  } catch {
    return null;
  }
}

export async function getLocalProviderApiKey(providerId: string): Promise<string | null> {
  const storageKey = providerApiKeyStorageKey(providerId);
  const store = await loadSecureStore();
  if (store?.getItemAsync) {
    try {
      const stored = await store.getItemAsync(storageKey);
      if (stored !== null) return stored;
    } catch {
      // Fall through to memory cache if keychain read is temporarily locked.
    }
  }
  return memoryApiKeys.get(storageKey) ?? null;
}

export async function readLocalProviderApiKeyStrict(providerId: string): Promise<string | null> {
  const storageKey = providerApiKeyStorageKey(providerId);
  const store = await loadSecureStore();
  if (store?.getItemAsync) {
    const stored = await store.getItemAsync(storageKey);
    if (stored !== null) return stored;
  }
  return memoryApiKeys.get(storageKey) ?? null;
}

export async function setLocalProviderApiKey(
  providerId: string,
  apiKey: string | null | undefined,
): Promise<void> {
  const storageKey = providerApiKeyStorageKey(providerId);
  const trimmed = typeof apiKey === "string" ? apiKey.trim() : "";
  const store = await loadSecureStore();
  if (trimmed.length === 0) {
    if (store?.deleteItemAsync) {
      await store.deleteItemAsync(storageKey);
    }
    memoryApiKeys.delete(storageKey);
    return;
  }
  if (store?.setItemAsync) {
    await store.setItemAsync(storageKey, trimmed);
  }
  memoryApiKeys.set(storageKey, trimmed);
}

export async function kvGet<T>(key: string): Promise<T | null> {
  const db = await openDatabase();
  if (db) {
    try {
      const row = await db.getFirstAsync<{ readonly value_json: string }>(
        "SELECT value_json FROM kv_store WHERE key = ?",
        key,
      );
      if (row) {
        return safeJsonParse<T | null>(row.value_json, null);
      }
      return null;
    } catch {
      // Fall through to memory map.
    }
  }
  const raw = memoryKv.get(key);
  return raw !== undefined ? safeJsonParse<T | null>(raw, null) : null;
}

export async function kvSet(key: string, value: unknown): Promise<void> {
  const serialized = JSON.stringify(value);
  const now = new Date().toISOString();
  memoryKv.set(key, serialized);
  const db = await openDatabase();
  if (db) {
    try {
      await db.runAsync(
        `INSERT INTO kv_store (key, value_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT (key) DO UPDATE SET
           value_json = excluded.value_json,
           updated_at = excluded.updated_at`,
        key,
        serialized,
        now,
      );
    } catch {
      // Keep in-memory value on transient SQLite failure.
    }
  }
}

export async function listLocalProviders(): Promise<ReadonlyArray<LocalProviderRecord>> {
  const db = await openDatabase();
  let providers: LocalProviderRecord[];
  if (db) {
    try {
      const rows = await db.getAllAsync<ProviderRow>(
        "SELECT id, name, protocol, base_url, models_json, enabled, created_at, updated_at, api_key_origin FROM local_providers ORDER BY created_at ASC",
      );
      providers = await Promise.all(
        rows.map(async (row): Promise<LocalProviderRecord> => {
          const parsedModels = safeJsonParse<unknown>(row.models_json, []);
          const models = Array.isArray(parsedModels)
            ? normalizeModelList(
                parsedModels.filter((item): item is string => typeof item === "string"),
              )
            : [];
          const apiKey = await getLocalProviderApiKey(row.id);
          const hasApiKey = Boolean(apiKey && apiKey.trim().length > 0);
          return {
            id: row.id,
            name: row.name,
            protocol: normalizeProtocol(row.protocol),
            baseUrl: row.base_url,
            models,
            enabled: row.enabled !== 0,
            createdAt: row.created_at,
            updatedAt: row.updated_at,
            hasApiKey,
            apiKeyOrigin: hasApiKey
              ? (row.api_key_origin ?? normalizeProviderOrigin(row.base_url))
              : null,
          };
        }),
      );
      memoryProviders.clear();
      for (const provider of providers) {
        memoryProviders.set(provider.id, provider);
      }
      emitProvidersChanged(providers);
      return providers;
    } catch {
      // Fallback to in-memory store.
    }
  }
  providers = [...memoryProviders.values()].sort((left, right) =>
    left.createdAt.localeCompare(right.createdAt),
  );
  emitProvidersChanged(providers);
  return providers;
}

export function getLocalProvidersSnapshot(): ReadonlyArray<LocalProviderRecord> {
  return cachedProvidersSnapshot;
}

export function subscribeLocalProviders(listener: () => void): () => void {
  providerListeners.add(listener);
  if (!providersHydrated) {
    providersHydrated = true;
    void listLocalProviders();
  }
  return () => {
    providerListeners.delete(listener);
  };
}

export async function upsertLocalProvider(
  input: UpsertLocalProviderInput,
): Promise<LocalProviderRecord> {
  const now = new Date().toISOString();
  const id =
    input.id && input.id.trim().length > 0
      ? sanitizeProviderKeySegment(input.id.trim())
      : `lp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const existing = memoryProviders.get(id);
  const createdAt = existing?.createdAt ?? now;
  const models = normalizeModelList(input.models);
  const baseUrl = input.baseUrl.trim().replace(/\/+$/u, "");
  const name = input.name.trim() || "Local API";
  const nextOrigin = normalizeProviderOrigin(baseUrl);
  const existingOrigin = existing
    ? (existing.apiKeyOrigin ?? normalizeProviderOrigin(existing.baseUrl))
    : null;

  if (
    existing?.hasApiKey &&
    input.apiKey === undefined &&
    existingOrigin !== null &&
    existingOrigin !== nextOrigin
  ) {
    throw new Error(
      m(msg("Base URL domain changed. Re-enter the API Key for security before saving.")),
    );
  }

  const previousApiKey = input.apiKey !== undefined ? await getLocalProviderApiKey(id) : undefined;
  if (input.apiKey !== undefined) {
    await setLocalProviderApiKey(id, input.apiKey);
  }
  const storedKey = await getLocalProviderApiKey(id);
  const hasApiKey = Boolean(storedKey && storedKey.trim().length > 0);
  const apiKeyOrigin = hasApiKey
    ? input.apiKey !== undefined
      ? nextOrigin
      : (existingOrigin ?? nextOrigin)
    : null;

  const record: LocalProviderRecord = {
    id,
    name,
    protocol: input.protocol,
    baseUrl,
    models,
    enabled: input.enabled,
    createdAt,
    updatedAt: now,
    hasApiKey,
    apiKeyOrigin,
  };

  const db = await openDatabase();
  if (db) {
    try {
      await db.runAsync(
        `INSERT INTO local_providers
          (id, name, protocol, base_url, models_json, enabled, created_at, updated_at, api_key_origin)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET
           name = excluded.name,
           protocol = excluded.protocol,
           base_url = excluded.base_url,
           models_json = excluded.models_json,
           enabled = excluded.enabled,
           updated_at = excluded.updated_at,
           api_key_origin = excluded.api_key_origin`,
        record.id,
        record.name,
        record.protocol,
        record.baseUrl,
        JSON.stringify(record.models),
        record.enabled ? 1 : 0,
        record.createdAt,
        record.updatedAt,
        record.apiKeyOrigin,
      );
    } catch (error) {
      if (input.apiKey !== undefined) {
        try {
          await setLocalProviderApiKey(id, previousApiKey ?? null);
        } catch {
          // Best-effort rollback of SecureStore key when SQLite persistence fails.
        }
      }
      throw error;
    }
  }

  memoryProviders.set(id, record);
  emitProvidersChanged(
    [...memoryProviders.values()].sort((left, right) =>
      left.createdAt.localeCompare(right.createdAt),
    ),
  );
  return record;
}

export async function deleteLocalProvider(providerId: string): Promise<void> {
  const db = await openDatabase();
  if (db) {
    await db.runAsync("DELETE FROM local_providers WHERE id = ?", providerId);
  }
  memoryProviders.delete(providerId);
  await setLocalProviderApiKey(providerId, null);
  emitProvidersChanged(
    [...memoryProviders.values()].sort((left, right) =>
      left.createdAt.localeCompare(right.createdAt),
    ),
  );
}

export async function listLocalThreads(): Promise<ReadonlyArray<LocalThreadRecord>> {
  const db = await openDatabase();
  if (db) {
    try {
      const rows = await db.getAllAsync<ThreadRow>(
        "SELECT id, title, model_selection_json, runtime_mode, interaction_mode, created_at, updated_at, archived_at, pinned FROM local_threads ORDER BY updated_at DESC",
      );
      const records = rows.map((row): LocalThreadRecord => ({
        id: row.id,
        title: row.title,
        modelSelection: safeJsonParse<ModelSelection | null>(row.model_selection_json, null),
        runtimeMode: normalizeRuntimeMode(row.runtime_mode),
        interactionMode: normalizeInteractionMode(row.interaction_mode),
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        archivedAt: row.archived_at,
        pinned: row.pinned !== 0,
      }));
      memoryThreads.clear();
      for (const record of records) {
        memoryThreads.set(record.id, record);
      }
      return records;
    } catch {
      // Fall through.
    }
  }
  return [...memoryThreads.values()].sort((left, right) =>
    right.updatedAt.localeCompare(left.updatedAt),
  );
}

export async function saveLocalThread(thread: LocalThreadRecord): Promise<void> {
  const normalized: LocalThreadRecord = {
    ...thread,
    runtimeMode: normalizeRuntimeMode(thread.runtimeMode),
    interactionMode: normalizeInteractionMode(thread.interactionMode),
  };
  memoryThreads.set(normalized.id, normalized);
  const db = await openDatabase();
  if (db) {
    try {
      await db.runAsync(
        `INSERT INTO local_threads
          (id, title, model_selection_json, runtime_mode, interaction_mode, created_at, updated_at, archived_at, pinned)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET
           title = excluded.title,
           model_selection_json = excluded.model_selection_json,
           runtime_mode = excluded.runtime_mode,
           interaction_mode = excluded.interaction_mode,
           updated_at = excluded.updated_at,
           archived_at = excluded.archived_at,
           pinned = excluded.pinned`,
        normalized.id,
        normalized.title,
        normalized.modelSelection ? JSON.stringify(normalized.modelSelection) : null,
        normalized.runtimeMode ?? "full-access",
        normalized.interactionMode ?? "default",
        normalized.createdAt,
        normalized.updatedAt,
        normalized.archivedAt,
        normalized.pinned ? 1 : 0,
      );
    } catch {
      // Ignore SQLite error.
    }
  }
}

function parseAttachmentsJson(raw: string | null | undefined): ReadonlyArray<ChatAttachment> {
  const parsed = safeJsonParse<unknown>(raw, []);
  if (!Array.isArray(parsed)) return [];
  return parsed.filter(
    (entry): entry is ChatAttachment =>
      entry !== null &&
      typeof entry === "object" &&
      typeof (entry as { readonly id?: unknown }).id === "string" &&
      typeof (entry as { readonly type?: unknown }).type === "string",
  );
}

function parseSegmentsJson(
  raw: string | null | undefined,
): ReadonlyArray<LocalAssistantRoundSegment> | undefined {
  if (!raw) return undefined;
  const parsed = safeJsonParse<unknown>(raw, null);
  if (!Array.isArray(parsed) || parsed.length === 0) return undefined;
  const normalized: LocalAssistantRoundSegment[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const candidate = item as Record<string, unknown>;
    const toolCalls = Array.isArray(candidate.toolCalls)
      ? (candidate.toolCalls as ReadonlyArray<LocalToolCallRecord>)
      : [];
    const phase =
      candidate.phase === "commentary" ||
      candidate.phase === "partial_answer" ||
      candidate.phase === "final_answer"
        ? candidate.phase
        : undefined;
    const status =
      candidate.status === "completed" ||
      candidate.status === "failed" ||
      candidate.status === "interrupted"
        ? candidate.status
        : undefined;
    normalized.push({
      ...(typeof candidate.messageId === "string" && candidate.messageId.length > 0
        ? { messageId: candidate.messageId }
        : {}),
      reasoning: typeof candidate.reasoning === "string" ? candidate.reasoning : "",
      text: typeof candidate.text === "string" ? candidate.text : "",
      toolCalls,
      ...(phase ? { phase } : {}),
      ...(status ? { status } : {}),
      ...(typeof candidate.createdAt === "string" ? { createdAt: candidate.createdAt } : {}),
    });
  }
  return normalized.length > 0 ? normalized : undefined;
}

// Keep acknowledged messages durable until their actual user-message insert commits.
// The SQLite trigger consumes that entry in the very same transaction.
export async function saveLocalDispatchQueue(
  threadId: string,
  queue: readonly QueuedLocalDispatch[],
): Promise<void> {
  const db = await openDatabase();
  if (db) {
    const replace = async (tx: SQLiteDatabase) => {
      await tx.runAsync("DELETE FROM local_queued_dispatches WHERE thread_id = ?", threadId);
      for (const [index, entry] of queue.entries()) {
        await tx.runAsync(
          `INSERT INTO local_queued_dispatches (thread_id,message_id,position,dispatch_json)
           SELECT ?,?,?,? WHERE NOT EXISTS (
             SELECT 1 FROM local_messages WHERE thread_id = ? AND id = ?
           )`,
          threadId,
          entry.messageId,
          index,
          JSON.stringify(entry),
          threadId,
          entry.messageId,
        );
      }
    };
    if (typeof db.withExclusiveTransactionAsync === "function") {
      await db.withExclusiveTransactionAsync(replace);
    } else {
      await db.withTransactionAsync(() => replace(db));
    }
  } else if (typeof navigator !== "undefined" && navigator.product === "ReactNative") {
    throw new Error("Phone local queue storage unavailable");
  }
  memoryQueues.set(threadId, [...queue]);
}

export async function readLocalDispatchQueue(threadId: string): Promise<QueuedLocalDispatch[]> {
  const db = await openDatabase();
  if (!db) return [...(memoryQueues.get(threadId) ?? [])];
  const rows = await db.getAllAsync<{ dispatch_json: string }>(
    "SELECT dispatch_json FROM local_queued_dispatches WHERE thread_id = ? ORDER BY position",
    threadId,
  );
  return rows.map((row) => JSON.parse(row.dispatch_json) as QueuedLocalDispatch);
}

export async function deleteLocalThread(
  threadId: string,
  additionalIds?: Iterable<string>,
): Promise<void> {
  const attachmentIds = new Set<string>(additionalIds);
  for (const msg of memoryMessages.get(threadId) ?? []) {
    for (const att of msg.attachments ?? []) {
      if (att.id) attachmentIds.add(att.id);
    }
  }
  const db = await openDatabase();
  if (db) {
    if (typeof db.getAllAsync === "function") {
      try {
        const rows = await db.getAllAsync<{ readonly attachments_json?: string | null }>(
          "SELECT attachments_json FROM local_messages WHERE thread_id = ?",
          threadId,
        );
        for (const row of rows) {
          for (const att of parseAttachmentsJson(row.attachments_json)) {
            if (att.id) attachmentIds.add(att.id);
          }
        }
      } catch {
        // Ignore if database does not yet have attachments_json or query fails.
      }
    }
    if (attachmentIds.size > 0) {
      // Cold threads are intentionally not present in memory. If this query
      // fails, keep their files rather than guessing they are unreferenced.
      try {
        const rows = await db.getAllAsync<{ attachments_json: string }>(
          `SELECT attachments_json FROM local_messages
           WHERE thread_id <> ? AND attachments_json <> '[]'
           UNION ALL SELECT json_extract(dispatch_json, '$.attachments') AS attachments_json
           FROM local_queued_dispatches WHERE thread_id <> ?`,
          threadId,
          threadId,
        );
        for (const row of rows) {
          for (const att of parseAttachmentsJson(row.attachments_json))
            attachmentIds.delete(att.id);
        }
      } catch {
        attachmentIds.clear();
      }
    }
    const remove = async (tx: SQLiteDatabase) => {
      // Exclusive transactions may use a separate connection with foreign_keys off.
      await tx.runAsync("DELETE FROM local_queued_dispatches WHERE thread_id = ?", threadId);
      await tx.runAsync("DELETE FROM local_messages WHERE thread_id = ?", threadId);
      await tx.runAsync("DELETE FROM local_threads WHERE id = ?", threadId);
    };
    if (typeof db.withExclusiveTransactionAsync === "function") {
      await db.withExclusiveTransactionAsync(remove);
    } else if (typeof db.withTransactionAsync === "function") {
      await db.withTransactionAsync(() => remove(db));
    } else {
      await db.execAsync("BEGIN IMMEDIATE;");
      try {
        await remove(db);
        await db.execAsync("COMMIT;");
      } catch (error) {
        try {
          await db.execAsync("ROLLBACK;");
        } catch {
          // Ignore rollback failure.
        }
        throw error;
      }
    }
  }
  if (!db && typeof navigator !== "undefined" && navigator.product === "ReactNative") {
    throw new Error("Phone local storage unavailable");
  }
  memoryThreads.delete(threadId);
  memoryMessages.delete(threadId);
  memoryQueues.delete(threadId);
  for (const otherQueue of memoryQueues.values()) {
    for (const dispatch of otherQueue) {
      for (const att of dispatch.attachments) attachmentIds.delete(att.id);
    }
  }
  if (attachmentIds.size > 0) {
    for (const otherMessages of memoryMessages.values()) {
      for (const msg of otherMessages) {
        for (const att of msg.attachments ?? []) {
          attachmentIds.delete(att.id);
        }
      }
    }
    if (attachmentIds.size > 0) {
      deleteLocalAttachments(attachmentIds);
    }
  }
}

/** Read at most two small preview records per thread, without tools or attachment bodies. */
export async function listLocalMessagePreviews(): Promise<Map<string, LocalMessageRecord[]>> {
  const result = new Map<string, LocalMessageRecord[]>();
  const db = await openDatabase();
  if (!db) {
    for (const [id, items] of memoryMessages) {
      const last = items.findLast((item) => item.role !== "system");
      const user = items.findLast((item) => item.role === "user");
      result.set(id, [...(user && user !== last ? [user] : []), ...(last ? [last] : [])]);
    }
    return result;
  }
  const rows = await db.getAllAsync<
    Pick<MessageRow, "id" | "thread_id" | "role" | "text" | "created_at" | "sequence">
  >(
    `SELECT m.id, m.thread_id, m.role, substr(m.text,1,512) AS text, m.created_at, m.sequence
       FROM local_threads t JOIN local_messages m ON m.id IN (
         (SELECT id FROM local_messages WHERE thread_id=t.id AND role IN ('user','assistant')
          ORDER BY sequence DESC LIMIT 1),
         (SELECT id FROM local_messages WHERE thread_id=t.id AND role='user'
          ORDER BY sequence DESC LIMIT 1)
       ) ORDER BY m.thread_id, m.sequence`,
  );
  for (const row of rows) {
    const entries = result.get(row.thread_id) ?? [];
    entries.push({
      id: row.id,
      threadId: row.thread_id,
      role: row.role === "user" ? "user" : "assistant",
      text: row.text,
      reasoning: "",
      toolCalls: [],
      createdAt: row.created_at,
      sequence: row.sequence,
    });
    result.set(row.thread_id, entries);
  }
  return result;
}

export async function listLocalMessages(
  threadId: string,
): Promise<ReadonlyArray<LocalMessageRecord>> {
  const db = await openDatabase();
  if (db) {
    try {
      const rows = await db.getAllAsync<MessageRow>(
        "SELECT id, thread_id, role, text, reasoning, tool_calls_json, attachments_json, segments_json, created_at, sequence FROM local_messages WHERE thread_id = ? ORDER BY sequence ASC",
        threadId,
      );
      const records = rows.map((row): LocalMessageRecord => {
        const attachments = parseAttachmentsJson(row.attachments_json);
        const segments = parseSegmentsJson(row.segments_json);
        return {
          id: row.id,
          threadId: row.thread_id,
          role:
            row.role === "user" || row.role === "assistant" || row.role === "system"
              ? row.role
              : "assistant",
          text: row.text,
          reasoning: row.reasoning,
          toolCalls: safeJsonParse<ReadonlyArray<LocalToolCallRecord>>(row.tool_calls_json, []),
          ...(attachments.length > 0 ? { attachments } : {}),
          ...(segments && segments.length > 0 ? { segments } : {}),
          createdAt: row.created_at,
          sequence: row.sequence,
        };
      });
      memoryMessages.set(threadId, [...records]);
      return records;
    } catch {
      // Fall through.
    }
  }
  return [...(memoryMessages.get(threadId) ?? [])].sort(
    (left, right) => left.sequence - right.sequence,
  );
}

export async function saveLocalMessage(message: LocalMessageRecord): Promise<void> {
  const normalizedAttachments = message.attachments ? [...message.attachments] : [];
  const normalizedSegments =
    message.segments && message.segments.length > 0 ? [...message.segments] : undefined;
  const normalizedMessage: LocalMessageRecord = {
    ...message,
    ...(normalizedAttachments.length > 0 ? { attachments: normalizedAttachments } : {}),
    ...(normalizedSegments ? { segments: normalizedSegments } : {}),
  };
  const list = memoryMessages.get(normalizedMessage.threadId) ?? [];
  const existingIndex = list.findIndex((entry) => entry.id === normalizedMessage.id);
  if (existingIndex >= 0) {
    list[existingIndex] = normalizedMessage;
  } else {
    list.push(normalizedMessage);
  }
  list.sort((left, right) => left.sequence - right.sequence);
  memoryMessages.set(normalizedMessage.threadId, list);
  const pending = memoryQueues.get(message.threadId);
  if (pending && message.role === "user") {
    memoryQueues.set(
      message.threadId,
      pending.filter((item) => item.messageId !== message.id),
    );
  }

  const db = await openDatabase();
  if (db) {
    try {
      await db.runAsync(
        `INSERT INTO local_messages
          (id, thread_id, role, text, reasoning, tool_calls_json, attachments_json, segments_json, created_at, sequence)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET
           role = excluded.role,
           text = excluded.text,
           reasoning = excluded.reasoning,
           tool_calls_json = excluded.tool_calls_json,
           attachments_json = excluded.attachments_json,
           segments_json = excluded.segments_json,
           sequence = excluded.sequence`,
        normalizedMessage.id,
        normalizedMessage.threadId,
        normalizedMessage.role,
        normalizedMessage.text,
        normalizedMessage.reasoning,
        JSON.stringify(normalizedMessage.toolCalls),
        JSON.stringify(normalizedAttachments),
        normalizedSegments ? JSON.stringify(normalizedSegments) : null,
        normalizedMessage.createdAt,
        normalizedMessage.sequence,
      );
    } catch {
      // Ignore SQLite error.
    }
  }
}

export function __resetPhoneLocalDbForTests(): void {
  dbPromise = null;
  databaseOverrideForTests = null;
  providersHydrated = false;
  secureStoreOverrideForTests = null;
  memoryKv.clear();
  memoryProviders.clear();
  memoryThreads.clear();
  memoryMessages.clear();
  memoryQueues.clear();
  memoryApiKeys.clear();
  emitProvidersChanged([]);
}
