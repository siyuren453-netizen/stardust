import type {
  AssistantCitation,
  EnvironmentId,
  MessageId,
  ModelSelection,
  PreviewAnnotationPayload,
  ProviderDriverKind,
  ProviderInstanceId,
  ServerProvider,
  ScopedThreadRef,
  ThreadId,
} from "@t3tools/contracts";
import { resolveEnvironmentMachineKind } from "@t3tools/contracts";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type {
  EnvironmentThreadShell,
  ThreadStructure,
  ThreadStructureRuntime,
} from "@t3tools/client-runtime/state/shell";
import {
  deriveProviderExtensionStatuses,
  formatModelSelectionEffort,
} from "@t3tools/client-runtime/state/thread-execution";
import type { CodexFeedbackSubmission } from "@t3tools/client-runtime/state/threads";
import { formatModelSlugName, resolveSelectableModel } from "@t3tools/shared/model";
import { orchestrationV2WorktreePending } from "@t3tools/shared/orchestrationV2ThreadError";
import { resolveTerminalSessionLabel } from "@t3tools/shared/terminalLabelsCopy";
import type { UnifiedSettings } from "@t3tools/contracts/settings";
import type { UsageLimitSourceSnapshots } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import type { MouseEvent as ReactMouseEvent } from "react";
import type { ComposerImageAttachment, ComposerThreadTarget } from "../../../composerDraftStore";
import {
  buildModelFallbackBannerStackItem,
  isModelFallbackBannerActive,
  type ModelFallbackNotice,
} from "../../../custom/ModelFallbackBanner";
import {
  findWebRetrySourceUserMessage,
  formatWebFallbackModelLabel,
  resolveWebFallbackModelCandidate,
} from "../../../custom/FailureDiagnosticCard";
import { isHeavyLoadQueueActiveThreadStatus } from "../../../custom/heavyLoadQueueClient";
import { uiText } from "~/i18n";
import { isEditableFocused } from "../../../lib/editableFocus";
import { capturePreviewAnnotationScreenshot } from "~/lib/previewAnnotation";
import { resolveThreadOpenRoute, type SideChatParentPanel } from "~/lib/sideChatPane";
import {
  resolveProjectDefaultProviderModelSelection,
  type ProviderInstanceEntry,
} from "../../../providerInstances";
import { isLatestRunSettled } from "../../../session-logic";
import type { EnvironmentPresentation } from "../../../state/environments";
import { taskProgressSnapshot } from "../../../taskProgress";
import { buildThreadRouteParams } from "../../../threadRoutes";
import type { ChatMessage } from "../../../types";
import {
  resolveLocalMachineLabel,
  resolveLocalMachineTooltip,
  resolveRemoteMachineFallbackLabel,
} from "../../LegacySidebar.logic";
import { dismissBranchMismatchForSession, isCompactCommandMessage } from "../../ChatView.logic";
import type { resolveLocalCheckoutBranchMismatch } from "../../BranchToolbar.logic";
import type { useKnownTerminalSessions } from "../../../state/terminalSessions";

type LocalCheckoutBranchMismatch = NonNullable<
  ReturnType<typeof resolveLocalCheckoutBranchMismatch>
>;
type KnownTerminalSession = NonNullable<ReturnType<typeof useKnownTerminalSessions>>[number];
import { readComposerImageBytes } from "../composerAttachmentFiles";
import type { ComposerBannerStackItem } from "../ComposerBannerStack";
import { feedbackBannerItem } from "../ComposerFeedback";
import { freshSessionBannerItem } from "../ComposerFreshSession";
import { heldComposerSendBannerItem } from "../ComposerHeldSendBanner";
import { modelFallbackBannerItem } from "../ComposerUsageLimits";
import { disarmFreshSession } from "../freshSessionArms";
import { getTriggerDisplayModelName } from "../providerIconUtils";
import { liveActivityTrailSnapshot, taskTrailDetails } from "../taskTrailModel";
import { branchMismatchBannerItem, extensionStatusBannerItem } from "../ThreadActivityBanners";
import type { EnvironmentUnavailableState } from "../useSystemComposerBanners";

export const EMPTY_PROVIDERS: ServerProvider[] = [];
export const ACTIVE_RUN_STATUSES: ReadonlySet<string> = new Set([
  "preparing",
  "queued",
  "starting",
  "running",
  "waiting",
]);
const EMPTY_PROVIDER_MODELS: ServerProvider["models"] = [];
export const EMPTY_USAGE_LIMIT_SOURCES: UsageLimitSourceSnapshots = [];
export const EMPTY_FEEDBACK_SUBMISSIONS: ReadonlyArray<CodexFeedbackSubmission> = [];
export const EMPTY_PROVIDER_SKILLS: ServerProvider["skills"] = [];
export const EMPTY_TURN_ITEMS: ThreadStructure["turnItems"] = [];
export const EMPTY_RUNS: ThreadStructure["runs"] = [];
export const EMPTY_AUTO_UPDATE_ENVIRONMENTS: ReadonlyArray<EnvironmentPresentation> = [];
export const EMPTY_COMPOSER_BANNER_ITEMS: ReadonlyArray<ComposerBannerStackItem> = [];
export const EMPTY_PENDING_FILE_SURFACE_IDS: ReadonlySet<string> = new Set();
export const NARROW_PANE_RIGHT_PANEL_MIN_WIDTH = 680;
export const DismissedFallbackWindowSchema = Schema.NullOr(Schema.String);
export const ignoreComposerFocus = () => {};

// Chromium on Linux pastes PRIMARY into the focused editable unless the middle mouseup is cancelled.
export function preventMiddleClickPasteOutsideEditable(event: ReactMouseEvent) {
  if (event.button !== 1 || isEditableFocused(event.target)) return;
  event.preventDefault();
}

export function deriveActiveTerminalInfo(input: {
  readonly activeThreadId: ThreadId | null;
  readonly knownSessionsRaw: ReadonlyArray<KnownTerminalSession> | null;
  readonly messages: Parameters<typeof resolveTerminalSessionLabel>[2];
}) {
  const sessions =
    input.activeThreadId === null || input.knownSessionsRaw === null
      ? []
      : input.knownSessionsRaw.filter(
          (session) => session.target.threadId === input.activeThreadId,
        );
  const orderedIds = sessions.map((session) => session.target.terminalId);
  const labelsById = new Map<string, string>();
  for (const session of sessions) {
    labelsById.set(
      session.target.terminalId,
      resolveTerminalSessionLabel(session.target.terminalId, session.state.summary, input.messages),
    );
  }
  return { sessions, orderedIds, labelsById };
}

export function deriveMachinePresentation(input: {
  readonly activeThread: Pick<EnvironmentThreadShell, "environmentId"> | undefined;
  readonly environments: ReadonlyArray<EnvironmentPresentation>;
  readonly environmentById: ReadonlyMap<EnvironmentId, EnvironmentPresentation>;
  readonly primaryEnvironment: EnvironmentPresentation | null;
  readonly messages: Parameters<typeof resolveLocalMachineLabel>[0];
}) {
  const activeEnvironment =
    input.activeThread == null
      ? null
      : (input.environmentById.get(input.activeThread.environmentId) ?? null);
  const showMachineLabel =
    input.environments.filter((environment) => environment.entry.enabled).length > 1;
  const isLocalActiveEnvironment =
    input.activeThread != null &&
    input.activeThread.environmentId === input.primaryEnvironment?.environmentId;
  const activeMachineLabel = !showMachineLabel
    ? null
    : isLocalActiveEnvironment
      ? resolveLocalMachineLabel(input.messages)
      : activeEnvironment?.label?.trim() || resolveRemoteMachineFallbackLabel(input.messages);
  const activeMachineTooltip = isLocalActiveEnvironment
    ? resolveLocalMachineTooltip(input.primaryEnvironment?.label ?? null, input.messages)
    : activeMachineLabel;
  const activeMachineKind =
    activeMachineLabel !== null && !isLocalActiveEnvironment
      ? resolveEnvironmentMachineKind(activeEnvironment?.serverConfig ?? null)
      : undefined;
  const activeEnvironmentUnavailable =
    activeEnvironment !== null && activeEnvironment.connection.phase !== "connected";
  const activeEnvironmentUnavailableLabel = activeEnvironment?.label ?? null;
  const activeEnvironmentUnavailableState: EnvironmentUnavailableState | null =
    !activeEnvironmentUnavailable || !activeEnvironmentUnavailableLabel || !activeEnvironment
      ? null
      : {
          environmentId: activeEnvironment.environmentId,
          label: activeEnvironmentUnavailableLabel,
          connection: activeEnvironment.connection,
        };
  return {
    activeEnvironment,
    activeMachineLabel,
    activeMachineTooltip,
    activeMachineKind,
    activeEnvironmentUnavailable,
    activeEnvironmentUnavailableLabel,
    activeEnvironmentUnavailableState,
  };
}

export function resolveParentThreadLink(input: {
  readonly sideChatParentRef: ScopedThreadRef | null;
  readonly sideChatParent: EnvironmentThreadShell | null;
  readonly parentSubagentThreadRef: ScopedThreadRef | null;
  readonly parentSubagentThread: EnvironmentThreadShell | null;
  readonly activeThread: Pick<EnvironmentThreadShell, "workflowRun" | "linkOrigin"> | undefined;
  readonly delegatedFrom: EnvironmentThreadShell["delegatedFrom"] | null;
  readonly delegatedFromRef: ScopedThreadRef | null;
  readonly delegatedFromThread: EnvironmentThreadShell | null;
  readonly delegatedFromEnvironment: EnvironmentPresentation | null;
  readonly embedded: boolean;
  readonly parentPanel: SideChatParentPanel | undefined;
  readonly gt: (text: string) => string;
  readonly navigate: (options: {
    to: "/$environmentId/$threadId" | "/workflows";
    params?: ReturnType<typeof buildThreadRouteParams>;
    search?: { env: EnvironmentId; run: string };
  }) => unknown;
}) {
  if (input.sideChatParentRef !== null) {
    const title = input.sideChatParent?.title ?? input.gt("Parent thread");
    if (input.embedded) return { title, sideChat: true as const };
    const targetRef = input.sideChatParentRef;
    return {
      title,
      sideChat: true as const,
      open: (): void => {
        void input.navigate({
          to: "/$environmentId/$threadId",
          params: buildThreadRouteParams(targetRef),
        });
      },
    };
  }
  if (input.parentSubagentThreadRef !== null) {
    const title = input.parentSubagentThread?.title ?? input.gt("Parent thread");
    if (
      input.parentPanel !== undefined &&
      scopedThreadKey(input.parentPanel.hostRef) === scopedThreadKey(input.parentSubagentThreadRef)
    ) {
      return { title };
    }
    const targetRef = input.parentSubagentThreadRef;
    const targetThread = input.parentSubagentThread;
    return {
      title,
      open: (): void => {
        void input.navigate({
          to: "/$environmentId/$threadId",
          params: buildThreadRouteParams(resolveThreadOpenRoute(targetRef, targetThread)),
        });
      },
    };
  }
  const workflowRun = input.activeThread?.workflowRun ?? null;
  if (workflowRun !== null) {
    return {
      title: `${workflowRun.workflow} · ${workflowRun.step}`,
      relation: {
        label: input.gt("Step of the workflow run"),
        actionLabel: input.gt("Open run"),
      },
      open: (): void => {
        void input.navigate({
          to: "/workflows",
          search: { env: workflowRun.environmentId, run: workflowRun.runId },
        });
      },
    };
  }
  const delegatedFrom = input.delegatedFrom ?? null;
  if (delegatedFrom === null || input.delegatedFromRef === null) return null;
  const parentRef = input.delegatedFromRef;
  return {
    title: input.delegatedFromThread?.title ?? delegatedFrom.title,
    environmentLabel:
      input.delegatedFromEnvironment?.label ?? input.activeThread?.linkOrigin?.label ?? "",
    ...(input.delegatedFromEnvironment === null
      ? {}
      : {
          open: (): void => {
            void input.navigate({
              to: "/$environmentId/$threadId",
              params: buildThreadRouteParams(parentRef),
            });
          },
        }),
  };
}

export function deriveCompactionState(input: {
  readonly isSendBusy: boolean;
  readonly phase: string;
  readonly optimisticUserMessages: ReadonlyArray<ChatMessage>;
  readonly serverVisibleTurnItems: ReadonlyArray<{
    readonly item: ThreadStructure["turnItems"][number];
  }>;
  readonly activeActivityRun: EnvironmentThreadShell["latestRun"];
  readonly activeRuntime: ThreadStructureRuntime | null;
}) {
  const optimisticCompactionMessage = input.optimisticUserMessages.at(-1);
  const latestServerUserItem = input.serverVisibleTurnItems.findLast(
    (row) => row.item.type === "user_message",
  )?.item;
  const compactRequestIsActive =
    (input.isSendBusy &&
      optimisticCompactionMessage !== undefined &&
      isCompactCommandMessage(optimisticCompactionMessage)) ||
    (latestServerUserItem?.type === "user_message" &&
      latestServerUserItem.text.trim().toLowerCase() === "/compact" &&
      latestServerUserItem.attachments.length === 0 &&
      latestServerUserItem.runId === input.activeActivityRun?.runId &&
      !isLatestRunSettled(input.activeActivityRun, input.activeRuntime));
  const compactionSettled = input.serverVisibleTurnItems.some(
    ({ item }) =>
      item.type === "compaction" &&
      item.runId === input.activeActivityRun?.runId &&
      (item.status === "completed" ||
        item.status === "failed" ||
        item.status === "interrupted" ||
        item.status === "cancelled"),
  );
  const compactionRunning = input.serverVisibleTurnItems.some(
    ({ item }) =>
      item.type === "compaction" &&
      item.runId !== null &&
      item.runId === input.activeRuntime?.activeRunId &&
      item.status === "running",
  );
  const compactCommandIsActive = compactRequestIsActive && !compactionSettled;
  const isCompacting =
    (input.isSendBusy || input.phase === "connecting" || input.phase === "running") &&
    (compactionRunning || compactCommandIsActive);
  return { compactCommandIsActive, compactionRunning, isCompacting };
}

export function deriveProviderSubagentLabels(input: {
  readonly selectedProviderEntry: ProviderInstanceEntry | undefined;
  readonly activeThread: Pick<EnvironmentThreadShell, "modelSelection"> | undefined;
  readonly reportedModelSelection: ModelSelection | null;
}) {
  const models = input.selectedProviderEntry?.models ?? EMPTY_PROVIDER_MODELS;
  const modelSlug = input.selectedProviderEntry
    ? resolveSelectableModel(
        input.selectedProviderEntry.driverKind,
        input.activeThread?.modelSelection.model,
        models,
      )
    : null;
  const catalogModel = models.find((model) => model.slug === modelSlug);
  const modelLabel = catalogModel
    ? getTriggerDisplayModelName(catalogModel, input.selectedProviderEntry?.driverKind)
    : formatModelSlugName(input.activeThread?.modelSelection.model ?? "");
  const effortLabel =
    input.activeThread === undefined
      ? null
      : formatModelSelectionEffort(
          input.activeThread.modelSelection,
          models,
          input.reportedModelSelection,
        );
  return { modelLabel, effortLabel };
}

export function resolveSideChatDisabledReason(input: {
  readonly activeThread: Pick<EnvironmentThreadShell, "lineage" | "worktreePath"> | undefined;
  readonly isSubagentThread: boolean;
  readonly serverConfig: EnvironmentPresentation["serverConfig"];
  readonly sideChatsOffered: boolean;
  readonly isServerThread: boolean;
  readonly sideChatAvailable: boolean;
  readonly runs: ThreadStructure["runs"];
  readonly gt: (text: string) => string;
}): string | null {
  if (input.activeThread?.lineage.sideChat === true) {
    return input.gt("Side chats cannot start side chats.");
  }
  if (input.isSubagentThread) {
    return input.gt("Subagent threads cannot start side chats.");
  }
  if (input.serverConfig === null) {
    return input.gt("Side chats are not ready yet. Try again in a moment.");
  }
  if (input.serverConfig.environment.capabilities.sideChats !== true) {
    return input.gt("Update this environment's Stardust server to use side chats.");
  }
  if (input.sideChatsOffered && !input.isServerThread) {
    return input.gt("Side chats start after the first message.");
  }
  if (
    input.sideChatAvailable &&
    orchestrationV2WorktreePending(input.activeThread?.worktreePath ?? null, input.runs)
  ) {
    return input.gt("Available once the thread's worktree is set up.");
  }
  return null;
}

export function buildComposerBannerItems(input: {
  readonly routeThreadKey: string;
  readonly feedbackSubmissions: ReadonlyArray<CodexFeedbackSubmission>;
  readonly onDismissFeedback: (submissionId: string) => void;
  readonly runtimeModelFallbackNotice: ModelFallbackNotice | null;
  readonly activeRuntimeModelSelection: ModelSelection | null;
  readonly dismissedRuntimeFallbackNoticeId: string | null;
  readonly locale: string;
  readonly providerStatuses: ReadonlyArray<ServerProvider>;
  readonly onProviderModelSelect: (instanceId: ProviderInstanceId, model: string) => void;
  readonly onDismissRuntimeFallback: (noticeId: string) => void;
  readonly isServerThread: boolean;
  readonly multipleModelSelections: ReadonlyArray<ModelSelection> | null;
  readonly composerModelSelectionExplicit: boolean;
  readonly composerSelectedModelSelection: ModelSelection | null;
  readonly draftDefaultModelSelection: ModelSelection | null;
  readonly draftProjectId: EnvironmentThreadShell["projectId"] | null;
  readonly draftFallback: {
    readonly selection: ModelSelection;
    readonly fallback: {
      readonly provider: ServerProvider;
      readonly resetsAt: string | null;
    } | null;
  } | null;
  readonly dismissedFallbackWindow: string | null;
  readonly onDismissFallbackWindow: (window: string) => void;
  readonly settings: UnifiedSettings;
  readonly timestampFormat: UnifiedSettings["timestampFormat"];
  readonly limitRecoveryBanner: ComposerBannerStackItem | null;
  readonly serverProjection: ThreadStructure | null;
  readonly usageLimitsBanner: ComposerBannerStackItem | null;
  readonly projectCloneBannerItem: ComposerBannerStackItem | null;
  readonly freshSessionPending: boolean;
  readonly hasActivePendingApproval: boolean;
  readonly composerSendHeld: boolean;
  readonly composerDraftTarget: ComposerThreadTarget;
  readonly onCancelHeldSend: () => void;
  readonly systemComposerBannerItems: ReadonlyArray<ComposerBannerStackItem>;
  readonly localCheckoutBranchMismatch: LocalCheckoutBranchMismatch | null;
  readonly showBranchMismatchBanner: boolean;
  readonly activeBranchMismatchKey: string | null;
  readonly canWriteSourceControl: boolean;
  readonly isRestoringThreadBranch: boolean;
  readonly onRestoreThreadBranch: () => void;
  readonly onDismissBranchMismatch: () => void;
  readonly messages: Parameters<typeof feedbackBannerItem>[2];
}): ComposerBannerStackItem[] {
  const feedbackBannerItems = input.feedbackSubmissions.flatMap((submission) => {
    const item = feedbackBannerItem(
      submission,
      () => input.onDismissFeedback(submission.id),
      input.messages,
    );
    return item ? [item] : [];
  });
  const runtimeModelFallbackItems: ComposerBannerStackItem[] = isModelFallbackBannerActive(
    input.runtimeModelFallbackNotice,
    input.activeRuntimeModelSelection,
    input.dismissedRuntimeFallbackNoticeId,
  )
    ? [
        buildModelFallbackBannerStackItem({
          notice: input.runtimeModelFallbackNotice,
          locale: input.locale,
          providers: input.providerStatuses,
          onSwitchBack: (fromSelection) => {
            input.onProviderModelSelect(fromSelection.instanceId, fromSelection.model);
          },
          onDismiss: input.onDismissRuntimeFallback,
        }),
      ]
    : [];
  const fallbackSelection = input.draftFallback?.selection;
  const defaultSelection =
    input.draftDefaultModelSelection ??
    resolveProjectDefaultProviderModelSelection(
      input.providerStatuses,
      input.settings,
      input.draftProjectId,
    );
  const fallback =
    !input.isServerThread &&
    input.multipleModelSelections === null &&
    !input.composerModelSelectionExplicit &&
    input.draftFallback?.fallback &&
    (!input.composerSelectedModelSelection ||
      (input.composerSelectedModelSelection.instanceId === fallbackSelection?.instanceId &&
        input.composerSelectedModelSelection.model === fallbackSelection?.model))
      ? input.draftFallback.fallback
      : null;
  const fallbackWindow = fallback
    ? `${fallback.provider.instanceId}:${fallback.resetsAt ?? ""}`
    : null;
  const fallbackItems: ComposerBannerStackItem[] =
    fallback &&
    fallbackSelection &&
    defaultSelection &&
    fallbackWindow !== input.dismissedFallbackWindow
      ? [
          modelFallbackBannerItem(
            {
              fallbackModelName:
                input.providerStatuses
                  .find((provider) => provider.instanceId === fallbackSelection.instanceId)
                  ?.models.find((model) => model.slug === fallbackSelection.model)?.name ??
                fallbackSelection.model,
              defaultProviderName: fallback.provider.displayName ?? fallback.provider.driver,
              defaultModelName:
                fallback.provider.models.find((model) => model.slug === defaultSelection.model)
                  ?.name ?? defaultSelection.model,
              resetsAt: fallback.resetsAt,
              timestampFormat: input.timestampFormat,
              onUseDefault: () =>
                input.onProviderModelSelect(defaultSelection.instanceId, defaultSelection.model),
              onDismiss: () => {
                if (fallbackWindow !== null) input.onDismissFallbackWindow(fallbackWindow);
              },
            },
            input.messages,
          ),
        ]
      : [];
  const limitRecoveryItems = input.limitRecoveryBanner === null ? [] : [input.limitRecoveryBanner];
  const extensionStatusBanner = extensionStatusBannerItem(
    deriveProviderExtensionStatuses(input.serverProjection),
  );
  const extensionStatusItems = extensionStatusBanner === null ? [] : [extensionStatusBanner];
  const usageLimitsItems = input.usageLimitsBanner === null ? [] : [input.usageLimitsBanner];
  const projectCloneItems =
    input.projectCloneBannerItem === null ? [] : [input.projectCloneBannerItem];
  const freshSessionItems =
    input.freshSessionPending && !input.hasActivePendingApproval
      ? [freshSessionBannerItem(() => disarmFreshSession(input.routeThreadKey), input.messages)]
      : [];
  const heldSendItems = input.composerSendHeld
    ? [
        heldComposerSendBannerItem(
          { draftTarget: input.composerDraftTarget, onCancel: input.onCancelHeldSend },
          input.messages,
        ),
      ]
    : [];
  const baseItems: ComposerBannerStackItem[] = [
    ...feedbackBannerItems,
    ...runtimeModelFallbackItems,
    ...fallbackItems,
    ...limitRecoveryItems,
    ...extensionStatusItems,
    ...usageLimitsItems,
    ...projectCloneItems,
    ...freshSessionItems,
    ...heldSendItems,
    ...input.systemComposerBannerItems,
  ];
  if (
    !input.localCheckoutBranchMismatch ||
    !input.showBranchMismatchBanner ||
    !input.activeBranchMismatchKey
  ) {
    return baseItems;
  }
  const mismatchKey = input.activeBranchMismatchKey;
  return [
    ...baseItems,
    branchMismatchBannerItem(
      {
        mismatchKey,
        mismatch: input.localCheckoutBranchMismatch,
        restoreDisabled: !input.canWriteSourceControl || input.isRestoringThreadBranch,
        restoring: input.isRestoringThreadBranch,
        onRestore: input.onRestoreThreadBranch,
        onDismiss: () => {
          dismissBranchMismatchForSession(mismatchKey);
          input.onDismissBranchMismatch();
        },
      },
      input.messages,
    ),
  ];
}

export async function buildPreviewAnnotationImages(
  annotation: PreviewAnnotationPayload,
): Promise<ComposerImageAttachment[]> {
  const images: ComposerImageAttachment[] = [];
  for (const pin of annotation.pins ?? []) {
    if (!pin.screenshot) continue;
    const captured = capturePreviewAnnotationScreenshot({
      ...annotation,
      id: pin.id,
      screenshot: pin.screenshot,
    });
    if (captured.status !== "captured") {
      throw new Error(
        uiText("Couldn’t read the screenshot for annotation {number}. Add it again.", {
          number: pin.number,
        }),
      );
    }
    await readComposerImageBytes(captured.file);
    images.push({
      type: "image",
      id: pin.id,
      name: uiText("annotation-{number}.png", { number: pin.number }),
      mimeType: captured.file.type,
      sizeBytes: captured.file.size,
      previewUrl: pin.screenshot.dataUrl,
      file: captured.file,
    });
  }
  return images;
}

export function deriveFailureRecoveryState(input: {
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
  readonly canOperateThread: boolean;
  readonly runtimeMode: string;
  readonly activeProviderStatus: ServerProvider | null;
}) {
  const resolvedWebFallbackModel = resolveWebFallbackModelCandidate({
    currentModelSelection: input.activeRuntimeModelSelection,
    providers: input.providerStatuses,
    modelFallbackChains: input.settings.modelFallbackChains,
    providerFallbackChains: input.settings.providerFallbackChains,
    failure: {
      errorMessage: input.timelineThreadError,
      errorClass: input.threadErrorIsServerRuntimeError
        ? (input.serverRuntime?.lastErrorClass ?? null)
        : null,
      errorCode: input.threadErrorIsServerRuntimeError
        ? (input.serverRuntime?.lastErrorCode ?? null)
        : null,
    },
  });
  const webFallbackModelCandidate =
    resolvedWebFallbackModel === null
      ? null
      : {
          ...resolvedWebFallbackModel,
          label:
            formatWebFallbackModelLabel(
              resolvedWebFallbackModel,
              input.activeRuntimeModelSelection?.instanceId,
            ) ?? resolvedWebFallbackModel.label,
        };
  let latestUserMessageForRetry: ChatMessage | null = null;
  for (let i = input.timelineMessages.length - 1; i >= 0; i--) {
    const message = input.timelineMessages[i];
    if (message?.role === "user") {
      latestUserMessageForRetry = message;
      break;
    }
  }
  const retrySourceUserMessage = findWebRetrySourceUserMessage(
    input.timelineMessages,
    input.serverProjection?.runs,
  );
  let latestAvailableRevertTurnCount: number | null = null;
  if (input.supportsConversationRollback && input.availableRevertTurnCounts.size > 0) {
    let latest = -1;
    for (const count of input.availableRevertTurnCounts) {
      if (count > latest) latest = count;
    }
    latestAvailableRevertTurnCount = latest > 0 ? latest : null;
  }
  let nextPermissiveRuntimeMode: "full-access" | "auto" | "auto-accept-edits" | null = null;
  if (input.canOperateThread && input.runtimeMode !== "full-access") {
    const supported = input.activeProviderStatus?.supportedRuntimeModes;
    if (!supported || supported.length === 0 || supported.includes("full-access")) {
      nextPermissiveRuntimeMode = "full-access";
    } else if (input.runtimeMode !== "auto" && supported.includes("auto")) {
      nextPermissiveRuntimeMode = "auto";
    } else if (
      input.runtimeMode !== "auto-accept-edits" &&
      supported.includes("auto-accept-edits")
    ) {
      nextPermissiveRuntimeMode = "auto-accept-edits";
    }
  }
  return {
    webFallbackModelCandidate,
    latestUserMessageForRetry,
    retrySourceUserMessage,
    latestAvailableRevertTurnCount,
    nextPermissiveRuntimeMode,
  };
}

export function deriveTaskTrailState(input: {
  readonly isServerThread: boolean;
  readonly serverProjection: ThreadStructure | null;
  readonly serverThreadShell: EnvironmentThreadShell | null;
  readonly activeEnvironmentUnavailable: boolean;
  readonly hasActivePendingApproval: boolean;
  readonly hasAssistantConversation: boolean;
}) {
  const explicitTaskTrailProgress =
    input.isServerThread && input.serverProjection
      ? taskProgressSnapshot(
          input.serverProjection,
          input.serverThreadShell,
          !input.activeEnvironmentUnavailable,
        )
      : null;
  const liveActivityTrail =
    (!input.hasActivePendingApproval || input.hasAssistantConversation) &&
    input.isServerThread &&
    input.serverProjection &&
    (!explicitTaskTrailProgress || explicitTaskTrailProgress.total === 0)
      ? liveActivityTrailSnapshot(
          input.serverProjection,
          input.serverThreadShell,
          !input.activeEnvironmentUnavailable,
        )
      : null;
  const taskTrailProgress =
    explicitTaskTrailProgress && explicitTaskTrailProgress.total > 0
      ? explicitTaskTrailProgress
      : (liveActivityTrail?.progress ?? explicitTaskTrailProgress);
  const taskTrailDetailsValue =
    explicitTaskTrailProgress && explicitTaskTrailProgress.total > 0
      ? taskTrailDetails(explicitTaskTrailProgress, input.serverProjection)
      : liveActivityTrail?.details;
  return { taskTrailProgress, taskTrailDetailsValue };
}

export function collectSwarmCandidateIds(input: {
  readonly activeThreadId: ThreadId;
  readonly activeThreadShell: EnvironmentThreadShell | null;
  readonly serverProjection: ThreadStructure | null;
}): (string | null | undefined)[] {
  const ids: (string | null | undefined)[] = [
    input.activeThreadId,
    input.activeThreadShell?.lineage?.rootThreadId,
    input.activeThreadShell?.lineage?.parentThreadId,
    input.activeThreadShell?.activeProviderThreadId,
  ];
  for (const providerThread of input.serverProjection?.providerThreads ?? []) {
    ids.push(
      providerThread.id,
      providerThread.providerSessionId,
      providerThread.nativeThreadRef?.nativeId,
      providerThread.nativeConversationHeadRef?.nativeId,
    );
  }
  return ids;
}

export function deriveHeavyLoadQueueBannerState(input: {
  readonly isSendBusy: boolean;
  readonly activeRuntime: ThreadStructureRuntime | null;
  readonly activeLatestRun: EnvironmentThreadShell["latestRun"];
  readonly serverProjection: ThreadStructure | null;
}) {
  const threadStatus = isHeavyLoadQueueActiveThreadStatus(input.activeRuntime?.status)
    ? (input.activeRuntime?.status ?? null)
    : isHeavyLoadQueueActiveThreadStatus(input.activeLatestRun?.status)
      ? (input.activeLatestRun?.status ?? null)
      : (input.activeRuntime?.status ?? input.activeLatestRun?.status ?? null);
  const hasActiveTask =
    input.isSendBusy ||
    isHeavyLoadQueueActiveThreadStatus(input.activeRuntime?.status) ||
    isHeavyLoadQueueActiveThreadStatus(input.activeLatestRun?.status) ||
    input.serverProjection?.runs.some((run) => isHeavyLoadQueueActiveThreadStatus(run.status)) ===
      true;
  return { threadStatus, hasActiveTask };
}

export function isAnchorRunSettled(
  timelineAnchorMessageId: MessageId | null,
  runs: ThreadStructure["runs"] | undefined,
): boolean {
  if (timelineAnchorMessageId === null) return false;
  const anchorRun = runs?.find((run) => run.userMessageId === timelineAnchorMessageId);
  if (anchorRun === undefined) return false;
  return !ACTIVE_RUN_STATUSES.has(anchorRun.status);
}

export type ParentThreadLink = ReturnType<typeof resolveParentThreadLink>;
export type { AssistantCitation, ProviderDriverKind };
