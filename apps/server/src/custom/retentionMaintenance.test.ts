import * as NodeServices from "@effect/platform-node/NodeServices";
import { OrchestrationV2TurnItemJson } from "@t3tools/contracts";
import { assert, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import { vi } from "vite-plus/test";

import * as Sqlite from "../persistence/Sqlite.ts";
import { cleanAntigravityCache } from "./antigravityCacheRetention.ts";
import { trimArchivedToolOutput } from "./archivedToolOutput.ts";
import { runArchivedToolOutputRetention } from "./retentionMaintenance.ts";

const now = Date.parse("2026-12-01T00:00:00Z");
const daysAgo = (days: number) => DateTime.toDateUtc(DateTime.makeUnsafe(now - days * 86_400_000));
const testLayer = Layer.merge(Sqlite.layerMemory, NodeServices.layer);
const decodeItem = Schema.decodeUnknownSync(Schema.fromJsonString(OrchestrationV2TurnItemJson));

const createThread = Effect.fnUntraced(function* (
  id: string,
  archiveDays: number | null,
  deleted = false,
) {
  const sql = yield* SqlClient.SqlClient;
  const updated = daysAgo(40).toISOString();
  yield* sql`INSERT INTO orchestration_v2_projection_threads (
    thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
    created_at, updated_at, archived_at, deleted_at, payload_json
  ) VALUES (${id}, 'project', ${id}, 'antigravity', 'full-access', 'default',
    ${updated}, ${updated}, ${archiveDays === null ? null : daysAgo(archiveDays).toISOString()},
    ${deleted ? updated : null}, '{}')`;
});

it.effect(
  "cleans old Gemini cache groups and protects active, shared and recently touched data",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const sql = yield* SqlClient.SqlClient;
      const stateDir = yield* fs.makeTempDirectoryScoped();
      const acp = path.join(
        stateDir,
        "providers",
        "antigravity",
        "a".repeat(64),
        "antigravity-acp",
      );
      const names = ["archive", "recent", "unarchived", "running", "orphan", "child", "deleted"];
      const ids = names.map((_, index) => `00000000-0000-4000-8000-00000000000${index}`);
      const makeFile = Effect.fnUntraced(function* (relative: string, days: number) {
        const target = path.join(acp, relative);
        yield* fs.makeDirectory(path.dirname(target), { recursive: true });
        yield* fs.writeFileString(target, "cache");
        yield* fs.utimes(target, daysAgo(days), daysAgo(days));
        return target;
      });
      for (const [index, id] of ids.entries()) {
        const name = names[index]!;
        if (index < 4 || name === "deleted") {
          yield* createThread(
            name,
            name === "unarchived" || name === "deleted" ? null : 10,
            name === "deleted",
          );
          yield* sql`INSERT INTO orchestration_v2_projection_provider_threads (
          provider_thread_id, thread_id, provider, driver, provider_instance_id,
          provider_session_id, status, updated_at, payload_json
        ) VALUES (${"internal-" + name}, ${name}, 'custom-gemini', 'antigravity', 'custom-gemini',
          ${name === "running" ? "session-running" : null}, 'idle', ${daysAgo(name === "deleted" ? 2 : 8).toISOString()},
          ${JSON.stringify({ nativeThreadRef: { nativeId: id } })})`;
        }
        const ageDays = name === "deleted" ? 2 : 8;
        yield* makeFile(`conversations/${id}.db`, ageDays);
        yield* makeFile(`conversations/${id}.db-wal`, ageDays);
        yield* makeFile(`brain/${id}/nested/result.txt`, name === "recent" ? 6 : ageDays);
        yield* makeFile(`worktrees/${id}/test/file`, 8);
        for (const dir of [`worktrees/${id}/test`, `worktrees/${id}`]) {
          yield* fs.utimes(path.join(acp, dir), daysAgo(8), daysAgo(8));
        }
      }
      yield* makeFile(`brain/${ids[2]}/.system_generated/subagents/${ids[5]}.json`, 8);
      const oldLog = yield* makeFile("log/archived.log", 8);
      const newLog = yield* makeFile("log/current.log", 6);
      const shared = yield* makeFile("conversation_summaries.db", 20);
      const settings = yield* makeFile("settings.json", 20);
      const builtin = yield* makeFile("builtin/config.json", 20);

      const summary = yield* cleanAntigravityCache(stateDir, now, (id) =>
        Effect.succeed(id === "session-running"),
      );
      for (const [index, id] of ids.entries()) {
        const retained = ![0, 4, 6].includes(index);
        for (const relative of [
          `conversations/${id}.db`,
          `conversations/${id}.db-wal`,
          `brain/${id}`,
        ]) {
          assert.equal(yield* fs.exists(path.join(acp, relative)), retained, relative);
        }
        assert.equal(
          yield* fs.exists(path.join(acp, "worktrees", id)),
          ![0, 1, 4, 6].includes(index),
        );
      }
      assert.isFalse(yield* fs.exists(oldLog));
      assert.isTrue(yield* fs.exists(newLog));
      assert.isTrue(yield* fs.exists(shared));
      assert.isTrue(yield* fs.exists(settings));
      assert.isTrue(yield* fs.exists(builtin));
      assert.deepInclude(summary, {
        conversations: 3,
        worktrees: 4,
        logs: 1,
        bytes: 70,
        failures: 0,
      });
    }).pipe(Effect.provide(testLayer)),
);

it.effect(
  "shortens only eligible archived tool output and keeps the saved item decodable and stable",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* createThread("old", 8);
      yield* createThread("recent", 6);
      yield* createThread("recent-deleted", 6, true);
      yield* createThread("current", null);
      yield* createThread("deleted", null, true);
      const big = "begin" + "汉😀".repeat(7000) + "end";
      const extraIds = ["extra-1", "extra-2", "extra-3"];
      const items = [
        ...extraIds.map((id) => ({ id, thread: "old", type: "command_execution", output: big })),
        { id: "command", thread: "old", type: "command_execution", output: big },
        {
          id: "tool",
          thread: "old",
          type: "dynamic_tool",
          output: { content: [{ type: "text", text: big }], isError: true },
        },
        { id: "deleted", thread: "deleted", type: "command_execution", output: big },
        { id: "recent", thread: "recent", type: "command_execution", output: big },
        { id: "recent-deleted", thread: "recent-deleted", type: "command_execution", output: big },
        {
          id: "protected",
          thread: "old",
          type: "dynamic_tool",
          output: { htmlRender: big },
        },
        { id: "current", thread: "current", type: "command_execution", output: big },
        { id: "small", thread: "old", type: "command_execution", output: "short" },
        { id: "chat", thread: "old", type: "assistant_message", output: big },
      ];
      const originals = new Map<string, string>();
      for (const { id, thread, type, output } of items) {
        const updated = daysAgo(40).toISOString();
        const payload = JSON.stringify({
          id,
          threadId: thread,
          runId: null,
          nodeId: null,
          providerThreadId: null,
          providerTurnId: null,
          nativeItemRef: null,
          parentItemId: null,
          ordinal: 0,
          status: "completed",
          title: null,
          startedAt: null,
          completedAt: null,
          updatedAt: updated,
          type,
          input: id === "deleted" ? big : "echo",
          toolName: "test",
          ...(type === "assistant_message"
            ? { text: output, streaming: false, messageId: "assistant-message" }
            : { output }),
        });
        originals.set(id, payload);
        yield* sql`INSERT INTO orchestration_v2_projection_turn_items
        (turn_item_id, thread_id, ordinal, type, status, updated_at, payload_json)
        VALUES (${id}, ${thread}, 0, ${type}, 'completed', ${updated}, ${payload})`;
      }

      let reclaims = 0;
      const reclaim = Effect.sync(() => {
        reclaims++;
      });
      assert.equal(yield* trimArchivedToolOutput(now, reclaim), 6);
      assert.equal(reclaims, 1);
      const rows = sql<{
        turn_item_id: string;
        payload_json: string;
      }>`SELECT turn_item_id, payload_json
      FROM orchestration_v2_projection_turn_items ORDER BY turn_item_id`;
      const after = yield* rows;
      for (const row of after) {
        if (["command", "tool", "deleted", ...extraIds].includes(row.turn_item_id)) {
          const item = decodeItem(row.payload_json);
          const output =
            item.type === "dynamic_tool"
              ? JSON.stringify(item.output)
              : item.type === "command_execution"
                ? item.output
                : undefined;
          assert.include(output, "begin");
          assert.include(output, "end");
          assert.include(output, "会话归档后自动精简");
          assert.notInclude(output, "�");
          if (row.turn_item_id === "deleted" && item.type === "command_execution") {
            assert.equal(item.input, big);
            assert.isAbove(Buffer.byteLength(row.payload_json), 32 * 1024);
          } else {
            assert.isBelow(Buffer.byteLength(row.payload_json), 32 * 1024);
          }
          if (item.type === "dynamic_tool") assert.deepInclude(item.output, { isError: true });
        } else {
          assert.equal(row.payload_json, originals.get(row.turn_item_id));
          decodeItem(row.payload_json);
        }
      }
      const protectedPayload = originals.get("protected")!;
      {
        using parse = vi.spyOn(JSON, "parse");
        assert.equal(yield* trimArchivedToolOutput(now, reclaim), 0);
        assert.isFalse(parse.mock.calls.some(([payload]) => payload === protectedPayload));
      }
      assert.deepEqual(yield* rows, after);

      const updatedPayload = protectedPayload.replace('"htmlRender":', '"toolResult":');
      assert.equal(Buffer.byteLength(updatedPayload), Buffer.byteLength(protectedPayload));
      yield* sql`UPDATE orchestration_v2_projection_turn_items
        SET payload_json = ${updatedPayload}, updated_at = ${daysAgo(39).toISOString()}
        WHERE turn_item_id = 'protected'`;
      assert.equal(yield* trimArchivedToolOutput(now, reclaim, 0), 3);
      const updated = (yield* rows).find((row) => row.turn_item_id === "protected")!;
      assert.include(updated.payload_json, "会话归档后自动精简");
    }).pipe(Effect.provide(testLayer)),
);

it.effect("keeps the daily archive maintenance cadence across runs", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const stateDir = yield* fs.makeTempDirectoryScoped();
    yield* TestClock.setTime(now);
    assert.equal(yield* runArchivedToolOutputRetention(stateDir, now, Effect.void), 0);
    yield* TestClock.adjust("3 minutes");
    assert.isNull(yield* runArchivedToolOutputRetention(stateDir, now + 180_000, Effect.void));
    yield* TestClock.adjust("24 hours");
    assert.equal(yield* runArchivedToolOutputRetention(stateDir, now + 86_580_000, Effect.void), 0);
  }).pipe(Effect.provide(testLayer)),
);
