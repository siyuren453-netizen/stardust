import { useAtomValue } from "@effect/atom-react";
import type { DesktopEnvironmentBootstrap } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { readDesktopSecondaryBootstraps } from "./desktopLocal";
const DESKTOP_LOCAL_BOOTSTRAP_POLL_MS = 2000;
/**
 * Subscribes to preload bootstrap push notifications when available, falling back to
 * polling only for older desktop bridges without the change event. Failed reads retain
 * the latest successful snapshot while a successful empty read clears it.
 */
const desktopLocalBootstrapsAtom = Atom.make((get) => {
  const bridge = window.desktopBridge;
  if (bridge === undefined) {
    return readDesktopSecondaryBootstraps();
  }
  const unsubscribe = bridge.onLocalEnvironmentBootstrapsChanged?.(() =>
    get.setSelf(readDesktopSecondaryBootstraps()),
  );
  if (unsubscribe) {
    get.addFinalizer(unsubscribe);
    return readDesktopSecondaryBootstraps();
  }
  const interval = setInterval(
    () => get.setSelf(readDesktopSecondaryBootstraps()),
    DESKTOP_LOCAL_BOOTSTRAP_POLL_MS,
  );
  get.addFinalizer(() => clearInterval(interval));
  return readDesktopSecondaryBootstraps();
}).pipe(Atom.withLabel("desktop-local-bootstraps"));
export function useDesktopLocalBootstraps(): ReadonlyArray<DesktopEnvironmentBootstrap> {
  return useAtomValue(desktopLocalBootstrapsAtom);
}
