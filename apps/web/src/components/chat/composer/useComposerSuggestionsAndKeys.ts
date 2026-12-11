import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type {
  EnvironmentId,
  OrchestrationV2Run,
  PreviewAnnotationPayload,
  ResolvedKeybindingsConfig,
  ScopedThreadRef,
} from "@t3tools/contracts";
import type { UnifiedSettings } from "@t3tools/contracts/settings";
import { type Dispatch, type RefObject, type SetStateAction, useState } from "react";
import type { ComposerTrigger } from "../../../composer-logic";
import {
  type ComposerFileAttachment,
  type ComposerImageAttachment,
  type ComposerThreadTarget,
  useComposerDraftStore,
} from "../../../composerDraftStore";
import {
  deriveGhostTextSuggestion,
  useErgonomicsPreferences,
} from "../../../custom/ergonomicsPreferences";
import { useErgonomicsText } from "../../../custom/i18n/ergonomicsText";
import { useStableCallback } from "../../../hooks/useStableCallback";
import type { ShortcutMatchContext } from "../../../keybindings";
import type { TerminalContextDraft } from "../../../lib/terminalContext";
import type { ReviewCommentContext } from "../../../reviewCommentContext";
import type { PendingUserInput, TimelineEntry } from "../../../session-logic";
import type { SessionPhase, Thread } from "../../../types";
import type { ComposerPromptEditorHandle } from "../../ComposerPromptEditorTiptap";
import { composerCommandKeyHandler } from "../composerCommandKey";
import type { ComposerCommandItem } from "../ComposerCommandMenu";
import type { ComposerPromptHistoryPosition } from "../composerPromptHistory";
import { useFreshSessionArmed } from "../freshSessionArms";
import type { usePendingUserInputDraft } from "../usePendingThreadRequests";
import { promptSuggestionToAccept, usePromptSuggestion } from "../usePromptSuggestion";
import { findLatestAssistantMessage } from "./composerHelpers";
import type {
  ApplyPromptReplacementFn,
  ReadComposerSnapshotFn,
} from "./useComposerSelectionAndMenu";
import type { useComposerSubmissionAndDictation } from "./useComposerSubmissionAndDictation";

type ActivePendingProgress = ReturnType<typeof usePendingUserInputDraft>["activePendingProgress"];
type SubmitComposerFn = ReturnType<typeof useComposerSubmissionAndDictation>["submitComposer"];

export function useComposerSuggestionsAndKeys({
  promptHistoryPositionRef,
  promptRef,
  composerImagesRef,
  composerFilesRef,
  composerTerminalContextsRef,
  composerEditorRef,
  composerMenuItemsRef,
  activeComposerMenuItemRef,
  ...input
}: {
  readonly environmentId: EnvironmentId;
  readonly routeKind: "server" | "draft";
  readonly routeThreadRef: ScopedThreadRef;
  readonly activeThread: Thread | undefined;
  readonly activeThreadRuns: ReadonlyArray<OrchestrationV2Run>;
  readonly promptHistoryEntries: ReadonlyArray<TimelineEntry>;
  readonly composerDraftTarget: ComposerThreadTarget;
  readonly composerDraftTargetKey: string;
  readonly prompt: string;
  readonly phase: SessionPhase;
  readonly isSendBusy: boolean;
  readonly composerSendHeld: boolean;
  readonly canSteer: boolean;
  readonly followUpBehavior: "queue" | "steer";
  readonly speechFreezesEditor: boolean;
  readonly composerContextRecordCount: number;
  readonly isComposerApprovalState: boolean;
  readonly activePendingProgress: ActivePendingProgress;
  readonly projectSelectionRequired: boolean;
  readonly showProviderUnavailable: boolean;
  readonly isComposerCollapsedMobile: boolean;
  readonly isSoftwareKeyboardOpen: boolean;
  readonly isLiteralPendingAnswer: boolean;
  readonly pendingUserInputs: PendingUserInput[];
  readonly composerPreviewAnnotations: PreviewAnnotationPayload[];
  readonly composerReviewComments: ReviewCommentContext[];
  readonly keybindings: ResolvedKeybindingsConfig;
  readonly settings: UnifiedSettings;
  readonly getShortcutContext: (eventTarget: EventTarget | null) => ShortcutMatchContext;
  readonly cancelHeldSend: () => void;
  readonly setComposerCursor: Dispatch<SetStateAction<number>>;
  readonly setComposerTrigger: (trigger: ComposerTrigger | null) => void;
  readonly setComposerHighlightedItemId: Dispatch<SetStateAction<string | null>>;
  readonly dismissComposerTrigger: (candidate: ComposerTrigger | null) => void;
  readonly nudgeComposerMenuHighlight: (key: "ArrowDown" | "ArrowUp") => void;
  readonly onSelectComposerItem: (item: ComposerCommandItem) => void;
  readonly resolveActiveComposerTrigger: () => {
    snapshot: { value: string; cursor: number; expandedCursor: number };
    trigger: ComposerTrigger | null;
  };
  readonly readComposerSnapshot: ReadComposerSnapshotFn;
  readonly applyPromptReplacement: ApplyPromptReplacementFn;
  readonly submitComposer: SubmitComposerFn;
  readonly promptHistoryPositionRef: RefObject<{
    targetKey: string;
    position: ComposerPromptHistoryPosition;
  } | null>;
  readonly promptRef: RefObject<string>;
  readonly composerImagesRef: RefObject<ComposerImageAttachment[]>;
  readonly composerFilesRef: RefObject<ComposerFileAttachment[]>;
  readonly composerTerminalContextsRef: RefObject<TerminalContextDraft[]>;
  readonly composerEditorRef: RefObject<ComposerPromptEditorHandle | null>;
  readonly composerMenuItemsRef: RefObject<ComposerCommandItem[]>;
  readonly activeComposerMenuItemRef: RefObject<ComposerCommandItem | null>;
}) {
  const setComposerDraftPrompt = useComposerDraftStore((store) => store.setPrompt);
  const setComposerDraftThreadContexts = useComposerDraftStore((store) => store.setThreadContexts);
  const setComposerDraftEnvironmentContexts = useComposerDraftStore(
    (store) => store.setEnvironmentContexts,
  );

  const { suggestion: promptSuggestion, dismiss: dismissPromptSuggestion } = usePromptSuggestion(
    input.environmentId,
    input.activeThread,
    input.activeThreadRuns,
  );
  const ergonomicsPreferences = useErgonomicsPreferences();
  const { locale: ergonomicsLocale } = useErgonomicsText();
  const [isComposerComposing, setIsComposerComposing] = useState(false);
  const [dismissedGhostSuggestionKey, setDismissedGhostSuggestionKey] = useState<string | null>(
    null,
  );
  const freshSessionArmed = useFreshSessionArmed(scopedThreadKey(input.routeThreadRef));
  const canOfferComposerSuggestion =
    input.phase !== "running" &&
    !input.isSendBusy &&
    !freshSessionArmed &&
    !input.speechFreezesEditor &&
    input.composerContextRecordCount === 0 &&
    !input.isComposerApprovalState &&
    !input.activePendingProgress &&
    !input.projectSelectionRequired &&
    !input.showProviderUnavailable;
  const offeredPromptSuggestion = canOfferComposerSuggestion ? promptSuggestion : null;
  const latestAssistantMessage = ergonomicsPreferences.ghostTextEnabled
    ? findLatestAssistantMessage(input.promptHistoryEntries)
    : null;
  const hasPendingThreadError =
    input.activeThread?.latestRun?.status === "failed" ||
    input.activeThread?.runtime?.status === "failed" ||
    input.activeThread?.runtime?.lastError != null;
  const ghostSuggestionKey = `${input.composerDraftTargetKey}:${latestAssistantMessage?.id ?? "none"}:${hasPendingThreadError ? "err" : "ok"}`;
  const localGhostSuggestion =
    ergonomicsPreferences.ghostTextEnabled &&
    offeredPromptSuggestion === null &&
    canOfferComposerSuggestion &&
    input.prompt.length === 0 &&
    !isComposerComposing &&
    !input.isComposerCollapsedMobile &&
    dismissedGhostSuggestionKey !== ghostSuggestionKey
      ? deriveGhostTextSuggestion({
          lastAssistantText: latestAssistantMessage?.text,
          hasPendingError: hasPendingThreadError,
          locale: ergonomicsLocale,
        })
      : null;
  const effectivePromptSuggestion = offeredPromptSuggestion ?? localGhostSuggestion;
  const dismissEffectivePromptSuggestion = () => {
    if (offeredPromptSuggestion !== null) {
      dismissPromptSuggestion();
    } else {
      setDismissedGhostSuggestionKey(ghostSuggestionKey);
    }
  };
  const acceptLocalGhostSuggestionStable = useStableCallback(() => {
    const accepted = promptSuggestionToAccept(localGhostSuggestion, promptRef.current);
    if (accepted !== null) {
      input.applyPromptReplacement(0, 0, accepted);
      composerEditorRef.current?.focusAtEnd();
    }
  });
  const dismissLocalGhostSuggestionStable = useStableCallback(() => {
    setDismissedGhostSuggestionKey(ghostSuggestionKey);
  });

  const onComposerCommandKey = (key: string, event: KeyboardEvent, isTaskItem?: boolean) => {
    if (key === "Escape" && input.composerSendHeld && !event.isComposing) {
      input.cancelHeldSend();
      return true;
    }
    return composerCommandKeyHandler({
      keybindings: input.keybindings,
      getShortcutContext: input.getShortcutContext,
      sendShortcut: input.settings.sendShortcut,
      routeKind: input.routeKind,
      phase: input.phase,
      canSteer: input.canSteer,
      followUpBehavior: input.followUpBehavior,
      isSoftwareKeyboardOpen: input.isSoftwareKeyboardOpen,
      isLiteralPendingAnswer: input.isLiteralPendingAnswer,
      pendingUserInputs: input.pendingUserInputs,
      promptHistoryEntries: input.promptHistoryEntries,
      promptHistoryPositionRef,
      composerDraftTarget: input.composerDraftTarget,
      promptRef,
      composerImagesRef,
      composerFilesRef,
      composerTerminalContextsRef,
      composerPreviewAnnotations: input.composerPreviewAnnotations,
      composerReviewComments: input.composerReviewComments,
      composerEditorRef,
      composerMenuItemsRef,
      activeComposerMenuItemRef,
      setComposerDraftPrompt,
      setComposerDraftThreadContexts,
      setComposerDraftEnvironmentContexts,
      setComposerCursor: input.setComposerCursor,
      setComposerTrigger: input.setComposerTrigger,
      setComposerHighlightedItemId: input.setComposerHighlightedItemId,
      dismissComposerTrigger: input.dismissComposerTrigger,
      nudgeComposerMenuHighlight: input.nudgeComposerMenuHighlight,
      onSelectComposerItem: input.onSelectComposerItem,
      resolveActiveComposerTrigger: input.resolveActiveComposerTrigger,
      readComposerSnapshot: input.readComposerSnapshot,
      applyPromptReplacement: input.applyPromptReplacement,
      submitComposer: input.submitComposer,
      promptSuggestion: effectivePromptSuggestion,
      dismissPromptSuggestion: dismissEffectivePromptSuggestion,
    })(key, event, isTaskItem);
  };
  const onComposerCommandKeyStable = useStableCallback(onComposerCommandKey);
  const isPathQueryActiveStable = useStableCallback(
    () => input.resolveActiveComposerTrigger().trigger?.kind === "path",
  );

  return {
    setIsComposerComposing,
    offeredPromptSuggestion,
    localGhostSuggestion,
    acceptLocalGhostSuggestionStable,
    dismissLocalGhostSuggestionStable,
    onComposerCommandKeyStable,
    isPathQueryActiveStable,
  };
}
