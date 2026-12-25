import { AuthOrchestrationReadScope } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { AlertTriangleIcon, WifiOffIcon } from "lucide-react";

import { classifyPersonalActiveThread } from "~/custom/activeThreadStatus";
import { useCustomText } from "~/custom/i18n/customText";
import {
  useMultiHostEnvironments,
  useScopedMultiHostTargets,
} from "~/custom/multiHostEnvironments";
import { useUiText } from "~/i18n/useUiText";
import { attentionReason } from "~/sidebarInboxPresentation";
import { useQuietThreadShells } from "~/state/entities";
import { useEnvironments } from "~/state/environments";
import { useWorkbenchInboxStore } from "~/workbenchInboxStore";

function isUnhealthyHostPhase(phase: string): boolean {
  return (
    phase === "error" || phase === "offline" || phase === "reconnecting" || phase === "unsupported"
  );
}

export function ShellStatusBarContent() {
  const uiText = useUiText();
  const customT = useCustomText();
  const { environments, networkStatus } = useEnvironments();
  const { targets } = useMultiHostEnvironments();
  const { allowedIds } = useScopedMultiHostTargets(targets, AuthOrchestrationReadScope);
  const threads = useQuietThreadShells();
  const acknowledged = useWorkbenchInboxStore((state) => state.acknowledgedErrors);

  let runningCount = 0;
  let attentionCount = 0;
  for (const thread of threads) {
    if (!allowedIds.has(thread.environmentId)) continue;
    const status = classifyPersonalActiveThread(thread);
    if (
      status?.kind === "attention" ||
      (status?.kind === "error" && attentionReason(thread, acknowledged))
    ) {
      attentionCount += 1;
    } else if (status?.kind === "running") {
      runningCount += 1;
    }
  }

  let unhealthyHosts = 0;
  let awaitingHostApprovals = 0;
  for (const environment of environments) {
    if (environment.connection.awaitingApproval) {
      awaitingHostApprovals += 1;
      continue;
    }
    if (isUnhealthyHostPhase(environment.connection.phase)) {
      unhealthyHosts += 1;
    }
  }

  const totalAttention = attentionCount + awaitingHostApprovals;
  const isNetworkOffline = networkStatus === "offline";
  const hasHostIssue = isNetworkOffline || unhealthyHosts > 0;
  const visible = hasHostIssue || totalAttention > 0 || runningCount > 0;

  if (!visible) {
    return null;
  }

  const hostLabel = isNetworkOffline
    ? uiText("Offline")
    : unhealthyHosts === 1
      ? customT("Connection error")
      : `${customT("Connection error")} · ${unhealthyHosts}`;

  const attentionLabel = customT("Attention {count}", { count: String(totalAttention) });
  const runningLabel = customT("Running {count}", { count: String(runningCount) });

  return (
    <div
      data-shell-status-pill="visible"
      className="shell-status-capsule pointer-events-auto [-webkit-app-region:no-drag]"
    >
      {hasHostIssue ? (
        <Link
          to="/settings"
          draggable={false}
          data-shell-status-segment="host"
          className="shell-status-capsule-segment shell-status-capsule-error"
        >
          <WifiOffIcon aria-hidden="true" className="size-3.5 shrink-0" />
          <span className="tabular-nums">{hostLabel}</span>
        </Link>
      ) : null}

      {hasHostIssue && (totalAttention > 0 || runningCount > 0) ? (
        <span aria-hidden="true" className="shell-status-capsule-sep" />
      ) : null}

      {totalAttention > 0 ? (
        <Link
          to="/overview"
          draggable={false}
          data-shell-status-segment="attention"
          className="shell-status-capsule-segment shell-status-capsule-warn"
        >
          <AlertTriangleIcon aria-hidden="true" className="size-3.5 shrink-0" />
          <span className="tabular-nums">{attentionLabel}</span>
        </Link>
      ) : null}

      {totalAttention > 0 && runningCount > 0 ? (
        <span aria-hidden="true" className="shell-status-capsule-sep" />
      ) : null}

      {runningCount > 0 ? (
        <Link
          to="/overview"
          draggable={false}
          data-shell-status-segment="running"
          className="shell-status-capsule-segment shell-status-capsule-running"
        >
          <span aria-hidden="true" className="shell-status-live-dot" />
          <span className="tabular-nums">{runningLabel}</span>
        </Link>
      ) : null}
    </div>
  );
}
