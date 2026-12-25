import { AuthOrchestrationReadScope } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { authenticateRawRouteWithScope } from "../http.ts";
import * as Bots from "./botHomeService.ts";
import * as Build from "./buildProgressService.ts";
import * as Files from "./fileTransferService.ts";
import * as Rooms from "./groupRoomsService.ts";
import * as LoadQueue from "./heavyLoadQueueService.ts";
import * as MailButler from "./mailButlerService.ts";
import * as Peers from "./peerThreadDispatchService.ts";
import * as PersonalSync from "./personalSyncService.ts";
import * as Metrics from "./systemMetricsService.ts";

const topics = [
  "file-transfer",
  "build-progress",
  "peer-dispatch",
  "system-metrics",
  "group-rooms",
  "load-queue",
  "bots",
  "mail-butler",
  "personal-sync",
] as const;
const decodeTopics = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Literals(topics)).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(topics.length),
  ),
);

const listen = Effect.fn("CustomEvents.listen")(function* <A>(
  subscribe: (listener: (event: A) => void) => () => void,
) {
  const queue = yield* Queue.sliding<A>(32);
  yield* Effect.acquireRelease(
    Effect.sync(() =>
      subscribe((event) => {
        Queue.offerUnsafe(queue, event);
      }),
    ),
    (unsubscribe) => Effect.sync(unsubscribe),
  );
  return Stream.fromQueue(queue);
});

function frames<A, E, R>(topic: (typeof topics)[number], stream: Stream.Stream<A, E, R>) {
  return stream.pipe(
    Stream.mapEffect((payload, index) =>
      Effect.map(
        Clock.currentTimeMillis,
        (timestamp) =>
          `event: ${topic}\ndata: ${JSON.stringify({ topic, kind: index === 0 ? "snapshot" : "update", payload, timestamp })}\n\n`,
      ),
    ),
  );
}

const handler = Effect.gen(function* () {
  yield* authenticateRawRouteWithScope(AuthOrchestrationReadScope);
  const query = yield* HttpServerRequest.schemaSearchParams(
    Schema.Struct({ topics: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))) }),
  );
  const selected = yield* decodeTopics(
    query.topics === undefined ? topics : [...new Set(query.topics.split(","))],
  );
  const streams: Stream.Stream<string>[] = [];
  for (const topic of selected) {
    switch (topic) {
      case "file-transfer": {
        const files = yield* Files.FileTransferService;
        const updates = yield* listen(files.subscribe);
        const snapshot = yield* files.listItems;
        streams.push(
          frames(
            topic,
            Stream.concat(
              Stream.make(snapshot),
              updates.pipe(Stream.filter((event) => event.version > snapshot.version)),
            ),
          ),
        );
        break;
      }
      case "build-progress": {
        const builds = yield* Build.BuildProgressService;
        const now = yield* Clock.currentTimeMillis;
        streams.push(
          frames(
            topic,
            yield* listen<Build.BuildProgressSnapshot>((listener) =>
              builds.subscribe(listener, now),
            ),
          ),
        );
        break;
      }
      case "peer-dispatch": {
        const peers = yield* Peers.PeerThreadDispatchService;
        const updates = yield* listen(peers.subscribe);
        const snapshot = yield* peers.listActiveWaits;
        streams.push(
          frames(
            topic,
            Stream.concat(
              Stream.make(snapshot),
              updates.pipe(Stream.filter((event) => event.updatedAt >= snapshot.updatedAt)),
            ),
          ),
        );
        break;
      }
      case "system-metrics": {
        const metrics = yield* Metrics.SystemMetricsService;
        streams.push(frames(topic, metrics.summaries));
        break;
      }
      case "group-rooms": {
        const rooms = yield* Rooms.GroupRoomsService;
        streams.push(frames(topic, yield* rooms.subscribe));
        break;
      }
      case "load-queue": {
        const queue = yield* LoadQueue.HeavyLoadQueueService;
        const updates = yield* listen(queue.subscribe);
        const snapshot = yield* queue.getStatus;
        streams.push(
          frames(
            topic,
            Stream.concat(
              Stream.make(snapshot),
              updates.pipe(Stream.filter((event) => event.version > snapshot.version)),
            ),
          ),
        );
        break;
      }
      case "bots": {
        const bots = yield* Bots.BotHomeService;
        const updates = yield* bots.subscribe;
        streams.push(frames(topic, Stream.concat(Stream.make({ ready: true }), updates)));
        break;
      }
      case "mail-butler": {
        const updates = yield* listen(MailButler.subscribeMailButlerChanges);
        streams.push(frames(topic, Stream.concat(Stream.make({ ready: true }), updates)));
        break;
      }
      case "personal-sync": {
        const personalSync = yield* PersonalSync.PersonalSyncService;
        const updates = yield* listen(personalSync.subscribe);
        const snapshot = yield* personalSync.getState;
        streams.push(
          frames(
            topic,
            Stream.concat(
              Stream.make({ version: snapshot.version, updatedAt: snapshot.updatedAt }),
              updates.pipe(Stream.filter((event) => event.version > snapshot.version)),
            ),
          ),
        );
        break;
      }
    }
  }
  const heartbeat = Stream.tick("20 seconds").pipe(Stream.drop(1), Stream.as(": ping\n\n"));
  return HttpServerResponse.stream(
    Stream.mergeAll([...streams, heartbeat], { concurrency: "unbounded" }).pipe(Stream.encodeText),
    {
      contentType: "text/event-stream",
      headers: { "cache-control": "no-cache, no-transform", "x-accel-buffering": "no" },
    },
  );
});

const failure = (status: number, error: string) =>
  Effect.succeed(
    HttpServerResponse.jsonUnsafe(
      { ok: false, error },
      { status, headers: { "cache-control": "no-store" } },
    ),
  );

export const layer = HttpRouter.add(
  "GET",
  "/api/custom/events",
  handler.pipe(
    Effect.catchTags({
      SchemaError: () => failure(400, "订阅主题无效。"),
      EnvironmentAuthInvalidError: () => failure(401, "请先登录。"),
      EnvironmentScopeRequiredError: () => failure(403, "缺少订阅权限。"),
      EnvironmentInternalError: () => failure(500, "无法验证身份。"),
      FileTransferStorageError: () => failure(500, "无法读取文件列表。"),
      GroupRoomsStorageError: () => failure(500, "无法读取群聊。"),
      PeerThreadDispatchStorageError: () => failure(500, "无法读取派单状态。"),
    }),
  ),
);
