#!/usr/bin/env node
// @effect-diagnostics nodeBuiltinImport:off -- Incremental SHA-256 keeps large installers out of memory.
import * as NodeCrypto from "node:crypto";
import * as NodeHttpClient from "@effect/platform-node/NodeHttpClient";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import { Argument, Command } from "effect/cli";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import type * as HttpClientResponse from "effect/http/HttpClientResponse";

import { assertGlimmerListener } from "./glimmer-hot-reload-status.ts";
import {
  compareVersions,
  fields,
  glimmerRuntime,
  glimmerSessionToken,
  GlimmerScriptError,
  isGlimmerScriptError,
  localGlimmerClient,
  runGlimmerCommand,
} from "./lib/glimmer-release-common.ts";

const base = "/api/custom/file-transfer/";
const mobileName = /^(.+?)-v(\d+\.\d+\.\d+)(-[^/]*)?\.(apk|ipa)$/iu;

function replaces(name: string, candidate: string) {
  if (name === candidate) return /\.(apk|ipa)$/iu.test(name);
  const next = mobileName.exec(name);
  const previous = mobileName.exec(candidate);
  return (
    next !== null &&
    previous !== null &&
    next[1] === previous[1] &&
    next[3] === previous[3] &&
    next[4] === previous[4] &&
    compareVersions(previous[2]!, next[2]!) < 0
  );
}

const hashStream = Effect.fn("Glimmer.hashStream")(function* <E, R>(
  stream: Stream.Stream<Uint8Array, E, R>,
) {
  const hash = NodeCrypto.createHash("sha256");
  yield* Stream.runForEach(stream, (chunk) =>
    Effect.sync(() => {
      hash.update(chunk);
    }),
  );
  return hash.digest("hex");
});

export const fileHash = Effect.fn("Glimmer.fileHash")(function* (file: string) {
  const fs = yield* FileSystem.FileSystem;
  const stat = yield* fs.stat(file);
  if (stat.type !== "File" || stat.size <= 0n)
    return yield* new GlimmerScriptError({ message: `没有找到有效的安装包：${file}` });
  return yield* hashStream(fs.stream(file));
});

function isFile(
  item: Record<string, unknown>,
): item is { kind: "file"; id: string; name: string; sizeBytes: number } {
  return (
    item.kind === "file" &&
    typeof item.id === "string" &&
    /^[a-z0-9_-]+$/iu.test(item.id) &&
    typeof item.name === "string" &&
    typeof item.sizeBytes === "number"
  );
}

const json = Effect.fn("Glimmer.transferResult")(function* (
  response: HttpClientResponse.HttpClientResponse,
) {
  if (response.status < 200 || response.status >= 300)
    return yield* new GlimmerScriptError({ message: `中转站返回 HTTP ${response.status}。` });
  const result = fields(yield* response.json);
  if (result.ok !== true)
    return yield* new GlimmerScriptError({ message: "中转站没有确认操作成功。" });
  return result;
});

export const syncGlimmerFiles = Effect.fn("Glimmer.syncFiles")(
  function* (files: readonly string[], port: number, token: string) {
    const http = yield* localGlimmerClient(port, token);
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const names = files.map((file) => path.basename(file));
    if (new Set(names).size !== files.length)
      return yield* new GlimmerScriptError({ message: "本次上传包含同名文件，请分开上传。" });
    const result = yield* json(yield* http.get(base + "items"));
    if (!Array.isArray(result.items))
      return yield* new GlimmerScriptError({ message: "无法读取文件中转站列表。" });
    const items = result.items.map(fields).filter(isFile);
    const keep = new Set<string>();
    const downloadHash = Effect.fn("Glimmer.downloadHash")(function* (id: string) {
      const response = yield* http.get(base + "items/" + encodeURIComponent(id) + "/download");
      if (response.status === 404) return null;
      if (response.status !== 200)
        return yield* new GlimmerScriptError({
          message: `中转站文件无法读回，HTTP ${response.status}。`,
        });
      return yield* hashStream(response.stream);
    });
    for (const file of files) {
      const name = path.basename(file);
      const size = Number((yield* fs.stat(file)).size);
      const expected = yield* fileHash(file);
      let confirmedId: string | undefined;
      for (const item of items) {
        if (item.name !== name || item.sizeBytes !== size) continue;
        if ((yield* downloadHash(item.id)) === expected) {
          confirmedId = item.id;
          break;
        }
      }
      if (confirmedId === undefined) {
        const query = new URLSearchParams({ name, sourceClient: "desktop" });
        const request = yield* HttpClientRequest.bodyFile(
          HttpClientRequest.post(base + "upload?" + query.toString()),
          file,
          { contentType: "application/octet-stream" },
        );
        const uploaded = fields((yield* json(yield* http.execute(request))).item);
        if (
          !isFile(uploaded) ||
          uploaded.name !== name ||
          uploaded.sizeBytes !== size ||
          (yield* downloadHash(uploaded.id)) !== expected
        )
          return yield* new GlimmerScriptError({
            message: `中转站里的 ${name} 与原件不一致，已保留旧版。`,
          });
        confirmedId = uploaded.id;
      }
      keep.add(confirmedId);
      yield* Console.log(`[中转站] 已读回并核对 ${name}（${confirmedId}）。`);
    }

    // Only retire copies from the original listing, after the entire batch is readable.
    for (const item of items) {
      if (keep.has(item.id) || !names.some((name) => replaces(name, item.name))) continue;
      const response = yield* http.del(base + "items/" + encodeURIComponent(item.id));
      if (response.status === 404) continue;
      const deleted = yield* json(response);
      if (deleted.deleted !== true)
        return yield* new GlimmerScriptError({
          message: `新版已核对，旧版 ${item.name} 尚未清理。`,
        });
      yield* Console.log(`[中转站] 已清理被替代的 ${item.name}。`);
    }
  },
  (effect) =>
    effect.pipe(
      Effect.mapError((error) =>
        isGlimmerScriptError(error)
          ? error
          : new GlimmerScriptError({ message: "无法核对本地文件或中转站内容，请检查文件和连接。" }),
      ),
    ),
);

export const uploadGlimmerFiles = Effect.fn("Glimmer.uploadFiles")(function* (
  files: readonly string[],
) {
  const runtime = yield* glimmerRuntime;
  yield* assertGlimmerListener(runtime);
  const token = yield* glimmerSessionToken(runtime.stateDir);
  yield* syncGlimmerFiles(files, runtime.port, token).pipe(
    Effect.provide(NodeHttpClient.layerNodeHttp),
  );
});

const cli = Command.make(
  "glimmer-transfer-upload",
  {
    files: Argument.String("file").pipe(Argument.atLeast(1)),
  },
  ({ files }) => uploadGlimmerFiles(files),
);
if (import.meta.main) runGlimmerCommand(cli);
