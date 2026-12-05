import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE group_rooms (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    version INTEGER NOT NULL,
    updated_at TEXT NOT NULL,
    rooms TEXT NOT NULL
  )`;
  yield* sql`INSERT INTO group_rooms VALUES (1, 0, '1970-01-01T00:00:00.000Z', '[]')`;
});
