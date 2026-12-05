import * as Input from "./customInput.ts";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSessionId,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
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

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import { authenticateRawRouteWithScope, downloadContentDisposition } from "../http.ts";
import { requestUrl } from "../requestUrl.ts";
import { MAX_CLEAR_JSON_BODY_BYTES, MAX_TICKET_JSON_BODY_BYTES } from "./customJsonBodyLimit.ts";
import {
  HOST_FS_BASE_PATH,
  hostFsErrorToResponse,
  makeHostFsRoutes,
  validateAndResolveHostPath,
  verifyReadableHostFsFileForTicket,
} from "./fileTransferHostFs.ts";
import * as FileTransferService from "./fileTransferService.ts";

const validDownloadQuery = Input.queryValidator({
  ticket: Input.optionalString(4096),
  inline: Schema.optionalKey(Schema.Literals(["0", "1"])),
});
const validUploadQuery = Input.queryValidator({
  name: Input.optionalString(255),
  mimeType: Input.optionalString(255),
  sourceClient: Input.optionalString(128),
});
const validWaitQuery = Input.queryValidator({
  sinceVersion: Input.queryInteger(0),
  timeoutMs: Input.queryInteger(0, FileTransferService.FILE_TRANSFER_WAIT_MAX_MS),
});

const SSE_HEARTBEAT_INTERVAL = Duration.seconds(25);
const MAX_TEXT_JSON_BODY_BYTES = 6 * 1024 * 1024;
const decodeText = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      text: Schema.String,
      title: Input.optionalString(1024),
      sourceClient: Input.optionalString(128),
    }),
  ),
);
const decodeTicket = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      kind: Schema.Literals(["dropbox", "host-fs"]),
      itemId: Input.optionalString(128),
      path: Input.optionalString(32768),
    }),
  ),
);
const decodeClear = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({ scope: Schema.optionalKey(Schema.Literals(["expired", "all"])) }),
  ),
);

const DOWNLOAD_TICKET_READ_SESSION: EnvironmentAuth.AuthenticatedSession = {
  sessionId: AuthSessionId.make("file-transfer-download-ticket"),
  subject: "file-transfer-download-ticket",
  method: "browser-session-cookie",
  scopes: [AuthOrchestrationReadScope],
};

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

const invalidDownloadTicketResponse = () =>
  jsonNoStore(
    {
      ok: false,
      errorCode: "invalid_download_ticket",
      error: "下载票据无效或已过期，请重新发起下载。",
      message: "Invalid or expired download ticket.",
    },
    401,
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

const storageErrorResponse = (error: FileTransferService.FileTransferStorageError) =>
  Effect.succeed(
    jsonNoStore(
      { ok: false, errorCode: "storage_error", error: error.message, message: error.message },
      error.operation === "index.load" ? 503 : 500,
    ),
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
    FileTransferStorageError: storageErrorResponse,
  }),
  Effect.orElseSucceed(internalErrorResponse),
);

// Request middleware already owns the HTTP route span.
const handleDownloadItem = Effect.fnUntraced(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const isHead = request.method === "HEAD";
  return yield* Effect.gen(function* () {
    const params = yield* HttpRouter.params;
    const id = params.id ?? "";
    const searchParams = extractSearchParams(request);
    if (!validDownloadQuery(searchParams)) return Input.invalidQuery();
    const ticket = searchParams.get("ticket");
    const wantsInline = searchParams.get("inline") === "1";

    const fileTransfer = yield* FileTransferService.FileTransferService;
    if (ticket !== null) {
      if (!FileTransferService.isValidFileTransferId(id)) {
        return yield* new FileTransferService.FileTransferValidationError({
          message: "条目 ID 格式无效。",
        });
      }
      const validTicket = yield* fileTransfer.consumeDownloadTicket({
        token: ticket,
        kind: "dropbox",
        target: id,
        consume: !isHead,
      });
      if (!validTicket) {
        return isHead ? emptyNoStore(401) : invalidDownloadTicketResponse();
      }
    } else {
      yield* authenticateRawRouteWithScope(AuthOrchestrationReadScope);
    }

    const resolved = yield* fileTransfer.resolveDownloadFile(id);

    const canInlinePreview =
      ticket === null &&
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
      chunkSize: 256 * 1024,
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
      FileTransferStorageError: (error) =>
        isHead
          ? Effect.succeed(emptyNoStore(error.operation === "index.load" ? 503 : 500))
          : storageErrorResponse(error),
    }),
    Effect.orElseSucceed(() => (isHead ? emptyNoStore(500) : internalErrorResponse())),
  );
});

const chunkOffset = Schema.String.check(Schema.isPattern(/^(?:0|[1-9]\d{0,15})$/u));
const uploadRouteErrors = {
  EnvironmentAuthInvalidError: unauthorizedResponse,
  EnvironmentScopeRequiredError: forbiddenResponse,
  EnvironmentInternalError: () => Effect.succeed(internalErrorResponse()),
  FileTransferStorageError: storageErrorResponse,
  FileTransferValidationError: (e: FileTransferService.FileTransferValidationError) =>
    Effect.succeed(jsonNoStore({ ok: false, error: e.message }, 400)),
  FileTransferTooLargeError: (e: FileTransferService.FileTransferTooLargeError) =>
    Effect.succeed(jsonNoStore({ ok: false, error: e.message }, 413)),
  FileTransferNotFoundError: (e: FileTransferService.FileTransferNotFoundError) =>
    Effect.succeed(jsonNoStore({ ok: false, error: e.message }, 404)),
};
const uploadInputErrors = {
  ...uploadRouteErrors,
  SchemaError: () => Effect.succeed(jsonNoStore({ ok: false, error: "上传参数无效。" }, 400)),
  HttpServerError: () =>
    Effect.succeed(jsonNoStore({ ok: false, error: "无法读取上传请求。" }, 400)),
};
const resumableBase = "/api/custom/file-transfer/upload";
const resumableRoutes = Layer.mergeAll(
  HttpRouter.add(
    "POST",
    `${resumableBase}/init`,
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
      const request = yield* HttpServerRequest.HttpServerRequest;
      const input = yield* request.json.pipe(
        Effect.flatMap(Schema.decodeUnknownEffect(FileTransferService.UploadInit)),
      );
      const service = yield* FileTransferService.FileTransferService;
      return jsonNoStore({ ok: true, ...(yield* service.initUpload(input)) });
    }).pipe(Effect.catchTags(uploadInputErrors)),
  ),
  HttpRouter.add(
    "PUT",
    `${resumableBase}/:uploadId/chunk`,
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
      const { uploadId } = yield* HttpRouter.params;
      const request = yield* HttpServerRequest.HttpServerRequest;
      const query = yield* HttpServerRequest.schemaSearchParams(
        Schema.Struct({ offset: Schema.optionalKey(chunkOffset) }),
      );
      const header = request.headers["x-upload-offset"];
      if (header !== undefined && query.offset !== undefined && header !== query.offset)
        return jsonNoStore({ ok: false, error: "分片位置不一致。" }, 400);
      const offset = yield* Schema.decodeUnknownEffect(chunkOffset)(query.offset ?? header);
      const limit = FileTransferService.MAX_UPLOAD_CHUNK_BYTES;
      if (Number(request.headers["content-length"]) > limit)
        return jsonNoStore({ ok: false, error: "分片过大。" }, 413);
      const body = yield* request.arrayBuffer.pipe(
        Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.bytes(limit)),
        Effect.result,
      );
      if (body._tag === "Failure") {
        const reason = body.failure.reason;
        return jsonNoStore(
          { ok: false, error: "无法读取分片或分片过大。" },
          reason._tag === "RequestParseError" && reason.reason === "BodyTooLarge" ? 413 : 400,
        );
      }
      const service = yield* FileTransferService.FileTransferService;
      return jsonNoStore({
        ok: true,
        ...(yield* service.writeChunk(
          uploadId ?? "",
          Number(offset),
          new Uint8Array(body.success),
        )),
      });
    }).pipe(Effect.catchTags({ ...uploadRouteErrors, SchemaError: uploadInputErrors.SchemaError })),
  ),
  HttpRouter.add(
    "GET",
    `${resumableBase}/:uploadId`,
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
      const { uploadId } = yield* HttpRouter.params;
      const service = yield* FileTransferService.FileTransferService;
      return jsonNoStore({ ok: true, ...(yield* service.readUpload(uploadId ?? "")) });
    }).pipe(Effect.catchTags(uploadRouteErrors)),
  ),
  HttpRouter.add(
    "POST",
    `${resumableBase}/:uploadId/complete`,
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
      const { uploadId } = yield* HttpRouter.params;
      const service = yield* FileTransferService.FileTransferService;
      return jsonNoStore({ ok: true, ...(yield* service.completeUpload(uploadId ?? "")) });
    }).pipe(Effect.catchTags(uploadRouteErrors)),
  ),
  HttpRouter.add(
    "DELETE",
    `${resumableBase}/:uploadId`,
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
      const { uploadId } = yield* HttpRouter.params;
      const service = yield* FileTransferService.FileTransferService;
      yield* service.cancelUpload(uploadId ?? "");
      return jsonNoStore({ ok: true });
    }).pipe(Effect.catchTags(uploadRouteErrors)),
  ),
);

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
        FileTransferStorageError: storageErrorResponse,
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
      if (!validUploadQuery(searchParams)) return Input.invalidQuery();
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
        FileTransferStorageError: storageErrorResponse,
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

      const body = Option.getOrNull(decodeText(rawTextResult.success));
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
        FileTransferStorageError: storageErrorResponse,
      }),
      Effect.orElseSucceed(internalErrorResponse),
    ),
  );

  const textContentRoute = HttpRouter.add(
    "GET",
    "/api/custom/file-transfer/items/:id/text",
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationReadScope);
      const params = yield* HttpRouter.params;
      const id = params.id ?? "";
      const fileTransfer = yield* FileTransferService.FileTransferService;
      const content = yield* fileTransfer.getTextContent(id);
      return jsonNoStore({
        ok: true,
        id: content.id,
        name: content.name,
        textContent: content.textContent,
        textSizeBytes: content.textSizeBytes,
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
        FileTransferStorageError: storageErrorResponse,
      }),
      Effect.orElseSucceed(internalErrorResponse),
    ),
  );

  const downloadTicketRoute = HttpRouter.add(
    "POST",
    "/api/custom/file-transfer/download-ticket",
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationReadScope);
      const request = yield* HttpServerRequest.HttpServerRequest;
      const declaredLength = parseOptionalNonNegativeInt(request.headers["content-length"]);
      if (declaredLength !== undefined && declaredLength > MAX_TICKET_JSON_BODY_BYTES) {
        return jsonNoStore(
          {
            ok: false,
            errorCode: "invalid_request",
            error: "请求体过大。",
            message: "Download ticket request body exceeds limit.",
          },
          400,
        );
      }

      const rawText = yield* request.text.pipe(
        Effect.provideService(
          HttpIncomingMessage.MaxBodySize,
          ByteSize.bytes(MAX_TICKET_JSON_BODY_BYTES),
        ),
        Effect.orElseSucceed(() => ""),
      );
      const body = Option.getOrNull(decodeTicket(rawText.trim()));
      if (!body || (body.kind !== "dropbox" && body.kind !== "host-fs")) {
        return jsonNoStore(
          {
            ok: false,
            errorCode: "invalid_request",
            error: "下载票据参数无效，kind 必须为 dropbox 或 host-fs。",
            message: "kind must be 'dropbox' or 'host-fs'.",
          },
          400,
        );
      }

      const fileTransfer = yield* FileTransferService.FileTransferService;

      if (body.kind === "dropbox") {
        const itemId = typeof body.itemId === "string" ? body.itemId.trim() : "";
        if (!itemId) {
          return jsonNoStore(
            {
              ok: false,
              errorCode: "invalid_request",
              error: "缺少文件条目 ID。",
              message: "itemId is required for dropbox download tickets.",
            },
            400,
          );
        }
        yield* fileTransfer.resolveDownloadFile(itemId);
        const issued = yield* fileTransfer.issueDownloadTicket({ kind: "dropbox", itemId });
        const downloadUrl = `/api/custom/file-transfer/items/${encodeURIComponent(itemId)}/download?ticket=${encodeURIComponent(issued.ticket)}`;
        return jsonNoStore({
          ok: true,
          ticket: issued.ticket,
          kind: issued.kind,
          expiresAt: issued.expiresAt,
          expiresInMs: issued.expiresInMs,
          downloadUrl,
        });
      }

      const rawPath = typeof body.path === "string" ? body.path : "";
      const platform = yield* HostProcess.Platform;
      const checked = yield* Effect.promise(() =>
        verifyReadableHostFsFileForTicket(rawPath, platform),
      );
      if (!checked.ok) return hostFsErrorToResponse(checked.error);
      const issued = yield* fileTransfer.issueDownloadTicket({
        kind: "host-fs",
        path: checked.filePath,
      });
      const params = new URLSearchParams();
      params.set("path", checked.filePath);
      params.set("ticket", issued.ticket);
      return jsonNoStore({
        ok: true,
        ticket: issued.ticket,
        kind: issued.kind,
        expiresAt: issued.expiresAt,
        expiresInMs: issued.expiresInMs,
        downloadUrl: `${HOST_FS_BASE_PATH}/download?${params.toString()}`,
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
        FileTransferStorageError: storageErrorResponse,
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
        const parsedOption = decodeClear(trimmed);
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
        const body = parsedOption.value;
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
        FileTransferStorageError: storageErrorResponse,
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
        FileTransferStorageError: storageErrorResponse,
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
      yield* fileTransfer.getVersion;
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
        FileTransferStorageError: storageErrorResponse,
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
      if (!validWaitQuery(searchParams)) return Input.invalidQuery();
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
        FileTransferStorageError: storageErrorResponse,
      }),
      Effect.orElseSucceed(internalErrorResponse),
    ),
  );

  const layerHostFsRouterWithDownloadTickets = Layer.effect(
    HttpRouter.HttpRouter,
    Effect.gen(function* () {
      const baseRouter = yield* HttpRouter.HttpRouter;
      const hostFsDownloadPath = `${HOST_FS_BASE_PATH}/download`;
      const wrappedAdd: HttpRouter.HttpRouter["add"] = (method, path, handler, options) => {
        if (method !== "GET" || path !== hostFsDownloadPath) {
          return baseRouter.add(method, path, handler, options);
        }
        const wrappedHandler = Effect.gen(function* () {
          const request = yield* HttpServerRequest.HttpServerRequest;
          const baseEffect =
            typeof handler === "function"
              ? handler(request)
              : Effect.isEffect(handler)
                ? handler
                : Effect.succeed(handler);
          const searchParams = extractSearchParams(request);
          const ticket = searchParams.get("ticket");
          if (ticket === null) {
            return yield* baseEffect;
          }
          const isHead = request.method === "HEAD";
          if (searchParams.get("inline") === "1") {
            return isHead
              ? emptyNoStore(400)
              : jsonNoStore(
                  {
                    ok: false,
                    errorCode: "invalid_request",
                    error: "下载票据仅支持附件下载。",
                    message: "Download tickets only support attachment downloads.",
                  },
                  400,
                );
          }
          const platform = yield* HostProcess.Platform;
          const validated = validateAndResolveHostPath(searchParams.get("path"), platform);
          if (!validated.ok) {
            return isHead
              ? emptyNoStore(400)
              : jsonNoStore(
                  {
                    ok: false,
                    errorCode: "invalid_request",
                    error: validated.message,
                    message: validated.message,
                  },
                  400,
                );
          }
          const fileTransferOption = yield* Effect.serviceOption(
            FileTransferService.FileTransferService,
          );
          if (Option.isNone(fileTransferOption)) {
            return isHead ? emptyNoStore(401) : invalidDownloadTicketResponse();
          }
          const validTicket = yield* fileTransferOption.value.consumeDownloadTicket({
            token: ticket,
            kind: "host-fs",
            target: validated.path,
            consume: !isHead,
          });
          if (!validTicket) {
            return isHead ? emptyNoStore(401) : invalidDownloadTicketResponse();
          }
          const baseAuthOption = yield* Effect.serviceOption(EnvironmentAuth.EnvironmentAuth);
          if (Option.isNone(baseAuthOption)) {
            return isHead ? emptyNoStore(401) : invalidDownloadTicketResponse();
          }
          const ticketAuth: EnvironmentAuth.EnvironmentAuth["Service"] = {
            ...baseAuthOption.value,
            authenticateHttpRequest: () => Effect.succeed(DOWNLOAD_TICKET_READ_SESSION),
          };
          return yield* baseEffect.pipe(
            Effect.provideService(EnvironmentAuth.EnvironmentAuth, ticketAuth),
          );
        });
        return baseRouter.add(method, path, wrappedHandler, options);
      };
      return {
        ...baseRouter,
        add: wrappedAdd,
      };
    }),
  );

  return Layer.mergeAll(
    listRoute,
    resumableRoutes,
    uploadRoute,
    textRoute,
    textContentRoute,
    downloadTicketRoute,
    downloadRoute,
    deletePostRoute,
    deleteMethodRoute,
    clearRoute,
    revealRoute,
    eventsRoute,
    waitRoute,
    makeHostFsRoutes().pipe(Layer.provide(layerHostFsRouterWithDownloadTickets)),
  );
}

export const layerFileTransferRoute = makeFileTransferRoutes();
