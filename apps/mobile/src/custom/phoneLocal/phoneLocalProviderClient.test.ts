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
  __resetPhoneLocalWorkspaceForTests,
  executePhoneLocalTool,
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
});
