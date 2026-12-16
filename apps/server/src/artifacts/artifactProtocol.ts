import { WallArtifact } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

export const ArtifactScanOptions = Schema.Struct({
  dbPath: Schema.String,
  baseDir: Schema.String,
  attachmentsDir: Schema.String,
  extraRoots: Schema.Array(Schema.String),
});
export type ArtifactScanOptions = typeof ArtifactScanOptions.Type;

export const ScanRequest = Schema.Struct({
  threadId: Schema.String,
  scope: Schema.Literals(["thread", "project"]),
});

export const ScanResult = Schema.Array(
  Schema.Struct({
    device: Schema.String,
    inode: Schema.String,
    artifact: WallArtifact.mapFields(Struct.omit(["id"])),
  }),
);

export class ArtifactScanError extends Schema.TaggedError<ArtifactScanError>()(
  "ArtifactScanError",
  { cause: Schema.Defect() },
) {}
