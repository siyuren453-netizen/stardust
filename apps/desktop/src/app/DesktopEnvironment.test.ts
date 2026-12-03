import * as NodePath from "@effect/platform-node/NodePath";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as DesktopEnvironment from "./DesktopEnvironment.ts";
import * as DesktopConfig from "./DesktopConfig.ts";

const defaultInput = {
  dirname: "/repo/apps/desktop/dist-electron",
  homeDirectory: "/Users/alice",
  platform: "darwin",
  processArch: "arm64",
  appVersion: "0.0.22",
  appPath: "/Applications/T3 Code.app/Contents/Resources/app.asar",
  isPackaged: false,
  resourcesPath: "/Applications/T3 Code.app/Contents/Resources",
  runningUnderArm64Translation: false,
} satisfies DesktopEnvironment.MakeDesktopEnvironmentInput;

const layerEnvironment = (
  overrides: Partial<DesktopEnvironment.MakeDesktopEnvironmentInput> = {},
  env: Record<string, string | undefined> = {},
) =>
  DesktopEnvironment.layer({
    ...defaultInput,
    ...overrides,
  }).pipe(
    Layer.provide(
      Layer.mergeAll(NodeServices.layer, NodePath.layerPosix, DesktopConfig.layerTest(env)),
    ),
  );

const makeEnvironment = (
  overrides: Partial<DesktopEnvironment.MakeDesktopEnvironmentInput> = {},
  env: Record<string, string | undefined> = {},
) => DesktopEnvironment.DesktopEnvironment.pipe(Effect.provide(layerEnvironment(overrides, env)));

describe("DesktopEnvironment", () => {
  it.effect("uses the packaged Windows server sidecar as the backend root", () =>
    Effect.gen(function* () {
      const environment = yield* makeEnvironment({
        platform: "win32",
        isPackaged: true,
        appPath: "/install/resources/app.asar",
        resourcesPath: "/install/resources",
      });

      assert.equal(environment.appRoot, "/install/resources/app.asar");
      assert.equal(environment.serverRoot, "/install/resources/server.asar");
      assert.equal(
        environment.backendEntryPath,
        "/install/resources/server.asar/apps/server/dist/bin.mjs",
      );
      assert.equal(
        environment.clientAssetsDir,
        "/install/resources/server.asar/apps/server/dist/client",
      );
    }),
  );

  it.effect("keeps implicit development state separate from production state", () =>
    Effect.gen(function* () {
      const development = yield* makeEnvironment(
        {},
        { VITE_DEV_SERVER_URL: "http://localhost:5173" },
      );
      const production = yield* makeEnvironment();
      const explicitHome = yield* makeEnvironment({}, { T3CODE_HOME: "/custom/home" });

      assert.equal(development.stateDir, "/Users/alice/.stardust-custom/dev");
      assert.equal(production.stateDir, "/Users/alice/.stardust-custom/userdata");
      assert.equal(explicitHome.stateDir, "/custom/home/userdata");
      assert.equal(
        production.legacyStateDir._tag === "Some" && production.legacyStateDir.value,
        "/Users/alice/.t3/userdata",
      );
    }),
  );

  it.effect("honors an explicit server home without migrating into it", () =>
    Effect.gen(function* () {
      const explicit = yield* makeEnvironment({}, { T3CODE_HOME: "/custom-home" });
      assert.equal(explicit.stateDir, "/custom-home/userdata");
      assert.equal(explicit.legacyStateDir._tag, "None");
    }),
  );

  it.effect("uses the custom Windows brand identity", () =>
    Effect.gen(function* () {
      const packaged = yield* makeEnvironment({ platform: "win32", isPackaged: true });
      const development = yield* makeEnvironment({ platform: "win32", isPackaged: false });

      assert.equal(packaged.displayName, "微光");
      assert.equal(packaged.appUserModelId, "com.siyuren.stardust.custom");
      assert.equal(development.appUserModelId, "com.siyuren.stardust.custom.dev");
    }),
  );

  it.effect(
    "ignores host T3CODE_HOME when packaged and honors STARDUST_CUSTOM_HOME with precedence",
    () =>
      Effect.gen(function* () {
        const packagedWithHostT3Home = yield* makeEnvironment(
          { isPackaged: true },
          { T3CODE_HOME: "/host/original-stardust" },
        );
        const packagedWithCustomHome = yield* makeEnvironment(
          { isPackaged: true },
          {
            T3CODE_HOME: "/host/original-stardust",
            STARDUST_CUSTOM_HOME: "/isolated/custom-home",
          },
        );
        const unpackagedPrecedence = yield* makeEnvironment(
          { isPackaged: false },
          {
            T3CODE_HOME: "/host/original-stardust",
            STARDUST_CUSTOM_HOME: "/isolated/dev-custom",
          },
        );
        const unpackagedFallback = yield* makeEnvironment(
          { isPackaged: false },
          {
            T3CODE_HOME: "/host/dev-t3",
            STARDUST_CUSTOM_HOME: "   ",
          },
        );

        assert.equal(packagedWithHostT3Home.baseDir, "/Users/alice/.stardust-custom");
        assert.equal(packagedWithHostT3Home.stateDir, "/Users/alice/.stardust-custom/userdata");
        assert.equal(packagedWithCustomHome.baseDir, "/isolated/custom-home");
        assert.equal(packagedWithCustomHome.stateDir, "/isolated/custom-home/userdata");
        assert.equal(unpackagedPrecedence.baseDir, "/isolated/dev-custom");
        assert.equal(unpackagedPrecedence.stateDir, "/isolated/dev-custom/userdata");
        assert.equal(unpackagedFallback.baseDir, "/host/dev-t3");
        assert.equal(unpackagedFallback.stateDir, "/host/dev-t3/userdata");
      }),
  );
});
