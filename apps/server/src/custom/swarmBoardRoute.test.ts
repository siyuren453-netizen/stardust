// @effect-diagnostics nodeBuiltinImport:off - filesystem fixture setup for read-only swarm scanner tests.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import {
  AuthOrchestrationReadScope,
  AuthSessionId,
  type AuthEnvironmentScope,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpRouter } from "effect/http";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import { ServerConfig } from "../config.ts";
import {
  SWARM_BOARDS_PATH,
  createSwarmBoardRouteLayer,
  scanSwarmBoards,
  type SwarmBoardMember,
  type SwarmBoardMessage,
  type SwarmBoardSummary,
  type SwarmBoardsResponse,
  discoverSwarmAppDataRoots,
  resolveSwarmAppDataRootByKey,
  swarmRootKey,
} from "./swarmBoardRoute.ts";

vi.mock(import("node:fs/promises"), { spy: true });

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await NodeFSP.rm(dir, { recursive: true, force: true });
    }
  }
});

async function writeSwarmFixture(input: {
  readonly stateDir: string;
  readonly profile?: string;
  readonly brainId: string;
  readonly swarmJson?: string;
  readonly planJson?: string;
  readonly membersJson?: string;
  readonly boardJsonl?: string;
  readonly mtimeMs?: number;
}): Promise<string> {
  const swarmDir = NodePath.join(
    input.stateDir,
    "providers",
    "antigravity",
    input.profile ?? "profile-default",
    "antigravity-acp",
    "brain",
    input.brainId,
    ".system_generated",
    "swarm",
  );
  await NodeFSP.mkdir(swarmDir, { recursive: true });

  const files: Array<readonly [string, string | undefined]> = [
    ["swarm.json", input.swarmJson],
    ["plan.json", input.planJson],
    ["members.json", input.membersJson],
    ["board.jsonl", input.boardJsonl],
  ];
  for (const [name, content] of files) {
    if (content === undefined) continue;
    const filePath = NodePath.join(swarmDir, name);
    await NodeFSP.writeFile(filePath, content, "utf8");
    if (input.mtimeMs !== undefined) {
      const mtimeSeconds = input.mtimeMs / 1000;
      await NodeFSP.utimes(filePath, mtimeSeconds, mtimeSeconds);
    }
  }
  return swarmDir;
}

function makeAuthLayer(
  mode: "unauthenticated" | "no-scope" | "read",
): Layer.Layer<EnvironmentAuth.EnvironmentAuth> {
  const scopes: ReadonlyArray<AuthEnvironmentScope> =
    mode === "read" ? [AuthOrchestrationReadScope] : [];

  const stub = {
    authenticateHttpRequest: () =>
      mode === "unauthenticated"
        ? Effect.fail(new EnvironmentAuth.ServerAuthMissingCredentialError())
        : Effect.succeed({
            sessionId: AuthSessionId.make("sess-swarm-test"),
            subject: "tester",
            method: "bearer-access-token" as const,
            scopes,
          }),
  } as unknown as EnvironmentAuth.EnvironmentAuth["Service"];

  return Layer.succeed(EnvironmentAuth.EnvironmentAuth, stub);
}

function makeServerConfigLayer(stateDir: string): Layer.Layer<ServerConfig> {
  return Layer.succeed(ServerConfig, {
    stateDir,
  } as unknown as ServerConfig["Service"]);
}

async function getSwarmBoards(input: {
  readonly auth: "unauthenticated" | "no-scope" | "read";
  readonly scanRoots?: ReadonlyArray<string>;
  readonly stateDir?: string;
  readonly appDataRoots?: ReadonlyArray<string>;
  readonly cacheTtlMs?: number;
  readonly query?: string;
  readonly nowMs?: number;
}) {
  let routeLayer = createSwarmBoardRouteLayer({
    scanRoots: input.scanRoots,
    appDataRoots: input.appDataRoots ?? [],
    cacheTtlMs: input.cacheTtlMs ?? 0,
    nowMs: input.nowMs,
  }).pipe(Layer.provideMerge(makeAuthLayer(input.auth)));
  if (input.stateDir !== undefined) {
    routeLayer = routeLayer.pipe(Layer.provideMerge(makeServerConfigLayer(input.stateDir)));
  }
  const { handler, dispose } = HttpRouter.toWebHandler(routeLayer, { disableLogger: true });
  try {
    const querySuffix = input.query ? `?${input.query}` : "";
    const response = await handler(
      new Request(`http://127.0.0.1:3773${SWARM_BOARDS_PATH}${querySuffix}`, {
        method: "GET",
      }),
    );
    const json = (await response.json()) as Record<string, unknown>;
    return { status: response.status, json };
  } finally {
    await dispose();
  }
}

describe("GET /api/custom/swarm-boards", () => {
  it("enforces authentication (401) and orchestration:read scope (403)", async () => {
    const root = await makeTempDir("swarm-auth-");

    const unauth = await getSwarmBoards({ auth: "unauthenticated", scanRoots: [root] });
    expect(unauth.status).toBe(401);
    expect(unauth.json.code).toBe("unauthorized");

    const forbidden = await getSwarmBoards({ auth: "no-scope", scanRoots: [root] });
    expect(forbidden.status).toBe(403);
    expect(forbidden.json.code).toBe("forbidden");
  });

  it("scans and parses swarm.json, plan.json, members.json, and board.jsonl ordered by latest activity", async () => {
    const stateDir = await makeTempDir("swarm-parse-");
    const nowMs = Date.parse("2026-11-29T12:00:00.000Z");

    await writeSwarmFixture({
      stateDir,
      brainId: "brain-older",
      mtimeMs: nowMs - 2 * 60 * 60 * 1000,
      swarmJson: JSON.stringify({
        version: 1,
        backend: "local",
        swarm_id: "swarm-older",
        created_at: "2026-11-29T09:00:00Z",
      }),
      membersJson: JSON.stringify({
        title: "旧协作任务",
        members: {
          coordinator: {
            conversation_id: "brain-older",
            role: "coordinator",
            phase: "WAITING",
            desired_state: "WAITING",
            killed: false,
            last_read_seq: 2,
            model: "gemini-4-neon-xhigh",
          },
        },
      }),
      boardJsonl: `${JSON.stringify({ seq: 1, agent: "coordinator", text: "init", time: "2026-11-27 16:00:00", kind: "brief" })}\n`,
    });

    await writeSwarmFixture({
      stateDir,
      brainId: "brain-newer",
      mtimeMs: nowMs - 5 * 60 * 1000,
      swarmJson: JSON.stringify({
        version: 1,
        backend: "local",
        swarm_id: "swarm-newer",
        created_at: "2026-11-29T11:50:00Z",
      }),
      planJson: JSON.stringify({
        goal: {
          title: "微光第三期并行开发",
          line: "上线全景总览与 Swarm 实时协作看板",
        },
        tasks: {
          "p3-panoramic-swarm": "全景总览看板与 Swarm 接口",
          "p3-split-workbench": "分屏工作台",
        },
        threads: [
          {
            id: "overview-swarm",
            title: "全景与 Swarm",
            goal: "实现看板与扫描",
            tasks: ["p3-panoramic-swarm"],
          },
        ],
      }),
      membersJson: JSON.stringify({
        title: "第三期协作",
        members: {
          "old-worker": {
            conversation_id: "conv-killed",
            role: "worker",
            phase: "KILLED",
            desired_state: "KILLED",
            killed: true,
            last_read_seq: 4,
            model: "claude-opus-5-5-high",
          },
          "p3-panoramic-swarm": {
            conversation_id: "conv-worker",
            role: "worker",
            phase: "RUNNING",
            desired_state: "RUNNING",
            killed: false,
            last_read_seq: 9,
            applied_model: "gemini-4-neon-xhigh",
          },
          coordinator: {
            conversation_id: "brain-newer",
            role: "coordinator",
            phase: "RUNNING",
            desired_state: "RUNNING",
            killed: false,
            last_read_seq: 10,
            model: "gemini-4-neon-xhigh",
          },
        },
      }),
      boardJsonl: [
        JSON.stringify({
          seq: 1,
          agent: "coordinator",
          text: "第一条",
          time: "2026-11-27 20:00:00",
          kind: "brief",
        }),
        "not-valid-json-line{{{",
        JSON.stringify({
          seq: 2,
          agent: "p3-panoramic-swarm",
          text: "第二条",
          time: "2026-11-27 20:10:00",
          kind: "message",
        }),
        JSON.stringify({
          seq: 3,
          agent: "coordinator",
          text: "第三条",
          time: "2026-11-27 20:20:00",
        }),
      ].join("\n"),
    });

    const response = await getSwarmBoards({
      auth: "read",
      scanRoots: [stateDir],
      query: "limit=10&boardTail=2",
      nowMs,
    });

    expect(response.status).toBe(200);
    const body = response.json as unknown as SwarmBoardsResponse;
    expect(body.boards).toHaveLength(2);
    expect(body.boards.map((board: SwarmBoardSummary) => board.swarmId)).toEqual([
      "swarm-newer",
      "swarm-older",
    ]);

    const newest = body.boards[0]!;
    const older = body.boards[1]!;
    expect(newest.status).toBe("active");
    expect(older.status).toBe("completed");
    expect(older.counts.activeMembers).toBe(0);
    expect(newest.title).toBe("第三期协作");
    expect(newest.goal).toEqual({
      title: "微光第三期并行开发",
      line: "上线全景总览与 Swarm 实时协作看板",
    });
    expect(newest.tasks).toHaveLength(2);
    expect(newest.threads).toHaveLength(1);
    expect(newest.members.map((member: SwarmBoardMember) => member.name)).toEqual([
      "coordinator",
      "p3-panoramic-swarm",
      "old-worker",
    ]);
    expect(newest.counts).toEqual({
      totalMembers: 3,
      activeMembers: 2,
      runningMembers: 2,
      waitingMembers: 0,
      killedMembers: 1,
      totalWorkers: 2,
      activeWorkers: 1,
      runningWorkers: 1,
      messageCount: 3,
      lastSeq: 10,
    });
    expect(newest.truncatedBoard).toBe(true);
    expect(newest.messages.map((msg: SwarmBoardMessage) => msg.seq)).toEqual([2, 3]);
    expect(newest.messages[1]?.kind).toBeNull();
  });

  it("skips corrupt JSON files, oversized JSON files, and symlink escapes safely", async () => {
    const stateDir = await makeTempDir("swarm-guard-");
    const outsideDir = await makeTempDir("swarm-outside-");

    // 1. Corrupt swarm.json & oversized plan.json, but valid board.jsonl still readable
    await writeSwarmFixture({
      stateDir,
      brainId: "brain-corrupt",
      swarmJson: "{broken json",
      planJson: JSON.stringify({ goal: { title: "x".repeat(600 * 1024) } }),
      boardJsonl: `${JSON.stringify({ seq: 5, agent: "worker", text: "ok", time: "2026-11-27 21:00:00" })}\n`,
    });

    // 2. Symlinked swarm directory pointing outside scan root must be rejected
    await NodeFSP.writeFile(
      NodePath.join(outsideDir, "swarm.json"),
      JSON.stringify({ swarm_id: "escaped-secret", created_at: "2026-11-27T12:00:00Z" }),
      "utf8",
    );
    const linkParent = NodePath.join(
      stateDir,
      "providers",
      "antigravity",
      "profile-default",
      "antigravity-acp",
      "brain",
      "brain-symlink",
      ".system_generated",
    );
    await NodeFSP.mkdir(linkParent, { recursive: true });
    let symlinkCreated = false;
    try {
      await NodeFSP.symlink(outsideDir, NodePath.join(linkParent, "swarm"), "junction");
      symlinkCreated = true;
    } catch {
      symlinkCreated = false;
    }

    const result = await scanSwarmBoards([stateDir], { limit: 20, boardTail: 10 });
    expect(result.boards.map((board) => board.swarmId)).toEqual(["brain-corrupt"]);
    expect(result.boards[0]?.hasPlan).toBe(false);
    expect(result.boards[0]?.messages).toHaveLength(1);
    if (symlinkCreated) {
      expect(result.boards.some((board) => board.swarmId === "escaped-secret")).toBe(false);
    }
  });

  it("caps limit to 30 and boardTail to 100 and handles large board.jsonl by tail slicing", async () => {
    const stateDir = await makeTempDir("swarm-large-");
    const lines: string[] = [];
    const padding = "a".repeat(2048);
    for (let seq = 1; seq <= 320; seq += 1) {
      lines.push(
        JSON.stringify({
          seq,
          agent: "worker",
          text: `msg-${seq}-${padding}`,
          time: "2026-11-27 22:00:00",
        }),
      );
    }

    await writeSwarmFixture({
      stateDir,
      brainId: "brain-big-board",
      swarmJson: JSON.stringify({ swarm_id: "swarm-big", backend: "local" }),
      boardJsonl: `${lines.join("\n")}\n`,
    });

    const result = await scanSwarmBoards([stateDir], { limit: 999, boardTail: 500 });
    expect(result.boards).toHaveLength(1);
    const board = result.boards[0]!;
    expect(board.truncatedBoard).toBe(true);
    expect(board.messages.length).toBeLessThanOrEqual(100);
    expect(board.messages.at(-1)?.seq).toBe(320);
    expect(board.messages.at(-1)?.truncated).toBe(true);
    expect(board.messages.at(-1)?.text.length).toBeLessThanOrEqual(2000);
    expect(board.messages.at(-1)?.text.endsWith("…")).toBe(true);
  });

  it("isolates default ServerConfig stateDir scanning from sibling userdata and unrelated stateDir folders", async () => {
    const baseDir = await makeTempDir("swarm-isolation-");
    const devStateDir = NodePath.join(baseDir, "dev");
    const siblingUserdataDir = NodePath.join(baseDir, "userdata");
    const nestedUserdataDir = NodePath.join(devStateDir, "userdata");

    // Own stateDir/providers/antigravity swarm (MUST be scanned)
    await writeSwarmFixture({
      stateDir: devStateDir,
      brainId: "brain-own",
      swarmJson: JSON.stringify({ swarm_id: "swarm-own", backend: "local" }),
      boardJsonl: `${JSON.stringify({ seq: 1, agent: "coordinator", text: "own", time: "2026-11-27 22:00:00" })}\n`,
    });

    // Sibling ../userdata/providers/antigravity/.../.system_generated/swarm (MUST NOT be scanned)
    await writeSwarmFixture({
      stateDir: siblingUserdataDir,
      brainId: "brain-sibling",
      swarmJson: JSON.stringify({ swarm_id: "swarm-sibling-userdata", backend: "local" }),
      boardJsonl: `${JSON.stringify({ seq: 1, agent: "coordinator", text: "live-userdata", time: "2026-11-27 22:05:00" })}\n`,
    });

    // Nested stateDir/userdata/providers/antigravity/... (MUST NOT be scanned)
    await writeSwarmFixture({
      stateDir: nestedUserdataDir,
      brainId: "brain-nested-userdata",
      swarmJson: JSON.stringify({ swarm_id: "swarm-nested-userdata", backend: "local" }),
      boardJsonl: `${JSON.stringify({ seq: 1, agent: "coordinator", text: "nested", time: "2026-11-27 22:06:00" })}\n`,
    });

    // Unrelated stateDir/logs directory mimicking profile layout (MUST NOT be scanned)
    const decoyLogsSwarmDir = NodePath.join(
      devStateDir,
      "logs",
      "antigravity-acp",
      "brain",
      "brain-logs",
      ".system_generated",
      "swarm",
    );
    await NodeFSP.mkdir(decoyLogsSwarmDir, { recursive: true });
    await NodeFSP.writeFile(
      NodePath.join(decoyLogsSwarmDir, "swarm.json"),
      JSON.stringify({ swarm_id: "swarm-in-logs", backend: "local" }),
      "utf8",
    );

    const response = await getSwarmBoards({
      auth: "read",
      stateDir: devStateDir,
    });
    expect(response.status).toBe(200);
    const body = response.json as unknown as SwarmBoardsResponse;
    expect(body.boards.map((board) => board.swarmId)).toEqual(["swarm-own"]);
    expect(body.truncated).toBe(false);

    const directScan = await scanSwarmBoards([devStateDir]);
    expect(directScan.boards.map((board) => board.swarmId)).toEqual(["swarm-own"]);
  });

  it("truncates messages exceeding 2000 characters safely without splitting UTF-16 surrogate pairs", async () => {
    const stateDir = await makeTempDir("swarm-msg-truncate-");
    const exactLimitText = "a".repeat(2000);
    const oversizedText = "x".repeat(2500);
    const surrogateBoundaryText = `${"b".repeat(1998)}😀${"z".repeat(50)}`;

    await writeSwarmFixture({
      stateDir,
      brainId: "brain-truncate",
      swarmJson: JSON.stringify({ swarm_id: "swarm-truncate", backend: "local" }),
      boardJsonl: [
        JSON.stringify({ seq: 1, agent: "a", text: "short", time: "2026-11-27 22:00:00" }),
        JSON.stringify({ seq: 2, agent: "a", text: exactLimitText, time: "2026-11-27 22:01:00" }),
        JSON.stringify({ seq: 3, agent: "a", text: oversizedText, time: "2026-11-27 22:02:00" }),
        JSON.stringify({
          seq: 4,
          agent: "a",
          text: surrogateBoundaryText,
          time: "2026-11-27 22:03:00",
        }),
      ].join("\n"),
    });

    const result = await scanSwarmBoards([stateDir], { limit: 10, boardTail: 10 });
    expect(result.truncated).toBe(false);
    const messages = result.boards[0]?.messages ?? [];
    expect(messages).toHaveLength(4);

    expect(messages[0]?.text).toBe("short");
    expect(messages[0]?.truncated).toBeUndefined();

    expect(messages[1]?.text).toBe(exactLimitText);
    expect(messages[1]?.truncated).toBeUndefined();

    expect(messages[2]?.truncated).toBe(true);
    expect(messages[2]?.text.length).toBe(2000);
    expect(messages[2]?.text.endsWith("…")).toBe(true);

    expect(messages[3]?.truncated).toBe(true);
    expect(messages[3]?.text.length).toBe(1999);
    expect(messages[3]?.text.endsWith("…")).toBe(true);
    const beforeEllipsis = messages[3]!.text.charCodeAt(messages[3]!.text.length - 2);
    expect(beforeEllipsis < 0xd800 || beforeEllipsis > 0xdbff).toBe(true);
  });

  it("enforces the 512KB total response byte budget across large boards while keeping newest boards and messages intact", async () => {
    const stateDir = await makeTempDir("swarm-budget-");
    const cjkPayload = "中".repeat(1900); // ~5.7KB UTF-8 per message
    const baseTimeMs = Date.parse("2026-11-29T12:00:00.000Z");

    // 4 boards × 60 messages × ~5.7KB ≈ 1.37MB total (well above 512KB budget)
    for (let boardIndex = 1; boardIndex <= 4; boardIndex += 1) {
      const lines: string[] = [];
      for (let seq = 1; seq <= 60; seq += 1) {
        lines.push(
          JSON.stringify({
            seq,
            agent: "worker",
            text: `b${boardIndex}-m${seq}-${cjkPayload}`,
            time: "2026-11-27 22:00:00",
          }),
        );
      }
      await writeSwarmFixture({
        stateDir,
        brainId: `brain-budget-${boardIndex}`,
        mtimeMs: baseTimeMs - boardIndex * 60_000,
        swarmJson: JSON.stringify({ swarm_id: `swarm-budget-${boardIndex}`, backend: "local" }),
        boardJsonl: `${lines.join("\n")}\n`,
      });
    }

    const response = await getSwarmBoards({
      auth: "read",
      scanRoots: [stateDir],
      query: "limit=20&boardTail=60",
      nowMs: baseTimeMs,
    });
    expect(response.status).toBe(200);
    const body = response.json as unknown as SwarmBoardsResponse;
    const totalBytes = Buffer.byteLength(JSON.stringify(body), "utf8");

    expect(totalBytes).toBeLessThanOrEqual(512 * 1024);
    expect(body.truncated).toBe(true);
    expect(body.boards.length).toBeGreaterThanOrEqual(1);
    expect(body.boards.length).toBeLessThan(4);
    // Newest board comes first and keeps all 60 messages (~350KB)
    expect(body.boards[0]?.swarmId).toBe("swarm-budget-1");
    expect(body.boards[0]?.messages).toHaveLength(60);
    // Second board is trimmed to fit remaining budget, keeping newest tail messages
    expect(body.boards[1]?.swarmId).toBe("swarm-budget-2");
    expect(body.boards[1]?.truncatedBoard).toBe(true);
    expect(body.boards[1]!.messages.length).toBeLessThan(60);
    expect(body.boards[1]!.messages.at(-1)?.seq).toBe(60);
  });

  it("caches responses within TTL, bypasses cache on ?refresh=1, and returns 500 JSON on unexpected scanner errors", async () => {
    const root = await makeTempDir("swarm-cache-");
    let scanCalls = 0;
    const stubScanner: typeof scanSwarmBoards = async (_roots, opts) => {
      scanCalls += 1;
      return {
        scannedAt: `scan-${scanCalls}-${opts?.limit ?? 20}`,
        boards: [],
        truncated: false,
      };
    };

    const cachedLayer = createSwarmBoardRouteLayer({
      scanRoots: [root],
      cacheTtlMs: 3_000,
      scanBoards: stubScanner,
    }).pipe(Layer.provideMerge(makeAuthLayer("read")));
    const { handler, dispose } = HttpRouter.toWebHandler(cachedLayer, { disableLogger: true });
    try {
      const res1 = await handler(
        new Request(`http://127.0.0.1:3773${SWARM_BOARDS_PATH}?limit=10&boardTail=20`),
      );
      const body1 = (await res1.json()) as SwarmBoardsResponse;
      expect(res1.status).toBe(200);
      expect(scanCalls).toBe(1);

      // Second request with identical params hits cache
      const res2 = await handler(
        new Request(`http://127.0.0.1:3773${SWARM_BOARDS_PATH}?limit=10&boardTail=20`),
      );
      const body2 = (await res2.json()) as SwarmBoardsResponse;
      expect(res2.status).toBe(200);
      expect(body2.scannedAt).toBe(body1.scannedAt);
      expect(scanCalls).toBe(1);

      // Explicit ?refresh=1 bypasses cache and updates stored value
      const res3 = await handler(
        new Request(`http://127.0.0.1:3773${SWARM_BOARDS_PATH}?limit=10&boardTail=20&refresh=1`),
      );
      const body3 = (await res3.json()) as SwarmBoardsResponse;
      expect(res3.status).toBe(200);
      expect(body3.scannedAt).not.toBe(body1.scannedAt);
      expect(scanCalls).toBe(2);

      // Explicit ?fresh=1 also bypasses cache and updates stored value
      const resFresh = await handler(
        new Request(`http://127.0.0.1:3773${SWARM_BOARDS_PATH}?limit=10&boardTail=20&fresh=1`),
      );
      const bodyFresh = (await resFresh.json()) as SwarmBoardsResponse;
      expect(resFresh.status).toBe(200);
      expect(bodyFresh.scannedAt).not.toBe(body3.scannedAt);
      expect(scanCalls).toBe(3);

      // Subsequent normal request receives the snapshot written by ?fresh=1
      const resAfterFresh = await handler(
        new Request(`http://127.0.0.1:3773${SWARM_BOARDS_PATH}?limit=10&boardTail=20`),
      );
      const bodyAfterFresh = (await resAfterFresh.json()) as SwarmBoardsResponse;
      expect(resAfterFresh.status).toBe(200);
      expect(bodyAfterFresh.scannedAt).toBe(bodyFresh.scannedAt);
      expect(scanCalls).toBe(3);

      // Different limit uses distinct cache key
      const res4 = await handler(
        new Request(`http://127.0.0.1:3773${SWARM_BOARDS_PATH}?limit=5&boardTail=20`),
      );
      expect(res4.status).toBe(200);
      expect(scanCalls).toBe(4);
    } finally {
      await dispose();
    }

    // Unexpected scanner rejection is caught by Effect.tryPromise -> orElseSucceed (500 JSON, not defect)
    const failingLayer = createSwarmBoardRouteLayer({
      scanRoots: [root],
      cacheTtlMs: 0,
      scanBoards: async () => {
        throw new Error("simulated unexpected fs failure");
      },
    }).pipe(Layer.provideMerge(makeAuthLayer("read")));
    const failing = HttpRouter.toWebHandler(failingLayer, { disableLogger: true });
    try {
      const errorResponse = await failing.handler(
        new Request(`http://127.0.0.1:3773${SWARM_BOARDS_PATH}`),
      );
      expect(errorResponse.status).toBe(500);
      const errorJson = (await errorResponse.json()) as Record<string, unknown>;
      expect(errorJson.code).toBe("internal_error");
    } finally {
      await failing.dispose();
    }
  });

  it("scans standalone Antigravity app data roots, dedupes by realpath, and exposes opaque rootKey plus native board availability", async () => {
    const stateDir = await makeTempDir("swarm-native-state-");
    const geminiHome = await makeTempDir("swarm-native-gemini-");
    const providerSwarmDir = await writeSwarmFixture({
      stateDir,
      brainId: "brain-provider",
      swarmJson: JSON.stringify({ swarm_id: "swarm-provider", backend: "local" }),
      boardJsonl: `${JSON.stringify({ seq: 1, agent: "coordinator", text: "p", time: "t" })}
`,
    });
    const geminiSwarmDir = NodePath.join(
      geminiHome,
      "brain",
      "brain-gemini",
      ".system_generated",
      "swarm",
    );
    await NodeFSP.mkdir(geminiSwarmDir, { recursive: true });
    await NodeFSP.writeFile(
      NodePath.join(geminiSwarmDir, "swarm.json"),
      JSON.stringify({ swarm_id: "swarm-gemini", backend: "local" }),
      "utf8",
    );
    const nativeDir = NodePath.join(
      geminiHome,
      "builtin",
      "plugins",
      "swarm",
      "sidecars",
      "swarm_board",
    );
    await NodeFSP.mkdir(nativeDir, { recursive: true });
    for (const name of ["main.mjs", "index.html", "app.js", "hive.js", "styles.css"]) {
      await NodeFSP.writeFile(NodePath.join(nativeDir, name), "", "utf8");
    }

    const response = await getSwarmBoards({
      auth: "read",
      stateDir,
      appDataRoots: [geminiHome, `${geminiHome}${NodePath.sep}`],
    });
    expect(response.status).toBe(200);
    const body = response.json as unknown as SwarmBoardsResponse;
    expect(body.boards.map((board) => board.swarmId).toSorted()).toEqual([
      "swarm-gemini",
      "swarm-provider",
    ]);
    const geminiReal = await NodeFSP.realpath(geminiHome);
    const providerAppData = await NodeFSP.realpath(
      NodePath.resolve(providerSwarmDir, "../../../.."),
    );
    const gemini = body.boards.find((board) => board.swarmId === "swarm-gemini")!;
    const provider = body.boards.find((board) => board.swarmId === "swarm-provider")!;
    expect(gemini.rootKey).toBe(swarmRootKey(geminiReal));
    expect(gemini.rootKey).toMatch(/^[0-9a-f]{16}$/);
    expect(provider.rootKey).toBe(swarmRootKey(providerAppData));
    expect(JSON.stringify(body)).not.toContain(geminiReal.replaceAll("\\", "\\\\"));
    expect(gemini.nativeAvailable).toBe(true);
    expect(provider.nativeAvailable).toBe(true);

    const roots = await discoverSwarmAppDataRoots({
      roots: [stateDir],
      appDataRoots: [geminiHome, geminiHome],
    });
    expect(roots).toHaveLength(2);
    expect(roots.find((root) => root.appDataDir === providerAppData)?.nativeBoardDir).toBe(
      await NodeFSP.realpath(nativeDir),
    );
    expect(
      (
        await resolveSwarmAppDataRootByKey(gemini.rootKey, {
          roots: [],
          appDataRoots: [geminiHome],
        })
      )?.appDataDir,
    ).toBe(geminiReal);
    expect(
      await resolveSwarmAppDataRootByKey("0000000000000000", {
        roots: [stateDir],
        appDataRoots: [geminiHome],
      }),
    ).toBeNull();

    const isolated = await scanSwarmBoards([stateDir]);
    expect(isolated.boards.map((board) => board.swarmId)).toEqual(["swarm-provider"]);
    expect(isolated.boards[0]?.nativeAvailable).toBe(false);
  });

  it("normalizes RUNNING members parked in swarm_wait (wake_mode=mentions/all) to WAITING", async () => {
    const stateDir = await makeTempDir("swarm-wake-mode-");
    await writeSwarmFixture({
      stateDir,
      brainId: "brain-wake",
      swarmJson: JSON.stringify({ swarm_id: "swarm-wake", backend: "local" }),
      membersJson: JSON.stringify({
        title: "Wake Mode Test",
        members: {
          coordinator: {
            role: "coordinator",
            phase: "RUNNING",
            wake_mode: "working",
            killed: false,
            last_read_seq: 3,
          },
          "worker-busy": {
            role: "worker",
            phase: "RUNNING",
            wake_mode: "working",
            killed: false,
            last_read_seq: 3,
          },
          "worker-parked": {
            role: "worker",
            phase: "RUNNING",
            wake_mode: "mentions",
            killed: false,
            last_read_seq: 3,
          },
          "worker-hunting": {
            role: "worker",
            phase: "RUNNING",
            wake_mode: "all",
            killed: false,
            last_read_seq: 2,
          },
        },
      }),
    });

    const result = await scanSwarmBoards([stateDir]);
    expect(result.boards).toHaveLength(1);
    const board = result.boards[0]!;
    const byName = new Map(board.members.map((member) => [member.name, member]));
    expect(byName.get("coordinator")?.phase).toBe("RUNNING");
    expect(byName.get("worker-busy")?.phase).toBe("RUNNING");
    expect(byName.get("worker-parked")?.phase).toBe("WAITING");
    expect(byName.get("worker-hunting")?.phase).toBe("WAITING");
    expect(board.counts.runningMembers).toBe(2);
    expect(board.counts.waitingMembers).toBe(2);
    expect(board.counts.totalWorkers).toBe(3);
    expect(board.counts.activeWorkers).toBe(3);
    expect(board.counts.runningWorkers).toBe(1);
    expect(board.status).toBe("active");
  });

  it("marks all-workers-killed swarms as completed and normalizes residual unkilled coordinator", async () => {
    const stateDir = await makeTempDir("swarm-zombie-coord-");
    const nowMs = Date.parse("2026-11-29T12:00:00.000Z");

    await writeSwarmFixture({
      stateDir,
      brainId: "brain-zombie",
      mtimeMs: nowMs - 2 * 60 * 1000,
      swarmJson: JSON.stringify({ swarm_id: "swarm-zombie", backend: "local" }),
      membersJson: JSON.stringify({
        title: "已结束但残留 coordinator 的团队",
        members: {
          coordinator: {
            role: "coordinator",
            phase: "RUNNING",
            wake_mode: "mentions",
            killed: false,
            last_read_seq: 20,
          },
          "worker-1": {
            role: "worker",
            phase: "KILLED",
            killed: true,
            last_read_seq: 18,
          },
          "worker-2": {
            role: "worker",
            phase: "KILLED",
            killed: true,
            last_read_seq: 20,
          },
        },
      }),
    });

    const result = await scanSwarmBoards([stateDir], { nowMs });
    expect(result.boards).toHaveLength(1);
    const board = result.boards[0]!;
    expect(board.status).toBe("completed");
    expect(board.counts).toMatchObject({
      totalMembers: 3,
      activeMembers: 0,
      runningMembers: 0,
      waitingMembers: 0,
      killedMembers: 3,
      totalWorkers: 2,
      activeWorkers: 0,
      runningWorkers: 0,
    });
    const coordinator = board.members.find((member) => member.name === "coordinator");
    expect(coordinator?.killed).toBe(true);
    expect(coordinator?.phase).toBe("KILLED");
  });

  it("marks idle swarms completed after 30m without running members or 15m coordinator-only, while keeping live swarms active", async () => {
    const stateDir = await makeTempDir("swarm-timeouts-");
    const nowMs = Date.parse("2026-11-29T12:00:00.000Z");

    await writeSwarmFixture({
      stateDir,
      brainId: "brain-running",
      mtimeMs: nowMs - 45 * 60 * 1000,
      swarmJson: JSON.stringify({ swarm_id: "swarm-running", backend: "local" }),
      membersJson: JSON.stringify({
        title: "真正在跑的团队",
        members: {
          coordinator: {
            role: "coordinator",
            phase: "RUNNING",
            wake_mode: "mentions",
            killed: false,
          },
          "worker-live": {
            role: "worker",
            phase: "RUNNING",
            wake_mode: "working",
            killed: false,
          },
        },
      }),
    });

    await writeSwarmFixture({
      stateDir,
      brainId: "brain-waiting-fresh",
      mtimeMs: nowMs - 20 * 60 * 1000,
      swarmJson: JSON.stringify({ swarm_id: "swarm-waiting-fresh", backend: "local" }),
      membersJson: JSON.stringify({
        title: "短暂等待中的团队",
        members: {
          coordinator: { role: "coordinator", phase: "WAITING", killed: false },
          "worker-wait": { role: "worker", phase: "WAITING", killed: false },
        },
      }),
    });

    await writeSwarmFixture({
      stateDir,
      brainId: "brain-waiting-stale",
      mtimeMs: nowMs - 31 * 60 * 1000,
      swarmJson: JSON.stringify({ swarm_id: "swarm-waiting-stale", backend: "local" }),
      membersJson: JSON.stringify({
        title: "超 30 分钟静默的团队",
        members: {
          coordinator: { role: "coordinator", phase: "WAITING", killed: false },
          "worker-wait": { role: "worker", phase: "WAITING", killed: false },
        },
      }),
    });

    await writeSwarmFixture({
      stateDir,
      brainId: "brain-coord-fresh",
      mtimeMs: nowMs - 10 * 60 * 1000,
      swarmJson: JSON.stringify({ swarm_id: "swarm-coord-fresh", backend: "local" }),
      membersJson: JSON.stringify({
        title: "刚启动仅 coordinator",
        members: {
          coordinator: { role: "coordinator", phase: "WAITING", killed: false },
        },
      }),
    });

    await writeSwarmFixture({
      stateDir,
      brainId: "brain-coord-stale",
      mtimeMs: nowMs - 16 * 60 * 1000,
      swarmJson: JSON.stringify({ swarm_id: "swarm-coord-stale", backend: "local" }),
      membersJson: JSON.stringify({
        title: "超 15 分钟仅 coordinator",
        members: {
          coordinator: { role: "coordinator", phase: "RUNNING", killed: false },
        },
      }),
    });

    const result = await scanSwarmBoards([stateDir], { nowMs });
    const statusById = new Map(result.boards.map((board) => [board.swarmId, board.status]));
    expect(statusById.get("swarm-running")).toBe("active");
    expect(statusById.get("swarm-waiting-fresh")).toBe("active");
    expect(statusById.get("swarm-coord-fresh")).toBe("active");
    expect(statusById.get("swarm-waiting-stale")).toBe("completed");
    expect(statusById.get("swarm-coord-stale")).toBe("completed");

    // Active boards must always sort ahead of completed boards even when a completed board has a newer mtime.
    const orderedIds = result.boards.map((board) => board.swarmId);
    expect(orderedIds).toEqual([
      "swarm-coord-fresh",
      "swarm-waiting-fresh",
      "swarm-running",
      "swarm-coord-stale",
      "swarm-waiting-stale",
    ]);
  });

  it("supports ?activeOnly=1, drops >7d completed boards by default, and returns them with ?includeStale=1", async () => {
    const stateDir = await makeTempDir("swarm-filters-");
    const nowMs = Date.parse("2026-11-29T12:00:00.000Z");
    const dayMs = 24 * 60 * 60 * 1000;

    await writeSwarmFixture({
      stateDir,
      brainId: "brain-live",
      mtimeMs: nowMs - 60_000,
      swarmJson: JSON.stringify({ swarm_id: "swarm-live", backend: "local" }),
      membersJson: JSON.stringify({
        title: "活跃团队",
        members: {
          coordinator: { role: "coordinator", phase: "RUNNING", killed: false },
          "worker-a": { role: "worker", phase: "RUNNING", killed: false },
        },
      }),
    });

    await writeSwarmFixture({
      stateDir,
      brainId: "brain-recent-done",
      mtimeMs: nowMs - 2 * dayMs,
      swarmJson: JSON.stringify({ swarm_id: "swarm-recent-done", backend: "local" }),
      membersJson: JSON.stringify({
        title: "两天前已结束",
        members: {
          coordinator: { role: "coordinator", phase: "WAITING", killed: false },
          "worker-a": { role: "worker", phase: "KILLED", killed: true },
        },
      }),
    });

    await writeSwarmFixture({
      stateDir,
      brainId: "brain-stale-done",
      mtimeMs: nowMs - 9 * dayMs,
      swarmJson: JSON.stringify({ swarm_id: "swarm-stale-done", backend: "local" }),
      membersJson: JSON.stringify({
        title: "九天前陈旧目录",
        members: {
          coordinator: { role: "coordinator", phase: "WAITING", killed: false },
          "worker-a": { role: "worker", phase: "KILLED", killed: true },
        },
      }),
    });

    const defaultRes = await getSwarmBoards({ auth: "read", scanRoots: [stateDir], nowMs });
    expect(defaultRes.status).toBe(200);
    expect(
      (defaultRes.json as unknown as SwarmBoardsResponse).boards.map((board) => board.swarmId),
    ).toEqual(["swarm-live", "swarm-recent-done"]);

    const activeOnlyRes = await getSwarmBoards({
      auth: "read",
      scanRoots: [stateDir],
      query: "activeOnly=1",
      nowMs,
    });
    expect(activeOnlyRes.status).toBe(200);
    expect(
      (activeOnlyRes.json as unknown as SwarmBoardsResponse).boards.map((board) => board.swarmId),
    ).toEqual(["swarm-live"]);

    const includeStaleRes = await getSwarmBoards({
      auth: "read",
      scanRoots: [stateDir],
      query: "includeStale=1",
      nowMs,
    });
    expect(includeStaleRes.status).toBe(200);
    expect(
      (includeStaleRes.json as unknown as SwarmBoardsResponse).boards.map((board) => board.swarmId),
    ).toEqual(["swarm-live", "swarm-recent-done", "swarm-stale-done"]);
  });

  it("rereads only changed swarm files and reflects a removed board after the snapshot expires", async () => {
    const stateDir = await makeTempDir("swarm-file-cache-");
    let nowMs = Date.parse("2026-12-01T00:00:00.000Z");
    const boardText = JSON.stringify({ seq: 1, agent: "助手", text: "" });
    const fixture = {
      stateDir,
      brainId: "brain-cache",
      swarmJson: JSON.stringify({ swarm_id: "swarm-cache" }),
      membersJson: JSON.stringify({ title: "看板🚀", members: {} }),
      boardJsonl: boardText,
      mtimeMs: nowMs,
    };
    const swarmDir = await writeSwarmFixture(fixture);
    const routeLayer = createSwarmBoardRouteLayer({
      scanRoots: [stateDir],
      now: () => nowMs,
    }).pipe(Layer.provideMerge(makeAuthLayer("read")));
    const { handler, dispose } = HttpRouter.toWebHandler(routeLayer, { disableLogger: true });
    const request = async (query = "") => {
      const response = await handler(new Request(`http://localhost${SWARM_BOARDS_PATH}${query}`));
      expect(response.status).toBe(200);
      return (await response.json()) as SwarmBoardsResponse;
    };

    try {
      const open = vi.mocked(NodeFSP.open);
      open.mockClear();
      const cold = await request("?boardTail=0");
      expect(cold.boards[0]).toMatchObject({ title: "看板🚀", messages: [], truncatedBoard: true });
      expect(open).toHaveBeenCalledTimes(3);

      nowMs += 3_000;
      const warm = await request("?boardTail=10");
      expect(warm.boards[0]?.messages).toEqual([
        { seq: 1, agent: "助手", text: "", time: "", kind: null },
      ]);
      expect(open).toHaveBeenCalledTimes(3);

      nowMs += 3_000;
      const boardPath = NodePath.join(swarmDir, "board.jsonl");
      await NodeFSP.appendFile(
        boardPath,
        "\n" + JSON.stringify({ seq: 2, agent: "助手", text: "改好🚀" }),
      );
      const changed = await request("?boardTail=10");
      expect(changed.boards[0]?.messages.map((entry) => entry.text)).toEqual(["", "改好🚀"]);
      expect(open).toHaveBeenCalledTimes(4);

      nowMs += 3_000;
      await NodeFSP.unlink(boardPath);
      expect((await request("?boardTail=10")).boards[0]?.messages).toEqual([]);
      expect(open).toHaveBeenCalledTimes(4);
    } finally {
      await dispose();
    }
  });

  it("coalesces concurrent scans in-flight, caches snapshots for the 2.5s default TTL, bypasses with ?fresh=1, and recovers cleanly after scan failure", async () => {
    const root = await makeTempDir("swarm-coalesce-");
    let currentTimeMs = Date.parse("2026-11-30T00:00:00.000Z");

    let scanCalls = 0;
    let shouldFailNext = false;
    const releaseGates: Array<() => void> = [];
    let gateReady!: () => void;
    let firstScanEntered = new Promise<void>((resolve) => {
      gateReady = resolve;
    });

    const controlledScanner: typeof scanSwarmBoards = async () => {
      scanCalls += 1;
      const callNumber = scanCalls;
      if (callNumber === 1 || shouldFailNext) {
        const failThisCall = shouldFailNext;
        shouldFailNext = false;
        gateReady();
        await new Promise<void>((resolve) => {
          releaseGates.push(resolve);
        });
        if (failThisCall) {
          throw new Error("transient disk failure");
        }
      }
      return {
        scannedAt: `snapshot-${callNumber}`,
        boards: [],
        truncated: false,
      };
    };

    const routeLayer = createSwarmBoardRouteLayer({
      scanRoots: [root],
      scanBoards: controlledScanner,
      now: () => currentTimeMs,
    }).pipe(Layer.provideMerge(makeAuthLayer("read")));

    const { handler, dispose } = HttpRouter.toWebHandler(routeLayer, { disableLogger: true });
    try {
      // 1) Four simultaneous requests coalesce into a single in-flight disk scan.
      const burst = Array.from({ length: 4 }, () =>
        handler(new Request(`http://127.0.0.1:3773${SWARM_BOARDS_PATH}?limit=10&boardTail=20`)),
      );
      await firstScanEntered;
      expect(scanCalls).toBe(1);
      releaseGates.shift()?.();

      const burstResponses = await Promise.all(burst);
      const burstBodies = (await Promise.all(
        burstResponses.map((res) => res.json()),
      )) as SwarmBoardsResponse[];
      expect(burstResponses.every((res) => res.status === 200)).toBe(true);
      expect(burstBodies.map((body) => body.scannedAt)).toEqual([
        "snapshot-1",
        "snapshot-1",
        "snapshot-1",
        "snapshot-1",
      ]);
      expect(scanCalls).toBe(1);

      // 2) Within the 2.5s default TTL, subsequent requests hit the memory snapshot cache.
      currentTimeMs += 2_499;
      const cachedRes = await handler(
        new Request(`http://127.0.0.1:3773${SWARM_BOARDS_PATH}?limit=10&boardTail=20`),
      );
      expect(cachedRes.status).toBe(200);
      expect(((await cachedRes.json()) as SwarmBoardsResponse).scannedAt).toBe("snapshot-1");
      expect(scanCalls).toBe(1);

      // 3) Explicit ?fresh=1 bypasses the 2.5s cache immediately.
      const freshRes = await handler(
        new Request(`http://127.0.0.1:3773${SWARM_BOARDS_PATH}?limit=10&boardTail=20&fresh=1`),
      );
      expect(freshRes.status).toBe(200);
      expect(((await freshRes.json()) as SwarmBoardsResponse).scannedAt).toBe("snapshot-2");
      expect(scanCalls).toBe(2);

      // 4) At >= 2.5s elapsed, the snapshot expires and triggers a new scan.
      currentTimeMs += 2_500;
      const expiredRes = await handler(
        new Request(`http://127.0.0.1:3773${SWARM_BOARDS_PATH}?limit=10&boardTail=20`),
      );
      expect(expiredRes.status).toBe(200);
      expect(((await expiredRes.json()) as SwarmBoardsResponse).scannedAt).toBe("snapshot-3");
      expect(scanCalls).toBe(3);

      // 5) Failed in-flight scan propagates 500 to coalesced waiters and clears inFlight so retries succeed.
      currentTimeMs += 2_500;
      shouldFailNext = true;
      firstScanEntered = new Promise<void>((resolve) => {
        gateReady = resolve;
      });
      const failingBurst = [
        handler(new Request(`http://127.0.0.1:3773${SWARM_BOARDS_PATH}?limit=10&boardTail=20`)),
        handler(new Request(`http://127.0.0.1:3773${SWARM_BOARDS_PATH}?limit=10&boardTail=20`)),
      ];
      await firstScanEntered;
      expect(scanCalls).toBe(4);
      releaseGates.shift()?.();
      const failedResponses = await Promise.all(failingBurst);
      expect(failedResponses.map((res) => res.status)).toEqual([500, 500]);

      const recoveredRes = await handler(
        new Request(`http://127.0.0.1:3773${SWARM_BOARDS_PATH}?limit=10&boardTail=20`),
      );
      expect(recoveredRes.status).toBe(200);
      expect(((await recoveredRes.json()) as SwarmBoardsResponse).scannedAt).toBe("snapshot-5");
      expect(scanCalls).toBe(5);
    } finally {
      await dispose();
    }
  });
});
