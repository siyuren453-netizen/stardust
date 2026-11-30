import { useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";

import { resolveGlimmerSkyIntensity } from "../lib/glimmerDepthSurface";
import { isThreadWorking } from "@t3tools/client-runtime/state/thread-inbox";
import { steadyNavigationThreadShellsAtom } from "./threads";
import { workspaceConnections } from "./workspace";

const glimmerSkyIntensityAtom = Atom.make((get) => {
  const environments = get(workspaceConnections.environmentsAtom);
  const isOnline = environments.some(
    (environment) => environment.isEnabled && environment.connectionState === "connected",
  );
  const threads = get(steadyNavigationThreadShellsAtom);
  const hasRunningTask = threads.some((thread) => isThreadWorking(thread));
  return resolveGlimmerSkyIntensity({ hasRunningTask, isOnline });
}).pipe(Atom.withLabel("mobile:glimmer-sky-intensity"));

export function useGlimmerSkyIntensity(): number {
  return useAtomValue(glimmerSkyIntensityAtom);
}
