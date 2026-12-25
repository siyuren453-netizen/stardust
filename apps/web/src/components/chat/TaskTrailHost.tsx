import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { ScopedThreadRef } from "@t3tools/contracts";
import type { ComponentProps } from "react";
import { useQuietThreadProjection } from "../../state/entities";
import { deriveTaskTrailState } from "./view/chatViewHelpers";
import { ThreadTaskTrail } from "./ThreadTaskTrail";

type TaskTrailHostProps = Omit<ComponentProps<typeof ThreadTaskTrail>, "decision"> & {
  readonly liveThreadDetailRef?: ScopedThreadRef | null;
  readonly isServerThread?: boolean;
  readonly serverThreadShell?: EnvironmentThreadShell | null;
  readonly activeEnvironmentUnavailable?: boolean;
  readonly hasActivePendingApproval?: boolean;
  readonly hasAssistantConversation?: boolean;
};

export function TaskTrailHost({
  liveThreadDetailRef = null,
  isServerThread = true,
  serverThreadShell = null,
  activeEnvironmentUnavailable = false,
  hasActivePendingApproval = false,
  hasAssistantConversation = false,
  progress,
  projection,
  details,
  ...rest
}: TaskTrailHostProps) {
  // Subscribe to the live quiet projection here so streaming tool activity refreshes the capsule
  // without re-rendering ChatView or ChatComposer.
  const liveProjection =
    useQuietThreadProjection(liveThreadDetailRef)?.projection ?? projection ?? null;
  const liveState =
    liveThreadDetailRef !== null && liveProjection !== (projection ?? null)
      ? deriveTaskTrailState({
          isServerThread,
          serverProjection: liveProjection,
          serverThreadShell,
          activeEnvironmentUnavailable,
          hasActivePendingApproval,
          hasAssistantConversation,
        })
      : null;
  const effectiveProgress = liveState?.taskTrailProgress ?? progress;
  const effectiveDetails = liveState !== null ? liveState.taskTrailDetailsValue : details;

  // Pending structured questions render exclusively in ComposerPendingUserInputPanel above the
  // composer; duplicating them inside the floating TaskPlanCapsule causes two identical forms.
  return (
    <ThreadTaskTrail
      {...rest}
      progress={effectiveProgress}
      projection={liveProjection}
      {...(effectiveDetails !== undefined ? { details: effectiveDetails } : {})}
    />
  );
}
