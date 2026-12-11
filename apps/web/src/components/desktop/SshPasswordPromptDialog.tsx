import { lazy, Suspense, useSyncExternalStore } from "react";

import {
  readPromptQueue,
  startSshPasswordPromptQueue,
  subscribePromptQueue,
} from "./sshPasswordPromptQueue";

export { startSshPasswordPromptQueue };

const LazyActiveSshPasswordPrompt = lazy(() =>
  import("./SshPasswordPromptDialogContent").then((module) => ({
    default: module.ActiveSshPasswordPrompt,
  })),
);

export function SshPasswordPromptDialog() {
  const queue = useSyncExternalStore(subscribePromptQueue, readPromptQueue, readPromptQueue);
  const currentRequest = queue[0] ?? null;

  if (!currentRequest) {
    return null;
  }

  return (
    <Suspense fallback={null}>
      <LazyActiveSshPasswordPrompt key={currentRequest.requestId} request={currentRequest} />
    </Suspense>
  );
}
