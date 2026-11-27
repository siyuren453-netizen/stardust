import * as HostProcess from "@t3tools/shared/HostProcess";
import { assert, vi } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

export const makeSettingsFileTestLink = Effect.fn("makeSettingsFileTestLink")(function* (
  target: string,
  link: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const created = yield* fs.symlink(target, link).pipe(
    Effect.as(true),
    Effect.catchIf(
      (error) =>
        HostProcess.Platform.defaultValue() === "win32" && error.reason._tag === "PermissionDenied",
      () => Effect.succeed(false),
    ),
  );
  if (created) {
    return Effect.map(fs.readLink(link), (actual) => {
      assert.equal(path.normalize(actual), path.normalize(target));
    });
  }

  // An unprivileged Windows account cannot create a file symlink. Model only readLink;
  // the write and atomic rename still use the real filesystem.
  const original = "{}\n";
  yield* fs.writeFileString(link, original);
  const readLink = fs.readLink;
  yield* Effect.acquireRelease(
    Effect.sync(() =>
      vi
        .spyOn(fs, "readLink")
        .mockImplementation((file) =>
          path.normalize(file) === path.normalize(link) ? Effect.succeed(target) : readLink(file),
        ),
    ),
    (spy) => Effect.sync(() => spy.mockRestore()),
  );
  return Effect.map(fs.readFileString(link), (contents) => {
    assert.equal(contents, original);
  });
});
