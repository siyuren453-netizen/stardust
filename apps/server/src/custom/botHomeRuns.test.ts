// @effect-diagnostics nodeBuiltinImport:off - temporary on-disk Bot home fixture.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { ServerConfig } from "../config.ts";
import { BotHomeService, layer } from "./botHomeService.ts";

it.effect("publishes run changes, survives reload, and keeps only the newest 100 records", () =>
  Effect.gen(function* () {
    const stateDir = yield* Effect.acquireRelease(
      Effect.promise(() => NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "stardust-bot-runs-"))),
      (dir) => Effect.promise(() => NodeFSP.rm(dir, { recursive: true, force: true })),
    );
    const storage = layer.pipe(
      Layer.provide(Layer.succeed(ServerConfig, { stateDir } as ServerConfig["Service"])),
    );
    const older = "2026-12-01T00:00:00.000Z";
    const newer = "2026-12-02T00:00:00.000Z";
    yield* Effect.gen(function* () {
      const homes = yield* BotHomeService;
      const bot = yield* homes.upsert("bot", { name: "Reviewer", threadId: "root" });
      expect(yield* homes.listRuns(bot.id)).toEqual({ runs: [], tree: [], nextOffset: null });
      const changes = yield* homes.subscribe;
      yield* Effect.forEach(
        Array.from({ length: 101 }, (_, index) => index),
        (index) =>
          homes.recordRunStart(bot.id, {
            id: String(index),
            title: `Scheduled ${index}`,
            trigger: "schedule",
            scheduleId: "job",
            startedAt: older,
          }),
        { concurrency: 4, discard: true },
      );
      const parent = yield* homes.recordRunStart(bot.id, {
        id: "parent",
        title: "Review",
        trigger: "delegated",
        threadId: "review",
        parentThreadId: "root",
        startedAt: newer,
      });
      yield* homes.recordRunStart(bot.id, {
        id: "child",
        title: "Check",
        trigger: "delegated",
        threadId: "check",
        parentThreadId: "review",
        startedAt: newer,
      });
      expect(
        yield* homes.recordRunStart(bot.id, {
          id: parent.id,
          trigger: "manual",
          title: "Duplicate",
        }),
      ).toEqual(parent);
      const done = yield* homes.recordRunFinish(bot.id, parent.id, {
        status: "completed",
        finishedAt: newer,
        summary: "Reviewed",
      });
      expect(yield* homes.recordRunFinish(bot.id, parent.id, { status: "failed" })).toEqual(done);
      expect(yield* changes.pipe(Stream.take(1), Stream.runCollect)).toEqual([
        { botId: bot.id, kind: "runs" },
      ]);
    }).pipe(Effect.provide(storage));
    yield* Effect.gen(function* () {
      const homes = yield* BotHomeService;
      const page = yield* homes.listRuns("bot", 0, 2);
      expect(page.runs.map((run) => [run.id, run.status])).toEqual([
        ["child", "running"],
        ["parent", "completed"],
      ]);
      expect(page.nextOffset).toBe(2);
      expect(page.tree).toEqual([
        {
          threadId: "review",
          parentThreadId: "root",
          title: "Review",
          children: [{ threadId: "check", parentThreadId: "review", title: "Check", children: [] }],
        },
      ]);
      expect((yield* homes.listRuns("bot")).runs).toHaveLength(100);
      expect(yield* homes.clearOldRuns("bot", "2026-12-03T00:00:00.000Z")).toBe(1);
      expect((yield* homes.listRuns("bot")).runs).toHaveLength(99);
    }).pipe(Effect.provide(storage));
  }),
);
