import * as NodeCrypto from "node:crypto";
import { ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";

import { resolveAssistantTurnAttempt } from "./assistant-turn";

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
