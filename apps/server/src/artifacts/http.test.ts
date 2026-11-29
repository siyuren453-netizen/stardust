// @effect-diagnostics nodeBuiltinImport:off - temporary fixture file for real media streaming test.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeHttpPlatform from "@effect/platform-node/NodeHttpPlatform";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { AuthOrchestrationReadScope, AuthSessionId, type WallArtifact } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpRouter } from "effect/http";
import { expect, it } from "vite-plus/test";
import { openMediaFile } from "../assets/MediaFile.ts";
import * as ServerConfig from "../config.ts";
import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as ArtifactWall from "./ArtifactWall.ts";
import { routes } from "./http.ts";

it.each([
  {
    name: "authenticated local list",
    host: "127.0.0.1",
    url: "http://127.0.0.1/api/artifact-wall/list?threadId=test",
    credential: "read",
    forwarded: false,
    status: 200,
    lists: 1,
    opens: 0,
  },
  {
    name: "authenticated list on 0.0.0.0 listener from loopback",
    host: "0.0.0.0",
    url: "http://127.0.0.1/api/artifact-wall/list?threadId=test",
    credential: "read",
    forwarded: false,
    status: 200,
    lists: 1,
    opens: 0,
  },
  {
    name: "authenticated list on 0.0.0.0 listener over forwarded tailnet host",
    host: "0.0.0.0",
    url: "https://desktop-gkl51mt.tailf7574f.ts.net/api/artifact-wall/list?threadId=test",
    credential: "read",
    forwarded: true,
    status: 200,
    lists: 1,
    opens: 0,
  },
  {
    name: "missing credentials on 0.0.0.0 listener",
    host: "0.0.0.0",
    url: "http://127.0.0.1/api/artifact-wall/list?threadId=test",
    credential: "none",
    forwarded: false,
    status: 401,
    lists: 0,
    opens: 0,
  },
  {
    name: "insufficient scope on 0.0.0.0 listener",
    host: "0.0.0.0",
    url: "http://127.0.0.1/api/artifact-wall/list?threadId=test",
    credential: "other",
    forwarded: false,
    status: 403,
    lists: 0,
    opens: 0,
  },
  {
    name: "invalid scope on 0.0.0.0 listener",
    host: "0.0.0.0",
    url: "http://127.0.0.1/api/artifact-wall/list?threadId=test&scope=all",
    credential: "read",
    forwarded: false,
    status: 400,
    lists: 0,
    opens: 0,
  },
  {
    name: "missing threadId on 0.0.0.0 listener",
    host: "0.0.0.0",
    url: "http://127.0.0.1/api/artifact-wall/list",
    credential: "read",
    forwarded: false,
    status: 400,
    lists: 0,
    opens: 0,
  },
  {
    name: "unknown file capability on 0.0.0.0 listener",
    host: "0.0.0.0",
    url: "http://127.0.0.1/api/artifact-wall/file/unknown",
    credential: "none",
    forwarded: false,
    status: 403,
    lists: 0,
    opens: 1,
  },
  {
    name: "unknown remote file capability on 0.0.0.0 listener",
    host: "0.0.0.0",
    url: "https://desktop-gkl51mt.tailf7574f.ts.net/api/artifact-wall/file/unknown",
    credential: "none",
    forwarded: true,
    status: 403,
    lists: 0,
    opens: 1,
  },
])("$name", async (input) => {
  let lists = 0;
  let opens = 0;
  const services = Layer.mergeAll(
    Layer.mock(ServerConfig.ServerConfig)({
      host: input.host,
    } as ServerConfig.ServerConfig["Service"]),
    Layer.mock(EnvironmentAuth.EnvironmentAuth)({
      authenticateHttpRequest: () =>
        input.credential === "none"
          ? Effect.fail(new EnvironmentAuth.ServerAuthInvalidCredentialError({}))
          : Effect.succeed({
              sessionId: AuthSessionId.make("test"),
              subject: "test",
              method: "browser-session-cookie",
              scopes: input.credential === "read" ? [AuthOrchestrationReadScope] : [],
            } as EnvironmentAuth.AuthenticatedSession),
    }),
    Layer.mock(ArtifactWall.ArtifactWall)({
      list: () =>
        Effect.sync(() => {
          lists++;
          return [];
        }),
      open: () =>
        Effect.sync(() => {
          opens++;
          return null;
        }),
    }),
    NodeServices.layer,
    NodeHttpPlatform.layer,
  );
  const { handler, dispose } = HttpRouter.toWebHandler(
    routes.pipe(HttpRouter.provideRequest(services)),
    { disableLogger: true },
  );
  try {
    const parsed = new URL(input.url);
    const response = await handler(
      new Request(input.url, {
        headers: {
          host: parsed.host,
          ...(input.forwarded
            ? {
                "x-forwarded-for": "100.64.0.1",
                "x-forwarded-host": parsed.host,
                "x-forwarded-proto": "https",
              }
            : {}),
        },
      }),
    );
    expect(response.status).toBe(input.status);
    if (input.status === 200) {
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    }
    expect(lists).toBe(input.lists);
    expect(opens).toBe(input.opens);
  } finally {
    await dispose();
  }
});

it("serves a valid file capability on 0.0.0.0 listener with security headers", async () => {
  const dir = await NodeFSP.realpath(
    await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-artifact-http-")),
  );
  const filePath = NodePath.join(dir, "report.txt");
  await NodeFSP.writeFile(filePath, "hello artifact");
  const artifact: WallArtifact = {
    id: "valid-capability-id",
    name: "report.txt",
    path: filePath,
    threadId: "test",
    kind: "document",
    source: "path_reference",
    extension: "txt",
    createdAt: "2026-11-29T00:00:00.000Z",
    sizeBytes: 14,
  };
  let opens = 0;
  const services = Layer.mergeAll(
    Layer.mock(ServerConfig.ServerConfig)({
      host: "0.0.0.0",
    } as ServerConfig.ServerConfig["Service"]),
    Layer.mock(EnvironmentAuth.EnvironmentAuth)({
      authenticateHttpRequest: () =>
        Effect.fail(new EnvironmentAuth.ServerAuthInvalidCredentialError({})),
    }),
    Layer.mock(ArtifactWall.ArtifactWall)({
      list: () => Effect.succeed([]),
      open: (id) =>
        Effect.gen(function* () {
          opens++;
          if (id !== artifact.id) return null;
          const file = yield* openMediaFile(filePath).pipe(Effect.orElseSucceed(() => null));
          return file ? { artifact, file } : null;
        }),
    }),
    NodeServices.layer,
    NodeHttpPlatform.layer,
  );
  const { handler, dispose } = HttpRouter.toWebHandler(
    routes.pipe(HttpRouter.provideRequest(services)),
    { disableLogger: true },
  );
  try {
    for (const url of [
      "http://127.0.0.1:3773/api/artifact-wall/file/valid-capability-id",
      "https://desktop-gkl51mt.tailf7574f.ts.net/api/artifact-wall/file/valid-capability-id",
    ]) {
      const parsed = new URL(url);
      const response = await handler(
        new Request(url, {
          headers: {
            host: parsed.host,
            ...(parsed.protocol === "https:"
              ? {
                  "x-forwarded-for": "100.64.0.1",
                  "x-forwarded-host": parsed.host,
                  "x-forwarded-proto": "https",
                }
              : {}),
          },
        }),
      );
      expect(response.status).toBe(200);
      expect(await response.text()).toBe("hello artifact");
      expect(response.headers.get("x-content-type-options")).toBe("nosniff");
      expect(response.headers.get("cache-control")).toBe("private, no-store");
    }
    expect(opens).toBe(2);
  } finally {
    await dispose();
    await NodeFSP.rm(dir, { recursive: true, force: true });
  }
});
