import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  AuthOrchestrationReadScope,
  AuthOrchestrationOperateScope,
  AuthSessionId,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as Path from "effect/Path";
import { HttpRouter } from "effect/http";
import * as SqlClient from "effect/sql/SqlClient";
import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import legacyMigration from "../persistence/Migrations/123_GroupRooms.ts";
import recordMigration from "../persistence/Migrations/125_GroupRoomRecords.ts";
import * as BodyLimit from "./customJsonBodyLimit.ts";
import * as GroupRoomsRoute from "./groupRoomsRoute.ts";
import * as GroupRooms from "./groupRoomsService.ts";

const migration = legacyMigration.pipe(Effect.andThen(recordMigration));

const url = "http://localhost/api/custom/group-rooms";
async function readSaved(response: Response) {
  expect(response.status).toBe(200);
  return (await response.json()) as {
    ok: boolean;
    version: number;
    updatedAt: string;
    rooms: unknown[];
  };
}
const rooms = [
  {
    id: "r1",
    title: "讨论",
    participants: [{ name: "甲" }],
    messages: [{ text: "消息" }],
    extra: { mode: "any" },
  },
];
const auth = Layer.mock(EnvironmentAuth.EnvironmentAuth)({
  authenticateHttpRequest: (request) => {
    const role = request.headers["x-test-role"];
    if (!role) return Effect.fail(new EnvironmentAuth.ServerAuthMissingCredentialError());
    if (role === "proof")
      return Effect.fail(
        new EnvironmentAuth.ServerAuthInvalidCredentialError({
          dpopFailureReason: "replay",
          diagnostic: "private-test-diagnostic",
        }),
      );
    return Effect.succeed({
      sessionId: AuthSessionId.make("group-rooms-test"),
      subject: "test",
      method: "bearer-access-token",
      scopes:
        role === "write"
          ? [AuthOrchestrationOperateScope]
          : role === "read"
            ? [AuthOrchestrationReadScope]
            : [],
    });
  },
});

const open = Effect.fn("GroupRoomsTest.open")(function* (filename = ":memory:", initialize = true) {
  const db = NodeSqliteClient.layer({ filename, readerWorker: true });
  const initializeStorage = Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`PRAGMA journal_mode = WAL`;
    yield* migration;
  });
  const storage = initialize
    ? Layer.effectDiscard(initializeStorage).pipe(Layer.provideMerge(db))
    : db;
  const services = Layer.merge(auth, GroupRooms.layer.pipe(Layer.provide(storage)));
  const app = HttpRouter.toWebHandler(
    GroupRoomsRoute.layer.pipe(Layer.provide(BodyLimit.layer), HttpRouter.provideRequest(services)),
    { disableLogger: true },
  );
  yield* Effect.addFinalizer(() => Effect.promise(app.dispose));
  return (method: "GET" | "PUT", role = "", body?: unknown, path = "") =>
    Effect.promise(() =>
      app.handler(
        new Request(url + path, {
          method,
          headers: { "x-test-role": role, "content-type": "application/json" },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        }),
      ),
    );
});

it.effect("keeps route-specific auth responses and returns only public diagnostics", () =>
  Effect.gen(function* () {
    const send = yield* open();
    for (const route of ["", "/events"]) {
      expect((yield* send("GET", "", undefined, route)).status).toBe(401);
      expect((yield* send("GET", "write", undefined, route)).status).toBe(403);
    }
    const invalid = yield* send("PUT", "proof", { rooms });
    expect(invalid.status).toBe(401);
    expect(invalid.headers.get("x-dpop-failure-reason")).toBe("replay");
    expect(invalid.headers.get("x-trace-id")).toBeTruthy();
    expect(yield* Effect.promise(() => invalid.clone().json())).toMatchObject({
      traceId: invalid.headers.get("x-trace-id"),
      dpopFailureReason: "replay",
    });
    expect(
      JSON.stringify([...invalid.headers]) + (yield* Effect.promise(() => invalid.text())),
    ).not.toContain("private-test-diagnostic");
    const forbidden = yield* send("PUT", "read", { rooms });
    expect(forbidden.status).toBe(403);
    expect(forbidden.headers.get("x-trace-id")).toBeTruthy();
    expect(forbidden.headers.has("x-dpop-failure-reason")).toBe(false);
  }),
);

it.effect("validates room shape, count, version and the 1 MiB JSON limit before saving", () =>
  Effect.gen(function* () {
    const send = yield* open();
    for (const invalid of [
      null,
      {},
      { rooms: {} },
      { rooms: Array(101).fill(rooms[0]) },
      ...[
        [],
        null,
        {},
        { id: " ", title: "ok" },
        { id: "a".repeat(129), title: "" },
        { id: "r", title: 2 },
        { id: "r", title: "a".repeat(201) },
      ].map((room) => ({ rooms: [room] })),
      ...[-1, 1.5, null, "1"].map((expectedVersion) => ({ expectedVersion, rooms })),
    ]) {
      const response = yield* send("PUT", "write", invalid);
      expect(response.status).toBe(400);
      expect(yield* Effect.promise(() => response.json())).toMatchObject({
        error: expect.any(String),
        traceId: expect.any(String),
      });
    }
    expect(
      (yield* send("PUT", "write", { rooms: [{ ...rooms[0], text: "x".repeat(1024 * 1024) }] }))
        .status,
    ).toBe(413);
    const initial = yield* send("GET", "read");
    expect(initial.headers.get("cache-control")).toBe("no-store");
    expect(yield* Effect.promise(() => initial.json())).toMatchObject({
      ok: true,
      version: 0,
      rooms: [],
    });
  }),
);

it.effect(
  "serializes concurrent edits and returns the winner's complete snapshot after restart",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const file = path.join(yield* fs.makeTempDirectoryScoped(), "rooms.sqlite");
      const winner = yield* Effect.scoped(
        Effect.gen(function* () {
          const send = yield* open(file);
          const responses = yield* Effect.forEach(
            [rooms, [{ ...rooms[0], title: "另一台设备" }]],
            (value) => send("PUT", "write", { expectedVersion: 0, rooms: value }),
            { concurrency: "unbounded" },
          );
          expect(responses.map((r) => r.status).toSorted()).toEqual([200, 409]);
          const success = yield* Effect.promise(() =>
            readSaved(responses.find((r) => r.status === 200)!),
          );
          const conflict = yield* Effect.promise(() =>
            responses.find((r) => r.status === 409)!.json(),
          );
          const { ok, ...snapshot } = success;
          expect(ok).toBe(true);
          expect(snapshot).toMatchObject({
            version: 1,
            updatedAt: expect.any(String),
            rooms: [
              {
                id: "r1",
                extra: { mode: "any" },
                participants: rooms[0]!.participants,
                messages: rooms[0]!.messages,
              },
            ],
          });
          expect(conflict).toEqual({
            ok: false,
            errorCode: "version_conflict",
            error: "群聊数据已在其他设备更新，请刷新后重试。",
            snapshot,
          });
          return success;
        }),
      );
      const send = yield* open(file, false);
      const recovered = yield* send("GET", "read");
      expect(yield* Effect.promise(() => recovered.json())).toEqual(winner);
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("migrates an existing snapshot with its version, room order and repeated IDs", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const file = path.join(yield* fs.makeTempDirectoryScoped(), "rooms.sqlite");
    const legacy = {
      version: 7,
      updatedAt: "2026-01-01T00:00:00.000Z",
      rooms: [rooms[0]!, { id: "r2", title: "第二间" }, { ...rooms[0]!, title: "另一份记录" }],
    };
    const db = NodeSqliteClient.layer({ filename: file });
    yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`PRAGMA journal_mode = WAL`;
      yield* legacyMigration;
      yield* sql`
        UPDATE group_rooms SET version = ${legacy.version}, updated_at = ${legacy.updatedAt},
          rooms = ${JSON.stringify(legacy.rooms)} WHERE id = 1
      `;
      yield* sql.withTransaction(recordMigration);
    }).pipe(Effect.provide(db));

    const send = yield* open(file, false);
    const response = yield* send("GET", "read");
    expect(yield* Effect.promise(() => readSaved(response))).toEqual({ ok: true, ...legacy });
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("writes only changed rooms and rolls back rejected writes", () => {
  const db = NodeSqliteClient.layer({ filename: ":memory:" });
  const storage = Layer.effectDiscard(migration).pipe(Layer.provideMerge(db));
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const service = yield* GroupRooms.GroupRoomsService;
    const second = { id: "r2", title: "无需修改", messages: [{ text: "保留" }] };
    yield* service.update({ rooms: [rooms[0]!, second] });
    yield* sql`
      CREATE TRIGGER protect_room_payload BEFORE UPDATE ON group_room_records
      WHEN OLD.room_id = 'r2'
      BEGIN SELECT RAISE(ABORT, 'untouched room was rewritten'); END
    `;

    const edited = { ...rooms[0]!, title: "新标题" };
    const saved = yield* service.update({ expectedVersion: 1, rooms: [edited, second] });
    expect(saved).toMatchObject({ version: 2, rooms: [edited, second] });
    yield* Effect.flip(
      service.update({ expectedVersion: 2, rooms: [edited, { ...second, title: "拒绝修改" }] }),
    );
    expect(yield* service.read).toEqual(saved);

    const reordered = yield* service.update({ expectedVersion: 2, rooms: [second, edited] });
    expect(reordered).toMatchObject({ version: 3, rooms: [second, edited] });
    const removed = yield* service.update({ expectedVersion: 3, rooms: [second] });
    expect(removed).toMatchObject({ version: 4, rooms: [second] });
    expect(yield* sql`SELECT room_id FROM group_room_records`).toEqual([{ room_id: "r2" }]);
  }).pipe(Effect.provide(GroupRooms.layer.pipe(Layer.provideMerge(storage))));
});

it.effect("refreshes a cached snapshot after another service instance writes", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const file = path.join(yield* fs.makeTempDirectoryScoped(), "rooms.sqlite");
    const first = yield* open(file);
    const initial = yield* first("GET", "read");
    expect(yield* Effect.promise(() => readSaved(initial))).toMatchObject({ version: 0 });
    const second = yield* open(file, false);
    const saved = yield* second("PUT", "write", { expectedVersion: 0, rooms });
    const snapshot = yield* Effect.promise(() => readSaved(saved));
    const firstRead = yield* first("GET", "read");
    expect(yield* Effect.promise(() => readSaved(firstRead))).toEqual(snapshot);

    const newerRooms = [{ ...rooms[0]!, title: "另一台设备" }];
    const newer = yield* second("PUT", "write", { expectedVersion: 1, rooms: newerRooms });
    const { ok, ...newerSnapshot } = yield* Effect.promise(() => readSaved(newer));
    const conflict = yield* first("PUT", "write", { expectedVersion: 1, rooms });
    expect(conflict.status).toBe(409);
    expect(yield* Effect.promise(() => conflict.json())).toMatchObject({ snapshot: newerSnapshot });
    const refreshed = yield* first("GET", "read");
    expect(yield* Effect.promise(() => readSaved(refreshed))).toEqual({ ok, ...newerSnapshot });
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "starts every SSE connection with the current snapshot and broadcasts committed updates",
  () =>
    Effect.gen(function* () {
      const send = yield* open();
      const connect = Effect.gen(function* () {
        const response = yield* send("GET", "read", undefined, "/events");
        expect(response.headers.get("content-type")).toContain("text/event-stream");
        expect(response.headers.get("cache-control")).toBe("no-cache, no-transform");
        expect(response.headers.get("x-accel-buffering")).toBe("no");
        const reader = response.body!.getReader();
        yield* Effect.addFinalizer(() => Effect.promise(() => reader.cancel()));
        return Effect.promise(async () => {
          const frame = new TextDecoder().decode((await reader.read()).value);
          expect(frame).toMatch(/^event: snapshot\ndata: .+\n\n$/u);
          return JSON.parse(frame.slice("event: snapshot\ndata: ".length));
        });
      });
      const desktop = yield* connect;
      const phone = yield* connect;
      expect(yield* desktop).toMatchObject({ version: 0, rooms: [] });
      expect(yield* phone).toMatchObject({ version: 0, rooms: [] });
      const saved = yield* send("PUT", "write", { rooms });
      const { ok, ...snapshot } = yield* Effect.promise(() => readSaved(saved));
      expect(ok).toBe(true);
      expect(yield* desktop).toEqual(snapshot);
      expect(yield* phone).toEqual(snapshot);
      expect(yield* yield* connect).toEqual(snapshot);
    }),
);

it.effect("keeps accepting updates when a subscriber stops reading", () =>
  Effect.gen(function* () {
    const service = yield* GroupRooms.GroupRoomsService;
    const snapshots = yield* service.subscribe;
    for (let index = 0; index < 20; index++) {
      yield* service.update({ rooms, expectedVersion: index });
    }
    const received = yield* Stream.runCollect(Stream.take(snapshots, 17));
    expect(received.map(({ version }) => version)).toEqual([
      0,
      ...Array.from({ length: 16 }, (_, index) => index + 5),
    ]);
  }).pipe(
    Effect.provide(
      GroupRooms.layer.pipe(
        Layer.provide(
          Layer.effectDiscard(migration).pipe(
            Layer.provideMerge(NodeSqliteClient.layer({ filename: ":memory:" })),
          ),
        ),
      ),
    ),
  ),
);
