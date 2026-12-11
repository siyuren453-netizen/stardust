import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  mapAtomCommandResult,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  AuthOrchestrationOperateScope,
  type AssistantCitation,
  type ChatFileAttachment,
  type EnvironmentId,
  type PreviewAnnotationPayload,
  type ProviderInteractionMode,
  type ResponseContextRecord,
  type RuntimeMode,
  type ScopedProjectRef,
  type ScopedThreadRef,
  type ThreadId,
} from "@t3tools/contracts";
import type { CodexArtifactTemplate } from "@t3tools/shared/codexArtifactTemplates";
import { useNavigate } from "@tanstack/react-router";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react";
import type { RefObject } from "react";
import type { ComposerImageAttachment } from "../../../composerDraftStore";
import type { NewThreadHandler } from "../../../hooks/useHandleNewThread";
import { useStableCallback } from "../../../hooks/useStableCallback";
import { m } from "../../../i18n/messages";
import type { AssistantCitationSourceAnchor } from "../../../lib/assistantTextSelection";
import { newMessageId } from "../../../lib/utils";
import { useRightPanelStore } from "../../../rightPanelStore";
import { assetEnvironment } from "../../../state/assets";
import { readEnvironmentScope, readPreparedConnection } from "../../../state/session";
import { threadEnvironment } from "../../../state/threads";
import { useAtomQueryRunner } from "../../../state/use-atom-query-runner";
import { useOrchestrationCommand } from "../../../state/use-orchestration-command";
import { DEFAULT_INTERACTION_MODE } from "../../../types";
import {
  codexArtifactTemplatePromptToAppend,
  resolveFileAttachmentUrl,
  resolveThreadMetadataUpdateForNextTurn,
  startNewThreadForProject,
} from "../../ChatView.logic";
import { toastManager } from "../../ui/toast";
import type { ChatComposerHandle } from "../ChatComposer";
import { openBranchRestoreConfirm } from "../ChatOverlayHosts";
import { buildPreviewAnnotationImages } from "./chatViewHelpers";

export function useChatViewActions(input: {
  readonly environmentId: EnvironmentId;
  readonly activeThread: EnvironmentThreadShell | undefined;
  readonly activeThreadId: ThreadId | null;
  readonly activeThreadRef: ScopedThreadRef | null;
  readonly activeThreadKey: string | null;
  readonly activeProjectRef: ScopedProjectRef | null;
  readonly activeDraftLogicalProjectKey: string | undefined;
  readonly serverThread: EnvironmentThreadShell | null;
  readonly isServerThread: boolean;
  readonly runtimeMode: RuntimeMode;
  readonly canWriteSourceControl: boolean;
  readonly hasWorkingTreeChanges: boolean;
  readonly composerRef: RefObject<ChatComposerHandle | null>;
  readonly handleNewThread: NewThreadHandler;
  readonly scheduleComposerFocusStable: () => void;
  readonly setThreadError: (threadId: ThreadId, error: string | null) => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();

  const updateThreadMetadata = useOrchestrationCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });
  const setThreadRuntimeMode = useOrchestrationCommand(threadEnvironment.setRuntimeMode, {
    reportFailure: false,
  });
  const setThreadInteractionMode = useOrchestrationCommand(threadEnvironment.setInteractionMode, {
    reportFailure: false,
  });
  const startThreadTurn = useOrchestrationCommand(threadEnvironment.startTurn, {
    reportFailure: false,
  });
  const createAttachmentAssetUrl = useAtomQueryRunner(assetEnvironment.createUrl, {
    reportFailure: false,
    refresh: true,
  });
  const interruptThreadTurn = useOrchestrationCommand(threadEnvironment.interruptTurn, {
    reportFailure: false,
  });

  const citeAssistantText = (
    citation: AssistantCitation,
    sourceAnchor: AssistantCitationSourceAnchor,
  ) => {
    const inserted = input.composerRef.current?.citeAssistantText(citation, sourceAnchor) ?? false;
    if (!inserted) {
      toastManager.add({
        type: "warning",
        title: gt("The composer is not ready"),
        description: gt(
          "Try citing the selection after the connection or pending input is resolved.",
        ),
      });
    }
    return inserted;
  };
  const citeAssistantTextStable = useStableCallback(citeAssistantText);

  const replyToResponseStable = useStableCallback((response: ResponseContextRecord) => {
    const accepted = input.composerRef.current?.replyToResponse(response) ?? false;
    if (!accepted) {
      toastManager.add({
        type: "warning",
        title: gt("The composer is not ready"),
        description: gt("Try replying after the connection or pending input is resolved."),
      });
    }
    return accepted;
  });

  const handleNewThreadInActiveProject = () => {
    startNewThreadForProject(input.activeProjectRef, input.handleNewThread);
  };
  const handleNewThreadInActiveProjectStable = useStableCallback(handleNewThreadInActiveProject);

  const handleOpenDraftProjectSettings = () => {
    if (!input.activeDraftLogicalProjectKey) return;
    void navigate({
      to: "/projects/$projectKey",
      params: { projectKey: input.activeDraftLogicalProjectKey },
    });
  };
  const handleOpenDraftProjectSettingsStable = useStableCallback(handleOpenDraftProjectSettings);

  const downloadFileAttachment = async (attachment: ChatFileAttachment) => {
    const connection = readPreparedConnection(input.environmentId);
    if (!connection) {
      toastManager.add({ type: "error", title: gt("The environment is not connected.") });
      return;
    }

    try {
      const url = await resolveFileAttachmentUrl({
        attachment,
        environmentId: input.environmentId,
        httpBaseUrl: connection.httpBaseUrl,
        createAssetUrl: createAttachmentAssetUrl,
      });
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = attachment.name;
      anchor.click();
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt("Could not download {name}", { name: attachment.name }),
        description: thrownErrorMessage(error, m) ?? gt("The attachment is unavailable."),
      });
    }
  };
  const downloadFileAttachmentStable = useStableCallback(downloadFileAttachment);

  const openFileAttachment = (attachment: ChatFileAttachment) => {
    if (input.activeThreadRef) {
      useRightPanelStore.getState().openAttachment(input.activeThreadRef, attachment);
    }
  };
  const openFileAttachmentStable = useStableCallback(openFileAttachment);

  const onInterrupt = async () => {
    if (
      !input.activeThread ||
      !readEnvironmentScope(input.activeThread.environmentId, AuthOrchestrationOperateScope)
    )
      return;
    const result = await interruptThreadTurn({
      environmentId: input.environmentId,
      input: { threadId: input.activeThread.id },
    });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      input.setThreadError(
        input.activeThread.id,
        thrownErrorMessage(error, m) ?? gt("Failed to interrupt the current turn."),
      );
    }
  };
  const onInterruptStable = useStableCallback(onInterrupt);

  const insertArtifactTemplate = (template: CodexArtifactTemplate) => {
    const composer = input.composerRef.current;
    if (!composer) return;

    const currentDraft = composer.getSendContext().prompt;
    const prompt = codexArtifactTemplatePromptToAppend(currentDraft, template);
    if (prompt !== null && !composer.insertTextAtEnd(prompt, { ensureLeadingBoundary: true })) {
      toastManager.add({
        type: "error",
        title: gt("Unable to add to chat"),
        description: gt("The composer is busy; try again once it is ready."),
      });
      return;
    }
    input.scheduleComposerFocusStable();
  };
  const insertArtifactTemplateStable = useStableCallback(insertArtifactTemplate);

  const sendAppMessage = async (text: string) => {
    if (!input.isServerThread || input.activeThreadId === null) {
      throw new Error(gt("Messages from apps need a started thread."));
    }
    const result = await startThreadTurn({
      environmentId: input.environmentId,
      input: {
        threadId: input.activeThreadId,
        message: { messageId: newMessageId(), role: "user", text, attachments: [] },
        runtimeMode: input.runtimeMode,
        interactionMode: DEFAULT_INTERACTION_MODE,
        dispatchMode: "queue",
      },
    });
    if (result._tag === "Failure") {
      const error = squashAtomCommandFailure(result);
      throw error instanceof Error ? error : new Error(gt("Could not send the app's message."));
    }
  };
  const sendAppMessageStable = useStableCallback(sendAppMessage);

  const persistThreadSettingsForNextTurn = async (params: {
    threadId: ThreadId;
    createdAt: string;
    branch?: string;
    runtimeMode: RuntimeMode;
    interactionMode: ProviderInteractionMode;
  }): Promise<AtomCommandResult<void, unknown>> => {
    if (!input.serverThread) {
      return AsyncResult.success(undefined);
    }

    let result: AtomCommandResult<void, unknown> = AsyncResult.success(undefined);
    const metadataUpdate = resolveThreadMetadataUpdateForNextTurn({
      currentModelSelection: input.serverThread.modelSelection,
      currentBranch: input.serverThread.branch,
      ...(params.branch ? { nextBranch: params.branch } : {}),
    });
    if (metadataUpdate) {
      result = mapAtomCommandResult(
        await updateThreadMetadata({
          environmentId: input.environmentId,
          input: {
            threadId: params.threadId,
            ...metadataUpdate,
          },
        }),
        () => undefined,
      );
      if (result._tag === "Failure") {
        return result;
      }
    }

    if (params.runtimeMode !== input.serverThread.runtimeMode) {
      result = mapAtomCommandResult(
        await setThreadRuntimeMode({
          environmentId: input.environmentId,
          input: {
            threadId: params.threadId,
            runtimeMode: params.runtimeMode,
            createdAt: params.createdAt,
          },
        }),
        () => undefined,
      );
      if (result._tag === "Failure") {
        return result;
      }
    }

    if (params.interactionMode !== input.serverThread.interactionMode) {
      result = mapAtomCommandResult(
        await setThreadInteractionMode({
          environmentId: input.environmentId,
          input: {
            threadId: params.threadId,
            interactionMode: params.interactionMode,
            createdAt: params.createdAt,
          },
        }),
        () => undefined,
      );
    }
    return result;
  };

  const makeBranchRestoreHandler = (onSwitchCheckoutToThread: () => Promise<void>) => () => {
    if (!input.canWriteSourceControl) return;
    if (input.hasWorkingTreeChanges) {
      if (input.activeThreadKey !== null) openBranchRestoreConfirm(input.activeThreadKey);
      return;
    }
    void onSwitchCheckoutToThread();
  };

  const makeSendPreviewAnnotation =
    (
      onSend: (
        event: undefined,
        mode: "auto",
        placement: "foreground",
        extra: {
          annotation: PreviewAnnotationPayload;
          image: ComposerImageAttachment | null;
          images: ComposerImageAttachment[];
          onAccepted: () => void;
        },
      ) => Promise<void>,
    ) =>
    async (annotation: PreviewAnnotationPayload, image: ComposerImageAttachment | null) => {
      const images = await buildPreviewAnnotationImages(annotation);
      let accepted = false;
      await onSend(undefined, "auto", "foreground", {
        annotation,
        image,
        images,
        onAccepted: () => {
          accepted = true;
        },
      });
      return accepted;
    };

  return {
    updateThreadMetadata,
    startThreadTurn,
    citeAssistantTextStable,
    replyToResponseStable,
    handleNewThreadInActiveProject,
    handleNewThreadInActiveProjectStable,
    handleOpenDraftProjectSettingsStable,
    downloadFileAttachmentStable,
    openFileAttachmentStable,
    onInterruptStable,
    insertArtifactTemplateStable,
    sendAppMessageStable,
    persistThreadSettingsForNextTurn,
    makeBranchRestoreHandler,
    makeSendPreviewAnnotation,
  };
}
