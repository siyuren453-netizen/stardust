import { lazy, Suspense, useSyncExternalStore } from "react";

import {
  readRelayClientInstallDialogState,
  subscribeRelayClientInstallDialog,
} from "../../cloud/relayClientInstallDialog";

const LazyRelayClientInstallDialogContent = lazy(() =>
  import("./RelayClientInstallDialogContent").then((module) => ({
    default: module.RelayClientInstallDialogContent,
  })),
);

export function RelayClientInstallDialog() {
  const state = useSyncExternalStore(
    subscribeRelayClientInstallDialog,
    readRelayClientInstallDialogState,
    readRelayClientInstallDialogState,
  );
  if (state.status === "idle") return null;

  return (
    <Suspense fallback={null}>
      <LazyRelayClientInstallDialogContent state={state} />
    </Suspense>
  );
}
