import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type {
  ChatAttachment as ContractChatAttachment,
  ChatFileAttachment,
  ComposerContextId,
  ComposerContextRecord,
  EnvironmentContextRecord,
  EnvironmentId,
  PreviewAnnotationPayload,
  ProjectId,
  ResponseContextRecord,
  RuntimeMode,
  ScopedThreadRef,
  ServerProvider,
  ThreadContextRecord,
  ThreadId,
} from "@t3tools/contracts";
import { assistantCitationLabel } from "@t3tools/shared/assistantCitations";
import { encodeComposerContextFragment } from "@t3tools/shared/composerContextClipboard";
import { toKindScopedComposerContextId } from "@t3tools/shared/composerContextReferences";
import { T, Var, type useGT, type useMessages } from "gt-react";
import { BuildingIcon, ReplyIcon } from "lucide-react";
import type { MouseEvent } from "react";
import { m } from "~/i18n/messages";
import type { useUiText } from "~/i18n/useUiText";
import {
  attachmentContextRecord,
  previewAnnotationContextId,
  previewAnnotationContextRecord,
  reviewCommentContextId,
  reviewCommentContextRecord,
  terminalContextRecord,
  terminalContextReference,
  uploadedAttachmentContextRecord,
} from "~/lib/composerContextRecords";
import { rememberCopiedComposerAttachments } from "~/lib/copiedComposerAttachments";
import { useRightPanelStore } from "~/rightPanelStore";
import { readThreadShell } from "~/state/entities";
import type { ComposerFileAttachment, ComposerImageAttachment } from "../../../composerDraftStore";
import { DEFAULT_COMPOSER_PLACEHOLDER, FOLLOW_UP_PLACEHOLDER } from "../../../composerPlaceholder";
import type { useAttachmentUploadStore } from "../../../lib/attachmentUploadQueue";
import { assistantCitationNavigation } from "../../../lib/assistantCitationNavigation";
import type { TerminalContextDraft } from "../../../lib/terminalContext";
import type { ReviewCommentContext } from "../../../reviewCommentContext";
import type { PendingApproval, TimelineEntry } from "../../../session-logic";
import { isVideoAttachment } from "../../../types";
import { Button } from "../../ui/button";
import type { ComposerBannerStackItem } from "../ComposerBannerStack";
import { HELD_COMPOSER_SEND_BANNER_ID } from "../ComposerHeldSendBanner";
import {
  buildAttachmentVideoPreview,
  buildExpandedImagePreview,
  type ExpandedImagePreview,
} from "../ExpandedImagePreview";
import { isQueuedFileAttachment, isQueuedImageAttachment } from "../queuedMessageEdit";
import { runtimeModeConfig } from "../runtimeModeConfig";
import type { usePendingUserInputDraft } from "../usePendingThreadRequests";

export const NO_PROVIDER_SKILLS: ServerProvider["skills"] = [];
export const NO_PROVIDER_SLASH_COMMANDS: ServerProvider["slashCommands"] = [];

export function findLatestAssistantMessage(
  entries: ReadonlyArray<TimelineEntry>,
): { readonly id: string; readonly text: string } | null {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    if (entry?.kind !== "message") continue;
    if (entry.message.role !== "assistant" || entry.message.streaming) continue;
    const text = entry.message.text.trim();
    if (text.length > 0) {
      return { id: entry.message.id, text };
    }
  }
  return null;
}

export function consumePasteAsTextShortcut(deadline: { current: number }): boolean {
  const armed = Date.now() <= deadline.current;
  deadline.current = 0;
  return armed;
}

export function buildComposerContextActions(input: {
  readonly environmentId: EnvironmentId;
  readonly gitCwd: string | null;
  readonly activeProjectId: ProjectId | null;
  readonly routeThreadRef: ScopedThreadRef;
  readonly composerImages: ReadonlyArray<ComposerImageAttachment>;
  readonly composerFiles: ReadonlyArray<ComposerFileAttachment>;
  readonly activeEditingQueuedAttachments: ReadonlyArray<{
    readonly attachment: ContractChatAttachment;
    readonly url: string | null;
    readonly contextIds?: ReadonlyArray<ComposerContextId> | undefined;
  }> | null;
  readonly copyComposerSnapshot: (imageId: string) => Promise<void>;
  readonly onExpandImage: (preview: ExpandedImagePreview) => void;
  readonly onPreviewFile: (fileId: string | null) => void;
  readonly onFileOpen: (attachment: ChatFileAttachment) => void;
  readonly openPrLink: (event: MouseEvent<HTMLElement>, url: string) => void;
}) {
  return {
    environmentId: input.environmentId,
    cwd: input.gitCwd ?? undefined,
    projectId: input.activeProjectId ?? undefined,
    expandImage: (imageId: string) => {
      const preview =
        buildExpandedImagePreview(input.composerImages, imageId, input.copyComposerSnapshot) ??
        buildExpandedImagePreview(
          (input.activeEditingQueuedAttachments ?? []).flatMap(({ attachment, url }) =>
            isQueuedImageAttachment(attachment) && url ? [{ ...attachment, previewUrl: url }] : [],
          ),
          imageId,
        );
      if (preview) input.onExpandImage(preview);
    },
    openFile: (fileId: string) => {
      if (input.composerFiles.some((file) => file.id === fileId)) {
        input.onPreviewFile(fileId);
        return;
      }
      const queuedFile = input.activeEditingQueuedAttachments?.find(
        ({ attachment }) => isQueuedFileAttachment(attachment) && attachment.id === fileId,
      )?.attachment;
      if (queuedFile && isQueuedFileAttachment(queuedFile)) input.onFileOpen(queuedFile);
    },
    openMention: (path: string) =>
      useRightPanelStore.getState().openFile(input.routeThreadRef, path),
    expandVideo: (fileId: string) => {
      const file = input.composerFiles.find((candidate) => candidate.id === fileId);
      if (file && isVideoAttachment(file)) {
        const localPreview = buildExpandedImagePreview([file], file.id);
        if (localPreview) {
          input.onExpandImage(localPreview);
          return;
        }
        if (
          file.uploadedAttachmentId === undefined ||
          file.uploadEnvironmentId !== input.environmentId
        ) {
          return;
        }
        const persistedPreview = buildAttachmentVideoPreview(input.environmentId, {
          type: "file",
          id: file.uploadedAttachmentId,
          name: file.name,
          mimeType: file.mimeType,
          sizeBytes: file.sizeBytes,
        });
        if (persistedPreview) input.onExpandImage(persistedPreview);
        return;
      }
      const queuedFile = input.activeEditingQueuedAttachments?.find(
        ({ attachment }) => isQueuedFileAttachment(attachment) && attachment.id === fileId,
      )?.attachment;
      if (!queuedFile || !isQueuedFileAttachment(queuedFile) || !isVideoAttachment(queuedFile)) {
        return;
      }
      const persistedPreview = buildAttachmentVideoPreview(input.environmentId, queuedFile);
      if (persistedPreview) input.onExpandImage(persistedPreview);
    },
    openPullRequest: (event: MouseEvent<HTMLElement>, url: string) => {
      input.openPrLink(event, url);
    },
  };
}

export function buildComposerContextClipboardFragment(input: {
  readonly contextIds: ReadonlyArray<string>;
  readonly environmentId: EnvironmentId;
  readonly activeThreadId: ThreadId | undefined;
  readonly composerPreviewAnnotations: ReadonlyArray<PreviewAnnotationPayload>;
  readonly composerImages: ReadonlyArray<ComposerImageAttachment>;
  readonly composerFiles: ReadonlyArray<ComposerFileAttachment>;
  readonly composerTerminalContexts: ReadonlyArray<TerminalContextDraft>;
  readonly composerThreadContexts: ReadonlyArray<ThreadContextRecord>;
  readonly composerEnvironmentContexts: ReadonlyArray<EnvironmentContextRecord>;
  readonly composerReviewComments: ReadonlyArray<ReviewCommentContext>;
  readonly uploadsByImageId: ReturnType<
    typeof useAttachmentUploadStore.getState
  >["uploadsByImageId"];
  readonly activeEditingQueuedAttachments: ReadonlyArray<{
    readonly attachment: ContractChatAttachment;
    readonly url: string | null;
    readonly contextIds?: ReadonlyArray<ComposerContextId> | undefined;
  }> | null;
}): string | null {
  const wanted = new Set(input.contextIds);
  const copiedFiles = new Map<string, File>();
  for (const annotation of input.composerPreviewAnnotations) {
    if (
      wanted.has(previewAnnotationContextId(annotation.id)) &&
      input.composerImages.some((image) => image.id === annotation.id)
    ) {
      wanted.add(toKindScopedComposerContextId("image", annotation.id));
    }
  }
  const records: ComposerContextRecord[] = [
    ...input.composerTerminalContexts
      .filter((c) => wanted.has(terminalContextReference(c).contextId))
      .map(terminalContextRecord),
    ...input.composerThreadContexts.filter((record) => wanted.has(record.contextId)),
    ...input.composerEnvironmentContexts.filter((record) => wanted.has(record.contextId)),
    ...input.composerReviewComments
      .filter((c) => wanted.has(reviewCommentContextId(c.id)))
      .map(reviewCommentContextRecord),
    ...input.composerPreviewAnnotations
      .filter((a) => wanted.has(previewAnnotationContextId(a.id)))
      .map((annotation) =>
        previewAnnotationContextRecord(annotation, {
          screenshotContextId: input.composerImages.some((image) => image.id === annotation.id)
            ? annotation.id
            : undefined,
        }),
      ),
    ...[...input.composerImages, ...input.composerFiles]
      .filter((attachment) =>
        wanted.has(toKindScopedComposerContextId(attachment.type, attachment.id)),
      )
      .flatMap((attachment) => {
        const record =
          uploadedAttachmentContextRecord(attachment, input.uploadsByImageId[attachment.id]) ??
          (attachment.file
            ? attachmentContextRecord({ attachment, attachmentId: attachment.id })
            : null);
        if (!record) return [];
        if (attachment.file) copiedFiles.set(record.attachmentId, attachment.file);
        return [record];
      }),
    ...(input.activeEditingQueuedAttachments ?? []).flatMap(({ attachment, contextIds }) => {
      if (!isQueuedImageAttachment(attachment) && !isQueuedFileAttachment(attachment)) return [];
      return (contextIds ?? [])
        .filter((contextId) => wanted.has(contextId))
        .map((contextId) =>
          attachmentContextRecord({
            attachment,
            attachmentId: attachment.id,
            contextId,
          }),
        );
    }),
  ];
  if (records.length === 0) return null;
  const fragment = encodeComposerContextFragment({
    version: 1,
    source: {
      environmentId: input.environmentId,
      ...(input.activeThreadId ? { threadId: input.activeThreadId } : {}),
    },
    records,
  });
  if (fragment) rememberCopiedComposerAttachments(input.environmentId, copiedFiles);
  return fragment;
}

export function reconcileRetainedContextList<T>(input: {
  readonly current: ReadonlyArray<T>;
  readonly referenced: ReadonlySet<string>;
  readonly retained: Map<string, T>;
  readonly getId: (item: T) => string;
}): { readonly next: T[]; readonly changed: boolean } {
  const liveIds = new Set<string>(input.current.map(input.getId));
  const restored = [...input.referenced].flatMap((contextId) => {
    if (liveIds.has(contextId)) return [];
    const item = input.retained.get(contextId);
    return item ? [item] : [];
  });
  const next = [
    ...input.current.filter((item) => input.referenced.has(input.getId(item))),
    ...restored,
  ];
  for (const item of input.current) {
    const contextId = input.getId(item);
    if (!input.referenced.has(contextId)) input.retained.set(contextId, item);
  }
  return {
    next,
    changed: next.length !== input.current.length || restored.length > 0,
  };
}

export function buildComposerShelfBannerItems(input: {
  readonly incomingBannerItems: readonly ComposerBannerStackItem[];
  readonly replyTo: ResponseContextRecord | null;
  readonly runtimeModeCeilingDenial: string | undefined;
  readonly runtimeModeCeilingFallback: RuntimeMode | undefined;
  readonly hasActivePendingProgress: boolean;
  readonly hasBlockingComposerTopDrawer: boolean;
  readonly onDismissReply: () => void;
  readonly onNavigateCitation: (navigation: ReturnType<typeof assistantCitationNavigation>) => void;
  readonly onHandleRuntimeModeChange: (mode: RuntimeMode) => void;
  readonly gt: ReturnType<typeof useGT>;
}): readonly ComposerBannerStackItem[] {
  const { gt, replyTo } = input;
  const replyBannerItems: readonly ComposerBannerStackItem[] = replyTo
    ? [
        {
          id: "reply-to",
          variant: "default",
          icon: <ReplyIcon />,
          title: replyTo.subagents
            ? gt("Replying to {titles}", {
                titles: replyTo.subagents.map((subagent) => subagent.title).join(", "),
              })
            : gt("Replying to", {
                $context: "banner title; the message being replied to follows",
              }),
          description: (
            <button
              type="button"
              className="cursor-pointer hover:text-foreground"
              onClick={() => {
                const { citation } = replyTo;
                const source = readThreadShell(
                  scopeThreadRef(citation.environmentId, citation.threadId),
                );
                input.onNavigateCitation(assistantCitationNavigation(citation, source));
              }}
            >
              {assistantCitationLabel(replyTo.citation)}
            </button>
          ),
          dismissLabel: gt("Cancel reply"),
          onDismiss: input.onDismissReply,
        },
      ]
    : [];
  const bannerItems: readonly ComposerBannerStackItem[] =
    input.runtimeModeCeilingDenial === undefined || input.hasActivePendingProgress
      ? [...input.incomingBannerItems, ...replyBannerItems]
      : [
          ...input.incomingBannerItems,
          ...replyBannerItems,
          {
            id: "managed-runtime-mode",
            variant: "warning",
            icon: <BuildingIcon />,
            title: input.runtimeModeCeilingDenial,
            ...(input.runtimeModeCeilingFallback === undefined
              ? {}
              : {
                  actions: (
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() =>
                        input.onHandleRuntimeModeChange(input.runtimeModeCeilingFallback!)
                      }
                    >
                      <T>
                        Switch to{" "}
                        <Var>{m(runtimeModeConfig[input.runtimeModeCeilingFallback].label)}</Var>
                      </T>
                    </Button>
                  ),
                }),
          },
        ];
  return input.hasBlockingComposerTopDrawer
    ? bannerItems.filter(
        (item) =>
          item.id === HELD_COMPOSER_SEND_BANNER_ID ||
          (item.group === "environment" &&
            (item.variant === "error" || item.variant === "warning")),
      )
    : bannerItems;
}

type ActivePendingProgress = ReturnType<typeof usePendingUserInputDraft>["activePendingProgress"];

export function deriveComposerPlaceholder(input: {
  readonly isComposerApprovalState: boolean;
  readonly dockedApproval: PendingApproval | null;
  readonly activePendingApproval: PendingApproval | null;
  readonly activePendingProgress: ActivePendingProgress;
  readonly isChoiceOnlyPendingQuestion: boolean;
  readonly projectSelectionRequired: boolean;
  readonly showProviderUnavailable: boolean;
  readonly assistantPlaceholder: string | undefined;
  readonly offeredPromptSuggestion: string | null;
  readonly newThread: boolean;
  readonly messages: ReturnType<typeof useMessages>;
  readonly gt: ReturnType<typeof useGT>;
  readonly uiText: ReturnType<typeof useUiText>;
}): string {
  const { gt, uiText } = input;
  if (input.isComposerApprovalState) {
    if (input.dockedApproval) return gt("Add instructions, Enter to send");
    return input.activePendingApproval?.supportsFeedback
      ? gt("Send feedback to decline this request")
      : gt("Send a message to decline and redirect the agent");
  }
  if (input.activePendingProgress) {
    if (input.isChoiceOnlyPendingQuestion) return gt("Choose an option above");
    return input.activePendingProgress.activeQuestion?.options.length === 0
      ? gt("Type your answer")
      : gt("Type your own answer, or leave this blank to use the selected option");
  }
  if (input.projectSelectionRequired) return gt("Choose a project above to start a thread");
  if (input.showProviderUnavailable) {
    return uiText("Enable a provider in Settings to send a message");
  }
  return (
    input.assistantPlaceholder ??
    input.offeredPromptSuggestion ??
    input.messages(input.newThread ? DEFAULT_COMPOSER_PLACEHOLDER : FOLLOW_UP_PLACEHOLDER)
  );
}
