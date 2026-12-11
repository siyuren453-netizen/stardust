import type { GlimmerReleaseNoteEntry } from "@t3tools/shared/glimmerReleaseNotes";
import { lazy, Suspense, useState } from "react";

import { APP_VERSION } from "../../branding";
import { useDesktopUpdateState } from "../../state/desktopUpdate";
import { useReleaseNotesState } from "../../state/releaseNotes";

export interface ReleaseNotesDialogHostProps {
  readonly allowAutoOpen?: boolean;
  readonly currentVersion?: string;
  readonly entries?: ReadonlyArray<GlimmerReleaseNoteEntry>;
}

const DEFAULT_ALLOW_AUTO_OPEN = import.meta.env.MODE !== "test";
const VERSION_PATTERN = /^v?([1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

function parseVersionTuple(
  version: string | null | undefined,
): readonly [number, number, number] | null {
  if (typeof version !== "string") return null;
  const match = VERSION_PATTERN.exec(version.trim());
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function mayHavePendingReleaseNotes(
  currentVersion: string | null | undefined,
  lastSeenVersion: string | null | undefined,
): boolean {
  const current = parseVersionTuple(currentVersion);
  if (!current) return false;
  const lastSeen = parseVersionTuple(lastSeenVersion);
  if (!lastSeen) return true;
  if (current[0] !== lastSeen[0]) return current[0] > lastSeen[0];
  if (current[1] !== lastSeen[1]) return current[1] > lastSeen[1];
  return current[2] > lastSeen[2];
}

const LazyReleaseNotesDialogContent = lazy(() =>
  import("./ReleaseNotesDialogContent").then((module) => ({
    default: module.ReleaseNotesDialogContent,
  })),
);

export function ReleaseNotesDialogHost({
  allowAutoOpen = DEFAULT_ALLOW_AUTO_OPEN,
  currentVersion,
  entries,
}: ReleaseNotesDialogHostProps) {
  const storeState = useReleaseNotesState();
  const desktopState = useDesktopUpdateState();
  const activeVersion = currentVersion ?? desktopState?.currentVersion ?? APP_VERSION;
  const shouldLoad =
    storeState.manualOpen ||
    (allowAutoOpen && mayHavePendingReleaseNotes(activeVersion, storeState.lastSeenVersion));
  const [hasLoaded, setHasLoaded] = useState(shouldLoad);
  if (shouldLoad && !hasLoaded) {
    setHasLoaded(true);
  }
  if (!hasLoaded) return null;

  return (
    <Suspense fallback={null}>
      <LazyReleaseNotesDialogContent
        allowAutoOpen={allowAutoOpen}
        {...(currentVersion !== undefined ? { currentVersion } : {})}
        {...(entries !== undefined ? { entries } : {})}
      />
    </Suspense>
  );
}
