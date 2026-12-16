// @effect-diagnostics nodeBuiltinImport:off -- Capability ids and evidence hashes use native crypto.
import * as NodeCrypto from "node:crypto";
import type { WallArtifact, WallArtifactVerification } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Option from "effect/Option";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as ServerConfig from "../config.ts";
import { openMediaFile } from "../assets/MediaFile.ts";
import { makeArtifactWorker } from "./artifactWorkerClient.ts";
import { artifactRevision, writeArtifactCheck, type ArtifactCheckReceipt } from "./verification.ts";

export class ArtifactCheckRejected extends Schema.TaggedError<ArtifactCheckRejected>()(
  "ArtifactCheckRejected",
  {
    reason: Schema.Literals([
      "file_changed",
      "evidence_missing",
      "evidence_unfinished",
      "evidence_outdated",
    ]),
  },
) {
  override get message() {
    return `Artifact check rejected: ${this.reason}. Refresh the artifact list or read the original command record before retrying.`;
  }
}

export class ArtifactWallError extends Schema.TaggedError<ArtifactWallError>()(
  "ArtifactWallError",
  { cause: Schema.Defect() },
) {
  override get message() {
    return "Unable to collect artifacts.";
  }
}
interface AllowedFile {
  artifact: WallArtifact;
  device: string;
  inode: string;
  expires: number;
}
const isArtifactCheckRejected = Schema.is(ArtifactCheckRejected);
const isArtifactWallError = Schema.is(ArtifactWallError);
export class ArtifactWall extends Context.Service<
  ArtifactWall,
  {
    readonly list: (
      threadId: string,
      scope: "thread" | "project",
    ) => Effect.Effect<readonly WallArtifact[], ArtifactWallError>;
    readonly recordCheck: (input: {
      readonly threadId: string;
      readonly path: string;
      readonly revision: string;
      readonly label: string;
      readonly evidenceItemId: string;
    }) => Effect.Effect<WallArtifactVerification, ArtifactWallError | ArtifactCheckRejected>;
    readonly open: (id: string) => Effect.Effect<
      {
        artifact: WallArtifact;
        file: NonNullable<Effect.Success<ReturnType<typeof openMediaFile>>>;
      } | null,
      ArtifactWallError,
      import("effect/Scope").Scope
    >;
  }
>()("t3/artifacts/ArtifactWall") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const config = yield* ServerConfig.ServerConfig;
  const allowed = new Map<string, AllowedFile>();
  const keys = new Map<string, string>();
  const scan = yield* makeArtifactWorker();
  const list = Effect.fn("ArtifactWall.list")(function* (
    threadId: string,
    scope: "thread" | "project",
  ) {
    const files = yield* scan(threadId, scope).pipe(
      Effect.mapError((cause) => new ArtifactWallError({ cause })),
    );
    const now = yield* Clock.currentTimeMillis;
    for (const [id, entry] of allowed)
      if (entry.expires < now) {
        allowed.delete(id);
        keys.delete(entry.artifact.path);
      }
    return files.map(({ artifact: file, device, inode }) => {
      const previousId = keys.get(file.path);
      const previous = previousId === undefined ? undefined : allowed.get(previousId);
      const id =
        previous && previous.artifact.revision === file.revision
          ? previousId!
          : NodeCrypto.randomBytes(32).toString("hex");
      if (previousId !== undefined && previousId !== id) allowed.delete(previousId);
      const artifact = { ...file, id };
      keys.set(file.path, id);
      allowed.set(id, { artifact, device, inode, expires: now + 15 * 60_000 });
      return artifact;
    });
  });
  const open = Effect.fn("ArtifactWall.open")(function* (id: string) {
    const entry = allowed.get(id);
    if (!entry || entry.expires < (yield* Clock.currentTimeMillis)) return null;
    // Do not accept paths, even if they exist. Hold the validated descriptor through streaming.
    const file = yield* openMediaFile(entry.artifact.path, entry).pipe(
      Effect.orElseSucceed(() => null),
    );
    return file && artifactRevision(file.info) === entry.artifact.revision
      ? { artifact: entry.artifact, file }
      : null;
  });
  const recordCheck = Effect.fn("ArtifactWall.recordCheck")(function* (input: {
    readonly threadId: string;
    readonly path: string;
    readonly revision: string;
    readonly label: string;
    readonly evidenceItemId: string;
  }) {
    const artifact = (yield* list(input.threadId, "thread")).find(
      (entry) => entry.path === input.path,
    );
    if (!artifact || artifact.revision !== input.revision)
      return yield* new ArtifactCheckRejected({ reason: "file_changed" });
    const rows = yield* sql<{ payload_json: string; updated_at: string }>`
      SELECT payload_json, updated_at FROM orchestration_v2_projection_turn_items
      WHERE thread_id=${input.threadId} AND turn_item_id=${input.evidenceItemId}
        AND type='command_execution' LIMIT 1`;
    const row = rows[0];
    const decode = Schema.decodeUnknownOption(
      Schema.fromJsonString(
        Schema.Struct({
          type: Schema.Literal("command_execution"),
          status: Schema.String,
          exitCode: Schema.NullOr(Schema.Number),
          completedAt: Schema.NullOr(Schema.String),
        }),
      ),
    );
    const decoded = row === undefined ? Option.none() : decode(row.payload_json);
    if (Option.isNone(decoded))
      return yield* new ArtifactCheckRejected({ reason: "evidence_missing" });
    const evidence = decoded.value;
    if (
      !["completed", "failed"].includes(evidence.status) ||
      evidence.exitCode === null ||
      evidence.completedAt === null
    )
      return yield* new ArtifactCheckRejected({ reason: "evidence_unfinished" });
    const checkedAt = Date.parse(evidence.completedAt);
    if (!Number.isFinite(checkedAt) || checkedAt < Date.parse(artifact.modifiedAt!))
      return yield* new ArtifactCheckRejected({ reason: "evidence_outdated" });
    const status = evidence.status === "completed" && evidence.exitCode === 0 ? "passed" : "failed";
    return yield* Effect.scoped(
      Effect.gen(function* () {
        const opened = yield* open(artifact.id);
        if (!opened) return yield* new ArtifactCheckRejected({ reason: "file_changed" });
        const sha256 = yield* Effect.tryPromise({
          try: async () => {
            const hash = NodeCrypto.createHash("sha256");
            const buffer = new Uint8Array(256 * 1024);
            let position = 0;
            while (position < Number(opened.file.info.size)) {
              const { bytesRead } = await opened.file.handle.read(
                buffer,
                0,
                Math.min(buffer.length, Number(opened.file.info.size) - position),
                position,
              );
              if (bytesRead === 0) break;
              hash.update(buffer.subarray(0, bytesRead));
              position += bytesRead;
            }
            return hash.digest("hex");
          },
          catch: (cause) => new ArtifactWallError({ cause }),
        });
        const current = yield* Effect.tryPromise({
          try: () => opened.file.handle.stat({ bigint: true }),
          catch: (cause) => new ArtifactWallError({ cause }),
        });
        if (artifactRevision(current) !== artifact.revision)
          return yield* new ArtifactCheckRejected({ reason: "file_changed" });
        const receipt: ArtifactCheckReceipt = {
          revision: artifact.revision!,
          sha256,
          status,
          label: input.label,
          checkedAt: evidence.completedAt!,
          evidenceItemId: input.evidenceItemId,
        };
        yield* Effect.tryPromise({
          try: () => writeArtifactCheck(config.baseDir, input.threadId, artifact.path, receipt),
          catch: (cause) => new ArtifactWallError({ cause }),
        });
        return {
          status,
          label: receipt.label,
          checkedAt: receipt.checkedAt,
          evidenceItemId: receipt.evidenceItemId,
        } satisfies WallArtifactVerification;
      }),
    );
  });
  return ArtifactWall.of({
    list,
    open,
    recordCheck: Effect.fn("ArtifactWall.recordCheck")((input) =>
      recordCheck(input).pipe(
        Effect.mapError((cause) =>
          isArtifactCheckRejected(cause) || isArtifactWallError(cause)
            ? cause
            : new ArtifactWallError({ cause }),
        ),
      ),
    ),
  });
});
export const layer = Layer.effect(ArtifactWall, make);
