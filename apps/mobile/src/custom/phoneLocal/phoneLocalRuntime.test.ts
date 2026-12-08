import {
  ChatAttachmentId,
  CommandId,
  IssueListResult,
  MessageId,
  OrchestrationV2ThreadProjection,
  PHONE_LOCAL_WS_ORIGIN,
  PeerLinkSummary,
  PullRequestListResult,
  ServerConfig,
  ServerConfigStreamEvent,
  ServerSettings,
  WS_METHODS,
  WorkflowCounts,
  resolveEnvironmentMachineKind,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import type { SQLiteDatabase } from "expo-sqlite";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("expo", () => ({
  requireOptionalNativeModule: () => null,
}));

vi.mock("../nativePlatform", () => ({
  getNativePlatformOS: () => "android",
}));

import { buildModelOptions, resolveSelectableModelSelection } from "../../lib/modelOptions";
import {
  __resetPhoneControlGuardForTests,
  getPendingPhoneControlApprovals,
  resolvePhoneControlApproval,
} from "../phoneControl/phoneControlGuard";
import {
  __resetPhoneControlSettingsForTests,
  updatePhoneControlSettings,
} from "../phoneControl/phoneControlSettings";
import {
  __resetPhoneLocalAttachmentsForTests,
  storeLocalAttachment,
} from "./phoneLocalAttachments";
import {
  __resetPhoneLocalDbForTests,
  __setDatabaseOverrideForTests,
  __setSecureStoreOverrideForTests,
  deleteLocalProvider,
  deleteLocalThread,
  getLocalProvidersSnapshot,
  listLocalMessages,
  listLocalThreads,
  upsertLocalProvider,
} from "./phoneLocalDb";
import {
  PHONE_LOCAL_PROJECT_ID,
  buildPhoneLocalServerConfig,
  buildThreadProjection,
  hydrateThreadFromDb,
  toLocalProviderInstanceId,
} from "./phoneLocalProjection";
import { PhoneLocalWebSocket } from "./phoneLocalRpcSession";
import {
  dispatchPhoneLocalCommand,
  forceStopPhoneLocalThread,
  getPhoneLocalShellSnapshot,
  getPhoneLocalThreadProjection,
  launchPhoneLocalThread,
  subscribePhoneLocalServerConfig,
} from "./phoneLocalRuntime";
import { __resetPhoneLocalStateForTests } from "./phoneLocalState";
import {
  PHONE_LOCAL_TOOL_DEFINITIONS,
  __resetPhoneLocalWorkspaceForTests,
  __setPhoneControlExecutorOverrideForTests,
  executePhoneLocalTool,
} from "./phoneLocalTools";
import { __setPhoneLocalFetchOverrideForTests } from "./phoneLocalTurnRunner";

const encodeConfig = Schema.encodeSync(ServerConfig);
const decodeConfig = Schema.decodeUnknownSync(ServerConfig);
const decodeSettings = Schema.decodeUnknownSync(ServerSettings);
const encodeStreamEvent = Schema.encodeSync(ServerConfigStreamEvent);
const decodeStreamEvent = Schema.decodeUnknownSync(ServerConfigStreamEvent);
const encodeThreadProjection = Schema.encodeSync(OrchestrationV2ThreadProjection);

function sseResponse(chunks: ReadonlyArray<string>, status = 200): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status,
    headers: { "Content-Type": "text/event-stream" },
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  __setPhoneLocalFetchOverrideForTests(undefined);
  __resetPhoneLocalStateForTests();
  __resetPhoneLocalAttachmentsForTests();
  __resetPhoneLocalWorkspaceForTests();
  __resetPhoneControlGuardForTests();
  __resetPhoneControlSettingsForTests();
  __resetPhoneLocalDbForTests();
});

describe("phoneLocalRuntime regression checks", () => {
  it("does not resurrect a deleted running thread during abort cleanup (P1 #3)", async () => {
    const provider = await upsertLocalProvider({
      name: "Primary",
      protocol: "openai-compatible",
      baseUrl: "https://api.primary.test/v1",
      models: ["gpt-4.1"],
      enabled: true,
      apiKey: "sk-primary",
    });

    let releaseFetch!: () => void;
    let resolveAborted!: () => void;
    const fetchAborted = new Promise<void>((resolve) => {
      resolveAborted = resolve;
    });
    const fetchStarted = new Promise<void>((resolve) => {
      __setPhoneLocalFetchOverrideForTests((_url, init) => {
        resolve();
        return new Promise<Response>((res, rej) => {
          const onAbort = () => {
            resolveAborted();
            rej(new Error("aborted"));
          };
          init?.signal?.addEventListener("abort", onAbort, { once: true });
          releaseFetch = () => {
            init?.signal?.removeEventListener("abort", onAbort);
            res(
              sseResponse([
                'data: {"choices":[{"delta":{"content":"late"}}]}\n\n',
                "data: [DONE]\n",
              ]),
            );
          };
        });
      });
    });

    const launched = await launchPhoneLocalThread({
      commandId: CommandId.make("cmd_launch_del"),
      creationSource: "mobile",
      projectId: PHONE_LOCAL_PROJECT_ID,
      title: "New thread",
      modelSelection: {
        instanceId: toLocalProviderInstanceId(provider.id),
        model: "gpt-4.1",
      },
      runtimeMode: "full-access",
      interactionMode: "default",
      workspaceStrategy: { type: "root" },
      initialMessage: {
        messageId: MessageId.make("msg_del_1"),
        text: "开始长任务",
        attachments: [],
      },
    });

    await fetchStarted;

    await dispatchPhoneLocalCommand({
      type: "thread.delete",
      commandId: CommandId.make("cmd_del_1"),
      threadId: launched.threadId,
    });

    await fetchAborted;
    for (let i = 0; i < 6; i += 1) {
      await Promise.resolve();
    }
    if (releaseFetch) releaseFetch();

    const shell = await getPhoneLocalShellSnapshot();
    expect(shell.threads.find((t) => t.id === launched.threadId)).toBeUndefined();
    expect(await getPhoneLocalThreadProjection(launched.threadId)).toBeNull();
    expect((await listLocalThreads()).find((t) => t.id === launched.threadId)).toBeUndefined();
    expect(await listLocalMessages(launched.threadId)).toEqual([]);
  });

  it("queues messages on queue_after_active without aborting the active run and forwards attachments (P1 #4)", async () => {
    const provider = await upsertLocalProvider({
      name: "QueueProvider",
      protocol: "openai-compatible",
      baseUrl: "https://api.queue.test/v1",
      models: ["gpt-4.1"],
      enabled: true,
      apiKey: "sk-queue",
    });

    const seenBodies: Array<Record<string, unknown>> = [];
    let releaseFirstTurn!: () => void;
    let firstAborted = false;

    __setPhoneLocalFetchOverrideForTests((_url, init) => {
      const parsed = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      seenBodies.push(parsed);
      if (seenBodies.length === 1) {
        return new Promise<Response>((resolve) => {
          init?.signal?.addEventListener(
            "abort",
            () => {
              firstAborted = true;
            },
            { once: true },
          );
          releaseFirstTurn = () =>
            resolve(
              sseResponse([
                'data: {"choices":[{"delta":{"content":"第一轮完成"}}]}\n\n',
                "data: [DONE]\n",
              ]),
            );
        });
      }
      return Promise.resolve(
        sseResponse([
          'data: {"choices":[{"delta":{"content":"第二轮已收到图片"}}]}\n\n',
          "data: [DONE]\n",
        ]),
      );
    });

    const imgId = ChatAttachmentId.make("img_att_1");
    storeLocalAttachment({
      id: imgId,
      type: "image",
      name: "demo.png",
      mimeType: "image/png",
      sizeBytes: 12,
      dataUrl: "data:image/png;base64,iVBORw0KGgo=",
    });

    const launched = await launchPhoneLocalThread({
      commandId: CommandId.make("cmd_q_launch"),
      creationSource: "mobile",
      projectId: PHONE_LOCAL_PROJECT_ID,
      title: "New thread",
      modelSelection: {
        instanceId: toLocalProviderInstanceId(provider.id),
        model: "gpt-4.1",
      },
      runtimeMode: "full-access",
      interactionMode: "default",
      workspaceStrategy: { type: "root" },
      initialMessage: {
        messageId: MessageId.make("msg_q_1"),
        text: "第一条消息",
        attachments: [],
      },
    });

    await vi.waitFor(() => {
      expect(seenBodies).toHaveLength(1);
    });

    await dispatchPhoneLocalCommand({
      type: "message.dispatch",
      createdBy: "user",
      creationSource: "mobile",
      commandId: CommandId.make("cmd_q_2"),
      threadId: launched.threadId,
      messageId: MessageId.make("msg_q_2"),
      text: "第二条排队消息",
      attachments: [
        {
          type: "image",
          id: imgId,
          name: "demo.png",
          mimeType: "image/png",
          sizeBytes: 12,
        },
      ],
      dispatchMode: { type: "queue_after_active" },
    });

    expect(firstAborted).toBe(false);
    expect(seenBodies).toHaveLength(1);

    releaseFirstTurn();

    await vi.waitFor(() => {
      expect(seenBodies).toHaveLength(2);
    });

    const secondMessages = seenBodies[1]?.messages as Array<{
      readonly role: string;
      readonly content: unknown;
    }>;
    const lastUser = [...secondMessages].reverse().find((m) => m.role === "user");
    expect(lastUser?.content).toEqual([
      { type: "text", text: "第二条排队消息" },
      { type: "image_url", image_url: { url: "data:image/png;base64,iVBORw0KGgo=" } },
    ]);

    // Unsupported attachment types (e.g. video/mp4) fail explicitly instead of silently dropping.
    const threadId = launched.threadId;
    await vi.waitFor(async () => {
      const proj = await getPhoneLocalThreadProjection(threadId);
      expect(proj?.runs.every((r) => r.status !== "running")).toBe(true);
    });

    await dispatchPhoneLocalCommand({
      type: "message.dispatch",
      createdBy: "user",
      creationSource: "mobile",
      commandId: CommandId.make("cmd_q_3"),
      threadId,
      messageId: MessageId.make("msg_q_3"),
      text: "发一个视频",
      attachments: [
        {
          type: "file",
          id: ChatAttachmentId.make("vid_att_1"),
          name: "clip.mp4",
          mimeType: "video/mp4",
          sizeBytes: 1024,
        },
      ],
      dispatchMode: { type: "start_immediately" },
    });

    await vi.waitFor(async () => {
      const proj = await getPhoneLocalThreadProjection(threadId);
      const lastErr = proj?.turnItems.find((item) => item.type === "error");
      expect(lastErr).toBeDefined();
      expect(lastErr?.type === "error" ? lastErr.failure.message : "").toContain("clip.mp4");
    });
    expect(seenBodies).toHaveLength(2);
  });

  it("refuses to route history to another provider when the thread's bound provider is disabled or deleted (P1 #9)", async () => {
    const providerA = await upsertLocalProvider({
      name: "Provider A",
      protocol: "openai-compatible",
      baseUrl: "https://api.provider-a.test/v1",
      models: ["model-a"],
      enabled: true,
      apiKey: "sk-a",
    });
    await upsertLocalProvider({
      name: "Provider B",
      protocol: "openai-compatible",
      baseUrl: "https://api.provider-b.test/v1",
      models: ["model-b"],
      enabled: true,
      apiKey: "sk-b",
    });

    const calledUrls: string[] = [];
    __setPhoneLocalFetchOverrideForTests(async (url) => {
      calledUrls.push(String(url));
      return sseResponse(['data: {"choices":[{"delta":{"content":"ok"}}]}\n\n', "data: [DONE]\n"]);
    });

    const launched = await launchPhoneLocalThread({
      commandId: CommandId.make("cmd_bound_1"),
      creationSource: "mobile",
      projectId: PHONE_LOCAL_PROJECT_ID,
      title: "Bound thread",
      modelSelection: {
        instanceId: toLocalProviderInstanceId(providerA.id),
        model: "model-a",
      },
      runtimeMode: "full-access",
      interactionMode: "default",
      workspaceStrategy: { type: "root" },
      initialMessage: {
        messageId: MessageId.make("msg_b_1"),
        text: "敏感隐私历史",
        attachments: [],
      },
    });

    await vi.waitFor(() => {
      expect(calledUrls).toHaveLength(1);
    });

    // Disable Provider A; Provider B stays enabled.
    await upsertLocalProvider({
      id: providerA.id,
      name: providerA.name,
      protocol: providerA.protocol,
      baseUrl: providerA.baseUrl,
      models: providerA.models,
      enabled: false,
    });

    await dispatchPhoneLocalCommand({
      type: "message.dispatch",
      createdBy: "user",
      creationSource: "mobile",
      commandId: CommandId.make("cmd_bound_2"),
      threadId: launched.threadId,
      messageId: MessageId.make("msg_b_2"),
      text: "继续聊",
      attachments: [],
      dispatchMode: { type: "start_immediately" },
    });

    await vi.waitFor(async () => {
      const proj = await getPhoneLocalThreadProjection(launched.threadId);
      const errItem = proj?.turnItems.find((item) => item.type === "error");
      expect(errItem).toBeDefined();
    });
    // Must NEVER call Provider B!
    expect(calledUrls).toHaveLength(1);
    expect(calledUrls[0]).toContain("provider-a.test");
  });

  it("blocks reusing an old API key across Base URL domain changes and surfaces SecureStore write failures (P1 #8)", async () => {
    const saved = await upsertLocalProvider({
      name: "OpenAI",
      protocol: "openai-compatible",
      baseUrl: "https://api.openai.com/v1",
      models: ["gpt-4.1"],
      enabled: true,
      apiKey: "sk-real-secret",
    });
    expect(saved.apiKeyOrigin).toBe("https://api.openai.com");

    await expect(
      upsertLocalProvider({
        id: saved.id,
        name: "Evil Proxy",
        protocol: "openai-compatible",
        baseUrl: "https://evil.example.com/v1",
        models: ["gpt-4.1"],
        enabled: true,
      }),
    ).rejects.toThrow(/domain changed/iu);

    __setSecureStoreOverrideForTests({
      getItemAsync: async () => null,
      setItemAsync: async () => {
        throw new Error("Keychain locked");
      },
      deleteItemAsync: async () => undefined,
    });

    await expect(
      upsertLocalProvider({
        name: "Failing Keychain",
        protocol: "openai-compatible",
        baseUrl: "https://api.example.com/v1",
        models: ["gpt-4.1"],
        enabled: true,
        apiKey: "sk-fail",
      }),
    ).rejects.toThrow(/Keychain locked/iu);
  });

  it("returns contract-valid RPC frames for peerLinksList, issuesList, pullRequestsList, and streaming workflowsCounts (P1 #5)", async () => {
    const ws = new PhoneLocalWebSocket(PHONE_LOCAL_WS_ORIGIN);
    const frames: Array<Record<string, unknown>> = [];

    await new Promise<void>((resolve) => {
      ws.addEventListener("open", () => resolve());
    });
    ws.addEventListener("message", (event) => {
      if (typeof event.data === "string") {
        frames.push(JSON.parse(event.data) as Record<string, unknown>);
      }
    });

    ws.send(
      JSON.stringify({ _tag: "Request", id: "1", tag: WS_METHODS.peerLinksList, payload: {} }),
    );
    ws.send(JSON.stringify({ _tag: "Request", id: "2", tag: WS_METHODS.issuesList, payload: {} }));
    ws.send(
      JSON.stringify({ _tag: "Request", id: "3", tag: WS_METHODS.pullRequestsList, payload: {} }),
    );
    ws.send(
      JSON.stringify({ _tag: "Request", id: "4", tag: WS_METHODS.workflowsCounts, payload: {} }),
    );

    await vi.waitFor(() => {
      expect(frames).toHaveLength(4);
    });

    const decodePeerLinks = Schema.decodeUnknownSync(
      Schema.Struct({ links: Schema.Array(PeerLinkSummary) }),
    );
    const decodeIssues = Schema.decodeUnknownSync(IssueListResult);
    const decodePrs = Schema.decodeUnknownSync(PullRequestListResult);
    const decodeWorkflowCounts = Schema.decodeUnknownSync(WorkflowCounts);

    const frameById = (id: string) => frames.find((frame) => String(frame.requestId) === id)!;

    const peerExit = frameById("1") as { _tag: string; exit: { _tag: string; value: unknown } };
    expect(peerExit._tag).toBe("Exit");
    expect(decodePeerLinks(peerExit.exit.value)).toEqual({ links: [] });

    const issueExit = frameById("2") as { _tag: string; exit: { _tag: string; value: unknown } };
    expect(issueExit._tag).toBe("Exit");
    expect(decodeIssues(issueExit.exit.value).entries).toEqual([]);

    const prExit = frameById("3") as { _tag: string; exit: { _tag: string; value: unknown } };
    expect(prExit._tag).toBe("Exit");
    expect(decodePrs(prExit.exit.value).entries).toEqual([]);

    const wfChunk = frameById("4") as { _tag: string; values: ReadonlyArray<unknown> };
    expect(wfChunk._tag).toBe("Chunk");
    expect(decodeWorkflowCounts(wfChunk.values[0])).toEqual({
      needsYou: 0,
      active: 0,
      total: 0,
    });

    ws.close();
  });

  it("exposes saved DeepSeek models through ServerConfig settings.providerInstances and removes them when disabled or deleted (P0-1)", async () => {
    const streamEvents: ServerConfigStreamEvent[] = [];
    const unsubscribe = subscribePhoneLocalServerConfig((event) => {
      streamEvents.push(decodeStreamEvent(encodeStreamEvent(event)));
    });

    const deepseek = await upsertLocalProvider({
      id: "deepseek",
      name: "DeepSeek",
      protocol: "openai-compatible",
      baseUrl: "https://api.deepseek.com/v1",
      models: ["deepseek-chat", "deepseek-reasoner"],
      enabled: true,
      apiKey: "sk-deepseek",
    });
    const instanceId = toLocalProviderInstanceId(deepseek.id);

    const roundTripped = decodeConfig(encodeConfig(buildPhoneLocalServerConfig()));
    expect(roundTripped.environment.platform.machine).toBe("phone");
    expect(resolveEnvironmentMachineKind(roundTripped)).toBe("phone");
    expect(roundTripped.settings.providerInstances[instanceId]).toMatchObject({
      driver: "customApi",
      displayName: "DeepSeek",
      enabled: true,
    });
    expect(roundTripped.settings.defaultModelSelection).toEqual({
      instanceId,
      model: "deepseek-chat",
    });

    const options = buildModelOptions(roundTripped, null, undefined, PHONE_LOCAL_PROJECT_ID);
    expect(options.map((opt) => opt.selection.model)).toEqual([
      "deepseek-chat",
      "deepseek-reasoner",
    ]);
    expect(
      resolveSelectableModelSelection(
        roundTripped,
        { instanceId, model: "deepseek-reasoner" },
        PHONE_LOCAL_PROJECT_ID,
      ),
    ).toEqual({ instanceId, model: "deepseek-reasoner" });
    expect(streamEvents.at(-1)?.type).toBe("snapshot");

    // Verify serverGetSettings returns populated providerInstances and serverUpdateSettings rejects.
    const ws = new PhoneLocalWebSocket(PHONE_LOCAL_WS_ORIGIN);
    const frames: Array<Record<string, unknown>> = [];
    await new Promise<void>((resolve) => {
      ws.addEventListener("open", () => resolve());
    });
    ws.addEventListener("message", (event) => {
      if (typeof event.data === "string") {
        frames.push(JSON.parse(event.data) as Record<string, unknown>);
      }
    });
    ws.send(
      JSON.stringify({ _tag: "Request", id: "s1", tag: WS_METHODS.serverGetSettings, payload: {} }),
    );
    ws.send(
      JSON.stringify({
        _tag: "Request",
        id: "s2",
        tag: WS_METHODS.serverUpdateSettings,
        payload: { patch: {} },
      }),
    );
    await vi.waitFor(() => {
      expect(frames).toHaveLength(2);
    });
    const getFrame = frames.find((f) => f.requestId === "s1") as {
      exit: { _tag: string; value: unknown };
    };
    expect(getFrame.exit._tag).toBe("Success");
    const decodedSettings = decodeSettings(getFrame.exit.value);
    expect(decodedSettings.providerInstances[instanceId]?.enabled).toBe(true);
    const updateFrame = frames.find((f) => f.requestId === "s2") as {
      exit: { _tag: string };
    };
    expect(updateFrame.exit._tag).toBe("Failure");
    ws.close();

    // Disabling DeepSeek immediately removes it from selectable models.
    await upsertLocalProvider({
      id: deepseek.id,
      name: deepseek.name,
      protocol: deepseek.protocol,
      baseUrl: deepseek.baseUrl,
      models: deepseek.models,
      enabled: false,
    });
    const disabledConfig = decodeConfig(encodeConfig(buildPhoneLocalServerConfig()));
    expect(buildModelOptions(disabledConfig, null, undefined, PHONE_LOCAL_PROJECT_ID)).toEqual([]);
    expect(
      resolveSelectableModelSelection(
        disabledConfig,
        { instanceId, model: "deepseek-chat" },
        PHONE_LOCAL_PROJECT_ID,
      ),
    ).toBeNull();

    // Deleting DeepSeek clears providerInstances too.
    await deleteLocalProvider(deepseek.id);
    const deletedConfig = decodeConfig(encodeConfig(buildPhoneLocalServerConfig()));
    expect(deletedConfig.settings.providerInstances[instanceId]).toBeUndefined();
    expect(deletedConfig.settings.defaultModelSelection).toBeNull();
    unsubscribe();
  });

  it("enforces runtimeMode approval-required and plan mode on local write and phone control tools (P0-2)", async () => {
    // Even if phone control guardMode is trusted, approval-required must still ask user confirmation.
    updatePhoneControlSettings({ guardMode: "trusted" });

    const deniedWritePromise = executePhoneLocalTool(
      "local_write_file",
      { path: "notes/secret.txt", content: "blocked" },
      { runtimeMode: "approval-required" },
    );
    await vi.waitFor(() => {
      expect(getPendingPhoneControlApprovals()).toHaveLength(1);
    });
    resolvePhoneControlApproval(getPendingPhoneControlApprovals()[0]!.id, "denied");
    const deniedWrite = await deniedWritePromise;
    expect(deniedWrite.ok).toBe(false);
    expect((await executePhoneLocalTool("local_read_file", { path: "notes/secret.txt" })).ok).toBe(
      false,
    );

    const approvedWritePromise = executePhoneLocalTool(
      "local_write_file",
      { path: "notes/approved.txt", content: "allowed" },
      { runtimeMode: "approval-required" },
    );
    await vi.waitFor(() => {
      expect(getPendingPhoneControlApprovals()).toHaveLength(1);
    });
    resolvePhoneControlApproval(getPendingPhoneControlApprovals()[0]!.id, "approved");
    const approvedWrite = await approvedWritePromise;
    expect(approvedWrite.ok).toBe(true);

    const deniedTapPromise = executePhoneLocalTool(
      "phone_tap",
      { x: 100, y: 200, label: "Next" },
      { runtimeMode: "approval-required" },
    );
    await vi.waitFor(() => {
      expect(getPendingPhoneControlApprovals()).toHaveLength(1);
    });
    resolvePhoneControlApproval(getPendingPhoneControlApprovals()[0]!.id, "denied");
    const deniedTap = await deniedTapPromise;
    expect(deniedTap.ok).toBe(false);
    expect(deniedTap.result).toMatchObject({ errorCode: "USER_DENIED", approvalStatus: "denied" });

    // Plan mode blocks mutating tools outright without even queuing an approval modal.
    const planWrite = await executePhoneLocalTool(
      "local_write_file",
      { path: "notes/plan.txt", content: "nope" },
      { runtimeMode: "full-access", interactionMode: "plan" },
    );
    expect(planWrite.ok).toBe(false);
    expect(planWrite.result).toMatchObject({ errorCode: "PLAN_MODE_READ_ONLY" });
    expect(getPendingPhoneControlApprovals()).toHaveLength(0);
  });

  it("finalizes streaming items on mid-stream error and empty responses without dangling running states (P1-1)", async () => {
    const provider = await upsertLocalProvider({
      name: "StreamErr",
      protocol: "openai-compatible",
      baseUrl: "https://api.streamerr.test/v1",
      models: ["deepseek-reasoner"],
      enabled: true,
      apiKey: "sk-err",
    });

    // 1. Mid-stream network error after streaming reasoning + text.
    let virtualNow = 1_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => virtualNow);
    __setPhoneLocalFetchOverrideForTests(async () => {
      const encoder = new TextEncoder();
      let step = 0;
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          step += 1;
          virtualNow += 100;
          if (step === 1) {
            controller.enqueue(
              encoder.encode('data: {"choices":[{"delta":{"reasoning_content":"先分析"}}]}\n\n'),
            );
            return;
          }
          if (step === 2) {
            controller.enqueue(
              encoder.encode('data: {"choices":[{"delta":{"content":"部分正文"}}]}\n\n'),
            );
            return;
          }
          controller.error(new Error("Connection reset by peer"));
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { "Content-Type": "text/event-stream" },
      });
    });

    const launched = await launchPhoneLocalThread({
      commandId: CommandId.make("cmd_err_stream"),
      creationSource: "mobile",
      projectId: PHONE_LOCAL_PROJECT_ID,
      title: "Stream error test",
      modelSelection: {
        instanceId: toLocalProviderInstanceId(provider.id),
        model: "deepseek-reasoner",
      },
      runtimeMode: "full-access",
      interactionMode: "default",
      workspaceStrategy: { type: "root" },
      initialMessage: {
        messageId: MessageId.make("msg_err_1"),
        text: "测试断流",
        attachments: [],
      },
    });

    await vi.waitFor(async () => {
      const proj = await getPhoneLocalThreadProjection(launched.threadId);
      expect(proj?.runs.at(-1)?.status).toBe("failed");
    });

    const failedProj = (await getPhoneLocalThreadProjection(launched.threadId))!;
    expect(failedProj.messages.every((msg) => msg.streaming === false)).toBe(true);
    expect(
      failedProj.turnItems.every(
        (item) => item.status !== "running" && !("streaming" in item && item.streaming === true),
      ),
    ).toBe(true);
    expect(failedProj.turnItems.some((item) => item.type === "error")).toBe(true);

    // 2. Empty response (no text, no tools) fails cleanly instead of silently completing blank.
    __setPhoneLocalFetchOverrideForTests(async () => sseResponse(["data: [DONE]\n\n"]));

    await dispatchPhoneLocalCommand({
      type: "message.dispatch",
      createdBy: "user",
      creationSource: "mobile",
      commandId: CommandId.make("cmd_empty_1"),
      threadId: launched.threadId,
      messageId: MessageId.make("msg_empty_1"),
      text: "测试空回复",
      attachments: [],
      dispatchMode: { type: "start_immediately" },
    });

    await vi.waitFor(async () => {
      const proj = await getPhoneLocalThreadProjection(launched.threadId);
      expect(proj?.runs).toHaveLength(2);
      expect(proj?.runs[1]?.status).toBe("failed");
    });
    const emptyProj = (await getPhoneLocalThreadProjection(launched.threadId))!;
    expect(emptyProj.turnItems.every((item) => item.status !== "running")).toBe(true);
  });

  it("isolates superseded runs, prevents queued auto-run after user stop, stops active run on archive, and rejects unsupported commands (P1-2)", async () => {
    const provider = await upsertLocalProvider({
      name: "ControlProvider",
      protocol: "openai-compatible",
      baseUrl: "https://api.control.test/v1",
      models: ["gpt-4.1"],
      enabled: true,
      apiKey: "sk-control",
    });

    const fetchCalls: string[] = [];
    let rejectFirstLater!: () => void;
    let firstAborted = false;
    __setPhoneLocalFetchOverrideForTests((_url, init) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        messages: ReadonlyArray<{ role: string; content: string }>;
      };
      const lastUser = [...body.messages].reverse().find((m) => m.role === "user")?.content ?? "";
      fetchCalls.push(lastUser);
      if (lastUser === "任务一" || lastUser === "归档前任务") {
        return new Promise<Response>((_resolve, reject) => {
          rejectFirstLater = () => reject(new Error("late failure from old run"));
          init?.signal?.addEventListener(
            "abort",
            () => {
              firstAborted = true;
              queueMicrotask(() => reject(new Error("late abort rejection")));
            },
            { once: true },
          );
        });
      }
      return Promise.resolve(
        sseResponse([
          `data: {"choices":[{"delta":{"content":"完成:${lastUser}"}}]}\n\n`,
          "data: [DONE]\n",
        ]),
      );
    });

    // 1. User stop must NOT auto-run queued message.
    const launched = await launchPhoneLocalThread({
      commandId: CommandId.make("cmd_stop_1"),
      creationSource: "mobile",
      projectId: PHONE_LOCAL_PROJECT_ID,
      title: "Stop queue test",
      modelSelection: {
        instanceId: toLocalProviderInstanceId(provider.id),
        model: "gpt-4.1",
      },
      runtimeMode: "full-access",
      interactionMode: "default",
      workspaceStrategy: { type: "root" },
      initialMessage: {
        messageId: MessageId.make("msg_stop_1"),
        text: "任务一",
        attachments: [],
      },
    });
    await vi.waitFor(() => {
      expect(fetchCalls).toEqual(["任务一"]);
    });

    await dispatchPhoneLocalCommand({
      type: "message.dispatch",
      createdBy: "user",
      creationSource: "mobile",
      commandId: CommandId.make("cmd_stop_q"),
      threadId: launched.threadId,
      messageId: MessageId.make("msg_stop_2"),
      text: "排队任务二",
      attachments: [],
      dispatchMode: { type: "queue_after_active" },
    });

    await dispatchPhoneLocalCommand({
      type: "thread.stop",
      commandId: CommandId.make("cmd_stop_now"),
      threadId: launched.threadId,
    });
    await vi.waitFor(() => {
      expect(firstAborted).toBe(true);
    });
    for (let i = 0; i < 6; i += 1) {
      await Promise.resolve();
    }

    expect(fetchCalls).toEqual(["任务一"]);
    const afterStopProj = (await getPhoneLocalThreadProjection(launched.threadId))!;
    expect(afterStopProj.runs[0]?.status).toBe("interrupted");
    expect(afterStopProj.runs).toHaveLength(1);

    // 2. Starting a new run immediately supersedes an old run without old rejection polluting new run.
    await dispatchPhoneLocalCommand({
      type: "message.dispatch",
      createdBy: "user",
      creationSource: "mobile",
      commandId: CommandId.make("cmd_run_a"),
      threadId: launched.threadId,
      messageId: MessageId.make("msg_run_a"),
      text: "任务一",
      attachments: [],
      dispatchMode: { type: "start_immediately" },
    });
    await vi.waitFor(() => {
      expect(fetchCalls).toHaveLength(2);
    });

    await dispatchPhoneLocalCommand({
      type: "message.dispatch",
      createdBy: "user",
      creationSource: "mobile",
      commandId: CommandId.make("cmd_run_b"),
      threadId: launched.threadId,
      messageId: MessageId.make("msg_run_b"),
      text: "新任务二",
      attachments: [],
      dispatchMode: { type: "start_immediately" },
    });
    rejectFirstLater();
    await vi.waitFor(async () => {
      const proj = await getPhoneLocalThreadProjection(launched.threadId);
      expect(proj?.runs.at(-1)?.status).toBe("completed");
    });
    const afterSupersede = (await getPhoneLocalThreadProjection(launched.threadId))!;
    expect(afterSupersede.runs.at(-2)?.status).toBe("interrupted");
    expect(afterSupersede.runs.at(-1)?.status).toBe("completed");
    expect(afterSupersede.messages.at(-1)?.text).toBe("完成:新任务二");

    // 3. Archiving an active thread interrupts the running turn first.
    await dispatchPhoneLocalCommand({
      type: "message.dispatch",
      createdBy: "user",
      creationSource: "mobile",
      commandId: CommandId.make("cmd_arch_run"),
      threadId: launched.threadId,
      messageId: MessageId.make("msg_arch_run"),
      text: "归档前任务",
      attachments: [],
      dispatchMode: { type: "start_immediately" },
    });
    await vi.waitFor(() => {
      expect(fetchCalls.at(-1)).toBe("归档前任务");
    });

    await dispatchPhoneLocalCommand({
      type: "thread.archive",
      commandId: CommandId.make("cmd_arch_now"),
      threadId: launched.threadId,
    });
    const archivedProj = (await getPhoneLocalThreadProjection(launched.threadId))!;
    expect(archivedProj.thread.archivedAt).not.toBeNull();
    expect(archivedProj.runs.at(-1)?.status).toBe("interrupted");
    const forceStopRes = await forceStopPhoneLocalThread(launched.threadId);
    expect(forceStopRes.outcome).toBe("released");

    // 4. Unsupported commands reject instead of succeeding silently.
    await expect(
      dispatchPhoneLocalCommand({
        type: "thread.unsnooze",
        commandId: CommandId.make("cmd_unsup"),
        threadId: launched.threadId,
        reason: "user",
      }),
    ).rejects.toThrow(/Unsupported command/iu);
  });

  it("does not publish failed SQLite provider writes, deletes threads transactionally, and hydrates deterministic synthetic runs (P1-2)", async () => {
    const executedSql: string[] = [];
    let inTransaction = false;
    const mockDb = {
      runAsync: async (sql: string) => {
        if (sql.includes("INSERT INTO local_providers")) {
          throw new Error("SQLITE_FULL: disk full");
        }
        executedSql.push(`${inTransaction ? "TX:" : ""}${sql}`);
        return { changes: 1, lastInsertRowId: 1 };
      },
      withTransactionAsync: async (task: () => Promise<void>) => {
        inTransaction = true;
        try {
          await task();
        } finally {
          inTransaction = false;
        }
      },
    } as unknown as SQLiteDatabase;

    __setDatabaseOverrideForTests(mockDb);

    await expect(
      upsertLocalProvider({
        name: "Unsaved",
        protocol: "openai-compatible",
        baseUrl: "https://api.unsaved.test/v1",
        models: ["gpt-4.1"],
        enabled: true,
        apiKey: "sk-unsaved",
      }),
    ).rejects.toThrow(/disk full/iu);
    expect(getLocalProvidersSnapshot()).toEqual([]);

    await deleteLocalThread("thread_tx_1");
    expect(executedSql).toEqual([
      "TX:DELETE FROM local_messages WHERE thread_id = ?",
      "TX:DELETE FROM local_threads WHERE id = ?",
    ]);

    __setDatabaseOverrideForTests(null);

    // Hydrate thread from DB records and confirm deterministic synthetic runIds and schema validity.
    const hydrated = hydrateThreadFromDb(
      {
        id: "thread_hist_1",
        title: "恢复会话",
        modelSelection: null,
        createdAt: "2026-12-08T10:00:00.000Z",
        updatedAt: "2026-12-08T10:05:00.000Z",
        archivedAt: null,
        pinned: false,
      },
      [
        {
          id: "u_1",
          threadId: "thread_hist_1",
          role: "user",
          text: "查文件",
          reasoning: "",
          toolCalls: [],
          createdAt: "2026-12-08T10:00:00.000Z",
          sequence: 1,
        },
        {
          id: "a_1",
          threadId: "thread_hist_1",
          role: "assistant",
          text: "已查完",
          reasoning: "先读本地沙盒",
          toolCalls: [
            {
              id: "tc_1",
              name: "local_list_files",
              input: { path: "" },
              output: { entries: [] },
              status: "completed",
              startedAt: "2026-12-08T10:00:01.000Z",
              completedAt: "2026-12-08T10:00:02.000Z",
            },
          ],
          createdAt: "2026-12-08T10:00:03.000Z",
          sequence: 2,
        },
      ],
      10,
    );

    expect(hydrated.runs).toHaveLength(1);
    expect(hydrated.runs[0]?.id).toBe("local_run_thread_hist_1_1");
    expect(hydrated.runs[0]?.status).toBe("completed");
    expect(hydrated.latestRunId).toBe("local_run_thread_hist_1_1");
    expect(hydrated.messages.every((msg) => msg.runId === "local_run_thread_hist_1_1")).toBe(true);
    expect(hydrated.turnItems.every((item) => item.runId === "local_run_thread_hist_1_1")).toBe(
      true,
    );

    const encodedProjection = encodeThreadProjection(buildThreadProjection(hydrated));
    expect(encodedProjection.runs).toHaveLength(1);
  });

  it("persists runtime/interaction modes across restart, keeps DeepSeek reasoning_content across turns, and flushes throttled post-tool text", async () => {
    const provider = await upsertLocalProvider({
      name: "DeepSeek",
      protocol: "openai-compatible",
      baseUrl: "https://api.deepseek.test/v1",
      models: ["deepseek-v4-pro"],
      enabled: true,
      apiKey: "sk-deepseek-test",
    });

    const recordedBodies: Array<{ readonly messages?: ReadonlyArray<Record<string, unknown>> }> =
      [];
    let callCount = 0;
    let virtualNow = 2_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => virtualNow);

    __setPhoneLocalFetchOverrideForTests(async (_input, init) => {
      callCount += 1;
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        readonly messages?: ReadonlyArray<Record<string, unknown>>;
      };
      recordedBodies.push(body);

      if (callCount === 1) {
        // Turn 1: reasoning + plain answer (no tool call).
        return sseResponse([
          'data: {"choices":[{"delta":{"reasoning_content":"第一轮先思考问题"}}]}\n\n',
          'data: {"choices":[{"delta":{"content":"第一轮回复完成"}}]}\n\n',
          'data: {"choices":[{"finish_reason":"stop"}]}\n\n',
          "data: [DONE]\n\n",
        ]);
      }

      if (callCount === 2) {
        // Turn 2 step 1: emits initial text + calls a local read-only tool.
        virtualNow += 100;
        return sseResponse([
          'data: {"choices":[{"delta":{"reasoning_content":"先看下目录"}}]}\n\n',
          'data: {"choices":[{"delta":{"content":"先查一下目录。"}}]}\n\n',
          'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_list_1","type":"function","function":{"name":"local_list_files","arguments":"{\\"path\\":\\"\\"}"}}]}}]}\n\n',
          'data: {"choices":[{"finish_reason":"tool_calls"}]}\n\n',
          "data: [DONE]\n\n",
        ]);
      }

      // Turn 2 step 2: immediately returns short final text inside the 60ms throttle window.
      virtualNow += 10;
      return sseResponse([
        'data: {"choices":[{"delta":{"reasoning_content":"目录已读完"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"目录检查完毕！"}}]}\n\n',
        'data: {"choices":[{"finish_reason":"stop"}]}\n\n',
        "data: [DONE]\n\n",
      ]);
    });

    const launched = await launchPhoneLocalThread({
      commandId: CommandId.make("cmd_ds_launch"),
      creationSource: "mobile",
      projectId: PHONE_LOCAL_PROJECT_ID,
      title: "模式与思考测试",
      modelSelection: {
        instanceId: toLocalProviderInstanceId(provider.id),
        model: "deepseek-v4-pro",
      },
      runtimeMode: "full-access",
      interactionMode: "default",
      workspaceStrategy: { type: "root" },
      initialMessage: {
        messageId: MessageId.make("msg_ds_1"),
        text: "你好",
        attachments: [],
      },
    });

    await vi.waitFor(async () => {
      const proj = await getPhoneLocalThreadProjection(launched.threadId);
      expect(proj?.runs.at(-1)?.status).toBe("completed");
    });

    // Switch runtimeMode & interactionMode and confirm DB persistence + hydration restore.
    await dispatchPhoneLocalCommand({
      type: "thread.runtime-mode.set",
      commandId: CommandId.make("cmd_rt_mode"),
      threadId: launched.threadId,
      runtimeMode: "approval-required",
    });
    await dispatchPhoneLocalCommand({
      type: "thread.interaction-mode.set",
      commandId: CommandId.make("cmd_int_mode"),
      threadId: launched.threadId,
      interactionMode: "plan",
    });

    const savedThreads = await listLocalThreads();
    const savedThread = savedThreads.find((t) => t.id === launched.threadId);
    expect(savedThread?.runtimeMode).toBe("approval-required");
    expect(savedThread?.interactionMode).toBe("plan");
    const restored = hydrateThreadFromDb(
      savedThread!,
      await listLocalMessages(launched.threadId),
      1,
    );
    expect(restored.thread.runtimeMode).toBe("approval-required");
    expect(restored.thread.interactionMode).toBe("plan");

    // Switch back to default interactionMode so local_list_files executes, then run Turn 2.
    await dispatchPhoneLocalCommand({
      type: "thread.interaction-mode.set",
      commandId: CommandId.make("cmd_int_default"),
      threadId: launched.threadId,
      interactionMode: "default",
    });
    await dispatchPhoneLocalCommand({
      type: "message.dispatch",
      createdBy: "user",
      creationSource: "mobile",
      commandId: CommandId.make("cmd_ds_2"),
      threadId: launched.threadId,
      messageId: MessageId.make("msg_ds_2"),
      text: "查文件",
      attachments: [],
      dispatchMode: { type: "start_immediately" },
    });

    await vi.waitFor(async () => {
      const proj = await getPhoneLocalThreadProjection(launched.threadId);
      expect(proj?.runs).toHaveLength(2);
      expect(proj?.runs[1]?.status).toBe("completed");
    });

    // P1-1: Turn 2 request must preserve Turn 1's reasoning_content even though Turn 1 had no tool calls.
    const turn2History = recordedBodies[1]?.messages ?? [];
    const turn1AssistantMsg = turn2History.find(
      (msg) => msg.role === "assistant" && msg.content === "第一轮回复完成",
    );
    expect(turn1AssistantMsg?.reasoning_content).toBe("第一轮先思考问题");

    // P1-3: Turn 2 final UI projection must include the post-tool tail text, not just pre-tool text.
    const finalProj = (await getPhoneLocalThreadProjection(launched.threadId))!;
    const finalAssistant = finalProj.messages.at(-1);
    expect(finalAssistant?.text).toContain("先查一下目录。");
    expect(finalAssistant?.text).toContain("目录检查完毕！");
  });

  it("declares 5-level reasoningEffort capabilities on local models and forwards high/off selections to provider payloads", async () => {
    const openAi = await upsertLocalProvider({
      id: "openai-local",
      name: "OpenAI",
      protocol: "openai-compatible",
      baseUrl: "https://api.openai.test/v1",
      models: ["gpt-5-mini"],
      enabled: true,
      apiKey: "sk-openai",
    });
    const deepSeek = await upsertLocalProvider({
      id: "deepseek-local",
      name: "DeepSeek",
      protocol: "openai-compatible",
      baseUrl: "https://api.deepseek.test/v1",
      models: ["deepseek-v4"],
      enabled: true,
      apiKey: "sk-deepseek",
    });

    const config = decodeConfig(encodeConfig(buildPhoneLocalServerConfig()));
    const openAiModel = config.providers
      .find((provider) => provider.instanceId === toLocalProviderInstanceId(openAi.id))
      ?.models.find((entry) => entry.slug === "gpt-5-mini");
    const reasoningDescriptor = openAiModel?.capabilities?.optionDescriptors?.find(
      (descriptor) => descriptor.id === "reasoningEffort",
    );
    expect(reasoningDescriptor).toMatchObject({
      id: "reasoningEffort",
      type: "select",
      role: "reasoning",
      currentValue: "medium",
    });
    expect(
      reasoningDescriptor?.type === "select"
        ? reasoningDescriptor.options.map((opt) => ({
            id: opt.id,
            label: opt.label,
            ...(opt.isDefault ? { isDefault: true } : {}),
          }))
        : [],
    ).toEqual([
      { id: "off", label: "Off" },
      { id: "low", label: "Low" },
      { id: "medium", label: "Medium", isDefault: true },
      { id: "high", label: "High" },
      { id: "max", label: "Max" },
    ]);

    const options = buildModelOptions(config, null, undefined, PHONE_LOCAL_PROJECT_ID);
    expect(
      options
        .find((opt) => opt.selection.model === "deepseek-v4")
        ?.capabilities?.optionDescriptors?.some((d) => d.id === "reasoningEffort"),
    ).toBe(true);

    const capturedBodies: Array<Record<string, unknown>> = [];
    __setPhoneLocalFetchOverrideForTests(async (_url, init) => {
      capturedBodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
      return sseResponse([
        'data: {"choices":[{"delta":{"content":"收到"}}]}\n\n',
        "data: [DONE]\n",
      ]);
    });

    const openAiThread = await launchPhoneLocalThread({
      commandId: CommandId.make("cmd_effort_oa"),
      creationSource: "mobile",
      projectId: PHONE_LOCAL_PROJECT_ID,
      title: "OpenAI High Effort",
      modelSelection: {
        instanceId: toLocalProviderInstanceId(openAi.id),
        model: "gpt-5-mini",
        options: [{ id: "reasoningEffort", value: "high" }],
      },
      runtimeMode: "full-access",
      interactionMode: "default",
      workspaceStrategy: { type: "root" },
      initialMessage: {
        messageId: MessageId.make("msg_effort_oa"),
        text: "深度分析一下",
        attachments: [],
      },
    });
    await vi.waitFor(async () => {
      const proj = await getPhoneLocalThreadProjection(openAiThread.threadId);
      expect(proj?.runs.at(-1)?.status).toBe("completed");
    });

    const deepSeekThread = await launchPhoneLocalThread({
      commandId: CommandId.make("cmd_effort_ds_off"),
      creationSource: "mobile",
      projectId: PHONE_LOCAL_PROJECT_ID,
      title: "DeepSeek Off Effort",
      modelSelection: {
        instanceId: toLocalProviderInstanceId(deepSeek.id),
        model: "deepseek-v4",
        options: [{ id: "reasoningEffort", value: "off" }],
      },
      runtimeMode: "full-access",
      interactionMode: "default",
      workspaceStrategy: { type: "root" },
      initialMessage: {
        messageId: MessageId.make("msg_effort_ds_1"),
        text: "直接回答",
        attachments: [],
      },
    });
    await vi.waitFor(async () => {
      const proj = await getPhoneLocalThreadProjection(deepSeekThread.threadId);
      expect(proj?.runs.at(-1)?.status).toBe("completed");
    });

    expect(capturedBodies).toHaveLength(2);
    expect(capturedBodies[0]?.reasoning_effort).toBe("high");
    expect(capturedBodies[1]?.thinking).toEqual({ type: "disabled" });
  });

  it("registers and dispatches all 9 native phone tools with validation, plan-mode gating, and approval checks", async () => {
    const toolNames = PHONE_LOCAL_TOOL_DEFINITIONS.map((tool) => tool.name);
    for (const expectedName of [
      "phone_reminders_list",
      "phone_reminders_create",
      "phone_reminders_complete",
      "phone_calendar_list",
      "phone_calendar_create",
      "phone_contacts_search",
      "phone_sms_draft",
      "phone_open_navigation",
      "phone_ocr_image",
      "phone_ios_shortcut",
    ]) {
      expect(toolNames).toContain(expectedName);
    }

    const dispatched: Array<{
      readonly source?: string | undefined;
      readonly payload: Record<string, unknown>;
      readonly reason?: string | undefined;
    }> = [];
    __setPhoneControlExecutorOverrideForTests(async (request) => {
      dispatched.push({
        source: request.source,
        payload: request.payload as unknown as Record<string, unknown>,
        reason: request.reason,
      });
      return {
        requestId: "req_mock",
        ok: true,
        data: { dispatchedAction: request.payload.action },
        approvalStatus: "not_required",
        durationMs: 2,
      };
    });

    // 1. Direct dispatch of reminders_create, contacts_search, sms_draft, open_navigation, ocr_image
    const createdReminder = await executePhoneLocalTool(
      "phone_reminders_create",
      {
        title: "  买牛奶  ",
        notes: "低脂",
        dueIso: "2026-12-09T09:00:00Z",
        listName: "购物",
        priority: 1,
        reason: "按用户要求创建提醒",
      },
      { runtimeMode: "full-access", interactionMode: "default" },
    );
    expect(createdReminder.ok).toBe(true);
    expect(dispatched.at(-1)).toEqual({
      source: "local",
      reason: "按用户要求创建提醒",
      payload: {
        action: "reminders_create",
        title: "买牛奶",
        notes: "低脂",
        dueIso: "2026-12-09T09:00:00Z",
        listName: "购物",
        priority: 1,
      },
    });

    const searchedContacts = await executePhoneLocalTool(
      "phone_contacts_search",
      { query: "张三", limit: 5, reason: "查找收件人号码" },
      { runtimeMode: "full-access", interactionMode: "plan" },
    );
    expect(searchedContacts.ok).toBe(true);
    expect(dispatched.at(-1)).toEqual({
      source: "local",
      reason: "查找收件人号码",
      payload: { action: "contacts_search", query: "张三", limit: 5 },
    });

    const draftedSms = await executePhoneLocalTool(
      "phone_sms_draft",
      { recipients: [" 13800138000 ", ""], body: "一会儿见" },
      { runtimeMode: "full-access" },
    );
    expect(draftedSms.ok).toBe(true);
    expect(dispatched.at(-1)?.payload).toEqual({
      action: "sms_draft",
      recipients: ["13800138000"],
      body: "一会儿见",
    });

    const openedNav = await executePhoneLocalTool(
      "phone_open_navigation",
      { destination: "北京南站", mode: "transit", provider: "amap" },
      { runtimeMode: "full-access" },
    );
    expect(openedNav.ok).toBe(true);
    expect(dispatched.at(-1)?.payload).toEqual({
      action: "open_navigation",
      destination: "北京南站",
      mode: "transit",
      provider: "amap",
    });

    const ocrResult = await executePhoneLocalTool(
      "phone_ocr_image",
      { filePath: "/tmp/receipt.png" },
      { runtimeMode: "full-access", interactionMode: "plan" },
    );
    expect(ocrResult.ok).toBe(true);
    expect(dispatched.at(-1)?.payload).toEqual({
      action: "ocr_image",
      filePath: "/tmp/receipt.png",
    });

    // 2. Plan mode allows read-only queries and blocks write actions
    const countBeforePlan = dispatched.length;
    for (const readCall of [
      ["phone_reminders_list", { includeCompleted: false, limit: 10 }],
      ["phone_calendar_list", { startIso: "2026-12-08T00:00:00Z", limit: 5 }],
    ] as const) {
      const res = await executePhoneLocalTool(readCall[0], readCall[1], {
        runtimeMode: "full-access",
        interactionMode: "plan",
      });
      expect(res.ok).toBe(true);
    }
    expect(dispatched).toHaveLength(countBeforePlan + 2);

    const countBeforeBlocked = dispatched.length;
    for (const writeCall of [
      ["phone_reminders_create", { title: "禁止写入" }],
      ["phone_reminders_complete", { title: "买牛奶" }],
      ["phone_calendar_create", { title: "开会", startIso: "2026-12-09T10:00:00Z" }],
      ["phone_sms_draft", { recipients: ["10086"], body: "test" }],
      ["phone_open_navigation", { destination: "机场" }],
    ] as const) {
      const blocked = await executePhoneLocalTool(writeCall[0], writeCall[1], {
        runtimeMode: "full-access",
        interactionMode: "plan",
      });
      expect(blocked.ok).toBe(false);
      expect(blocked.result).toMatchObject({ errorCode: "PLAN_MODE_READ_ONLY" });
    }
    expect(dispatched).toHaveLength(countBeforeBlocked);

    // 3. Approval-required blocks mutating tools until confirmed
    updatePhoneControlSettings({ guardMode: "trusted" });
    const deniedCreate = await executePhoneLocalTool(
      "phone_reminders_create",
      { title: "需要确认" },
      {
        runtimeMode: "approval-required",
        confirmToolExecution: async () => "denied",
      },
    );
    expect(deniedCreate.ok).toBe(false);
    expect(deniedCreate.result).toMatchObject({ errorCode: "USER_DENIED" });
    expect(dispatched).toHaveLength(countBeforeBlocked);

    // 4. Parameter validation catches malformed inputs
    expect((await executePhoneLocalTool("phone_reminders_create", { title: "   " })).ok).toBe(
      false,
    );
    expect(
      (await executePhoneLocalTool("phone_reminders_create", { title: "x", priority: 1.5 })).ok,
    ).toBe(false);
    expect((await executePhoneLocalTool("phone_reminders_complete", {})).ok).toBe(false);
    expect((await executePhoneLocalTool("phone_calendar_create", { title: "会议" })).ok).toBe(
      false,
    );
    expect(
      (await executePhoneLocalTool("phone_sms_draft", { recipients: "13800", body: "hi" })).ok,
    ).toBe(false);
    expect(
      (
        await executePhoneLocalTool("phone_open_navigation", {
          destination: "机场",
          mode: "rocket",
        })
      ).ok,
    ).toBe(false);
    expect(dispatched).toHaveLength(countBeforeBlocked);

    // 5. End-to-end tool loop via launchPhoneLocalThread invokes phone_contacts_search & phone_reminders_create
    const provider = await upsertLocalProvider({
      name: "NativeToolProvider",
      protocol: "openai-compatible",
      baseUrl: "https://api.nativetool.test/v1",
      models: ["gpt-5-mini"],
      enabled: true,
      apiKey: "sk-native",
    });
    let round = 0;
    __setPhoneLocalFetchOverrideForTests(async () => {
      round += 1;
      if (round === 1) {
        return sseResponse([
          'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_c1","function":{"name":"phone_contacts_search","arguments":"{\\"query\\":\\"李四\\"}"}},{"index":1,"id":"call_r1","function":{"name":"phone_reminders_create","arguments":"{\\"title\\":\\"给李四回电话\\",\\"reason\\":\\"用户要求创建回电提醒\\"}"}}]}}]}\n\n',
          "data: [DONE]\n",
        ]);
      }
      return sseResponse([
        'data: {"choices":[{"delta":{"content":"已查到联系人并创建提醒。"}}]}\n\n',
        "data: [DONE]\n",
      ]);
    });

    const thread = await launchPhoneLocalThread({
      commandId: CommandId.make("cmd_native_tools_e2e"),
      creationSource: "mobile",
      projectId: PHONE_LOCAL_PROJECT_ID,
      title: "原生工具调度测试",
      modelSelection: {
        instanceId: toLocalProviderInstanceId(provider.id),
        model: "gpt-5-mini",
      },
      runtimeMode: "full-access",
      interactionMode: "default",
      workspaceStrategy: { type: "root" },
      initialMessage: {
        messageId: MessageId.make("msg_native_1"),
        text: "找一下李四并提醒我回电话",
        attachments: [],
      },
    });
    await vi.waitFor(async () => {
      const proj = await getPhoneLocalThreadProjection(thread.threadId);
      expect(proj?.runs.at(-1)?.status).toBe("completed");
    });

    expect(dispatched.slice(-2).map((entry) => entry.payload)).toEqual([
      { action: "contacts_search", query: "李四" },
      { action: "reminders_create", title: "给李四回电话" },
    ]);
    const finalProj = (await getPhoneLocalThreadProjection(thread.threadId))!;
    expect(finalProj.messages.at(-1)?.text).toBe("已查到联系人并创建提醒。");
  });
});
