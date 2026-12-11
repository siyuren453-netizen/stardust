import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSessionId,
} from "@t3tools/contracts";
import { HttpRouter } from "effect/http";
import * as Auth from "../auth/EnvironmentAuth.ts";
import * as Route from "./botGroupRuntimeRoute.ts";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  ChatAttachmentId,
  ThreadId,
  OrchestratorMcpFailure,
  OrchestratorMcpThreadReadResult,
  OrchestratorMcpThreadInterruptResult,
  OrchestratorMcpThreadSendResult,
  OrchestratorMcpThreadWaitResult,
} from "@t3tools/contracts";
import {
  type GroupChatRoom,
  normalizeWebGroupRoom,
  requestBotGroupRuntime,
} from "@t3tools/shared/custom/group-rooms";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { createPendingAttachmentId } from "../attachmentStore.ts";
import legacyMigration from "../persistence/Migrations/123_GroupRooms.ts";
import recordMigration from "../persistence/Migrations/125_GroupRoomRecords.ts";
import * as Homes from "./botHomeService.ts";
import * as Driver from "./botGroupRuntimeService.ts";
import * as Rooms from "./groupRoomsService.ts";
import * as Peers from "../peer/PeerMcpClient.ts";
import * as Links from "../peer/PeerLinks.ts";
import * as Projects from "../orchestration-v2/ProjectStore.ts";
import * as Threads from "../orchestration-v2/ThreadManagementService.ts";
import * as Settings from "../serverSettings.ts";
import * as Environment from "../environment/ServerEnvironment.ts";
import * as Config from "../config.ts";
import * as DocumentText from "../provider/DocumentText.ts";

const migration = legacyMigration.pipe(Effect.andThen(recordMigration));
const decodeReplies: Record<string, (value: unknown) => unknown> = {
  t3_thread_read: Schema.decodeUnknownSync(OrchestratorMcpThreadReadResult),
  t3_thread_send: Schema.decodeUnknownSync(OrchestratorMcpThreadSendResult),
  t3_thread_wait: Schema.decodeUnknownSync(OrchestratorMcpThreadWaitResult),
  t3_thread_interrupt: Schema.decodeUnknownSync(OrchestratorMcpThreadInterruptResult),
};
const localId = EnvironmentId.make("local");
const room = {
  id: "room",
  title: "Group",
  mode: "turn-based",
  projectKey: "local:project",
  participants: ["A", "B", "C", "D", "E"].map((id) => ({
    id,
    name: id,
    handle: id,
    model: "model",
    providerInstanceId: "test",
  })),
};
const input = { room, message: "@A start", messageId: "first", maxRounds: 1, autoSummary: false };
const storage = Rooms.layer.pipe(
  Layer.provide(
    Layer.effectDiscard(migration).pipe(
      Layer.provideMerge(NodeSqliteClient.layer({ filename: ":memory:" })),
    ),
  ),
);
const groupHomes = Homes.layer.pipe(
  Layer.provide(Config.layerTest(".", { prefix: "group-bot-homes-" })),
  Layer.provide(NodeServices.layer),
);
const test = it.layer(Layer.mergeAll(storage, groupHomes, NodeCrypto.layer, NodeServices.layer));
const open = Effect.fn("GroupTest.open")(function* (
  deliver: Driver.GroupTurnDriver["Service"]["deliver"],
) {
  const ctx = yield* Layer.build(
    Driver.layer.pipe(Layer.provide(Layer.succeed(Driver.GroupTurnDriver, { localId, deliver }))),
  );
  return Context.get(ctx, Driver.BotGroupRuntimeService);
});
const waitFor = Effect.fn("GroupTest.waitFor")(function* (
  predicate: (room: GroupChatRoom) => boolean,
) {
  const rooms = yield* Rooms.GroupRoomsService;
  const found = yield* (yield* rooms.subscribe).pipe(
    Stream.map((snapshot) =>
      snapshot.rooms.map((record) => normalizeWebGroupRoom(record)).find((r) => r && predicate(r)),
    ),
    Stream.filter((r): r is GroupChatRoom => !!r),
    Stream.runHead,
  );
  return Option.getOrThrow(found);
});
test("persisted group deliveries", (it) => {
  it.effect(
    "writes completed, failed and cancelled Bot history even when only botId is bound",
    () =>
      Effect.gen(function* () {
        const homes = yield* Homes.BotHomeService;
        const bot = yield* homes.create({ name: "Group-only Bot" });
        const entered = yield* Deferred.make<void>();
        let mode: "ok" | "empty" | "hold" = "ok";
        const service = yield* open(({ member, job, started }) =>
          Effect.gen(function* () {
            const threadId = ThreadId.make("group-conversation");
            yield* started(localId, threadId, job.id);
            if (mode === "hold") {
              yield* Deferred.succeed(entered, undefined);
              return yield* Effect.never;
            }
            return {
              threadId,
              environmentId: localId,
              runId: job.id,
              text: mode === "empty" ? "" : "answer from " + member.name,
            };
          }),
        );
        const seed = {
          ...room,
          id: "history",
          participants: [{ id: "A", name: "A", botId: bot.id }],
        };
        for (const [id, outcome] of [
          ["ok", "completed"],
          ["empty", "failed"],
          ["hold", "cancelled"],
        ] as const) {
          mode = id;
          const run = yield* service.dispatch(seed.id, {
            ...input,
            room: seed,
            messageId: "history-" + id,
          });
          const delivery = run!.queue[0]!.id;
          if (id === "hold") {
            yield* Deferred.await(entered);
            expect(
              (yield* homes.listRuns(bot.id)).runs.find((r) => r.id === delivery)?.status,
            ).toBe("running");
            yield* service.stop(seed.id);
          } else
            yield* waitFor(
              (r) => r.runtime?.runId === "history-" + id && r.runtime.status === "completed",
            );
          expect(
            (yield* homes.listRuns(bot.id)).runs.filter((r) => r.id === delivery),
          ).toMatchObject([{ trigger: "group", status: outcome, threadId: "group-conversation" }]);
        }
      }),
  );
  it.effect("finds the Bot Home and records history for an existing assistant-only member", () =>
    Effect.gen(function* () {
      const homes = yield* Homes.BotHomeService;
      const bot = yield* homes.create({ name: "Existing assistant", threadId: "assistant-home" });
      const service = yield* open(({ member, job }) =>
        Effect.succeed({
          text: member.botId ?? "unknown",
          environmentId: localId,
          threadId: "conversation",
          runId: job.id,
        }),
      );
      const seed = {
        ...room,
        id: "linked-history",
        participants: [
          {
            id: "A",
            name: "A",
            assistantRef: { environmentId: localId, threadId: "assistant-home" },
          },
        ],
      };
      const run = yield* service.dispatch(seed.id, { ...input, room: seed, messageId: "linked" });
      const done = yield* waitFor((r) => r.id === seed.id && r.runtime?.status === "completed");
      expect(done.messages.find((m) => m.role === "assistant")?.text).toBe(bot.id);
      expect((yield* homes.listRuns(bot.id)).runs).toMatchObject([
        {
          id: run!.queue[0]!.id,
          trigger: "group",
          status: "completed",
          parentThreadId: "assistant-home",
        },
      ]);
    }),
  );
  it.effect(
    "clients fall back only for missing routes and send a missing room once with the same message id",
    () =>
      Effect.gen(function* () {
        const sent: unknown[] = [];
        const options = { action: "dispatch", body: { messageId: "same" }, room: () => room };
        const result = yield* Effect.promise(() =>
          requestBotGroupRuntime({
            ...options,
            send: async (body) => {
              sent.push(body);
              return sent.length === 1
                ? Response.json({ errorCode: "room_missing" }, { status: 409 })
                : Response.json({ ok: true });
            },
          }),
        );
        expect(result).toBe(true);
        expect(sent).toEqual([{ messageId: "same" }, { messageId: "same", room }]);
        expect(
          yield* Effect.promise(() =>
            requestBotGroupRuntime({
              ...options,
              send: async () => new Response(null, { status: 404 }),
            }),
          ),
        ).toBe(false);
        yield* Effect.promise(() =>
          expect(
            requestBotGroupRuntime({
              ...options,
              send: async () => Response.json({ error: "denied" }, { status: 403 }),
            }),
          ).rejects.toThrow("denied"),
        );
      }),
  );
  it.effect(
    "returns 202 before the provider replies, authorizes read and write separately, and finishes after the request closes",
    () =>
      Effect.gen(function* () {
        const done = yield* Deferred.make<void>();
        const service = yield* open(({ member, job }) =>
          Deferred.await(done).pipe(
            Effect.as({
              text: "stored after disconnect",
              threadId: member.id,
              environmentId: localId,
              runId: job.id,
            }),
          ),
        );
        const auth = Layer.mock(Auth.EnvironmentAuth)({
          authenticateHttpRequest: (req) =>
            Effect.succeed({
              sessionId: AuthSessionId.make("group-test"),
              subject: "test",
              method: "bearer-access-token",
              scopes:
                req.headers["x-test-role"] === "operate"
                  ? [AuthOrchestrationOperateScope]
                  : [AuthOrchestrationReadScope],
            }),
        });
        const app = HttpRouter.toWebHandler(
          Route.layer.pipe(
            HttpRouter.provideRequest(
              Layer.merge(auth, Layer.succeed(Driver.BotGroupRuntimeService, service)),
            ),
          ),
          { disableLogger: true },
        );
        yield* Effect.addFinalizer(() => Effect.promise(app.dispose));
        const send = (method: string, action: string, role: string, body?: unknown) =>
          Effect.promise(() =>
            app.handler(
              new Request("http://localhost/api/custom/group-rooms/http/" + action, {
                method,
                headers: { "x-test-role": role, "content-type": "application/json" },
                ...(body ? { body: JSON.stringify(body) } : {}),
              }),
            ),
          );
        const submission = { ...input, messageId: "http-msg", room: { ...room, id: "http" } };
        expect((yield* send("POST", "dispatch", "read", submission)).status).toBe(403);
        expect((yield* send("POST", "dispatch", "operate", submission)).status).toBe(202);
        expect(
          (yield* send("POST", "dispatch", "operate", { ...submission, messageId: "racing" }))
            .status,
        ).toBe(409);
        expect((yield* send("GET", "runtime", "read")).status).toBe(200);
        expect((yield* send("POST", "stop", "read")).status).toBe(403);
        expect(
          (yield* send("POST", "peer-requests/unknown/answer", "read", { answer: "no" })).status,
        ).toBe(403);
        yield* Deferred.succeed(done, undefined);
        const record = yield* waitFor((r) => r.id === "http" && r.runtime?.status === "completed");
        expect(record.messages.map((m) => m.text)).toContain("stored after disconnect");
      }),
  );
  it.effect(
    "finishes after dispatch scope closes, masks code, skips cycles and respects the four-hop budget",
    () =>
      Effect.gen(function* () {
        const service = yield* open(({ member, job }) =>
          Effect.succeed({
            text: (
              {
                A: "@B next, `@E`",
                B: "@C next",
                C: "@D next",
                D: "@E next",
                E: "@A again",
              } as Record<string, string>
            )[member.id]!,
            environmentId: localId,
            threadId: member.id,
            runId: job.id,
          }),
        );
        const state = yield* Effect.scoped(service.dispatch(room.id, input));
        expect(state?.status).toBe("running");
        const done = yield* waitFor(
          (r) => r.runtime?.runId === input.messageId && r.runtime.status === "completed",
        );
        expect(
          done.messages.filter((m) => m.role === "assistant").map((m) => m.participantId),
        ).toEqual(["A", "B", "C", "D", "E"]);
        expect(done.runtime).toMatchObject({ hops: 4, queue: [], active: [] });
        yield* service.dispatch(room.id, input);
        expect((yield* service.runtime(room.id))?.status).toBe("completed");
      }),
  );
  it.effect(
    "runs the configured rounds, summarizes, then continues without duplicating the prompt",
    () =>
      Effect.gen(function* () {
        const service = yield* open(({ member, job }) =>
          Effect.succeed({
            text: job.kind + " " + job.round,
            environmentId: localId,
            threadId: member.id,
            runId: job.id,
          }),
        );
        const seed = {
          ...room,
          id: "rounds",
          mode: "parallel",
          participants: room.participants.slice(0, 2),
        };
        yield* service.dispatch(seed.id, {
          room: seed,
          message: "@everyone @A discuss",
          messageId: "round-one",
          maxRounds: 2,
        });
        const done = yield* waitFor((r) => r.id === seed.id && r.runtime?.status === "completed");
        expect(done.messages.filter((m) => m.role === "assistant").map((m) => m.text)).toEqual([
          "turn 1",
          "turn 1",
          "turn 2",
          "turn 2",
          "summary 2",
        ]);
        yield* service.dispatch(seed.id, {
          message: "@everyone @A discuss",
          messageId: "continue",
          continueRound: true,
          autoSummary: false,
        });
        const continued = yield* waitFor(
          (r) => r.runtime?.runId === "continue" && r.runtime.status === "completed",
        );
        expect(continued.messages.filter((m) => m.role === "user")).toHaveLength(1);
        expect(
          continued.messages.filter((m) => m.role === "assistant" && m.round === 3),
        ).toHaveLength(2);
      }),
  );
  it.effect(
    "delivers an explicit question, persists the answer, and returns it to the sender",
    () =>
      Effect.gen(function* () {
        const prompts: string[] = [];
        const service = yield* open(({ member, job, prompt }) => {
          prompts.push(prompt);
          return Effect.succeed({
            text:
              job.kind === "answer"
                ? "Acknowledged"
                : member.id === "A"
                  ? "[ASK @B] choose one"
                  : "Option two",
            threadId: member.id,
            environmentId: localId,
            runId: job.id,
          });
        });
        yield* service.dispatch(room.id, { ...input, messageId: "ask" });
        const done = yield* waitFor(
          (r) => r.runtime?.runId === "ask" && r.runtime.status === "completed",
        );
        expect(done.runtime?.peerRequests).toMatchObject([
          { from: "A", to: "B", status: "answered", answer: "Option two" },
        ]);
        expect(done.messages.slice(-4).map((m) => m.participantId)).toEqual([
          "A",
          "B",
          "A",
          undefined,
        ]);
        expect(prompts.at(-1)).toContain("Answer: Option two");
      }),
  );
  it.effect("stops every active delivery and fences queued handoffs and late results", () =>
    Effect.gen(function* () {
      const started = yield* Deferred.make<void>(),
        cancelled = yield* Deferred.make<void>();
      const service = yield* open(({ member, job }) =>
        member.id === "A"
          ? Effect.succeed({
              text: "@B why? @C next",
              environmentId: localId,
              threadId: "a",
              runId: job.id,
            })
          : Effect.andThen(Deferred.succeed(started, undefined), Effect.never).pipe(
              Effect.onInterrupt(() => Deferred.succeed(cancelled, undefined)),
            ),
      );
      yield* service.dispatch(room.id, { ...input, messageId: "stop" });
      yield* Deferred.await(started);
      const pending = yield* service.runtime(room.id);
      expect(pending?.peerRequests).toHaveLength(1);
      yield* service.stop(room.id);
      yield* Deferred.await(cancelled);
      expect(yield* service.runtime(room.id)).toMatchObject({
        status: "interrupted",
        queue: [],
        peerRequests: [],
        active: [],
      });
    }),
  );
  it.effect(
    "accepts a direct answer while the target is still working and delivers it exactly once",
    () =>
      Effect.gen(function* () {
        const asked = yield* Deferred.make<void>(),
          cancelled = yield* Deferred.make<void>();
        const service = yield* open(({ member, job, prompt }) => {
          if (member.id === "B")
            return Effect.andThen(Deferred.succeed(asked, undefined), Effect.never).pipe(
              Effect.onInterrupt(() => Deferred.succeed(cancelled, undefined)),
            );
          return Effect.succeed({
            text:
              job.kind === "answer"
                ? prompt.includes("user answer")
                  ? "received"
                  : "wrong answer"
                : "@B why?",
            environmentId: localId,
            threadId: member.id,
            runId: job.id,
          });
        });
        yield* service.dispatch(room.id, { ...input, messageId: "manual" });
        yield* Deferred.await(asked);
        const pending = (yield* service.runtime(room.id))!.peerRequests[0]!;
        yield* service.answer(room.id, pending.id, "user answer");
        yield* Deferred.await(cancelled);
        const done = yield* waitFor(
          (r) => r.runtime?.runId === "manual" && r.runtime.status === "completed",
        );
        expect(done.runtime?.peerRequests).toMatchObject([
          { status: "answered", answer: "user answer" },
        ]);
        expect(done.messages.filter((m) => m.text === "received")).toHaveLength(1);
        expect(
          (yield* service.answer(room.id, pending.id, "duplicate").pipe(Effect.flip)).code,
        ).toBe("request_closed");
      }),
  );
  it.effect("clears stale running work on startup and accepts a new round", () =>
    Effect.gen(function* () {
      const store = yield* Rooms.GroupRoomsService;
      yield* store.update({
        rooms: [
          {
            ...room,
            runtime: {
              runId: "stale",
              status: "running",
              active: [],
              queue: [],
              peerRequests: [],
              hops: 2,
              round: 1,
            },
          },
        ],
      });
      const service = yield* open(({ job }) =>
        Effect.succeed({ text: "done", environmentId: localId, threadId: "a", runId: job.id }),
      );
      expect(yield* service.runtime(room.id)).toMatchObject({ status: "interrupted" });
      yield* service.dispatch(room.id, { ...input, messageId: "new" });
      expect(
        (yield* waitFor((r) => r.runtime?.runId === "new" && r.runtime.status === "completed"))
          .runtime?.runId,
      ).toBe("new");
    }),
  );
  it.effect(
    "uses the linked host for send, wait and read, and continues after an unreachable member",
    () =>
      Effect.gen(function* () {
        const calls: string[] = [];
        const waitingForApproval = yield* Deferred.make<void>();
        let waits = 0;
        const network = Layer.mock(Peers.PeerMcpClient)({
          call: (args) => {
            const remote = String(args.environmentId);
            calls.push(remote + ":" + args.tool);
            if (remote === "offline")
              return Effect.fail(
                new OrchestratorMcpFailure({ code: "orchestration_error", message: "offline" }),
              );
            const threadId = args.arguments.threadId;
            if (args.tool === "t3_thread_wait" && remote === "waiting") {
              const result = decodeReplies.t3_thread_wait!({
                threadId,
                runId: "remote-run",
                status: "running",
                timedOut: true,
              }) as typeof args.success.Type;
              return Deferred.succeed(waitingForApproval, undefined).pipe(
                Effect.andThen(Effect.sleep("30 seconds")),
                Effect.as(result),
              );
            }
            if (args.tool === "t3_thread_wait") waits++;
            const values: Record<string, unknown> = {
              t3_thread_send: {
                threadId,
                messageId: "msg",
                runId: "remote-run",
                delivery: "started",
                status: "running",
              },
              t3_thread_interrupt: { threadId, runId: "remote-run", status: "interrupt_requested" },
              t3_thread_wait: {
                threadId,
                runId: waits === 1 ? "remote-run" : "replacement-run",
                status: waits === 1 ? "running" : "completed",
                timedOut: waits === 1,
              },
              t3_thread_read: {
                thread: {
                  threadId,
                  projectId: "proj",
                  title: "Bot",
                  createdBy: "user",
                  creationSource: "web",
                  status: "completed",
                  latestRunId: "replacement-run",
                  activeRunId: null,
                  providerInstanceId: "test",
                  model: "model",
                  runtimeMode: "approval-required",
                  interactionMode: "default",
                  linkedPullRequest: null,
                  titleRegeneration: null,
                  branch: null,
                  worktreePath: null,
                  parentThreadId: null,
                  relationshipToParent: null,
                  runCount: 1,
                  itemCount: 1,
                  pendingRequestCount: 0,
                  archived: false,
                  settled: false,
                  settledAt: null,
                  snoozed: false,
                  snoozedUntil: null,
                  createdAt: "2026-01-01T00:00:00.000Z",
                  updatedAt: "2026-01-01T00:00:00.000Z",
                },
                recentRuns: [],
                items: [
                  {
                    position: 1,
                    visibility: "local",
                    sourceThreadId: threadId,
                    itemId: "item",
                    runId: "replacement-run",
                    messageId: "reply",
                    createdBy: "agent",
                    creationSource: "provider",
                    type: "assistant_message",
                    status: "completed",
                    title: null,
                    text: "Remote answer",
                    textTruncated: false,
                    updatedAt: "2026-01-01T00:00:00.000Z",
                  },
                ],
                hasMore: false,
                nextPosition: null,
              },
            };
            return Effect.succeed(
              decodeReplies[args.tool]!(values[args.tool]) as typeof args.success.Type,
            );
          },
        });
        const deps = Layer.mergeAll(
          network,
          Layer.mock(Links.PeerLinks)({ enabled: Effect.succeed(true) }),
          Layer.mock(Threads.ThreadManagementService)({}),
          Layer.mock(Projects.ProjectStoreV2)({}),
          Layer.mock(Settings.ServerSettingsService)({}),
          Layer.mock(Homes.BotHomeService)({}),
          Layer.mock(Environment.ServerEnvironment)({ getEnvironmentId: Effect.succeed(localId) }),
          Config.layerTest(".", { prefix: "group-runtime-" }),
          Layer.mock(DocumentText.DocumentText)({}),
        );
        const ctx = yield* Layer.build(
          Driver.layer.pipe(Layer.provide(Driver.driverLayer), Layer.provide(deps)),
        );
        const service = Context.get(ctx, Driver.BotGroupRuntimeService);
        const members = ["offline", "online"].map((id) => ({
          id,
          name: id,
          assistantRef: { environmentId: id, threadId: id },
          environmentId: id,
        }));
        yield* service.dispatch("remote", {
          ...input,
          room: { ...room, id: "remote", participants: members },
          message: "go",
          messageId: "remote-test",
        });
        const done = yield* waitFor((r) => r.id === "remote" && r.runtime?.status === "completed");
        expect(calls).toEqual([
          "offline:t3_thread_send",
          "online:t3_thread_send",
          "online:t3_thread_wait",
          "online:t3_thread_wait",
          "online:t3_thread_read",
        ]);
        expect(done.messages.filter((m) => m.role === "assistant")).toMatchObject([
          { status: "error", error: expect.stringContaining("远程") },
          { status: "done", text: "Remote answer", sourceRunId: "replacement-run" },
        ]);

        yield* service.dispatch("with-attachment", {
          ...input,
          room: { ...room, id: "with-attachment", participants: [members[1]!] },
          messageId: "file-test",
          attachments: [
            {
              id: ChatAttachmentId.make(createPendingAttachmentId()),
              type: "image",
              name: "figure.png",
              mimeType: "image/png",
              sizeBytes: 1,
            },
          ],
        });
        const withAttachment = yield* waitFor(
          (r) => r.id === "with-attachment" && r.runtime?.status === "completed",
        );
        expect(withAttachment.messages.find((m) => m.status === "error")?.error).toContain("附件");
        expect(calls.filter((call) => call === "online:t3_thread_send")).toHaveLength(1);

        yield* service.dispatch("approval", {
          ...input,
          room: {
            ...room,
            id: "approval",
            executionMode: "readonly",
            participants: [
              {
                id: "waiting",
                name: "Waiting",
                environmentId: "waiting",
                assistantRef: { environmentId: "waiting", threadId: "waiting" },
              },
            ],
          },
          messageId: "approval-test",
        });
        yield* Deferred.await(waitingForApproval);
        yield* TestClock.adjust("15 minutes");
        const timedOut = yield* waitFor(
          (r) => r.id === "approval" && r.runtime?.status === "completed",
        );
        expect(timedOut.messages.find((m) => m.status === "error")?.error).toContain("审批超时");
        expect(calls.filter((call) => call === "waiting:t3_thread_interrupt")).toHaveLength(1);
      }),
  );
});
