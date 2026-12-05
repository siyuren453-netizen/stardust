import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

const Room = Schema.StructWithRest(
  Schema.Struct({
    id: Schema.String.check(Schema.isPattern(/\S/u), Schema.isMaxLength(128)),
    title: Schema.String.check(Schema.isMaxLength(200)),
  }),
  [Schema.Record(Schema.String, Schema.Unknown)],
);
const Rooms = Schema.Array(Room).check(Schema.isMaxLength(100));
const RoomsJson = Schema.fromJsonString(Rooms);
const encodeRooms = Schema.encodeEffect(RoomsJson);
const Version = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
export const Update = Schema.Struct({ expectedVersion: Schema.optionalKey(Version), rooms: Rooms });
const Snapshot = Schema.Struct({ version: Version, updatedAt: Schema.String, rooms: Rooms });
type Snapshot = typeof Snapshot.Type;

class GroupRoomsStorageError extends Schema.TaggedError<GroupRoomsStorageError>()(
  "GroupRoomsStorageError",
  { cause: Schema.Defect() },
) {}
class GroupRoomsConflict extends Schema.TaggedError<GroupRoomsConflict>()("GroupRoomsConflict", {
  snapshot: Snapshot,
}) {}

export class GroupRoomsService extends Context.Service<
  GroupRoomsService,
  {
    readonly read: Effect.Effect<Snapshot, GroupRoomsStorageError>;
    readonly update: (
      input: typeof Update.Type,
    ) => Effect.Effect<Snapshot, GroupRoomsConflict | GroupRoomsStorageError>;
    readonly subscribe: Effect.Effect<Stream.Stream<Snapshot>, GroupRoomsStorageError, Scope.Scope>;
  }
>()("t3/custom/groupRoomsService") {}

export const layer = Layer.effect(
  GroupRoomsService,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const lock = yield* Semaphore.make(1);
    const changes = yield* PubSub.bounded<Snapshot>(16);
    const decodeRow = Schema.decodeUnknownEffect(
      Schema.Struct({
        version: Version,
        updatedAt: Schema.String,
        rooms: RoomsJson,
      }),
    );
    const read = Effect.fn("GroupRoomsService.read")(
      function* () {
        const rows =
          yield* sql`SELECT version, updated_at AS updatedAt, rooms FROM group_rooms WHERE id = 1`;
        return yield* decodeRow(rows[0]);
      },
      Effect.mapError((cause) => new GroupRoomsStorageError({ cause })),
    );
    const update = Effect.fn("GroupRoomsService.update")(
      function* (input: typeof Update.Type) {
        const snapshot = { rooms: input.rooms, updatedAt: DateTime.formatIso(yield* DateTime.now) };
        const serialized = yield* encodeRooms(input.rooms).pipe(
          Effect.mapError((cause) => new GroupRoomsStorageError({ cause })),
        );
        const rows = yield* sql<{ version: number }>`
          UPDATE group_rooms SET version = version + 1, rooms = ${serialized}, updated_at = ${snapshot.updatedAt}
          WHERE id = 1 AND (${input.expectedVersion ?? null} IS NULL OR version = ${input.expectedVersion ?? null})
          RETURNING version
        `.pipe(Effect.mapError((cause) => new GroupRoomsStorageError({ cause })));
        if (!rows[0]) return yield* new GroupRoomsConflict({ snapshot: yield* read() });
        const next = { ...snapshot, version: rows[0].version };
        yield* PubSub.publish(changes, next);
        return next;
      },
      Effect.uninterruptible,
      lock.withPermit,
    );
    const subscribe = Effect.fn("GroupRoomsService.subscribe")(function* () {
      const initial = yield* read();
      const subscription = yield* PubSub.subscribe(changes);
      return Stream.concat(Stream.make(initial), Stream.fromSubscription(subscription));
    }, lock.withPermit);
    return GroupRoomsService.of({ read: read(), update, subscribe: subscribe() });
  }),
);
