import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type { ComposerDispatchMode } from "@t3tools/client-runtime/state/composer-dispatch";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import { parseCodexFeedbackCommand } from "@t3tools/client-runtime/state/threads";
import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type ModelSelection,
  type OrchestrationV2Run,
  type PreviewAnnotationPayload,
  type ProviderInstanceId,
  type ProviderInteractionMode,
  type ResponseContextRecord,
  type RunId,
  type RuntimeMode,
  type ServerProvider,
  type ThreadId,
} from "@t3tools/contracts";
import {
  ATTACHMENT_ONLY_BOOTSTRAP_PROMPT,
  threadContextsOutsideEnvironment,
} from "@t3tools/shared/composerContextReferences";
import { isClearComposerCommand, parseSideChatCommand } from "@t3tools/shared/composerTrigger";
import { latestExecutedRun } from "@t3tools/shared/orchestrationV2ThreadError";
import { isUsageLimitsCommand } from "@t3tools/shared/usageLimits";
import { AlertTriangleIcon, ArrowRightLeftIcon, GaugeIcon } from "lucide-react";
import { createElement, useEffect, useLayoutEffect, useRef, useState } from "react";

import {
  deriveComposerSendState,
  formatOutgoingPrompt,
  mergeDirectPreviewAnnotation,
  planComposerTurn,
} from "../components/ChatView.logic";
import { fileAttachmentCapabilityBlockReason } from "../components/chat/composerAttachmentFiles";
import type { ComposerBannerStackItem } from "../components/chat/ComposerBannerStack";
import { readFreshSessionArm } from "../components/chat/freshSessionArms";
import { countPreparingComposerImages } from "../components/chat/preparingComposerImages";
import { stackedThreadToast, toastManager } from "../components/ui/toast";
import {
  composerDraftHasUserContent,
  composerTargetKey,
  useComposerDraftStore,
  type ComposerImageAttachment,
  type ComposerThreadTarget,
  type DraftId,
  type DraftThreadEnvMode,
} from "../composerDraftStore";
import type { ComposerHandleRef } from "../composerHandleContext";
import { useStableCallback } from "../hooks/useStableCallback";
import {
  previewAnnotationContextReference,
  responseContextReference,
} from "../lib/composerContextRecords";
import {
  collectInlineContextIds,
  ensureInlineContextReferences,
  formatInlineContextReference,
} from "../lib/composerContextReferences";
import { readPendingWorkspaceDefault } from "../lib/draftWorkspaceDefaults";
import { newMessageId } from "../lib/utils";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useLinkedEnvironments } from "../state/peerLinks";
import { environmentServerConfigsAtom } from "../state/server";
import { readEnvironmentScope } from "../state/session";
import { threadEnvironment } from "../state/threads";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { DEFAULT_INTERACTION_MODE, type SessionPhase } from "../types";
import { readWorktreeBaseBranch } from "../worktreeRepositoryChoiceStore";
import {
  evaluateCodexPoolHealth,
  hasCodexRunBeenSuperseded,
  resolveCodexDisplayName,
  resolveCodexSwitchedModelSelection,
  selectOptimalCodexInstance,
  useCodexAutoSwitchConfig,
  useCodexAutoSwitchThreadLocked,
  type CodexAccountQuotaHealth,
} from "./codexAutoSwitch";
import { useCodexSwitchText, type CodexSwitchCopyKey } from "./i18n/codexSwitchText";

type SendContext = ReturnType<NonNullable<ComposerHandleRef["current"]>["getSendContext"]>;

interface DirectAnnotationInput {
  readonly annotation: PreviewAnnotationPayload;
  readonly image: ComposerImageAttachment | null;
  readonly images?: readonly ComposerImageAttachment[];
}

type RuntimeSwitchBannerState =
  | {
      readonly threadKey: string;
      readonly phase: "switching";
      readonly runId: RunId;
      readonly fromLabel: string;
      readonly toLabel: string;
    }
  | {
      readonly threadKey: string;
      readonly phase: "exhausted";
      readonly runId: RunId;
    }
  | {
      readonly threadKey: string;
      readonly phase: "failed";
      readonly runId: RunId;
      readonly fromLabel: string;
      readonly toLabel: string;
      readonly detail: string | null;
    };

interface IncidentGuard {
  readonly attempted: Set<ProviderInstanceId>;
  readonly handledRunIds: Set<string>;
}

export interface UseCodexAutoSwitchInput {
  readonly environmentId: EnvironmentId;
  readonly routeThreadKey: string;
  readonly currentRouteThreadKeyRef: { readonly current: string | null };
  readonly draftId: DraftId | null;
  readonly activeThread: EnvironmentThreadShell | undefined;
  readonly activeThreadShell: EnvironmentThreadShell | null;
  readonly activeThreadBranch: string | null;
  readonly activeProject: EnvironmentProject | null;
  readonly activeProjectIsScratch: boolean;
  readonly activeMessageCount: number;
  readonly activeRuntime: {
    readonly providerInstanceId?: ProviderInstanceId | null;
    readonly status?: string;
  } | null;
  readonly serverProjection: {
    readonly runs: ReadonlyArray<OrchestrationV2Run>;
  } | null;
  readonly serverRuntime: {
    readonly status: string;
    readonly lastErrorClass?: string | null;
  } | null;
  readonly providerStatuses: ReadonlyArray<ServerProvider>;
  readonly supportsProviderSwitchingViaHandoff: boolean;
  readonly providerFallbackEnabled: boolean;
  readonly canOperateThread: boolean;
  readonly isServerThread: boolean;
  readonly isGitRepo: boolean;
  readonly phase: SessionPhase;
  readonly sendEnvMode: DraftThreadEnvMode;
  readonly isWorking: boolean;
  readonly isSendBusy: boolean;
  readonly sendQueuesBehindSetup: boolean;
  readonly sendInFlightRef: { readonly current: boolean };
  readonly feedbackUploadsInFlightRef: { readonly current: ReadonlySet<string> };
  readonly clientSettingsHydrated: boolean;
  readonly needsLoadBalancing: boolean;
  readonly readPendingEnvironmentChange: () => unknown;
  readonly isRevertingCheckpoint: boolean;
  readonly threadDetailLoading: boolean;
  readonly activeEnvironmentUnavailable: boolean;
  readonly hasPendingRequests: boolean;
  readonly hasActivePendingUserInput: boolean;
  readonly pendingApprovals: ReadonlyArray<{
    readonly requestId: string;
    readonly supportsFeedback?: boolean;
  }>;
  readonly isEditingQueuedRun: boolean;
  readonly composerRef: ComposerHandleRef;
  readonly composerDraftTarget: ComposerThreadTarget;
  readonly keepFullHistory: boolean;
  readonly freshSessionAvailable: boolean;
  readonly resumeCompactionTokens: number | null;
  readonly usageLimitsOffered: boolean;
  readonly usageLimitsKey: string | null;
  readonly runtimeMode: RuntimeMode;
  readonly localCheckoutBranchMismatch: { readonly currentBranch: string } | null;
  readonly persistThreadSettingsForNextTurn: (input: {
    threadId: ThreadId;
    createdAt: string;
    branch?: string;
    runtimeMode: RuntimeMode;
    interactionMode: ProviderInteractionMode;
  }) => Promise<AtomCommandResult<void, unknown>>;
  readonly clearUsageLimitsFor: (threadKey: string) => void;
  readonly scrollToEnd: () => void;
  readonly onProviderModelSelect: (
    instanceId: ProviderInstanceId,
    model: string,
    options?: { focusComposer?: boolean },
  ) => void;
}

function formatQuotaToastDescription(
  target: CodexAccountQuotaHealth,
  t: (key: CodexSwitchCopyKey, values?: Readonly<Record<string, unknown>>) => string,
): string {
  if (target.session !== null && target.weekly !== null) {
    return t("5h {fiveHour}% left · Weekly {weekly}% left", {
      fiveHour: target.session.remainingPercent,
      weekly: target.weekly.remainingPercent,
    });
  }
  if (target.session !== null) {
    return t("5h {percent}% left", { percent: target.session.remainingPercent });
  }
  if (target.weekly !== null) {
    return t("Weekly {percent}% left", { percent: target.weekly.remainingPercent });
  }
  return t("Selected based on live quota headroom.");
}

function filterHandoffCompatibleProviders(input: {
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly activeInstanceId: ProviderInstanceId | null;
  readonly hasStartedSession: boolean;
  readonly supportsProviderSwitchingViaHandoff: boolean;
}): ReadonlyArray<ServerProvider> {
  if (
    !input.hasStartedSession ||
    input.supportsProviderSwitchingViaHandoff ||
    input.activeInstanceId === null
  ) {
    return input.providers;
  }
  const current = input.providers.find((entry) => entry.instanceId === input.activeInstanceId);
  const currentGroupKey = current?.continuation?.groupKey;
  if (!currentGroupKey) {
    return input.providers.filter((entry) => entry.instanceId === input.activeInstanceId);
  }
  return input.providers.filter(
    (entry) =>
      entry.instanceId === input.activeInstanceId ||
      entry.continuation?.groupKey === currentGroupKey,
  );
}

function withReplyReference(prompt: string, replyTo: ResponseContextRecord | null): string {
  return replyTo && !collectInlineContextIds(prompt).includes(replyTo.contextId)
    ? `${formatInlineContextReference(responseContextReference(replyTo))} ${prompt}`
    : prompt;
}

function draftHasNonPromptContent(target: ComposerThreadTarget): boolean {
  const draft = useComposerDraftStore.getState().getComposerDraft(target);
  return draft ? composerDraftHasUserContent({ ...draft, prompt: "" }) : false;
}

function isSupersededResumeErrorMessage(detail: string | null): boolean {
  return detail !== null && detail.includes("can no longer be resumed from that run");
}

function collectRecentFailedCodexInstances(
  runs: ReadonlyArray<OrchestrationV2Run>,
  providers: ReadonlyArray<ServerProvider>,
): readonly ProviderInstanceId[] {
  const codexIds = new Set(
    providers
      .filter((provider) => provider.driver === "codex")
      .map((provider) => provider.instanceId),
  );
  const failed: ProviderInstanceId[] = [];
  for (let i = runs.length - 1; i >= 0; i--) {
    const run = runs[i]!;
    if (run.status === "completed") break;
    if (run.status === "failed" && codexIds.has(run.providerInstanceId)) {
      failed.push(run.providerInstanceId);
    }
  }
  return failed;
}

export function useCodexAutoSwitch(input: UseCodexAutoSwitchInput) {
  const {
    environmentId,
    routeThreadKey,
    currentRouteThreadKeyRef,
    draftId,
    activeThread,
    activeThreadShell,
    activeThreadBranch,
    activeProject,
    activeProjectIsScratch,
    activeMessageCount,
    activeRuntime,
    serverProjection,
    serverRuntime,
    providerStatuses,
    supportsProviderSwitchingViaHandoff,
    providerFallbackEnabled,
    canOperateThread,
    isServerThread,
    isGitRepo,
    phase,
    sendEnvMode,
    isWorking,
    isSendBusy,
    sendQueuesBehindSetup,
    sendInFlightRef,
    feedbackUploadsInFlightRef,
    clientSettingsHydrated,
    needsLoadBalancing,
    readPendingEnvironmentChange,
    isRevertingCheckpoint,
    threadDetailLoading,
    activeEnvironmentUnavailable,
    hasPendingRequests,
    hasActivePendingUserInput,
    pendingApprovals,
    isEditingQueuedRun,
    composerRef,
    composerDraftTarget,
    keepFullHistory,
    freshSessionAvailable,
    resumeCompactionTokens,
    usageLimitsOffered,
    usageLimitsKey,
    runtimeMode,
    localCheckoutBranchMismatch,
    persistThreadSettingsForNextTurn,
    clearUsageLimitsFor,
    scrollToEnd,
    onProviderModelSelect,
  } = input;

  const t = useCodexSwitchText();
  const config = useCodexAutoSwitchConfig();
  const locked = useCodexAutoSwitchThreadLocked(routeThreadKey);
  const linkedEnvironments = useLinkedEnvironments(environmentId);
  const startThreadTurn = useOrchestrationCommand(threadEnvironment.startTurn, {
    reportFailure: false,
  });

  const [bannerState, setBannerState] = useState<RuntimeSwitchBannerState | null>(null);
  const incidentByThreadKeyRef = useRef(new Map<string, IncidentGuard>());
  const switchingInFlightRef = useRef(false);
  const liveProjectionRef = useRef({
    threadKey: routeThreadKey,
    projection: serverProjection,
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mirrors the latest server projection into a ref so async failover yields if server providerFallback already launched a run
  useLayoutEffect(() => {
    liveProjectionRef.current = {
      threadKey: routeThreadKey,
      projection: serverProjection,
    };
  }, [routeThreadKey, serverProjection]);

  const codexHealth = evaluateCodexPoolHealth(providerStatuses, config);
  const latestRun = serverProjection ? latestExecutedRun(serverProjection.runs) : null;
  const latestRunId = latestRun?.id ?? null;
  const latestRunStatus = latestRun?.status ?? null;
  const latestRunSuperseded =
    serverProjection !== null && latestRun !== null
      ? hasCodexRunBeenSuperseded(serverProjection.runs, latestRun.id)
      : false;
  const isLimitFailureOnCodex =
    isServerThread &&
    activeThreadShell !== null &&
    serverProjection !== null &&
    serverRuntime?.status === "failed" &&
    serverRuntime.lastErrorClass === "usage_limit" &&
    latestRun !== null &&
    latestRun.status === "failed" &&
    !latestRunSuperseded &&
    activeThreadShell.latestRun?.runId === latestRun.id &&
    providerStatuses.some(
      (provider) =>
        provider.instanceId === latestRun.providerInstanceId && provider.driver === "codex",
    );

  const runRuntimeFailoverStable = useStableCallback(async (failedRunId: RunId) => {
    if (switchingInFlightRef.current) return;
    if (
      !activeThreadShell ||
      !serverProjection ||
      !config.enabled ||
      locked ||
      !canOperateThread ||
      activeEnvironmentUnavailable ||
      isWorking ||
      isSendBusy ||
      isRevertingCheckpoint ||
      threadDetailLoading ||
      hasPendingRequests ||
      activeThreadShell.settledOverride === "settled"
    ) {
      return;
    }

    if (hasCodexRunBeenSuperseded(serverProjection.runs, failedRunId)) {
      return;
    }

    const failedRun = latestExecutedRun(serverProjection.runs);
    if (!failedRun || failedRun.id !== failedRunId || failedRun.status !== "failed") {
      return;
    }

    let incident = incidentByThreadKeyRef.current.get(routeThreadKey);
    if (!incident) {
      incident = { attempted: new Set(), handledRunIds: new Set() };
      incidentByThreadKeyRef.current.set(routeThreadKey, incident);
    }
    if (incident.handledRunIds.has(failedRun.id)) {
      return;
    }
    incident.handledRunIds.add(failedRun.id);
    incident.attempted.add(failedRun.providerInstanceId);
    for (const instanceId of collectRecentFailedCodexInstances(
      serverProjection.runs,
      providerStatuses,
    )) {
      incident.attempted.add(instanceId);
    }

    const compatibleProviders = filterHandoffCompatibleProviders({
      providers: providerStatuses,
      activeInstanceId: failedRun.providerInstanceId,
      hasStartedSession: true,
      supportsProviderSwitchingViaHandoff,
    });
    const decision = selectOptimalCodexInstance({
      providers: compatibleProviders,
      currentInstanceId: failedRun.providerInstanceId,
      config,
      threadKey: routeThreadKey,
      locked,
      excludeInstanceIds: [...incident.attempted],
      forceSwitch: true,
    });

    if (!decision.shouldSwitch || decision.targetInstanceId === null || decision.target === null) {
      if (codexHealth.length >= 2) {
        setBannerState({
          threadKey: routeThreadKey,
          phase: "exhausted",
          runId: failedRun.id,
        });
      }
      return;
    }

    const fromProvider = providerStatuses.find(
      (provider) => provider.instanceId === failedRun.providerInstanceId,
    );
    const toProvider = providerStatuses.find(
      (provider) => provider.instanceId === decision.targetInstanceId,
    );
    const fromLabel = fromProvider
      ? resolveCodexDisplayName(fromProvider)
      : failedRun.providerInstanceId;
    const toLabel = decision.target.label;
    const nextModelSelection = resolveCodexSwitchedModelSelection(
      failedRun.modelSelection,
      toProvider,
      decision.targetInstanceId,
    );

    incident.attempted.add(decision.targetInstanceId);
    switchingInFlightRef.current = true;
    setBannerState({
      threadKey: routeThreadKey,
      phase: "switching",
      runId: failedRun.id,
      fromLabel,
      toLabel,
    });

    const settingsResult = await persistThreadSettingsForNextTurn({
      threadId: activeThreadShell.id,
      createdAt: new Date().toISOString(),
      ...(localCheckoutBranchMismatch ? { branch: localCheckoutBranchMismatch.currentBranch } : {}),
      runtimeMode,
      interactionMode: DEFAULT_INTERACTION_MODE,
    });

    const projectionBeforeStart =
      liveProjectionRef.current.threadKey === routeThreadKey
        ? liveProjectionRef.current.projection
        : null;
    if (
      projectionBeforeStart !== null &&
      hasCodexRunBeenSuperseded(projectionBeforeStart.runs, failedRun.id)
    ) {
      switchingInFlightRef.current = false;
      setBannerState((current) => (current?.threadKey === routeThreadKey ? null : current));
      return;
    }

    const turnResult =
      settingsResult._tag === "Failure"
        ? settingsResult
        : await startThreadTurn({
            environmentId,
            input: {
              threadId: activeThreadShell.id,
              manualContinuationOfRunId: failedRun.id,
              modelSelection: nextModelSelection,
              message: {
                messageId: newMessageId(),
                role: "user",
                text: "",
                attachments: [],
              },
              runtimeMode,
              interactionMode: DEFAULT_INTERACTION_MODE,
              dispatchMode: "start",
            },
          });

    switchingInFlightRef.current = false;

    const projectionAfterStart =
      liveProjectionRef.current.threadKey === routeThreadKey
        ? liveProjectionRef.current.projection
        : null;

    if (turnResult._tag === "Failure") {
      const error = squashAtomCommandFailure(turnResult);
      const detail = thrownErrorMessage(error) ?? null;
      const superseded =
        (projectionAfterStart !== null &&
          hasCodexRunBeenSuperseded(projectionAfterStart.runs, failedRun.id)) ||
        isSupersededResumeErrorMessage(detail);
      if (isAtomCommandInterrupted(turnResult) || superseded) {
        setBannerState((current) => (current?.threadKey === routeThreadKey ? null : current));
        return;
      }
      setBannerState({
        threadKey: routeThreadKey,
        phase: "failed",
        runId: failedRun.id,
        fromLabel,
        toLabel,
        detail,
      });
      return;
    }

    if (
      projectionAfterStart !== null &&
      projectionAfterStart.runs.some((run) => run.providerFallbackOfRunId === failedRun.id)
    ) {
      setBannerState((current) => (current?.threadKey === routeThreadKey ? null : current));
      return;
    }

    if (currentRouteThreadKeyRef.current === routeThreadKey) {
      onProviderModelSelect(nextModelSelection.instanceId, nextModelSelection.model, {
        focusComposer: false,
      });
      scrollToEnd();
    }
    clearUsageLimitsFor(routeThreadKey);
    setBannerState((current) => (current?.threadKey === routeThreadKey ? null : current));
    toastManager.add(
      stackedThreadToast({
        type: "info",
        title: t("Switched Codex account ({from} → {to})", { from: fromLabel, to: toLabel }),
        description: formatQuotaToastDescription(decision.target, t),
      }),
    );
  });

  // Reset per-incident loop guard once a run finishes cleanly on this thread.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the per-thread failover ref map when the latest server run completes
  useEffect(() => {
    if (latestRunStatus === "completed") {
      incidentByThreadKeyRef.current.delete(routeThreadKey);
    }
  }, [routeThreadKey, latestRunStatus]);

  const threadSettled = activeThreadShell?.settledOverride === "settled";

  // Trigger automatic failover after a short settle delay so server-side fallback does not race.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- manages a settle timer to start automatic failover on a Codex usage_limit run
  useEffect(() => {
    if (
      !isLimitFailureOnCodex ||
      latestRunId === null ||
      !config.enabled ||
      locked ||
      !canOperateThread ||
      activeEnvironmentUnavailable ||
      isWorking ||
      isSendBusy ||
      isRevertingCheckpoint ||
      threadDetailLoading ||
      hasPendingRequests ||
      threadSettled
    ) {
      return;
    }
    const incident = incidentByThreadKeyRef.current.get(routeThreadKey);
    if (incident?.handledRunIds.has(latestRunId)) {
      return;
    }
    const settleMs = providerFallbackEnabled ? 900 : 350;
    const timer = window.setTimeout(() => {
      void runRuntimeFailoverStable(latestRunId);
    }, settleMs);
    return () => {
      window.clearTimeout(timer);
    };
  }, [
    isLimitFailureOnCodex,
    latestRunId,
    config.enabled,
    locked,
    canOperateThread,
    activeEnvironmentUnavailable,
    isWorking,
    isSendBusy,
    isRevertingCheckpoint,
    threadDetailLoading,
    hasPendingRequests,
    threadSettled,
    providerFallbackEnabled,
    routeThreadKey,
    runRuntimeFailoverStable,
  ]);

  const resolvePreSendSelection = (params: {
    readonly prompt: string;
    readonly sendCtx: SendContext;
    readonly dispatchMode?: ComposerDispatchMode;
    readonly directAnnotation?: DirectAnnotationInput;
  }):
    | {
        readonly switched: true;
        readonly nextModelSelection: ModelSelection;
        readonly nextSendContext: SendContext;
      }
    | { readonly switched: false } => {
    const { prompt, sendCtx, dispatchMode = "auto", directAnnotation } = params;
    const answeringQuestion =
      hasActivePendingUserInput && sendCtx.answeringPendingUserInput !== false;
    if (
      !activeThread ||
      !activeProject ||
      !config.enabled ||
      locked ||
      !canOperateThread ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope) ||
      isRevertingCheckpoint ||
      !clientSettingsHydrated ||
      threadDetailLoading ||
      readPendingEnvironmentChange() !== null ||
      feedbackUploadsInFlightRef.current.has(routeThreadKey) ||
      (isSendBusy && !sendQueuesBehindSetup) ||
      sendInFlightRef.current ||
      needsLoadBalancing ||
      activeEnvironmentUnavailable ||
      isEditingQueuedRun ||
      answeringQuestion ||
      sendCtx.selectedProvider !== "codex" ||
      sendCtx.multipleModelSelections !== null ||
      !sendCtx.providerAvailable
    ) {
      return { switched: false };
    }

    if (draftId !== null && readPendingWorkspaceDefault(draftId) !== null) {
      return { switched: false };
    }

    const preparingImages = countPreparingComposerImages(composerTargetKey(composerDraftTarget));
    if (!directAnnotation && preparingImages > 0) {
      return { switched: false };
    }

    if (
      usageLimitsOffered &&
      usageLimitsKey !== null &&
      !directAnnotation &&
      !draftHasNonPromptContent(composerDraftTarget) &&
      preparingImages === 0 &&
      isUsageLimitsCommand(prompt)
    ) {
      return { switched: false };
    }

    if (!directAnnotation && parseSideChatCommand(prompt) !== null) {
      return { switched: false };
    }

    const hasApprovalFeedbackTarget = pendingApprovals.some(
      (approval) =>
        approval.supportsFeedback && approval.requestId === sendCtx.shownPendingApprovalIds[0],
    );
    if (hasApprovalFeedbackTarget) {
      return { switched: false };
    }

    const { images: composerImages, previewAnnotations: composerPreviewAnnotations } =
      mergeDirectPreviewAnnotation({
        images: sendCtx.images,
        fileCount: sendCtx.files.length,
        previewAnnotations: sendCtx.previewAnnotations,
        direct: directAnnotation,
      });
    const draftPrompt = directAnnotation
      ? ensureInlineContextReferences(prompt, [
          previewAnnotationContextReference(directAnnotation.annotation),
        ])
      : prompt;
    const replyTo =
      useComposerDraftStore.getState().getComposerDraft(composerDraftTarget)?.replyTo ?? null;
    const promptForSend = withReplyReference(draftPrompt, replyTo);

    if (
      threadContextsOutsideEnvironment({
        text: promptForSend,
        records: sendCtx.threadContexts,
        environmentId,
        linkedEnvironments,
      }).length > 0
    ) {
      return { switched: false };
    }

    const { trimmedPrompt, sendableTerminalContexts, hasSendableContent } = deriveComposerSendState(
      {
        prompt: promptForSend,
        imageCount: composerImages.length + sendCtx.files.length,
        terminalContexts: sendCtx.terminalContexts,
        elementContextCount:
          composerPreviewAnnotations.length +
          sendCtx.reviewComments.length +
          sendCtx.threadContexts.length +
          sendCtx.environmentContexts.length,
      },
    );
    if (!hasSendableContent) {
      return { switched: false };
    }

    const composerHoldsOnlyTextWithoutReply =
      composerImages.length === 0 &&
      sendCtx.files.length === 0 &&
      sendableTerminalContexts.length === 0 &&
      composerPreviewAnnotations.length === 0 &&
      sendCtx.reviewComments.length === 0 &&
      sendCtx.threadContexts.length === 0 &&
      sendCtx.environmentContexts.length === 0;
    if (composerHoldsOnlyTextWithoutReply && parseCodexFeedbackCommand(trimmedPrompt) !== null) {
      return { switched: false };
    }
    if (
      freshSessionAvailable &&
      composerHoldsOnlyTextWithoutReply &&
      replyTo === null &&
      isClearComposerCommand(trimmedPrompt)
    ) {
      return { switched: false };
    }

    const freshArm = freshSessionAvailable ? readFreshSessionArm(routeThreadKey) : undefined;
    const { missingWorktreeBaseBranch } = planComposerTurn({
      messageText: trimmedPrompt,
      sendQueuesBehindSetup,
      isServerThread,
      activeMessageCount,
      sendEnvMode,
      worktreePath: activeThread.worktreePath,
      activeThreadBranch,
      projectIsGitRepo: isGitRepo,
      plainProjectBaseBranch: readWorktreeBaseBranch(activeProject),
      isScratchProject: activeProjectIsScratch,
      resumeCompactionTokens,
      keepFullHistory,
      phase,
      dispatchMode,
      freshContext: freshArm !== undefined,
    });
    if (missingWorktreeBaseBranch) {
      return { switched: false };
    }

    const serverConfig =
      appAtomRegistry.get(environmentServerConfigsAtom).get(environmentId) ?? null;
    const fileBlockReason = fileAttachmentCapabilityBlockReason({
      files: sendCtx.files,
      attachmentUploadsCapabilityKnown: serverConfig !== null,
      supportsAttachmentUploads: serverConfig !== null,
      maxFileAttachmentBytes:
        serverConfig?.environment.capabilities.fileAttachments?.maxUploadBytes ?? null,
    });
    if (fileBlockReason !== null) {
      return { switched: false };
    }

    const compatibleProviders = filterHandoffCompatibleProviders({
      providers: providerStatuses,
      activeInstanceId:
        activeRuntime?.providerInstanceId ?? sendCtx.selectedModelSelection.instanceId,
      hasStartedSession: activeRuntime !== null,
      supportsProviderSwitchingViaHandoff,
    });
    const decision = selectOptimalCodexInstance({
      providers: compatibleProviders,
      currentInstanceId: sendCtx.selectedModelSelection.instanceId,
      config,
      threadKey: routeThreadKey,
      locked,
    });

    if (!decision.shouldSwitch || decision.targetInstanceId === null || decision.target === null) {
      return { switched: false };
    }

    const targetProvider = providerStatuses.find(
      (provider) => provider.instanceId === decision.targetInstanceId,
    );
    const nextModelSelection = resolveCodexSwitchedModelSelection(
      sendCtx.selectedModelSelection,
      targetProvider,
      decision.targetInstanceId,
    );
    const nextSendContext: SendContext = {
      ...sendCtx,
      selectedModelSelection: nextModelSelection,
      selectedModel: nextModelSelection.model,
      selectedProviderModels: targetProvider?.models ?? sendCtx.selectedProviderModels,
    };

    const outgoingMessageText = formatOutgoingPrompt({
      provider: nextSendContext.selectedProvider,
      model: nextSendContext.selectedModel,
      models: nextSendContext.selectedProviderModels,
      effort: nextSendContext.selectedPromptEffort,
      text: trimmedPrompt || ATTACHMENT_ONLY_BOOTSTRAP_PROMPT,
    });
    if (
      currentRouteThreadKeyRef.current === routeThreadKey &&
      composerRef.current?.validateProviderInput(outgoingMessageText) === false
    ) {
      return { switched: false };
    }

    onProviderModelSelect(nextModelSelection.instanceId, nextModelSelection.model, {
      focusComposer: false,
    });

    // Starting a new user message starts a fresh failover incident budget.
    incidentByThreadKeyRef.current.delete(routeThreadKey);

    toastManager.add(
      stackedThreadToast({
        type: "info",
        title: t("Auto-switched to {account}", { account: decision.target.label }),
        description: formatQuotaToastDescription(decision.target, t),
      }),
    );

    return {
      switched: true,
      nextModelSelection,
      nextSendContext,
    };
  };

  const activeBannerState =
    bannerState !== null &&
    bannerState.threadKey === routeThreadKey &&
    latestRunStatus !== "completed" &&
    !(
      serverProjection !== null &&
      hasCodexRunBeenSuperseded(serverProjection.runs, bannerState.runId)
    ) &&
    (bannerState.phase === "switching" || bannerState.runId === latestRunId)
      ? bannerState
      : null;

  const bannerItem: ComposerBannerStackItem | null =
    activeBannerState === null
      ? null
      : activeBannerState.phase === "switching"
        ? {
            id: `codex-auto-switch:switching:${routeThreadKey}`,
            variant: "info",
            group: "environment",
            icon: createElement(ArrowRightLeftIcon),
            title: t("Switching Codex account ({from} → {to}) and continuing context...", {
              from: activeBannerState.fromLabel,
              to: activeBannerState.toLabel,
            }),
            description: t("Continuing this conversation on the healthier account."),
          }
        : activeBannerState.phase === "exhausted"
          ? {
              id: `codex-auto-switch:exhausted:${activeBannerState.runId}`,
              variant: "warning",
              group: "environment",
              icon: createElement(GaugeIcon),
              title: t("Could not auto-switch Codex account"),
              description: t(
                "All available Codex accounts in the pool have been tried or are out of quota.",
              ),
              dismissLabel: t("Dismiss"),
              onDismiss: () => setBannerState(null),
            }
          : {
              id: `codex-auto-switch:failed:${activeBannerState.runId}`,
              variant: "error",
              group: "environment",
              icon: createElement(AlertTriangleIcon),
              title: t("Auto-switch failed ({from} → {to})", {
                from: activeBannerState.fromLabel,
                to: activeBannerState.toLabel,
              }),
              ...(activeBannerState.detail ? { description: activeBannerState.detail } : {}),
              dismissLabel: t("Dismiss"),
              onDismiss: () => setBannerState(null),
            };

  return {
    config,
    locked,
    codexCount: codexHealth.length,
    bannerItem,
    resolvePreSendSelection,
  };
}
