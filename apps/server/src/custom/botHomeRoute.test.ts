// @effect-diagnostics nodeBuiltinImport:off - temporary native filesystem fixtures.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSessionId,
  ProjectId,
  ThreadId,
  type OrchestrationV2AppThread,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts";
import type { BotHomeSnapshot, BotImportSource } from "@t3tools/shared/custom/orca-bot-types";
import * as Effect from "effect/Effect";
import * as Context from "effect/Context";
import * as Layer from "effect/Layer";
import { HttpRouter } from "effect/http";
import { expect, it, vi } from "vite-plus/test";

import * as Auth from "../auth/EnvironmentAuth.ts";
import { ServerConfig } from "../config.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import {
  ThreadManagementService,
  type ThreadManagementSendResult,
} from "../orchestration-v2/ThreadManagementService.ts";
import * as Routes from "./botHomeRoute.ts";
import * as Homes from "./botHomeService.ts";
import * as Imports from "./botImportService.ts";
import * as BodyLimit from "./customJsonBodyLimit.ts";
import { API_MAX_BODY_BYTES } from "../http.ts";

const base = "http://localhost/api/custom/bots";

async function withApp(use: (app: ReturnType<typeof browser>, temp: string) => Promise<void>) {
  const temp = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "stardust-bot-routes-"));
  const app = browser(NodePath.join(temp, "state"));
  try {
    await use(app, temp);
  } finally {
    await app.dispose();
    await NodeFSP.rm(temp, { force: true, recursive: true });
  }
}

function browser(stateDir: string) {
  const dispatch = vi.fn<ThreadManagementService["Service"]["dispatch"]>(() =>
    Effect.succeed({ sequence: 1, storedEvents: [] }),
  );
  const sendToThread = vi.fn<ThreadManagementService["Service"]["sendToThread"]>(() =>
    Effect.succeed({ delivery: "queued" } as ThreadManagementSendResult),
  );
  const auth = Layer.mock(Auth.EnvironmentAuth)({
    authenticateHttpRequest: (request) => {
      const access = request.headers["authorization"];
      return access === undefined
        ? Effect.fail(new Auth.ServerAuthMissingCredentialError())
        : Effect.succeed({
            sessionId: AuthSessionId.make("bot-route-test"),
            subject: "owner",
            method: "bearer-access-token",
            scopes:
              access === "write"
                ? [AuthOrchestrationReadScope, AuthOrchestrationOperateScope]
                : access === "read"
                  ? [AuthOrchestrationReadScope]
                  : [],
          });
    },
  });
  const services = Imports.layer.pipe(
    Layer.provideMerge(Homes.layer),
    Layer.provide(Layer.succeed(ServerConfig, { stateDir } as ServerConfig["Service"])),
  );
  const projections = Layer.mock(ProjectionStore.ProjectionStoreV2)({
    findThread: (id) => {
      if (id === "legacy-child")
        return Effect.succeed({
          id,
          assistantConversationOf: ThreadId.make("legacy-root"),
        } as OrchestrationV2AppThread);
      if (id === "legacy-root")
        return Effect.succeed({
          id,
          title: "Legacy assistant",
          assistantProfile: { kind: "assistant", role: "Reviewer", instructions: "Check changes" },
        } as OrchestrationV2AppThread);
      return Effect.succeed(null);
    },
  });
  const app = HttpRouter.toWebHandler(
    Routes.layer.pipe(
      Layer.provide(BodyLimit.layer),
      HttpRouter.provideRequest(
        Layer.mergeAll(
          auth,
          services,
          projections,
          NodeServices.layer,
          Layer.mock(ThreadManagementService)({
            dispatch,
            sendToThread,
            getThreadShell: (id) =>
              Effect.succeed(
                id === "manual-root"
                  ? ({
                      id,
                      projectId: ProjectId.make("manual-project"),
                      runtimeMode: "auto-accept-edits",
                      interactionMode: "default",
                      branch: null,
                      worktreePath: null,
                    } as OrchestrationV2ThreadShell)
                  : null,
              ),
          }),
        ),
      ),
    ),
    { disableLogger: true },
  );
  const send = (
    path: string,
    method = "GET",
    value?: unknown,
    auth = "write",
    mime = "application/json",
  ) =>
    app.handler(
      new Request(base + path, {
        method,
        headers: { ...(auth ? { authorization: auth } : {}), "content-type": mime },
        ...(value !== undefined
          ? { body: value instanceof Uint8Array ? Buffer.from(value) : JSON.stringify(value) }
          : {}),
      }),
      Context.empty(),
    );
  return { send, dispatch, sendToThread, dispose: app.dispose };
}

it("serves the bot, memory, skill, avatar and item routes with scoped access and bounded bodies", () =>
  withApp(async ({ send }) => {
    expect((await send("", "GET", undefined, "")).status).toBe(401);
    expect((await send("", "GET", undefined, "empty")).status).toBe(403);
    expect((await send("/bot-a", "PUT", { name: "Blocked" }, "read")).status).toBe(403);
    expect((await send("/import/sources", "GET", undefined, "read")).status).toBe(403);
    expect(
      (await send("/bot-a", "PUT", { templateId: "pr-review", threadId: "linked" })).status,
    ).toBe(200);
    expect(await (await send("/by-thread/linked", "GET", undefined, "read")).json()).toMatchObject({
      bot: { id: "bot-a", threadId: "linked", skills: [{ name: "pr-review-checklist" }] },
    });
    expect(await (await send("/by-thread/absent")).json()).toEqual({ ok: true, bot: null });
    const linked = await (await send("/by-thread/legacy-child")).json();
    expect(linked).toMatchObject({
      bot: {
        threadId: "legacy-root",
        name: "Legacy assistant",
        soul: expect.stringContaining("Check changes"),
      },
    });
    expect(await (await send("/by-thread/legacy-root")).json()).toEqual(linked);
    expect((await send("/bot-b", "PUT", { name: "Other", threadId: "linked" })).status).toBe(409);
    expect((await send("/bot-a/soul", "PUT", { content: 10 })).status).toBe(400);
    expect(
      (await send("/bot-a/soul", "PUT", { content: "x".repeat(API_MAX_BODY_BYTES) })).status,
    ).toBe(413);
    expect(
      await (await send("/bot-a/soul", "PUT", { content: "# Bot\n\nNew description" })).json(),
    ).toMatchObject({ bot: { description: "New description" } });
    expect((await send("/bot-a/memory", "PUT", { content: "# Memory" })).status).toBe(200);
    expect((await send("/bot-a/memory", "PUT", { fact: "Remember the file" })).status).toBe(200);
    expect(
      await (await send("/bot-a/memory/forget", "POST", { keyword: "file" })).json(),
    ).toMatchObject({ bot: { memory: "# Memory\n\n" } });
    expect(
      (await send("/bot-a/memory/topics/%2e%2e%2foutside", "PUT", { content: "no" })).status,
    ).toBe(400);
    expect((await send("/bot-a/memory/topics/today", "PUT", { content: "Today" })).status).toBe(
      200,
    );
    expect((await send("/bot-a/memory/topics/today", "DELETE")).status).toBe(200);
    expect((await send("/bot-a/skills/local", "PUT", { content: "# Skill" })).status).toBe(200);
    expect((await send("/bot-a/skills/local", "DELETE")).status).toBe(200);
    const avatar = new Uint8Array(API_MAX_BODY_BYTES + 1);
    avatar.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect((await send("/bot-a/avatar", "POST", avatar, "write", "image/gif")).status).toBe(400);
    expect((await send("/bot-a/avatar", "POST", avatar, "write", "image/png")).status).toBe(200);
    const image = await send("/bot-a/avatar", "GET", undefined, "read");
    expect(image.headers.get("content-type")).toBe("image/png");
    expect((await image.arrayBuffer()).byteLength).toBe(avatar.length);
    expect(
      (
        await send(
          "/bot-a/avatar",
          "POST",
          new Uint8Array(5 * 1024 * 1024 + 1),
          "write",
          "image/png",
        )
      ).status,
    ).toBe(413);
    const response = await send("/bot-a/items", "POST", { title: "Decide", status: "needs_you" });
    expect(response.status).toBe(201);
    const { bot } = (await response.json()) as { bot: BotHomeSnapshot };
    expect(await (await send("")).json()).toMatchObject({
      bots: expect.arrayContaining([
        expect.objectContaining({
          id: "bot-a",
          needsYouCount: 1,
          itemCounts: expect.objectContaining({ needs_you: 1 }),
        }),
      ]),
    });
    const item = "/bot-a/items/" + bot.items[0]!.id;
    expect(
      await (
        await send(item, "PATCH", {
          status: "closed",
          comment: { kind: "decision", text: "Approved" },
        })
      ).json(),
    ).toMatchObject({
      bot: { needsYouCount: 0, items: [{ status: "closed", comments: [{ text: "Approved" }] }] },
    });
    expect((await send(item, "DELETE")).status).toBe(200);
    expect((await send("/bot-a")).status).toBe(200);
    expect((await send("/bot-a", "DELETE")).status).toBe(200);
    expect((await send("/bot-a")).status).toBe(404);
  }));

it("paginates Bot runs and restricts recording to operators", () =>
  withApp(async ({ send }) => {
    await send("/history", "PUT", { name: "Review" });
    const path = "/history/runs";
    const start = { action: "start", trigger: "manual", title: "First", id: "first" };
    expect((await send(path, "POST", start, "read")).status).toBe(403);
    expect((await send(path, "POST", start)).status).toBe(201);
    expect((await send(path, "POST", { ...start, id: "second", title: "Second" })).status).toBe(
      201,
    );
    expect(await (await send(path + "?limit=1", "GET", undefined, "read")).json()).toMatchObject({
      runs: [{ id: "second", status: "running" }],
      nextOffset: 1,
    });
    await send(path, "POST", {
      action: "finish",
      id: "first",
      status: "completed",
      summary: "Ready",
    });
    expect(await (await send(path + "?offset=1&limit=1")).json()).toMatchObject({
      runs: [{ id: "first", status: "completed", summary: "Ready" }],
      nextOffset: null,
    });
    expect((await send(path + "?limit=101")).status).toBe(400);
  }));

it("starts a separate Bot conversation for each explicit memory action", () =>
  withApp(async ({ send, dispatch, sendToThread }) => {
    await send("/work", "PUT", { name: "Reviewer", threadId: "manual-root" });
    const start = async (trigger: string) => {
      const response = await send("/work/runs", "POST", { action: "trigger", trigger });
      expect(response.status).toBe(201);
      return ((await response.json()) as { run: { id: string; threadId: string } }).run;
    };
    const tidy = await start("tidy");
    const survey = await start("look_around");
    expect(tidy.threadId).not.toBe(survey.threadId);
    expect(dispatch).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ threadId: tidy.threadId, assistantConversationOf: "manual-root" }),
    );
    expect(sendToThread).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        threadId: survey.threadId,
        messageId: survey.id,
        text: expect.stringContaining("Look around"),
      }),
    );
    expect(await (await send("/work/runs")).json()).toMatchObject({
      runs: [
        { id: survey.id, trigger: "look_around", status: "running" },
        { id: tidy.id, trigger: "tidy", status: "running" },
      ],
    });
  }));

it("discovers local bot formats and imports only selected content after filtering credentials", () =>
  withApp(async ({ send }, temp) => {
    const userHome = NodePath.join(temp, "home");
    const orca = NodePath.join(userHome, ".orca", "bots", "first");
    const openclaw = NodePath.join(userHome, "openclaw-state");
    const hermes = NodePath.join(userHome, ".hermes", "profiles", "research");
    const sourceFiles = {
      "bot.json": JSON.stringify({
        name: "First",
        avatar: "mascot:J1",
        token: "example-test-value",
      }),
      "SOUL.md": "# First\n\nReviews code.\nBearer example-test-value\n",
      "MEMORY.md": "# Memory\n- Use short notes\n- ghp_example-test-value\n- API_KEY=example\n",
      "memory/today.md":
        "- Blue\n-----BEGIN PRIVATE KEY-----\nmock body\n-----END PRIVATE KEY-----\n",
      "skills/notes/SKILL.md": "# Notes\nKeep a log\nToken: xoxb-example-test-value\n",
      "import/shared-setup.json": JSON.stringify({
        connectors: ["github", "slack"],
        schedulesOff: ["Weekly review"],
      }),
      "schedules.json": JSON.stringify([
        {
          id: "daily",
          what: "Daily note",
          rrule: "0 9 * * *",
          prompt: "Write a note",
          enabled: true,
        },
      ]),
      ".env": "AUTH_TOKEN=example",
      "memory/saved-credentials.md": "secret",
      "skills/private-key/SKILL.md": "secret",
    };
    for (const [file, content] of Object.entries(sourceFiles)) {
      const path = NodePath.join(orca, file);
      await NodeFSP.mkdir(NodePath.dirname(path), { recursive: true });
      await NodeFSP.writeFile(path, content);
    }
    for (const [folder, file] of [
      [NodePath.join(openclaw, "workspace"), "IDENTITY.md"],
      [NodePath.join(userHome, ".clawdbot", "workspace"), "SOUL.md"],
      [NodePath.join(userHome, ".moltbot", "workspace"), "SOUL.md"],
      [hermes, "SOUL.md"],
    ] as const) {
      await NodeFSP.mkdir(folder, { recursive: true });
      await NodeFSP.writeFile(NodePath.join(folder, file), "- **Name:** Fixture");
    }
    const external = NodePath.join(temp, "unrelated");
    await NodeFSP.mkdir(external);
    await NodeFSP.writeFile(NodePath.join(external, "SKILL.md"), "this file is outside the source");
    await NodeFSP.symlink(external, NodePath.join(orca, "skills", "linked"), "junction");
    vi.stubEnv("HOME", userHome);
    vi.stubEnv("USERPROFILE", userHome);
    vi.stubEnv("OPENCLAW_STATE_DIR", openclaw);
    vi.stubEnv("HERMES_HOME", hermes);
    try {
      expect((await send("/import/execute", "POST", { sourcePath: temp })).status).toBe(400);
      expect(await NodeFSP.readdir(temp)).not.toContain("state");
      const sources = (await (await send("/import/sources")).json()) as {
        sources: BotImportSource[];
      };
      expect(sources.sources.map(({ app }: { app: string }) => app)).toEqual([
        "orca",
        "openclaw",
        "clawdbot",
        "moltbot",
        "hermes",
      ]);
      expect(sources.sources[1]?.bots[0]?.name).toBe("Fixture");
      expect((await send("/import/preview", "POST", { sourcePath: orca }, "read")).status).toBe(
        403,
      );
      expect(
        (await send("/import/preview", "POST", { sourcePath: NodePath.join(orca, "SOUL.md") }))
          .status,
      ).toBe(400);
      const response = await send("/import/preview", "POST", { sourcePath: orca });
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        preview: {
          name: "First",
          comesOver: {
            soul: true,
            memoryFactCount: 1,
            memoryTopicCount: 1,
            skills: ["notes"],
            avatar: "mascot:J1",
            schedules: [
              { id: "daily", enabled: false },
              { what: "Weekly review", enabled: false },
            ],
          },
          staysBehind: {
            sensitiveFiles: 3,
            redactedLines: 8,
            unsupportedConnectors: ["github", "slack"],
          },
        },
      });
      const result = await send("/import/execute", "POST", {
        sourcePath: orca,
        includeSoul: false,
        includeSkills: false,
        name: "Imported",
      });
      expect(result.status).toBe(201);
      const imported = ((await result.json()) as { bot: BotHomeSnapshot }).bot;
      expect(imported).toMatchObject({
        name: "Imported",
        avatar: "mascot:J1",
        description: null,
        skills: [],
        memoryTopics: [{ topic: "today", content: "- Blue\n" }],
      });
      expect(imported.memory).toContain("Use short notes");
      expect(JSON.stringify(imported)).not.toMatch(
        /ghp_|mock body|example-test-value|saved-credentials/u,
      );
      const fullResponse = await send("/import/execute", "POST", {
        sourcePath: orca,
        includeMemory: false,
      });
      const full = ((await fullResponse.json()) as { bot: BotHomeSnapshot }).bot;
      expect(full.soul).toContain("Reviews code.");
      expect(full.skills).toEqual([{ name: "notes", content: "# Notes\nKeep a log\n" }]);
      expect(full.memoryTopics).toEqual([]);
      expect(full.memory).not.toContain("Use short notes");
      expect(await NodeFSP.readFile(NodePath.join(orca, "SOUL.md"), "utf8")).toBe(
        sourceFiles["SOUL.md"],
      );
      expect(await NodeFSP.readFile(NodePath.join(orca, ".env"), "utf8")).toBe(sourceFiles[".env"]);
    } finally {
      vi.unstubAllEnvs();
    }
  }));
