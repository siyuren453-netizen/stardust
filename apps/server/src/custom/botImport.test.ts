// @effect-diagnostics nodeBuiltinImport:off -- Temporary filesystem fixtures for import validation.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { vi } from "vite-plus/test";

import { ServerConfig } from "../config.ts";
import * as Home from "./botHomeService.ts";
import * as Import from "./botImportService.ts";

it.effect("only previews and imports discovered assistants, including canonical path aliases", () =>
  Effect.gen(function* () {
    const dir = yield* Effect.acquireRelease(
      Effect.promise(() => NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "bot-import-test-"))),
      (dir) => Effect.promise(() => NodeFSP.rm(dir, { recursive: true, force: true })),
    );
    const source = NodePath.join(dir, "openclaw");
    const workspace = NodePath.join(source, "workspace");
    const unrelated = NodePath.join(dir, "unrelated");
    yield* Effect.promise(async () => {
      await NodeFSP.mkdir(workspace, { recursive: true });
      await NodeFSP.mkdir(unrelated);
      await NodeFSP.writeFile(NodePath.join(workspace, "SOUL.md"), "# Allowed");
      await NodeFSP.writeFile(NodePath.join(unrelated, "SOUL.md"), "# Private");
    });
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        vi.stubEnv("OPENCLAW_STATE_DIR", source);
      }),
      () =>
        Effect.sync(() => {
          vi.unstubAllEnvs();
        }),
    );
    const layer = Import.layer.pipe(
      Layer.provide(Home.layer),
      Layer.provide(
        Layer.succeed(ServerConfig, {
          stateDir: NodePath.join(dir, "state"),
        } as ServerConfig["Service"]),
      ),
    );
    yield* Effect.gen(function* () {
      const service = yield* Import.BotImportService;
      expect(
        (yield* service.listSources())
          .flatMap(({ bots }) => bots)
          .some(({ path }) => path === workspace),
      ).toBe(true);
      const canonical = yield* Effect.promise(() => NodeFSP.realpath(workspace));
      expect((yield* service.previewImport(workspace)).sourcePath).toBe(canonical);
      expect((yield* service.executeImport({ sourcePath: canonical })).soul).toBe("# Allowed");
      for (const path of [unrelated, NodePath.join(dir, "missing")]) {
        expect((yield* service.previewImport(path).pipe(Effect.flip)).code).toBe("invalid");
        expect((yield* service.executeImport({ sourcePath: path }).pipe(Effect.flip)).code).toBe(
          "invalid",
        );
      }
    }).pipe(Effect.provide(layer));
  }),
);
