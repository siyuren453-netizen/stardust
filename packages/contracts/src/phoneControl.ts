import { Schema } from "effect";

import { TrimmedNonEmptyString } from "./baseSchemas.ts";

const PHONE_CONTROL_PLATFORMS = ["android", "ios"] as const;
export const PhoneControlPlatform = Schema.Literals(PHONE_CONTROL_PLATFORMS);
export type PhoneControlPlatform = typeof PhoneControlPlatform.Type;

export const PHONE_CONTROL_CAPABILITIES = [
  "ui_tree",
  "tap",
  "swipe",
  "type",
  "keyevent",
  "open_app",
  "list_apps",
  "screenshot",
  "reminders",
  "calendar",
  "contacts",
  "sms_draft",
  "navigation",
  "ocr",
  "ios_shortcut",
  "diagnostics",
] as const;
export const PhoneControlCapability = Schema.Literals(PHONE_CONTROL_CAPABILITIES);
export type PhoneControlCapability = typeof PhoneControlCapability.Type;

export const PHONE_CONTROL_MODES = [
  "android_accessibility",
  "ios_coredevice",
  "ios_wda",
  "ios_native_tools",
  "ios_shortcuts_only",
  "unavailable",
] as const;
export const PhoneControlMode = Schema.Literals(PHONE_CONTROL_MODES);
export type PhoneControlMode = typeof PhoneControlMode.Type;

export const PHONE_CONTROL_GUARD_MODES = ["always", "sensitive", "trusted"] as const;
export const PhoneControlGuardMode = Schema.Literals(PHONE_CONTROL_GUARD_MODES);
export type PhoneControlGuardMode = typeof PhoneControlGuardMode.Type;

export const PHONE_CONTROL_KEY_EVENTS = [
  "back",
  "home",
  "recents",
  "notifications",
  "lock",
  "enter",
  "volume_up",
  "volume_down",
] as const;
export const PhoneControlKeyEvent = Schema.Literals(PHONE_CONTROL_KEY_EVENTS);
export type PhoneControlKeyEvent = typeof PhoneControlKeyEvent.Type;

export const PhoneControlBounds = Schema.Struct({
  x: Schema.Number,
  y: Schema.Number,
  width: Schema.Number,
  height: Schema.Number,
});
export type PhoneControlBounds = typeof PhoneControlBounds.Type;

export const PhoneControlUiNode = Schema.Struct({
  id: Schema.String,
  parentId: Schema.NullOr(Schema.String),
  depth: Schema.Int,
  packageName: Schema.optional(Schema.String),
  className: Schema.optional(Schema.String),
  text: Schema.optional(Schema.String),
  contentDescription: Schema.optional(Schema.String),
  resourceId: Schema.optional(Schema.String),
  bounds: PhoneControlBounds,
  clickable: Schema.Boolean,
  editable: Schema.Boolean,
  scrollable: Schema.Boolean,
  focused: Schema.Boolean,
  passwordMasked: Schema.optional(Schema.Boolean),
});
export type PhoneControlUiNode = typeof PhoneControlUiNode.Type;

export const PhoneControlAppEntry = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  scheme: Schema.optional(Schema.String),
});
export type PhoneControlAppEntry = typeof PhoneControlAppEntry.Type;

export const PhoneControlDiagnostics = Schema.Struct({
  platform: PhoneControlPlatform,
  ready: Schema.Boolean,
  controlMode: PhoneControlMode,
  capabilities: Schema.Array(PhoneControlCapability),
  guardMode: PhoneControlGuardMode,
  emergencyStopped: Schema.Boolean,
  accessibilityEnabled: Schema.optional(Schema.Boolean),
  androidApiLevel: Schema.optional(Schema.Int),
  iosCoreDeviceBundled: Schema.optional(Schema.Boolean),
  iosPairingFileImported: Schema.optional(Schema.Boolean),
  iosPairingDeviceName: Schema.optional(Schema.NullOr(Schema.String)),
  iosTunnelAddress: Schema.optional(Schema.NullOr(Schema.String)),
  iosCoreDeviceConnected: Schema.optional(Schema.Boolean),
  iosCoreDeviceScreenshotReady: Schema.optional(Schema.Boolean),
  iosCoreDeviceStatus: Schema.optional(Schema.NullOr(Schema.String)),
  iosNativeToolsAvailable: Schema.optional(Schema.Boolean),
  iosWdaUrl: Schema.optional(Schema.NullOr(Schema.String)),
  iosWdaReachable: Schema.optional(Schema.Boolean),
  iosWdaStatus: Schema.optional(Schema.NullOr(Schema.String)),
  iosShortcutsAvailable: Schema.optional(Schema.Boolean),
  issues: Schema.Array(Schema.String),
  guidance: Schema.Array(Schema.String),
});
export type PhoneControlDiagnostics = typeof PhoneControlDiagnostics.Type;

export const PhoneControlActionPayload = Schema.Union([
  Schema.Struct({
    action: Schema.Literal("ui_tree"),
    maxDepth: Schema.optional(Schema.Int.check(Schema.isGreaterThan(0))),
    maxNodes: Schema.optional(Schema.Int.check(Schema.isGreaterThan(0))),
    includeInvisible: Schema.optional(Schema.Boolean),
  }),
  Schema.Struct({
    action: Schema.Literal("tap"),
    x: Schema.Number,
    y: Schema.Number,
    durationMs: Schema.optional(Schema.Int.check(Schema.isGreaterThan(0))),
    label: Schema.optional(Schema.String),
  }),
  Schema.Struct({
    action: Schema.Literal("swipe"),
    x1: Schema.Number,
    y1: Schema.Number,
    x2: Schema.Number,
    y2: Schema.Number,
    durationMs: Schema.optional(Schema.Int.check(Schema.isGreaterThan(0))),
    label: Schema.optional(Schema.String),
  }),
  Schema.Struct({
    action: Schema.Literal("type"),
    text: Schema.String,
    nodeId: Schema.optional(Schema.String),
    clearExisting: Schema.optional(Schema.Boolean),
    submit: Schema.optional(Schema.Boolean),
  }),
  Schema.Struct({
    action: Schema.Literal("keyevent"),
    key: PhoneControlKeyEvent,
  }),
  Schema.Struct({
    action: Schema.Literal("open_app"),
    target: TrimmedNonEmptyString,
  }),
  Schema.Struct({
    action: Schema.Literal("list_apps"),
    query: Schema.optional(Schema.String),
    limit: Schema.optional(Schema.Int.check(Schema.isGreaterThan(0))),
  }),
  Schema.Struct({
    action: Schema.Literal("screenshot"),
    maxWidth: Schema.optional(Schema.Int.check(Schema.isGreaterThan(0))),
    quality: Schema.optional(Schema.Int.check(Schema.isGreaterThan(0))),
  }),
  Schema.Struct({
    action: Schema.Literal("reminders_list"),
    includeCompleted: Schema.optional(Schema.Boolean),
    listName: Schema.optional(Schema.String),
    limit: Schema.optional(Schema.Int.check(Schema.isGreaterThan(0))),
  }),
  Schema.Struct({
    action: Schema.Literal("reminders_create"),
    title: TrimmedNonEmptyString,
    notes: Schema.optional(Schema.String),
    dueIso: Schema.optional(Schema.String),
    listName: Schema.optional(Schema.String),
    priority: Schema.optional(Schema.Int),
  }),
  Schema.Struct({
    action: Schema.Literal("reminders_complete"),
    reminderId: Schema.optional(Schema.String),
    title: Schema.optional(Schema.String),
  }),
  Schema.Struct({
    action: Schema.Literal("calendar_list"),
    startIso: Schema.optional(Schema.String),
    endIso: Schema.optional(Schema.String),
    limit: Schema.optional(Schema.Int.check(Schema.isGreaterThan(0))),
  }),
  Schema.Struct({
    action: Schema.Literal("calendar_create"),
    title: TrimmedNonEmptyString,
    startIso: TrimmedNonEmptyString,
    endIso: Schema.optional(Schema.String),
    location: Schema.optional(Schema.String),
    notes: Schema.optional(Schema.String),
  }),
  Schema.Struct({
    action: Schema.Literal("contacts_search"),
    query: TrimmedNonEmptyString,
    limit: Schema.optional(Schema.Int.check(Schema.isGreaterThan(0))),
  }),
  Schema.Struct({
    action: Schema.Literal("sms_draft"),
    recipients: Schema.Array(Schema.String),
    body: Schema.String,
  }),
  Schema.Struct({
    action: Schema.Literal("open_navigation"),
    destination: TrimmedNonEmptyString,
    mode: Schema.optional(Schema.Literals(["driving", "walking", "transit"])),
    provider: Schema.optional(Schema.Literals(["apple", "amap", "auto"])),
  }),
  Schema.Struct({
    action: Schema.Literal("ocr_image"),
    base64: Schema.optional(Schema.String),
    filePath: Schema.optional(Schema.String),
  }),
  Schema.Struct({
    action: Schema.Literal("ios_shortcut"),
    name: TrimmedNonEmptyString,
    inputText: Schema.optional(Schema.String),
    waitForCallback: Schema.optional(Schema.Boolean),
  }),
  Schema.Struct({
    action: Schema.Literal("diagnostics"),
  }),
]);
export type PhoneControlActionPayload = typeof PhoneControlActionPayload.Type;

export const PhoneControlDeviceDescriptor = Schema.Struct({
  deviceId: TrimmedNonEmptyString,
  label: TrimmedNonEmptyString,
  platform: PhoneControlPlatform,
  osVersion: Schema.optional(Schema.String),
  appVersion: Schema.optional(Schema.String),
  controlMode: PhoneControlMode,
  guardMode: PhoneControlGuardMode,
  capabilities: Schema.Array(PhoneControlCapability),
  connectedAt: Schema.String,
  lastSeenAt: Schema.String,
});
export type PhoneControlDeviceDescriptor = typeof PhoneControlDeviceDescriptor.Type;

export const PhoneControlCommandRequest = Schema.Struct({
  requestId: TrimmedNonEmptyString,
  deviceId: TrimmedNonEmptyString,
  payload: PhoneControlActionPayload,
  // Absolute deadline so transport/approval delays cannot restart the time budget.
  deadlineAtMs: Schema.optional(Schema.Int.check(Schema.isGreaterThan(0))),
  timeoutMs: Schema.optional(
    Schema.Int.check(Schema.isGreaterThan(0)).check(Schema.isLessThanOrEqualTo(120_000)),
  ),
  taskId: Schema.optional(TrimmedNonEmptyString),
  callerLabel: Schema.optional(Schema.String),
  reason: Schema.optional(Schema.String),
});
export type PhoneControlCommandRequest = typeof PhoneControlCommandRequest.Type;

export const PhoneControlApprovalStatus = Schema.Literals(["not_required", "approved", "denied"]);
export type PhoneControlApprovalStatus = typeof PhoneControlApprovalStatus.Type;

export const PhoneControlCommandResponse = Schema.Struct({
  requestId: TrimmedNonEmptyString,
  ok: Schema.Boolean,
  data: Schema.optional(Schema.Unknown),
  errorCode: Schema.optional(Schema.String),
  errorMessage: Schema.optional(Schema.String),
  approvalStatus: Schema.optional(PhoneControlApprovalStatus),
  durationMs: Schema.optional(Schema.Number),
});
export type PhoneControlCommandResponse = typeof PhoneControlCommandResponse.Type;

export const PHONE_LOCAL_ENV_ID = "phone-local" as const;
export const PHONE_LOCAL_HTTP_ORIGIN = "http://phone-local.glimmer.internal" as const;
export const PHONE_LOCAL_WS_ORIGIN = "ws://phone-local.glimmer.internal" as const;

export function isPhoneLocalEnvironmentId(id: string | null | undefined): boolean {
  return id === PHONE_LOCAL_ENV_ID;
}

export const PHONE_LOCAL_PROVIDER_PROTOCOLS = [
  "openai-compatible",
  "anthropic-compatible",
  "gemini",
  "ollama",
] as const;
export const PhoneLocalProviderProtocol = Schema.Literals(PHONE_LOCAL_PROVIDER_PROTOCOLS);
export type PhoneLocalProviderProtocol = typeof PhoneLocalProviderProtocol.Type;

export function phoneControlRequiredCapability(
  action: PhoneControlActionPayload["action"],
): PhoneControlCapability {
  switch (action) {
    case "reminders_list":
    case "reminders_create":
    case "reminders_complete":
      return "reminders";
    case "calendar_list":
    case "calendar_create":
      return "calendar";
    case "contacts_search":
      return "contacts";
    case "open_navigation":
      return "navigation";
    case "ocr_image":
      return "ocr";
    default:
      return action;
  }
}
