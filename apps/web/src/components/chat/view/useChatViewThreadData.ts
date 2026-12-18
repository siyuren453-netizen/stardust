import {
  scopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import { resolveProvidersForCwd } from "@t3tools/client-runtime/providerSkills";
import {
  deriveLatestContextWindowSnapshot,
  latestProviderTurnTokenUsage,
} from "@t3tools/client-runtime/state/context-window";
import { selectProjectGroupingSettings } from "@t3tools/client-runtime/state/project-grouping";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import {
  resolveWorkflowOpening,
  workflowOpeningParentThreadId,
} from "@t3tools/client-runtime/state/subagentRuntime";
import {
  canResumeThread,
  deriveLatestThreadRun,
  deriveProviderSubagentStatus,
  deriveReportedModelSelection,
  deriveResumableRunId,
  deriveRunlessWorkStartedAt,
  deriveThreadActivityRun,
  deriveThreadStructureRuntime,
  limitRecoveryOwnsSnooze,
} from "@t3tools/client-runtime/state/thread-execution";
import { threadSupportsProviderHandoff } from "@t3tools/client-runtime/state/thread-workflows";
import { sideThreadComposer, sideThreadKindOf } from "@t3tools/client-runtime/side-thread";
import type { EnvironmentThreadShell, ThreadStructure } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId, ScopedThreadRef, ThreadId } from "@t3tools/contracts";
import { projectScriptCwd, resolveProjectScripts } from "@t3tools/shared/projectScripts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import {
  balanceSiblingInstanceSelection,
  resolveNewThreadModelSelection,
} from "@t3tools/shared/usageLimits";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";
import { useShallow } from "zustand/react/shallow";
import {
  composerDraftHasUserContent,
  type DraftId,
  type DraftThreadState,
  useComposerDraftStore,
} from "../../../composerDraftStore";
import { useActiveThreadRef } from "../../../hooks/useActiveThreadRef";
import { useDelayedStatus } from "../../../hooks/useDelayedStatus";
import { useLogicalProjectEnvironments } from "../../../hooks/useLogicalProjectEnvironments";
import { useNowMinute } from "../../../hooks/useNowMinute";
import { useClientSettings, useEnvironmentSettings } from "../../../hooks/useSettings";
import {
  assistantCitationFromLocation,
  useSideChatCitationReveal,
} from "../../../lib/assistantCitationNavigation";
import { draftModelSelectionApplies, threadHasStarted } from "../../../lib/chatThreadActions";
import { collectInlineContextIds } from "../../../lib/composerContextReferences";
import type { SideChatParentPanel } from "../../../lib/sideChatPane";
import {
  NO_PROVIDER_MODEL_SELECTION,
  providerInstanceEntriesFor,
  resolveProjectDefaultProviderModelSelection,
} from "../../../providerInstances";
import {
  useProject,
  useQuietThreadProjection,
  useQuietThreadShell,
  useQuietThreadVisibleTurnItems,
  useThreadError,
  useThreadHistory,
  useThreadStatus,
} from "../../../state/entities";
import {
  useEnvironment,
  useEnvironmentProviders,
  useEnvironments,
  usePrimaryEnvironment,
} from "../../../state/environments";
import { resolveThreadSyncPhase } from "../../../threadSync";
import { shouldShowEnvironmentIndicator } from "../../BranchToolbar.logic";
import {
  buildLocalDraftThread,
  deriveCommittedServerUserMessageIds,
  deriveLockedProvider,
  resolveComposerProviderSelection,
  resolveThreadErrorBanner,
} from "../../ChatView.logic";
import type { AssistantCitationRequest } from "../AssistantCitationSource";
import { useCitedHistory } from "../citationProcedure";
import {
  getThreadErrorBannerKey,
  isThreadErrorBannerDismissedForSession,
  shouldShowThreadErrorBanner,
} from "../ThreadErrorBanner";
import {
  deriveMachinePresentation,
  EMPTY_PROVIDERS,
  resolveParentThreadLink,
} from "./chatViewHelpers";

export function useChatViewThreadData(input: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly draftId: DraftId | null;
  readonly routeThreadRef: ScopedThreadRef;
  readonly routeThreadKey: string;
  readonly routeThreadDetailRef: ScopedThreadRef | null;
  readonly serverThreadShell: EnvironmentThreadShell | null;
  readonly serverProjection: ThreadStructure | null;
  readonly serverThread: EnvironmentThreadShell | null;
  readonly embedded: boolean;
  readonly parentPanel: SideChatParentPanel | undefined;
  readonly canOperateThread: boolean;
  readonly canWriteSourceControl: boolean;
  readonly draftThread: DraftThreadState | null;
  readonly composerDraftTarget: ScopedThreadRef | DraftId;
  readonly localServerError: string | null;
  readonly localDraftError: string | null;
}) {
  const gt = useGT();
  const messages = useMessages();
  const navigate = useNavigate();
  const { environments } = useEnvironments();
  const providersByEnvironment = useEnvironmentProviders();
  const primaryEnvironment = usePrimaryEnvironment();
  const environmentById = new Map(
    environments.map((environment) => [environment.environmentId, environment]),
  );

  const { routeThreadDetailRef, serverThreadShell, serverProjection, serverThread } = input;

  const reportedModelSelection = serverProjection
    ? deriveReportedModelSelection(serverProjection)
    : null;
  const threadStatus = useThreadStatus(routeThreadDetailRef);
  const threadSyncError = useThreadError(routeThreadDetailRef);
  const threadSyncPhase = resolveThreadSyncPhase({
    detailExists: serverProjection !== null,
    shellExists: serverThread !== null,
    status: threadStatus,
    hasError: threadSyncError !== null,
    emptyThread:
      serverProjection !== null &&
      serverProjection.runs.length === 0 &&
      serverProjection.turnItems.length === 0 &&
      serverThread !== null &&
      serverThread.latestRun === null &&
      serverThread.itemCount === 0,
  });
  const threadDetailLoading = threadSyncPhase === "loading";
  const delayedThreadSyncPhase = useDelayedStatus(input.routeThreadKey, threadSyncPhase);
  const activeProviderThread = serverProjection?.providerThreads.find(
    (thread) => thread.id === serverProjection.thread.activeProviderThreadId,
  );
  const activeThreadLiveTokenUsage = latestProviderTurnTokenUsage(
    serverProjection?.providerTurns ?? [],
    serverProjection,
    activeProviderThread,
  );
  const serverVisibleTurnItems = useQuietThreadVisibleTurnItems(routeThreadDetailRef);
  const serverThreadHistory = useThreadHistory(routeThreadDetailRef);
  const committedServerMessageIds = deriveCommittedServerUserMessageIds(serverVisibleTurnItems);
  const serverAcknowledgedUserMessageIds = new Set(committedServerMessageIds);
  for (const message of serverProjection?.messages ?? []) {
    if (message.role === "user") serverAcknowledgedUserMessageIds.add(message.id);
  }

  const settings = useEnvironmentSettings(input.environmentId);
  const citationHref = useLocation({
    select: (location) =>
      assistantCitationFromLocation(location.href) !== null ? location.href : "",
  });
  const citationKey = useLocation({
    select: (location) =>
      assistantCitationFromLocation(location.href) !== null
        ? (location.state.assistantCitationActivation ?? location.state.__TSR_key)
        : undefined,
  });
  const locationCitation = assistantCitationFromLocation(citationHref);
  const citationActivation = citationKey ?? citationHref;
  const citationRequest: AssistantCitationRequest | null =
    locationCitation &&
    locationCitation.environmentId === input.environmentId &&
    locationCitation.threadId === input.threadId
      ? { citation: locationCitation, key: citationActivation }
      : null;
  useSideChatCitationReveal(
    input.embedded ? null : input.routeThreadRef,
    locationCitation,
    citationActivation,
  );
  const citationHistory = useCitedHistory(citationRequest);

  const composerRuntimeMode = useComposerDraftStore(
    (store) => store.getComposerDraft(input.composerDraftTarget)?.runtimeMode ?? null,
  );
  const composerActiveProvider = useComposerDraftStore(
    (store) => store.getComposerDraft(input.composerDraftTarget)?.activeProvider ?? null,
  );
  const composerModelSelectionExplicit = useComposerDraftStore(
    (store) => store.getComposerDraft(input.composerDraftTarget)?.modelSelectionExplicit === true,
  );
  const composerSelectedModelSelection = useComposerDraftStore((store) => {
    const draft = store.getComposerDraft(input.composerDraftTarget);
    return draft?.activeProvider
      ? (draft.modelSelectionByProvider[draft.activeProvider] ?? null)
      : null;
  });
  const composerHasAttachments = useComposerDraftStore((store) => {
    const draft = store.getComposerDraft(input.composerDraftTarget);
    return (draft?.images.length ?? 0) > 0 || (draft?.files.length ?? 0) > 0;
  });
  const referencedThreadContexts = useComposerDraftStore(
    useShallow((store) => {
      const draft = store.getComposerDraft(input.composerDraftTarget);
      if (!draft?.threadContexts.length) return [];
      const referenced = new Set(collectInlineContextIds(draft.prompt));
      return draft.threadContexts.filter((record) => referenced.has(record.contextId));
    }),
  );
  const composerHasNonPromptContent = useComposerDraftStore((store) => {
    const draft = store.getComposerDraft(input.composerDraftTarget);
    return draft ? composerDraftHasUserContent({ ...draft, prompt: "" }) : false;
  });

  const fallbackDraftProjectRef = input.draftThread
    ? scopeProjectRef(input.draftThread.environmentId, input.draftThread.projectId)
    : null;
  const fallbackDraftProject = useProject(fallbackDraftProjectRef);
  const nowMinute = useNowMinute();
  const draftDefaultModelSelection = input.draftThread
    ? resolveProjectSettings(
        settings,
        fallbackDraftProject?.id ?? null,
        fallbackDraftProject ?? undefined,
      ).settings.defaultModelSelection
    : null;
  const draftModelResolution = input.draftThread
    ? resolveNewThreadModelSelection({
        defaultSelection:
          draftDefaultModelSelection ??
          resolveProjectDefaultProviderModelSelection(
            providersByEnvironment.get(input.draftThread.environmentId) ?? [],
            settings,
            input.draftThread.projectId,
          ),
        fallbackSelection: settings.fallbackModelSelection,
        providers: providersByEnvironment.get(input.draftThread.environmentId) ?? [],
        settings,
        projectId: input.draftThread.projectId,
        now: Date.parse(`${nowMinute}:00Z`),
      })
    : null;
  const draftFallback = draftModelResolution?.fallback ? draftModelResolution : null;
  const localDraftSelection = input.draftThread
    ? (composerSelectedModelSelection ??
      (draftFallback ? draftFallback.selection : draftDefaultModelSelection) ??
      NO_PROVIDER_MODEL_SELECTION)
    : null;
  const balancedLocalDraftSelection =
    localDraftSelection && !composerModelSelectionExplicit
      ? balanceSiblingInstanceSelection({
          selection: localDraftSelection,
          providers:
            input.draftThread === null
              ? []
              : (providersByEnvironment.get(input.draftThread.environmentId) ?? []),
          settings,
          projectId: input.draftThread?.projectId ?? null,
          now: Date.parse(`${nowMinute}:00Z`),
        })
      : localDraftSelection;
  const localDraftThread = input.draftThread
    ? buildLocalDraftThread(
        input.threadId,
        input.draftThread,
        balancedLocalDraftSelection ?? NO_PROVIDER_MODEL_SELECTION,
        messages,
      )
    : undefined;

  const isServerThread = serverThread !== null;
  const activeThread = isServerThread ? serverThread : localDraftThread;
  const serverLatestRun =
    serverProjection === null ? null : deriveLatestThreadRun(serverProjection);
  const serverActivityRun =
    serverProjection === null
      ? null
      : deriveThreadActivityRun(
          serverProjection,
          serverThread === null
            ? undefined
            : providersByEnvironment.get(serverThread.environmentId),
        );
  const serverRuntime =
    serverProjection === null ? null : deriveThreadStructureRuntime(serverProjection);
  const runlessWorkStartedAt =
    serverProjection === null ? null : deriveRunlessWorkStartedAt(serverProjection);
  const providerSubagentStatus =
    serverProjection === null ? null : deriveProviderSubagentStatus(serverProjection);
  const sideThreadKind = serverThread === null ? null : sideThreadKindOf(serverThread.source);
  const isProviderSubagent =
    sideThreadKind !== null && sideThreadComposer(sideThreadKind) === "read-only";
  const supportsProviderSwitchingViaHandoff = threadSupportsProviderHandoff(serverProjection);
  const activeLatestRun = isServerThread ? serverLatestRun : (activeThread?.latestRun ?? null);
  const activeActivityRun = isServerThread ? serverActivityRun : (activeThread?.latestRun ?? null);
  const activeRuntime = isServerThread ? serverRuntime : (activeThread?.runtime ?? null);
  const hasHeldQueuedRuns =
    isServerThread &&
    serverProjection?.runs.some((run) => run.status === "queued" && run.queueHeld === true) ===
      true;
  const resumableRunId =
    !isServerThread || serverProjection === null
      ? null
      : deriveResumableRunId(serverProjection, serverRuntime);
  const canResume =
    serverProjection !== null &&
    canResumeThread(serverProjection, resumableRunId, hasHeldQueuedRuns);

  const parentSubagentThreadId =
    activeThread?.lineage.relationshipToParent === "subagent"
      ? activeThread.lineage.parentThreadId
      : null;
  const parentSubagentEnvironmentId = activeThread?.environmentId ?? null;
  const parentSubagentThreadRef =
    parentSubagentEnvironmentId === null || parentSubagentThreadId === null
      ? null
      : scopeThreadRef(parentSubagentEnvironmentId, parentSubagentThreadId);
  const parentSubagentThread = useQuietThreadShell(parentSubagentThreadRef);
  const workflowOpeningParentId =
    serverProjection === null
      ? null
      : workflowOpeningParentThreadId({
          thread: serverProjection.thread,
          messages: serverProjection.messages,
        });
  const workflowOpeningParentProjection = useQuietThreadProjection(
    workflowOpeningParentId === null || parentSubagentEnvironmentId === null
      ? null
      : scopeThreadRef(parentSubagentEnvironmentId, workflowOpeningParentId),
  );
  const workflowOpening =
    serverProjection === null || workflowOpeningParentId === null
      ? null
      : resolveWorkflowOpening(
          {
            thread: serverProjection.thread,
            messages: serverProjection.messages,
            parentSubagents: workflowOpeningParentProjection?.projection.subagents ?? null,
          },
          messages,
        );
  const delegatedFrom = activeThread?.delegatedFrom ?? null;
  const delegatedFromEnvironment = useEnvironment(delegatedFrom?.environmentId ?? null);
  const delegatedFromRef =
    delegatedFrom === null
      ? null
      : scopeThreadRef(delegatedFrom.environmentId, delegatedFrom.threadId);
  const delegatedFromThread = useQuietThreadShell(delegatedFromRef);
  const sideChatParentRef =
    activeThread?.lineage.sideChat === true && activeThread.lineage.parentThreadId !== null
      ? scopeThreadRef(activeThread.environmentId, activeThread.lineage.parentThreadId)
      : null;
  const sideChatParent = useQuietThreadShell(sideChatParentRef);
  const parentThreadLink = resolveParentThreadLink({
    sideChatParentRef,
    sideChatParent,
    parentSubagentThreadRef,
    parentSubagentThread,
    activeThread,
    delegatedFrom,
    delegatedFromRef,
    delegatedFromThread,
    delegatedFromEnvironment,
    embedded: input.embedded,
    parentPanel: input.parentPanel,
    gt,
    navigate,
  });
  const headerParentThreadLink =
    parentSubagentThreadRef === null
      ? null
      : {
          threadId: parentSubagentThreadRef.threadId,
          title: parentSubagentThread?.title ?? gt("Parent thread"),
        };

  const { threadError, sessionDismissal: threadErrorSessionDismissal } = resolveThreadErrorBanner({
    isServerThread,
    localServerError: input.localServerError,
    localDraftError: input.localDraftError,
    runtimeError: serverRuntime?.lastError ?? null,
    runtimeErrorSource: serverRuntime?.lastErrorSource ?? null,
  });
  const threadErrorBannerKey =
    threadErrorSessionDismissal === null
      ? null
      : getThreadErrorBannerKey(
          input.routeThreadKey,
          threadErrorSessionDismissal.error,
          threadErrorSessionDismissal.source,
        );
  const visibleThreadError = shouldShowThreadErrorBanner(
    input.routeThreadKey,
    threadError,
    isThreadErrorBannerDismissedForSession(threadErrorBannerKey),
  )
    ? threadError
    : null;
  const [, setThreadErrorBannerDismissTick] = useState(0);
  const threadErrorIsServerRuntimeError =
    input.localServerError === null && visibleThreadError === serverRuntime?.lastError;
  const defaultRuntimeMode = resolveProjectSettings(settings, activeThread?.projectId ?? null)
    .settings.defaultRuntimeMode;
  const runtimeMode =
    composerRuntimeMode ??
    (isServerThread ? activeThread?.runtimeMode : undefined) ??
    defaultRuntimeMode;
  const isLocalDraftThread = !isServerThread && localDraftThread !== undefined;
  const canCheckoutPullRequestIntoThread = input.canWriteSourceControl && isLocalDraftThread;
  const activeThreadId = activeThread?.id ?? null;
  const activeMessageCount = isServerThread
    ? Math.max(committedServerMessageIds.size, serverProjection?.messages.length ?? 0)
    : 0;
  const activeThreadRef = useActiveThreadRef(activeThread);
  const activeThreadKey = activeThreadRef ? scopedThreadKey(activeThreadRef) : null;
  const activeThreadShell = serverThread;
  const limitRecoveryRun =
    serverRuntime?.status === "failed" && serverRuntime.lastErrorClass === "usage_limit"
      ? (activeThreadShell?.latestRun ?? null)
      : null;
  const limitRecoveryHoldsSnooze = limitRecoveryOwnsSnooze({
    runId: limitRecoveryRun?.runId,
    resetAt: serverRuntime?.usageLimitResetAt,
    recovery: activeThreadShell?.limitRecovery,
    snoozedUntil: activeThreadShell?.snoozedUntil,
  });
  const timelineThreadError =
    limitRecoveryRun !== null && visibleThreadError === serverRuntime?.lastError
      ? null
      : visibleThreadError;

  const activeThreadEnvironmentId = activeThread?.environmentId;
  const activeThreadProjectId = activeThread?.projectId;
  const activeProjectRef =
    activeThreadEnvironmentId !== undefined && activeThreadProjectId !== undefined
      ? scopeProjectRef(activeThreadEnvironmentId, activeThreadProjectId)
      : null;
  const activeProject = useProject(activeProjectRef);
  const activeProjectSettings = resolveProjectSettings(
    settings,
    activeProject?.id ?? null,
    activeProject ?? undefined,
  );
  const activeProjectScripts = activeProject ? resolveProjectScripts(settings, activeProject) : [];
  const activeProjectDefaultModelSelection =
    !isServerThread && draftFallback
      ? draftFallback.selection
      : activeProjectSettings.settings.defaultModelSelection;
  const projectGroupingSettings = selectProjectGroupingSettings(settings);
  const activeProjectKey = activeProject
    ? `${activeProject.environmentId}:${activeProject.workspaceRoot}`
    : null;

  const machine = deriveMachinePresentation({
    activeThread,
    environments,
    environmentById,
    primaryEnvironment,
    messages,
  });
  const activeProjectIsScratch =
    activeProject !== null &&
    isScratchProject(
      activeProject,
      environmentById.get(activeProject.environmentId)?.serverConfig?.scratchWorkspaceRoot ?? null,
    );
  const logicalProjectEnvironments = useLogicalProjectEnvironments(
    activeProject,
    activeProjectIsScratch && input.draftId !== null,
  );
  const hasMultipleEnvironments = logicalProjectEnvironments.length > 1;
  const canAutoBalanceEnvironments = hasMultipleEnvironments && !activeProjectIsScratch;
  const activeEnvironmentOption =
    logicalProjectEnvironments.find(
      (environment) => environment.environmentId === activeThread?.environmentId,
    ) ?? null;
  const showComposerEnvironmentIndicator = shouldShowEnvironmentIndicator({
    activeEnvironment: activeEnvironmentOption,
    canPickEnvironment: hasMultipleEnvironments,
  });

  const serverConfig = activeThread
    ? (machine.activeEnvironment?.serverConfig ?? null)
    : (primaryEnvironment?.serverConfig ?? null);
  const providerEnvironmentId = (activeThread ? machine.activeEnvironment : primaryEnvironment)
    ?.environmentId;
  const gitCwd = activeProject
    ? projectScriptCwd({
        project: { cwd: activeProject.workspaceRoot },
        worktreePath: activeThread?.worktreePath ?? null,
      })
    : null;
  const providerStatuses = resolveProvidersForCwd(
    (providerEnvironmentId === undefined
      ? undefined
      : providersByEnvironment.get(providerEnvironmentId)) ?? EMPTY_PROVIDERS,
    gitCwd,
  );
  const composerModelSelectionApplies = draftModelSelectionApplies(
    { modelSelectionExplicit: composerModelSelectionExplicit },
    threadHasStarted(activeThread),
  );
  const selectedProviderByThreadId = composerModelSelectionApplies ? composerActiveProvider : null;
  const threadProvider =
    activeThread?.modelSelection.instanceId ??
    activeProjectDefaultModelSelection?.instanceId ??
    null;
  const lockedProvider = deriveLockedProvider({
    thread: activeThread,
    selectedProvider: selectedProviderByThreadId,
    threadProvider,
    providers: providerStatuses,
  });
  const modelPickerLockedProvider = supportsProviderSwitchingViaHandoff ? null : lockedProvider;
  const providerInstanceEntries = providerInstanceEntriesFor(
    providerStatuses,
    settings,
    activeProject?.id ?? null,
  );
  const activeThreadModelInstanceId = activeThread?.modelSelection.instanceId;
  const { selectedProviderEntry, requestedDriverKind } = resolveComposerProviderSelection({
    entries: providerInstanceEntries,
    candidateInstanceIds: [
      selectedProviderByThreadId,
      activeRuntime?.providerInstanceId,
      activeThreadModelInstanceId,
      activeProjectDefaultModelSelection?.instanceId,
    ],
    lockedProvider,
    lockedInstanceId: activeRuntime?.providerInstanceId ?? activeThreadModelInstanceId,
  });
  const selectedProvider = selectedProviderEntry?.driverKind ?? requestedDriverKind;
  const activeProviderInstanceId = selectedProviderEntry?.instanceId ?? null;
  const activeProviderStatus = selectedProviderEntry?.snapshot ?? null;
  const activeUsageModel =
    [
      composerModelSelectionApplies ? composerSelectedModelSelection : null,
      activeThread?.modelSelection,
    ].find((selection) => selection?.instanceId === activeProviderInstanceId)?.model ?? null;
  const conversationProviderStatus =
    providerStatuses.find((status) => status.instanceId === activeRuntime?.providerInstanceId) ??
    activeProviderStatus;
  const supportsConversationRollback =
    input.canOperateThread &&
    conversationProviderStatus !== null &&
    conversationProviderStatus.supportsConversationRollback !== false;
  const activeContextWindow = deriveLatestContextWindowSnapshot(
    serverVisibleTurnItems ?? [],
    activeThreadLiveTokenUsage,
    activeProviderThread,
  );
  const loadBalancingSettings = useClientSettings((clientSettings) => ({
    loadBalancingEnabled: clientSettings.loadBalancingEnabled,
    loadBalancingWeights: clientSettings.loadBalancingWeights,
  }));

  return {
    environments,
    providersByEnvironment,
    primaryEnvironment,
    environmentById,
    serverThreadShell,
    routeThreadDetailRef,
    serverProjection,
    serverThread,
    reportedModelSelection,
    threadStatus,
    threadSyncPhase,
    threadDetailLoading,
    delayedThreadSyncPhase,
    activeThreadLiveTokenUsage,
    serverVisibleTurnItems,
    serverThreadHistory,
    serverAcknowledgedUserMessageIds,
    settings,
    citationRequest,
    citationHistory,
    composerModelSelectionExplicit,
    composerSelectedModelSelection,
    composerHasAttachments,
    referencedThreadContexts,
    composerHasNonPromptContent,
    nowMinute,
    draftDefaultModelSelection,
    draftFallback,
    isServerThread,
    activeThread,
    serverLatestRun,
    serverRuntime,
    runlessWorkStartedAt,
    providerSubagentStatus,
    isProviderSubagent,
    supportsProviderSwitchingViaHandoff,
    activeLatestRun,
    activeActivityRun,
    activeRuntime,
    hasHeldQueuedRuns,
    resumableRunId,
    canResume,
    workflowOpening,
    delegatedFrom,
    parentThreadLink,
    headerParentThreadLink,
    threadError,
    threadErrorBannerKey,
    setThreadErrorBannerDismissTick,
    threadErrorIsServerRuntimeError,
    defaultRuntimeMode,
    runtimeMode,
    isLocalDraftThread,
    canCheckoutPullRequestIntoThread,
    activeThreadId,
    activeMessageCount,
    activeThreadRef,
    activeThreadKey,
    activeThreadShell,
    limitRecoveryRun,
    limitRecoveryHoldsSnooze,
    timelineThreadError,
    activeProjectRef,
    activeProject,
    activeProjectSettings,
    activeProjectScripts,
    activeProjectDefaultModelSelection,
    projectGroupingSettings,
    activeProjectKey,
    ...machine,
    activeProjectIsScratch,
    logicalProjectEnvironments,
    hasMultipleEnvironments,
    canAutoBalanceEnvironments,
    showComposerEnvironmentIndicator,
    serverConfig,
    providerEnvironmentId,
    gitCwd,
    providerStatuses,
    composerModelSelectionApplies,
    lockedProvider,
    modelPickerLockedProvider,
    providerInstanceEntries,
    selectedProviderEntry,
    selectedProvider,
    activeProviderInstanceId,
    activeProviderStatus,
    activeUsageModel,
    supportsConversationRollback,
    activeContextWindow,
    loadBalancingSettings,
  };
}
