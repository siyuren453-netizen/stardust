import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts";
import * as ByteSize from "effect/ByteSize";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import * as HttpIncomingMessage from "effect/http/HttpIncomingMessage";

import { authenticateRawRouteWithScope, downloadContentDisposition } from "../http.ts";
import { requestUrl } from "../requestUrl.ts";
import { makeHostFsRoutes } from "./fileTransferHostFs.ts";
import * as FileTransferService from "./fileTransferService.ts";

const SSE_HEARTBEAT_INTERVAL = Duration.seconds(25);
const MAX_TEXT_JSON_BODY_BYTES = 6 * 1024 * 1024;
const MAX_CLEAR_JSON_BODY_BYTES = 16 * 1024;
const decodeUnknownJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));

const SAFE_INLINE_IMAGE_MIME_TYPES: ReadonlySet<string> = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/bmp",
  "image/avif",
]);

const DOWNLOAD_MIME_TYPE_PATTERN = /^[\w!#$&^.+-]+\/[\w!#$&^.+-]+$/;
const XML_DOCUMENT_MIME_TYPE_PATTERN = /(?:\/xml(?:$|-)|\+xml$)/i;

function jsonNoStore(body: unknown, status = 200) {
  return HttpServerResponse.jsonUnsafe(body, {
    status,
    headers: { "cache-control": "no-store" },
  });
}

function emptyNoStore(status: number) {
  return HttpServerResponse.empty({
    status,
    headers: { "cache-control": "no-store" },
  });
}

function parseJsonRecord(raw: unknown): Record<string, unknown> | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return null;
  }
  return raw as Record<string, unknown>;
}

function extractSearchParams(request: HttpServerRequest.HttpServerRequest): URLSearchParams {
  const parsed = requestUrl(request);
  if (Option.isSome(parsed)) {
    return parsed.value.searchParams;
  }
  const queryIndex = request.url.indexOf("?");
  return new URLSearchParams(queryIndex === -1 ? "" : request.url.slice(queryIndex + 1));
}

function parseOptionalNonNegativeInt(raw: string | null | undefined): number | undefined {
  if (raw === null || raw === undefined) {
    return undefined;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0 || !/^\d+$/u.test(trimmed)) {
    return undefined;
  }
  const value = Number.parseInt(trimmed, 10);
  return Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function safeDownloadMimeType(mimeType: string): string {
  const base = mimeType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  if (
    !DOWNLOAD_MIME_TYPE_PATTERN.test(base) ||
    base === "text/html" ||
    XML_DOCUMENT_MIME_TYPE_PATTERN.test(base)
  ) {
    return "application/octet-stream";
  }
  return base;
}

function parseByteRange(
  header: string,
  totalSize: number,
):
  | { readonly _tag: "Unsatisfiable" }
  | {
      readonly _tag: "Range";
      readonly start: number;
      readonly end: number;
      readonly length: number;
      readonly contentRange: string;
    }
  | null {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header.trim());
  if (!match || (!match[1] && !match[2])) {
    return null;
  }
  const first = match[1] ? Number(match[1]) : null;
  const last = match[2] ? Number(match[2]) : null;
  if (
    (first !== null && (!Number.isSafeInteger(first) || first < 0)) ||
    (last !== null && (!Number.isSafeInteger(last) || last < 0))
  ) {
    return { _tag: "Unsatisfiable" };
  }
  if (first !== null && last !== null && last < first) {
    return null;
  }
  if (totalSize === 0 || (first !== null && first >= totalSize) || (first === null && last === 0)) {
    return { _tag: "Unsatisfiable" };
  }
  const start = first ?? Math.max(0, totalSize - last!);
  const end = first === null || last === null || last >= totalSize ? totalSize - 1 : last;
  return {
    _tag: "Range",
    start,
    end,
    length: end - start + 1,
    contentRange: `bytes ${start}-${end}/${totalSize}`,
  };
}

function formatSseEvent(eventName: string, data: unknown): string {
  return `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
}

const unauthorizedResponse = () =>
  Effect.succeed(
    jsonNoStore(
      {
        ok: false,
        errorCode: "unauthorized",
        error: "需要登录后才能访问文件互传。",
        message: "Authentication required.",
      },
      401,
    ),
  );

const forbiddenResponse = () =>
  Effect.succeed(
    jsonNoStore(
      {
        ok: false,
        errorCode: "forbidden",
        error: "当前会话缺少操作文件互传的权限。",
        message: "Insufficient permission scope.",
      },
      403,
    ),
  );

const internalErrorResponse = () =>
  jsonNoStore(
    {
      ok: false,
      errorCode: "internal_error",
      error: "处理文件互传请求失败，请稍后重试。",
      message: "File transfer request failed.",
    },
    500,
  );

// Request middleware already owns the HTTP route span.
const handleDeleteItem = Effect.fnUntraced(
  function* () {
    yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
    const params = yield* HttpRouter.params;
    const id = params.id ?? "";
    const fileTransfer = yield* FileTransferService.FileTransferService;
    const result = yield* fileTransfer.deleteItem(id);
    return jsonNoStore({
      ok: true,
      deleted: result.deleted,
      id: result.id,
      version: result.version,
    });
  },
  Effect.catchTags({
    EnvironmentAuthInvalidError: unauthorizedResponse,
    EnvironmentScopeRequiredError: forbiddenResponse,
    FileTransferValidationError: (error) =>
      Effect.succeed(
        jsonNoStore(
          {
            ok: false,
            errorCode: "invalid_request",
            error: error.message,
            message: error.message,
          },
          400,
        ),
      ),
    FileTransferNotFoundError: (error) =>
      Effect.succeed(
        jsonNoStore(
          {
            ok: false,
            errorCode: "not_found",
            error: error.message,
            message: error.message,
          },
          404,
        ),
      ),
  }),
  Effect.orElseSucceed(internalErrorResponse),
);

// Request middleware already owns the HTTP route span.
const handleDownloadItem = Effect.fnUntraced(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const isHead = request.method === "HEAD";
  return yield* Effect.gen(function* () {
    yield* authenticateRawRouteWithScope(AuthOrchestrationReadScope);
    const params = yield* HttpRouter.params;
    const id = params.id ?? "";
    const searchParams = extractSearchParams(request);
    const wantsInline = searchParams.get("inline") === "1";

    const fileTransfer = yield* FileTransferService.FileTransferService;
    const resolved = yield* fileTransfer.resolveDownloadFile(id);

    const canInlinePreview =
      wantsInline &&
      resolved.item.isImage === true &&
      SAFE_INLINE_IMAGE_MIME_TYPES.has(resolved.item.mimeType);

    const headers: Record<string, string> = {
      "Accept-Ranges": "bytes",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      // no-transform keeps compression middleware from altering Content-Length or Range offsets.
      "Cache-Control": "private, no-store, no-transform",
      "Content-Type": canInlinePreview
        ? resolved.item.mimeType
        : safeDownloadMimeType(resolved.item.mimeType),
      "Content-Disposition": canInlinePreview
        ? downloadContentDisposition(resolved.item.name).replace(/^attachment/u, "inline")
        : downloadContentDisposition(resolved.item.name),
    };

    if (isHead) {
      headers["Content-Length"] = String(resolved.sizeBytes);
      return HttpServerResponse.empty({ status: 200, headers });
    }

    const rangeHeader = request.headers.range;
    const ifRangeHeader = request.headers["if-range"];
    let status = 200;
    let start = 0;
    let length = resolved.sizeBytes;

    if (rangeHeader !== undefined && ifRangeHeader === undefined) {
      const parsedRange = parseByteRange(rangeHeader, resolved.sizeBytes);
      if (parsedRange?._tag === "Unsatisfiable") {
        return HttpServerResponse.empty({
          status: 416,
          headers: {
            ...headers,
            "Content-Range": `bytes */${resolved.sizeBytes}`,
          },
        });
      }
      if (parsedRange?._tag === "Range") {
        status = 206;
        start = parsedRange.start;
        length = parsedRange.length;
        headers["Content-Range"] = parsedRange.contentRange;
      }
    }

    headers["Content-Length"] = String(length);
    if (length === 0) {
      return HttpServerResponse.empty({ status, headers });
    }

    const fileSystem = yield* FileSystem.FileSystem;
    const bodyStream = fileSystem.stream(resolved.filePath, {
      offset: start,
      bytesToRead: length,
    });
    return HttpServerResponse.stream(bodyStream, { status, headers });
  }).pipe(
    Effect.catchTags({
      EnvironmentAuthInvalidError: () =>
        isHead ? Effect.succeed(emptyNoStore(401)) : unauthorizedResponse(),
      EnvironmentScopeRequiredError: () =>
        isHead ? Effect.succeed(emptyNoStore(403)) : forbiddenResponse(),
      FileTransferValidationError: (error) =>
        Effect.succeed(
          isHead
            ? emptyNoStore(400)
            : jsonNoStore(
                {
                  ok: false,
                  errorCode: "invalid_request",
                  error: error.message,
                  message: error.message,
                },
                400,
              ),
        ),
      FileTransferNotFoundError: (error) =>
        Effect.succeed(
          isHead
            ? emptyNoStore(404)
            : jsonNoStore(
                {
                  ok: false,
                  errorCode: "not_found",
                  error: error.message,
                  message: error.message,
                },
                404,
              ),
        ),
    }),
    Effect.orElseSucceed(() => (isHead ? emptyNoStore(500) : internalErrorResponse())),
  );
});

export function makeFileTransferRoutes() {
  const listRoute = HttpRouter.add(
    "GET",
    "/api/custom/file-transfer/items",
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationReadScope);
      const fileTransfer = yield* FileTransferService.FileTransferService;
      const result = yield* fileTransfer.listItems;
      return jsonNoStore({
        ok: true,
        version: result.version,
        retentionDays: result.retentionDays,
        maxFileBytes: result.maxFileBytes,
        items: result.items,
      });
    }).pipe(
      Effect.catchTags({
        EnvironmentAuthInvalidError: unauthorizedResponse,
        EnvironmentScopeRequiredError: forbiddenResponse,
      }),
      Effect.orElseSucceed(internalErrorResponse),
    ),
  );

  const uploadRoute = HttpRouter.add(
    "POST",
    "/api/custom/file-transfer/upload",
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
      const request = yield* HttpServerRequest.HttpServerRequest;
      const searchParams = extractSearchParams(request);
      const queryName = searchParams.get("name") ?? undefined;
      const queryMime = searchParams.get("mimeType") ?? undefined;
      const querySourceClient = searchParams.get("sourceClient") ?? undefined;

      const headerContentType = request.headers["content-type"];
      const fallbackMime =
        typeof headerContentType === "string" &&
        !/^(?:multipart\/form-data|application\/x-www-form-urlencoded)\b/i.test(
          headerContentType.trim(),
        )
          ? headerContentType
          : undefined;
      const expectedBytes = parseOptionalNonNegativeInt(request.headers["content-length"]);

      const fileTransfer = yield* FileTransferService.FileTransferService;
      const saved = yield* fileTransfer.uploadFileStream({
        name: queryName,
        mimeType: queryMime ?? fallbackMime,
        sourceClient: querySourceClient,
        expectedBytes,
        stream: request.stream,
      });
      return jsonNoStore(
        {
          ok: true,
          version: saved.version,
          item: saved.item,
        },
        201,
      );
    }).pipe(
      Effect.catchTags({
        EnvironmentAuthInvalidError: unauthorizedResponse,
        EnvironmentScopeRequiredError: forbiddenResponse,
        FileTransferTooLargeError: (error) =>
          Effect.succeed(
            jsonNoStore(
              {
                ok: false,
                errorCode: "file_too_large",
                error: error.message,
                message: error.message,
                maxBytes: error.maxBytes,
              },
              413,
            ),
          ),
      }),
      Effect.orElseSucceed(internalErrorResponse),
    ),
  );

  const textRoute = HttpRouter.add(
    "POST",
    "/api/custom/file-transfer/text",
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
      const request = yield* HttpServerRequest.HttpServerRequest;
      const fileTransfer = yield* FileTransferService.FileTransferService;

      const declaredLength = parseOptionalNonNegativeInt(request.headers["content-length"]);
      if (declaredLength !== undefined && declaredLength > MAX_TEXT_JSON_BODY_BYTES) {
        return jsonNoStore(
          {
            ok: false,
            errorCode: "file_too_large",
            error: "文本请求体超过上限。",
            message: "Text payload exceeds maximum allowed size.",
            maxBytes: fileTransfer.maxTextBytes,
          },
          413,
        );
      }

      const rawTextResult = yield* request.text.pipe(
        Effect.provideService(
          HttpIncomingMessage.MaxBodySize,
          ByteSize.bytes(MAX_TEXT_JSON_BODY_BYTES),
        ),
        Effect.result,
      );
      if (rawTextResult._tag === "Failure") {
        const failure = rawTextResult.failure;
        if (
          failure.reason._tag === "RequestParseError" &&
          failure.reason.reason === "BodyTooLarge"
        ) {
          return jsonNoStore(
            {
              ok: false,
              errorCode: "file_too_large",
              error: "文本请求体超过上限。",
              message: "Text payload exceeds maximum allowed size.",
              maxBytes: fileTransfer.maxTextBytes,
            },
            413,
          );
        }
        return jsonNoStore(
          {
            ok: false,
            errorCode: "invalid_request",
            error: "请求体读取失败。",
            message: "Unable to read request body.",
          },
          400,
        );
      }

      const parsed = Option.getOrNull(decodeUnknownJson(rawTextResult.success));
      const body = parseJsonRecord(parsed);
      if (!body || typeof body.text !== "string") {
        return jsonNoStore(
          {
            ok: false,
            errorCode: "invalid_request",
            error: "请求参数格式无效，请提供字符串类型的 text。",
            message: "Invalid JSON payload.",
          },
          400,
        );
      }

      const saved = yield* fileTransfer.createTextItem({
        text: body.text,
        title: typeof body.title === "string" ? body.title : undefined,
        sourceClient: typeof body.sourceClient === "string" ? body.sourceClient : undefined,
      });
      return jsonNoStore(
        {
          ok: true,
          version: saved.version,
          item: saved.item,
        },
        201,
      );
    }).pipe(
      Effect.catchTags({
        EnvironmentAuthInvalidError: unauthorizedResponse,
        EnvironmentScopeRequiredError: forbiddenResponse,
        FileTransferValidationError: (error) =>
          Effect.succeed(
            jsonNoStore(
              {
                ok: false,
                errorCode: "invalid_request",
                error: error.message,
                message: error.message,
              },
              400,
            ),
          ),
        FileTransferTooLargeError: (error) =>
          Effect.succeed(
            jsonNoStore(
              {
                ok: false,
                errorCode: "file_too_large",
                error: error.message,
                message: error.message,
                maxBytes: error.maxBytes,
              },
              413,
            ),
          ),
      }),
      Effect.orElseSucceed(internalErrorResponse),
    ),
  );

  // Effect HttpRouter dispatches HEAD requests to the matching GET route automatically.
  const downloadRoute = HttpRouter.add(
    "GET",
    "/api/custom/file-transfer/items/:id/download",
    handleDownloadItem(),
  );

  const deletePostRoute = HttpRouter.add(
    "POST",
    "/api/custom/file-transfer/items/:id/delete",
    handleDeleteItem(),
  );

  const deleteMethodRoute = HttpRouter.add(
    "DELETE",
    "/api/custom/file-transfer/items/:id",
    handleDeleteItem(),
  );

  const clearRoute = HttpRouter.add(
    "POST",
    "/api/custom/file-transfer/clear",
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
      const request = yield* HttpServerRequest.HttpServerRequest;
      const rawText = yield* request.text.pipe(
        Effect.provideService(
          HttpIncomingMessage.MaxBodySize,
          ByteSize.bytes(MAX_CLEAR_JSON_BODY_BYTES),
        ),
        Effect.orElseSucceed(() => ""),
      );

      let scope: FileTransferService.FileTransferClearScope = "expired";
      const trimmed = rawText.trim();
      if (trimmed.length > 0) {
        const parsedOption = decodeUnknownJson(trimmed);
        if (Option.isNone(parsedOption)) {
          return jsonNoStore(
            {
              ok: false,
              errorCode: "invalid_request",
              error: "请求参数格式无效。",
              message: "Invalid JSON payload.",
            },
            400,
          );
        }
        const body = parseJsonRecord(parsedOption.value);
        if (!body) {
          return jsonNoStore(
            {
              ok: false,
              errorCode: "invalid_request",
              error: "请求参数格式无效。",
              message: "Invalid JSON payload.",
            },
            400,
          );
        }
        if (body.scope !== undefined) {
          if (body.scope !== "expired" && body.scope !== "all") {
            return jsonNoStore(
              {
                ok: false,
                errorCode: "invalid_request",
                error: "清理范围仅支持 expired 或 all。",
                message: "scope must be 'expired' or 'all'.",
              },
              400,
            );
          }
          scope = body.scope;
        }
      }

      const fileTransfer = yield* FileTransferService.FileTransferService;
      const cleared = yield* fileTransfer.clearItems(scope);
      return jsonNoStore({
        ok: true,
        scope: cleared.scope,
        removedCount: cleared.removedCount,
        removedOrphanParts: cleared.removedOrphanParts,
        version: cleared.version,
      });
    }).pipe(
      Effect.catchTags({
        EnvironmentAuthInvalidError: unauthorizedResponse,
        EnvironmentScopeRequiredError: forbiddenResponse,
      }),
      Effect.orElseSucceed(internalErrorResponse),
    ),
  );

  const revealRoute = HttpRouter.add(
    "POST",
    "/api/custom/file-transfer/items/:id/reveal",
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
      const params = yield* HttpRouter.params;
      const id = params.id ?? "";
      const fileTransfer = yield* FileTransferService.FileTransferService;
      const revealed = yield* fileTransfer.revealItem(id);
      return jsonNoStore({
        ok: true,
        localPath: revealed.localPath,
      });
    }).pipe(
      Effect.catchTags({
        EnvironmentAuthInvalidError: unauthorizedResponse,
        EnvironmentScopeRequiredError: forbiddenResponse,
        FileTransferValidationError: (error) =>
          Effect.succeed(
            jsonNoStore(
              {
                ok: false,
                errorCode: "invalid_request",
                error: error.message,
                message: error.message,
              },
              400,
            ),
          ),
        FileTransferNotFoundError: (error) =>
          Effect.succeed(
            jsonNoStore(
              {
                ok: false,
                errorCode: "not_found",
                error: error.message,
                message: error.message,
              },
              404,
            ),
          ),
        FileTransferRevealError: (error) =>
          Effect.succeed(
            jsonNoStore(
              {
                ok: false,
                errorCode: "reveal_failed",
                error: error.message,
                message: error.message,
              },
              500,
            ),
          ),
      }),
      Effect.orElseSucceed(internalErrorResponse),
    ),
  );

  const eventsRoute = HttpRouter.add(
    "GET",
    "/api/custom/file-transfer/events",
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationReadScope);
      const fileTransfer = yield* FileTransferService.FileTransferService;
      const eventsStream = Stream.callback<string>(
        (queue) =>
          Effect.acquireRelease(
            Effect.sync(() => {
              const unsubscribe = fileTransfer.subscribe((event) => {
                Queue.offerUnsafe(queue, formatSseEvent("change", event));
              });
              Queue.offerUnsafe(
                queue,
                formatSseEvent("ready", { version: fileTransfer.getVersionSync() }),
              );
              return unsubscribe;
            }),
            (unsubscribe) => Effect.sync(() => unsubscribe()),
          ),
        { bufferSize: 64, strategy: "sliding" },
      );
      const heartbeat = Stream.tick(SSE_HEARTBEAT_INTERVAL).pipe(
        Stream.drop(1),
        Stream.map(() => ": ping\n\n"),
      );
      return HttpServerResponse.stream(
        eventsStream.pipe(Stream.merge(heartbeat, { haltStrategy: "left" }), Stream.encodeText),
        {
          contentType: "text/event-stream",
          // no-transform keeps compression middleware from buffering SSE frames.
          headers: {
            "cache-control": "no-cache, no-transform",
            "x-accel-buffering": "no",
          },
        },
      );
    }).pipe(
      Effect.catchTags({
        EnvironmentAuthInvalidError: unauthorizedResponse,
        EnvironmentScopeRequiredError: forbiddenResponse,
      }),
      Effect.orElseSucceed(internalErrorResponse),
    ),
  );

  const waitRoute = HttpRouter.add(
    "GET",
    "/api/custom/file-transfer/wait",
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationReadScope);
      const request = yield* HttpServerRequest.HttpServerRequest;
      const searchParams = extractSearchParams(request);
      const sinceVersion = parseOptionalNonNegativeInt(searchParams.get("sinceVersion")) ?? 0;
      const rawTimeout = searchParams.get("timeoutMs");
      const parsedTimeout =
        rawTimeout !== null && rawTimeout.trim().length > 0
          ? Number.parseInt(rawTimeout, 10)
          : undefined;
      const clampedTimeout = FileTransferService.clampFileTransferWaitTimeoutMs(parsedTimeout);

      const fileTransfer = yield* FileTransferService.FileTransferService;
      const waited = yield* fileTransfer.waitForChange(sinceVersion, clampedTimeout);
      return jsonNoStore({
        ok: true,
        changed: waited.changed,
        version: waited.version,
      });
    }).pipe(
      Effect.catchTags({
        EnvironmentAuthInvalidError: unauthorizedResponse,
        EnvironmentScopeRequiredError: forbiddenResponse,
      }),
      Effect.orElseSucceed(internalErrorResponse),
    ),
  );

  return Layer.mergeAll(
    listRoute,
    uploadRoute,
    textRoute,
    downloadRoute,
    deletePostRoute,
    deleteMethodRoute,
    clearRoute,
    revealRoute,
    eventsRoute,
    waitRoute,
    makeHostFsRoutes(),
  );
}

export const layerFileTransferRoute = makeFileTransferRoutes();
