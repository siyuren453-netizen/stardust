import {
  resolveComposerDispatchMode,
  type ComposerDispatchMode,
} from "@t3tools/client-runtime/state/composer-dispatch";
import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type ProjectId,
  type ResolvedKeybindingsConfig,
  type ScopedThreadRef,
  type ThreadId,
} from "@t3tools/contracts";
import type { UnifiedSettings } from "@t3tools/contracts/settings";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import type { Dispatch, MouseEvent, RefObject, SetStateAction } from "react";
import {
  type ComposerSubmissionIntent,
  collapseExpandedComposerCursor,
  composerSubmissionIntentForKey,
} from "../../../composer-logic";
import {
  type ComposerThreadTarget,
  type DraftId,
  composerDraftHasUserContent,
  readComposerDraftPrompt,
  resolveLiveComposerDraftTarget,
  useComposerDraftStore,
} from "../../../composerDraftStore";
import { useStableCallback } from "../../../hooks/useStableCallback";
import type { ShortcutMatchContext } from "../../../keybindings";
import type { PendingApproval, PendingUserInput } from "../../../session-logic";
import { useDictationShortcut } from "../../../speech/useDictationShortcut";
import { useDictationSubmissionShortcut } from "../../../speech/useDictationSubmissionShortcut";
import { useEnvironmentSpeechInput } from "../../../speech/useEnvironmentSpeechInput";
import { readEnvironmentScope } from "../../../state/session";
import { buildDraftThreadRouteParams, buildThreadRouteParams } from "../../../threadRoutes";
import type { SessionPhase, Thread } from "../../../types";
import type { ComposerPromptEditorHandle } from "../../ComposerPromptEditorTiptap";
import { toastManager } from "../../ui/toast";
import { isInsideRestingComposerControlScope } from "../composerEventScope";
import { isComposerSubmissionBlocked, submitComposerDraft } from "../composerSubmission";
import { pendingDraftWork } from "../pendingDraftWork";
import {
  countPreparingComposerImages,
  useSubmitAfterPreparingImages,
} from "../preparingComposerImages";
import { normalizeAttachedCjkSlashCommandPrompt } from "../slashCommandCjk";
import type { usePendingUserInputDraft } from "../usePendingThreadRequests";
import type { ChatComposerHandle, ChatComposerProps } from "./types";
import type {
  ApplyPromptReplacementFn,
  ReadComposerSnapshotFn,
} from "./useComposerSelectionAndMenu";

type ActivePendingProgress = ReturnType<typeof usePendingUserInputDraft>["activePendingProgress"];
type ActivePendingResolvedAnswers = ReturnType<
  typeof usePendingUserInputDraft
>["activePendingResolvedAnswers"];

export type SubmitComposerRefFn = (
  dispatchMode?: ComposerDispatchMode,
  submissionIntent?: ComposerSubmissionIntent,
  options?: { readonly afterDictation?: boolean },
) => void;

export function useComposerSubmissionAndDictation({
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
  ...input
}: {
  readonly environmentId: EnvironmentId;
  readonly activeProjectId: ProjectId | null;
  readonly projectName: string | undefined;
  readonly activeThread: Thread | undefined;
  readonly activeThreadId: ThreadId | null;
  readonly routeKind: "server" | "draft";
  readonly routeThreadRef: ScopedThreadRef;
  readonly composerDraftTarget: ComposerThreadTarget;
  readonly composerDraftTargetKey: string;
  readonly questionAttachmentTarget: DraftId | null;
  readonly attachmentTargetKey: string;
  readonly canOperateThread: boolean;
  readonly environmentUnavailable: ChatComposerProps["environmentUnavailable"];
  readonly projectSelectionRequired: boolean;
  readonly isComposerApprovalState: boolean;
  readonly activePendingApproval: PendingApproval | null;
  readonly pendingUserInputs: PendingUserInput[];
  readonly activePendingProgress: ActivePendingProgress;
  readonly activePendingResolvedAnswers: ActivePendingResolvedAnswers;
  readonly activePendingIsResponding: boolean;
  readonly isLiteralPendingAnswer: boolean;
  readonly hiddenThread: boolean;
  readonly backgroundThread: boolean;
  readonly prompt: string;
  readonly phase: SessionPhase;
  readonly isSendBusy: boolean;
  readonly composerSendHeld: boolean;
  readonly canSteer: boolean;
  readonly followUpBehavior: "queue" | "steer";
  readonly noProviderAvailable: boolean;
  readonly sendDisabledReason: string | null;
  readonly attachmentBlockReason: string | null;
  readonly showResumeAction: boolean;
  readonly hasMessageToSend: boolean;
  readonly compactDisabled: boolean;
  readonly knownSlashCommandNames: ReadonlySet<string>;
  readonly keybindings: ResolvedKeybindingsConfig;
  readonly settings: UnifiedSettings;
  readonly terminalOpen: boolean;
  readonly isComposerModelPickerOpen: boolean;
  readonly isComposerFooterCompact: boolean;
  readonly isMobileViewport: boolean;
  readonly isSoftwareKeyboardOpen: boolean;
  readonly composerControlsHidden: boolean;
  readonly getShortcutContext: (eventTarget: EventTarget | null) => ShortcutMatchContext;
  readonly setPrompt: (prompt: string) => void;
  readonly setComposerCursor: Dispatch<SetStateAction<number>>;
  readonly setIsComposerFocused: Dispatch<SetStateAction<boolean>>;
  readonly setIsComposerModelPickerOpen: Dispatch<SetStateAction<boolean>>;
  readonly setComposerSubmissionError: Dispatch<SetStateAction<string | null>>;
  readonly readComposerSnapshot: ReadComposerSnapshotFn;
  readonly applyPromptReplacement: ApplyPromptReplacementFn;
  readonly onTypingGuardSend: () => void;
  readonly onSend: ChatComposerProps["onSend"];
  readonly captureDetachedSend: ChatComposerProps["captureDetachedSend"];
  readonly onResume: () => void;
  readonly onCompactContext: () => void;
  readonly onInterrupt: () => void;
  readonly promptRef: RefObject<string>;
  readonly composerRef: RefObject<ChatComposerHandle | null>;
  readonly composerEditorRef: RefObject<ComposerPromptEditorHandle | null>;
  readonly composerFormRef: RefObject<HTMLFormElement | null>;
  readonly composerSurfaceRef: RefObject<HTMLDivElement | null>;
  readonly composerMountedRef: RefObject<boolean>;
  readonly attachmentTargetKeyRef: RefObject<string>;
  readonly providerInputRejectedRef: RefObject<boolean>;
  readonly composerBlurFrameRef: RefObject<number | null>;
  readonly mobileComposerExpandFrameRef: RefObject<number | null>;
  readonly mobileComposerExpandReleaseFrameRef: RefObject<number | null>;
  readonly mobileComposerExpandInFlightRef: RefObject<boolean>;
  readonly submitComposerRef: RefObject<SubmitComposerRefFn>;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const getComposerDraft = useComposerDraftStore((store) => store.getComposerDraft);
  const setComposerDraftPrompt = useComposerDraftStore((store) => store.setPrompt);

  const dictationDisabled =
    !input.canOperateThread ||
    input.environmentUnavailable !== null ||
    input.projectSelectionRequired ||
    input.isComposerApprovalState ||
    input.activePendingIsResponding ||
    input.activePendingProgress?.activeQuestion?.allowCustomAnswer === false;

  const speechInput = useEnvironmentSpeechInput({
    environmentId: input.environmentId,
    projectId: input.activeProjectId,
    projectName: input.projectName,
    ownerKey: input.questionAttachmentTarget ?? input.composerDraftTargetKey,
    disabled: dictationDisabled,
    label: input.activeThread?.title ?? null,
    presented: !input.hiddenThread,
    persistentDraft: input.questionAttachmentTarget
      ? undefined
      : {
          readStoredText: () => readComposerDraftPrompt(input.composerDraftTarget),
          commitStoredText: (text) => {
            const live = resolveLiveComposerDraftTarget(input.composerDraftTarget);
            if (live !== null) setComposerDraftPrompt(live, text);
          },
          open: () =>
            void (input.routeKind === "draft" && typeof input.composerDraftTarget === "string"
              ? navigate({
                  to: "/draft/$draftId",
                  params: buildDraftThreadRouteParams(input.composerDraftTarget),
                })
              : navigate({
                  to: "/$environmentId/$threadId",
                  params: buildThreadRouteParams(input.routeThreadRef),
                })),
        },
    readDraft: () => {
      const snapshot = input.readComposerSnapshot();
      return {
        text: snapshot.value,
        selection: composerEditorRef.current?.readSelectionRange() ?? {
          start: snapshot.expandedCursor,
          end: snapshot.expandedCursor,
        },
      };
    },
    commitDraft: (text, selection) => {
      const snapshot = input.readComposerSnapshot();
      const applied = input.applyPromptReplacement(0, snapshot.value.length, text, {
        expectedText: snapshot.value,
        focusEditorAfterReplace: false,
      });
      if (!applied) return;
      const cursor = collapseExpandedComposerCursor(
        text,
        selection.start,
        input.isLiteralPendingAnswer,
      );
      input.setComposerCursor(cursor);
      window.requestAnimationFrame(() => composerEditorRef.current?.focusAt(cursor));
    },
  });

  const { blocksSubmission: voiceInputActive, submitAfterDictation } = speechInput;
  const dictationTakesFooter = input.isComposerFooterCompact && speechInput.state.phase !== "idle";
  const submissionTarget = input.activePendingProgress ? "pending-user-input" : "provider-turn";
  const submissionBlocked = isComposerSubmissionBlocked({
    submissionTarget,
    noProviderAvailable: input.noProviderAvailable,
    sendDisabledReason: input.sendDisabledReason,
    attachmentBlockReason: input.attachmentBlockReason,
    environmentUnavailable: input.environmentUnavailable !== null,
  });
  const submitAfterPreparingImages = useSubmitAfterPreparingImages(
    input.attachmentTargetKey,
    submissionBlocked,
  );
  const primaryActionSendDisabledReason =
    (input.activePendingProgress ? input.attachmentBlockReason : input.sendDisabledReason) ??
    (speechInput.preparing ? gt("Preparing voice input") : null);
  const primaryActionEnvironmentUnavailable =
    input.environmentUnavailable !== null ||
    (!input.activePendingProgress && (input.noProviderAvailable || input.projectSelectionRequired));

  const dictationShortcutLabel = useDictationShortcut({
    keybindings: input.keybindings,
    speech: speechInput,
    disabled: dictationDisabled,
    terminalOpen: input.terminalOpen,
    modelPickerOpen: input.isComposerModelPickerOpen,
    ...(input.backgroundThread ? { targetRef: composerFormRef } : {}),
  });

  const blurMobileComposerAfterSend = () => {
    if (!input.isSoftwareKeyboardOpen) return;
    if (composerBlurFrameRef.current !== null) {
      window.cancelAnimationFrame(composerBlurFrameRef.current);
      composerBlurFrameRef.current = null;
    }
    const activeElement = document.activeElement;
    if (activeElement instanceof HTMLElement) {
      activeElement.blur();
    }
    input.setIsComposerFocused(false);
  };

  const shouldBlurMobileComposerOnSubmit = () => {
    if (!input.isSoftwareKeyboardOpen) return false;
    if (
      input.isSendBusy ||
      submissionBlocked ||
      input.environmentUnavailable !== null ||
      input.phase === "running"
    ) {
      return false;
    }
    if (input.activePendingProgress) {
      return (
        input.activePendingProgress.isLastQuestion && Boolean(input.activePendingResolvedAnswers)
      );
    }
    return input.hasMessageToSend;
  };

  const submitComposer = (
    event?: { preventDefault: () => void },
    dispatchMode?: ComposerDispatchMode,
    submissionIntent?: ComposerSubmissionIntent,
    options?: { readonly afterDictation?: boolean },
  ) => {
    if (voiceInputActive && !options?.afterDictation) {
      event?.preventDefault();
      const queuedOwnerKey = input.attachmentTargetKey;
      const capturedDraftTarget = input.composerDraftTarget;
      const resolvedDispatchMode =
        dispatchMode ??
        resolveComposerDispatchMode({
          running: input.phase === "running" || input.phase === "connecting",
          alternateModifier: false,
          activeTurnDefault: input.followUpBehavior,
          canSteer: input.canSteer,
        });
      const capturedDetachedSend =
        input.questionAttachmentTarget === null ? (input.captureDetachedSend?.() ?? null) : null;
      const capturedSendContext =
        capturedDetachedSend !== null ? (composerRef.current?.getSendContext() ?? null) : null;
      const capturedSubmissionTarget = submissionTarget;
      submitAfterDictation((transcribedText) => {
        const stillLive =
          composerMountedRef.current && attachmentTargetKeyRef.current === queuedOwnerKey;
        if (stillLive) {
          submitComposerRef.current(dispatchMode, submissionIntent, { afterDictation: true });
          return;
        }
        if (
          !capturedDetachedSend ||
          !capturedSendContext ||
          pendingDraftWork.has(queuedOwnerKey) ||
          countPreparingComposerImages(queuedOwnerKey) > 0
        ) {
          return;
        }
        const liveTarget = resolveLiveComposerDraftTarget(capturedDraftTarget);
        const latestDraft =
          liveTarget !== null
            ? useComposerDraftStore.getState().getComposerDraft(liveTarget)
            : null;
        const normalizedTranscribedText = normalizeAttachedCjkSlashCommandPrompt(
          transcribedText,
          input.knownSlashCommandNames,
        );
        submitComposerDraft({
          prompt: normalizedTranscribedText,
          submissionTarget: capturedSubmissionTarget,
          event: undefined,
          onSend: (sendEvent) => {
            capturedDetachedSend(sendEvent, resolvedDispatchMode, submissionIntent, undefined, {
              prompt: normalizedTranscribedText,
              sendContext: {
                ...capturedSendContext,
                ...(latestDraft
                  ? {
                      images: latestDraft.images,
                      files: latestDraft.files,
                      terminalContexts: latestDraft.terminalContexts,
                      previewAnnotations: latestDraft.previewAnnotations,
                      reviewComments: latestDraft.reviewComments,
                      threadContexts: latestDraft.threadContexts,
                      environmentContexts: latestDraft.environmentContexts,
                    }
                  : {}),
                prompt: normalizedTranscribedText,
              },
            });
            return true;
          },
        });
      });
      return false;
    }
    if (
      submissionBlocked ||
      !readEnvironmentScope(input.environmentId, AuthOrchestrationOperateScope)
    ) {
      event?.preventDefault();
      return false;
    }
    if (input.composerSendHeld) {
      event?.preventDefault();
      return false;
    }
    if (
      input.activeThreadId &&
      input.questionAttachmentTarget &&
      submitAfterPreparingImages(() => submitComposerRef.current(dispatchMode, submissionIntent))
    ) {
      event?.preventDefault();
      return false;
    }
    if (pendingDraftWork.has(input.attachmentTargetKey)) {
      event?.preventDefault();
      toastManager.add({
        type: "info",
        title: gt("Still bringing attached context into this message."),
        description: gt("Send again once its chip resolves."),
      });
      return false;
    }
    if (
      input.showResumeAction &&
      !input.activePendingProgress &&
      promptRef.current.trim().length === 0 &&
      countPreparingComposerImages(input.attachmentTargetKey) === 0 &&
      !composerDraftHasUserContent(getComposerDraft(input.composerDraftTarget))
    ) {
      event?.preventDefault();
      if (input.isSendBusy || input.environmentUnavailable !== null) return false;
      input.onResume();
      return true;
    }
    const normalizedPrompt = normalizeAttachedCjkSlashCommandPrompt(
      promptRef.current,
      input.knownSlashCommandNames,
    );
    if (normalizedPrompt !== promptRef.current) {
      promptRef.current = normalizedPrompt;
      input.setPrompt(normalizedPrompt);
    }
    const submission = submitComposerDraft({
      prompt: normalizedPrompt,
      submissionTarget,
      event,
      onSend: (sendEvent) => {
        providerInputRejectedRef.current = false;
        input.onSend(
          sendEvent,
          dispatchMode ??
            resolveComposerDispatchMode({
              running: input.phase === "running" || input.phase === "connecting",
              alternateModifier: false,
              activeTurnDefault: input.followUpBehavior,
              canSteer: input.canSteer,
            }),
          submissionIntent,
        );
        return !providerInputRejectedRef.current;
      },
    });
    input.setComposerSubmissionError(submission.validationMessage);
    if (!submission.didDispatch) return false;
    input.onTypingGuardSend();
    if (shouldBlurMobileComposerOnSubmit()) {
      blurMobileComposerAfterSend();
    }
    return true;
  };
  const submitComposerStable = useStableCallback(submitComposer);

  useDictationSubmissionShortcut({
    enabled: voiceInputActive && !speechInput.preparing,
    formRef: composerFormRef,
    onKeyDown: (event) => {
      const intent = composerSubmissionIntentForKey({
        event,
        keybindings: input.keybindings,
        context: input.getShortcutContext(event.target),
        isSoftwareKeyboardOpen: input.isSoftwareKeyboardOpen,
        isDraftThread: input.routeKind === "draft",
        isRunning: input.phase === "running" || input.phase === "connecting",
        sendShortcut: input.settings.sendShortcut,
        prompt: promptRef.current,
      });
      if (!intent) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      submitComposer(
        undefined,
        resolveComposerDispatchMode({
          running: input.phase === "running" || input.phase === "connecting",
          alternateModifier: intent === "alternate",
          canSteer: input.canSteer,
          activeTurnDefault: input.followUpBehavior,
        }),
        intent,
      );
    },
  });

  const handleSubmitMessage = (event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    const running = input.phase === "running" || input.phase === "connecting";
    const alternateModifier = event.metaKey || event.ctrlKey;
    submitComposer(
      event,
      resolveComposerDispatchMode({
        running,
        alternateModifier,
        activeTurnDefault: input.followUpBehavior,
        canSteer: input.canSteer,
      }),
      running && alternateModifier ? "alternate" : undefined,
    );
  };
  const handleSubmitMessageStable = useStableCallback(handleSubmitMessage);

  const submitCitationAndSend = () =>
    submitComposer(
      undefined,
      resolveComposerDispatchMode({
        running: input.phase === "running" || input.phase === "connecting",
        alternateModifier: false,
        activeTurnDefault: input.followUpBehavior,
        canSteer: input.canSteer,
      }),
    );
  const submitCitationAndSendStable = useStableCallback(submitCitationAndSend);

  const saveCitationDraftToPrompt = (replacedValue: string, savedValue: string) => {
    if (replacedValue !== input.prompt) return;
    if (promptRef.current === replacedValue) promptRef.current = savedValue;
    input.setPrompt(savedValue);
  };
  const saveCitationDraftToPromptStable = useStableCallback(saveCitationDraftToPrompt);

  const compactThreadContext = () => {
    if (
      !readEnvironmentScope(input.environmentId, AuthOrchestrationOperateScope) ||
      input.compactDisabled ||
      input.noProviderAvailable ||
      input.activePendingApproval !== null ||
      input.pendingUserInputs.length > 0 ||
      input.phase === "running" ||
      input.isSendBusy ||
      !input.activeThreadId
    ) {
      return;
    }
    input.onCompactContext();
  };
  const compactThreadContextStable = useStableCallback(compactThreadContext);

  const expandMobileComposer = () => {
    if (composerBlurFrameRef.current !== null) {
      window.cancelAnimationFrame(composerBlurFrameRef.current);
      composerBlurFrameRef.current = null;
    }
    if (mobileComposerExpandFrameRef.current !== null) {
      window.cancelAnimationFrame(mobileComposerExpandFrameRef.current);
    }
    if (mobileComposerExpandReleaseFrameRef.current !== null) {
      window.cancelAnimationFrame(mobileComposerExpandReleaseFrameRef.current);
    }
    mobileComposerExpandInFlightRef.current = true;
    input.setIsComposerFocused(true);
    mobileComposerExpandFrameRef.current = window.requestAnimationFrame(() => {
      mobileComposerExpandFrameRef.current = null;
      composerEditorRef.current?.focusAtEnd();
      mobileComposerExpandReleaseFrameRef.current = window.requestAnimationFrame(() => {
        mobileComposerExpandReleaseFrameRef.current = null;
        mobileComposerExpandInFlightRef.current = false;
      });
    });
  };
  const expandMobileComposerStable = useStableCallback(expandMobileComposer);

  const handleInterruptPrimaryActionStable = useStableCallback(() => {
    void input.onInterrupt();
  });

  const scheduleComposerCollapseCheck = () => {
    if (!input.isMobileViewport || mobileComposerExpandInFlightRef.current) {
      return;
    }
    if (composerBlurFrameRef.current !== null) {
      window.cancelAnimationFrame(composerBlurFrameRef.current);
    }
    composerBlurFrameRef.current = window.requestAnimationFrame(() => {
      composerBlurFrameRef.current = null;
      if (mobileComposerExpandInFlightRef.current) {
        return;
      }
      const composerSurface = composerSurfaceRef.current;
      const composerForm = composerFormRef.current;
      const activeElement = document.activeElement;
      if (isInsideRestingComposerControlScope(activeElement)) {
        return;
      }
      if (
        activeElement instanceof Node &&
        ((composerSurface && composerSurface.contains(activeElement)) ||
          (composerForm && composerForm.contains(activeElement)))
      ) {
        return;
      }
      input.setIsComposerFocused(false);
    });
  };
  const scheduleComposerCollapseCheckStable = useStableCallback(scheduleComposerCollapseCheck);

  const openModelPickerStable = useStableCallback(() => {
    if (input.composerControlsHidden) {
      if (composerBlurFrameRef.current !== null) {
        window.cancelAnimationFrame(composerBlurFrameRef.current);
        composerBlurFrameRef.current = null;
      }
      input.setIsComposerFocused(true);
    }
    input.setIsComposerModelPickerOpen(true);
  });

  return {
    dictationDisabled,
    speechInput,
    voiceInputActive,
    dictationTakesFooter,
    primaryActionSendDisabledReason,
    primaryActionEnvironmentUnavailable,
    dictationShortcutLabel,
    submitComposer,
    submitComposerStable,
    handleSubmitMessageStable,
    submitCitationAndSendStable,
    saveCitationDraftToPromptStable,
    compactThreadContextStable,
    expandMobileComposer,
    expandMobileComposerStable,
    handleInterruptPrimaryActionStable,
    scheduleComposerCollapseCheck,
    scheduleComposerCollapseCheckStable,
    openModelPickerStable,
  };
}
