import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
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
const encodeRoomOrder = Schema.encodeEffect(Schema.fromJsonString(Schema.Array(Schema.String)));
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
    const changes = yield* PubSub.sliding<Snapshot>(16);
    let cachedSnapshot: Snapshot | undefined;
    const decodeRow = Schema.decodeUnknownEffect(
      Schema.Struct({
        version: Version,
        updatedAt: Schema.String,
        rooms: RoomsJson,
      }),
    );
    const read = Effect.fn("GroupRoomsService.read")(
      function* (refresh: boolean) {
        const before = cachedSnapshot;
        const cached = refresh ? undefined : before;
        // Other instances can write to the same database. Only read payloads when the revision changes.
        const [row] = yield* sql<{ version: number; updatedAt: string; rooms: string | null }>`
          SELECT version, updated_at AS updatedAt,
            CASE WHEN version = ${cached?.version ?? null} AND updated_at = ${cached?.updatedAt ?? null}
              THEN NULL ELSE (
                SELECT json_group_array(json(record.payload) ORDER BY ordered.position)
                FROM (
                  SELECT key AS position, value AS room_id,
                    row_number() OVER (PARTITION BY value ORDER BY key) AS occurrence
                  FROM json_each(group_rooms.room_order)
                ) AS ordered
                JOIN group_room_records AS record USING (room_id, occurrence)
              ) END AS rooms
          FROM group_rooms WHERE id = 1
        `.pipe(NodeSqliteClient.readOnly);
        if (row?.rooms === null && cached !== undefined) return cached;
        const current = cachedSnapshot;
        if (
          !refresh &&
          current !== undefined &&
          current.version === row?.version &&
          current.updatedAt === row.updatedAt
        )
          return current;
        const snapshot = yield* decodeRow(row);
        // A read started before a write must not replace the newly published snapshot.
        if (cachedSnapshot === before) cachedSnapshot = snapshot;
        return snapshot;
      },
      Effect.mapError((cause) => new GroupRoomsStorageError({ cause })),
    );
    const update = Effect.fn("GroupRoomsService.update")(
      function* (input: typeof Update.Type) {
        const snapshot = { rooms: input.rooms, updatedAt: DateTime.formatIso(yield* DateTime.now) };
        const serialized = yield* encodeRooms(input.rooms).pipe(
          Effect.mapError((cause) => new GroupRoomsStorageError({ cause })),
        );
        const roomOrder = yield* encodeRoomOrder(input.rooms.map(({ id }) => id)).pipe(
          Effect.mapError((cause) => new GroupRoomsStorageError({ cause })),
        );
        const version = yield* sql
          .withTransaction(
            Effect.gen(function* () {
              const [updated] = yield* sql<{ version: number }>`
                UPDATE group_rooms SET version = version + 1, updated_at = ${snapshot.updatedAt},
                  room_order = ${roomOrder}
                WHERE id = 1 AND (${input.expectedVersion ?? null} IS NULL OR version = ${input.expectedVersion ?? null})
                RETURNING version
              `;
              if (!updated) return undefined;

              // The existing API accepts repeated IDs, so track each occurrence within an ID.
              const incoming = sql`
                SELECT value ->> '$.id' AS room_id,
                  row_number() OVER (PARTITION BY value ->> '$.id' ORDER BY key) AS occurrence,
                  value AS payload
                FROM json_each(${serialized})
              `;
              yield* sql`
                DELETE FROM group_room_records
                WHERE (room_id, occurrence) NOT IN (
                  SELECT room_id, occurrence FROM (${incoming})
                )
              `;
              yield* sql`
                INSERT INTO group_room_records (room_id, occurrence, payload)
                SELECT room_id, occurrence, payload FROM (${incoming}) WHERE true
                ON CONFLICT (room_id, occurrence) DO UPDATE SET payload = excluded.payload
                WHERE group_room_records.payload <> excluded.payload
              `;
              return updated.version;
            }),
          )
          .pipe(Effect.mapError((cause) => new GroupRoomsStorageError({ cause })));
        if (version === undefined)
          return yield* new GroupRoomsConflict({ snapshot: yield* read(true) });
        const next = { ...snapshot, version };
        cachedSnapshot = next;
        yield* PubSub.publish(changes, next);
        return next;
      },
      Effect.uninterruptible,
      lock.withPermit,
    );
    const subscribe = Effect.fn("GroupRoomsService.subscribe")(function* () {
      const initial = yield* read(false);
      const subscription = yield* PubSub.subscribe(changes);
      return Stream.concat(Stream.make(initial), Stream.fromSubscription(subscription));
    }, lock.withPermit);
    return GroupRoomsService.of({ read: read(false), update, subscribe: subscribe() });
  }),
);
