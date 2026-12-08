import {
  ChatAttachmentId,
  CommandId,
  IssueListResult,
  MessageId,
  PHONE_LOCAL_WS_ORIGIN,
  PeerLinkSummary,
  PullRequestListResult,
  WS_METHODS,
  WorkflowCounts,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("expo", () => ({
  requireOptionalNativeModule: () => null,
}));

vi.mock("../nativePlatform", () => ({
  getNativePlatformOS: () => "android",
}));

import {
  __resetPhoneLocalAttachmentsForTests,
  storeLocalAttachment,
} from "./phoneLocalAttachments";
import {
  __resetPhoneLocalDbForTests,
  __setSecureStoreOverrideForTests,
  listLocalMessages,
  listLocalThreads,
  upsertLocalProvider,
} from "./phoneLocalDb";
import { PHONE_LOCAL_PROJECT_ID, toLocalProviderInstanceId } from "./phoneLocalProjection";
import { PhoneLocalWebSocket } from "./phoneLocalRpcSession";
import {
  dispatchPhoneLocalCommand,
  getPhoneLocalShellSnapshot,
  getPhoneLocalThreadProjection,
  launchPhoneLocalThread,
} from "./phoneLocalRuntime";
import { __resetPhoneLocalStateForTests } from "./phoneLocalState";
import { __setPhoneLocalFetchOverrideForTests } from "./phoneLocalTurnRunner";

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
  __setPhoneLocalFetchOverrideForTests(undefined);
  __resetPhoneLocalStateForTests();
  __resetPhoneLocalAttachmentsForTests();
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
});
