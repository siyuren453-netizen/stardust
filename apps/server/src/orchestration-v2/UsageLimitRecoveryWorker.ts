import {
  CommandId,
  isProviderAvailable,
  MessageId,
  type OrchestrationV2Command,
  type OrchestrationV2DomainEvent,
  type ProviderInstanceId,
  type ServerProvider,
  type ServerSettings as ServerSettingsValue,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import { routineSpan } from "@t3tools/shared/observability";
import { exhaustedUsageWindow } from "@t3tools/shared/usageLimits";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as DueHint from "../scheduling/DueHint.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import { forkParked } from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import {
  getEarlyLimitRecoveryCandidates,
  MISSING_USAGE_LIMIT_RESET_TTL_MS,
} from "./projection/ProjectionRecovery.ts";
import {
  codexQuotaPoolMembers,
  isCodexFallbackQuotaExhausted,
  makeAiGuardEgressReader,
  providerInstanceProxyPort,
} from "./providerFallback.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ThreadManagement from "./ThreadManagementService.ts";

export const MAX_OVERDUE_ARM_MS = 24 * 60 * 60 * 1000;

export function limitRecoveryCommand(
  thread: ProjectionStore.ProjectionLimitRecoveryCandidate,
  autoResume: boolean,
  nowMs: number,
  snooze = false,
  earlyWake = false,
): OrchestrationV2Command | null {
  if (
    thread.status !== "failed" ||
    thread.lastErrorClass !== "usage_limit" ||
    !thread.latestRunId ||
    thread.archivedAt !== null ||
    thread.settledOverride === "settled" ||
    thread.pendingRuntimeRequest !== null
  )
    return null;
  const anchorMs = DateTime.toEpochMillis(thread.latestRunCompletedAt ?? thread.updatedAt);
  const rawResetAt = thread.usageLimitResetAt;
  const parsedRawResetMs = rawResetAt != null ? Date.parse(rawResetAt) : Number.NaN;
  const boundedResetMs = Number.isFinite(parsedRawResetMs)
    ? parsedRawResetMs
    : anchorMs + MISSING_USAGE_LIMIT_RESET_TTL_MS;
  const effectiveResetAt =
    rawResetAt != null && Number.isFinite(parsedRawResetMs)
      ? rawResetAt
      : DateTime.formatIso(DateTime.makeUnsafe(boundedResetMs));
  // An already-expired window reported with a fresh failure cannot start a retry loop.
  if (boundedResetMs <= anchorMs) return null;
  const identity = `${thread.id}:${thread.latestRunId}:${boundedResetMs}`;
  const recovery = thread.limitRecovery;
  if (recovery?.runId !== thread.latestRunId || recovery.resetAt !== effectiveResetAt) {
    if (nowMs - boundedResetMs > MAX_OVERDUE_ARM_MS) return null;
    if (!autoResume && (!snooze || boundedResetMs <= nowMs)) return null;
    return {
      type: "thread.metadata.update",
      commandId: CommandId.make(`limit-arm:${identity}`),
      threadId: thread.id,
      limitRecovery: {
        runId: thread.latestRunId,
        resetAt: effectiveResetAt,
        autoResume,
        snooze: snooze && boundedResetMs > nowMs,
      },
    };
  }
  const snoozedUntilMs =
    thread.snoozedUntil != null ? DateTime.toEpochMillis(thread.snoozedUntil) : null;
  const autoSnoozedForLimit =
    recovery.snooze === true && snoozedUntilMs !== null && snoozedUntilMs === boundedResetMs;
  const blockedBySnooze =
    snoozedUntilMs !== null && snoozedUntilMs > nowMs && !(earlyWake && autoSnoozedForLimit);
  if (!recovery.autoResume || (!earlyWake && boundedResetMs > nowMs) || blockedBySnooze) {
    return null;
  }
  const deliveryIdentity = `${identity}:${recovery.requestId ?? "legacy"}`;
  return {
    type: "message.dispatch",
    commandId: CommandId.make(`limit-resume:${deliveryIdentity}`),
    messageId: MessageId.make(`limit-resume:${deliveryIdentity}`),
    threadId: thread.id,
    usageLimitContinuationOfRunId: thread.latestRunId,
    ...(recovery.requestId === undefined
      ? {}
      : { usageLimitRecoveryRequestId: recovery.requestId }),
    text: "Continue where you left off.",
    attachments: [],
    dispatchMode: { type: "start_immediately" },
    createdBy: "agent",
    creationSource: "server",
  };
}

function isPeerHealthyForEarlyWake(
  peer: ServerProvider,
  settings: Pick<ServerSettingsValue, "providerInstances">,
  blockedInstanceIds: ReadonlySet<ProviderInstanceId>,
  egressBlockedPorts: ReadonlySet<number>,
  nowMs: number,
): boolean {
  if (
    !peer.enabled ||
    !peer.installed ||
    peer.auth.status === "unauthenticated" ||
    !isProviderAvailable(peer) ||
    blockedInstanceIds.has(peer.instanceId)
  ) {
    return false;
  }
  const proxyPort = providerInstanceProxyPort(settings.providerInstances[peer.instanceId]);
  if (proxyPort !== null && egressBlockedPorts.has(proxyPort)) {
    return false;
  }
  if (peer.driver === "codex" && isCodexFallbackQuotaExhausted(peer, nowMs)) {
    return false;
  }
  return exhaustedUsageWindow(peer, nowMs) === undefined;
}

/**
 * Finds provider instances whose same-pool or fallback peer is currently healthy,
 * allowing armed limited threads on those instances to wake early and switch accounts.
 */
export function earlyRecoverableInstanceIds(input: {
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly settings: Pick<
    ServerSettingsValue,
    | "codexQuotaPoolEnabled"
    | "providerFallbackEnabled"
    | "providerFallbackChains"
    | "providerInstances"
  >;
  readonly blockedInstanceIds: ReadonlySet<ProviderInstanceId>;
  readonly egressBlockedPorts: ReadonlySet<number>;
  readonly nowMs: number;
}): ReadonlySet<ProviderInstanceId> {
  const recoverable = new Set<ProviderInstanceId>();
  const providerById = new Map(input.providers.map((provider) => [provider.instanceId, provider]));
  for (const source of input.providers) {
    const peerIds = new Set<ProviderInstanceId>();
    if (input.settings.codexQuotaPoolEnabled) {
      for (const memberId of codexQuotaPoolMembers(source.instanceId, input.providers)) {
        if (memberId !== source.instanceId) peerIds.add(memberId);
      }
    }
    if (input.settings.providerFallbackEnabled) {
      const visited = new Set<ProviderInstanceId>([source.instanceId]);
      const queue = [...(input.settings.providerFallbackChains[source.instanceId] ?? [])];
      for (let i = 0; i < queue.length; i++) {
        const candidateId = queue[i]!;
        if (visited.has(candidateId)) continue;
        visited.add(candidateId);
        peerIds.add(candidateId);
        queue.push(...(input.settings.providerFallbackChains[candidateId] ?? []));
      }
    }
    for (const peerId of peerIds) {
      const peer = providerById.get(peerId);
      if (
        peer !== undefined &&
        isPeerHealthyForEarlyWake(
          peer,
          input.settings,
          input.blockedInstanceIds,
          input.egressBlockedPorts,
          input.nowMs,
        )
      ) {
        recoverable.add(source.instanceId);
        break;
      }
    }
  }
  return recoverable;
}

// Events that can make a thread a candidate or change its command; streaming items cannot.
const affectsLimitRecovery = (event: OrchestrationV2DomainEvent) =>
  event.type.startsWith("thread.") ||
  event.type === "run.created" ||
  event.type === "run.updated" ||
  event.type === "runtime-request.updated" ||
  event.type.startsWith("provider-session.") ||
  (event.type === "turn-item.updated" && event.payload.type === "error");

const makeSweep = Effect.gen(function* () {
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const settings = yield* ServerSettings.ServerSettingsService;
  const registry = Option.getOrUndefined(
    yield* Effect.serviceOption(ProviderRegistry.ProviderRegistry),
  );
  const sql = Option.getOrUndefined(yield* Effect.serviceOption(SqlClient.SqlClient));
  const aiGuardEgress = yield* makeAiGuardEgressReader();
  const due = DueHint.make();
  yield* forkParked(
    Stream.runForEach(orchestrator.streamDomainEvents, (event) =>
      affectsLimitRecovery(event) ? due.invalidate : Effect.void,
    ),
  );
  yield* forkParked(Stream.runForEach(settings.streamChanges, () => due.invalidate));
  if (registry !== undefined)
    yield* forkParked(Stream.runForEach(registry.streamChanges, () => due.invalidate));
  return Effect.fn("UsageLimitRecoveryWorker.sweep", { attributes: routineSpan })(function* () {
    const now = yield* DateTime.now;
    const nowMs = DateTime.toEpochMillis(now);
    if (yield* due.isIdle(nowMs)) return;
    const readVersion = yield* due.version;
    const preferences = yield* settings.getSettings;
    const candidates = yield* projections.getLimitRecoveryCandidates({
      now,
      autoResume: preferences.autoResumeLimitedThreads,
      snooze: preferences.snoozeLimitedThreads,
    });
    const earlyCandidates: Array<ProjectionStore.ProjectionLimitRecoveryCandidate> = [];
    if (
      registry !== undefined &&
      sql !== undefined &&
      preferences.autoResumeLimitedThreads &&
      (preferences.codexQuotaPoolEnabled || preferences.providerFallbackEnabled)
    ) {
      const providers = yield* registry.getProviders;
      const allInstanceIds = providers.map((provider) => provider.instanceId);
      const recoveredAtByInstance = new Map(
        providers.flatMap((provider) => {
          const access = provider.usageLimits?.access;
          return access?.status === "allowed" ? [[provider.instanceId, access.checkedAt]] : [];
        }),
      );
      const blockedInstanceIds =
        allInstanceIds.length === 0
          ? new Set<ProviderInstanceId>()
          : yield* projections
              .getCodexQuotaPoolBlocks(allInstanceIds, now, recoveredAtByInstance)
              .pipe(Effect.orElseSucceed(() => new Set<ProviderInstanceId>()));
      const egressBlockedPorts = yield* aiGuardEgress.readBlockedPorts(nowMs);
      const recoverable = earlyRecoverableInstanceIds({
        providers,
        settings: preferences,
        blockedInstanceIds,
        egressBlockedPorts,
        nowMs,
      });
      if (recoverable.size > 0) {
        const found = yield* getEarlyLimitRecoveryCandidates(sql, {
          now,
          providerInstanceIds: [...recoverable],
        }).pipe(
          NodeSqliteClient.readOnly,
          Effect.orElseSucceed(
            () => [] as ReadonlyArray<ProjectionStore.ProjectionLimitRecoveryCandidate>,
          ),
        );
        const seen = new Set(candidates.map((candidate) => candidate.id));
        for (const candidate of found) {
          if (!seen.has(candidate.id)) earlyCandidates.push(candidate);
        }
      }
    }
    let acted = false;
    const dispatchCandidate = Effect.fnUntraced(function* (
      thread: ProjectionStore.ProjectionLimitRecoveryCandidate,
      earlyWake: boolean,
    ) {
      const command = limitRecoveryCommand(
        thread,
        preferences.autoResumeLimitedThreads,
        nowMs,
        preferences.snoozeLimitedThreads,
        earlyWake,
      );
      if (command === null) return;
      acted = true;
      yield* Effect.gen(function* () {
        if (command.type === "thread.metadata.update" && command.limitRecovery != null) {
          yield* orchestrator.autoArmLimitRecovery({
            commandId: command.commandId,
            threadId: command.threadId,
            limitRecovery: command.limitRecovery,
          });
        } else {
          yield* threads.dispatch(command);
        }
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("orchestration-v2.limit-recovery.dispatch-failed", {
            threadId: thread.id,
            cause,
          }),
        ),
      );
    });
    for (const thread of candidates) {
      yield* dispatchCandidate(thread, false);
    }
    for (const thread of earlyCandidates) {
      yield* dispatchCandidate(thread, true);
    }
    // A sweep that acted, or failed to, re-checks on the next tick.
    if (acted) return;
    const wakeAt = yield* projections.getLimitRecoveryWakeAt(now);
    yield* due.record(readVersion, wakeAt ?? Infinity, nowMs);
  });
});

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const sweep = yield* makeSweep;
    const scheduler = yield* Scheduler.Scheduler;
    yield* scheduler.register("usage-limit-recovery", sweep());
  }),
);
