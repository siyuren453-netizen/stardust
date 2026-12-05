// @effect-diagnostics nodeBuiltinImport:off -- Tray menu toggles and close interception read and persist userData preferences synchronously outside an Effect runtime.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import * as Electron from "electron";

export const WINDOWS_TRAY_PREFERENCES_FILE_NAME = "windows-tray-preferences.json";

export interface WindowsTrayPreferences {
  readonly closeToTray: boolean;
  readonly launchHiddenToTray: boolean;
  readonly preventSleep: boolean;
}

export interface WindowsTrayPreferencesPatch {
  readonly closeToTray: boolean;
  readonly launchHiddenToTray?: boolean;
  readonly preventSleep?: boolean;
}

export const DEFAULT_WINDOWS_TRAY_PREFERENCES: WindowsTrayPreferences = {
  closeToTray: true,
  launchHiddenToTray: false,
  preventSleep: true,
};

export interface WindowsTrayPreferencesStore {
  readonly load: () => WindowsTrayPreferences;
  readonly save: (preferences: WindowsTrayPreferencesPatch) => boolean;
}

interface CreateFileWindowsTrayPreferencesStoreOptions {
  readonly userDataPath?: string | null;
  readonly fileName?: string;
}

let tempFileSequence = 0;

function resolveDefaultUserDataPath(): string | null {
  try {
    const getPath = Electron.app?.getPath;
    if (typeof getPath !== "function") return null;
    const resolved = getPath.call(Electron.app, "userData");
    return typeof resolved === "string" && resolved.trim().length > 0 ? resolved : null;
  } catch {
    return null;
  }
}

function normalizeWindowsTrayPreferences(value: unknown): WindowsTrayPreferences {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return DEFAULT_WINDOWS_TRAY_PREFERENCES;
  }
  const record = value as {
    readonly closeToTray?: unknown;
    readonly launchHiddenToTray?: unknown;
    readonly preventSleep?: unknown;
  };
  return {
    closeToTray:
      typeof record.closeToTray === "boolean"
        ? record.closeToTray
        : DEFAULT_WINDOWS_TRAY_PREFERENCES.closeToTray,
    preventSleep:
      typeof record.preventSleep === "boolean"
        ? record.preventSleep
        : DEFAULT_WINDOWS_TRAY_PREFERENCES.preventSleep,
    launchHiddenToTray:
      typeof record.launchHiddenToTray === "boolean"
        ? record.launchHiddenToTray
        : DEFAULT_WINDOWS_TRAY_PREFERENCES.launchHiddenToTray,
  };
}

export function createFileWindowsTrayPreferencesStore(
  options: CreateFileWindowsTrayPreferencesStoreOptions = {},
): WindowsTrayPreferencesStore {
  const fileName = options.fileName ?? WINDOWS_TRAY_PREFERENCES_FILE_NAME;

  const resolveFilePath = (): string | null => {
    const rawUserDataPath =
      options.userDataPath !== undefined ? options.userDataPath : resolveDefaultUserDataPath();
    if (typeof rawUserDataPath !== "string" || rawUserDataPath.trim().length === 0) {
      return null;
    }
    return NodePath.join(rawUserDataPath, fileName);
  };

  return {
    load() {
      const filePath = resolveFilePath();
      if (filePath === null) {
        return DEFAULT_WINDOWS_TRAY_PREFERENCES;
      }
      try {
        const raw = NodeFS.readFileSync(filePath, "utf8");
        return normalizeWindowsTrayPreferences(JSON.parse(raw));
      } catch {
        return DEFAULT_WINDOWS_TRAY_PREFERENCES;
      }
    },
    save(preferences) {
      const filePath = resolveFilePath();
      if (filePath === null) {
        return false;
      }
      const directory = NodePath.dirname(filePath);
      tempFileSequence += 1;
      const tempPath = `${filePath}.${process.pid}.${tempFileSequence}.tmp`;
      const normalized = normalizeWindowsTrayPreferences(preferences);
      const payload = `${JSON.stringify(normalized, null, 2)}\n`;
      try {
        NodeFS.mkdirSync(directory, { recursive: true });
        NodeFS.writeFileSync(tempPath, payload, "utf8");
        try {
          NodeFS.renameSync(tempPath, filePath);
        } catch {
          NodeFS.writeFileSync(filePath, payload, "utf8");
        }
        return true;
      } catch {
        return false;
      } finally {
        try {
          if (NodeFS.existsSync(tempPath)) {
            NodeFS.unlinkSync(tempPath);
          }
        } catch {
          // Ignore temporary file cleanup failures.
        }
      }
    },
  };
}
