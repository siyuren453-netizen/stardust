import { Debouncer } from "@tanstack/react-pacer";

export type DraftPersistenceStatus = "saved" | "pending" | "unavailable" | "corrupt";

const COMPOSER_DRAFT_MEDIA_DB_NAME = "t3code:composer-draft-media:v1";
const COMPOSER_DRAFT_MEDIA_DB_VERSION = 1;
const COMPOSER_DRAFT_MEDIA_STORE = "media";
export const COMPOSER_DRAFT_INLINE_DATA_URL_MAX_CHARS = 16 * 1024;
export const COMPOSER_DRAFT_MEDIA_REF_PREFIX = "t3-draft-media://";

export interface ComposerDraftMediaStore {
  readonly isAvailable: () => boolean;
  readonly put: (key: string, dataUrl: string) => Promise<boolean>;
  readonly get: (key: string) => Promise<string | null>;
  readonly getMany: (keys: ReadonlyArray<string>) => Promise<Map<string, string>>;
  readonly delete: (key: string) => Promise<void>;
}

function isQuotaExceededError(error: unknown): boolean {
  if (typeof DOMException !== "undefined" && error instanceof DOMException) {
    return (
      error.name === "QuotaExceededError" ||
      error.name === "NS_ERROR_DOM_QUOTA_REACHED" ||
      error.code === 22 ||
      error.code === 1014
    );
  }
  if (error instanceof Error) {
    return (
      error.name === "QuotaExceededError" ||
      error.name === "NS_ERROR_DOM_QUOTA_REACHED" ||
      /quota/i.test(error.message)
    );
  }
  return false;
}

function getIndexedDbFactory(): IDBFactory | null {
  try {
    return typeof indexedDB !== "undefined" && typeof indexedDB.open === "function"
      ? indexedDB
      : null;
  } catch {
    return null;
  }
}

export function createComposerDraftMediaStore(
  dbName = COMPOSER_DRAFT_MEDIA_DB_NAME,
): ComposerDraftMediaStore {
  const openDatabase = (): Promise<IDBDatabase | null> => {
    const factory = getIndexedDbFactory();
    if (!factory) return Promise.resolve(null);
    return new Promise((resolve) => {
      try {
        const request = factory.open(dbName, COMPOSER_DRAFT_MEDIA_DB_VERSION);
        request.onupgradeneeded = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains(COMPOSER_DRAFT_MEDIA_STORE)) {
            db.createObjectStore(COMPOSER_DRAFT_MEDIA_STORE);
          }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => resolve(null);
        request.onblocked = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  };

  const closeQuietly = (db: IDBDatabase) => {
    try {
      db.close();
    } catch {}
  };

  return {
    isAvailable: () => getIndexedDbFactory() !== null,
    put: async (key, dataUrl) => {
      const db = await openDatabase();
      if (!db) return false;
      return new Promise((resolve) => {
        let settled = false;
        const finish = (ok: boolean) => {
          if (settled) return;
          settled = true;
          closeQuietly(db);
          resolve(ok);
        };
        try {
          const tx = db.transaction(COMPOSER_DRAFT_MEDIA_STORE, "readwrite");
          tx.oncomplete = () => finish(true);
          tx.onerror = () => finish(false);
          tx.onabort = () => finish(false);
          tx.objectStore(COMPOSER_DRAFT_MEDIA_STORE).put(dataUrl, key);
        } catch {
          finish(false);
        }
      });
    },
    get: async (key) => {
      const found = await createGetMany(openDatabase, closeQuietly)([key]);
      return found.get(key) ?? null;
    },
    getMany: createGetMany(openDatabase, closeQuietly),
    delete: async (key) => {
      const db = await openDatabase();
      if (!db) return;
      await new Promise<void>((resolve) => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          closeQuietly(db);
          resolve();
        };
        try {
          const tx = db.transaction(COMPOSER_DRAFT_MEDIA_STORE, "readwrite");
          tx.oncomplete = finish;
          tx.onerror = finish;
          tx.onabort = finish;
          tx.objectStore(COMPOSER_DRAFT_MEDIA_STORE).delete(key);
        } catch {
          finish();
        }
      });
    },
  };
}

function createGetMany(
  openDatabase: () => Promise<IDBDatabase | null>,
  closeQuietly: (db: IDBDatabase) => void,
) {
  return async (keys: ReadonlyArray<string>): Promise<Map<string, string>> => {
    const uniqueKeys = [...new Set(keys)];
    const values = new Map<string, string>();
    if (uniqueKeys.length === 0) return values;
    const db = await openDatabase();
    if (!db) return values;
    return new Promise((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        closeQuietly(db);
        resolve(values);
      };
      try {
        const tx = db.transaction(COMPOSER_DRAFT_MEDIA_STORE, "readonly");
        const store = tx.objectStore(COMPOSER_DRAFT_MEDIA_STORE);
        let remaining = uniqueKeys.length;
        let completed = false;
        const maybeFinish = () => {
          if (completed && remaining <= 0) finish();
        };
        tx.oncomplete = () => {
          completed = true;
          maybeFinish();
        };
        const fail = () => {
          values.clear();
          finish();
        };
        tx.onerror = fail;
        tx.onabort = fail;
        for (const key of uniqueKeys) {
          const req = store.get(key);
          req.onsuccess = () => {
            if (settled) return;
            if (typeof req.result === "string" && req.result.length > 0) {
              values.set(key, req.result);
            }
            remaining -= 1;
            maybeFinish();
          };
          req.onerror = fail;
        }
      } catch {
        values.clear();
        finish();
      }
    });
  };
}

/** Keeps failed writes in memory and never replaces an unreadable saved draft. */
export function createComposerDraftPersistence<T>(options: {
  storage: () => Pick<Storage, "getItem" | "setItem" | "removeItem">;
  serialize: (value: T) => string;
  /** Compact serializer used on quota errors to keep text drafts durable without inline media. */
  serializeFallback?: (value: T) => string | null;
  serializeRecovery?: (value: T) => string;
  canMergeRecovered?: (raw: string, pending: T) => boolean;
  debounceMs?: number;
}) {
  let status: DraftPersistenceStatus = "saved";
  let pending: { name: string; value: T } | undefined;
  let unreadable: string | undefined;
  let readBlocked: string | undefined;
  let recovered: string | undefined;
  let mediaUnavailable = false;
  const listeners = new Set<() => void>();
  const update = (next: DraftPersistenceStatus) => {
    if (next === status) return;
    status = next;
    for (const listener of listeners) listener();
  };
  const write = () => {
    if (!pending || unreadable !== undefined || readBlocked !== undefined) return;
    try {
      const storage = options.storage();
      const serialized = options.serialize(pending.value);
      try {
        storage.setItem(pending.name, serialized);
      } catch (error) {
        if (!isQuotaExceededError(error) || !options.serializeFallback) {
          throw error;
        }
        const fallback = options.serializeFallback(pending.value);
        if (fallback === null || fallback === serialized) {
          throw error;
        }
        storage.setItem(pending.name, fallback);
      }
      pending = undefined;
      update("saved");
    } catch {
      update("unavailable");
    }
  };
  const debouncer = new Debouncer(write, { wait: options.debounceMs ?? 300 });
  const flush = () => {
    debouncer.cancel();
    debouncer.reset();
    write();
  };
  const getItem = (name: string) => {
    let raw: string | null = null;
    try {
      raw = options.storage().getItem(name);
      if (typeof raw !== "string") return null;
      const parsed: unknown = JSON.parse(raw);
      if (
        typeof parsed !== "object" ||
        parsed === null ||
        !("state" in parsed) ||
        typeof parsed.state !== "object" ||
        parsed.state === null
      ) {
        throw new Error("Invalid draft envelope");
      }
      return raw;
    } catch {
      if (typeof raw === "string") {
        unreadable = raw;
        update("corrupt");
        return null;
      }
      readBlocked = name;
      update("unavailable");
      return null;
    }
  };
  return {
    getItem,
    setItem: (name: string, value: T) => {
      pending = { name, value };
      if (status === "saved") update("pending");
      debouncer.maybeExecute();
    },
    removeItem: (name: string) => {
      debouncer.cancel();
      debouncer.reset();
      if (unreadable !== undefined || readBlocked !== undefined) return;
      try {
        options.storage().removeItem(name);
        pending = undefined;
        update("saved");
      } catch {
        update("unavailable");
      }
    },
    flush,
    // A failed initial read is not an empty store. Validate it again before
    // permitting writes, and never overwrite a same-key edit made while offline.
    retry: (): boolean => {
      const blockedName = readBlocked;
      if (blockedName !== undefined) {
        readBlocked = undefined;
        const raw = getItem(blockedName);
        if (readBlocked !== undefined || unreadable !== undefined) return false;
        if (raw !== null && pending && !options.canMergeRecovered?.(raw, pending.value)) {
          readBlocked = blockedName;
          recovered = raw;
          update("unavailable");
          return false;
        }
        recovered = undefined;
        if (!pending) update("saved");
      }
      flush();
      return blockedName !== undefined && status === "saved";
    },
    setMediaUnavailable: (value: boolean) => {
      if (mediaUnavailable === value) return;
      mediaUnavailable = value;
      for (const listener of listeners) listener();
    },
    getStatus: (): DraftPersistenceStatus =>
      mediaUnavailable && status !== "corrupt" ? "unavailable" : status,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    recovery: () => ({
      savedRecord: unreadable ?? recovered ?? null,
      pendingRecord: pending
        ? (options.serializeRecovery ?? options.serialize)(pending.value)
        : null,
    }),
  };
}
