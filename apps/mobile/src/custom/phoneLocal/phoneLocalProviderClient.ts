import type { PhoneLocalProviderProtocol } from "@t3tools/contracts";

import {
  buildAnthropicMessages,
  buildGeminiContents,
  buildOllamaMessages,
  buildOpenAiMessages,
  parseToolCallArguments,
  type LocalChatAttachmentPart,
  type LocalChatMessage,
  type LocalChatToolCall,
} from "./phoneLocalProtocolMessages";
import {
  DEFAULT_ANTHROPIC_MAX_TOKENS,
  buildReasoningPayloadFields,
  normalizeReasoningEffort,
  type ReasoningParamTier,
} from "./phoneLocalReasoningParams";
import type { PhoneLocalToolDefinition } from "./phoneLocalTools";

export type { LocalChatAttachmentPart, LocalChatMessage, LocalChatToolCall, ReasoningParamTier };

export interface LocalProviderEndpointConfig {
  readonly protocol: PhoneLocalProviderProtocol;
  readonly baseUrl: string;
  readonly apiKey?: string | null | undefined;
}

export interface StreamCompletionCallbacks {
  readonly onTextDelta?: (delta: string) => void;
  readonly onReasoningDelta?: (delta: string) => void;
}

export interface StreamCompletionResult {
  readonly text: string;
  readonly reasoning: string;
  readonly sawReasoningContent?: boolean | undefined;
  readonly toolCalls: ReadonlyArray<LocalChatToolCall>;
  readonly rawGeminiParts?: ReadonlyArray<Record<string, unknown>> | undefined;
  readonly rawAnthropicThinkingBlocks?: ReadonlyArray<Record<string, unknown>> | undefined;
  readonly resolvedReasoningTier?: ReasoningParamTier | undefined;
}

export interface RunAgentTurnCallbacks extends StreamCompletionCallbacks {
  readonly onToolCallStart?: (call: LocalChatToolCall) => void;
  readonly onToolCallFinish?: (
    call: LocalChatToolCall,
    result: { readonly ok: boolean; readonly result: unknown },
  ) => void;
}

export interface RunAgentTurnResult {
  readonly text: string;
  readonly reasoning: string;
  readonly rounds: number;
  readonly reachedMaxRounds: boolean;
}

export const MAX_AGENT_TOOL_ROUNDS = 12;

const DEFAULT_SYSTEM_PROMPT = [
  "你是运行在用户手机本地的微光智能体（Glimmer On-Device Agent）。",
  "你拥有本机沙盒文件、网页读取，以及手机原生能力（读屏与点按、提醒事项、日历、联系人、短信草稿、地图导航、识图读字、打开应用）。",
  "处理提醒事项、日历、联系人、短信草稿和地图导航时，优先使用原生系统工具；操控屏幕前优先通过 phone_diagnostics 或 phone_ui_tree 了解当前状态；涉及敏感或隐私操作时在 reason 字段写清原因。",
].join("\n");

function formatFunctionTools(tools: ReadonlyArray<PhoneLocalToolDefinition>) {
  return tools.map((tool) => ({
    type: "function",
    function: { name: tool.name, description: tool.description, parameters: tool.inputSchema },
  }));
}

async function resolveFetchImpl(
  fetchImpl?: typeof globalThis.fetch,
): Promise<typeof globalThis.fetch> {
  if (fetchImpl) return fetchImpl;
  try {
    const mod = await import("expo/fetch");
    if (typeof mod.fetch === "function") {
      return mod.fetch as unknown as typeof globalThis.fetch;
    }
  } catch {
    // Fallback to globalThis.fetch in Node tests.
  }
  return globalThis.fetch;
}

function trimTrailingSlashes(url: string): string {
  return url.trim().replace(/\/+$/u, "");
}

export function buildProviderEndpointUrl(
  config: LocalProviderEndpointConfig,
  endpoint: "chat" | "models",
  model?: string,
): string {
  const base = trimTrailingSlashes(config.baseUrl);
  switch (config.protocol) {
    case "openai-compatible": {
      if (endpoint === "models") {
        if (/\/models$/iu.test(base)) return base;
        if (/\/chat\/completions$/iu.test(base)) {
          return base.replace(/\/chat\/completions$/iu, "/models");
        }
        return /\/v\d+(?:alpha|beta)?$/iu.test(base) ? `${base}/models` : `${base}/v1/models`;
      }
      if (/\/chat\/completions$/iu.test(base)) return base;
      return /\/v\d+(?:alpha|beta)?$/iu.test(base)
        ? `${base}/chat/completions`
        : `${base}/v1/chat/completions`;
    }
    case "anthropic-compatible": {
      if (endpoint === "models") {
        if (/\/models$/iu.test(base)) return base;
        if (/\/messages$/iu.test(base)) return base.replace(/\/messages$/iu, "/models");
        return /\/v\d+$/iu.test(base) ? `${base}/models` : `${base}/v1/models`;
      }
      if (/\/messages$/iu.test(base)) return base;
      return /\/v\d+$/iu.test(base) ? `${base}/messages` : `${base}/v1/messages`;
    }
    case "gemini": {
      const versionBase = /\/v1(?:beta)?$/iu.test(base) ? base : `${base}/v1beta`;
      if (endpoint === "models") {
        return `${versionBase}/models`;
      }
      const cleanModel = (model ?? "gemini-2.5-flash").replace(/^models\//u, "");
      return `${versionBase}/models/${encodeURIComponent(cleanModel)}:streamGenerateContent?alt=sse`;
    }
    case "ollama": {
      if (endpoint === "models") {
        if (/\/api\/tags$/iu.test(base)) return base;
        if (/\/api\/chat$/iu.test(base)) return base.replace(/\/api\/chat$/iu, "/api/tags");
        return /\/api$/iu.test(base) ? `${base}/tags` : `${base}/api/tags`;
      }
      if (/\/api\/chat$/iu.test(base)) return base;
      return /\/api$/iu.test(base) ? `${base}/chat` : `${base}/api/chat`;
    }
  }
}

async function readLineStream(
  response: Response,
  signal: AbortSignal | undefined,
  onLine: (line: string) => void,
): Promise<void> {
  if (!response.body || typeof response.body.getReader !== "function") {
    const fullText = await response.text();
    for (const line of fullText.replace(/\r\n/g, "\n").split("\n")) {
      if (signal?.aborted) return;
      onLine(line);
    }
    return;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const cancelReader = () => {
    void reader.cancel().catch(() => undefined);
  };
  signal?.addEventListener("abort", cancelReader, { once: true });

  try {
    for (;;) {
      if (signal?.aborted) break;
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
      let newlineIndex: number;
      while ((newlineIndex = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, newlineIndex);
        buffer = buffer.slice(newlineIndex + 1);
        onLine(line);
      }
    }
    buffer += decoder.decode().replace(/\r\n/g, "\n");
    if (buffer.length > 0 && !signal?.aborted) {
      for (const line of buffer.split("\n")) {
        onLine(line);
      }
    }
  } finally {
    signal?.removeEventListener("abort", cancelReader);
    reader.releaseLock();
  }
}

async function readErrorBody(response: Response): Promise<string> {
  try {
    const text = (await response.text()).trim();
    if (!text) return `HTTP ${response.status}`;
    try {
      const parsed = JSON.parse(text) as {
        readonly error?: string | { readonly message?: string };
        readonly message?: string;
      };
      if (typeof parsed.error === "string" && parsed.error.trim()) return parsed.error.trim();
      if (
        parsed.error &&
        typeof parsed.error === "object" &&
        typeof parsed.error.message === "string" &&
        parsed.error.message.trim()
      ) {
        return parsed.error.message.trim();
      }
      if (typeof parsed.message === "string" && parsed.message.trim()) {
        return parsed.message.trim();
      }
    } catch {
      // Plain text error body.
    }
    return text.slice(0, 400);
  } catch {
    return `HTTP ${response.status}`;
  }
}

function buildProviderChatPayload(input: {
  readonly config: LocalProviderEndpointConfig;
  readonly model: string;
  readonly messages: ReadonlyArray<LocalChatMessage>;
  readonly tools: ReadonlyArray<PhoneLocalToolDefinition>;
  readonly systemPrompt: string;
  readonly normalizedEffort: string | undefined;
  readonly tier: ReasoningParamTier;
}): {
  readonly body: Record<string, unknown>;
  readonly hasReasoningParam: boolean;
  readonly nextFallbackTier: ReasoningParamTier | null;
} {
  const { config, model, messages, tools, systemPrompt, normalizedEffort, tier } = input;
  const reasoningFields = buildReasoningPayloadFields({
    protocol: config.protocol,
    baseUrl: config.baseUrl,
    model,
    normalizedEffort,
    tier,
  });
  switch (config.protocol) {
    case "openai-compatible":
      return {
        hasReasoningParam: reasoningFields.hasReasoningParam,
        nextFallbackTier: reasoningFields.nextFallbackTier,
        body: {
          model,
          stream: true,
          messages: buildOpenAiMessages(systemPrompt, messages),
          ...reasoningFields.extraBody,
          ...(tools.length > 0 ? { tools: formatFunctionTools(tools) } : {}),
        },
      };
    case "anthropic-compatible":
      return {
        hasReasoningParam: reasoningFields.hasReasoningParam,
        nextFallbackTier: reasoningFields.nextFallbackTier,
        body: {
          model,
          max_tokens: reasoningFields.anthropicMaxTokens ?? DEFAULT_ANTHROPIC_MAX_TOKENS,
          stream: true,
          system: systemPrompt,
          messages: buildAnthropicMessages(messages),
          ...reasoningFields.extraBody,
          ...(tools.length > 0
            ? {
                tools: tools.map((tool) => ({
                  name: tool.name,
                  description: tool.description,
                  input_schema: tool.inputSchema,
                })),
              }
            : {}),
        },
      };
    case "gemini":
      return {
        hasReasoningParam: reasoningFields.hasReasoningParam,
        nextFallbackTier: reasoningFields.nextFallbackTier,
        body: {
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: buildGeminiContents(messages),
          ...reasoningFields.extraBody,
          ...(tools.length > 0
            ? {
                tools: [
                  {
                    functionDeclarations: tools.map((tool) => ({
                      name: tool.name,
                      description: tool.description,
                      parameters: tool.inputSchema,
                    })),
                  },
                ],
              }
            : {}),
        },
      };
    case "ollama":
      return {
        hasReasoningParam: reasoningFields.hasReasoningParam,
        nextFallbackTier: reasoningFields.nextFallbackTier,
        body: {
          model,
          stream: true,
          messages: buildOllamaMessages(systemPrompt, messages),
          ...reasoningFields.extraBody,
          ...(tools.length > 0 ? { tools: formatFunctionTools(tools) } : {}),
        },
      };
  }
}

export async function streamLocalProviderCompletion(input: {
  readonly config: LocalProviderEndpointConfig;
  readonly model: string;
  readonly messages: ReadonlyArray<LocalChatMessage>;
  readonly tools?: ReadonlyArray<PhoneLocalToolDefinition> | undefined;
  readonly systemPrompt?: string | undefined;
  readonly reasoningEffort?: string | undefined;
  readonly initialReasoningTier?: ReasoningParamTier | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly fetchImpl?: typeof globalThis.fetch | undefined;
  readonly callbacks?: StreamCompletionCallbacks | undefined;
}): Promise<StreamCompletionResult> {
  const send = await resolveFetchImpl(input.fetchImpl);
  const systemPrompt = input.systemPrompt ?? DEFAULT_SYSTEM_PROMPT;
  const tools = input.tools ?? [];
  const apiKey = input.config.apiKey?.trim() || "";
  const url = buildProviderEndpointUrl(input.config, "chat", input.model);
  const normalizedEffort = normalizeReasoningEffort(input.reasoningEffort);

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  switch (input.config.protocol) {
    case "openai-compatible":
      headers.Accept = "text/event-stream";
      if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
      break;
    case "anthropic-compatible":
      headers.Accept = "text/event-stream";
      headers["anthropic-version"] = "2023-06-01";
      if (apiKey) headers["x-api-key"] = apiKey;
      break;
    case "gemini":
      headers.Accept = "text/event-stream";
      if (apiKey) headers["x-goog-api-key"] = apiKey;
      break;
    case "ollama":
      headers.Accept = "application/x-ndjson, application/json";
      if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
      break;
  }

  const postBody = (body: Record<string, unknown>) =>
    send(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      ...(input.signal ? { signal: input.signal } : {}),
    });

  let currentTier: ReasoningParamTier = input.initialReasoningTier ?? 0;
  let currentPayload = buildProviderChatPayload({
    config: input.config,
    model: input.model,
    messages: input.messages,
    tools,
    systemPrompt,
    normalizedEffort,
    tier: currentTier,
  });

  let response = await postBody(currentPayload.body);
  while (
    !response.ok &&
    currentPayload.hasReasoningParam &&
    currentPayload.nextFallbackTier !== null &&
    (response.status === 400 || response.status === 422) &&
    !input.signal?.aborted
  ) {
    await response.body?.cancel().catch(() => undefined);
    currentTier = currentPayload.nextFallbackTier;
    currentPayload = buildProviderChatPayload({
      config: input.config,
      model: input.model,
      messages: input.messages,
      tools,
      systemPrompt,
      normalizedEffort,
      tier: currentTier,
    });
    response = await postBody(currentPayload.body);
  }
  if (!response.ok) {
    throw new Error(await readErrorBody(response));
  }

  let text = "";
  let reasoning = "";
  let sawReasoningContent = false;
  const completedToolCalls: LocalChatToolCall[] = [];
  const rawGeminiParts: Array<Record<string, unknown>> = [];
  const rawAnthropicThinkingBlocks: Array<Record<string, unknown>> = [];
  let syntheticToolCallCounter = 0;

  const emitText = (delta: string) => {
    if (!delta) return;
    text += delta;
    input.callbacks?.onTextDelta?.(delta);
  };
  const emitReasoning = (delta: string) => {
    if (!delta) return;
    reasoning += delta;
    input.callbacks?.onReasoningDelta?.(delta);
  };

  if (input.config.protocol === "openai-compatible") {
    const partialToolCalls = new Map<number, { id: string; name: string; argumentsJson: string }>();
    await readLineStream(response, input.signal, (rawLine) => {
      const line = rawLine.trim();
      if (!line.startsWith("data:")) return;
      const data = line.slice(5).trim();
      if (!data || data === "[DONE]") return;
      let chunk: {
        readonly choices?: ReadonlyArray<{
          readonly delta?: {
            readonly content?: string | null;
            readonly reasoning_content?: string | null;
            readonly reasoning?: string | null;
            readonly tool_calls?: ReadonlyArray<{
              readonly index?: number;
              readonly id?: string;
              readonly function?: {
                readonly name?: string;
                readonly arguments?: string;
              };
            }>;
          };
        }>;
      };
      try {
        chunk = JSON.parse(data) as typeof chunk;
      } catch {
        return;
      }
      const delta = chunk.choices?.[0]?.delta;
      if (!delta) return;
      if (typeof delta.reasoning_content === "string") {
        sawReasoningContent = true;
        emitReasoning(delta.reasoning_content);
      }
      if (typeof delta.reasoning === "string") {
        sawReasoningContent = true;
        emitReasoning(delta.reasoning);
      }
      if (typeof delta.content === "string") emitText(delta.content);
      for (const tc of delta.tool_calls ?? []) {
        const index = typeof tc.index === "number" ? tc.index : partialToolCalls.size;
        const current = partialToolCalls.get(index) ?? {
          id: tc.id || `call_${++syntheticToolCallCounter}`,
          name: "",
          argumentsJson: "",
        };
        if (tc.id) current.id = tc.id;
        if (tc.function?.name) current.name += tc.function.name;
        if (tc.function?.arguments) current.argumentsJson += tc.function.arguments;
        partialToolCalls.set(index, current);
      }
    });
    for (const [, tc] of [...partialToolCalls.entries()].sort((a, b) => a[0] - b[0])) {
      if (!tc.name) continue;
      const parsedArgs = parseToolCallArguments(tc.argumentsJson);
      completedToolCalls.push({
        id: tc.id,
        name: tc.name,
        arguments: parsedArgs.ok ? parsedArgs.value : {},
        ...(!parsedArgs.ok
          ? { argumentError: parsedArgs.error, rawArguments: parsedArgs.raw }
          : {}),
      });
    }
  } else if (input.config.protocol === "anthropic-compatible") {
    const toolBlocks = new Map<number, { id: string; name: string; argumentsJson: string }>();
    const thinkingBlocks = new Map<
      number,
      | { readonly type: "thinking"; thinking: string; signature: string }
      | { readonly type: "redacted_thinking"; readonly data: string }
    >();
    await readLineStream(response, input.signal, (rawLine) => {
      const line = rawLine.trim();
      if (!line.startsWith("data:")) return;
      const data = line.slice(5).trim();
      if (!data) return;
      let event: {
        readonly type?: string;
        readonly index?: number;
        readonly content_block?: {
          readonly type?: string;
          readonly id?: string;
          readonly name?: string;
          readonly text?: string;
          readonly thinking?: string;
          readonly signature?: string;
          readonly data?: string;
        };
        readonly delta?: {
          readonly type?: string;
          readonly text?: string;
          readonly thinking?: string;
          readonly signature?: string;
          readonly partial_json?: string;
        };
        readonly error?: { readonly message?: string };
      };
      try {
        event = JSON.parse(data) as typeof event;
      } catch {
        return;
      }
      if (event.type === "error" && event.error?.message) {
        throw new Error(event.error.message);
      }
      if (event.type === "content_block_start" && event.content_block) {
        const block = event.content_block;
        const index =
          typeof event.index === "number" ? event.index : toolBlocks.size + thinkingBlocks.size;
        if (block.type === "tool_use" && block.name) {
          toolBlocks.set(index, {
            id: block.id || `toolu_${++syntheticToolCallCounter}`,
            name: block.name,
            argumentsJson: "",
          });
        } else if (block.type === "text" && block.text) {
          emitText(block.text);
        } else if (block.type === "thinking") {
          thinkingBlocks.set(index, {
            type: "thinking",
            thinking: typeof block.thinking === "string" ? block.thinking : "",
            signature: typeof block.signature === "string" ? block.signature : "",
          });
          if (block.thinking) emitReasoning(block.thinking);
        } else if (block.type === "redacted_thinking" && typeof block.data === "string") {
          thinkingBlocks.set(index, { type: "redacted_thinking", data: block.data });
        }
      } else if (event.type === "content_block_delta" && event.delta) {
        const delta = event.delta;
        if (delta.type === "text_delta" && typeof delta.text === "string") {
          emitText(delta.text);
        } else if (delta.type === "thinking_delta" && typeof delta.thinking === "string") {
          emitReasoning(delta.thinking);
          if (typeof event.index === "number") {
            const tb = thinkingBlocks.get(event.index);
            if (tb && tb.type === "thinking") tb.thinking += delta.thinking;
          }
        } else if (
          delta.type === "signature_delta" &&
          typeof delta.signature === "string" &&
          typeof event.index === "number"
        ) {
          const tb = thinkingBlocks.get(event.index);
          if (tb && tb.type === "thinking") tb.signature += delta.signature;
        } else if (
          delta.type === "input_json_delta" &&
          typeof delta.partial_json === "string" &&
          typeof event.index === "number"
        ) {
          const block = toolBlocks.get(event.index);
          if (block) {
            block.argumentsJson += delta.partial_json;
          }
        }
      }
    });
    for (const [, tb] of [...thinkingBlocks.entries()].sort((a, b) => a[0] - b[0])) {
      if (tb.type === "redacted_thinking") {
        rawAnthropicThinkingBlocks.push({ type: "redacted_thinking", data: tb.data });
      } else if (tb.signature.length > 0 || tb.thinking.length > 0) {
        rawAnthropicThinkingBlocks.push({
          type: "thinking",
          thinking: tb.thinking,
          ...(tb.signature.length > 0 ? { signature: tb.signature } : {}),
        });
      }
    }
    for (const [, block] of [...toolBlocks.entries()].sort((a, b) => a[0] - b[0])) {
      const parsedArgs = parseToolCallArguments(block.argumentsJson);
      completedToolCalls.push({
        id: block.id,
        name: block.name,
        arguments: parsedArgs.ok ? parsedArgs.value : {},
        ...(!parsedArgs.ok
          ? { argumentError: parsedArgs.error, rawArguments: parsedArgs.raw }
          : {}),
      });
    }
  } else if (input.config.protocol === "gemini") {
    await readLineStream(response, input.signal, (rawLine) => {
      const line = rawLine.trim();
      if (!line.startsWith("data:")) return;
      const data = line.slice(5).trim();
      if (!data || data === "[DONE]") return;
      let chunk: {
        readonly candidates?: ReadonlyArray<{
          readonly content?: {
            readonly parts?: ReadonlyArray<
              Record<string, unknown> & {
                readonly thought?: boolean;
                readonly text?: string;
                readonly functionCall?: {
                  readonly id?: string;
                  readonly name?: string;
                  readonly args?: unknown;
                };
              }
            >;
          };
        }>;
      };
      try {
        chunk = JSON.parse(data) as typeof chunk;
      } catch {
        return;
      }
      for (const part of chunk.candidates?.[0]?.content?.parts ?? []) {
        rawGeminiParts.push({ ...part });
        if (typeof part.text === "string") {
          if (part.thought === true) {
            emitReasoning(part.text);
          } else {
            emitText(part.text);
          }
        }
        if (part.functionCall?.name) {
          const rawArgs = part.functionCall.args;
          const validObject =
            rawArgs === undefined ||
            (rawArgs !== null && typeof rawArgs === "object" && !Array.isArray(rawArgs));
          completedToolCalls.push({
            id: part.functionCall.id || `gemini_call_${++syntheticToolCallCounter}`,
            name: part.functionCall.name,
            arguments: validObject ? ((rawArgs as Record<string, unknown> | undefined) ?? {}) : {},
            ...(!validObject
              ? { argumentError: "Tool call arguments must be a valid JSON object." }
              : {}),
          });
        }
      }
    });
  } else {
    // Ollama NDJSON stream
    await readLineStream(response, input.signal, (rawLine) => {
      const line = rawLine.trim();
      if (!line) return;
      let chunk: {
        readonly message?: {
          readonly content?: string;
          readonly thinking?: string;
          readonly tool_calls?: ReadonlyArray<{
            readonly id?: string;
            readonly function?: {
              readonly name?: string;
              readonly arguments?: unknown;
            };
          }>;
        };
        readonly error?: string;
      };
      try {
        chunk = JSON.parse(line) as typeof chunk;
      } catch {
        return;
      }
      if (typeof chunk.error === "string" && chunk.error.trim()) {
        throw new Error(chunk.error.trim());
      }
      if (typeof chunk.message?.thinking === "string") emitReasoning(chunk.message.thinking);
      if (typeof chunk.message?.content === "string") emitText(chunk.message.content);
      for (const tc of chunk.message?.tool_calls ?? []) {
        const fnName = tc.function?.name;
        if (!fnName) continue;
        const rawArgs = tc.function?.arguments;
        if (typeof rawArgs === "string") {
          const parsedArgs = parseToolCallArguments(rawArgs);
          completedToolCalls.push({
            id: tc.id || `ollama_call_${++syntheticToolCallCounter}`,
            name: fnName,
            arguments: parsedArgs.ok ? parsedArgs.value : {},
            ...(!parsedArgs.ok
              ? { argumentError: parsedArgs.error, rawArguments: parsedArgs.raw }
              : {}),
          });
        } else {
          const validObject =
            rawArgs === undefined ||
            (rawArgs !== null && typeof rawArgs === "object" && !Array.isArray(rawArgs));
          completedToolCalls.push({
            id: tc.id || `ollama_call_${++syntheticToolCallCounter}`,
            name: fnName,
            arguments: validObject ? ((rawArgs as Record<string, unknown> | undefined) ?? {}) : {},
            ...(!validObject
              ? { argumentError: "Tool call arguments must be a valid JSON object." }
              : {}),
          });
        }
      }
    });
  }

  return {
    text,
    reasoning,
    ...(sawReasoningContent ? { sawReasoningContent: true } : {}),
    toolCalls: completedToolCalls,
    ...(rawGeminiParts.length > 0 ? { rawGeminiParts } : {}),
    ...(rawAnthropicThinkingBlocks.length > 0 ? { rawAnthropicThinkingBlocks } : {}),
    resolvedReasoningTier: currentTier,
  };
}

export async function runPhoneLocalAgentTurn(input: {
  readonly config: LocalProviderEndpointConfig;
  readonly model: string;
  readonly history: ReadonlyArray<LocalChatMessage>;
  readonly tools: ReadonlyArray<PhoneLocalToolDefinition>;
  readonly executeTool: (
    name: string,
    args: Record<string, unknown>,
  ) => Promise<{ readonly ok: boolean; readonly result: unknown }>;
  readonly beforeRound?: ((round: number) => Promise<void> | void) | undefined;
  readonly systemPrompt?: string | undefined;
  readonly reasoningEffort?: string | undefined;
  readonly maxRounds?: number | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly fetchImpl?: typeof globalThis.fetch | undefined;
  readonly callbacks?: RunAgentTurnCallbacks | undefined;
}): Promise<RunAgentTurnResult> {
  const maxRounds = Math.max(
    1,
    Math.min(MAX_AGENT_TOOL_ROUNDS, input.maxRounds ?? MAX_AGENT_TOOL_ROUNDS),
  );
  const messages: LocalChatMessage[] = [...input.history];
  let combinedText = "";
  let combinedReasoning = "";
  let rounds = 0;
  let reachedMaxRounds = false;
  let currentReasoningTier: ReasoningParamTier = 0;

  for (let round = 0; round < maxRounds; round += 1) {
    if (input.signal?.aborted) break;
    await input.beforeRound?.(round + 1);
    if (input.signal?.aborted) break;
    rounds = round + 1;
    const completion = await streamLocalProviderCompletion({
      config: input.config,
      model: input.model,
      messages,
      tools: input.tools,
      systemPrompt: input.systemPrompt,
      reasoningEffort: input.reasoningEffort,
      initialReasoningTier: currentReasoningTier,
      signal: input.signal,
      fetchImpl: input.fetchImpl,
      callbacks: {
        onTextDelta: (delta) => {
          combinedText += delta;
          input.callbacks?.onTextDelta?.(delta);
        },
        onReasoningDelta: (delta) => {
          combinedReasoning += delta;
          input.callbacks?.onReasoningDelta?.(delta);
        },
      },
    });
    if (completion.resolvedReasoningTier !== undefined) {
      currentReasoningTier = completion.resolvedReasoningTier;
    }

    if (input.signal?.aborted) break;

    if (completion.toolCalls.length === 0) {
      break;
    }

    messages.push({
      role: "assistant",
      content: completion.text,
      ...(completion.reasoning.length > 0 || completion.sawReasoningContent
        ? {
            reasoning: completion.reasoning,
            ...(completion.sawReasoningContent ? { preserveEmptyReasoning: true } : {}),
          }
        : {}),
      toolCalls: completion.toolCalls,
      ...(completion.rawGeminiParts ? { rawGeminiParts: completion.rawGeminiParts } : {}),
      ...(completion.rawAnthropicThinkingBlocks
        ? { rawAnthropicThinkingBlocks: completion.rawAnthropicThinkingBlocks }
        : {}),
    });

    for (const call of completion.toolCalls) {
      if (input.signal?.aborted) break;
      input.callbacks?.onToolCallStart?.(call);
      let outcome: { readonly ok: boolean; readonly result: unknown };
      if (call.argumentError) {
        outcome = {
          ok: false,
          result: {
            error: call.argumentError,
            ...(call.rawArguments !== undefined ? { rawArguments: call.rawArguments } : {}),
          },
        };
      } else {
        try {
          outcome = await input.executeTool(call.name, call.arguments);
        } catch (error) {
          outcome = {
            ok: false,
            result: {
              error: error instanceof Error ? error.message : String(error),
            },
          };
        }
      }
      input.callbacks?.onToolCallFinish?.(call, outcome);
      const serialized = JSON.stringify(outcome.result);
      messages.push({
        role: "tool",
        toolCallId: call.id,
        toolName: call.name,
        content: serialized.length > 24_000 ? `${serialized.slice(0, 24_000)}…` : serialized,
      });
    }

    if (!input.signal?.aborted && round === maxRounds - 1) {
      reachedMaxRounds = true;
    }
  }

  return {
    text: combinedText,
    reasoning: combinedReasoning,
    rounds,
    reachedMaxRounds,
  };
}

export async function scanLocalProviderModels(
  config: LocalProviderEndpointConfig,
  options?: {
    readonly signal?: AbortSignal | undefined;
    readonly fetchImpl?: typeof globalThis.fetch | undefined;
  },
): Promise<ReadonlyArray<string>> {
  const send = await resolveFetchImpl(options?.fetchImpl);
  const url = buildProviderEndpointUrl(config, "models");
  const apiKey = config.apiKey?.trim() || "";
  const headers: Record<string, string> = { Accept: "application/json" };

  if (apiKey) {
    switch (config.protocol) {
      case "openai-compatible":
      case "ollama":
        headers.Authorization = `Bearer ${apiKey}`;
        break;
      case "anthropic-compatible":
        headers["x-api-key"] = apiKey;
        headers["anthropic-version"] = "2023-06-01";
        break;
      case "gemini":
        headers["x-goog-api-key"] = apiKey;
        break;
    }
  } else if (config.protocol === "anthropic-compatible") {
    headers["anthropic-version"] = "2023-06-01";
  }

  const response = await send(url, {
    method: "GET",
    headers,
    ...(options?.signal ? { signal: options.signal } : {}),
  });
  if (!response.ok) {
    throw new Error(await readErrorBody(response));
  }
  const payload = (await response.json()) as {
    readonly data?: ReadonlyArray<{ readonly id?: string }>;
    readonly models?: ReadonlyArray<{ readonly name?: string; readonly model?: string }>;
  };

  const rawIds: string[] = [];
  if (Array.isArray(payload.data)) {
    for (const item of payload.data) {
      if (typeof item.id === "string" && item.id.trim()) {
        rawIds.push(item.id.trim());
      }
    }
  }
  if (Array.isArray(payload.models)) {
    for (const item of payload.models) {
      const candidate = item.model ?? item.name;
      if (typeof candidate === "string" && candidate.trim()) {
        rawIds.push(candidate.trim().replace(/^models\//u, ""));
      }
    }
  }

  return [...new Set(rawIds)].sort((left, right) => left.localeCompare(right));
}

export async function testLocalProviderConnection(
  config: LocalProviderEndpointConfig,
  options?: {
    readonly signal?: AbortSignal | undefined;
    readonly fetchImpl?: typeof globalThis.fetch | undefined;
  },
): Promise<{
  readonly ok: boolean;
  readonly latencyMs: number;
  readonly modelCount?: number | undefined;
  readonly error?: string | undefined;
}> {
  const startedAt = Date.now();
  try {
    const models = await scanLocalProviderModels(config, options);
    return {
      ok: true,
      latencyMs: Math.max(0, Date.now() - startedAt),
      modelCount: models.length,
    };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Math.max(0, Date.now() - startedAt),
      error: error instanceof Error ? error.message : String(error),
    };
  }
}
