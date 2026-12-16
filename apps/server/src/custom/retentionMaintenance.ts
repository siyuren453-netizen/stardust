import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as SafeMode from "../safeMode.ts";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";
import * as Schedule from "effect/Schedule";

import * as ServerConfig from "../config.ts";
import * as ProviderSessionManager from "../orchestration-v2/ProviderSessionManager.ts";
import * as DatabaseStorage from "../persistence/DatabaseStorage.ts";
import { forkParked } from "../serverActivation.ts";
import { cleanAntigravityCache } from "./antigravityCacheRetention.ts";
import { trimArchivedToolOutput } from "./archivedToolOutput.ts";
import { rotateRuntimeLogs } from "./worktreeAndLogRetention.ts";

const INITIAL_DELAY = "3 minutes";
const INTERVAL = "24 hours";
const INTERVAL_MS = 86_400_000;

export const runArchivedToolOutputRetention = Effect.fn(
  "RetentionMaintenance.runArchivedToolOutputRetention",
)(function* (stateDir: string, now: number, reclaim: Effect.Effect<void>) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const stamp = path.join(stateDir, "archived-tool-output-trimmed-at");
  const lastRun = yield* fs.readFileString(stamp).pipe(
    Effect.map(Number),
    Effect.orElseSucceed(() => NaN),
  );
  if (lastRun > 0 && lastRun <= now && now - lastRun < INTERVAL_MS) return null;
  const items = yield* trimArchivedToolOutput(now, reclaim);
  const completedAt = yield* Clock.currentTimeMillis;
  yield* fs.writeFileString(stamp, String(completedAt));
  return items;
});

export const prunePeerDispatchHistory = Effect.fn("RetentionMaintenance.prunePeerDispatchHistory")(
  function* (now: number) {
    const sql = yield* SqlClient.SqlClient;
    const cutoff = now - 30 * INTERVAL_MS;
    yield* sql`
      DELETE FROM peer_thread_tasks
      WHERE status IN ('completed', 'cancelled') AND updated_at_ms < ${cutoff}
    `;
  },
);

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const { stateDir } = yield* ServerConfig.ServerConfig;
    const sessions = yield* ProviderSessionManager.ProviderSessionManagerV2;
    const storage = yield* DatabaseStorage.DatabaseStorage;
    const safeMode = yield* SafeMode.SafeMode;
    const run = Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      yield* prunePeerDispatchHistory(now).pipe(
        Effect.catch(() => Effect.logWarning("派单历史自动清理未完成")),
      );
      yield* cleanAntigravityCache(stateDir, now, sessions.isLive).pipe(
        Effect.matchEffect({
          onFailure: () => Effect.logWarning("Gemini 缓存自动清理未完成"),
          onSuccess: (summary) => Effect.logInfo("Gemini 缓存自动清理完成", summary),
        }),
      );
      yield* runArchivedToolOutputRetention(stateDir, now, storage.reclaim).pipe(
        Effect.matchEffect({
          onFailure: () => Effect.logWarning("归档会话输出自动精简未完成"),
          onSuccess: (items) =>
            items === null ? Effect.void : Effect.logInfo("归档会话输出自动精简完成", { items }),
        }),
      );
      // Only storageCleanup owns worktree removal: it enforces user settings,
      // deletion/merge policy and live workspace leases. Do not race it here.
      yield* rotateRuntimeLogs(stateDir, now).pipe(
        Effect.catch(() => Effect.logWarning("运行日志自动清理未完成")),
      );
    });
    yield* forkParked(
      Effect.sleep(INITIAL_DELAY).pipe(
        Effect.andThen(safeMode.awaitExit),
        Effect.andThen(run.pipe(Effect.repeat(Schedule.spaced(INTERVAL)))),
      ),
    );
  }),
);
