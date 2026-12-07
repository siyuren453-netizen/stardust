import {
  compareGlimmerVersions,
  decodeGlimmerReleaseNotesManifest,
  normalizeGlimmerVersion,
  type GlimmerReleaseNoteEntry,
  type GlimmerReleaseNotesManifest,
} from "@t3tools/shared/glimmerReleaseNotes";
import { useSyncExternalStore } from "react";

import { loadPreferences, savePreferencesPatch } from "../../persistence/imperative";

export interface MobileReleaseNotesStoreState {
  readonly loaded: boolean;
  readonly entries: ReadonlyArray<GlimmerReleaseNoteEntry>;
  readonly lastSeenVersion: string | null;
  readonly manualOpen: boolean;
  readonly autoOpenAllowed: boolean;
}

const INITIAL_STATE: MobileReleaseNotesStoreState = {
  loaded: false,
  entries: [],
  lastSeenVersion: null,
  manualOpen: false,
  autoOpenAllowed: true,
};

let state: MobileReleaseNotesStoreState = INITIAL_STATE;
let cachedManifest: GlimmerReleaseNotesManifest | undefined;
let pendingManifest: Promise<GlimmerReleaseNotesManifest> | undefined;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): MobileReleaseNotesStoreState {
  return state;
}

export function loadMobileReleaseNotes(): Promise<GlimmerReleaseNotesManifest> {
  if (cachedManifest) return Promise.resolve(cachedManifest);
  pendingManifest ??= import("@t3tools/mobile-release-notes")
    .then((mod) => {
      const raw: unknown = mod && typeof mod === "object" && "default" in mod ? mod.default : mod;
      cachedManifest = decodeGlimmerReleaseNotesManifest(raw);
      return cachedManifest;
    })
    .catch((error) => {
      pendingManifest = undefined;
      throw error;
    });
  return pendingManifest;
}

export function installMobileReleaseNotes(): () => void {
  let disposed = false;
  const autoOpenAllowed = process.env.EXPO_PUBLIC_SHOWCASE !== "1";
  void Promise.all([
    loadPreferences().catch(() => ({})),
    loadMobileReleaseNotes().catch(() => ({ entries: [] })),
  ]).then(([preferences, manifest]) => {
    if (disposed) return;
    const storedVersion =
      "lastSeenReleaseNotesVersion" in preferences
        ? normalizeGlimmerVersion(preferences.lastSeenReleaseNotesVersion)
        : null;
    let nextLastSeen = state.lastSeenVersion;
    if (
      storedVersion !== null &&
      (nextLastSeen === null || compareGlimmerVersions(storedVersion, nextLastSeen) > 0)
    ) {
      nextLastSeen = storedVersion;
    }
    state = {
      ...state,
      loaded: true,
      entries: manifest.entries,
      lastSeenVersion: nextLastSeen,
      autoOpenAllowed,
    };
    emit();
  });
  return () => {
    disposed = true;
  };
}

export function openMobileReleaseNotes(): void {
  if (!state.manualOpen) {
    state = { ...state, manualOpen: true };
    emit();
  }
  if (!state.loaded) {
    void loadMobileReleaseNotes()
      .then((manifest) => {
        state = { ...state, loaded: true, entries: manifest.entries };
        emit();
      })
      .catch(() => {
        state = { ...state, loaded: true };
        emit();
      });
  }
}

export function closeMobileReleaseNotes(acknowledgeVersion?: string | null): void {
  const normalized = normalizeGlimmerVersion(acknowledgeVersion);
  let nextLastSeen = state.lastSeenVersion;
  let shouldPersist = false;
  if (
    normalized !== null &&
    (nextLastSeen === null || compareGlimmerVersions(normalized, nextLastSeen) > 0)
  ) {
    nextLastSeen = normalized;
    shouldPersist = true;
  }
  if (!state.manualOpen && !shouldPersist) return;
  state = {
    ...state,
    manualOpen: false,
    lastSeenVersion: nextLastSeen,
  };
  emit();
  if (shouldPersist && nextLastSeen !== null) {
    void savePreferencesPatch({ lastSeenReleaseNotesVersion: nextLastSeen }).catch(() => undefined);
  }
}

export function useMobileReleaseNotesState(): MobileReleaseNotesStoreState {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export function __resetMobileReleaseNotesForTests(): void {
  cachedManifest = undefined;
  pendingManifest = undefined;
  state = INITIAL_STATE;
  emit();
}
