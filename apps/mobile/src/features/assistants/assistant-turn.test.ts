import * as NodeCrypto from "node:crypto";
import { ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";

import { compactAssistantTurn, resolveAssistantTurnAttempt } from "./assistant-turn";

vi.mock("../../lib/uuid", () => ({ uuidv4: NodeCrypto.randomUUID }));

it("reuses the original turn after a lost response and sends edited text as a new turn", async () => {
  const settings = {
    modelSelection: { instanceId: ProviderInstanceId.make("provider"), model: "model" },
    runtimeMode: "approval-required",
    interactionMode: "plan",
  } as const;
  const draft = { text: "Original", attachments: [] };
  const prepareMessage = vi.fn(async () => draft);
  const initial = {
    threadId: ThreadId.make("conversation"),
    draft,
    settings,
    dispatchMode: "steer",
    prepareMessage,
  } as const;
  const first = await resolveAssistantTurnAttempt(null, initial);
  expect(first?.input).toMatchObject({ ...settings, dispatchMode: "steer" });

  const retry = await resolveAssistantTurnAttempt(first, {
    ...initial,
    draft: { ...draft },
    dispatchMode: "queue",
  });
  expect(retry?.input).toEqual(first?.input);
  expect(prepareMessage).toHaveBeenCalledOnce();

  const edited = { ...draft, text: "Edited" };
  const next = await resolveAssistantTurnAttempt(retry, {
    ...initial,
    draft: edited,
    prepareMessage: async () => edited,
  });
  expect(next?.input.message.text).toBe("Edited");
  expect(next?.input.message.messageId).not.toBe(first?.input.message.messageId);
  expect(next?.input.commandId).not.toBe(first?.input.commandId);
});

it("applies a new effort on retry even if the draft text is unchanged", async () => {
  const modelSelection = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-6.3-astra" };
  const draft = { text: "Keep my draft", attachments: [] };
  const attempt = (level: string) =>
    ({
      threadId: ThreadId.make("conversation"),
      draft,
      settings: {
        modelSelection: { ...modelSelection, options: [{ id: "reasoningEffort", value: level }] },
        runtimeMode: "approval-required",
        interactionMode: "plan",
      },
      dispatchMode: undefined,
      prepareMessage: async () => draft,
    }) as const;
  const first = await resolveAssistantTurnAttempt(null, attempt("persistent"));
  const unchanged = await resolveAssistantTurnAttempt(first, attempt("persistent"));
  expect(unchanged).toBe(first);
  const next = await resolveAssistantTurnAttempt(unchanged, attempt("high"));
  expect(next?.input.modelSelection?.options).toEqual([{ id: "reasoningEffort", value: "high" }]);
  expect(next?.input.message.text).toBe(draft.text);
  expect(next?.input.commandId).not.toBe(first?.input.commandId);
});

it("sends a separate compact command and returns a message only when accepted", async () => {
  const thread = ThreadId.make("assistant");
  const settings = {
    modelSelection: { instanceId: ProviderInstanceId.make("provider"), model: "model" },
    runtimeMode: "approval-required",
    interactionMode: "plan",
  } as const;
  for (const outcome of ["Success", "Failure"] as const) {
    const send = vi.fn<Parameters<typeof compactAssistantTurn>[2]>(async () => ({ _tag: outcome }));
    const messageId = await compactAssistantTurn(thread, settings, send);
    const input = send.mock.calls[0]?.[0];
    expect(input).toMatchObject({
      ...settings,
      threadId: thread,
      message: { text: "/compact", attachments: [] },
    });
    expect(messageId).toBe(outcome === "Success" ? input?.message.messageId : null);
  }
});
