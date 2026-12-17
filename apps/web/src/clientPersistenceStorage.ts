import * as Schema from "effect/Schema";
import {
  migrateLegacyClientSettings,
  migrateMathRenderingDefault,
  stampMathDefaultMigration,
} from "@t3tools/shared/clientSettingsMigration";
import { ClientSettingsSchema, type ClientSettings } from "@t3tools/contracts";

import {
  getLocalStorageItem,
  setLocalStorageItem,
  LocalStorageOperationError,
} from "./hooks/useLocalStorage";

const decodeClientSettings = Schema.decodeUnknownSync(ClientSettingsSchema);
const encodeClientSettings = Schema.encodeSync(ClientSettingsSchema);
const CLIENT_SETTINGS_STORAGE_KEY = "t3code:client-settings:v1";

const WEB_PUSH_OPT_IN_STORAGE_KEY = "stardust.custom.webPush.enabled.v1";

export function readWebPushOptIn(): boolean {
  if (typeof localStorage === "undefined") return false;
  try {
    return localStorage.getItem(WEB_PUSH_OPT_IN_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function writeWebPushOptIn(enabled: boolean): void {
  if (typeof localStorage === "undefined") return;
  try {
    if (enabled) {
      localStorage.setItem(WEB_PUSH_OPT_IN_STORAGE_KEY, "1");
    } else {
      localStorage.removeItem(WEB_PUSH_OPT_IN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota or private browsing errors.
  }
}

function hasWindow(): boolean {
  return typeof window !== "undefined";
}

export function readBrowserClientSettings(): ClientSettings | null {
  if (!hasWindow()) {
    return null;
  }

  const stored = getLocalStorageItem(CLIENT_SETTINGS_STORAGE_KEY, Schema.Unknown);
  const hasWebPush = readWebPushOptIn();
  if (stored === null && !hasWebPush) return null;
  const migrated = migrateMathRenderingDefault(stored);
  let settings;
  try {
    settings = decodeClientSettings(
      migrateLegacyClientSettings(migrated ?? stored ?? {}, hasWebPush),
    );
  } catch (cause) {
    throw new LocalStorageOperationError({
      operation: "decode",
      storageKey: CLIENT_SETTINGS_STORAGE_KEY,
      cause,
    });
  }
  if (migrated) setLocalStorageItem(CLIENT_SETTINGS_STORAGE_KEY, migrated, Schema.Unknown);
  return settings;
}

export function writeBrowserClientSettings(settings: ClientSettings): void {
  if (!hasWindow()) {
    return;
  }

  setLocalStorageItem(
    CLIENT_SETTINGS_STORAGE_KEY,
    stampMathDefaultMigration(encodeClientSettings(settings)),
    Schema.Unknown,
  );
}

/** Storage events fire only for other tabs' writes; a null key means storage was cleared. */
export function subscribeBrowserClientSettingsWrites(onChange: () => void): () => void {
  if (!hasWindow()) {
    return () => undefined;
  }
  const handleStorage = (event: StorageEvent) => {
    if (event.key === CLIENT_SETTINGS_STORAGE_KEY || event.key === null) {
      onChange();
    }
  };
  const target = window;
  target.addEventListener("storage", handleStorage);
  return () => target.removeEventListener("storage", handleStorage);
}
