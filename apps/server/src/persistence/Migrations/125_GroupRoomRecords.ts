import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE group_room_records (
    room_id TEXT NOT NULL,
    occurrence INTEGER NOT NULL,
    payload TEXT NOT NULL,
    PRIMARY KEY (room_id, occurrence)
  )`;
  yield* sql`
    INSERT INTO group_room_records (room_id, occurrence, payload)
    SELECT room.value ->> '$.id',
      row_number() OVER (PARTITION BY room.value ->> '$.id' ORDER BY room.key),
      room.value
    FROM group_rooms, json_each(group_rooms.rooms) AS room
    WHERE group_rooms.id = 1
  `;
  yield* sql`ALTER TABLE group_rooms RENAME COLUMN rooms TO room_order`;
  yield* sql`
    UPDATE group_rooms SET room_order = (
      SELECT json_group_array(value ->> '$.id' ORDER BY key)
      FROM json_each(group_rooms.room_order)
    )
  `;
});
