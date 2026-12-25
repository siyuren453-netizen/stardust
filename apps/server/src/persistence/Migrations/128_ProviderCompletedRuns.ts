import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE INDEX idx_projection_runs_provider_completed_ordinal
    ON orchestration_v2_projection_runs(provider_instance_id, completed_at DESC, ordinal DESC)`;
});
