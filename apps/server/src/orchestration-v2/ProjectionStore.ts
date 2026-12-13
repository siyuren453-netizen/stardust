import * as Context from "effect/Context";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import { makeProjectionWriter } from "./projection/ProjectionWriter.ts";
import { makeProjectionShellReads } from "./projection/ProjectionShellReads.ts";
import { makeProjectionControls } from "./projection/ProjectionControls.ts";
import { makeProjectionRecovery } from "./projection/ProjectionRecovery.ts";
import { makeProjectionThreadReads } from "./projection/ProjectionThreadReads.ts";
import { makeProjectionSql } from "./projection/ProjectionSql.ts";
import { makeProjectionRecords } from "./projection/ProjectionRecords.ts";
import { makeProjectionTimeline } from "./projection/ProjectionTimeline.ts";
import { makeProjectionAttachments } from "./projection/ProjectionAttachments.ts";
import type { ProjectionStoreV2Shape } from "./projection/ProjectionStoreTypes.ts";

export {
  ProjectionStoreApplyEventError,
  ProjectionStoreSetupError,
  ProjectionStoreThreadNotFoundError,
  ProjectionStoreReadError,
  ProjectionStoreV2Error,
} from "./projection/ProjectionErrors.ts";
export {
  type ProjectionRecoveryKind,
  type ProjectionLimitRecoveryCandidate,
  type ProjectionThreadPullRequests,
  type ProjectionSettlementCandidate,
  type ProjectionCheckpointContext,
  type ProjectionCheckpointCaptureContext,
  type ProjectionCheckpointRollbackContext,
  type ProjectionProviderControlContext,
  type ProjectionProviderControlTarget,
  type ProjectionRuntimeRecoveryState,
  type ProjectionPendingUserInputs,
  type ProjectionThreadProviderContext,
  type ProjectionRuntimeResponseContext,
  type ProjectionRecordFilter,
  type ProjectionRecordField,
  type ProjectionRecords,
  type ProjectionTimelinePageOptions,
  type ProjectionTimelinePage,
  type ShellSnapshotOptions,
  type ActiveShellIndexEntry,
  type ActiveThreadListEntry,
  type OlderSettledThreadsQuery,
  type OlderSettledThreadsListing,
  type ProjectionStoreV2Shape,
  type ProviderBatchProjection,
  ProviderBatchProjectionState,
  writeThreadTouches,
  ORCHESTRATION_V2_PROJECTION_SCHEMA_VERSION,
} from "./projection/ProjectionStoreTypes.ts";
export { emptyProjection, applyToProjection } from "./projection/ProjectionReducer.ts";
export {
  type AgentAwarenessThread,
  encodeSubagentPayload,
  encodeProviderThreadPayload,
  encodeTurnItemPayload,
} from "./projection/ProjectionPayloads.ts";
export { forkInheritedRunOrdinals } from "./projection/ProjectionVisibility.ts";
export { threadShellFromProjection } from "./projection/ProjectionShell.ts";

export class ProjectionStoreV2 extends Context.Service<ProjectionStoreV2, ProjectionStoreV2Shape>()(
  "t3/orchestration-v2/ProjectionStore/ProjectionStoreV2",
) {}

export const layer: Layer.Layer<ProjectionStoreV2, never, SqlClient.SqlClient> = Layer.effect(
  ProjectionStoreV2,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const projectionSql = makeProjectionSql(sql);
    const {
      getAgentAwarenessSnapshot,
      getShellSnapshot,
      getPullRequestSnapshot,
      listActiveSubagentThreadIds,
      countThreads,
      listActiveShellIndex,
      listActiveThreads,
      readShellSnapshot,
      listOlderSettledThreads,
      getThreadShell,
      findGuestShareThreadId,
      getSettlementCandidates,
      getThreadsWithPullRequests,
      getThreadTitles,
      getThreadLinkMetadata,
      getThreadWorktreePaths,
      getOpenRemoteDelegatedTasks,
    } = makeProjectionShellReads(sql, projectionSql);
    const { getThreadRecords, readProjection } = makeProjectionRecords(sql, projectionSql);
    const {
      getThread,
      listAssistantThreads,
      hasActiveAssistantPreset,
      findThread,
      getRunningTurnContext,
      getThreadProviderContext,
      getRuntimeResponseContext,
      getCheckpointContext,
      getCheckpointCaptureContext,
      getCheckpointRollbackContext,
      getRunMessage,
      getDelegatedChildControls,
      getRun,
      canStartQueuedRun,
      getHeldQueuedRuns,
      getPendingNativeUserInputs,
      hasUnpairedRunInterruptRequest,
      hasRunInterruptRequest,
      isNodeStored,
      getMessageCount,
      getTranscriptByteFloor,
      getSubagentCount,
      getRunCount,
      listAppOwnedChildThreadIds,
      hasPendingDelegatedCompletion,
      getNextTurnItemOrdinal,
      getTurnItem,
      getRuntimeRequest,
      getPlan,
      getProviderControlContext,
    } = makeProjectionControls(sql, projectionSql.nodesOwningProviderThreads, getThreadRecords);
    const {
      getThreadProjection,
      getTurnStartContext,
      getTurnStartHistory,
      getRuntimeRecoveryProjection,
      getCodexQuotaPoolBlocks,
      getLimitRecoveryCandidates,
      getLimitRecoveryWakeAt,
      getRecoveryThreadIds,
      getUnreadableThreadIds,
    } = makeProjectionRecovery(sql, projectionSql.LIVE_NODES_INDEX, getThread, readProjection);
    const {
      getRunProviderRecords,
      getRunCardRecords,
      getMessagesById,
      getArchiveBlockReason,
      listArchiveDescendantThreadIds,
      getThreadSnapshot,
    } = makeProjectionThreadReads(sql, getThreadRecords, getThreadProjection);
    const { getThreadAttachmentIds } = makeProjectionAttachments(sql);
    const {
      getThreadSnapshotWindow,
      getTimelinePage,
      getThreadHistoryPage,
      searchThread,
      searchThreadStream,
      invalidateTimeline,
    } = yield* makeProjectionTimeline(
      sql,
      getThreadRecords,
      projectionSql.getForkSourceRunIds,
      projectionSql.CONVERSATION_INDEX_EXCLUDED_TYPES,
      readProjection,
    );
    const { apply } = makeProjectionWriter(sql, getThread, invalidateTimeline);

    const readOnReader =
      <Args extends ReadonlyArray<unknown>, A, E, R>(
        method: (...args: Args) => Effect.Effect<A, E, R>,
      ) =>
      (...args: Args): Effect.Effect<A, E, R> =>
        method(...args).pipe(NodeSqliteClient.readOnly);

    return {
      apply,
      getAgentAwarenessSnapshot: readOnReader(getAgentAwarenessSnapshot),
      getShellSnapshot: readOnReader(getShellSnapshot),
      getPullRequestSnapshot: readOnReader(getPullRequestSnapshot),
      listActiveSubagentThreadIds: readOnReader(listActiveSubagentThreadIds),
      countThreads: readOnReader(countThreads),
      listActiveShellIndex: readOnReader(listActiveShellIndex),
      listActiveThreads: readOnReader(listActiveThreads),
      listAssistantThreads: readOnReader(listAssistantThreads),
      hasActiveAssistantPreset: readOnReader(hasActiveAssistantPreset),
      readShellSnapshot: readOnReader(readShellSnapshot),
      listOlderSettledThreads: readOnReader(listOlderSettledThreads),
      getThreadShell: readOnReader(getThreadShell),
      findGuestShareThreadId: readOnReader(findGuestShareThreadId),
      getThread: readOnReader(getThread),
      findThread: readOnReader(findThread),
      getSettlementCandidates: readOnReader(getSettlementCandidates),
      getThreadsWithPullRequests: readOnReader(getThreadsWithPullRequests),
      getThreadTitles: readOnReader(getThreadTitles),
      getThreadLinkMetadata: readOnReader(getThreadLinkMetadata),
      getThreadWorktreePaths: readOnReader(getThreadWorktreePaths),
      getOpenRemoteDelegatedTasks: getOpenRemoteDelegatedTasks.pipe(NodeSqliteClient.readOnly),
      getThreadProjection: readOnReader(getThreadProjection),
      getTurnStartContext: readOnReader(getTurnStartContext),
      getTurnStartHistory: readOnReader(getTurnStartHistory),
      getRuntimeRecoveryProjection: readOnReader(getRuntimeRecoveryProjection),
      getRunningTurnContext: readOnReader(getRunningTurnContext),
      getThreadProviderContext: readOnReader(getThreadProviderContext),
      getRuntimeResponseContext: readOnReader(getRuntimeResponseContext),
      getCheckpointContext: readOnReader(getCheckpointContext),
      getCheckpointCaptureContext: readOnReader(getCheckpointCaptureContext),
      getCheckpointRollbackContext: readOnReader(getCheckpointRollbackContext),
      getRunMessage: readOnReader(getRunMessage),
      getDelegatedChildControls: readOnReader(getDelegatedChildControls),
      getRun: readOnReader(getRun),
      canStartQueuedRun: readOnReader(canStartQueuedRun),
      getHeldQueuedRuns: readOnReader(getHeldQueuedRuns),
      getPendingNativeUserInputs: readOnReader(getPendingNativeUserInputs),
      hasUnpairedRunInterruptRequest: readOnReader(hasUnpairedRunInterruptRequest),
      hasRunInterruptRequest: readOnReader(hasRunInterruptRequest),
      getRunProviderRecords: readOnReader(getRunProviderRecords),
      getRunCardRecords: readOnReader(getRunCardRecords),
      isNodeStored: readOnReader(isNodeStored),
      getMessageCount: readOnReader(getMessageCount),
      getTranscriptByteFloor: readOnReader(getTranscriptByteFloor),
      getSubagentCount: readOnReader(getSubagentCount),
      getRunCount: readOnReader(getRunCount),
      listAppOwnedChildThreadIds: readOnReader(listAppOwnedChildThreadIds),
      hasPendingDelegatedCompletion: readOnReader(hasPendingDelegatedCompletion),
      getNextTurnItemOrdinal: readOnReader(getNextTurnItemOrdinal),
      getTurnItem: readOnReader(getTurnItem),
      getMessagesById: readOnReader(getMessagesById),
      getArchiveBlockReason: readOnReader(getArchiveBlockReason),
      listArchiveDescendantThreadIds: readOnReader(listArchiveDescendantThreadIds),
      getForkSourceRunIds: readOnReader(projectionSql.getForkSourceRunIds),
      getThreadRecords: (threadId, fields, filter) =>
        getThreadRecords(threadId, fields, filter).pipe(NodeSqliteClient.readOnly),
      getRuntimeRequest: readOnReader(getRuntimeRequest),
      getPlan: readOnReader(getPlan),
      getProviderControlContext: readOnReader(getProviderControlContext),
      getCodexQuotaPoolBlocks: readOnReader(getCodexQuotaPoolBlocks),
      getLimitRecoveryCandidates: readOnReader(getLimitRecoveryCandidates),
      getLimitRecoveryWakeAt: readOnReader(getLimitRecoveryWakeAt),
      getRecoveryThreadIds: readOnReader(getRecoveryThreadIds),
      getUnreadableThreadIds: readOnReader(getUnreadableThreadIds),
      getThreadSnapshot: readOnReader(getThreadSnapshot),
      getThreadSnapshotWindow: readOnReader(getThreadSnapshotWindow),
      getTimelinePage: readOnReader(getTimelinePage),
      getThreadHistoryPage: readOnReader(getThreadHistoryPage),
      searchThread: readOnReader(searchThread),
      searchThreadStream,
      getThreadAttachmentIds: readOnReader(getThreadAttachmentIds),
    } satisfies ProjectionStoreV2Shape;
  }),
);
