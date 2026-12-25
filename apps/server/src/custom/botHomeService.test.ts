// @effect-diagnostics nodeBuiltinImport:off - temporary native filesystem fixtures.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { expect, it } from "@effect/vitest";
import { vi } from "vite-plus/test";
import { ServerConfig } from "../config.ts";
import * as Home from "./botHomeService.ts";

vi.mock("node:fs/promises", { spy: true });

function run<A, E>(
  use: (service: Home.BotHomeService["Service"], dir: string) => Effect.Effect<A, E>,
) {
  return Effect.acquireRelease(
    Effect.promise(() => NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "stardust-bots-test-"))),
    (path) => Effect.promise(() => NodeFSP.rm(path, { force: true, recursive: true })),
  ).pipe(
    Effect.flatMap((stateDir) =>
      Effect.flatMap(Home.BotHomeService, (service) => use(service, stateDir)).pipe(
        Effect.provide(
          Home.layer.pipe(
            Layer.provide(Layer.succeed(ServerConfig, { stateDir } as ServerConfig["Service"])),
          ),
        ),
      ),
    ),
  );
}

it.effect("appends soul and topic edits without dropping prior text", () =>
  run((homes) =>
    Effect.gen(function* () {
      const bot = yield* homes.upsert("writer", { name: "Writer" });
      yield* homes.writeSoul(bot.id, "Original soul\n");
      yield* homes.writeTopic(bot.id, "notes", "Original note");
      yield* homes.writeSoul(bot.id, "First soul addition", "append");
      yield* homes.writeTopic(bot.id, "notes", "First note addition", "append");
      yield* homes.writeSoul(bot.id, "Second soul addition", "append");
      const updated = yield* homes.writeTopic(bot.id, "notes", "Second note addition", "append");
      expect(updated.soul).toBe("Original soul\nFirst soul addition\nSecond soul addition");
      expect(updated.memoryTopics).toEqual([
        { topic: "notes", content: "Original note\nFirst note addition\nSecond note addition" },
      ]);
    }),
  ),
);

it.effect("sanitizes work item choices and records trusted comment authors", () =>
  run((homes) =>
    Effect.gen(function* () {
      const bot = yield* homes.upsert("writer", { name: "Writer" });
      const created = yield* homes.createItem(bot.id, {
        title: "Choose",
        kind: "question",
        status: "open",
        options: [" Yes ", "", "No", "Yes"],
        sourceUrl: " https://example.test/source ",
      });
      const [item] = created.items;
      expect(item).toMatchObject({
        kind: "question",
        options: ["Yes", "No"],
        sourceUrl: "https://example.test/source",
      });
      const updated = yield* homes.patchItem(bot.id, item!.id, {
        status: "done",
        comment: { text: "Yes", author: "Reviewer" },
      });
      expect(updated.items[0]).toMatchObject({
        status: "done",
        comments: [{ text: "Yes", author: "Reviewer" }],
      });
      expect(
        yield* homes
          .createItem(bot.id, { title: "Broken", sourceUrl: "javascript:alert(1)" })
          .pipe(Effect.flip),
      ).toMatchObject({ code: "invalid" });
    }),
  ),
);

it.effect(
  "seeds a template, keeps folders unique, syncs skill copies and persists memory and guides",
  () =>
    run((homes, dir) =>
      Effect.gen(function* () {
        const bot = yield* homes.upsert("review", {
          templateId: "pr-review",
          threadId: "thread-a",
        });
        const second = yield* homes.upsert("review2", { templateId: "pr-review" });
        expect(bot.homeDir).toBe(
          NodePath.join(
            yield* Effect.promise(() => NodeFSP.realpath(dir)),
            "bots",
            "pull-request-review",
          ),
        );
        expect(second.slug).toBe(bot.slug + "-2");
        expect(bot.skills.map(({ name }) => name)).toEqual(["pr-review-checklist"]);
        yield* homes.upsert(bot.id, { name: "Review partner" });
        yield* homes.writeSoul(bot.id, "# Review partner\n\nReviews changes carefully.");
        yield* homes.writeMemory(bot.id, { content: "# Memory\n- Choose tea\n" });
        yield* Effect.all(
          [
            homes.writeMemory(bot.id, { fact: "Choose coffee" }),
            homes.writeMemory(bot.id, { fact: "Choose coffee" }),
            homes.writeMemory(bot.id, { fact: "Choose water" }),
          ],
          { concurrency: "unbounded" },
        );
        yield* homes.writeTopic(bot.id, "notes", "First");
        yield* homes.writeTopic(bot.id, "notes", "Second");
        yield* homes.writeSkill(bot.id, "custom-skill", "# Instructions");
        const read = yield* homes.get(bot.id);
        expect(read.description).toBe("Reviews changes carefully.");
        expect(yield* homes.contextByThread("thread-a")).toMatchObject({
          homeDir: bot.homeDir,
          skills: [{ name: "custom-skill" }, { name: "pr-review-checklist" }],
          soul: read.soul,
          memory: read.memory,
        });
        expect(read.memory.match(/Choose coffee/gu)).toHaveLength(1);
        expect(read.memory).toContain("Choose water");
        expect(read.memoryTopics).toEqual([{ topic: "notes", content: "Second" }]);
        for (const parts of [["skills"], [".agents", "skills"], [".claude", "skills"]]) {
          const path = NodePath.join(bot.homeDir, ...parts, "custom-skill", "SKILL.md");
          expect(yield* Effect.promise(() => NodeFSP.readFile(path, "utf8"))).toBe(
            "# Instructions",
          );
        }
        for (const name of ["AGENTS.md", "CLAUDE.md"]) {
          const guide = yield* Effect.promise(() =>
            NodeFSP.readFile(NodePath.join(bot.homeDir, name), "utf8"),
          );
          expect(guide).toContain("# Review partner");
          expect(guide).toContain("SOUL.md");
          expect(guide).toContain("MEMORY.md");
        }
        expect((yield* homes.forgetFact(bot.id, { fact: "Choose tea" })).memory).not.toContain(
          "Choose tea",
        );
        expect((yield* homes.forgetFact(bot.id, { keyword: "COFFEE" })).memory).not.toContain(
          "Choose coffee",
        );
        expect((yield* homes.writeTopic(bot.id, "notes", null)).memoryTopics).toEqual([]);
        expect(
          (yield* homes.writeSkill(bot.id, "custom-skill", null)).skills.map(({ name }) => name),
        ).toEqual(["pr-review-checklist"]);
        expect(yield* homes.list()).toHaveLength(2);
      }),
    ),
);

it.effect("migrates existing assistants once, publishes changes and keeps deletion effective", () =>
  run((homes) =>
    Effect.scoped(
      Effect.gen(function* () {
        const assistant = {
          name: "Existing",
          profile: {
            kind: "assistant" as const,
            role: "Research",
            instructions: "Find sources",
            references: "Book",
            rules: "Use citations",
          },
        };
        const updates = yield* homes.subscribe;
        const snapshots = yield* Effect.all(
          [homes.byThread("legacy", assistant), homes.byThread("legacy", assistant)],
          { concurrency: "unbounded" },
        );
        const first = snapshots[0]!;
        expect(snapshots[1]?.id).toBe(first.id);
        expect(first.soul).toContain("Find sources");
        expect(first.soul).toContain("Book");
        expect(first.soul).toContain("Use citations");
        expect(yield* Stream.runHead(updates)).toMatchObject({
          value: { botId: first.id, kind: "home" },
        });
        yield* homes.upsert(first.id, { threadId: "rebound" });
        expect(yield* homes.byThread("legacy")).toBeNull();
        expect(yield* homes.byThread("rebound")).toMatchObject({ id: first.id });
        yield* homes.remove(first.id);
        expect(yield* homes.byThread("rebound", assistant)).toBeNull();
        expect(yield* homes.list()).toEqual([]);
      }),
    ),
  ),
);

it.effect("rejects invalid paths and image data, and keeps work items and owner decisions", () =>
  run((homes, dir) =>
    Effect.gen(function* () {
      const bot = yield* homes.upsert("items", { name: "Items" });
      const owner = yield* homes.upsert("bot-owner", { name: "Other" });
      const refused = yield* Effect.flip(homes.writeSkill(bot.id, "../outside", "data"));
      expect(refused.code).toBe("invalid");
      const outside = NodePath.join(dir, "outside");
      yield* Effect.promise(async () => {
        await NodeFSP.mkdir(outside);
        await NodeFSP.symlink(
          outside,
          NodePath.join(bot.homeDir, "skills", "redirect"),
          "junction",
        );
      });
      expect((yield* Effect.flip(homes.writeSkill(bot.id, "redirect", "data"))).code).toBe(
        "storage",
      );
      expect(yield* Effect.promise(() => NodeFSP.readdir(outside))).toEqual([]);
      const data = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      expect(
        (yield* Effect.flip(homes.setAvatar(bot.id, { bytes: data, mime: "image/gif" }))).code,
      ).toBe("invalid");
      expect((yield* homes.setAvatar(bot.id, { bytes: data, mime: "image/png" })).avatar).toBe(
        "custom",
      );
      expect((yield* homes.getAvatar(bot.id)).bytes).toEqual(data);
      const created = yield* homes.createItem(bot.id, { title: "Decide", status: "needs_you" });
      const item = created.items[0]!;
      expect(created.needsYouCount).toBe(1);
      const updated = yield* homes.patchItem(bot.id, item.id, {
        status: "in_progress",
        title: "Ship",
        threadId: "child",
        details: "Confirmed",
        assignee: owner.id,
        comment: { kind: "decision", text: "Proceed" },
      });
      expect(updated.items[0]).toMatchObject({
        status: "in_progress",
        title: "Ship",
        threadId: "child",
        details: "Confirmed",
        assignee: owner.id,
        comments: [{ kind: "decision", text: "Proceed", author: "owner" }],
      });
      expect(updated.needsYouCount).toBe(0);
      expect(
        (yield* homes.patchItem(bot.id, item.id, { status: "closed", assignee: "owner" }))
          .itemCounts.closed,
      ).toBe(1);
      expect((yield* homes.removeItem(bot.id, item.id)).items).toEqual([]);
    }),
  ),
);

it.effect(
  "serves repeated list, get, context and run reads from write-through cache without re-reading disk",
  () =>
    run((homes) =>
      Effect.gen(function* () {
        const bot = yield* homes.upsert("cached-bot", {
          name: "Cached",
          threadId: "cached-thread",
        });
        yield* homes.writeSoul(bot.id, "# Cached\n\nFast reads.");
        yield* homes.createItem(bot.id, { title: "Check cache", status: "needs_you" });
        yield* homes.recordRunStart(bot.id, {
          id: "run-cache-1",
          title: "Nightly",
          trigger: "manual",
        });

        const openMock = vi.mocked(NodeFSP.open);
        const readdirMock = vi.mocked(NodeFSP.readdir);
        openMock.mockClear();
        readdirMock.mockClear();
        expect(yield* homes.list()).toMatchObject([
          { id: bot.id, description: "Fast reads.", needsYouCount: 1 },
        ]);
        expect((yield* homes.get(bot.id)).soul).toContain("Fast reads.");
        expect((yield* homes.byThread("cached-thread"))?.id).toBe(bot.id);
        expect((yield* homes.contextByThread("cached-thread"))?.soul).toContain("Fast reads.");
        expect((yield* homes.listRuns(bot.id)).runs.map((r) => r.id)).toEqual(["run-cache-1"]);
        expect(openMock).not.toHaveBeenCalled();
        expect(readdirMock).not.toHaveBeenCalled();

        // Subsequent mutation writes through immediately and keeps cache coherent.
        yield* homes.writeSoul(bot.id, "# Cached\n\nUpdated description.");
        const listAfter = yield* homes.list();
        expect(listAfter[0]?.description).toBe("Updated description.");
        yield* homes.remove(bot.id);
        expect(yield* homes.list()).toEqual([]);
        expect(yield* homes.byThread("cached-thread")).toBeNull();
      }),
    ),
);
