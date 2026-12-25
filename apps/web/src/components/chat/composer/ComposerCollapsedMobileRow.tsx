import type { EnvironmentId, RunId, ServerProvider, ThreadId } from "@t3tools/contracts";
import { DEFAULT_COMPOSER_PLACEHOLDER, FOLLOW_UP_PLACEHOLDER } from "../../../composerPlaceholder";
import { useGT, useMessages } from "gt-react";
import { PlayIcon } from "lucide-react";
import { cn } from "~/lib/utils";
import type { ComposerImageAttachment } from "../../../composerDraftStore";
import { Spinner } from "../../ui/spinner";
import { CollapsedComposerPromptPreview } from "../CollapsedComposerPromptPreview";
import { ComposerRestingImagePreviews } from "../ComposerAttachmentStrip";
import { CollapsedComposerStopAction } from "../ComposerPrimaryActions";
import type { ExpandedImagePreview } from "../ExpandedImagePreview";
import type { composerContextRecordsFromDraft } from "../../composerContextPresentation";

export interface ComposerCollapsedMobileRowProps {
  readonly environmentId: EnvironmentId;
  readonly activeThreadId: ThreadId | null;
  readonly activeRunId: RunId | null;
  readonly prompt: string;
  readonly selectedProviderSkills: ServerProvider["skills"];
  readonly composerContextRecords: ReturnType<typeof composerContextRecordsFromDraft>;
  readonly resolvedTheme: "light" | "dark";
  readonly showProviderUnavailable: boolean;
  readonly standaloneComposerImages: ReadonlyArray<ComposerImageAttachment>;
  readonly composerImages: ReadonlyArray<ComposerImageAttachment>;
  readonly canOperateThread: boolean;
  readonly canInterrupt: boolean;
  readonly hasMessageToSend: boolean;
  readonly isEditingQueuedMessage: boolean;
  readonly composerSendHeld: boolean;
  readonly isSendBusy: boolean;
  readonly showResumeAction: boolean;
  readonly resumeCompactionTokens: number | null;
  readonly keepFullHistory: boolean;
  readonly primaryActionDisabled: boolean;
  readonly primaryActionLabel: string;
  readonly onExpandMobileComposer: () => void;
  readonly onExpandImage: (preview: ExpandedImagePreview) => void;
  readonly onCopySnapshot: (imageId: string) => Promise<void>;
  readonly onInterrupt: () => void;
  readonly onResume: () => void;
  readonly onSubmit: () => void;
}

export function ComposerCollapsedMobileRow(props: ComposerCollapsedMobileRowProps) {
  const gt = useGT();
  const messages = useMessages();
  const collapsedComposerImagePreviews =
    props.standaloneComposerImages.length > 0 ? (
      <ComposerRestingImagePreviews
        images={props.standaloneComposerImages}
        allImages={props.composerImages}
        resolvedTheme={props.resolvedTheme}
        onExpandImage={props.onExpandImage}
        onCopySnapshot={props.onCopySnapshot}
        onShowMore={props.onExpandMobileComposer}
      />
    ) : null;

  return (
    <div className="flex items-center justify-between gap-2 px-3 py-2">
      <button
        type="button"
        data-chat-composer-transition-prompt="true"
        className={cn(
          "min-w-0 flex-1 truncate rounded-md bg-transparent p-0 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          props.prompt.trim() ? "text-foreground" : "text-placeholder",
        )}
        onPointerDown={(event) => event.preventDefault()}
        onClick={props.onExpandMobileComposer}
        aria-label={gt("Expand composer")}
      >
        {props.prompt.trim() ? (
          <CollapsedComposerPromptPreview
            prompt={props.prompt}
            skills={props.selectedProviderSkills}
            contextRecords={props.composerContextRecords}
            theme={props.resolvedTheme}
          />
        ) : props.showProviderUnavailable ? (
          gt("Enable a provider in Settings")
        ) : (
          messages(props.activeThreadId ? FOLLOW_UP_PLACEHOLDER : DEFAULT_COMPOSER_PLACEHOLDER)
        )}
      </button>
      {collapsedComposerImagePreviews}
      <CollapsedComposerStopAction
        key={`${props.environmentId}:${props.activeThreadId ?? "new"}`}
        canOperateThread={props.canOperateThread}
        canInterrupt={props.canInterrupt}
        runId={props.activeRunId}
        hasSendableContent={props.hasMessageToSend}
        isEditingQueuedMessage={props.isEditingQueuedMessage}
        onInterrupt={props.onInterrupt}
      >
        <button
          type="button"
          data-chat-composer-transition-actions="true"
          className="flex size-8 shrink-0 items-center justify-center rounded-full bg-message-action text-message-action-foreground hover:bg-message-action-hover disabled:opacity-64"
          disabled={props.primaryActionDisabled}
          aria-label={props.primaryActionLabel}
          aria-busy={props.composerSendHeld || props.isSendBusy || undefined}
          onPointerDown={(event) => event.preventDefault()}
          onClick={(event) => {
            event.stopPropagation();
            if (props.showResumeAction) props.onResume();
            else if (props.resumeCompactionTokens !== null && !props.keepFullHistory) {
              props.onExpandMobileComposer();
            } else props.onSubmit();
          }}
        >
          {props.composerSendHeld || props.isSendBusy ? (
            <Spinner size="sm" aria-hidden="true" />
          ) : props.showResumeAction ? (
            <PlayIcon className="size-4 fill-current" aria-hidden="true" />
          ) : (
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path
                d="M8 3L8 13M8 3L4 7M8 3L12 7"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          )}
        </button>
      </CollapsedComposerStopAction>
    </div>
  );
}
