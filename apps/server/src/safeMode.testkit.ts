import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import packageJson from "../package.json" with { type: "json" };
import * as SafeMode from "./safeMode.ts";

const json = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

export const startAfterCrashes = Effect.fn("test.startAfterCrashes")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const stateDir = yield* fs.makeTempDirectoryScoped();
  yield* fs.writeFileString(
    path.join(stateDir, "safe-mode.json"),
    json({
      version: packageJson.version,
      crashes: [],
      enteredAt: 0,
      running: null,
    }),
  );
  return yield* SafeMode.start(stateDir, "test-server");
});
