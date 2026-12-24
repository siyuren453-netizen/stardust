import { it } from "@effect/vitest";
import {
  ORCHESTRATION_PROTOCOL_HEADER,
  ORCHESTRATION_PROTOCOL_VERSION_TEXT,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import { expect } from "vite-plus/test";

import { hasActiveWork } from "../updates/stardustUpdate.ts";
import * as ActiveWork from "./DesktopBackendActiveWork.ts";
import * as Pool from "./DesktopBackendPool.ts";
import * as Auth from "./DesktopLocalEnvironmentAuth.ts";

const probe = (
  options: {
    readonly stall?: "shell" | "builds" | "both";
    readonly activeWorkStatus?: (port: string) => number;
    readonly repeat?: boolean;
  } = {},
) =>
  Effect.gen(function* () {
    const requests: string[] = [];
    const createBackend = (id: Pool.BackendInstanceId, port: number, ready: boolean) =>
      ({
        id,
        label: Effect.succeed(id),
        start: Effect.void,
        stop: () => Effect.void,
        snapshot: Effect.succeed({
          desiredRunning: true,
          ready,
          activePid: Option.none(),
          restartAttempt: 0,
          restartScheduled: false,
        }),
        currentConfig: Effect.succeedSome({
          httpBaseUrl: new URL(`http://127.0.0.1:${port}`),
        }) as Pool.DesktopBackendInstance["currentConfig"],
        bootstrapChanges: Stream.empty,
        waitForReady: () => Effect.succeed(ready),
      }) satisfies Pool.DesktopBackendInstance;

    const reports = yield* Effect.gen(function* () {
      const service = yield* ActiveWork.DesktopBackendActiveWork;
      const first = yield* service.probe;
      return options.repeat ? [first, yield* service.probe] : [first];
    }).pipe(
      Effect.provide(
        ActiveWork.layer.pipe(
          Layer.provide(
            Layer.mergeAll(
              Pool.layerTest([
                createBackend(Pool.PRIMARY_INSTANCE_ID, 4101, true),
                createBackend(Pool.BackendInstanceId("second"), 4102, true),
                createBackend(Pool.BackendInstanceId("starting"), 4103, false),
              ]),
              Layer.succeed(Auth.DesktopLocalEnvironmentAuth, {
                getBearerToken: Effect.die("Expected per-backend credentials"),
                getBackendBearerToken: (instance) => Effect.succeed(instance.id),
              }),
              Layer.succeed(
                HttpClient.HttpClient,
                HttpClient.make((request, url) => {
                  const endpoint =
                    url.pathname === "/api/orchestration/active-work"
                      ? "active-work"
                      : url.pathname.endsWith("/shell")
                        ? "shell"
                        : "builds";
                  if (
                    endpoint !== "active-work" &&
                    (options.stall === "both" || options.stall === endpoint)
                  ) {
                    return Effect.never;
                  }
                  return Effect.sync(() => {
                    expect(request.headers[ORCHESTRATION_PROTOCOL_HEADER.toLowerCase()]).toBe(
                      ORCHESTRATION_PROTOCOL_VERSION_TEXT,
                    );
                    requests.push(`${url.port} ${endpoint} ${request.headers.authorization}`);
                    if (endpoint === "active-work") {
                      const status = options.activeWorkStatus?.(url.port) ?? 404;
                      return HttpClientResponse.fromWeb(
                        request,
                        status === 200
                          ? Response.json({ activeTaskCount: 3 })
                          : new Response(null, { status }),
                      );
                    }
                    if (endpoint === "shell") {
                      expect(url.search).toBe("?omitIdleSubagents=1&omitOlderSettled=1");
                    }
                    const result = url.pathname.endsWith("/shell")
                      ? {
                          threads: [
                            { status: "running", activeRunId: null },
                            {
                              status: "completed",
                              activeRunId: null,
                              pendingBackgroundTasks: [
                                { kind: "command", taskId: "shell" },
                                { kind: "command", taskId: "another-shell" },
                              ],
                            },
                            {
                              status: "completed",
                              activeRunId: null,
                              pendingBackgroundTasks: [{ kind: "monitor", taskId: "log-monitor" }],
                            },
                            { status: "completed", activeRunId: null, pendingBackgroundTasks: [] },
                            {
                              status: "completed",
                              activeRunId: null,
                              pendingBackgroundTasks: [
                                {
                                  kind: "monitor",
                                  taskId: "pull-request-watch:host/repo#1",
                                },
                              ],
                            },
                          ],
                          archivedThreads: [
                            { status: "idle", activeRunId: "archived" },
                            {
                              status: "completed",
                              activeRunId: null,
                              pendingBackgroundTasks: [
                                {
                                  kind: "monitor",
                                  taskId: "pull-request-watch:host/repo#2",
                                  awaited: true,
                                },
                              ],
                            },
                          ],
                        }
                      : {
                          jobs: [
                            { status: "running", label: `Build ${url.port}` },
                            { status: "failed" },
                          ],
                        };
                    return HttpClientResponse.fromWeb(request, Response.json(result));
                  });
                }),
              ),
            ),
          ),
        ),
      ),
    );

    return { requests, report: reports[0]!, reports };
  });

it.effect("counts live runs and background work on each authenticated ready backend", () =>
  Effect.gen(function* () {
    const { requests, report } = yield* probe();
    expect(requests.sort()).toEqual([
      `4101 active-work Bearer ${Pool.PRIMARY_INSTANCE_ID}`,
      `4101 builds Bearer ${Pool.PRIMARY_INSTANCE_ID}`,
      `4101 shell Bearer ${Pool.PRIMARY_INSTANCE_ID}`,
      "4102 active-work Bearer second",
      "4102 builds Bearer second",
      "4102 shell Bearer second",
    ]);
    expect(report).toEqual({
      activeTaskCount: 10,
      activeBuildCount: 2,
      activeBuildLabels: ["Build 4101", "Build 4102"],
    });
  }),
);

it.effect("prefers the active-work route and remembers a 404 for just that backend", () =>
  Effect.gen(function* () {
    const { requests, reports } = yield* probe({
      activeWorkStatus: (port) => (port === "4101" ? 200 : 404),
      repeat: true,
    });
    expect(requests.filter((request) => request.startsWith("4101 active-work "))).toHaveLength(2);
    expect(requests.filter((request) => request.startsWith("4101 shell "))).toHaveLength(0);
    expect(requests.filter((request) => request.startsWith("4102 active-work "))).toHaveLength(1);
    expect(requests.filter((request) => request.startsWith("4102 shell "))).toHaveLength(2);
    expect(reports).toEqual([
      { activeTaskCount: 8, activeBuildCount: 2, activeBuildLabels: ["Build 4101", "Build 4102"] },
      { activeTaskCount: 8, activeBuildCount: 2, activeBuildLabels: ["Build 4101", "Build 4102"] },
    ]);
  }),
);

it.effect("marks an active-work error incomplete without fetching the shell", () =>
  Effect.gen(function* () {
    const { requests, report } = yield* probe({ activeWorkStatus: () => 503 });
    expect(requests.some((request) => request.includes(" shell "))).toBe(false);
    expect(report).toEqual({
      activeTaskCount: 0,
      activeBuildCount: 2,
      activeBuildLabels: ["Build 4101", "Build 4102"],
      probeIncomplete: true,
    });
  }),
);

it.effect.each(["shell", "builds", "both"] as const)(
  "pauses installation and preserves confirmed counts when %s times out",
  (stalled) =>
    Effect.gen(function* () {
      const pending = yield* Effect.forkChild(probe({ stall: stalled }));
      yield* TestClock.adjust("3 seconds");
      const { report } = yield* Fiber.join(pending);
      expect(report.activeTaskCount).toBe(stalled === "builds" ? 10 : 0);
      expect(report.activeBuildCount).toBe(stalled === "shell" ? 2 : 0);
      expect(report.probeIncomplete).toBe(true);
      expect(hasActiveWork(report)).toBe(true);
    }),
);
