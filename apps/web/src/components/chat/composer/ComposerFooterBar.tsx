import type { EnvironmentId, ResolvedKeybindingsConfig, RunId, ThreadId } from "@t3tools/contracts";
import type { UnifiedSettings } from "@t3tools/contracts/settings";
import type { MouseEvent, ReactNode, RefObject } from "react";
import { cn } from "~/lib/utils";
import { composerRequiresModifier } from "../../../composer-logic";
import { shortcutLabelForCommand } from "../../../keybindings";
import type { useEnvironmentSpeechInput } from "../../../speech/useEnvironmentSpeechInput";
import {
  RuntimeModeLimitsTargetContext,
  type runtimeModeLimitsTarget,
} from "../../../state/runtimeModeLimits";
import type { SessionPhase } from "../../../types";
import { ComposerAttachButton } from "../ComposerAttachButton";
import { ComposerControlsBar } from "../ComposerControlsBar";
import { ComposerFooterPrimaryActions } from "../ComposerFooterControls";
import { ComposerSpeechButton, ComposerSpeechRecordingPill } from "../ComposerSpeechButton";
import { VoiceInputSetup } from "../VoiceInputSetup";

type SpeechInput = ReturnType<typeof useEnvironmentSpeechInput>;
type ControlsBarProps = Parameters<typeof ComposerControlsBar>[0];
type PendingPrimaryAction = Parameters<typeof ComposerFooterPrimaryActions>[0]["pendingAction"];

export interface ComposerFooterBarProps {
  readonly composerAttachInputRef: RefObject<HTMLInputElement | null>;
  readonly attachExpandedComposerControls: (node: HTMLDivElement | null) => void;
  readonly setInlineRestingControlsHost: (node: HTMLDivElement | null) => void;
  readonly attachRestingComposerControls: (node: HTMLDivElement | null) => void;
  readonly runtimeModeLimitsFor: ReturnType<typeof runtimeModeLimitsTarget>;
  readonly controlsBarProps: ControlsBarProps;
  readonly environmentId: EnvironmentId;
  readonly activeThreadId: ThreadId | null;
  readonly activeRunId: RunId | null;
  readonly routeKind: "server" | "draft";
  readonly prompt: string;
  readonly settings: UnifiedSettings;
  readonly keybindings: ResolvedKeybindingsConfig;
  readonly phase: SessionPhase;
  readonly draftRunsLocally: boolean;
  readonly followUpBehavior: Parameters<typeof ComposerFooterPrimaryActions>[0]["followUpBehavior"];
  readonly canOperateThread: boolean;
  readonly canInterrupt: boolean;
  readonly canSteer: boolean;
  readonly isSendBusy: boolean;
  readonly isRevertingCheckpoint: boolean;
  readonly composerSendHeld: boolean;
  readonly isPreparingWorktree: boolean;
  readonly isEditingQueuedMessage: boolean;
  readonly isMobileViewport: boolean;
  readonly isComposerCollapsedMobile: boolean;
  readonly isComposerPrimaryActionsCompact: boolean;
  readonly showComposerAttachAction: boolean;
  readonly showMobilePendingAnswerActions: boolean;
  readonly showInlineRestingControls: boolean;
  readonly restingControlsVisible: boolean;
  readonly hasPendingUserInputs: boolean;
  readonly pendingPrimaryAction: PendingPrimaryAction;
  readonly primaryActionSendDisabledReason: string | null;
  readonly primaryActionEnvironmentUnavailable: boolean;
  readonly hasMessageToSend: boolean;
  readonly showResumeAction: boolean;
  readonly resumeCompactionTokens: number | null;
  readonly keepFullHistory: boolean;
  readonly onToggleKeepFullHistory: () => void;
  readonly dictationTakesFooter: boolean;
  readonly dictationDisabled: boolean;
  readonly dictationShortcutLabel: string | null;
  readonly voiceInputActive: boolean;
  readonly speechInput: SpeechInput;
  readonly assistantLiveToggle?: ReactNode;
  readonly footerLeading?: ReactNode;
  readonly onSubmitMessage: (event: MouseEvent<HTMLButtonElement>) => void;
  readonly onResume: () => void;
  readonly onPreviousPendingQuestion: () => void;
  readonly onInterrupt: () => void;
}

export function ComposerFooterBar({
  composerAttachInputRef,
  attachExpandedComposerControls,
  setInlineRestingControlsHost,
  attachRestingComposerControls,
  ...props
}: ComposerFooterBarProps) {
  const composerControls = (
    <RuntimeModeLimitsTargetContext value={props.runtimeModeLimitsFor}>
      <ComposerControlsBar {...props.controlsBarProps} />
    </RuntimeModeLimitsTargetContext>
  );
  const composerAttachButton = props.showComposerAttachAction ? (
    <ComposerAttachButton
      onOpenPicker={() => composerAttachInputRef.current?.click()}
      disabled={!props.activeThreadId || props.isRevertingCheckpoint}
    />
  ) : null;

  return (
    <>
      {props.isComposerCollapsedMobile && props.speechInput.state.phase === "idle" ? null : (
        <div
          data-chat-composer-footer="true"
          className={cn(
            "flex min-w-0 flex-wrap items-center gap-1 px-2 pb-2",
            props.hasPendingUserInputs && "pt-2",
            props.showMobilePendingAnswerActions &&
              props.speechInput.state.phase === "idle" &&
              "hidden sm:flex",
          )}
        >
          <div
            className={cn(
              "flex min-w-0 grow items-center gap-1",
              props.controlsBarProps.desktopConversation && !props.controlsBarProps.compactFooter
                ? "basis-96"
                : "basis-64",
              props.dictationTakesFooter && "hidden",
            )}
          >
            {composerAttachButton ? (
              <div data-composer-attach-slot="true" className="flex shrink-0 items-center">
                {composerAttachButton}
              </div>
            ) : null}
            {props.assistantLiveToggle ? (
              <div className="flex shrink-0 items-center">{props.assistantLiveToggle}</div>
            ) : null}
            <div
              ref={attachExpandedComposerControls}
              data-chat-composer-controls="footer"
              data-chat-composer-footer-controls="true"
              className="relative flex min-w-0 flex-1 items-center gap-1"
            >
              {composerControls}
            </div>
          </div>
          <div
            data-chat-composer-actions="right"
            data-chat-composer-transition-actions="true"
            data-chat-composer-primary-actions-compact={
              props.isComposerPrimaryActionsCompact ? "true" : "false"
            }
            className={cn(
              "ms-auto flex min-w-0 max-w-full items-center justify-end gap-1 sm:gap-1.5",
              props.dictationTakesFooter ? "flex-1" : "flex-wrap",
            )}
          >
            {!props.dictationTakesFooter ? (
              <div
                data-composer-leading
                className="flex min-w-0 flex-wrap items-center justify-end gap-1"
              >
                {props.footerLeading}
              </div>
            ) : null}
            <ComposerFooterPrimaryActions
              key={`${props.environmentId}:${props.activeThreadId ?? "new"}`}
              compact={props.isComposerPrimaryActionsCompact}
              canOperateThread={props.canOperateThread}
              pendingAction={props.pendingPrimaryAction}
              isRunning={
                (props.phase === "running" || props.phase === "connecting") &&
                !props.draftRunsLocally
              }
              canInterrupt={props.canInterrupt}
              runId={props.activeRunId}
              followUpBehavior={props.followUpBehavior}
              canSteer={props.canSteer}
              alternateShortcutLabel={shortcutLabelForCommand(
                props.keybindings,
                "composer.sendAlternate",
                {
                  context: {
                    composerFocus: true,
                    draftThreadRoute: props.routeKind === "draft",
                    turnRunning: true,
                    composerRequiresModifier: composerRequiresModifier(
                      props.settings.sendShortcut,
                      props.prompt,
                    ),
                  },
                },
              )}
              voiceInputActive={props.voiceInputActive}
              isSendBusy={props.isSendBusy}
              isSendHeld={props.composerSendHeld}
              sendDisabledReason={props.primaryActionSendDisabledReason}
              isEnvironmentUnavailable={props.primaryActionEnvironmentUnavailable}
              isPreparingWorktree={props.isPreparingWorktree}
              hasSendableContent={props.hasMessageToSend || props.voiceInputActive}
              canResume={props.showResumeAction}
              preserveComposerFocusOnPointerDown={props.isMobileViewport}
              isEditingQueuedMessage={props.isEditingQueuedMessage}
              onSubmitMessage={props.onSubmitMessage}
              onResume={props.onResume}
              onPreviousPendingQuestion={props.onPreviousPendingQuestion}
              onInterrupt={props.onInterrupt}
              compactBeforeSendTokens={props.resumeCompactionTokens}
              hideCompactToggle={props.dictationTakesFooter}
              keepFullHistory={props.keepFullHistory}
              onToggleKeepFullHistory={props.onToggleKeepFullHistory}
            >
              {props.speechInput.available ? (
                <>
                  <ComposerSpeechRecordingPill
                    state={props.speechInput.state}
                    progress={null}
                    finishShortcutLabel={props.dictationShortcutLabel}
                    cancelShortcutLabel="Esc"
                    level={props.speechInput.level}
                    recordingStartedAt={props.speechInput.recordingStartedAt}
                    disabled={props.dictationDisabled}
                    onStart={() => void props.speechInput.start()}
                    onStop={() => void props.speechInput.stop()}
                    onCancel={() => props.speechInput.cancel()}
                    onSkipPostProcessing={() => props.speechInput.skipPostProcessing()}
                  />
                  <ComposerSpeechButton
                    state={props.speechInput.state}
                    shortcutLabel={props.dictationShortcutLabel}
                    disabled={props.dictationDisabled}
                    onStart={() => void props.speechInput.start()}
                  />
                </>
              ) : null}
              <VoiceInputSetup
                environmentId={props.speechInput.transcriptionEnvironmentId}
                open={props.speechInput.setup.open}
                step={props.speechInput.setup.step}
                status={props.speechInput.status}
                model={props.speechInput.setup.model}
                language={props.speechInput.setup.language}
                downloading={props.speechInput.setup.downloading}
                error={props.speechInput.setup.error}
                onOpenChange={props.speechInput.setup.setOpen}
                onRetryCatalog={props.speechInput.setup.retryCatalog}
                onDownload={() => void props.speechInput.setup.download()}
                onCancelDownload={() => void props.speechInput.setup.cancelDownload()}
                onStartRecording={() => void props.speechInput.setup.startRecording()}
              />
            </ComposerFooterPrimaryActions>
          </div>
        </div>
      )}
      {props.showInlineRestingControls ? (
        <div className="h-8">
          <div ref={setInlineRestingControlsHost} className="absolute bottom-2 inset-x-4 min-w-0">
            <div
              ref={attachRestingComposerControls}
              data-chat-composer-resting-controls="true"
              aria-hidden={props.restingControlsVisible ? undefined : true}
              inert={props.restingControlsVisible ? undefined : true}
              className={cn(
                "relative flex w-max min-w-0 max-w-full items-center gap-1 text-muted-foreground/70 [&_button]:text-xs!",
                !props.restingControlsVisible && "invisible",
              )}
            >
              {composerControls}
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
