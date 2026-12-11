import { MessageId, ProviderInstanceId, RunId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { resolveThreadComposerStop } from "./thread-composer-stop";

describe("thread composer stop", () => {
  const idle = {
    status: "idle",
    activeRunId: null,
    providerInstanceId: ProviderInstanceId.make("codex"),
    providerName: null,
    lastError: null,
  } as const;
  const messageId = MessageId.make("pending-message");
  const runId = RunId.make("active-run");

  it.each([null, messageId])(
    "offers cancellation for an outbox message while dispatching %s",
    (dispatchingMessageId) => {
      expect(
        resolveThreadComposerStop({
          detailRuntime: idle,
          shellRuntime: idle,
          pendingMessageId: messageId,
          dispatchingMessageId,
          awaitingProjection: false,
        }),
      ).toEqual({ kind: "cancel-outbox", messageId });
    },
  );

  it("interrupts the run from the shell when detail still looks idle", () => {
    expect(
      resolveThreadComposerStop({
        detailRuntime: idle,
        shellRuntime: { ...idle, status: "starting", activeRunId: runId },
        pendingMessageId: messageId,
        dispatchingMessageId: messageId,
        awaitingProjection: false,
      }),
    ).toEqual({ kind: "interrupt", runId });
  });

  it("offers a server stop between acknowledgement and projection sync", () => {
    const state = {
      detailRuntime: idle,
      shellRuntime: idle,
      pendingMessageId: null,
      dispatchingMessageId: null,
    };
    expect(resolveThreadComposerStop({ ...state, awaitingProjection: false })).toBeNull();
    expect(resolveThreadComposerStop({ ...state, awaitingProjection: true })).toEqual({
      kind: "interrupt",
      runId: null,
    });
  });
});
