import { lazy, Suspense, useSyncExternalStore } from "react";

import { readConfirmDialogState, subscribeConfirmDialogHost } from "../confirmDialog";

const LazyConfirmDialogContent = lazy(() =>
  import("./ConfirmDialogContent").then((module) => ({
    default: module.ConfirmDialogContent,
  })),
);

export function ConfirmDialogHost() {
  const state = useSyncExternalStore(
    subscribeConfirmDialogHost,
    readConfirmDialogState,
    readConfirmDialogState,
  );
  if (state.status === "idle") return null;

  return (
    <Suspense fallback={null}>
      <LazyConfirmDialogContent state={state} />
    </Suspense>
  );
}
