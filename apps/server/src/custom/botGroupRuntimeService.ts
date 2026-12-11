import {
  ChatImageAttachment,
  CommandId,
  EnvironmentId,
  MessageId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  OrchestratorMcpThreadSendResult,
  OrchestratorMcpThreadInterruptResult,
  OrchestratorMcpThreadWaitResult,
  OrchestratorMcpThreadReadResult,
} from "@t3tools/contracts";
import {
  type BotGroupRuntime,
  type GroupChatRoom,
  type GroupDelivery,
  createGroupDeliveries,
  interruptGroupRuntime,
  buildGroupDeliveryPrompt,
  type GroupRoomParticipant,
  type GroupRoomMessage,
  groupMentionMatches,
  normalizeWebGroupRoom,
  mapRemoteRecordToDiscussionRoom,
  serializeDiscussionRoomToRemoteRecord,
  GROUP_ROOM_ALL_MENTION_TOKENS,
} from "@t3tools/shared/custom/group-rooms";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Environment from "../environment/ServerEnvironment.ts";
import * as Projects from "../orchestration-v2/ProjectStore.ts";
import * as Option from "effect/Option";
import * as Threads from "../orchestration-v2/ThreadManagementService.ts";
import { DispatchModeLimit } from "../orchestration-v2/DispatchModeLimit.ts";
import * as Claims from "../orchestration-v2/AttachmentClaims.ts";
import { buildBotHomeContext } from "../orchestration-v2/assistantContext.ts";
import * as Links from "../peer/PeerLinks.ts";
import * as Peers from "../peer/PeerMcpClient.ts";
import * as Settings from "../serverSettings.ts";
import * as Homes from "./botHomeService.ts";
import * as Rooms from "./groupRoomsService.ts";

const Text = Schema.String.check(Schema.isPattern(/\S/u), Schema.isMaxLength(64000));
export const Dispatch = Schema.Struct({
  message: Text,
  continueRound: Schema.optionalKey(Schema.Boolean),
  roomUpdatedAt: Schema.optionalKey(Schema.String),
  messageId: Schema.String.check(Schema.isPattern(/\S/u), Schema.isMaxLength(128)),
  room: Schema.optionalKey(Rooms.Update.fields.rooms.value),
  maxRounds: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 6 }))),
  hostParticipantId: Schema.optionalKey(Schema.String),
  autoSummary: Schema.optionalKey(Schema.Boolean),
  attachments: Schema.optionalKey(Schema.Array(ChatImageAttachment)),
  messageAttachments: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        id: Schema.String,
        name: Schema.String,
        sizeBytes: Schema.Int,
        mimeType: Schema.String,
        previewDataUrl: Schema.optionalKey(Schema.String),
      }),
    ),
  ),
});
export const Answer = Schema.Struct({ answer: Text });
type Submission = typeof Dispatch.Type;
class RuntimeError extends Schema.TaggedError<RuntimeError>()("BotGroupRuntimeError", {
  code: Schema.Literals([
    "room_missing",
    "busy",
    "unavailable",
    "approval_timeout",
    "remote_attachments",
    "invalid_request",
    "storage",
    "request_closed",
  ]),
}) {}
const failure = (code: RuntimeError["code"]) => new RuntimeError({ code });
const approvalDeadline = Effect.timeoutOrElse({
  duration: "15 minutes",
  orElse: () => Effect.fail(failure("approval_timeout")),
});
type DeliveryInput = {
  room: GroupChatRoom;
  member: GroupRoomParticipant;
  job: GroupDelivery;
  prompt: string;
  attachments: readonly ChatImageAttachment[];
  started: (
    environmentId: EnvironmentId,
    threadId: ThreadId,
    runId: string,
  ) => Effect.Effect<void, RuntimeError>;
};
type Reply = { text: string; environmentId: string; threadId: string; runId: string };
const memberHost = (member: GroupRoomParticipant, localId: EnvironmentId) =>
  member.environmentId ??
  member.assistantRef?.environmentId ??
  member.threadRef?.environmentId ??
  localId;
export class GroupTurnDriver extends Context.Service<
  GroupTurnDriver,
  {
    localId: EnvironmentId;
    deliver: (input: DeliveryInput) => Effect.Effect<Reply, RuntimeError>;
  }
>()("t3/custom/botGroupRuntimeService/GroupTurnDriver") {}

export const driverLayer = Layer.effect(
  GroupTurnDriver,
  Effect.gen(function* () {
    const threads = yield* Threads.ThreadManagementService;
    const projects = yield* Projects.ProjectStoreV2;
    const homes = yield* Homes.BotHomeService;
    const peers = yield* Peers.PeerMcpClient;
    const links = yield* Links.PeerLinks;
    const random = yield* SecureRandom.SecureRandom;
    const settings = yield* Settings.ServerSettingsService;
    const localId = yield* (yield* Environment.ServerEnvironment).getEnvironmentId;
    const claimContext =
      yield* Effect.context<Effect.Services<ReturnType<typeof Claims.claimPendingAttachments>>>();
    const deliver = Effect.fn("BotGroupRuntimeService.deliver")(
      function* ({ room, member, job, prompt, attachments, started }: DeliveryInput) {
        const environmentId = EnvironmentId.make(memberHost(member, localId));
        const key = room.projectKey;
        const project = key.startsWith(localId + ":")
          ? ProjectId.make(key.slice(localId.length + 1))
          : undefined;
        const runtimeMode =
          room.executionMode === "readonly" || job.kind === "summary" || !project
            ? "approval-required"
            : resolveProjectSettings(yield* settings.getSettings, project).settings
                .defaultRuntimeMode;
        const limits = { runtimeMode, interactionMode: "default" as const };
        if (environmentId !== localId) {
          const target =
            member.threadRef?.environmentId === environmentId
              ? member.threadRef.threadId
              : member.assistantRef?.threadId;
          if (attachments.length > 0) return yield* failure("remote_attachments");
          if (!target || !(yield* links.enabled)) return yield* failure("unavailable");
          const threadId = ThreadId.make(target);
          const call = <S extends Schema.Decoder<unknown>>(
            tool: string,
            args: Record<string, unknown>,
            success: S,
          ) =>
            peers
              .call({ environmentId, tool, arguments: { threadId, ...args }, success, limits })
              .pipe(Effect.timeout("45 seconds"));
          return yield* Effect.acquireUseRelease(
            call(
              "t3_thread_send",
              { message: prompt, mode: "queue", clientRequestId: "group-" + job.id },
              OrchestratorMcpThreadSendResult,
            ),
            Effect.fn("BotGroupRuntimeService.waitForPeer")(function* ({ runId }) {
              yield* started(environmentId, threadId, runId);
              const waitForReply = Effect.gen(function* () {
                let waited;
                do {
                  waited = yield* call(
                    "t3_thread_wait",
                    { runId, timeoutMs: 30000 },
                    OrchestratorMcpThreadWaitResult,
                  );
                } while (waited.timedOut);
                return waited;
              });
              const waited = yield* runtimeMode === "approval-required"
                ? waitForReply.pipe(approvalDeadline)
                : waitForReply;
              if (waited.status !== "completed") return yield* failure("unavailable");
              const completedRunId = waited.runId ?? runId;
              const pieces: string[] = [];
              let cursor: number | null = Number.MAX_SAFE_INTEGER;
              while (cursor !== null) {
                const page: OrchestratorMcpThreadReadResult = yield* call(
                  "t3_thread_read",
                  { view: "messages", beforePosition: cursor, limit: 100, maxCharsPerItem: 20000 },
                  OrchestratorMcpThreadReadResult,
                );
                const texts: string[] = [];
                for (const item of page.items) {
                  if (item.runId !== completedRunId || item.type !== "assistant_message") continue;
                  let text = item.text ?? "";
                  let offset = item.nextTextOffset;
                  while (typeof offset === "number") {
                    const extra = yield* call(
                      "t3_thread_read",
                      { itemId: item.itemId, textOffset: offset, maxCharsPerItem: 20000 },
                      OrchestratorMcpThreadReadResult,
                    );
                    const chunk = extra.items[0];
                    text += chunk?.text ?? "";
                    offset =
                      chunk?.nextTextOffset && chunk.nextTextOffset > offset
                        ? chunk.nextTextOffset
                        : null;
                  }
                  texts.push(text);
                }
                pieces.unshift(...texts);
                const earlier = page.earlierPosition;
                cursor =
                  page.items.some(
                    (item) => item.runId === completedRunId && item.type === "user_message",
                  ) ||
                  typeof earlier !== "number" ||
                  earlier >= cursor
                    ? null
                    : earlier;
              }
              return { text: pieces.join("\n"), threadId, environmentId, runId: completedRunId };
            }),
            ({ runId }, exit) =>
              Exit.isSuccess(exit)
                ? Effect.void
                : call("t3_thread_interrupt", { runId }, OrchestratorMcpThreadInterruptResult).pipe(
                    Effect.ignore,
                  ),
          );
        }
        const bot = member.botId ? yield* homes.get(member.botId) : undefined;
        const assistantId =
          member.assistantRef?.threadId ?? member.assistantThreadId ?? bot?.threadId;
        const source = assistantId
          ? yield* threads.getThreadShell(ThreadId.make(assistantId))
          : null;
        if (
          assistantId &&
          (!source ||
            source.archivedAt ||
            source.deletedAt ||
            source.assistantSummary?.allowDelegation === false)
        )
          return yield* failure("unavailable");
        const projectId = project ?? source?.projectId;
        if (!projectId) return yield* failure("unavailable");
        const existing =
          member.threadRef && member.threadRef.threadId !== assistantId
            ? yield* threads.getThreadShell(ThreadId.make(member.threadRef.threadId))
            : null;
        const reusable =
          existing &&
          !existing.deletedAt &&
          !existing.archivedAt &&
          existing.projectId === projectId &&
          existing.runtimeMode === runtimeMode;
        const threadId = reusable ? existing.id : ThreadId.make(yield* random.uuidV4());
        const configuredSelection =
          member.model && member.providerInstanceId
            ? {
                instanceId: ProviderInstanceId.make(member.providerInstanceId),
                model: member.model,
                ...(member.modelOptions ? { options: member.modelOptions } : {}),
              }
            : (source?.modelSelection ?? existing?.modelSelection);
        const selection =
          configuredSelection ??
          Option.getOrNull(yield* projects.get(projectId))?.defaultModelSelection;
        if (!selection) return yield* failure("unavailable");
        if (!reusable)
          yield* threads.dispatch({
            type: "thread.create",
            threadId,
            projectId,
            commandId: CommandId.make(yield* random.uuidV4()),
            modelSelection: selection,
            title: "[" + room.name + "] " + member.name,
            ...limits,
            ...(source?.assistantSummary ? { assistantConversationOf: source.id } : {}),
            createdBy: "user",
            creationSource: "server",
            branch: null,
            worktreePath: null,
          });
        const claimed = yield* Claims.claimPendingAttachments({ threadId, attachments }).pipe(
          Effect.provide(claimContext),
        );
        const messageId = MessageId.make(job.id);
        return yield* Effect.acquireUseRelease(
          threads
            .sendToThread({
              projectId,
              threadId,
              text: bot ? buildBotHomeContext(bot) + "\n\n" + prompt : prompt,
              mode: "queue",
              attachments: claimed.attachments,
              modelSelection: selection,
              commandId: CommandId.make("group-" + job.id),
              messageId,
              createdBy: "user",
              creationSource: "server",
            })
            .pipe(Effect.provideService(DispatchModeLimit, limits)),
          Effect.fn("BotGroupRuntimeService.waitForMember")(function* ({ run }) {
            yield* started(localId, threadId, run.id);
            const waitForReply = Effect.gen(function* () {
              let waited;
              do {
                waited = yield* threads.waitForThread({
                  projectId,
                  threadId,
                  runId: run.id,
                  timeoutMs: 30000,
                });
              } while (waited.timedOut);
              return waited;
            });
            const waited = yield* runtimeMode === "approval-required"
              ? waitForReply.pipe(approvalDeadline)
              : waitForReply;
            if (waited.run?.status !== "completed") return yield* failure("unavailable");
            const { messages } = yield* threads.getThreadRecords(threadId, ["messages"], {
              messageRunIds: [waited.run.id],
              messageRoles: ["assistant"],
            });
            return {
              threadId,
              runId: waited.run.id,
              environmentId,
              text: messages.map((m) => m.text).join("\n"),
            };
          }),
          ({ run }, exit) =>
            Exit.isSuccess(exit)
              ? Effect.void
              : threads
                  .interruptThread({
                    projectId,
                    threadId,
                    runId: run.id,
                    commandId: CommandId.make("stop-" + job.id),
                  })
                  .pipe(Effect.ignore),
        );
      },
      Effect.mapError((cause) => (cause instanceof RuntimeError ? cause : failure("unavailable"))),
    );
    return GroupTurnDriver.of({ localId, deliver });
  }),
);

type RuntimeResult = Effect.Effect<BotGroupRuntime | null, RuntimeError>;
export class BotGroupRuntimeService extends Context.Service<
  BotGroupRuntimeService,
  {
    dispatch: (roomId: string, input: Submission) => RuntimeResult;
    stop: (roomId: string) => RuntimeResult;
    runtime: (roomId: string) => RuntimeResult;
    answer: (roomId: string, requestId: string, text: string) => RuntimeResult;
  }
>()("t3/custom/botGroupRuntimeService") {}

type SavedRoom = (typeof Rooms.Update.Type.rooms)[number];
type Edit = (room: GroupChatRoom, now: string) => GroupChatRoom;

export const layer = Layer.effect(
  BotGroupRuntimeService,
  Effect.gen(function* () {
    const rooms = yield* Rooms.GroupRoomsService;
    const driver = yield* GroupTurnDriver;
    const homes = yield* Homes.BotHomeService;
    const localBot = Effect.fn("BotGroupRuntimeService.localBot")(function* (
      member?: GroupRoomParticipant,
    ) {
      if (!member || memberHost(member, driver.localId) !== driver.localId) return;
      if (member.botId) return member.botId;
      const thread =
        member.assistantRef?.threadId ?? member.assistantThreadId ?? member.threadRef?.threadId;
      if (thread) return (yield* homes.byThread(thread).pipe(Effect.orElseSucceed(() => null)))?.id;
    });
    const scope = yield* Effect.scope;
    const prefix = yield* (yield* SecureRandom.SecureRandom).uuidV4();
    let sequence = 0;
    const newId = () => prefix + "-" + ++sequence;
    const { delivery, answerRequest, enqueueMentions } = createGroupDeliveries(newId);
    const gate = yield* Semaphore.make(1);
    const pendingAnswers = new Map<string, Deferred.Deferred<void>>();
    const workers = new Map<string, Fiber.Fiber<void, never>>();
    const readRoom = (record: SavedRoom) => {
      const native = !Array.isArray(record.participants) && mapRemoteRecordToDiscussionRoom(record);
      return normalizeWebGroupRoom(
        native ? serializeDiscussionRoomToRemoteRecord(native, driver.localId, record) : record,
        0,
        true,
      );
    };
    const read = rooms.read.pipe(Effect.mapError(() => failure("storage")));
    const change = Effect.fn("BotGroupRuntimeService.change")(function* (
      id: string,
      edit: Edit,
      seed?: SavedRoom,
      expectedUpdatedAt?: string,
    ) {
      while (true) {
        const before = yield* read;
        const stored = before.rooms.find((r) => r.id === id);
        if (
          stored &&
          !seed &&
          expectedUpdatedAt &&
          typeof stored.updatedAt === "string" &&
          expectedUpdatedAt > stored.updatedAt
        )
          return yield* failure("room_missing");
        const newerSeed =
          seed?.id === id &&
          typeof seed.updatedAt === "string" &&
          typeof stored?.updatedAt === "string" &&
          seed.updatedAt > stored.updatedAt &&
          readRoom(stored)?.runtime?.status !== "running";
        const mobileEdit =
          newerSeed && !seed.projectKey ? mapRemoteRecordToDiscussionRoom(seed) : null;
        const raw =
          !stored && seed
            ? { ...seed, runtime: undefined }
            : newerSeed
              ? {
                  ...stored,
                  ...(mobileEdit
                    ? serializeDiscussionRoomToRemoteRecord(mobileEdit, driver.localId, stored)
                    : seed),
                  runtime: stored?.runtime,
                }
              : stored;
        if (!raw || raw.id !== id) return yield* failure("room_missing");
        if (!stored && before.rooms.length >= 100) return yield* failure("invalid_request");
        const room = readRoom(raw);
        if (!room) return yield* failure("invalid_request");
        const now = DateTime.formatIso(yield* DateTime.now);
        const next = edit(room, now);
        if (next === room) return room;
        const updatedAt = DateTime.formatIso(
          DateTime.makeUnsafe(Math.max(Date.parse(room.updatedAt) + 1 || 0, Date.parse(now))),
        );
        const record = { ...raw, ...next, title: next.name, updatedAt };
        const native = mapRemoteRecordToDiscussionRoom({
          ...record,
          members: undefined,
          rounds: undefined,
        });
        const saved = { ...record, members: native?.members ?? [], rounds: native?.rounds ?? [] };
        const result = yield* rooms
          .update({
            expectedVersion: before.version,
            rooms: stored
              ? before.rooms.map((r) => (r.id === id ? saved : r))
              : [...before.rooms, saved],
          })
          .pipe(Effect.result);
        if (result._tag === "Success") return next;
        if (result.failure._tag !== "GroupRoomsConflict") return yield* failure("storage");
      }
    }, gate.withPermit);
    const runtime = Effect.fn("BotGroupRuntimeService.runtime")(function* (id: string) {
      const record = (yield* read).rooms.find((r) => r.id === id);
      if (!record) return yield* failure("room_missing");
      return readRoom(record)?.runtime ?? null;
    });
    const stopState = (room: GroupChatRoom): GroupChatRoom =>
      room.runtime?.status === "running" ||
      room.runtime?.peerRequests.some((r) => r.status === "pending")
        ? { ...room, runtime: interruptGroupRuntime(room.runtime) }
        : room;

    const run = Effect.fn("BotGroupRuntimeService.run")(function* (
      id: string,
      runId: string,
      input: Submission,
      initial: readonly string[],
      maxRounds: number,
    ) {
      const failed = new Set<string>();
      const asked = new Set<string>();
      let didSummary = false;
      const owned = (room: GroupChatRoom) =>
        room.runtime?.runId === runId && room.runtime.status === "running" ? room.runtime : null;
      while (true) {
        let batch: readonly GroupDelivery[] = [];
        const ready = yield* change(id, (room, now) => {
          batch = [];
          const state = owned(room);
          if (!state) return room;
          const available = room.participants.filter((m) => !m.muted && !failed.has(m.id));
          const eligible = initial.filter((memberId) => available.some((m) => m.id === memberId));
          let queue = state.queue.filter((job) => available.some((m) => m.id === job.memberId));
          let round = state.round;
          if (!queue.length) {
            const discussion = room.messages.slice(
              room.messages.findLastIndex((m) => m.role === "user") + 1,
            );
            const replies = discussion.filter(
              (m) => m.role === "assistant" && m.status === "done" && m.kind !== "summary",
            );
            const current = replies.filter((m) => m.round === round);
            if (
              round < maxRounds &&
              eligible.length > 1 &&
              !didSummary &&
              current.some((m) => !m.isPass)
            ) {
              round++;
              queue = eligible.map((memberId) => delivery(memberId, round, "turn"));
            } else {
              const substantive = replies.filter((m) => !m.isPass && m.text.trim());
              const host =
                available.find((m) => m.id === input.hostParticipantId) ??
                available.find((m) => eligible.includes(m.id));
              if (
                !didSummary &&
                host &&
                substantive.length &&
                (input.autoSummary ?? new Set(substantive.map((m) => m.participantId)).size >= 2)
              ) {
                queue = [delivery(host.id, round, "summary")];
              } else {
                const notice: GroupRoomMessage = {
                  id: newId(),
                  role: "system",
                  authorName: "",
                  text: "讨论已结束。",
                  round,
                  status: "done",
                  createdAt: now,
                  updatedAt: now,
                  discussionCompleted: true,
                };
                return {
                  ...room,
                  runtime: { ...state, status: "completed", active: [], queue: [] },
                  messages: [...room.messages, notice],
                };
              }
            }
          }
          const firstScout =
            room.scoutFirst &&
            round === 1 &&
            !room.messages
              .slice(room.messages.findLastIndex((m) => m.id === runId) + 1)
              .some((m) => m.role === "assistant");
          const firstHandoff = queue.findIndex((j) => j.kind !== "turn");
          batch =
            room.mode === "parallel" && !firstScout && firstHandoff !== 0
              ? queue.slice(0, firstHandoff < 0 ? queue.length : firstHandoff)
              : queue.slice(0, 1);
          return {
            ...room,
            runtime: { ...state, round, active: batch, queue: queue.slice(batch.length) },
          };
        });
        if (!batch.length) return;
        if (batch.some((j) => j.kind === "summary")) didSummary = true;
        yield* Effect.forEach(
          batch,
          (job) =>
            Effect.gen(function* () {
              const member = ready.participants.find((m) => m.id === job.memberId)!;
              const requestId = job.kind === "question" ? job.requestId : undefined;
              const signal = requestId ? yield* Deferred.make<void>() : undefined;
              if (requestId && signal) pendingAnswers.set(requestId, signal);
              const botId = yield* localBot(member);
              let historyStarted = false;
              const startHistory = Effect.fn("BotGroupRuntimeService.recordRunStart")(function* (
                threadId?: string,
              ) {
                if (!botId || historyStarted) return;
                yield* homes.recordRunStart(botId, {
                  id: job.id,
                  trigger: "group",
                  title: "[" + ready.name + "] " + member.name,
                  ...(threadId ? { threadId } : {}),
                  parentThreadId: member.assistantRef?.threadId ?? member.assistantThreadId ?? null,
                });
                historyStarted = true;
              });
              const task = driver
                .deliver({
                  room: ready,
                  member: botId ? { ...member, botId } : member,
                  job,
                  prompt: buildGroupDeliveryPrompt(ready, member, job),
                  started: (environmentId, threadId, sourceRunId) =>
                    change(id, (room) => {
                      const state = owned(room);
                      if (!state) return room;
                      const threadRef = { environmentId, threadId };
                      return {
                        ...room,
                        runtime: {
                          ...state,
                          active: state.active.map((j) =>
                            j.id === job.id ? { ...j, threadRef, sourceRunId } : j,
                          ),
                        },
                        participants: room.participants.map((m) =>
                          m.id === member.id ? { ...m, threadRef } : m,
                        ),
                      };
                    }).pipe(
                      Effect.andThen(startHistory(threadId)),
                      Effect.mapError(() => failure("storage")),
                      Effect.asVoid,
                    ),
                  attachments:
                    job.kind === "turn" && job.round === 1 ? (input.attachments ?? []) : [],
                })
                .pipe(
                  Effect.onExit((exit) => {
                    if (!botId) return Effect.void;
                    const reply = Exit.isSuccess(exit) ? exit.value : undefined;
                    const status = reply?.text.trim()
                      ? "completed"
                      : Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)
                        ? "cancelled"
                        : "failed";
                    return startHistory(reply?.threadId ?? member.threadRef?.threadId).pipe(
                      Effect.andThen(
                        homes.recordRunFinish(botId, job.id, {
                          status,
                          summary: reply?.text,
                          ...(status === "failed" ? { error: "群聊成员未能完成本次发言。" } : {}),
                        }),
                      ),
                      Effect.catch(() =>
                        Effect.logWarning("Could not save Bot group run history", {
                          roomId: id,
                          deliveryId: job.id,
                        }),
                      ),
                    );
                  }),
                  Effect.result,
                );
              const alreadyAnswered =
                requestId &&
                !(yield* runtime(id))?.peerRequests.some(
                  (r) => r.id === requestId && r.status === "pending",
                );
              const result = yield* (
                alreadyAnswered
                  ? Effect.succeed(null)
                  : signal
                    ? Effect.raceFirst(task, Deferred.await(signal).pipe(Effect.as(null)))
                    : task
              ).pipe(
                Effect.ensuring(
                  Effect.sync(() => {
                    if (requestId) pendingAnswers.delete(requestId);
                  }),
                ),
              );
              if (!result) {
                yield* change(id, (room) => {
                  const state = owned(room);
                  return state
                    ? {
                        ...room,
                        runtime: { ...state, active: state.active.filter((d) => d.id !== job.id) },
                      }
                    : room;
                });
                return;
              }
              const reply =
                result._tag === "Success" && result.success.text.trim()
                  ? result.success
                  : undefined;
              if (!reply) failed.add(member.id);
              yield* change(id, (room, now) => {
                const state = owned(room);
                if (!state || !state.active.some((j) => j.id === job.id)) return room;
                let next: BotGroupRuntime = {
                  ...state,
                  active: state.active.filter((j) => j.id !== job.id),
                };
                const ref = reply
                  ? { threadId: reply.threadId, environmentId: reply.environmentId }
                  : undefined;
                const remote = memberHost(member, driver.localId) !== driver.localId;
                const errorCode = result._tag === "Failure" ? result.failure.code : undefined;
                const error =
                  errorCode === "approval_timeout"
                    ? "成员等待审批超时，本次发言已结束。"
                    : errorCode === "remote_attachments"
                      ? "远程成员暂时无法接收附件，请改用文字提问。"
                      : remote
                        ? "远程成员未能回复，请检查主机连接和访问权限。"
                        : "成员未能回复，请检查会话和模型设置。";
                const message: GroupRoomMessage = {
                  id: job.id,
                  role: "assistant",
                  kind: job.kind === "summary" ? "summary" : "reply",
                  authorName: member.name,
                  handle: member.handle,
                  text: reply?.text ?? "",
                  participantId: member.id,
                  round: job.round,
                  createdAt: now,
                  updatedAt: now,
                  status: reply ? "done" : "error",
                  ...(ref ? { threadRef: ref, sourceRunId: reply!.runId } : { error }),
                  ...(/^\x60?\[PASS\]\x60?[.。!！\s]*$/iu.test(reply?.text.trim() ?? "")
                    ? { isPass: true }
                    : {}),
                };
                if (reply && job.kind === "question") {
                  const request = state.peerRequests.find(
                    (r) => r.id === job.requestId && r.status === "pending",
                  );
                  if (request) next = answerRequest(next, request, reply.text);
                }
                if (reply && job.kind !== "summary" && !message.isPass) {
                  next = enqueueMentions(next, job, room.participants, reply.text, failed, asked);
                }
                return {
                  ...room,
                  runtime: next,
                  messages: [...room.messages, message],
                  participants: ref
                    ? room.participants.map((m) =>
                        m.id === member.id ? { ...m, threadRef: ref } : m,
                      )
                    : room.participants,
                };
              }).pipe(
                Effect.tap((saved) =>
                  Effect.sync(() => {
                    for (const j of saved.runtime?.queue ?? [])
                      if (j.sourceMessageId === job.id) asked.add(member.id + "\n" + j.memberId);
                  }),
                ),
              );
            }),
          { concurrency: "unbounded", discard: true },
        );
      }
    });
    const lifecycle = yield* Semaphore.make(1);
    const launch = Effect.fn("BotGroupRuntimeService.launch")(function* (
      roomId: string,
      state: BotGroupRuntime,
      input: Submission,
      initial: readonly string[],
      limit: number,
    ) {
      const fiber = yield* run(roomId, state.runId, input, initial, limit).pipe(
        Effect.onError(() =>
          change(roomId, (room) =>
            room.runtime?.runId === state.runId ? stopState(room) : room,
          ).pipe(Effect.ignore),
        ),
        Effect.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.void
            : Effect.logError("Group dispatch interrupted", cause),
        ),
        Effect.interruptible,
        Effect.forkIn(scope),
      );
      workers.set(roomId, fiber);
      fiber.addObserver(() => {
        if (workers.get(roomId) === fiber) workers.delete(roomId);
      });
    });
    const dispatch = Effect.fn("BotGroupRuntimeService.dispatch")(
      function* (id: string, input: Submission) {
        if (input.attachments?.some((a) => !Claims.attachmentIsPendingUpload(a)))
          return yield* failure("invalid_request");
        let created = false;
        const room = yield* change(
          id,
          (room, now) => {
            created = false;
            if (
              room.runtime?.status === "running" ||
              room.runtime?.runId === input.messageId ||
              room.messages.some((m) => m.id === input.messageId)
            )
              return room;
            const topic = room.messages.findLast((m) => m.role === "user" || m.topicReset);
            if (
              input.continueRound &&
              (!topic || topic.role !== "user" || topic.text !== input.message)
            )
              return room;
            const round = input.continueRound
              ? Math.max(
                  0,
                  ...room.messages
                    .slice(room.messages.findLastIndex((m) => m.role === "user"))
                    .map((m) => m.round),
                ) + 1
              : 1;
            const everyone = GROUP_ROOM_ALL_MENTION_TOKENS.map((handle) => ({
              id: "",
              name: "",
              handle,
            }));
            const mentioned = groupMentionMatches(input.message, [
              ...everyone,
              ...room.participants,
            ]);
            const all = mentioned.some(({ member }) => member.id === "");
            const members = room.participants.filter(
              (m) =>
                !m.muted &&
                (all || !mentioned.length || mentioned.some((x) => x.member.id === m.id)),
            );
            if (!members.length) return room;
            created = true;
            const runtime: BotGroupRuntime = {
              runId: input.messageId,
              status: "running",
              round,
              hops: 0,
              queue: members.map((m) => delivery(m.id, round, "turn")),
              active: [],
              peerRequests: [],
            };
            return {
              ...room,
              runtime,
              messages: input.continueRound
                ? room.messages
                : [
                    ...room.messages,
                    {
                      id: input.messageId,
                      role: "user",
                      authorName: "",
                      text: input.message,
                      round: 0,
                      status: "done",
                      createdAt: now,
                      updatedAt: now,
                      attachments: input.messageAttachments,
                    },
                  ],
            };
          },
          input.room,
          input.roomUpdatedAt,
        );
        const state = room.runtime;
        if (!created) {
          if (
            state?.runId === input.messageId ||
            room.messages.some((m) => m.id === input.messageId)
          )
            return state ?? null;
          return yield* failure(state?.status === "running" ? "busy" : "unavailable");
        }
        if (!state) return yield* failure("invalid_request");
        yield* launch(
          id,
          state,
          input,
          state.queue.map((j) => j.memberId),
          input.continueRound ? state.round : (input.maxRounds ?? room.maxRounds),
        );
        return state;
      },
      Effect.uninterruptible,
      lifecycle.withPermit,
    );
    const stop = Effect.fn("BotGroupRuntimeService.stop")(
      function* (id: string) {
        const room = yield* change(id, stopState);
        const worker = workers.get(id);
        if (worker) yield* Fiber.interrupt(worker);
        return room.runtime ?? null;
      },
      Effect.uninterruptible,
      lifecycle.withPermit,
    );
    const answer = Effect.fn("BotGroupRuntimeService.answer")(
      function* (id: string, requestId: string, text: string) {
        let accepted = false,
          resume = false;
        const room = yield* change(id, (room, now) => {
          accepted = false;
          resume = false;
          const state = room.runtime,
            req = state?.peerRequests.find((r) => r.id === requestId);
          if (!state || state.status === "interrupted" || !req || req.status !== "pending")
            return room;
          const next = answerRequest(state, req, text);
          accepted = true;
          resume = state.status !== "running" && next.queue.length > 0;
          return {
            ...room,
            runtime: { ...next, status: resume ? "running" : state.status },
            messages: [
              ...room.messages,
              {
                id: newId(),
                role: "system",
                authorName: "",
                text,
                round: state.round,
                status: "done",
                createdAt: now,
                updatedAt: now,
              },
            ],
          };
        });
        if (!accepted || !room.runtime) return yield* failure("request_closed");
        const waiting = pendingAnswers.get(requestId);
        if (waiting) yield* Deferred.succeed(waiting, undefined);
        if (resume)
          yield* launch(
            id,
            room.runtime,
            { message: text, messageId: room.runtime.runId, autoSummary: false },
            [],
            0,
          );
        return room.runtime;
      },
      Effect.uninterruptible,
      lifecycle.withPermit,
    );
    for (const record of (yield* read).rooms) {
      const room = readRoom(record);
      if (room?.runtime?.status !== "running") continue;
      for (const job of room.runtime.active) {
        const bot = yield* localBot(room.participants.find((m) => m.id === job.memberId));
        if (bot)
          yield* homes
            .recordRunFinish(bot, job.id, { status: "cancelled", error: "服务重启，群聊已中断。" })
            .pipe(
              Effect.catch(() =>
                Effect.logWarning("Could not close interrupted Bot history", {
                  deliveryId: job.id,
                }),
              ),
            );
      }
      yield* change(record.id, stopState);
    }
    return BotGroupRuntimeService.of({ dispatch, stop, runtime, answer });
  }),
);

// Clients replace the room collection, and older clients omit runtime fields on save.
export const clientEditsLayer = Layer.effect(
  Rooms.GroupRoomsService,
  Effect.gen(function* () {
    const store = yield* Rooms.GroupRoomsService;
    return Rooms.GroupRoomsService.of({
      ...store,
      update: Effect.fn("BotGroupRuntimeService.saveClientRooms")(function* (input) {
        while (true) {
          const before = yield* store.read;
          const byId = new Map(before.rooms.map((room) => [room.id, room]));
          const records = input.rooms.map((record) => {
            const { runtime: _clientState, ...fields } = record;
            const previous = byId.get(record.id);
            if (!previous?.runtime) return fields;
            const current = normalizeWebGroupRoom(previous);
            const state = current?.runtime;
            if (!state) return fields;
            if (
              state.status === "running" ||
              typeof record.updatedAt !== "string" ||
              record.updatedAt <= current.updatedAt
            )
              return previous;
            return {
              ...fields,
              runtime: state,
            };
          });
          const ids = new Set(input.rooms.map((room) => room.id));
          for (const previous of before.rooms) {
            if (
              !ids.has(previous.id) &&
              normalizeWebGroupRoom(previous)?.runtime?.status === "running"
            )
              records.push(previous);
          }
          const result = yield* store
            .update({
              ...input,
              expectedVersion: input.expectedVersion ?? before.version,
              rooms: records,
            })
            .pipe(Effect.result);
          if (result._tag === "Success") return result.success;
          if (input.expectedVersion !== undefined || result.failure._tag !== "GroupRoomsConflict")
            return yield* result.failure;
        }
      }),
    });
  }),
);
