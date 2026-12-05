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
