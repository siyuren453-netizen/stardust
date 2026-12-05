import * as HostProcess from "@t3tools/shared/HostProcess";
import * as SharedObservability from "@t3tools/shared/observability";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as References from "effect/References";
import * as OtlpExporter from "effect/observability/OtlpExporter";
import * as OtlpLogger from "effect/observability/OtlpLogger";

import * as ServerConfig from "./config.ts";
import * as OtlpExportFailures from "./observability/OtlpExportFailures.ts";

const redactingCredentials = <Output>(logger: Logger.Logger<unknown, Output>) =>
  Logger.make<unknown, Output>((options) => {
    const annotations = options.fiber.getRef(References.CurrentLogAnnotations);
    const safeAnnotations = SharedObservability.redactLogValue(annotations) as typeof annotations;
    const redacted = {
      ...options,
      message: SharedObservability.redactLogValue(options.message),
      cause: SharedObservability.redactCauseCredentials(options.cause),
    };
    if (annotations === safeAnnotations) return logger.log(redacted);
    // Effect reads annotations synchronously from the fiber inside each logger.
    const context = options.fiber.context;
    options.fiber.setContext(
      Context.add(context, References.CurrentLogAnnotations, safeAnnotations),
    );
    try {
      return logger.log(redacted);
    } finally {
      options.fiber.setContext(context);
    }
  });

export const layer = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const hostName = yield* HostProcess.Hostname;
  const layerMinimumLogLevel = Layer.succeed(References.MinimumLogLevel, config.logLevel);

  const logs = config.otlpLogsExport;
  const otlpLogger =
    config.otlpLogsUrl === undefined
      ? undefined
      : OtlpLogger.make({
          url: config.otlpLogsUrl,
          exportInterval: `${logs.exportIntervalMs} millis`,
          headers: logs.headers,
          resource: ServerConfig.otlpResource(config, hostName),
        }).pipe(Effect.map(redactingCredentials));

  // Logger.layer replaces the whole set; name every logger here.
  // OTLP includes traced messages as log records, so also using tracerLogger would duplicate in-span exports.
  const layerLogger = Logger.layer(
    otlpLogger === undefined
      ? [redactingCredentials(Logger.consolePretty()), redactingCredentials(Logger.tracerLogger)]
      : [redactingCredentials(Logger.consolePretty()), otlpLogger],
    { mergeWithExisting: false },
  ).pipe(
    Layer.provide(OtlpExporter.layerFlusher),
    Layer.provide(OtlpExportFailures.layer("logs")),
    Layer.provide(SharedObservability.layerOtlpSerialization(logs.protocol)),
  );

  return Layer.mergeAll(layerLogger, layerMinimumLogLevel);
}).pipe(Layer.unwrap);
