// @effect-diagnostics nodeBuiltinImport:off - reads the native skill copies written by Bot Home.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  MessageId,
  NodeId,
  OrchestratorMcpFailure,
  type OrchestrationV2Run,
  ProviderInstanceId,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { McpSchema, McpServer } from "effect/ai";

import * as Config from "../config.ts";
import * as Home from "../custom/botHomeService.ts";
import * as Projection from "../orchestration-v2/ProjectionStore.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as Mcp from "./McpHttpServer.ts";
import * as Invocation from "./McpInvocationContext.ts";
import { liveThreadShell } from "./McpToolAccess.testkit.ts";

const root = ThreadId.make("research");
const conversation = ThreadId.make("research-conversation");
const group = ThreadId.make("group");
const outsider = ThreadId.make("ordinary");
const inactive = ThreadId.make("inactive");
const plan = ThreadId.make("research-plan");
const linked = ThreadId.make("research-linked");
const groupProvider = ProviderInstanceId.make("claude");
const groupRun = {
  id: RunId.make("group-run"),
  threadId: group,
  ordinal: 1,
  providerInstanceId: groupProvider,
  modelSelection: { instanceId: groupProvider, model: "claude" },
  providerThreadId: null,
  userMessageId: MessageId.make("group-message"),
  rootNodeId: NodeId.make("group-node"),
  activeAttemptId: null,
  status: "running",
  requestedAt: DateTime.makeUnsafe("2026-01-01T00:00:00.000Z"),
  startedAt: null,
  completedAt: null,
  checkpointId: null,
  contextHandoffId: null,
  respondingAssistant: {
    threadId: root,
    name: "Research",
    profile: { kind: "assistant", role: "Research", instructions: "" },
  },
} satisfies OrchestrationV2Run;
const client = McpSchema.McpServerClient.of({
  clientId: 1,
  clientCapabilities: {},
  clientInfo: { name: "bot-home-test", version: "1.0.0" },
  protocolVersion: "2025-06-18",
  initializePayload: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "bot-home-test", version: "1.0.0" },
  },
  getClient: Effect.die("unused"),
});
const invocation = (threadId: ThreadId): Invocation.McpInvocationScope => ({
  environmentId: EnvironmentId.make("environment:bot-home"),
  requestNamespace: "bot-home-test",
  thread: {
    threadId,
    providerSessionId: "session",
    providerInstanceId: ProviderInstanceId.make("codex"),
  },
  client: undefined,
  issuedAt: 0,
  capabilities: new Set(["orchestration"]),
});
const dependencies = Layer.mergeAll(
  Home.layer.pipe(
    Layer.provide(Config.layerTest(process.cwd(), { prefix: "stardust-bot-mcp-" })),
    Layer.provide(NodeServices.layer),
  ),
  Layer.mock(Projection.ProjectionStoreV2)({
    getRun: (id, runId) =>
      Effect.succeed(id === group && runId === groupRun.id ? groupRun : undefined),
  }),
  Layer.mock(ThreadManagement.ThreadManagementService)({
    getThreadShell: (id) =>
      Effect.succeed({
        ...liveThreadShell(id, {
          ...(id === inactive ? { activeRunId: null } : {}),
          ...(id === group ? { activeRunId: groupRun.id } : {}),
          ...(id === plan ? { interactionMode: "plan" } : {}),
          ...(id === outsider ? { runtimeMode: "approval-required" } : {}),
        }),
        ...(id === conversation || id === plan || id === linked
          ? { assistantConversationOf: root }
          : {}),
        ...(id === linked
          ? {
              linkOrigin: {
                sessionId: "link",
                label: "Linked",
                access: "approval-required" as const,
              },
            }
          : {}),
      }),
  }),
);
const serverLayer = Mcp.layerBotHomeToolkit.pipe(
  Layer.provideMerge(Mcp.layerInProcessMcpServer),
  Layer.provideMerge(dependencies),
);

const call = Effect.fn("BotHomeMcpToolsTest.call")(function* (
  name: string,
  args: Record<string, unknown> = {},
  scope = invocation(conversation),
) {
  const server = yield* McpServer.McpServer;
  return yield* server
    .callTool({ name, arguments: args })
    .pipe(
      Effect.provideService(Invocation.McpInvocationContext, scope),
      Effect.provideService(McpSchema.McpServerClient, client),
    );
});

const decodeFailure = Schema.decodeUnknownSync(Schema.fromJsonString(OrchestratorMcpFailure));
const failureCode = (result: Effect.Success<ReturnType<typeof call>>) => {
  expect(result.isError).toBe(true);
  return decodeFailure(
    result.content.map((part) => (part.type === "text" ? part.text : "")).join(""),
  ).code;
};

it.effect("selects the same home from the assistant, derived conversation, and group speaker", () =>
  Effect.gen(function* () {
    const homes = yield* Home.BotHomeService;
    yield* homes.upsert("research-bot", { name: "Research", threadId: root });
    yield* homes.upsert("other-bot", { name: "Other" });
    const direct = yield* call("bot_home_read", {}, invocation(root));
    expect(direct.structuredContent).toMatchObject({ botId: "research-bot", name: "Research" });
    expect((yield* call("bot_home_read")).structuredContent).toEqual(direct.structuredContent);
    const groupScope = invocation(group);
    const groupReply = {
      ...groupScope,
      thread: { ...groupScope.thread!, providerInstanceId: groupProvider },
    };
    expect((yield* call("bot_home_read", {}, groupReply)).structuredContent).toEqual(
      direct.structuredContent,
    );
    expect(
      (yield* call("bot_item_upsert", { title: "Group item" }, groupReply)).structuredContent,
    ).toMatchObject({ botId: "research-bot", item: { threadId: group } });
    expect((yield* call("bot_home_read", { botId: "other-bot" })).structuredContent).toMatchObject({
      botId: "other-bot",
    });
  }).pipe(Effect.provide(serverLayer)),
);

it.effect("rejects external, inactive, fenced, and out-of-scope callers and cross-Bot writes", () =>
  Effect.gen(function* () {
    const homes = yield* Home.BotHomeService;
    yield* homes.upsert("research-bot", { name: "Research", threadId: root });
    yield* homes.upsert("other-bot", { name: "Other" });
    const scope = invocation(conversation);
    const external = yield* Effect.flip(
      call("bot_item_upsert", { title: "External" }, { ...scope, thread: undefined }),
    );
    expect(external.message).toBe("Tool 'bot_item_upsert' not found");
    for (const [args, caller, code] of [
      [{}, invocation(inactive), "parent_not_active"],
      [{}, invocation(group), "parent_not_active"],
      [{}, invocation(plan), "capability_denied"],
      [{}, invocation(linked), "capability_denied"],
      [{}, { ...scope, capabilities: new Set<Invocation.McpCapability>() }, "capability_denied"],
      [{ botId: "other-bot" }, scope, "capability_denied"],
    ] as const) {
      expect(
        failureCode(yield* call("bot_item_upsert", { title: "Blocked", ...args }, caller)),
      ).toBe(code);
    }
    expect(failureCode(yield* call("bot_home_read", {}, invocation(outsider)))).toBe(
      "invalid_request",
    );
    expect(
      failureCode(yield* call("bot_home_read", { botId: "research-bot" }, invocation(outsider))),
    ).toBe("capability_denied");
    expect((yield* homes.get("research-bot")).items).toEqual([]);
    expect((yield* homes.get("other-bot")).items).toEqual([]);
  }).pipe(Effect.provide(serverLayer)),
);

it.effect(
  "creates decision cards, keeps partial updates, records comments, and emits item events",
  () =>
    Effect.gen(function* () {
      const homes = yield* Home.BotHomeService;
      yield* homes.upsert("research-bot", { name: "Research", threadId: root });
      yield* homes.upsert("other-bot", { name: "Other" });
      yield* homes.createItem("research-bot", { title: "Legacy", status: "planned" });
      const updates = yield* homes.subscribe;
      const question = {
        title: "What should we publish?",
        body: "Choose a report.",
        kind: "question",
        status: "needs_you",
        options: ["Summary", "Full report"],
        dueAt: "2026-12-08T12:00:00Z",
        sourceUrl: "https://example.com/report",
        assigneeBotId: "other-bot",
      };
      const created = yield* call("bot_item_upsert", question);
      expect(created.structuredContent).toMatchObject({
        item: { ...question, threadId: conversation },
      });
      const itemId = (yield* homes.get("research-bot")).items.at(-1)?.id;
      expect(itemId).toBeDefined();
      expect((yield* call("bot_items_list", { status: "open" })).structuredContent).toMatchObject({
        items: [{ title: "Legacy", status: "open" }],
      });
      expect(
        (yield* call("bot_items_list", { status: "needs_you" })).structuredContent,
      ).toMatchObject({ items: [{ title: question.title, options: question.options }] });
      expect(
        (yield* call("bot_item_upsert", { itemId, body: "Updated" })).structuredContent,
      ).toMatchObject({ item: { ...question, body: "Updated" } });
      expect(
        (yield* call("bot_item_comment", {
          itemId,
          text: "Publish the summary",
          kind: "decision",
          status: "done",
        })).structuredContent,
      ).toMatchObject({
        item: {
          status: "done",
          comments: [{ author: "Research", text: "Publish the summary", kind: "decision" }],
        },
      });
      expect((yield* call("bot_home_read")).structuredContent).toMatchObject({
        itemCounts: { open: 1, needs_you: 0, done: 1, dismissed: 0 },
      });
      expect(
        (yield* call("bot_item_upsert", { itemId, status: "dismissed" })).structuredContent,
      ).toMatchObject({
        item: { status: "dismissed" },
      });
      expect((yield* call("bot_items_list", { status: "done" })).structuredContent).toMatchObject({
        items: [],
      });
      expect(
        (yield* Effect.flip(call("bot_item_upsert", { title: "Invalid", status: "invalid" }))).code,
      ).toBe(-32602);
      expect(
        (yield* Effect.flip(
          call("bot_item_upsert", { title: "Invalid", sourceUrl: "file:///private" }),
        )).code,
      ).toBe(-32602);
      expect(yield* Stream.runCollect(Stream.take(updates, 4))).toEqual(
        Array.from({ length: 4 }, () => ({ botId: "research-bot", kind: "items" })),
      );
    }).pipe(Effect.scoped, Effect.provide(serverLayer)),
);

it.effect(
  "preserves handwritten memory and soul, synchronizes skills, and emits document events",
  () =>
    Effect.gen(function* () {
      const homes = yield* Home.BotHomeService;
      const home = yield* homes.upsert("research-bot", { name: "Research", threadId: root });
      const memory = "# Owner notes\n\n```md\n- Keep this example\n```\n";
      yield* homes.writeMemory(home.id, { content: memory });
      yield* homes.writeSoul(home.id, "# Owner instructions\nKeep these.\n");
      yield* homes.writeTopic(home.id, "notes", "# Owner topic\nKeep this too.\n");
      const updates = yield* homes.subscribe;
      for (const [file, content] of [
        ["MEMORY.md", "Use tea"],
        ["SOUL.md", "Speak plainly."],
      ]) {
        expect((yield* call("bot_memory_write", { file, content })).structuredContent).toEqual({
          botId: home.id,
          file,
        });
      }
      const topicFile = "memory/notes.md";
      const topicEdits = yield* Effect.forEach(
        ["Prefer primary sources.", "Keep quotations short."],
        (content) => call("bot_memory_write", { file: topicFile, content }),
        { concurrency: "unbounded" },
      );
      for (const edit of topicEdits) {
        expect(edit.structuredContent).toEqual({ botId: home.id, file: topicFile });
      }
      const read = yield* homes.get(home.id);
      expect(read.memory).toContain(memory.trimEnd());
      expect(read.memory).toMatch(/\n- \d{4}-\d{2}-\d{2} Use tea/u);
      expect(read.soul).toMatch(/^# Owner instructions\nKeep these\.\n+[\s\S]*Speak plainly\./u);
      expect((yield* call("bot_memory_read", { file: topicFile })).structuredContent).toMatchObject(
        {
          content: expect.stringContaining("# Owner topic\nKeep this too.\n"),
        },
      );
      expect(read.memoryTopics[0]?.content).toContain("Prefer primary sources.");
      expect(read.memoryTopics[0]?.content).toContain("Keep quotations short.");
      expect(
        (yield* Effect.flip(
          call("bot_memory_write", { file: "memory/../escape.md", content: "Invalid" }),
        )).code,
      ).toBe(-32602);
      const skill = { name: "verify-references", content: "# Verify references\nOpen the source." };
      expect((yield* call("bot_skill_write", skill)).structuredContent).toEqual({
        botId: home.id,
        name: skill.name,
      });
      expect((yield* call("bot_skills_list", { name: skill.name })).structuredContent).toEqual({
        botId: home.id,
        names: [skill.name],
        content: skill.content,
      });
      for (const folder of ["skills", ".agents/skills", ".claude/skills"]) {
        const path = NodePath.join(home.homeDir, folder, skill.name, "SKILL.md");
        expect(yield* Effect.promise(() => NodeFSP.readFile(path, "utf8"))).toBe(skill.content);
      }
      expect(yield* Stream.runCollect(Stream.take(updates, 5))).toEqual(
        ["memory", "soul", "memory", "memory", "skills"].map((kind) => ({ botId: home.id, kind })),
      );
    }).pipe(Effect.scoped, Effect.provide(serverLayer)),
);
