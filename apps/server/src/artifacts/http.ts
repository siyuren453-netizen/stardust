import * as Effect from "effect/Effect";
import * as SafeMode from "../safeMode.ts";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { AuthOrchestrationReadScope } from "@t3tools/contracts";
import { assetFileResponse, authenticateRawRouteWithScope } from "../http.ts";
import { requestUrl } from "../requestUrl.ts";
import * as ArtifactWall from "./ArtifactWall.ts";
import { artifactVideoMimeType } from "./collection.ts";

export const routes = Layer.mergeAll(
  HttpRouter.add(
    "GET",
    "/api/artifact-wall/list",
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationReadScope);
      const request = yield* HttpServerRequest.HttpServerRequest;
      const url = requestUrl(request);
      if (Option.isNone(url)) return HttpServerResponse.empty({ status: 400 });
      const threadId = url.value.searchParams.get("threadId");
      const scope = url.value.searchParams.get("scope") ?? "thread";
      if (!threadId || threadId.length > 256 || !["thread", "project"].includes(scope))
        return HttpServerResponse.empty({ status: 400 });
      const wall = yield* ArtifactWall.ArtifactWall;
      const safeMode = yield* SafeMode.SafeMode;
      const artifacts = (yield* safeMode.active)
        ? []
        : yield* wall.list(threadId, scope as "thread" | "project");
      return HttpServerResponse.jsonUnsafe(
        { artifacts },
        { headers: { "cache-control": "no-store", "x-content-type-options": "nosniff" } },
      );
    }).pipe(
      Effect.catchTags({
        EnvironmentAuthInvalidError: () =>
          Effect.succeed(HttpServerResponse.empty({ status: 401 })),
        EnvironmentScopeRequiredError: () =>
          Effect.succeed(HttpServerResponse.empty({ status: 403 })),
      }),
      Effect.orElseSucceed(() => HttpServerResponse.empty({ status: 500 })),
    ),
  ),
  HttpRouter.add(
    "GET",
    "/api/artifact-wall/file/:id",
    Effect.gen(function* () {
      const params = yield* HttpRouter.params;
      const request = yield* HttpServerRequest.HttpServerRequest;
      const wall = yield* ArtifactWall.ArtifactWall;
      const id = params.id?.trim() ?? "";
      if (!id) return HttpServerResponse.empty({ status: 403 });
      const opened = yield* wall.open(id);
      if (!opened) return HttpServerResponse.empty({ status: 403 });
      const videoMimeType = artifactVideoMimeType(opened.artifact.extension);
      const response = yield* assetFileResponse(
        {
          path: opened.artifact.path,
          file: opened.file,
          fileName: opened.artifact.name,
          ...(videoMimeType ? { mimeType: videoMimeType } : {}),
        },
        request.headers.range,
      );
      return HttpServerResponse.setHeader(response, "cache-control", "private, no-store");
    }).pipe(Effect.orElseSucceed(() => HttpServerResponse.empty({ status: 403 }))),
    { redactedParams: ["id"] },
  ),
);
export const layer = routes.pipe(HttpRouter.provideRequest(ArtifactWall.layer));
