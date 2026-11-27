import { assert, it } from "@effect/vitest";
import {
  type OrchestrationV2Command,
  CommandId,
  type AssistantProfile,
  EventId,
  MessageId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import { CodexProviderCapabilitiesV2 } from "./Adapters/CodexAdapterV2.ts";
import { DispatchModeLimit } from "./DispatchModeLimit.ts";
import * as EventSink from "./EventSink.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ProviderReplayHarness from "./testkit/ProviderReplayHarness.ts";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";

const instanceId = ProviderInstanceId.make("codex");
const adapter = {
  instanceId,
  driver: ProviderDriverKind.make("codex"),
  getCapabilities: () => Effect.succeed(CodexProviderCapabilitiesV2),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
  openSession: () => Effect.die("No provider process needed for metadata commands"),
} as ProviderAdapter.ProviderAdapterV2["Service"];
const layerDatabase = SqlitePersistence.layerMemory;
const layerTest = Layer.mergeAll(
  layerDatabase,
  ProjectionStore.layer.pipe(Layer.provide(layerDatabase)),
  ProviderReplayHarness.layerWithRegistry(
    { name: "dispatch-mode-limit" },
    ProviderAdapterRegistry.layerFromAdapters([adapter]),
    { databaseLayer: layerDatabase, runEffectWorker: false },
  ),
);

const supervised = { runtimeMode: "approval-required", interactionMode: "default" } as const;

const createThread = (
  threadId: ThreadId,
  assistantProfile?: AssistantProfile,
  assistantConversationOf?: ThreadId,
) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    yield* orchestrator.dispatch({
      type: "thread.create",
      commandId: CommandId.make(`create:${threadId}`),
      threadId,
      projectId: ProjectId.make("project:dispatch-mode-limit"),
      title: "Before",
      ...(assistantProfile === undefined ? {} : { assistantProfile, titleRenamed: true }),
      ...(assistantConversationOf === undefined ? {} : { assistantConversationOf }),
      modelSelection: {
        instanceId,
        model: assistantProfile || assistantConversationOf ? "gpt-5.4" : "gpt-5",
      },
      ...supervised,
      branch: null,
      worktreePath: null,
      createdBy: "user",
      creationSource: "web",
    });
  });

it.layer(layerTest)("DispatchModeLimit", (it) => {
  it.effect(
    "runs a mentioned assistant in the source thread without changing its default and respects the mode limit",
    () =>
      Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const projections = yield* ProjectionStore.ProjectionStoreV2;
        const sourceId = ThreadId.make("source-assistant-test");
        const assistantId = ThreadId.make("specialist-assistant-test");
        const profile = {
          kind: "assistant",
          role: "Research",
          instructions: "Cite each source.",
        } as const;
        yield* createThread(sourceId);
        yield* createThread(assistantId, profile);
        assert.deepEqual((yield* projections.getThreadShell(assistantId))?.assistantSummary, {
          kind: profile.kind,
          role: profile.role,
        });
        const send = {
          type: "message.dispatch",
          threadId: sourceId,
          commandId: CommandId.make("ask-assistant"),
          messageId: MessageId.make("assistant-request"),
          text: `@bot:${assistantId} Research this`,
          attachments: [],
          dispatchMode: { type: "start_immediately" },
          createdBy: "user",
          creationSource: "web",
        } as const;
        const unavailable = yield* orchestrator
          .dispatch({
            ...send,
            commandId: CommandId.make("ask-assistant-unavailable"),
            text: "@bot:assistant-from-another-environment Research this",
          })
          .pipe(Effect.flip);
        assert.equal(unavailable._tag, "OrchestratorDispatchError");
        const slashCommand = yield* orchestrator
          .dispatch({
            ...send,
            commandId: CommandId.make("ask-assistant-slash-command"),
            text: `@bot:${assistantId} /logout`,
          })
          .pipe(Effect.flip);
        assert.equal(slashCommand._tag, "OrchestratorDispatchError");
        yield* orchestrator.dispatch({
          type: "thread.runtime-mode.set",
          threadId: sourceId,
          commandId: CommandId.make("raise-before-mention"),
          runtimeMode: "full-access",
        });
        const refusal = yield* orchestrator
          .dispatch(send)
          .pipe(Effect.provideService(DispatchModeLimit, supervised), Effect.flip);
        assert.equal(refusal._tag, "OrchestratorThreadAboveModeLimitError");
        yield* orchestrator.dispatch({
          type: "thread.runtime-mode.set",
          threadId: sourceId,
          commandId: CommandId.make("lower-before-mention"),
          ...supervised,
        });
        yield* orchestrator
          .dispatch(send)
          .pipe(Effect.provideService(DispatchModeLimit, supervised));
        const source = yield* projections.getThreadRecords(sourceId, ["runs", "messages"]);
        assert.equal(source.thread.modelSelection.model, "gpt-5");
        assert.equal(source.runs[0]?.modelSelection.model, "gpt-5.4");
        assert.equal(source.runs[0]?.respondingAssistant?.threadId, assistantId);
        assert.equal(source.messages[0]?.text, send.text);
        const assistant = yield* projections.getThreadRecords(assistantId, ["runs"]);
        assert.equal(assistant.runs.length, 0);

        const direct = {
          ...send,
          commandId: CommandId.make("direct-assistant-question"),
          messageId: MessageId.make("direct-assistant-question"),
          threadId: assistantId,
          text: "Research the next report",
        };
        yield* orchestrator.dispatch(direct);
        const ownConversation = yield* projections.getThreadRecords(assistantId, [
          "runs",
          "messages",
        ]);
        assert.deepEqual(ownConversation.thread.assistantProfile, profile);
        assert.equal(ownConversation.runs[0]?.modelSelection.model, "gpt-5.4");
        assert.equal(ownConversation.messages[0]?.text, direct.text);
        const eventSink = yield* EventSink.EventSinkV2;
        const now = yield* DateTime.now;
        yield* eventSink.write({
          events: [
            {
              id: EventId.make("assistant-reply"),
              type: "message.updated",
              threadId: assistantId,
              providerInstanceId: instanceId,
              occurredAt: now,
              payload: {
                ...ownConversation.messages[0]!,
                id: MessageId.make("assistant-direct-reply"),
                role: "assistant",
                text: "I found the report.",
                streaming: false,
                createdBy: "agent",
                creationSource: "provider",
              },
            },
          ],
        });
        assert.equal(
          (yield* projections.getThreadShell(assistantId))?.latestVisibleMessage?.text,
          "I found the report.",
        );
        assert.deepEqual(
          (yield* projections.listAssistantThreads()).map((thread) => thread.id),
          [assistantId],
        );
      }),
  );

  it.effect(
    "stores assistant settings atomically and preserves identity across new conversations",
    () =>
      Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const projections = yield* ProjectionStore.ProjectionStoreV2;
        const assistantId = ThreadId.make("research-assistant");
        const conversationId = ThreadId.make("research-conversation");
        const profile = {
          kind: "assistant",
          preset: "research",
          role: "Research",
          instructions: "Cite each source.",
        } as const;
        yield* createThread(assistantId, profile);
        const duplicate = yield* createThread(ThreadId.make("duplicate-research"), profile).pipe(
          Effect.flip,
        );
        assert.equal(duplicate._tag, "OrchestratorDispatchError");

        const change = {
          type: "thread.metadata.update",
          commandId: CommandId.make("change-assistant"),
          threadId: assistantId,
          title: "Literature desk",
          assistantSettings: {
            role: "Review literature",
            references: "docs/papers.md",
            rules: "Distinguish primary studies from reviews.",
            modelSelection: { instanceId, model: "gpt-5" },
          },
        } as const satisfies OrchestrationV2Command;
        const rejected = yield* orchestrator
          .dispatch({
            ...change,
            commandId: CommandId.make("change-assistant-without-adapter"),
            assistantSettings: {
              ...change.assistantSettings,
              modelSelection: { instanceId: ProviderInstanceId.make("absent"), model: "gpt-5" },
            },
          })
          .pipe(Effect.flip);
        assert.equal(rejected._tag, "OrchestratorProviderAdapterError");
        assert.deepEqual((yield* projections.getThread(assistantId)).assistantProfile, profile);

        yield* orchestrator.dispatch(change);
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          threadId: assistantId,
          commandId: CommandId.make("before-new-assistant-conversation"),
          messageId: MessageId.make("original-assistant-question"),
          text: "Find the original study.",
          attachments: [],
          dispatchMode: { type: "start_immediately" },
          createdBy: "user",
          creationSource: "web",
        });
        yield* createThread(conversationId, undefined, assistantId);
        const root = yield* projections.getThread(assistantId);
        assert.equal(root.title, "Literature desk");
        assert.deepEqual(root.assistantProfile, {
          ...profile,
          role: "Review literature",
          references: "docs/papers.md",
          rules: "Distinguish primary studies from reviews.",
        });
        const conversation = yield* projections.getThreadShell(conversationId);
        assert.equal(conversation?.assistantConversationOf, assistantId);
        assert.equal(conversation?.lineage.rootThreadId, assistantId);
        assert.equal(conversation?.assistantSummary, undefined);
        assert.equal(conversation?.modelSelection.model, "gpt-5");
        assert.equal(
          (yield* projections.getThreadRecords(assistantId, ["messages"])).messages[0]?.text,
          "Find the original study.",
        );
        assert.deepEqual(
          (yield* projections.getThreadRecords(conversationId, ["messages"])).messages,
          [],
        );
        const assistantIds = (yield* projections.listAssistantThreads()).map(({ id }) => id);
        assert.isTrue(assistantIds.includes(assistantId));
        assert.isFalse(assistantIds.includes(conversationId));

        const notAnAssistant = yield* orchestrator
          .dispatch({
            ...change,
            commandId: CommandId.make("change-conversation-as-assistant"),
            threadId: conversationId,
          })
          .pipe(Effect.flip);
        assert.equal(notAnAssistant._tag, "OrchestratorDispatchError");
      }),
  );

  it.effect("refuses a limited command on a thread its user raised, and records nothing", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const threadId = ThreadId.make("thread:limit-raised");
      yield* createThread(threadId);
      yield* orchestrator.dispatch({
        type: "thread.runtime-mode.set",
        commandId: CommandId.make("raise"),
        threadId,
        runtimeMode: "full-access",
      });
      const rename = {
        type: "thread.metadata.update",
        commandId: CommandId.make("rename"),
        threadId,
        title: "After",
      } as const;
      const refused = yield* orchestrator
        .dispatch(rename)
        .pipe(Effect.provideService(DispatchModeLimit, supervised), Effect.flip);
      assert.equal(refused._tag, "OrchestratorThreadAboveModeLimitError");
      assert.equal((yield* projections.getThreadShell(threadId))?.title, "Before");

      yield* orchestrator.dispatch({
        type: "thread.runtime-mode.set",
        commandId: CommandId.make("lower"),
        threadId,
        runtimeMode: "approval-required",
      });
      yield* orchestrator
        .dispatch(rename)
        .pipe(Effect.provideService(DispatchModeLimit, supervised));
      assert.equal((yield* projections.getThreadShell(threadId))?.title, "After");
    }),
  );

  it.effect("refuses to fork a source thread its user raised", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const sourceThreadId = ThreadId.make("thread:limit-fork-source");
      const targetThreadId = ThreadId.make("thread:limit-fork-target");
      yield* createThread(sourceThreadId);
      yield* orchestrator.dispatch({
        type: "thread.runtime-mode.set",
        commandId: CommandId.make("raise-source"),
        threadId: sourceThreadId,
        runtimeMode: "full-access",
      });
      const fork = {
        type: "thread.fork",
        commandId: CommandId.make("fork"),
        sourceThreadId,
        targetThreadId,
        sourcePoint: { type: "latest_stable" },
        createdBy: "agent",
        creationSource: "mcp",
      } as const;
      const refused = yield* orchestrator
        .dispatch(fork)
        .pipe(Effect.provideService(DispatchModeLimit, supervised), Effect.flip);
      assert.ok(refused._tag === "OrchestratorThreadAboveModeLimitError");
      assert.equal(refused.threadId, sourceThreadId);
      assert.isNull(yield* projections.getThreadShell(targetThreadId));

      yield* orchestrator.dispatch({
        type: "thread.runtime-mode.set",
        commandId: CommandId.make("lower-source"),
        threadId: sourceThreadId,
        runtimeMode: "approval-required",
      });
      const retried = yield* orchestrator
        .dispatch(fork)
        .pipe(Effect.provideService(DispatchModeLimit, supervised), Effect.flip);
      assert.equal(retried._tag, "OrchestratorDispatchError");
    }),
  );
});

const layerPolicyDatabase = SqlitePersistence.layerMemory;
const layerWithCeiling = Layer.mergeAll(
  layerPolicyDatabase,
  ProjectionStore.layer.pipe(Layer.provide(layerPolicyDatabase)),
  ProviderReplayHarness.layerWithRegistry(
    { name: "runtime-mode-ceiling" },
    ProviderAdapterRegistry.layerFromAdapters([adapter]),
    {
      databaseLayer: layerPolicyDatabase,
      runEffectWorker: false,
      managedPolicy: {
        schemaVersion: 1,
        organization: "Example Corp",
        limits: { maxRuntimeMode: "auto-accept-edits" },
      },
    },
  ),
);

const sendMessage = (threadId: ThreadId, id: string) => ({
  type: "message.dispatch" as const,
  commandId: CommandId.make(`send:${id}`),
  threadId,
  messageId: MessageId.make(`message:${id}`),
  text: id,
  attachments: [],
  dispatchMode: { type: "start_immediately" as const },
  createdBy: "user" as const,
  creationSource: "web" as const,
});

/** A thread that ran in full access before the policy arrived, as an import or an older build leaves it. */
const raiseBehindPolicy = (threadId: ThreadId) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const sink = yield* EventSink.EventSinkV2;
    yield* createThread(threadId);
    const { thread } = yield* orchestrator.getThreadRecords(threadId, []);
    yield* sink.write({
      events: [
        {
          id: EventId.make(`event:raise-behind-policy:${threadId}`),
          type: "thread.runtime-mode-updated",
          threadId,
          occurredAt: yield* DateTime.now,
          payload: { ...thread, runtimeMode: "full-access" },
        },
      ],
    });
  });

it.layer(layerWithCeiling)("runtime mode ceiling", (it) => {
  it.effect("refuses the user's own thread and mode changes above the ceiling", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const threadId = ThreadId.make("thread:ceiling-user");
      const create = {
        type: "thread.create",
        commandId: CommandId.make("create:ceiling-user:full"),
        threadId,
        projectId: ProjectId.make("project:dispatch-mode-limit"),
        title: "Full",
        modelSelection: { instanceId, model: "gpt-5" },
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
        createdBy: "user",
        creationSource: "web",
      } as const;
      const refusedCreate = yield* orchestrator.dispatch(create).pipe(Effect.flip);
      assert.ok(refusedCreate._tag === "OrchestratorRuntimeModeAboveCeilingError");
      assert.equal(refusedCreate.refused, "mode");
      assert.equal(refusedCreate.message, "Example Corp limits threads to Auto-accept edits.");
      assert.isNull(yield* projections.getThreadShell(threadId));

      yield* createThread(threadId);
      const raise = yield* orchestrator
        .dispatch({
          type: "thread.runtime-mode.set",
          commandId: CommandId.make("raise:ceiling-user"),
          threadId,
          runtimeMode: "auto",
        })
        .pipe(Effect.flip);
      assert.equal(raise._tag, "OrchestratorRuntimeModeAboveCeilingError");
      yield* orchestrator.dispatch({
        type: "thread.runtime-mode.set",
        commandId: CommandId.make("raise-to-ceiling:ceiling-user"),
        threadId,
        runtimeMode: "auto-accept-edits",
      });
      assert.equal((yield* projections.getThreadShell(threadId))?.runtimeMode, "auto-accept-edits");
    }),
  );

  it.effect("narrows an MCP caller's limit to the ceiling inside the lock", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const threadId = ThreadId.make("thread:ceiling-mcp");
      yield* createThread(threadId);
      const fullAccessCaller = { runtimeMode: "full-access", interactionMode: "default" } as const;
      const raise = yield* orchestrator
        .dispatch({
          type: "thread.runtime-mode.set",
          commandId: CommandId.make("raise:ceiling-mcp"),
          threadId,
          runtimeMode: "full-access",
        })
        .pipe(Effect.provideService(DispatchModeLimit, fullAccessCaller), Effect.flip);
      assert.equal(raise._tag, "OrchestratorRuntimeModeAboveCeilingError");

      const raisedThreadId = ThreadId.make("thread:ceiling-mcp-raised");
      yield* raiseBehindPolicy(raisedThreadId);
      const rename = yield* orchestrator
        .dispatch({
          type: "thread.metadata.update",
          commandId: CommandId.make("rename:ceiling-mcp"),
          threadId: raisedThreadId,
          title: "After",
        })
        .pipe(Effect.provideService(DispatchModeLimit, fullAccessCaller), Effect.flip);
      assert.equal(rename._tag, "OrchestratorThreadAboveModeLimitError");
      assert.equal((yield* projections.getThreadShell(raisedThreadId))?.title, "Before");
    }),
  );

  it.effect("refuses turns on a thread above the ceiling until its mode is lowered", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const threadId = ThreadId.make("thread:ceiling-raised");
      yield* raiseBehindPolicy(threadId);

      const refused = yield* orchestrator
        .dispatch(sendMessage(threadId, "first"))
        .pipe(Effect.flip);
      assert.ok(refused._tag === "OrchestratorRuntimeModeAboveCeilingError");
      assert.equal(refused.refused, "turn");
      assert.equal(
        refused.message,
        "Example Corp limits threads to Auto-accept edits. Switch this thread's mode to continue.",
      );
      assert.lengthOf((yield* orchestrator.getThreadRecords(threadId, ["runs"])).runs, 0);

      // The user's own housekeeping and the way back down stay open.
      yield* orchestrator.dispatch({
        type: "thread.metadata.update",
        commandId: CommandId.make("rename:ceiling-raised"),
        threadId,
        title: "After",
      });
      yield* orchestrator.dispatch({
        type: "thread.runtime-mode.set",
        commandId: CommandId.make("lower:ceiling-raised"),
        threadId,
        runtimeMode: "approval-required",
      });
      // Refusals record no receipt, so the same command goes through once the mode is lowered.
      yield* orchestrator.dispatch(sendMessage(threadId, "first"));
      assert.lengthOf((yield* orchestrator.getThreadRecords(threadId, ["runs"])).runs, 1);
      assert.equal((yield* projections.getThreadShell(threadId))?.title, "After");
    }),
  );

  it.effect("starts a queue that waited above the ceiling once the mode is lowered", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const sink = yield* EventSink.EventSinkV2;
      const threadId = ThreadId.make("thread:ceiling-queue");
      yield* createThread(threadId);
      yield* orchestrator.dispatch(sendMessage(threadId, "running"));
      yield* orchestrator.dispatch({
        ...sendMessage(threadId, "waiting"),
        dispatchMode: { type: "queue_after_active" },
      });
      // The policy arrives with the thread above it and its first run ending.
      const { thread, runs } = yield* orchestrator.getThreadRecords(threadId, ["runs"]);
      const [running, waiting] = runs;
      const occurredAt = yield* DateTime.now;
      yield* sink.write({
        events: [
          {
            id: EventId.make("event:ceiling-queue:raise"),
            type: "thread.runtime-mode-updated",
            threadId,
            occurredAt,
            payload: { ...thread, runtimeMode: "full-access" },
          },
          {
            id: EventId.make("event:ceiling-queue:complete"),
            type: "run.updated",
            threadId,
            runId: running!.id,
            providerInstanceId: running!.providerInstanceId,
            occurredAt,
            payload: { ...running!, status: "completed" },
          },
        ],
      });

      yield* orchestrator.dispatch({
        type: "thread.runtime-mode.set",
        commandId: CommandId.make("lower:ceiling-queue"),
        threadId,
        runtimeMode: "approval-required",
      });
      const started = (yield* orchestrator.getThreadRecords(threadId, ["runs"])).runs.find(
        (run) => run.id === waiting!.id,
      );
      assert.notEqual(started?.status, "queued");
    }),
  );
});
