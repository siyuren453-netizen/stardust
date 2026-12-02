// @effect-diagnostics nodeBuiltinImport:off - Pushing a verified build artifact to the transfer box reads the local artifact file safely via Node fs APIs.
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import * as NodeStream from "@effect/platform-node/NodeStream";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  BuildProgressReport,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { authenticateRawRouteWithScope } from "../http.ts";
import * as BuildProgress from "./buildProgressService.ts";
import { validateAndResolveHostPath } from "./fileTransferHostFs.ts";
import * as FileTransferService from "./fileTransferService.ts";

const BASE = "/api/custom/build-progress";
const decodeReport = Schema.decodeUnknownEffect(BuildProgressReport);

function json(body: unknown, status = 200) {
  return HttpServerResponse.jsonUnsafe(body, { status, headers: { "cache-control": "no-store" } });
}

function requestError(status: number, errorCode: string, error: string) {
  return Effect.succeed(json({ ok: false, errorCode, error }, status));
}

const authErrors = {
  EnvironmentAuthInvalidError: () => requestError(401, "unauthorized", "请先登录。"),
  EnvironmentScopeRequiredError: () => requestError(403, "forbidden", "当前会话权限不足。"),
};

const BLOCKED_POSIX_PREFIXES = ["/etc", "/proc", "/sys", "/dev", "/boot", "/root"] as const;
const BLOCKED_WINDOWS_PREFIXES = [
  "\\windows\\",
  "\\system volume information\\",
  "\\$recycle.bin\\",
] as const;

function isProtectedSystemArtifactPath(realPath: string, platform: NodeJS.Platform): boolean {
  if (platform === "win32") {
    const normalized = realPath.replace(/\//gu, "\\").toLowerCase();
    const withoutDrive = /^[a-z]:/u.test(normalized) ? normalized.slice(2) : normalized;
    const withTrailing = `${withoutDrive}\\`;
    return BLOCKED_WINDOWS_PREFIXES.some((prefix) => withTrailing.startsWith(prefix));
  }
  const normalized = realPath.replace(/\\/gu, "/").toLowerCase();
  return BLOCKED_POSIX_PREFIXES.some(
    (prefix) => normalized === prefix || normalized.startsWith(`${prefix}/`),
  );
}

type ArtifactCheckResult =
  | {
      readonly ok: true;
      readonly realPath: string;
      readonly fileName: string;
      readonly sizeBytes: number;
    }
  | {
      readonly ok: false;
      readonly status: number;
      readonly errorCode: string;
      readonly error: string;
    };

async function verifySafeBuildArtifactFile(
  rawArtifactPath: string,
  platform: NodeJS.Platform,
  maxBytes: number,
): Promise<ArtifactCheckResult> {
  const pathMod = platform === "win32" ? NodePath.win32 : NodePath.posix;
  if (!pathMod.isAbsolute(rawArtifactPath.trim())) {
    return {
      ok: false,
      status: 400,
      errorCode: "invalid_artifact_path",
      error: "构建产物路径必须为本机绝对路径。",
    };
  }
  const validated = validateAndResolveHostPath(rawArtifactPath, platform);
  if (!validated.ok) {
    return {
      ok: false,
      status: 400,
      errorCode: "invalid_artifact_path",
      error: validated.message,
    };
  }

  let lstat: NodeFS.Stats;
  try {
    lstat = await NodeFSP.lstat(validated.path);
  } catch (error) {
    const code =
      typeof error === "object" && error !== null && "code" in error
        ? String((error as { readonly code?: unknown }).code ?? "")
        : "";
    if (code === "ENOENT") {
      return {
        ok: false,
        status: 404,
        errorCode: "artifact_not_found",
        error: "构建产物文件不存在或已被清理。",
      };
    }
    return {
      ok: false,
      status: 403,
      errorCode: "artifact_unreadable",
      error: "无法读取构建产物文件。",
    };
  }

  if (lstat.isSymbolicLink()) {
    return {
      ok: false,
      status: 400,
      errorCode: "symlink_not_allowed",
      error: "出于安全限制，不允许将符号链接推送到中转箱。",
    };
  }
  if (!lstat.isFile()) {
    return {
      ok: false,
      status: 400,
      errorCode: "invalid_artifact_path",
      error: "构建产物路径必须是普通文件。",
    };
  }

  let realPath: string;
  try {
    realPath = await NodeFSP.realpath(validated.path);
  } catch {
    return {
      ok: false,
      status: 404,
      errorCode: "artifact_not_found",
      error: "无法定位构建产物真实路径。",
    };
  }

  if (isProtectedSystemArtifactPath(realPath, platform)) {
    return {
      ok: false,
      status: 403,
      errorCode: "forbidden_path",
      error: "出于安全限制，禁止推送系统受保护目录中的文件。",
    };
  }

  try {
    await NodeFSP.access(realPath, NodeFS.constants.R_OK);
  } catch {
    return {
      ok: false,
      status: 403,
      errorCode: "artifact_unreadable",
      error: "没有权限读取构建产物文件。",
    };
  }

  if (lstat.size > maxBytes) {
    return {
      ok: false,
      status: 413,
      errorCode: "file_too_large",
      error: "构建产物超过中转箱允许的单文件大小上限。",
    };
  }

  return {
    ok: true,
    realPath,
    fileName: pathMod.basename(realPath) || "artifact",
    sizeBytes: lstat.size,
  };
}

const handleStatus = Effect.gen(function* () {
  yield* authenticateRawRouteWithScope(AuthOrchestrationReadScope);
  const progress = yield* BuildProgress.BuildProgressService;
  return json({ ok: true, ...(yield* progress.getStatus) });
}).pipe(Effect.catchTags(authErrors));

function safeDecodeJobId(rawId: string): string {
  try {
    return decodeURIComponent(rawId);
  } catch {
    return rawId;
  }
}

const handlePushTransfer = Effect.gen(function* () {
  yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
  const params = yield* HttpRouter.params;
  const jobId = safeDecodeJobId(params.id ?? params.jobId ?? "");
  if (!jobId.trim()) {
    return json({ ok: false, errorCode: "invalid_request", error: "缺少构建任务编号。" }, 400);
  }

  const progress = yield* BuildProgress.BuildProgressService;
  const job = yield* progress.findJob(jobId);
  if (job === null) {
    return json({ ok: false, errorCode: "not_found", error: "未找到对应的构建记录。" }, 404);
  }
  if (!job.artifactPath) {
    return json(
      { ok: false, errorCode: "no_artifact", error: "该构建记录未包含可推送的产物路径。" },
      400,
    );
  }

  const fileTransferOption = yield* Effect.serviceOption(FileTransferService.FileTransferService);
  if (Option.isNone(fileTransferOption)) {
    return json(
      { ok: false, errorCode: "service_unavailable", error: "文件互传服务当前不可用。" },
      503,
    );
  }
  const fileTransfer = fileTransferOption.value;
  const platform = yield* HostProcess.Platform;
  const verified = yield* Effect.promise(() =>
    verifySafeBuildArtifactFile(job.artifactPath!, platform, fileTransfer.maxFileBytes),
  );
  if (!verified.ok) {
    return json(
      { ok: false, errorCode: verified.errorCode, error: verified.error },
      verified.status,
    );
  }

  const readStream = NodeStream.fromReadable<Uint8Array>({
    evaluate: () =>
      NodeFS.createReadStream(verified.realPath, {
        autoClose: true,
        highWaterMark: 256 * 1024,
      }),
    closeOnDone: true,
  });

  const saved = yield* fileTransfer.uploadFileStream({
    name: verified.fileName,
    sourceClient: platform === "win32" ? "windows-desktop" : "desktop",
    expectedBytes: verified.sizeBytes,
    stream: readStream,
  });

  return json({ ok: true, item: saved.item, version: saved.version });
}).pipe(
  Effect.catchTags({
    ...authErrors,
    FileTransferTooLargeError: (error) => requestError(413, "file_too_large", error.message),
    FileTransferStorageError: (error) => requestError(500, "storage_error", error.message),
  }),
);

export const layer = Layer.mergeAll(
  HttpRouter.add("GET", BASE, handleStatus),
  HttpRouter.add("GET", `${BASE}/status`, handleStatus),
  HttpRouter.add(
    "GET",
    `${BASE}/events`,
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationReadScope);
      const progress = yield* BuildProgress.BuildProgressService;
      const { serverNowMs } = yield* progress.getStatus;
      const events = Stream.callback<string>(
        (queue) =>
          Effect.acquireRelease(
            Effect.sync(() =>
              progress.subscribe((snapshot) => {
                Queue.offerUnsafe(queue, `event: snapshot\ndata: ${JSON.stringify(snapshot)}\n\n`);
              }, serverNowMs),
            ),
            (unsubscribe) => Effect.sync(unsubscribe),
          ),
        { bufferSize: 1, strategy: "sliding" },
      );
      const heartbeat = Stream.tick("20 seconds").pipe(Stream.drop(1), Stream.as(": ping\n\n"));
      return HttpServerResponse.stream(
        events.pipe(Stream.merge(heartbeat, { haltStrategy: "left" }), Stream.encodeText),
        {
          contentType: "text/event-stream",
          headers: {
            "cache-control": "no-cache, no-transform",
            "x-accel-buffering": "no",
          },
        },
      );
    }).pipe(Effect.catchTags(authErrors)),
  ),
  HttpRouter.add(
    "POST",
    `${BASE}/report`,
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
      const request = yield* HttpServerRequest.HttpServerRequest;
      const body = yield* request.json.pipe(Effect.flatMap(decodeReport));
      const progress = yield* BuildProgress.BuildProgressService;
      return json({ ok: true, ...(yield* progress.report(body)) });
    }).pipe(
      Effect.catchTags({
        ...authErrors,
        HttpServerError: () => requestError(400, "invalid_request", "请求体必须为 JSON 对象。"),
        SchemaError: () => requestError(400, "invalid_request", "打包进度字段无效。"),
      }),
    ),
  ),
  HttpRouter.add("POST", `${BASE}/:id/push-transfer`, handlePushTransfer),
  HttpRouter.add("POST", `${BASE}/jobs/:id/push-transfer`, handlePushTransfer),
  HttpRouter.add(
    "DELETE",
    `${BASE}/jobs/:jobId`,
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
      const { jobId } = yield* HttpRouter.params;
      if (!jobId)
        return json({ ok: false, errorCode: "invalid_request", error: "缺少任务编号。" }, 400);
      const progress = yield* BuildProgress.BuildProgressService;
      return json({ ok: true, ...(yield* progress.dismiss(jobId)) });
    }).pipe(Effect.catchTags(authErrors)),
  ),
);
