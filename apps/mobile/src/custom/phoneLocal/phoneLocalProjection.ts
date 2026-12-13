import {
  AuthAdministrativeClientScopes,
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  MessageId,
  ORCHESTRATION_PROTOCOL_VERSION,
  PHONE_LOCAL_ENV_ID,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  ThreadId,
  TurnItemId,
  type AuthSessionState,
  type ChatAttachment,
  type ExecutionEnvironmentDescriptor,
  type ModelCapabilities,
  type ModelSelection,
  type OrchestrationProjectShell,
  type OrchestrationV2AppThread,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2ProjectedTurnItem,
  type OrchestrationV2Run,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2ThreadShell,
  type OrchestrationV2TurnItem,
  type ProviderInstanceConfig,
  type ProviderOptionDescriptor,
  type ServerConfig,
  type ServerProvider,
  type ServerSettings,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { msg } from "gt-react-native";

import { m } from "../../i18n/messages";
import { getNativePlatformOS } from "../nativePlatform";
import { getPhoneControlSettings } from "../phoneControl/phoneControlSettings";
import {
  getLocalProvidersSnapshot,
  type LocalMessageRecord,
  type LocalProviderRecord,
  type LocalThreadRecord,
} from "./phoneLocalDb";

export const PHONE_LOCAL_PROJECT_ID = ProjectId.make("phone-local:workspace");
export const PHONE_LOCAL_ENVIRONMENT_ID = EnvironmentId.make(PHONE_LOCAL_ENV_ID);
export const PHONE_LOCAL_WORKSPACE_ROOT = "/glimmer-local-workspace";

const LOCAL_PROVIDER_DRIVER = ProviderDriverKind.make("customApi");
export const FALLBACK_INSTANCE_ID = ProviderInstanceId.make("phone_local");
export const FALLBACK_MODEL_SLUG = "phone-local-unconfigured";

function buildPhoneLocalModelCapabilities(): ModelCapabilities {
  const reasoningDescriptor: ProviderOptionDescriptor = {
    id: "reasoningEffort",
    label: m(msg("Reasoning effort")),
    description: m(msg("Controls thinking depth for models that support reasoning effort.")),
    type: "select",
    currentValue: "medium",
    role: "reasoning",
    options: [
      { id: "off", label: m(msg("Off")) },
      { id: "low", label: m(msg("Low")) },
      { id: "medium", label: m(msg("Medium")), isDefault: true },
      { id: "high", label: m(msg("High")) },
      { id: "max", label: m(msg("Max")) },
    ],
  };
  return {
    optionDescriptors: [reasoningDescriptor],
  };
}

export interface QueuedLocalDispatch {
  readonly messageId: MessageId;
  readonly text: string;
  readonly attachments: ReadonlyArray<ChatAttachment>;
  readonly modelSelection?: ModelSelection | undefined;
}

export interface ThreadRuntimeState {
  thread: OrchestrationV2AppThread;
  runs: OrchestrationV2Run[];
  messages: OrchestrationV2ConversationMessage[];
  turnItems: OrchestrationV2TurnItem[];
  queuedDispatches: QueuedLocalDispatch[];
  queueHeld?: boolean;
  queueWriting?: boolean;
  deleting?: boolean;
  nextItemOrdinal: number;
  nextRunOrdinal: number;
  nextMessageSequence: number;
  activeRunId: RunId | null;
  latestRunId: RunId | null;
  abortController: AbortController | null;
  userStopped: boolean;
  lastError: string | null;
  sequence: number;
}

export function toLocalProviderInstanceId(providerId: string): ProviderInstanceId {
  const cleaned = providerId.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 56) || "default";
  return ProviderInstanceId.make(`local_${cleaned}`);
}

export function toUtc(iso?: string): DateTime.Utc {
  if (!iso) return DateTime.nowUnsafe();
  try {
    return DateTime.makeUnsafe(iso);
  } catch {
    return DateTime.nowUnsafe();
  }
}

export function utcToIso(value: DateTime.Utc): string {
  return DateTime.formatIso(value);
}

export function deriveTitleFromPrompt(text: string, fallback: string): string {
  const firstLine = text
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  if (!firstLine) return fallback;
  return firstLine.length > 36 ? `${firstLine.slice(0, 36)}…` : firstLine;
}

function resolvePlatformOs(): "darwin" | "linux" | "windows" | "unknown" {
  try {
    const os = getNativePlatformOS();
    if (os === "ios") return "darwin";
    if (os === "android") return "linux";
    return "unknown";
  } catch {
    return "unknown";
  }
}

export function buildServerProviders(
  records: ReadonlyArray<LocalProviderRecord>,
): ReadonlyArray<ServerProvider> {
  const checkedAt = new Date().toISOString();
  const enabledProviders = records.filter((record) => record.enabled);
  return enabledProviders.map((record): ServerProvider => {
    const instanceId = toLocalProviderInstanceId(record.id);
    const displayName = record.name.trim() || "Local API";
    const endpoint = record.baseUrl.trim();
    const cleanedModels = record.models
      .map((slug) => slug.trim())
      .filter((slug) => slug.length > 0);
    const modelCapabilities = buildPhoneLocalModelCapabilities();
    const models = cleanedModels.map((slug, index) => ({
      slug,
      name: slug,
      isCustom: true,
      ...(index === 0 ? { isDefault: true } : {}),
      capabilities: modelCapabilities,
    }));
    return {
      instanceId,
      driver: LOCAL_PROVIDER_DRIVER,
      displayName,
      badgeLabel: m(msg("Local")),
      enabled: true,
      installed: true,
      version: "1.0.0",
      status: models.length > 0 ? "ready" : "warning",
      auth: {
        status: record.hasApiKey || record.protocol === "ollama" ? "authenticated" : "unknown",
        type: "customEndpoint",
        label: displayName,
        ...(endpoint.length > 0 ? { endpoint } : {}),
      },
      checkedAt,
      ...(models.length === 0 ? { message: m(msg("Add or scan model IDs in Settings")) } : {}),
      models,
      slashCommands: [],
      skills: [],
    };
  });
}

export function resolveDefaultModelSelection(
  providers: ReadonlyArray<ServerProvider>,
): ModelSelection | null {
  for (const provider of providers) {
    const firstModel = provider.models[0];
    if (firstModel) {
      return {
        instanceId: provider.instanceId,
        model: firstModel.slug,
      };
    }
  }
  return null;
}

export function buildPhoneLocalServerSettings(
  records: ReadonlyArray<LocalProviderRecord> = getLocalProvidersSnapshot(),
): ServerSettings {
  const providers = buildServerProviders(records);
  const providerInstances: Record<ProviderInstanceId, ProviderInstanceConfig> = {};
  const providerOrder: ProviderInstanceId[] = [];
  for (const record of records) {
    const instanceId = toLocalProviderInstanceId(record.id);
    const displayName = record.name.trim();
    providerInstances[instanceId] = {
      driver: LOCAL_PROVIDER_DRIVER,
      ...(displayName.length > 0 ? { displayName } : {}),
      enabled: record.enabled,
      config: {
        enabled: record.enabled,
        protocol: record.protocol,
        baseUrl: record.baseUrl,
        models: [...record.models],
      },
    };
    providerOrder.push(instanceId);
  }
  return {
    ...DEFAULT_SERVER_SETTINGS,
    providerInstances,
    providerOrder,
    defaultModelSelection: resolveDefaultModelSelection(providers),
  };
}

export function buildPhoneLocalEnvironmentDescriptor(): ExecutionEnvironmentDescriptor {
  const settings = getPhoneControlSettings();
  return {
    environmentId: PHONE_LOCAL_ENVIRONMENT_ID,
    label: settings.deviceLabel.trim() || m(msg("Phone Local")),
    platform: {
      os: resolvePlatformOs(),
      arch: "arm64",
      machine: "phone",
    },
    serverVersion: "0.0.0-phone-local",
    orchestrationProtocolVersion: ORCHESTRATION_PROTOCOL_VERSION,
    databaseMigration: 1,
    capabilities: {
      repositoryIdentity: false,
      connectionProbe: true,
      threadStop: true,
      threadForceStop: true,
      threadPinning: true,
      threadVisitedTracking: true,
      threadArchiveSafety: true,
      threadSettlement: true,
    },
  };
}

export function buildPhoneLocalAuthSession(): AuthSessionState {
  const scopes = [...AuthAdministrativeClientScopes];
  return {
    authenticated: true,
    auth: {
      policy: "unsafe-no-auth",
      bootstrapMethods: ["one-time-token"],
      sessionMethods: ["bearer-access-token"],
      sessionCookieName: "t3_phone_local",
    },
    scopes,
    permissions: scopes,
    sessionMethod: "bearer-access-token",
    sessionId: "phone-local-session" as AuthSessionState["sessionId"],
  };
}

export function buildPhoneLocalServerConfig(): ServerConfig {
  const records = getLocalProvidersSnapshot();
  const providers = buildServerProviders(records);
  const settings = buildPhoneLocalServerSettings(records);
  const nowIso = new Date().toISOString();
  return {
    environment: buildPhoneLocalEnvironmentDescriptor(),
    auth: buildPhoneLocalAuthSession().auth,
    cwd: PHONE_LOCAL_WORKSPACE_ROOT,
    hostname: getPhoneControlSettings().deviceLabel.trim() || m(msg("Phone Local")),
    keybindingsConfigPath: `${PHONE_LOCAL_WORKSPACE_ROOT}/keybindings.json`,
    keybindings: [],
    issues: [],
    providers,
    availableEditors: [],
    observability: {
      logsDirectoryPath: `${PHONE_LOCAL_WORKSPACE_ROOT}/logs`,
      localTracingEnabled: false,
      otlpTracesEnabled: false,
      otlpMetricsEnabled: false,
      otlpLogsEnabled: false,
    },
    settings,
    shellResumeCompletionMarker: true,
    threadResumeCompletionMarker: true,
    serverTime: nowIso,
  };
}

export function buildPhoneLocalProject(): OrchestrationProjectShell {
  const providers = buildServerProviders(getLocalProvidersSnapshot());
  const nowIso = new Date().toISOString();
  return {
    id: PHONE_LOCAL_PROJECT_ID,
    title: m(msg("Phone Local")),
    hasCustomTitle: true,
    workspaceRoot: PHONE_LOCAL_WORKSPACE_ROOT,
    defaultModelSelection: resolveDefaultModelSelection(providers),
    scripts: [],
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export function buildVisibleTurnItems(
  threadId: ThreadId,
  items: ReadonlyArray<OrchestrationV2TurnItem>,
): ReadonlyArray<OrchestrationV2ProjectedTurnItem> {
  return items.map((item, position) => ({
    position,
    visibility: "local" as const,
    sourceThreadId: threadId,
    sourceItemId: item.id,
    item,
  }));
}

export function localQueueRunId(entry: QueuedLocalDispatch): RunId {
  return RunId.make(`local_queue_${entry.messageId}`);
}

export function buildThreadProjection(state: ThreadRuntimeState): OrchestrationV2ThreadProjection {
  // Pending work is visible in the normal queue UI but is not provider context.
  const runs = [...state.runs];
  const messages = [...state.messages];
  for (const [index, entry] of state.queuedDispatches.entries()) {
    const selection = entry.modelSelection ?? state.thread.modelSelection;
    const runId = localQueueRunId(entry);
    runs.push({
      id: runId,
      threadId: state.thread.id,
      ordinal: state.nextRunOrdinal + index,
      modelSelection: selection,
      providerInstanceId: selection.instanceId,
      providerThreadId: null,
      userMessageId: entry.messageId,
      rootNodeId: null,
      activeAttemptId: null,
      status: "queued",
      queuePosition: index + 1,
      queueHeld: state.queueHeld === true,
      requestedAt: state.thread.updatedAt,
      startedAt: null,
      completedAt: null,
      checkpointId: null,
      contextHandoffId: null,
    });
    messages.push({
      id: entry.messageId,
      createdBy: "user",
      creationSource: "mobile",
      threadId: state.thread.id,
      runId,
      nodeId: null,
      role: "user",
      text: entry.text,
      attachments: [...entry.attachments],
      streaming: false,
      createdAt: state.thread.updatedAt,
      updatedAt: state.thread.updatedAt,
    });
  }
  return {
    thread: state.thread,
    runs,
    attempts: [],
    nodes: [],
    subagents: [],
    providerSessions: [],
    providerThreads: [],
    providerTurns: [],
    runtimeRequests: [],
    messages,
    plans: [],
    turnItems: [...state.turnItems],
    checkpointScopes: [],
    checkpoints: [],
    contextHandoffs: [],
    contextTransfers: [],
    visibleTurnItems: buildVisibleTurnItems(state.thread.id, state.turnItems),
    updatedAt: state.thread.updatedAt,
  };
}

export function buildThreadShell(state: ThreadRuntimeState): OrchestrationV2ThreadShell {
  const latestRun = state.runs.at(-1) ?? null;
  const activeRun =
    state.activeRunId !== null
      ? (state.runs.find((run) => run.id === state.activeRunId) ?? null)
      : null;
  const latestVisibleMsg = [...state.messages]
    .reverse()
    .find((entry) => entry.role === "assistant" || entry.role === "user");
  const latestUserMsg = [...state.messages].reverse().find((entry) => entry.role === "user");

  return {
    createdBy: state.thread.createdBy,
    creationSource: state.thread.creationSource,
    id: state.thread.id,
    projectId: state.thread.projectId,
    title: state.thread.title,
    providerInstanceId: state.thread.providerInstanceId,
    modelSelection: state.thread.modelSelection,
    runtimeMode: state.thread.runtimeMode,
    interactionMode: state.thread.interactionMode,
    branch: state.thread.branch,
    worktreePath: state.thread.worktreePath,
    lineage: state.thread.lineage,
    forkedFrom: state.thread.forkedFrom,
    activeProviderThreadId: null,
    latestRunId: state.latestRunId,
    ...(latestRun ? { latestRunRequestedAt: latestRun.requestedAt } : {}),
    ...(latestRun?.startedAt ? { latestRunStartedAt: latestRun.startedAt } : {}),
    ...(latestRun?.completedAt ? { latestRunCompletedAt: latestRun.completedAt } : {}),
    activeRunId: state.activeRunId,
    ...(activeRun?.startedAt ? { activityRunStartedAt: activeRun.startedAt } : {}),
    ...(activeRun &&
    (activeRun.status === "preparing" ||
      activeRun.status === "starting" ||
      activeRun.status === "running" ||
      activeRun.status === "waiting")
      ? { activityRunStatus: activeRun.status }
      : {}),
    status: latestRun ? latestRun.status : "idle",
    ...(state.lastError ? { lastError: state.lastError } : {}),
    pendingRuntimeRequest: null,
    latestVisibleMessage: latestVisibleMsg
      ? {
          id: latestVisibleMsg.id,
          role: latestVisibleMsg.role,
          text: latestVisibleMsg.text,
          updatedAt: latestVisibleMsg.updatedAt,
        }
      : null,
    latestUserMessageAt: latestUserMsg ? latestUserMsg.createdAt : null,
    ...(latestUserMsg ? { latestUserAuthoredMessageAt: latestUserMsg.createdAt } : {}),
    hasActionableProposedPlan: false,
    pendingBackgroundTasks: [],
    providerInstanceHistory: [state.thread.providerInstanceId],
    itemCount: state.turnItems.length,
    visibleItemCount: state.turnItems.length,
    createdAt: state.thread.createdAt,
    updatedAt: state.thread.updatedAt,
    archivedAt: state.thread.archivedAt,
    settledOverride: state.thread.settledOverride,
    settledAt: state.thread.settledAt,
    ...(state.thread.pinnedAt !== undefined ? { pinnedAt: state.thread.pinnedAt } : {}),
    ...(state.thread.lastVisitedAt !== undefined
      ? { lastVisitedAt: state.thread.lastVisitedAt }
      : {}),
    deletedAt: state.thread.deletedAt,
  };
}

export function hydrateThreadFromDb(
  record: LocalThreadRecord,
  dbMessages: ReadonlyArray<LocalMessageRecord>,
  sequence: number,
): ThreadRuntimeState {
  const threadId = ThreadId.make(record.id);
  const defaultSel = resolveDefaultModelSelection(
    buildServerProviders(getLocalProvidersSnapshot()),
  );
  const modelSelection: ModelSelection = record.modelSelection ??
    defaultSel ?? {
      instanceId: FALLBACK_INSTANCE_ID,
      model: FALLBACK_MODEL_SLUG,
    };
  const createdAt = toUtc(record.createdAt);
  const updatedAt = toUtc(record.updatedAt);
  const archivedAt = record.archivedAt ? toUtc(record.archivedAt) : null;
  const thread: OrchestrationV2AppThread = {
    createdBy: "user",
    creationSource: "mobile",
    id: threadId,
    projectId: PHONE_LOCAL_PROJECT_ID,
    title: record.title.trim() || m(msg("Phone Local Chat")),
    providerInstanceId: modelSelection.instanceId,
    modelSelection,
    runtimeMode: record.runtimeMode ?? "full-access",
    interactionMode: record.interactionMode ?? "default",
    branch: null,
    worktreePath: null,
    activeProviderThreadId: null,
    lineage: {
      parentThreadId: null,
      relationshipToParent: null,
      rootThreadId: threadId,
    },
    forkedFrom: null,
    createdAt,
    updatedAt,
    archivedAt,
    settledOverride: null,
    settledAt: null,
    pinnedAt: record.pinned ? updatedAt : null,
    lastVisitedAt: updatedAt,
    deletedAt: null,
  };

  const runs: OrchestrationV2Run[] = [];
  const messages: OrchestrationV2ConversationMessage[] = [];
  const turnItems: OrchestrationV2TurnItem[] = [];
  let ordinal = 0;

  type SyntheticRun = {
    readonly id: RunId;
    readonly ordinal: number;
    readonly userMessageId: MessageId;
    readonly requestedAt: DateTime.Utc;
    readonly startedAt: DateTime.Utc;
    completedAt: DateTime.Utc;
    status: "completed" | "failed" | "interrupted";
  };
  let currentRun: SyntheticRun | null = null;

  const finalizeCurrentRun = (active: SyntheticRun | null) => {
    if (!active) return;
    runs.push({
      id: active.id,
      threadId,
      ordinal: active.ordinal,
      providerInstanceId: modelSelection.instanceId,
      modelSelection,
      providerThreadId: null,
      userMessageId: active.userMessageId,
      rootNodeId: null,
      activeAttemptId: null,
      status: active.status,
      requestedAt: active.requestedAt,
      startedAt: active.startedAt,
      completedAt: active.completedAt,
      checkpointId: null,
      contextHandoffId: null,
    });
  };

  const makeSyntheticRun = (userMessageId: MessageId, ts: DateTime.Utc): SyntheticRun => {
    const runOrdinal = runs.length + 1;
    return {
      id: RunId.make(`local_run_${record.id}_${runOrdinal}`),
      ordinal: runOrdinal,
      userMessageId,
      requestedAt: ts,
      startedAt: ts,
      completedAt: ts,
      status: "completed",
    };
  };

  const normalizeItemStatus = (
    status: string | undefined,
  ): "completed" | "failed" | "interrupted" => {
    if (status === "failed") return "failed";
    if (status === "interrupted") return "interrupted";
    return "completed";
  };

  let maxSequence = 0;

  for (const row of dbMessages) {
    if (row.sequence > maxSequence) {
      maxSequence = row.sequence;
    }
    const msgId = MessageId.make(row.id);
    const ts = toUtc(row.createdAt);
    const restoredAttachments = row.attachments ? [...row.attachments] : [];
    let rowRunId: RunId | null;
    if (row.role === "user") {
      finalizeCurrentRun(currentRun);
      currentRun = makeSyntheticRun(msgId, ts);
      rowRunId = currentRun.id;
    } else if (row.role === "assistant") {
      if (currentRun === null) {
        currentRun = makeSyntheticRun(msgId, ts);
      } else {
        currentRun.completedAt = ts;
      }
      rowRunId = currentRun.id;
    } else {
      rowRunId = currentRun?.id ?? null;
    }

    if (row.role === "user") {
      messages.push({
        createdBy: "user",
        creationSource: "mobile",
        id: msgId,
        threadId,
        runId: rowRunId,
        nodeId: null,
        role: "user",
        text: row.text,
        attachments: restoredAttachments,
        streaming: false,
        createdAt: ts,
        updatedAt: ts,
      });
      turnItems.push({
        id: TurnItemId.make(`item_u_${row.id}`),
        threadId,
        runId: rowRunId,
        nodeId: null,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: ordinal++,
        status: "completed",
        title: null,
        startedAt: ts,
        completedAt: ts,
        updatedAt: ts,
        createdBy: "user",
        creationSource: "mobile",
        type: "user_message",
        messageId: msgId,
        inputIntent: "turn_start",
        text: row.text,
        attachments: restoredAttachments,
      });
    } else if (row.role === "assistant") {
      if (row.segments && row.segments.length > 0) {
        let lastSegStatus: "completed" | "failed" | "interrupted" = "completed";
        for (let segIndex = 0; segIndex < row.segments.length; segIndex += 1) {
          const seg = row.segments[segIndex]!;
          const segTs = seg.createdAt ? toUtc(seg.createdAt) : ts;
          const segStatus = normalizeItemStatus(seg.status);
          lastSegStatus = segStatus;

          if (seg.reasoning.trim().length > 0) {
            turnItems.push({
              id: TurnItemId.make(`item_r_${row.id}_${segIndex}`),
              threadId,
              runId: rowRunId,
              nodeId: null,
              providerThreadId: null,
              providerTurnId: null,
              nativeItemRef: null,
              parentItemId: null,
              ordinal: ordinal++,
              status: segStatus,
              title: null,
              startedAt: segTs,
              completedAt: segTs,
              updatedAt: segTs,
              type: "reasoning",
              text: seg.reasoning,
              streaming: false,
            });
          }

          if (seg.text.length > 0) {
            const segMsgId = MessageId.make(
              seg.messageId && seg.messageId.trim().length > 0
                ? seg.messageId
                : segIndex === 0
                  ? row.id
                  : `${row.id}_seg_${segIndex}`,
            );
            const segPhase =
              seg.phase ?? (seg.toolCalls.length > 0 ? "commentary" : "final_answer");
            messages.push({
              createdBy: "agent",
              creationSource: "mobile",
              id: segMsgId,
              threadId,
              runId: rowRunId,
              nodeId: null,
              role: "assistant",
              text: seg.text,
              attachments: [],
              streaming: false,
              createdAt: segTs,
              updatedAt: segTs,
            });
            turnItems.push({
              id: TurnItemId.make(`item_a_${row.id}_${segIndex}`),
              threadId,
              runId: rowRunId,
              nodeId: null,
              providerThreadId: null,
              providerTurnId: null,
              nativeItemRef: null,
              parentItemId: null,
              ordinal: ordinal++,
              status: segStatus,
              title: null,
              startedAt: segTs,
              completedAt: segTs,
              updatedAt: segTs,
              type: "assistant_message",
              phase: segPhase,
              messageId: segMsgId,
              text: seg.text,
              streaming: false,
            });
          }

          for (const tc of seg.toolCalls) {
            const tcStart = toUtc(tc.startedAt);
            const tcEnd = tc.completedAt ? toUtc(tc.completedAt) : segTs;
            turnItems.push({
              id: TurnItemId.make(`item_t_${tc.id}`),
              threadId,
              runId: rowRunId,
              nodeId: null,
              providerThreadId: null,
              providerTurnId: null,
              nativeItemRef: null,
              parentItemId: null,
              ordinal: ordinal++,
              status: normalizeItemStatus(tc.status),
              title: tc.name,
              startedAt: tcStart,
              completedAt: tcEnd,
              updatedAt: tcEnd,
              type: "dynamic_tool",
              toolName: tc.name,
              input: tc.input,
              ...(tc.output !== undefined ? { output: tc.output } : {}),
            });
          }
        }
        if (currentRun) {
          currentRun.status = lastSegStatus;
        }
      } else {
        // Legacy single-row record without segments: preserve historical reasoning -> toolCalls -> text order.
        messages.push({
          createdBy: "agent",
          creationSource: "mobile",
          id: msgId,
          threadId,
          runId: rowRunId,
          nodeId: null,
          role: "assistant",
          text: row.text,
          attachments: restoredAttachments,
          streaming: false,
          createdAt: ts,
          updatedAt: ts,
        });
        if (row.reasoning.trim().length > 0) {
          turnItems.push({
            id: TurnItemId.make(`item_r_${row.id}`),
            threadId,
            runId: rowRunId,
            nodeId: null,
            providerThreadId: null,
            providerTurnId: null,
            nativeItemRef: null,
            parentItemId: null,
            ordinal: ordinal++,
            status: "completed",
            title: null,
            startedAt: ts,
            completedAt: ts,
            updatedAt: ts,
            type: "reasoning",
            text: row.reasoning,
            streaming: false,
          });
        }
        for (const tc of row.toolCalls) {
          const tcStart = toUtc(tc.startedAt);
          const tcEnd = tc.completedAt ? toUtc(tc.completedAt) : ts;
          turnItems.push({
            id: TurnItemId.make(`item_t_${tc.id}`),
            threadId,
            runId: rowRunId,
            nodeId: null,
            providerThreadId: null,
            providerTurnId: null,
            nativeItemRef: null,
            parentItemId: null,
            ordinal: ordinal++,
            status: normalizeItemStatus(tc.status),
            title: tc.name,
            startedAt: tcStart,
            completedAt: tcEnd,
            updatedAt: tcEnd,
            type: "dynamic_tool",
            toolName: tc.name,
            input: tc.input,
            ...(tc.output !== undefined ? { output: tc.output } : {}),
          });
        }
        if (row.text.length > 0) {
          turnItems.push({
            id: TurnItemId.make(`item_a_${row.id}`),
            threadId,
            runId: rowRunId,
            nodeId: null,
            providerThreadId: null,
            providerTurnId: null,
            nativeItemRef: null,
            parentItemId: null,
            ordinal: ordinal++,
            status: "completed",
            title: null,
            startedAt: ts,
            completedAt: ts,
            updatedAt: ts,
            type: "assistant_message",
            phase: "final_answer",
            messageId: msgId,
            text: row.text,
            streaming: false,
          });
        }
      }
    } else {
      messages.push({
        createdBy: "agent",
        creationSource: "mobile",
        id: msgId,
        threadId,
        runId: rowRunId,
        nodeId: null,
        role: row.role,
        text: row.text,
        attachments: restoredAttachments,
        streaming: false,
        createdAt: ts,
        updatedAt: ts,
      });
    }
  }

  finalizeCurrentRun(currentRun);

  return {
    thread,
    runs,
    messages,
    turnItems,
    queuedDispatches: [],
    nextItemOrdinal: ordinal,
    nextRunOrdinal: runs.length + 1,
    nextMessageSequence: maxSequence + 1,
    activeRunId: null,
    latestRunId: runs.at(-1)?.id ?? null,
    abortController: null,
    userStopped: false,
    lastError: null,
    sequence,
  };
}
