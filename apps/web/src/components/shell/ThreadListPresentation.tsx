import { toServerClock } from "@t3tools/client-runtime/clock";
import { resolveThreadProviderStack } from "@t3tools/client-runtime/state/models";
import { ProviderDriverKind, type EnvironmentId } from "@t3tools/contracts";
import type { ProjectFaviconProject } from "../ProjectFavicon";
import { ProjectFavicon } from "../ProjectFavicon";
import { FolderIcon, GitForkIcon } from "lucide-react";
import { useLocale, useMessages } from "gt-react";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useNowSecond } from "../../hooks/useNowSecond";
import { readUiLocale } from "../../i18n";
import { translateSessionError } from "../../i18n/sessionErrorTranslation";
import { useUiText } from "../../i18n/useUiText";
import { observeVisibleAnimation } from "../../lib/visibleAnimation";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import type { SidebarThreadSummary } from "../../types";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { providerClients } from "../settings/providerDriverMeta";
import {
  resolveSidebarThreadStatus,
  resolveWorkingStartedAt,
  type SidebarThreadStatus,
} from "../Sidebar.logic";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { AgentStatusMark, type AgentStatus } from "./AgentStatusMark";

export interface ThreadListProviderEntry {
  readonly driverKind: ProviderDriverKind;
  readonly displayName: string;
  readonly acpRegistryAgentId?: string | null | undefined;
  readonly acpRegistryIconUrl?: string | null | undefined;
}

const EXTRA_KNOWN_DRIVER_LABELS: ReadonlyArray<readonly [string, string]> = [
  ["openai", "OpenAI"],
  ["anthropic", "Anthropic"],
  ["openrouter", "OpenRouter"],
  ["ollama", "Ollama"],
];

const INSTANCE_ID_DRIVER_ALIASES: ReadonlyArray<readonly [string, string, string]> = [
  ["claude-code", "claudeAgent", "Claude"],
  ["claude", "claudeAgent", "Claude"],
];

function matchesDriverPrefix(instanceId: string, prefix: string): boolean {
  return (
    instanceId === prefix ||
    instanceId.startsWith(`${prefix}-`) ||
    instanceId.startsWith(`${prefix}_`)
  );
}

/**
 * Resolves a provider instance ID (including retired multi-account IDs like
 * `claudeAgent-<uuid>` or `acpRegistry_<agent>`) into a known iconable entry,
 * returning null for unrecognized IDs so the sidebar never shows raw initials.
 */
function resolveThreadProviderEntry(
  instanceId: string | null | undefined,
  providerEntryByInstanceId?: ReadonlyMap<string, ThreadListProviderEntry> | null,
): ThreadListProviderEntry | null {
  const trimmed = instanceId?.trim();
  if (!trimmed) return null;
  const exact = providerEntryByInstanceId?.get(trimmed);
  if (exact) return exact;

  if (trimmed.startsWith("acpRegistry_") || trimmed.startsWith("acpRegistry-")) {
    const agentId = trimmed.slice("acpRegistry_".length).trim();
    if (!agentId) return null;
    return {
      driverKind: ProviderDriverKind.make("acpRegistry"),
      displayName: agentId,
      acpRegistryAgentId: agentId,
    };
  }

  for (const definition of providerClients.definitions) {
    if (definition.driverKind === "acpRegistry") continue;
    if (matchesDriverPrefix(trimmed, definition.driverKind)) {
      return {
        driverKind: definition.driverKind,
        displayName: definition.label,
      };
    }
  }

  for (const [driver, label] of EXTRA_KNOWN_DRIVER_LABELS) {
    if (matchesDriverPrefix(trimmed, driver)) {
      return {
        driverKind: ProviderDriverKind.make(driver),
        displayName: label,
      };
    }
  }

  for (const [alias, driver, label] of INSTANCE_ID_DRIVER_ALIASES) {
    if (matchesDriverPrefix(trimmed, alias)) {
      return {
        driverKind: ProviderDriverKind.make(driver),
        displayName: label,
      };
    }
  }

  return null;
}

function isSameVisualProvider(
  left: ThreadListProviderEntry,
  right: ThreadListProviderEntry,
): boolean {
  if (left.driverKind !== right.driverKind) return false;
  if (left.driverKind === "acpRegistry") {
    return (left.acpRegistryAgentId ?? null) === (right.acpRegistryAgentId ?? null);
  }
  return true;
}

export function resolvePreviousProviderNames(
  history: readonly string[],
  currentInstanceId: string,
  currentEntry: ThreadListProviderEntry | null | undefined,
  providerEntryByInstanceId?: ReadonlyMap<string, ThreadListProviderEntry> | null,
): string[] {
  const resolvedCurrent =
    currentEntry ?? resolveThreadProviderEntry(currentInstanceId, providerEntryByInstanceId);
  const names: string[] = [];
  const seen = new Set<string>();
  for (const instanceId of history) {
    if (instanceId === currentInstanceId) continue;
    const entry = resolveThreadProviderEntry(instanceId, providerEntryByInstanceId);
    if (!entry) continue;
    if (resolvedCurrent && isSameVisualProvider(entry, resolvedCurrent)) continue;
    if (seen.has(entry.displayName)) continue;
    seen.add(entry.displayName);
    names.push(entry.displayName);
  }
  return names;
}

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
  providerEntryByInstanceId,
  status,
}: {
  thread: SidebarThreadSummary;
  provider: ThreadListProviderEntry | null | undefined;
  providerEntryByInstanceId?: ReadonlyMap<string, ThreadListProviderEntry> | null;
  status: AgentStatus;
}) {
  const text = useUiText();
  const stack = resolveThreadProviderStack(thread);
  const currentId =
    stack.at(-1) ?? thread.runtime?.providerInstanceId ?? thread.modelSelection.instanceId;
  const inferredCurrent = resolveThreadProviderEntry(currentId, providerEntryByInstanceId);
  const currentEntry: ThreadListProviderEntry = provider
    ? {
        ...provider,
        driverKind:
          resolveThreadProviderEntry(provider.driverKind, providerEntryByInstanceId)?.driverKind ??
          inferredCurrent?.driverKind ??
          provider.driverKind,
      }
    : (inferredCurrent ?? {
        driverKind: ProviderDriverKind.make(currentId),
        displayName: thread.runtime?.providerName ?? currentId,
      });

  let previousEntry: ThreadListProviderEntry | null = null;
  for (let index = stack.length - 2; index >= 0; index -= 1) {
    const candidate = resolveThreadProviderEntry(stack[index], providerEntryByInstanceId);
    if (!candidate || isSameVisualProvider(candidate, currentEntry)) continue;
    previousEntry = candidate;
    break;
  }

  const mark = (
    <AgentStatusMark
      status={status}
      driverKind={currentEntry.driverKind}
      displayName={currentEntry.displayName}
      acpRegistryAgentId={currentEntry.acpRegistryAgentId}
      acpRegistryIconUrl={currentEntry.acpRegistryIconUrl}
      {...(previousEntry ? {} : { className: "shell-thread-mark" })}
    />
  );

  if (!previousEntry) {
    return mark;
  }

  const switchLabel = text("Switched from {previous} to {current}", {
    previous: previousEntry.displayName,
    current: currentEntry.displayName,
  });

  return (
    <SharedTooltipTrigger
      side="right"
      label={switchLabel}
      render={
        <span
          role="img"
          aria-label={switchLabel}
          className="shell-thread-mark shell-thread-mark-stack"
          data-provider-stack="true"
        />
      }
    >
      <span className="shell-thread-mark-previous">
        <ProviderInstanceIcon
          driverKind={previousEntry.driverKind}
          displayName={previousEntry.displayName}
          acpRegistryAgentId={previousEntry.acpRegistryAgentId ?? undefined}
          acpRegistryIconUrl={previousEntry.acpRegistryIconUrl ?? undefined}
          showBadge={false}
          size="compact"
          iconClassName="size-3"
        />
      </span>
      {mark}
    </SharedTooltipTrigger>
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
  const nowMs = useNowSecond();
  const started = resolveWorkingStartedAt(thread);
  if (!started) {
    return text("Running");
  }
  const startedMs = Date.parse(started);
  const elapsedSeconds = Number.isFinite(startedMs)
    ? Math.max(0, Math.floor((toServerClock(thread.environmentId, nowMs) - startedMs) / 1000))
    : 0;
  const hours = Math.floor(elapsedSeconds / 3600);
  const minutes = Math.floor((elapsedSeconds % 3600) / 60);
  const seconds = elapsedSeconds % 60;
  if (hours >= 1) {
    return text("Running · {hours}h {minutes}m elapsed", { hours, minutes });
  }
  if (minutes >= 1) {
    return seconds > 0
      ? text("Running · {minutes}m {seconds}s elapsed", { minutes, seconds })
      : text("Running · {minutes} min elapsed", { minutes });
  }
  return text("Running · {seconds}s elapsed", { seconds });
}

export function ThreadSubagentBadge({
  total,
  running,
}: {
  readonly total: number;
  readonly running: number;
}) {
  const text = useUiText();
  if (total <= 0) {
    return null;
  }
  if (running > 0) {
    return (
      <span
        className="shell-thread-subagents"
        data-running="true"
        data-subagent-total={total}
        data-subagent-running={running}
      >
        <svg
          ref={observeVisibleAnimation}
          aria-hidden
          viewBox="0 0 16 16"
          fill="none"
          strokeWidth={1.75}
          className="size-3 shrink-0 motion-safe:visible-animate-spin"
        >
          <circle cx="8" cy="8" r="6.2" className="stroke-(--glimmer-ok,var(--success))/25" />
          <circle
            cx="8"
            cy="8"
            r="6.2"
            pathLength={100}
            className="stroke-(--glimmer-ok,var(--success)) [stroke-dasharray:42_100] [stroke-linecap:round]"
          />
        </svg>
        <span>{text("Subagents {total} · {running} running", { total, running })}</span>
      </span>
    );
  }
  return (
    <span
      className="shell-thread-subagents"
      data-running="false"
      data-subagent-total={total}
      data-subagent-running={0}
    >
      <GitForkIcon className="size-3 shrink-0" aria-hidden />
      <span>{text("Subagents {total}", { total })}</span>
    </span>
  );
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
