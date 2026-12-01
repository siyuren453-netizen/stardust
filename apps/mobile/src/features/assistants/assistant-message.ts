import type { EnvironmentId } from "@t3tools/contracts";
import { restoreAttachmentOnlyBootstrapPrompt } from "@t3tools/shared/composerContextReferences";
import { Effect } from "effect";

import { prepareTurnAttachments } from "../../lib/attachmentUpload";
import {
  serializeComposerMessageForServer,
  uploadedComposerContext,
} from "../../lib/composerContext";
import type { ComposerDraft } from "../../state/use-composer-drafts";

export const prepareAssistantMessage = Effect.fn("prepareAssistantMessage")(function* (
  draft: Pick<ComposerDraft, "text" | "attachments" | "context">,
  options: Pick<
    Parameters<typeof prepareTurnAttachments>[0],
    "supportsImageUploads" | "uploadAttachment"
  > & { readonly environmentId: EnvironmentId },
) {
  const prepared = yield* prepareTurnAttachments({ ...options, attachments: draft.attachments });
  if (prepared.status !== "ready") return null;
  return {
    ...serializeComposerMessageForServer(
      restoreAttachmentOnlyBootstrapPrompt(draft.text.trim(), prepared.attachments.length > 0),
      uploadedComposerContext(draft.context, draft.attachments, prepared.attachments),
    ),
    attachments: prepared.attachments,
  };
});
