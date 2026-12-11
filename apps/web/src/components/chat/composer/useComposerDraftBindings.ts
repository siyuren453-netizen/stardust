import type {
  ChatAttachment as ContractChatAttachment,
  ChatFileAttachment,
  ComposerContextId,
  EnvironmentId,
  ProjectId,
  ScopedThreadRef,
  ThreadId,
} from "@t3tools/contracts";
import {
  formatComposerContextReference,
  toKindScopedComposerContextId,
} from "@t3tools/shared/composerContextReferences";
import { useGT } from "gt-react";
import { type RefObject, useState } from "react";
import { m } from "~/i18n/messages";
import { collectInlineContextIds } from "~/lib/composerContextReferences";
import { useOpenPrLink } from "~/lib/openPullRequestLink";
import {
  type ComposerFileAttachment,
  type ComposerImageAttachment,
  type ComposerThreadTarget,
  type DraftId,
  composerFileNeedsReattach,
  useComposerDraftStore,
  useComposerThreadDraft,
} from "../../../composerDraftStore";
import { useStableCallback } from "../../../hooks/useStableCallback";
import {
  releaseAttachmentUpload,
  releaseDraftAttachment,
  useAttachmentUploadStore,
} from "../../../lib/attachmentUploadQueue";
import { attachmentUploadBlockReason } from "../../../lib/attachmentUploadState";
import type { PendingApproval, PendingUserInput } from "../../../session-logic";
import type { Thread } from "../../../types";
import { composerContextRecordsFromDraft } from "../../composerContextPresentation";
import {
  composerOtherFilesForPresentation,
  fileAttachmentCapabilityBlockReason,
  fileAttachmentStagingLimit,
  isPreviewableComposerVideo,
} from "../composerAttachmentFiles";
import type { QueuedAttachmentContextBinding } from "../composerContextUndo";
import { copySnapshot } from "../copySnapshot";
import type { ExpandedImagePreview } from "../ExpandedImagePreview";
import { usePreparingComposerImages } from "../preparingComposerImages";
import { useComposerContextImport } from "../useComposerContextImport";
import { useComposerImageGroups } from "../useComposerImageGroups";
import {
  buildComposerContextActions,
  buildComposerContextClipboardFragment,
} from "./composerHelpers";

export function useComposerDraftBindings({
  promptRef,
  composerFilesRef,
  attachmentTargetKeyRef,
  pendingThreadImportsRef,
  ...input
}: {
  readonly environmentId: EnvironmentId;
  readonly linkedEnvironments: ReadonlyMap<EnvironmentId, string>;
  readonly gitCwd: string | null;
  readonly activeProjectId: ProjectId | null;
  readonly activeThread: Thread | undefined;
  readonly activeThreadId: ThreadId | null;
  readonly routeThreadRef: ScopedThreadRef;
  readonly composerDraftTarget: ComposerThreadTarget;
  readonly attachmentDraftTarget: ComposerThreadTarget;
  readonly attachmentTargetKey: string;
  readonly questionAttachmentTarget: DraftId | null;
  readonly attachmentUploadsCapabilityKnown: boolean;
  readonly supportsAttachmentUploads: boolean;
  readonly supportsQuestionAttachments: boolean;
  readonly maxFileAttachmentBytes: number | null;
  readonly activePendingIsResponding: boolean;
  readonly pendingApprovals: PendingApproval[];
  readonly pendingUserInputs: PendingUserInput[];
  readonly heldRequestIds: ReadonlySet<string>;
  readonly activeEditingQueuedAttachments: ReadonlyArray<{
    readonly attachment: ContractChatAttachment;
    readonly url: string | null;
    readonly contextIds?: ReadonlyArray<ComposerContextId> | undefined;
  }> | null;
  readonly activeRemovedEditingQueuedAttachments:
    | ReadonlyArray<QueuedAttachmentContextBinding>
    | undefined;
  readonly onRestoreEditingQueuedAttachment:
    | ((attachment: ContractChatAttachment) => void)
    | undefined;
  readonly onExpandImage: (preview: ExpandedImagePreview) => void;
  readonly onFileOpen: (attachment: ChatFileAttachment) => void;
  readonly promptRef: RefObject<string>;
  readonly composerFilesRef: RefObject<ComposerFileAttachment[]>;
  readonly attachmentTargetKeyRef: RefObject<string>;
  readonly pendingThreadImportsRef: RefObject<Map<string, number>>;
}) {
  const gt = useGT();
  const composerDraft = useComposerThreadDraft(input.composerDraftTarget);
  const attachmentDraft = useComposerThreadDraft(input.attachmentDraftTarget);
  const prompt = composerDraft.prompt;
  const composerImages = attachmentDraft.images;
  const composerFiles = attachmentDraft.files;
  const inlineFileIdSet = (() => {
    if (input.questionAttachmentTarget) return new Set<string>();
    const contextIds = new Set(collectInlineContextIds(prompt));
    return new Set(
      composerFiles
        .filter((file) => contextIds.has(toKindScopedComposerContextId("file", file.id)))
        .map((file) => file.id),
    );
  })();
  const composerVideos = composerFiles.filter((file) =>
    isPreviewableComposerVideo(file, input.environmentId),
  );
  const composerOtherFiles = composerOtherFilesForPresentation(
    composerFiles,
    input.environmentId,
    inlineFileIdSet,
  );
  const composerTerminalContexts = composerDraft.terminalContexts;
  const composerPreviewAnnotations = composerDraft.previewAnnotations;
  const composerReviewComments = composerDraft.reviewComments;
  const composerThreadContexts = attachmentDraft.threadContexts;
  const composerEnvironmentContexts = composerDraft.environmentContexts;
  const imageGroups = useComposerImageGroups(
    input.attachmentDraftTarget,
    composerImages,
    composerPreviewAnnotations,
  );
  const allPreparingComposerImages = usePreparingComposerImages(input.attachmentTargetKey);
  const preparingComposerImages = allPreparingComposerImages.filter((image) => !image.hidden);
  const messageHasPreparingImages =
    input.questionAttachmentTarget === null && allPreparingComposerImages.length > 0;
  const nonPersistedComposerImageIds = attachmentDraft.nonPersistedImageIds;
  const uploadsByImageId = useAttachmentUploadStore((state) => state.uploadsByImageId);
  const openPrLink = useOpenPrLink(input.routeThreadRef);
  const [previewFileId, setPreviewFileId] = useState<string | null>(null);
  const previewFile = composerFiles.find((file) => file.id === previewFileId);

  const buildContextClipboardFragment = (contextIds: ReadonlyArray<string>): string | null =>
    buildComposerContextClipboardFragment({
      contextIds,
      environmentId: input.environmentId,
      activeThreadId: input.activeThread?.id,
      composerPreviewAnnotations,
      composerImages,
      composerFiles,
      composerTerminalContexts,
      composerThreadContexts,
      composerEnvironmentContexts,
      composerReviewComments,
      uploadsByImageId,
      activeEditingQueuedAttachments: input.activeEditingQueuedAttachments,
    });
  const copyComposerSnapshot = async (imageId: string) => {
    const image = composerImages.find((candidate) => candidate.id === imageId);
    if (!image) throw new Error(gt("Snapshot is no longer available."));
    const contextId = toKindScopedComposerContextId("image", image.id);
    const fragment = buildContextClipboardFragment([contextId]);
    if (!fragment || !image.previewUrl) throw new Error(gt("The snapshot is not ready to copy."));
    await copySnapshot(
      image.previewUrl,
      formatComposerContextReference({ kind: "image", contextId, label: image.name }),
      fragment,
    );
  };
  const copyComposerSnapshotStable = useStableCallback(copyComposerSnapshot);
  const buildContextClipboardFragmentStable = useStableCallback(buildContextClipboardFragment);
  const composerContextActions = buildComposerContextActions({
    environmentId: input.environmentId,
    gitCwd: input.gitCwd,
    activeProjectId: input.activeProjectId,
    routeThreadRef: input.routeThreadRef,
    composerImages,
    composerFiles,
    activeEditingQueuedAttachments: input.activeEditingQueuedAttachments,
    copyComposerSnapshot: copyComposerSnapshotStable,
    onExpandImage: input.onExpandImage,
    onPreviewFile: setPreviewFileId,
    onFileOpen: input.onFileOpen,
    openPrLink,
  });
  const composerContextRecords = composerContextRecordsFromDraft({
    terminalContexts: composerTerminalContexts,
    reviewComments: composerReviewComments,
    previewAnnotations: composerPreviewAnnotations,
    threadContexts: composerThreadContexts,
    environmentContexts: composerEnvironmentContexts,
    images: composerImages,
    files: composerFiles,
    existingAttachments: input.activeEditingQueuedAttachments ?? undefined,
    environmentId: input.environmentId,
    uploadsByImageId,
  });
  const needsReattachFileCount = composerFiles.filter(composerFileNeedsReattach).length;
  const fileStagingLimit = fileAttachmentStagingLimit({
    attachmentUploadsCapabilityKnown: input.attachmentUploadsCapabilityKnown,
    supportsAttachmentUploads: input.supportsAttachmentUploads,
    maxFileAttachmentBytes: input.maxFileAttachmentBytes,
  });
  const fileCapabilityBlockReason = fileAttachmentCapabilityBlockReason(
    {
      files: composerFiles,
      attachmentUploadsCapabilityKnown: input.attachmentUploadsCapabilityKnown,
      supportsAttachmentUploads: input.supportsAttachmentUploads,
      maxFileAttachmentBytes: input.maxFileAttachmentBytes,
    },
    m,
  );
  const attachmentBlockReason =
    (input.questionAttachmentTarget &&
    !input.supportsQuestionAttachments &&
    (composerImages.length > 0 || composerFiles.length > 0)
      ? gt("Update this server to send files with question answers")
      : null) ??
    fileCapabilityBlockReason ??
    (input.supportsAttachmentUploads
      ? needsReattachFileCount > 0
        ? needsReattachFileCount === 1
          ? gt("Attach the interrupted file again or remove it")
          : gt("Attach the interrupted files again or remove them")
        : input.questionAttachmentTarget ||
            input.pendingApprovals.some((approval) => !input.heldRequestIds.has(approval.requestId))
          ? attachmentUploadBlockReason(
              {
                imageIds: [...composerImages, ...composerFiles].map((attachment) => attachment.id),
                uploadsByImageId,
                environmentId: input.environmentId,
              },
              m,
            )
          : null
      : null);

  const setComposerDraftPrompt = useComposerDraftStore((store) => store.setPrompt);
  const addComposerDraftImages = useComposerDraftStore((store) => store.addImages);
  const removeComposerDraftImage = useComposerDraftStore((store) => store.removeImage);
  const addComposerDraftFiles = useComposerDraftStore((store) => store.addFiles);
  const removeComposerDraftFile = useComposerDraftStore((store) => store.removeFile);

  const setPrompt = (nextPrompt: string) => {
    setComposerDraftPrompt(input.composerDraftTarget, nextPrompt);
  };
  const addComposerImage = (image: ComposerImageAttachment) =>
    addComposerDraftImages(input.attachmentDraftTarget, [image]);
  const addComposerImagesToDraft = (images: ComposerImageAttachment[]) =>
    addComposerDraftImages(input.attachmentDraftTarget, images);
  const addComposerFilesToDraft = (files: ComposerFileAttachment[]) =>
    addComposerDraftFiles(input.attachmentDraftTarget, files, {
      appendReference: input.questionAttachmentTarget === null,
    });
  const removeComposerImageFromDraft = (imageId: string) => {
    if (input.questionAttachmentTarget && input.activePendingIsResponding) return;
    releaseAttachmentUpload(imageId);
    removeComposerDraftImage(input.attachmentDraftTarget, imageId);
  };
  const removeComposerFileFromDraft = (fileId: string) => {
    if (input.questionAttachmentTarget && input.activePendingIsResponding) return;
    const file = composerFilesRef.current.find((candidate) => candidate.id === fileId);
    if (file) {
      releaseDraftAttachment(file);
    } else {
      releaseAttachmentUpload(fileId);
    }
    removeComposerDraftFile(input.attachmentDraftTarget, fileId);
  };

  const contextImport = useComposerContextImport({
    environmentId: input.environmentId,
    linkedEnvironments: input.linkedEnvironments,
    activeThread: input.activeThread,
    activeThreadId: input.activeThreadId,
    composerDraftTarget: input.composerDraftTarget,
    attachmentDraftTarget: input.attachmentDraftTarget,
    attachmentTargetKey: input.attachmentTargetKey,
    attachmentTargetKeyRef,
    questionAttachmentTarget: input.questionAttachmentTarget,
    pendingUserInputs: input.pendingUserInputs,
    composerContextRecords,
    composerImages,
    composerFilesRef,
    promptRef,
    pendingThreadImportsRef,
    addComposerFilesToDraft,
    removedQueuedAttachments: input.activeRemovedEditingQueuedAttachments,
    onRestoreQueuedAttachment: input.onRestoreEditingQueuedAttachment,
  });

  return {
    composerDraft,
    prompt,
    composerImages,
    composerFiles,
    composerVideos,
    composerOtherFiles,
    composerTerminalContexts,
    composerPreviewAnnotations,
    composerReviewComments,
    composerThreadContexts,
    composerEnvironmentContexts,
    imageGroups,
    preparingComposerImages,
    messageHasPreparingImages,
    nonPersistedComposerImageIds,
    previewFile,
    setPreviewFileId,
    copyComposerSnapshotStable,
    buildContextClipboardFragmentStable,
    composerContextActions,
    composerContextRecords,
    fileStagingLimit,
    attachmentBlockReason,
    setPrompt,
    addComposerImage,
    addComposerImagesToDraft,
    addComposerFilesToDraft,
    removeComposerImageFromDraft,
    removeComposerFileFromDraft,
    contextImport,
  };
}
