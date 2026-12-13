import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// No message content. Readers that fall behind the bounded log can rebuild
// from the projection. Streaming deltas need no entry until the text settles.
export const spotlightChangesSql = [
  `CREATE TABLE IF NOT EXISTS spotlight_changes (
    revision INTEGER PRIMARY KEY,
    message_rowid INTEGER NOT NULL,
    token TEXT NOT NULL DEFAULT (lower(hex(randomblob(16))))
  )`,
  `CREATE TRIGGER IF NOT EXISTS spotlight_changes_prune AFTER INSERT ON spotlight_changes
    WHEN new.revision % 1024 = 0
    BEGIN DELETE FROM spotlight_changes WHERE revision <= new.revision - 4096; END`,
  `CREATE TRIGGER IF NOT EXISTS spotlight_messages_insert AFTER INSERT ON orchestration_v2_projection_messages
    WHEN new.streaming = 0 AND new.role IN ('user','assistant')
    BEGIN INSERT INTO spotlight_changes(message_rowid) VALUES (new.rowid); END`,
  `CREATE TRIGGER IF NOT EXISTS spotlight_messages_update AFTER UPDATE ON orchestration_v2_projection_messages
    WHEN ((old.streaming = 0 AND old.role IN ('user','assistant'))
      OR (new.streaming = 0 AND new.role IN ('user','assistant')))
    AND (old.rowid IS NOT new.rowid OR old.message_id IS NOT new.message_id
      OR old.thread_id IS NOT new.thread_id OR old.role IS NOT new.role
      OR old.streaming IS NOT new.streaming OR old.created_at IS NOT new.created_at
      OR COALESCE(old.search_text, CASE WHEN json_valid(old.payload_json)
           THEN json_extract(old.payload_json, '$.text') END)
         IS NOT COALESCE(new.search_text, CASE WHEN json_valid(new.payload_json)
           THEN json_extract(new.payload_json, '$.text') END))
    BEGIN
      INSERT INTO spotlight_changes(message_rowid) VALUES (new.rowid);
      INSERT INTO spotlight_changes(message_rowid) SELECT old.rowid WHERE old.rowid <> new.rowid;
    END`,
  `CREATE TRIGGER IF NOT EXISTS spotlight_messages_delete AFTER DELETE ON orchestration_v2_projection_messages
    WHEN old.streaming = 0 AND old.role IN ('user','assistant')
    BEGIN INSERT INTO spotlight_changes(message_rowid) VALUES (old.rowid); END`,
] as const;

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  for (const statement of spotlightChangesSql) yield* sql.unsafe(statement);
});
