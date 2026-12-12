import {
  ORCHESTRATION_PROTOCOL_HEADER,
  ORCHESTRATION_PROTOCOL_VERSION_TEXT,
  PRIMARY_LOCAL_ENVIRONMENT_ID,
} from "@t3tools/contracts";
import { isPullRequestWatchTask } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

import { parseActiveBuildsFromStatus, type ActiveWorkSummary } from "../updates/stardustUpdate.ts";
import * as DesktopBackendPool from "./DesktopBackendPool.ts";
import * as DesktopLocalEnvironmentAuth from "./DesktopLocalEnvironmentAuth.ts";

const activityStatuses = new Set(["preparing", "queued", "starting", "running", "waiting"]);
const ThreadActivity = Schema.Struct({
  status: Schema.String,
  activityRunStatus: Schema.optional(Schema.NullOr(Schema.String)),
  activeRunId: Schema.NullOr(Schema.String),
  pendingBackgroundTasks: Schema.optional(
    Schema.Array(
      Schema.Struct({ taskId: Schema.String, awaited: Schema.optional(Schema.Boolean) }),
    ),
  ),
});
const decodeShell = Schema.decodeUnknownEffect(
  Schema.Struct({
    threads: Schema.Array(ThreadActivity),
    archivedThreads: Schema.Array(ThreadActivity),
  }),
);
const empty = { activeTaskCount: 0, activeBuildCount: 0, activeBuildLabels: [] };

export class DesktopBackendActiveWork extends Context.Service<
  DesktopBackendActiveWork,
  { readonly probe: Effect.Effect<ActiveWorkSummary> }
>()("@t3tools/desktop/backend/DesktopBackendActiveWork") {}

export const layer = Layer.effect(
  DesktopBackendActiveWork,
  Effect.gen(function* () {
    const pool = yield* DesktopBackendPool.DesktopBackendPool;
    const auth = yield* DesktopLocalEnvironmentAuth.DesktopLocalEnvironmentAuth;
    const http = yield* HttpClient.HttpClient;
    const getJson = (origin: URL, path: string, token: string) =>
      http
        .execute(
          HttpClientRequest.get(new URL(path, origin)).pipe(
            HttpClientRequest.bearerToken(token),
            HttpClientRequest.setHeader(
              ORCHESTRATION_PROTOCOL_HEADER,
              ORCHESTRATION_PROTOCOL_VERSION_TEXT,
            ),
          ),
        )
        .pipe(
          Effect.flatMap((response) =>
            response.status === 200 ? response.json : Effect.succeed(null),
          ),
        );

    const probeBackend = Effect.fn("DesktopBackendActiveWork.probeBackend")(
      function* (instance: DesktopBackendPool.DesktopBackendInstance) {
        if (!(yield* instance.snapshot).ready) return empty;
        const config = yield* instance.currentConfig;
        if (Option.isNone(config)) return empty;
        const token = yield* (
          auth.getBackendBearerToken?.(instance) ??
          (instance.id === PRIMARY_LOCAL_ENVIRONMENT_ID
            ? auth.getBearerToken
            : Effect.succeed(null))
        );
        if (token === null) return empty;
        const origin = config.value.httpBaseUrl;
        const [activeTaskCount, builds] = yield* Effect.all(
          [
            getJson(origin, "/api/orchestration/shell", token).pipe(
              Effect.flatMap(decodeShell),
              Effect.map(
                ({ threads, archivedThreads }) =>
                  [...threads, ...archivedThreads].filter(
                    (thread) =>
                      activityStatuses.has(thread.status) ||
                      activityStatuses.has(thread.activityRunStatus ?? "") ||
                      thread.activeRunId !== null ||
                      thread.pendingBackgroundTasks?.some(
                        (task) => task.awaited === true || !isPullRequestWatchTask(task),
                      ),
                  ).length,
              ),
              Effect.orElseSucceed(() => 0),
            ),
            getJson(origin, "/api/custom/build-progress/status", token).pipe(
              Effect.map(parseActiveBuildsFromStatus),
              Effect.orElseSucceed(() => empty),
            ),
          ],
          { concurrency: "unbounded" },
        );
        return { activeTaskCount, ...builds };
      },
      (effect) =>
        effect.pipe(
          Effect.timeout("3 seconds"),
          Effect.orElseSucceed(() => empty),
        ),
    );

    const probe = Effect.gen(function* () {
      const summaries = yield* Effect.forEach(yield* pool.list, probeBackend, {
        concurrency: "unbounded",
      });
      return {
        activeTaskCount: summaries.reduce((count, summary) => count + summary.activeTaskCount, 0),
        activeBuildCount: summaries.reduce((count, summary) => count + summary.activeBuildCount, 0),
        activeBuildLabels: [...new Set(summaries.flatMap((summary) => summary.activeBuildLabels))],
      };
    });
    return DesktopBackendActiveWork.of({ probe });
  }),
);
