import {
  shouldDropFastRoutineSpan,
  type OtlpTraceRecord,
  type TraceRecord,
  type TraceSink,
} from "@t3tools/shared/observability";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

const routineSpanNames = new Set([
  "EnvironmentRpc.currentSession",
  "EnvironmentRpc.authorize",
  "EnvironmentRegistry.getEntry",
  "EnvironmentRegistry.withLeaseLock",
  "EnvironmentRegistry.acquireSupervisor",
  "EnvironmentRegistry.run",
]);

const successfulStatusCodes = new Set(["0", "1", "STATUS_CODE_UNSET", "STATUS_CODE_OK"]);

function isDroppableRoutine(record: OtlpTraceRecord): boolean {
  return (
    routineSpanNames.has(record.name) &&
    // Effect's OTLP exporter leaves the status unset for interruptions.
    record.attributes["effect.fiber.interrupted"] !== true &&
    !record.status?.message &&
    successfulStatusCodes.has(record.status?.code ?? "0") &&
    shouldDropFastRoutineSpan(record.spanId, record.durationMs, record.events.length)
  );
}

export class BrowserTraceCollector extends Context.Service<
  BrowserTraceCollector,
  {
    readonly record: (records: ReadonlyArray<TraceRecord>) => Effect.Effect<void>;
  }
>()("t3/observability/BrowserTraceCollector") {}

export const make = (
  sink: TraceSink,
  sampleRoutineSpans: boolean,
): BrowserTraceCollector["Service"] =>
  BrowserTraceCollector.of({
    record: Effect.fn("BrowserTraceCollector.record")(function (records) {
      return Effect.sync(() => {
        for (const record of records) {
          if (sampleRoutineSpans && record.type === "otlp-span" && isDroppableRoutine(record)) {
            continue;
          }
          sink.push(record);
        }
      });
    }),
  });

export const layer = (sink: TraceSink, sampleRoutineSpans: boolean) =>
  Layer.succeed(BrowserTraceCollector, make(sink, sampleRoutineSpans));
