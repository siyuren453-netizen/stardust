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
  __clearInMemoryAttachmentsCacheForTests,
  __resetPhoneLocalAttachmentsForTests,
  __setAttachmentDiskAdapterForTests,
  commitLocalAttachmentUpload,
  createLocalAttachmentUploadSlot,
  flushPendingLocalAttachmentDiskOps,
  getLocalAttachment,
  getPendingUploadSlotCountForTests,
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
import { handlePhoneLocalHttpRequest } from "./phoneLocalHttpBridge";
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
import { buildConversationHistory } from "./phoneLocalTurnContext";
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

    __setDatabaseOverrideForTests({
      withTransactionAsync: async () => {
        throw new Error("rollback");
      },
    } as unknown as SQLiteDatabase);
    await expect(
      dispatchPhoneLocalCommand({
        type: "thread.delete",
        commandId: CommandId.make("cmd_del_failed"),
        threadId: launched.threadId,
      }),
    ).rejects.toThrow("rollback");
    __setDatabaseOverrideForTests(null);
    expect((await getPhoneLocalThreadProjection(launched.threadId))?.runs[0]?.status).toBe(
      "running",
    );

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

  it("restores an acknowledged local queue on restart without replaying it", async () => {
    const provider = await upsertLocalProvider({
      name: "Queue",
      protocol: "openai-compatible",
      baseUrl: "https://queue.test/v1",
      models: ["gpt-4.1"],
      enabled: true,
      apiKey: "test",
    });
    const request = vi.fn(
      (_url: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        }),
    );
    __setPhoneLocalFetchOverrideForTests(request as typeof fetch);
    const { threadId } = await launchPhoneLocalThread({
      commandId: CommandId.make("cmd_queue_create"),
      creationSource: "mobile",
      projectId: PHONE_LOCAL_PROJECT_ID,
      title: "Queue restart",
      modelSelection: { instanceId: toLocalProviderInstanceId(provider.id), model: "gpt-4.1" },
      runtimeMode: "full-access",
      interactionMode: "default",
      workspaceStrategy: { type: "root" },
      initialMessage: { messageId: MessageId.make("q1"), text: "First", attachments: [] },
    });
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    const command = {
      type: "message.dispatch",
      createdBy: "user",
      creationSource: "mobile",
      commandId: CommandId.make("cmd_queue_2"),
      threadId,
      messageId: MessageId.make("q2"),
      text: "Pending",
      attachments: [],
      dispatchMode: { type: "queue_after_active" },
    } as const;
    __setDatabaseOverrideForTests({
      withTransactionAsync: async () => {
        throw new Error("disk full");
      },
    } as unknown as SQLiteDatabase);
    await expect(dispatchPhoneLocalCommand(command)).rejects.toThrow("disk full");
    __setDatabaseOverrideForTests(null);
    expect((await getPhoneLocalThreadProjection(threadId))?.runs).toHaveLength(1);
    await dispatchPhoneLocalCommand(command);
    await dispatchPhoneLocalCommand(command);
    __resetPhoneLocalStateForTests();
    const restored = (await getPhoneLocalThreadProjection(threadId))!;
    expect(() => encodeThreadProjection(restored)).not.toThrow();
    expect(restored.runs.filter((r) => r.status === "queued")).toHaveLength(1);
    const queued = restored.runs.at(-1)!;
    expect(queued.queueHeld).toBe(true);
    expect(restored.messages.at(-1)?.text).toBe("Pending");
    expect(request).toHaveBeenCalledTimes(1);
    await dispatchPhoneLocalCommand({
      type: "queued-run.cancel",
      runId: queued.id,
      threadId,
      commandId: CommandId.make("cancel_q"),
    });
    __resetPhoneLocalStateForTests();
    expect((await getPhoneLocalThreadProjection(threadId))?.runs).toHaveLength(1);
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

    // No native filesystem is present in the unit worker. A missing attachment
    // should complete deterministically, not wait for an Expo module import.
    const files = new Map<string, string>();
    __setAttachmentDiskAdapterForTests({
      write: async (id, value) => {
        files.set(id, value);
      },
      read: async (id) => files.get(id) ?? null,
      remove: async (id) => {
        files.delete(id);
      },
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
      "TX:DELETE FROM local_queued_dispatches WHERE thread_id = ?",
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

    // P1-3 + #06: Turn 2 keeps pre-tool commentary before the tool card and flushes the throttled
    // post-tool final answer into a separate bubble after the tool card.
    const finalProj = (await getPhoneLocalThreadProjection(launched.threadId))!;
    const turn2RunId = finalProj.runs[1]!.id;
    const turn2Items = finalProj.turnItems
      .filter((item) => item.runId === turn2RunId)
      .sort((a, b) => a.ordinal - b.ordinal);
    const preToolMsg = turn2Items.find(
      (item) => item.type === "assistant_message" && item.text.includes("先查一下目录。"),
    );
    const toolCard = turn2Items.find((item) => item.type === "dynamic_tool");
    const postToolMsg = turn2Items.find(
      (item) => item.type === "assistant_message" && item.text.includes("目录检查完毕！"),
    );
    expect(preToolMsg).toBeDefined();
    expect(toolCard).toBeDefined();
    expect(postToolMsg).toBeDefined();
    expect(preToolMsg!.ordinal).toBeLessThan(toolCard!.ordinal);
    expect(toolCard!.ordinal).toBeLessThan(postToolMsg!.ordinal);
    expect(finalProj.messages.at(-1)?.text).toBe("目录检查完毕！");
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

  it("persists partial reasoning, text, and tool calls idempotently on manual stop and mid-stream error (#05)", async () => {
    const provider = await upsertLocalProvider({
      name: "PersistProvider",
      protocol: "openai-compatible",
      baseUrl: "https://api.persist.test/v1",
      models: ["deepseek-reasoner"],
      enabled: true,
      apiKey: "sk-persist",
    });

    // 1. User manually stops mid-stream (with buffered tail inside throttle window) after round 1 tool call.
    let virtualNow = 5_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => virtualNow);
    let requestIndex = 0;
    let resolveRound2Streamed!: () => void;
    const round2Streamed = new Promise<void>((resolve) => {
      resolveRound2Streamed = resolve;
    });

    __setPhoneLocalFetchOverrideForTests((_url, init) => {
      requestIndex += 1;
      if (requestIndex === 1) {
        virtualNow += 100;
        return Promise.resolve(
          sseResponse([
            'data: {"choices":[{"delta":{"reasoning_content":"先查工作区"}}]}\n\n',
            'data: {"choices":[{"delta":{"content":"先帮你列一下目录。"}}]}\n\n',
            'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_stop_1","function":{"name":"local_list_files","arguments":"{\\"path\\":\\"\\"}"}}]}}]}\n\n',
            "data: [DONE]\n\n",
          ]),
        );
      }
      // Round 2 streams partial reasoning + partial text (inside 48ms throttle window) then waits for user stop.
      const encoder = new TextEncoder();
      let step = 0;
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          step += 1;
          if (step === 1) {
            virtualNow += 100;
            controller.enqueue(
              encoder.encode('data: {"choices":[{"delta":{"reasoning_content":"正在整理"}}]}\n\n'),
            );
            return;
          }
          if (step === 2) {
            // Stay inside 48ms throttle window so assistant text is still buffered until stop flushes it.
            virtualNow += 10;
            controller.enqueue(
              encoder.encode('data: {"choices":[{"delta":{"content":"已列出部分结果"}}]}\n\n'),
            );
            resolveRound2Streamed();
            return;
          }
          return new Promise<void>((resolve) => {
            init?.signal?.addEventListener(
              "abort",
              () => {
                controller.error(new Error("aborted by user"));
                resolve();
              },
              { once: true },
            );
          });
        },
      });
      return Promise.resolve(
        new Response(stream, { status: 200, headers: { "Content-Type": "text/event-stream" } }),
      );
    });

    const launched = await launchPhoneLocalThread({
      commandId: CommandId.make("cmd_stop_persist"),
      creationSource: "mobile",
      projectId: PHONE_LOCAL_PROJECT_ID,
      title: "Stop persistence test",
      modelSelection: {
        instanceId: toLocalProviderInstanceId(provider.id),
        model: "deepseek-reasoner",
      },
      runtimeMode: "full-access",
      interactionMode: "default",
      workspaceStrategy: { type: "root" },
      initialMessage: {
        messageId: MessageId.make("msg_stop_p1"),
        text: "查一下并总结",
        attachments: [],
      },
    });

    await round2Streamed;
    await dispatchPhoneLocalCommand({
      type: "thread.stop",
      commandId: CommandId.make("cmd_stop_click"),
      threadId: launched.threadId,
    });
    for (let i = 0; i < 8; i += 1) {
      await Promise.resolve();
    }

    const savedAfterStop = await listLocalMessages(launched.threadId);
    expect(savedAfterStop).toHaveLength(2);
    expect(savedAfterStop[0]?.role).toBe("user");
    expect(savedAfterStop[1]?.role).toBe("assistant");
    expect(savedAfterStop[1]?.text).toContain("先帮你列一下目录。");
    expect(savedAfterStop[1]?.text).toContain("已列出部分结果");
    expect(savedAfterStop[1]?.reasoning).toContain("先查工作区");
    expect(savedAfterStop[1]?.reasoning).toContain("正在整理");
    expect(savedAfterStop[1]?.toolCalls).toHaveLength(1);
    expect(savedAfterStop[1]?.segments).toHaveLength(2);
    expect(savedAfterStop[1]?.segments?.[1]?.status).toBe("interrupted");

    // Simulate cold restart and verify interrupted output restores cleanly in order.
    __resetPhoneLocalStateForTests();
    const restoredAfterStop = (await getPhoneLocalThreadProjection(launched.threadId))!;
    expect(restoredAfterStop.runs[0]?.status).toBe("interrupted");
    expect(
      restoredAfterStop.turnItems.map((item) => ({
        type: item.type,
        status: item.status,
        text:
          item.type === "user_message" ||
          item.type === "assistant_message" ||
          item.type === "reasoning"
            ? item.text
            : item.type === "dynamic_tool"
              ? item.toolName
              : "",
      })),
    ).toEqual([
      { type: "user_message", status: "completed", text: "查一下并总结" },
      { type: "reasoning", status: "completed", text: "先查工作区" },
      { type: "assistant_message", status: "completed", text: "先帮你列一下目录。" },
      { type: "dynamic_tool", status: "completed", text: "local_list_files" },
      { type: "reasoning", status: "interrupted", text: "正在整理" },
      { type: "assistant_message", status: "interrupted", text: "已列出部分结果" },
    ]);

    // 2. Mid-stream network error persists generated content before exiting.
    __setPhoneLocalFetchOverrideForTests(async () => {
      const encoder = new TextEncoder();
      let step = 0;
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          step += 1;
          virtualNow += 100;
          if (step === 1) {
            controller.enqueue(
              encoder.encode(
                'data: {"choices":[{"delta":{"reasoning_content":"出错前思考"}}]}\n\n',
              ),
            );
            return;
          }
          if (step === 2) {
            controller.enqueue(
              encoder.encode('data: {"choices":[{"delta":{"content":"出错前正文"}}]}\n\n'),
            );
            return;
          }
          controller.error(new Error("Socket hang up"));
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { "Content-Type": "text/event-stream" },
      });
    });

    await dispatchPhoneLocalCommand({
      type: "message.dispatch",
      createdBy: "user",
      creationSource: "mobile",
      commandId: CommandId.make("cmd_err_persist"),
      threadId: launched.threadId,
      messageId: MessageId.make("msg_err_p2"),
      text: "触发报错落盘",
      attachments: [],
      dispatchMode: { type: "start_immediately" },
    });

    await vi.waitFor(async () => {
      const proj = await getPhoneLocalThreadProjection(launched.threadId);
      expect(proj?.runs).toHaveLength(2);
      expect(proj?.runs[1]?.status).toBe("failed");
    });

    const savedAfterErr = await listLocalMessages(launched.threadId);
    expect(savedAfterErr).toHaveLength(4);
    expect(savedAfterErr[3]?.role).toBe("assistant");
    expect(savedAfterErr[3]?.text).toBe("出错前正文");
    expect(savedAfterErr[3]?.reasoning).toBe("出错前思考");
    expect(savedAfterErr[3]?.segments?.[0]?.status).toBe("failed");

    __resetPhoneLocalStateForTests();
    const restoredAfterErr = (await getPhoneLocalThreadProjection(launched.threadId))!;
    expect(restoredAfterErr.runs).toHaveLength(2);
    expect(restoredAfterErr.runs[1]?.status).toBe("failed");
    expect(restoredAfterErr.messages.at(-1)?.text).toBe("出错前正文");
  });

  it("persists attachments to disk across restart, prunes expired upload slots, and cleans attachments on thread delete (#05)", async () => {
    const diskFiles = new Map<string, string>();
    __setAttachmentDiskAdapterForTests({
      write: async (id, serialized) => {
        diskFiles.set(id, serialized);
      },
      read: async (id) => diskFiles.get(id) ?? null,
      remove: async (id) => {
        diskFiles.delete(id);
      },
    });

    const provider = await upsertLocalProvider({
      name: "AttachProvider",
      protocol: "openai-compatible",
      baseUrl: "https://api.attach.test/v1",
      models: ["gpt-4.1"],
      enabled: true,
      apiKey: "sk-attach",
    });

    // 1. Expired upload slots are rejected and pruned on subsequent calls.
    let fakeNow = 10_000_000;
    const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => fakeNow);
    const expiredSlot = createLocalAttachmentUploadSlot({
      type: "file",
      name: "stale.txt",
      mimeType: "text/plain",
      sizeBytes: 5,
    });
    expect(getPendingUploadSlotCountForTests()).toBe(1);
    fakeNow += 11 * 60_000;
    expect(commitLocalAttachmentUpload(expiredSlot.attachmentId, new Uint8Array([65]))).toBeNull();
    expect(getPendingUploadSlotCountForTests()).toBe(0);

    // 2. Upload a UTF-8 text file via upload slot and store an image attachment.
    const txtSlot = createLocalAttachmentUploadSlot({
      type: "file",
      name: "spec.md",
      mimeType: "text/markdown",
      sizeBytes: 18,
    });
    const txtBytes = new TextEncoder().encode("# 需求说明\n正文");
    const committedTxt = commitLocalAttachmentUpload(
      txtSlot.attachmentId,
      txtBytes,
      "text/markdown",
    );
    expect(committedTxt?.textContent).toBe("# 需求说明\n正文");

    const imgId = ChatAttachmentId.make("plimg_persist_1");
    storeLocalAttachment({
      id: imgId,
      type: "image",
      name: "screen.png",
      mimeType: "image/png",
      sizeBytes: 12,
      dataUrl: "data:image/png;base64,iVBORw0KGgo=",
    });
    await flushPendingLocalAttachmentDiskOps();
    expect(diskFiles.has(txtSlot.attachmentId)).toBe(true);
    expect(diskFiles.has(imgId)).toBe(true);
    nowSpy.mockRestore();

    const capturedBodies: Array<Record<string, unknown>> = [];
    __setPhoneLocalFetchOverrideForTests(async (_url, init) => {
      capturedBodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
      return sseResponse([
        'data: {"choices":[{"delta":{"content":"已收到附件。"}}]}\n\n',
        "data: [DONE]\n",
      ]);
    });

    const txtAttachmentId = ChatAttachmentId.make(txtSlot.attachmentId);
    const launched = await launchPhoneLocalThread({
      commandId: CommandId.make("cmd_att_launch"),
      creationSource: "mobile",
      projectId: PHONE_LOCAL_PROJECT_ID,
      title: "Attachment persistence test",
      modelSelection: {
        instanceId: toLocalProviderInstanceId(provider.id),
        model: "gpt-4.1",
      },
      runtimeMode: "full-access",
      interactionMode: "default",
      workspaceStrategy: { type: "root" },
      initialMessage: {
        messageId: MessageId.make("msg_att_1"),
        text: "请分析附件",
        attachments: [
          {
            type: "image",
            id: imgId,
            name: "screen.png",
            mimeType: "image/png",
            sizeBytes: 12,
          },
          {
            type: "file",
            id: txtAttachmentId,
            name: "spec.md",
            mimeType: "text/markdown",
            sizeBytes: txtBytes.byteLength,
          },
        ],
      },
    });

    await vi.waitFor(async () => {
      const proj = await getPhoneLocalThreadProjection(launched.threadId);
      expect(proj?.runs.at(-1)?.status).toBe("completed");
    });

    // 3. Simulate cold restart: wipe volatile runtime state AND in-memory attachment cache (disk + DB survive).
    __clearInMemoryAttachmentsCacheForTests();
    __resetPhoneLocalStateForTests();
    expect(getLocalAttachment(imgId)).toBeNull();
    expect(getLocalAttachment(txtAttachmentId)).toBeNull();

    await getPhoneLocalShellSnapshot();
    expect(getLocalAttachment(imgId)).toBeNull();
    expect(getLocalAttachment(txtAttachmentId)).toBeNull();
    const restoredProj = (await getPhoneLocalThreadProjection(launched.threadId))!;
    expect(restoredProj.messages[0]?.attachments).toHaveLength(2);
    expect(restoredProj.messages[0]?.attachments.map((att) => att.id)).toEqual([
      imgId,
      txtAttachmentId,
    ]);
    const restoredUserItem = restoredProj.turnItems[0];
    expect(restoredUserItem?.type).toBe("user_message");
    if (restoredUserItem?.type === "user_message") {
      expect(restoredUserItem.attachments.map((att) => att.id)).toEqual([imgId, txtAttachmentId]);
    }
    expect(getLocalAttachment(imgId)?.dataUrl).toBe("data:image/png;base64,iVBORw0KGgo=");
    expect(getLocalAttachment(txtAttachmentId)?.textContent).toBe("# 需求说明\n正文");

    // HTTP asset bridge also serves restored text attachment cleanly after restart.
    const assetRes = await handlePhoneLocalHttpRequest(
      `http://phone-local.invalid/api/assets/${txtAttachmentId}/spec.md`,
    );
    expect(assetRes.status).toBe(200);
    expect(await assetRes.text()).toBe("# 需求说明\n正文");

    // Follow-up turn after restart still sends Turn 1's restored attachments to the provider.
    await dispatchPhoneLocalCommand({
      type: "message.dispatch",
      createdBy: "user",
      creationSource: "mobile",
      commandId: CommandId.make("cmd_att_turn2"),
      threadId: launched.threadId,
      messageId: MessageId.make("msg_att_2"),
      text: "补充总结一下",
      attachments: [],
      dispatchMode: { type: "start_immediately" },
    });
    await vi.waitFor(() => {
      expect(capturedBodies).toHaveLength(2);
    });
    const turn2Messages = capturedBodies[1]?.messages as Array<{
      readonly role: string;
      readonly content: unknown;
    }>;
    expect(turn2Messages[1]?.content).toEqual([
      { type: "text", text: "请分析附件\n\n[Attached file: spec.md]\n# 需求说明\n正文" },
      { type: "image_url", image_url: { url: "data:image/png;base64,iVBORw0KGgo=" } },
    ]);

    // 4. Deleting the thread removes attachments from both RAM and persistent disk storage.
    await dispatchPhoneLocalCommand({
      type: "thread.delete",
      commandId: CommandId.make("cmd_att_del"),
      threadId: launched.threadId,
    });
    await flushPendingLocalAttachmentDiskOps();
    expect(getLocalAttachment(imgId)).toBeNull();
    expect(getLocalAttachment(txtAttachmentId)).toBeNull();
    expect(diskFiles.size).toBe(0);
  });

  it("preserves interleaved multi-round tool timeline live and across restart, and trims history to char budget (#06)", async () => {
    const provider = await upsertLocalProvider({
      name: "TimelineProvider",
      protocol: "openai-compatible",
      baseUrl: "https://api.timeline.test/v1",
      models: ["gpt-5-mini"],
      enabled: true,
      apiKey: "sk-timeline",
    });

    await executePhoneLocalTool("local_write_file", {
      path: "notes.txt",
      content: "第一行要点",
    });

    const recordedPayloads: Array<Array<Record<string, unknown>>> = [];
    let step = 0;
    __setPhoneLocalFetchOverrideForTests(async (_url, init) => {
      step += 1;
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        readonly messages: Array<Record<string, unknown>>;
      };
      recordedPayloads.push(body.messages);

      if (step === 1) {
        return sseResponse([
          'data: {"choices":[{"delta":{"reasoning_content":"先看目录"}}]}\n\n',
          'data: {"choices":[{"delta":{"content":"我先列出目录。"}}]}\n\n',
          'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_r1","function":{"name":"local_list_files","arguments":"{\\"path\\":\\"\\"}"}}]}}]}\n\n',
          "data: [DONE]\n\n",
        ]);
      }
      if (step === 2) {
        return sseResponse([
          'data: {"choices":[{"delta":{"reasoning_content":"再读 notes.txt"}}]}\n\n',
          'data: {"choices":[{"delta":{"content":"找到 notes.txt，开始读取。"}}]}\n\n',
          'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_r2","function":{"name":"local_read_file","arguments":"{\\"path\\":\\"notes.txt\\"}"}}]}}]}\n\n',
          "data: [DONE]\n\n",
        ]);
      }
      if (step === 3) {
        return sseResponse([
          'data: {"choices":[{"delta":{"reasoning_content":"整理结论"}}]}\n\n',
          'data: {"choices":[{"delta":{"content":"文件内容是：第一行要点。"}}]}\n\n',
          "data: [DONE]\n\n",
        ]);
      }
      return sseResponse([
        'data: {"choices":[{"delta":{"content":"第二轮收到。"}}]}\n\n',
        "data: [DONE]\n\n",
      ]);
    });

    const launched = await launchPhoneLocalThread({
      commandId: CommandId.make("cmd_tl_1"),
      creationSource: "mobile",
      projectId: PHONE_LOCAL_PROJECT_ID,
      title: "Multi-round timeline test",
      modelSelection: {
        instanceId: toLocalProviderInstanceId(provider.id),
        model: "gpt-5-mini",
      },
      runtimeMode: "full-access",
      interactionMode: "default",
      workspaceStrategy: { type: "root" },
      initialMessage: {
        messageId: MessageId.make("msg_tl_1"),
        text: "帮我查目录并读 notes.txt",
        attachments: [],
      },
    });

    await vi.waitFor(async () => {
      const proj = await getPhoneLocalThreadProjection(launched.threadId);
      expect(proj?.runs.at(-1)?.status).toBe("completed");
    });

    const summarizeTimeline = (
      items: ReadonlyArray<(typeof launched.projection.turnItems)[number]>,
    ) =>
      [...items]
        .sort((a, b) => a.ordinal - b.ordinal)
        .map((item) => ({
          type: item.type,
          ...(item.type === "assistant_message" ? { phase: item.phase, text: item.text } : {}),
          ...(item.type === "reasoning" || item.type === "user_message" ? { text: item.text } : {}),
          ...(item.type === "dynamic_tool" ? { toolName: item.toolName } : {}),
        }));

    const expectedSequence = [
      { type: "user_message", text: "帮我查目录并读 notes.txt" },
      { type: "reasoning", text: "先看目录" },
      { type: "assistant_message", phase: "commentary", text: "我先列出目录。" },
      { type: "dynamic_tool", toolName: "local_list_files" },
      { type: "reasoning", text: "再读 notes.txt" },
      { type: "assistant_message", phase: "commentary", text: "找到 notes.txt，开始读取。" },
      { type: "dynamic_tool", toolName: "local_read_file" },
      { type: "reasoning", text: "整理结论" },
      { type: "assistant_message", phase: "final_answer", text: "文件内容是：第一行要点。" },
    ];

    const liveProj = (await getPhoneLocalThreadProjection(launched.threadId))!;
    expect(summarizeTimeline(liveProj.turnItems)).toEqual(expectedSequence);
    const liveOrdinals = liveProj.turnItems.map((item) => item.ordinal);
    for (let i = 1; i < liveOrdinals.length; i += 1) {
      expect(liveOrdinals[i]!).toBeGreaterThan(liveOrdinals[i - 1]!);
    }
    const liveAssistantIds = liveProj.turnItems
      .filter((item) => item.type === "assistant_message")
      .map((item) => item.id);
    expect(new Set(liveAssistantIds).size).toBe(3);

    // Cold restart restores the exact interleaved timeline and passes contract schema encoding.
    __resetPhoneLocalStateForTests();
    const restoredProj = (await getPhoneLocalThreadProjection(launched.threadId))!;
    expect(summarizeTimeline(restoredProj.turnItems)).toEqual(expectedSequence);
    expect(encodeThreadProjection(restoredProj).turnItems).toHaveLength(9);

    // Turn 2 after restart sends true multi-round alternating assistant(toolCalls) -> tool -> assistant history.
    await dispatchPhoneLocalCommand({
      type: "message.dispatch",
      createdBy: "user",
      creationSource: "mobile",
      commandId: CommandId.make("cmd_tl_2"),
      threadId: launched.threadId,
      messageId: MessageId.make("msg_tl_2"),
      text: "再总结一句",
      attachments: [],
      dispatchMode: { type: "start_immediately" },
    });

    await vi.waitFor(() => {
      expect(recordedPayloads).toHaveLength(4);
    });

    // Skip index 0 (system prompt); verify exact alternating order of restored Turn 1 + new Turn 2 user prompt.
    const turn2History = recordedPayloads[3]!.slice(1);
    expect(turn2History.map((entry) => entry.role)).toEqual([
      "user",
      "assistant",
      "tool",
      "assistant",
      "tool",
      "assistant",
      "user",
    ]);
    expect(turn2History[1]?.content).toBe("我先列出目录。");
    expect(turn2History[1]?.reasoning_content).toBe("先看目录");
    expect((turn2History[1]?.tool_calls as ReadonlyArray<unknown>)?.length).toBe(1);
    expect(turn2History[2]?.name).toBe("local_list_files");
    expect(turn2History[3]?.content).toBe("找到 notes.txt，开始读取。");
    expect((turn2History[3]?.tool_calls as ReadonlyArray<unknown>)?.length).toBe(1);
    expect(turn2History[4]?.name).toBe("local_read_file");
    expect(turn2History[5]?.content).toBe("文件内容是：第一行要点。");
    expect(turn2History[6]?.content).toBe("再总结一句");

    // Verify history char budget trims oldest turns first while keeping newest complete tool pairs + latest user prompt.
    const largeThread = hydrateThreadFromDb(
      {
        id: "thread_budget_1",
        title: "Budget test",
        modelSelection: null,
        createdAt: "2026-12-10T08:00:00.000Z",
        updatedAt: "2026-12-10T08:10:00.000Z",
        archivedAt: null,
        pinned: false,
      },
      [
        {
          id: "u_old",
          threadId: "thread_budget_1",
          role: "user",
          text: `旧问题:${"A".repeat(400)}`,
          reasoning: "",
          toolCalls: [],
          createdAt: "2026-12-10T08:00:00.000Z",
          sequence: 1,
        },
        {
          id: "a_old",
          threadId: "thread_budget_1",
          role: "assistant",
          text: `旧回答:${"B".repeat(400)}`,
          reasoning: "",
          toolCalls: [],
          createdAt: "2026-12-10T08:01:00.000Z",
          sequence: 2,
        },
        {
          id: "u_recent",
          threadId: "thread_budget_1",
          role: "user",
          text: "最近问题",
          reasoning: "",
          toolCalls: [],
          createdAt: "2026-12-10T08:02:00.000Z",
          sequence: 3,
        },
        {
          id: "a_recent",
          threadId: "thread_budget_1",
          role: "assistant",
          text: "最近结论",
          reasoning: "",
          toolCalls: [],
          segments: [
            {
              messageId: "a_recent_1",
              reasoning: "",
              text: "先调工具",
              toolCalls: [
                {
                  id: "tc_recent_1",
                  name: "local_list_files",
                  input: { path: "" },
                  output: { entries: ["a.txt"] },
                  status: "completed",
                  startedAt: "2026-12-10T08:02:01.000Z",
                  completedAt: "2026-12-10T08:02:02.000Z",
                },
              ],
              phase: "commentary",
              status: "completed",
            },
            {
              messageId: "a_recent_2",
              reasoning: "",
              text: "最近结论",
              toolCalls: [],
              phase: "final_answer",
              status: "completed",
            },
          ],
          createdAt: "2026-12-10T08:02:05.000Z",
          sequence: 4,
        },
        {
          id: "u_latest",
          threadId: "thread_budget_1",
          role: "user",
          text: "当前最新提问",
          reasoning: "",
          toolCalls: [],
          createdAt: "2026-12-10T08:03:00.000Z",
          sequence: 5,
        },
      ],
      1,
    );
    const activeRunId = largeThread.runs.at(-1)!.id;
    const trimmed = buildConversationHistory(
      largeThread,
      MessageId.make("u_latest"),
      activeRunId,
      "openai-compatible",
      { maxHistoryChars: 350 },
    );
    expect(trimmed.ok).toBe(true);
    if (trimmed.ok) {
      // Oldest 800+ char turn was dropped; recent complete tool pair + latest prompt remain intact.
      expect(trimmed.history[0]?.role).toBe("user");
      expect(trimmed.history.map((entry) => entry.role)).toEqual([
        "user",
        "assistant",
        "tool",
        "assistant",
        "user",
      ]);
      expect(trimmed.history[0]?.content).toBe("最近问题");
      expect(trimmed.history.at(-1)?.content).toBe("当前最新提问");
    }

    // Gemini protocol folds multi-round tool calls chronologically without broken thoughtSignature parts.
    const geminiHist = buildConversationHistory(
      largeThread,
      MessageId.make("u_latest"),
      activeRunId,
      "gemini",
      { maxHistoryChars: 5_000 },
    );
    expect(geminiHist.ok).toBe(true);
    if (geminiHist.ok) {
      const recentAssistant = geminiHist.history.find(
        (entry) => entry.role === "assistant" && entry.content.includes("先调工具"),
      );
      expect(recentAssistant).toBeDefined();
      const text = recentAssistant!.content;
      expect(text.indexOf("先调工具")).toBeLessThan(text.indexOf("local_list_files"));
      expect(text.indexOf("local_list_files")).toBeLessThan(text.indexOf("最近结论"));
    }

    // Manual stop while a tool call is actively executing persists the interrupted tool card too.
    let resolveToolStarted!: () => void;
    const toolStarted = new Promise<void>((resolve) => {
      resolveToolStarted = resolve;
    });
    __setPhoneControlExecutorOverrideForTests(async (request) => {
      resolveToolStarted();
      return new Promise((resolve) => {
        request.signal?.addEventListener(
          "abort",
          () =>
            resolve({
              requestId: "req_abort",
              ok: false,
              errorCode: "CANCELLED",
              errorMessage: "cancelled",
              approvalStatus: "not_required",
              durationMs: 1,
            }),
          { once: true },
        );
      });
    });
    __setPhoneLocalFetchOverrideForTests(async () =>
      sseResponse([
        'data: {"choices":[{"delta":{"content":"准备检查诊断"}}]}\n\n',
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_hang_1","function":{"name":"phone_diagnostics","arguments":"{}"}}]}}]}\n\n',
        "data: [DONE]\n\n",
      ]),
    );
    const toolStopThread = await launchPhoneLocalThread({
      commandId: CommandId.make("cmd_tool_stop"),
      creationSource: "mobile",
      projectId: PHONE_LOCAL_PROJECT_ID,
      title: "Stop running tool test",
      modelSelection: {
        instanceId: toLocalProviderInstanceId(provider.id),
        model: "gpt-5-mini",
      },
      runtimeMode: "full-access",
      interactionMode: "default",
      workspaceStrategy: { type: "root" },
      initialMessage: {
        messageId: MessageId.make("msg_tool_stop_1"),
        text: "诊断手机",
        attachments: [],
      },
    });
    await toolStarted;
    await dispatchPhoneLocalCommand({
      type: "thread.stop",
      commandId: CommandId.make("cmd_tool_stop_click"),
      threadId: toolStopThread.threadId,
    });
    const savedToolStop = await listLocalMessages(toolStopThread.threadId);
    expect(savedToolStop).toHaveLength(2);
    expect(savedToolStop[1]?.toolCalls[0]?.status).toBe("interrupted");
    expect(savedToolStop[1]?.text).toBe("准备检查诊断");

    // Legacy SQLite rows without attachments_json / segments_json columns still decode cleanly.
    const legacyDb = {
      getAllAsync: async () => [
        {
          id: "legacy_u1",
          thread_id: "legacy_t1",
          role: "user",
          text: "旧用户消息",
          reasoning: "",
          tool_calls_json: "[]",
          created_at: "2026-12-01T00:00:00.000Z",
          sequence: 1,
        },
        {
          id: "legacy_a1",
          thread_id: "legacy_t1",
          role: "assistant",
          text: "旧最终回答",
          reasoning: "旧思考",
          tool_calls_json: JSON.stringify([
            {
              id: "legacy_tc_1",
              name: "local_list_files",
              input: {},
              output: { entries: [] },
              status: "completed",
              startedAt: "2026-12-01T00:00:01.000Z",
              completedAt: "2026-12-01T00:00:02.000Z",
            },
          ]),
          created_at: "2026-12-01T00:00:03.000Z",
          sequence: 2,
        },
      ],
    } as unknown as SQLiteDatabase;
    __setDatabaseOverrideForTests(legacyDb);
    const legacyRows = await listLocalMessages("legacy_t1");
    expect(legacyRows).toHaveLength(2);
    expect(legacyRows[0]?.attachments).toBeUndefined();
    expect(legacyRows[1]?.segments).toBeUndefined();
    const legacyHydrated = hydrateThreadFromDb(
      {
        id: "legacy_t1",
        title: "旧会话",
        modelSelection: null,
        createdAt: "2026-12-01T00:00:00.000Z",
        updatedAt: "2026-12-01T00:00:03.000Z",
        archivedAt: null,
        pinned: false,
      },
      legacyRows,
      1,
    );
    expect(legacyHydrated.turnItems.map((item) => item.type)).toEqual([
      "user_message",
      "reasoning",
      "dynamic_tool",
      "assistant_message",
    ]);
    __setDatabaseOverrideForTests(null);
  });
});
