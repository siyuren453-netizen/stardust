import { composerRunsDraftLocally } from "@t3tools/client-runtime/state/composer-dispatch";
import { isPasteAsTextShortcut } from "@t3tools/client-runtime/text-paste";
import type { ModelSelection } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { memo, use, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { m } from "~/i18n/messages";
import { useUiText } from "~/i18n/useUiText";
import { observeResize } from "~/lib/observeResize";
import { cn, isMacPlatform } from "~/lib/utils";
import { useLinkedEnvironments } from "~/state/peerLinks";
import {
  clampCollapsedComposerCursor,
  collapseExpandedComposerCursor,
  composerStateAtPromptEnd,
  detectComposerTrigger,
} from "../../composer-logic";
import {
  composerDraftHasUserContent,
  composerFileNeedsReattach,
  composerTargetKey,
  useComposerDraftStore,
} from "../../composerDraftStore";
import { AssistantWorkspaceContext } from "../../custom/assistantWorkspaceContext";
import { PixelPetStage } from "../../custom/pet/PixelPetStage";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { useSoftwareKeyboardOpen } from "../../hooks/useSoftwareKeyboardOpen";
import { useStableCallback } from "../../hooks/useStableCallback";
import { releaseAttachmentUpload, startAttachmentUpload } from "../../lib/attachmentUploadQueue";
import { DESKTOP_PASTE_AS_TEXT_EVENT } from "../../lib/desktopPasteAsText";
import { usePanelAnimationSettings } from "../../panelAnimations";
import {
  questionAttachmentDraftId,
  trackOpenQuestionAttachmentDraft,
  useQuestionAttachmentPreparation,
} from "../../questionAttachments";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { deriveComposerSendState } from "../ChatView.logic";
import {
  shouldUseCompactComposerFooter,
  shouldUseCompactComposerPrimaryActions,
} from "../composerFooterLayout";
import type { ComposerPromptEditorHandle } from "../ComposerPromptEditorTiptap";
import { BackgroundThreadContext, HiddenThreadContext } from "./backgroundThread";
import { ComposerApprovalDock } from "./ComposerApprovalDock";
import { attachmentsToReleaseOnUploadCapabilityLoss } from "./composerAttachmentFiles";
import { ComposerAttachInput } from "./ComposerAttachmentStrip";
import { ComposerBanner } from "./ComposerBanner";
import { ComposerBannerStack } from "./ComposerBannerStack";
import type { ComposerCommandItem } from "./ComposerCommandMenu";
import {
  isInsideCollapsedComposerControls,
  isInsideRestingComposerControlScope,
} from "./composerEventScope";
import { serializeComposerImages } from "./composerImagePersistence";
import { resolveComposerMenuActiveItemId } from "./composerMenuHighlight";
import { ComposerPendingUserInputPanel } from "./ComposerPendingUserInputPanel";
import type { ComposerPromptHistoryPosition } from "./composerPromptHistory";
import { ComposerStashBadge } from "./ComposerStashBadge";
import { getComposerPromptLengthValidationMessage } from "./composerSubmission";
import { ComposerSurface } from "./ComposerSurface";
import { DraftPersistenceNotice } from "./DraftPersistenceNotice";
import { cancelHeldComposerSend, useComposerSendHeld } from "./preparingComposerImages";
import { normalizeAttachedCjkSlashCommandPrompt } from "./slashCommandCjk";
import { ThreadArtifactAttention } from "./ThreadArtifactAttention";
import { threadContextDropTargetProps } from "./threadContextDrag";
import { readPromptUltrathink } from "./TraitsPicker";
import { useComposerMenuItems } from "./useComposerMenuItems";
import { useComposerMultilinePrompt } from "./useComposerMultilinePrompt";
import { useComposerRestingTransition } from "./useComposerRestingTransition";
import { useComposerStash } from "./useComposerStash";
import { useComposerTriggerState } from "./useComposerTriggerState";
import { useComposerTypingGuard } from "./useComposerTypingGuard";
import { usePendingUserInputDraft } from "./usePendingThreadRequests";
import { useRestingComposerControlsLayout } from "./useRestingComposerControlsLayout";
import "./composerV9.css";
import { ComposerCollapsedMobileRow } from "./composer/ComposerCollapsedMobileRow";
import { ComposerEditorBody } from "./composer/ComposerEditorBody";
import { ComposerFooterBar } from "./composer/ComposerFooterBar";
import {
  buildComposerShelfBannerItems,
  deriveComposerPlaceholder,
} from "./composer/composerHelpers";
import type { ChatComposerHandle, ChatComposerProps } from "./composer/types";
import { useComposerAttachmentsAndDrops } from "./composer/useComposerAttachmentsAndDrops";
import { useComposerDraftBindings } from "./composer/useComposerDraftBindings";
import { useComposerImperativeApi } from "./composer/useComposerImperativeApi";
import { useComposerModelAndPolicyState } from "./composer/useComposerModelAndPolicyState";
import { useComposerPromptEditing } from "./composer/useComposerPromptEditing";
import { useComposerSelectionAndMenu } from "./composer/useComposerSelectionAndMenu";
import {
  type SubmitComposerRefFn,
  useComposerSubmissionAndDictation,
} from "./composer/useComposerSubmissionAndDictation";
import { useComposerSuggestionsAndKeys } from "./composer/useComposerSuggestionsAndKeys";

export type { ChatComposerHandle, ChatComposerProps };

export const ChatComposer = memo(function ChatComposer(props: ChatComposerProps) {
  const gt = useGT();
  const messages = useMessages();
  const uiText = useUiText();
  const {
    composerDraftTarget,
    environmentId,
    canOperateThread,
    attachmentUploadsCapabilityKnown,
    supportsAttachmentUploads,
    supportsQuestionAttachments,
    maxFileAttachmentBytes,
    routeKind,
    routeThreadRef,
    draftId,
    multipleModelSelections,
    supportsMultipleModels,
    onMultipleModelSelectionsChange: setMultipleModelSelections,
    activeThreadId,
    activeThread,
    activeThreadRuns,
    promptHistoryEntries,
    forceExpandedOnMobile,
    projectSelectionRequired,
    phase,
    canInterrupt,
    isSendBusy,
    canResume,
    isRevertingCheckpoint = false,
    sendDisabledReason: externalSendDisabledReason,
    isPreparingWorktree,
    canSteer,
    environmentUnavailable,
    activePendingApproval: incomingPendingApproval,
    pendingApprovals,
    onHeldRequestIdsChange,
    pendingUserInputs: incomingPendingUserInputs,
    activePendingIsResponding: incomingPendingIsResponding,
    respondingRequestIds,
    runtimeMode,
    lockedProvider,
    providerStatuses,
    providerCatalogKnown,
    activeProjectDefaultModelSelection,
    activeThreadModelSelection,
    reportedModelSelection,
    activeProjectId,
    projectName,
    compactThreadUnavailable,
    compactDisabled,
    resolvedTheme,
    settings,
    keybindings,
    getShortcutContext,
    terminalOpen,
    gitCwd,
    pullRequestProjectId,
    pullRequestRepository,
    threadPullRequests,
    onComposerOverlayHeightChange,
    promptRef,
    composerRef,
    composerImagesRef,
    composerFilesRef,
    composerTerminalContextsRef,
    onPageScrollKeyDown,
    onPageScrollKeyUp,
    onPageScrollRelease,
    onCompactContext,
    onSend,
    captureDetachedSend,
    onResume,
    onInterrupt,
    onSelectActivePendingUserInputOption,
    onAdvanceActivePendingUserInput,
    onDismissActivePendingUserInput,
    onPreviousActivePendingUserInputQuestion,
    onChangeActivePendingUserInputCustomAnswer,
    onProviderModelSelect,
    onOpenProviderSetup,
    getModelDisabledReason,
    handleRuntimeModeChange,
    focusComposer,
    scheduleComposerFocus,
    setThreadError,
    onExpandImage,
    onFileOpen,
    editingQueuedAttachments,
    removedEditingQueuedAttachments,
    onRemoveEditingQueuedAttachment,
    onRestoreEditingQueuedAttachment,
  } = props;
  const {
    activePendingProgress: incomingPendingProgress,
    activePendingResolvedAnswers,
    activePendingDraftAnswers,
    activePendingQuestionIndex,
  } = usePendingUserInputDraft({
    environmentId,
    activeThreadId,
    activePendingUserInput: incomingPendingUserInputs[0] ?? null,
    supportsQuestionAttachments,
  });
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const linkedEnvironments = useLinkedEnvironments(environmentId);
  const composerDraftTargetKey = composerTargetKey(composerDraftTarget);
  const {
    heldRequestIds,
    onDraftChange: onTypingGuardDraftChange,
    onFocus: onTypingGuardFocus,
    onBlur: onTypingGuardBlur,
    onSend: onTypingGuardSend,
  } = useComposerTypingGuard(composerDraftTargetKey, [
    ...pendingApprovals.map((request) => request.requestId),
    ...incomingPendingUserInputs.map((request) => request.requestId),
  ]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes held requests to the timeline without lifting per-keystroke typing state
  useLayoutEffect(() => {
    onHeldRequestIdsChange(heldRequestIds);
  }, [heldRequestIds, onHeldRequestIdsChange]);
  const activePendingApproval =
    incomingPendingApproval && !heldRequestIds.has(incomingPendingApproval.requestId)
      ? incomingPendingApproval
      : null;
  const holdingUserInput = incomingPendingUserInputs[0]
    ? heldRequestIds.has(incomingPendingUserInputs[0].requestId)
    : false;
  const pendingUserInputs = holdingUserInput ? [] : incomingPendingUserInputs;
  const activePendingProgress = holdingUserInput ? null : incomingPendingProgress;
  const activePendingIsResponding = !holdingUserInput && incomingPendingIsResponding;
  const isLiteralPendingAnswer = activePendingProgress?.activeQuestion?.initialAnswer !== undefined;
  const isEditingQueuedMessage = editingQueuedAttachments !== null;
  const composerDraftTargetKeyRef = useRef("");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes the committed draft target key to a ref read by async handlers
  useLayoutEffect(() => {
    composerDraftTargetKeyRef.current = composerDraftTargetKey;
  });
  const questionAttachmentTarget =
    pendingUserInputs[0] && activePendingProgress?.activeQuestion
      ? questionAttachmentDraftId(
          environmentId,
          activeThreadId!,
          pendingUserInputs[0].requestId,
          activePendingProgress.activeQuestion.id,
        )
      : null;
  const queuedEditOwnsComposer =
    questionAttachmentTarget === null && pendingUserInputs.length === 0;
  const activeEditingQueuedAttachments = queuedEditOwnsComposer ? editingQueuedAttachments : null;
  const activeRemovedEditingQueuedAttachments = queuedEditOwnsComposer
    ? removedEditingQueuedAttachments
    : undefined;
  const attachmentDraftTarget = questionAttachmentTarget ?? composerDraftTarget;
  const questionTakesSnapShots =
    supportsQuestionAttachments &&
    activePendingProgress?.activeQuestion?.allowCustomAnswer !== false &&
    !activePendingIsResponding;
  const questionRequest = pendingUserInputs[0];
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the open question's attachment draft in the module tracker before async captures read it
  useLayoutEffect(() => {
    if (!questionAttachmentTarget || !questionRequest || !questionTakesSnapShots) return;
    return trackOpenQuestionAttachmentDraft(routeThreadRef, {
      draftId: questionAttachmentTarget,
      requestKeys: questionRequest.questions.map((question) =>
        questionAttachmentDraftId(
          environmentId,
          activeThreadId!,
          questionRequest.requestId,
          question.id,
        ),
      ),
    });
  }, [
    activeThreadId,
    environmentId,
    questionAttachmentTarget,
    questionRequest,
    questionTakesSnapShots,
    routeThreadRef,
  ]);
  const attachmentTargetKey = composerTargetKey(attachmentDraftTarget);
  const attachmentTargetKeyRef = useRef(attachmentTargetKey);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes the committed attachment target key to a ref so async imports reject after a draft switch
  useLayoutEffect(() => {
    attachmentTargetKeyRef.current = attachmentTargetKey;
  });
  const composerMountedRef = useRef(true);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tracks unmount so an awaited folder conversion cannot write into ChatView's reused promptRef
  useLayoutEffect(() => {
    composerMountedRef.current = true;
    return () => {
      composerMountedRef.current = false;
    };
  }, []);
  const pendingThreadImportsRef = useRef<Map<string, number>>(new Map());
  const questionPreparations = useQuestionAttachmentPreparation((state) => state.counts);

  const draft = useComposerDraftBindings({
    environmentId,
    linkedEnvironments,
    gitCwd,
    activeProjectId,
    activeThread,
    activeThreadId,
    routeThreadRef,
    composerDraftTarget,
    attachmentDraftTarget,
    attachmentTargetKey,
    questionAttachmentTarget,
    attachmentUploadsCapabilityKnown,
    supportsAttachmentUploads,
    supportsQuestionAttachments,
    maxFileAttachmentBytes,
    activePendingIsResponding,
    pendingApprovals,
    pendingUserInputs,
    heldRequestIds,
    activeEditingQueuedAttachments,
    activeRemovedEditingQueuedAttachments,
    onRestoreEditingQueuedAttachment,
    onExpandImage,
    onFileOpen,
    promptRef,
    composerFilesRef,
    attachmentTargetKeyRef,
    pendingThreadImportsRef,
  });

  const composerSendHeld = useComposerSendHeld(composerDraftTargetKey);
  const cancelHeldSend = () => cancelHeldComposerSend(composerDraftTargetKey);
  const handleMultipleModelSelectionsChangeStable = useStableCallback(
    (next: React.SetStateAction<ReadonlyArray<ModelSelection> | null>) => {
      cancelHeldSend();
      setMultipleModelSelections(next);
    },
  );

  const insertComposerDraftTerminalContext = useComposerDraftStore(
    (store) => store.insertTerminalContext,
  );
  const clearComposerDraftPersistedAttachments = useComposerDraftStore(
    (store) => store.clearPersistedAttachments,
  );
  const syncComposerDraftPersistedAttachments = useComposerDraftStore(
    (store) => store.syncPersistedAttachments,
  );
  const getComposerDraft = useComposerDraftStore((store) => store.getComposerDraft);
  const setComposerDraftReplyTo = useComposerDraftStore((store) => store.setReplyTo);
  const setContextInsertionHandler = useComposerDraftStore(
    (store) => store.setContextInsertionHandler,
  );
  const navigate = useNavigate();

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts or releases server attachment uploads as upload capability, limits and draft attachments change
  useEffect(() => {
    if (!attachmentUploadsCapabilityKnown) return;
    if (!supportsAttachmentUploads) {
      for (const attachment of attachmentsToReleaseOnUploadCapabilityLoss([
        ...draft.composerImages,
        ...draft.composerFiles,
      ])) {
        releaseAttachmentUpload(attachment.id);
      }
      return;
    }
    if (!canOperateThread) return;
    const invalidFiles =
      maxFileAttachmentBytes === null
        ? draft.composerFiles
        : draft.composerFiles.filter((file) => file.sizeBytes > maxFileAttachmentBytes);
    for (const attachment of attachmentsToReleaseOnUploadCapabilityLoss(invalidFiles)) {
      releaseAttachmentUpload(attachment.id);
    }
    const uploadableFiles =
      maxFileAttachmentBytes === null
        ? []
        : draft.composerFiles.filter((file) => file.sizeBytes <= maxFileAttachmentBytes);
    for (const attachment of [...draft.composerImages, ...uploadableFiles]) {
      if (attachment.type === "file" && composerFileNeedsReattach(attachment)) {
        continue;
      }
      startAttachmentUpload({
        environmentId,
        image: attachment,
        draftTarget: attachmentDraftTarget,
      });
    }
  }, [
    attachmentUploadsCapabilityKnown,
    attachmentDraftTarget,
    canOperateThread,
    draft.composerFiles,
    draft.composerImages,
    environmentId,
    maxFileAttachmentBytes,
    supportsAttachmentUploads,
  ]);

  const modelPolicy = useComposerModelAndPolicyState({
    environmentId,
    gitCwd,
    prompt: draft.prompt,
    composerDraftTarget,
    activeThread,
    activeProjectId,
    activeThreadModelSelection,
    activeProjectDefaultModelSelection,
    multipleModelSelections,
    lockedProvider,
    providerStatuses,
    providerCatalogKnown,
    settings,
    runtimeMode,
    externalSendDisabledReason,
    attachmentBlockReason: draft.attachmentBlockReason,
    hasActivePendingProgress: activePendingProgress !== null,
  });

  const [composerCursor, setComposerCursor] = useState(() => {
    const value = isLiteralPendingAnswer
      ? (activePendingProgress?.customAnswer ?? draft.prompt)
      : draft.prompt;
    return collapseExpandedComposerCursor(value, value.length, isLiteralPendingAnswer);
  });
  const {
    trigger: composerTrigger,
    setTrigger: setComposerTrigger,
    followCaret: followComposerCaret,
    resolveTrigger: resolveComposerTrigger,
    dismissTrigger: dismissComposerTrigger,
    resetTrigger: resetComposerTrigger,
  } = useComposerTriggerState(() =>
    isLiteralPendingAnswer
      ? null
      : detectComposerTrigger(
          draft.prompt,
          draft.prompt.length,
          modelPolicy.knownSlashCommandNames,
        ),
  );
  const [composerHighlightedItemId, setComposerHighlightedItemId] = useState<string | null>(null);
  const composerSuggestionId = useId();
  const composerSuggestionListId = `${composerSuggestionId}-${encodeURIComponent(draftId ?? activeThreadId ?? "new")}-suggestions`;
  const promptHistoryPositionRef = useRef<{
    targetKey: string;
    position: ComposerPromptHistoryPosition;
  } | null>(null);
  const [composerHighlightedSearchKey, setComposerHighlightedSearchKey] = useState<string | null>(
    null,
  );
  const [isDragOverComposer, setIsDragOverComposer] = useState(false);
  const [isComposerFooterCompact, setIsComposerFooterCompact] = useState(false);
  const [isComposerPrimaryActionsCompact, setIsComposerPrimaryActionsCompact] = useState(false);
  const [isComposerModelPickerOpen, setIsComposerModelPickerOpen] = useState(false);
  const isMobileViewport = useMediaQuery("max-sm");
  const isSoftwareKeyboardOpen = useSoftwareKeyboardOpen();
  const [isComposerFocused, setIsComposerFocused] = useState(false);
  const [composerSubmissionError, setComposerSubmissionError] = useState<string | null>(null);
  const [providerInputSubmissionError, setProviderInputSubmissionError] = useState<string | null>(
    null,
  );
  const [composerMenuAnchor, setComposerMenuAnchor] = useState<HTMLDivElement | null>(null);
  const [hasWrappedPrompt, observeWrappedPrompt] = useComposerMultilinePrompt();
  const hasMultilinePrompt = draft.prompt.includes("\n") || hasWrappedPrompt;
  const isComposerCollapsedMobile =
    isMobileViewport &&
    !forceExpandedOnMobile &&
    !isComposerFocused &&
    !hasMultilinePrompt &&
    pendingUserInputs.length === 0;

  const composerEditorRef = useRef<ComposerPromptEditorHandle>(null);
  const pasteAsTextShortcutUntilRef = useRef(0);
  const composerFormRef = useRef<HTMLFormElement>(null);
  const composerAttachInputRef = useRef<HTMLInputElement>(null);
  const composerSurfaceRef = useRef<HTMLDivElement>(null);
  const providerInputRejectedRef = useRef(false);
  const composerSelectLockRef = useRef(false);
  const composerMenuItemsRef = useRef<ComposerCommandItem[]>([]);
  const activeComposerMenuItemRef = useRef<ComposerCommandItem | null>(null);
  const composerBlurFrameRef = useRef<number | null>(null);
  const mobileComposerExpandFrameRef = useRef<number | null>(null);
  const mobileComposerExpandReleaseFrameRef = useRef<number | null>(null);
  const mobileComposerExpandInFlightRef = useRef(false);
  const isRevertingCheckpointRef = useRef(isRevertingCheckpoint);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes the committed checkpoint revert flag to a ref read by async handlers
  useLayoutEffect(() => {
    isRevertingCheckpointRef.current = isRevertingCheckpoint;
  });

  const backgroundThread = use(BackgroundThreadContext);
  const hiddenThread = use(HiddenThreadContext);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to keydown, window blur and the desktop paste-as-text event to arm plain-text paste
  useEffect(() => {
    const target: EventTarget | null = backgroundThread ? composerFormRef.current : window;
    if (target === null) return;
    const armPasteAsTextShortcut = () => {
      pasteAsTextShortcutUntilRef.current = Date.now() + 1_000;
    };
    const onKeyDown = (event: Event) => {
      if (
        event instanceof KeyboardEvent &&
        event.target instanceof Node &&
        composerFormRef.current?.contains(event.target) &&
        isPasteAsTextShortcut(event, isMacPlatform(navigator.platform))
      ) {
        armPasteAsTextShortcut();
      }
    };
    const onBlur = () => {
      pasteAsTextShortcutUntilRef.current = 0;
    };
    const onDesktopPasteAsText = () => {
      const activeElement = document.activeElement;
      const blocksPasteToFocus =
        activeElement instanceof Element &&
        activeElement.closest(
          'input, textarea, select, button, a[href], summary, [contenteditable="true"], [contenteditable="plaintext-only"], [role="textbox"], [role="button"], [role="menuitem"], [role="option"]',
        ) !== null;
      if (
        (activeElement instanceof Node && composerFormRef.current?.contains(activeElement)) ||
        (!blocksPasteToFocus && !backgroundThread)
      ) {
        armPasteAsTextShortcut();
      }
    };
    target.addEventListener(DESKTOP_PASTE_AS_TEXT_EVENT, onDesktopPasteAsText);
    target.addEventListener("keydown", onKeyDown, true);
    if (!backgroundThread) window.addEventListener("blur", onBlur);
    return () => {
      target.removeEventListener(DESKTOP_PASTE_AS_TEXT_EVENT, onDesktopPasteAsText);
      target.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("blur", onBlur);
    };
  }, [backgroundThread]);

  const composerSendState = deriveComposerSendState({
    prompt: draft.prompt,
    imageCount: draft.composerImages.length + draft.composerFiles.length,
    existingAttachmentCount: editingQueuedAttachments?.length ?? 0,
    terminalContexts: draft.composerTerminalContexts,
    elementContextCount:
      draft.composerPreviewAnnotations.length +
      draft.composerReviewComments.length +
      draft.composerThreadContexts.length +
      draft.composerEnvironmentContexts.length,
  });
  const composerTriggerKind = composerTrigger?.kind ?? null;
  const compactSlashCommandAvailable =
    composerTrigger?.kind === "slash-command" &&
    draft.prompt.slice(0, composerTrigger.rangeStart).trim() === "" &&
    !compactThreadUnavailable &&
    (draft.prompt.slice(composerTrigger.rangeEnd).trim() === "" ||
      composerTrigger.hasAttachedTrailingText === true) &&
    draft.composerImages.length + draft.composerFiles.length === 0 &&
    draft.composerDraft.persistedAttachments.length === 0 &&
    draft.composerTerminalContexts.length === 0 &&
    draft.composerPreviewAnnotations.length === 0 &&
    draft.composerReviewComments.length === 0;
  const {
    items: composerMenuItems,
    isLoading: isComposerMenuLoading,
    emptyState: composerMenuEmptyState,
  } = useComposerMenuItems({
    composerTrigger,
    assistantMentionAvailable:
      !modelPolicy.isSendDisabled &&
      questionAttachmentTarget === null &&
      composerTrigger?.kind === "path" &&
      draft.prompt.slice(0, composerTrigger.rangeStart).trim() === "",
    environmentId,
    linkedEnvironments,
    gitCwd,
    activeThreadId,
    pullRequestProjectId,
    pullRequestRepository,
    threadPullRequests,
    sideChatAvailable: props.sideChatAvailable === true,
    sideChatDisabledReason: props.sideChatDisabledReason ?? null,
    freshSessionAvailable: props.onFreshSession !== undefined,
    compactSlashCommandAvailable,
    selectedProvider: modelPolicy.selectedProvider,
    selectedProviderSkills: modelPolicy.selectedProviderSkills,
    selectedProviderSlashCommands: modelPolicy.selectedProviderSlashCommands,
    showSkillsInSlashMenu: settings.showSkillsInSlashMenu,
    workspaceSkillsScanning: modelPolicy.workspaceSkillsScanning,
    questionAttachmentTarget,
    modelMentions: {
      instanceEntries: modelPolicy.providerInstanceEntries,
      modelOptionsByInstance: modelPolicy.modelOptionsByInstance,
    },
  });

  const composerMenuOpen = Boolean(composerTrigger);
  const composerMenuSearchKey = composerTrigger
    ? `${composerSuggestionListId}:${composerTrigger.kind}:${composerTrigger.query.trim().toLowerCase()}`
    : null;
  const activeComposerMenuItemId = resolveComposerMenuActiveItemId({
    items: composerMenuItems,
    highlightedItemId: composerHighlightedItemId,
    currentSearchKey: composerMenuSearchKey,
    highlightedSearchKey: composerHighlightedSearchKey,
  });
  const activeComposerMenuItem =
    composerMenuItems.find((item) => item.id === activeComposerMenuItemId) ?? null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes committed composer menu state to refs read by editor key handlers
  useLayoutEffect(() => {
    composerMenuItemsRef.current = composerMenuItems;
    activeComposerMenuItemRef.current = activeComposerMenuItem;
  });

  const isComposerApprovalState = activePendingApproval !== null;
  const followUpBehavior = pendingApprovals.some(
    (approval) => !heldRequestIds.has(approval.requestId),
  )
    ? "steer"
    : settings.followUpBehavior;
  const composerSuggestionsVisible = composerMenuOpen;
  const composerSuggestionListVisible = composerSuggestionsVisible && composerMenuItems.length > 0;
  const activePendingUserInput = pendingUserInputs[0] ?? null;
  const isChoiceOnlyPendingQuestion =
    activePendingProgress?.activeQuestion?.allowCustomAnswer === false;
  const showComposerTopDrawer =
    pendingUserInputs.length > 0 && !(props.approvalDock && activePendingApproval);
  const dockedApproval = props.approvalDock ? activePendingApproval : null;
  const approvalResponse = props.onRespondToApproval;
  const showCollapsedMobilePromptRow = isComposerCollapsedMobile;
  const showComposerAttachAction =
    !activePendingProgress ||
    (supportsQuestionAttachments &&
      activePendingProgress.activeQuestion?.allowCustomAnswer !== false);
  const composerFooterHasWideActions = activePendingProgress !== null;
  const promptUltrathink = readPromptUltrathink(draft.prompt);

  const [inlineRestingControlsHost, setInlineRestingControlsHost] = useState<HTMLDivElement | null>(
    null,
  );
  const {
    controlsRef: restingComposerControlsRef,
    attachControls: attachRestingComposerControls,
    hiddenBlockCount: restingControlsHiddenBlockCount,
    iconOnlyBlockCount: restingControlsIconOnlyBlockCount,
    controlsVisible: restingControlsVisible,
  } = useRestingComposerControlsLayout(inlineRestingControlsHost);
  const {
    attachControls: attachExpandedComposerControls,
    hiddenBlockCount: expandedControlsHiddenBlockCount,
    iconOnlyBlockCount: expandedControlsIconOnlyBlockCount,
  } = useRestingComposerControlsLayout(null, true);
  const hasBlockingComposerTopDrawer = pendingUserInputs.length > 0;
  const composerControlsCollapsed = isComposerCollapsedMobile;
  const showInlineRestingControls = isComposerCollapsedMobile;
  const composerControlsHidden = showInlineRestingControls && !restingControlsVisible;
  const composerMenusClosed = composerControlsHidden || hiddenThread;
  if (composerMenusClosed && isComposerModelPickerOpen) {
    setIsComposerModelPickerOpen(false);
  }

  const pendingPrimaryAction = activePendingProgress
    ? {
        questionIndex: activePendingProgress.questionIndex,
        isLastQuestion: activePendingProgress.isLastQuestion,
        canAdvance:
          activePendingProgress.canAdvance &&
          !draft.attachmentBlockReason &&
          !(questionPreparations[attachmentTargetKey] ?? 0),
        isResponding: activePendingIsResponding,
        isComplete: Boolean(activePendingResolvedAnswers),
      }
    : null;
  const hasMessageToSend = composerSendState.hasSendableContent || draft.messageHasPreparingImages;
  const showResumeAction =
    canResume &&
    !composerDraftHasUserContent(draft.composerDraft) &&
    !draft.messageHasPreparingImages &&
    !isEditingQueuedMessage;
  const collapsedComposerPrimaryActionDisabled =
    phase === "running" ||
    isSendBusy ||
    composerSendHeld ||
    modelPolicy.isSendDisabled ||
    modelPolicy.noProviderAvailable ||
    projectSelectionRequired ||
    environmentUnavailable !== null ||
    (!hasMessageToSend && !showResumeAction);
  const collapsedComposerPrimaryActionLabel = composerSendHeld
    ? gt("Sending when ready")
    : showResumeAction
      ? gt("Resume thread")
      : props.resumeCompactionTokens !== null && !props.keepFullHistory
        ? gt("Open composer to compact and send")
        : gt("Send message");
  const showMobilePendingAnswerActions =
    isMobileViewport && !isComposerCollapsedMobile && pendingPrimaryAction !== null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the shared prompt ref in step with the committed draft prompt for imperative handlers
  useEffect(() => {
    if (isLiteralPendingAnswer) return;
    promptRef.current = draft.prompt;
  }, [isLiteralPendingAnswer, draft.prompt, promptRef]);
  const [cursorClampedFor, setCursorClampedFor] = useState({
    prompt: draft.prompt,
    isLiteralPendingAnswer,
  });
  if (
    cursorClampedFor.prompt !== draft.prompt ||
    cursorClampedFor.isLiteralPendingAnswer !== isLiteralPendingAnswer
  ) {
    setCursorClampedFor({ prompt: draft.prompt, isLiteralPendingAnswer });
    if (!isLiteralPendingAnswer) {
      setComposerCursor((existing) => clampCollapsedComposerCursor(draft.prompt, existing));
    }
  }
  if (composerSubmissionError !== null) {
    const nextError = getComposerPromptLengthValidationMessage(draft.prompt, m);
    if (nextError !== composerSubmissionError) {
      setComposerSubmissionError(nextError);
    }
  }

  const providerInputInputs = [
    draft.composerPreviewAnnotations,
    draft.composerReviewComments,
    draft.composerTerminalContexts,
    draft.prompt,
    modelPolicy.selectedModel,
    modelPolicy.selectedPromptEffort,
    modelPolicy.selectedProvider,
  ] as const;
  const [providerInputValidatedFor, setProviderInputValidatedFor] = useState(providerInputInputs);
  if (providerInputInputs.some((value, index) => value !== providerInputValidatedFor[index])) {
    setProviderInputValidatedFor(providerInputInputs);
    setProviderInputSubmissionError(null);
  }

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the shared images ref in step with committed draft images for async handlers
  useEffect(() => {
    composerImagesRef.current = draft.composerImages;
  }, [draft.composerImages, composerImagesRef]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the shared files ref in step with committed draft files for async handlers
  useEffect(() => {
    composerFilesRef.current = draft.composerFiles;
  }, [draft.composerFiles, composerFilesRef]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the shared terminal contexts ref in step with committed draft contexts for async handlers
  useEffect(() => {
    composerTerminalContextsRef.current = draft.composerTerminalContexts;
  }, [draft.composerTerminalContexts, composerTerminalContextsRef]);

  const resolvedHighlightedItemId = composerMenuOpen ? activeComposerMenuItemId : null;
  const resolvedHighlightedSearchKey = composerMenuOpen ? composerMenuSearchKey : null;
  if (composerHighlightedItemId !== resolvedHighlightedItemId) {
    setComposerHighlightedItemId(resolvedHighlightedItemId);
  }
  if (composerHighlightedSearchKey !== resolvedHighlightedSearchKey) {
    setComposerHighlightedSearchKey(resolvedHighlightedSearchKey);
  }

  const lastSyncedPendingInputRef = useRef<{
    requestId: string | null;
    questionId: string | null;
  } | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves the prompt ref and caret to the end when the pending question or its answer changes externally
  useEffect(() => {
    const nextCustomAnswer = activePendingProgress?.customAnswer;
    if (typeof nextCustomAnswer !== "string") {
      if (lastSyncedPendingInputRef.current !== null) {
        promptRef.current = draft.prompt;
        const { cursor, trigger } = composerStateAtPromptEnd(draft.prompt);
        setComposerCursor(cursor);
        resetComposerTrigger(trigger);
      }
      lastSyncedPendingInputRef.current = null;
      return;
    }
    const nextRequestId = activePendingUserInput?.requestId ?? null;
    const nextQuestionId = activePendingProgress?.activeQuestion?.id ?? null;
    const questionChanged =
      lastSyncedPendingInputRef.current?.requestId !== nextRequestId ||
      lastSyncedPendingInputRef.current?.questionId !== nextQuestionId;
    const textChangedExternally = promptRef.current !== nextCustomAnswer;
    lastSyncedPendingInputRef.current = {
      requestId: nextRequestId,
      questionId: nextQuestionId,
    };
    if (!questionChanged && !textChangedExternally) return;
    promptRef.current = nextCustomAnswer;
    const { cursor, trigger } = composerStateAtPromptEnd(nextCustomAnswer, isLiteralPendingAnswer);
    setComposerCursor(cursor);
    resetComposerTrigger(trigger);
    setComposerHighlightedItemId(null);
  }, [
    activePendingProgress?.customAnswer,
    activePendingProgress?.activeQuestion?.id,
    isLiteralPendingAnswer,
    activePendingUserInput?.requestId,
    draft.prompt,
    promptRef,
    resetComposerTrigger,
  ]);

  const composerSessionKey = `${draftId ?? ""}:${activeThreadId ?? ""}:${isLiteralPendingAnswer}`;
  const [shownComposerSessionKey, setShownComposerSessionKey] = useState(composerSessionKey);
  if (shownComposerSessionKey !== composerSessionKey) {
    setShownComposerSessionKey(composerSessionKey);
    setComposerHighlightedItemId(null);
    setComposerHighlightedSearchKey(null);
    setComposerSubmissionError(null);
    setProviderInputSubmissionError(null);
    const pendingAnswer = activePendingProgress?.customAnswer;
    const { cursor, trigger } = composerStateAtPromptEnd(
      typeof pendingAnswer === "string" ? pendingAnswer : draft.prompt,
      isLiteralPendingAnswer,
    );
    setComposerCursor(cursor);
    resetComposerTrigger(trigger);
    setIsDragOverComposer(false);
  }

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- observes composer form resizes to switch the footer and primary actions between compact layouts
  useLayoutEffect(() => {
    const composerForm = composerFormRef.current;
    if (!composerForm) return;
    const applyCompactLayouts = (composerFormWidth: number) => {
      if (composerFormWidth <= 0) return;
      const options = { hasWideActions: composerFooterHasWideActions };
      setIsComposerFooterCompact(shouldUseCompactComposerFooter(composerFormWidth));
      setIsComposerPrimaryActionsCompact(
        shouldUseCompactComposerFooter(composerFormWidth, options) &&
          shouldUseCompactComposerPrimaryActions(composerFormWidth, options),
      );
    };
    applyCompactLayouts(composerForm.clientWidth);
    return observeResize(composerForm, (entries) => {
      const width = entries.at(-1)?.contentRect.width ?? composerForm.clientWidth;
      applyCompactLayouts(width);
    });
  }, [composerFooterHasWideActions]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads draft images as data URLs and persists them to the draft store, dropping stale results on cleanup
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      if (draft.composerImages.length === 0) {
        clearComposerDraftPersistedAttachments(attachmentDraftTarget);
        return;
      }
      const getPersistedAttachmentsForThread = () =>
        getComposerDraft(attachmentDraftTarget)?.persistedAttachments ?? [];
      try {
        const currentPersistedAttachments = getPersistedAttachmentsForThread();
        const serialized = await serializeComposerImages(
          draft.composerImages,
          currentPersistedAttachments,
        );
        if (cancelled) return;
        syncComposerDraftPersistedAttachments(attachmentDraftTarget, serialized);
      } catch {
        const currentImageIds = new Set(draft.composerImages.map((image) => image.id));
        const fallbackPersistedAttachments = getPersistedAttachmentsForThread();
        const fallbackPersistedIdSet = new Set(
          fallbackPersistedAttachments
            .filter((attachment) => currentImageIds.has(attachment.id))
            .map((attachment) => attachment.id),
        );
        const fallbackAttachments = fallbackPersistedAttachments.filter((attachment) =>
          fallbackPersistedIdSet.has(attachment.id),
        );
        if (cancelled) return;
        syncComposerDraftPersistedAttachments(attachmentDraftTarget, fallbackAttachments);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    attachmentDraftTarget,
    clearComposerDraftPersistedAttachments,
    draft.composerImages,
    getComposerDraft,
    syncComposerDraftPersistedAttachments,
  ]);

  const promptEditing = useComposerPromptEditing({
    composerDraftTarget,
    composerDraftTargetKey,
    attachmentDraftTarget,
    composerCursor,
    isLiteralPendingAnswer,
    knownSlashCommandNames: modelPolicy.knownSlashCommandNames,
    pendingUserInputs,
    activePendingUserInput,
    activePendingProgress,
    composerImages: draft.composerImages,
    composerFiles: draft.composerFiles,
    composerTerminalContexts: draft.composerTerminalContexts,
    composerPreviewAnnotations: draft.composerPreviewAnnotations,
    composerReviewComments: draft.composerReviewComments,
    composerThreadContexts: draft.composerThreadContexts,
    composerEnvironmentContexts: draft.composerEnvironmentContexts,
    activeEditingQueuedAttachments,
    activeRemovedEditingQueuedAttachments,
    setPrompt: draft.setPrompt,
    setComposerCursor,
    setComposerTrigger,
    followComposerCaret,
    refreshWorkspaceSnapshotOnTyping: modelPolicy.refreshWorkspaceSnapshotOnTyping,
    onTypingGuardDraftChange,
    onChangeActivePendingUserInputCustomAnswer,
    onRemoveEditingQueuedAttachment,
    onRestoreEditingQueuedAttachment,
    promptRef,
    composerEditorRef,
    promptHistoryPositionRef,
  });

  const selectionAndMenu = useComposerSelectionAndMenu({
    environmentId,
    gitCwd,
    composerDraftTarget,
    attachmentDraftTarget,
    isLiteralPendingAnswer,
    knownSlashCommandNames: modelPolicy.knownSlashCommandNames,
    composerMenuItems,
    composerHighlightedItemId,
    composerMenuSearchKey,
    sideChatDisabledReason: props.sideChatDisabledReason,
    onFreshSession: props.onFreshSession,
    onUsageLimitsCommand: props.onUsageLimitsCommand,
    setComposerCursor,
    setComposerTrigger,
    resolveComposerTrigger,
    setComposerHighlightedItemId,
    setComposerHighlightedSearchKey,
    setIsComposerModelPickerOpen,
    scheduleComposerFocus,
    readComposerSnapshot: promptEditing.readComposerSnapshot,
    applyPromptReplacement: promptEditing.applyPromptReplacement,
    promptRef,
    composerSelectLockRef,
    composerMenuItemsRef,
  });

  const submitComposerRef = useRef<SubmitComposerRefFn>(() => {});
  const submission = useComposerSubmissionAndDictation({
    environmentId,
    activeProjectId,
    projectName,
    activeThread,
    activeThreadId,
    routeKind,
    routeThreadRef,
    composerDraftTarget,
    composerDraftTargetKey,
    questionAttachmentTarget,
    attachmentTargetKey,
    canOperateThread,
    environmentUnavailable,
    projectSelectionRequired,
    isComposerApprovalState,
    activePendingApproval,
    pendingUserInputs,
    activePendingProgress,
    activePendingResolvedAnswers,
    activePendingIsResponding,
    isLiteralPendingAnswer,
    hiddenThread,
    backgroundThread,
    prompt: draft.prompt,
    phase,
    isSendBusy,
    composerSendHeld,
    canSteer,
    followUpBehavior,
    noProviderAvailable: modelPolicy.noProviderAvailable,
    sendDisabledReason: modelPolicy.sendDisabledReason,
    attachmentBlockReason: draft.attachmentBlockReason,
    showResumeAction,
    hasMessageToSend,
    compactDisabled,
    knownSlashCommandNames: modelPolicy.knownSlashCommandNames,
    keybindings,
    settings,
    terminalOpen,
    isComposerModelPickerOpen,
    isComposerFooterCompact,
    isMobileViewport,
    isSoftwareKeyboardOpen,
    composerControlsHidden,
    getShortcutContext,
    setPrompt: draft.setPrompt,
    setComposerCursor,
    setIsComposerFocused,
    setIsComposerModelPickerOpen,
    setComposerSubmissionError,
    readComposerSnapshot: promptEditing.readComposerSnapshot,
    applyPromptReplacement: promptEditing.applyPromptReplacement,
    onTypingGuardSend,
    onSend,
    captureDetachedSend,
    onResume,
    onCompactContext,
    onInterrupt,
    promptRef,
    composerRef,
    composerEditorRef,
    composerFormRef,
    composerSurfaceRef,
    composerMountedRef,
    attachmentTargetKeyRef,
    providerInputRejectedRef,
    composerBlurFrameRef,
    mobileComposerExpandFrameRef,
    mobileComposerExpandReleaseFrameRef,
    mobileComposerExpandInFlightRef,
    submitComposerRef,
  });
  const { submitComposerStable, scheduleComposerCollapseCheckStable } = submission;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes the committed submission handler to the asynchronous dictation completion
  useLayoutEffect(() => {
    submitComposerRef.current = (mode, intent, options) =>
      submitComposerStable(undefined, mode, intent, options);
  }, [submitComposerStable]);

  const suggestionsAndKeys = useComposerSuggestionsAndKeys({
    environmentId,
    routeKind,
    routeThreadRef,
    activeThread,
    activeThreadRuns,
    promptHistoryEntries,
    composerDraftTarget,
    composerDraftTargetKey,
    prompt: draft.prompt,
    phase,
    isSendBusy,
    composerSendHeld,
    canSteer,
    followUpBehavior,
    speechFreezesEditor: submission.speechInput.freezesEditor,
    composerContextRecordCount: draft.composerContextRecords.size,
    isComposerApprovalState,
    activePendingProgress,
    projectSelectionRequired,
    showProviderUnavailable: modelPolicy.showProviderUnavailable,
    isComposerCollapsedMobile,
    isSoftwareKeyboardOpen,
    isLiteralPendingAnswer,
    pendingUserInputs,
    composerPreviewAnnotations: draft.composerPreviewAnnotations,
    composerReviewComments: draft.composerReviewComments,
    keybindings,
    settings,
    getShortcutContext,
    cancelHeldSend,
    setComposerCursor,
    setComposerTrigger,
    setComposerHighlightedItemId,
    dismissComposerTrigger,
    nudgeComposerMenuHighlight: selectionAndMenu.nudgeComposerMenuHighlight,
    onSelectComposerItem: selectionAndMenu.onSelectComposerItem,
    resolveActiveComposerTrigger: selectionAndMenu.resolveActiveComposerTrigger,
    readComposerSnapshot: promptEditing.readComposerSnapshot,
    applyPromptReplacement: promptEditing.applyPromptReplacement,
    submitComposer: submission.submitComposer,
    promptHistoryPositionRef,
    promptRef,
    composerImagesRef,
    composerFilesRef,
    composerTerminalContextsRef,
    composerEditorRef,
    composerMenuItemsRef,
    activeComposerMenuItemRef,
  });

  const {
    stashQueue,
    isStashMenuOpen,
    setIsStashMenuOpen,
    stashPulseKey,
    restoreStashEntryStable,
    deleteStashEntryStable,
    toggleStashMenuStable,
  } = useComposerStash({
    environmentId,
    composerDraftTarget,
    promptRef,
    readAttachmentDraft: () => ({
      images: composerImagesRef.current,
      files: composerFilesRef.current,
    }),
    readTerminalContexts: () => composerTerminalContextsRef.current,
    routeThreadRef,
    projectSelectionRequired,
    pendingUserInputs,
    activePendingProgress,
    prompt: draft.prompt,
    composerMenuOpen,
    isComposerCollapsedMobile,
    composerPreviewAnnotations: draft.composerPreviewAnnotations,
    composerReviewComments: draft.composerReviewComments,
    composerThreadContexts: draft.composerThreadContexts,
    attachmentTargetKey,
    isComposerDraftTargetOpen: (key) => composerDraftTargetKeyRef.current === key,
    composerEditorRef,
    isRevertingCheckpoint: () => isRevertingCheckpointRef.current,
    pendingThreadImportsRef,
    setComposerCursor,
    setComposerTrigger,
    importContextRecords: draft.contextImport.importContextRecords,
    expandMobileComposer: submission.expandMobileComposerStable,
  });

  const { active: panelAnimationsActive, durationMs: panelAnimationDurationMs } =
    usePanelAnimationSettings();
  const composerMainSurfaceRef = useComposerRestingTransition(
    composerControlsCollapsed,
    restingComposerControlsRef,
    onComposerOverlayHeightChange,
    panelAnimationsActive,
    panelAnimationDurationMs,
  );
  const restingHiddenBlockCount = showInlineRestingControls
    ? restingControlsHiddenBlockCount
    : composerControlsCollapsed
      ? 0
      : expandedControlsHiddenBlockCount;
  const iconOnlyBlockCount = showInlineRestingControls
    ? restingControlsIconOnlyBlockCount
    : composerControlsCollapsed
      ? 0
      : expandedControlsIconOnlyBlockCount;
  const assistantWorkspace = use(AssistantWorkspaceContext);

  const replyTo = draft.composerDraft?.replyTo ?? null;
  const draftRunsLocally = composerRunsDraftLocally({
    text: normalizeAttachedCjkSlashCommandPrompt(draft.prompt, modelPolicy.knownSlashCommandNames),
    holdsOnlyText:
      draft.composerImages.length + draft.composerFiles.length === 0 &&
      composerSendState.sendableTerminalContexts.length === 0 &&
      draft.composerPreviewAnnotations.length === 0 &&
      draft.composerReviewComments.length === 0 &&
      draft.composerThreadContexts.length === 0 &&
      draft.composerEnvironmentContexts.length === 0 &&
      replyTo === null,
    sideChat: props.sideChatAvailable === true || (props.sideChatDisabledReason ?? null) !== null,
    usageLimits: props.onUsageLimitsCommand !== undefined,
    codexFeedback: modelPolicy.selectedProvider === "codex" && multipleModelSelections === null,
    freshSession: props.onFreshSession !== undefined,
  });
  const shelfItems = buildComposerShelfBannerItems({
    incomingBannerItems: props.bannerItems,
    replyTo,
    runtimeModeCeilingDenial: modelPolicy.runtimeModeCeilingDenial,
    runtimeModeCeilingFallback: modelPolicy.runtimeModeCeilingFallback,
    hasActivePendingProgress: activePendingProgress !== null,
    hasBlockingComposerTopDrawer,
    onDismissReply: () => setComposerDraftReplyTo(composerDraftTarget, null),
    onNavigateCitation: (navigation) => void navigate(navigation),
    onHandleRuntimeModeChange: handleRuntimeModeChange,
    gt,
  });

  const attachments = useComposerAttachmentsAndDrops({
    environmentId,
    primaryEnvironmentId,
    linkedEnvironments,
    routeThreadRef,
    activeThreadId,
    composerDraftTarget,
    questionAttachmentTarget,
    attachmentTargetKey,
    canOperateThread,
    supportsQuestionAttachments,
    isLiteralPendingAnswer,
    projectSelectionRequired,
    speechFreezesEditor: submission.speechInput.freezesEditor,
    isComposerCollapsedMobile,
    pendingUserInputs,
    activePendingProgress,
    activePendingIsResponding,
    fileStagingLimit: draft.fileStagingLimit,
    getShortcutContext,
    setPrompt: draft.setPrompt,
    setThreadError,
    setIsDragOverComposer,
    focusComposer,
    expandMobileComposer: submission.expandMobileComposer,
    expandMobileComposerStable: submission.expandMobileComposerStable,
    readComposerSnapshot: promptEditing.readComposerSnapshot,
    readComposerSnapshotStable: promptEditing.readComposerSnapshotStable,
    applyPromptReplacement: promptEditing.applyPromptReplacement,
    applyPromptReplacementStable: promptEditing.applyPromptReplacementStable,
    importContextFragment: draft.contextImport.importContextFragment,
    loadThreadTranscript: draft.contextImport.loadThreadTranscript,
    countReservedAttachments: draft.contextImport.countReservedAttachments,
    countReservedAttachmentsStable: draft.contextImport.countReservedAttachmentsStable,
    addComposerImage: draft.addComposerImage,
    addComposerImagesToDraft: draft.addComposerImagesToDraft,
    addComposerFilesToDraft: draft.addComposerFilesToDraft,
    removeComposerImageFromDraft: draft.removeComposerImageFromDraft,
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
  });
  const { insertContextReferencesAtCaretStable } = attachments;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers this composer's context insertion handler in the draft store for the current target
  useEffect(() => {
    return setContextInsertionHandler(composerDraftTarget, insertContextReferencesAtCaretStable);
  }, [composerDraftTarget, insertContextReferencesAtCaretStable, setContextInsertionHandler]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- window dragend listener clears the drop highlight when a drag is cancelled without dragleave
  useEffect(() => {
    if (!isDragOverComposer) return;
    const onWindowDragEnd = () => setIsDragOverComposer(false);
    window.addEventListener("dragend", onWindowDragEnd);
    return () => window.removeEventListener("dragend", onWindowDragEnd);
  }, [isDragOverComposer]);

  const activePendingUserInputRequestId = activePendingUserInput?.requestId ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- schedules the collapse check after a dismissed question unmounts focused controls without a blur
  useEffect(() => {
    if (activePendingUserInputRequestId !== null) return;
    scheduleComposerCollapseCheckStable();
  }, [activePendingUserInputRequestId, scheduleComposerCollapseCheckStable]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels pending blur and mobile expand animation frames when the composer unmounts
  useEffect(() => {
    return () => {
      if (composerBlurFrameRef.current !== null) {
        window.cancelAnimationFrame(composerBlurFrameRef.current);
      }
      if (mobileComposerExpandFrameRef.current !== null) {
        window.cancelAnimationFrame(mobileComposerExpandFrameRef.current);
      }
      if (mobileComposerExpandReleaseFrameRef.current !== null) {
        window.cancelAnimationFrame(mobileComposerExpandReleaseFrameRef.current);
      }
    };
  }, []);

  useComposerImperativeApi({
    composerRef,
    composerEditorRef,
    composerFormRef,
    composerBlurFrameRef,
    pasteAsTextShortcutUntilRef,
    promptRef,
    composerImagesRef,
    composerFilesRef,
    composerTerminalContextsRef,
    providerInputRejectedRef,
    environmentId,
    routeKind,
    activeThread,
    composerDraftTarget,
    attachmentTargetKey,
    composerCursor,
    isLiteralPendingAnswer,
    isEditingQueuedMessage,
    isComposerModelPickerOpen,
    projectSelectionRequired,
    speechFreezesEditor: submission.speechInput.freezesEditor,
    pendingUserInputsLength: pendingUserInputs.length,
    activePendingProgress,
    pendingApprovals,
    heldRequestIds,
    knownSlashCommandNames: modelPolicy.knownSlashCommandNames,
    composerModelOptions: modelPolicy.composerModelOptions,
    composerTerminalContexts: draft.composerTerminalContexts,
    composerPreviewAnnotations: draft.composerPreviewAnnotations,
    composerReviewComments: draft.composerReviewComments,
    composerThreadContexts: draft.composerThreadContexts,
    composerEnvironmentContexts: draft.composerEnvironmentContexts,
    selectedProvider: modelPolicy.selectedProvider,
    selectedInstanceId: modelPolicy.selectedInstanceId,
    selectedModel: modelPolicy.selectedModel,
    selectedProviderModels: modelPolicy.selectedProviderModels,
    selectedPromptEffort: modelPolicy.selectedPromptEffort,
    selectedModelSelection: modelPolicy.selectedModelSelection,
    reportedModelSelection,
    multipleModelSelections,
    noProviderAvailable: modelPolicy.noProviderAvailable,
    providerSendBlockReason: modelPolicy.providerSendBlockReason,
    setMultipleModelSelections,
    setIsComposerModelPickerOpen,
    setIsComposerFocused,
    setComposerHighlightedItemId,
    setComposerCursor,
    setComposerTrigger,
    resetComposerTrigger,
    setProviderInputSubmissionError,
    setComposerDraftReplyTo,
    insertComposerDraftTerminalContext,
    addDroppedFilesStable: attachments.addDroppedFilesStable,
    addComposerFoldersStable: attachments.addComposerFoldersStable,
    insertComposerTextStable: attachments.insertComposerTextStable,
    insertComposerTextAtEndStable: attachments.insertComposerTextAtEndStable,
    pasteAttachmentsStable: attachments.pasteAttachmentsStable,
    foldPastedText: attachments.foldPastedText,
    focusComposer,
    openModelPickerStable: submission.openModelPickerStable,
    applyPromptReplacementStable: promptEditing.applyPromptReplacementStable,
    readComposerSnapshotStable: promptEditing.readComposerSnapshotStable,
    compactThreadContextStable: submission.compactThreadContextStable,
  });

  const pendingUserInputPanel = showComposerTopDrawer ? (
    <ComposerPendingUserInputPanel
      pendingUserInputs={pendingUserInputs}
      cwd={gitCwd ?? undefined}
      threadRef={routeThreadRef}
      disabled={!canOperateThread}
      respondingRequestIds={
        activePendingIsResponding && activePendingUserInput
          ? [...respondingRequestIds, activePendingUserInput.requestId]
          : respondingRequestIds
      }
      answers={activePendingDraftAnswers}
      questionIndex={activePendingQuestionIndex}
      onToggleOption={onSelectActivePendingUserInputOption}
      onAdvance={onAdvanceActivePendingUserInput}
      onDismiss={onDismissActivePendingUserInput}
    />
  ) : null;

  return (
    <form
      ref={composerFormRef}
      onSubmit={submitComposerStable}
      onKeyDown={(event) => {
        if (
          event.key === "Escape" &&
          composerSendHeld &&
          !event.defaultPrevented &&
          !event.nativeEvent.isComposing
        ) {
          event.preventDefault();
          cancelHeldSend();
        }
      }}
      onFocusCapture={(event) => {
        const activeElement = event.target;
        if (
          activeElement instanceof Element &&
          activeElement.closest('[data-composer-editor="true"], [data-testid="composer-editor"]')
        ) {
          onTypingGuardFocus();
        }
        if (composerControlsCollapsed && isInsideRestingComposerControlScope(activeElement)) {
          return;
        }
        if (isInsideCollapsedComposerControls(activeElement)) {
          return;
        }
        if (composerBlurFrameRef.current !== null) {
          window.cancelAnimationFrame(composerBlurFrameRef.current);
          composerBlurFrameRef.current = null;
        }
        setIsComposerFocused(true);
      }}
      onBlurCapture={(event) => {
        if (
          event.target instanceof Element &&
          event.target.closest('[data-composer-editor="true"], [data-testid="composer-editor"]')
        ) {
          onTypingGuardBlur();
        }
        submission.scheduleComposerCollapseCheck();
      }}
      onDragEnterCapture={(event) => {
        if (isInsideRestingComposerControlScope(event.target)) return;
        attachments.composerMentionDragHandlers.onDragEnter(event);
      }}
      onDragOverCapture={(event) => {
        if (isInsideRestingComposerControlScope(event.target)) return;
        attachments.composerMentionDragHandlers.onDragOver(event);
      }}
      onDragLeaveCapture={(event) => {
        if (isInsideRestingComposerControlScope(event.target)) return;
        attachments.onComposerMentionDragLeaveCapture(event);
      }}
      onDropCapture={(event) => {
        if (isInsideRestingComposerControlScope(event.target)) return;
        attachments.composerMentionDragHandlers.onDrop(event);
      }}
      className="relative mx-auto w-full min-w-0 max-w-(--chat-content-max-width)"
      data-chat-composer-form="true"
      {...threadContextDropTargetProps()}
    >
      <PixelPetStage
        overlayHost={props.petStageHost}
        provider={modelPolicy.selectedProvider}
        model={modelPolicy.selectedModel}
        instanceId={modelPolicy.selectedInstanceId}
        phase={phase}
        activeThread={activeThread}
        pendingApprovalCount={pendingApprovals.length}
        pendingUserInputCount={pendingUserInputs.length}
        isSendBusy={isSendBusy}
        threadKey={composerDraftTargetKey}
        obscured={
          composerSuggestionsVisible || isStashMenuOpen || hiddenThread || isComposerCollapsedMobile
        }
      />
      {activeThreadId ? <ThreadArtifactAttention threadRef={routeThreadRef} /> : null}
      <DraftPersistenceNotice />
      <ComposerBanner.Dock>
        <ComposerBanner.Column>
          <ComposerBannerStack items={shelfItems} />
          {showComposerTopDrawer && !props.approvalDock ? (
            <ComposerBanner.Attachment>
              <ComposerBanner.Root data-chat-composer-top-drawer="true" variant="inverted">
                {pendingUserInputPanel}
              </ComposerBanner.Root>
            </ComposerBanner.Attachment>
          ) : null}
        </ComposerBanner.Column>
        <ComposerStashBadge
          count={stashQueue.length}
          menuOpen={isStashMenuOpen}
          pulseKey={stashPulseKey}
          onToggleMenu={toggleStashMenuStable}
        />
      </ComposerBanner.Dock>
      {showComposerAttachAction ? (
        <ComposerAttachInput
          ref={composerAttachInputRef}
          addComposerAttachments={attachments.addComposerAttachments}
          focusComposer={focusComposer}
        />
      ) : null}
      <div className="relative">
        {props.approvalDock && showComposerTopDrawer ? (
          <div
            data-composer-user-input-dock
            className="max-h-[45dvh] overflow-auto border-b border-dashed border-input pt-1.5 pb-2"
          >
            {pendingUserInputPanel}
          </div>
        ) : null}
        {dockedApproval && approvalResponse ? (
          <ComposerApprovalDock
            key={dockedApproval.requestId}
            approval={dockedApproval}
            disabled={
              !canOperateThread ||
              isRevertingCheckpoint ||
              respondingRequestIds.includes(dockedApproval.requestId)
            }
            onConfirm={(decision) => {
              if (decision === "decline" && promptRef.current.trim() && !activePendingProgress) {
                submitComposerStable();
              } else {
                void approvalResponse(dockedApproval.requestId, decision);
              }
            }}
          />
        ) : null}
        <ComposerSurface.Main
          ref={composerMainSurfaceRef}
          data-inline-resting-controls="true"
          className={modelPolicy.composerProviderState.composerFrameClassName}
        >
          <div
            ref={composerSurfaceRef}
            data-chat-composer-surface="true"
            data-chat-composer-mobile-collapsed={isComposerCollapsedMobile ? "true" : "false"}
            className={cn(
              "rounded-2xl transition-[background-color] duration-200",
              "in-data-[thread-context-over]:bg-accent/45 in-data-[thread-context-over]:ring-1 in-data-[thread-context-over]:ring-inset in-data-[thread-context-over]:ring-primary/70",
              isDragOverComposer ? "bg-accent/45 ring-1 ring-inset ring-primary/70" : null,
              projectSelectionRequired ? "opacity-75" : null,
              modelPolicy.composerProviderState.composerSurfaceClassName,
            )}
          >
            {showCollapsedMobilePromptRow ? (
              <ComposerCollapsedMobileRow
                environmentId={environmentId}
                activeThreadId={activeThreadId}
                activeRunId={activeThread?.runtime?.activeRunId ?? null}
                prompt={draft.prompt}
                selectedProviderSkills={modelPolicy.selectedProviderSkills}
                composerContextRecords={draft.composerContextRecords}
                resolvedTheme={resolvedTheme}
                showProviderUnavailable={modelPolicy.showProviderUnavailable}
                standaloneComposerImages={draft.imageGroups.standaloneComposerImages}
                composerImages={draft.composerImages}
                canOperateThread={canOperateThread}
                canInterrupt={canInterrupt}
                hasMessageToSend={hasMessageToSend}
                isEditingQueuedMessage={isEditingQueuedMessage}
                composerSendHeld={composerSendHeld}
                isSendBusy={isSendBusy}
                showResumeAction={showResumeAction}
                resumeCompactionTokens={props.resumeCompactionTokens}
                keepFullHistory={props.keepFullHistory}
                primaryActionDisabled={collapsedComposerPrimaryActionDisabled}
                primaryActionLabel={collapsedComposerPrimaryActionLabel}
                onExpandMobileComposer={submission.expandMobileComposerStable}
                onExpandImage={onExpandImage}
                onCopySnapshot={draft.copyComposerSnapshotStable}
                onInterrupt={submission.handleInterruptPrimaryActionStable}
                onResume={onResume}
                onSubmit={() => submission.submitComposer()}
              />
            ) : null}

            <ComposerEditorBody
              promptRef={promptRef}
              composerEditorRef={composerEditorRef}
              composerFormRef={composerFormRef}
              onBodyElement={(node) => {
                setComposerMenuAnchor(node);
                const stopObserving = observeWrappedPrompt(node);
                return () => {
                  setComposerMenuAnchor(null);
                  stopObserving?.();
                };
              }}
              isComposerCollapsedMobile={isComposerCollapsedMobile}
              commandOverlaysProps={{
                composerMenuAnchor,
                isStashMenuOpen,
                composerMenuOpen,
                stashQueue,
                keybindings,
                terminalOpen,
                onRestoreStashEntry: restoreStashEntryStable,
                onDeleteStashEntry: deleteStashEntryStable,
                onCloseStashMenu: () => setIsStashMenuOpen(false),
                composerSuggestionsVisible,
                composerSuggestionListId,
                composerMenuItems,
                resolvedTheme,
                isComposerMenuLoading,
                composerTriggerKind,
                composerMenuEmptyState,
                activeComposerMenuItemId: activeComposerMenuItem?.id ?? null,
                onHighlightedItemChange: selectionAndMenu.onComposerMenuItemHighlightedStable,
                onSelectItem: selectionAndMenu.onSelectComposerItemStable,
              }}
              attachmentsSectionProps={{
                isComposerCollapsedMobile,
                activeEditingQueuedAttachments,
                onRemoveEditingQueuedAttachment,
                composerImages: draft.composerImages,
                standaloneComposerImages: draft.imageGroups.standaloneComposerImages,
                preparingComposerImages: draft.preparingComposerImages,
                composerVideos: draft.composerVideos,
                composerOtherFiles: draft.composerOtherFiles,
                pendingSnapShotAnimations: draft.imageGroups.pendingSnapShotAnimations,
                pendingSnapShotIds: draft.imageGroups.pendingSnapShotIds,
                uncommittedSnapShotIds: draft.imageGroups.uncommittedSnapShotIds,
                nonPersistedComposerImageIds: draft.nonPersistedComposerImageIds,
                snapShotAnimations: settings.snapShotAnimations,
                resolvedTheme,
                supportsAttachmentUploads,
                maxFileAttachmentBytes,
                fileStagingLimit: draft.fileStagingLimit,
                environmentId,
                attachmentDraftTarget,
                canOperateThread,
                onCopySnapshot: draft.copyComposerSnapshotStable,
                onExpandImage,
                onFileOpen,
                onPreviewFile: draft.setPreviewFileId,
                onRemoveImage: attachments.removeComposerImage,
                onRemoveFile: draft.removeComposerFileFromDraft,
              }}
              localGhostSuggestion={suggestionsAndKeys.localGhostSuggestion}
              onAcceptLocalGhostSuggestion={suggestionsAndKeys.acceptLocalGhostSuggestionStable}
              onDismissLocalGhostSuggestion={suggestionsAndKeys.dismissLocalGhostSuggestionStable}
              onCompositionStart={() => suggestionsAndKeys.setIsComposerComposing(true)}
              onCompositionEnd={() => suggestionsAndKeys.setIsComposerComposing(false)}
              composerSendHeld={composerSendHeld}
              previewFile={draft.previewFile}
              onRemoveFile={draft.removeComposerFileFromDraft}
              onPreviewFileIdChange={draft.setPreviewFileId}
              composerContextActions={draft.composerContextActions}
              composerDraftTargetKey={composerDraftTargetKey}
              activeThread={activeThread}
              composerSuggestionListId={composerSuggestionListId}
              composerSuggestionListVisible={composerSuggestionListVisible}
              activeComposerMenuItem={activeComposerMenuItem}
              richTextEnabled={settings.composerRichTextEnabled}
              isLiteralPendingAnswer={isLiteralPendingAnswer}
              isPathQueryActive={suggestionsAndKeys.isPathQueryActiveStable}
              editorValue={
                activePendingProgress ? activePendingProgress.customAnswer : draft.prompt
              }
              composerCursor={composerCursor}
              composerContextRecords={draft.composerContextRecords}
              buildContextClipboardFragment={draft.buildContextClipboardFragmentStable}
              importContextFragment={draft.contextImport.importContextFragmentStable}
              selectedProviderSkills={modelPolicy.selectedProviderSkills}
              showMobilePendingAnswerActions={showMobilePendingAnswerActions}
              onPromptChange={promptEditing.onPromptChangeStable}
              onCommandKeyDown={suggestionsAndKeys.onComposerCommandKeyStable}
              onPageScrollKeyDown={onPageScrollKeyDown}
              onPageScrollKeyUp={onPageScrollKeyUp}
              onPageScrollRelease={onPageScrollRelease}
              onCitationSubmitAndSend={submission.submitCitationAndSendStable}
              onCitationDraftSave={submission.saveCitationDraftToPromptStable}
              onPaste={attachments.onComposerPasteStable}
              placeholder={deriveComposerPlaceholder({
                isComposerApprovalState,
                dockedApproval,
                activePendingApproval,
                activePendingProgress,
                isChoiceOnlyPendingQuestion,
                projectSelectionRequired,
                showProviderUnavailable: modelPolicy.showProviderUnavailable,
                assistantPlaceholder: assistantWorkspace?.composerPlaceholder,
                offeredPromptSuggestion: suggestionsAndKeys.offeredPromptSuggestion,
                newThread: Boolean(draftId),
                messages,
                gt,
                uiText,
              })}
              offeredPromptSuggestion={suggestionsAndKeys.offeredPromptSuggestion}
              applyPromptReplacement={promptEditing.applyPromptReplacementStable}
              editorDisabled={
                projectSelectionRequired ||
                isChoiceOnlyPendingQuestion ||
                activePendingIsResponding ||
                submission.speechInput.freezesEditor
              }
              canOperateThread={canOperateThread}
              pendingPrimaryAction={pendingPrimaryAction}
              isSendBusy={isSendBusy}
              primaryActionSendDisabledReason={submission.primaryActionSendDisabledReason}
              primaryActionEnvironmentUnavailable={submission.primaryActionEnvironmentUnavailable}
              onPreviousPendingQuestion={onPreviousActivePendingUserInputQuestion}
              onInterrupt={submission.handleInterruptPrimaryActionStable}
              validationMessage={providerInputSubmissionError ?? composerSubmissionError}
              speechPreview={submission.speechInput.preview}
            />

            <ComposerFooterBar
              composerAttachInputRef={composerAttachInputRef}
              attachExpandedComposerControls={attachExpandedComposerControls}
              setInlineRestingControlsHost={setInlineRestingControlsHost}
              attachRestingComposerControls={attachRestingComposerControls}
              runtimeModeLimitsFor={modelPolicy.runtimeModeLimitsFor}
              controlsBarProps={{
                desktopConversation: props.approvalDock && routeKind === "server",
                compactFooter: isComposerFooterCompact,
                isMobileViewport,
                environmentId,
                workspaceCwd: gitCwd,
                routeKind: typeof composerDraftTarget === "string" ? "draft" : routeKind,
                routeThreadRef,
                draftId: typeof composerDraftTarget === "string" ? composerDraftTarget : draftId,
                selectedProvider: modelPolicy.selectedProvider,
                selectedInstanceId: modelPolicy.selectedInstanceId,
                selectedModel: modelPolicy.selectedModel,
                selectedProviderModels: modelPolicy.selectedProviderModels,
                composerModelOptions: modelPolicy.composerModelOptions,
                reportedModelSelection,
                promptUltrathink,
                onPromptEdit: selectionAndMenu.editPromptFromTraitsStable,
                compatibleRuntimeMode: modelPolicy.compatibleRuntimeMode,
                defaultRuntimeMode: props.defaultRuntimeMode,
                compatibleRuntimeModeOptions: modelPolicy.compatibleRuntimeModeOptions,
                handleRuntimeModeChange,
                composerControlsCollapsed,
                effortDisplay: settings.effortDisplay,
                permissionsShownInStrip: props.permissionsShownInStrip,
                composerControlsHidden: composerMenusClosed,
                restingHiddenBlockCount,
                iconOnlyBlockCount,
                showProviderUnavailable: modelPolicy.showProviderUnavailable,
                providerSetupInstanceId: modelPolicy.providerSetupInstanceId,
                onOpenProviderSetup,
                providerCatalogPending: modelPolicy.providerCatalogPending,
                isSendBusy,
                multipleModelsEnabled: routeKind === "draft" && supportsMultipleModels,
                multipleModelSelections,
                onMultipleModelSelectionsChange: handleMultipleModelSelectionsChangeStable,
                selectedModelSelection: modelPolicy.selectedModelSelection,
                onProviderModelSelect,
                activeThreadModelSelection,
                selectedModelForPickerWithCustomFallback:
                  modelPolicy.selectedModelForPickerWithCustomFallback,
                lockedProvider,
                lockedContinuationGroupKey: modelPolicy.lockedContinuationGroupKey,
                providerInstanceEntries: modelPolicy.providerInstanceEntries,
                keybindings,
                modelOptionsByInstance: modelPolicy.modelOptionsByInstance,
                terminalOpen,
                modelPickerOpen: isComposerModelPickerOpen,
                onModelPickerOpenChange: setIsComposerModelPickerOpen,
                modelPickerIconClassName:
                  modelPolicy.composerProviderState.modelPickerIconClassName,
                getModelDisabledReason,
              }}
              environmentId={environmentId}
              activeThreadId={activeThreadId}
              activeRunId={activeThread?.runtime?.activeRunId ?? null}
              routeKind={routeKind}
              prompt={draft.prompt}
              settings={settings}
              keybindings={keybindings}
              phase={phase}
              draftRunsLocally={draftRunsLocally}
              followUpBehavior={followUpBehavior}
              canOperateThread={canOperateThread}
              canInterrupt={canInterrupt}
              canSteer={canSteer}
              isSendBusy={isSendBusy}
              isRevertingCheckpoint={isRevertingCheckpoint}
              composerSendHeld={composerSendHeld}
              isPreparingWorktree={isPreparingWorktree}
              isEditingQueuedMessage={isEditingQueuedMessage}
              isMobileViewport={isMobileViewport}
              isComposerCollapsedMobile={isComposerCollapsedMobile}
              isComposerPrimaryActionsCompact={isComposerPrimaryActionsCompact}
              showComposerAttachAction={showComposerAttachAction}
              showMobilePendingAnswerActions={showMobilePendingAnswerActions}
              showInlineRestingControls={showInlineRestingControls}
              restingControlsVisible={restingControlsVisible}
              hasPendingUserInputs={pendingUserInputs.length > 0}
              pendingPrimaryAction={pendingPrimaryAction}
              primaryActionSendDisabledReason={submission.primaryActionSendDisabledReason}
              primaryActionEnvironmentUnavailable={submission.primaryActionEnvironmentUnavailable}
              hasMessageToSend={hasMessageToSend}
              showResumeAction={showResumeAction}
              resumeCompactionTokens={props.resumeCompactionTokens}
              keepFullHistory={props.keepFullHistory}
              onToggleKeepFullHistory={props.onToggleKeepFullHistory}
              dictationTakesFooter={submission.dictationTakesFooter}
              dictationDisabled={submission.dictationDisabled}
              dictationShortcutLabel={submission.dictationShortcutLabel}
              voiceInputActive={submission.voiceInputActive}
              speechInput={submission.speechInput}
              assistantLiveToggle={assistantWorkspace?.liveToggle}
              footerLeading={props.footerLeading}
              onSubmitMessage={submission.handleSubmitMessageStable}
              onResume={onResume}
              onPreviousPendingQuestion={onPreviousActivePendingUserInputQuestion}
              onInterrupt={submission.handleInterruptPrimaryActionStable}
            />
          </div>
        </ComposerSurface.Main>
      </div>
    </form>
  );
});
