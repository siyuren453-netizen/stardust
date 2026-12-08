import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  OrchestratorMcpFailure,
  ProviderInstanceId,
  ThreadId,
  type PhoneControlCommandRequest,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { McpSchema, McpServer } from "effect/ai";

import * as PhoneControlBroker from "../custom/phoneControlBrokerService.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as Mcp from "./McpHttpServer.ts";
import * as Invocation from "./McpInvocationContext.ts";
import { liveThreadShell } from "./McpToolAccess.testkit.ts";
import * as McpToolExposure from "./McpToolExposure.ts";

const activeThread = ThreadId.make("phone-thread");
const planThread = ThreadId.make("phone-plan-thread");
const linkedThread = ThreadId.make("phone-linked-thread");

const client = McpSchema.McpServerClient.of({
  clientId: 1,
  clientCapabilities: {},
  clientInfo: { name: "phone-mcp-test", version: "1.0.0" },
  protocolVersion: "2025-06-18",
  initializePayload: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "phone-mcp-test", version: "1.0.0" },
  },
  getClient: Effect.die("unused"),
});

const threadScope = (threadId: ThreadId = activeThread): Invocation.McpInvocationScope => ({
  environmentId: EnvironmentId.make("environment:phone"),
  requestNamespace: "phone-mcp-test",
  thread: {
    threadId,
    providerSessionId: "phone-session",
    providerInstanceId: ProviderInstanceId.make("codex"),
  },
  client: undefined,
  issuedAt: 0,
  capabilities: new Set(["orchestration"]),
});

const readOnlyClientScope: Invocation.McpInvocationScope = {
  environmentId: EnvironmentId.make("environment:phone"),
  requestNamespace: "phone-mcp-client",
  thread: undefined,
  client: {
    sessionId: "client-ro",
    label: "Read-Only MCP Client",
    access: "read-only",
  },
  issuedAt: 0,
  capabilities: new Set(["orchestration"]),
};

const dependencies = Layer.mergeAll(
  PhoneControlBroker.PhoneControlBrokerServiceLive.pipe(Layer.provide(NodeCrypto.layer)),
  Layer.mock(ThreadManagement.ThreadManagementService)({
    getThreadShell: (id) =>
      Effect.succeed({
        ...liveThreadShell(id, id === planThread ? { interactionMode: "plan" } : undefined),
        title: "Mobile Automation Task",
        ...(id === linkedThread
          ? {
              linkOrigin: {
                sessionId: "peer-link",
                label: "Remote Peer",
                access: "approval-required" as const,
              },
            }
          : {}),
      }),
  }),
);

const serverLayer = Mcp.layerPhoneControlToolkit.pipe(
  Layer.provideMerge(Mcp.layerInProcessMcpServer),
  Layer.provideMerge(dependencies),
);

const call = Effect.fn("PhoneControlMcpToolsTest.call")(function* (
  name: string,
  args: Record<string, unknown> = {},
  scope: Invocation.McpInvocationScope = threadScope(),
) {
  const server = yield* McpServer.McpServer;
  return yield* server
    .callTool({ name, arguments: args })
    .pipe(
      Effect.provideService(Invocation.McpInvocationContext, scope),
      Effect.provideService(McpSchema.McpServerClient, client),
    );
});

const decodeFailure = Schema.decodeUnknownSync(Schema.fromJsonString(OrchestratorMcpFailure));

const failureCode = (result: McpSchema.CallToolResult) => {
  expect(result.isError).toBe(true);
  return decodeFailure(
    result.content.map((part) => (part.type === "text" ? part.text : "")).join(""),
  ).code;
};

const ONE_PIXEL_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=";

it.effect("registers all 11 phone control tools and exposes them to tool search", () =>
  Effect.gen(function* () {
    const server = yield* McpServer.McpServer;
    const expectedNames = [
      "phone_list",
      "phone_diagnostics",
      "phone_ui_tree",
      "phone_tap",
      "phone_swipe",
      "phone_type",
      "phone_keyevent",
      "phone_open_app",
      "phone_list_apps",
      "phone_screenshot",
      "phone_ios_shortcut",
    ];
    expect(server.tools.map(({ tool }) => tool.name).toSorted()).toEqual(expectedNames.toSorted());

    const exposure = McpToolExposure.make(
      () =>
        server.tools.map(({ tool }) => ({
          name: tool.name,
          description: tool.description ?? "",
        })),
      () => Effect.void,
    );
    const found = (yield* exposure.search("agent-1", "phone")).map((tool) => tool.name);
    expect(found).toHaveLength(10);
    expect(found).toContain("phone_list");
    const foundScreenshot = (yield* exposure.search("agent-1", "phone screenshot")).map(
      (tool) => tool.name,
    );
    expect(foundScreenshot).toContain("phone_screenshot");
  }).pipe(Effect.provide(serverLayer)),
);

it.effect(
  "dispatches phone actions, returns screenshot image content, and enforces access rules",
  () =>
    Effect.gen(function* () {
      const broker = yield* PhoneControlBroker.PhoneControlBrokerService;
      const phoneOwnerSession = "phone-mcp-owner-session";
      const connection = yield* broker.connectDevice({
        deviceId: "pixel-9",
        ownerSessionId: phoneOwnerSession,
        label: "Pixel 9",
        platform: "android",
        controlMode: "android_accessibility",
        guardMode: "sensitive",
        capabilities: [
          "diagnostics",
          "ui_tree",
          "tap",
          "swipe",
          "type",
          "keyevent",
          "open_app",
          "list_apps",
          "screenshot",
          "ios_shortcut",
        ],
      });

      const dispatched: PhoneControlCommandRequest[] = [];
      yield* connection.stream.pipe(
        Stream.runForEach((event) =>
          Effect.gen(function* () {
            if (event.type !== "command") return;
            const request = event.request;
            dispatched.push(request);
            if (request.payload.action === "screenshot") {
              yield* broker.respond(
                {
                  requestId: request.requestId,
                  ok: true,
                  durationMs: 95,
                  data: {
                    mimeType: "image/png",
                    base64: ONE_PIXEL_PNG_BASE64,
                    width: 1,
                    height: 1,
                  },
                },
                phoneOwnerSession,
              );
              return;
            }
            if (request.payload.action === "keyevent" && request.payload.key === "lock") {
              yield* broker.respond(
                {
                  requestId: request.requestId,
                  ok: false,
                  approvalStatus: "denied",
                  errorCode: "user_denied",
                  errorMessage: "User denied lock key on phone.",
                },
                phoneOwnerSession,
              );
              return;
            }
            yield* broker.respond(
              {
                requestId: request.requestId,
                ok: true,
                approvalStatus: "not_required",
                data: { echoedAction: request.payload.action },
              },
              phoneOwnerSession,
            );
          }),
        ),
        Effect.forkScoped,
      );

      const listed = yield* call("phone_list", {}, readOnlyClientScope);
      expect(listed.isError).not.toBe(true);
      expect(listed.structuredContent).toMatchObject({
        devices: [{ deviceId: "pixel-9", platform: "android" }],
      });

      const filteredIos = yield* call("phone_list", { platform: "ios" });
      expect(filteredIos.structuredContent).toEqual({ devices: [] });

      const tapRes = yield* call("phone_tap", {
        x: 100,
        y: 200,
        durationMs: 120,
        label: "Submit",
        reason: "Tap submit button",
      });
      expect(tapRes.isError).not.toBe(true);
      expect(tapRes.structuredContent).toMatchObject({
        ok: true,
        data: { echoedAction: "tap" },
      });
      expect(dispatched.at(-1)).toMatchObject({
        callerLabel: "Mobile Automation Task",
        reason: "Tap submit button",
        payload: { action: "tap", x: 100, y: 200, durationMs: 120, label: "Submit" },
      });

      const swipeRes = yield* call("phone_swipe", { x1: 10, y1: 800, x2: 10, y2: 200 });
      expect(swipeRes.structuredContent).toMatchObject({ data: { echoedAction: "swipe" } });

      const typeRes = yield* call("phone_type", {
        text: "hello",
        nodeId: "n-1",
        clearExisting: true,
        submit: true,
      });
      expect(typeRes.structuredContent).toMatchObject({ data: { echoedAction: "type" } });

      const openAppRes = yield* call("phone_open_app", { target: "com.android.settings" });
      expect(openAppRes.structuredContent).toMatchObject({ data: { echoedAction: "open_app" } });

      const listAppsRes = yield* call("phone_list_apps", { query: "settings", limit: 5 });
      expect(listAppsRes.structuredContent).toMatchObject({ data: { echoedAction: "list_apps" } });

      const shortcutRes = yield* call("phone_ios_shortcut", {
        name: "Daily Summary",
        inputText: "notes",
        waitForCallback: true,
      });
      expect(shortcutRes.structuredContent).toMatchObject({
        data: { echoedAction: "ios_shortcut" },
      });

      const shotRes = yield* call("phone_screenshot", { maxWidth: 1080, quality: 85 });
      expect(shotRes.isError).toBe(false);
      expect(shotRes.content).toHaveLength(2);
      expect(shotRes.content[0]?.type).toBe("text");
      if (shotRes.content[0]?.type === "text") {
        expect(shotRes.content[0].text).not.toContain(ONE_PIXEL_PNG_BASE64);
      }
      expect(shotRes.content[1]).toMatchObject({
        type: "image",
        mimeType: "image/png",
      });

      const deniedOnPhone = yield* call("phone_keyevent", { key: "lock" });
      expect(failureCode(deniedOnPhone)).toBe("capability_denied");

      const roWrite = yield* call("phone_tap", { x: 1, y: 1 }, readOnlyClientScope);
      expect(failureCode(roWrite)).toBe("capability_denied");

      const planWrite = yield* call("phone_tap", { x: 1, y: 1 }, threadScope(planThread));
      expect(failureCode(planWrite)).toBe("capability_denied");

      const linkedRead = yield* call("phone_list", {}, threadScope(linkedThread));
      expect(failureCode(linkedRead)).toBe("capability_denied");
    }).pipe(Effect.scoped, Effect.provide(serverLayer)),
);
