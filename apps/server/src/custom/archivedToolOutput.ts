import { OrchestrationV2TurnItemJson } from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

const DAYS = 7;
const MIN_PAYLOAD_BYTES = 32 * 1024;
const KEEP_BYTES = 8 * 1024;
const SCAN_BATCH = 256;
const WRITE_BATCH = 4;

const NOTICE = "历史工具记录已自动精简";
const noticeEnding = ` 字：${NOTICE}）…\n`;
const existingNoticePattern = / 字：会话归档(?:超过 \d+ 天)?后自动精简）…\n/;
const decodeItem = Schema.decodeUnknownOption(OrchestrationV2TurnItemJson);
const protectedOutputKeys = new Set(["htmlRender", "t3McpApp", "blob"]);
const binaryContentTypes = new Set(["image", "inputImage", "audio", "resource_link"]);
function trimText(value: string): string {
  if (
    value.includes(noticeEnding) ||
    existingNoticePattern.test(value) ||
    Buffer.byteLength(value) <= KEEP_BYTES * 2 + 128
  )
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
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(payload);
  } catch {
    return;
  }
  const decoded = decodeItem(raw);
  if (decoded._tag === "None" || decoded.value.type !== type) return;
  const fields =
    type === "file_change"
      ? ["diffStr", "oldStr", "newStr"]
      : type === "subagent"
        ? ["progress", "result"]
        : ["input", "output"];
  const next = { ...raw };
  let changed = false;
  for (const field of fields) {
    const value = trimOutput(raw[field]);
    if (value !== raw[field]) {
      next[field] = value;
      changed = true;
    }
  }
  if (!changed) return;
  if (decodeItem(next)._tag === "None") return;
  const encoded = JSON.stringify(next);
  if (Buffer.byteLength(encoded) < Buffer.byteLength(payload)) return encoded;
}

export const trimArchivedToolOutput = Effect.fn("RetentionMaintenance.trimArchivedToolOutput")(
  function* (now: number, reclaim: Effect.Effect<void>, retentionDays?: number) {
    const sql = yield* SqlClient.SqlClient;
    const daysAgo = (days: number) =>
      DateTime.formatIso(DateTime.makeUnsafe(now - days * 86_400_000));
    const archivedBefore = daysAgo(Math.max(0, retentionDays ?? DAYS));
    const inactiveBefore = archivedBefore;
    const historicalBefore = daysAgo(Math.max(0, retentionDays ?? 30));
    yield* sql`CREATE TABLE IF NOT EXISTS retention_untrimmable_tools (
      turn_item_id TEXT PRIMARY KEY REFERENCES orchestration_v2_projection_turn_items(turn_item_id) ON DELETE CASCADE,
      updated_at TEXT NOT NULL, bytes INTEGER NOT NULL, item_type TEXT NOT NULL
    )`;
    const eligible = sql`item.type IN ('command_execution', 'dynamic_tool', 'file_change', 'subagent')
      AND NOT EXISTS (SELECT 1 FROM orchestration_v2_projection_runs active
        WHERE active.run_id = item.run_id AND active.status NOT IN ('completed','interrupted','failed','cancelled','rolled_back'))
      AND item.status IN ('completed', 'failed', 'cancelled', 'interrupted')
      AND EXISTS (
        SELECT 1 FROM orchestration_v2_projection_threads AS thread
        WHERE thread.thread_id = item.thread_id AND (
          thread.archived_at < ${archivedBefore}
          OR (thread.archived_at IS NULL AND thread.deleted_at < ${archivedBefore})
          OR (thread.updated_at < ${inactiveBefore} AND item.updated_at < ${inactiveBefore}
            AND json_extract(thread.payload_json, '$.settledAt') < ${inactiveBefore}
            AND json_extract(thread.payload_json, '$.settledOverride') IS NOT 'active'
            AND NOT EXISTS (SELECT 1 FROM orchestration_v2_projection_runs active
              WHERE active.thread_id = item.thread_id AND active.status IN ('queued','preparing','starting','running','waiting')
                OR active.thread_id = item.thread_id AND active.completed_at >= ${inactiveBefore}))
          OR (item.updated_at < ${historicalBefore} AND EXISTS (
            SELECT 1 FROM orchestration_v2_projection_runs run WHERE run.run_id = item.run_id
              AND run.thread_id = item.thread_id AND run.status IN ('completed','interrupted','failed','cancelled','rolled_back')
              AND run.completed_at < ${historicalBefore}
              AND EXISTS (SELECT 1 FROM orchestration_v2_projection_runs newer
                WHERE newer.thread_id = run.thread_id AND newer.ordinal > run.ordinal)))
        )
      )`;
    let cursor = 0;
    let changed = 0;
    for (;;) {
      const rows = yield* sql<{ rowid: number }>`
        SELECT item.rowid FROM orchestration_v2_projection_turn_items item
        WHERE item.rowid > ${cursor} AND octet_length(item.payload_json) > ${MIN_PAYLOAD_BYTES}
          AND NOT EXISTS (SELECT 1 FROM retention_untrimmable_tools saved
            WHERE saved.turn_item_id = item.turn_item_id AND saved.updated_at = item.updated_at
              AND saved.bytes = octet_length(item.payload_json) AND saved.item_type = item.type)
          AND ${eligible}
        ORDER BY item.rowid LIMIT ${SCAN_BATCH}
      `.pipe(NodeSqliteClient.readOnly);
      if (rows.length === 0) break;
      cursor = rows.at(-1)!.rowid;
      for (let offset = 0; offset < rows.length; offset += WRITE_BATCH) {
        const ids = rows.slice(offset, offset + WRITE_BATCH).map((row) => row.rowid);
        const payloads = yield* sql<{ rowid: number; type: string; payload_json: string }>`
          SELECT rowid, type, payload_json FROM orchestration_v2_projection_turn_items WHERE rowid IN ${sql.in(ids)}
        `.pipe(NodeSqliteClient.readOnly);
        const patches = payloads.map((row) => ({
          row,
          payload: trimmedPayload(row.payload_json, row.type),
        }));
        changed += yield* sql.withTransaction(
          Effect.gen(function* () {
            let count = 0;
            for (const { row, payload } of patches) {
              const same = sql`item.rowid = ${row.rowid} AND item.payload_json = ${row.payload_json} AND ${eligible}`;
              if (payload !== undefined) {
                count +=
                  (yield* sql`UPDATE orchestration_v2_projection_turn_items AS item SET payload_json = ${payload}
                WHERE ${same} RETURNING rowid`).length;
              }
              // A protected image or an already-trimmed item can still be large. Revisit it only on change.
              if (payload === undefined || Buffer.byteLength(payload) > MIN_PAYLOAD_BYTES) {
                yield* sql`INSERT OR REPLACE INTO retention_untrimmable_tools (turn_item_id, updated_at, bytes, item_type)
                SELECT turn_item_id, updated_at, octet_length(payload_json), type FROM orchestration_v2_projection_turn_items item
                WHERE item.rowid = ${row.rowid} AND item.payload_json = ${payload ?? row.payload_json}`;
              }
            }
            return count;
          }),
        );
        yield* Effect.yieldNow;
      }
      if (rows.length < SCAN_BATCH) break;
    }
    if (changed > 0) yield* reclaim;
    return changed;
  },
);
