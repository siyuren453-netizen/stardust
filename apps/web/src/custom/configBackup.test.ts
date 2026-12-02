import { describe, expect, it } from "vite-plus/test";

import {
  BACKUP_CONFIG_KEYS,
  CONFIG_BACKUP_SCHEMA,
  CONFIG_BACKUP_VERSION,
  MODEL_EFFORT_MEMORY_STORAGE_KEY,
  applyConfigBackupImport,
  exportPersonalConfigBackup,
  findSensitiveFieldPaths,
  previewConfigBackupImport,
  stripSensitiveFields,
  undoConfigBackupImport,
} from "./configBackup";
import { ERGONOMICS_STORAGE_KEY } from "./ergonomicsPreferences";
import { GROUP_ROOMS_STORAGE_KEY, MASTER_ORCHESTRATOR_STORAGE_KEY } from "./orchestratorRooms";
import { PERSONAL_PREFERENCES_STORAGE_KEY } from "./personalPreferences";
import { PET_PREFERENCES_STORAGE_KEY } from "./pet/petPreferences";
import { SPLIT_WORKBENCH_STORAGE_KEY } from "./splitWorkbench";
import {
  THOUGHT_TRANSLATOR_CONFIG_STORAGE_KEY,
  THOUGHT_TRANSLATOR_SECRET_STORAGE_KEY,
} from "./thoughtTranslator";
import { WORKSPACE_SPACES_STORAGE_KEY } from "./workspaceSpaces";

function makeMemoryStorage(initial: Record<string, string> = {}): Storage {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.get(key) ?? null;
    },
    key(index: number) {
      return [...map.keys()][index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

describe("configBackup recursive sanitization", () => {
  it("recursively strips nested apiKey/token/secret/password/authorization fields and confirms zero residue", () => {
    const dirty = {
      mode: "llm",
      apiKey: "sk-top-level",
      nested: {
        token: "tok-123",
        access_token: "acc-456",
        deep: [
          {
            label: "keep-me",
            secretValue: "sec-789",
            password: "pw",
            Authorization: "Bearer xyz",
          },
        ],
      },
    };

    const { sanitized, strippedCount } = stripSensitiveFields(dirty);
    expect(strippedCount).toBe(6);
    expect(findSensitiveFieldPaths(sanitized)).toEqual([]);
    expect(sanitized).toEqual({
      mode: "llm",
      nested: {
        deep: [{ label: "keep-me" }],
      },
    });
  });

  it("exports all managed config keys while excluding secret storage and stripping stray secrets", () => {
    const storage = makeMemoryStorage({
      [PERSONAL_PREFERENCES_STORAGE_KEY]: JSON.stringify({ compactSidebar: true }),
      [PET_PREFERENCES_STORAGE_KEY]: JSON.stringify({ mode: "quiet", enabledPets: ["fox"] }),
      [MODEL_EFFORT_MEMORY_STORAGE_KEY]: JSON.stringify({
        "gpt-6.2-sol": "high",
        authToken: "should-also-strip",
      }),
      [THOUGHT_TRANSLATOR_CONFIG_STORAGE_KEY]: JSON.stringify({
        mode: "machine",
        view: "bilingual",
        translateTitles: true,
      }),
      [SPLIT_WORKBENCH_STORAGE_KEY]: JSON.stringify({
        layout: "two-col",
        edgeGlowEnabled: true,
        showCrossModelFooter: true,
      }),
      [MASTER_ORCHESTRATOR_STORAGE_KEY]: JSON.stringify({
        pinnedThreadRef: null,
        templates: [],
      }),
      [GROUP_ROOMS_STORAGE_KEY]: JSON.stringify({
        rooms: [],
      }),
      [WORKSPACE_SPACES_STORAGE_KEY]: JSON.stringify({
        enabled: false,
        activeSpace: "code",
        folders: [],
        threadFolderByKey: {},
      }),
      [ERGONOMICS_STORAGE_KEY]: JSON.stringify({
        ghostTextEnabled: false,
        performancePreset: "full",
      }),
      [THOUGHT_TRANSLATOR_SECRET_STORAGE_KEY]: JSON.stringify({
        apiKey: "sk-live-never-export",
      }),
    });

    const exported = exportPersonalConfigBackup(storage, new Date("2026-11-27T12:00:00.000Z"));
    expect(exported.exportedKeys).toEqual([...BACKUP_CONFIG_KEYS]);
    expect(exported.strippedCount).toBe(1);
    expect(exported.payload.schema).toBe(CONFIG_BACKUP_SCHEMA);
    expect(exported.payload.version).toBe(CONFIG_BACKUP_VERSION);
    expect(exported.json).not.toContain("sk-live-never-export");
    expect(exported.json).not.toContain("should-also-strip");
    expect(findSensitiveFieldPaths(JSON.parse(exported.json))).toEqual([]);
  });
});

describe("configBackup validation, preview, apply, and undo", () => {
  it("rejects malformed JSON, wrong schema, unsupported version, and empty backups", () => {
    const storage = makeMemoryStorage();

    expect(previewConfigBackupImport("{bad json", storage)).toMatchObject({
      ok: false,
      errorCode: "invalid_json",
    });

    expect(
      previewConfigBackupImport(
        JSON.stringify({ schema: "wrong", version: 1, entries: {} }),
        storage,
      ),
    ).toMatchObject({ ok: false, errorCode: "invalid_schema" });

    expect(
      previewConfigBackupImport(
        JSON.stringify({ schema: CONFIG_BACKUP_SCHEMA, version: 99, entries: {} }),
        storage,
      ),
    ).toMatchObject({ ok: false, errorCode: "unsupported_version" });

    expect(
      previewConfigBackupImport(
        JSON.stringify({
          schema: CONFIG_BACKUP_SCHEMA,
          version: CONFIG_BACKUP_VERSION,
          entries: { "unknown.key": { a: 1 } },
        }),
        storage,
      ),
    ).toMatchObject({ ok: false, errorCode: "empty_backup" });
  });

  it("previews added/updated/unchanged keys, applies sanitized values, and cleanly undoes restore", () => {
    const initialPersonal = JSON.stringify({ compactSidebar: true, compactSettings: true });
    const initialPet = JSON.stringify({ mode: "vivid", enabledPets: ["fox"] });
    const storage = makeMemoryStorage({
      [PERSONAL_PREFERENCES_STORAGE_KEY]: initialPersonal,
      [PET_PREFERENCES_STORAGE_KEY]: initialPet,
    });

    const incomingJson = JSON.stringify({
      schema: CONFIG_BACKUP_SCHEMA,
      version: CONFIG_BACKUP_VERSION,
      exportedAt: "2026-11-27T10:00:00.000Z",
      entries: {
        [PERSONAL_PREFERENCES_STORAGE_KEY]: { compactSidebar: true, compactSettings: true },
        [PET_PREFERENCES_STORAGE_KEY]: { mode: "quiet", enabledPets: ["cat"] },
        [THOUGHT_TRANSLATOR_CONFIG_STORAGE_KEY]: {
          mode: "machine",
          view: "immersive",
          apiKey: "injected-secret-must-strip",
        },
        "rogue.unknown.key": { evil: true },
      },
    });

    const previewResult = previewConfigBackupImport(incomingJson, storage);
    expect(previewResult.ok).toBe(true);
    if (!previewResult.ok) return;

    const { preview } = previewResult;
    expect(preview.addedCount).toBe(1);
    expect(preview.updatedCount).toBe(1);
    expect(preview.unchangedCount).toBe(1);
    expect(preview.strippedSecretsCount).toBe(1);
    expect(preview.ignoredUnknownKeys).toEqual(["rogue.unknown.key"]);

    const applied = applyConfigBackupImport(preview, storage);
    expect(applied.appliedCount).toBe(2);
    expect(JSON.parse(storage.getItem(PET_PREFERENCES_STORAGE_KEY) ?? "{}")).toEqual({
      mode: "quiet",
      enabledPets: ["cat"],
    });
    expect(storage.getItem(THOUGHT_TRANSLATOR_CONFIG_STORAGE_KEY)).not.toContain(
      "injected-secret-must-strip",
    );
    expect(storage.getItem("rogue.unknown.key")).toBeNull();

    // Undo restores original values and removes keys that did not exist prior to import.
    undoConfigBackupImport(applied.undoSnapshot, storage);
    expect(storage.getItem(PERSONAL_PREFERENCES_STORAGE_KEY)).toBe(initialPersonal);
    expect(storage.getItem(PET_PREFERENCES_STORAGE_KEY)).toBe(initialPet);
    expect(storage.getItem(THOUGHT_TRANSLATOR_CONFIG_STORAGE_KEY)).toBeNull();
  });

  it("keeps later edits to imported and unrelated keys and rolls back a failed batch", () => {
    const storage = makeMemoryStorage();
    const partial = previewConfigBackupImport(
      JSON.stringify({
        schema: CONFIG_BACKUP_SCHEMA,
        version: CONFIG_BACKUP_VERSION,
        entries: {
          [PERSONAL_PREFERENCES_STORAGE_KEY]: { compact: true },
          [PET_PREFERENCES_STORAGE_KEY]: { mode: "quiet" },
        },
      }),
      storage,
    );
    if (!partial.ok) throw new Error(partial.message);
    const setItem = storage.setItem.bind(storage);
    storage.setItem = (key, value) => {
      if (key === PET_PREFERENCES_STORAGE_KEY) throw new Error("quota exceeded");
      setItem(key, value);
    };
    expect(() => applyConfigBackupImport(partial.preview, storage)).toThrow("quota exceeded");
    expect(storage.getItem(PERSONAL_PREFERENCES_STORAGE_KEY)).toBeNull();
    storage.setItem = setItem;
    const { undoSnapshot } = applyConfigBackupImport(partial.preview, storage);
    storage.setItem(PERSONAL_PREFERENCES_STORAGE_KEY, "later");
    storage.setItem(WORKSPACE_SPACES_STORAGE_KEY, "unrelated");
    expect(undoConfigBackupImport(undoSnapshot, storage)).toBe(1);
    expect(storage.getItem(PERSONAL_PREFERENCES_STORAGE_KEY)).toBe("later");
    expect(storage.getItem(WORKSPACE_SPACES_STORAGE_KEY)).toBe("unrelated");
    expect(storage.getItem(PET_PREFERENCES_STORAGE_KEY)).toBeNull();
  });
});
