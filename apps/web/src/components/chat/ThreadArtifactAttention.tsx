import { useEffect } from "react";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { backgroundWorkDefersThreadCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import { artifactsSince } from "../../artifactShelf";
import { useNowMinute } from "../../hooks/useNowMinute";
import { resumeRequestHidden, threadResumeToken } from "../../resumeCard";
import { useResumeCardStore } from "../../resumeCardStore";
import { useQuietThreadShell } from "../../state/entities";
import { useWallArtifacts } from "../../useWallArtifacts";

export function ThreadArtifactAttention({ threadRef }: { threadRef: ScopedThreadRef }) {
  const key = scopedThreadKey(threadRef);
  const selected = useResumeCardStore((state) => state.selected[key]);
  const hidden = useResumeCardStore((state) => state.hidden);
  const until = useResumeCardStore((state) => state.hiddenUntil);
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const shell = useQuietThreadShell(threadRef);
  const wall = useWallArtifacts(
    threadRef.environmentId,
    threadRef.threadId,
    "thread",
    shell?.latestRun?.status === "completed",
  );
  const artifacts = artifactsSince(wall.artifacts, shell?.latestRun?.requestedAt ?? null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Register the real completed turn's artifact attention with the shared inbox store.
  useEffect(() => {
    if (!shell || shell.latestRun?.status !== "completed" || !artifacts.length) return;
    if (backgroundWorkDefersThreadCompletion(shell)) return;
    // A sub-agent's result is delivered to its parent; opening the child must not create a
    // second Needs-you item the user has to dismiss by hand.
    if (shell.lineage.relationshipToParent === "subagent") return;
    if (
      selected &&
      (selected.boardFolder || selected.token === threadResumeToken(shell, selected.reason))
    )
      return;
    // oxlint-disable-next-line t3code/no-hardcoded-ui-han -- Persisted inbox reason used to match existing sidebar records in every locale.
    const reason = "有新结果";
    const request = {
      key,
      token: threadResumeToken(shell, reason),
      ref: threadRef,
      title: shell.title,
      reason,
    };
    if (!resumeRequestHidden(request.key, request.token, hidden, until, now))
      useResumeCardStore.getState().open(request);
  }, [selected, shell, artifacts.length, key, threadRef, hidden, until, now]);
  return null;
}
