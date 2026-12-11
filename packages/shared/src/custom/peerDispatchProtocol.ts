import * as Schema from "effect/Schema";
import { isCustomApiRecord } from "./httpPayload.ts";

const base = "/api/custom/peer-dispatch";
export const PEER_DISPATCH_WAITS_PATH = `${base}/waits`;
export const peerWaitUnwatchPath = (taskId: string) =>
  `${base}/tasks/${encodeURIComponent(taskId)}/unwatch`;

const ActivePeerWaitStatusSchema = Schema.Literals(["dispatched", "waiting", "waking"]);

const ActivePeerWaitSchema = Schema.Struct({
  taskId: Schema.String,
  roundId: Schema.String,
  sourceThreadId: Schema.String,
  sourceTitle: Schema.String,
  targetThreadId: Schema.String,
  targetTitle: Schema.String,
  status: ActivePeerWaitStatusSchema,
  depth: Schema.Number,
  maxDepth: Schema.Number,
  summary: Schema.String,
  createdAtMs: Schema.Number,
  updatedAtMs: Schema.Number,
});

const WaitsResponseSchema = Schema.Struct({
  ok: Schema.Literal(true),
  waits: Schema.Array(ActivePeerWaitSchema),
  serverNowMs: Schema.Number,
  updatedAt: Schema.String,
});

const UnwatchResponseSchema = Schema.Struct({
  ok: Schema.Literal(true),
  removed: Schema.Boolean,
  waits: Schema.Array(ActivePeerWaitSchema),
  serverNowMs: Schema.Number,
  updatedAt: Schema.String,
});

export const decodePeerWaitsResponse = Schema.decodeUnknownSync(WaitsResponseSchema);
export const decodePeerUnwatchResponse = Schema.decodeUnknownSync(UnwatchResponseSchema);

export type ActivePeerWaitStatus = typeof ActivePeerWaitStatusSchema.Type;
export type ActivePeerWait = typeof ActivePeerWaitSchema.Type;
export type PeerWaitsResponse = typeof WaitsResponseSchema.Type;
export type PeerUnwatchResponse = typeof UnwatchResponseSchema.Type;

export type PeerWaitsSnapshot = Omit<PeerWaitsResponse, "ok">;

const isActivePeerWait = Schema.is(ActivePeerWaitSchema);

export function parsePeerWaitsSnapshot(value: unknown): PeerWaitsSnapshot | null {
  if (
    !isCustomApiRecord(value) ||
    ("ok" in value && value.ok !== true) ||
    !Array.isArray(value.waits) ||
    typeof value.serverNowMs !== "number" ||
    !Number.isFinite(value.serverNowMs) ||
    typeof value.updatedAt !== "string"
  )
    return null;

  return {
    waits: value.waits.filter(
      (wait): wait is ActivePeerWait =>
        isActivePeerWait(wait) &&
        [wait.depth, wait.maxDepth, wait.createdAtMs, wait.updatedAtMs].every(Number.isFinite),
    ),
    serverNowMs: value.serverNowMs,
    updatedAt: value.updatedAt,
  };
}

export function readWaitElapsedSeconds(createdAtMs: number, nowMs: number) {
  return Number.isFinite(createdAtMs) && Number.isFinite(nowMs)
    ? Math.max(0, Math.floor((nowMs - createdAtMs) / 1_000))
    : 0;
}
