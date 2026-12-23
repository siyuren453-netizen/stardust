import { assert, it } from "@effect/vitest";
import { OrchestrationV2AppThreadJson } from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { runMigrations } from "../Migrations.ts";

const layer = it.layer(NodeSqliteClient.layer({ filename: ":memory:" }));
const createdAt = "2026-12-23T03:00:00.000Z";
const decodeThreadPayload = Schema.decodeUnknownEffect(
  Schema.fromJsonString(OrchestrationV2AppThreadJson),
);

function makeThreadPayload(id: string, extra: Record<string, unknown>) {
  return {
    id,
    projectId: "project-1",
    title: id,
    providerInstanceId: "codex",
    modelSelection: { instanceId: "codex", model: "gpt-5.4" },
    runtimeMode: "full-access",
    interactionMode: "default",
    createdBy: "user",
    creationSource: "web",
    branch: null,
    worktreePath: null,
    activeProviderThreadId: null,
    lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: id },
    forkedFrom: null,
    createdAt,
    updatedAt: createdAt,
    archivedAt: null,
    deletedAt: null,
    settledOverride: null,
    settledAt: null,
    ...extra,
  };
}

layer("127_StripSubagentAssistantOwnership", (it) => {
  it.effect(
    "strips inherited assistant ownership from subagents without touching assistant threads",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* runMigrations({ toMigrationInclusive: 126 });

        const butlerProfile = {
          kind: "butler",
          preset: "butler",
          role: "统筹工作",
          instructions: "先梳理目标与优先级",
        };
        const fixtures: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
          ["butler-root", { assistantProfile: butlerProfile }],
          [
            "butler-conv",
            {
              assistantConversationOf: "butler-root",
              lineage: {
                parentThreadId: null,
                relationshipToParent: null,
                rootThreadId: "butler-root",
              },
            },
          ],
          [
            "subagent-with-conv",
            {
              assistantConversationOf: "butler-root",
              lineage: {
                parentThreadId: "butler-conv",
                relationshipToParent: "subagent",
                rootThreadId: "butler-root",
              },
            },
          ],
          [
            "subagent-with-profile",
            {
              assistantProfile: butlerProfile,
              lineage: {
                parentThreadId: "butler-root",
                relationshipToParent: "subagent",
                rootThreadId: "butler-root",
              },
            },
          ],
          ["ordinary-thread", {}],
        ];

        for (const [id, extra] of fixtures) {
          const payload = makeThreadPayload(id, extra);
          yield* sql`
          INSERT INTO orchestration_v2_projection_threads (
            thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
            created_at, updated_at, payload_json
          ) VALUES (
            ${id}, 'project-1', ${id}, 'codex', 'full-access', 'default',
            ${createdAt}, ${createdAt}, ${JSON.stringify(payload)}
          )
        `;
        }

        const readRows = sql<{ readonly thread_id: string; readonly payload_json: string }>`
        SELECT thread_id, payload_json FROM orchestration_v2_projection_threads ORDER BY thread_id
      `;
        const before = new Map((yield* readRows).map((row) => [row.thread_id, row.payload_json]));

        yield* runMigrations({ toMigrationInclusive: 127 });

        const after = new Map((yield* readRows).map((row) => [row.thread_id, row.payload_json]));
        for (const untouched of ["butler-root", "butler-conv", "ordinary-thread"]) {
          assert.strictEqual(after.get(untouched), before.get(untouched));
        }

        const cleanedConvSubagent = yield* decodeThreadPayload(after.get("subagent-with-conv"));
        assert.isUndefined(cleanedConvSubagent.assistantConversationOf);
        assert.isUndefined(cleanedConvSubagent.assistantProfile);
        assert.strictEqual(cleanedConvSubagent.lineage.relationshipToParent, "subagent");

        const cleanedProfileSubagent = yield* decodeThreadPayload(
          after.get("subagent-with-profile"),
        );
        assert.isUndefined(cleanedProfileSubagent.assistantConversationOf);
        assert.isUndefined(cleanedProfileSubagent.assistantProfile);
        assert.strictEqual(cleanedProfileSubagent.lineage.relationshipToParent, "subagent");
      }),
  );
});
