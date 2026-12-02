import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type OrchestrationV2ProviderFailureClass,
  type ProviderInstanceId,
  type ServerProvider,
  type ThreadId,
} from "@t3tools/contracts";
import type { ThreadFailureActionKind } from "@t3tools/shared/failureDiagnostics";
import {
  CHATGPT_USAGE_LIMIT_CODE,
  CHATGPT_WORKSPACE_USAGE_LIMIT_CODE,
} from "@t3tools/shared/usageLimits";
import { useNavigate } from "@tanstack/react-router";
import { useLocale } from "gt-react";
import { useState, type Dispatch, type SetStateAction } from "react";
import { FailureDiagnosticCard } from "../../custom/FailureDiagnosticCard";
import { insertTextIntoActiveComposer } from "../../custom/activeComposerRegistry";
import { useVialTranslateText } from "../../custom/i18n/vialTranslateText";
import { newMessageId } from "../../lib/utils";
import { useQuietThreadShell } from "../../state/entities";
import { useEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { toastManager } from "../ui/toast";
import {
  dismissProviderStatusBannerForSession,
  ProviderStatusBanner,
} from "./ProviderStatusBanner";
import { dismissThreadErrorBannerForSession, ThreadErrorBanner } from "./ThreadErrorBanner";

/**
 * The banners pinned above the timeline. The dismiss handlers are built here from plain
 * values, so a ChatView render that changes neither banner leaves both cached.
 */
export function ChatBannerLane(props: {
  environmentId: EnvironmentId;
  providerStatus: ServerProvider | null;
  providerStatusDismissalKey: string | null;
  onOpenProviderSetup: (instanceId: ProviderInstanceId) => void;
  threadId: ThreadId;
  threadError: string | null;
  threadErrorClass: OrchestrationV2ProviderFailureClass | null;
  threadErrorCode: string | null;
  threadErrorBannerKey: string | null;
  setThreadError: (threadId: ThreadId | null, error: string | null) => void;
  setThreadErrorBannerDismissTick: Dispatch<SetStateAction<number>>;
  fallbackModelLabel?: string | null | undefined;
  diagnosticBusyAction?: ThreadFailureActionKind | null | undefined;
  onSwitchFallbackModel?: (() => void) | undefined;
  onRetryFailure?: (() => void) | undefined;
  onRestoreCheckpoint?: (() => void) | undefined;
  onOpenLogs?: (() => void) | undefined;
  onAdjustPermissions?: (() => void) | undefined;
}) {
  const {
    providerStatus,
    providerStatusDismissalKey,
    onOpenProviderSetup,
    threadId,
    threadError,
    threadErrorClass,
    threadErrorCode,
    threadErrorBannerKey,
    setThreadError,
    setThreadErrorBannerDismissTick,
    fallbackModelLabel,
    diagnosticBusyAction,
    onSwitchFallbackModel,
    onRetryFailure,
    onRestoreCheckpoint,
    onOpenLogs,
    onAdjustPermissions,
  } = props;
  const locale = useLocale();
  const { t: vialText } = useVialTranslateText();
  const navigate = useNavigate();
  const canOperate = useEnvironmentScope(props.environmentId, AuthOrchestrationOperateScope);
  const threadShell = useQuietThreadShell(scopeThreadRef(props.environmentId, threadId));
  const startTurn = useAtomCommand(threadEnvironment.startTurn, { reportFailure: false });
  const [compactingContext, setCompactingContext] = useState(false);
  const isChatGptUsageLimit =
    threadErrorCode === CHATGPT_WORKSPACE_USAGE_LIMIT_CODE ||
    threadErrorCode === CHATGPT_USAGE_LIMIT_CODE;
  const dismissThreadError = () => {
    setThreadError(threadId, null);
    dismissThreadErrorBannerForSession(threadErrorBannerKey);
    setThreadErrorBannerDismissTick((tick) => tick + 1);
  };
  const handleCompactContext = () => {
    if (compactingContext) return;
    if (!canOperate || !threadShell) {
      const inserted = insertTextIntoActiveComposer("/compact", {
        allowRememberedFallback: true,
      });
      if (inserted.inserted) {
        dismissThreadError();
      }
      return;
    }
    setCompactingContext(true);
    void startTurn({
      environmentId: props.environmentId,
      input: {
        threadId,
        message: {
          messageId: newMessageId(),
          role: "user",
          text: "/compact",
          attachments: [],
        },
        modelSelection: threadShell.modelSelection,
        runtimeMode: threadShell.runtimeMode,
        interactionMode: threadShell.interactionMode,
        dispatchMode: "queue",
        createdAt: new Date().toISOString(),
      },
    }).then((result) => {
      setCompactingContext(false);
      if (result._tag === "Failure") {
        const error = squashAtomCommandFailure(result);
        toastManager.add({
          type: "error",
          title: vialText("Compact failed"),
          description: error instanceof Error ? error.message : String(error),
        });
        return;
      }
      toastManager.add({ type: "success", title: vialText("Compact dispatched") });
      dismissThreadError();
    });
  };
  const handleReauthenticate = () => {
    if (providerStatus) {
      onOpenProviderSetup(providerStatus.instanceId);
      return;
    }
    const instanceId = threadShell?.modelSelection?.instanceId;
    if (instanceId) {
      onOpenProviderSetup(instanceId);
      return;
    }
    void navigate({ to: "/settings/providers" });
  };
  return (
    <div className="chat-banner-lane pointer-events-none absolute top-0 z-30 flex flex-col">
      <ProviderStatusBanner
        environmentId={props.environmentId}
        status={providerStatus}
        onDismiss={() => dismissProviderStatusBannerForSession(providerStatusDismissalKey)}
        onOpenProviderSetup={onOpenProviderSetup}
      />
      {threadError && !isChatGptUsageLimit ? (
        <div className="pointer-events-auto mx-auto w-full max-w-[min(48rem,calc(100%-2rem),var(--chat-banner-max-width,100%))] pt-3">
          <FailureDiagnosticCard
            errorMessage={threadError}
            errorClass={threadErrorClass}
            errorCode={threadErrorCode}
            locale={locale}
            fallbackModelLabel={fallbackModelLabel}
            busyAction={diagnosticBusyAction}
            compactingContext={compactingContext}
            onSwitchFallbackModel={onSwitchFallbackModel}
            onRetry={onRetryFailure}
            onRestoreCheckpoint={onRestoreCheckpoint}
            onOpenLogs={onOpenLogs}
            onAdjustPermissions={onAdjustPermissions}
            onCompactContext={handleCompactContext}
            onReauthenticate={handleReauthenticate}
            onDismiss={dismissThreadError}
          />
        </div>
      ) : (
        <ThreadErrorBanner
          error={threadError}
          errorClass={threadErrorClass}
          errorCode={threadErrorCode}
          onDismiss={dismissThreadError}
        />
      )}
    </div>
  );
}
