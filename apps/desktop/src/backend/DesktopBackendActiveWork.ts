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
const decodeActiveWork = Schema.decodeUnknownEffect(
  Schema.Struct({ activeTaskCount: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)) }),
);
const empty: ActiveWorkSummary = { activeTaskCount: 0, activeBuildCount: 0, activeBuildLabels: [] };
const unknown: ActiveWorkSummary = { ...empty, probeIncomplete: true };
const decodeBuilds = Schema.decodeUnknownEffect(
  Schema.Struct({ jobs: Schema.Array(Schema.Struct({ status: Schema.String })) }),
);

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
    const activeWorkUnsupported = new WeakSet<DesktopBackendPool.DesktopBackendInstance>();
    const getResponse = (origin: URL, path: string, token: string) =>
      http.execute(
        HttpClientRequest.get(new URL(path, origin)).pipe(
          HttpClientRequest.bearerToken(token),
          HttpClientRequest.setHeader(
            ORCHESTRATION_PROTOCOL_HEADER,
            ORCHESTRATION_PROTOCOL_VERSION_TEXT,
          ),
        ),
      );
    const getJson = (origin: URL, path: string, token: string) =>
      getResponse(origin, path, token).pipe(
        Effect.flatMap((response) =>
          response.status === 200 ? response.json : Effect.succeed(null),
        ),
      );

    // Bound acquiring credentials separately. Once queries start, a slow endpoint
    // must not erase a positive result already observed on the other endpoint.
    const prepare = Effect.fn("DesktopBackendActiveWork.prepare")(
      function* (instance: DesktopBackendPool.DesktopBackendInstance) {
        if (!(yield* instance.snapshot).ready) return empty;
        const config = yield* instance.currentConfig;
        if (Option.isNone(config)) return unknown;
        const token = yield* (
          auth.getBackendBearerToken?.(instance) ??
          (instance.id === PRIMARY_LOCAL_ENVIRONMENT_ID
            ? auth.getBearerToken
            : Effect.succeed(null))
        );
        if (token === null) return unknown;
        return { origin: config.value.httpBaseUrl, token };
      },
      (effect) =>
        effect.pipe(
          Effect.timeout("3 seconds"),
          Effect.orElseSucceed(() => unknown),
        ),
    );

    const probeBackend = Effect.fn("DesktopBackendActiveWork.probeBackend")(function* (
      instance: DesktopBackendPool.DesktopBackendInstance,
    ): Effect.fn.Return<ActiveWorkSummary> {
      const ready = yield* prepare(instance);
      if (!("origin" in ready)) return ready;
      const { origin, token } = ready;
      const shellActiveTaskCount = getJson(
        origin,
        "/api/orchestration/shell?omitIdleSubagents=1&omitOlderSettled=1",
        token,
      ).pipe(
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
      );
      const [activeTaskCount, builds] = yield* Effect.all(
        [
          (activeWorkUnsupported.has(instance)
            ? shellActiveTaskCount
            : getResponse(origin, "/api/orchestration/active-work", token).pipe(
                Effect.flatMap((response) =>
                  response.status === 404
                    ? Effect.sync(() => activeWorkUnsupported.add(instance)).pipe(
                        Effect.andThen(shellActiveTaskCount),
                      )
                    : response.status === 200
                      ? response.json.pipe(
                          Effect.flatMap(decodeActiveWork),
                          Effect.map((result) => result.activeTaskCount),
                        )
                      : Effect.succeed(null),
                ),
              )
          ).pipe(
            Effect.timeout("3 seconds"),
            Effect.orElseSucceed(() => null),
          ),
          getJson(origin, "/api/custom/build-progress/status", token).pipe(
            Effect.tap(decodeBuilds),
            Effect.map(parseActiveBuildsFromStatus),
            Effect.timeout("3 seconds"),
            Effect.orElseSucceed(() => null),
          ),
        ],
        { concurrency: "unbounded" },
      );
      return {
        ...(builds ?? empty),
        activeTaskCount: activeTaskCount ?? 0,
        ...(activeTaskCount === null || builds === null ? { probeIncomplete: true } : {}),
      };
    });

    const probe = Effect.gen(function* () {
      const summaries = yield* Effect.forEach(yield* pool.list, probeBackend, {
        concurrency: "unbounded",
      });
      return {
        activeTaskCount: summaries.reduce((count, summary) => count + summary.activeTaskCount, 0),
        activeBuildCount: summaries.reduce((count, summary) => count + summary.activeBuildCount, 0),
        activeBuildLabels: [
          ...new Set(summaries.flatMap((summary) => summary.activeBuildLabels ?? [])),
        ],
        ...(summaries.some((summary) => summary.probeIncomplete) ? { probeIncomplete: true } : {}),
      };
    });
    return DesktopBackendActiveWork.of({ probe });
  }),
);
