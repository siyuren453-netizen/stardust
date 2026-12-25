import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { authenticateRawRouteWithScope } from "../http.ts";
import * as MailButlerService from "./mailButlerService.ts";
// @effect-diagnostics nodeBuiltinImport:off -- Attachment responses remove a controlled temporary file.
import * as NodeFSP from "node:fs/promises";
import * as Layer from "effect/Layer";

const READ_OPERATIONS = new Set(["status", "messages", "detail"]);
const OPERATIONS = new Set(["status", "messages", "detail", "sync", "action"]);
const FOLDERS = new Set([
  "inbox",
  "todo",
  "bills",
  "security",
  "builds",
  "promo",
  "archive",
  "all",
]);
const ACTIONS = new Set(["read", "unread", "flag", "unflag", "archive", "move_to_inbox"]);
const json = (status: number, body: unknown) =>
  HttpServerResponse.jsonUnsafe(body, { status, headers: { "cache-control": "no-store" } });
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const stringField = (body: Record<string, unknown>, key: string, required = false) => {
  const value = body[key];
  if (value === undefined && !required) return undefined;
  return typeof value === "string" && value.trim() ? value.trim() : null;
};
const validFolder = (value: unknown, allowAll = true) =>
  typeof value === "string" && FOLDERS.has(value) && (allowAll || value !== "all");

function validate(
  operation: string,
  body: Record<string, unknown>,
): { ok: true; value: unknown } | { ok: false } {
  if (operation === "status")
    return Object.keys(body).length === 0 ? { ok: true, value: {} } : { ok: false };
  if (operation === "messages") {
    const accountId = stringField(body, "accountId");
    const folder = body.folder;
    const query = body.query;
    if (accountId === null || (folder !== undefined && !validFolder(folder))) return { ok: false };
    if (query !== undefined && typeof query !== "string") return { ok: false };
    for (const key of ["unreadOnly", "flaggedOnly"])
      if (body[key] !== undefined && typeof body[key] !== "boolean") return { ok: false };
    for (const key of ["limit", "offset"])
      if (
        body[key] !== undefined &&
        (!Number.isInteger(body[key]) ||
          (key === "limit" && (body[key] as number) < 1) ||
          (key === "offset" && (body[key] as number) < 0) ||
          (key === "limit" && (body[key] as number) > 200))
      )
        return { ok: false };
    return {
      ok: true,
      value: {
        accountId: accountId ?? undefined,
        folder,
        query: query && query.trim() ? query.trim() : undefined,
        unreadOnly: body.unreadOnly,
        flaggedOnly: body.flaggedOnly,
        limit: body.limit,
        offset: body.offset,
      },
    };
  }
  if (operation === "detail") {
    const accountId = stringField(body, "accountId", true);
    const uid = body.uid;
    if (
      accountId === null ||
      (typeof uid !== "string" && typeof uid !== "number") ||
      (typeof uid === "string" && !uid.trim()) ||
      (body.folder !== undefined && !validFolder(body.folder, false))
    )
      return { ok: false };
    return { ok: true, value: { accountId, uid, folder: body.folder } };
  }
  if (operation === "sync") {
    const accountId = stringField(body, "accountId");
    if (accountId === null || (body.full !== undefined && typeof body.full !== "boolean"))
      return { ok: false };
    return { ok: true, value: { accountId: accountId ?? undefined, full: body.full } };
  }
  const accountId = stringField(body, "accountId", true);
  const uids = body.uids;
  const action = stringField(body, "action", true);
  if (
    !accountId ||
    !Array.isArray(uids) ||
    uids.length === 0 ||
    uids.length > 200 ||
    uids.some((uid) => typeof uid !== "string" || !uid.trim() || /[,\s\p{Cc}]/u.test(uid)) ||
    !action ||
    !ACTIONS.has(action) ||
    (body.sourceFolder !== undefined && !validFolder(body.sourceFolder, false)) ||
    (body.targetFolder !== undefined && !validFolder(body.targetFolder, false)) ||
    (action === "archive" &&
      !["todo", "bills", "security", "builds", "promo"].includes(String(body.targetFolder)))
  )
    return { ok: false };
  return {
    ok: true,
    value: {
      accountId,
      uids,
      action,
      sourceFolder: body.sourceFolder,
      targetFolder: body.targetFolder,
    },
  };
}

export const makeLayer = (service = MailButlerService.service) =>
  HttpRouter.add(
    "POST",
    "/api/custom/mail-butler/:operation",
    Effect.gen(function* () {
      const { operation } = yield* HttpRouter.params;
      if (!operation || !OPERATIONS.has(operation)) return json(404, { error: "未知操作" });
      yield* authenticateRawRouteWithScope(
        READ_OPERATIONS.has(operation) ? AuthOrchestrationReadScope : AuthOrchestrationOperateScope,
      );
      const request = yield* HttpServerRequest.HttpServerRequest;
      if (!request.headers["content-type"]?.toLowerCase().startsWith("application/json"))
        return json(400, { error: "请求必须是 JSON" });
      const body = yield* request.json.pipe(Effect.orElseSucceed(() => undefined));
      if (!isRecord(body)) return json(400, { error: "请求体无效" });
      const decoded = validate(operation, body);
      if (!decoded.ok) return json(400, { error: "请求参数无效" });
      const result =
        operation === "status"
          ? service.status
          : operation === "messages"
            ? service.messages(decoded.value as MailButlerService.MailButlerMessagesInput)
            : operation === "detail"
              ? service.detail(decoded.value as MailButlerService.MailButlerDetailInput)
              : operation === "sync"
                ? service.sync(decoded.value as MailButlerService.MailButlerSyncInput)
                : service.action(decoded.value as MailButlerService.MailButlerActionInput);
      return yield* result.pipe(
        Effect.tap(() => {
          if (service === MailButlerService.service) return Effect.void;
          if (operation === "sync") {
            const syncInput = decoded.value as MailButlerService.MailButlerSyncInput;
            return Clock.currentTimeMillis.pipe(
              Effect.map((updatedAt) =>
                MailButlerService.publishMailButlerChange({
                  operation: "sync",
                  ...(syncInput.accountId ? { accountId: syncInput.accountId } : {}),
                  updatedAt,
                }),
              ),
            );
          }
          if (operation === "action") {
            const actionInput = decoded.value as MailButlerService.MailButlerActionInput;
            return Clock.currentTimeMillis.pipe(
              Effect.map((updatedAt) =>
                MailButlerService.publishMailButlerChange({
                  operation: "action",
                  accountId: actionInput.accountId,
                  action: actionInput.action,
                  updatedAt,
                }),
              ),
            );
          }
          return Effect.void;
        }),
        Effect.map((value) => json(200, value)),
        Effect.catch((error) =>
          Effect.logWarning("mail-butler request failed.", {
            operation,
            errorType:
              typeof error === "object" && error !== null && "_tag" in error
                ? String(error._tag)
                : "unknown",
          }).pipe(Effect.as(json(503, { error: "mail-butler 暂时不可用" }))),
        ),
      );
    }),
  );

const makeAttachmentLayer = (service = MailButlerService.service) =>
  HttpRouter.add(
    "GET",
    "/api/custom/mail-butler/attachment",
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationReadScope);
      const request = yield* HttpServerRequest.HttpServerRequest;
      const query = new URL(request.url, "http://127.0.0.1").searchParams;
      const accountId = query.get("accountId");
      const uid = query.get("uid");
      const folder = query.get("folder") ?? "inbox";
      const index = Number(query.get("index"));
      const download = query.get("download") === "1";
      if (
        !accountId ||
        !uid ||
        !Number.isInteger(index) ||
        index < 0 ||
        !FOLDERS.has(folder) ||
        folder === "all"
      ) {
        return json(400, { error: "请求参数无效" });
      }
      const file = yield* service.attachment({ accountId, uid, folder, index });
      try {
        const disposition =
          download || /(?:html?|svg|xml|javascript|x-shockwave-flash)/iu.test(file.contentType)
            ? "attachment"
            : "inline";
        return yield* HttpServerResponse.file(file.path, {
          headers: {
            "content-type": file.contentType,
            "content-length": String(file.size),
            "x-content-type-options": "nosniff",
            "content-disposition": `${disposition}; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
            "cache-control": "no-store",
          },
        });
      } finally {
        yield* Effect.promise(() => NodeFSP.rm(file.path, { force: true }));
      }
    }),
  );

export const layer = Layer.mergeAll(makeLayer(), makeAttachmentLayer());
