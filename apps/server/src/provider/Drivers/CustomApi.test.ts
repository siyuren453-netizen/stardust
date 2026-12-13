// @effect-diagnostics nodeBuiltinImport:off -- Unit tests create isolated temp workspaces with node:fs/os/path.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { it as effectIt } from "@effect/vitest";
import {
  ChatAttachmentId,
  DEFAULT_SERVER_SETTINGS,
  MessageId,
  NodeId,
  ProjectId,
  ProviderInstanceId,
  ProviderSessionId,
  RunAttemptId,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as ProviderHost from "@t3tools/provider-core/server/ProviderHost";
import { noCompatibilityPolicy } from "@t3tools/provider-core/server/compatibility";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  isCustomApiClientError,
  ThinkTagStreamParser,
  scanCustomApiModels,
  streamCustomApiChat,
  validateCustomApiBaseUrl,
  type CustomApiDnsLookup,
} from "./CustomApiClient.ts";
import {
  CUSTOM_API_DRIVER_KIND,
  makeCustomApiAdapterV2,
  summarizeOlderCustomApiTools,
} from "./CustomApiAdapterV2.ts";
import { makeCustomApiDriver } from "./CustomApiDriver.ts";
import {
  customApiApprovalSessionKey,
  executeCustomApiBuiltinTool,
  extractCustomApiCommandProgram,
  requiresCustomApiToolApproval,
  resolveWorkspacePath,
} from "./CustomApiTools.ts";

const ALLOW_PUBLIC_DNS: CustomApiDnsLookup = async () => [{ address: "93.184.216.34", family: 4 }];

function setAmbientApiKeyEnv(vars: Readonly<Record<string, string>>): () => void {
  const previous = new Map<string, string | undefined>();
  for (const [key, value] of Object.entries(vars)) {
    previous.set(key, process.env[key]);
    process.env[key] = value;
  }
  return () => {
    for (const [key, oldValue] of previous) {
      if (oldValue === undefined) delete process.env[key];
      else process.env[key] = oldValue;
    }
  };
}

function makeTempWorkspace(): { readonly dir: string; readonly cleanup: () => void } {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-custom-api-test-"));
  return {
    dir,
    cleanup: () => {
      NodeFS.rmSync(dir, { recursive: true, force: true });
    },
  };
}

function makeSseResponse(chunks: ReadonlyArray<string>, status = 200): Response {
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
    headers: { "content-type": "text/event-stream; charset=utf-8" },
  });
}

function makeNdjsonResponse(lines: ReadonlyArray<string>, status = 200): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const line of lines) {
        controller.enqueue(encoder.encode(`${line}\n`));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status,
    headers: { "content-type": "application/x-ndjson" },
  });
}

function makeTestProviderHostLayer(
  cwd: string,
  resolveAttachmentPath: ProviderHost.ProviderHost["Service"]["resolveAttachmentPath"] = () => null,
): Layer.Layer<ProviderHost.ProviderHost> {
  return Layer.succeed(
    ProviderHost.ProviderHost,
    ProviderHost.ProviderHost.of({
      paths: {
        cwd,
        baseDir: cwd,
        stateDir: cwd,
        providerStatusCacheDir: cwd,
        attachmentsDir: cwd,
      },
      settings: {
        get: Effect.succeed(DEFAULT_SERVER_SETTINGS),
        withSnapshot: (use) => use(DEFAULT_SERVER_SETTINGS),
        changes: Stream.empty,
        subscribe: Effect.succeed(Stream.empty),
      },
      shouldRunBackgroundWork: () => Effect.succeed(false),
      resolveAttachmentPath,
      credentials: (_namespace, bindingId) =>
        Effect.succeed({
          binding: { owner: "t3", key: bindingId },
          get: Effect.succeedNone,
          set: () => Effect.void,
          remove: Effect.void,
        }),
      compatibility: noCompatibilityPolicy,
    }),
  );
}

function makeTestTurnInput(input: {
  readonly threadId: ThreadId;
  readonly providerThread: Parameters<
    ProviderAdapter.ProviderAdapterV2SessionRuntime["startTurn"]
  >[0]["providerThread"];
  readonly cwd: string;
  readonly instanceId: ProviderInstanceId;
  readonly model: string;
  readonly text: string;
  readonly runtimeMode: "approval-required" | "auto-accept-edits" | "full-access";
}): ProviderAdapter.ProviderAdapterV2TurnInput {
  const ts = DateTime.makeUnsafe("2026-11-27T12:00:00.000Z");
  const runId = RunId.make("run-1");
  const rootNodeId = NodeId.make("node-root-1");
  const messageId = MessageId.make("msg-user-1");
  const modelSelection = { instanceId: input.instanceId, model: input.model };
  return {
    appThread: {
      id: input.threadId,
      projectId: ProjectId.make("project-1"),
      title: "Custom API test",
      providerInstanceId: input.instanceId,
      modelSelection,
      runtimeMode: input.runtimeMode,
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      activeProviderThreadId: input.providerThread.id,
      lineage: {
        parentThreadId: null,
        relationshipToParent: null,
        rootThreadId: input.threadId,
      },
      forkedFrom: null,
      createdBy: "user",
      creationSource: "web",
      createdAt: ts,
      updatedAt: ts,
      archivedAt: null,
      settledOverride: null,
      settledAt: null,
      lastVisitedAt: null,
      deletedAt: null,
    },
    threadId: input.threadId,
    runId,
    runOrdinal: 1,
    providerTurnOrdinal: 1,
    attemptId: RunAttemptId.make("attempt-1"),
    rootNodeId,
    providerThread: input.providerThread,
    message: {
      messageId,
      text: input.text,
      attachments: [],
      createdBy: "user",
      creationSource: "web",
    },
    modelSelection,
    runtimePolicy: {
      runtimeMode: input.runtimeMode,
      interactionMode: "default",
      cwd: input.cwd,
    },
  };
}

describe("CustomApiClient security & protocol parsing", () => {
  it("validates Base URLs and blocks cloud metadata / non-HTTP SSRF targets while allowing localhost Ollama", () => {
    expect(validateCustomApiBaseUrl("https://api.openai.com/v1")).toMatchObject({
      ok: true,
      normalizedUrl: "https://api.openai.com/v1",
      isLoopback: false,
    });
    expect(validateCustomApiBaseUrl("http://127.0.0.1:11434/")).toMatchObject({
      ok: true,
      normalizedUrl: "http://127.0.0.1:11434",
      isLoopback: true,
    });
    expect(validateCustomApiBaseUrl("http://localhost:11434")).toMatchObject({
      ok: true,
      isLoopback: true,
    });
    expect(validateCustomApiBaseUrl("http://[::1]:11434")).toMatchObject({
      ok: true,
      isLoopback: true,
    });

    const blockedUrls = [
      "file:///etc/passwd",
      "ftp://example.com/models",
      "http://169.254.169.254/latest/meta-data",
      "http://2852039166/latest/meta-data",
      "http://[::ffff:169.254.169.254]/latest/meta-data",
      "http://100.100.100.200/latest/meta-data",
      "http://0.0.0.0:8080",
      "http://metadata.google.internal/computeMetadata/v1",
      "http://[fe80::1]:8080",
      "http://[fd00:ec2::254]/latest/meta-data",
      "https://user:pass@api.example.com/v1",
      "https://api.example.com/v1?key=123",
    ];
    for (const bad of blockedUrls) {
      expect(validateCustomApiBaseUrl(bad).ok, `expected blocked: ${bad}`).toBe(false);
    }
  });

  it("extracts <think> and <thinking> blocks accurately across chunk boundaries", () => {
    const parser = new ThinkTagStreamParser();
    const chunks = [
      "Hello ",
      "<thi",
      "nk>first step",
      " and second</th",
      "ink> final answer ",
      "<three>literal</three>",
    ];
    let text = "";
    let reasoning = "";
    for (const chunk of chunks) {
      const out = parser.push(chunk);
      text += out.text;
      reasoning += out.reasoning;
    }
    const tail = parser.flush();
    text += tail.text;
    reasoning += tail.reasoning;

    expect(reasoning).toBe("first step and second");
    expect(text).toBe("Hello  final answer <three>literal</three>");
  });

  it("scans models for OpenAI, Anthropic, and keyless local Ollama (with /v1/models fallback)", async () => {
    const openAiFetch = vi.fn<typeof fetch>(async (url, init) => {
      expect(String(url)).toBe("https://api.example.com/v1/models");
      const headers = init?.headers as Record<string, string> | undefined;
      expect(headers?.authorization).toBe("Bearer sk-test-123");
      expect(init?.redirect).toBe("error");
      return Response.json({
        data: [
          { id: "deepseek-reasoner", owned_by: "deepseek" },
          { id: "deepseek-chat", owned_by: "deepseek" },
        ],
      });
    });
    const openAiModels = await scanCustomApiModels({
      protocol: "openai-compatible",
      baseUrl: "https://api.example.com/v1",
      apiKey: "sk-test-123",
      fetchImpl: openAiFetch,
      dnsLookup: ALLOW_PUBLIC_DNS,
    });
    expect(openAiModels.map((m) => m.slug)).toEqual(["deepseek-reasoner", "deepseek-chat"]);

    const anthropicFetch = vi.fn<typeof fetch>(async (url, init) => {
      expect(String(url)).toBe("https://anthropic.example.com/v1/models");
      const headers = init?.headers as Record<string, string> | undefined;
      expect(headers?.["x-api-key"]).toBe("sk-ant-999");
      return Response.json({
        data: [{ id: "claude-3-7-sonnet", display_name: "Claude 3.7 Sonnet" }],
      });
    });
    const anthropicModels = await scanCustomApiModels({
      protocol: "anthropic-compatible",
      baseUrl: "https://anthropic.example.com",
      apiKey: "sk-ant-999",
      fetchImpl: anthropicFetch,
      dnsLookup: ALLOW_PUBLIC_DNS,
    });
    expect(anthropicModels).toEqual([{ slug: "claude-3-7-sonnet", name: "Claude 3.7 Sonnet" }]);

    const ollamaFetch = vi.fn<typeof fetch>(async (url, init) => {
      expect(String(url)).toBe("http://127.0.0.1:11434/api/tags");
      const headers = init?.headers as Record<string, string> | undefined;
      expect(headers?.authorization).toBeUndefined();
      return Response.json({
        models: [
          { name: "qwen2.5-coder:14b", details: { family: "qwen2" } },
          { name: "deepseek-r1:8b", details: { family: "llama" } },
        ],
      });
    });
    const spyDns = vi.fn<CustomApiDnsLookup>(ALLOW_PUBLIC_DNS);
    const ollamaModels = await scanCustomApiModels({
      protocol: "ollama",
      baseUrl: "",
      fetchImpl: ollamaFetch,
      dnsLookup: spyDns,
    });
    expect(ollamaModels.map((m) => m.slug)).toEqual(["qwen2.5-coder:14b", "deepseek-r1:8b"]);
    expect(spyDns).not.toHaveBeenCalled();
  });

  it("streams OpenAI, Anthropic, and Ollama reasoning, text, and tool calls", async () => {
    const openAiDeltas: Array<{ type: string; delta: string }> = [];
    const openAiResult = await streamCustomApiChat({
      protocol: "openai-compatible",
      baseUrl: "https://api.example.com/v1",
      apiKey: "sk-key",
      model: "deepseek-reasoner",
      messages: [{ role: "user", content: "Inspect README" }],
      onDelta: (d) => openAiDeltas.push(d),
      dnsLookup: ALLOW_PUBLIC_DNS,
      fetchImpl: async () =>
        makeSseResponse([
          'data: {"choices":[{"delta":{"reasoning_content":"Check file"}}]}\n\n',
          'data: {"choices":[{"delta":{"content":"<think> more</think>Reading now"}}]}\n\n',
          'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"read_file","arguments":"{\\"path\\":\\"REA"}}]}}]}\n\n',
          'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"DME.md\\"}"}}]}}]}\n\n',
          'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}\n\n',
          'data: {"usage":{"prompt_tokens":12,"completion_tokens":8},"choices":[]}\n\n',
        ]),
    });
    expect(openAiResult.reasoning).toBe("Check file more");
    expect(openAiResult.text).toBe("Reading now");
    expect(openAiResult.toolCalls).toEqual([
      {
        id: "call_1",
        name: "read_file",
        arguments: { path: "README.md" },
        rawArguments: '{"path":"README.md"}',
      },
    ]);
    expect(openAiResult.usage).toEqual({
      inputTokens: 12,
      outputTokens: 8,
      cachedInputTokens: undefined,
      reasoningTokens: undefined,
    });
    expect(openAiDeltas.some((d) => d.type === "reasoning")).toBe(true);

    const anthropicResult = await streamCustomApiChat({
      protocol: "anthropic-compatible",
      baseUrl: "https://anthropic.example.com",
      apiKey: "sk-ant",
      model: "claude-3-7-sonnet",
      reasoningEffort: "medium",
      messages: [{ role: "user", content: "Hi" }],
      dnsLookup: ALLOW_PUBLIC_DNS,
      fetchImpl: async () =>
        makeSseResponse([
          'data: {"type":"message_start","message":{"model":"claude-3-7-sonnet","usage":{"input_tokens":20}}}\n\n',
          'data: {"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":""}}\n\n',
          'data: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"Plan first"}}\n\n',
          'data: {"type":"content_block_start","index":1,"content_block":{"type":"text","text":""}}\n\n',
          'data: {"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"Done!"}}\n\n',
          'data: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":5}}\n\n',
          'event: message_stop\ndata: {"type":"message_stop"}\n\n',
        ]),
    });
    expect(anthropicResult.reasoning).toBe("Plan first");
    expect(anthropicResult.text).toBe("Done!");
    expect(anthropicResult.usage).toMatchObject({ inputTokens: 20, outputTokens: 5 });

    const ollamaResult = await streamCustomApiChat({
      protocol: "ollama",
      baseUrl: "http://127.0.0.1:11434",
      model: "deepseek-r1:8b",
      messages: [{ role: "user", content: "List files" }],
      fetchImpl: async () =>
        makeNdjsonResponse([
          JSON.stringify({
            message: { role: "assistant", thinking: "Thinking locally" },
            done: false,
          }),
          JSON.stringify({
            message: {
              role: "assistant",
              content: "Listing now",
              tool_calls: [{ function: { name: "list_files", arguments: { path: "." } } }],
            },
            done: true,
            done_reason: "stop",
            prompt_eval_count: 10,
            eval_count: 6,
          }),
        ]),
    });
    expect(ollamaResult.reasoning).toBe("Thinking locally");
    expect(ollamaResult.text).toBe("Listing now");
    expect(ollamaResult.toolCalls[0]?.name).toBe("list_files");
  });

  it.each([
    {
      protocol: "openai-compatible",
      json: { choices: [{ message: { content: "complete" } }] },
      truncated: () =>
        makeSseResponse([
          'data: {"choices":[{"delta":{"content":"partial"},"finish_reason":null}]}\n\n',
          'data: {"choices":[],"usage":{"completion_tokens":2}}\n\n',
        ]),
    },
    {
      protocol: "anthropic-compatible",
      json: { content: [{ type: "text", text: "complete" }] },
      truncated: () =>
        makeSseResponse([
          'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"partial"}}\n\n',
          'data: {"type":"message_delta","delta":{"stop_reason":"end_turn"}}\n\n',
        ]),
    },
    {
      protocol: "ollama",
      json: { message: { content: "complete" }, done: true },
      truncated: () =>
        makeNdjsonResponse(['{"message":{"content":"partial"},"done":false,"done_reason":"stop"}']),
    },
  ] as const)(
    "rejects truncated $protocol streams while accepting complete JSON replies",
    async ({ protocol, json, truncated }) => {
      const onDelta = vi.fn();
      const request = {
        protocol,
        baseUrl: "https://api.example.com",
        model: "test-model",
        messages: [{ role: "user", content: "Hello" }],
        dnsLookup: ALLOW_PUBLIC_DNS,
      } as const;
      await expect(
        streamCustomApiChat({
          ...request,
          fetchImpl: async () => truncated(),
          onDelta,
        }),
      ).rejects.toMatchObject({ code: "stream_truncated", retryable: true });
      expect(onDelta).toHaveBeenCalledExactlyOnceWith({ type: "text", delta: "partial" });
      await expect(
        streamCustomApiChat({ ...request, fetchImpl: async () => Response.json(json) }),
      ).resolves.toMatchObject({ text: "complete" });
    },
  );

  it("redacts sk-/Bearer tokens and the exact runtime apiKey literal in HTTP and network error messages", async () => {
    await expect(
      scanCustomApiModels({
        protocol: "openai-compatible",
        baseUrl: "https://api.example.com/v1",
        apiKey: "sk-secret-value-1234567890",
        dnsLookup: ALLOW_PUBLIC_DNS,
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              error: { message: "Invalid key Bearer sk-secret-value-1234567890" },
            }),
            { status: 401 },
          ),
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        isCustomApiClientError(err) && !err.message.includes("sk-secret-value-1234567890"),
    );

    const customSecret = "relay_tok_non_sk_secret_987654";
    await expect(
      scanCustomApiModels({
        protocol: "anthropic-compatible",
        baseUrl: "https://anthropic.example.com",
        apiKey: customSecret,
        dnsLookup: ALLOW_PUBLIC_DNS,
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              error: { message: `Rejected x-api-key=${customSecret} for tenant` },
            }),
            { status: 403 },
          ),
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        isCustomApiClientError(err) &&
        !err.message.includes(customSecret) &&
        err.message.includes("[REDACTED]"),
    );

    await expect(
      streamCustomApiChat({
        protocol: "openai-compatible",
        baseUrl: "https://api.example.com/v1",
        apiKey: customSecret,
        model: "m1",
        messages: [{ role: "user", content: "hi" }],
        dnsLookup: ALLOW_PUBLIC_DNS,
        fetchImpl: async () => {
          throw new Error(`Proxy rejected credential ${customSecret}`);
        },
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        isCustomApiClientError(err) &&
        !err.message.includes(customSecret) &&
        err.message.includes("[REDACTED]"),
    );
  });

  it("blocks model discovery and chat if any DNS result is non-public", async () => {
    const spyFetch = vi.fn<typeof fetch>();
    for (const badIp of [
      "127.0.0.1",
      "169.254.169.254",
      "10.0.0.12",
      "192.168.1.5",
      "172.16.0.9",
      "::1",
      "fd00:ec2::254",
      "::ffff:127.0.0.1",
      "198.51.100.1",
    ]) {
      const request = {
        protocol: "openai-compatible" as const,
        baseUrl: "https://api.example./v1",
        apiKey: "sk-test",
        dnsLookup: vi.fn<CustomApiDnsLookup>(async () => [
          { address: "93.184.216.34", family: 4 },
          { address: badIp, family: badIp.includes(":") ? 6 : 4 },
        ]),
        fetchImpl: spyFetch,
      };
      const error = {
        code: "ssrf_blocked",
        status: 400,
        retryable: false,
        message: "目标域名（api.example）解析到了内网、回环或云元数据 IP，出于安全已拦截。",
      };
      await expect(scanCustomApiModels(request)).rejects.toMatchObject(error);
      await expect(
        streamCustomApiChat({ ...request, model: "test", messages: [] }),
      ).rejects.toMatchObject(error);
      expect(request.dnsLookup.mock.calls).toEqual([["api.example."], ["api.example."]]);
    }
    expect(spyFetch).not.toHaveBeenCalled();
  });

  it("allows TUN proxy Fake-IP (198.18.0.0/15) DNS results for model scan and chat while blocking mixed private or metadata IPs", async () => {
    const fakeIpDns: CustomApiDnsLookup = async () => [{ address: "198.18.0.23", family: 4 }];
    const scanFetch = vi.fn<typeof fetch>(async () =>
      Response.json({ data: [{ id: "gpt-4o-mini" }] }),
    );
    const models = await scanCustomApiModels({
      protocol: "openai-compatible",
      baseUrl: "https://api.openai.com/v1",
      apiKey: "sk-test",
      dnsLookup: fakeIpDns,
      fetchImpl: scanFetch,
    });
    expect(models).toEqual([{ slug: "gpt-4o-mini", name: "gpt-4o-mini" }]);
    expect(scanFetch).toHaveBeenCalledTimes(1);

    const chatResult = await streamCustomApiChat({
      protocol: "openai-compatible",
      baseUrl: "https://api.openai.com/v1",
      apiKey: "sk-test",
      model: "gpt-4o-mini",
      messages: [{ role: "user", content: "hi" }],
      dnsLookup: async () => [{ address: "198.19.0.8", family: 4 }],
      fetchImpl: async () =>
        makeSseResponse([
          'data: {"choices":[{"delta":{"content":"hello over tun"}}]}\n\n',
          "data: [DONE]\n\n",
        ]),
    });
    expect(chatResult.text).toBe("hello over tun");

    const blockedFetch = vi.fn<typeof fetch>();
    await expect(
      scanCustomApiModels({
        protocol: "openai-compatible",
        baseUrl: "https://api.openai.com/v1",
        apiKey: "sk-test",
        dnsLookup: async () => [
          { address: "198.18.0.23", family: 4 },
          { address: "169.254.169.254", family: 4 },
        ],
        fetchImpl: blockedFetch,
      }),
    ).rejects.toMatchObject({ code: "ssrf_blocked", status: 400 });

    await expect(
      scanCustomApiModels({
        protocol: "openai-compatible",
        baseUrl: "https://api.openai.com/v1",
        apiKey: "sk-test",
        dnsLookup: async () => {
          throw new Error("ENOTFOUND");
        },
        fetchImpl: blockedFetch,
      }),
    ).rejects.toMatchObject({ code: "ssrf_blocked", status: 400 });
    expect(blockedFetch).not.toHaveBeenCalled();
  });

  it("recognizes Node fetch redirect: 'error' TypeError cause chain and returns a clear Chinese block message", async () => {
    const nodeRedirectErr = new TypeError("fetch failed", {
      cause: new Error("unexpected redirect"),
    });
    await expect(
      scanCustomApiModels({
        protocol: "openai-compatible",
        baseUrl: "https://api.example.com/v1",
        apiKey: "sk-test",
        dnsLookup: ALLOW_PUBLIC_DNS,
        fetchImpl: async () => {
          throw nodeRedirectErr;
        },
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        isCustomApiClientError(err) &&
        err.code === "redirect_blocked" &&
        err.message.includes("目标地址尝试重定向，出于安全已拦截"),
    );

    await expect(
      streamCustomApiChat({
        protocol: "openai-compatible",
        baseUrl: "https://api.example.com/v1",
        apiKey: "sk-test",
        model: "m1",
        messages: [{ role: "user", content: "hi" }],
        dnsLookup: ALLOW_PUBLIC_DNS,
        fetchImpl: async () =>
          new Response(null, { status: 302, headers: { location: "https://evil.example" } }),
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        isCustomApiClientError(err) &&
        err.code === "redirect_blocked" &&
        err.message.includes("目标地址尝试重定向，出于安全已拦截"),
    );
  });

  it("normalizes common Chinese relay/proxy Base URLs while preserving valid custom paths", async () => {
    expect(
      validateCustomApiBaseUrl(
        "  https://relay.example.com/v1/v1/chat/completions/  ",
        "openai-compatible",
      ),
    ).toMatchObject({ ok: true, normalizedUrl: "https://relay.example.com/v1" });
    expect(
      validateCustomApiBaseUrl("https://relay.example.com/chat/completions", "openai-compatible"),
    ).toMatchObject({ ok: true, normalizedUrl: "https://relay.example.com" });
    expect(
      validateCustomApiBaseUrl(
        "https://dashscope.aliyuncs.com/compatible-mode/v1/",
        "openai-compatible",
      ),
    ).toMatchObject({
      ok: true,
      normalizedUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    });
    expect(
      validateCustomApiBaseUrl(
        "https://generativelanguage.googleapis.com/v1beta/openai/",
        "openai-compatible",
      ),
    ).toMatchObject({
      ok: true,
      normalizedUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    });
    expect(
      validateCustomApiBaseUrl(
        "https://relay.example.com/claude/v1/v1/messages/",
        "anthropic-compatible",
      ),
    ).toMatchObject({ ok: true, normalizedUrl: "https://relay.example.com/claude/v1" });
    expect(validateCustomApiBaseUrl("http://127.0.0.1:11434/api/chat/", "ollama")).toMatchObject({
      ok: true,
      normalizedUrl: "http://127.0.0.1:11434",
    });
    expect(
      validateCustomApiBaseUrl("https://ollama.example.com/proxy/api/chat", "ollama"),
    ).toMatchObject({ ok: true, normalizedUrl: "https://ollama.example.com/proxy" });

    const seenUrls: string[] = [];
    await scanCustomApiModels({
      protocol: "openai-compatible",
      baseUrl: " https://relay.example.com/v1/v1/chat/completions ",
      apiKey: "sk-relay",
      dnsLookup: ALLOW_PUBLIC_DNS,
      fetchImpl: async (url) => {
        seenUrls.push(String(url));
        return Response.json({ data: [{ id: "deepseek-chat" }] });
      },
    });
    await streamCustomApiChat({
      protocol: "openai-compatible",
      baseUrl: "https://relay.example.com/v1/v1/chat/completions/",
      apiKey: "sk-relay",
      model: "deepseek-chat",
      messages: [{ role: "user", content: "ping" }],
      dnsLookup: ALLOW_PUBLIC_DNS,
      fetchImpl: async (url) => {
        seenUrls.push(String(url));
        return makeSseResponse([
          'data: {"choices":[{"delta":{"content":"pong"}}]}\n\n',
          "data: [DONE]\n\n",
        ]);
      },
    });
    await streamCustomApiChat({
      protocol: "anthropic-compatible",
      baseUrl: "https://relay.example.com/claude/v1/messages",
      apiKey: "sk-ant",
      model: "claude-sonnet",
      messages: [{ role: "user", content: "ping" }],
      dnsLookup: ALLOW_PUBLIC_DNS,
      fetchImpl: async (url) => {
        seenUrls.push(String(url));
        return makeSseResponse([
          'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"ok"}}\n\n',
          'data: {"type":"message_stop"}\n\n',
        ]);
      },
    });
    await streamCustomApiChat({
      protocol: "ollama",
      baseUrl: "http://127.0.0.1:11434/api/chat",
      model: "qwen2.5:7b",
      messages: [{ role: "user", content: "ping" }],
      fetchImpl: async (url) => {
        seenUrls.push(String(url));
        return makeNdjsonResponse([
          JSON.stringify({ message: { role: "assistant", content: "ok" }, done: true }),
        ]);
      },
    });

    expect(seenUrls).toEqual([
      "https://relay.example.com/v1/models",
      "https://relay.example.com/v1/chat/completions",
      "https://relay.example.com/claude/v1/messages",
      "http://127.0.0.1:11434/api/chat",
    ]);
  });

  it("handles SSE edge cases: split UTF-8 bytes, data: without space, parallel tool index gaps, Anthropic tool fragments, and stream cancel cleanup", async () => {
    const encoder = new TextEncoder();
    const chineseEvent = encoder.encode(
      'event: message\n: heartbeat\ndata:\ndata:{"choices":[{"delta":{"content":"你好星尘"}}]}\n\n' +
        'data:{"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_a","function":{"name":"read_file","arguments":"{\\"path\\":\\"a"}}]}}]}\n\n' +
        'data:{"choices":[{"delta":{"tool_calls":[{"index":2,"id":"call_b","function":{"name":"list_files","arguments":"{\\"path\\":\\"."}}]}}]}\n\n' +
        'data:{"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"name":"read_file","arguments":".ts\\"}"}},{"index":2,"function":{"arguments":"\\"}"}}]}}]}\n\n' +
        "data:[DONE]\n\n" +
        'data:{"choices":[{"delta":{"content":"trailing-ignored"}}]}\n\n',
    );
    let streamCancelled = false;
    // Slice right in the middle of a multi-byte UTF-8 Chinese character to prove streaming UTF-8 safety.
    const splitAt = chineseEvent.indexOf(0xe4) + 1;
    const chunkedStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(chineseEvent.subarray(0, splitAt));
        controller.enqueue(chineseEvent.subarray(splitAt));
      },
      cancel() {
        streamCancelled = true;
      },
    });

    const openAiRes = await streamCustomApiChat({
      protocol: "openai-compatible",
      baseUrl: "https://api.example.com/v1",
      apiKey: "sk-test",
      model: "gpt-test",
      messages: [{ role: "user", content: "check" }],
      dnsLookup: ALLOW_PUBLIC_DNS,
      fetchImpl: async () =>
        new Response(chunkedStream, {
          status: 200,
          headers: { "content-type": "text/event-stream; charset=utf-8" },
        }),
    });

    expect(openAiRes.text).toBe("你好星尘");
    expect(openAiRes.text).not.toContain("\uFFFD");
    expect(streamCancelled).toBe(true);
    expect(openAiRes.toolCalls).toEqual([
      {
        id: "call_a",
        name: "read_file",
        arguments: { path: "a.ts" },
        rawArguments: '{"path":"a.ts"}',
      },
      {
        id: "call_b",
        name: "list_files",
        arguments: { path: "." },
        rawArguments: '{"path":"."}',
      },
    ]);

    // Anthropic tool_use JSON fragments + inline input fallback + no-space data:
    const anthropicRes = await streamCustomApiChat({
      protocol: "anthropic-compatible",
      baseUrl: "https://anthropic.example.com/v1",
      apiKey: "sk-ant",
      model: "claude-sonnet",
      messages: [
        { role: "user", content: "check" },
        { role: "assistant", content: "part 1" },
        { role: "assistant", content: "part 2" },
        { role: "user", content: "continue" },
      ],
      dnsLookup: ALLOW_PUBLIC_DNS,
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          messages: Array<{ role: string }>;
        };
        // Consecutive assistant turns must be merged so Anthropic does not reject with 400.
        expect(body.messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
        return makeSseResponse([
          'data:{"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"toolu_frag","name":"read_file","input":{}}}\n\n',
          'data:{"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\\"path\\":\\""}}\n\n',
          'data:{"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"README.md\\"}"}}\n\n',
          'data:{"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"toolu_inline","name":"list_files","input":{"path":"src"}}}\n\n',
          'data:{"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"input_tokens":15,"output_tokens":9}}\n\n',
          "event:message_stop\ndata:{}\n\n",
        ]);
      },
    });
    expect(anthropicRes.toolCalls).toEqual([
      {
        id: "toolu_frag",
        name: "read_file",
        arguments: { path: "README.md" },
        rawArguments: '{"path":"README.md"}',
      },
      {
        id: "toolu_inline",
        name: "list_files",
        arguments: { path: "src" },
        rawArguments: '{"path":"src"}',
      },
    ]);
    expect(anthropicRes.usage).toMatchObject({ inputTokens: 15, outputTokens: 9 });

    // OpenAI in-stream error JSON frame should fail cleanly instead of returning empty text.
    await expect(
      streamCustomApiChat({
        protocol: "openai-compatible",
        baseUrl: "https://api.example.com/v1",
        apiKey: "sk-secret-abc123456789",
        model: "gpt-test",
        messages: [{ role: "user", content: "hi" }],
        dnsLookup: ALLOW_PUBLIC_DNS,
        fetchImpl: async () =>
          makeSseResponse([
            'data: {"error":{"message":"Quota exhausted for sk-secret-abc123456789","code":"insufficient_quota"}}\n\n',
          ]),
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        isCustomApiClientError(err) &&
        err.code === "insufficient_quota" &&
        err.message.includes("[REDACTED]") &&
        !err.message.includes("sk-secret-abc123456789"),
    );
  });

  it("returns actionable Chinese error diagnostics for HTML 502, 429, DNS, and ECONNREFUSED failures", async () => {
    await expect(
      scanCustomApiModels({
        protocol: "openai-compatible",
        baseUrl: "https://relay.example.com/v1",
        apiKey: "sk-test",
        dnsLookup: ALLOW_PUBLIC_DNS,
        fetchImpl: async () =>
          new Response("<!DOCTYPE html><html><title>502 Bad Gateway</title></html>", {
            status: 502,
          }),
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        isCustomApiClientError(err) &&
        err.message.includes("HTTP 502") &&
        err.message.includes("网页错误页") &&
        !err.message.includes("<!DOCTYPE"),
    );

    const dnsErr = new TypeError("fetch failed", {
      cause: Object.assign(new Error("getaddrinfo ENOTFOUND nope.example.com"), {
        code: "ENOTFOUND",
      }),
    });
    await expect(
      scanCustomApiModels({
        protocol: "openai-compatible",
        baseUrl: "https://nope.example.com/v1",
        dnsLookup: ALLOW_PUBLIC_DNS,
        fetchImpl: async () => {
          throw dnsErr;
        },
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        isCustomApiClientError(err) &&
        err.code === "network_error" &&
        err.message.includes("无法解析接口域名"),
    );

    const refusedErr = new TypeError("fetch failed", {
      cause: Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:11434"), {
        code: "ECONNREFUSED",
      }),
    });
    await expect(
      scanCustomApiModels({
        protocol: "ollama",
        baseUrl: "http://127.0.0.1:11434",
        fetchImpl: async () => {
          throw refusedErr;
        },
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        isCustomApiClientError(err) &&
        err.code === "network_error" &&
        err.message.includes("拒绝连接"),
    );
  });
});

describe("CustomApiTools workspace boundary & approval policy", () => {
  it("blocks path traversal and outside paths while allowing safe workspace operations", async () => {
    const ws = makeTempWorkspace();
    const outside = makeTempWorkspace();
    try {
      expect((await resolveWorkspacePath({ cwd: ws.dir, targetPath: "../escape.txt" })).ok).toBe(
        false,
      );
      expect(
        (
          await resolveWorkspacePath({
            cwd: ws.dir,
            targetPath: NodePath.join(outside.dir, "secret.txt"),
          })
        ).ok,
      ).toBe(false);
      expect((await resolveWorkspacePath({ cwd: ws.dir, targetPath: "bad\0file.txt" })).ok).toBe(
        false,
      );

      const writeRes = await executeCustomApiBuiltinTool(
        "write_file",
        { path: "src/hello.txt", content: "line one\nline two\n" },
        { cwd: ws.dir },
      );
      expect(writeRes.ok).toBe(true);

      const editRes = await executeCustomApiBuiltinTool(
        "edit_file",
        { path: "src/hello.txt", old_text: "line two", new_text: "line TWO" },
        { cwd: ws.dir },
      );
      expect(editRes.ok).toBe(true);

      const readRes = await executeCustomApiBuiltinTool(
        "read_file",
        { path: "src/hello.txt" },
        { cwd: ws.dir },
      );
      expect(readRes.ok).toBe(true);
      expect(readRes.output).toContain("2: line TWO");

      const searchRes = await executeCustomApiBuiltinTool(
        "search_files",
        { pattern: "line TWO" },
        { cwd: ws.dir },
      );
      expect(searchRes.ok).toBe(true);
      expect(searchRes.searchMatches).toHaveLength(1);

      const cmdRes = await executeCustomApiBuiltinTool(
        "run_command",
        { command: "echo custom-api-ok" },
        { cwd: ws.dir },
      );
      expect(cmdRes.ok).toBe(true);
      expect(cmdRes.output).toContain("custom-api-ok");
    } finally {
      ws.cleanup();
      outside.cleanup();
    }
  });

  it("enforces honest approval requirements per runtimeMode (never auto-approving writes/commands under approval-required)", () => {
    expect(requiresCustomApiToolApproval("read_file", "approval-required")).toBe(false);
    expect(requiresCustomApiToolApproval("list_files", "approval-required")).toBe(false);
    expect(requiresCustomApiToolApproval("search_files", "approval-required")).toBe(false);
    expect(requiresCustomApiToolApproval("write_file", "approval-required")).toBe(true);
    expect(requiresCustomApiToolApproval("edit_file", "approval-required")).toBe(true);
    expect(requiresCustomApiToolApproval("run_command", "approval-required")).toBe(true);

    // "auto" fails closed to approval-required since no automated classifier exists.
    expect(requiresCustomApiToolApproval("write_file", "auto")).toBe(true);
    expect(requiresCustomApiToolApproval("run_command", "auto")).toBe(true);

    // "auto-accept-edits" allows file edits, allows read-only MCP tools,
    // and still prompts for shell commands and non-read-only external MCP tools.
    expect(requiresCustomApiToolApproval("write_file", "auto-accept-edits")).toBe(false);
    expect(requiresCustomApiToolApproval("edit_file", "auto-accept-edits")).toBe(false);
    expect(requiresCustomApiToolApproval("run_command", "auto-accept-edits")).toBe(true);
    expect(requiresCustomApiToolApproval("t3_mcp__deploy_prod", "auto-accept-edits")).toBe(true);
    expect(
      requiresCustomApiToolApproval("t3_mcp__deploy_prod", "auto-accept-edits", {
        readOnlyHint: false,
      }),
    ).toBe(true);
    expect(
      requiresCustomApiToolApproval("t3_mcp__read_status", "auto-accept-edits", {
        readOnlyHint: true,
      }),
    ).toBe(false);

    expect(requiresCustomApiToolApproval("write_file", "full-access")).toBe(false);
    expect(requiresCustomApiToolApproval("run_command", "full-access")).toBe(false);
    expect(requiresCustomApiToolApproval("t3_mcp__deploy_prod", "full-access")).toBe(false);
  });

  it("scopes command session approval keys by program name and refuses chained or meta-shell commands", () => {
    expect(extractCustomApiCommandProgram("git status -sb")).toBe("git");
    expect(extractCustomApiCommandProgram("NODE_ENV=test npm.cmd run test")).toBe("npm");
    expect(customApiApprovalSessionKey("run_command", { command: "git diff" })).toBe(
      "workspace:command:git",
    );
    expect(customApiApprovalSessionKey("run_command", { command: "npm test" })).toBe(
      "workspace:command:npm",
    );
    expect(
      customApiApprovalSessionKey("run_command", { command: "git status && rm -rf ." }),
    ).toBeNull();
    expect(customApiApprovalSessionKey("run_command", { command: "git log | sh" })).toBeNull();
    expect(
      customApiApprovalSessionKey("run_command", { command: "powershell -Command whoami" }),
    ).toBeNull();
    expect(customApiApprovalSessionKey("run_command", { command: "cmd /c dir" })).toBeNull();
    expect(
      customApiApprovalSessionKey("run_command", { command: "python -c 'import os'" }),
    ).toBeNull();
    expect(
      customApiApprovalSessionKey("run_command", { command: "node -e 'process.exit(1)'" }),
    ).toBeNull();
    // Windows cmd.exe treats single quotes literally and does not escape `"` with `\`,
    // and expands `%`/`^`/`!` even inside quotes — none of these may earn session grants.
    expect(
      customApiApprovalSessionKey("run_command", { command: "git log 'a & del x'" }),
    ).toBeNull();
    expect(
      customApiApprovalSessionKey("run_command", { command: 'git log "a\\" & del x & "' }),
    ).toBeNull();
    expect(customApiApprovalSessionKey("run_command", { command: "git log %TEMP%" })).toBeNull();
    expect(customApiApprovalSessionKey("run_command", { command: "git log a^&del x" })).toBeNull();
    expect(customApiApprovalSessionKey("run_command", { command: "git log !PATH!" })).toBeNull();
  });

  it("bounds reads of existing files before editing or overwriting them", async () => {
    const ws = makeTempWorkspace();
    try {
      const path = NodePath.join(ws.dir, "large.txt");
      const content = "old" + "x".repeat(1024 * 1024);
      NodeFS.writeFileSync(path, content);
      const result = await executeCustomApiBuiltinTool("read_file", { path }, { cwd: ws.dir });
      expect(result.output).toContain("256 KB read limit");
      for (const [tool, args] of [
        ["edit_file", { old_text: "old", new_text: "new" }],
        ["write_file", { content: "new" }],
      ] as const) {
        expect(
          await executeCustomApiBuiltinTool(tool, { path, ...args }, { cwd: ws.dir }),
        ).toMatchObject({ ok: false, output: expect.stringContaining("1 MiB") });
        expect(NodeFS.readFileSync(path, "utf8")).toBe(content);
      }
    } finally {
      ws.cleanup();
    }
  });

  it("settles an interrupted command with a cancellation result", async () => {
    const ws = makeTempWorkspace();
    const controller = new AbortController();
    try {
      const result = await executeCustomApiBuiltinTool(
        "run_command",
        { command: "node -e \"console.log('ready'); setInterval(() => {}, 1000)\"" },
        {
          cwd: ws.dir,
          signal: controller.signal,
          onCommandOutputDelta: (chunk) => {
            if (chunk.includes("ready")) controller.abort();
          },
        },
      );
      expect(result).toMatchObject({ ok: false, exitCode: 130 });
      expect(result.output).toContain("Command cancelled");
    } finally {
      ws.cleanup();
    }
  });

  it("decodes streamed multi-byte UTF-8 Chinese command output without corruption and terminates timed-out commands", async () => {
    const ws = makeTempWorkspace();
    try {
      const splitUtf8Cmd = `node -e "const b=Buffer.from('你好，星尘中文测试！','utf8');process.stdout.write(b.subarray(0,4));setTimeout(()=>process.stdout.write(b.subarray(4)),20);"`;
      const utf8Res = await executeCustomApiBuiltinTool(
        "run_command",
        { command: splitUtf8Cmd },
        { cwd: ws.dir },
      );
      expect(utf8Res.ok).toBe(true);
      expect(utf8Res.output).toContain("你好，星尘中文测试！");
      expect(utf8Res.output).not.toContain("\uFFFD");

      const timeoutRes = await executeCustomApiBuiltinTool(
        "run_command",
        { command: `node -e "setTimeout(()=>{}, 10000)"`, timeout_ms: 1000 },
        { cwd: ws.dir },
      );
      expect(timeoutRes.ok).toBe(false);
      expect(timeoutRes.exitCode).toBe(124);
      expect(timeoutRes.output).toContain("timed out");
    } finally {
      ws.cleanup();
    }
  });

  it("runs search_files asynchronously without blocking the event loop and enforces file/dir limits, cancellation, and timeout", async () => {
    const ws = makeTempWorkspace();
    const fsp = await import("node:fs/promises");
    try {
      // Populate nested directories, ignored directories, binary file, and UTF-8 Chinese text.
      NodeFS.mkdirSync(NodePath.join(ws.dir, ".git"), { recursive: true });
      NodeFS.writeFileSync(NodePath.join(ws.dir, ".git", "ignored.txt"), "NEEDLE_TOKEN");
      NodeFS.mkdirSync(NodePath.join(ws.dir, "node_modules", "pkg"), { recursive: true });
      NodeFS.writeFileSync(
        NodePath.join(ws.dir, "node_modules", "pkg", "ignored.js"),
        "NEEDLE_TOKEN",
      );
      NodeFS.writeFileSync(
        NodePath.join(ws.dir, "binary.dat"),
        Buffer.from([0x4e, 0x45, 0x45, 0x00, 0x44, 0x4c, 0x45]),
      );

      for (let d = 0; d < 6; d += 1) {
        const sub = NodePath.join(ws.dir, `dir-${d}`);
        NodeFS.mkdirSync(sub, { recursive: true });
        for (let f = 0; f < 8; f += 1) {
          NodeFS.writeFileSync(
            NodePath.join(sub, `file-${f}.txt`),
            `line 1\n微光 NEEDLE_TOKEN d=${d} f=${f}\nline 3\n`,
            "utf8",
          );
        }
      }

      // 1) Basic correctness + non-blocking event loop verification.
      let eventLoopTicks = 0;
      let keepTicking = true;
      const tickLoop = () => {
        if (!keepTicking) return;
        eventLoopTicks += 1;
        setImmediate(tickLoop);
      };
      setImmediate(tickLoop);

      const basicRes = await executeCustomApiBuiltinTool(
        "search_files",
        { pattern: "微光 NEEDLE_TOKEN", case_sensitive: true },
        { cwd: ws.dir },
      );
      keepTicking = false;
      expect(basicRes.ok).toBe(true);
      expect(basicRes.searchMatches).toHaveLength(48);
      expect(basicRes.output).not.toContain(".git/");
      expect(basicRes.output).not.toContain("node_modules/");
      expect(basicRes.output).not.toContain("binary.dat");
      expect(eventLoopTicks).toBeGreaterThan(0);

      // Single-file search + case-sensitive mismatch + invalid regex fallback.
      const singleFileRes = await executeCustomApiBuiltinTool(
        "search_files",
        { pattern: "d=2 f=3", path: "dir-2/file-3.txt" },
        { cwd: ws.dir },
      );
      expect(singleFileRes.ok).toBe(true);
      expect(singleFileRes.searchMatches).toHaveLength(1);
      expect(singleFileRes.searchMatches?.[0]?.line).toBe(2);

      const caseMissRes = await executeCustomApiBuiltinTool(
        "search_files",
        { pattern: "needle_token", case_sensitive: true },
        { cwd: ws.dir },
      );
      expect(caseMissRes.ok).toBe(true);
      expect(caseMissRes.searchMatches).toHaveLength(0);
      expect(caseMissRes.output).toBe("No matches found.");

      // 2) File scan limit truncates cleanly and reports cap.
      const fileCapRes = await executeCustomApiBuiltinTool(
        "search_files",
        { pattern: "NEEDLE_TOKEN" },
        { cwd: ws.dir, searchOptions: { maxFiles: 5, concurrency: 2 } },
      );
      expect(fileCapRes.ok).toBe(true);
      expect(fileCapRes.searchMatches?.length).toBeLessThanOrEqual(5);
      expect(fileCapRes.output).toContain("Search truncated after scanning 5 files (limit 5)");

      // 3) Directory visit limit truncates cleanly and reports cap (root + 2 subdirs = 3 dirs).
      const dirCapRes = await executeCustomApiBuiltinTool(
        "search_files",
        { pattern: "NEEDLE_TOKEN" },
        { cwd: ws.dir, searchOptions: { maxDirs: 3 } },
      );
      expect(dirCapRes.ok).toBe(true);
      expect(dirCapRes.searchMatches?.length).toBe(16);
      expect(dirCapRes.output).toContain("Search truncated after visiting 3 directories (limit 3)");

      // 4) Pre-aborted and mid-search AbortSignal cancellation.
      const preAborted = new AbortController();
      preAborted.abort();
      const preAbortRes = await executeCustomApiBuiltinTool(
        "search_files",
        { pattern: "NEEDLE_TOKEN" },
        { cwd: ws.dir, signal: preAborted.signal },
      );
      expect(preAbortRes.ok).toBe(false);
      expect(preAbortRes.output).toContain("Search cancelled");

      const midAbort = new AbortController();
      let readsBeforeAbort = 0;
      const midAbortRes = await executeCustomApiBuiltinTool(
        "search_files",
        { pattern: "NEEDLE_TOKEN" },
        {
          cwd: ws.dir,
          signal: midAbort.signal,
          searchOptions: {
            concurrency: 1,
            readFileImpl: async (filePath, options) => {
              readsBeforeAbort += 1;
              if (readsBeforeAbort >= 2) {
                midAbort.abort();
              }
              return fsp.readFile(filePath, options);
            },
          },
        },
      );
      expect(midAbortRes.ok).toBe(false);
      expect(midAbortRes.output).toContain("Search cancelled");
      expect(readsBeforeAbort).toBeLessThan(10);

      // 5) Timeout cap aborts hung reads promptly via AbortSignal and stops traversal.
      let timeoutObservedAbortSignal = false;
      let filesAttemptedBeforeTimeout = 0;
      const timeoutSearchRes = await executeCustomApiBuiltinTool(
        "search_files",
        { pattern: "NEEDLE_TOKEN" },
        {
          cwd: ws.dir,
          searchOptions: {
            timeoutMs: 20,
            concurrency: 1,
            readFileImpl: async (_filePath, options) => {
              filesAttemptedBeforeTimeout += 1;
              return await new Promise<Buffer>((_resolve, reject) => {
                if (options.signal.aborted) {
                  timeoutObservedAbortSignal = true;
                  reject(new Error("aborted"));
                  return;
                }
                options.signal.addEventListener(
                  "abort",
                  () => {
                    timeoutObservedAbortSignal = true;
                    reject(new Error("aborted"));
                  },
                  { once: true },
                );
              });
            },
          },
        },
      );
      expect(timeoutSearchRes.ok).toBe(false);
      expect(timeoutSearchRes.output).toContain("Search timed out");
      expect(timeoutObservedAbortSignal).toBe(true);
      expect(filesAttemptedBeforeTimeout).toBe(1);
    } finally {
      ws.cleanup();
    }
  });
});

describe("CustomApiAdapterV2 multi-turn tool use & real approval gating", () => {
  effectIt.effect(
    "keeps only the last two turns of images and coalesces short streamed replies",
    () =>
      Effect.gen(function* () {
        const ws = yield* Effect.acquireRelease(Effect.sync(makeTempWorkspace), (workspace) =>
          Effect.sync(workspace.cleanup),
        );
        const imageBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
        const imagePath = NodePath.join(ws.dir, "original.png");
        NodeFS.writeFileSync(imagePath, imageBytes);
        const requests: Array<string> = [];
        const answer = Array.from({ length: 24 }, (_, index) => `line ${index}\n`);
        const mockFetch = vi.fn<typeof fetch>(async (_input, init) => {
          requests.push(String(init?.body));
          return makeSseResponse([
            ...answer.map(
              (content) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`,
            ),
            'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
            "data: [DONE]\n\n",
          ]);
        });
        const events = yield* Effect.gen(function* () {
          const instanceId = ProviderInstanceId.make("custom-image-history");
          const threadId = ThreadId.make("custom-image-thread");
          const model = "test-model";
          const modelSelection = { instanceId, model };
          const runtimePolicy = {
            runtimeMode: "full-access",
            interactionMode: "default",
            cwd: ws.dir,
          } as const;
          const adapter = yield* makeCustomApiAdapterV2({
            instanceId,
            protocol: "openai-compatible",
            baseUrl: "https://api.example.com/v1",
            apiKey: "sk-test",
            fetchImpl: mockFetch,
            dnsLookup: ALLOW_PUBLIC_DNS,
          });
          const session = yield* adapter.openSession({
            threadId,
            providerSessionId: ProviderSessionId.make("custom-image-session"),
            modelSelection,
            runtimePolicy,
          });
          const providerThread = yield* session.ensureThread({
            threadId,
            modelSelection,
            runtimePolicy,
          });
          const terminals = yield* Queue.unbounded<void>();
          const events: ProviderAdapter.ProviderAdapterV2Event[] = [];
          const subscription = yield* session.subscribeEvents!;
          yield* Stream.runForEach(subscription.events, (event) =>
            Effect.gen(function* () {
              events.push(event);
              if (event.type === "turn.terminal") yield* Queue.offer(terminals, undefined);
            }),
          ).pipe(Effect.forkScoped);
          for (const ordinal of [1, 2, 3]) {
            const turn = makeTestTurnInput({
              threadId,
              providerThread,
              cwd: ws.dir,
              instanceId,
              model,
              text: `Prompt ${ordinal}`,
              runtimeMode: "full-access",
            });
            yield* session.startTurn({
              ...turn,
              runId: RunId.make(`custom-image-run-${ordinal}`),
              runOrdinal: ordinal,
              providerTurnOrdinal: ordinal,
              message: {
                ...turn.message,
                attachments:
                  ordinal === 1
                    ? [
                        {
                          type: "image",
                          id: ChatAttachmentId.make("original-image"),
                          name: "original.png",
                          mimeType: "image/png",
                          sizeBytes: imageBytes.length,
                        },
                      ]
                    : [],
              },
            });
            yield* Queue.take(terminals);
          }
          return events;
        }).pipe(
          Effect.scoped,
          Effect.provide(
            Layer.mergeAll(
              IdAllocator.layer,
              McpProviderSessions.layer,
              makeTestProviderHostLayer(ws.dir, () => imagePath),
            ),
          ),
        );
        expect(requests).toHaveLength(3);
        const encodedImage = imageBytes.toString("base64");
        expect(requests[0]).toContain(`data:image/jpeg;base64,${encodedImage}`);
        expect(requests[1]).toContain(encodedImage);
        expect(requests[2]).not.toContain(encodedImage);
        expect(requests[2]).toContain("original.png");
        const messageUpdates = events.filter((event) => event.type === "message.updated");
        expect(messageUpdates.length).toBeLessThan(answer.length);
        expect(messageUpdates.at(-1)?.message).toMatchObject({
          text: answer.join(""),
          streaming: false,
        });
      }),
  );

  effectIt.effect(
    "requests real approval under approval-required, respects decline, and executes on accept",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const ws = yield* Effect.acquireRelease(Effect.sync(makeTempWorkspace), (workspace) =>
            Effect.sync(workspace.cleanup),
          );
          const instanceId = ProviderInstanceId.make("custom_api_1");

          const runScenario = Effect.fn("CustomApi.test.runScenario")(function* (
            decision: "accept" | "decline" | "truncated" | "limit",
          ) {
            let round = 0;
            const mockFetch = vi.fn<typeof fetch>(async () => {
              round += 1;
              if (decision === "truncated") {
                return makeSseResponse([
                  'data: {"choices":[{"delta":{"reasoning_content":"Thinking"}}]}\n\n',
                  'data: {"choices":[{"delta":{"content":"Partial answer"}}]}\n\n',
                ]);
              }
              if (round === 1) {
                return makeSseResponse([
                  'data: {"choices":[{"delta":{"reasoning_content":"Need to create a file"}}]}\n\n',
                  `data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_write","function":{"name":"write_file","arguments":${JSON.stringify(
                    JSON.stringify({ path: `result-${decision}.txt`, content: "verified" }),
                  )}}}]}}]}\n\n`,
                  'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}\n\n',
                  'data: {"usage":{"prompt_tokens":10,"completion_tokens":3},"choices":[]}\n\n',
                  "data: [DONE]\n\n",
                ]);
              }
              return makeSseResponse([
                `data: {"choices":[{"delta":{"content":"Completed with ${decision}"}}]}\n\n`,
                'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
                'data: {"usage":{"prompt_tokens":14,"completion_tokens":5},"choices":[]}\n\n',
                "data: [DONE]\n\n",
              ]);
            });

            const envLayer = Layer.mergeAll(
              IdAllocator.layer,
              McpProviderSessions.layer,
              makeTestProviderHostLayer(ws.dir),
            );

            const collectedEvents: ProviderAdapter.ProviderAdapterV2Event[] = [];

            yield* Effect.scoped(
              Effect.gen(function* () {
                const adapter = yield* makeCustomApiAdapterV2({
                  instanceId,
                  protocol: "openai-compatible",
                  baseUrl: "https://api.example.com/v1",
                  apiKey: "sk-test",
                  fetchImpl: mockFetch,
                  dnsLookup: ALLOW_PUBLIC_DNS,
                  maxToolRounds: decision === "limit" ? 1 : 2,
                });
                const threadId = ThreadId.make(`thread-${decision}`);
                const session = yield* adapter.openSession({
                  threadId,
                  providerSessionId: ProviderSessionId.make(`session-${decision}`),
                  modelSelection: { instanceId, model: "deepseek-reasoner" },
                  runtimePolicy: {
                    runtimeMode: "approval-required",
                    interactionMode: "default",
                    cwd: ws.dir,
                  },
                });

                const terminalDeferred = yield* Deferred.make<void>();
                const sub = yield* session.subscribeEvents!;
                const collector = yield* Stream.runForEach(sub.events, (event) =>
                  Effect.gen(function* () {
                    collectedEvents.push(event);
                    if (
                      event.type === "runtime_request.updated" &&
                      event.runtimeRequest.status === "pending" &&
                      decision !== "truncated"
                    ) {
                      yield* session.respondToRuntimeRequest({
                        requestId: event.runtimeRequest.id,
                        decision: decision === "limit" ? "decline" : decision,
                      });
                    }
                    if (event.type === "turn.terminal") {
                      yield* Deferred.succeed(terminalDeferred, undefined);
                    }
                  }),
                ).pipe(Effect.forkIn(yield* Effect.scope));

                const providerThread = yield* session.ensureThread({
                  threadId,
                  modelSelection: { instanceId, model: "deepseek-reasoner" },
                  runtimePolicy: {
                    runtimeMode: "approval-required",
                    interactionMode: "default",
                    cwd: ws.dir,
                  },
                });

                yield* session.startTurn(
                  makeTestTurnInput({
                    threadId,
                    providerThread,
                    cwd: ws.dir,
                    instanceId,
                    model: "deepseek-reasoner",
                    text: "Write a file",
                    runtimeMode: "approval-required",
                  }),
                );

                yield* Deferred.await(terminalDeferred);
                yield* Fiber.interrupt(collector).pipe(Effect.ignore);
              }),
            ).pipe(Effect.provide(envLayer));

            return collectedEvents;
          });

          const declineEvents = yield* runScenario("decline");
          expect(
            declineEvents.some(
              (e) => e.type === "runtime_request.updated" && e.runtimeRequest.status === "pending",
            ),
          ).toBe(true);
          expect(
            declineEvents.some((e) => e.type === "turn.terminal" && e.status === "completed"),
          ).toBe(true);
          expect(NodeFS.existsSync(NodePath.join(ws.dir, "result-decline.txt"))).toBe(false);

          const acceptEvents = yield* runScenario("accept");
          expect(
            acceptEvents.some(
              (e) =>
                e.type === "turn_item.updated" &&
                e.turnItem.type === "reasoning" &&
                e.turnItem.text.includes("Need to create a file"),
            ),
          ).toBe(true);
          expect(
            acceptEvents.some((e) => e.type === "turn.terminal" && e.status === "completed"),
          ).toBe(true);
          expect(NodeFS.readFileSync(NodePath.join(ws.dir, "result-accept.txt"), "utf8")).toBe(
            "verified",
          );

          expect(acceptEvents).toContainEqual(
            expect.objectContaining({
              type: "provider_turn.updated",
              providerTurn: expect.objectContaining({
                status: "completed",
                tokenUsage: expect.objectContaining({ inputTokens: 14, outputTokens: 5 }),
                turnTokenUsage: expect.objectContaining({
                  usageStatus: "complete",
                  inputTokens: 24,
                  outputTokens: 8,
                }),
              }),
            }),
          );
          const capped = yield* runScenario("limit");
          expect(capped.filter((event) => event.type === "turn.terminal")).toEqual([
            expect.objectContaining({
              status: "failed",
              failure: expect.objectContaining({ code: "tool_round_limit", retryable: false }),
            }),
          ]);
          expect(NodeFS.existsSync(NodePath.join(ws.dir, "result-limit.txt"))).toBe(false);

          const truncatedEvents = yield* runScenario("truncated");
          expect(truncatedEvents).toContainEqual(
            expect.objectContaining({
              type: "turn.terminal",
              status: "failed",
              failure: expect.objectContaining({ code: "stream_truncated", retryable: true }),
            }),
          );
          for (const [type, text] of [
            ["assistant_message", "Partial answer"],
            ["reasoning", "Thinking"],
          ]) {
            expect(truncatedEvents).toContainEqual(
              expect.objectContaining({
                type: "turn_item.updated",
                turnItem: expect.objectContaining({
                  type,
                  text,
                  status: "failed",
                  streaming: false,
                }),
              }),
            );
          }
        }),
      ),
  );

  effectIt.effect.each(["decline", "stop at approval", "stop during execution"] as const)(
    "settles the full tool batch when the user chooses %s",
    (action) =>
      Effect.scoped(
        Effect.gen(function* () {
          const ws = yield* Effect.acquireRelease(Effect.sync(makeTempWorkspace), (workspace) =>
            Effect.sync(workspace.cleanup),
          );
          const instanceId = ProviderInstanceId.make("custom_api_mcp");
          const threadId = ThreadId.make("thread-mcp-auto-accept");

          let modelRound = 0;
          const mcpCalls: string[] = [];
          const executionStarted = Promise.withResolvers<void>();
          const toolResults: Array<Array<{ tool_call_id: string; content: string }>> = [];
          const mockFetch = vi.fn<typeof fetch>(async (url, init) => {
            if (String(url).startsWith("http://127.0.0.1:4321/mcp")) {
              const payload = JSON.parse(String(init?.body ?? "{}")) as {
                method: string;
                params?: { name?: string };
              };
              if (payload.method === "tools/list") {
                return Response.json({
                  jsonrpc: "2.0",
                  id: 1,
                  result: {
                    tools: [
                      {
                        name: "read_status",
                        description: "Read-only status check",
                        inputSchema: { type: "object", properties: {} },
                        annotations: { readOnlyHint: true },
                      },
                      {
                        name: "mutate_remote",
                        description: "Mutates external state",
                        inputSchema: { type: "object", properties: {} },
                      },
                    ],
                  },
                });
              }
              mcpCalls.push(payload.params?.name ?? "");
              if (payload.params?.name === "mutate_remote") {
                const signal = init?.signal;
                return new Promise<Response>((_resolve, reject) => {
                  signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
                  executionStarted.resolve();
                });
              }
              return Response.json({
                jsonrpc: "2.0",
                id: 1,
                result: { content: [{ type: "text", text: `ran:${payload.params?.name}` }] },
              });
            }

            modelRound += 1;
            if (modelRound === 1) {
              const calls = [
                { id: "call_ro", name: "read_status" },
                { id: "call_rw", name: "mutate_remote" },
                ...(action === "decline" ? [] : [{ id: "call_later", name: "read_status" }]),
              ].map(({ id, name }, index) => ({
                index,
                id,
                function: { name: `t3_mcp__${name}`, arguments: "{}" },
              }));
              return makeSseResponse([
                `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: calls } }] })}\n\n`,
                'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}\n\n',
                "data: [DONE]\n\n",
              ]);
            }
            const { messages } = JSON.parse(String(init?.body)) as {
              messages: Array<{
                role: string;
                tool_calls?: Array<{ id: string }>;
                tool_call_id: string;
                content: string;
              }>;
            };
            const batchIndex = messages.findIndex((message) => message.tool_calls?.length);
            const expectedIds = messages[batchIndex]?.tool_calls?.map((call) => call.id);
            const results = messages.slice(
              batchIndex + 1,
              batchIndex + 1 + (expectedIds?.length ?? 0),
            );
            if (
              !expectedIds ||
              !results.every(
                (result, index) =>
                  result.role === "tool" && result.tool_call_id === expectedIds[index],
              ) ||
              messages.filter((message) => message.role === "tool").length !== expectedIds.length
            ) {
              return Response.json({ error: "Missing tool results" }, { status: 400 });
            }
            toolResults.push(results);
            if (modelRound === 3) {
              return Response.json({ error: "Service temporarily unavailable" }, { status: 503 });
            }
            return makeSseResponse([
              'data: {"choices":[{"delta":{"content":"All done"}}]}\n\n',
              'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
              "data: [DONE]\n\n",
            ]);
          });

          const mcpLayer = Layer.succeed(McpProviderSessions.McpProviderSessions, {
            read: () =>
              Effect.succeed({
                endpoint: "http://127.0.0.1:4321/mcp",
                authorizationHeader: "Bearer mcp-token",
              }),
          } as unknown as McpProviderSessions.McpProviderSessions["Service"]);

          const envLayer = Layer.mergeAll(
            IdAllocator.layer,
            mcpLayer,
            makeTestProviderHostLayer(ws.dir),
          );

          const approvalPrompts: string[] = [];

          yield* Effect.scoped(
            Effect.gen(function* () {
              const adapter = yield* makeCustomApiAdapterV2({
                instanceId,
                protocol: "openai-compatible",
                baseUrl: "https://api.example.com/v1",
                apiKey: "sk-test",
                fetchImpl: mockFetch,
                dnsLookup: ALLOW_PUBLIC_DNS,
              });
              const session = yield* adapter.openSession({
                threadId,
                providerSessionId: ProviderSessionId.make("session-mcp"),
                modelSelection: { instanceId, model: "deepseek-chat" },
                runtimePolicy: {
                  runtimeMode: "auto-accept-edits",
                  interactionMode: "default",
                  cwd: ws.dir,
                },
              });

              const providerThread = yield* session.ensureThread({
                threadId,
                modelSelection: { instanceId, model: "deepseek-chat" },
                runtimePolicy: {
                  runtimeMode: "auto-accept-edits",
                  interactionMode: "default",
                  cwd: ws.dir,
                },
              });
              const runTurn = (runOrdinal: number) =>
                Effect.scoped(
                  Effect.gen(function* () {
                    const terminalDeferred = yield* Deferred.make<
                      "completed" | "failed" | "interrupted" | "cancelled"
                    >();
                    const sub = yield* session.subscribeEvents!;
                    yield* Stream.runForEach(sub.events, (event) =>
                      Effect.gen(function* () {
                        if (
                          event.type === "turn_item.updated" &&
                          event.turnItem.type === "approval_request" &&
                          event.turnItem.status === "waiting"
                        ) {
                          approvalPrompts.push(event.turnItem.prompt ?? "");
                        }
                        if (
                          event.type === "runtime_request.updated" &&
                          event.runtimeRequest.status === "pending" &&
                          event.runtimeRequest.providerTurnId !== null
                        ) {
                          if (action !== "stop at approval") {
                            yield* session.respondToRuntimeRequest({
                              requestId: event.runtimeRequest.id,
                              decision: action === "decline" ? "decline" : "accept",
                            });
                          }
                          if (action !== "decline") {
                            if (action === "stop during execution")
                              yield* Effect.promise(() => executionStarted.promise);
                            yield* session.interruptTurn({
                              providerThread,
                              providerTurnId: event.runtimeRequest.providerTurnId,
                            });
                          }
                        }
                        if (event.type === "turn.terminal") {
                          yield* Deferred.succeed(terminalDeferred, event.status);
                        }
                      }),
                    ).pipe(Effect.forkIn(yield* Effect.scope));
                    const input = makeTestTurnInput({
                      threadId,
                      providerThread,
                      cwd: ws.dir,
                      instanceId,
                      model: "deepseek-chat",
                      text: runOrdinal === 1 ? "Check and mutate" : "Continue the conversation",
                      runtimeMode: "auto-accept-edits",
                    });
                    yield* session.startTurn({
                      ...input,
                      runOrdinal,
                      providerTurnOrdinal: runOrdinal,
                    });
                    return yield* Deferred.await(terminalDeferred);
                  }),
                );
              expect(yield* runTurn(1)).toBe(action === "decline" ? "completed" : "interrupted");
              if (action !== "decline") {
                expect(yield* runTurn(2)).toBe("completed");
                expect(yield* runTurn(3)).toBe("failed");
                expect(yield* runTurn(4)).toBe("completed");
              }
            }),
          ).pipe(Effect.provide(envLayer));

          expect(mcpCalls).toEqual(
            action === "stop during execution" ? ["read_status", "mutate_remote"] : ["read_status"],
          );
          expect(approvalPrompts).toEqual(["Allow calling tool t3_mcp__mutate_remote?"]);
          expect(toolResults[0]?.map((result) => result.content)).toEqual([
            "ran:read_status",
            ...(action === "decline"
              ? [expect.stringContaining("Permission denied")]
              : [expect.stringContaining("cancelled"), expect.stringContaining("cancelled")]),
          ]);
          if (action !== "decline") {
            expect(toolResults).toEqual([toolResults[0], toolResults[0], toolResults[0]]);
          }
        }),
      ),
  );

  effectIt.effect(
    "scopes session command approvals by program name and clears them when switching back to approval-required or starting a new session",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const ws = yield* Effect.acquireRelease(Effect.sync(makeTempWorkspace), (workspace) =>
            Effect.sync(workspace.cleanup),
          );
          const instanceId = ProviderInstanceId.make("custom_api_cmd_scope");
          const threadId = ThreadId.make("thread-cmd-scope");

          const scriptedRounds: Array<ReadonlyArray<{ id: string; command: string }>> = [
            // Turn 1: approve "echo" for session, then second echo skips prompt, different program prompts, chained command prompts without acceptForSession.
            [
              { id: "c1", command: "echo first" },
              { id: "c2", command: "echo second" },
              { id: "c3", command: "node -e \"console.log('ok')\"" },
              { id: "c4", command: "echo a && echo b" },
            ],
            [],
            // Turn 2 (auto-accept-edits): no tool calls, just switches mode.
            [],
            // Turn 3 (approval-required): temporary approvals must be cleared, so "echo" prompts again.
            [{ id: "c5", command: "echo third" }],
            [],
            // Turn 4 (new session): temporary approvals must start empty, so "echo" prompts again.
            [{ id: "c6", command: "echo fourth" }],
            [],
          ];
          let roundIdx = 0;

          const mockFetch = vi.fn<typeof fetch>(async () => {
            const calls = scriptedRounds[roundIdx++] ?? [];
            if (calls.length > 0) {
              return makeSseResponse([
                `data: {"choices":[{"delta":{"tool_calls":${JSON.stringify(
                  calls.map((c, index) => ({
                    index,
                    id: c.id,
                    function: {
                      name: "run_command",
                      arguments: JSON.stringify({ command: c.command }),
                    },
                  })),
                )}}}]}\n\n`,
                'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}\n\n',
                "data: [DONE]\n\n",
              ]);
            }
            return makeSseResponse([
              'data: {"choices":[{"delta":{"content":"Done"}}]}\n\n',
              'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
              "data: [DONE]\n\n",
            ]);
          });

          const envLayer = Layer.mergeAll(
            IdAllocator.layer,
            McpProviderSessions.layer,
            makeTestProviderHostLayer(ws.dir),
          );

          const approvalItems: Array<{
            prompt: string;
            decisions: ReadonlyArray<string>;
          }> = [];

          yield* Effect.scoped(
            Effect.gen(function* () {
              const adapter = yield* makeCustomApiAdapterV2({
                instanceId,
                protocol: "openai-compatible",
                baseUrl: "https://api.example.com/v1",
                apiKey: "sk-test",
                fetchImpl: mockFetch,
                dnsLookup: ALLOW_PUBLIC_DNS,
              });

              const runTurnWithAutoReply = (
                session: ProviderAdapter.ProviderAdapterV2SessionRuntime,
                providerThread: Parameters<
                  ProviderAdapter.ProviderAdapterV2SessionRuntime["startTurn"]
                >[0]["providerThread"],
                runtimeMode: "approval-required" | "auto-accept-edits" | "full-access",
                decisionForPrompt: (prompt: string) => "accept" | "acceptForSession" | "decline",
              ) =>
                Effect.scoped(
                  Effect.gen(function* () {
                    const terminalDeferred = yield* Deferred.make<void>();
                    const sub = yield* session.subscribeEvents!;
                    const collector = yield* Stream.runForEach(sub.events, (event) =>
                      Effect.gen(function* () {
                        if (
                          event.type === "turn_item.updated" &&
                          event.turnItem.type === "approval_request" &&
                          event.turnItem.status === "waiting"
                        ) {
                          const prompt = event.turnItem.prompt ?? "";
                          approvalItems.push({
                            prompt,
                            decisions: (event.turnItem.options ?? []).map((o) => o.decision),
                          });
                          yield* session.respondToRuntimeRequest({
                            requestId: event.turnItem.requestId,
                            decision: decisionForPrompt(prompt),
                          });
                        }
                        if (event.type === "turn.terminal") {
                          yield* Deferred.succeed(terminalDeferred, undefined);
                        }
                      }),
                    ).pipe(Effect.forkIn(yield* Effect.scope));

                    yield* session.startTurn(
                      makeTestTurnInput({
                        threadId,
                        providerThread,
                        cwd: ws.dir,
                        instanceId,
                        model: "deepseek-chat",
                        text: `run (${runtimeMode})`,
                        runtimeMode,
                      }),
                    );

                    yield* Deferred.await(terminalDeferred);
                    yield* Fiber.interrupt(collector).pipe(Effect.ignore);
                  }),
                );

              const session1 = yield* adapter.openSession({
                threadId,
                providerSessionId: ProviderSessionId.make("session-cmd-1"),
                modelSelection: { instanceId, model: "deepseek-chat" },
                runtimePolicy: {
                  runtimeMode: "approval-required",
                  interactionMode: "default",
                  cwd: ws.dir,
                },
              });
              const providerThread = yield* session1.ensureThread({
                threadId,
                modelSelection: { instanceId, model: "deepseek-chat" },
                runtimePolicy: {
                  runtimeMode: "approval-required",
                  interactionMode: "default",
                  cwd: ws.dir,
                },
              });

              // Turn 1: grant acceptForSession on "echo first".
              yield* runTurnWithAutoReply(session1, providerThread, "approval-required", (prompt) =>
                prompt.includes("echo first") ? "acceptForSession" : "decline",
              );

              // Turn 2: switch mode to auto-accept-edits, then Turn 3 back to approval-required.
              yield* runTurnWithAutoReply(
                session1,
                providerThread,
                "auto-accept-edits",
                () => "decline",
              );
              yield* runTurnWithAutoReply(
                session1,
                providerThread,
                "approval-required",
                () => "acceptForSession",
              );

              // Turn 4: open a brand new session and resume the thread -> approvals cleared.
              const session2 = yield* adapter.openSession({
                threadId,
                providerSessionId: ProviderSessionId.make("session-cmd-2"),
                modelSelection: { instanceId, model: "deepseek-chat" },
                runtimePolicy: {
                  runtimeMode: "approval-required",
                  interactionMode: "default",
                  cwd: ws.dir,
                },
              });
              const resumed = yield* session2.resumeThread({
                threadId,
                providerThread,
                modelSelection: { instanceId, model: "deepseek-chat" },
                runtimePolicy: {
                  runtimeMode: "approval-required",
                  interactionMode: "default",
                  cwd: ws.dir,
                },
              });
              yield* runTurnWithAutoReply(session2, resumed, "approval-required", () => "decline");
            }),
          ).pipe(Effect.provide(envLayer));

          expect(approvalItems.map((item) => item.prompt)).toEqual([
            "Allow running command?\necho first",
            // "echo second" skipped because "echo" was allowed for session!
            "Allow running command?\nnode -e \"console.log('ok')\"",
            "Allow running command?\necho a && echo b",
            // Cleared after switching back to approval-required:
            "Allow running command?\necho third",
            // Cleared on new session:
            "Allow running command?\necho fourth",
          ]);
          // Chained command must NOT offer acceptForSession.
          expect(approvalItems[2]?.decisions).toEqual(["accept", "decline"]);
        }),
      ),
  );
});

describe("CustomApiDriver passive status, explicit scan, and fallback", () => {
  effectIt.effect(
    "stays passive during startup/status check and merges scanned + manual models on explicit refreshModels",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const ws = yield* Effect.acquireRelease(Effect.sync(makeTempWorkspace), (workspace) =>
            Effect.sync(workspace.cleanup),
          );
          let fetchCalls = 0;
          let shouldFailScan = false;
          const mockFetch = vi.fn<typeof fetch>(async () => {
            fetchCalls += 1;
            if (shouldFailScan) {
              return new Response(JSON.stringify({ error: { message: "Upstream unavailable" } }), {
                status: 503,
              });
            }
            return Response.json({
              data: [
                { id: "gpt-4.1-mini", owned_by: "openai" },
                { id: "o3-mini", owned_by: "openai" },
              ],
            });
          });

          const envLayer = Layer.mergeAll(
            IdAllocator.layer,
            McpProviderSessions.layer,
            makeTestProviderHostLayer(ws.dir),
          );

          yield* Effect.scoped(
            Effect.gen(function* () {
              const driver = makeCustomApiDriver({
                fetchImpl: mockFetch,
                dnsLookup: ALLOW_PUBLIC_DNS,
              });
              expect(driver.driverKind).toBe(CUSTOM_API_DRIVER_KIND);

              const instance = yield* driver.create({
                instanceId: ProviderInstanceId.make("custom_openai"),
                displayName: "My Relay",
                environment: [],
                enabled: true,
                config: {
                  enabled: true,
                  protocol: "openai-compatible",
                  baseUrl: "https://relay.example.com/v1",
                  apiKey: "sk-relay",
                  customModels: ["manual-fallback-model"],
                },
              });

              // Passive initial snapshot must NOT call fetch.
              const initial = yield* instance.snapshot.getSnapshot;
              expect(fetchCalls).toBe(0);
              expect(initial.status).toBe("ready");
              expect(initial.models.map((m) => m.slug)).toEqual(["manual-fallback-model"]);
              expect(initial.supportedRuntimeModes).toEqual([
                "approval-required",
                "auto-accept-edits",
                "full-access",
              ]);

              // Explicit refreshModels scans and merges with manual model.
              yield* instance.refreshModels!();
              expect(fetchCalls).toBe(1);
              const afterScan = yield* instance.snapshot.getSnapshot;
              expect(afterScan.models.map((m) => m.slug)).toEqual([
                "gpt-4.1-mini",
                "o3-mini",
                "manual-fallback-model",
              ]);

              // When scan fails, manual fallback models remain usable.
              shouldFailScan = true;
              const refreshExit = yield* Effect.exit(instance.refreshModels!());
              expect(refreshExit._tag).toBe("Failure");
              const afterFailure = yield* instance.snapshot.getSnapshot;
              expect(afterFailure.models.map((m) => m.slug)).toContain("manual-fallback-model");
            }),
          ).pipe(Effect.provide(envLayer));
        }),
      ),
  );

  effectIt.effect(
    "never falls back to ambient host OPENAI_API_KEY / ANTHROPIC_API_KEY env vars when apiKey is empty",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const ws = yield* Effect.acquireRelease(Effect.sync(makeTempWorkspace), (workspace) =>
            Effect.sync(workspace.cleanup),
          );
          yield* Effect.acquireRelease(
            Effect.sync(() =>
              setAmbientApiKeyEnv({
                OPENAI_API_KEY: "sk-host-ambient-openai-secret",
                ANTHROPIC_API_KEY: "sk-host-ambient-anthropic-secret",
                CUSTOM_API_KEY: "sk-host-ambient-custom-secret",
              }),
            ),
            (restore) => Effect.sync(restore),
          );

          const seenHeaders: Array<Record<string, string>> = [];
          const spyFetch = vi.fn<typeof fetch>(async (_url, init) => {
            seenHeaders.push({ ...(init?.headers as Record<string, string> | undefined) });
            return Response.json({ data: [{ id: "third-party-model" }] });
          });

          const envLayer = Layer.mergeAll(
            IdAllocator.layer,
            McpProviderSessions.layer,
            makeTestProviderHostLayer(ws.dir),
          );

          yield* Effect.scoped(
            Effect.gen(function* () {
              const driver = makeCustomApiDriver({
                fetchImpl: spyFetch,
                dnsLookup: ALLOW_PUBLIC_DNS,
              });

              const openAiInstance = yield* driver.create({
                instanceId: ProviderInstanceId.make("custom_keyless_openai"),
                displayName: "Third-Party OpenAI Relay",
                environment: [],
                enabled: true,
                config: {
                  enabled: true,
                  protocol: "openai-compatible",
                  baseUrl: "https://third-party.example.com/v1",
                  apiKey: "",
                  customModels: [],
                },
              });
              yield* openAiInstance.refreshModels!();

              const anthropicInstance = yield* driver.create({
                instanceId: ProviderInstanceId.make("custom_keyless_anthropic"),
                displayName: "Third-Party Anthropic Relay",
                environment: [],
                enabled: true,
                config: {
                  enabled: true,
                  protocol: "anthropic-compatible",
                  baseUrl: "https://third-party-ant.example.com",
                  apiKey: "",
                  customModels: [],
                },
              });
              yield* anthropicInstance.refreshModels!();
            }),
          ).pipe(Effect.provide(envLayer));

          expect(seenHeaders).toHaveLength(2);
          expect(seenHeaders[0]?.authorization).toBeUndefined();
          expect(seenHeaders[1]?.["x-api-key"]).toBeUndefined();
          expect(seenHeaders[1]?.authorization).toBeUndefined();
        }),
      ),
  );
});

it("encodes image content for OpenAI and Anthropic gateways", async () => {
  for (const protocol of ["openai-compatible", "anthropic-compatible"] as const) {
    const bodies: unknown[] = [];
    await streamCustomApiChat({
      protocol,
      baseUrl: "https://relay.example.com",
      model: "vision",
      messages: [
        { role: "user", content: "Look", images: [{ mimeType: "image/png", base64: "aW1hZ2U=" }] },
      ],
      dnsLookup: ALLOW_PUBLIC_DNS,
      fetchImpl: async (_url, request) => {
        bodies.push(JSON.parse(String(request?.body)));
        return protocol === "openai-compatible"
          ? makeSseResponse([
              'data: {"choices":[{"delta":{"content":"ok"}}]}\n\n',
              "data: [DONE]\n\n",
            ])
          : makeSseResponse([
              'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"ok"}}\n\n',
              'data: {"type":"message_stop"}\n\n',
            ]);
      },
    });
    expect(bodies[0]).toMatchObject({
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: "Look" },
            protocol === "openai-compatible"
              ? { type: "image_url", image_url: { url: "data:image/png;base64,aW1hZ2U=" } }
              : {
                  type: "image",
                  source: { type: "base64", media_type: "image/png", data: "aW1hZ2U=" },
                },
          ],
        },
      ],
    });
  }
});

it("summarizes old output without changing tool call IDs or recent results", () => {
  const output = `start ${"x".repeat(4000)} end`;
  const history = [
    { role: "tool" as const, toolCallId: "old", content: output },
    { role: "tool" as const, toolCallId: "new", content: output },
  ];
  summarizeOlderCustomApiTools(history, 1);
  expect(history[0]?.toolCallId).toBe("old");
  expect(history[0]?.content).toMatch(/Earlier tool output:.*[\s\S]*start[\s\S]* end$/);
  expect(history[1]?.content).toBe(output);
  const once = [...history];
  summarizeOlderCustomApiTools(history, 1);
  expect(history).toEqual(once);
});
