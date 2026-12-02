import { ERGONOMICS_STORAGE_KEY, reloadErgonomicsFromStorage } from "./ergonomicsPreferences";
import { vialTranslateText } from "./i18n/vialTranslateText";
import {
  GROUP_ROOMS_STORAGE_KEY,
  MASTER_ORCHESTRATOR_STORAGE_KEY,
  reloadOrchestratorRoomsFromStorage,
} from "./orchestratorRooms";
import { PERSONAL_PREFERENCES_STORAGE_KEY } from "./personalPreferences";
import { PET_PREFERENCES_STORAGE_KEY } from "./pet/petPreferences";
import { SPLIT_WORKBENCH_STORAGE_KEY, reloadSplitWorkbenchFromStorage } from "./splitWorkbench";
import {
  THOUGHT_TRANSLATOR_CONFIG_STORAGE_KEY,
  reloadThoughtTranslatorConfigFromStorage,
} from "./thoughtTranslator";
import { WORKSPACE_SPACES_STORAGE_KEY, reloadWorkspaceSpacesFromStorage } from "./workspaceSpaces";

export const MODEL_EFFORT_MEMORY_STORAGE_KEY = "stardust.custom.modelEffortMemory.v1";

export const BACKUP_CONFIG_KEYS = [
  PERSONAL_PREFERENCES_STORAGE_KEY,
  PET_PREFERENCES_STORAGE_KEY,
  MODEL_EFFORT_MEMORY_STORAGE_KEY,
  THOUGHT_TRANSLATOR_CONFIG_STORAGE_KEY,
  SPLIT_WORKBENCH_STORAGE_KEY,
  MASTER_ORCHESTRATOR_STORAGE_KEY,
  GROUP_ROOMS_STORAGE_KEY,
  WORKSPACE_SPACES_STORAGE_KEY,
  ERGONOMICS_STORAGE_KEY,
] as const;

export type BackupConfigKey = (typeof BACKUP_CONFIG_KEYS)[number];

export const CONFIG_BACKUP_SCHEMA = "stardust.custom.backup";
export const CONFIG_BACKUP_VERSION = 1;

export interface PersonalConfigBackupPayload {
  readonly schema: typeof CONFIG_BACKUP_SCHEMA;
  readonly version: typeof CONFIG_BACKUP_VERSION;
  readonly exportedAt: string;
  readonly entries: Readonly<Partial<Record<BackupConfigKey, unknown>>>;
}

export interface ExportBackupResult {
  readonly payload: PersonalConfigBackupPayload;
  readonly json: string;
  readonly exportedKeys: readonly BackupConfigKey[];
  readonly strippedCount: number;
}

export type BackupKeyDiffStatus = "added" | "updated" | "unchanged";

export interface BackupKeyPreviewItem {
  readonly key: BackupConfigKey;
  readonly status: BackupKeyDiffStatus;
  readonly incomingValue: unknown;
  readonly strippedSecretsCount: number;
}

export interface BackupImportPreview {
  readonly schema: typeof CONFIG_BACKUP_SCHEMA;
  readonly version: typeof CONFIG_BACKUP_VERSION;
  readonly exportedAt: string;
  readonly items: readonly BackupKeyPreviewItem[];
  readonly addedCount: number;
  readonly updatedCount: number;
  readonly unchangedCount: number;
  readonly strippedSecretsCount: number;
  readonly ignoredUnknownKeys: readonly string[];
}

export type BackupImportPreviewResult =
  | { readonly ok: true; readonly preview: BackupImportPreview }
  | {
      readonly ok: false;
      readonly errorCode:
        | "invalid_json"
        | "invalid_schema"
        | "unsupported_version"
        | "invalid_entries"
        | "empty_backup";
      readonly message: string;
    };

interface BackupChange {
  readonly key: BackupConfigKey;
  readonly before: string | null;
  readonly after: string | null;
}

export type BackupUndoSnapshot = ReadonlyArray<BackupChange>;

export interface BackupApplyResult {
  readonly appliedCount: number;
  readonly undoSnapshot: BackupUndoSnapshot;
}

const BACKUP_KEY_SET: ReadonlySet<string> = new Set(BACKUP_CONFIG_KEYS);

const SENSITIVE_KEY_PATTERN =
  /(api[_-]?key|token|secret|password|passwd|authorization|auth[_-]?header|bearer|private[_-]?key|credential)/i;

function isSensitiveFieldName(fieldName: string): boolean {
  return SENSITIVE_KEY_PATTERN.test(fieldName);
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function stripSensitiveFields(value: unknown): {
  readonly sanitized: unknown;
  readonly strippedCount: number;
} {
  let strippedCount = 0;

  function visit(node: unknown): unknown {
    if (Array.isArray(node)) {
      return node.map((item) => visit(item));
    }
    if (!isPlainRecord(node)) {
      return node;
    }
    const clean: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(node)) {
      if (isSensitiveFieldName(key)) {
        strippedCount += 1;
        continue;
      }
      clean[key] = visit(entry);
    }
    return clean;
  }

  return { sanitized: visit(value), strippedCount };
}

export function findSensitiveFieldPaths(value: unknown, prefix = ""): readonly string[] {
  const paths: string[] = [];

  function walk(node: unknown, currentPath: string): void {
    if (Array.isArray(node)) {
      for (let index = 0; index < node.length; index += 1) {
        walk(node[index], `${currentPath}[${index}]`);
      }
      return;
    }
    if (!isPlainRecord(node)) return;
    for (const [key, entry] of Object.entries(node)) {
      const nextPath = currentPath.length > 0 ? `${currentPath}.${key}` : key;
      if (isSensitiveFieldName(key)) {
        paths.push(nextPath);
        continue;
      }
      walk(entry, nextPath);
    }
  }

  walk(value, prefix);
  return paths;
}

function defaultStorage(): Storage | null {
  if (typeof localStorage === "undefined") return null;
  return localStorage;
}

function readRawKey(storage: Storage | null, key: string): string | null {
  if (!storage) return null;
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function parseJsonValue(raw: string | null): {
  readonly present: boolean;
  readonly value: unknown;
} {
  if (raw === null || raw.trim().length === 0) {
    return { present: false, value: undefined };
  }
  try {
    return { present: true, value: JSON.parse(raw) };
  } catch {
    return { present: false, value: undefined };
  }
}

function stableSerialize(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableSerialize(item)).join(",")}]`;
  }
  if (isPlainRecord(value)) {
    const keys = Object.keys(value).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${stableSerialize(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export function exportPersonalConfigBackup(
  storage: Storage | null = defaultStorage(),
  now: Date = new Date(),
): ExportBackupResult {
  if (!storage) throw new Error("Settings storage unavailable");
  const entries: Partial<Record<BackupConfigKey, unknown>> = {};
  const exportedKeys: BackupConfigKey[] = [];
  let strippedCount = 0;

  for (const key of BACKUP_CONFIG_KEYS) {
    const parsed = parseJsonValue(storage.getItem(key));
    if (!parsed.present) continue;
    const cleaned = stripSensitiveFields(parsed.value);
    strippedCount += cleaned.strippedCount;
    entries[key] = cleaned.sanitized;
    exportedKeys.push(key);
  }

  const payload: PersonalConfigBackupPayload = {
    schema: CONFIG_BACKUP_SCHEMA,
    version: CONFIG_BACKUP_VERSION,
    exportedAt: now.toISOString(),
    entries,
  };

  // Self-check zero sensitive field residue before producing export JSON.
  const residue = findSensitiveFieldPaths(payload);
  if (residue.length > 0) {
    throw new Error(`Sanitization self-check failed: ${residue.join(", ")}`);
  }

  return {
    payload,
    json: `${JSON.stringify(payload, null, 2)}\n`,
    exportedKeys,
    strippedCount,
  };
}

export function previewConfigBackupImport(
  rawJson: string,
  storage: Storage | null = defaultStorage(),
): BackupImportPreviewResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return {
      ok: false,
      errorCode: "invalid_json",
      message: vialTranslateText("Backup file is not valid JSON."),
    };
  }

  if (!isPlainRecord(parsed)) {
    return {
      ok: false,
      errorCode: "invalid_schema",
      message: vialTranslateText("Backup file root must be a JSON object."),
    };
  }

  if (parsed.schema !== CONFIG_BACKUP_SCHEMA) {
    return {
      ok: false,
      errorCode: "invalid_schema",
      message: vialTranslateText("Unrecognized backup schema (expected {schema}).", {
        schema: CONFIG_BACKUP_SCHEMA,
      }),
    };
  }

  if (parsed.version !== CONFIG_BACKUP_VERSION) {
    return {
      ok: false,
      errorCode: "unsupported_version",
      message: vialTranslateText("Unsupported backup version: {version}.", {
        version: String(parsed.version),
      }),
    };
  }

  if (!isPlainRecord(parsed.entries)) {
    return {
      ok: false,
      errorCode: "invalid_entries",
      message: vialTranslateText("Backup file is missing a valid entries object."),
    };
  }

  const ignoredUnknownKeys: string[] = [];
  const items: BackupKeyPreviewItem[] = [];
  let addedCount = 0;
  let updatedCount = 0;
  let unchangedCount = 0;
  let strippedSecretsCount = 0;

  for (const [rawKey, rawValue] of Object.entries(parsed.entries)) {
    if (!BACKUP_KEY_SET.has(rawKey)) {
      ignoredUnknownKeys.push(rawKey);
      continue;
    }
    const key = rawKey as BackupConfigKey;
    const cleaned = stripSensitiveFields(rawValue);
    strippedSecretsCount += cleaned.strippedCount;

    const currentParsed = parseJsonValue(readRawKey(storage, key));
    let status: BackupKeyDiffStatus;
    if (!currentParsed.present) {
      status = "added";
      addedCount += 1;
    } else if (
      stableSerialize(stripSensitiveFields(currentParsed.value).sanitized) ===
      stableSerialize(cleaned.sanitized)
    ) {
      status = "unchanged";
      unchangedCount += 1;
    } else {
      status = "updated";
      updatedCount += 1;
    }

    items.push({
      key,
      status,
      incomingValue: cleaned.sanitized,
      strippedSecretsCount: cleaned.strippedCount,
    });
  }

  if (items.length === 0) {
    return {
      ok: false,
      errorCode: "empty_backup",
      message: vialTranslateText("Backup contains no recognized personal configuration entries."),
    };
  }

  const exportedAt =
    typeof parsed.exportedAt === "string" && parsed.exportedAt.trim().length > 0
      ? parsed.exportedAt
      : "";

  return {
    ok: true,
    preview: {
      schema: CONFIG_BACKUP_SCHEMA,
      version: CONFIG_BACKUP_VERSION,
      exportedAt,
      items,
      addedCount,
      updatedCount,
      unchangedCount,
      strippedSecretsCount,
      ignoredUnknownKeys,
    },
  };
}

function notifyLocalStorageSync(key: BackupConfigKey, newValue: string | null): void {
  if (key === THOUGHT_TRANSLATOR_CONFIG_STORAGE_KEY) {
    reloadThoughtTranslatorConfigFromStorage();
  }
  if (key === SPLIT_WORKBENCH_STORAGE_KEY) {
    reloadSplitWorkbenchFromStorage();
  }
  if (key === MASTER_ORCHESTRATOR_STORAGE_KEY || key === GROUP_ROOMS_STORAGE_KEY) {
    reloadOrchestratorRoomsFromStorage();
  }
  if (key === WORKSPACE_SPACES_STORAGE_KEY) {
    reloadWorkspaceSpacesFromStorage();
  }
  if (key === ERGONOMICS_STORAGE_KEY) {
    reloadErgonomicsFromStorage();
  }
  if (typeof window === "undefined" || typeof StorageEvent === "undefined") {
    return;
  }
  try {
    window.dispatchEvent(new StorageEvent("storage", { key, newValue }));
  } catch {
    // Some non-DOM test runtimes restrict synthetic StorageEvent construction.
  }
}

function writeRaw(storage: Storage, key: BackupConfigKey, value: string | null): void {
  if (value === null) storage.removeItem(key);
  else storage.setItem(key, value);
}

function writeBackupChanges(storage: Storage, changes: ReadonlyArray<BackupChange>): void {
  const written: BackupChange[] = [];
  try {
    for (const change of changes) {
      writeRaw(storage, change.key, change.after);
      written.push(change);
    }
  } catch (error) {
    const failures: unknown[] = [];
    for (const change of written.reverse()) {
      try {
        if (storage.getItem(change.key) === change.after) {
          writeRaw(storage, change.key, change.before);
        }
      } catch (rollbackError) {
        failures.push(rollbackError);
      }
    }
    if (failures.length)
      throw new AggregateError(failures, "Settings rollback failed", { cause: error });
    throw error;
  }
  for (const change of changes) notifyLocalStorageSync(change.key, change.after);
}

export function applyConfigBackupImport(
  preview: BackupImportPreview,
  storage: Storage | null = defaultStorage(),
): BackupApplyResult {
  if (!storage) throw new Error("Settings storage unavailable");
  const changes: BackupChange[] = [];
  for (const item of preview.items) {
    const before = storage.getItem(item.key);
    const current = parseJsonValue(before);
    const incoming = stripSensitiveFields(item.incomingValue).sanitized;
    if (
      current.present &&
      stableSerialize(stripSensitiveFields(current.value).sanitized) === stableSerialize(incoming)
    )
      continue;
    changes.push({ key: item.key, before, after: JSON.stringify(incoming) });
  }
  writeBackupChanges(storage, changes);
  return { appliedCount: changes.length, undoSnapshot: changes };
}

export function undoConfigBackupImport(
  undoSnapshot: BackupUndoSnapshot,
  storage: Storage | null = defaultStorage(),
): number {
  if (!storage) throw new Error("Settings storage unavailable");
  const changes = undoSnapshot
    .filter(({ key, after }) => storage.getItem(key) === after)
    .map(({ key, before, after }) => ({ key, before: after, after: before }));
  writeBackupChanges(storage, changes);
  return changes.length;
}
