import type { StartThreadTurnInput } from "@t3tools/client-runtime/operations";
import { modelSelectionsEqual } from "@t3tools/shared/model";
import { CommandId, MessageId } from "@t3tools/contracts";

import { makeQueuedMessageMetadata } from "../../lib/commandMetadata";
import type { ComposerDraft } from "../../state/use-composer-drafts";

type AssistantDraftContent = Pick<ComposerDraft, "text" | "attachments" | "context">;
type AssistantTurnSettings = Required<
  Pick<StartThreadTurnInput, "modelSelection" | "runtimeMode" | "interactionMode">
>;
type PreparedAssistantMessage = Omit<StartThreadTurnInput["message"], "messageId" | "role">;

export interface AssistantTurnAttempt {
  readonly draft: AssistantDraftContent;
  readonly input: StartThreadTurnInput;
}

export function sameAssistantDraftContent(a: AssistantDraftContent, b: AssistantDraftContent) {
  return (
    a.text === b.text &&
    a.context === b.context &&
    a.attachments.length === b.attachments.length &&
    a.attachments.every((attachment, index) => attachment.id === b.attachments[index]?.id)
  );
}

export async function resolveAssistantTurnAttempt(
  previous: AssistantTurnAttempt | null,
  options: {
    readonly threadId: StartThreadTurnInput["threadId"];
    readonly draft: AssistantDraftContent;
    readonly settings: AssistantTurnSettings;
    readonly dispatchMode: StartThreadTurnInput["dispatchMode"];
    readonly prepareMessage: () => Promise<PreparedAssistantMessage | null>;
  },
): Promise<AssistantTurnAttempt | null> {
  const { threadId, draft, settings, dispatchMode, prepareMessage } = options;
  if (
    previous &&
    previous.input.threadId === threadId &&
    previous.input.modelSelection !== undefined &&
    modelSelectionsEqual(previous.input.modelSelection, settings.modelSelection) &&
    previous.input.runtimeMode === settings.runtimeMode &&
    previous.input.interactionMode === settings.interactionMode &&
    sameAssistantDraftContent(previous.draft, draft)
  ) {
    return previous;
  }
  const message = await prepareMessage();
  if (!message) return null;
  const metadata = makeQueuedMessageMetadata();
  return {
    draft,
    input: {
      commandId: CommandId.make(metadata.commandId),
      createdAt: metadata.createdAt,
      creationSource: "mobile",
      threadId,
      message: { ...message, role: "user", messageId: MessageId.make(metadata.messageId) },
      modelSelection: settings.modelSelection,
      runtimeMode: settings.runtimeMode,
      interactionMode: settings.interactionMode,
      ...(dispatchMode ? { dispatchMode } : {}),
    },
  };
}

export async function compactAssistantTurn(
  threadId: StartThreadTurnInput["threadId"],
  settings: AssistantTurnSettings,
  send: (input: StartThreadTurnInput) => Promise<{ readonly _tag: "Success" | "Failure" }>,
) {
  const draft = { text: "/compact", attachments: [] };
  const attempt = await resolveAssistantTurnAttempt(null, {
    threadId,
    draft,
    settings,
    dispatchMode: undefined,
    prepareMessage: async () => draft,
  });
  if (!attempt) return null;
  const result = await send(attempt.input);
  return result._tag === "Failure" ? null : attempt.input.message.messageId;
}
