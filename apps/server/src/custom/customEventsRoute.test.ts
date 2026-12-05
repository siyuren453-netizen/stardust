import * as NodeServices from "@effect/platform-node/NodeServices";
import { AuthOrchestrationReadScope, AuthSessionId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { HttpRouter } from "effect/http";
import { expect, it } from "vite-plus/test";
import * as Auth from "../auth/EnvironmentAuth.ts";
import * as Events from "./customEventsRoute.ts";
import * as BodyLimit from "./customJsonBodyLimit.ts";
import * as Build from "./buildProgressService.ts";
import * as Files from "./fileTransferService.ts";
import * as Peers from "./peerThreadDispatchService.ts";
import * as Rooms from "./groupRoomsService.ts";
import * as Metrics from "./systemMetricsService.ts";

function setup() {
  const listeners = new Set<Parameters<Files.FileTransferService["Service"]["subscribe"]>[0]>();
  const closed = Promise.withResolvers<void>();
  let active = 0;
  const acquire = () => {
    active++;
    return () => {
      if (--active === 0) closed.resolve();
    };
  };
  const auth = Layer.mock(Auth.EnvironmentAuth)({
    authenticateHttpRequest: (request) =>
      request.headers["authorization"] === undefined
        ? Effect.fail(new Auth.ServerAuthInvalidCredentialError({ dpopFailureReason: "replay" }))
        : Effect.succeed({
            sessionId: AuthSessionId.make("events"),
            subject: "test",
            method: "bearer-access-token",
            scopes: request.headers["authorization"] === "read" ? [AuthOrchestrationReadScope] : [],
          }),
  });
  const files = Layer.mock(Files.FileTransferService)({
    maxFileBytes: 8,
    maxTextBytes: 8,
    getVersionSync: () => 2,
    listItems: Effect.succeed({ version: 2, retentionDays: 1, maxFileBytes: 8, items: [] }),
    subscribe: (listener) => {
      const off = acquire();
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        off();
      };
    },
  });
  const peers = Layer.mock(Peers.PeerThreadDispatchService)({
    listActiveWaits: Effect.succeed({ waits: [], serverNowMs: 0, updatedAt: "" }),
    subscribe: acquire,
  });
  const build = Layer.mock(Build.BuildProgressService)({
    subscribe: (listener, now) => {
      listener({
        jobs: [],
        builds: [],
        history: [],
        historyAvgDurationMs: {},
        serverNowMs: now,
        updatedAt: "",
      });
      return acquire();
    },
  });
  const rooms = Layer.mock(Rooms.GroupRoomsService)({
    subscribe: Effect.succeed(
      Stream.concat(Stream.make({ version: 0, rooms: [], updatedAt: "" }), Stream.never),
    ),
  });
  const deps = Layer.mergeAll(auth, files, peers, build, rooms, Metrics.layer).pipe(
    Layer.provideMerge(NodeServices.layer),
  );
  const app = HttpRouter.toWebHandler(
    Events.layer.pipe(Layer.provide(BodyLimit.layer), HttpRouter.provideRequest(deps)),
    { disableLogger: true },
  );
  const send = (query: string, role?: string) =>
    app.handler(
      new Request("http://localhost/api/custom/events" + query, {
        headers: role ? { authorization: role } : {},
      }),
    );
  return { send, dispose: app.dispose, listeners, closed: closed.promise };
}

it("streams an initial snapshot of every topic, then file updates, and releases subscriptions on disconnect", async () => {
  const app = setup();
  try {
    const response = await app.send("", "read");
    expect(response.status).toBe(200);
    const reader = response.body!.getReader();
    const seen = new Set<string>();
    const decoder = new TextDecoder();
    let pending = "";
    const read = async () => {
      while (!pending.includes("\n\n")) {
        const next = await reader.read();
        if (next.done) throw new Error("事件连接提前关闭");
        pending += decoder.decode(next.value, { stream: true });
      }
      const end = pending.indexOf("\n\n");
      const frame = pending.slice(0, end).split("\n");
      pending = pending.slice(end + 2);
      const event = JSON.parse(frame[1]!.slice("data: ".length));
      expect(frame[0]).toBe("event: " + event.topic);
      expect(event.timestamp).toEqual(expect.any(Number));
      return event;
    };
    try {
      for (let i = 0; i < 5; i++) {
        const event = await read();
        expect(event.kind).toBe("snapshot");
        if (event.topic === "system-metrics") expect(event.payload.history).toEqual([]);
        seen.add(event.topic);
      }
      expect([...seen].toSorted()).toEqual([
        "build-progress",
        "file-transfer",
        "group-rooms",
        "peer-dispatch",
        "system-metrics",
      ]);
      for (const listener of app.listeners) listener({ reason: "upload", version: 3 });
      expect(await read()).toMatchObject({
        topic: "file-transfer",
        kind: "update",
        payload: { version: 3 },
      });
    } finally {
      await reader.cancel();
    }
    await app.closed;
    expect(app.listeners.size).toBe(0);
  } finally {
    await app.dispose();
  }
});

it("validates topics and permissions before subscribing and filters a single-topic connection", async () => {
  const app = setup();
  try {
    const denied = await app.send("?topics=file-transfer");
    expect(denied.status).toBe(401);
    expect(await denied.json()).toMatchObject({
      dpopFailureReason: "replay",
      traceId: denied.headers.get("x-trace-id"),
    });
    expect((await app.send("", "empty")).status).toBe(403);
    const invalid = await app.send("?topics=unknown", "read");
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toMatchObject({
      error: expect.any(String),
      traceId: expect.any(String),
    });
    const filtered = await app.send("?topics=peer-dispatch,peer-dispatch", "read");
    const reader = filtered.body!.getReader();
    try {
      expect(new TextDecoder().decode((await reader.read()).value)).toContain(
        "event: peer-dispatch",
      );
      expect(app.listeners.size).toBe(0);
    } finally {
      await reader.cancel();
    }
    await app.closed;
  } finally {
    await app.dispose();
  }
});
