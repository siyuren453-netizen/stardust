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
const UNTRIMMABLE_LIMIT = 16_384;
const NOTICE = "会话归档后自动精简";
const noticeEnding = ` 字：${NOTICE}）…\n`;
const existingNoticePattern = / 字：会话归档(?:超过 \d+ 天)?后自动精简）…\n/;
const decodeItem = Schema.decodeUnknownOption(OrchestrationV2TurnItemJson);
const protectedOutputKeys = new Set(["htmlRender", "t3McpApp", "blob"]);
const binaryContentTypes = new Set(["image", "inputImage", "audio", "resource_link"]);
type PayloadRevision = {
  readonly updated_at: string;
  readonly bytes: number;
  readonly type: string;
};
const untrimmableByStore = new WeakMap<SqlClient.SqlClient, Map<string, PayloadRevision>>();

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
  const item = decoded.value;
  if (item.type !== "command_execution" && item.type !== "dynamic_tool") return;
  const output = trimOutput(raw.output);
  if (output === raw.output) return;
  // Keep persisted fields even when this version's schema does not expose them.
  const next = { ...raw, output };
  if (decodeItem(next)._tag === "None") return;
  const encoded = JSON.stringify(next);
  if (Buffer.byteLength(encoded) < Buffer.byteLength(payload)) return encoded;
}

export const trimArchivedToolOutput = Effect.fn("RetentionMaintenance.trimArchivedToolOutput")(
  function* (now: number, reclaim: Effect.Effect<void>, retentionDays = DAYS) {
    const sql = yield* SqlClient.SqlClient;
    let untrimmable = untrimmableByStore.get(sql);
    if (untrimmable === undefined) {
      untrimmable = new Map<string, PayloadRevision>();
      untrimmableByStore.set(sql, untrimmable);
    }
    const revisions = untrimmable;
    const cutoff = DateTime.formatIso(
      DateTime.makeUnsafe(now - Math.max(0, retentionDays) * 86_400_000),
    );
    const threads = yield* sql<{ thread_id: string }>`
      SELECT thread_id FROM orchestration_v2_projection_threads
      WHERE archived_at < ${cutoff} OR (archived_at IS NULL AND deleted_at < ${cutoff})
    `.pipe(NodeSqliteClient.readOnly);
    const terminalTool = sql`item.type IN ('command_execution', 'dynamic_tool')
      AND item.status IN ('completed', 'failed', 'cancelled', 'interrupted')`;
    let changed = 0;
    for (const { thread_id: threadId } of threads) {
      let cursor: { ordinal: number; turn_item_id: string } | undefined;
      for (;;) {
        const after = cursor
          ? sql`AND (item.ordinal, item.turn_item_id) > (${cursor.ordinal}, ${cursor.turn_item_id})`
          : sql``;
        const rows = yield* sql<
          PayloadRevision & { rowid: number; ordinal: number; turn_item_id: string }
        >`
          SELECT item.rowid, item.ordinal, item.turn_item_id, item.updated_at, item.type,
            length(CAST(item.payload_json AS BLOB)) AS bytes
          FROM orchestration_v2_projection_turn_items AS item
          WHERE item.thread_id = ${threadId} ${after}
            AND ${terminalTool} AND length(CAST(item.payload_json AS BLOB)) > ${MIN_PAYLOAD_BYTES}
            AND INSTR(item.payload_json, ${NOTICE}) = 0
          ORDER BY item.ordinal, item.turn_item_id LIMIT ${SCAN_BATCH}
        `.pipe(NodeSqliteClient.readOnly);
        if (rows.length === 0) break;
        cursor = rows[rows.length - 1];
        const candidates = rows.filter((row) => {
          const previous = revisions.get(row.turn_item_id);
          return (
            previous?.updated_at !== row.updated_at ||
            previous.bytes !== row.bytes ||
            previous.type !== row.type
          );
        });
        for (let offset = 0; offset < candidates.length; offset += WRITE_BATCH) {
          const ids = candidates.slice(offset, offset + WRITE_BATCH).map((row) => row.rowid);
          const payloads = yield* sql<{
            rowid: number;
            turn_item_id: string;
            updated_at: string;
            type: string;
            payload_json: string;
          }>`
            SELECT rowid, turn_item_id, updated_at, type, payload_json
            FROM orchestration_v2_projection_turn_items
            WHERE thread_id = ${threadId} AND rowid IN ${sql.in(ids)}
              AND INSTR(payload_json, ${NOTICE}) = 0
          `.pipe(NodeSqliteClient.readOnly);
          const patches = payloads.flatMap((row) => {
            const payload = trimmedPayload(row.payload_json, row.type);
            if (payload !== undefined) {
              revisions.delete(row.turn_item_id);
              return [{ row, payload }];
            }
            if (revisions.size < UNTRIMMABLE_LIMIT || revisions.has(row.turn_item_id)) {
              revisions.set(row.turn_item_id, {
                updated_at: row.updated_at,
                bytes: Buffer.byteLength(row.payload_json),
                type: row.type,
              });
            }
            return [];
          });
          if (patches.length > 0) {
            const updates = yield* sql.withTransaction(
              Effect.forEach(
                patches,
                ({ row, payload }) => sql`
                UPDATE orchestration_v2_projection_turn_items AS item SET payload_json = ${payload}
                WHERE rowid = ${row.rowid} AND thread_id = ${threadId}
                  AND payload_json = ${row.payload_json} AND ${terminalTool}
                  AND EXISTS (
                    SELECT 1 FROM orchestration_v2_projection_threads AS thread
                    WHERE thread.thread_id = ${threadId}
                      AND (thread.archived_at < ${cutoff}
                        OR (thread.archived_at IS NULL AND thread.deleted_at < ${cutoff}))
                  )
                RETURNING rowid
              `,
              ),
            );
            changed += updates.reduce((total, updated) => total + updated.length, 0);
          }
          yield* Effect.yieldNow;
        }
        if (rows.length < SCAN_BATCH) break;
        if (candidates.length === 0) yield* Effect.yieldNow;
      }
    }
    if (changed > 0) yield* reclaim;
    return changed;
  },
);
