import type {
  EnvironmentId,
  OrchestrationV2ProviderFailureClass,
  ProviderInstanceId,
  ServerProvider,
  ThreadId,
} from "@t3tools/contracts";
import type { ThreadFailureActionKind } from "@t3tools/shared/failureDiagnostics";
import {
  CHATGPT_USAGE_LIMIT_CODE,
  CHATGPT_WORKSPACE_USAGE_LIMIT_CODE,
} from "@t3tools/shared/usageLimits";
import type { Dispatch, SetStateAction } from "react";
import { FailureDiagnosticCard } from "../../custom/FailureDiagnosticCard";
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
  const isChatGptUsageLimit =
    threadErrorCode === CHATGPT_WORKSPACE_USAGE_LIMIT_CODE ||
    threadErrorCode === CHATGPT_USAGE_LIMIT_CODE;
  const dismissThreadError = () => {
    setThreadError(threadId, null);
    dismissThreadErrorBannerForSession(threadErrorBannerKey);
    setThreadErrorBannerDismissTick((tick) => tick + 1);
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
            fallbackModelLabel={fallbackModelLabel}
            busyAction={diagnosticBusyAction}
            onSwitchFallbackModel={onSwitchFallbackModel}
            onRetry={onRetryFailure}
            onRestoreCheckpoint={onRestoreCheckpoint}
            onOpenLogs={onOpenLogs}
            onAdjustPermissions={onAdjustPermissions}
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
