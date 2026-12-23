import { OrchestratorMcpFailure } from "@t3tools/contracts";
import type { BotHomeSnapshot, BotItem } from "@t3tools/shared/custom/orca-bot-types";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import { BOT_DOCUMENT_BYTES, validBotSegment } from "../custom/botHomeFiles.ts";
import * as Home from "../custom/botHomeService.ts";
import * as Projection from "../orchestration-v2/ProjectionStore.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import { assertNotLinked } from "./linkOrigin.ts";
import * as Invocation from "./McpInvocationContext.ts";
import * as Access from "./McpToolAccess.ts";
import {
  assertFullAccess,
  assertLiveCaller,
  type Caller,
  readCaller,
  unavailable,
} from "./threadAccess.ts";

const Id = Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9_.-]{0,127}$/iu));
const Segment = Schema.String.check(Schema.makeFilter(validBotSegment));
const Status = Schema.Literals(["open", "in_progress", "needs_you", "done", "dismissed"]);
const ItemStatus = Schema.Union([Status, Schema.Literal("waiting")]);
const Kind = Schema.Literals(["task", "question", "proposal", "note"]);
const CommentKind = Schema.Literals(["comment", "decision"]);
const nonBlank = (max: number) =>
  Schema.String.check(Schema.isMaxLength(max), Schema.isPattern(/\S/u));
const DueAt = Schema.String.check(
  Schema.isPattern(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/u),
  Schema.makeFilter((value) => Number.isFinite(Date.parse(value))),
);
const SourceUrl = Schema.String.check(
  Schema.isMaxLength(2048),
  Schema.makeFilter((value) => {
    const url = URL.parse(value);
    return (
      url !== null &&
      (url.protocol === "http:" || url.protocol === "https:") &&
      !url.username &&
      !url.password
    );
  }),
);
const MemoryFile = Schema.String.check(
  Schema.makeFilter(
    (file) =>
      file === "SOUL.md" ||
      file === "MEMORY.md" ||
      (file.startsWith("memory/") && file.endsWith(".md") && validBotSegment(file.slice(7, -3))),
  ),
).annotate({ description: "SOUL.md, MEMORY.md, or memory/<topic>.md." });
const bot = {
  botId: Schema.optionalKey(Id.annotate({ description: "Defaults to this conversation's Bot." })),
};
const item = {
  itemId: Id,
  status: Schema.optionalKey(Status),
};
const Item = Schema.Struct({
  id: Id,
  title: Schema.String,
  body: Schema.String,
  kind: Schema.optionalKey(Kind),
  options: Schema.optionalKey(Schema.Array(Schema.String)),
  dueAt: Schema.optionalKey(Schema.String),
  sourceUrl: Schema.optionalKey(Schema.String),
  status: ItemStatus,
  assigneeBotId: Schema.NullOr(Id),
  threadId: Schema.NullOr(Schema.String),
  comments: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      author: Schema.String,
      kind: CommentKind,
      text: Schema.String,
      createdAt: Schema.String,
    }),
  ),
  createdAt: Schema.String,
  updatedAt: Schema.String,
});
const ItemResult = Schema.Struct({ botId: Id, item: Item });
const DocumentResult = Schema.Struct({ botId: Id, file: Schema.String });
const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    Invocation.McpInvocationContext,
    ThreadManagement.ThreadManagementService,
    Projection.ProjectionStoreV2,
    Home.BotHomeService,
  ],
};
const tool = <Name extends string, P extends Schema.Constraint, S extends Schema.Constraint>(
  name: Name,
  description: string,
  parameters: P,
  success: S,
  readOnly: boolean,
) =>
  Tool.make(name, { ...shared, description, parameters, success })
    .annotate(Tool.Readonly, readOnly)
    .annotate(Tool.Destructive, false)
    .annotate(McpSchema.EnabledWhen, Invocation.hiddenFromOutsideClients);

export const toolkit = Toolkit.make(
  tool(
    "bot_home_read",
    "Read your Bot's profile, work item counts, and names of memory topics and skills.",
    Schema.Struct(bot),
    Schema.Struct({
      botId: Id,
      name: Schema.String,
      description: Schema.NullOr(Schema.String),
      threadId: Schema.NullOr(Schema.String),
      itemCounts: Schema.Record(ItemStatus, Schema.Number),
      memoryTopics: Schema.Array(Schema.String),
      skills: Schema.Array(Schema.String),
    }),
    true,
  ),
  tool(
    "bot_items_list",
    "List your Bot's work items with their IDs, details, and comments. Filter by status if needed.",
    Schema.Struct({ ...bot, status: Schema.optionalKey(Status) }),
    Schema.Struct({ botId: Id, items: Schema.Array(Item) }),
    true,
  ),
  tool(
    "bot_item_upsert",
    "Create a work item in your Bot Home, or update the fields provided for itemId. A new item needs a title. For a user decision, set kind to question, status to needs_you, and give options.",
    Schema.Struct({
      ...bot,
      ...item,
      itemId: Schema.optionalKey(Id),
      title: Schema.optionalKey(nonBlank(300)),
      body: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(60_000))),
      kind: Schema.optionalKey(Kind),
      assigneeBotId: Schema.optionalKey(Schema.NullOr(Id)),
      options: Schema.optionalKey(Schema.Array(nonBlank(300)).check(Schema.isMaxLength(10))),
      dueAt: Schema.optionalKey(DueAt),
      sourceUrl: Schema.optionalKey(SourceUrl),
    }),
    ItemResult,
    false,
  ),
  tool(
    "bot_item_comment",
    "Record progress or an answer on a work item in your Bot Home. Optionally change its status in the same call.",
    Schema.Struct({
      ...bot,
      ...item,
      text: nonBlank(60_000),
      kind: Schema.optionalKey(CommentKind),
    }),
    ItemResult,
    false,
  ),
  tool(
    "bot_memory_read",
    "Read a Bot's soul, memory index, or named memory topic. Find topic names with bot_home_read.",
    Schema.Struct({ ...bot, file: MemoryFile }),
    Schema.Struct({ ...DocumentResult.fields, content: Schema.String }),
    true,
  ),
  tool(
    "bot_memory_write",
    "Add durable knowledge to your Bot Home. MEMORY.md takes one fact per call. SOUL.md and memory/<topic>.md append Markdown and keep the existing text.",
    Schema.Struct({ ...bot, file: MemoryFile, content: nonBlank(BOT_DOCUMENT_BYTES) }),
    DocumentResult,
    false,
  ),
  tool(
    "bot_skills_list",
    "List a Bot's skill names. Pass name to read that skill's instructions.",
    Schema.Struct({ ...bot, name: Schema.optionalKey(Segment) }),
    Schema.Struct({
      botId: Id,
      names: Schema.Array(Schema.String),
      content: Schema.optionalKey(Schema.String),
    }),
    true,
  ),
  tool(
    "bot_skill_write",
    "Create or replace a named skill in your Bot Home. Provide the complete SKILL.md content.",
    Schema.Struct({ ...bot, name: Segment, content: nonBlank(BOT_DOCUMENT_BYTES) }),
    Schema.Struct({ botId: Id, name: Schema.String }),
    false,
  ),
);

const invalid = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });
const denied = (message: string) =>
  new OrchestratorMcpFailure({ code: "capability_denied", message });
const homeFailure = (error: Home.BotHomeError) =>
  error.code === "storage" ? unavailable() : invalid(error.message);

const resolveBotCaller = Effect.fn("BotHomeMcpTools.resolveBotCaller")(function* (context: Caller) {
  const { scope, caller } = context;
  if (caller === undefined || scope.thread === undefined) {
    return yield* new OrchestratorMcpFailure({
      code: "thread_credential_required",
      message: "Bot Home tools require a conversation credential.",
    });
  }
  yield* assertNotLinked(context, "access Bot Homes");
  const projections = yield* Projection.ProjectionStoreV2;
  const run =
    caller.activeRunId === null
      ? undefined
      : yield* projections.getRun(caller.id, caller.activeRunId).pipe(Effect.mapError(unavailable));
  const speaker = run?.respondingAssistant;
  if (run?.respondingAssistant !== undefined && scope.thread.subagent !== true) {
    yield* assertLiveCaller({
      ...context,
      caller: { ...caller, providerInstanceId: run.providerInstanceId },
    });
  } else {
    yield* assertLiveCaller(context);
  }
  if (speaker !== undefined && scope.thread.subagent === true) {
    return yield* denied("A background subagent cannot act as the current speaker in a group.");
  }
  const isSubagentCaller =
    scope.thread.subagent === true || caller.lineage.relationshipToParent === "subagent";
  return {
    ...context,
    caller,
    assistantThreadId:
      speaker?.threadId ??
      (isSubagentCaller ? caller.id : (caller.assistantConversationOf ?? caller.id)),
  };
});

type BotCaller = Effect.Success<ReturnType<typeof resolveBotCaller>>;

const resolveHome = Effect.fn("BotHomeMcpTools.resolveHome")(function* (
  context: BotCaller,
  botId: string | undefined,
  write: boolean,
) {
  const homes = yield* Home.BotHomeService;
  const home = yield* homes.byThread(context.assistantThreadId).pipe(Effect.mapError(homeFailure));
  if (botId !== undefined && botId !== home?.id) {
    if (write)
      return yield* denied("Only the Bot speaking in this conversation can change its Bot Home.");
    yield* assertFullAccess(context, "Reading another Bot Home requires full access.");
    return yield* homes.get(botId).pipe(Effect.mapError(homeFailure));
  }
  if (home === null) return yield* invalid("This conversation has no Bot Home.");
  return home;
});

function reads<P extends { readonly botId?: string }, A, R>(
  handle: (params: P, home: BotHomeSnapshot) => Effect.Effect<A, OrchestratorMcpFailure, R>,
) {
  return Access.readsAsCaller((params: P) =>
    readCaller().pipe(
      Effect.flatMap(resolveBotCaller),
      Effect.flatMap((context) => resolveHome(context, params.botId, false)),
      Effect.flatMap((home) => handle(params, home)),
    ),
  );
}

function writes<P extends { readonly botId?: string }, A, R>(
  handle: (
    params: P,
    home: BotHomeSnapshot,
    context: BotCaller,
  ) => Effect.Effect<A, OrchestratorMcpFailure, R>,
) {
  return Access.actsAsCallerWithRun(resolveBotCaller, (params: P, context) =>
    Effect.gen(function* () {
      if (context.limits.interactionMode === "plan") {
        return yield* denied("Switch out of plan mode before changing Bot Home.");
      }
      const home = yield* resolveHome(context, params.botId, true);
      return yield* handle(params, home, context);
    }),
  );
}

function itemView({ details, assignee, status, ...item }: BotItem): typeof Item.Type {
  return {
    ...item,
    body: details,
    assigneeBotId: assignee === "owner" ? null : assignee,
    status: status === "planned" ? "open" : status === "closed" ? "done" : status,
  };
}

function savedItem(home: BotHomeSnapshot, itemId?: string) {
  const item =
    itemId === undefined ? home.items.at(-1) : home.items.find(({ id }) => id === itemId);
  return item === undefined
    ? Effect.fail(unavailable())
    : Effect.succeed({ botId: home.id, item: itemView(item) });
}

function readDocument(home: BotHomeSnapshot, file: string) {
  if (file === "SOUL.md") return home.soul;
  if (file === "MEMORY.md") return home.memory;
  return home.memoryTopics.find(({ topic }) => topic === file.slice(7, -3))?.content;
}

export const layer = Access.toLayer(toolkit, {
  bot_home_read: reads((_params, home) => {
    const { id: botId, name, description, threadId, itemCounts, memoryTopics, skills } = home;
    return Effect.succeed({
      botId,
      name,
      description,
      threadId,
      itemCounts: {
        open: itemCounts.open + itemCounts.planned,
        in_progress: itemCounts.in_progress,
        needs_you: itemCounts.needs_you,
        waiting: itemCounts.waiting,
        done: itemCounts.done + itemCounts.closed,
        dismissed: itemCounts.dismissed,
      },
      memoryTopics: memoryTopics.map(({ topic }) => topic),
      skills: skills.map(({ name }) => name),
    });
  }),
  bot_items_list: reads(({ status }, home) =>
    Effect.succeed({
      botId: home.id,
      items: home.items
        .map(itemView)
        .filter((item) => status === undefined || item.status === status),
    }),
  ),
  bot_item_upsert: writes(
    ({ botId: _botId, itemId, title, body, assigneeBotId, ...fields }, home, context) =>
      Effect.gen(function* () {
        const homes = yield* Home.BotHomeService;
        const patch = {
          ...fields,
          ...(body === undefined ? {} : { details: body }),
          ...(assigneeBotId === undefined ? {} : { assignee: assigneeBotId ?? "owner" }),
          ...(title === undefined ? {} : { title }),
        };
        if (itemId !== undefined) {
          const saved = yield* homes
            .patchItem(home.id, itemId, patch)
            .pipe(Effect.mapError(homeFailure));
          return yield* savedItem(saved, itemId);
        }
        if (title === undefined) return yield* invalid("Give a title to create a work item.");
        const saved = yield* homes
          .createItem(home.id, {
            ...patch,
            title,
            status: fields.status ?? "open",
            threadId: context.caller.id,
          })
          .pipe(Effect.mapError(homeFailure));
        return yield* savedItem(saved);
      }),
  ),
  bot_item_comment: writes(({ itemId, text, kind, status }, home) =>
    Effect.gen(function* () {
      const homes = yield* Home.BotHomeService;
      const saved = yield* homes
        .patchItem(home.id, itemId, {
          comment: { text, author: home.name, ...(kind === undefined ? {} : { kind }) },
          ...(status === undefined ? {} : { status }),
        })
        .pipe(Effect.mapError(homeFailure));
      return yield* savedItem(saved, itemId);
    }),
  ),
  bot_memory_read: reads(({ file }, home) => {
    const content = readDocument(home, file);
    return content === undefined
      ? Effect.fail(invalid("That memory topic does not exist."))
      : Effect.succeed({ botId: home.id, file, content });
  }),
  bot_memory_write: writes(({ file, content }, home) =>
    Effect.gen(function* () {
      const homes = yield* Home.BotHomeService;
      if (file === "MEMORY.md" && content.length > 16_000) {
        return yield* invalid("MEMORY.md takes one fact of up to 16,000 characters.");
      }
      const edit =
        file === "MEMORY.md"
          ? homes.writeMemory(home.id, { fact: content })
          : file === "SOUL.md"
            ? homes.writeSoul(home.id, content, "append")
            : homes.writeTopic(home.id, file.slice(7, -3), content, "append");
      yield* edit.pipe(Effect.mapError(homeFailure));
      return { botId: home.id, file };
    }),
  ),
  bot_skills_list: reads(({ name }, home) => {
    const names = home.skills.map(({ name }) => name);
    if (name === undefined) return Effect.succeed({ botId: home.id, names });
    const skill = home.skills.find((skill) => skill.name === name);
    return skill === undefined
      ? Effect.fail(invalid("That skill does not exist."))
      : Effect.succeed({ botId: home.id, names, content: skill.content });
  }),
  bot_skill_write: writes(({ name, content }, home) =>
    Effect.gen(function* () {
      const homes = yield* Home.BotHomeService;
      yield* homes.writeSkill(home.id, name, content).pipe(Effect.mapError(homeFailure));
      return { botId: home.id, name };
    }),
  ),
});
