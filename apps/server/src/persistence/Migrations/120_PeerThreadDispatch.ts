import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    CREATE TABLE IF NOT EXISTS peer_thread_tasks (
      task_id TEXT PRIMARY KEY,
      source_thread_id TEXT NOT NULL,
      source_title TEXT NOT NULL DEFAULT '',
      target_thread_id TEXT NOT NULL,
      target_title TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL,
      active_round_id TEXT,
      round_count INTEGER NOT NULL DEFAULT 0,
      depth INTEGER NOT NULL DEFAULT 1,
      max_depth INTEGER NOT NULL DEFAULT 5,
      stop_fenced INTEGER NOT NULL DEFAULT 0,
      stop_fenced_at_ms INTEGER,
      stop_fence_reason TEXT,
      summary TEXT NOT NULL DEFAULT '',
      created_at_ms INTEGER NOT NULL,
      updated_at_ms INTEGER NOT NULL
    )
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS peer_thread_tasks_status_idx
    ON peer_thread_tasks (status, updated_at_ms)
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS peer_thread_tasks_source_idx
    ON peer_thread_tasks (source_thread_id, status)
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS peer_thread_tasks_target_idx
    ON peer_thread_tasks (target_thread_id, status)
  `;

  yield* sql`
    CREATE TABLE IF NOT EXISTS peer_thread_task_rounds (
      round_id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL REFERENCES peer_thread_tasks(task_id) ON DELETE CASCADE,
      round_index INTEGER NOT NULL,
      fingerprint TEXT,
      prompt TEXT NOT NULL,
      summary TEXT NOT NULL DEFAULT '',
      target_run_id TEXT,
      status TEXT NOT NULL,
      depth INTEGER NOT NULL DEFAULT 1,
      result_summary TEXT,
      created_at_ms INTEGER NOT NULL,
      updated_at_ms INTEGER NOT NULL,
      completed_at_ms INTEGER
    )
  `;
  yield* sql`
    CREATE UNIQUE INDEX IF NOT EXISTS peer_thread_task_rounds_task_fingerprint_idx
    ON peer_thread_task_rounds (task_id, fingerprint)
    WHERE fingerprint IS NOT NULL
  `;
  yield* sql`
    CREATE UNIQUE INDEX IF NOT EXISTS peer_thread_task_rounds_task_index_idx
    ON peer_thread_task_rounds (task_id, round_index)
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS peer_thread_task_rounds_task_status_idx
    ON peer_thread_task_rounds (task_id, status)
  `;

  yield* sql`
    CREATE TABLE IF NOT EXISTS peer_thread_task_wakes (
      wake_id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL REFERENCES peer_thread_tasks(task_id) ON DELETE CASCADE,
      round_id TEXT NOT NULL REFERENCES peer_thread_task_rounds(round_id) ON DELETE CASCADE,
      source_thread_id TEXT NOT NULL,
      target_thread_id TEXT NOT NULL,
      target_run_id TEXT,
      payload_json TEXT NOT NULL,
      status TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      created_at_ms INTEGER NOT NULL,
      updated_at_ms INTEGER NOT NULL,
      delivered_at_ms INTEGER
    )
  `;
  yield* sql`
    CREATE UNIQUE INDEX IF NOT EXISTS peer_thread_task_wakes_round_idx
    ON peer_thread_task_wakes (round_id)
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS peer_thread_task_wakes_status_idx
    ON peer_thread_task_wakes (status, created_at_ms)
  `;

  yield* sql`
    CREATE TABLE IF NOT EXISTS peer_thread_causal_edges (
      edge_id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL REFERENCES peer_thread_tasks(task_id) ON DELETE CASCADE,
      round_id TEXT NOT NULL REFERENCES peer_thread_task_rounds(round_id) ON DELETE CASCADE,
      source_thread_id TEXT NOT NULL,
      target_thread_id TEXT NOT NULL,
      depth INTEGER NOT NULL DEFAULT 1,
      active INTEGER NOT NULL DEFAULT 1,
      created_at_ms INTEGER NOT NULL,
      closed_at_ms INTEGER
    )
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS peer_thread_causal_edges_active_idx
    ON peer_thread_causal_edges (active, source_thread_id, target_thread_id)
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS peer_thread_causal_edges_task_idx
    ON peer_thread_causal_edges (task_id, active)
  `;
});
