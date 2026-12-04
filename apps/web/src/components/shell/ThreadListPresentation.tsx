import { toServerClock } from "@t3tools/client-runtime/clock";
import { ProviderDriverKind, type EnvironmentId } from "@t3tools/contracts";
import type { ProjectFaviconProject } from "../ProjectFavicon";
import { ProjectFavicon } from "../ProjectFavicon";
import { FolderIcon } from "lucide-react";
import { useLocale, useMessages } from "gt-react";
import { useNowMinute } from "../../hooks/useNowMinute";
import { readUiLocale } from "../../i18n";
import { translateSessionError } from "../../i18n/sessionErrorTranslation";
import { useUiText } from "../../i18n/useUiText";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import type { SidebarThreadSummary } from "../../types";
import {
  resolveSidebarThreadStatus,
  resolveWorkingStartedAt,
  type SidebarThreadStatus,
} from "../Sidebar.logic";
import { AgentStatusMark, type AgentStatus } from "./AgentStatusMark";

export function threadListStatus(thread: SidebarThreadSummary): SidebarThreadStatus {
  const status = resolveSidebarThreadStatus(thread);
  if ((status === "ready" || status === "waiting") && thread.latestRun?.status === "failed")
    return "failed";
  return status;
}

export function threadMarkStatus(status: SidebarThreadStatus, unread: boolean): AgentStatus {
  if (status === "approval" || status === "input" || status === "request") return "waiting";
  if (status === "failed" || status === "limited") return "error";
  if (status === "working" || status === "preparing") return "running";
  return unread ? "unread" : "idle";
}

export function ThreadListMark({
  thread,
  provider,
  status,
}: {
  thread: SidebarThreadSummary;
  provider: { driverKind: ProviderDriverKind; displayName: string } | null | undefined;
  status: AgentStatus;
}) {
  const instance = thread.runtime?.providerInstanceId ?? thread.modelSelection.instanceId;
  return (
    <AgentStatusMark
      status={status}
      driverKind={provider?.driverKind ?? ProviderDriverKind.make(instance)}
      displayName={provider?.displayName ?? thread.runtime?.providerName ?? instance}
      className="shell-thread-mark"
    />
  );
}

export function ThreadListTime({
  timestamp,
  environmentId,
}: {
  timestamp: string | null;
  environmentId: EnvironmentId;
}) {
  const tick = useNowMinute();
  const m = useMessages();
  useLocale();
  return timestamp ? (
    <time dateTime={timestamp} className="shell-thread-time">
      {formatRelativeTimeLabel(
        timestamp,
        toServerClock(environmentId, Date.parse(tick + ":00.000Z")),
        m,
      )}
    </time>
  ) : null;
}

function RunningTime({ thread }: { thread: SidebarThreadSummary }) {
  const text = useUiText();
  const tick = useNowMinute();
  const started = resolveWorkingStartedAt(thread);
  const minutes = started
    ? Math.max(
        0,
        Math.floor(
          (toServerClock(thread.environmentId, Date.parse(tick + ":00.000Z")) -
            Date.parse(started)) /
            60000,
        ),
      )
    : 0;
  return minutes >= 1 ? text("Running · {minutes} min elapsed", { minutes }) : text("Running");
}

export function ThreadStatusLine({
  thread,
  status,
  unread,
}: {
  thread: SidebarThreadSummary;
  status: SidebarThreadStatus;
  unread: boolean;
}) {
  const text = useUiText();
  let label;
  switch (status) {
    case "approval":
      label = text("Awaiting your approval");
      break;
    case "input":
    case "request":
      label = text("Waiting for reply");
      break;
    case "working":
      label = <RunningTime thread={thread} />;
      break;
    case "preparing":
      label = text("Setting up");
      break;
    case "limited":
    case "failed": {
      const error = thread.runtime?.lastError;
      label = error
        ? text("Error · {reason}", { reason: translateSessionError(error, readUiLocale()).summary })
        : text("Error");
      break;
    }
    default:
      label = thread.blockedOnThreadWait
        ? text("Waiting")
        : unread
          ? text("New result")
          : text("Idle");
  }
  return <span className="shell-thread-status">{label}</span>;
}

export function ProjectFolderMark({
  project,
  name,
}: {
  project: ProjectFaviconProject;
  name: string;
}) {
  if (project.projectIcon || project.faviconPath) {
    return (
      <span className="shell-folder-mark">
        <ProjectFavicon project={project} className="size-4" />
      </span>
    );
  }
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) | 0;
  return (
    <span className="shell-folder-mark" data-color={Math.abs(hash) % 4}>
      <FolderIcon size={16} />
    </span>
  );
}
