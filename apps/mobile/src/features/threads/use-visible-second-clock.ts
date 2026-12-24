import { useTabScreenActive } from "../../lib/useTabScreenActive";
import { secondTick } from "@t3tools/client-runtime/clock";
import { use, useSyncExternalStore } from "react";

import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";
import { useAppActive } from "../../lib/appState";
import { usePaneRole } from "../../components/ui/Pane";

const subscribeNever = () => () => undefined;

/**
 * Retained routes stay mounted when hidden, so an ungated tick would keep
 * re-rendering them. Every visible label shares one module-level tick.
 */
export function useVisibleSecondClock(enabled: boolean): number {
  const active = useTabScreenActive();
  // The sidebar's route stays unfocused under the page beside it.
  const inSidebar = usePaneRole() === "sidebar";
  const appActive = useAppActive();
  const tab = use(NativeWorkspaceTabActivityContext);
  const sidebarActive = inSidebar && appActive && tab?.active !== false && !tab?.headerOnly;
  const ticking = enabled && (active || sidebarActive);
  // While paused the snapshot still reads the shared tick, so resuming shows
  // the current second rather than the one the clock stopped on.
  return useSyncExternalStore(
    ticking ? secondTick.subscribe : subscribeNever,
    secondTick.getSnapshot,
    secondTick.getSnapshot,
  );
}
