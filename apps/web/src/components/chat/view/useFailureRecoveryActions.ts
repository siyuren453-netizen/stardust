import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import type {
  EnvironmentThreadShell,
  ThreadStructure,
  ThreadStructureRuntime,
} from "@t3tools/client-runtime/state/shell";
import type {
  EnvironmentId,
  MessageId,
  ModelSelection,
  ProviderInstanceId,
  ProviderInteractionMode,
  RunId,
  RuntimeMode,
  ServerProvider,
  ThreadId,
} from "@t3tools/contracts";
import type { UnifiedSettings } from "@t3tools/contracts/settings";
import type { ThreadFailureActionKind } from "@t3tools/shared/failureDiagnostics";
import { useGT } from "gt-react";
import { useState } from "react";
import { type ComposerThreadTarget, useComposerDraftStore } from "../../../composerDraftStore";
import { buildWebFailureRetryTurnInput } from "../../../custom/FailureDiagnosticCard";
import { useStableCallback } from "../../../hooks/useStableCallback";
import { m } from "../../../i18n/messages";
import { newMessageId } from "../../../lib/utils";
import { DEFAULT_INTERACTION_MODE, type ChatMessage } from "../../../types";
import { deriveFailureRecoveryState } from "./chatViewHelpers";

export function useFailureRecoveryActions(input: {
  readonly environmentId: EnvironmentId;
  readonly canOperateThread: boolean;
  readonly canOperateTerminal: boolean;
  readonly isServerThread: boolean;
  readonly activeThreadId: ThreadId | null;
  readonly activeThread: EnvironmentThreadShell | undefined;
  readonly serverThread: EnvironmentThreadShell | null;
  readonly hasActiveProject: boolean;
  readonly terminalOpen: boolean;
  readonly activeRuntimeModelSelection: ModelSelection | null;
  readonly providerStatuses: ReadonlyArray<ServerProvider>;
  readonly settings: UnifiedSettings;
  readonly timelineThreadError: string | null;
  readonly threadErrorIsServerRuntimeError: boolean;
  readonly serverRuntime: ThreadStructureRuntime | null;
  readonly timelineMessages: ReadonlyArray<ChatMessage>;
  readonly serverProjection: ThreadStructure | null;
  readonly supportsConversationRollback: boolean;
  readonly availableRevertTurnCounts: ReadonlySet<number>;
  readonly runtimeMode: RuntimeMode;
  readonly activeProviderStatus: ServerProvider | null;
  readonly composerDraftTarget: ComposerThreadTarget;
  readonly isSendBusy: boolean;
  readonly isResuming: boolean;
  readonly isRevertingCheckpoint: boolean;
  readonly canResume: boolean;
  readonly resumableRunId: RunId | null;
  readonly onProviderModelSelectStable: (instanceId: ProviderInstanceId, model: string) => void;
  readonly setThreadError: (targetThreadId: ThreadId | null, error: string | null) => void;
  readonly persistThreadSettingsForNextTurn: (params: {
    threadId: ThreadId;
    createdAt: string;
    branch?: string;
    runtimeMode: RuntimeMode;
    interactionMode: ProviderInteractionMode;
  }) => Promise<AtomCommandResult<void, unknown>>;
  readonly startThreadTurn: (params: {
    environmentId: EnvironmentId;
    input: ReturnType<typeof buildWebFailureRetryTurnInput>;
  }) => Promise<AtomCommandResult<unknown, unknown>>;
  readonly onResume: () => Promise<unknown>;
  readonly onRevertTimelineTurnStable: (turnCount: number, messageId: MessageId) => void;
  readonly handleRuntimeModeChangeStable: (mode: RuntimeMode) => void;
  readonly toggleTerminalVisibilityStable: () => void;
}) {
  const gt = useGT();
  const [diagnosticBusyAction, setDiagnosticBusyAction] = useState<ThreadFailureActionKind | null>(
    null,
  );
  const {
    webFallbackModelCandidate,
    latestUserMessageForRetry,
    retrySourceUserMessage,
    latestAvailableRevertTurnCount,
    nextPermissiveRuntimeMode,
  } = deriveFailureRecoveryState({
    activeRuntimeModelSelection: input.activeRuntimeModelSelection,
    providerStatuses: input.providerStatuses,
    settings: input.settings,
    timelineThreadError: input.timelineThreadError,
    threadErrorIsServerRuntimeError: input.threadErrorIsServerRuntimeError,
    serverRuntime: input.serverRuntime,
    timelineMessages: input.timelineMessages,
    serverProjection: input.serverProjection,
    supportsConversationRollback: input.supportsConversationRollback,
    availableRevertTurnCounts: input.availableRevertTurnCounts,
    canOperateThread: input.canOperateThread,
    runtimeMode: input.runtimeMode,
    activeProviderStatus: input.activeProviderStatus,
  });

  const handleSwitchFallbackModelAndRetry = async () => {
    if (
      !input.canOperateThread ||
      !input.isServerThread ||
      input.activeThreadId === null ||
      !webFallbackModelCandidate ||
      diagnosticBusyAction !== null ||
      input.isSendBusy ||
      input.isResuming
    ) {
      return;
    }
    setDiagnosticBusyAction("switch_fallback_model");
    input.onProviderModelSelectStable(
      webFallbackModelCandidate.instanceId,
      webFallbackModelCandidate.model,
    );
    input.setThreadError(input.activeThreadId, null);
    const activeInteractionMode =
      useComposerDraftStore.getState().getComposerDraft(input.composerDraftTarget)
        ?.interactionMode ??
      input.activeThread?.interactionMode ??
      DEFAULT_INTERACTION_MODE;
    if (input.serverThread && activeInteractionMode !== input.serverThread.interactionMode) {
      const settingsResult = await input.persistThreadSettingsForNextTurn({
        threadId: input.activeThreadId,
        createdAt: new Date().toISOString(),
        runtimeMode: input.runtimeMode,
        interactionMode: activeInteractionMode,
      });
      if (settingsResult._tag === "Failure") {
        setDiagnosticBusyAction(null);
        if (!isAtomCommandInterrupted(settingsResult)) {
          const error = squashAtomCommandFailure(settingsResult);
          input.setThreadError(
            input.activeThreadId,
            thrownErrorMessage(error, m) ?? gt("Failed to retry with fallback model."),
          );
        }
        return;
      }
    }
    const result = await input.startThreadTurn({
      environmentId: input.environmentId,
      input: buildWebFailureRetryTurnInput({
        threadId: input.activeThreadId,
        messageId: newMessageId(),
        modelSelection: webFallbackModelCandidate.selection,
        runtimeMode: input.runtimeMode,
        interactionMode: activeInteractionMode,
        resumableRunId: input.resumableRunId,
        canResume: input.canResume,
        sourceUserMessage: retrySourceUserMessage,
        fallbackText: gt("Retry the previous step."),
      }),
    });
    setDiagnosticBusyAction(null);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      input.setThreadError(
        input.activeThreadId,
        thrownErrorMessage(error, m) ?? gt("Failed to retry with fallback model."),
      );
    }
  };

  const handleRetryFailedThread = async () => {
    if (
      !input.canOperateThread ||
      !input.isServerThread ||
      input.activeThreadId === null ||
      diagnosticBusyAction !== null ||
      input.isSendBusy ||
      input.isResuming
    ) {
      return;
    }
    setDiagnosticBusyAction("retry");
    const activeInteractionMode =
      useComposerDraftStore.getState().getComposerDraft(input.composerDraftTarget)
        ?.interactionMode ??
      input.activeThread?.interactionMode ??
      DEFAULT_INTERACTION_MODE;
    if (
      input.canResume &&
      (input.resumableRunId === null || activeInteractionMode === DEFAULT_INTERACTION_MODE)
    ) {
      await input.onResume();
      setDiagnosticBusyAction(null);
      return;
    }
    input.setThreadError(input.activeThreadId, null);
    if (input.serverThread && activeInteractionMode !== input.serverThread.interactionMode) {
      const settingsResult = await input.persistThreadSettingsForNextTurn({
        threadId: input.activeThreadId,
        createdAt: new Date().toISOString(),
        runtimeMode: input.runtimeMode,
        interactionMode: activeInteractionMode,
      });
      if (settingsResult._tag === "Failure") {
        setDiagnosticBusyAction(null);
        if (!isAtomCommandInterrupted(settingsResult)) {
          const error = squashAtomCommandFailure(settingsResult);
          input.setThreadError(
            input.activeThreadId,
            thrownErrorMessage(error, m) ?? gt("Failed to retry the turn."),
          );
        }
        return;
      }
    }
    const result = await input.startThreadTurn({
      environmentId: input.environmentId,
      input: buildWebFailureRetryTurnInput({
        threadId: input.activeThreadId,
        messageId: newMessageId(),
        modelSelection: input.activeRuntimeModelSelection,
        runtimeMode: input.runtimeMode,
        interactionMode: activeInteractionMode,
        resumableRunId: input.resumableRunId,
        canResume: input.canResume,
        sourceUserMessage: retrySourceUserMessage,
        fallbackText: gt("Retry the previous step."),
      }),
    });
    setDiagnosticBusyAction(null);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      input.setThreadError(
        input.activeThreadId,
        thrownErrorMessage(error, m) ?? gt("Failed to retry the turn."),
      );
    }
  };

  const handleSwitchFallbackModelAndRetryStable = useStableCallback(() => {
    void handleSwitchFallbackModelAndRetry();
  });
  const handleRetryFailedThreadStable = useStableCallback(() => {
    void handleRetryFailedThread();
  });
  const handleRestoreLatestCheckpointStable = useStableCallback(() => {
    if (
      latestAvailableRevertTurnCount === null ||
      latestUserMessageForRetry === null ||
      input.isRevertingCheckpoint
    ) {
      return;
    }
    input.onRevertTimelineTurnStable(latestAvailableRevertTurnCount, latestUserMessageForRetry.id);
  });
  const handleAdjustFailurePermissionsStable = useStableCallback(() => {
    if (nextPermissiveRuntimeMode === null) return;
    input.handleRuntimeModeChangeStable(nextPermissiveRuntimeMode);
  });
  const handleOpenFailureLogsStable = useStableCallback(() => {
    if (!input.hasActiveProject || !input.canOperateTerminal) return;
    if (!input.terminalOpen) {
      input.toggleTerminalVisibilityStable();
    }
  });

  return {
    diagnosticBusyAction,
    webFallbackModelCandidate,
    latestUserMessageForRetry,
    latestAvailableRevertTurnCount,
    nextPermissiveRuntimeMode,
    handleSwitchFallbackModelAndRetryStable,
    handleRetryFailedThreadStable,
    handleRestoreLatestCheckpointStable,
    handleAdjustFailurePermissionsStable,
    handleOpenFailureLogsStable,
  };
}
