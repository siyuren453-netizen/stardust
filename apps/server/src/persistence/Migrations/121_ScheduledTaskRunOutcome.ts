import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE scheduled_tasks ADD COLUMN last_run_message_id TEXT`;
  yield* sql`ALTER TABLE scheduled_tasks ADD COLUMN last_run_thread_id TEXT`;
  // Older builds derived message ids from the start time or webhook delivery id.
  // Only a unique match to that id and the original task marker can reopen a result.
  yield* sql`
    WITH legacy AS (
      SELECT task_id, last_run_at, last_run_status,
        'scheduled-task-message:' || task_id || ':' || CASE
          WHEN last_run_webhook_delivery_id IS NOT NULL THEN 'webhook:' || last_run_webhook_delivery_id
          ELSE CAST(ROUND(unixepoch(last_run_at, 'subsec') * 1000) AS INTEGER)
        END AS message_key,
        last_run_webhook_delivery_id IS NOT NULL AS is_webhook
      FROM scheduled_tasks
      WHERE last_run_at IS NOT NULL AND last_run_status IN ('running', 'succeeded')
    ), matches AS (
      SELECT legacy.task_id, message.message_id, message.thread_id
      FROM legacy JOIN orchestration_v2_projection_messages AS message ON message.message_id IN (
        CASE WHEN legacy.is_webhook THEN legacy.message_key ELSE legacy.message_key || ':scheduled' END,
        CASE WHEN NOT legacy.is_webhook THEN legacy.message_key || ':manual' END
      )
      WHERE message.role = 'user' AND message.created_at >= legacy.last_run_at
        AND CASE WHEN json_valid(message.payload_json)
          THEN json_extract(message.payload_json, '$.scheduledTaskId') = legacy.task_id END
      GROUP BY legacy.task_id
      HAVING COUNT(*) = 1
    )
    UPDATE scheduled_tasks
    SET last_run_message_id = matches.message_id,
        last_run_thread_id = CASE WHEN last_run_status = 'succeeded' THEN matches.thread_id END,
        last_run_status = 'running'
    FROM matches WHERE scheduled_tasks.task_id = matches.task_id
  `;
  yield* sql`
    CREATE INDEX scheduled_tasks_unsettled_run_idx ON scheduled_tasks (task_id)
    WHERE last_run_message_id IS NOT NULL
  `;
});
