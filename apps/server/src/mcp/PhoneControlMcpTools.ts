import {
  OrchestratorMcpFailure,
  PhoneControlApprovalStatus,
  PhoneControlDeviceDescriptor,
  PhoneControlKeyEvent,
  PhoneControlPlatform,
  TrimmedNonEmptyString,
  type PhoneControlActionPayload,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { Tool, Toolkit } from "effect/ai";

import * as PhoneControlBroker from "../custom/phoneControlBrokerService.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import { assertNotLinked } from "./linkOrigin.ts";
import * as Invocation from "./McpInvocationContext.ts";
import * as Access from "./McpToolAccess.ts";
import { type Caller, readCaller } from "./threadAccess.ts";

const DeviceIdParam = TrimmedNonEmptyString.check(Schema.isMaxLength(128)).annotate({
  description: "Target phone deviceId from phone_list. Omit when only one phone is connected.",
});
const TimeoutMsParam = Schema.Int.check(
  Schema.isGreaterThan(0),
  Schema.isLessThanOrEqualTo(120_000),
).annotate({
  description: "Command timeout in milliseconds (1 to 120000, default 45000).",
});
const ReasonParam = Schema.String.check(Schema.isMaxLength(500)).annotate({
  description: "Short explanation shown on the phone if approval is requested.",
});
const PositiveInt = Schema.Int.check(Schema.isGreaterThan(0));
const LabelParam = Schema.String.check(Schema.isMaxLength(200));

const targetFields = {
  deviceId: Schema.optionalKey(DeviceIdParam),
  timeoutMs: Schema.optionalKey(TimeoutMsParam),
};

const actionTargetFields = {
  ...targetFields,
  reason: Schema.optionalKey(ReasonParam),
};

const CommandResult = Schema.Struct({
  requestId: Schema.String,
  ok: Schema.Literal(true),
  approvalStatus: Schema.optionalKey(PhoneControlApprovalStatus),
  durationMs: Schema.optionalKey(Schema.Number),
  data: Schema.optionalKey(Schema.Unknown),
});

const dependencies = [
  Invocation.McpInvocationContext,
  ThreadManagement.ThreadManagementService,
  PhoneControlBroker.PhoneControlBrokerService,
];

const standardTool = <
  Name extends string,
  P extends Schema.Constraint,
  S extends Schema.Constraint,
>(
  name: Name,
  options: {
    readonly title: string;
    readonly description: string;
    readonly parameters: P;
    readonly success: S;
    readonly readOnly: boolean;
    readonly idempotent: boolean;
    readonly openWorld: boolean;
  },
) =>
  Tool.make(name, {
    description: options.description,
    parameters: options.parameters,
    success: options.success,
    failure: OrchestratorMcpFailure,
    failureMode: "return" as const,
    dependencies,
  })
    .annotate(Tool.Title, options.title)
    .annotate(Tool.Readonly, options.readOnly)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, options.idempotent)
    .annotate(Tool.OpenWorld, options.openWorld);

const PhoneListTool = standardTool("phone_list", {
  title: "List connected phones",
  description:
    "List mobile phones currently connected for remote phone control, including each deviceId, platform, controlMode, guardMode, and supported capabilities.",
  parameters: Schema.Struct({
    platform: Schema.optionalKey(
      PhoneControlPlatform.annotate({
        description: "Filter connected phones by platform ('android' or 'ios').",
      }),
    ),
  }),
  success: Schema.Struct({
    devices: Schema.Array(PhoneControlDeviceDescriptor),
  }),
  readOnly: true,
  idempotent: true,
  openWorld: false,
});

const PhoneDiagnosticsTool = standardTool("phone_diagnostics", {
  title: "Run phone diagnostics",
  description:
    "Run diagnostics on a connected Android Accessibility or iOS native tools / CoreDevice / WDA phone control bridge to inspect readiness, capabilities, issues, and setup guidance.",
  parameters: Schema.Struct(targetFields),
  success: CommandResult,
  readOnly: true,
  idempotent: true,
  openWorld: true,
});

const PhoneUiTreeTool = standardTool("phone_ui_tree", {
  title: "Read phone UI tree",
  description:
    "Capture the current screen UI accessibility hierarchy on a connected phone, including node bounds, text, content descriptions, and clickable/editable flags.",
  parameters: Schema.Struct({
    ...targetFields,
    maxDepth: Schema.optionalKey(
      PositiveInt.annotate({ description: "Maximum hierarchy depth to traverse." }),
    ),
    maxNodes: Schema.optionalKey(
      PositiveInt.annotate({ description: "Maximum number of UI nodes to return." }),
    ),
    includeInvisible: Schema.optionalKey(
      Schema.Boolean.annotate({ description: "Include off-screen or invisible nodes." }),
    ),
  }),
  success: CommandResult,
  readOnly: true,
  idempotent: true,
  openWorld: true,
});

const PhoneTapTool = standardTool("phone_tap", {
  title: "Tap phone screen",
  description: "Tap screen coordinates (x, y) on a connected phone.",
  parameters: Schema.Struct({
    ...actionTargetFields,
    x: Schema.Number.annotate({ description: "Horizontal screen coordinate in pixels." }),
    y: Schema.Number.annotate({ description: "Vertical screen coordinate in pixels." }),
    durationMs: Schema.optionalKey(
      PositiveInt.annotate({ description: "Hold duration in milliseconds for long press." }),
    ),
    label: Schema.optionalKey(
      LabelParam.annotate({ description: "Optional human-readable target element label." }),
    ),
  }),
  success: CommandResult,
  readOnly: false,
  idempotent: false,
  openWorld: true,
});

const PhoneSwipeTool = standardTool("phone_swipe", {
  title: "Swipe phone screen",
  description: "Perform a swipe gesture from (x1, y1) to (x2, y2) on a connected phone.",
  parameters: Schema.Struct({
    ...actionTargetFields,
    x1: Schema.Number.annotate({ description: "Start X coordinate in pixels." }),
    y1: Schema.Number.annotate({ description: "Start Y coordinate in pixels." }),
    x2: Schema.Number.annotate({ description: "End X coordinate in pixels." }),
    y2: Schema.Number.annotate({ description: "End Y coordinate in pixels." }),
    durationMs: Schema.optionalKey(
      PositiveInt.annotate({ description: "Swipe duration in milliseconds." }),
    ),
    label: Schema.optionalKey(
      LabelParam.annotate({ description: "Optional human-readable swipe description." }),
    ),
  }),
  success: CommandResult,
  readOnly: false,
  idempotent: false,
  openWorld: true,
});

const PhoneTypeTool = standardTool("phone_type", {
  title: "Type text on phone",
  description: "Input text into the focused field or a specific nodeId on a connected phone.",
  parameters: Schema.Struct({
    ...actionTargetFields,
    text: Schema.String.check(Schema.isMaxLength(10_000)).annotate({
      description: "Text to type on the phone.",
    }),
    nodeId: Schema.optionalKey(
      Schema.String.check(Schema.isMaxLength(256)).annotate({
        description: "Optional UI node id from phone_ui_tree to target.",
      }),
    ),
    clearExisting: Schema.optionalKey(
      Schema.Boolean.annotate({ description: "Clear existing field contents before typing." }),
    ),
    submit: Schema.optionalKey(
      Schema.Boolean.annotate({ description: "Submit or press enter after typing." }),
    ),
  }),
  success: CommandResult,
  readOnly: false,
  idempotent: false,
  openWorld: true,
});

const PhoneKeyeventTool = standardTool("phone_keyevent", {
  title: "Press phone system key",
  description:
    "Press a system hardware or navigation key on a connected phone: back, home, recents, notifications, lock, enter, volume_up, or volume_down.",
  parameters: Schema.Struct({
    ...actionTargetFields,
    key: PhoneControlKeyEvent.annotate({ description: "System key event to trigger." }),
  }),
  success: CommandResult,
  readOnly: false,
  idempotent: false,
  openWorld: true,
});

const PhoneOpenAppTool = standardTool("phone_open_app", {
  title: "Open phone app",
  description:
    "Launch an app on a connected phone by Android package name, app display name, iOS bundleId, or URL scheme.",
  parameters: Schema.Struct({
    ...actionTargetFields,
    target: TrimmedNonEmptyString.check(Schema.isMaxLength(512)).annotate({
      description: "Package name, app name, bundleId, or URL scheme to open.",
    }),
  }),
  success: CommandResult,
  readOnly: false,
  idempotent: true,
  openWorld: true,
});

const PhoneListAppsTool = standardTool("phone_list_apps", {
  title: "List phone apps",
  description: "Search installed or known apps on a connected phone.",
  parameters: Schema.Struct({
    ...targetFields,
    query: Schema.optionalKey(
      Schema.String.check(Schema.isMaxLength(200)).annotate({
        description: "Optional case-insensitive filter matched against app id or name.",
      }),
    ),
    limit: Schema.optionalKey(
      PositiveInt.annotate({ description: "Maximum number of apps to return." }),
    ),
  }),
  success: CommandResult,
  readOnly: true,
  idempotent: true,
  openWorld: true,
});

const PhoneIosShortcutTool = standardTool("phone_ios_shortcut", {
  title: "Run iOS Shortcut",
  description: "Run an Apple Shortcut by name on a connected iOS device with optional input text.",
  parameters: Schema.Struct({
    ...actionTargetFields,
    name: TrimmedNonEmptyString.check(Schema.isMaxLength(256)).annotate({
      description: "Exact name of the iOS Shortcut to run.",
    }),
    inputText: Schema.optionalKey(
      Schema.String.check(Schema.isMaxLength(10_000)).annotate({
        description: "Optional text input passed to the Shortcut.",
      }),
    ),
    waitForCallback: Schema.optionalKey(
      Schema.Boolean.annotate({
        description: "Wait for x-callback-url output from the Shortcut.",
      }),
    ),
  }),
  success: CommandResult,
  readOnly: false,
  idempotent: false,
  openWorld: true,
});

export const PhoneScreenshotTool = Tool.make("phone_screenshot", {
  description:
    "Capture a screenshot of a connected phone's current screen and return the image for visual inspection.",
  parameters: Schema.Struct({
    ...actionTargetFields,
    maxWidth: Schema.optionalKey(
      PositiveInt.annotate({ description: "Optional maximum image width in pixels." }),
    ),
    quality: Schema.optionalKey(
      Schema.Int.check(Schema.isGreaterThan(0), Schema.isLessThanOrEqualTo(100)).annotate({
        description: "Optional compression quality (1 to 100).",
      }),
    ),
  }),
  success: CommandResult,
  failure: OrchestratorMcpFailure,
  dependencies,
})
  .annotate(Tool.Title, "Capture phone screenshot")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, true);

const PhoneRemindersListTool = standardTool("phone_reminders_list", {
  title: "List phone reminders",
  description: "List reminders from the connected phone's native Reminders app.",
  parameters: Schema.Struct({
    ...actionTargetFields,
    includeCompleted: Schema.optionalKey(Schema.Boolean),
    listName: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
    limit: Schema.optionalKey(PositiveInt),
  }),
  success: CommandResult,
  readOnly: true,
  idempotent: true,
  openWorld: true,
});

const PhoneRemindersCreateTool = standardTool("phone_reminders_create", {
  title: "Create phone reminder",
  description: "Create a reminder on the connected phone after user confirmation.",
  parameters: Schema.Struct({
    ...actionTargetFields,
    title: TrimmedNonEmptyString.check(Schema.isMaxLength(500)),
    notes: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(4_000))),
    dueIso: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(64))),
    listName: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
    priority: Schema.optionalKey(Schema.Int),
  }),
  success: CommandResult,
  readOnly: false,
  idempotent: false,
  openWorld: true,
});

const PhoneRemindersCompleteTool = standardTool("phone_reminders_complete", {
  title: "Complete phone reminder",
  description: "Mark a reminder complete on the connected phone after user confirmation.",
  parameters: Schema.Struct({
    ...actionTargetFields,
    reminderId: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(256))),
    title: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(500))),
  }),
  success: CommandResult,
  readOnly: false,
  idempotent: true,
  openWorld: true,
});

const PhoneCalendarListTool = standardTool("phone_calendar_list", {
  title: "List phone calendar events",
  description: "List calendar events from the connected phone's native Calendar app.",
  parameters: Schema.Struct({
    ...actionTargetFields,
    startIso: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(64))),
    endIso: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(64))),
    limit: Schema.optionalKey(PositiveInt),
  }),
  success: CommandResult,
  readOnly: true,
  idempotent: true,
  openWorld: true,
});

const PhoneCalendarCreateTool = standardTool("phone_calendar_create", {
  title: "Create phone calendar event",
  description: "Create a calendar event on the connected phone after user confirmation.",
  parameters: Schema.Struct({
    ...actionTargetFields,
    title: TrimmedNonEmptyString.check(Schema.isMaxLength(500)),
    startIso: TrimmedNonEmptyString.check(Schema.isMaxLength(64)),
    endIso: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(64))),
    location: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(500))),
    notes: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(4_000))),
  }),
  success: CommandResult,
  readOnly: false,
  idempotent: false,
  openWorld: true,
});

const PhoneContactsSearchTool = standardTool("phone_contacts_search", {
  title: "Search phone contacts",
  description: "Search contacts on the connected phone by name, phone number, or email.",
  parameters: Schema.Struct({
    ...actionTargetFields,
    query: TrimmedNonEmptyString.check(Schema.isMaxLength(200)),
    limit: Schema.optionalKey(PositiveInt),
  }),
  success: CommandResult,
  readOnly: true,
  idempotent: true,
  openWorld: true,
});

const PhoneSmsDraftTool = standardTool("phone_sms_draft", {
  title: "Draft SMS on phone",
  description:
    "Open a prefilled SMS draft composer on the connected phone so the user can review and tap Send.",
  parameters: Schema.Struct({
    ...actionTargetFields,
    recipients: Schema.Array(Schema.String.check(Schema.isMaxLength(128))),
    body: Schema.String.check(Schema.isMaxLength(4_000)),
  }),
  success: CommandResult,
  readOnly: false,
  idempotent: false,
  openWorld: true,
});

const PhoneOpenNavigationTool = standardTool("phone_open_navigation", {
  title: "Open phone navigation",
  description: "Open turn-by-turn map navigation to a destination on the connected phone.",
  parameters: Schema.Struct({
    ...actionTargetFields,
    destination: TrimmedNonEmptyString.check(Schema.isMaxLength(500)),
    mode: Schema.optionalKey(Schema.Literals(["driving", "walking", "transit"])),
    provider: Schema.optionalKey(Schema.Literals(["apple", "amap", "auto"])),
  }),
  success: CommandResult,
  readOnly: false,
  idempotent: true,
  openWorld: true,
});

const PhoneOcrImageTool = standardTool("phone_ocr_image", {
  title: "Recognize text on phone",
  description: "Run on-device OCR text recognition on an image or screen capture.",
  parameters: Schema.Struct({
    ...actionTargetFields,
    base64: Schema.optionalKey(Schema.String),
    filePath: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(1_024))),
  }),
  success: CommandResult,
  readOnly: true,
  idempotent: true,
  openWorld: true,
});

export const PhoneControlStandardToolkit = Toolkit.make(
  PhoneListTool,
  PhoneDiagnosticsTool,
  PhoneUiTreeTool,
  PhoneTapTool,
  PhoneSwipeTool,
  PhoneTypeTool,
  PhoneKeyeventTool,
  PhoneOpenAppTool,
  PhoneListAppsTool,
  PhoneRemindersListTool,
  PhoneRemindersCreateTool,
  PhoneRemindersCompleteTool,
  PhoneCalendarListTool,
  PhoneCalendarCreateTool,
  PhoneContactsSearchTool,
  PhoneSmsDraftTool,
  PhoneOpenNavigationTool,
  PhoneOcrImageTool,
  PhoneIosShortcutTool,
);

export const PhoneControlScreenshotToolkit = Toolkit.make(PhoneScreenshotTool);

const PhoneControlAllToolkit = Toolkit.make(
  PhoneListTool,
  PhoneDiagnosticsTool,
  PhoneUiTreeTool,
  PhoneTapTool,
  PhoneSwipeTool,
  PhoneTypeTool,
  PhoneKeyeventTool,
  PhoneOpenAppTool,
  PhoneListAppsTool,
  PhoneRemindersListTool,
  PhoneRemindersCreateTool,
  PhoneRemindersCompleteTool,
  PhoneCalendarListTool,
  PhoneCalendarCreateTool,
  PhoneContactsSearchTool,
  PhoneSmsDraftTool,
  PhoneOpenNavigationTool,
  PhoneOcrImageTool,
  PhoneIosShortcutTool,
  PhoneScreenshotTool,
);

function callerLabelOf(context: Caller): string {
  const title = context.caller?.title?.trim();
  if (title) return title.slice(0, 120);
  const clientLabel = context.scope.client?.label?.trim();
  if (clientLabel) return clientLabel.slice(0, 120);
  if (context.scope.thread !== undefined) {
    return `Thread ${context.scope.thread.threadId}`.slice(0, 120);
  }
  return "MCP Agent";
}

function mapBrokerError(error: PhoneControlBroker.PhoneControlBrokerError): OrchestratorMcpFailure {
  switch (error._tag) {
    case "PhoneControlNoDeviceError":
    case "PhoneControlAmbiguousDeviceError":
      return new OrchestratorMcpFailure({ code: "invalid_request", message: error.message });
    case "PhoneControlCapabilityUnsupportedError":
      return new OrchestratorMcpFailure({ code: "capability_denied", message: error.message });
    case "PhoneControlDeviceBusyError":
    case "PhoneControlDeviceDisconnectedError":
    case "PhoneControlTimeoutError":
      return new OrchestratorMcpFailure({ code: "orchestration_error", message: error.message });
  }
}

const dispatchCommand = Effect.fn("PhoneControlMcpTools.dispatchCommand")(function* (
  context: Caller,
  input: {
    readonly deviceId?: string | undefined;
    readonly timeoutMs?: number | undefined;
    readonly reason?: string | undefined;
    readonly payload: PhoneControlActionPayload;
  },
) {
  const broker = yield* PhoneControlBroker.PhoneControlBrokerService;
  const threadTaskId = context.scope.thread?.threadId?.trim() || undefined;
  const response = yield* broker
    .invoke({
      ...(input.deviceId === undefined ? {} : { deviceId: input.deviceId }),
      ...(input.timeoutMs === undefined ? {} : { timeoutMs: input.timeoutMs }),
      ...(input.reason === undefined ? {} : { reason: input.reason }),
      ...(threadTaskId === undefined ? {} : { taskId: threadTaskId }),
      callerLabel: callerLabelOf(context),
      payload: input.payload,
    })
    .pipe(Effect.mapError(mapBrokerError));

  if (!response.ok) {
    const denied =
      response.approvalStatus === "denied" ||
      response.errorCode === "denied" ||
      response.errorCode === "user_denied";
    return yield* new OrchestratorMcpFailure({
      code: denied ? "capability_denied" : "orchestration_error",
      message:
        response.errorMessage ??
        (denied
          ? "The user denied the phone control action on the device."
          : response.errorCode !== undefined
            ? `Phone command failed (${response.errorCode}).`
            : "Phone command failed."),
    });
  }

  return {
    requestId: response.requestId,
    ok: true as const,
    ...(response.approvalStatus === undefined ? {} : { approvalStatus: response.approvalStatus }),
    ...(response.durationMs === undefined ? {} : { durationMs: response.durationMs }),
    ...(response.data === undefined ? {} : { data: response.data }),
  };
});

const readPhoneCaller = Effect.fn("PhoneControlMcpTools.readPhoneCaller")(function* () {
  const caller = yield* readCaller();
  yield* assertNotLinked(caller, "inspect connected phones");
  return caller;
});

const writePhoneCaller = Effect.fn("PhoneControlMcpTools.writePhoneCaller")(function* () {
  const caller = yield* readCaller();
  if (caller.limits.interactionMode === "plan") {
    return yield* new OrchestratorMcpFailure({
      code: "capability_denied",
      message: "Switch out of plan mode before controlling a connected phone.",
    });
  }
  return caller;
});

type SupportedImageMimeType = "image/png" | "image/jpeg" | "image/webp";

function normalizeImageMimeType(rawMimeType: unknown, base64: string): SupportedImageMimeType {
  if (rawMimeType === "image/png" || rawMimeType === "image/jpeg" || rawMimeType === "image/webp") {
    return rawMimeType;
  }
  if (base64.startsWith("iVBORw0KGgo")) return "image/png";
  if (base64.startsWith("UklGR")) return "image/webp";
  return "image/jpeg";
}

function stripDataUrlPrefix(raw: string): {
  readonly base64: string;
  readonly mimeType?: string;
} {
  const match = /^data:(image\/(?:png|jpeg|webp));base64,(.+)$/iu.exec(raw.trim());
  if (match !== null) {
    return { base64: match[2]!, mimeType: match[1]!.toLowerCase() };
  }
  return { base64: raw.trim() };
}

function extractImageFromObject(record: Readonly<Record<string, unknown>>): {
  readonly sanitized: Readonly<Record<string, unknown>>;
  readonly image?: { readonly data: Uint8Array; readonly mimeType: SupportedImageMimeType };
} {
  for (const field of ["base64", "data", "imageBase64"] as const) {
    const value = record[field];
    if (typeof value !== "string" || value.trim().length === 0) continue;
    const { base64, mimeType: prefixMime } = stripDataUrlPrefix(value);
    const bytes = new Uint8Array(Buffer.from(base64, "base64"));
    if (bytes.byteLength === 0) continue;
    const mimeType = normalizeImageMimeType(record.mimeType ?? prefixMime, base64);
    const { [field]: _omitted, ...rest } = record;
    return {
      sanitized: { ...rest, mimeType, sizeBytes: bytes.byteLength },
      image: { data: bytes, mimeType },
    };
  }
  if (Predicate.isReadonlyObject(record.screenshot)) {
    const nested = extractImageFromObject(record.screenshot);
    if (nested.image !== undefined) {
      return {
        sanitized: { ...record, screenshot: nested.sanitized },
        image: nested.image,
      };
    }
  }
  return { sanitized: record };
}

export function extractScreenshotImage(encodedResult: unknown): {
  readonly metadata: Readonly<Record<string, unknown>>;
  readonly image?: { readonly data: Uint8Array; readonly mimeType: SupportedImageMimeType };
} {
  if (!Predicate.isReadonlyObject(encodedResult)) {
    return { metadata: { data: encodedResult } };
  }
  if (Predicate.isReadonlyObject(encodedResult.data)) {
    const extracted = extractImageFromObject(encodedResult.data);
    if (extracted.image !== undefined) {
      return {
        metadata: { ...encodedResult, data: extracted.sanitized },
        image: extracted.image,
      };
    }
  }
  const topLevel = extractImageFromObject(encodedResult);
  return { metadata: topLevel.sanitized, ...(topLevel.image ? { image: topLevel.image } : {}) };
}

const handlers = {
  phone_list: Access.reads(({ platform }) =>
    Effect.gen(function* () {
      yield* readPhoneCaller();
      const broker = yield* PhoneControlBroker.PhoneControlBrokerService;
      const devices = yield* broker.listDevices;
      return {
        devices:
          platform === undefined
            ? devices
            : devices.filter((device) => device.platform === platform),
      };
    }),
  ),
  phone_diagnostics: Access.reads(({ deviceId, timeoutMs }) =>
    Effect.gen(function* () {
      const caller = yield* readPhoneCaller();
      return yield* dispatchCommand(caller, {
        deviceId,
        timeoutMs,
        payload: { action: "diagnostics" },
      });
    }),
  ),
  phone_ui_tree: Access.reads(({ deviceId, timeoutMs, maxDepth, maxNodes, includeInvisible }) =>
    Effect.gen(function* () {
      const caller = yield* readPhoneCaller();
      return yield* dispatchCommand(caller, {
        deviceId,
        timeoutMs,
        payload: {
          action: "ui_tree",
          ...(maxDepth === undefined ? {} : { maxDepth }),
          ...(maxNodes === undefined ? {} : { maxNodes }),
          ...(includeInvisible === undefined ? {} : { includeInvisible }),
        },
      });
    }),
  ),
  phone_tap: Access.writes(({ deviceId, timeoutMs, reason, x, y, durationMs, label }) =>
    Effect.gen(function* () {
      const caller = yield* writePhoneCaller();
      return yield* dispatchCommand(caller, {
        deviceId,
        timeoutMs,
        reason,
        payload: {
          action: "tap",
          x,
          y,
          ...(durationMs === undefined ? {} : { durationMs }),
          ...(label === undefined ? {} : { label }),
        },
      });
    }),
  ),
  phone_swipe: Access.writes(({ deviceId, timeoutMs, reason, x1, y1, x2, y2, durationMs, label }) =>
    Effect.gen(function* () {
      const caller = yield* writePhoneCaller();
      return yield* dispatchCommand(caller, {
        deviceId,
        timeoutMs,
        reason,
        payload: {
          action: "swipe",
          x1,
          y1,
          x2,
          y2,
          ...(durationMs === undefined ? {} : { durationMs }),
          ...(label === undefined ? {} : { label }),
        },
      });
    }),
  ),
  phone_type: Access.writes(
    ({ deviceId, timeoutMs, reason, text, nodeId, clearExisting, submit }) =>
      Effect.gen(function* () {
        const caller = yield* writePhoneCaller();
        return yield* dispatchCommand(caller, {
          deviceId,
          timeoutMs,
          reason,
          payload: {
            action: "type",
            text,
            ...(nodeId === undefined ? {} : { nodeId }),
            ...(clearExisting === undefined ? {} : { clearExisting }),
            ...(submit === undefined ? {} : { submit }),
          },
        });
      }),
  ),
  phone_keyevent: Access.writes(({ deviceId, timeoutMs, reason, key }) =>
    Effect.gen(function* () {
      const caller = yield* writePhoneCaller();
      return yield* dispatchCommand(caller, {
        deviceId,
        timeoutMs,
        reason,
        payload: { action: "keyevent", key },
      });
    }),
  ),
  phone_open_app: Access.writes(({ deviceId, timeoutMs, reason, target }) =>
    Effect.gen(function* () {
      const caller = yield* writePhoneCaller();
      return yield* dispatchCommand(caller, {
        deviceId,
        timeoutMs,
        reason,
        payload: { action: "open_app", target },
      });
    }),
  ),
  phone_list_apps: Access.reads(({ deviceId, timeoutMs, query, limit }) =>
    Effect.gen(function* () {
      const caller = yield* readPhoneCaller();
      return yield* dispatchCommand(caller, {
        deviceId,
        timeoutMs,
        payload: {
          action: "list_apps",
          ...(query === undefined ? {} : { query }),
          ...(limit === undefined ? {} : { limit }),
        },
      });
    }),
  ),
  phone_reminders_list: Access.reads(
    ({ deviceId, timeoutMs, reason, includeCompleted, listName, limit }) =>
      Effect.gen(function* () {
        const caller = yield* readPhoneCaller();
        return yield* dispatchCommand(caller, {
          deviceId,
          timeoutMs,
          reason,
          payload: {
            action: "reminders_list",
            ...(includeCompleted === undefined ? {} : { includeCompleted }),
            ...(listName === undefined ? {} : { listName }),
            ...(limit === undefined ? {} : { limit }),
          },
        });
      }),
  ),
  phone_reminders_create: Access.writes(
    ({ deviceId, timeoutMs, reason, title, notes, dueIso, listName, priority }) =>
      Effect.gen(function* () {
        const caller = yield* writePhoneCaller();
        return yield* dispatchCommand(caller, {
          deviceId,
          timeoutMs,
          reason,
          payload: {
            action: "reminders_create",
            title,
            ...(notes === undefined ? {} : { notes }),
            ...(dueIso === undefined ? {} : { dueIso }),
            ...(listName === undefined ? {} : { listName }),
            ...(priority === undefined ? {} : { priority }),
          },
        });
      }),
  ),
  phone_reminders_complete: Access.writes(({ deviceId, timeoutMs, reason, reminderId, title }) =>
    Effect.gen(function* () {
      const caller = yield* writePhoneCaller();
      return yield* dispatchCommand(caller, {
        deviceId,
        timeoutMs,
        reason,
        payload: {
          action: "reminders_complete",
          ...(reminderId === undefined ? {} : { reminderId }),
          ...(title === undefined ? {} : { title }),
        },
      });
    }),
  ),
  phone_calendar_list: Access.reads(({ deviceId, timeoutMs, reason, startIso, endIso, limit }) =>
    Effect.gen(function* () {
      const caller = yield* readPhoneCaller();
      return yield* dispatchCommand(caller, {
        deviceId,
        timeoutMs,
        reason,
        payload: {
          action: "calendar_list",
          ...(startIso === undefined ? {} : { startIso }),
          ...(endIso === undefined ? {} : { endIso }),
          ...(limit === undefined ? {} : { limit }),
        },
      });
    }),
  ),
  phone_calendar_create: Access.writes(
    ({ deviceId, timeoutMs, reason, title, startIso, endIso, location, notes }) =>
      Effect.gen(function* () {
        const caller = yield* writePhoneCaller();
        return yield* dispatchCommand(caller, {
          deviceId,
          timeoutMs,
          reason,
          payload: {
            action: "calendar_create",
            title,
            startIso,
            ...(endIso === undefined ? {} : { endIso }),
            ...(location === undefined ? {} : { location }),
            ...(notes === undefined ? {} : { notes }),
          },
        });
      }),
  ),
  phone_contacts_search: Access.reads(({ deviceId, timeoutMs, reason, query, limit }) =>
    Effect.gen(function* () {
      const caller = yield* readPhoneCaller();
      return yield* dispatchCommand(caller, {
        deviceId,
        timeoutMs,
        reason,
        payload: {
          action: "contacts_search",
          query,
          ...(limit === undefined ? {} : { limit }),
        },
      });
    }),
  ),
  phone_sms_draft: Access.writes(({ deviceId, timeoutMs, reason, recipients, body }) =>
    Effect.gen(function* () {
      const caller = yield* writePhoneCaller();
      return yield* dispatchCommand(caller, {
        deviceId,
        timeoutMs,
        reason,
        payload: {
          action: "sms_draft",
          recipients,
          body,
        },
      });
    }),
  ),
  phone_open_navigation: Access.writes(
    ({ deviceId, timeoutMs, reason, destination, mode, provider }) =>
      Effect.gen(function* () {
        const caller = yield* writePhoneCaller();
        return yield* dispatchCommand(caller, {
          deviceId,
          timeoutMs,
          reason,
          payload: {
            action: "open_navigation",
            destination,
            ...(mode === undefined ? {} : { mode }),
            ...(provider === undefined ? {} : { provider }),
          },
        });
      }),
  ),
  phone_ocr_image: Access.reads(({ deviceId, timeoutMs, reason, base64, filePath }) =>
    Effect.gen(function* () {
      const caller = yield* readPhoneCaller();
      return yield* dispatchCommand(caller, {
        deviceId,
        timeoutMs,
        reason,
        payload: {
          action: "ocr_image",
          ...(base64 === undefined ? {} : { base64 }),
          ...(filePath === undefined ? {} : { filePath }),
        },
      });
    }),
  ),
  phone_ios_shortcut: Access.writes(
    ({ deviceId, timeoutMs, reason, name, inputText, waitForCallback }) =>
      Effect.gen(function* () {
        const caller = yield* writePhoneCaller();
        return yield* dispatchCommand(caller, {
          deviceId,
          timeoutMs,
          reason,
          payload: {
            action: "ios_shortcut",
            name,
            ...(inputText === undefined ? {} : { inputText }),
            ...(waitForCallback === undefined ? {} : { waitForCallback }),
          },
        });
      }),
  ),
  phone_screenshot: Access.reads(({ deviceId, timeoutMs, reason, maxWidth, quality }) =>
    Effect.gen(function* () {
      const caller = yield* readPhoneCaller();
      return yield* dispatchCommand(caller, {
        deviceId,
        timeoutMs,
        reason,
        payload: {
          action: "screenshot",
          ...(maxWidth === undefined ? {} : { maxWidth }),
          ...(quality === undefined ? {} : { quality }),
        },
      });
    }),
  ),
} satisfies Access.Handlers<typeof PhoneControlAllToolkit.tools>;

const { phone_screenshot, ...standardHandlers } = handlers;

export const layerStandard = Access.toLayer(PhoneControlStandardToolkit, standardHandlers);
export const layerScreenshot = Access.toLayer(PhoneControlScreenshotToolkit, { phone_screenshot });
