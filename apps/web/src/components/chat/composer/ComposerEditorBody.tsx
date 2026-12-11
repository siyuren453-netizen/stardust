import type { ServerProvider } from "@t3tools/contracts";
import { useGT } from "gt-react";
import type { ClipboardEvent, Dispatch, RefObject, SetStateAction } from "react";
import { cn } from "~/lib/utils";
import type { ComposerFileAttachment } from "../../../composerDraftStore";
import { ComposerGhostTextHint } from "../../../custom/ComposerGhostTextHint";
import type { useEnvironmentSpeechInput } from "../../../speech/useEnvironmentSpeechInput";
import type { Thread } from "../../../types";
import {
  ComposerContextActionsContext,
  type composerContextRecordsFromDraft,
} from "../../composerContextPresentation";
import {
  type ComposerPromptEditorHandle,
  ComposerPromptEditorTiptap as ComposerPromptEditor,
} from "../../ComposerPromptEditorTiptap";
import { Kbd } from "../../ui/kbd";
import { ComposerFilePreviewDialog } from "../ComposerAttachmentStrip";
import { type ComposerCommandItem, composerSuggestionOptionId } from "../ComposerCommandMenu";
import { ComposerPrimaryActions } from "../ComposerPrimaryActions";
import { ComposerPromptLengthValidation } from "../ComposerPromptLengthValidation";
import { promptSuggestionToAccept } from "../usePromptSuggestion";
import {
  ComposerAttachmentsSection,
  type ComposerAttachmentsSectionProps,
} from "./ComposerAttachmentsSection";
import {
  ComposerCommandOverlays,
  type ComposerCommandOverlaysProps,
} from "./ComposerCommandOverlays";
import type { buildComposerContextActions } from "./composerHelpers";
import type { ApplyPromptReplacementFn } from "./useComposerSelectionAndMenu";

type ContextActions = ReturnType<typeof buildComposerContextActions>;
type SpeechPreview = ReturnType<typeof useEnvironmentSpeechInput>["preview"];
type EditorProps = Parameters<typeof ComposerPromptEditor>[0];

export interface ComposerEditorBodyProps {
  readonly promptRef: RefObject<string>;
  readonly composerEditorRef: RefObject<ComposerPromptEditorHandle | null>;
  readonly composerFormRef: RefObject<HTMLFormElement | null>;
  readonly onBodyElement: (node: HTMLDivElement | null) => (() => void) | void;
  readonly isComposerCollapsedMobile: boolean;
  readonly commandOverlaysProps: Omit<ComposerCommandOverlaysProps, "composerFormRef">;
  readonly attachmentsSectionProps: ComposerAttachmentsSectionProps;
  readonly localGhostSuggestion: string | null;
  readonly onAcceptLocalGhostSuggestion: () => void;
  readonly onDismissLocalGhostSuggestion: () => void;
  readonly onCompositionStart: () => void;
  readonly onCompositionEnd: () => void;
  readonly composerSendHeld: boolean;
  readonly previewFile: ComposerFileAttachment | undefined;
  readonly onRemoveFile: (fileId: string) => void;
  readonly onPreviewFileIdChange: Dispatch<SetStateAction<string | null>>;
  readonly composerContextActions: ContextActions;
  readonly composerDraftTargetKey: string;
  readonly activeThread: Thread | undefined;
  readonly composerSuggestionListId: string;
  readonly composerSuggestionListVisible: boolean;
  readonly activeComposerMenuItem: ComposerCommandItem | null;
  readonly richTextEnabled: boolean;
  readonly isLiteralPendingAnswer: boolean;
  readonly isPathQueryActive: () => boolean;
  readonly editorValue: string;
  readonly composerCursor: number;
  readonly composerContextRecords: ReturnType<typeof composerContextRecordsFromDraft>;
  readonly buildContextClipboardFragment: NonNullable<EditorProps["buildContextClipboardFragment"]>;
  readonly importContextFragment: NonNullable<EditorProps["importContextFragment"]>;
  readonly selectedProviderSkills: ServerProvider["skills"];
  readonly showMobilePendingAnswerActions: boolean;
  readonly onPromptChange: NonNullable<EditorProps["onChange"]>;
  readonly onCommandKeyDown: NonNullable<EditorProps["onCommandKeyDown"]>;
  readonly onPageScrollKeyDown: NonNullable<EditorProps["onPageScrollKeyDown"]>;
  readonly onPageScrollKeyUp: NonNullable<EditorProps["onPageScrollKeyUp"]>;
  readonly onPageScrollRelease: NonNullable<EditorProps["onPageScrollRelease"]>;
  readonly onCitationSubmitAndSend: NonNullable<EditorProps["onCitationSubmitAndSend"]>;
  readonly onCitationDraftSave: NonNullable<EditorProps["onCitationDraftSave"]>;
  readonly onPaste: (event: ClipboardEvent<HTMLElement>) => void;
  readonly placeholder: string;
  readonly offeredPromptSuggestion: string | null;
  readonly applyPromptReplacement: ApplyPromptReplacementFn;
  readonly editorDisabled: boolean;
  readonly canOperateThread: boolean;
  readonly pendingPrimaryAction: Parameters<typeof ComposerPrimaryActions>[0]["pendingAction"];
  readonly isSendBusy: boolean;
  readonly primaryActionSendDisabledReason: string | null;
  readonly primaryActionEnvironmentUnavailable: boolean;
  readonly onPreviousPendingQuestion: () => void;
  readonly onInterrupt: () => void;
  readonly validationMessage: string | null;
  readonly speechPreview: SpeechPreview;
}

export function ComposerEditorBody({
  promptRef,
  composerEditorRef,
  composerFormRef,
  onBodyElement,
  ...props
}: ComposerEditorBodyProps) {
  const gt = useGT();

  return (
    <>
      <div
        ref={onBodyElement}
        data-chat-composer-body="true"
        className={cn(
          "relative px-3.5 pt-2.5 pb-1.5 sm:px-4 sm:pt-4 sm:pb-2",
          props.isComposerCollapsedMobile && "hidden",
        )}
      >
        <ComposerCommandOverlays
          composerFormRef={composerFormRef}
          {...props.commandOverlaysProps}
        />

        <ComposerAttachmentsSection {...props.attachmentsSectionProps} />

        <ComposerGhostTextHint
          suggestion={props.localGhostSuggestion}
          onAccept={props.onAcceptLocalGhostSuggestion}
          onDismiss={props.onDismissLocalGhostSuggestion}
        />

        <div
          onCompositionStart={props.onCompositionStart}
          onCompositionEnd={props.onCompositionEnd}
          className={cn(
            "relative transition-opacity duration-150",
            props.composerSendHeld && "opacity-65",
          )}
        >
          {props.previewFile ? (
            <ComposerFilePreviewDialog
              file={props.previewFile}
              onRemove={props.onRemoveFile}
              onPreviewFileIdChange={props.onPreviewFileIdChange}
            />
          ) : null}
          <ComposerContextActionsContext value={props.composerContextActions}>
            <ComposerPromptEditor
              draftKey={props.composerDraftTargetKey}
              ariaLabel={
                props.activeThread
                  ? gt("Message {title}", { title: props.activeThread.title })
                  : gt("Message", { $context: "noun, label of the message input" })
              }
              suggestionListId={props.composerSuggestionListId}
              activeSuggestionId={
                props.composerSuggestionListVisible && props.activeComposerMenuItem
                  ? composerSuggestionOptionId(
                      props.composerSuggestionListId,
                      props.activeComposerMenuItem.id,
                    )
                  : undefined
              }
              editorRef={composerEditorRef}
              richTextEnabled={props.richTextEnabled}
              literalText={props.isLiteralPendingAnswer}
              isPathQueryActive={props.isPathQueryActive}
              value={props.editorValue}
              cursor={props.composerCursor}
              contextRecords={props.composerContextRecords}
              buildContextClipboardFragment={props.buildContextClipboardFragment}
              importContextFragment={props.importContextFragment}
              skills={props.selectedProviderSkills}
              className={cn(props.showMobilePendingAnswerActions && "max-sm:pb-12")}
              onChange={props.onPromptChange}
              onCommandKeyDown={props.onCommandKeyDown}
              onPageScrollKeyDown={props.onPageScrollKeyDown}
              onPageScrollKeyUp={props.onPageScrollKeyUp}
              onPageScrollRelease={props.onPageScrollRelease}
              onCitationSubmitAndSend={props.onCitationSubmitAndSend}
              onCitationDraftSave={props.onCitationDraftSave}
              onPaste={props.onPaste}
              placeholder={props.placeholder}
              placeholderSuffix={
                props.offeredPromptSuggestion !== null ? (
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-label={gt("Use suggested prompt")}
                    className="pointer-events-auto ml-2 inline-flex cursor-pointer rounded align-[1px] [&:hover_kbd]:text-foreground"
                    onPointerDown={(event) => event.preventDefault()}
                    onClick={() => {
                      const accepted = promptSuggestionToAccept(
                        props.offeredPromptSuggestion,
                        promptRef.current,
                      );
                      if (accepted !== null) props.applyPromptReplacement(0, 0, accepted);
                    }}
                  >
                    <Kbd variant="outline">⇥ Tab</Kbd>
                  </button>
                ) : undefined
              }
              disabled={props.editorDisabled}
            />
          </ComposerContextActionsContext>
          {props.showMobilePendingAnswerActions ? (
            <div
              data-chat-composer-mobile-pending-actions="true"
              className="absolute bottom-0 right-0 flex items-center justify-end gap-1"
            >
              <ComposerPrimaryActions
                compact
                canOperateThread={props.canOperateThread}
                pendingAction={props.pendingPrimaryAction}
                isRunning={false}
                canInterrupt={false}
                isSendBusy={props.isSendBusy}
                sendDisabledReason={props.primaryActionSendDisabledReason}
                isEnvironmentUnavailable={props.primaryActionEnvironmentUnavailable}
                isPreparingWorktree={false}
                hasSendableContent={false}
                preserveComposerFocusOnPointerDown
                onPreviousPendingQuestion={props.onPreviousPendingQuestion}
                onInterrupt={props.onInterrupt}
              />
            </div>
          ) : null}
        </div>
      </div>

      <ComposerPromptLengthValidation message={props.validationMessage} />

      {props.speechPreview ? (
        <div
          aria-label={gt("Live transcription")}
          className="mx-3 mb-3 flex max-h-32 flex-col-reverse overflow-y-auto rounded-lg border border-border/60 bg-muted/30 px-3 py-2 text-sm leading-relaxed break-words whitespace-pre-wrap sm:mx-4"
        >
          <div>
            <span>{props.speechPreview.committed}</span>
            <span className="text-muted-foreground">{props.speechPreview.tentative}</span>
          </div>
        </div>
      ) : null}
    </>
  );
}
