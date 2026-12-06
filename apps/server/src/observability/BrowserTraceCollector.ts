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

function isSuccessfulOtlpSpan(record: OtlpTraceRecord): boolean {
  const httpStatus = record.attributes["http.response.status_code"];
  const isHttpError = typeof httpStatus === "number" && httpStatus >= 400;
  return (
    // Effect's OTLP exporter leaves the status unset for interruptions.
    record.attributes["effect.fiber.interrupted"] !== true &&
    !isHttpError &&
    !record.status?.message &&
    successfulStatusCodes.has(record.status?.code ?? "0")
  );
}

function isDroppableRoutine(record: OtlpTraceRecord): boolean {
  return (
    routineSpanNames.has(record.name) &&
    isSuccessfulOtlpSpan(record) &&
    shouldDropFastRoutineSpan(record.spanId, record.durationMs, record.events.length)
  );
}

function isDroppableFastSuccess(record: OtlpTraceRecord, minSuccessDurationMs: number): boolean {
  return (
    minSuccessDurationMs > 0 &&
    record.events.length === 0 &&
    record.durationMs >= 0 &&
    record.durationMs < minSuccessDurationMs &&
    isSuccessfulOtlpSpan(record)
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
  minSuccessDurationMs = 0,
): BrowserTraceCollector["Service"] =>
  BrowserTraceCollector.of({
    record: Effect.fn("BrowserTraceCollector.record")(function (records) {
      return Effect.sync(() => {
        for (const record of records) {
          if (
            record.type === "otlp-span" &&
            ((sampleRoutineSpans && isDroppableRoutine(record)) ||
              isDroppableFastSuccess(record, minSuccessDurationMs))
          ) {
            continue;
          }
          sink.push(record);
        }
      });
    }),
  });

export const layer = (sink: TraceSink, sampleRoutineSpans: boolean, minSuccessDurationMs = 0) =>
  Layer.succeed(BrowserTraceCollector, make(sink, sampleRoutineSpans, minSuccessDurationMs));
