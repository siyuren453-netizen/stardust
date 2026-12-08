import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  PhoneControlCapability,
  PhoneControlCommandRequest,
  PhoneControlCommandResponse,
  PhoneControlDeviceDescriptor,
  PhoneControlGuardMode,
  PhoneControlPlatform,
  TrimmedNonEmptyString,
} from "@t3tools/contracts";
import * as ByteSize from "effect/ByteSize";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import * as HttpIncomingMessage from "effect/http/HttpIncomingMessage";

import { authenticateRawRouteWithScope } from "../http.ts";
import { MAX_PHONE_CONTROL_RESPOND_BODY_BYTES } from "./customJsonBodyLimit.ts";
import * as PhoneControlBroker from "./phoneControlBrokerService.ts";

const HEARTBEAT_INTERVAL = Duration.seconds(20);

class PhoneControlInvalidResponsePayloadError extends Schema.TaggedError<PhoneControlInvalidResponsePayloadError>()(
  "PhoneControlInvalidResponsePayloadError",
  { cause: Schema.Defect() },
) {}

const StreamQueryParams = Schema.Struct({
  deviceId: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
  label: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(128))),
  platform: PhoneControlPlatform,
  osVersion: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(64))),
  appVersion: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(64))),
  controlMode: Schema.optionalKey(PhoneControlDeviceDescriptor.fields.controlMode),
  guardMode: Schema.optionalKey(PhoneControlGuardMode),
  capabilities: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(512))),
});

const isPhoneControlCapability = Schema.is(PhoneControlCapability);
const decodeCommandResponseSync = Schema.decodeUnknownSync(PhoneControlCommandResponse);
const encodeDescriptorJson = Schema.encodeSync(Schema.fromJsonString(PhoneControlDeviceDescriptor));
const encodeCommandRequestJson = Schema.encodeSync(
  Schema.fromJsonString(PhoneControlCommandRequest),
);
const encodeCancelPayloadJson = Schema.encodeSync(
  Schema.fromJsonString(PhoneControlBroker.PhoneControlCancelPayload),
);

function parseCapabilities(raw: string | undefined): readonly PhoneControlCapability[] {
  if (raw === undefined || raw.trim().length === 0) return [];
  const parsed = new Set<PhoneControlCapability>();
  for (const segment of raw.split(",")) {
    const trimmed = segment.trim();
    if (trimmed.length > 0 && isPhoneControlCapability(trimmed)) {
      parsed.add(trimmed);
    }
  }
  return [...parsed];
}

function encodeStreamEventFrame(event: PhoneControlBroker.PhoneControlStreamEvent): string {
  if (event.type === "cancel") {
    return `event: cancel\ndata: ${encodeCancelPayloadJson({
      requestId: event.requestId,
      reason: event.reason,
    })}\n\n`;
  }
  return `event: command\ndata: ${encodeCommandRequestJson(event.request)}\n\n`;
}

function jsonNoStore(body: unknown, status = 200) {
  return HttpServerResponse.jsonUnsafe(body, {
    status,
    headers: { "cache-control": "no-store" },
  });
}

const errorJson = (status: number, errorCode: string, error: string) =>
  Effect.succeed(jsonNoStore({ ok: false, errorCode, error }, status));

const streamHandler = Effect.gen(function* () {
  const session = yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
  const query = yield* HttpServerRequest.schemaSearchParams(StreamQueryParams);
  const broker = yield* PhoneControlBroker.PhoneControlBrokerService;
  const label = query.label?.trim() || query.deviceId;
  const osVersion = query.osVersion?.trim() || undefined;
  const appVersion = query.appVersion?.trim() || undefined;
  const connection = yield* broker.connectDevice({
    deviceId: query.deviceId,
    ownerSessionId: session.sessionId,
    label,
    platform: query.platform,
    ...(osVersion === undefined ? {} : { osVersion }),
    ...(appVersion === undefined ? {} : { appVersion }),
    controlMode: query.controlMode ?? "unavailable",
    guardMode: query.guardMode ?? "sensitive",
    capabilities: parseCapabilities(query.capabilities),
  });
  const heartbeat = Stream.tick(HEARTBEAT_INTERVAL).pipe(
    Stream.drop(1),
    Stream.tap(() => broker.touchDevice(connection.descriptor.deviceId)),
    Stream.as(": ping\n\n"),
  );
  const eventFrames = connection.stream.pipe(Stream.map(encodeStreamEventFrame));
  const sseStream = Stream.concat(
    Stream.make(`event: connected\ndata: ${encodeDescriptorJson(connection.descriptor)}\n\n`),
    eventFrames.pipe(Stream.merge(heartbeat, { haltStrategy: "left" })),
  ).pipe(Stream.ensuring(connection.disconnect), Stream.encodeText);
  return HttpServerResponse.stream(sseStream, {
    contentType: "text/event-stream",
    headers: { "cache-control": "no-cache, no-transform", "x-accel-buffering": "no" },
  });
}).pipe(
  Effect.catchTags({
    SchemaError: () => errorJson(400, "invalid_request", "手机控制连接参数无效。"),
    PhoneControlDeviceOwnershipConflictError: () =>
      errorJson(409, "device_conflict", "该手机设备已由其他认证会话连接，禁止跨会话覆盖。"),
    EnvironmentAuthInvalidError: () => errorJson(401, "unauthorized", "请先登录。"),
    EnvironmentScopeRequiredError: () => errorJson(403, "forbidden", "缺少手机控制权限。"),
    EnvironmentInternalError: () => errorJson(500, "internal_error", "无法验证身份。"),
  }),
);

const respondHandler = Effect.gen(function* () {
  const session = yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
  const request = yield* HttpServerRequest.HttpServerRequest;
  if (Number(request.headers["content-length"]) > MAX_PHONE_CONTROL_RESPOND_BODY_BYTES) {
    return jsonNoStore(
      { ok: false, errorCode: "body_too_large", error: "回传内容超过 8 MB 大小上限。" },
      413,
    );
  }
  const rawBody = yield* request.json.pipe(
    Effect.provideService(
      HttpIncomingMessage.MaxBodySize,
      ByteSize.bytes(MAX_PHONE_CONTROL_RESPOND_BODY_BYTES),
    ),
    Effect.result,
  );
  if (rawBody._tag === "Failure") {
    const { reason } = rawBody.failure;
    if (reason._tag === "RequestParseError" && reason.reason === "BodyTooLarge") {
      return jsonNoStore(
        { ok: false, errorCode: "body_too_large", error: "回传内容超过 8 MB 大小上限。" },
        413,
      );
    }
    return jsonNoStore({ ok: false, errorCode: "invalid_request", error: "回传 JSON 无效。" }, 400);
  }
  const decoded = yield* Effect.try({
    try: () => decodeCommandResponseSync(rawBody.success),
    catch: (cause) => new PhoneControlInvalidResponsePayloadError({ cause }),
  });
  const broker = yield* PhoneControlBroker.PhoneControlBrokerService;
  yield* broker.respond(decoded, session.sessionId);
  return jsonNoStore({ ok: true });
}).pipe(
  Effect.catchTags({
    PhoneControlInvalidResponsePayloadError: () =>
      errorJson(400, "invalid_request", "手机控制回传格式无效。"),
    PhoneControlResponseForbiddenError: () =>
      errorJson(403, "forbidden", "当前会话无权提交该手机控制指令的回包。"),
    EnvironmentAuthInvalidError: () => errorJson(401, "unauthorized", "请先登录。"),
    EnvironmentScopeRequiredError: () => errorJson(403, "forbidden", "缺少手机控制权限。"),
    EnvironmentInternalError: () => errorJson(500, "internal_error", "无法验证身份。"),
  }),
);

const devicesHandler = Effect.gen(function* () {
  yield* authenticateRawRouteWithScope(AuthOrchestrationReadScope);
  const broker = yield* PhoneControlBroker.PhoneControlBrokerService;
  const devices = yield* broker.listDevices;
  return jsonNoStore({ devices });
}).pipe(
  Effect.catchTags({
    EnvironmentAuthInvalidError: () => errorJson(401, "unauthorized", "请先登录。"),
    EnvironmentScopeRequiredError: () => errorJson(403, "forbidden", "缺少读取手机列表权限。"),
    EnvironmentInternalError: () => errorJson(500, "internal_error", "无法验证身份。"),
  }),
);

export const layerPhoneControlRoute = Layer.mergeAll(
  HttpRouter.add("GET", "/api/custom/phone-control/stream", streamHandler),
  HttpRouter.add("POST", "/api/custom/phone-control/respond", respondHandler),
  HttpRouter.add("GET", "/api/custom/phone-control/devices", devicesHandler),
);
