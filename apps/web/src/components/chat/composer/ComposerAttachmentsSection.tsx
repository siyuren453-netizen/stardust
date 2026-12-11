import type {
  ChatAttachment as ContractChatAttachment,
  ChatFileAttachment,
  ComposerContextId,
  EnvironmentId,
} from "@t3tools/contracts";
import type {
  ComposerFileAttachment,
  ComposerImageAttachment,
  ComposerThreadTarget,
} from "../../../composerDraftStore";
import {
  ComposerAttachmentFileList,
  ComposerAttachmentMediaRow,
  ComposerQueuedAttachmentRow,
} from "../ComposerAttachmentStrip";
import type { ExpandedImagePreview } from "../ExpandedImagePreview";
import type { useComposerImageGroups } from "../useComposerImageGroups";
import type { usePreparingComposerImages } from "../preparingComposerImages";

type ImageGroups = ReturnType<typeof useComposerImageGroups>;
type PreparingImage = ReturnType<typeof usePreparingComposerImages>[number];

export interface ComposerAttachmentsSectionProps {
  readonly isComposerCollapsedMobile: boolean;
  readonly activeEditingQueuedAttachments: ReadonlyArray<{
    readonly attachment: ContractChatAttachment;
    readonly url: string | null;
    readonly contextIds?: ReadonlyArray<ComposerContextId> | undefined;
  }> | null;
  readonly onRemoveEditingQueuedAttachment: (attachmentId: string) => void;
  readonly composerImages: ReadonlyArray<ComposerImageAttachment>;
  readonly standaloneComposerImages: ImageGroups["standaloneComposerImages"];
  readonly preparingComposerImages: ReadonlyArray<PreparingImage>;
  readonly composerVideos: ReadonlyArray<ComposerFileAttachment>;
  readonly composerOtherFiles: ReadonlyArray<ComposerFileAttachment>;
  readonly pendingSnapShotAnimations: ImageGroups["pendingSnapShotAnimations"];
  readonly pendingSnapShotIds: ImageGroups["pendingSnapShotIds"];
  readonly uncommittedSnapShotIds: ImageGroups["uncommittedSnapShotIds"];
  readonly nonPersistedComposerImageIds: ReadonlyArray<string>;
  readonly snapShotAnimations: boolean;
  readonly resolvedTheme: "light" | "dark";
  readonly supportsAttachmentUploads: boolean;
  readonly maxFileAttachmentBytes: number | null;
  readonly fileStagingLimit: Parameters<typeof ComposerAttachmentFileList>[0]["fileStagingLimit"];
  readonly environmentId: EnvironmentId;
  readonly attachmentDraftTarget: ComposerThreadTarget;
  readonly canOperateThread: boolean;
  readonly onCopySnapshot: (imageId: string) => Promise<void>;
  readonly onExpandImage: (preview: ExpandedImagePreview) => void;
  readonly onFileOpen: (attachment: ChatFileAttachment) => void;
  readonly onPreviewFile: (fileId: string | null) => void;
  readonly onRemoveImage: (imageId: string) => void;
  readonly onRemoveFile: (fileId: string) => void;
}

export function ComposerAttachmentsSection(props: ComposerAttachmentsSectionProps) {
  if (props.isComposerCollapsedMobile) return null;

  const hasMediaRow =
    props.uncommittedSnapShotIds.length > 0 ||
    props.composerVideos.length > 0 ||
    props.standaloneComposerImages.length > 0 ||
    props.preparingComposerImages.length > 0;

  return (
    <>
      {props.activeEditingQueuedAttachments !== null &&
      props.activeEditingQueuedAttachments.length > 0 ? (
        <ComposerQueuedAttachmentRow
          attachments={props.activeEditingQueuedAttachments}
          onRemove={props.onRemoveEditingQueuedAttachment}
        />
      ) : null}

      {hasMediaRow ? (
        <ComposerAttachmentMediaRow
          images={props.composerImages}
          expandedImages={props.standaloneComposerImages}
          preparingImages={props.preparingComposerImages}
          videos={props.composerVideos}
          pendingSnapShotAnimations={props.pendingSnapShotAnimations}
          pendingSnapShotIds={props.pendingSnapShotIds}
          uncommittedSnapShotIds={props.uncommittedSnapShotIds}
          nonPersistedImageIds={props.nonPersistedComposerImageIds}
          snapShotAnimations={props.snapShotAnimations}
          supportsAttachmentUploads={props.supportsAttachmentUploads}
          maxFileAttachmentBytes={props.maxFileAttachmentBytes}
          environmentId={props.environmentId}
          attachmentDraftTarget={props.attachmentDraftTarget}
          canOperateThread={props.canOperateThread}
          onCopySnapshot={props.onCopySnapshot}
          onExpandImage={props.onExpandImage}
          onFileOpen={props.onFileOpen}
          onRemoveImage={props.onRemoveImage}
          onRemoveFile={props.onRemoveFile}
        />
      ) : null}

      {props.composerOtherFiles.length > 0 ? (
        <ComposerAttachmentFileList
          files={props.composerOtherFiles}
          resolvedTheme={props.resolvedTheme}
          supportsAttachmentUploads={props.supportsAttachmentUploads}
          maxFileAttachmentBytes={props.maxFileAttachmentBytes}
          fileStagingLimit={props.fileStagingLimit}
          environmentId={props.environmentId}
          attachmentDraftTarget={props.attachmentDraftTarget}
          canOperateThread={props.canOperateThread}
          onPreviewFile={props.onPreviewFile}
          onRemoveFile={props.onRemoveFile}
        />
      ) : null}
    </>
  );
}
