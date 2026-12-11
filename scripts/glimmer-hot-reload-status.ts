#!/usr/bin/env node
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import { Command, Flag } from "effect/cli";
import {
  fields,
  glimmerRuntime,
  glimmerSessionToken,
  GlimmerScriptError,
  isGlimmerScriptError,
  localGlimmerRequest,
  runGlimmerCommand,
  runTool,
} from "./lib/glimmer-release-common.ts";

const activeStatuses = new Set<unknown>(["preparing", "queued", "starting", "running", "waiting"]);

export function countGlimmerActiveWork(shell: unknown, builds: unknown) {
  const { threads, archivedThreads } = fields(shell);
  const { ok, jobs } = fields(builds);
  if (
    !Array.isArray(threads) ||
    !Array.isArray(archivedThreads) ||
    ok !== true ||
    !Array.isArray(jobs)
  ) {
    return new GlimmerScriptError({ message: "微光状态接口返回了无法识别的数据。" });
  }
  return {
    activeTasks: [...threads, ...archivedThreads]
      .map(fields)
      .filter(
        (thread) =>
          activeStatuses.has(thread.status) ||
          activeStatuses.has(thread.activityRunStatus) ||
          thread.activeRunId != null,
      ).length,
    activeBuilds: jobs.map(fields).filter((job) => job.status === "running").length,
  };
}

const exactPort = (address: string, port: number) =>
  ["127.0.0.1", "0.0.0.0", "[::]", "[::1]", "*"].some((host) => address === `${host}:${port}`);

export const assertGlimmerListener = Effect.fn("Glimmer.assertListener")(function* (runtime: {
  readonly pid: number | null;
  readonly port: number;
}) {
  const platform = yield* HostProcess.Platform;
  const { pid, port } = runtime;
  if (pid !== null) {
    let owners: number[];
    if (platform === "win32") {
      const output = yield* runTool("netstat.exe", ["-ano", "-p", "tcp"]);
      owners = output.stdout.split(/\r?\n/u).flatMap((line) => {
        const [protocol, local, , state, owner] = line.trim().split(/\s+/u);
        return protocol === "TCP" && local && exactPort(local, port) && state === "LISTENING"
          ? [Number(owner)]
          : [];
      });
    } else if (platform === "darwin") {
      const output = yield* runTool(
        "/usr/sbin/lsof",
        ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-Fpn"],
        { allowFailure: true },
      );
      owners = [...output.stdout.matchAll(/^p(\d+)$/gmu)].map((match) => Number(match[1]));
    } else {
      const output = yield* runTool("ss", ["-H", "-ltnp", "sport", "=", `:${port}`]);
      owners = output.stdout
        .split(/\r?\n/u)
        .filter(Boolean)
        .flatMap((line) => {
          const [, , , local] = line.trim().split(/\s+/u);
          if (!local || !exactPort(local, port)) return [];
          const matches = [...line.matchAll(/pid=(\d+)/gu)];
          return matches.length > 0 ? matches.map((match) => Number(match[1])) : [0];
        });
    }
    if (owners.length > 0 && owners.every((owner) => owner === pid)) return;
  }
  return yield* new GlimmerScriptError({
    message: `无法确认 ${port} 端口由本机微光提供，请先启动微光并检查运行记录。`,
  });
});

export const glimmerHotReloadStatus = Effect.gen(function* () {
  const runtime = yield* glimmerRuntime;
  yield* assertGlimmerListener(runtime);
  const token = yield* glimmerSessionToken(runtime.stateDir);
  const [shell, builds] = yield* Effect.all(
    [
      localGlimmerRequest(runtime.port, "/api/orchestration/shell", token),
      localGlimmerRequest(runtime.port, "/api/custom/build-progress/status", token),
    ],
    { concurrency: "unbounded" },
  ).pipe(Effect.timeout("5 seconds"));
  const result = countGlimmerActiveWork(shell, builds);
  if (isGlimmerScriptError(result)) return yield* result;
  return result;
});

const cli = Command.make("glimmer-hot-reload-status", {
  assertIdle: Flag.Boolean("assert-idle").pipe(Flag.withDefault(false)),
}).pipe(
  Command.withHandler(({ assertIdle }) =>
    Effect.gen(function* () {
      const { activeTasks, activeBuilds } = yield* glimmerHotReloadStatus;
      const message = `本机微光有 ${activeTasks} 个活跃会话任务和 ${activeBuilds} 个运行中的构建。`;
      if (assertIdle && (activeTasks > 0 || activeBuilds > 0))
        return yield* new GlimmerScriptError({ message });
      yield* Console.log(message);
    }),
  ),
);

if (import.meta.main) runGlimmerCommand(cli);
