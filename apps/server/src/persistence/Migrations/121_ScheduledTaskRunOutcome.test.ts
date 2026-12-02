import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { runMigrations } from "../Migrations.ts";

it.effect("recovers only legacy scheduled runs with an exact, unique triggering message", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* runMigrations({ toMigrationInclusive: 120 });
    const now = "2026-10-01T00:00:00.123Z";
    for (const [id, status, deliveryId, matches] of [
      ["manual", "succeeded", null, ["manual"]],
      ["webhook", "running", "delivery:1", ["webhook:delivery:1"]],
      ["ambiguous", "succeeded", null, ["scheduled", "manual"]],
      ["unrelated", "succeeded", null, ["manual"]],
    ] as const) {
      yield* sql`INSERT INTO scheduled_tasks ${sql.insert({
        task_id: id,
        title: "task",
        prompt: "Run",
        enabled: 1,
        schedule_json: '{"type":"interval","everyMs":60000}',
        project_id: "project",
        thread_id: "replacement-thread",
        workspace_strategy_json: '{"type":"root"}',
        model_selection_json: '{"instanceId":"codex","model":"gpt-5"}',
        runtime_mode: "full-access",
        interaction_mode: "default",
        created_by: "user",
        creation_source: "web",
        created_at: now,
        updated_at: now,
        next_run_at: null,
        last_run_at: now,
        last_run_status: status,
        last_run_error: null,
        last_run_webhook_delivery_id: deliveryId,
        run_count: status === "succeeded" ? 1 : 0,
      })}`;
      for (const trigger of matches) {
        const key = deliveryId === null ? `${Date.parse(now)}:${trigger}` : trigger;
        const messageId = `scheduled-task-message:${id}:${key}`;
        const payload = JSON.stringify({ scheduledTaskId: id === "unrelated" ? "other" : id });
        yield* sql`INSERT INTO orchestration_v2_projection_messages
          (message_id, thread_id, role, streaming, created_at, updated_at, payload_json)
          VALUES (${messageId}, 'original-thread', 'user', 0, ${now}, ${now}, ${payload})`;
      }
    }
    yield* runMigrations();
    const rows = yield* sql`
      SELECT task_id, last_run_status, last_run_message_id, last_run_thread_id, run_count
      FROM scheduled_tasks ORDER BY task_id
    `;
    assert.deepEqual(rows, [
      {
        task_id: "ambiguous",
        last_run_status: "succeeded",
        last_run_message_id: null,
        last_run_thread_id: null,
        run_count: 1,
      },
      {
        task_id: "manual",
        last_run_status: "running",
        last_run_message_id: `scheduled-task-message:manual:${Date.parse(now)}:manual`,
        last_run_thread_id: "original-thread",
        run_count: 1,
      },
      {
        task_id: "unrelated",
        last_run_status: "succeeded",
        last_run_message_id: null,
        last_run_thread_id: null,
        run_count: 1,
      },
      {
        task_id: "webhook",
        last_run_status: "running",
        last_run_message_id: "scheduled-task-message:webhook:webhook:delivery:1",
        last_run_thread_id: null,
        run_count: 0,
      },
    ]);
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);
