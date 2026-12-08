import { PHONE_CONTROL_KEY_EVENTS } from "@t3tools/contracts";

export interface PhoneLocalToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: {
    readonly type: "object";
    readonly properties: Readonly<Record<string, unknown>>;
    readonly required?: ReadonlyArray<string>;
  };
}

export const PHONE_NAVIGATION_MODES = ["driving", "walking", "transit"] as const;
export const PHONE_NAVIGATION_PROVIDERS = ["apple", "amap", "auto"] as const;

function schemaProp(
  type: "string" | "integer" | "number" | "boolean",
  doc?: string,
  enumValues?: ReadonlyArray<string>,
): Readonly<Record<string, unknown>> {
  return {
    type,
    ...(doc ? { description: doc } : {}),
    ...(enumValues ? { enum: [...enumValues] } : {}),
  };
}

function schemaStringArrayProp(doc?: string): Readonly<Record<string, unknown>> {
  return {
    type: "array",
    items: { type: "string" },
    ...(doc ? { description: doc } : {}),
  };
}

function defineTool(
  name: string,
  doc: string,
  properties: Readonly<Record<string, unknown>>,
  required?: ReadonlyArray<string>,
): PhoneLocalToolDefinition {
  return {
    name,
    description: doc,
    inputSchema: {
      type: "object",
      properties,
      ...(required ? { required } : {}),
    },
  };
}

export const PHONE_LOCAL_TOOL_DEFINITIONS: ReadonlyArray<PhoneLocalToolDefinition> = Object.freeze([
  defineTool(
    "local_list_files",
    "List files and directories inside the phone's local Glimmer workspace sandbox.",
    {
      path: schemaProp("string", "Optional relative subdirectory path."),
    },
  ),
  defineTool(
    "local_read_file",
    "Read a UTF-8 text file inside the phone's local Glimmer workspace sandbox.",
    {
      path: schemaProp("string", "Relative file path inside the local workspace."),
      maxChars: schemaProp("integer", "Optional maximum characters to return."),
    },
    ["path"],
  ),
  defineTool(
    "local_write_file",
    "Create or overwrite a UTF-8 text file inside the phone's local Glimmer workspace sandbox.",
    {
      path: schemaProp("string", "Relative file path inside the local workspace."),
      content: schemaProp("string", "Full UTF-8 file contents to write."),
    },
    ["path", "content"],
  ),
  defineTool(
    "local_web_fetch",
    "Fetch an http(s) webpage or JSON endpoint directly from the phone and return cleaned text.",
    {
      url: schemaProp("string", "Target http:// or https:// URL."),
      maxChars: schemaProp("integer", "Optional max characters (up to 16384)."),
    },
    ["url"],
  ),
  defineTool(
    "phone_diagnostics",
    "Check the phone's automation capabilities, permissions, guard mode, and readiness.",
    {},
  ),
  defineTool(
    "phone_ui_tree",
    "Inspect the current phone screen accessibility / UI hierarchy tree.",
    {
      maxDepth: schemaProp("integer"),
      maxNodes: schemaProp("integer"),
      includeInvisible: schemaProp("boolean"),
    },
  ),
  defineTool(
    "phone_tap",
    "Tap a coordinate on the phone screen.",
    {
      x: schemaProp("number"),
      y: schemaProp("number"),
      durationMs: schemaProp("integer"),
      label: schemaProp("string", "Human-readable label of the target UI element."),
      reason: schemaProp(
        "string",
        "Short explanation shown to the user if confirmation is needed.",
      ),
    },
    ["x", "y"],
  ),
  defineTool(
    "phone_swipe",
    "Swipe from (x1, y1) to (x2, y2) on the phone screen.",
    {
      x1: schemaProp("number"),
      y1: schemaProp("number"),
      x2: schemaProp("number"),
      y2: schemaProp("number"),
      durationMs: schemaProp("integer"),
      label: schemaProp("string"),
      reason: schemaProp("string"),
    },
    ["x1", "y1", "x2", "y2"],
  ),
  defineTool(
    "phone_type",
    "Type text into the currently focused or targeted input element on the phone.",
    {
      text: schemaProp("string"),
      nodeId: schemaProp("string"),
      clearExisting: schemaProp("boolean"),
      submit: schemaProp("boolean"),
      reason: schemaProp("string"),
    },
    ["text"],
  ),
  defineTool(
    "phone_keyevent",
    "Press a system key on the phone (back, home, recents, notifications, lock, enter, volume_up, volume_down).",
    {
      key: schemaProp("string", undefined, PHONE_CONTROL_KEY_EVENTS),
      reason: schemaProp("string"),
    },
    ["key"],
  ),
  defineTool(
    "phone_open_app",
    "Open an installed app by package name, bundle id, or URL scheme.",
    {
      target: schemaProp("string"),
      reason: schemaProp("string"),
    },
    ["target"],
  ),
  defineTool("phone_list_apps", "List installed or launchable apps on the phone.", {
    query: schemaProp("string"),
    limit: schemaProp("integer"),
  }),
  defineTool("phone_screenshot", "Capture a screenshot of the current phone screen.", {
    maxWidth: schemaProp("integer"),
    quality: schemaProp("integer"),
  }),
  defineTool("phone_reminders_list", "List reminders from the phone's native Reminders app.", {
    includeCompleted: schemaProp("boolean", "Include completed reminders."),
    listName: schemaProp("string", "Optional reminder list name filter."),
    limit: schemaProp("integer", "Optional maximum number of reminders to return."),
    reason: schemaProp("string", "Short explanation if confirmation is needed."),
  }),
  defineTool(
    "phone_reminders_create",
    "Create a reminder in the phone's native Reminders app.",
    {
      title: schemaProp("string", "Reminder title."),
      notes: schemaProp("string", "Optional notes or details."),
      dueIso: schemaProp("string", "Optional due date/time in ISO-8601 format."),
      listName: schemaProp("string", "Optional target reminder list name."),
      priority: schemaProp(
        "integer",
        "Optional priority integer (0 none, 1 high, 5 medium, 9 low).",
      ),
      reason: schemaProp(
        "string",
        "Short explanation shown to the user if confirmation is needed.",
      ),
    },
    ["title"],
  ),
  defineTool(
    "phone_reminders_complete",
    "Mark an existing reminder as completed in the phone's native Reminders app.",
    {
      reminderId: schemaProp("string", "Identifier of the reminder to complete."),
      title: schemaProp("string", "Title of the reminder to match when reminderId is omitted."),
      reason: schemaProp(
        "string",
        "Short explanation shown to the user if confirmation is needed.",
      ),
    },
  ),
  defineTool("phone_calendar_list", "List calendar events from the phone's native Calendar app.", {
    startIso: schemaProp("string", "Optional range start timestamp in ISO-8601 format."),
    endIso: schemaProp("string", "Optional range end timestamp in ISO-8601 format."),
    limit: schemaProp("integer", "Optional maximum number of events to return."),
    reason: schemaProp("string", "Short explanation if confirmation is needed."),
  }),
  defineTool(
    "phone_calendar_create",
    "Create a calendar event in the phone's native Calendar app.",
    {
      title: schemaProp("string", "Event title."),
      startIso: schemaProp("string", "Event start timestamp in ISO-8601 format."),
      endIso: schemaProp("string", "Optional event end timestamp in ISO-8601 format."),
      location: schemaProp("string", "Optional event location."),
      notes: schemaProp("string", "Optional event notes."),
      reason: schemaProp(
        "string",
        "Short explanation shown to the user if confirmation is needed.",
      ),
    },
    ["title", "startIso"],
  ),
  defineTool(
    "phone_contacts_search",
    "Search contacts on the phone by name, phone number, or email.",
    {
      query: schemaProp("string", "Search query (name, phone number, or email)."),
      limit: schemaProp("integer", "Optional maximum number of matching contacts."),
      reason: schemaProp("string", "Short explanation of why contact lookup is needed."),
    },
    ["query"],
  ),
  defineTool(
    "phone_sms_draft",
    "Open a prefilled SMS draft composer on the phone so the user can review and tap Send.",
    {
      recipients: schemaStringArrayProp("Phone numbers or recipient identifiers."),
      body: schemaProp("string", "Prefilled SMS message text."),
      reason: schemaProp(
        "string",
        "Short explanation shown to the user if confirmation is needed.",
      ),
    },
    ["recipients", "body"],
  ),
  defineTool(
    "phone_open_navigation",
    "Open turn-by-turn map navigation to a destination on the phone.",
    {
      destination: schemaProp("string", "Destination address or place name."),
      mode: schemaProp("string", "Preferred travel mode.", PHONE_NAVIGATION_MODES),
      provider: schemaProp("string", "Preferred map app.", PHONE_NAVIGATION_PROVIDERS),
      reason: schemaProp(
        "string",
        "Short explanation shown to the user if confirmation is needed.",
      ),
    },
    ["destination"],
  ),
  defineTool(
    "phone_ocr_image",
    "Run on-device OCR text recognition on an image (base64 or filePath) or screen capture.",
    {
      base64: schemaProp("string", "Optional base64-encoded image data."),
      filePath: schemaProp("string", "Optional local image file path."),
      reason: schemaProp("string", "Short explanation if confirmation is needed."),
    },
  ),
  defineTool(
    "phone_ios_shortcut",
    "Compatibility fallback: run an Apple Shortcut by name on iOS via x-callback-url when built-in native phone tools do not cover the action.",
    {
      name: schemaProp("string"),
      inputText: schemaProp("string"),
      waitForCallback: schemaProp("boolean"),
      reason: schemaProp("string"),
    },
    ["name"],
  ),
]);
