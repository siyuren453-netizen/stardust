// @effect-diagnostics nodeBuiltinImport:off -- The child exchanges one JSON line per scan over stdio.
import * as NodeReadline from "node:readline";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import {
  ArtifactScanError,
  ArtifactScanOptions,
  ScanRequest,
  type ScanResult,
} from "./artifactProtocol.ts";
import { makeScanner } from "./artifactScanner.ts";

const decodeOptions = Schema.decodeSync(Schema.fromJsonString(ArtifactScanOptions));
const decodeRequest = Schema.decodeEffect(Schema.fromJsonString(ScanRequest));
const encodeFiles = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

export async function runArtifactWorker(rawOptions: string) {
  const options = decodeOptions(rawOptions);
  const lines = NodeReadline.createInterface({ input: process.stdin });
  try {
    await Effect.runPromise(
      Effect.gen(function* () {
        const scan = yield* makeScanner(options);
        yield* Stream.fromAsyncIterable(lines, (cause) => new ArtifactScanError({ cause })).pipe(
          Stream.runForEach((line) =>
            Effect.gen(function* () {
              const { threadId, scope } = yield* decodeRequest(line);
              const files: typeof ScanResult.Type = yield* scan(threadId, scope);
              const response = yield* encodeFiles(files);
              // Bound the parent’s JSON allocation even if a projection contains oversized metadata.
              process.stdout.write(
                Buffer.byteLength(response) <= 8 * 1024 * 1024 ? response + "\n" : "null\n",
              );
            }).pipe(
              Effect.catch(() =>
                Effect.sync(() => {
                  process.stdout.write("null\n");
                }),
              ),
            ),
          ),
        );
      }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: options.dbPath, readonly: true }))),
    );
  } finally {
    lines.close();
  }
}
