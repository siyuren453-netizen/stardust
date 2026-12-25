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
import * as Bots from "./botHomeService.ts";
import * as Files from "./fileTransferService.ts";
import * as LoadQueue from "./heavyLoadQueueService.ts";
import * as MailButler from "./mailButlerService.ts";
import * as Peers from "./peerThreadDispatchService.ts";
import * as PersonalSync from "./personalSyncService.ts";
import * as Rooms from "./groupRoomsService.ts";
import * as Metrics from "./systemMetricsService.ts";

function setup() {
  const listeners = new Set<Parameters<Files.FileTransferService["Service"]["subscribe"]>[0]>();
  const loadQueueListeners = new Set<
    Parameters<LoadQueue.HeavyLoadQueueService["Service"]["subscribe"]>[0]
  >();
  const personalSyncListeners = new Set<
    Parameters<PersonalSync.PersonalSyncService["Service"]["subscribe"]>[0]
  >();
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
  const initialLoadQueueSnapshot: LoadQueue.HeavyLoadQueueSnapshot = {
    version: 1,
    enabled: true,
    maxConcurrent: 3,
    active: [],
    queued: [],
    updatedAt: "2026-12-07T00:00:00.000Z",
  };
  const loadQueue = Layer.mock(LoadQueue.HeavyLoadQueueService)({
    getStatus: Effect.succeed(initialLoadQueueSnapshot),
    getStatusSync: () => initialLoadQueueSnapshot,
    subscribe: (listener) => {
      const off = acquire();
      loadQueueListeners.add(listener);
      return () => {
        loadQueueListeners.delete(listener);
        off();
      };
    },
  });
  const bots = Layer.mock(Bots.BotHomeService)({
    subscribe: Effect.succeed(Stream.make({ botId: "example", kind: "memory" as const })),
  });
  const personalSync = Layer.mock(PersonalSync.PersonalSyncService)({
    getState: Effect.succeed({
      version: 3,
      updatedAt: "2026-12-07T00:00:00.000Z",
      assistantReadWatermarks: {},
    }),
    subscribe: (listener) => {
      const off = acquire();
      personalSyncListeners.add(listener);
      return () => {
        personalSyncListeners.delete(listener);
        off();
      };
    },
  });
  const deps = Layer.mergeAll(
    auth,
    files,
    peers,
    build,
    rooms,
    loadQueue,
    bots,
    personalSync,
    Metrics.layer,
  ).pipe(Layer.provideMerge(NodeServices.layer));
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
  return {
    send,
    dispose: app.dispose,
    listeners,
    loadQueueListeners,
    personalSyncListeners,
    closed: closed.promise,
  };
}

it("streams an initial snapshot of every topic, then file, load-queue, mail-butler, and personal-sync updates, and releases subscriptions on disconnect", async () => {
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
      for (let i = 0; i < 10; i++) {
        const event = await read();
        if (event.kind === "update") {
          expect(event).toMatchObject({
            topic: "bots",
            payload: { botId: "example", kind: "memory" },
          });
          continue;
        }
        expect(event.kind).toBe("snapshot");
        if (event.topic === "system-metrics") expect(event.payload.history).toEqual([]);
        if (event.topic === "load-queue") expect(event.payload.version).toBe(1);
        if (event.topic === "personal-sync") expect(event.payload.version).toBe(3);
        if (event.topic === "mail-butler") expect(event.payload).toEqual({ ready: true });
        seen.add(event.topic);
      }
      expect([...seen].toSorted()).toEqual([
        "bots",
        "build-progress",
        "file-transfer",
        "group-rooms",
        "load-queue",
        "mail-butler",
        "peer-dispatch",
        "personal-sync",
        "system-metrics",
      ]);
      for (const listener of app.listeners) listener({ reason: "upload", version: 3 });
      expect(await read()).toMatchObject({
        topic: "file-transfer",
        kind: "update",
        payload: { version: 3 },
      });
      // Stale or duplicate load-queue version <= snapshot.version (1) is filtered out; version 2 is broadcast.
      for (const listener of app.loadQueueListeners) {
        listener({
          version: 1,
          enabled: true,
          maxConcurrent: 3,
          active: [],
          queued: [],
          updatedAt: "2026-12-07T00:00:00.000Z",
        });
        listener({
          version: 2,
          enabled: true,
          maxConcurrent: 4,
          active: [],
          queued: [],
          updatedAt: "2026-12-07T00:00:05.000Z",
        });
      }
      expect(await read()).toMatchObject({
        topic: "load-queue",
        kind: "update",
        payload: { version: 2, maxConcurrent: 4 },
      });
      MailButler.publishMailButlerChange({
        operation: "sync",
        accountId: "acc-1",
        updatedAt: 1_760_000_000_000,
      });
      expect(await read()).toMatchObject({
        topic: "mail-butler",
        kind: "update",
        payload: { operation: "sync", accountId: "acc-1" },
      });
      for (const listener of app.personalSyncListeners) {
        listener({ version: 3, updatedAt: "2026-12-07T00:00:00.000Z" });
        listener({ version: 4, updatedAt: "2026-12-07T00:01:00.000Z" });
      }
      expect(await read()).toMatchObject({
        topic: "personal-sync",
        kind: "update",
        payload: { version: 4, updatedAt: "2026-12-07T00:01:00.000Z" },
      });
    } finally {
      await reader.cancel();
    }
    await app.closed;
    expect(app.listeners.size).toBe(0);
    expect(app.loadQueueListeners.size).toBe(0);
    expect(app.personalSyncListeners.size).toBe(0);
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
