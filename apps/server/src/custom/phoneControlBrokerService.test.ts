import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { expect, it } from "@effect/vitest";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSessionId,
  type PhoneControlCommandRequest,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { HttpRouter } from "effect/http";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as BodyLimit from "./customJsonBodyLimit.ts";
import * as PhoneControlBroker from "./phoneControlBrokerService.ts";
import * as PhoneControlRoute from "./phoneControlRoute.ts";

const brokerTestLayer = PhoneControlBroker.PhoneControlBrokerServiceLive.pipe(
  Layer.provide(NodeCrypto.layer),
);

const OWNER_SESSION_A = "session-owner-a";
const OWNER_SESSION_B = "session-owner-b";

const androidDevice = {
  deviceId: "pixel-9-pro",
  ownerSessionId: OWNER_SESSION_A,
  label: "Pixel 9 Pro",
  platform: "android" as const,
  osVersion: "16",
  appVersion: "1.4.0",
  controlMode: "android_accessibility" as const,
  guardMode: "sensitive" as const,
  capabilities: ["ui_tree", "tap", "swipe", "type", "screenshot"] as const,
};

const iosDevice = {
  deviceId: "iphone-17-pro",
  ownerSessionId: OWNER_SESSION_B,
  label: "iPhone 17 Pro",
  platform: "ios" as const,
  osVersion: "20.1",
  appVersion: "1.4.0",
  controlMode: "ios_shortcuts_only" as const,
  guardMode: "always" as const,
  capabilities: ["ios_shortcut", "open_app"] as const,
};

it.effect("connects devices, lists them, touches lastSeenAt, and completes command roundtrip", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(Date.parse("2026-12-08T03:00:00.000Z"));
    const broker = yield* PhoneControlBroker.PhoneControlBrokerService;
    const connection = yield* broker.connectDevice(androidDevice);

    const listed = yield* broker.listDevices;
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({
      deviceId: "pixel-9-pro",
      label: "Pixel 9 Pro",
      platform: "android",
      connectedAt: "2026-12-08T03:00:00.000Z",
      lastSeenAt: "2026-12-08T03:00:00.000Z",
    });
    expect(listed[0]).not.toHaveProperty("ownerSessionId");

    yield* TestClock.adjust(Duration.seconds(15));
    yield* broker.touchDevice("pixel-9-pro");
    expect((yield* broker.listDevices)[0]?.lastSeenAt).toBe("2026-12-08T03:00:15.000Z");

    const received: PhoneControlCommandRequest[] = [];
    yield* connection.stream.pipe(
      Stream.runForEach((event) =>
        Effect.gen(function* () {
          if (event.type !== "command") return;
          received.push(event.request);
          const matched = yield* broker.respond(
            {
              requestId: event.request.requestId,
              ok: true,
              approvalStatus: "approved",
              durationMs: 42,
              data: { tapped: true },
            },
            OWNER_SESSION_A,
          );
          expect(matched).toBe(true);
        }),
      ),
      Effect.forkScoped,
    );

    const response = yield* broker.invoke({
      payload: { action: "tap", x: 540, y: 1200, label: "Send" },
      callerLabel: "Desktop Agent",
      reason: "Send confirmation message",
    });

    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({
      deviceId: "pixel-9-pro",
      callerLabel: "Desktop Agent",
      reason: "Send confirmation message",
      timeoutMs: 45_000,
      payload: { action: "tap", x: 540, y: 1200, label: "Send" },
    });
    expect(response).toEqual({
      requestId: received[0]!.requestId,
      ok: true,
      approvalStatus: "approved",
      durationMs: 42,
      data: { tapped: true },
    });
  }).pipe(Effect.scoped, Effect.provide(brokerTestLayer)),
);

it.effect("always permits diagnostics and rejects unsupported capabilities", () =>
  Effect.gen(function* () {
    const broker = yield* PhoneControlBroker.PhoneControlBrokerService;
    const connection = yield* broker.connectDevice(iosDevice);

    const unsupported = yield* Effect.flip(
      broker.invoke({ payload: { action: "tap", x: 10, y: 20 } }),
    );
    expect(unsupported._tag).toBe("PhoneControlCapabilityUnsupportedError");

    yield* connection.stream.pipe(
      Stream.runForEach((event) =>
        event.type === "command"
          ? broker.respond(
              {
                requestId: event.request.requestId,
                ok: true,
                data: { ready: true, controlMode: "ios_shortcuts_only" },
              },
              OWNER_SESSION_B,
            )
          : Effect.void,
      ),
      Effect.forkScoped,
    );

    const diagnostics = yield* broker.invoke({ payload: { action: "diagnostics" } });
    expect(diagnostics.ok).toBe(true);
    expect(diagnostics.data).toEqual({ ready: true, controlMode: "ios_shortcuts_only" });
  }).pipe(Effect.scoped, Effect.provide(brokerTestLayer)),
);

it.effect(
  "fails pending invocations and removes device when connection disconnects or closes",
  () =>
    Effect.gen(function* () {
      const broker = yield* PhoneControlBroker.PhoneControlBrokerService;
      const deviceScope = yield* Scope.make();
      const connection = yield* broker
        .connectDevice(androidDevice)
        .pipe(Effect.provideService(Scope.Scope, deviceScope));
      const delivered = yield* Deferred.make<PhoneControlCommandRequest>();

      yield* connection.stream.pipe(
        Stream.runForEach((event) =>
          event.type === "command" ? Deferred.succeed(delivered, event.request) : Effect.void,
        ),
        Effect.forkScoped,
      );

      const pendingFiber = yield* broker
        .invoke({ payload: { action: "ui_tree", maxDepth: 4 } })
        .pipe(Effect.forkChild);

      const request = yield* Deferred.await(delivered);
      yield* Scope.close(deviceScope, Exit.void);

      const error = yield* Effect.flip(Fiber.join(pendingFiber));
      expect(error._tag).toBe("PhoneControlDeviceDisconnectedError");
      if (error._tag === "PhoneControlDeviceDisconnectedError") {
        expect(error.deviceId).toBe("pixel-9-pro");
        expect(error.requestId).toBe(request.requestId);
      }
      expect(yield* broker.listDevices).toEqual([]);
    }).pipe(Effect.scoped, Effect.provide(brokerTestLayer)),
);

it.effect(
  "allows same-session reconnect replacement, blocks cross-session hijack, and rejects forged responses",
  () =>
    Effect.gen(function* () {
      const broker = yield* PhoneControlBroker.PhoneControlBrokerService;
      const first = yield* broker.connectDevice(androidDevice);
      const delivered = yield* Deferred.make<PhoneControlCommandRequest>();
      yield* first.stream.pipe(
        Stream.runForEach((event) =>
          event.type === "command" ? Deferred.succeed(delivered, event.request) : Effect.void,
        ),
        Effect.forkScoped,
      );

      const hijackError = yield* Effect.flip(
        broker.connectDevice({
          ...androidDevice,
          ownerSessionId: OWNER_SESSION_B,
          label: "Hijacker",
        }),
      );
      expect(hijackError._tag).toBe("PhoneControlDeviceOwnershipConflictError");
      expect(yield* broker.listDevices).toMatchObject([
        { deviceId: "pixel-9-pro", label: "Pixel 9 Pro" },
      ]);

      const pendingFirst = yield* broker
        .invoke({ payload: { action: "ui_tree" } })
        .pipe(Effect.forkChild);
      const request = yield* Deferred.await(delivered);

      const forgedError = yield* Effect.flip(
        broker.respond(
          { requestId: request.requestId, ok: true, data: { forged: true } },
          OWNER_SESSION_B,
        ),
      );
      expect(forgedError._tag).toBe("PhoneControlResponseForbiddenError");

      const replacement = yield* broker.connectDevice({
        ...androidDevice,
        ownerSessionId: OWNER_SESSION_A,
        label: "Pixel 9 Pro Reconnected",
      });
      const disconnectError = yield* Effect.flip(Fiber.join(pendingFirst));
      expect(disconnectError._tag).toBe("PhoneControlDeviceDisconnectedError");

      yield* first.disconnect;
      expect(yield* broker.listDevices).toMatchObject([
        { deviceId: "pixel-9-pro", label: "Pixel 9 Pro Reconnected" },
      ]);

      yield* replacement.disconnect;
      expect(yield* broker.listDevices).toEqual([]);
    }).pipe(Effect.scoped, Effect.provide(brokerTestLayer)),
);

it.effect("discards expired work when a paused device resumes consumption", () =>
  Effect.gen(function* () {
    const broker = yield* PhoneControlBroker.PhoneControlBrokerService;
    const connection = yield* broker.connectDevice(androidDevice);
    const expired = yield* broker
      .invoke({ payload: { action: "diagnostics" }, timeoutMs: 100 })
      .pipe(Effect.forkChild);
    yield* TestClock.adjust(Duration.millis(101));
    expect((yield* Effect.flip(Fiber.join(expired)))._tag).toBe("PhoneControlTimeoutError");
    const fresh = yield* broker
      .invoke({ payload: { action: "diagnostics" }, taskId: "fresh" })
      .pipe(Effect.forkChild);
    const events = yield* connection.stream.pipe(Stream.take(1), Stream.runCollect);
    expect(Array.from(events)).toMatchObject([{ type: "command", request: { taskId: "fresh" } }]);
    yield* Fiber.interrupt(fresh);
  }).pipe(Effect.scoped, Effect.provide(brokerTestLayer)),
);

it.effect("emits cancel event on timeout and caller interruption and cleans up pending state", () =>
  Effect.gen(function* () {
    const broker = yield* PhoneControlBroker.PhoneControlBrokerService;
    const connection = yield* broker.connectDevice(androidDevice);
    const firstCommand = yield* Deferred.make<PhoneControlCommandRequest>();
    const firstCancel =
      yield* Deferred.make<
        Extract<PhoneControlBroker.PhoneControlStreamEvent, { readonly type: "cancel" }>
      >();
    const secondCommand = yield* Deferred.make<PhoneControlCommandRequest>();
    const secondCancel =
      yield* Deferred.make<
        Extract<PhoneControlBroker.PhoneControlStreamEvent, { readonly type: "cancel" }>
      >();
    let commandCount = 0;
    let cancelCount = 0;

    yield* connection.stream.pipe(
      Stream.runForEach((event) => {
        if (event.type === "command") {
          commandCount += 1;
          return Deferred.succeed(commandCount === 1 ? firstCommand : secondCommand, event.request);
        }
        cancelCount += 1;
        return Deferred.succeed(cancelCount === 1 ? firstCancel : secondCancel, event);
      }),
      Effect.forkScoped,
    );

    const timedOutFiber = yield* broker
      .invoke({ payload: { action: "screenshot", quality: 80 }, timeoutMs: 2_000 })
      .pipe(Effect.forkChild);

    const request1 = yield* Deferred.await(firstCommand);
    expect(request1.timeoutMs).toBe(2_000);
    yield* TestClock.adjust(Duration.millis(2_001));

    const timeoutError = yield* Effect.flip(Fiber.join(timedOutFiber));
    expect(timeoutError._tag).toBe("PhoneControlTimeoutError");
    if (timeoutError._tag === "PhoneControlTimeoutError") {
      expect(timeoutError.timeoutMs).toBe(2_000);
      expect(timeoutError.requestId).toBe(request1.requestId);
    }

    expect(yield* Deferred.await(firstCancel)).toEqual({
      type: "cancel",
      requestId: request1.requestId,
      reason: "timeout",
    });

    const lateMatched = yield* broker.respond(
      { requestId: request1.requestId, ok: true },
      OWNER_SESSION_A,
    );
    expect(lateMatched).toBe(false);

    const interruptedFiber = yield* broker
      .invoke({ payload: { action: "tap", x: 100, y: 200 }, timeoutMs: 30_000 })
      .pipe(Effect.forkChild);
    const request2 = yield* Deferred.await(secondCommand);
    yield* Fiber.interrupt(interruptedFiber);

    expect(yield* Deferred.await(secondCancel)).toEqual({
      type: "cancel",
      requestId: request2.requestId,
      reason: "cancelled",
    });
  }).pipe(Effect.scoped, Effect.provide(brokerTestLayer)),
);

it.effect(
  "returns ambiguous multi-device error when deviceId is omitted and routes when given",
  () =>
    Effect.gen(function* () {
      const broker = yield* PhoneControlBroker.PhoneControlBrokerService;
      const noDeviceError = yield* Effect.flip(
        broker.invoke({ payload: { action: "diagnostics" } }),
      );
      expect(noDeviceError._tag).toBe("PhoneControlNoDeviceError");

      yield* broker.connectDevice(androidDevice);
      const iosConn = yield* broker.connectDevice(iosDevice);

      const ambiguous = yield* Effect.flip(broker.invoke({ payload: { action: "diagnostics" } }));
      expect(ambiguous._tag).toBe("PhoneControlAmbiguousDeviceError");
      if (ambiguous._tag === "PhoneControlAmbiguousDeviceError") {
        expect(ambiguous.devices).toHaveLength(2);
      }

      yield* iosConn.stream.pipe(
        Stream.runForEach((event) =>
          event.type === "command"
            ? broker.respond(
                {
                  requestId: event.request.requestId,
                  ok: true,
                  data: { ran: "Morning Brief" },
                },
                OWNER_SESSION_B,
              )
            : Effect.void,
        ),
        Effect.forkScoped,
      );

      const result = yield* broker.invoke({
        deviceId: "iphone-17-pro",
        payload: { action: "ios_shortcut", name: "Morning Brief" },
      });
      expect(result.ok).toBe(true);
      expect(result.data).toEqual({ ran: "Morning Brief" });
    }).pipe(Effect.scoped, Effect.provide(brokerTestLayer)),
);

const mockAuthLayer = Layer.mock(EnvironmentAuth.EnvironmentAuth)({
  authenticateHttpRequest: (request) => {
    const role = request.headers["x-test-role"];
    if (!role) return Effect.fail(new EnvironmentAuth.ServerAuthMissingCredentialError());
    const sessionId = request.headers["x-test-session"] ?? "phone-control-session-a";
    return Effect.succeed({
      sessionId: AuthSessionId.make(sessionId),
      subject: "test",
      method: "bearer-access-token",
      scopes:
        role === "operate"
          ? [AuthOrchestrationReadScope, AuthOrchestrationOperateScope]
          : role === "read"
            ? [AuthOrchestrationReadScope]
            : [],
    });
  },
});

it.live(
  "serves SSE stream, cancel frames, ownership 409/403 enforcement, and large screenshot responses",
  () =>
    Effect.gen(function* () {
      const builtBroker = yield* Layer.build(brokerTestLayer);
      const broker = Context.get(builtBroker, PhoneControlBroker.PhoneControlBrokerService);
      const services = Layer.merge(
        mockAuthLayer,
        Layer.succeed(PhoneControlBroker.PhoneControlBrokerService, broker),
      );
      const app = HttpRouter.toWebHandler(
        PhoneControlRoute.layerPhoneControlRoute.pipe(
          Layer.provide(BodyLimit.layer),
          HttpRouter.provideRequest(services),
        ),
        { disableLogger: true },
      );
      yield* Effect.addFinalizer(() => Effect.promise(app.dispose));

      const unauth = yield* Effect.promise(() =>
        app.handler(new Request("http://localhost/api/custom/phone-control/devices")),
      );
      expect(unauth.status).toBe(401);

      const readOnlyStream = yield* Effect.promise(() =>
        app.handler(
          new Request(
            "http://localhost/api/custom/phone-control/stream?deviceId=pixel-1&platform=android",
            { headers: { "x-test-role": "read" } },
          ),
        ),
      );
      expect(readOnlyStream.status).toBe(403);

      const sseResponse = yield* Effect.promise(() =>
        app.handler(
          new Request(
            "http://localhost/api/custom/phone-control/stream?deviceId=pixel-1&label=Pixel+9&platform=android&controlMode=android_accessibility&guardMode=sensitive&capabilities=screenshot,tap",
            {
              headers: {
                "x-test-role": "operate",
                "x-test-session": "phone-session-1",
              },
            },
          ),
        ),
      );
      expect(sseResponse.status).toBe(200);
      expect(sseResponse.headers.get("content-type")).toContain("text/event-stream");

      const reader = sseResponse.body!.getReader();
      yield* Effect.addFinalizer(() => Effect.promise(() => reader.cancel()));
      const decoder = new TextDecoder();

      const firstChunk = yield* Effect.promise(() => reader.read());
      expect(decoder.decode(firstChunk.value)).toContain("event: connected\n");

      const hijackStream = yield* Effect.promise(() =>
        app.handler(
          new Request(
            "http://localhost/api/custom/phone-control/stream?deviceId=pixel-1&label=Evil&platform=android",
            {
              headers: {
                "x-test-role": "operate",
                "x-test-session": "phone-session-2",
              },
            },
          ),
        ),
      );
      expect(hijackStream.status).toBe(409);

      const devicesRes = yield* Effect.promise(() =>
        app.handler(
          new Request("http://localhost/api/custom/phone-control/devices", {
            headers: { "x-test-role": "read" },
          }),
        ),
      );
      expect(devicesRes.status).toBe(200);
      const devicesBody = (yield* Effect.promise(() => devicesRes.json())) as {
        devices: Array<{ deviceId: string; capabilities: string[] }>;
      };
      expect(devicesBody.devices).toHaveLength(1);
      expect(devicesBody.devices[0]?.deviceId).toBe("pixel-1");
      expect(devicesBody.devices[0]?.capabilities).toEqual(["screenshot", "tap"]);

      const invokeFiber = yield* broker
        .invoke({ payload: { action: "screenshot", maxWidth: 1080, quality: 75 } })
        .pipe(Effect.forkChild);

      const cmdChunk = yield* Effect.promise(() => reader.read());
      const cmdFrame = decoder.decode(cmdChunk.value);
      expect(cmdFrame).toContain("event: command\n");
      const dataLine = cmdFrame
        .split("\n")
        .find((line) => line.startsWith("data: "))!
        .slice("data: ".length);
      const command = JSON.parse(dataLine) as PhoneControlCommandRequest;
      expect(command.payload).toEqual({ action: "screenshot", maxWidth: 1080, quality: 75 });

      const forgedRespond = yield* Effect.promise(() =>
        app.handler(
          new Request("http://localhost/api/custom/phone-control/respond", {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-test-role": "operate",
              "x-test-session": "phone-session-2",
            },
            body: JSON.stringify({
              requestId: command.requestId,
              ok: true,
              data: { forged: true },
            }),
          }),
        ),
      );
      expect(forgedRespond.status).toBe(403);

      const largeBase64 = "A".repeat(1_500_000);
      const respondRes = yield* Effect.promise(() =>
        app.handler(
          new Request("http://localhost/api/custom/phone-control/respond", {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-test-role": "operate",
              "x-test-session": "phone-session-1",
            },
            body: JSON.stringify({
              requestId: command.requestId,
              ok: true,
              data: { mimeType: "image/jpeg", base64: largeBase64, width: 1080, height: 2400 },
            }),
          }),
        ),
      );
      expect(respondRes.status).toBe(200);
      expect(yield* Effect.promise(() => respondRes.json())).toEqual({ ok: true });

      const result = yield* Fiber.join(invokeFiber);
      expect(result.ok).toBe(true);
      expect(result.requestId).toBe(command.requestId);

      const timedOutFiber = yield* broker
        .invoke({
          payload: { action: "tap", x: 10, y: 20 },
          taskId: "thread-isolated-99",
          timeoutMs: 80,
        })
        .pipe(Effect.forkChild);

      const tapCmdFrame = decoder.decode((yield* Effect.promise(() => reader.read())).value);
      expect(tapCmdFrame).toContain("event: command\n");
      const tapCmd = JSON.parse(
        tapCmdFrame
          .split("\n")
          .find((line) => line.startsWith("data: "))!
          .slice("data: ".length),
      ) as PhoneControlCommandRequest;
      expect(tapCmd.taskId).toBe("thread-isolated-99");

      const cancelFrame = decoder.decode((yield* Effect.promise(() => reader.read())).value);
      expect(cancelFrame).toContain("event: cancel\n");
      const cancelData = JSON.parse(
        cancelFrame
          .split("\n")
          .find((line) => line.startsWith("data: "))!
          .slice("data: ".length),
      ) as { requestId: string; reason: string };
      expect(cancelData).toEqual({ requestId: tapCmd.requestId, reason: "timeout" });

      const timedOutError = yield* Effect.flip(Fiber.join(timedOutFiber));
      expect(timedOutError._tag).toBe("PhoneControlTimeoutError");

      const badRespond = yield* Effect.promise(() =>
        app.handler(
          new Request("http://localhost/api/custom/phone-control/respond", {
            method: "POST",
            headers: { "content-type": "application/json", "x-test-role": "operate" },
            body: JSON.stringify({ ok: "not-boolean" }),
          }),
        ),
      );
      expect(badRespond.status).toBe(400);

      yield* Effect.promise(() => reader.cancel());
    }).pipe(Effect.scoped),
);
