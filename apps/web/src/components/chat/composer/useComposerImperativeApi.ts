import type {
  EnvironmentContextRecord,
  EnvironmentId,
  ModelSelection,
  PreviewAnnotationPayload,
  ProviderDriverKind,
  ProviderInstanceId,
  ResponseContextRecord,
  ServerProvider,
  ThreadContextRecord,
} from "@t3tools/contracts";
import { msg } from "gt-react";
import { type Dispatch, type RefObject, type SetStateAction, useImperativeHandle } from "react";
import { flushSync } from "react-dom";
import { terminalContextReference } from "~/lib/composerContextRecords";
import { insertInlineContextReference } from "~/lib/composerContextReferences";
import { randomUUID } from "~/lib/utils";
import {
  type ComposerTrigger,
  clampCollapsedComposerCursor,
  collapseExpandedComposerCursor,
  detectComposerTrigger,
  expandCollapsedComposerCursor,
  formatAssistantCitationForComposer,
} from "../../../composer-logic";
import {
  type ComposerFileAttachment,
  type ComposerImageAttachment,
  type ComposerThreadTarget,
  useComposerDraftStore,
} from "../../../composerDraftStore";
import { m as resolveMessage } from "../../../i18n/messages";
import type { AssistantCitationSourceAnchor } from "../../../lib/assistantTextSelection";
import type { TerminalContextDraft, TerminalContextSelection } from "../../../lib/terminalContext";
import type { ReviewCommentContext } from "../../../reviewCommentContext";
import type { PendingApproval } from "../../../session-logic";
import type { Thread } from "../../../types";
import type { ComposerPromptEditorHandle } from "../../ComposerPromptEditorTiptap";
import { toastManager } from "../../ui/toast";
import { markOpenToEffort, markOpenToPermissions } from "../composerEventScope";
import { getComposerReasoningStep } from "../composerProviderState";
import { getComposerSubmissionValidationMessage } from "../composerSubmission";
import { pendingDraftWork } from "../pendingDraftWork";
import { countPreparingComposerImages } from "../preparingComposerImages";
import { useApplyThreadModelPick } from "../useApplyThreadModelPick";
import type { useComposerAttachmentIntake } from "../useComposerAttachmentIntake";
import type { useComposerProviderModel } from "../useComposerProviderModel";
import type { usePendingUserInputDraft } from "../usePendingThreadRequests";
import { consumePasteAsTextShortcut } from "./composerHelpers";
import type { ChatComposerHandle } from "./types";
import type {
  ApplyPromptReplacementFn,
  ReadComposerSnapshotFn,
} from "./useComposerSelectionAndMenu";

type ActivePendingProgress = ReturnType<typeof usePendingUserInputDraft>["activePendingProgress"];
type ComposerModelOptions = ReturnType<typeof useComposerProviderModel>["composerModelOptions"];
type FoldPastedTextFn = ReturnType<typeof useComposerAttachmentIntake>["foldPastedText"];

export function useComposerImperativeApi({
  composerRef,
  composerEditorRef,
  composerFormRef,
  composerBlurFrameRef,
  pasteAsTextShortcutUntilRef,
  promptRef,
  composerImagesRef,
  composerFilesRef,
  composerTerminalContextsRef,
  providerInputRejectedRef,
  ...input
}: {
  readonly composerRef: RefObject<ChatComposerHandle | null>;
  readonly composerEditorRef: RefObject<ComposerPromptEditorHandle | null>;
  readonly composerFormRef: RefObject<HTMLFormElement | null>;
  readonly composerBlurFrameRef: RefObject<number | null>;
  readonly pasteAsTextShortcutUntilRef: RefObject<number>;
  readonly promptRef: RefObject<string>;
  readonly composerImagesRef: RefObject<ComposerImageAttachment[]>;
  readonly composerFilesRef: RefObject<ComposerFileAttachment[]>;
  readonly composerTerminalContextsRef: RefObject<TerminalContextDraft[]>;
  readonly providerInputRejectedRef: RefObject<boolean>;
  readonly environmentId: EnvironmentId;
  readonly routeKind: "server" | "draft";
  readonly activeThread: Thread | undefined;
  readonly composerDraftTarget: ComposerThreadTarget;
  readonly attachmentTargetKey: string;
  readonly composerCursor: number;
  readonly isLiteralPendingAnswer: boolean;
  readonly isEditingQueuedMessage: boolean;
  readonly isComposerModelPickerOpen: boolean;
  readonly projectSelectionRequired: boolean;
  readonly speechFreezesEditor: boolean;
  readonly pendingUserInputsLength: number;
  readonly activePendingProgress: ActivePendingProgress;
  readonly pendingApprovals: PendingApproval[];
  readonly heldRequestIds: ReadonlySet<string>;
  readonly knownSlashCommandNames: ReadonlySet<string>;
  readonly composerModelOptions: ComposerModelOptions;
  readonly composerTerminalContexts: TerminalContextDraft[];
  readonly composerPreviewAnnotations: PreviewAnnotationPayload[];
  readonly composerReviewComments: ReviewCommentContext[];
  readonly composerThreadContexts: ThreadContextRecord[];
  readonly composerEnvironmentContexts: EnvironmentContextRecord[];
  readonly selectedProvider: ProviderDriverKind;
  readonly selectedInstanceId: ProviderInstanceId;
  readonly selectedModel: string;
  readonly selectedProviderModels: ReadonlyArray<ServerProvider["models"][number]>;
  readonly selectedPromptEffort: string | null;
  readonly selectedModelSelection: ModelSelection;
  readonly reportedModelSelection: ModelSelection | null | undefined;
  readonly multipleModelSelections: ReadonlyArray<ModelSelection> | null;
  readonly noProviderAvailable: boolean;
  readonly providerSendBlockReason: string | null;
  readonly setMultipleModelSelections: Dispatch<
    SetStateAction<ReadonlyArray<ModelSelection> | null>
  >;
  readonly setIsComposerModelPickerOpen: Dispatch<SetStateAction<boolean>>;
  readonly setIsComposerFocused: Dispatch<SetStateAction<boolean>>;
  readonly setComposerHighlightedItemId: Dispatch<SetStateAction<string | null>>;
  readonly setComposerCursor: Dispatch<SetStateAction<number>>;
  readonly setComposerTrigger: (trigger: ComposerTrigger | null) => void;
  readonly resetComposerTrigger: (trigger: ComposerTrigger | null) => void;
  readonly setProviderInputSubmissionError: Dispatch<SetStateAction<string | null>>;
  readonly setComposerDraftReplyTo: (
    target: ComposerThreadTarget,
    replyTo: ResponseContextRecord | null,
  ) => void;
  readonly insertComposerDraftTerminalContext: (
    target: ComposerThreadTarget,
    prompt: string,
    context: TerminalContextDraft,
    index: number,
  ) => boolean;
  readonly addDroppedFilesStable: (files: File[]) => void;
  readonly addComposerFoldersStable: (folders: File[]) => void;
  readonly insertComposerTextStable: (
    text: string,
    position: "cursor" | "end",
    options?: {
      ensureLeadingBoundary?: boolean;
      citationCommentAnchor?: AssistantCitationSourceAnchor;
      clipboardData?: DataTransfer;
    },
  ) => boolean;
  readonly insertComposerTextAtEndStable: ChatComposerHandle["insertTextAtEnd"];
  readonly pasteAttachmentsStable: ChatComposerHandle["pasteAttachments"];
  readonly foldPastedText: FoldPastedTextFn;
  readonly focusComposer: () => void;
  readonly openModelPickerStable: () => void;
  readonly applyPromptReplacementStable: ApplyPromptReplacementFn;
  readonly readComposerSnapshotStable: ReadComposerSnapshotFn;
  readonly compactThreadContextStable: () => void;
}) {
  const applyThreadModelPick = useApplyThreadModelPick();

  useImperativeHandle(
    composerRef,
    () => ({
      focusAtEnd: () => {
        composerEditorRef.current?.focusAtEnd();
      },
      focusAt: (cursor: number) => {
        composerEditorRef.current?.focusAt(cursor);
      },
      addDroppedFiles: input.addDroppedFilesStable,
      addDroppedFolders: input.addComposerFoldersStable,
      hasPendingAttachments: () =>
        countPreparingComposerImages(input.attachmentTargetKey) > 0 ||
        pendingDraftWork.has(input.attachmentTargetKey),
      insertTextAtEnd: input.insertComposerTextAtEndStable,
      pasteAttachments: input.pasteAttachmentsStable,
      pasteTextAtEnd: (text: string, options) => {
        if (input.speechFreezesEditor) return false;
        const shortcutArmed = consumePasteAsTextShortcut(pasteAsTextShortcutUntilRef);
        const bypassAutoAttachment = options?.bypassAutoAttachment === true || shortcutArmed;
        const promptLength = promptRef.current.length;
        if (
          !input.foldPastedText(text, bypassAutoAttachment, {
            start: promptLength,
            end: promptLength,
          })
        ) {
          return false;
        }
        input.focusComposer();
        return true;
      },
      citeAssistantText: (citation, sourceAnchor) =>
        input.insertComposerTextStable(
          formatAssistantCitationForComposer(citation, citation.comment),
          "cursor",
          { ensureLeadingBoundary: true, citationCommentAnchor: sourceAnchor },
        ),
      replyToResponse: (response) => {
        if (input.pendingUserInputsLength > 0 || input.projectSelectionRequired) return false;
        input.setComposerDraftReplyTo(input.composerDraftTarget, response);
        input.focusComposer();
        return true;
      },
      openModelPicker: input.openModelPickerStable,
      stepReasoningEffort: (direction) => {
        if (
          input.noProviderAvailable ||
          input.pendingUserInputsLength > 0 ||
          input.isEditingQueuedMessage
        ) {
          return;
        }
        const change = getComposerReasoningStep({
          provider: input.selectedProvider,
          instanceId: input.selectedInstanceId,
          model: input.selectedModel,
          models: input.selectedProviderModels,
          modelOptions: input.composerModelOptions?.[input.selectedInstanceId],
          reportedModelSelection: input.reportedModelSelection,
          prompt: promptRef.current,
          cursor: input.readComposerSnapshotStable().expandedCursor,
          direction,
        });
        if (!change) return;
        useComposerDraftStore
          .getState()
          .setProviderModelOptions(
            input.composerDraftTarget,
            input.selectedProvider,
            change.modelOptions,
            {
              instanceId: input.selectedInstanceId,
              model: input.selectedModel,
              persistSticky: true,
            },
          );
        applyThreadModelPick(input.composerDraftTarget);
        if (change.prompt !== promptRef.current) {
          input.applyPromptReplacementStable(0, promptRef.current.length, change.prompt, {
            expandedCursorAfterReplace: change.cursor,
          });
        }
      },
      toggleModelPicker: () => {
        if (input.isComposerModelPickerOpen) {
          input.setIsComposerModelPickerOpen(false);
        } else {
          input.openModelPickerStable();
        }
      },
      openControl: (command) => {
        if (composerBlurFrameRef.current !== null) {
          window.cancelAnimationFrame(composerBlurFrameRef.current);
          composerBlurFrameRef.current = null;
        }
        flushSync(() => input.setIsComposerFocused(true));
        const shell = composerFormRef.current?.closest('[data-slot="composer-shell"]');
        const trigger = Array.from(
          shell?.querySelectorAll<HTMLButtonElement>(
            `button[data-composer-shortcut~="${command}"]:not(:disabled)`,
          ) ?? [],
        ).find(
          (element) =>
            !element.closest("[inert]") && element.checkVisibility({ visibilityProperty: true }),
        );
        if (!trigger) return;
        trigger.focus({ preventScroll: true });
        if (command === "composer.mode") markOpenToPermissions(trigger);
        if (command === "composer.effort") markOpenToEffort(trigger);
        trigger.click();
      },
      compactContext: input.compactThreadContextStable,
      isModelPickerOpen: () => input.isComposerModelPickerOpen,
      isCaretAtStart: () => {
        const range = composerEditorRef.current?.readSelectionRange();
        return range !== undefined && range.start === 0 && range.end === 0;
      },
      readSnapshot: () => input.readComposerSnapshotStable(),
      resetCursorState: (options?: {
        cursor?: number;
        prompt?: string;
        detectTrigger?: boolean;
      }) => {
        const promptForState = options?.prompt ?? promptRef.current;
        const cursor = clampCollapsedComposerCursor(
          promptForState,
          options?.cursor ?? 0,
          input.isLiteralPendingAnswer,
        );
        input.setComposerHighlightedItemId(null);
        input.setComposerCursor(cursor);
        input.resetComposerTrigger(
          options?.detectTrigger && !input.isLiteralPendingAnswer
            ? detectComposerTrigger(
                promptForState,
                expandCollapsedComposerCursor(promptForState, cursor),
                input.knownSlashCommandNames,
              )
            : null,
        );
      },
      addTerminalContext: (selection: TerminalContextSelection) => {
        if (!input.activeThread) return;
        if (input.activePendingProgress) {
          toastManager.add({
            type: "info",
            title: resolveMessage(msg("Terminal output can't be added to a question answer.")),
            description: resolveMessage(
              msg("Answer or dismiss the question first, then add it to chat."),
            ),
          });
          return;
        }
        const snapshot = input.readComposerSnapshotStable();
        const context = {
          id: randomUUID(),
          threadId: input.activeThread.id,
          createdAt: new Date().toISOString(),
          ...selection,
        };
        const insertion = insertInlineContextReference(
          snapshot.value,
          snapshot.expandedCursor,
          terminalContextReference(context),
        );
        const nextCollapsedCursor = collapseExpandedComposerCursor(
          insertion.prompt,
          insertion.cursor,
        );
        const inserted = input.insertComposerDraftTerminalContext(
          input.composerDraftTarget,
          insertion.prompt,
          context,
          input.composerTerminalContexts.length,
        );
        if (!inserted) return;
        promptRef.current = insertion.prompt;
        input.setComposerCursor(nextCollapsedCursor);
        input.setComposerTrigger(
          detectComposerTrigger(insertion.prompt, insertion.cursor, input.knownSlashCommandNames),
        );
        window.requestAnimationFrame(() => {
          composerEditorRef.current?.focusAt(nextCollapsedCursor);
        });
      },
      getSendContext: () => ({
        answeringPendingUserInput: input.activePendingProgress !== null,
        shownPendingApprovalIds: input.pendingApprovals
          .map((approval) => approval.requestId)
          .filter((requestId) => !input.heldRequestIds.has(requestId)),
        prompt: promptRef.current,
        images: composerImagesRef.current,
        files: composerFilesRef.current,
        terminalContexts: composerTerminalContextsRef.current,
        previewAnnotations: input.composerPreviewAnnotations,
        reviewComments: input.composerReviewComments,
        threadContexts: input.composerThreadContexts,
        environmentContexts: input.composerEnvironmentContexts,
        selectedPromptEffort: input.selectedPromptEffort,
        selectedModelSelection: input.selectedModelSelection,
        multipleModelSelections:
          input.routeKind === "draft" && input.multipleModelSelections !== null
            ? input.multipleModelSelections.map((selection) =>
                selection.instanceId === input.selectedModelSelection.instanceId &&
                selection.model === input.selectedModelSelection.model
                  ? input.selectedModelSelection
                  : selection,
              )
            : null,
        providerAvailable:
          input.multipleModelSelections !== null ||
          (!input.noProviderAvailable && input.providerSendBlockReason === null),
        selectedProvider: input.selectedProvider,
        selectedModel: input.selectedModel,
        selectedProviderModels: input.selectedProviderModels,
      }),
      setMultipleModelSelections: input.setMultipleModelSelections,
      validateProviderInput: (providerInput: string) => {
        const validationMessage = getComposerSubmissionValidationMessage({
          prompt: promptRef.current,
          providerInput,
          submissionTarget: "provider-turn",
        });
        providerInputRejectedRef.current = validationMessage !== null;
        input.setProviderInputSubmissionError(validationMessage);
        return validationMessage === null;
      },
    }),
    [
      applyThreadModelPick,
      composerBlurFrameRef,
      composerEditorRef,
      composerFilesRef,
      composerFormRef,
      composerImagesRef,
      composerTerminalContextsRef,
      input,
      pasteAsTextShortcutUntilRef,
      promptRef,
      providerInputRejectedRef,
    ],
  );
}
