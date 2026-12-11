import { threadRuntimeHasInterruptibleRun } from "@t3tools/client-runtime/state/thread-execution";
import type { MessageId, RunId } from "@t3tools/contracts";

type Runtime = Parameters<typeof threadRuntimeHasInterruptibleRun>[0];

type ComposerStopTarget =
  | { readonly kind: "interrupt"; readonly runId: RunId | null }
  | { readonly kind: "cancel-outbox"; readonly messageId: MessageId };

export function resolveThreadComposerStop(input: {
  readonly connected: boolean;
  readonly detailRuntime: Runtime;
  readonly shellRuntime: Runtime;
  readonly pendingMessageId: MessageId | null;
  readonly dispatchingMessageId: MessageId | null;
  readonly awaitingProjection: boolean;
}): ComposerStopTarget | null {
  if (input.connected) {
    const runId =
      (threadRuntimeHasInterruptibleRun(input.detailRuntime)
        ? input.detailRuntime?.activeRunId
        : null) ??
      (threadRuntimeHasInterruptibleRun(input.shellRuntime)
        ? input.shellRuntime?.activeRunId
        : null);
    if (runId != null) return { kind: "interrupt", runId };
  }

  const messageId = input.dispatchingMessageId ?? input.pendingMessageId;
  if (messageId !== null) return { kind: "cancel-outbox", messageId };

  return input.connected && input.awaitingProjection ? { kind: "interrupt", runId: null } : null;
}
