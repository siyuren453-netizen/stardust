import {
  compareGlimmerVersions,
  normalizeGlimmerVersion,
} from "@t3tools/shared/glimmerReleaseNotes";
import { useSyncExternalStore } from "react";

export const RELEASE_NOTES_SEEN_VERSION_STORAGE_KEY = "glimmer:last-seen-release-notes-version:v1";

export interface ReleaseNotesStoreState {
  readonly manualOpen: boolean;
  readonly lastSeenVersion: string | null;
}

function readStoredSeenVersion(): string | null {
  try {
    return normalizeGlimmerVersion(localStorage.getItem(RELEASE_NOTES_SEEN_VERSION_STORAGE_KEY));
  } catch {
    return null;
  }
}

function writeStoredSeenVersion(version: string | null): void {
  try {
    if (version === null) {
      localStorage.removeItem(RELEASE_NOTES_SEEN_VERSION_STORAGE_KEY);
    } else {
      localStorage.setItem(RELEASE_NOTES_SEEN_VERSION_STORAGE_KEY, version);
    }
  } catch {}
}

let state: ReleaseNotesStoreState = {
  manualOpen: false,
  lastSeenVersion: readStoredSeenVersion(),
};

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

function getSnapshot(): ReleaseNotesStoreState {
  return state;
}

export function openReleaseNotesDialog(): void {
  if (state.manualOpen) return;
  state = { ...state, manualOpen: true };
  emit();
}

export function closeReleaseNotesDialog(acknowledgeVersion?: string | null): void {
  const normalized = normalizeGlimmerVersion(acknowledgeVersion);
  let nextLastSeen = state.lastSeenVersion;
  if (
    normalized !== null &&
    (nextLastSeen === null || compareGlimmerVersions(normalized, nextLastSeen) > 0)
  ) {
    nextLastSeen = normalized;
    writeStoredSeenVersion(nextLastSeen);
  }
  if (!state.manualOpen && nextLastSeen === state.lastSeenVersion) return;
  state = { manualOpen: false, lastSeenVersion: nextLastSeen };
  emit();
}

export function useReleaseNotesState(): ReleaseNotesStoreState {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export function __resetReleaseNotesStoreForTests(options?: {
  readonly lastSeenVersion?: string | null;
}): void {
  const lastSeenVersion =
    options && "lastSeenVersion" in options
      ? normalizeGlimmerVersion(options.lastSeenVersion)
      : readStoredSeenVersion();
  if (options && "lastSeenVersion" in options) {
    writeStoredSeenVersion(lastSeenVersion);
  }
  state = {
    manualOpen: false,
    lastSeenVersion,
  };
  emit();
}
