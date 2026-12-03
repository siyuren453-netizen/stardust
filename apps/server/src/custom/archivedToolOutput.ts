import { OrchestrationV2TurnItemJson } from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

const DAYS = 30;
const MIN_PAYLOAD_BYTES = 32 * 1024;
const KEEP_BYTES = 8 * 1024;
const SCAN_BATCH = 256;
const WRITE_BATCH = 4;
const NOTICE = "会话归档超过 30 天后自动精简";
const noticeEnding = ` 字：${NOTICE}）…\n`;
const decodeItem = Schema.decodeUnknownOption(Schema.fromJsonString(OrchestrationV2TurnItemJson));
const protectedOutputKeys = new Set(["htmlRender", "t3McpApp", "blob"]);
const binaryContentTypes = new Set(["image", "inputImage", "audio", "resource_link"]);

function trimText(value: string): string {
  if (value.includes(noticeEnding) || Buffer.byteLength(value) <= KEEP_BYTES * 2 + 128)
    return value;
  const bytes = Buffer.from(value);
  let headEnd = KEEP_BYTES;
  let tailStart = bytes.length - KEEP_BYTES;
  while ((bytes[headEnd]! & 0xc0) === 0x80) headEnd--;
  while ((bytes[tailStart]! & 0xc0) === 0x80) tailStart++;
  const head = bytes.toString("utf8", 0, headEnd);
  const tail = bytes.toString("utf8", tailStart);
  const omitted = value.length - head.length - tail.length;
  return head + `\n…（已省略约 ${omitted}${noticeEnding}` + tail;
}

function trimOutput(value: unknown): unknown {
  if (typeof value === "string") return trimText(value);
  if (Array.isArray(value)) {
    const result = value.map(trimOutput);
    return result.some((item, index) => item !== value[index]) ? result : value;
  }
  if (typeof value !== "object" || value === null) return value;
  if ("type" in value && typeof value.type === "string" && binaryContentTypes.has(value.type)) {
    return value;
  }
  const original = Object.entries(value);
  const result = original.map(
    ([key, entry]) => [key, protectedOutputKeys.has(key) ? entry : trimOutput(entry)] as const,
  );
  return result.some(([, entry], index) => entry !== original[index]?.[1])
    ? Object.fromEntries(result)
    : value;
}

function trimmedPayload(payload: string, type: string): string | undefined {
  const decoded = decodeItem(payload);
  if (decoded._tag === "None" || decoded.value.type !== type) return;
  const item = decoded.value;
  if (item.type !== "command_execution" && item.type !== "dynamic_tool") return;
  const output = trimOutput(item.output);
  if (output === item.output) return;
  // Keep persisted fields even when this version's schema does not expose them.
  const next = JSON.stringify({ ...JSON.parse(payload), output });
  if (decodeItem(next)._tag === "Some" && Buffer.byteLength(next) < Buffer.byteLength(payload)) {
    return next;
  }
}

export const trimArchivedToolOutput = Effect.fn("RetentionMaintenance.trimArchivedToolOutput")(
  function* (now: number, reclaim: Effect.Effect<void>) {
    const sql = yield* SqlClient.SqlClient;
    const cutoff = DateTime.formatIso(DateTime.makeUnsafe(now - DAYS * 86_400_000));
    const eligible = sql`item.type IN ('command_execution', 'dynamic_tool')
      AND item.status IN ('completed', 'failed', 'cancelled', 'interrupted')
      AND EXISTS (
        SELECT 1 FROM orchestration_v2_projection_threads AS thread
        WHERE thread.thread_id = item.thread_id
          AND COALESCE(thread.archived_at, thread.deleted_at) < ${cutoff}
      )`;
    let cursor = 0;
    let changed = 0;
    while (true) {
      const rows: ReadonlyArray<{ rowid: number; candidate: number }> = yield* sql<{
        rowid: number;
        candidate: number;
      }>`
        SELECT item.rowid, CASE WHEN ${eligible}
          AND length(CAST(item.payload_json AS BLOB)) > ${MIN_PAYLOAD_BYTES} THEN 1 ELSE 0 END AS candidate
        FROM orchestration_v2_projection_turn_items AS item
        WHERE item.rowid > ${cursor}
        ORDER BY item.rowid LIMIT ${SCAN_BATCH}
      `.pipe(NodeSqliteClient.readOnly);
      if (rows.length === 0) return changed;
      cursor = rows[rows.length - 1]!.rowid;
      const candidates = rows.filter((row) => row.candidate === 1);
      for (let offset = 0; offset < candidates.length; offset += WRITE_BATCH) {
        const ids = candidates.slice(offset, offset + WRITE_BATCH).map((row) => row.rowid);
        const payloads = yield* sql<{ rowid: number; type: string; payload_json: string }>`
          SELECT rowid, type, payload_json FROM orchestration_v2_projection_turn_items
          WHERE rowid IN ${sql.in(ids)}
        `.pipe(NodeSqliteClient.readOnly);
        const patches = payloads.flatMap((row) => {
          const payload = trimmedPayload(row.payload_json, row.type);
          return payload === undefined ? [] : [{ row, payload }];
        });
        if (patches.length > 0) {
          const updates = yield* sql.withTransaction(
            Effect.forEach(
              patches,
              ({ row, payload }) => sql`
            UPDATE orchestration_v2_projection_turn_items AS item SET payload_json = ${payload}
            WHERE rowid = ${row.rowid} AND payload_json = ${row.payload_json} AND ${eligible}
            RETURNING rowid
          `,
            ),
          );
          const count = updates.reduce((total, rows) => total + rows.length, 0);
          changed += count;
          if (count > 0) yield* reclaim;
        }
        yield* Effect.yieldNow;
      }
      yield* Effect.yieldNow;
    }
  },
);
