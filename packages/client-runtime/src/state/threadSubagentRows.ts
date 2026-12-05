import {
  isOrchestrationV2WorkActive,
  ProviderDriverKind,
  ProviderInstanceId,
  resolveProjectProviderInstanceEnabled,
  type EnvironmentId,
  type NodeId,
  type OrchestrationV2PendingBackgroundTask,
  type OrchestrationV2RemoteTaskChild,
  type OrchestrationV2Run,
  type OrchestrationV2Subagent,
  type OrchestrationV2ThreadShell,
  type OrchestrationV2TurnItem,
  type ServerProvider,
  type ServerProviderModel,
  type ServerSettings,
  type ThreadId,
} from "@t3tools/contracts";
import { copySorted } from "@t3tools/shared/Array";
import { resolveSelectableModel } from "@t3tools/shared/model";
import { stardustDisplayText } from "@t3tools/shared/stardustDisplayText";
import * as DateTime from "effect/DateTime";
import { mFallback, msg } from "gt-i18n";
import type { MFunctionType } from "gt-i18n/types";

import type { ThreadStructure } from "./models.ts";
import {
  normalizeProviderAccentColor,
  resolveProviderInstanceDisplayName,
  shouldShowInstanceBadge,
} from "./providerInstanceDisplay.ts";
import { formatSubagentDisplayTitle, resolveSubagentMetadata } from "./subagentDisplay.ts";
import { promptTitle, type RuntimeSubagentStatus } from "./subagentRuntime.ts";
import {
  formatSubagentEffort,
  localizeReasoningEffortLabel,
  readSelectedEffortValue,
} from "./threadExecution.ts";

export type ThreadSubagentDisplayStatus =
  | "running"
  | "needs_user"
  | "completed"
  | "failed"
  | "stopped";

export type ThreadSubagentStopMode = "subagent" | "workflow" | "background" | null;

export interface ThreadSubagentRowModel {
  readonly id: string;
  readonly subagentId: NodeId | null;
  readonly threadId: ThreadId;
  readonly origin: OrchestrationV2Subagent["origin"];
  readonly title: string;
  readonly driver: ProviderDriverKind;
  readonly providerInstanceId: ProviderInstanceId;
  readonly providerDisplayName: string;
  readonly providerIconUrl: string | undefined;
  readonly acpRegistryAgentId: string | undefined;
  readonly accentColor: string | undefined;
  readonly showInstanceBadge: boolean;
  readonly modelLabel: string | null;
  readonly effortLabel: string | null;
  readonly modelDisplay: string | null;
  readonly statusKind: ThreadSubagentDisplayStatus;
  readonly statusLabel: string;
  readonly isActive: boolean;
  readonly activityText: string | null;
  readonly elapsedAgent: {
    readonly status: RuntimeSubagentStatus;
    readonly startedAt: string | null;
    readonly completedAt: string | null;
  };
  readonly childThreadId: ThreadId | null;
  readonly remoteChild: OrchestrationV2RemoteTaskChild | undefined;
  readonly stopMode: ThreadSubagentStopMode;
  readonly startedAtMs: number;
  readonly updatedAtMs: number;
}

export type ThreadSubagentModelLabelFormatter = (input: {
  readonly rawModel: string;
  readonly modelSlug: string | null;
  readonly modelLabel: string;
  readonly provider: ServerProvider | undefined;
  readonly providerModel: ServerProviderModel | undefined;
}) => string;

export interface BuildThreadSubagentRowsInput {
  readonly threadId: ThreadId;
  readonly subagents: ReadonlyArray<OrchestrationV2Subagent>;
  readonly runs?:
    | ReadonlyArray<Pick<OrchestrationV2Run, "id" | "ordinal" | "status" | "startedAt">>
    | undefined;
  readonly turnItems?: ThreadStructure["turnItems"] | undefined;
  readonly childShells?: ReadonlyArray<OrchestrationV2ThreadShell> | undefined;
  readonly pendingBackgroundTasks?: ReadonlyArray<OrchestrationV2PendingBackgroundTask> | undefined;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly providersByEnvironment?:
    | ReadonlyMap<EnvironmentId, ReadonlyArray<ServerProvider>>
    | undefined;
  readonly serverSettings?:
    | Pick<ServerSettings, "providerInstances" | "projectSettingsOverrides">
    | null
    | undefined;
  readonly runIsLive?: boolean | undefined;
  readonly canOperateThread?: boolean | undefined;
  readonly canOperateWorkflow?: boolean | undefined;
  readonly scope: "inline" | "all";
  readonly resolveMessages?: MFunctionType | undefined;
  readonly formatModelLabel?: ThreadSubagentModelLabelFormatter | undefined;
}

export interface ThreadSubagentRowsSummary {
  readonly total: number;
  readonly runningCount: number;
  readonly needsUserCount: number;
  readonly failedCount: number;
  readonly completedCount: number;
  readonly stoppedCount: number;
  readonly firstActive: ThreadSubagentRowModel | null;
}

export interface ThreadSubagentBarSummary {
  readonly title: string;
  readonly statusSummary: string;
  readonly tone: ThreadSubagentDisplayStatus;
  readonly elapsedAgent: ThreadSubagentRowModel["elapsedAgent"] | null;
}

interface ProviderDisplayEntry {
  readonly instanceId: ProviderInstanceId;
  readonly driverKind: ProviderDriverKind;
  readonly displayName: string;
  readonly accentColor?: string | undefined;
  readonly acpRegistryAgentId?: string | undefined;
  readonly acpRegistryIconUrl?: string | undefined;
  readonly enabled: boolean;
}

const STATUS_MESSAGES: Readonly<Record<ThreadSubagentDisplayStatus, string>> = {
  running: msg("Running", { $context: "subagent inline status" }),
  needs_user: msg("Needs you", { $context: "subagent inline status" }),
  completed: msg("Completed", { $context: "subagent inline status" }),
  failed: msg("Failed", { $context: "subagent inline status" }),
  stopped: msg("Stopped", { $context: "subagent inline status" }),
};

const ACTIVITY_APPROVAL_MSG = msg("Waiting for your approval", {
  $context: "subagent activity",
});
const ACTIVITY_QUESTION_MSG = msg("Waiting for your answer", {
  $context: "subagent activity",
});
const FALLBACK_SUBAGENT_TITLE_MSG = msg("Subagent", {
  $context: "fallback subagent title",
});

const GENERIC_THREAD_TITLES = new Set(["new thread", "untitled thread", "新会话", "未命名会话"]);
const LIVE_RUN_STATUSES = new Set(["preparing", "starting", "running", "waiting"]);
const MAX_ACTIVITY_CHARS = 180;

function findLastItem<T>(items: ReadonlyArray<T>, predicate: (item: T) => boolean): T | undefined {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const candidate = items[index]!;
    if (predicate(candidate)) return candidate;
  }
  return undefined;
}

function deriveProviderDisplayEntries(
  providers: ReadonlyArray<ServerProvider>,
  serverSettings?:
    | Pick<ServerSettings, "providerInstances" | "projectSettingsOverrides">
    | null
    | undefined,
): ReadonlyArray<ProviderDisplayEntry> {
  return providers.map((snapshot) => {
    const instanceId = snapshot.instanceId;
    const driverKind = snapshot.driver;
    const enabled = serverSettings
      ? resolveProjectProviderInstanceEnabled(serverSettings, null, instanceId)
      : snapshot.enabled;
    let acpRegistryAgentId: string | undefined;
    let acpRegistryIconUrl: string | undefined =
      driverKind === "acpRegistry" && snapshot.iconUrl ? snapshot.iconUrl : undefined;

    if (
      driverKind === "acpRegistry" &&
      serverSettings &&
      Object.hasOwn(serverSettings.providerInstances, instanceId)
    ) {
      const explicitInstance = serverSettings.providerInstances[instanceId];
      const rawConfig = explicitInstance?.config;
      const config =
        rawConfig !== null && typeof rawConfig === "object"
          ? (rawConfig as Readonly<Record<string, unknown>>)
          : null;
      if (config?.source === "local") {
        acpRegistryAgentId = undefined;
        acpRegistryIconUrl = undefined;
      } else {
        const agentId = config?.agentId;
        const iconUrl = config?.registryIconUrl;
        if (typeof agentId === "string" && agentId.trim()) {
          acpRegistryAgentId = agentId.trim();
        }
        if (typeof iconUrl === "string" && iconUrl.trim()) {
          acpRegistryIconUrl = iconUrl.trim();
        }
      }
    }

    return {
      instanceId,
      driverKind,
      displayName: resolveProviderInstanceDisplayName(snapshot),
      accentColor: normalizeProviderAccentColor(snapshot.accentColor),
      acpRegistryAgentId,
      acpRegistryIconUrl,
      enabled,
    };
  });
}

function cleanSubagentOneLineText(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0 || /^Child task ended with status\b/i.test(trimmed)) return null;
  const cleaned = trimmed
    .replace(/```[^\n]*\n?([\s\S]*?)```/g, " $1 ")
    .replace(/!?\[([^\]]+)\]\((?:\\.|[^\\()]|\((?:\\.|[^\\()])*\))*\)/g, "$1")
    .replace(/`+/g, "")
    .replace(/\*\*|__/g, "")
    .replace(/^[ \t]*(?:#{1,6}|[-*•>])[ \t]+/gm, "")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length === 0) return null;
  if (cleaned.length <= MAX_ACTIVITY_CHARS) return cleaned;
  let end = MAX_ACTIVITY_CHARS - 1;
  const prev = cleaned.charCodeAt(end - 1);
  const next = cleaned.charCodeAt(end);
  if (prev >= 0xd800 && prev <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) {
    end -= 1;
  }
  return `${cleaned.slice(0, end).trimEnd()}…`;
}

function childPendingUserReason(
  shell: OrchestrationV2ThreadShell | undefined,
): "approval" | "question" | null {
  const request = shell?.pendingRuntimeRequest;
  if (!request) return null;
  if (request.kind === "user_input") {
    return request.blocking === false ? null : "question";
  }
  return "approval";
}

function mapShellStatusToRuntime(
  status: OrchestrationV2ThreadShell["status"],
): RuntimeSubagentStatus {
  if (status === "preparing" || status === "starting" || status === "queued") return "pending";
  if (status === "rolled_back") return "interrupted";
  return status;
}

function isoOrNull(value: DateTime.Utc | null | undefined): string | null {
  return value ? DateTime.formatIso(value) : null;
}

function resolveDisplayTitle(
  subagent: Pick<OrchestrationV2Subagent, "title" | "prompt" | "workflow" | "remoteChild">,
  childShell: OrchestrationV2ThreadShell | undefined,
  resolve: MFunctionType,
): string {
  const shellTitle = childShell?.title?.trim();
  const usefulShellTitle =
    shellTitle && !GENERIC_THREAD_TITLES.has(shellTitle.toLowerCase()) ? shellTitle : null;
  const raw =
    subagent.workflow?.name?.trim() ||
    subagent.title?.trim() ||
    usefulShellTitle ||
    subagent.remoteChild?.title?.trim() ||
    (subagent.prompt.trim().length > 0 ? promptTitle(subagent.prompt.trim()) : null) ||
    resolve(FALLBACK_SUBAGENT_TITLE_MSG);
  return stardustDisplayText(formatSubagentDisplayTitle(raw));
}

function statusSortRank(status: ThreadSubagentDisplayStatus): number {
  switch (status) {
    case "needs_user":
      return 0;
    case "running":
      return 1;
    case "failed":
      return 2;
    case "completed":
      return 3;
    case "stopped":
      return 4;
  }
}

export function filterNonSubagentBackgroundTasks(
  tasks: ReadonlyArray<OrchestrationV2PendingBackgroundTask>,
): ReadonlyArray<OrchestrationV2PendingBackgroundTask> {
  return tasks.filter((task) => task.kind !== "subagent");
}

export function selectEligibleThreadSubagents(
  subagents: ReadonlyArray<OrchestrationV2Subagent>,
  runs?: ReadonlyArray<Pick<OrchestrationV2Run, "id" | "status">> | undefined,
): ReadonlyArray<OrchestrationV2Subagent> {
  if (!runs || runs.length === 0) return subagents;
  const rolledBackRunIds = new Set(
    runs.filter((run) => run.status === "rolled_back").map((run) => run.id),
  );
  if (rolledBackRunIds.size === 0) return subagents;
  return subagents.filter(
    (subagent) => subagent.runId === null || !rolledBackRunIds.has(subagent.runId),
  );
}

export function buildThreadSubagentRows(
  input: BuildThreadSubagentRowsInput,
): ReadonlyArray<ThreadSubagentRowModel> {
  const resolve = input.resolveMessages ?? mFallback;
  const runs = input.runs ?? [];
  const turnItems = input.turnItems ?? [];
  const childShells = input.childShells ?? [];
  const pendingTasks = input.pendingBackgroundTasks ?? [];
  const canOperateThread = input.canOperateThread ?? false;
  const canOperateWorkflow = input.canOperateWorkflow ?? false;
  const runIsLive = input.runIsLive ?? false;

  const eligible = selectEligibleThreadSubagents(input.subagents, runs);
  const rolledBackRunIds = new Set(
    runs.filter((run) => run.status === "rolled_back").map((run) => run.id),
  );
  const latestStartedRun = runs.reduce<Pick<
    OrchestrationV2Run,
    "id" | "ordinal" | "status" | "startedAt"
  > | null>(
    (latest, run) =>
      !rolledBackRunIds.has(run.id) &&
      (run.startedAt !== null || LIVE_RUN_STATUSES.has(run.status)) &&
      (latest === null || run.ordinal > latest.ordinal)
        ? run
        : latest,
    null,
  );

  const shellById = new Map<ThreadId, OrchestrationV2ThreadShell>(
    childShells.map((shell) => [shell.id, shell]),
  );
  const turnItemBySubagentId = new Map<
    NodeId,
    Extract<OrchestrationV2TurnItem, { readonly type: "subagent" }>
  >();
  for (const item of turnItems) {
    if (item.type === "subagent") {
      turnItemBySubagentId.set(item.subagentId, item);
    }
  }

  const pendingSubagentTasks = pendingTasks.filter((task) => task.kind === "subagent");
  const matchedPendingTaskIds = new Set<string>();
  const localProviderEntries = deriveProviderDisplayEntries(input.providers, input.serverSettings);

  const findPendingTaskForSubagent = (
    subagent: OrchestrationV2Subagent,
    turnItem: Extract<OrchestrationV2TurnItem, { readonly type: "subagent" }> | undefined,
  ) =>
    pendingSubagentTasks.find((task) => {
      if (subagent.childThreadId !== null && task.childThreadId === subagent.childThreadId) {
        return true;
      }
      if (task.taskId === subagent.id) return true;
      if (
        subagent.nativeTaskRef?.nativeId !== null &&
        subagent.nativeTaskRef?.nativeId === task.taskId
      ) {
        return true;
      }
      if (turnItem) {
        if (task.itemId !== undefined && task.itemId === turnItem.id) return true;
        if (
          turnItem.nativeItemRef?.nativeId !== null &&
          turnItem.nativeItemRef?.nativeId === task.taskId
        ) {
          return true;
        }
      }
      return false;
    });

  const rows: ThreadSubagentRowModel[] = [];

  for (const subagent of eligible) {
    const childShell =
      subagent.childThreadId !== null ? shellById.get(subagent.childThreadId) : undefined;
    const turnItem = turnItemBySubagentId.get(subagent.id);
    const pendingTask = findPendingTaskForSubagent(subagent, turnItem);
    if (pendingTask) matchedPendingTaskIds.add(pendingTask.taskId);

    const shellLiveStatus =
      childShell?.activityRunStatus ?? (childShell?.status === "queued" ? "queued" : null);
    const subagentTimestampMs = DateTime.toEpochMillis(
      subagent.completedAt ?? subagent.startedAt ?? subagent.updatedAt,
    );
    const recordActive = isOrchestrationV2WorkActive(subagent.status);
    const endOfDelegation = DateTime.toEpochMillis(subagent.completedAt ?? subagent.updatedAt);
    const childHasNewerRun = [
      childShell?.activityRunStartedAt,
      childShell?.latestRunRequestedAt,
    ].some((time) => time != null && DateTime.toEpochMillis(time) > endOfDelegation);
    // Native shells can be idle without a run. Only an actual completed run can supersede the provider.
    const shellFinishedDelegation =
      recordActive &&
      shellLiveStatus === null &&
      childShell?.latestRunCompletedAt != null &&
      childShell.activeRunId === null &&
      (subagent.origin === "app_owned" ||
        (childShell.latestRunId !== null && childShell.status !== "idle")) &&
      !isOrchestrationV2WorkActive(mapShellStatusToRuntime(childShell.status)) &&
      DateTime.toEpochMillis(childShell.latestRunCompletedAt) >= endOfDelegation;
    const useShellState =
      childShell !== undefined && (shellFinishedDelegation || (!recordActive && childHasNewerRun));

    const runtimeStatus: RuntimeSubagentStatus = useShellState
      ? mapShellStatusToRuntime(shellLiveStatus ?? childShell.status)
      : subagent.status;
    const needsUserReason = isOrchestrationV2WorkActive(runtimeStatus)
      ? childPendingUserReason(childShell)
      : null;

    const statusKind: ThreadSubagentDisplayStatus =
      needsUserReason !== null
        ? "needs_user"
        : isOrchestrationV2WorkActive(runtimeStatus)
          ? "running"
          : runtimeStatus === "failed"
            ? "failed"
            : runtimeStatus === "cancelled" || runtimeStatus === "interrupted"
              ? "stopped"
              : "completed";
    const isActive = statusKind === "running" || statusKind === "needs_user";

    if (input.scope === "inline" && !isActive && latestStartedRun !== null) {
      if (subagent.runId !== null) {
        if (subagent.runId !== latestStartedRun.id) continue;
      } else if (
        latestStartedRun.startedAt !== null &&
        DateTime.toEpochMillis(latestStartedRun.startedAt) > subagentTimestampMs
      ) {
        continue;
      }
    }

    const effectiveProviders =
      subagent.remoteChild && input.providersByEnvironment?.get(subagent.remoteChild.environmentId)
        ? input.providersByEnvironment.get(subagent.remoteChild.environmentId)!
        : input.providers;
    const effectiveEntries =
      effectiveProviders === input.providers
        ? localProviderEntries
        : deriveProviderDisplayEntries(effectiveProviders);
    const provider = effectiveProviders.find(
      (candidate) => candidate.instanceId === subagent.providerInstanceId,
    );
    const providerEntry = effectiveEntries.find(
      (candidate) => candidate.instanceId === subagent.providerInstanceId,
    );
    const showBadge =
      providerEntry !== undefined && shouldShowInstanceBadge(providerEntry, effectiveEntries);

    const sameModelAsChildShell =
      childShell?.modelSelection !== undefined &&
      (!subagent.model ||
        resolveSelectableModel(
          provider?.driver ?? subagent.driver,
          subagent.model,
          provider?.models ?? [],
        ) ===
          resolveSelectableModel(
            provider?.driver ?? subagent.driver,
            childShell.modelSelection.model,
            provider?.models ?? [],
          ));
    const effectiveSelection =
      subagent.modelSelection ??
      (subagent.origin === "app_owned" || sameModelAsChildShell
        ? childShell?.modelSelection
        : undefined);
    const rawModel =
      subagent.executedModel?.trim() ||
      subagent.model?.trim() ||
      effectiveSelection?.model.trim() ||
      null;
    const metadata = rawModel
      ? resolveSubagentMetadata(
          {
            model: rawModel,
            modelSelection: effectiveSelection,
            provider,
          },
          resolve,
        )
      : null;
    const rawModelLabel = metadata?.modelLabel ?? null;
    const modelSlug = metadata?.modelSlug ?? null;
    const providerModel = provider?.models.find(
      (candidate) =>
        candidate.slug === modelSlug ||
        (modelSlug !== null && candidate.aliases?.includes(modelSlug) === true),
    );
    const modelLabel =
      rawModel && rawModelLabel
        ? (input.formatModelLabel?.({
            rawModel,
            modelSlug,
            modelLabel: rawModelLabel,
            provider,
            providerModel,
          }) ?? rawModelLabel)
        : rawModelLabel;
    const matchingSelection =
      effectiveSelection &&
      (effectiveSelection.instanceId === subagent.providerInstanceId ||
        (!subagent.modelSelection && subagent.origin === "app_owned"))
        ? effectiveSelection
        : undefined;
    const rawEffort =
      formatSubagentEffort({ modelSlug, modelSelection: matchingSelection, provider }) ??
      readSelectedEffortValue(matchingSelection, providerModel?.capabilities?.optionDescriptors);
    const effortLabel = localizeReasoningEffortLabel(rawEffort, resolve);
    const modelDisplay = modelLabel && effortLabel ? `${modelLabel} · ${effortLabel}` : modelLabel;

    const latestAssistantText =
      childShell?.latestVisibleMessage?.role === "assistant"
        ? cleanSubagentOneLineText(childShell.latestVisibleMessage.text)
        : null;
    const runningWorkflowAgent = subagent.workflow
      ? findLastItem(subagent.workflow.agents, (member) => member.state === "running")
      : undefined;
    const workflowActivity = runningWorkflowAgent
      ? cleanSubagentOneLineText(runningWorkflowAgent.label || runningWorkflowAgent.prompt)
      : null;
    const activityText =
      statusKind === "needs_user"
        ? resolve(needsUserReason === "approval" ? ACTIVITY_APPROVAL_MSG : ACTIVITY_QUESTION_MSG)
        : isActive
          ? (cleanSubagentOneLineText(subagent.progress) ??
            cleanSubagentOneLineText(turnItem?.progress) ??
            workflowActivity ??
            latestAssistantText)
          : (cleanSubagentOneLineText(subagent.result) ??
            cleanSubagentOneLineText(turnItem?.result) ??
            (statusKind === "failed" ? cleanSubagentOneLineText(childShell?.lastError) : null) ??
            latestAssistantText ??
            cleanSubagentOneLineText(subagent.progress));

    const projectedStart = isoOrNull(subagent.startedAt) ?? isoOrNull(turnItem?.startedAt);
    const startedAt = useShellState
      ? (isoOrNull(
          shellLiveStatus !== null
            ? childShell.activityRunStartedAt
            : childShell.latestRunStartedAt,
        ) ?? projectedStart)
      : (projectedStart ??
        isoOrNull(childShell?.activityRunStartedAt ?? childShell?.latestRunStartedAt));
    const completedAt = useShellState
      ? shellLiveStatus !== null
        ? null
        : isoOrNull(childShell.latestRunCompletedAt)
      : isActive
        ? null
        : (isoOrNull(subagent.completedAt) ??
          isoOrNull(turnItem?.completedAt) ??
          isoOrNull(subagent.updatedAt));

    const isClaudeWorkflow =
      subagent.workflow !== undefined &&
      subagent.origin === "provider_native" &&
      subagent.driver === "claudeAgent" &&
      subagent.status === "running";
    const canStopSingleSubagent =
      (subagent.origin === "app_owned" && subagent.childThreadId !== null) ||
      (subagent.origin === "provider_native" &&
        subagent.driver === "claudeAgent" &&
        subagent.runId !== null &&
        subagent.nativeTaskRef?.strength === "strong" &&
        subagent.nativeTaskRef.nativeId !== null &&
        isOrchestrationV2WorkActive(subagent.status));

    const stopMode: ThreadSubagentStopMode = !isActive
      ? null
      : isClaudeWorkflow
        ? canOperateWorkflow
          ? "workflow"
          : null
        : !canOperateThread
          ? null
          : canStopSingleSubagent
            ? "subagent"
            : pendingTask !== undefined && !runIsLive
              ? "background"
              : null;

    rows.push({
      id: subagent.id,
      subagentId: subagent.id,
      threadId: subagent.threadId,
      origin: subagent.origin,
      title: resolveDisplayTitle(subagent, childShell, resolve),
      driver: provider?.driver ?? subagent.driver,
      providerInstanceId: subagent.providerInstanceId,
      providerDisplayName: providerEntry?.displayName ?? provider?.displayName ?? subagent.driver,
      providerIconUrl: providerEntry?.acpRegistryIconUrl ?? provider?.iconUrl,
      acpRegistryAgentId: providerEntry?.acpRegistryAgentId,
      accentColor: providerEntry?.accentColor,
      showInstanceBadge: showBadge,
      modelLabel,
      effortLabel,
      modelDisplay,
      statusKind,
      statusLabel: resolve(STATUS_MESSAGES[statusKind]),
      isActive,
      activityText,
      elapsedAgent: {
        status: isActive && runtimeStatus === "idle" ? "running" : runtimeStatus,
        startedAt,
        completedAt,
      },
      childThreadId: subagent.childThreadId,
      remoteChild: subagent.remoteChild,
      stopMode,
      startedAtMs: startedAt ? Date.parse(startedAt) : DateTime.toEpochMillis(subagent.updatedAt),
      updatedAtMs: DateTime.toEpochMillis(subagent.updatedAt),
    });
  }

  for (const task of pendingSubagentTasks) {
    if (matchedPendingTaskIds.has(task.taskId)) continue;
    const childShell = task.childThreadId ? shellById.get(task.childThreadId) : undefined;
    const matchedItem = findLastItem(turnItems, (candidate) =>
      task.itemId !== undefined
        ? candidate.id === task.itemId
        : (candidate.nativeItemRef?.nativeId || candidate.id) === task.taskId,
    );
    const subagentItem = matchedItem?.type === "subagent" ? matchedItem : undefined;
    const providerInstanceId =
      task.providerInstanceId ??
      childShell?.providerInstanceId ??
      subagentItem?.providerInstanceId ??
      ProviderInstanceId.make("codex");
    const provider = input.providers.find(
      (candidate) => candidate.instanceId === providerInstanceId,
    );
    const providerEntry = localProviderEntries.find(
      (candidate) => candidate.instanceId === providerInstanceId,
    );
    const driver = provider?.driver ?? subagentItem?.driver ?? ProviderDriverKind.make("codex");
    const showBadge =
      providerEntry !== undefined && shouldShowInstanceBadge(providerEntry, localProviderEntries);
    const selection = childShell?.modelSelection;
    const rawModel = selection?.model.trim() || null;
    const metadata = rawModel
      ? resolveSubagentMetadata({ model: rawModel, modelSelection: selection, provider }, resolve)
      : null;
    const rawModelLabel = metadata?.modelLabel ?? null;
    const modelSlug = metadata?.modelSlug ?? null;
    const providerModel = provider?.models.find(
      (candidate) =>
        candidate.slug === modelSlug ||
        (modelSlug !== null && candidate.aliases?.includes(modelSlug) === true),
    );
    const modelLabel =
      rawModel && rawModelLabel
        ? (input.formatModelLabel?.({
            rawModel,
            modelSlug,
            modelLabel: rawModelLabel,
            provider,
            providerModel,
          }) ?? rawModelLabel)
        : rawModelLabel;
    const rawEffort =
      formatSubagentEffort({ modelSlug, modelSelection: selection, provider }) ??
      readSelectedEffortValue(selection, providerModel?.capabilities?.optionDescriptors);
    const effortLabel = localizeReasoningEffortLabel(rawEffort, resolve);
    const modelDisplay = modelLabel && effortLabel ? `${modelLabel} · ${effortLabel}` : modelLabel;
    const needsUserReason = childPendingUserReason(childShell);
    const statusKind: ThreadSubagentDisplayStatus =
      needsUserReason !== null ? "needs_user" : "running";
    const startedAt =
      isoOrNull(matchedItem?.startedAt) ??
      isoOrNull(childShell?.activityRunStartedAt ?? childShell?.latestRunStartedAt);
    const latestAssistantText =
      childShell?.latestVisibleMessage?.role === "assistant"
        ? cleanSubagentOneLineText(childShell.latestVisibleMessage.text)
        : null;
    const activityText =
      needsUserReason !== null
        ? resolve(needsUserReason === "approval" ? ACTIVITY_APPROVAL_MSG : ACTIVITY_QUESTION_MSG)
        : (cleanSubagentOneLineText(subagentItem?.progress) ?? latestAssistantText);

    rows.push({
      id: `pending:${task.taskId}`,
      subagentId: subagentItem?.subagentId ?? null,
      threadId: input.threadId,
      origin: subagentItem?.origin ?? "provider_native",
      title: stardustDisplayText(
        formatSubagentDisplayTitle(
          task.description?.trim() ||
            childShell?.title?.trim() ||
            resolve(FALLBACK_SUBAGENT_TITLE_MSG),
        ),
      ),
      driver,
      providerInstanceId,
      providerDisplayName: providerEntry?.displayName ?? provider?.displayName ?? driver,
      providerIconUrl: providerEntry?.acpRegistryIconUrl ?? provider?.iconUrl,
      acpRegistryAgentId: providerEntry?.acpRegistryAgentId,
      accentColor: providerEntry?.accentColor,
      showInstanceBadge: showBadge,
      modelLabel,
      effortLabel,
      modelDisplay,
      statusKind,
      statusLabel: resolve(STATUS_MESSAGES[statusKind]),
      isActive: true,
      activityText,
      elapsedAgent: {
        status: needsUserReason !== null ? "waiting" : "running",
        startedAt,
        completedAt: null,
      },
      childThreadId: task.childThreadId ?? subagentItem?.childThreadId ?? null,
      remoteChild: subagentItem?.remoteChild,
      stopMode: canOperateThread && !runIsLive ? "background" : null,
      startedAtMs: startedAt ? Date.parse(startedAt) : 0,
      updatedAtMs:
        matchedItem && "updatedAt" in matchedItem && matchedItem.updatedAt
          ? DateTime.toEpochMillis(matchedItem.updatedAt)
          : 0,
    });
  }

  // Follow-up tasks can share a child thread; keep the active or newest entry per child thread.
  const deduped: ThreadSubagentRowModel[] = [];
  const indexByChildThreadId = new Map<ThreadId, number>();
  for (const row of rows) {
    if (row.childThreadId === null) {
      deduped.push(row);
      continue;
    }
    const existingIndex = indexByChildThreadId.get(row.childThreadId);
    if (existingIndex === undefined) {
      indexByChildThreadId.set(row.childThreadId, deduped.length);
      deduped.push(row);
      continue;
    }
    const existing = deduped[existingIndex]!;
    const replace =
      (row.isActive && !existing.isActive) ||
      (row.isActive === existing.isActive && row.updatedAtMs > existing.updatedAtMs);
    if (replace) {
      deduped[existingIndex] = row;
    }
  }

  return copySorted(deduped, (left, right) => {
    const rankDiff = statusSortRank(left.statusKind) - statusSortRank(right.statusKind);
    if (rankDiff !== 0) return rankDiff;
    // Keep live rows stable by start time so progress updates never shuffle click targets.
    if (left.isActive && right.isActive) {
      return left.startedAtMs - right.startedAtMs || left.id.localeCompare(right.id);
    }
    return right.updatedAtMs - left.updatedAtMs || left.id.localeCompare(right.id);
  });
}

export function summarizeThreadSubagentRows(
  rows: ReadonlyArray<ThreadSubagentRowModel>,
): ThreadSubagentRowsSummary {
  let runningCount = 0;
  let needsUserCount = 0;
  let failedCount = 0;
  let completedCount = 0;
  let stoppedCount = 0;
  let firstActive: ThreadSubagentRowModel | null = null;
  for (const row of rows) {
    if (row.statusKind === "running") {
      runningCount += 1;
      if (firstActive === null) firstActive = row;
    } else if (row.statusKind === "needs_user") {
      needsUserCount += 1;
      if (firstActive === null) firstActive = row;
    } else if (row.statusKind === "failed") {
      failedCount += 1;
    } else if (row.statusKind === "completed") {
      completedCount += 1;
    } else {
      stoppedCount += 1;
    }
  }
  return {
    total: rows.length,
    runningCount,
    needsUserCount,
    failedCount,
    completedCount,
    stoppedCount,
    firstActive,
  };
}

export function formatThreadSubagentBarSummary(
  rows: ReadonlyArray<ThreadSubagentRowModel>,
  resolve: MFunctionType = mFallback,
): ThreadSubagentBarSummary {
  const first = rows[0];
  if (rows.length === 1 && first !== undefined) {
    return {
      title: first.title,
      statusSummary: first.statusLabel,
      tone: first.statusKind,
      elapsedAgent: first.elapsedAgent,
    };
  }
  const summary = summarizeThreadSubagentRows(rows);
  const parts: string[] = [];
  if (summary.needsUserCount > 0) {
    parts.push(
      resolve(
        msg("{count} needs you", {
          count: summary.needsUserCount,
          $context: "subagent summary bar count",
        }),
      ),
    );
  }
  if (summary.runningCount > 0) {
    parts.push(
      resolve(
        msg("{count} running", {
          count: summary.runningCount,
          $context: "subagent summary bar count",
        }),
      ),
    );
  }
  if (summary.failedCount > 0) {
    parts.push(
      resolve(
        msg("{count} failed", {
          count: summary.failedCount,
          $context: "subagent summary bar count",
        }),
      ),
    );
  }
  if (summary.completedCount > 0) {
    parts.push(
      resolve(
        msg("{count} completed", {
          count: summary.completedCount,
          $context: "subagent summary bar count",
        }),
      ),
    );
  }
  if (summary.stoppedCount > 0) {
    parts.push(
      resolve(
        msg("{count} stopped", {
          count: summary.stoppedCount,
          $context: "subagent summary bar count",
        }),
      ),
    );
  }
  const tone: ThreadSubagentDisplayStatus =
    summary.needsUserCount > 0
      ? "needs_user"
      : summary.runningCount > 0
        ? "running"
        : summary.failedCount > 0
          ? "failed"
          : (first?.statusKind ?? "completed");
  return {
    title: resolve(
      msg("{count, plural, one {{count} subagent} other {{count} subagents}}", {
        count: summary.total,
        $context: "subagent summary bar title",
      }),
    ),
    statusSummary: parts.join(" · "),
    tone,
    elapsedAgent: summary.firstActive?.elapsedAgent ?? null,
  };
}
