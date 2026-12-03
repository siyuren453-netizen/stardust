import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";

import * as ServerConfig from "../config.ts";
import * as ProviderSessionManager from "../orchestration-v2/ProviderSessionManager.ts";
import * as DatabaseStorage from "../persistence/DatabaseStorage.ts";
import { forkParked } from "../serverActivation.ts";
import { cleanAntigravityCache } from "./antigravityCacheRetention.ts";
import { trimArchivedToolOutput } from "./archivedToolOutput.ts";

const INITIAL_DELAY = "3 minutes";
const INTERVAL = "24 hours";

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const { stateDir } = yield* ServerConfig.ServerConfig;
    const sessions = yield* ProviderSessionManager.ProviderSessionManagerV2;
    const storage = yield* DatabaseStorage.DatabaseStorage;
    const run = Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      yield* cleanAntigravityCache(stateDir, now, sessions.isLive).pipe(
        Effect.matchEffect({
          onFailure: () => Effect.logWarning("Gemini 缓存自动清理未完成"),
          onSuccess: (summary) => Effect.logInfo("Gemini 缓存自动清理完成", summary),
        }),
      );
      yield* trimArchivedToolOutput(now, storage.reclaim).pipe(
        Effect.matchEffect({
          onFailure: () => Effect.logWarning("归档会话输出自动精简未完成"),
          onSuccess: (items) => Effect.logInfo("归档会话输出自动精简完成", { items }),
        }),
      );
    });
    yield* forkParked(
      Effect.sleep(INITIAL_DELAY).pipe(
        Effect.andThen(run.pipe(Effect.repeat(Schedule.spaced(INTERVAL)))),
      ),
    );
  }),
);
