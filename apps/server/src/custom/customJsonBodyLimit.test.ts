// @effect-diagnostics nodeBuiltinImport:off -- Uses disposable directories for host upload checks.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { AuthOrchestrationOperateScope, AuthSessionId } from "@t3tools/contracts";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { it as effectIt } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import {
  HttpClient,
  HttpClientRequest,
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";
import { expect, it } from "vite-plus/test";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import { ServerConfig } from "../config.ts";
import { makeHostFsRoutes } from "./fileTransferHostFsRoutes.ts";
import { API_MAX_BODY_BYTES } from "../http.ts";
import * as CustomJsonBodyLimit from "./customJsonBodyLimit.ts";

const jsonHandler = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const body = yield* request.json;
  return HttpServerResponse.jsonUnsafe(body);
});

it.each(["POST", "PUT"] as const)(
  "bounds %s JSON bodies including chunked requests and preserves valid bodies",
  async (method) => {
    const path = "/api/custom/example";
    const route = HttpRouter.add(method, path, jsonHandler);
    const { handler, dispose } = HttpRouter.toWebHandler(
      route.pipe(Layer.provide(CustomJsonBodyLimit.layer)),
      { disableLogger: true },
    );
    try {
      const url = `http://localhost${path}`;
      const bytes = new Uint8Array(API_MAX_BODY_BYTES / 2);
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(bytes);
          controller.enqueue(bytes);
          controller.enqueue(new Uint8Array(1));
          controller.close();
        },
      });
      const options = { method, body: stream, duplex: "half" } as const;
      const chunked = await handler(new Request(url, options));
      expect(chunked.status).toBe(413);
      expect(await chunked.json()).toMatchObject({ errorCode: "body_too_large" });
      const declared = await handler(
        new Request(url, {
          method,
          headers: { "content-length": String(API_MAX_BODY_BYTES + 1) },
          body: "{}",
        }),
      );
      expect(declared.status).toBe(413);

      const request = new Request(url, { method, body: '{"value":"kept"}' });
      const response = await handler(request);
      expect(await response.json()).toEqual({ value: "kept" });
    } finally {
      await dispose();
    }
  },
);

effectIt.live("returns 413 for oversized chunked JSON on the Node HTTP server", () =>
  Effect.gen(function* () {
    const path = "/api/custom/example";
    const routes = HttpRouter.add("POST", path, jsonHandler).pipe(
      Layer.provide(CustomJsonBodyLimit.layer),
    );
    const built = yield* Layer.build(
      HttpRouter.serve(routes, { disableLogger: true, disableListenLog: true }).pipe(
        Layer.provideMerge(NodeHttpServer.layerTest),
      ),
    );
    const client = Context.get(built, HttpClient.HttpClient);
    const bytes = new Uint8Array(API_MAX_BODY_BYTES / 2);
    const oversized = yield* client.execute(
      HttpClientRequest.post(path).pipe(
        HttpClientRequest.bodyStream(Stream.fromIterable([bytes, bytes, new Uint8Array(1)])),
      ),
    );
    expect(oversized.status).toBe(413);
    const valid = yield* client.execute(
      HttpClientRequest.post(path).pipe(HttpClientRequest.bodyJsonUnsafe({ value: "kept" })),
    );
    expect(yield* valid.json).toEqual({ value: "kept" });
  }),
);

it("uploads two 4 MiB host chunks and sweeps a recorded orphan on startup", async () => {
  const tmp = await NodeFSP.realpath(
    await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "host-chunk-")),
  );
  const stateDir = NodePath.join(tmp, "state");
  const dir = NodePath.join(tmp, "target");
  const registry = NodePath.join(stateDir, "host-fs-uploads");
  await NodeFSP.mkdir(dir);
  await NodeFSP.mkdir(registry, { recursive: true });
  const orphanId = "11111111-1111-4111-8111-111111111111";
  const partPath = NodePath.join(dir, `.glimmer-upload-${orphanId}.part`);
  const stat = await NodeFSP.lstat(dir);
  await NodeFSP.writeFile(partPath, "abandoned");
  await NodeFSP.writeFile(
    NodePath.join(registry, orphanId + ".json"),
    JSON.stringify({
      partPath,
      expiresAtMs: 1,
      dirDevice: stat.dev,
      dirInode: stat.ino,
    }),
  );
  const auth = Layer.mock(EnvironmentAuth.EnvironmentAuth)({
    authenticateHttpRequest: () =>
      Effect.succeed({
        sessionId: AuthSessionId.make("host-upload-test"),
        subject: "test",
        method: "bearer-access-token",
        scopes: [AuthOrchestrationOperateScope],
      }),
  });
  const { handler, dispose } = HttpRouter.toWebHandler(
    makeHostFsRoutes().pipe(
      Layer.provide(CustomJsonBodyLimit.layer),
      Layer.provide(Layer.succeed(ServerConfig, { stateDir } as ServerConfig["Service"])),
      HttpRouter.provideRequest(auth),
    ),
    { disableLogger: true },
  );
  try {
    const base = "http://localhost/api/custom/file-transfer/host-fs/upload";
    const body = new Uint8Array(4 * 1024 * 1024).fill(17);
    const init = await handler(
      new Request(base + "/init", {
        method: "POST",
        body: JSON.stringify({ dir, name: "large.bin", sizeBytes: body.byteLength * 2 }),
      }),
    );
    expect(init.status).toBe(201);
    await expect(NodeFSP.stat(partPath)).rejects.toMatchObject({ code: "ENOENT" });
    const { uploadId } = (await init.json()) as { uploadId: string };
    const upload = base + "/" + uploadId;
    const chunk = (offset: number, length = body.byteLength) =>
      handler(
        new Request(upload + "/chunk?offset=" + offset, {
          method: "PUT",
          body,
          headers: { "content-length": String(length) },
        }),
      );
    expect((await chunk(0, 16 * 1024 * 1024 + 1)).status).toBe(413);
    expect((await chunk(0)).status).toBe(200);
    expect((await chunk(body.byteLength)).status).toBe(200);
    expect((await handler(new Request(upload + "/complete", { method: "POST" }))).status).toBe(200);
    expect(
      (await NodeFSP.readFile(NodePath.join(dir, "large.bin"))).equals(
        Buffer.alloc(body.byteLength * 2, 17),
      ),
    ).toBe(true);
    expect(await NodeFSP.readdir(registry)).toEqual([]);
  } finally {
    await dispose();
    await NodeFSP.rm(tmp, { recursive: true, force: true });
  }
});

it("leaves unread bodies untouched on rejection and surfaces downstream overflow", async () => {
  const path = "/api/custom/example";
  const route = HttpRouter.add(
    "POST",
    path,
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      if (request.headers["authorization"] === undefined)
        return HttpServerResponse.empty({ status: 401 });
      yield* request.json.pipe(Effect.ignore);
      return HttpServerResponse.empty({ status: 400 });
    }),
  );
  const { handler, dispose } = HttpRouter.toWebHandler(
    route.pipe(Layer.provide(CustomJsonBodyLimit.layer)),
    { disableLogger: true },
  );
  try {
    let reads = 0;
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          reads++;
          controller.enqueue(new Uint8Array(API_MAX_BODY_BYTES + 1));
          controller.close();
        },
      },
      { highWaterMark: 0 },
    );
    const url = "http://localhost" + path;
    const unauthorized = await handler(
      new Request(url, { method: "POST", body, duplex: "half" } as RequestInit),
    );
    expect(unauthorized.status).toBe(401);
    expect(reads).toBe(0);
    const response = await handler(
      new Request(url, {
        method: "POST",
        body,
        duplex: "half",
        headers: { authorization: "test" },
      } as RequestInit),
    );
    expect(response.status).toBe(413);
    expect(await response.json()).toMatchObject({ errorCode: "body_too_large" });
  } finally {
    await dispose();
  }
});
