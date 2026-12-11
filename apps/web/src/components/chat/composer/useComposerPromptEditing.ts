import type {
  ChatAttachment as ContractChatAttachment,
  ComposerContextId,
  EnvironmentContextRecord,
  PreviewAnnotationPayload,
  ThreadContextRecord,
} from "@t3tools/contracts";
import type { Dispatch, RefObject, SetStateAction } from "react";
import { reviewCommentContextId, terminalContextReference } from "~/lib/composerContextRecords";
import { collectInlineContextIds } from "~/lib/composerContextReferences";
import {
  type ComposerTrigger,
  collapseExpandedComposerCursor,
  detectComposerTrigger,
  expandCollapsedComposerCursor,
  replaceTextRange,
} from "../../../composer-logic";
import {
  type ComposerFileAttachment,
  type ComposerImageAttachment,
  type ComposerThreadTarget,
  useComposerDraftStore,
} from "../../../composerDraftStore";
import { useStableCallback } from "../../../hooks/useStableCallback";
import type { AssistantCitationSourceAnchor } from "../../../lib/assistantTextSelection";
import type { TerminalContextDraft } from "../../../lib/terminalContext";
import type { ReviewCommentContext } from "../../../reviewCommentContext";
import type { PendingUserInput } from "../../../session-logic";
import type {
  ComposerCitationCommentRequest,
  ComposerPromptEditorHandle,
} from "../../ComposerPromptEditorTiptap";
import {
  type QueuedAttachmentContextBinding,
  reconcileAttachmentContextReferences,
  useRetainedContextPayloads,
} from "../composerContextUndo";
import type { ComposerPromptHistoryPosition } from "../composerPromptHistory";
import type { usePendingUserInputDraft } from "../usePendingThreadRequests";
import { reconcileRetainedContextList } from "./composerHelpers";
import type { ChatComposerProps } from "./types";

type ActivePendingProgress = ReturnType<typeof usePendingUserInputDraft>["activePendingProgress"];

export function useComposerPromptEditing({
  promptRef,
  composerEditorRef,
  promptHistoryPositionRef,
  ...input
}: {
  readonly composerDraftTarget: ComposerThreadTarget;
  readonly composerDraftTargetKey: string;
  readonly attachmentDraftTarget: ComposerThreadTarget;
  readonly composerCursor: number;
  readonly isLiteralPendingAnswer: boolean;
  readonly knownSlashCommandNames: ReadonlySet<string>;
  readonly pendingUserInputs: PendingUserInput[];
  readonly activePendingUserInput: PendingUserInput | null;
  readonly activePendingProgress: ActivePendingProgress;
  readonly composerImages: ComposerImageAttachment[];
  readonly composerFiles: ComposerFileAttachment[];
  readonly composerTerminalContexts: TerminalContextDraft[];
  readonly composerPreviewAnnotations: PreviewAnnotationPayload[];
  readonly composerReviewComments: ReviewCommentContext[];
  readonly composerThreadContexts: ThreadContextRecord[];
  readonly composerEnvironmentContexts: EnvironmentContextRecord[];
  readonly activeEditingQueuedAttachments: ReadonlyArray<{
    readonly attachment: ContractChatAttachment;
    readonly url: string | null;
    readonly contextIds?: ReadonlyArray<ComposerContextId> | undefined;
  }> | null;
  readonly activeRemovedEditingQueuedAttachments:
    | ReadonlyArray<QueuedAttachmentContextBinding>
    | undefined;
  readonly setPrompt: (nextPrompt: string) => void;
  readonly setComposerCursor: Dispatch<SetStateAction<number>>;
  readonly setComposerTrigger: (trigger: ComposerTrigger | null) => void;
  readonly followComposerCaret: (trigger: ComposerTrigger | null) => void;
  readonly refreshWorkspaceSnapshotOnTyping: () => void;
  readonly onTypingGuardDraftChange: () => void;
  readonly onChangeActivePendingUserInputCustomAnswer: ChatComposerProps["onChangeActivePendingUserInputCustomAnswer"];
  readonly onRemoveEditingQueuedAttachment: (attachmentId: string) => void;
  readonly onRestoreEditingQueuedAttachment:
    | ((attachment: ContractChatAttachment) => void)
    | undefined;
  readonly promptRef: RefObject<string>;
  readonly composerEditorRef: RefObject<ComposerPromptEditorHandle | null>;
  readonly promptHistoryPositionRef: RefObject<{
    targetKey: string;
    position: ComposerPromptHistoryPosition;
  } | null>;
}) {
  const addComposerDraftImages = useComposerDraftStore((store) => store.addImages);
  const addComposerDraftFiles = useComposerDraftStore((store) => store.addFiles);
  const removeComposerDraftFile = useComposerDraftStore((store) => store.removeFile);
  const setComposerDraftTerminalContexts = useComposerDraftStore(
    (store) => store.setTerminalContexts,
  );
  const removeComposerDraftPreviewAnnotation = useComposerDraftStore(
    (store) => store.removePreviewAnnotation,
  );
  const addComposerDraftPreviewAnnotation = useComposerDraftStore(
    (store) => store.addPreviewAnnotation,
  );
  const removeComposerDraftReviewComment = useComposerDraftStore(
    (store) => store.removeReviewComment,
  );
  const addComposerDraftReviewComment = useComposerDraftStore((store) => store.addReviewComment);
  const setComposerDraftThreadContexts = useComposerDraftStore((store) => store.setThreadContexts);
  const setComposerDraftEnvironmentContexts = useComposerDraftStore(
    (store) => store.setEnvironmentContexts,
  );

  const retainedContextPayloads = useRetainedContextPayloads(input.composerDraftTargetKey);

  const onPromptChange = (
    nextPrompt: string,
    nextCursor: number,
    expandedCursor: number,
    cursorAdjacentToMention: boolean,
    contextIds: string[],
    textChanged: boolean,
    fromHistory = false,
  ) => {
    input.refreshWorkspaceSnapshotOnTyping();
    const trigger = cursorAdjacentToMention
      ? null
      : detectComposerTrigger(nextPrompt, expandedCursor, input.knownSlashCommandNames);
    const updateTrigger = textChanged ? input.setComposerTrigger : input.followComposerCaret;
    if (input.activePendingProgress?.activeQuestion && input.pendingUserInputs.length > 0) {
      if (input.activePendingProgress.activeQuestion.allowCustomAnswer === false) return;
      input.setComposerCursor(nextCursor);
      updateTrigger(trigger);
      input.onChangeActivePendingUserInputCustomAnswer(
        input.activePendingProgress.activeQuestion.id,
        nextPrompt,
        nextCursor,
        expandedCursor,
        cursorAdjacentToMention,
      );
      return;
    }
    input.onTypingGuardDraftChange();
    promptRef.current = nextPrompt;
    input.setPrompt(nextPrompt);
    if (promptHistoryPositionRef.current?.position.recalled !== nextPrompt) {
      promptHistoryPositionRef.current = null;
    }
    const referenced = new Set(contextIds);
    const terminalsReconciled = reconcileRetainedContextList({
      current: input.composerTerminalContexts,
      referenced,
      retained: retainedContextPayloads.terminals,
      getId: (context) => terminalContextReference(context).contextId,
    });
    if (terminalsReconciled.changed) {
      setComposerDraftTerminalContexts(input.composerDraftTarget, terminalsReconciled.next);
    }
    const threadsReconciled = reconcileRetainedContextList({
      current: input.composerThreadContexts,
      referenced,
      retained: retainedContextPayloads.threads,
      getId: (record) => record.contextId,
    });
    if (threadsReconciled.changed) {
      setComposerDraftThreadContexts(input.composerDraftTarget, threadsReconciled.next);
    }
    const environmentsReconciled = reconcileRetainedContextList({
      current: input.composerEnvironmentContexts,
      referenced,
      retained: retainedContextPayloads.environments,
      getId: (record) => record.contextId,
    });
    if (environmentsReconciled.changed) {
      setComposerDraftEnvironmentContexts(input.composerDraftTarget, environmentsReconciled.next);
    }
    for (const comment of input.composerReviewComments) {
      const contextId = reviewCommentContextId(comment.id);
      if (!referenced.has(contextId)) {
        retainedContextPayloads.reviewComments.set(contextId, comment);
        removeComposerDraftReviewComment(input.composerDraftTarget, comment.id);
      }
    }
    const liveReviewIds = new Set<string>(
      input.composerReviewComments.map((comment) => reviewCommentContextId(comment.id)),
    );
    for (const contextId of referenced) {
      if (liveReviewIds.has(contextId)) continue;
      const comment = retainedContextPayloads.reviewComments.get(contextId);
      if (comment) {
        addComposerDraftReviewComment(input.composerDraftTarget, comment, {
          appendReference: false,
        });
      }
    }
    const attachmentChanges = reconcileAttachmentContextReferences({
      referencedContextIds: referenced,
      files: input.composerFiles,
      queuedAttachments: (input.activeEditingQueuedAttachments ?? []).map(
        ({ attachment, contextIds }) => ({
          attachment,
          contextIds: contextIds ?? [],
        }),
      ),
      removedQueuedAttachments: input.activeRemovedEditingQueuedAttachments ?? [],
      fromHistory,
      images: input.composerImages,
      previewAnnotations: input.composerPreviewAnnotations,
      retained: retainedContextPayloads,
    });
    for (const annotationId of attachmentChanges.annotationIdsToRemove) {
      removeComposerDraftPreviewAnnotation(input.composerDraftTarget, annotationId);
    }
    for (const restored of attachmentChanges.annotationsToRestore) {
      if (restored.image) addComposerDraftImages(input.attachmentDraftTarget, [restored.image]);
      addComposerDraftPreviewAnnotation(input.composerDraftTarget, restored.annotation, {
        appendReference: false,
      });
    }
    for (const fileId of attachmentChanges.filesToRemove) {
      removeComposerDraftFile(input.attachmentDraftTarget, fileId);
    }
    if (attachmentChanges.filesToRestore.length > 0) {
      addComposerDraftFiles(input.attachmentDraftTarget, attachmentChanges.filesToRestore);
    }
    for (const attachmentId of attachmentChanges.queuedAttachmentIdsToRemove) {
      input.onRemoveEditingQueuedAttachment(attachmentId);
    }
    for (const attachment of attachmentChanges.queuedAttachmentsToRestore) {
      input.onRestoreEditingQueuedAttachment?.(attachment);
    }
    input.setComposerCursor(nextCursor);
    updateTrigger(trigger);
  };
  const onPromptChangeStable = useStableCallback(onPromptChange);

  const applyPromptReplacement = (
    rangeStart: number,
    rangeEnd: number,
    replacement: string,
    options?: {
      expectedText?: string;
      expandedCursorAfterReplace?: number;
      focusEditorAfterReplace?: boolean;
      citationComment?: {
        start: number;
        sourceAnchor: AssistantCitationSourceAnchor;
        insertedSpaces: ComposerCitationCommentRequest["insertedSpaces"];
      };
    },
  ): boolean => {
    if (
      input.activePendingUserInput &&
      input.activePendingProgress?.activeQuestion?.allowCustomAnswer === false
    ) {
      return false;
    }
    const currentText = promptRef.current;
    const safeStart = Math.max(0, Math.min(currentText.length, rangeStart));
    const safeEnd = Math.max(safeStart, Math.min(currentText.length, rangeEnd));
    if (
      options?.expectedText !== undefined &&
      currentText.slice(safeStart, safeEnd) !== options.expectedText
    ) {
      return false;
    }
    const next = replaceTextRange(promptRef.current, rangeStart, rangeEnd, replacement);
    const nextCursor = collapseExpandedComposerCursor(
      next.text,
      options?.expandedCursorAfterReplace ?? next.cursor,
      input.isLiteralPendingAnswer,
    );
    const nextExpandedCursor = expandCollapsedComposerCursor(
      next.text,
      nextCursor,
      input.isLiteralPendingAnswer,
    );
    if (options?.citationComment) {
      composerEditorRef.current?.requestCitationComment({
        previousValue: currentText,
        value: next.text,
        citationStart: options.citationComment.start,
        sourceAnchor: options.citationComment.sourceAnchor,
        insertedSpaces: options.citationComment.insertedSpaces,
      });
    }
    promptRef.current = next.text;
    const activePendingQuestion = input.activePendingProgress?.activeQuestion;
    if (activePendingQuestion && input.activePendingUserInput) {
      input.onChangeActivePendingUserInputCustomAnswer(
        activePendingQuestion.id,
        next.text,
        nextCursor,
        nextExpandedCursor,
        input.isLiteralPendingAnswer,
      );
    } else {
      input.setPrompt(next.text);
      input.onTypingGuardDraftChange();
    }
    input.setComposerCursor(nextCursor);
    input.setComposerTrigger(
      input.isLiteralPendingAnswer
        ? null
        : detectComposerTrigger(next.text, nextExpandedCursor, input.knownSlashCommandNames),
    );
    if (options?.focusEditorAfterReplace !== false) {
      window.requestAnimationFrame(() => {
        if (promptRef.current !== next.text) return;
        composerEditorRef.current?.focusAt(nextCursor);
      });
    }
    return true;
  };
  const applyPromptReplacementStable = useStableCallback(applyPromptReplacement);

  const readComposerSnapshot = () => {
    const editorSnapshot = composerEditorRef.current?.readSnapshot();
    if (editorSnapshot) return editorSnapshot;
    return {
      value: promptRef.current,
      cursor: input.composerCursor,
      expandedCursor: expandCollapsedComposerCursor(
        promptRef.current,
        input.composerCursor,
        input.isLiteralPendingAnswer,
      ),
      contextIds: input.isLiteralPendingAnswer ? [] : collectInlineContextIds(promptRef.current),
    };
  };
  const readComposerSnapshotStable = useStableCallback(readComposerSnapshot);

  return {
    onPromptChangeStable,
    applyPromptReplacement,
    applyPromptReplacementStable,
    readComposerSnapshot,
    readComposerSnapshotStable,
  };
}
