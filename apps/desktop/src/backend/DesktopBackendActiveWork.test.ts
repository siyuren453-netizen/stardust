import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import { expect } from "vite-plus/test";

import * as ActiveWork from "./DesktopBackendActiveWork.ts";
import * as Pool from "./DesktopBackendPool.ts";
import * as Auth from "./DesktopLocalEnvironmentAuth.ts";

it.effect("counts live runs and background work on each authenticated ready backend", () =>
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

    const report = yield* Effect.gen(function* () {
      const service = yield* ActiveWork.DesktopBackendActiveWork;
      return yield* service.probe;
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
                HttpClient.make((request) =>
                  Effect.sync(() => {
                    const url = new URL(request.url);
                    requests.push(`${url.port} ${request.headers.authorization}`);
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
                  }),
                ),
              ),
            ),
          ),
        ),
      ),
    );

    expect(requests.sort()).toEqual([
      `4101 Bearer ${Pool.PRIMARY_INSTANCE_ID}`,
      `4101 Bearer ${Pool.PRIMARY_INSTANCE_ID}`,
      "4102 Bearer second",
      "4102 Bearer second",
    ]);
    expect(report).toEqual({
      activeTaskCount: 10,
      activeBuildCount: 2,
      activeBuildLabels: ["Build 4101", "Build 4102"],
    });
  }),
);
