import { afterEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("expo", () => ({
  requireOptionalNativeModule: () => null,
}));

vi.mock("../nativePlatform", () => ({
  getNativePlatformOS: () => "android",
}));

import {
  buildAnthropicMessages,
  buildGeminiContents,
  buildOllamaMessages,
  buildOpenAiMessages,
} from "./phoneLocalProtocolMessages";
import {
  buildProviderEndpointUrl,
  runPhoneLocalAgentTurn,
  scanLocalProviderModels,
  streamLocalProviderCompletion,
  testLocalProviderConnection,
} from "./phoneLocalProviderClient";
import {
  MAX_WEB_FETCH_BYTES,
  __resetPhoneLocalWorkspaceForTests,
  executePhoneLocalTool,
  isPrivateOrLoopbackHost,
  sanitizeWorkspaceRelativePath,
} from "./phoneLocalTools";

afterEach(() => {
  __resetPhoneLocalWorkspaceForTests();
});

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

describe("buildProviderEndpointUrl", () => {
  it("normalizes endpoints across all 4 supported protocols", () => {
    expect(
      buildProviderEndpointUrl(
        { protocol: "openai-compatible", baseUrl: "https://api.example.com" },
        "chat",
      ),
    ).toBe("https://api.example.com/v1/chat/completions");
    expect(
      buildProviderEndpointUrl(
        { protocol: "openai-compatible", baseUrl: "https://api.example.com/v1/" },
        "models",
      ),
    ).toBe("https://api.example.com/v1/models");
    expect(
      buildProviderEndpointUrl(
        { protocol: "anthropic-compatible", baseUrl: "https://api.anthropic.com" },
        "chat",
      ),
    ).toBe("https://api.anthropic.com/v1/messages");
    expect(
      buildProviderEndpointUrl(
        { protocol: "gemini", baseUrl: "https://generativelanguage.googleapis.com" },
        "chat",
        "gemini-2.5-flash",
      ),
    ).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse",
    );
    expect(
      buildProviderEndpointUrl({ protocol: "ollama", baseUrl: "http://127.0.0.1:11434" }, "models"),
    ).toBe("http://127.0.0.1:11434/api/tags");
  });
});

describe("streamLocalProviderCompletion", () => {
  it("parses openai-compatible streaming text, reasoning, and fragmented tool_calls", async () => {
    const fetchImpl: typeof globalThis.fetch = async () =>
      sseResponse([
        'data: {"choices":[{"delta":{"reasoning_content":"先检查屏幕"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"正在"}}]}\n',
        'data: {"choices":[{"delta":{"content":"查看屏幕"}}]}\n\n',
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"phone_","arguments":"{\\"max"}}]}}]}\n',
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"name":"ui_tree","arguments":"Nodes\\":20}"}}]}}]}\n',
        "data: [DONE]\n\n",
      ]);

    const textDeltas: string[] = [];
    const reasoningDeltas: string[] = [];
    const result = await streamLocalProviderCompletion({
      config: {
        protocol: "openai-compatible",
        baseUrl: "https://api.openai.com/v1",
        apiKey: "sk-test",
      },
      model: "gpt-4o-mini",
      messages: [{ role: "user", content: "看看屏幕" }],
      tools: [],
      fetchImpl,
      callbacks: {
        onTextDelta: (delta) => textDeltas.push(delta),
        onReasoningDelta: (delta) => reasoningDeltas.push(delta),
      },
    });

    expect(textDeltas.join("")).toBe("正在查看屏幕");
    expect(reasoningDeltas.join("")).toBe("先检查屏幕");
    expect(result.text).toBe("正在查看屏幕");
    expect(result.reasoning).toBe("先检查屏幕");
    expect(result.toolCalls).toEqual([
      { id: "call_1", name: "phone_ui_tree", arguments: { maxNodes: 20 } },
    ]);
  });

  it("parses anthropic-compatible streaming thinking, text, and tool_use blocks", async () => {
    const fetchImpl: typeof globalThis.fetch = async () =>
      sseResponse([
        'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":""}}\n\n',
        'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"分析步骤"}}\n\n',
        'event: content_block_start\ndata: {"type":"content_block_start","index":1,"content_block":{"type":"text","text":""}}\n\n',
        'event: content_block_delta\ndata: {"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"好的，我来点一下。"}}\n\n',
        'event: content_block_start\ndata: {"type":"content_block_start","index":2,"content_block":{"type":"tool_use","id":"toolu_9","name":"phone_tap"}}\n\n',
        'event: content_block_delta\ndata: {"type":"content_block_delta","index":2,"delta":{"type":"input_json_delta","partial_json":"{\\"x\\":100,"}}\n\n',
        'event: content_block_delta\ndata: {"type":"content_block_delta","index":2,"delta":{"type":"input_json_delta","partial_json":"\\"y\\":200}"}}\n\n',
      ]);

    const result = await streamLocalProviderCompletion({
      config: {
        protocol: "anthropic-compatible",
        baseUrl: "https://api.anthropic.com",
        apiKey: "sk-ant-test",
      },
      model: "claude-sonnet-4-5",
      messages: [{ role: "user", content: "点一下按钮" }],
      tools: [],
      fetchImpl,
    });

    expect(result.reasoning).toBe("分析步骤");
    expect(result.text).toBe("好的，我来点一下。");
    expect(result.toolCalls).toEqual([
      { id: "toolu_9", name: "phone_tap", arguments: { x: 100, y: 200 } },
    ]);
  });

  it("parses gemini SSE chunks with thought, text, and functionCall", async () => {
    const fetchImpl: typeof globalThis.fetch = async () =>
      sseResponse([
        'data: {"candidates":[{"content":{"parts":[{"thought":true,"text":"思考中"},{"text":"准备读取文件"}]}}]}\n\n',
        'data: {"candidates":[{"content":{"parts":[{"functionCall":{"id":"g_1","name":"local_read_file","args":{"path":"notes.txt"}}}]}}]}\n\n',
      ]);

    const result = await streamLocalProviderCompletion({
      config: {
        protocol: "gemini",
        baseUrl: "https://generativelanguage.googleapis.com",
        apiKey: "AIza-test",
      },
      model: "gemini-2.5-flash",
      messages: [{ role: "user", content: "读 notes.txt" }],
      tools: [],
      fetchImpl,
    });

    expect(result.reasoning).toBe("思考中");
    expect(result.text).toBe("准备读取文件");
    expect(result.toolCalls).toEqual([
      { id: "g_1", name: "local_read_file", arguments: { path: "notes.txt" } },
    ]);
  });

  it("parses ollama NDJSON chunks with thinking, content, and tool_calls", async () => {
    const fetchImpl: typeof globalThis.fetch = async () =>
      sseResponse([
        '{"message":{"thinking":"本地推理","content":"你好"}}\n',
        '{"message":{"content":"，世界","tool_calls":[{"id":"ol_1","function":{"name":"local_list_files","arguments":{"path":""}}}]}}\n',
        '{"done":true}\n',
      ]);

    const result = await streamLocalProviderCompletion({
      config: {
        protocol: "ollama",
        baseUrl: "http://127.0.0.1:11434",
      },
      model: "qwen3:8b",
      messages: [{ role: "user", content: "列出工作区文件" }],
      tools: [],
      fetchImpl,
    });

    expect(result.reasoning).toBe("本地推理");
    expect(result.text).toBe("你好，世界");
    expect(result.toolCalls).toEqual([
      { id: "ol_1", name: "local_list_files", arguments: { path: "" } },
    ]);
  });

  it("maps reasoningEffort across OpenAI, DeepSeek, Anthropic, Gemini, and Ollama protocols", async () => {
    const captured: Array<Record<string, unknown>> = [];
    const makeFetch =
      (chunks: ReadonlyArray<string>): typeof globalThis.fetch =>
      async (_url, init) => {
        captured.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
        return sseResponse(chunks);
      };

    const openAiChunks = ['data: {"choices":[{"delta":{"content":"ok"}}]}\n\n', "data: [DONE]\n"];
    const anthropicChunks = [
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"ok"}}\n\n',
    ];
    const geminiChunks = ['data: {"candidates":[{"content":{"parts":[{"text":"ok"}]}}]}\n\n'];
    const ollamaChunks = ['{"message":{"content":"ok"}}\n', '{"done":true}\n'];

    // OpenAI-compatible (non-DeepSeek): low/medium/high verbatim, max -> high, off -> omitted
    for (const effort of ["low", "medium", "high", "max", "off"]) {
      await streamLocalProviderCompletion({
        config: {
          protocol: "openai-compatible",
          baseUrl: "https://api.openai.com/v1",
          apiKey: "sk-test",
        },
        model: "o3-mini",
        messages: [{ role: "user", content: "hi" }],
        reasoningEffort: effort,
        fetchImpl: makeFetch(openAiChunks),
      });
    }
    expect(captured[0]?.reasoning_effort).toBe("low");
    expect(captured[1]?.reasoning_effort).toBe("medium");
    expect(captured[2]?.reasoning_effort).toBe("high");
    expect(captured[3]?.reasoning_effort).toBe("high");
    expect(captured[4]?.reasoning_effort).toBe("none");
    expect(captured[4]?.thinking).toBeUndefined();

    // DeepSeek (matched by baseUrl or model): off -> disabled, low..max -> enabled
    captured.length = 0;
    await streamLocalProviderCompletion({
      config: {
        protocol: "openai-compatible",
        baseUrl: "https://api.deepseek.com/v1",
        apiKey: "sk-ds",
      },
      model: "deepseek-chat",
      messages: [{ role: "user", content: "hi" }],
      reasoningEffort: "off",
      fetchImpl: makeFetch(openAiChunks),
    });
    await streamLocalProviderCompletion({
      config: {
        protocol: "openai-compatible",
        baseUrl: "https://relay.example.com/v1",
        apiKey: "sk-ds",
      },
      model: "deepseek-v4",
      messages: [{ role: "user", content: "hi" }],
      reasoningEffort: "high",
      fetchImpl: makeFetch(openAiChunks),
    });
    expect(captured[0]?.thinking).toEqual({ type: "disabled" });
    expect(captured[0]?.reasoning_effort).toBeUndefined();
    expect(captured[1]?.thinking).toEqual({ type: "enabled" });
    expect(captured[1]?.reasoning_effort).toBeUndefined();

    // Anthropic (Tier 0 modern): off -> disabled, low/medium/high/max -> adaptive + output_config.effort
    captured.length = 0;
    for (const effort of ["off", "low", "medium", "high", "max"]) {
      await streamLocalProviderCompletion({
        config: {
          protocol: "anthropic-compatible",
          baseUrl: "https://api.anthropic.com",
          apiKey: "sk-ant",
        },
        model: "claude-sonnet-5-5",
        messages: [{ role: "user", content: "hi" }],
        reasoningEffort: effort,
        fetchImpl: makeFetch(anthropicChunks),
      });
    }
    expect(captured[0]?.thinking).toEqual({ type: "disabled" });
    expect(captured[0]?.output_config).toBeUndefined();
    expect(captured[0]?.max_tokens).toBe(8_192);
    expect(captured[1]?.thinking).toEqual({ type: "adaptive" });
    expect(captured[1]?.output_config).toEqual({ effort: "low" });
    expect(captured[1]?.max_tokens).toBe(16_384);
    expect(captured[2]?.thinking).toEqual({ type: "adaptive" });
    expect(captured[2]?.output_config).toEqual({ effort: "medium" });
    expect(captured[3]?.thinking).toEqual({ type: "adaptive" });
    expect(captured[3]?.output_config).toEqual({ effort: "high" });
    expect(captured[4]?.thinking).toEqual({ type: "adaptive" });
    expect(captured[4]?.output_config).toEqual({ effort: "max" });

    // Gemini (Tier 0 modern): off -> MINIMAL, low -> LOW, medium -> MEDIUM, high/max -> HIGH
    captured.length = 0;
    for (const effort of ["off", "low", "medium", "high", "max"]) {
      await streamLocalProviderCompletion({
        config: {
          protocol: "gemini",
          baseUrl: "https://generativelanguage.googleapis.com",
          apiKey: "AIza-test",
        },
        model: "gemini-4-neon",
        messages: [{ role: "user", content: "hi" }],
        reasoningEffort: effort,
        fetchImpl: makeFetch(geminiChunks),
      });
    }
    expect(captured.map((body) => body.generationConfig)).toEqual([
      { thinkingConfig: { thinkingLevel: "MINIMAL" } },
      { thinkingConfig: { thinkingLevel: "LOW" } },
      { thinkingConfig: { thinkingLevel: "MEDIUM" } },
      { thinkingConfig: { thinkingLevel: "HIGH" } },
      { thinkingConfig: { thinkingLevel: "HIGH" } },
    ]);

    // Ollama: off -> false, high -> true
    captured.length = 0;
    for (const effort of ["off", "high"]) {
      await streamLocalProviderCompletion({
        config: { protocol: "ollama", baseUrl: "http://127.0.0.1:11434" },
        model: "qwen3:8b",
        messages: [{ role: "user", content: "hi" }],
        reasoningEffort: effort,
        fetchImpl: makeFetch(ollamaChunks),
      });
    }
    expect(captured[0]?.think).toBe(false);
    expect(captured[1]?.think).toBe(true);
  });

  it("drops reasoning params and retries once on HTTP 400/422, without retrying 401/403", async () => {
    // 1. OpenAI 400 downgrade retry
    const openAiBodies: Array<Record<string, unknown>> = [];
    const openAiResult = await streamLocalProviderCompletion({
      config: {
        protocol: "openai-compatible",
        baseUrl: "https://api.relay.test/v1",
        apiKey: "sk-test",
      },
      model: "gpt-4o-mini",
      messages: [{ role: "user", content: "hi" }],
      reasoningEffort: "high",
      fetchImpl: async (_url, init) => {
        openAiBodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
        if (openAiBodies.length === 1) {
          return new Response(JSON.stringify({ error: { message: "Unknown param" } }), {
            status: 400,
          });
        }
        return sseResponse([
          'data: {"choices":[{"delta":{"content":"降级成功"}}]}\n\n',
          "data: [DONE]\n",
        ]);
      },
    });
    expect(openAiResult.text).toBe("降级成功");
    expect(openAiBodies).toHaveLength(2);
    expect(openAiBodies[0]?.reasoning_effort).toBe("high");
    expect(openAiBodies[1]?.reasoning_effort).toBeUndefined();

    // 1b. OpenAI off degrades through "none" -> "low" -> omitted
    const openAiOffBodies: Array<Record<string, unknown>> = [];
    const openAiOffResult = await streamLocalProviderCompletion({
      config: {
        protocol: "openai-compatible",
        baseUrl: "https://api.openai.com/v1",
        apiKey: "sk-test",
      },
      model: "o3-mini",
      messages: [{ role: "user", content: "hi" }],
      reasoningEffort: "off",
      fetchImpl: async (_url, init) => {
        openAiOffBodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
        if (openAiOffBodies.length === 1) {
          return new Response("none not supported", { status: 400 });
        }
        return sseResponse([
          'data: {"choices":[{"delta":{"content":"low fallback ok"}}]}\n\n',
          "data: [DONE]\n",
        ]);
      },
    });
    expect(openAiOffResult.text).toBe("low fallback ok");
    expect(openAiOffResult.resolvedReasoningTier).toBe(1);
    expect(openAiOffBodies).toHaveLength(2);
    expect(openAiOffBodies[0]?.reasoning_effort).toBe("none");
    expect(openAiOffBodies[1]?.reasoning_effort).toBe("low");

    // 2. DeepSeek 422 downgrade retry
    const deepSeekBodies: Array<Record<string, unknown>> = [];
    const deepSeekResult = await streamLocalProviderCompletion({
      config: {
        protocol: "openai-compatible",
        baseUrl: "https://api.deepseek.com/v1",
        apiKey: "sk-ds",
      },
      model: "deepseek-chat",
      messages: [{ role: "user", content: "hi" }],
      reasoningEffort: "off",
      fetchImpl: async (_url, init) => {
        deepSeekBodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
        if (deepSeekBodies.length === 1) {
          return new Response("Unprocessable thinking param", { status: 422 });
        }
        return sseResponse([
          'data: {"choices":[{"delta":{"content":"ds ok"}}]}\n\n',
          "data: [DONE]\n",
        ]);
      },
    });
    expect(deepSeekResult.text).toBe("ds ok");
    expect(deepSeekBodies).toHaveLength(2);
    expect(deepSeekBodies[0]?.thinking).toEqual({ type: "disabled" });
    expect(deepSeekBodies[1]?.thinking).toBeUndefined();

    // 3. Anthropic 3-tier downgrade: adaptive -> legacy budget_tokens (clamped <= 32768) -> stripped
    const anthropicBodies: Array<Record<string, unknown>> = [];
    const anthropicResult = await streamLocalProviderCompletion({
      config: {
        protocol: "anthropic-compatible",
        baseUrl: "https://api.anthropic.com",
        apiKey: "sk-ant",
      },
      model: "claude-3-5-haiku",
      messages: [{ role: "user", content: "hi" }],
      reasoningEffort: "max",
      fetchImpl: async (_url, init) => {
        anthropicBodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
        if (anthropicBodies.length <= 2) {
          return new Response("thinking not supported", { status: 400 });
        }
        return sseResponse([
          'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"ant ok"}}\n\n',
        ]);
      },
    });
    expect(anthropicResult.text).toBe("ant ok");
    expect(anthropicResult.resolvedReasoningTier).toBe(2);
    expect(anthropicBodies).toHaveLength(3);
    expect(anthropicBodies[0]?.thinking).toEqual({ type: "adaptive" });
    expect(anthropicBodies[0]?.output_config).toEqual({ effort: "max" });
    expect(anthropicBodies[0]?.max_tokens).toBe(16_384);
    expect(anthropicBodies[1]?.thinking).toEqual({ type: "enabled", budget_tokens: 24_576 });
    expect(anthropicBodies[1]?.output_config).toBeUndefined();
    expect(Number(anthropicBodies[1]?.max_tokens)).toBeLessThanOrEqual(32_768);
    expect(anthropicBodies[2]?.thinking).toBeUndefined();
    expect(anthropicBodies[2]?.output_config).toBeUndefined();
    expect(anthropicBodies[2]?.max_tokens).toBe(8_192);

    // 4. Gemini 3-tier downgrade: thinkingLevel -> thinkingBudget -> stripped
    const geminiBodies: Array<Record<string, unknown>> = [];
    const geminiResult = await streamLocalProviderCompletion({
      config: {
        protocol: "gemini",
        baseUrl: "https://generativelanguage.googleapis.com",
        apiKey: "AIza-test",
      },
      model: "gemini-2.0-flash",
      messages: [{ role: "user", content: "hi" }],
      reasoningEffort: "medium",
      fetchImpl: async (_url, init) => {
        geminiBodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
        if (geminiBodies.length <= 2) {
          return new Response("thinkingConfig unsupported", { status: 400 });
        }
        return sseResponse([
          'data: {"candidates":[{"content":{"parts":[{"text":"gem ok"}]}}]}\n\n',
        ]);
      },
    });
    expect(geminiResult.text).toBe("gem ok");
    expect(geminiResult.resolvedReasoningTier).toBe(2);
    expect(geminiBodies).toHaveLength(3);
    expect(geminiBodies[0]?.generationConfig).toEqual({
      thinkingConfig: { thinkingLevel: "MEDIUM" },
    });
    expect(geminiBodies[1]?.generationConfig).toEqual({
      thinkingConfig: { thinkingBudget: 8_192 },
    });
    expect(geminiBodies[2]?.generationConfig).toBeUndefined();

    // 5. Auth errors (401/403) must NOT retry
    for (const status of [401, 403]) {
      let calls = 0;
      await expect(
        streamLocalProviderCompletion({
          config: {
            protocol: "openai-compatible",
            baseUrl: "https://api.openai.com/v1",
            apiKey: "sk-bad",
          },
          model: "o3-mini",
          messages: [{ role: "user", content: "hi" }],
          reasoningEffort: "high",
          fetchImpl: async () => {
            calls += 1;
            return new Response(JSON.stringify({ error: { message: "Auth failed" } }), { status });
          },
        }),
      ).rejects.toThrow(/Auth failed/iu);
      expect(calls).toBe(1);
    }
  });
});

describe("runPhoneLocalAgentTurn", () => {
  it("executes multi-round tool calls and returns the final answer", async () => {
    let callCount = 0;
    const fetchImpl: typeof globalThis.fetch = async () => {
      callCount += 1;
      if (callCount === 1) {
        return sseResponse([
          'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","function":{"name":"local_read_file","arguments":"{\\"path\\":\\"todo.md\\"}"}}]}}]}\n',
          "data: [DONE]\n",
        ]);
      }
      return sseResponse([
        'data: {"choices":[{"delta":{"content":"待办里有一项：买牛奶。"}}]}\n',
        "data: [DONE]\n",
      ]);
    };

    const executed: Array<{ name: string; args: Record<string, unknown> }> = [];
    const turn = await runPhoneLocalAgentTurn({
      config: {
        protocol: "openai-compatible",
        baseUrl: "https://api.example.com/v1",
        apiKey: "sk-1",
      },
      model: "gpt-4o-mini",
      history: [{ role: "user", content: "看看 todo.md" }],
      tools: [
        {
          name: "local_read_file",
          description: "Read local file",
          inputSchema: { type: "object", properties: { path: { type: "string" } } },
        },
      ],
      executeTool: async (name, args) => {
        executed.push({ name, args });
        return { ok: true, result: { content: "- 买牛奶" } };
      },
      fetchImpl,
    });

    expect(executed).toEqual([{ name: "local_read_file", args: { path: "todo.md" } }]);
    expect(turn.rounds).toBe(2);
    expect(turn.text).toBe("待办里有一项：买牛奶。");
  });

  it("preserves Gemini thoughtSignature and raw parts across multi-round tool calls (P1 #6)", async () => {
    const capturedBodies: Array<Record<string, unknown>> = [];
    const fetchImpl: typeof globalThis.fetch = async (_url, init) => {
      capturedBodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
      if (capturedBodies.length === 1) {
        return sseResponse([
          'data: {"candidates":[{"content":{"parts":[{"thought":true,"text":"先读文件","thoughtSignature":"sig_gemini_3_abc"},{"functionCall":{"id":"g_fc_1","name":"local_read_file","args":{"path":"a.txt"}},"thoughtSignature":"sig_fc_xyz"}]}}]}\n\n',
        ]);
      }
      return sseResponse([
        'data: {"candidates":[{"content":{"parts":[{"text":"文件内容已读取完成。"}]}}]}\n\n',
      ]);
    };

    const turn = await runPhoneLocalAgentTurn({
      config: {
        protocol: "gemini",
        baseUrl: "https://generativelanguage.googleapis.com",
        apiKey: "AIza-test",
      },
      model: "gemini-3-pro-preview",
      history: [{ role: "user", content: "读取 a.txt" }],
      tools: [
        {
          name: "local_read_file",
          description: "Read local file",
          inputSchema: { type: "object", properties: { path: { type: "string" } } },
        },
      ],
      executeTool: async () => ({ ok: true, result: { content: "hello" } }),
      fetchImpl,
    });

    expect(turn.rounds).toBe(2);
    expect(turn.text).toBe("文件内容已读取完成。");
    expect(capturedBodies).toHaveLength(2);
    const secondContents = capturedBodies[1]?.contents as Array<{
      readonly role: string;
      readonly parts: ReadonlyArray<Record<string, unknown>>;
    }>;
    const modelTurn = secondContents.find((entry) => entry.role === "model");
    expect(modelTurn?.parts).toEqual([
      { thought: true, text: "先读文件", thoughtSignature: "sig_gemini_3_abc" },
      {
        functionCall: { id: "g_fc_1", name: "local_read_file", args: { path: "a.txt" } },
        thoughtSignature: "sig_fc_xyz",
      },
    ]);
  });

  it("preserves reasoning_content on OpenAI-compatible DeepSeek thinking tool loops (P1-1)", async () => {
    const capturedBodies: Array<Record<string, unknown>> = [];
    const fetchImpl: typeof globalThis.fetch = async (_url, init) => {
      capturedBodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
      if (capturedBodies.length === 1) {
        return sseResponse([
          'data: {"choices":[{"delta":{"reasoning_content":"先检查待办文件再回答"}}]}\n\n',
          'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_ds_1","function":{"name":"local_read_file","arguments":"{\\"path\\":\\"todo.md\\"}"}}]}}]}\n\n',
          "data: [DONE]\n\n",
        ]);
      }
      return sseResponse([
        'data: {"choices":[{"delta":{"reasoning_content":"文件已读取"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"待办已完成核对。"}}]}\n\n',
        "data: [DONE]\n\n",
      ]);
    };

    const turn = await runPhoneLocalAgentTurn({
      config: {
        protocol: "openai-compatible",
        baseUrl: "https://api.deepseek.com/v1",
        apiKey: "sk-deepseek",
      },
      model: "deepseek-reasoner",
      history: [{ role: "user", content: "读取 todo.md" }],
      tools: [
        {
          name: "local_read_file",
          description: "Read local file",
          inputSchema: { type: "object", properties: { path: { type: "string" } } },
        },
      ],
      executeTool: async () => ({ ok: true, result: { content: "- 写测试" } }),
      fetchImpl,
    });

    expect(turn.rounds).toBe(2);
    expect(turn.reachedMaxRounds).toBe(false);
    expect(turn.text).toBe("待办已完成核对。");
    expect(capturedBodies).toHaveLength(2);
    const secondMessages = capturedBodies[1]?.messages as Array<Record<string, unknown>>;
    const assistantToolMsg = secondMessages.find(
      (entry) => entry.role === "assistant" && Array.isArray(entry.tool_calls),
    );
    expect(assistantToolMsg?.reasoning_content).toBe("先检查待办文件再回答");
  });

  it("preserves Anthropic thinking blocks with signature and redacted_thinking verbatim across tool-use rounds", async () => {
    const capturedBodies: Array<Record<string, unknown>> = [];
    const fetchImpl: typeof globalThis.fetch = async (_url, init) => {
      capturedBodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
      if (capturedBodies.length === 1) {
        return sseResponse([
          'data: {"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":""}}\n\n',
          'data: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"先查提醒事项"}}\n\n',
          'data: {"type":"content_block_delta","index":0,"delta":{"type":"signature_delta","signature":"sig_part_1"}}\n\n',
          'data: {"type":"content_block_delta","index":0,"delta":{"type":"signature_delta","signature":"_part_2"}}\n\n',
          'data: {"type":"content_block_start","index":1,"content_block":{"type":"redacted_thinking","data":"opaque_redacted_blob"}}\n\n',
          'data: {"type":"content_block_start","index":2,"content_block":{"type":"tool_use","id":"toolu_rem_1","name":"phone_reminders_list"}}\n\n',
          'data: {"type":"content_block_delta","index":2,"delta":{"type":"input_json_delta","partial_json":"{}"}}\n\n',
        ]);
      }
      return sseResponse([
        'data: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":"今天有 1 条提醒。"}}\n\n',
      ]);
    };

    const turn = await runPhoneLocalAgentTurn({
      config: {
        protocol: "anthropic-compatible",
        baseUrl: "https://api.anthropic.com",
        apiKey: "sk-ant-test",
      },
      model: "claude-sonnet-5-5",
      reasoningEffort: "high",
      history: [{ role: "user", content: "看看我的提醒" }],
      tools: [],
      executeTool: async () => ({ ok: true, result: { reminders: [{ title: "交作业" }] } }),
      fetchImpl,
    });

    expect(turn.rounds).toBe(2);
    expect(turn.text).toBe("今天有 1 条提醒。");
    expect(capturedBodies).toHaveLength(2);
    const secondMessages = capturedBodies[1]?.messages as Array<{
      readonly role: string;
      readonly content: ReadonlyArray<Record<string, unknown>>;
    }>;
    const assistantMsg = secondMessages.find((entry) => entry.role === "assistant");
    expect(assistantMsg?.content).toEqual([
      { type: "thinking", thinking: "先查提醒事项", signature: "sig_part_1_part_2" },
      { type: "redacted_thinking", data: "opaque_redacted_blob" },
      { type: "tool_use", id: "toolu_rem_1", name: "phone_reminders_list", input: {} },
    ]);
  });

  it("remembers the working reasoning tier across multi-round tool calls without repeating 400 retries", async () => {
    const capturedBodies: Array<Record<string, unknown>> = [];
    const fetchImpl: typeof globalThis.fetch = async (_url, init) => {
      const parsed = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      capturedBodies.push(parsed);
      const thinking = parsed.thinking as { type?: string } | undefined;
      if (thinking?.type === "adaptive") {
        return new Response("adaptive thinking unsupported on legacy model", { status: 400 });
      }
      if (capturedBodies.length === 2) {
        return sseResponse([
          'data: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"toolu_1","name":"local_list_files"}}\n\n',
          'data: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{}"}}\n\n',
        ]);
      }
      return sseResponse([
        'data: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":"已完成检查。"}}\n\n',
      ]);
    };

    const turn = await runPhoneLocalAgentTurn({
      config: {
        protocol: "anthropic-compatible",
        baseUrl: "https://api.anthropic.com",
        apiKey: "sk-ant-legacy",
      },
      model: "claude-sonnet-4-5",
      reasoningEffort: "high",
      history: [{ role: "user", content: "列出工作区" }],
      tools: [],
      executeTool: async () => ({ ok: true, result: { entries: [] } }),
      fetchImpl,
    });

    expect(turn.rounds).toBe(2);
    expect(turn.text).toBe("已完成检查。");
    // Round 1 tried adaptive (400) -> budget_tokens (200); Round 2 went straight to budget_tokens (total 3 HTTP calls, not 4).
    expect(capturedBodies).toHaveLength(3);
    expect(capturedBodies[0]?.thinking).toEqual({ type: "adaptive" });
    expect(capturedBodies[1]?.thinking).toEqual({ type: "enabled", budget_tokens: 16_384 });
    expect(capturedBodies[2]?.thinking).toEqual({ type: "enabled", budget_tokens: 16_384 });
  });

  it("rejects malformed or truncated JSON tool call arguments instead of executing with empty objects (P1-1)", async () => {
    const capturedBodies: Array<Record<string, unknown>> = [];
    const fetchImpl: typeof globalThis.fetch = async (_url, init) => {
      capturedBodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
      if (capturedBodies.length === 1) {
        return sseResponse([
          'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_bad_1","function":{"name":"local_write_file","arguments":"{\\"path\\":\\"a.txt\\""}}]}}]}\n\n',
          "data: [DONE]\n\n",
        ]);
      }
      return sseResponse([
        'data: {"choices":[{"delta":{"content":"参数不完整，已中止写入。"}}]}\n\n',
        "data: [DONE]\n\n",
      ]);
    };

    const executeTool = vi.fn(async () => ({ ok: true, result: { ok: true } }));
    const turn = await runPhoneLocalAgentTurn({
      config: {
        protocol: "openai-compatible",
        baseUrl: "https://api.example.com/v1",
        apiKey: "sk-1",
      },
      model: "gpt-4.1",
      history: [{ role: "user", content: "写入文件" }],
      tools: [],
      executeTool,
      fetchImpl,
    });

    expect(executeTool).not.toHaveBeenCalled();
    expect(turn.text).toBe("参数不完整，已中止写入。");
    const secondMessages = capturedBodies[1]?.messages as Array<Record<string, unknown>>;
    const toolResult = secondMessages.find((entry) => entry.role === "tool");
    expect(String(toolResult?.content ?? "")).toContain("Invalid or incomplete JSON");
  });

  it("reports reachedMaxRounds when tool calls never finish within the round limit (P1-1)", async () => {
    const fetchImpl: typeof globalThis.fetch = async () =>
      sseResponse([
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_loop","function":{"name":"local_list_files","arguments":"{}"}}]}}]}\n\n',
        "data: [DONE]\n\n",
      ]);

    const turn = await runPhoneLocalAgentTurn({
      config: {
        protocol: "openai-compatible",
        baseUrl: "https://api.example.com/v1",
        apiKey: "sk-1",
      },
      model: "gpt-4.1",
      maxRounds: 2,
      history: [{ role: "user", content: "一直列文件" }],
      tools: [],
      executeTool: async () => ({ ok: true, result: { entries: [] } }),
      fetchImpl,
    });

    expect(turn.rounds).toBe(2);
    expect(turn.reachedMaxRounds).toBe(true);
  });

  it("formats image and text attachments across all 4 protocols (P1 #4)", () => {
    const messages = [
      {
        role: "user" as const,
        content: "帮我看看这张图和说明",
        attachments: [
          {
            kind: "image" as const,
            name: "photo.png",
            mimeType: "image/png",
            dataUrl: "data:image/png;base64,iVBORw0KGgo=",
          },
          {
            kind: "text" as const,
            name: "note.txt",
            mimeType: "text/plain",
            text: "附注内容",
          },
        ],
      },
    ];

    const openAi = buildOpenAiMessages("sys", messages);
    expect(openAi[1]?.content).toEqual([
      { type: "text", text: "帮我看看这张图和说明\n\n[Attached file: note.txt]\n附注内容" },
      { type: "image_url", image_url: { url: "data:image/png;base64,iVBORw0KGgo=" } },
    ]);

    const anthropic = buildAnthropicMessages(messages);
    expect(anthropic[0]?.content).toEqual([
      {
        type: "image",
        source: { type: "base64", media_type: "image/png", data: "iVBORw0KGgo=" },
      },
      { type: "text", text: "[Attached file: note.txt]\n附注内容" },
      { type: "text", text: "帮我看看这张图和说明" },
    ]);

    const gemini = buildGeminiContents(messages);
    expect(gemini[0]?.parts).toEqual([
      { text: "帮我看看这张图和说明" },
      { inlineData: { mimeType: "image/png", data: "iVBORw0KGgo=" } },
      { text: "[Attached file: note.txt]\n附注内容" },
    ]);

    const ollama = buildOllamaMessages("sys", messages);
    expect(ollama[1]).toEqual({
      role: "user",
      content: "帮我看看这张图和说明\n\n[Attached file: note.txt]\n附注内容",
      images: ["iVBORw0KGgo="],
    });
  });
});

describe("scanLocalProviderModels and testLocalProviderConnection", () => {
  it("extracts and deduplicates sorted model IDs and reports connection health", async () => {
    const fetchImpl: typeof globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          data: [{ id: "gpt-4o" }, { id: "claude-sonnet-4-5" }, { id: "gpt-4o" }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );

    const models = await scanLocalProviderModels(
      { protocol: "openai-compatible", baseUrl: "https://api.example.com", apiKey: "sk-test" },
      { fetchImpl },
    );
    expect(models).toEqual(["claude-sonnet-4-5", "gpt-4o"]);

    const testResult = await testLocalProviderConnection(
      { protocol: "openai-compatible", baseUrl: "https://api.example.com", apiKey: "sk-test" },
      { fetchImpl },
    );
    expect(testResult.ok).toBe(true);
    expect(testResult.modelCount).toBe(2);
  });

  it("blocks workspace path traversal outside the local sandbox", async () => {
    expect(sanitizeWorkspaceRelativePath("notes/today.md")).toBe("notes/today.md");
    expect(() => sanitizeWorkspaceRelativePath("../secret.txt")).toThrow(/traversal/iu);
    expect(() => sanitizeWorkspaceRelativePath("a/../../etc/passwd")).toThrow(/traversal/iu);

    const written = await executePhoneLocalTool("local_write_file", {
      path: "notes/hello.txt",
      content: "你好，手机本机工作区",
    });
    expect(written.ok).toBe(true);

    const readBack = await executePhoneLocalTool("local_read_file", {
      path: "notes/hello.txt",
    });
    expect(readBack.ok).toBe(true);
    expect(readBack.result).toMatchObject({
      path: "notes/hello.txt",
      content: "你好，手机本机工作区",
    });

    const rejected = await executePhoneLocalTool("local_read_file", {
      path: "../outside.txt",
    });
    expect(rejected.ok).toBe(false);
  });

  it("blocks private/loopback URLs and unsafe redirects, rejects binary content-types, enforces 256KB streaming cap and request timeout in local_web_fetch (#07)", async () => {
    // 1. Private & loopback addresses (including IPv4-mapped IPv6 and shorthand IPv4) are blocked before calling fetch.
    const blockedUrls = [
      "http://localhost/admin",
      "http://localhost./admin",
      "https://api.localhost:8080/v1",
      "http://127.0.0.1:3000/",
      "http://127.255.255.1/",
      "http://0.0.0.0/",
      "http://[::1]:8080/",
      "http://[::]/",
      "http://10.0.0.5/",
      "http://172.16.0.1/",
      "http://172.31.255.254/",
      "http://192.168.1.1/",
      "http://169.254.169.254/latest/meta-data/",
      "http://100.64.0.1/",
      "http://100.127.255.254/",
      "http://[fc00::1]/",
      "http://[fd12:3456::1]/",
      "http://[fe80::1]/",
      "http://[::ffff:127.0.0.1]/",
      "http://[::ffff:169.254.169.254]/",
      "http://[::ffff:10.0.0.1]/",
      "http://127.1/",
      "http://0x7f000001/",
    ];
    const neverFetch = vi.fn<typeof globalThis.fetch>(async () => new Response("should not run"));
    for (const url of blockedUrls) {
      const res = await executePhoneLocalTool(
        "local_web_fetch",
        { url },
        { fetchImpl: neverFetch },
      );
      expect(res.ok, `Expected blocked URL: ${url}`).toBe(false);
      expect(String((res.result as { error?: string }).error ?? "")).toMatch(
        /private|loopback|blocked/iu,
      );
    }
    expect(neverFetch).not.toHaveBeenCalled();

    // Public boundary hosts remain allowed.
    for (const host of [
      "example.com",
      "172.15.255.255",
      "172.32.0.1",
      "100.63.255.255",
      "100.128.0.1",
      "[2001:4860:4860::8888]",
    ]) {
      expect(isPrivateOrLoopbackHost(host), `Expected public host: ${host}`).toBe(false);
    }

    // 2. Manual redirect hops validate every target URL: safe public redirect works, redirect to private IP is blocked.
    const seenRedirectUrls: string[] = [];
    const safeRedirectFetch: typeof globalThis.fetch = async (url, init) => {
      seenRedirectUrls.push(String(url));
      expect(init?.redirect).toBe("manual");
      if (seenRedirectUrls.length === 1) {
        return new Response(null, {
          status: 302,
          headers: { Location: "https://docs.example.com/final" },
        });
      }
      return new Response("<html><body><h1>标题</h1><p>内容</p></body></html>", {
        status: 200,
        headers: { "Content-Type": "text/html; charset=utf-8" },
      });
    };
    const safeRedirectRes = await executePhoneLocalTool(
      "local_web_fetch",
      { url: "https://example.com/start" },
      { fetchImpl: safeRedirectFetch },
    );
    expect(safeRedirectRes.ok).toBe(true);
    expect(seenRedirectUrls).toEqual([
      "https://example.com/start",
      "https://docs.example.com/final",
    ]);
    expect(safeRedirectRes.result).toMatchObject({
      url: "https://docs.example.com/final",
      ok: true,
    });
    expect(String((safeRedirectRes.result as { content?: string }).content ?? "")).toContain(
      "标题",
    );
    expect(String((safeRedirectRes.result as { content?: string }).content ?? "")).toContain(
      "内容",
    );

    const evilRedirectCalls: string[] = [];
    const evilRedirectFetch: typeof globalThis.fetch = async (url) => {
      evilRedirectCalls.push(String(url));
      return new Response(null, {
        status: 302,
        headers: { Location: "http://169.254.169.254/latest/meta-data/" },
      });
    };
    const evilRedirectRes = await executePhoneLocalTool(
      "local_web_fetch",
      { url: "https://example.com/redirect-ssrf" },
      { fetchImpl: evilRedirectFetch },
    );
    expect(evilRedirectRes.ok).toBe(false);
    expect(evilRedirectCalls).toEqual(["https://example.com/redirect-ssrf"]);

    // Defense-in-depth: if underlying fetch auto-followed to a private response.url, still block & cancel body.
    let autoRedirectCancelled = false;
    const autoRedirectRes = await executePhoneLocalTool(
      "local_web_fetch",
      { url: "https://example.com/auto-redirect" },
      {
        fetchImpl: async () => {
          const stream = new ReadableStream<Uint8Array>({
            cancel() {
              autoRedirectCancelled = true;
            },
          });
          const res = new Response(stream, {
            status: 200,
            headers: { "Content-Type": "text/plain" },
          });
          Object.defineProperty(res, "url", { value: "http://127.0.0.1:9000/internal" });
          return res;
        },
      },
    );
    expect(autoRedirectRes.ok).toBe(false);
    expect(autoRedirectCancelled).toBe(true);

    // Redirect loop exceeding max hops fails cleanly.
    const loopRes = await executePhoneLocalTool(
      "local_web_fetch",
      { url: "https://example.com/loop" },
      {
        fetchImpl: async () =>
          new Response(null, {
            status: 302,
            headers: { Location: "https://example.com/loop" },
          }),
      },
    );
    expect(loopRes.ok).toBe(false);
    expect(String((loopRes.result as { error?: string }).error ?? "")).toMatch(/redirects/iu);

    // 3. Binary content-types are rejected and stream is cancelled immediately without reading.
    for (const mime of [
      "image/png",
      "video/mp4",
      "audio/mpeg",
      "application/zip",
      "application/octet-stream",
      "application/pdf",
    ]) {
      let pulled = 0;
      let cancelled = false;
      const binaryStream = new ReadableStream<Uint8Array>(
        {
          pull(controller) {
            pulled += 1;
            controller.enqueue(new Uint8Array([1, 2, 3]));
          },
          cancel() {
            cancelled = true;
          },
        },
        { highWaterMark: 0 },
      );
      const res = await executePhoneLocalTool(
        "local_web_fetch",
        { url: "https://cdn.example.com/file.bin" },
        {
          fetchImpl: async () =>
            new Response(binaryStream, { status: 200, headers: { "Content-Type": mime } }),
        },
      );
      expect(res.ok, `Expected binary rejection for ${mime}`).toBe(false);
      expect(String((res.result as { error?: string }).error ?? "")).toMatch(/binary/iu);
      expect(pulled).toBe(0);
      expect(cancelled).toBe(true);
    }

    // 4. Streaming byte cap stops reading at MAX_WEB_FETCH_BYTES (256KB) instead of buffering multi-MB bodies.
    let pulledChunks = 0;
    let streamCancelled = false;
    const chunkSize = 32 * 1024;
    const chunkBytes = new TextEncoder().encode("x".repeat(chunkSize));
    const hugeStream = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          pulledChunks += 1;
          if (pulledChunks > 100) {
            controller.close();
            return;
          }
          controller.enqueue(chunkBytes);
        },
        cancel() {
          streamCancelled = true;
        },
      },
      { highWaterMark: 0 },
    );
    const hugeRes = await executePhoneLocalTool(
      "local_web_fetch",
      { url: "https://example.com/huge.txt", maxChars: 1024 },
      {
        fetchImpl: async () =>
          new Response(hugeStream, {
            status: 200,
            headers: { "Content-Type": "text/plain; charset=utf-8" },
          }),
      },
    );
    expect(hugeRes.ok).toBe(true);
    expect(streamCancelled).toBe(true);
    expect(pulledChunks).toBeLessThanOrEqual(MAX_WEB_FETCH_BYTES / chunkSize);
    expect(hugeRes.result).toMatchObject({
      ok: true,
      truncated: true,
    });
    expect(String((hugeRes.result as { content?: string }).content ?? "")).toHaveLength(1024);

    // 5. Request timeout aborts stalled fetch and returns a timeout error.
    const timeoutRes = await executePhoneLocalTool(
      "local_web_fetch",
      { url: "https://slow.example.com/hang" },
      {
        webFetchTimeoutMs: 30,
        fetchImpl: (_url, init) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => reject(new Error("aborted by timeout")), {
              once: true,
            });
          }),
      },
    );
    expect(timeoutRes.ok).toBe(false);
    expect(String((timeoutRes.result as { error?: string }).error ?? "")).toMatch(/timed out/iu);

    // 6. External AbortSignal aborts an in-flight streaming body immediately.
    const externalAbort = new AbortController();
    const stalledBodyResPromise = executePhoneLocalTool(
      "local_web_fetch",
      { url: "https://slow.example.com/stalled-body" },
      {
        signal: externalAbort.signal,
        webFetchTimeoutMs: 5_000,
        fetchImpl: async () => {
          const stalledStream = new ReadableStream<Uint8Array>({
            pull() {
              return new Promise(() => {});
            },
          });
          return new Response(stalledStream, {
            status: 200,
            headers: { "Content-Type": "text/plain" },
          });
        },
      },
    );
    setTimeout(() => externalAbort.abort(), 15);
    const stalledBodyRes = await stalledBodyResPromise;
    expect(stalledBodyRes.ok).toBe(false);
  });
});
