import * as Input from "./customInput.ts";
import * as Schema from "effect/Schema";
import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as ByteSize from "effect/ByteSize";
import * as Effect from "effect/Effect";
import * as NodePath from "node:path";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import * as HttpIncomingMessage from "effect/http/HttpIncomingMessage";
import * as Mime from "effect/http/Mime";
import { authenticateRawRouteWithScope, downloadContentDisposition } from "../http.ts";
import { requestUrl } from "../requestUrl.ts";
import { ServerConfig } from "../config.ts";
import { MAX_HOST_FS_JSON_BODY_BYTES } from "./customJsonBodyLimit.ts";
import { HostFsValidationError, type HostFsError } from "./fileTransferHostFsSecurity.ts";
import {
  type HostFsRuntimeOptions,
  detectHostFsRoots,
  makeHostFsDirectoryLister,
  searchHostFsDirectory,
} from "./fileTransferHostFsBrowse.ts";
import {
  getSafeRasterImageMimeType,
  previewHostFsTextFile,
  resolvePreviewableHostImageFile,
} from "./fileTransferHostFsPreview.ts";
import {
  HOST_FS_MAX_UPLOAD_BYTES,
  safeDownloadMimeType,
  parseByteRange,
  createHostFileReadStream,
  resolveDownloadableHostFile,
  createHostFsDirectory,
  renameHostFsEntry,
  uploadToHostFsDirectory,
} from "./fileTransferHostFsTransfer.ts";
import {
  HOST_FS_MAX_UPLOAD_CHUNK_BYTES,
  createHostFsUploadSessions,
} from "./fileTransferHostFsUploadSessions.ts";

const validListQuery = Input.queryValidator({
  path: Input.optionalString(32768),
  q: Input.optionalString(4096),
  sort: Schema.optionalKey(Schema.Literals(["mtime", "name"])),
  limit: Input.queryInteger(1, 2000),
  offset: Input.queryInteger(0),
  cursor: Input.optionalString(4096),
});
const validDownloadQuery = Input.queryValidator({
  path: Input.optionalString(32768),
  ticket: Input.optionalString(4096),
  inline: Schema.optionalKey(Schema.Literals(["0", "1"])),
});
const validHostuploadQuery = Input.queryValidator({
  dir: Input.optionalString(32768),
  name: Input.optionalString(255),
});
const validPreviewQuery = Input.queryValidator({
  path: Input.optionalString(32768),
  mode: Schema.optionalKey(Schema.Literals(["text", "image"])),
});
const validSearchQuery = Input.queryValidator({
  root: Input.optionalString(32768),
  path: Input.optionalString(32768),
  q: Input.optionalString(4096),
  recursive: Input.queryFlag,
  limit: Input.queryInteger(1, 200),
  maxDepth: Input.queryInteger(0, 6),
});

export const HOST_FS_BASE_PATH = "/api/custom/file-transfer/host-fs";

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

const unauthorizedResponse = () =>
  Effect.succeed(
    jsonNoStore(
      {
        ok: false,
        errorCode: "unauthorized",
        error: "需要登录后才能访问电脑文件。",
        message: "Authentication required.",
      },
      401,
    ),
  );

const forbiddenScopeResponse = () =>
  Effect.succeed(
    jsonNoStore(
      {
        ok: false,
        errorCode: "forbidden",
        error: "当前会话缺少访问或写入电脑文件的权限。",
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
      error: "处理电脑文件请求失败，请稍后重试。",
      message: "Host filesystem request failed.",
    },
    500,
  );

const decodeMutation = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      parentPath: Input.optionalString(32768),
      name: Input.optionalString(200),
      path: Input.optionalString(32768),
      newName: Input.optionalString(200),
    }),
  ),
);
const decodeUploadInit = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      dir: Input.optionalString(32768),
      name: Input.optionalString(255),
      sizeBytes: Schema.optionalKey(Schema.Int),
      chunkSize: Schema.optionalKey(Schema.Int),
    }),
  ),
);
const readJsonBody = <A>(decode: (raw: string) => Option.Option<A>) =>
  Effect.fnUntraced(function* (request: HttpServerRequest.HttpServerRequest) {
    const declaredLength = parseOptionalNonNegativeInt(request.headers["content-length"]);
    if (declaredLength !== undefined && declaredLength > MAX_HOST_FS_JSON_BODY_BYTES) {
      return {
        ok: false as const,
        error: new HostFsValidationError({ message: "请求体过大。" }),
      };
    }
    const rawTextResult = yield* request.text.pipe(
      Effect.provideService(
        HttpIncomingMessage.MaxBodySize,
        ByteSize.bytes(MAX_HOST_FS_JSON_BODY_BYTES),
      ),
      Effect.result,
    );
    if (rawTextResult._tag === "Failure") {
      return {
        ok: false as const,
        error: new HostFsValidationError({ message: "请求体读取失败或超过长度限制。" }),
      };
    }
    const body = Option.getOrNull(decode(rawTextResult.success.trim()));
    if (body === null) {
      return {
        ok: false as const,
        error: new HostFsValidationError({ message: "请求参数必须是有效的 JSON 对象。" }),
      };
    }
    return { ok: true as const, body };
  });
const readJsonRecordBody = readJsonBody(decodeMutation);
const readUploadInitBody = readJsonBody(decodeUploadInit);

export function hostFsErrorToResponse(error: HostFsError, isHead = false) {
  switch (error._tag) {
    case "HostFsValidationError":
      return isHead
        ? emptyNoStore(400)
        : jsonNoStore(
            {
              ok: false,
              errorCode: "invalid_request",
              error: error.message,
              message: error.message,
            },
            400,
          );
    case "HostFsBinaryFileError":
      return isHead
        ? emptyNoStore(400)
        : jsonNoStore(
            {
              ok: false,
              errorCode: "binary_file",
              error: error.message,
              message: error.message,
            },
            400,
          );
    case "HostFsConflictError":
      return isHead
        ? emptyNoStore(409)
        : jsonNoStore(
            {
              ok: false,
              errorCode: "already_exists",
              error: error.message,
              message: error.message,
            },
            409,
          );
    case "HostFsForbiddenError":
      return isHead
        ? emptyNoStore(403)
        : jsonNoStore(
            {
              ok: false,
              errorCode: "forbidden",
              error: error.message,
              message: error.message,
            },
            403,
          );
    case "HostFsNotFoundError":
      return isHead
        ? emptyNoStore(404)
        : jsonNoStore(
            {
              ok: false,
              errorCode: "not_found",
              error: error.message,
              message: error.message,
            },
            404,
          );
    case "HostFsTooLargeError":
      return isHead
        ? emptyNoStore(413)
        : jsonNoStore(
            {
              ok: false,
              errorCode: "file_too_large",
              error: error.message,
              message: error.message,
              maxBytes: error.maxBytes,
            },
            413,
          );
    case "HostFsIoError":
      return isHead
        ? emptyNoStore(error.status)
        : jsonNoStore(
            {
              ok: false,
              errorCode: "io_error",
              error: error.message,
              message: error.message,
            },
            error.status,
          );
  }
}

const chunkOffset = Schema.String.check(Schema.isPattern(/^(?:0|[1-9]\d{0,15})$/u));

const hostFsRouteErrors = {
  EnvironmentAuthInvalidError: unauthorizedResponse,
  EnvironmentScopeRequiredError: forbiddenScopeResponse,
  HostFsValidationError: (error: HostFsValidationError) =>
    Effect.succeed(hostFsErrorToResponse(error)),
  HostFsBinaryFileError: (error: HostFsError) => Effect.succeed(hostFsErrorToResponse(error)),
  HostFsConflictError: (error: HostFsError) => Effect.succeed(hostFsErrorToResponse(error)),
  HostFsForbiddenError: (error: HostFsError) => Effect.succeed(hostFsErrorToResponse(error)),
  HostFsNotFoundError: (error: HostFsError) => Effect.succeed(hostFsErrorToResponse(error)),
  HostFsTooLargeError: (error: HostFsError) => Effect.succeed(hostFsErrorToResponse(error)),
  HostFsIoError: (error: HostFsError) => Effect.succeed(hostFsErrorToResponse(error)),
};

export function makeHostFsRoutes(options: HostFsRuntimeOptions = {}) {
  return Layer.unwrap(
    Effect.gen(function* () {
      const config = yield* Effect.serviceOption(ServerConfig);
      const registryDir = Option.map(config, ({ stateDir }) =>
        NodePath.join(stateDir, "host-fs-uploads"),
      );
      return hostFsRoutes(options, Option.getOrUndefined(registryDir));
    }),
  );
}

function hostFsRoutes(options: HostFsRuntimeOptions, registryDir: string | undefined) {
  const maxUploadBytes = options.maxUploadBytes ?? HOST_FS_MAX_UPLOAD_BYTES;
  const listDirectory = makeHostFsDirectoryLister();
  const uploadSessions = createHostFsUploadSessions({ maxUploadBytes, registryDir });

  const rootsRoute = HttpRouter.add(
    "GET",
    `${HOST_FS_BASE_PATH}/roots`,
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationReadScope);
      const platform = options.platform ?? (yield* HostProcess.Platform);
      const result = yield* Effect.promise(() => detectHostFsRoots({ ...options, platform }));
      return jsonNoStore({
        ok: true,
        roots: result.roots,
        defaultPath: result.defaultPath,
      });
    }).pipe(
      Effect.catchTags({
        EnvironmentAuthInvalidError: unauthorizedResponse,
        EnvironmentScopeRequiredError: forbiddenScopeResponse,
      }),
      Effect.orElseSucceed(internalErrorResponse),
    ),
  );

  const listRoute = HttpRouter.add(
    "GET",
    `${HOST_FS_BASE_PATH}/list`,
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationReadScope);
      const platform = options.platform ?? (yield* HostProcess.Platform);
      const request = yield* HttpServerRequest.HttpServerRequest;
      const searchParams = extractSearchParams(request);
      const rawPath = searchParams.get("path");
      if (!validListQuery(searchParams)) return Input.invalidQuery();
      const query = searchParams.get("q");
      const sort = searchParams.get("sort");
      const limit = parseOptionalNonNegativeInt(searchParams.get("limit"));
      const offset = parseOptionalNonNegativeInt(searchParams.get("offset"));
      const cursor = searchParams.get("cursor");

      const result = yield* Effect.promise(() =>
        listDirectory({
          rawPath,
          query,
          sort,
          limit,
          offset,
          cursor,
          maxStatEntries: options.maxStatEntries,
          platform,
        }),
      );
      if (!result.ok) {
        return hostFsErrorToResponse(result.error);
      }
      return jsonNoStore({
        ok: true,
        ...result.data,
      });
    }).pipe(
      Effect.catchTags({
        EnvironmentAuthInvalidError: unauthorizedResponse,
        EnvironmentScopeRequiredError: forbiddenScopeResponse,
      }),
      Effect.orElseSucceed(internalErrorResponse),
    ),
  );

  // Effect HttpRouter dispatches HEAD requests to the matching GET route automatically.
  const downloadRoute = HttpRouter.add(
    "GET",
    `${HOST_FS_BASE_PATH}/download`,
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const isHead = request.method === "HEAD";
      return yield* Effect.gen(function* () {
        yield* authenticateRawRouteWithScope(AuthOrchestrationReadScope);
        const platform = options.platform ?? (yield* HostProcess.Platform);
        const searchParams = extractSearchParams(request);
        const rawPath = searchParams.get("path");
        if (!validDownloadQuery(searchParams)) return Input.invalidQuery();
        const wantsInline = searchParams.get("inline") === "1";

        const resolved = yield* Effect.acquireRelease(
          Effect.promise(() => resolveDownloadableHostFile(rawPath, platform)),
          (opened) =>
            opened.ok
              ? Effect.promise(() => opened.handle.close().catch(() => undefined))
              : Effect.void,
        );
        if (!resolved.ok) {
          return hostFsErrorToResponse(resolved.error, isHead);
        }

        const safeRasterMime = getSafeRasterImageMimeType(resolved.fileName);
        const canInlinePreview = wantsInline && safeRasterMime !== null;
        const inferredMime =
          safeRasterMime ??
          Option.getOrElse(Mime.getType(resolved.fileName), () => "application/octet-stream");

        const headers: Record<string, string> = {
          "Accept-Ranges": "bytes",
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy": "default-src 'none'; sandbox",
          // no-transform keeps compression middleware from altering Content-Length or Range offsets.
          "Cache-Control": "private, no-store, no-transform",
          "Content-Type": canInlinePreview ? safeRasterMime : safeDownloadMimeType(inferredMime),
          "Content-Disposition": canInlinePreview
            ? downloadContentDisposition(resolved.fileName).replace(/^attachment/u, "inline")
            : downloadContentDisposition(resolved.fileName),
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

        const end = start + length - 1;
        const bodyStream = createHostFileReadStream(resolved.handle, start, end);
        return HttpServerResponse.stream(bodyStream, { status, headers });
      }).pipe(
        Effect.catchTags({
          EnvironmentAuthInvalidError: () =>
            isHead ? Effect.succeed(emptyNoStore(401)) : unauthorizedResponse(),
          EnvironmentScopeRequiredError: () =>
            isHead ? Effect.succeed(emptyNoStore(403)) : forbiddenScopeResponse(),
        }),
        Effect.orElseSucceed(() => (isHead ? emptyNoStore(500) : internalErrorResponse())),
      );
    }),
  );

  const uploadRoute = HttpRouter.add(
    "POST",
    `${HOST_FS_BASE_PATH}/upload`,
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
      const platform = options.platform ?? (yield* HostProcess.Platform);
      const request = yield* HttpServerRequest.HttpServerRequest;
      const searchParams = extractSearchParams(request);
      if (!validHostuploadQuery(searchParams)) return Input.invalidQuery();
      const rawDir = searchParams.get("dir");
      const rawName = searchParams.get("name");
      const expectedBytes = parseOptionalNonNegativeInt(request.headers["content-length"]);

      const saved = yield* uploadToHostFsDirectory({
        rawDir,
        rawName,
        expectedBytes,
        maxUploadBytes,
        platform,
        stream: request.stream,
      });

      return jsonNoStore(
        {
          ok: true,
          entry: saved.entry,
          ...(saved.renamedFrom !== undefined ? { renamedFrom: saved.renamedFrom } : {}),
        },
        201,
      );
    }).pipe(Effect.catchTags(hostFsRouteErrors), Effect.orElseSucceed(internalErrorResponse)),
  );

  const uploadInitRoute = HttpRouter.add(
    "POST",
    `${HOST_FS_BASE_PATH}/upload/init`,
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
      const platform = options.platform ?? (yield* HostProcess.Platform);
      const request = yield* HttpServerRequest.HttpServerRequest;
      const parsedBody = yield* readUploadInitBody(request);
      if (!parsedBody.ok) {
        return hostFsErrorToResponse(parsedBody.error);
      }
      const progress = yield* uploadSessions.initUpload({
        rawDir: parsedBody.body.dir,
        rawName: parsedBody.body.name,
        sizeBytes: parsedBody.body.sizeBytes,
        chunkSize: parsedBody.body.chunkSize,
        platform,
      });
      return jsonNoStore({ ok: true, ...progress }, 201);
    }).pipe(Effect.catchTags(hostFsRouteErrors), Effect.orElseSucceed(internalErrorResponse)),
  );

  const uploadStatusRoute = HttpRouter.add(
    "GET",
    `${HOST_FS_BASE_PATH}/upload/:uploadId`,
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
      const { uploadId } = yield* HttpRouter.params;
      const progress = yield* uploadSessions.readUpload(uploadId ?? "");
      return jsonNoStore({ ok: true, ...progress });
    }).pipe(Effect.catchTags(hostFsRouteErrors), Effect.orElseSucceed(internalErrorResponse)),
  );

  const uploadChunkRoute = HttpRouter.add(
    "PUT",
    `${HOST_FS_BASE_PATH}/upload/:uploadId/chunk`,
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
      const { uploadId } = yield* HttpRouter.params;
      const request = yield* HttpServerRequest.HttpServerRequest;
      const query = yield* HttpServerRequest.schemaSearchParams(
        Schema.Struct({ offset: Schema.optionalKey(chunkOffset) }),
      );
      const header = request.headers["x-upload-offset"];
      if (header !== undefined && query.offset !== undefined && header !== query.offset) {
        return jsonNoStore(
          { ok: false, errorCode: "invalid_request", error: "分片位置不一致。" },
          400,
        );
      }
      const offsetResult = yield* Schema.decodeUnknownEffect(chunkOffset)(
        query.offset ?? header,
      ).pipe(Effect.result);
      if (offsetResult._tag === "Failure") {
        return jsonNoStore(
          { ok: false, errorCode: "invalid_request", error: "分片位置无效。" },
          400,
        );
      }
      const limit = HOST_FS_MAX_UPLOAD_CHUNK_BYTES;
      if (Number(request.headers["content-length"]) > limit) {
        return jsonNoStore({ ok: false, errorCode: "file_too_large", error: "分片过大。" }, 413);
      }
      const body = yield* request.arrayBuffer.pipe(
        Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.bytes(limit)),
        Effect.result,
      );
      if (body._tag === "Failure") {
        const reason = body.failure.reason;
        return jsonNoStore(
          { ok: false, errorCode: "invalid_request", error: "无法读取分片或分片过大。" },
          reason._tag === "RequestParseError" && reason.reason === "BodyTooLarge" ? 413 : 400,
        );
      }
      const progress = yield* uploadSessions.writeChunk(
        uploadId ?? "",
        Number(offsetResult.success),
        new Uint8Array(body.success),
      );
      return jsonNoStore({ ok: true, ...progress });
    }).pipe(
      Effect.catchTags({
        ...hostFsRouteErrors,
        SchemaError: () =>
          Effect.succeed(
            jsonNoStore({ ok: false, errorCode: "invalid_request", error: "分片参数无效。" }, 400),
          ),
      }),
      Effect.orElseSucceed(internalErrorResponse),
    ),
  );

  const uploadCompleteRoute = HttpRouter.add(
    "POST",
    `${HOST_FS_BASE_PATH}/upload/:uploadId/complete`,
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
      const platform = options.platform ?? (yield* HostProcess.Platform);
      const { uploadId } = yield* HttpRouter.params;
      const result = yield* uploadSessions.completeUpload(uploadId ?? "", platform);
      return jsonNoStore({
        ok: true,
        entry: result.entry,
        ...(result.renamedFrom !== undefined ? { renamedFrom: result.renamedFrom } : {}),
      });
    }).pipe(Effect.catchTags(hostFsRouteErrors), Effect.orElseSucceed(internalErrorResponse)),
  );

  const uploadAbortRoute = HttpRouter.add(
    "DELETE",
    `${HOST_FS_BASE_PATH}/upload/:uploadId`,
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
      const { uploadId } = yield* HttpRouter.params;
      yield* uploadSessions.cancelUpload(uploadId ?? "");
      return jsonNoStore({ ok: true });
    }).pipe(Effect.catchTags(hostFsRouteErrors), Effect.orElseSucceed(internalErrorResponse)),
  );

  const previewRoute = HttpRouter.add(
    "GET",
    `${HOST_FS_BASE_PATH}/preview`,
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const isHead = request.method === "HEAD";
      return yield* Effect.gen(function* () {
        yield* authenticateRawRouteWithScope(AuthOrchestrationReadScope);
        const platform = options.platform ?? (yield* HostProcess.Platform);
        const searchParams = extractSearchParams(request);
        const rawPath = searchParams.get("path");
        if (!validPreviewQuery(searchParams)) return Input.invalidQuery();
        const mode = searchParams.get("mode")?.trim().toLowerCase() ?? "";

        if (mode === "text") {
          const result = yield* Effect.promise(() =>
            previewHostFsTextFile({
              rawPath,
              platform,
            }),
          );
          if (!result.ok) {
            return hostFsErrorToResponse(result.error, isHead);
          }
          if (isHead) {
            return emptyNoStore(200);
          }
          return jsonNoStore({
            ok: true,
            ...result.data,
          });
        }

        const resolved = yield* Effect.promise(() =>
          resolvePreviewableHostImageFile(rawPath, platform),
        );
        if (!resolved.ok) {
          return hostFsErrorToResponse(resolved.error, isHead);
        }

        const headers: Record<string, string> = {
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy": "default-src 'none'; sandbox",
          "Cache-Control": "private, no-store, no-transform",
          "Content-Type": resolved.mimeType,
          "Content-Disposition": downloadContentDisposition(resolved.fileName).replace(
            /^attachment/u,
            "inline",
          ),
          "Content-Length": String(resolved.sizeBytes),
        };
        if (isHead || resolved.sizeBytes === 0) {
          return HttpServerResponse.empty({ status: 200, headers });
        }
        const bodyStream = createHostFileReadStream(resolved.filePath, 0, resolved.sizeBytes - 1);
        return HttpServerResponse.stream(bodyStream, { status: 200, headers });
      }).pipe(
        Effect.catchTags({
          EnvironmentAuthInvalidError: () =>
            isHead ? Effect.succeed(emptyNoStore(401)) : unauthorizedResponse(),
          EnvironmentScopeRequiredError: () =>
            isHead ? Effect.succeed(emptyNoStore(403)) : forbiddenScopeResponse(),
        }),
        Effect.orElseSucceed(() => (isHead ? emptyNoStore(500) : internalErrorResponse())),
      );
    }),
  );

  const searchRoute = HttpRouter.add(
    "GET",
    `${HOST_FS_BASE_PATH}/search`,
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationReadScope);
      const platform = options.platform ?? (yield* HostProcess.Platform);
      const request = yield* HttpServerRequest.HttpServerRequest;
      const searchParams = extractSearchParams(request);
      if (!validSearchQuery(searchParams)) return Input.invalidQuery();
      const rawRoot = searchParams.get("root") ?? searchParams.get("path");
      const query = searchParams.get("q");
      const rawRecursive = searchParams.get("recursive");
      const recursive =
        rawRecursive === null
          ? true
          : rawRecursive.trim() !== "0" && rawRecursive.trim().toLowerCase() !== "false";
      const limit = parseOptionalNonNegativeInt(searchParams.get("limit"));
      const maxDepth =
        parseOptionalNonNegativeInt(searchParams.get("maxDepth")) ?? options.searchMaxDepth;

      const result = yield* Effect.promise(() =>
        searchHostFsDirectory({
          rawRoot,
          query,
          recursive,
          limit,
          maxDepth,
          maxScannedNodes: options.searchMaxScannedNodes,
          platform,
        }),
      );
      if (!result.ok) {
        return hostFsErrorToResponse(result.error);
      }
      return jsonNoStore({
        ok: true,
        ...result.data,
      });
    }).pipe(
      Effect.catchTags({
        EnvironmentAuthInvalidError: unauthorizedResponse,
        EnvironmentScopeRequiredError: forbiddenScopeResponse,
      }),
      Effect.orElseSucceed(internalErrorResponse),
    ),
  );

  const mkdirRoute = HttpRouter.add(
    "POST",
    `${HOST_FS_BASE_PATH}/mkdir`,
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
      const platform = options.platform ?? (yield* HostProcess.Platform);
      const request = yield* HttpServerRequest.HttpServerRequest;
      const parsedBody = yield* readJsonRecordBody(request);
      if (!parsedBody.ok) {
        return hostFsErrorToResponse(parsedBody.error);
      }
      const rawParentPath =
        typeof parsedBody.body.parentPath === "string" ? parsedBody.body.parentPath : null;
      const rawName = typeof parsedBody.body.name === "string" ? parsedBody.body.name : null;

      const result = yield* Effect.promise(() =>
        createHostFsDirectory({
          rawParentPath,
          rawName,
          platform,
        }),
      );
      if (!result.ok) {
        return hostFsErrorToResponse(result.error);
      }
      return jsonNoStore(
        {
          ok: true,
          entry: result.data.entry,
        },
        201,
      );
    }).pipe(
      Effect.catchTags({
        EnvironmentAuthInvalidError: unauthorizedResponse,
        EnvironmentScopeRequiredError: forbiddenScopeResponse,
      }),
      Effect.orElseSucceed(internalErrorResponse),
    ),
  );

  const renameRoute = HttpRouter.add(
    "POST",
    `${HOST_FS_BASE_PATH}/rename`,
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
      const platform = options.platform ?? (yield* HostProcess.Platform);
      const request = yield* HttpServerRequest.HttpServerRequest;
      const parsedBody = yield* readJsonRecordBody(request);
      if (!parsedBody.ok) {
        return hostFsErrorToResponse(parsedBody.error);
      }
      const rawPath = typeof parsedBody.body.path === "string" ? parsedBody.body.path : null;
      const rawNewName =
        typeof parsedBody.body.newName === "string" ? parsedBody.body.newName : null;

      const result = yield* Effect.promise(() =>
        renameHostFsEntry({
          rawPath,
          rawNewName,
          platform,
        }),
      );
      if (!result.ok) {
        return hostFsErrorToResponse(result.error);
      }
      return jsonNoStore({
        ok: true,
        entry: result.data.entry,
      });
    }).pipe(
      Effect.catchTags({
        EnvironmentAuthInvalidError: unauthorizedResponse,
        EnvironmentScopeRequiredError: forbiddenScopeResponse,
      }),
      Effect.orElseSucceed(internalErrorResponse),
    ),
  );

  return Layer.mergeAll(
    Layer.effectDiscard(uploadSessions.maintenance),
    rootsRoute,
    listRoute,
    downloadRoute,
    uploadRoute,
    uploadInitRoute,
    uploadStatusRoute,
    uploadChunkRoute,
    uploadCompleteRoute,
    uploadAbortRoute,
    previewRoute,
    searchRoute,
    mkdirRoute,
    renameRoute,
  );
}
