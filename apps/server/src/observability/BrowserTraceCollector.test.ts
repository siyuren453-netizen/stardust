import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  makeLocalFileTracer,
  makeTraceSink,
  routineSpan,
  type OtlpTraceRecord,
  type TraceRecord,
  type TraceSink,
} from "@t3tools/shared/observability";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Tracer from "effect/Tracer";

import * as BrowserTraceCollector from "./BrowserTraceCollector.ts";

// Counts and mean line sizes from a 2.17-hour 2.9.0 trace, scaled to 2.27 hours.
// The payloads below are synthetic and the rare failure, interruption and event cases are injected.
const operations = [
  { name: "EnvironmentRegistry.getEntry", fast: 3020, slow: 0, bytes: 1118 },
  { name: "EnvironmentRegistry.withLeaseLock", fast: 3020, slow: 0, bytes: 1124 },
  { name: "EnvironmentRegistry.acquireSupervisor", fast: 3020, slow: 0, bytes: 1127 },
  { name: "EnvironmentRpc.currentSession", fast: 2877, slow: 0, bytes: 1119 },
  { name: "EnvironmentRpc.authorize", fast: 2876, slow: 1, bytes: 1114 },
  { name: "EnvironmentRegistry.run", fast: 533, slow: 2347, bytes: 1104 },
  { name: "antigravityAuthSupport.splitStdoutLines", fast: 7288, slow: 0, bytes: 379 },
  { name: "antigravityAuthSupport.handleStdoutLine", fast: 7068, slow: 0, bytes: 379 },
  { name: "orchestrationV2.EventSink.write", fast: 9933, slow: 341, bytes: 591 },
  { name: "orchestrationV2.EventSink.providerBatch", fast: 6407, slow: 1621, bytes: 445 },
  {
    name: "resourceTelemetry.desktopTelemetryReceiver.recordSampleHealth",
    fast: 1273,
    slow: 0,
    bytes: 401,
  },
] as const;

const start = 1_764_800_000_000_000_000n;
const fast = 100_000n;
const slow = 10_000_000n;
const scaled = (count: number) => Math.round((count * 2.27) / 2.17287988667806);

const browserRecord = (name: string, spanId: string, duration: bigint): OtlpTraceRecord => ({
  type: "otlp-span",
  name,
  kind: "internal",
  traceId: "a".repeat(32),
  spanId,
  parentSpanId: "b".repeat(16),
  sampled: true,
  startTimeUnixNano: String(start),
  endTimeUnixNano: String(start + duration),
  durationMs: Number(duration) / 1_000_000,
  attributes: {},
  events: [],
  links: [],
  resourceAttributes: {},
  scope: { name: "test", attributes: {} },
  status: { code: "0" },
});

const lineBytes = (record: TraceRecord) => Buffer.byteLength(JSON.stringify(record)) + 1;

const routine = browserRecord("EnvironmentRpc.currentSession", "a".repeat(16), fast);
const important = [
  { ...routine, status: { code: "2" } },
  { ...routine, attributes: { "effect.fiber.interrupted": true } },
  { ...routine, events: [{ name: "diagnostic", timeUnixNano: String(start), attributes: {} }] },
  { ...routine, name: "EnvironmentRpc.request" },
  { ...routine, spanId: "a".repeat(14) + "00", status: { code: "1" } },
];

it.effect("reduces a representative 2.27-hour trace by at least 25 MB", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const directory = yield* fs.makeTempDirectoryScoped();

    const replay = Effect.fnUntraced(function* (sampleRoutineSpans: boolean) {
      let nextSpanId = "";
      let slowRows = 0;
      let fastRows = 0;
      const options = {
        filePath: path.join(directory, sampleRoutineSpans ? "after.ndjson" : "before.ndjson"),
        maxBytes: 64 * 1024 * 1024,
        maxFiles: 1,
        batchWindowMs: 1000,
      };
      const writer = yield* makeTraceSink(options);
      const sink: TraceSink = {
        ...writer,
        push: (record) => {
          if (record.durationMs >= 10) slowRows++;
          else fastRows++;
          writer.push(record);
        },
      };
      const tracer = yield* makeLocalFileTracer({
        ...options,
        sink,
        sampleRoutineSpans,
        delegate: Tracer.make({
          span: (options) => {
            const span = new Tracer.NativeSpan(options);
            span._spanId = nextSpanId;
            return span;
          },
        }),
      });
      const browser = BrowserTraceCollector.make(sink, sampleRoutineSpans);
      const parent = Option.some(
        Tracer.externalSpan({ traceId: "a".repeat(32), spanId: "b".repeat(16) }),
      );
      for (const operation of operations) {
        const isBrowser = operation.name.startsWith("Environment");
        const records: Array<OtlpTraceRecord> = [];
        const fastCount = scaled(operation.fast);
        const count = fastCount + scaled(operation.slow);
        for (let index = 1; index <= count; index++) {
          nextSpanId = index.toString(16).padStart(16, "0");
          const duration = index <= fastCount ? fast : slow;
          if (isBrowser) {
            const record = browserRecord(operation.name, nextSpanId, duration);
            const padding = "x".repeat(operation.bytes - lineBytes(record));
            records.push({ ...record, resourceAttributes: { context: padding } });
          } else {
            const span = tracer.span({
              name: operation.name,
              parent,
              annotations: Context.empty(),
              links: [],
              startTime: start,
              kind: "internal",
              root: false,
              sampled: true,
            });
            span.attribute("context", "x".repeat(operation.bytes - 365));
            if (sampleRoutineSpans) {
              for (const [key, value] of Object.entries(routineSpan)) span.attribute(key, value);
            }
            span.end(start + duration, Exit.void);
          }
        }
        yield* browser.record(records);
      }
      yield* browser.record(important);
      yield* writer.flush;
      const bytes = Number((yield* fs.stat(writer.filePath)).size);
      return { bytes, slowRows, fastRows };
    });

    const before = yield* replay(false);
    const after = yield* replay(true);
    assert.equal(
      before.fastRows,
      operations.reduce((sum, row) => sum + scaled(row.fast), important.length),
    );
    assert.equal(
      after.fastRows,
      operations.reduce((sum, row) => sum + Math.floor(scaled(row.fast) / 256), important.length),
    );
    assert.equal(
      before.slowRows,
      operations.reduce((sum, row) => sum + scaled(row.slow), 0),
    );
    assert.equal(after.slowRows, before.slowRows);
    assert.isAtLeast(before.bytes - after.bytes, 25_000_000);
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("keeps browser failures, interruptions, events and all records in diagnostic mode", () =>
  Effect.gen(function* () {
    const records = [...important, routine];
    const written: Array<TraceRecord> = [];
    const sink: TraceSink = {
      filePath: "unused",
      push: (record) => written.push(record),
      flush: Effect.void,
      flushSync: () => {},
      close: () => Effect.void,
    };
    yield* BrowserTraceCollector.make(sink, true).record(records);
    assert.deepEqual(written.splice(0), important);
    yield* BrowserTraceCollector.make(sink, false).record(records);
    assert.deepEqual(written, records);
  }),
);

it.effect(
  "drops fast silent successful browser spans below minSuccessDurationMs while preserving slow and error spans",
  () =>
    Effect.gen(function* () {
      const fastOk = browserRecord("web.backgroundActivity.report", "1".repeat(16), 5_000_000n);
      const slowOk = browserRecord("EnvironmentRpc.request", "2".repeat(16), 250_000_000n);
      const failed = { ...fastOk, spanId: "3".repeat(16), status: { code: "2" } };
      const httpErr = {
        ...fastOk,
        spanId: "4".repeat(16),
        attributes: { "http.response.status_code": 502 },
      };
      const interrupted = {
        ...fastOk,
        spanId: "5".repeat(16),
        attributes: { "effect.fiber.interrupted": true },
      };
      const withEvent = {
        ...fastOk,
        spanId: "6".repeat(16),
        events: [{ name: "diagnostic", timeUnixNano: String(start), attributes: {} }],
      };
      const written: Array<TraceRecord> = [];
      const sink: TraceSink = {
        filePath: "unused",
        push: (record) => written.push(record),
        flush: Effect.void,
        flushSync: () => {},
        close: () => Effect.void,
      };
      yield* BrowserTraceCollector.make(sink, true, 200).record([
        fastOk,
        slowOk,
        failed,
        httpErr,
        interrupted,
        withEvent,
      ]);
      assert.deepEqual(written, [slowOk, failed, httpErr, interrupted, withEvent]);
    }),
);
