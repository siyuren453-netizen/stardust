import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  CommandId,
  MessageId,
  ThreadId,
} from "@t3tools/contracts";
import { isBotMascotAvatar, type BotMascotAvatar } from "@t3tools/shared/custom/orca-bot-mascots";
import {
  BOT_ITEM_KINDS,
  BOT_ITEM_STATUSES,
  BOT_RUN_OUTCOMES,
  BOT_RUN_TRIGGERS,
  type BotHomeSnapshot,
} from "@t3tools/shared/custom/orca-bot-types";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { authenticateRawRouteWithScope } from "../http.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import { ThreadManagementService } from "../orchestration-v2/ThreadManagementService.ts";
import * as Home from "./botHomeService.ts";
import { BOT_RUN_ACTIONS, BOT_RUN_LIMIT, botActionId } from "./botHomeRuns.ts";
import * as Import from "./botImportService.ts";
import { boundedString, optionalString } from "./customInput.ts";

const base = "/api/custom/bots";
const bot = `${base}/:botId` as const;
const threadId = Schema.NullOr(boundedString(128).check(Schema.isPattern(/\S/u)));
const avatar = Schema.String.pipe(
  Schema.refine(
    (value): value is "custom" | BotMascotAvatar => value === "custom" || isBotMascotAvatar(value),
  ),
);
const homeUpdate = Schema.Struct({
  name: optionalString(200),
  threadId: Schema.optionalKey(threadId),
  avatar: Schema.optionalKey(avatar),
  templateId: Schema.optionalKey(Schema.NullOr(boundedString(100))),
});
const content = Schema.Struct({ content: boundedString(1024 * 1024) });
const memoryUpdate = Schema.Union([content, Schema.Struct({ fact: boundedString(16_000) })]);
const forget = Schema.Union([
  Schema.Struct({ fact: boundedString(16_000) }),
  Schema.Struct({ keyword: boundedString(16_000) }),
]);
const itemFields = {
  details: optionalString(60_000),
  kind: Schema.optionalKey(Schema.Literals(BOT_ITEM_KINDS)),
  options: Schema.optionalKey(Schema.Array(boundedString(1_000)).check(Schema.isMaxLength(8))),
  dueAt: optionalString(100),
  sourceUrl: optionalString(4_096),
  status: Schema.optionalKey(Schema.Literals(BOT_ITEM_STATUSES)),
  threadId: Schema.optionalKey(threadId),
  assignee: optionalString(128),
  comment: Schema.optionalKey(
    Schema.Struct({
      text: boundedString(60_000),
      kind: Schema.optionalKey(Schema.Literals(["comment", "decision"])),
    }),
  ),
};
const newItem = Schema.Struct({ ...itemFields, title: boundedString(300) });
const itemPatch = Schema.Struct({ ...itemFields, title: optionalString(300) });
const runId = boundedString(256).check(Schema.isPattern(/\S/u));
const runDate = Schema.String.check(
  Schema.makeFilter((value) => Number.isFinite(Date.parse(value))),
);
const runWrite = Schema.Union([
  Schema.Struct({
    action: Schema.Literal("trigger"),
    trigger: Schema.Literals(["tidy", "look_around"]),
  }),
  Schema.Struct({
    action: Schema.Literal("start"),
    trigger: Schema.Literals(BOT_RUN_TRIGGERS),
    title: boundedString(300),
    id: Schema.optionalKey(runId),
    startedAt: Schema.optionalKey(runDate),
    threadId: Schema.optionalKey(threadId),
    parentThreadId: Schema.optionalKey(threadId),
    scheduleId: Schema.optionalKey(threadId),
  }),
  Schema.Struct({
    action: Schema.Literal("finish"),
    id: runId,
    status: Schema.Literals(BOT_RUN_OUTCOMES),
    finishedAt: Schema.optionalKey(runDate),
    summary: Schema.optionalKey(Schema.NullOr(boundedString(2_000))),
    error: Schema.optionalKey(Schema.NullOr(boundedString(1_000))),
  }),
]);
const source = { sourcePath: boundedString(4096) };
const previewInput = Schema.Struct(source);
const executeInput = Schema.Struct({
  ...source,
  name: optionalString(200),
  avatar: Schema.optionalKey(avatar),
  threadId: Schema.optionalKey(threadId),
  includeSoul: Schema.optionalKey(Schema.Boolean),
  includeMemory: Schema.optionalKey(Schema.Boolean),
  includeSkills: Schema.optionalKey(Schema.Boolean),
});

const noStore = { "cache-control": "no-store" };
const json = (value: unknown, status = 200) =>
  HttpServerResponse.jsonUnsafe(value, { status, headers: noStore });
const fail = (status: number, errorCode: string, error: string) =>
  Effect.succeed(json({ ok: false, errorCode, error }, status));
const invalid = () => new Home.BotHomeError({ code: "invalid", message: "请求数据格式有误。" });

const body = Effect.fn("BotHomeRoute.body")(function* <S extends Schema.ConstraintDecoder<unknown>>(
  schema: S,
) {
  const request = yield* HttpServerRequest.HttpServerRequest;
  return yield* request.json.pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(schema)),
    Effect.mapError(() => invalid()),
  );
});

const httpStatus = { invalid: 400, missing: 404, conflict: 409, storage: 500 } as const;

function route<E extends Home.BotHomeError | ProjectionStore.ProjectionStoreV2Error, R>(
  method: "GET" | "PUT" | "POST" | "PATCH" | "DELETE",
  path: string,
  scope: typeof AuthOrchestrationReadScope | typeof AuthOrchestrationOperateScope,
  handle: (
    params: Readonly<Record<string, string | undefined>>,
  ) => Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
) {
  return HttpRouter.add(
    method,
    path as `/${string}`,
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(scope);
      return yield* handle(yield* HttpRouter.params);
    }).pipe(
      Effect.catch((error) => {
        switch (error._tag) {
          case "EnvironmentAuthInvalidError":
            return fail(401, "unauthorized", "请先登录。");
          case "EnvironmentScopeRequiredError":
            return fail(403, "forbidden", "缺少助手访问权限。");
          case "BotHomeError":
            return fail(httpStatus[error.code], error.code, error.message);
          default:
            return fail(500, "internal_error", "无法读取助手资料。");
        }
      }),
    ),
  );
}

const readRoute = <E extends Home.BotHomeError | ProjectionStore.ProjectionStoreV2Error, R>(
  path: string,
  handle: (
    params: Readonly<Record<string, string | undefined>>,
  ) => Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
) => route("GET", path, AuthOrchestrationReadScope, handle);

const saved = (effect: Effect.Effect<BotHomeSnapshot, Home.BotHomeError>, status = 200) =>
  Effect.map(effect, (bot) => json({ ok: true, bot }, status));

export const layer = Layer.mergeAll(
  readRoute(base, () =>
    Effect.gen(function* () {
      const homes = yield* Home.BotHomeService;
      return json({ ok: true, bots: yield* homes.list() });
    }),
  ),
  readRoute(base + "/by-thread/:threadId", ({ threadId }) =>
    Effect.gen(function* () {
      const homes = yield* Home.BotHomeService;
      const id = ThreadId.make(threadId ?? "");
      const current = yield* homes.byThread(id);
      if (current) return json({ ok: true, bot: current });
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const thread = yield* projections.findThread(id);
      const root = thread?.assistantConversationOf
        ? yield* projections.findThread(thread.assistantConversationOf)
        : thread;
      const assistant =
        root?.assistantProfile === undefined
          ? undefined
          : { name: root.title, profile: root.assistantProfile };
      const snapshot = root ? yield* homes.byThread(root.id, assistant) : null;
      return json({ ok: true, bot: snapshot });
    }),
  ),
  readRoute(bot, ({ botId }) =>
    Effect.gen(function* () {
      const homes = yield* Home.BotHomeService;
      return yield* saved(homes.get(botId ?? ""));
    }),
  ),
  readRoute(bot + "/runs", ({ botId }) =>
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const query = new URLSearchParams(request.url.split("?")[1]);
      const offset = Number(query.get("offset") ?? 0);
      const limit = Number(query.get("limit") ?? BOT_RUN_LIMIT);
      if (
        !Number.isInteger(offset) ||
        offset < 0 ||
        offset > BOT_RUN_LIMIT ||
        !Number.isInteger(limit) ||
        limit < 1 ||
        limit > BOT_RUN_LIMIT
      )
        return yield* invalid();
      const homes = yield* Home.BotHomeService;
      return json({ ok: true, ...(yield* homes.listRuns(botId ?? "", offset, limit)) });
    }),
  ),
  route("POST", bot + "/runs", AuthOrchestrationOperateScope, ({ botId }) =>
    Effect.gen(function* () {
      const input = yield* body(runWrite);
      const homes = yield* Home.BotHomeService;
      const id = botId ?? "";
      if (input.action === "start")
        return json({ ok: true, run: yield* homes.recordRunStart(id, input) }, 201);
      if (input.action === "finish") {
        const run = yield* homes.recordRunFinish(id, input.id, input);
        return run ? json({ ok: true, run }) : yield* fail(404, "missing", "找不到这次运行。");
      }

      const home = yield* homes.get(id);
      if (!home.threadId) return yield* invalid();
      const threads = yield* ThreadManagementService;
      const unavailable = (cause?: unknown) =>
        new Home.BotHomeError({
          code: "conflict",
          message: "无法启动助手运行。",
          cause,
        });
      const source = yield* threads
        .getThreadShell(ThreadId.make(home.threadId))
        .pipe(Effect.mapError(unavailable));
      if (!source || source.deletedAt || source.archivedAt) return yield* unavailable();
      const key = botActionId(input.trigger);
      const thread = ThreadId.make(key);
      const { title, prompt } = BOT_RUN_ACTIONS[input.trigger];
      yield* threads
        .dispatch({
          type: "thread.create",
          threadId: thread,
          commandId: CommandId.make(key + ":create"),
          projectId: source.projectId,
          title,
          titleRenamed: true,
          assistantConversationOf: source.id,
          modelSelection: source.modelSelection,
          runtimeMode: source.runtimeMode,
          interactionMode: source.interactionMode,
          branch: source.branch,
          worktreePath: source.worktreePath,
          createdBy: "user",
          creationSource: "server",
        })
        .pipe(Effect.mapError(unavailable));
      const run = yield* homes.recordRunStart(id, {
        id: key,
        trigger: input.trigger,
        title,
        threadId: thread,
      });
      yield* threads
        .sendToThread({
          projectId: source.projectId,
          threadId: thread,
          commandId: CommandId.make(key),
          messageId: MessageId.make(key),
          text: prompt,
          modelSelection: source.modelSelection,
          attachments: [],
          mode: "queue",
          createdBy: "user",
          creationSource: "server",
        })
        .pipe(
          Effect.tapError((cause) =>
            homes
              .recordRunFinish(id, key, {
                status: "failed",
                error: cause.message,
              })
              .pipe(Effect.ignore),
          ),
          Effect.mapError(unavailable),
        );
      return json({ ok: true, run }, 201);
    }),
  ),
  route("PUT", bot, AuthOrchestrationOperateScope, ({ botId }) =>
    Effect.gen(function* () {
      const input = yield* body(homeUpdate);
      const homes = yield* Home.BotHomeService;
      return yield* saved(homes.upsert(botId ?? "", input));
    }),
  ),
  route("DELETE", bot, AuthOrchestrationOperateScope, ({ botId }) =>
    Effect.gen(function* () {
      const homes = yield* Home.BotHomeService;
      yield* homes.remove(botId ?? "");
      return json({ ok: true });
    }),
  ),
  route("PUT", bot + "/soul", AuthOrchestrationOperateScope, ({ botId }) =>
    Effect.gen(function* () {
      const input = yield* body(content);
      const homes = yield* Home.BotHomeService;
      return yield* saved(homes.writeSoul(botId ?? "", input.content));
    }),
  ),
  route("PUT", bot + "/memory", AuthOrchestrationOperateScope, ({ botId }) =>
    Effect.gen(function* () {
      const input = yield* body(memoryUpdate);
      const homes = yield* Home.BotHomeService;
      return yield* saved(homes.writeMemory(botId ?? "", input));
    }),
  ),
  route("POST", bot + "/memory/forget", AuthOrchestrationOperateScope, ({ botId }) =>
    Effect.gen(function* () {
      const input = yield* body(forget);
      const homes = yield* Home.BotHomeService;
      return yield* saved(homes.forgetFact(botId ?? "", input));
    }),
  ),
  ...(["PUT", "DELETE"] as const).map((method) =>
    route(
      method,
      bot + "/memory/topics/:topic",
      AuthOrchestrationOperateScope,
      ({ botId, topic }) =>
        Effect.gen(function* () {
          const value = method === "PUT" ? (yield* body(content)).content : null;
          const homes = yield* Home.BotHomeService;
          return yield* saved(homes.writeTopic(botId ?? "", topic ?? "", value));
        }),
    ),
  ),
  ...(["PUT", "DELETE"] as const).map((method) =>
    route(
      method,
      bot + "/skills/:skillName",
      AuthOrchestrationOperateScope,
      ({ botId, skillName }) =>
        Effect.gen(function* () {
          const value = method === "PUT" ? (yield* body(content)).content : null;
          const homes = yield* Home.BotHomeService;
          return yield* saved(homes.writeSkill(botId ?? "", skillName ?? "", value));
        }),
    ),
  ),
  route("POST", bot + "/avatar", AuthOrchestrationOperateScope, ({ botId }) =>
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const bytes = new Uint8Array(
        yield* request.arrayBuffer.pipe(Effect.mapError(() => invalid())),
      );
      const mime = request.headers["content-type"]?.split(";")[0]?.trim().toLowerCase() ?? "";
      const homes = yield* Home.BotHomeService;
      return yield* saved(homes.setAvatar(botId ?? "", { bytes, mime }));
    }),
  ),
  readRoute(bot + "/avatar", ({ botId }) =>
    Effect.gen(function* () {
      const homes = yield* Home.BotHomeService;
      const upload = yield* homes.getAvatar(botId ?? "");
      return HttpServerResponse.uint8Array(upload.bytes, {
        contentType: upload.mime,
        headers: { ...noStore, "x-content-type-options": "nosniff" },
      });
    }),
  ),
  route("POST", bot + "/items", AuthOrchestrationOperateScope, ({ botId }) =>
    Effect.gen(function* () {
      const input = yield* body(newItem);
      const homes = yield* Home.BotHomeService;
      return yield* saved(homes.createItem(botId ?? "", input), 201);
    }),
  ),
  route("PATCH", bot + "/items/:itemId", AuthOrchestrationOperateScope, ({ botId, itemId }) =>
    Effect.gen(function* () {
      const input = yield* body(itemPatch);
      const homes = yield* Home.BotHomeService;
      return yield* saved(homes.patchItem(botId ?? "", itemId ?? "", input));
    }),
  ),
  route("DELETE", bot + "/items/:itemId", AuthOrchestrationOperateScope, ({ botId, itemId }) =>
    Effect.gen(function* () {
      const homes = yield* Home.BotHomeService;
      return yield* saved(homes.removeItem(botId ?? "", itemId ?? ""));
    }),
  ),
  route("GET", base + "/import/sources", AuthOrchestrationOperateScope, () =>
    Effect.gen(function* () {
      const imports = yield* Import.BotImportService;
      return json({ ok: true, sources: yield* imports.listSources() });
    }),
  ),
  route("POST", base + "/import/preview", AuthOrchestrationOperateScope, () =>
    Effect.gen(function* () {
      const input = yield* body(previewInput);
      const imports = yield* Import.BotImportService;
      return json({ ok: true, preview: yield* imports.previewImport(input.sourcePath) });
    }),
  ),
  route("POST", base + "/import/execute", AuthOrchestrationOperateScope, () =>
    Effect.gen(function* () {
      const input = yield* body(executeInput);
      const imports = yield* Import.BotImportService;
      return yield* saved(imports.executeImport(input), 201);
    }),
  ),
);
