import {
  PhoneControlCapability,
  PhoneControlDeviceDescriptor,
  PhoneControlPlatform,
  phoneControlRequiredCapability,
  type PhoneControlActionPayload,
  type PhoneControlCommandRequest,
  type PhoneControlCommandResponse,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as SecureRandom from "effect/crypto/SecureRandom";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SynchronizedRef from "effect/SynchronizedRef";

const DEFAULT_INVOKE_TIMEOUT_MS = 45_000;
const MAX_INVOKE_TIMEOUT_MS = 120_000;
const MAX_DEVICE_REQUESTS = 32;

export const PhoneControlCancelReason = Schema.Literals(["timeout", "cancelled"]);
export type PhoneControlCancelReason = typeof PhoneControlCancelReason.Type;

export const PhoneControlCancelPayload = Schema.Struct({
  requestId: Schema.String,
  reason: PhoneControlCancelReason,
});

export type PhoneControlStreamEvent =
  | {
      readonly type: "command";
      readonly request: PhoneControlCommandRequest;
    }
  | {
      readonly type: "cancel";
      readonly requestId: string;
      readonly reason: PhoneControlCancelReason;
    };

export type PhoneControlDeviceRegistration = Omit<
  PhoneControlDeviceDescriptor,
  "connectedAt" | "lastSeenAt"
> & {
  readonly ownerSessionId: string;
};

export interface PhoneControlInvokeInput {
  readonly deviceId?: string;
  readonly payload: PhoneControlActionPayload;
  readonly timeoutMs?: number;
  readonly taskId?: string;
  readonly callerLabel?: string;
  readonly reason?: string;
}

export interface PhoneControlDeviceConnection {
  readonly descriptor: PhoneControlDeviceDescriptor;
  readonly stream: Stream.Stream<PhoneControlStreamEvent>;
  readonly disconnect: Effect.Effect<void>;
}

export class PhoneControlDeviceOwnershipConflictError extends Schema.TaggedError<PhoneControlDeviceOwnershipConflictError>()(
  "PhoneControlDeviceOwnershipConflictError",
  { deviceId: Schema.String },
) {
  override get message(): string {
    return `Phone device "${this.deviceId}" is already connected by another authenticated session.`;
  }
}

export class PhoneControlResponseForbiddenError extends Schema.TaggedError<PhoneControlResponseForbiddenError>()(
  "PhoneControlResponseForbiddenError",
  { requestId: Schema.String },
) {
  override get message(): string {
    return `Authenticated session is not authorized to respond to request "${this.requestId}".`;
  }
}

export class PhoneControlNoDeviceError extends Schema.TaggedError<PhoneControlNoDeviceError>()(
  "PhoneControlNoDeviceError",
  { requestedDeviceId: Schema.optional(Schema.String) },
) {
  override get message(): string {
    return this.requestedDeviceId === undefined
      ? "No phone is connected for remote control. Enable Phone Control in the Glimmer mobile app first."
      : `Phone device "${this.requestedDeviceId}" is not connected. Call phone_list to inspect connected phones.`;
  }
}

export class PhoneControlAmbiguousDeviceError extends Schema.TaggedError<PhoneControlAmbiguousDeviceError>()(
  "PhoneControlAmbiguousDeviceError",
  {
    devices: Schema.Array(
      Schema.Struct({
        deviceId: Schema.String,
        label: Schema.String,
        platform: PhoneControlPlatform,
      }),
    ),
  },
) {
  override get message(): string {
    const summary = this.devices
      .map((device) => `${device.label} (${device.deviceId}, ${device.platform})`)
      .join(", ");
    return `Multiple phones are connected (${summary}). Pass deviceId to pick one.`;
  }
}

export class PhoneControlCapabilityUnsupportedError extends Schema.TaggedError<PhoneControlCapabilityUnsupportedError>()(
  "PhoneControlCapabilityUnsupportedError",
  {
    deviceId: Schema.String,
    capability: PhoneControlCapability,
    controlMode: PhoneControlDeviceDescriptor.fields.controlMode,
  },
) {
  override get message(): string {
    return `Phone "${this.deviceId}" (${this.controlMode}) does not support "${this.capability}". Run phone_diagnostics for setup guidance.`;
  }
}

export class PhoneControlDeviceDisconnectedError extends Schema.TaggedError<PhoneControlDeviceDisconnectedError>()(
  "PhoneControlDeviceDisconnectedError",
  {
    deviceId: Schema.String,
    requestId: Schema.String,
  },
) {
  override get message(): string {
    return `Phone "${this.deviceId}" disconnected before completing request ${this.requestId}.`;
  }
}

export class PhoneControlTimeoutError extends Schema.TaggedError<PhoneControlTimeoutError>()(
  "PhoneControlTimeoutError",
  {
    deviceId: Schema.String,
    requestId: Schema.String,
    timeoutMs: Schema.Number,
  },
) {
  override get message(): string {
    return `Phone "${this.deviceId}" did not respond within ${this.timeoutMs}ms (request ${this.requestId}).`;
  }
}

export class PhoneControlDeviceBusyError extends Schema.TaggedError<PhoneControlDeviceBusyError>()(
  "PhoneControlDeviceBusyError",
  { deviceId: Schema.String },
) {
  override get message(): string {
    return `Phone "${this.deviceId}" has too many outstanding requests.`;
  }
}

export type PhoneControlBrokerError =
  | PhoneControlDeviceBusyError
  | PhoneControlNoDeviceError
  | PhoneControlAmbiguousDeviceError
  | PhoneControlCapabilityUnsupportedError
  | PhoneControlDeviceDisconnectedError
  | PhoneControlTimeoutError;

export class PhoneControlBrokerService extends Context.Service<
  PhoneControlBrokerService,
  {
    readonly connectDevice: (
      descriptor: PhoneControlDeviceRegistration,
    ) => Effect.Effect<
      PhoneControlDeviceConnection,
      PhoneControlDeviceOwnershipConflictError,
      Scope.Scope
    >;
    readonly touchDevice: (deviceId: string) => Effect.Effect<void>;
    readonly listDevices: Effect.Effect<readonly PhoneControlDeviceDescriptor[]>;
    readonly invoke: (
      input: PhoneControlInvokeInput,
    ) => Effect.Effect<PhoneControlCommandResponse, PhoneControlBrokerError>;
    readonly respond: (
      response: PhoneControlCommandResponse,
      callerSessionId: string,
    ) => Effect.Effect<boolean, PhoneControlResponseForbiddenError>;
  }
>()("t3/custom/phoneControlBrokerService") {}

interface DeviceConnection {
  readonly descriptor: PhoneControlDeviceDescriptor;
  readonly ownerSessionId: string;
  readonly capabilities: ReadonlySet<PhoneControlCapability>;
  readonly queue: Queue.Queue<PhoneControlStreamEvent, Cause.Done>;
}

interface PendingRequest {
  readonly deadlineAtMs: number;
  readonly delivered: boolean;
  readonly requestId: string;
  readonly deviceId: string;
  readonly ownerSessionId: string;
  readonly queue: DeviceConnection["queue"];
  readonly deferred: Deferred.Deferred<PhoneControlCommandResponse, PhoneControlBrokerError>;
}

interface BrokerState {
  readonly devices: ReadonlyMap<string, DeviceConnection>;
  readonly pending: ReadonlyMap<string, PendingRequest>;
  readonly requestSequence: number;
}

type AcquireOutcome =
  | { readonly _tag: "conflict" }
  | {
      readonly _tag: "registered";
      readonly previous: DeviceConnection | undefined;
      readonly disconnected: ReadonlyArray<PendingRequest>;
    };

type RespondOutcome =
  | { readonly _tag: "missing" }
  | { readonly _tag: "forbidden" }
  | { readonly _tag: "matched"; readonly entry: PendingRequest };

type InvokeRoute =
  | { readonly _tag: "error"; readonly error: PhoneControlBrokerError }
  | {
      readonly _tag: "ready";
      readonly connection: DeviceConnection;
      readonly request: PhoneControlCommandRequest;
    };

function removeDeviceFromState(
  current: BrokerState,
  deviceId: string,
  queue: DeviceConnection["queue"],
): { readonly state: BrokerState; readonly disconnected: ReadonlyArray<PendingRequest> } {
  const devices = new Map(current.devices);
  const pending = new Map(current.pending);
  const disconnected: PendingRequest[] = [];
  if (devices.get(deviceId)?.queue === queue) {
    devices.delete(deviceId);
  }
  for (const [requestId, entry] of pending) {
    if (entry.queue !== queue) continue;
    pending.delete(requestId);
    disconnected.push(entry);
  }
  return {
    state: { ...current, devices, pending },
    disconnected,
  };
}

function normalizeTimeoutMs(timeoutMs: number | undefined): number {
  const raw = timeoutMs ?? DEFAULT_INVOKE_TIMEOUT_MS;
  if (!Number.isFinite(raw)) return DEFAULT_INVOKE_TIMEOUT_MS;
  return Math.min(MAX_INVOKE_TIMEOUT_MS, Math.max(1, Math.trunc(raw)));
}

const make = Effect.gen(function* () {
  const random = yield* SecureRandom.SecureRandom;
  const state = yield* SynchronizedRef.make<BrokerState>({
    devices: new Map(),
    pending: new Map(),
    requestSequence: 0,
  });

  const nowIso = Effect.map(Clock.currentTimeMillis, (millis) =>
    DateTime.formatIso(DateTime.makeUnsafe(millis)),
  );

  const closeConnection = Effect.fn("PhoneControlBrokerService.closeConnection")(function* (
    queue: DeviceConnection["queue"],
    disconnected: ReadonlyArray<PendingRequest>,
  ) {
    yield* Queue.shutdown(queue);
    yield* Effect.forEach(
      disconnected,
      ({ deferred, deviceId, requestId }) =>
        Deferred.fail(deferred, new PhoneControlDeviceDisconnectedError({ deviceId, requestId })),
      { discard: true },
    );
  });

  const disconnect = Effect.fn("PhoneControlBrokerService.disconnect")(function* (
    deviceId: string,
    queue: DeviceConnection["queue"],
  ) {
    yield* SynchronizedRef.modifyEffect(state, (current) => {
      if (current.devices.get(deviceId)?.queue !== queue) {
        return Effect.succeed([undefined, current] as const);
      }
      const removed = removeDeviceFromState(current, deviceId, queue);
      return closeConnection(queue, removed.disconnected).pipe(
        Effect.as([undefined, removed.state] as const),
      );
    });
  });

  const acquireConnection = Effect.fn("PhoneControlBrokerService.acquireConnection")(function* (
    registration: PhoneControlDeviceRegistration,
  ) {
    const timestamp = yield* nowIso;
    const { ownerSessionId, ...deviceFields } = registration;
    const capabilities = [...new Set(deviceFields.capabilities)];
    const descriptor: PhoneControlDeviceDescriptor = {
      ...deviceFields,
      capabilities,
      connectedAt: timestamp,
      lastSeenAt: timestamp,
    };
    // Never block while holding the state lock. Reserve a second slot per
    // in-flight command so cancellation can still be signalled under load.
    const queue = yield* Queue.dropping<PhoneControlStreamEvent, Cause.Done>(
      2 * MAX_DEVICE_REQUESTS,
    );
    const connection: DeviceConnection = {
      descriptor,
      ownerSessionId,
      capabilities: new Set(capabilities),
      queue,
    };
    const registrationResult = yield* SynchronizedRef.modify(
      state,
      (current): readonly [AcquireOutcome, BrokerState] => {
        const previous = current.devices.get(descriptor.deviceId);
        if (previous !== undefined && previous.ownerSessionId !== ownerSessionId) {
          return [{ _tag: "conflict" }, current];
        }
        const removed = previous
          ? removeDeviceFromState(current, descriptor.deviceId, previous.queue)
          : { state: current, disconnected: [] };
        const devices = new Map(removed.state.devices);
        devices.set(descriptor.deviceId, connection);
        return [
          { _tag: "registered", previous, disconnected: removed.disconnected },
          { ...removed.state, devices },
        ];
      },
    );
    if (registrationResult._tag === "conflict") {
      yield* Queue.shutdown(queue);
      return yield* new PhoneControlDeviceOwnershipConflictError({ deviceId: descriptor.deviceId });
    }
    if (registrationResult.previous !== undefined) {
      yield* closeConnection(registrationResult.previous.queue, registrationResult.disconnected);
    }
    return connection;
  });

  const connectDevice: PhoneControlBrokerService["Service"]["connectDevice"] = Effect.fn(
    "PhoneControlBrokerService.connectDevice",
  )(function* (descriptor) {
    const connection = yield* Effect.acquireRelease(acquireConnection(descriptor), (acquired) =>
      disconnect(acquired.descriptor.deviceId, acquired.queue),
    );
    return {
      descriptor: connection.descriptor,
      stream: Stream.fromEffectRepeat(Queue.take(connection.queue)).pipe(
        Stream.filterEffect((event) => {
          if (event.type === "cancel") return Effect.succeed(true);
          return SynchronizedRef.modifyEffect(state, (current) =>
            Effect.map(Clock.currentTimeMillis, (now) => {
              const entry = current.pending.get(event.request.requestId);
              if (!entry || entry.queue !== connection.queue || now >= entry.deadlineAtMs) {
                return [false, current] as const;
              }
              const pending = new Map(current.pending);
              pending.set(entry.requestId, { ...entry, delivered: true });
              return [true, { ...current, pending }] as const;
            }),
          );
        }),
      ),
      disconnect: disconnect(connection.descriptor.deviceId, connection.queue),
    };
  });

  const touchDevice: PhoneControlBrokerService["Service"]["touchDevice"] = Effect.fn(
    "PhoneControlBrokerService.touchDevice",
  )(function* (deviceId) {
    const timestamp = yield* nowIso;
    yield* SynchronizedRef.update(state, (current) => {
      const existing = current.devices.get(deviceId);
      if (existing === undefined) return current;
      const devices = new Map(current.devices);
      devices.set(deviceId, {
        ...existing,
        descriptor: { ...existing.descriptor, lastSeenAt: timestamp },
      });
      return { ...current, devices };
    });
  });

  const listDevices: PhoneControlBrokerService["Service"]["listDevices"] = SynchronizedRef.get(
    state,
  ).pipe(
    Effect.map((current) => Array.from(current.devices.values(), (entry) => entry.descriptor)),
    Effect.withSpan("PhoneControlBrokerService.listDevices"),
  );

  const invoke: PhoneControlBrokerService["Service"]["invoke"] = Effect.fn(
    "PhoneControlBrokerService.invoke",
  )(function* (input) {
    const timeoutMs = normalizeTimeoutMs(input.timeoutMs);
    const deadlineAtMs = (yield* Clock.currentTimeMillis) + timeoutMs;
    const requestedDeviceId = input.deviceId?.trim() || undefined;
    const requiredCapability: PhoneControlCapability = phoneControlRequiredCapability(
      input.payload.action,
    );
    const deferred = yield* Deferred.make<PhoneControlCommandResponse, PhoneControlBrokerError>();
    const requestToken = (yield* random.uuidV4()).slice(0, 8);

    const route = yield* SynchronizedRef.modify(
      state,
      (current): readonly [InvokeRoute, BrokerState] => {
        let connection: DeviceConnection | undefined;
        if (requestedDeviceId !== undefined) {
          connection = current.devices.get(requestedDeviceId);
          if (connection === undefined) {
            return [
              {
                _tag: "error",
                error: new PhoneControlNoDeviceError({ requestedDeviceId }),
              },
              current,
            ];
          }
        } else if (current.devices.size === 0) {
          return [
            {
              _tag: "error",
              error: new PhoneControlNoDeviceError({}),
            },
            current,
          ];
        } else if (current.devices.size > 1) {
          return [
            {
              _tag: "error",
              error: new PhoneControlAmbiguousDeviceError({
                devices: Array.from(current.devices.values(), ({ descriptor }) => ({
                  deviceId: descriptor.deviceId,
                  label: descriptor.label,
                  platform: descriptor.platform,
                })),
              }),
            },
            current,
          ];
        } else {
          connection = current.devices.values().next().value;
        }

        if (connection === undefined) {
          return [
            {
              _tag: "error",
              error: new PhoneControlNoDeviceError({}),
            },
            current,
          ];
        }

        if (
          requiredCapability !== "diagnostics" &&
          !connection.capabilities.has(requiredCapability)
        ) {
          return [
            {
              _tag: "error",
              error: new PhoneControlCapabilityUnsupportedError({
                deviceId: connection.descriptor.deviceId,
                capability: requiredCapability,
                controlMode: connection.descriptor.controlMode,
              }),
            },
            current,
          ];
        }

        let outstanding = 0;
        for (const item of current.pending.values()) {
          if (item.queue === connection.queue) outstanding++;
        }
        if (
          outstanding >= MAX_DEVICE_REQUESTS ||
          Queue.sizeUnsafe(connection.queue) >= MAX_DEVICE_REQUESTS
        ) {
          return [
            {
              _tag: "error",
              error: new PhoneControlDeviceBusyError({ deviceId: connection.descriptor.deviceId }),
            },
            current,
          ];
        }
        const requestSequence = current.requestSequence + 1;
        const requestId = `phone-${requestSequence}-${requestToken}`;
        const trimmedTaskId = input.taskId?.trim() || undefined;
        const request: PhoneControlCommandRequest = {
          requestId,
          deviceId: connection.descriptor.deviceId,
          payload: input.payload,
          deadlineAtMs,
          timeoutMs,
          ...(trimmedTaskId === undefined ? {} : { taskId: trimmedTaskId }),
          ...(input.callerLabel === undefined ? {} : { callerLabel: input.callerLabel }),
          ...(input.reason === undefined ? {} : { reason: input.reason }),
        };
        const pending = new Map(current.pending);
        pending.set(requestId, {
          requestId,
          deadlineAtMs,
          delivered: false,
          deviceId: connection.descriptor.deviceId,
          ownerSessionId: connection.ownerSessionId,
          queue: connection.queue,
          deferred,
        });
        return [
          { _tag: "ready", connection, request },
          { ...current, pending, requestSequence },
        ];
      },
    );

    if (route._tag === "error") {
      return yield* route.error;
    }

    const { connection, request } = route;

    const cancelPending = Effect.fnUntraced(function* (reason: PhoneControlCancelReason) {
      yield* SynchronizedRef.modifyEffect(state, (current) => {
        const entry = current.pending.get(request.requestId);
        if (!entry) {
          return Effect.succeed([undefined, current] as const);
        }
        const pending = new Map(current.pending);
        pending.delete(request.requestId);
        const next = { ...current, pending };
        if (
          !entry.delivered ||
          current.devices.get(connection.descriptor.deviceId)?.queue !== connection.queue
        ) {
          return Effect.succeed([undefined, next] as const);
        }
        return Queue.offer(connection.queue, {
          type: "cancel",
          requestId: request.requestId,
          reason,
        }).pipe(Effect.as([undefined, next] as const));
      });
    });

    const awaitResponse = Effect.fnUntraced(function* () {
      const offered = yield* SynchronizedRef.modifyEffect(state, (current) => {
        if (
          current.devices.get(connection.descriptor.deviceId)?.queue !== connection.queue ||
          !current.pending.has(request.requestId)
        ) {
          return Effect.succeed([false, current] as const);
        }
        return Queue.offer(connection.queue, { type: "command", request }).pipe(
          Effect.map((accepted) => [accepted, current] as const),
        );
      });
      if (!offered) {
        const completion = yield* Deferred.poll(deferred);
        if (Option.isSome(completion)) {
          return yield* completion.value;
        }
        return yield* new PhoneControlDeviceDisconnectedError({
          deviceId: connection.descriptor.deviceId,
          requestId: request.requestId,
        });
      }
      const remaining = Math.max(0, deadlineAtMs - (yield* Clock.currentTimeMillis));
      const result = yield* Deferred.await(deferred).pipe(Effect.timeoutOption(remaining));
      return yield* Effect.fromOption(result).pipe(
        Effect.catch(() =>
          cancelPending("timeout").pipe(
            Effect.andThen(
              Effect.fail(
                new PhoneControlTimeoutError({
                  deviceId: connection.descriptor.deviceId,
                  requestId: request.requestId,
                  timeoutMs,
                }),
              ),
            ),
          ),
        ),
      );
    });

    return yield* awaitResponse().pipe(
      Effect.onExit((exit) =>
        Exit.isSuccess(exit)
          ? Effect.void
          : cancelPending(Cause.hasInterruptsOnly(exit.cause) ? "cancelled" : "timeout"),
      ),
    );
  });

  const respond: PhoneControlBrokerService["Service"]["respond"] = Effect.fn(
    "PhoneControlBrokerService.respond",
  )(function* (response, callerSessionId) {
    const now = yield* Clock.currentTimeMillis;
    const timestamp = DateTime.formatIso(DateTime.makeUnsafe(now));
    const outcome = yield* SynchronizedRef.modify(
      state,
      (current): readonly [RespondOutcome, BrokerState] => {
        const entry = current.pending.get(response.requestId);
        if (entry === undefined || !entry.delivered || now >= entry.deadlineAtMs) {
          return [{ _tag: "missing" }, current];
        }
        if (entry.ownerSessionId !== callerSessionId) {
          return [{ _tag: "forbidden" }, current];
        }
        const pendingMap = new Map(current.pending);
        pendingMap.delete(response.requestId);
        const devices = new Map(current.devices);
        const existing = devices.get(entry.deviceId);
        if (existing !== undefined && existing.queue === entry.queue) {
          devices.set(entry.deviceId, {
            ...existing,
            descriptor: { ...existing.descriptor, lastSeenAt: timestamp },
          });
        }
        return [
          { _tag: "matched", entry },
          { ...current, devices, pending: pendingMap },
        ];
      },
    );
    if (outcome._tag === "missing") return false;
    if (outcome._tag === "forbidden") {
      return yield* new PhoneControlResponseForbiddenError({ requestId: response.requestId });
    }
    yield* Deferred.succeed(outcome.entry.deferred, response);
    return true;
  });

  return PhoneControlBrokerService.of({
    connectDevice,
    touchDevice,
    listDevices,
    invoke,
    respond,
  });
}).pipe(Effect.withSpan("PhoneControlBrokerService.make"));

export const PhoneControlBrokerServiceLive = Layer.effect(PhoneControlBrokerService, make);
