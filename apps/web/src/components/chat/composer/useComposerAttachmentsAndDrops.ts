import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  EnvironmentRequestInvalidError,
  PRIMARY_LOCAL_ENVIRONMENT_ID,
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  type EnvironmentId,
  type ScopedThreadRef,
  type ThreadId,
} from "@t3tools/contracts";
import { serializeComposerFileLink } from "@t3tools/shared/composerTrigger";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import {
  type ClipboardEvent,
  type Dispatch,
  type DragEvent,
  type RefObject,
  type SetStateAction,
  useEffectEvent,
} from "react";
import {
  reviewCommentContextReference,
  threadContextReference,
} from "~/lib/composerContextRecords";
import {
  type ComposerContextReference,
  ensureInlineContextReferences,
  formatInlineContextReference,
  inlineContextReferenceReplacement,
} from "~/lib/composerContextReferences";
import { threadContextAttachment } from "~/lib/threadContextAttachment";
import { readThreadShell } from "~/state/entities";
import { extendReplacementRangeForTrailingSpace } from "../../../composer-logic";
import {
  type ComposerFileAttachment,
  type ComposerImageAttachment,
  type ComposerThreadTarget,
  type DraftId,
  useComposerDraftStore,
} from "../../../composerDraftStore";
import { useStableCallback } from "../../../hooks/useStableCallback";
import type { ShortcutMatchContext } from "../../../keybindings";
import type { AssistantCitationSourceAnchor } from "../../../lib/assistantTextSelection";
import { isLocalEnvironmentDisabled } from "../../../localEnvironment";
import type { PendingUserInput } from "../../../session-logic";
import { readPreparedConnection } from "../../../state/session";
import type { ComposerAttachmentInsertion } from "../../composerAttachmentInsertion";
import {
  importPastedComposerText,
  readPastedComposerContext,
} from "../../composerInlineTokenPaste";
import type { ComposerPromptEditorHandle } from "../../ComposerPromptEditorTiptap";
import { buildPullRequestReferenceContext } from "../../pullRequest/pullRequestDetail.logic";
import { toastManager } from "../../ui/toast";
import {
  clipboardHtmlImageContent,
  imagesToAttachBesidePastedText,
  shouldHandleComposerAttachmentPaste,
} from "../composerAttachmentFiles";
import { insertAttachmentReferencesForDraft } from "../composerAttachmentReferences";
import {
  dataTransferHasComposerMention,
  makeComposerMentionDragHandlers,
} from "../composerMentionDrag";
import { importComposerThreadAttachment } from "../composerThreadImport";
import { type FolderDropTarget, folderDropTarget, resolveDroppedFolderPath } from "../folderDrop";
import { pendingDraftWork } from "../pendingDraftWork";
import { useThreadContextDrop } from "../threadContextDrag";
import { droppedThreadContextRecord } from "../threadContextDrop.logic";
import { useComposerAttachmentIntake } from "../useComposerAttachmentIntake";
import type { useComposerContextImport } from "../useComposerContextImport";
import type { usePendingUserInputDraft } from "../usePendingThreadRequests";
import { splitTransferredFiles } from "../workspaceFileDrop";
import { consumePasteAsTextShortcut } from "./composerHelpers";
import type { ChatComposerHandle } from "./types";
import type {
  ApplyPromptReplacementFn,
  ReadComposerSnapshotFn,
} from "./useComposerSelectionAndMenu";

const isEnvironmentRequestInvalidError = Schema.is(EnvironmentRequestInvalidError);

type ActivePendingProgress = ReturnType<typeof usePendingUserInputDraft>["activePendingProgress"];
type ContextImportApi = ReturnType<typeof useComposerContextImport>;

export function useComposerAttachmentsAndDrops({
  promptRef,
  composerImagesRef,
  composerFilesRef,
  composerEditorRef,
  composerFormRef,
  composerMountedRef,
  attachmentTargetKeyRef,
  isRevertingCheckpointRef,
  pasteAsTextShortcutUntilRef,
  pendingThreadImportsRef,
  ...input
}: {
  readonly environmentId: EnvironmentId;
  readonly primaryEnvironmentId: EnvironmentId | null;
  readonly linkedEnvironments: ReadonlyMap<EnvironmentId, string>;
  readonly routeThreadRef: ScopedThreadRef;
  readonly activeThreadId: ThreadId | null;
  readonly composerDraftTarget: ComposerThreadTarget;
  readonly questionAttachmentTarget: DraftId | null;
  readonly attachmentTargetKey: string;
  readonly canOperateThread: boolean;
  readonly supportsQuestionAttachments: boolean;
  readonly isLiteralPendingAnswer: boolean;
  readonly projectSelectionRequired: boolean;
  readonly speechFreezesEditor: boolean;
  readonly isComposerCollapsedMobile: boolean;
  readonly pendingUserInputs: PendingUserInput[];
  readonly activePendingProgress: ActivePendingProgress;
  readonly activePendingIsResponding: boolean;
  readonly fileStagingLimit: Parameters<typeof useComposerAttachmentIntake>[0]["fileStagingLimit"];
  readonly getShortcutContext: (eventTarget: EventTarget | null) => ShortcutMatchContext;
  readonly setPrompt: (nextPrompt: string) => void;
  readonly setThreadError: (threadId: ThreadId | null, error: string | null) => void;
  readonly setIsDragOverComposer: Dispatch<SetStateAction<boolean>>;
  readonly focusComposer: () => void;
  readonly expandMobileComposer: () => void;
  readonly expandMobileComposerStable: () => void;
  readonly readComposerSnapshot: ReadComposerSnapshotFn;
  readonly readComposerSnapshotStable: ReadComposerSnapshotFn;
  readonly applyPromptReplacement: ApplyPromptReplacementFn;
  readonly applyPromptReplacementStable: ApplyPromptReplacementFn;
  readonly importContextFragment: ContextImportApi["importContextFragment"];
  readonly loadThreadTranscript: ContextImportApi["loadThreadTranscript"];
  readonly countReservedAttachments: ContextImportApi["countReservedAttachments"];
  readonly countReservedAttachmentsStable: ContextImportApi["countReservedAttachmentsStable"];
  readonly addComposerImage: (image: ComposerImageAttachment) => string[];
  readonly addComposerImagesToDraft: (images: ComposerImageAttachment[]) => string[];
  readonly addComposerFilesToDraft: (files: ComposerFileAttachment[]) => string[];
  readonly removeComposerImageFromDraft: (imageId: string) => void;
  readonly promptRef: RefObject<string>;
  readonly composerImagesRef: RefObject<ComposerImageAttachment[]>;
  readonly composerFilesRef: RefObject<ComposerFileAttachment[]>;
  readonly composerEditorRef: RefObject<ComposerPromptEditorHandle | null>;
  readonly composerFormRef: RefObject<HTMLFormElement | null>;
  readonly composerMountedRef: RefObject<boolean>;
  readonly attachmentTargetKeyRef: RefObject<string>;
  readonly isRevertingCheckpointRef: RefObject<boolean>;
  readonly pasteAsTextShortcutUntilRef: RefObject<number>;
  readonly pendingThreadImportsRef: RefObject<Map<string, number>>;
}) {
  const gt = useGT();
  const addComposerDraftReviewComment = useComposerDraftStore((store) => store.addReviewComment);
  const addComposerDraftThreadContexts = useComposerDraftStore((store) => store.addThreadContexts);

  const insertComposerText = (
    text: string,
    position: "cursor" | "end",
    options?: {
      ensureLeadingBoundary?: boolean;
      citationCommentAnchor?: AssistantCitationSourceAnchor;
      clipboardData?: DataTransfer;
    },
  ): boolean => {
    if (
      text.length === 0 ||
      input.activePendingIsResponding ||
      (input.pendingUserInputs.length > 0 && !input.activePendingProgress?.activeQuestion) ||
      input.projectSelectionRequired ||
      input.speechFreezesEditor ||
      (options?.citationCommentAnchor && !composerEditorRef.current)
    ) {
      return false;
    }
    if (options?.clipboardData) {
      text = importPastedComposerText(options.clipboardData, input.importContextFragment);
    }
    const prompt = promptRef.current;
    const cursor =
      position === "cursor" ? input.readComposerSnapshot().expandedCursor : prompt.length;
    const needsLeadingSpace =
      (options?.ensureLeadingBoundary ?? false) &&
      cursor > 0 &&
      !/\s/.test(prompt[cursor - 1] ?? "");
    const rangeEnd = extendReplacementRangeForTrailingSpace(prompt, cursor, text);
    return input.applyPromptReplacement(
      cursor,
      rangeEnd,
      needsLeadingSpace ? ` ${text}` : text,
      options?.citationCommentAnchor
        ? {
            citationComment: {
              start: cursor + (needsLeadingSpace ? 1 : 0),
              sourceAnchor: options.citationCommentAnchor,
              insertedSpaces: { before: needsLeadingSpace, after: rangeEnd === cursor },
            },
            focusEditorAfterReplace: false,
          }
        : undefined,
    );
  };
  const insertComposerTextStable = useStableCallback(insertComposerText);

  const insertAttachmentReferences = (
    references: ReadonlyArray<ComposerContextReference>,
    selection?: { start: number; end: number },
    pendingInsertion?: ComposerAttachmentInsertion,
  ): boolean => {
    if (references.length === 0) return false;
    if (input.questionAttachmentTarget) return false;
    return insertAttachmentReferencesForDraft({
      target: input.composerDraftTarget,
      liveAttachmentTargetKey: attachmentTargetKeyRef.current,
      references,
      insertReferences: () => {
        if (pendingInsertion?.insert(references)) return true;
        if (selection) {
          const edit = inlineContextReferenceReplacement(promptRef.current, selection, references);
          return input.applyPromptReplacementStable(edit.start, edit.end, edit.text);
        }
        const text = references.map(formatInlineContextReference).join(" ");
        const inserted = insertComposerTextStable(`${text} `, "cursor", {
          ensureLeadingBoundary: true,
        });
        if (!inserted) {
          input.setPrompt(ensureInlineContextReferences(promptRef.current, references));
        }
        return true;
      },
    });
  };

  const { addComposerAttachments, removeComposerImage, foldPastedText } =
    useComposerAttachmentIntake({
      activeThreadId: input.activeThreadId,
      activePendingProgress: input.activePendingProgress,
      activePendingIsResponding: input.activePendingIsResponding,
      pendingUserInputs: input.pendingUserInputs,
      supportsQuestionAttachments: input.supportsQuestionAttachments,
      isLiteralPendingAnswer: input.isLiteralPendingAnswer,
      projectSelectionRequired: input.projectSelectionRequired,
      questionAttachmentTarget: input.questionAttachmentTarget,
      attachmentTargetKey: input.attachmentTargetKey,
      fileStagingLimit: input.fileStagingLimit,
      promptRef,
      composerImagesRef,
      composerFilesRef,
      composerEditorRef,
      isRevertingCheckpointRef,
      setThreadError: input.setThreadError,
      countReservedAttachments: input.countReservedAttachments,
      addComposerImage: input.addComposerImage,
      addComposerImagesToDraft: input.addComposerImagesToDraft,
      addComposerFilesToDraft: input.addComposerFilesToDraft,
      removeComposerImageFromDraft: input.removeComposerImageFromDraft,
      insertAttachmentReferences,
    });

  const insertComposerTextAtEnd: ChatComposerHandle["insertTextAtEnd"] = (text, options) => {
    const inserted = insertComposerText(text, "end", options);
    if (inserted && input.isComposerCollapsedMobile) {
      input.expandMobileComposer();
    }
    return inserted;
  };
  const insertComposerTextAtEndStable = useStableCallback(insertComposerTextAtEnd);

  const insertComposerFolders = async (
    folders: File[],
    target: FolderDropTarget,
    draftKey: string,
  ) => {
    const bridge = window.desktopBridge;
    for (const folder of folders) {
      const droppedPath = resolveDroppedFolderPath(folder, bridge?.getPathForFile);
      const path =
        droppedPath === null || typeof target === "string"
          ? droppedPath
          : ((await bridge
              ?.toLocalBackendPath(target.wslBackendId, droppedPath)
              .catch(() => null)) ?? null);
      if (!composerMountedRef.current || attachmentTargetKeyRef.current !== draftKey) return;
      if (path === null) {
        toastManager.add({
          type: "error",
          title: gt('Couldn\'t get the path of "{name}"', { name: folder.name }),
          description: gt("Type the folder path with @ instead."),
        });
        continue;
      }
      const inserted = insertComposerTextAtEndStable(`${serializeComposerFileLink(path)} `, {
        ensureLeadingBoundary: true,
      });
      if (!inserted) {
        toastManager.add({
          type: "error",
          title: gt("Unable to add folder"),
          description: gt("The composer is busy; try again once it is ready."),
        });
        break;
      }
    }
    input.focusComposer();
  };

  const addComposerFolders = (folders: File[]) => {
    const target = folderDropTarget({
      localEnvironmentDisabled: isLocalEnvironmentDisabled(),
      environmentId: input.environmentId,
      primaryEnvironmentId: input.primaryEnvironmentId,
      connection: readPreparedConnection(input.environmentId),
      isDesktopRenderer: window.desktopBridge !== undefined,
      primaryRunsInWsl:
        window.desktopBridge
          ?.getLocalEnvironmentBootstraps()
          .some(
            (bootstrap) =>
              bootstrap.id === PRIMARY_LOCAL_ENVIRONMENT_ID &&
              typeof bootstrap.runningDistro === "string",
          ) === true,
    });
    if (target === "remote") {
      toastManager.add({
        type: "error",
        title: gt("Folders can only be referenced on a server running on this computer"),
      });
      return;
    }
    const draftKey = attachmentTargetKeyRef.current;
    pendingDraftWork.begin(draftKey);
    void insertComposerFolders(folders, target, draftKey).finally(() =>
      pendingDraftWork.end(draftKey),
    );
  };
  const addComposerFoldersStable = useStableCallback(addComposerFolders);

  const handleComposerPaste = (
    clipboardData: DataTransfer,
    bypassAutoAttachment: boolean,
    attachmentsOnly = false,
  ): boolean => {
    const { files, folders } = splitTransferredFiles(clipboardData);
    const plainText = clipboardData.getData("text/plain");
    const pastedContext =
      !input.isLiteralPendingAnswer &&
      (readPastedComposerContext(clipboardData)?.records.length ?? 0) > 0;
    const canAttachFiles = !pastedContext && input.activeThreadId !== null && files.length > 0;
    const htmlImageContent =
      canAttachFiles && plainText.length > 0
        ? clipboardHtmlImageContent(clipboardData.getData("text/html"))
        : "none";
    if (
      folders.length > 0 ||
      (canAttachFiles &&
        shouldHandleComposerAttachmentPaste({
          files,
          plainText,
          bypassAutoAttachment,
          htmlIsOnlyImage: htmlImageContent === "only-image",
        }))
    ) {
      if (folders.length > 0) addComposerFoldersStable(folders);
      if (files.length > 0) {
        void addComposerAttachments(files, { skipImageInlineChip: bypassAutoAttachment });
      }
      return true;
    }

    if (pastedContext || attachmentsOnly) return false;
    const imagesBesideText = imagesToAttachBesidePastedText({
      files,
      plainText,
      bypassAutoAttachment,
      htmlHasImageAndText: htmlImageContent === "image-and-text",
    });
    if (imagesBesideText.length > 0) void addComposerAttachments(imagesBesideText);
    return foldPastedText(plainText, bypassAutoAttachment);
  };

  const onComposerPaste = (event: ClipboardEvent<HTMLElement>) => {
    const bypassAutoAttachment = consumePasteAsTextShortcut(pasteAsTextShortcutUntilRef);
    if (handleComposerPaste(event.clipboardData, bypassAutoAttachment)) {
      event.preventDefault();
      event.stopPropagation();
    }
  };
  const onComposerPasteStable = useStableCallback(onComposerPaste);

  const focusAfterAttaching = () => {
    if (input.isComposerCollapsedMobile) input.expandMobileComposerStable();
    else if (!input.getShortcutContext(document.activeElement).composerFocus) input.focusComposer();
  };

  const addDroppedFilesStable = useStableCallback((files: File[]) => {
    void addComposerAttachments(files);
    focusAfterAttaching();
  });

  const pasteAttachments: ChatComposerHandle["pasteAttachments"] = (
    clipboardData,
    bypassAutoAttachment,
  ) => {
    if (
      !input.canOperateThread ||
      input.projectSelectionRequired ||
      input.speechFreezesEditor ||
      isRevertingCheckpointRef.current
    ) {
      return false;
    }
    const shortcutArmed = consumePasteAsTextShortcut(pasteAsTextShortcutUntilRef);
    if (!handleComposerPaste(clipboardData, bypassAutoAttachment || shortcutArmed, true)) {
      return false;
    }
    focusAfterAttaching();
    return true;
  };
  const pasteAttachmentsStable = useStableCallback(pasteAttachments);

  const insertContextReferencesAtCaretStable = useStableCallback(
    (references: ReadonlyArray<ComposerContextReference>): boolean =>
      insertComposerText(`${references.map(formatInlineContextReference).join(" ")} `, "cursor", {
        ensureLeadingBoundary: true,
      }),
  );

  const composerMentionDragHandlers = makeComposerMentionDragHandlers({
    insertMentionAtEnd: (text) =>
      insertComposerTextAtEndStable(text, { ensureLeadingBoundary: true }),
    insertPullRequestAtEnd: (pullRequest) => {
      const comment = buildPullRequestReferenceContext(pullRequest);
      const inserted = insertComposerTextAtEndStable(
        `${formatInlineContextReference(reviewCommentContextReference(comment))} `,
        { ensureLeadingBoundary: true },
      );
      if (inserted) {
        addComposerDraftReviewComment(input.composerDraftTarget, comment, {
          appendReference: false,
        });
      }
      return inserted;
    },
    setDragActive: input.setIsDragOverComposer,
    onInsertRejected: () => {
      toastManager.add({
        type: "error",
        title: gt("Unable to add to chat"),
        description: gt("The composer is busy; try again once it is ready."),
      });
    },
  });

  const attachDroppedThreadFile = useEffectEvent((file: File) => addComposerAttachments([file]));
  const importDroppedThread = useEffectEvent(
    async (ref: ScopedThreadRef, isActive: () => boolean) => {
      const targetKey = input.attachmentTargetKey;
      pendingDraftWork.begin(targetKey);
      const loadingToast = toastManager.add({
        type: "loading",
        title: gt("Loading thread context…"),
        timeout: 0,
        data: { threadRef: input.routeThreadRef, hideCopyButton: true },
      });
      const importResult = await settlePromise(() =>
        importComposerThreadAttachment({
          targetKey,
          pendingImports: pendingThreadImportsRef.current,
          countReservedAttachments: input.countReservedAttachmentsStable,
          load: async () => {
            const result = await input.loadThreadTranscript({
              environmentId: ref.environmentId,
              input: { threadId: ref.threadId },
            });
            if (result._tag !== "Success") {
              throw squashAtomCommandFailure(result);
            }
            return threadContextAttachment(ref.environmentId, result.value);
          },
          isActive,
          attach: attachDroppedThreadFile,
          onLimitReached: () => {
            if (input.activeThreadId) {
              input.setThreadError(
                input.activeThreadId,
                gt(
                  "{count, plural, one {You can attach up to {count} files per message.} other {You can attach up to {count} files per message.}}",
                  {
                    count: PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
                  },
                ),
              );
            }
          },
        }),
      );
      if (importResult._tag === "Failure" && isActive()) {
        const error = squashAtomCommandFailure(importResult);
        toastManager.add({
          type: "error",
          title: gt("Unable to read the dropped thread"),
          description:
            isEnvironmentRequestInvalidError(error) &&
            error.reason === "thread_transcript_too_large"
              ? gt("This thread exceeds the attachment size limit. Try a shorter thread.")
              : gt("Check that its environment is connected and up to date, then try again."),
        });
      }
      toastManager.close(loadingToast);
      pendingDraftWork.end(targetKey);
    },
  );

  useThreadContextDrop(
    composerFormRef,
    input.environmentId,
    input.attachmentTargetKey,
    (refs, isActive) => {
      const records = refs.flatMap((ref) => {
        if (
          ref.environmentId !== input.environmentId &&
          !input.linkedEnvironments.has(ref.environmentId)
        ) {
          void importDroppedThread(
            ref,
            () => isActive() && attachmentTargetKeyRef.current === input.attachmentTargetKey,
          );
          return [];
        }
        const record = droppedThreadContextRecord(ref, readThreadShell(ref));
        return record ? [record] : [];
      });
      if (records.length === 0) return;
      if (input.questionAttachmentTarget !== null) {
        const canAnswer =
          input.canOperateThread &&
          !input.activePendingIsResponding &&
          input.activePendingProgress?.activeQuestion?.allowCustomAnswer !== false;
        const text = `${records
          .map((record) => formatInlineContextReference(threadContextReference(record)))
          .join(" ")} `;
        const snapshot = input.readComposerSnapshotStable();
        const cursor = snapshot.expandedCursor;
        const leadingSpace = cursor > 0 && !/\s/.test(snapshot.value[cursor - 1] ?? "");
        const inserted =
          canAnswer &&
          input.applyPromptReplacementStable(
            cursor,
            extendReplacementRangeForTrailingSpace(snapshot.value, cursor, text),
            leadingSpace ? ` ${text}` : text,
          );
        if (!inserted) {
          toastManager.add({
            type: "error",
            title: gt("Unable to add thread"),
            description: gt("The composer is busy; try again once it is ready."),
          });
          return;
        }
        addComposerDraftThreadContexts(input.questionAttachmentTarget, records, {
          appendReference: false,
        });
        if (input.isComposerCollapsedMobile) input.expandMobileComposerStable();
      } else {
        addComposerDraftThreadContexts(input.composerDraftTarget, records);
      }
    },
  );

  const onComposerMentionDragLeaveCapture = (event: DragEvent<HTMLFormElement>) => {
    if (!dataTransferHasComposerMention(event.dataTransfer.types)) return;
    event.stopPropagation();
    const nextTarget = event.relatedTarget;
    if (nextTarget instanceof Node && event.currentTarget.contains(nextTarget)) return;
    input.setIsDragOverComposer(false);
  };

  return {
    insertComposerTextStable,
    insertComposerTextAtEndStable,
    addComposerAttachments,
    removeComposerImage,
    foldPastedText,
    addComposerFoldersStable,
    onComposerPasteStable,
    addDroppedFilesStable,
    pasteAttachmentsStable,
    insertContextReferencesAtCaretStable,
    composerMentionDragHandlers,
    onComposerMentionDragLeaveCapture,
  };
}
