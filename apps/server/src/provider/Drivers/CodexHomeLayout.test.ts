import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import * as Schema from "effect/Schema";
// @effect-diagnostics-next-line nodeBuiltinImport:off - Effect FileSystem cannot create Windows junctions.
import * as NodeFSP from "node:fs/promises";
import { vi } from "vite-plus/test";

import { CodexSettings } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import {
  CodexShadowHomeEntryConflictError,
  CodexShadowHomePathConflictError,
  type CodexHomeLayout,
  codexHomeLaunchArgs,
  codexHomeLaunchOptions,
  materializeCodexShadowHome,
  normalizeLinkTargetForComparison,
  resolveCodexHomeLayout,
} from "./CodexHomeLayout.ts";
import { codexAppServerArgs, resolveCodexLaunchArgs } from "../codexLaunchArgs.ts";
import { symlinksSupported } from "@t3tools/shared/testing/symlinks";

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof NodeFSP>();
  return {
    ...actual,
    stat: vi.fn(actual.stat),
    lstat: vi.fn(actual.lstat),
    copyFile: vi.fn(actual.copyFile),
  };
});

const decodeCodexSettingsValue = Schema.decodeSync(CodexSettings);

const decodeCodexSettings = (input: {
  readonly enabled?: boolean;
  readonly homePath?: string;
  readonly shadowHomePath?: string;
  readonly customModels?: readonly string[];
  readonly binaryPath?: string;
}): CodexSettings => decodeCodexSettingsValue(input);

const makeTempDir = Effect.fn("CodexHomeLayout.test.makeTempDir")(function* (prefix: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  return yield* fileSystem.makeTempDirectoryScoped({ prefix });
});

const writeTextFile = Effect.fn("CodexHomeLayout.test.writeTextFile")(function* (
  filePath: string,
  contents: string,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* fileSystem.makeDirectory(path.dirname(filePath), { recursive: true });
  yield* fileSystem.writeFileString(filePath, contents);
});

const materializeWithWindowsFallback = Effect.fn(
  "CodexHomeLayout.test.materializeWithWindowsFallback",
)(function* (layout: CodexHomeLayout, allowHardLinks = true, onHardLinkAttempt = () => {}) {
  const fileSystem = yield* FileSystem.FileSystem;
  yield* materializeCodexShadowHome(layout).pipe(
    Effect.provideService(HostProcess.Platform, "win32"),
    Effect.provideService(FileSystem.FileSystem, {
      ...fileSystem,
      symlink: (_target, link) =>
        Effect.fail(
          PlatformError.systemError({
            _tag: "PermissionDenied",
            module: "FileSystem",
            method: "symlink",
            pathOrDescriptor: link,
          }),
        ),
      link: allowHardLinks
        ? fileSystem.link
        : (_target, link) =>
            Effect.suspend(() => {
              onHardLinkAttempt();
              return Effect.fail(
                PlatformError.systemError({
                  _tag: "Unknown",
                  module: "FileSystem",
                  method: "link",
                  pathOrDescriptor: link,
                  cause: Object.assign(new Error("Cross-device link not permitted"), {
                    code: "EXDEV",
                  }),
                }),
              );
            }),
    }),
  );
});

const earlierMtime = 1_780_000_000;
const laterMtime = earlierMtime + 10;

it.layer(NodeServices.layer)("CodexHomeLayout", (it) => {
  describe("resolveCodexHomeLayout", () => {
    it.effect("uses the shared home for continuation and the shadow home for runtime", () =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const sharedHome = yield* makeTempDir("t3code-codex-shared-");
        const shadowRoot = yield* makeTempDir("t3code-codex-shadow-root-");
        const shadowHome = path.join(shadowRoot, "shadow");

        const layout = yield* resolveCodexHomeLayout(
          decodeCodexSettings({
            homePath: sharedHome,
            shadowHomePath: shadowHome,
          }),
        );

        expect(layout).toMatchObject({
          mode: "authOverlay",
          sharedHomePath: sharedHome,
          effectiveHomePath: shadowHome,
          continuationKey: `codex:home:${sharedHome}`,
        });
      }),
    );
  });

  it.effect(
    "passes the shared SQLite directory to app-server without changing direct launches",
    () =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const root = yield* makeTempDir("t3code-codex-");
        const sharedHome = path.join(root, "shared home");
        const shadowHome = path.join(root, "shadow home");
        const launchArgs = '-c sqlite_home="elsewhere" -c log_dir="local-log"';
        const overlay = yield* resolveCodexHomeLayout(
          decodeCodexSettings({ homePath: sharedHome, shadowHomePath: shadowHome }),
        );
        const direct = yield* resolveCodexHomeLayout(decodeCodexSettings({ homePath: sharedHome }));

        const sharedStorageArgs = [
          "-c",
          `log_dir=${JSON.stringify(sharedHome)}`,
          "-c",
          `sqlite_home=${JSON.stringify(sharedHome)}`,
        ];
        expect(
          codexAppServerArgs(codexHomeLaunchArgs(path, overlay, launchArgs)).slice(-4),
        ).toEqual(sharedStorageArgs);
        expect(codexHomeLaunchArgs(path, direct, launchArgs)).toBe(launchArgs);

        const environment = { T3CODE_CODEX_LAUNCH_ARGS: "-c service_tier=fast" };
        const launch = codexHomeLaunchOptions(path, overlay, launchArgs, environment);
        const argv = codexAppServerArgs(
          resolveCodexLaunchArgs(launch.launchArgs, launch.environment),
        );
        expect(argv).toContain("service_tier=fast");
        expect(argv.slice(-4)).toEqual(sharedStorageArgs);
        expect(codexHomeLaunchOptions(path, direct, launchArgs, environment)).toEqual({
          launchArgs,
          environment,
        });
      }),
  );

  describe("materializeCodexShadowHome", () => {
    it.effect("excludes SQLite databases and their sidecars from shared file links", () =>
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const sharedHome = yield* makeTempDir("t3code-codex-shared-");
        const shadowHome = yield* makeTempDir("t3code-codex-shadow-");
        const sqliteFiles = [
          "state_5.sqlite",
          "logs_2.sqlite-wal",
          "thread_history_1.sqlite-shm",
          "goals_1.sqlite-journal",
          "memories_1.sqlite",
          "queue_1.sqlite",
          ".codex-global-state.sqlite",
          "future.SQLITE3-WAL",
        ];
        for (const name of sqliteFiles) {
          yield* writeTextFile(path.join(sharedHome, name), name);
        }
        const layout = yield* resolveCodexHomeLayout(
          decodeCodexSettings({ homePath: sharedHome, shadowHomePath: shadowHome }),
        );

        yield* materializeCodexShadowHome(layout);

        const shadowEntries = yield* fileSystem.readDirectory(shadowHome);
        for (const name of sqliteFiles) {
          expect(shadowEntries).not.toContain(name);
          expect(yield* fileSystem.readFileString(path.join(sharedHome, name))).toBe(name);
        }
      }),
    );

    it.effect("unlinks shared SQLite files and keeps independent shadow files for recovery", () =>
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const sharedHome = yield* makeTempDir("t3code-codex-shared-");
        const shadowHome = yield* makeTempDir("t3code-codex-shadow-");
        const otherShadow = yield* makeTempDir("t3code-codex-other-shadow-");
        const sharedLinks = ["state_5.sqlite", "logs_2.sqlite-wal"];
        const independentFiles = [
          "state_5.sqlite-wal",
          "state_5.sqlite-shm",
          "state_5.sqlite-journal",
          "goals_1.sqlite",
          "queue_1.sqlite",
        ];
        for (const name of [...sharedLinks, ...independentFiles]) {
          if (name !== "queue_1.sqlite") {
            yield* writeTextFile(path.join(sharedHome, name), `shared ${name}`);
          }
          if (sharedLinks.includes(name)) {
            yield* fileSystem.link(path.join(sharedHome, name), path.join(shadowHome, name));
          } else {
            yield* writeTextFile(path.join(shadowHome, name), `shadow ${name}`);
          }
        }
        // Multiple shadow homes can share a sidecar that is independent of the shared home.
        yield* fileSystem.link(
          path.join(shadowHome, "state_5.sqlite-wal"),
          path.join(otherShadow, "state_5.sqlite-wal"),
        );
        const layout = yield* resolveCodexHomeLayout(
          decodeCodexSettings({ homePath: sharedHome, shadowHomePath: shadowHome }),
        );

        yield* materializeCodexShadowHome(layout);
        const firstEntries = yield* fileSystem.readDirectory(shadowHome);
        yield* materializeCodexShadowHome(layout);

        const entries = yield* fileSystem.readDirectory(shadowHome);
        expect(entries.toSorted()).toEqual(firstEntries.toSorted());
        for (const name of [...sharedLinks, ...independentFiles]) {
          expect(entries).not.toContain(name);
          if (name !== "queue_1.sqlite") {
            expect(yield* fileSystem.readFileString(path.join(sharedHome, name))).toBe(
              `shared ${name}`,
            );
          }
        }
        const backups = entries.filter((entry) => entry.includes(".orphaned-"));
        expect(backups).toHaveLength(independentFiles.length);
        const suffix = backups[0]!.split(".orphaned-")[1];
        expect(suffix).toBeTruthy();
        for (const name of independentFiles) {
          expect(
            yield* fileSystem.readFileString(path.join(shadowHome, `${name}.orphaned-${suffix}`)),
          ).toBe(`shadow ${name}`);
        }
        expect(yield* fileSystem.readFileString(path.join(otherShadow, "state_5.sqlite-wal"))).toBe(
          "shadow state_5.sqlite-wal",
        );
      }),
    );

    it.effect.skipIf(HostProcess.Platform.defaultValue() !== "win32" && !symlinksSupported)(
      "rejects a directory link to the shared home before touching shared SQLite files",
      () =>
        Effect.gen(function* () {
          const fileSystem = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const sharedHome = yield* makeTempDir("t3code-codex-shared-");
          const shadowRoot = yield* makeTempDir("t3code-codex-shadow-");
          const shadowHome = path.join(shadowRoot, "alias");
          const database = path.join(sharedHome, "state_5.sqlite");
          yield* writeTextFile(database, "shared database");
          yield* Effect.promise(() =>
            NodeFSP.symlink(
              sharedHome,
              shadowHome,
              HostProcess.Platform.defaultValue() === "win32" ? "junction" : "dir",
            ),
          );
          const layout = yield* resolveCodexHomeLayout(
            decodeCodexSettings({ homePath: sharedHome, shadowHomePath: shadowHome }),
          );

          const error = yield* materializeCodexShadowHome(layout).pipe(Effect.flip);

          expect(error).toBeInstanceOf(CodexShadowHomePathConflictError);
          expect(yield* fileSystem.readFileString(database)).toBe("shared database");
        }),
    );
    it.effect.skipIf(!symlinksSupported)(
      "keeps Finder metadata local across repeated shadow home setup",
      () =>
        Effect.gen(function* () {
          const fileSystem = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const sharedHome = yield* makeTempDir("t3code-codex-shared-");
          const shadowHome = yield* makeTempDir("t3code-codex-shadow-");
          const sharedMetadata = path.join(sharedHome, ".DS_Store");
          const shadowMetadata = path.join(shadowHome, ".DS_Store");

          yield* writeTextFile(sharedMetadata, "shared Finder metadata");
          yield* writeTextFile(shadowMetadata, "shadow Finder metadata");
          yield* writeTextFile(path.join(shadowHome, "auth.json"), '{"shadow":true}\n');
          const layout = yield* resolveCodexHomeLayout(
            decodeCodexSettings({ homePath: sharedHome, shadowHomePath: shadowHome }),
          );

          yield* materializeCodexShadowHome(layout);
          expect(yield* fileSystem.readFileString(shadowMetadata)).toBe("shadow Finder metadata");
          yield* fileSystem.remove(shadowMetadata);
          yield* materializeCodexShadowHome(layout);
          expect(yield* fileSystem.exists(shadowMetadata)).toBe(false);

          yield* writeTextFile(shadowMetadata, "shadow Finder metadata");
          yield* materializeCodexShadowHome(layout);
          yield* materializeCodexShadowHome(layout);

          expect(yield* fileSystem.readFileString(sharedMetadata)).toBe("shared Finder metadata");
          expect(yield* fileSystem.readFileString(shadowMetadata)).toBe("shadow Finder metadata");
          expect(yield* fileSystem.readFileString(path.join(shadowHome, "auth.json"))).toBe(
            '{"shadow":true}\n',
          );
          expect(yield* fileSystem.readLink(path.join(shadowHome, "sessions"))).toBe(
            path.join(sharedHome, "sessions"),
          );
        }),
    );

    it.effect.skipIf(!symlinksSupported)(
      "materializes a shadow home with shared state links and private auth",
      () =>
        Effect.gen(function* () {
          const fileSystem = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const sharedHome = yield* makeTempDir("t3code-codex-shared-");
          const shadowRoot = yield* makeTempDir("t3code-codex-shadow-root-");
          const shadowHome = path.join(shadowRoot, "shadow");

          yield* fileSystem.makeDirectory(path.join(sharedHome, "sessions"));
          yield* writeTextFile(path.join(sharedHome, "config.toml"), 'model = "gpt-5-codex"\n');
          yield* writeTextFile(
            path.join(sharedHome, "models_cache.json"),
            '{"models":["shared"]}\n',
          );
          yield* writeTextFile(path.join(sharedHome, "auth.json"), '{"shared":true}\n');
          yield* writeTextFile(path.join(sharedHome, "auth.lock"), "");
          yield* fileSystem.makeDirectory(shadowHome, { recursive: true });
          yield* writeTextFile(path.join(shadowHome, "auth.json"), '{"shadow":true}\n');
          yield* writeTextFile(path.join(shadowHome, "auth.lock"), "");
          yield* fileSystem.symlink(
            path.join(sharedHome, "models_cache.json"),
            path.join(shadowHome, "models_cache.json"),
          );

          const layout = yield* resolveCodexHomeLayout(
            decodeCodexSettings({
              homePath: sharedHome,
              shadowHomePath: shadowHome,
            }),
          );

          yield* materializeCodexShadowHome(layout);

          const sessionsTarget = yield* fileSystem.readLink(path.join(shadowHome, "sessions"));
          const configTarget = yield* fileSystem.readLink(path.join(shadowHome, "config.toml"));
          const mcpOauthLocksTarget = yield* fileSystem.readLink(
            path.join(shadowHome, "mcp-oauth-locks"),
          );
          const modelsCacheExists = yield* fileSystem.exists(
            path.join(shadowHome, "models_cache.json"),
          );
          const authLinkResult = yield* fileSystem
            .readLink(path.join(shadowHome, "auth.json"))
            .pipe(Effect.result);
          const authContents = yield* fileSystem.readFileString(path.join(shadowHome, "auth.json"));
          const authLockLinkResult = yield* fileSystem
            .readLink(path.join(shadowHome, "auth.lock"))
            .pipe(Effect.result);

          expect(sessionsTarget).toBe(path.join(sharedHome, "sessions"));
          expect(configTarget).toBe(path.join(sharedHome, "config.toml"));
          expect(mcpOauthLocksTarget).toBe(path.join(sharedHome, "mcp-oauth-locks"));
          expect(modelsCacheExists).toBe(false);
          expect(authLinkResult._tag).toBe("Failure");
          expect(authContents).toContain("shadow");
          expect(authLockLinkResult._tag).toBe("Failure");
        }),
    );

    it.effect.skipIf(!symlinksSupported)(
      "replaces a Codex-created local sqlite maintenance lock with the shared lock",
      () =>
        Effect.gen(function* () {
          const fileSystem = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const sharedHome = yield* makeTempDir("t3code-codex-shared-");
          const shadowRoot = yield* makeTempDir("t3code-codex-shadow-root-");
          const shadowHome = path.join(shadowRoot, "shadow");
          const sharedLock = path.join(sharedHome, ".sqlite-maintenance.lock");
          const shadowLock = path.join(shadowHome, ".sqlite-maintenance.lock");

          yield* writeTextFile(sharedLock, "");
          yield* writeTextFile(shadowLock, "");

          const layout = yield* resolveCodexHomeLayout(
            decodeCodexSettings({
              homePath: sharedHome,
              shadowHomePath: shadowHome,
            }),
          );

          yield* materializeCodexShadowHome(layout);

          expect(yield* fileSystem.readLink(shadowLock)).toBe(sharedLock);
        }),
    );

    it.effect.skipIf(!symlinksSupported)(
      "replaces Codex-created local MCP OAuth locks with the shared lock directory",
      () =>
        Effect.gen(function* () {
          const fileSystem = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const sharedHome = yield* makeTempDir("t3code-codex-shared-");
          const shadowRoot = yield* makeTempDir("t3code-codex-shadow-root-");
          const shadowHome = path.join(shadowRoot, "shadow");
          const sharedLocks = path.join(sharedHome, "mcp-oauth-locks");
          const shadowLocks = path.join(shadowHome, "mcp-oauth-locks");

          yield* writeTextFile(path.join(sharedLocks, "file-store.lock"), "");
          yield* writeTextFile(path.join(shadowLocks, "file-store.lock"), "");

          const layout = yield* resolveCodexHomeLayout(
            decodeCodexSettings({
              homePath: sharedHome,
              shadowHomePath: shadowHome,
            }),
          );

          yield* materializeCodexShadowHome(layout);

          const locksTarget = yield* fileSystem.readLink(shadowLocks);
          const sharedLockExists = yield* fileSystem.exists(
            path.join(sharedLocks, "file-store.lock"),
          );

          expect(locksTarget).toBe(sharedLocks);
          expect(sharedLockExists).toBe(true);
        }),
    );

    it.effect.skipIf(!symlinksSupported)(
      "shares local thread writer locks once no writer still holds one",
      () =>
        Effect.gen(function* () {
          const fileSystem = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const sharedHome = yield* makeTempDir("t3code-codex-shared-");
          const shadowRoot = yield* makeTempDir("t3code-codex-shadow-root-");
          const shadowHome = path.join(shadowRoot, "shadow");
          const shadowLocks = path.join(shadowHome, "thread-writer-locks");
          const threadLock = path.join(shadowLocks, "019a0000-0000-7000-8000-000000000000.lock");

          yield* writeTextFile(path.join(shadowLocks, ".coordination.lock"), "");
          yield* writeTextFile(path.join(shadowLocks, ".DS_Store"), "");
          yield* writeTextFile(threadLock, "");

          const layout = yield* resolveCodexHomeLayout(
            decodeCodexSettings({
              homePath: sharedHome,
              shadowHomePath: shadowHome,
            }),
          );

          yield* materializeCodexShadowHome(layout);
          expect(yield* fileSystem.exists(threadLock)).toBe(true);

          yield* fileSystem.remove(threadLock);
          yield* materializeCodexShadowHome(layout);
          expect(yield* fileSystem.readLink(shadowLocks)).toBe(
            path.join(sharedHome, "thread-writer-locks"),
          );
        }),
    );

    it.effect.skipIf(!symlinksSupported)(
      "accepts Codex-created shadow-local runtime directories",
      () =>
        Effect.gen(function* () {
          const fileSystem = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const sharedHome = yield* makeTempDir("t3code-codex-shared-");
          const shadowRoot = yield* makeTempDir("t3code-codex-shadow-root-");
          const shadowHome = path.join(shadowRoot, "shadow");

          yield* fileSystem.makeDirectory(path.join(sharedHome, "log"));
          yield* fileSystem.makeDirectory(path.join(sharedHome, "memories"));
          yield* fileSystem.makeDirectory(path.join(sharedHome, "tmp"));
          yield* writeTextFile(path.join(sharedHome, "config.toml"), 'model = "gpt-5-codex"\n');
          yield* writeTextFile(path.join(shadowHome, "auth.json"), '{"shadow":true}\n');
          yield* fileSystem.makeDirectory(path.join(shadowHome, "log"), { recursive: true });
          yield* fileSystem.makeDirectory(path.join(shadowHome, "memories"), { recursive: true });
          yield* fileSystem.makeDirectory(path.join(shadowHome, "tmp"), { recursive: true });

          const layout = yield* resolveCodexHomeLayout(
            decodeCodexSettings({
              homePath: sharedHome,
              shadowHomePath: shadowHome,
            }),
          );

          yield* materializeCodexShadowHome(layout);

          const configTarget = yield* fileSystem.readLink(path.join(shadowHome, "config.toml"));
          const logLinkResult = yield* fileSystem
            .readLink(path.join(shadowHome, "log"))
            .pipe(Effect.result);
          const memoriesLinkResult = yield* fileSystem
            .readLink(path.join(shadowHome, "memories"))
            .pipe(Effect.result);
          const tmpLinkResult = yield* fileSystem
            .readLink(path.join(shadowHome, "tmp"))
            .pipe(Effect.result);

          expect(configTarget).toBe(path.join(sharedHome, "config.toml"));
          expect(logLinkResult._tag).toBe("Failure");
          expect(memoriesLinkResult._tag).toBe("Failure");
          expect(tmpLinkResult._tag).toBe("Failure");
        }),
    );

    it.effect.skipIf(HostProcess.Platform.defaultValue() !== "win32" && !symlinksSupported)(
      "keeps plugins shadow-local and detaches legacy shared plugins links without deleting target files",
      () =>
        Effect.gen(function* () {
          const fileSystem = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const sharedHome = yield* makeTempDir("t3code-codex-shared-");
          const shadowRoot = yield* makeTempDir("t3code-codex-shadow-root-");
          const shadowHome = path.join(shadowRoot, "shadow");
          const sharedPlugins = path.join(sharedHome, "plugins");
          const shadowPlugins = path.join(shadowHome, "plugins");

          yield* writeTextFile(path.join(sharedPlugins, "cache", "keep.txt"), "shared-plugin");
          yield* writeTextFile(path.join(shadowHome, "auth.json"), '{"shadow":true}\n');
          // Simulate a legacy shadow home whose `plugins` entry was linked to the shared home.
          yield* Effect.promise(() =>
            NodeFSP.symlink(
              sharedPlugins,
              shadowPlugins,
              HostProcess.Platform.defaultValue() === "win32" ? "junction" : "dir",
            ),
          );

          const layout = yield* resolveCodexHomeLayout(
            decodeCodexSettings({
              homePath: sharedHome,
              shadowHomePath: shadowHome,
            }),
          );

          yield* materializeCodexShadowHome(layout);

          expect(yield* fileSystem.exists(shadowPlugins)).toBe(false);
          expect(
            yield* fileSystem.readFileString(path.join(sharedPlugins, "cache", "keep.txt")),
          ).toBe("shared-plugin");

          // A real shadow-local plugins directory stays isolated across repeated materializations.
          yield* writeTextFile(path.join(shadowPlugins, "cache", "local.txt"), "shadow-plugin");
          yield* materializeCodexShadowHome(layout);

          const pluginsLinkResult = yield* fileSystem.readLink(shadowPlugins).pipe(Effect.result);
          expect(pluginsLinkResult._tag).toBe("Failure");
          expect(
            yield* fileSystem.readFileString(path.join(shadowPlugins, "cache", "local.txt")),
          ).toBe("shadow-plugin");
          expect(yield* fileSystem.exists(path.join(sharedPlugins, "cache", "local.txt"))).toBe(
            false,
          );
        }),
    );

    it.effect("rejects shadow homes that point at the shared home", () =>
      Effect.gen(function* () {
        const sharedHome = yield* makeTempDir("t3code-codex-shared-");
        const layout = yield* resolveCodexHomeLayout(
          decodeCodexSettings({
            homePath: sharedHome,
            shadowHomePath: sharedHome,
          }),
        );

        const error = yield* materializeCodexShadowHome(layout).pipe(Effect.flip);

        expect(error).toBeInstanceOf(CodexShadowHomePathConflictError);
        expect(error).toMatchObject({
          sharedHomePath: sharedHome,
          effectiveHomePath: sharedHome,
        });
        expect(error.message).toBe(
          `Codex shadow home path '${sharedHome}' must be different from the shared home path '${sharedHome}'.`,
        );
      }),
    );

    it.effect.skipIf(HostProcess.Platform.defaultValue() !== "win32" && !symlinksSupported)(
      "rejects shared entries that already exist in the shadow home as real files",
      () =>
        Effect.gen(function* () {
          const path = yield* Path.Path;
          const sharedHome = yield* makeTempDir("t3code-codex-shared-");
          const shadowRoot = yield* makeTempDir("t3code-codex-shadow-root-");
          const shadowHome = path.join(shadowRoot, "shadow");
          yield* writeTextFile(path.join(sharedHome, "sessions", "shared.jsonl"), "shared");
          yield* writeTextFile(path.join(shadowHome, "sessions"), "local");

          const layout = yield* resolveCodexHomeLayout(
            decodeCodexSettings({
              homePath: sharedHome,
              shadowHomePath: shadowHome,
            }),
          );

          const error = yield* materializeCodexShadowHome(layout).pipe(Effect.flip);

          expect(error).toBeInstanceOf(CodexShadowHomeEntryConflictError);
          expect(error).toMatchObject({
            sharedHomePath: sharedHome,
            effectiveHomePath: shadowHome,
            entryName: "sessions",
            linkPath: path.join(shadowHome, "sessions"),
            targetPath: path.join(sharedHome, "sessions"),
          });
          expect(error.message).toBe(
            `Cannot create Codex shadow home entry 'sessions' because '${path.join(shadowHome, "sessions")}' already exists and is not a symlink.`,
          );
        }),
    );

    it.effect.skipIf(HostProcess.Platform.defaultValue() !== "win32" && !symlinksSupported)(
      "creates shared directory links and keeps matching targets without recreating them",
      () =>
        Effect.gen(function* () {
          const fileSystem = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const sharedHome = yield* makeTempDir("t3code-codex-shared-");
          const shadowRoot = yield* makeTempDir("t3code-codex-shadow-root-");
          const shadowHome = path.join(shadowRoot, "shadow");
          const extraSharedDir = path.join(sharedHome, "custom_shared_dir");

          yield* fileSystem.makeDirectory(extraSharedDir, { recursive: true });
          yield* writeTextFile(path.join(extraSharedDir, "marker.txt"), "shared-content");
          yield* writeTextFile(path.join(shadowHome, "auth.json"), '{"shadow":true}\n');

          const layout = yield* resolveCodexHomeLayout(
            decodeCodexSettings({
              homePath: sharedHome,
              shadowHomePath: shadowHome,
            }),
          );

          yield* materializeCodexShadowHome(layout);

          const sessionsLink = path.join(shadowHome, "sessions");
          const extraLink = path.join(shadowHome, "custom_shared_dir");
          const firstSessionsTarget = yield* fileSystem.readLink(sessionsLink);
          const firstExtraTarget = yield* fileSystem.readLink(extraLink);

          expect(normalizeLinkTargetForComparison(path, sessionsLink, firstSessionsTarget)).toBe(
            normalizeLinkTargetForComparison(path, sessionsLink, path.join(sharedHome, "sessions")),
          );
          expect(normalizeLinkTargetForComparison(path, extraLink, firstExtraTarget)).toBe(
            normalizeLinkTargetForComparison(path, extraLink, extraSharedDir),
          );
          expect(yield* fileSystem.readFileString(path.join(extraLink, "marker.txt"))).toBe(
            "shared-content",
          );

          // Repeated materialization keeps matching links intact and preserves target files.
          yield* writeTextFile(path.join(sessionsLink, "rollout.json"), '{"ok":true}');
          yield* materializeCodexShadowHome(layout);

          expect(
            yield* fileSystem.readFileString(path.join(sharedHome, "sessions", "rollout.json")),
          ).toBe('{"ok":true}');
          expect(
            normalizeLinkTargetForComparison(
              path,
              sessionsLink,
              yield* fileSystem.readLink(sessionsLink),
            ),
          ).toBe(
            normalizeLinkTargetForComparison(path, sessionsLink, path.join(sharedHome, "sessions")),
          );
        }),
    );

    it.effect.skipIf(HostProcess.Platform.defaultValue() !== "win32" && !symlinksSupported)(
      "replaces a directory link pointing to another target without deleting the old target",
      () =>
        Effect.gen(function* () {
          const fileSystem = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const sharedHome = yield* makeTempDir("t3code-codex-shared-");
          const staleHome = yield* makeTempDir("t3code-codex-stale-");
          const shadowRoot = yield* makeTempDir("t3code-codex-shadow-root-");
          const shadowHome = path.join(shadowRoot, "shadow");
          const staleSessions = path.join(staleHome, "sessions");

          yield* fileSystem.makeDirectory(staleSessions, { recursive: true });
          yield* writeTextFile(path.join(staleSessions, "keep.txt"), "do-not-delete");

          const staleLayout = yield* resolveCodexHomeLayout(
            decodeCodexSettings({ homePath: staleHome, shadowHomePath: shadowHome }),
          );
          yield* materializeCodexShadowHome(staleLayout);

          const nextLayout = yield* resolveCodexHomeLayout(
            decodeCodexSettings({ homePath: sharedHome, shadowHomePath: shadowHome }),
          );
          yield* materializeCodexShadowHome(nextLayout);

          const sessionsLink = path.join(shadowHome, "sessions");
          expect(
            normalizeLinkTargetForComparison(
              path,
              sessionsLink,
              yield* fileSystem.readLink(sessionsLink),
            ),
          ).toBe(
            normalizeLinkTargetForComparison(path, sessionsLink, path.join(sharedHome, "sessions")),
          );
          expect(yield* fileSystem.readFileString(path.join(staleSessions, "keep.txt"))).toBe(
            "do-not-delete",
          );
        }),
    );

    it.effect(
      "normalizes trailing slashes and letter case when comparing Windows link targets",
      () =>
        Effect.gen(function* () {
          const path = yield* Path.Path;
          const linkPath = path.join("C:\\Users\\demo\\.codex-b", "sessions");
          const canonical = normalizeLinkTargetForComparison(
            path,
            linkPath,
            "C:\\Users\\Demo\\.codex\\sessions",
            "win32",
          );
          const withTrailingSlash = normalizeLinkTargetForComparison(
            path,
            linkPath,
            "\\\\?\\c:\\users\\demo\\.codex\\sessions\\",
            "win32",
          );
          expect(withTrailingSlash).toBe(canonical);
        }),
    );

    it.effect(
      "materializes shared directories and regular files cleanly without symlink privileges and stays idempotent",
      () =>
        Effect.gen(function* () {
          const fileSystem = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const sharedHome = yield* makeTempDir("t3code-codex-shared-");
          const shadowRoot = yield* makeTempDir("t3code-codex-shadow-root-");
          const shadowHome = path.join(shadowRoot, "shadow");

          yield* writeTextFile(path.join(sharedHome, "sessions", "session-1.json"), '{"id":1}\n');
          yield* writeTextFile(path.join(sharedHome, "config.toml"), 'model = "gpt-5.4"\n');
          yield* writeTextFile(path.join(sharedHome, "AGENTS.md"), "# Shared Agent Rules\n");
          yield* writeTextFile(path.join(sharedHome, "history.jsonl"), '{"prompt":"hi"}\n');
          yield* writeTextFile(path.join(sharedHome, "hooks.json"), '{"hooks":[]}\n');
          yield* writeTextFile(path.join(sharedHome, "auth.json"), '{"shared":true}\n');
          yield* writeTextFile(path.join(shadowHome, "auth.json"), '{"shadow":true}\n');

          const layout = yield* resolveCodexHomeLayout(
            decodeCodexSettings({
              homePath: sharedHome,
              shadowHomePath: shadowHome,
            }),
          );

          yield* materializeCodexShadowHome(layout);

          expect(
            yield* fileSystem.readFileString(path.join(shadowHome, "sessions", "session-1.json")),
          ).toBe('{"id":1}\n');
          expect(yield* fileSystem.readFileString(path.join(shadowHome, "config.toml"))).toBe(
            'model = "gpt-5.4"\n',
          );
          expect(yield* fileSystem.readFileString(path.join(shadowHome, "AGENTS.md"))).toBe(
            "# Shared Agent Rules\n",
          );
          expect(yield* fileSystem.readFileString(path.join(shadowHome, "history.jsonl"))).toBe(
            '{"prompt":"hi"}\n',
          );
          expect(yield* fileSystem.readFileString(path.join(shadowHome, "hooks.json"))).toBe(
            '{"hooks":[]}\n',
          );

          // Same-volume symlink or hard link stays live across writes and repeated setup is idempotent.
          yield* writeTextFile(path.join(sharedHome, "config.toml"), 'model = "gpt-5.4-mini"\n');
          expect(yield* fileSystem.readFileString(path.join(shadowHome, "config.toml"))).toBe(
            'model = "gpt-5.4-mini"\n',
          );

          yield* materializeCodexShadowHome(layout);

          expect(yield* fileSystem.readFileString(path.join(shadowHome, "config.toml"))).toBe(
            'model = "gpt-5.4-mini"\n',
          );
          expect(yield* fileSystem.readFileString(path.join(shadowHome, "auth.json"))).toBe(
            '{"shadow":true}\n',
          );
          expect(yield* fileSystem.readFileString(path.join(sharedHome, "auth.json"))).toBe(
            '{"shared":true}\n',
          );
        }),
    );

    it.effect("replaces stale shared file links without deleting old targets", () =>
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const staleHome = yield* makeTempDir("t3code-codex-stale-");
        const sharedHome = yield* makeTempDir("t3code-codex-shared-");
        const shadowRoot = yield* makeTempDir("t3code-codex-shadow-root-");
        const shadowHome = path.join(shadowRoot, "shadow");

        yield* writeTextFile(path.join(staleHome, "config.toml"), 'model = "old"\n');
        yield* writeTextFile(path.join(sharedHome, "config.toml"), 'model = "new"\n');
        yield* fileSystem.utimes(path.join(staleHome, "config.toml"), earlierMtime, earlierMtime);
        yield* fileSystem.utimes(path.join(sharedHome, "config.toml"), laterMtime, laterMtime);

        const staleLayout = yield* resolveCodexHomeLayout(
          decodeCodexSettings({ homePath: staleHome, shadowHomePath: shadowHome }),
        );
        yield* materializeCodexShadowHome(staleLayout);

        const nextLayout = yield* resolveCodexHomeLayout(
          decodeCodexSettings({ homePath: sharedHome, shadowHomePath: shadowHome }),
        );
        yield* materializeCodexShadowHome(nextLayout);

        expect(yield* fileSystem.readFileString(path.join(shadowHome, "config.toml"))).toBe(
          'model = "new"\n',
        );
        expect(yield* fileSystem.readFileString(path.join(staleHome, "config.toml"))).toBe(
          'model = "old"\n',
        );
      }),
    );

    it.effect.each([
      { entryName: "config.toml", replacedHome: "shadow" },
      { entryName: "hooks.json", replacedHome: "shared" },
    ] as const)(
      "keeps the newer $entryName after a replacement in the $replacedHome home",
      ({ entryName, replacedHome }) =>
        Effect.gen(function* () {
          const fileSystem = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const sharedHome = yield* makeTempDir("t3code-codex-shared-");
          const shadowHome = yield* makeTempDir("t3code-codex-shadow-");
          const otherShadowHome = yield* makeTempDir("t3code-codex-other-shadow-");
          const sharedFile = path.join(sharedHome, entryName);
          const shadowFile = path.join(shadowHome, entryName);
          const otherShadowFile = path.join(otherShadowHome, entryName);
          const layout = yield* resolveCodexHomeLayout(
            decodeCodexSettings({ homePath: sharedHome, shadowHomePath: shadowHome }),
          );
          const otherLayout = yield* resolveCodexHomeLayout(
            decodeCodexSettings({ homePath: sharedHome, shadowHomePath: otherShadowHome }),
          );
          yield* writeTextFile(sharedFile, "older contents to preserve");
          yield* fileSystem.utimes(sharedFile, earlierMtime, earlierMtime);
          yield* materializeWithWindowsFallback(layout);
          yield* materializeWithWindowsFallback(otherLayout);

          const replacedFile = replacedHome === "shadow" ? shadowFile : sharedFile;
          const replacement = `${replacedFile}.tmp`;
          yield* writeTextFile(replacement, "newer contents");
          yield* fileSystem.utimes(replacement, laterMtime, laterMtime);
          yield* fileSystem.rename(replacement, replacedFile);
          const sharedBefore = yield* Effect.promise(() =>
            NodeFSP.stat(sharedFile, { bigint: true }),
          );

          yield* materializeWithWindowsFallback(layout);
          yield* materializeWithWindowsFallback(layout);

          const sharedAfter = yield* Effect.promise(() =>
            NodeFSP.stat(sharedFile, { bigint: true }),
          );
          const shadowAfter = yield* Effect.promise(() =>
            NodeFSP.stat(shadowFile, { bigint: true }),
          );
          expect(sharedAfter.ino).toBe(sharedBefore.ino);
          expect(shadowAfter.ino).toBe(sharedAfter.ino);
          expect(yield* fileSystem.readFileString(sharedFile)).toBe("newer contents");
          expect(yield* fileSystem.readFileString(shadowFile)).toBe("newer contents");

          const olderHome = replacedHome === "shadow" ? sharedHome : shadowHome;
          const backups = (yield* fileSystem.readDirectory(olderHome)).filter((name) =>
            name.startsWith(`${entryName}.orphaned-`),
          );
          expect(backups).toHaveLength(1);
          expect(yield* fileSystem.readFileString(path.join(olderHome, backups[0]!))).toBe(
            "older contents to preserve",
          );
          const otherHome = replacedHome === "shadow" ? shadowHome : sharedHome;
          expect(yield* fileSystem.exists(path.join(otherHome, backups[0]!))).toBe(false);

          if (replacedHome === "shadow") {
            const otherShadow = yield* Effect.promise(() =>
              NodeFSP.stat(otherShadowFile, { bigint: true }),
            );
            expect(otherShadow.ino).toBe(sharedAfter.ino);
            expect(yield* fileSystem.readFileString(otherShadowFile)).toBe("newer contents");
          }
        }),
    );

    it.effect("relinks identical shared contents and keeps auth files private", () =>
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const sharedHome = yield* makeTempDir("t3code-codex-shared-");
        const shadowHome = yield* makeTempDir("t3code-codex-shadow-");
        const sharedFile = path.join(sharedHome, "AGENTS.md");
        const shadowFile = path.join(shadowHome, "AGENTS.md");
        const sharedAuth = path.join(sharedHome, "auth.json");
        const shadowAuth = path.join(shadowHome, "auth.json");
        const layout = yield* resolveCodexHomeLayout(
          decodeCodexSettings({ homePath: sharedHome, shadowHomePath: shadowHome }),
        );
        yield* writeTextFile(sharedFile, "shared instructions");
        yield* writeTextFile(sharedAuth, '{"shared":true}');
        yield* writeTextFile(shadowAuth, '{"shadow":true}');
        yield* materializeWithWindowsFallback(layout);
        const replacement = `${shadowFile}.tmp`;
        yield* writeTextFile(replacement, "shared instructions");
        yield* fileSystem.rename(replacement, shadowFile);

        yield* materializeWithWindowsFallback(layout);

        const shared = yield* Effect.promise(() => NodeFSP.stat(sharedFile, { bigint: true }));
        const shadow = yield* Effect.promise(() => NodeFSP.stat(shadowFile, { bigint: true }));
        expect(shadow.ino).toBe(shared.ino);
        expect(yield* fileSystem.readFileString(sharedAuth)).toBe('{"shared":true}');
        expect(yield* fileSystem.readFileString(shadowAuth)).toBe('{"shadow":true}');
        for (const home of [sharedHome, shadowHome]) {
          expect(
            (yield* fileSystem.readDirectory(home)).some((name) => name.includes(".orphaned-")),
          ).toBe(false);
        }
      }),
    );

    it.effect("keeps unchanged cross-volume copies and only copies changed content", () =>
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const sharedHome = yield* makeTempDir("t3code-codex-shared-");
        const shadowHome = yield* makeTempDir("t3code-codex-shadow-");
        const sharedFile = path.join(sharedHome, "AGENTS.md");
        const shadowFile = path.join(shadowHome, "AGENTS.md");
        const layout = yield* resolveCodexHomeLayout(
          decodeCodexSettings({ homePath: sharedHome, shadowHomePath: shadowHome }),
        );
        yield* writeTextFile(sharedFile, "old instructions");
        yield* fileSystem.utimes(sharedFile, earlierMtime, earlierMtime);
        yield* writeTextFile(path.join(sharedHome, "config.toml.bak"), "old backup");
        yield* writeTextFile(path.join(sharedHome, "sandbox.audit.log"), "old log");
        const native = yield* Effect.promise(() =>
          vi.importActual<typeof NodeFSP>("node:fs/promises"),
        );
        const stat = vi.mocked(NodeFSP.stat);
        const lstat = vi.mocked(NodeFSP.lstat);
        const copyFile = vi.mocked(NodeFSP.copyFile);
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            stat.mockReset().mockImplementation(native.stat);
            lstat.mockReset().mockImplementation(native.lstat);
          }),
        );
        stat.mockImplementation((file, options) =>
          native.stat(file, options).then((info) => {
            if (file === shadowHome)
              info.dev = typeof info.dev === "bigint" ? info.dev + 1n : info.dev + 1;
            return info;
          }),
        );
        lstat.mockImplementation((file, options) =>
          native.lstat(file, options).then((info) => {
            if (file === shadowFile)
              info.dev = typeof info.dev === "bigint" ? info.dev + 1n : info.dev + 1;
            return info;
          }),
        );
        let hardLinkAttempts = 0;
        const materialize = materializeWithWindowsFallback(layout, false, () => {
          hardLinkAttempts++;
        });
        copyFile.mockClear();

        yield* materialize;
        yield* materialize;
        expect(yield* fileSystem.readFileString(shadowFile)).toBe("old instructions");
        expect(copyFile).toHaveBeenCalledTimes(1);
        expect(hardLinkAttempts).toBe(0);
        expect(yield* fileSystem.exists(path.join(shadowHome, "config.toml.bak"))).toBe(false);
        expect(yield* fileSystem.exists(path.join(shadowHome, "sandbox.audit.log"))).toBe(false);

        yield* writeTextFile(sharedFile, "new instructions");
        yield* fileSystem.utimes(sharedFile, laterMtime, laterMtime);
        yield* materialize;
        yield* materialize;
        expect(yield* fileSystem.readFileString(shadowFile)).toBe("new instructions");
        expect(hardLinkAttempts).toBe(0);
        expect(copyFile).toHaveBeenCalledTimes(2);
        expect(
          (yield* fileSystem.readDirectory(shadowHome)).filter((name) =>
            name.includes(".orphaned-"),
          ),
        ).toHaveLength(1);
      }),
    );

    it.effect.each(["shared", "shadow"] as const)(
      "syncs the newer %s copy when file links cannot be created",
      (newerHome) =>
        Effect.gen(function* () {
          const fileSystem = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const sharedHome = yield* makeTempDir("t3code-codex-shared-");
          const shadowHome = yield* makeTempDir("t3code-codex-shadow-");
          const sharedFile = path.join(sharedHome, "history.jsonl");
          const shadowFile = path.join(shadowHome, "history.jsonl");
          const layout = yield* resolveCodexHomeLayout(
            decodeCodexSettings({ homePath: sharedHome, shadowHomePath: shadowHome }),
          );
          yield* writeTextFile(sharedFile, "older history");
          yield* fileSystem.utimes(sharedFile, earlierMtime, earlierMtime);
          yield* materializeWithWindowsFallback(layout, false);

          const newer = newerHome === "shared" ? sharedFile : shadowFile;
          const olderHome = newerHome === "shared" ? shadowHome : sharedHome;
          yield* writeTextFile(newer, "newer history");
          yield* fileSystem.utimes(newer, laterMtime, laterMtime);

          yield* materializeWithWindowsFallback(layout, false);

          const shared = yield* Effect.promise(() => NodeFSP.stat(sharedFile, { bigint: true }));
          const shadow = yield* Effect.promise(() => NodeFSP.stat(shadowFile, { bigint: true }));
          expect(shadow.ino).not.toBe(shared.ino);
          expect(shared.mtimeMs).toBe(BigInt(laterMtime) * 1_000n);
          expect(shadow.mtimeMs).toBe(shared.mtimeMs);
          expect(yield* fileSystem.readFileString(sharedFile)).toBe("newer history");
          expect(yield* fileSystem.readFileString(shadowFile)).toBe("newer history");
          const backups = (yield* fileSystem.readDirectory(olderHome)).filter((name) =>
            name.startsWith("history.jsonl.orphaned-"),
          );
          expect(backups).toHaveLength(1);
          expect(yield* fileSystem.readFileString(path.join(olderHome, backups[0]!))).toBe(
            "older history",
          );
        }),
    );
  });
});
