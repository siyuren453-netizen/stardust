import {
  ChatAttachmentId,
  MessageId,
  ProviderInstanceId,
  RunId,
  ThreadId,
  type ChatAttachment,
  type OrchestrationMessageContext,
} from "@t3tools/contracts";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  FailureDiagnosticCard,
  buildWebFailureRetryTurnInput,
  extractLatestThreadFailure,
  findWebRetrySourceUserMessage,
  formatWebFallbackModelLabel,
  resolveWebFailureDiagnosticViewModel,
  resolveWebFallbackModelCandidate,
  type WebFallbackProviderLike,
} from "./FailureDiagnosticCard";

describe("FailureDiagnosticCard helpers", () => {
  it("extracts latest failure from explicit error, failed runtime, projection turn items, and messages", () => {
    expect(
      extractLatestThreadFailure({
        threadError: "Selected model is at capacity",
        runtime: {
          status: "failed",
          lastError: "Selected model is at capacity",
          lastErrorClass: "usage_limit",
          lastErrorCode: "rate_limit_exceeded",
        },
      }),
    ).toEqual({
      errorMessage: "Selected model is at capacity",
      errorClass: "usage_limit",
      errorCode: "rate_limit_exceeded",
      source: "explicit",
    });

    // Ignores historical runtime error once the thread has resumed running.
    expect(
      extractLatestThreadFailure({
        runtime: {
          status: "running",
          lastError: "Old stale error",
          lastErrorClass: "transport_error",
        },
      }),
    ).toBeNull();

    // Picks latest failed run's root error item from projection.
    expect(
      extractLatestThreadFailure({
        projection: {
          runs: [
            { id: "run-1", status: "completed", rootNodeId: "node-1", ordinal: 1 },
            { id: "run-2", status: "failed", rootNodeId: "node-2", ordinal: 2 },
          ],
          turnItems: [
            {
              id: "item-1",
              type: "error",
              status: "failed",
              runId: "run-2",
              nodeId: "node-2",
              ordinal: 1,
              failure: {
                message: "Error: spawn pnpm ENOENT",
                class: "provider_error",
                code: "ENOENT",
              },
            },
          ],
        },
      }),
    ).toEqual({
      errorMessage: "Error: spawn pnpm ENOENT",
      errorClass: "provider_error",
      errorCode: "ENOENT",
      source: "projection",
    });

    // Falls back to latest failed message when runtime and projection have no error.
    expect(
      extractLatestThreadFailure({
        messages: [
          { role: "user", text: "Run build" },
          { role: "assistant", status: "failed", error: "error TS2322: Type mismatch" },
        ],
      }),
    ).toEqual({
      errorMessage: "error TS2322: Type mismatch",
      errorClass: null,
      errorCode: null,
      source: "message",
    });
  });

  it("maps diagnosis actions to provided callbacks, picks primary variant, and wires click handlers", () => {
    const onSwitchFallbackModel = vi.fn();
    const onRetry = vi.fn();
    const onRestoreCheckpoint = vi.fn();
    const onOpenLogs = vi.fn();
    const onAdjustPermissions = vi.fn();

    const capacityModel = resolveWebFailureDiagnosticViewModel({
      errorMessage: "Selected model is at capacity",
      onSwitchFallbackModel,
      onRetry,
    });
    expect(capacityModel?.diagnosis.category).toBe("model_capacity");
    expect(capacityModel?.categoryBadgeLabel).toBe("模型容量");
    expect(capacityModel?.actions.map((a) => [a.kind, a.label, a.primary, a.variant])).toEqual([
      ["switch_fallback_model", "切备用模型重试", true, "warning-outline"],
      ["retry", "重新运行", false, "outline"],
    ]);
    capacityModel?.actions[0]?.onClick();
    capacityModel?.actions[1]?.onClick();
    expect(onSwitchFallbackModel).toHaveBeenCalledTimes(1);
    expect(onRetry).toHaveBeenCalledTimes(1);

    // Without fallback callback, retry becomes the primary button.
    const retryOnlyModel = resolveWebFailureDiagnosticViewModel({
      errorMessage: "Selected model is at capacity",
      onRetry,
    });
    expect(retryOnlyModel?.actions.map((a) => [a.kind, a.primary])).toEqual([["retry", true]]);

    // Permission failure binds adjust_permissions, inspect_logs, and retry in priority order.
    const permissionModel = resolveWebFailureDiagnosticViewModel({
      errorMessage: "EPERM: operation not permitted",
      onAdjustPermissions,
      onOpenLogs,
      onRetry,
    });
    expect(permissionModel?.diagnosis.category).toBe("permission_blocked");
    expect(permissionModel?.actions.map((a) => [a.kind, a.variant])).toEqual([
      ["adjust_permissions", "default"],
      ["inspect_logs", "outline"],
      ["retry", "outline"],
    ]);
    permissionModel?.actions[0]?.onClick();
    permissionModel?.actions[1]?.onClick();
    expect(onAdjustPermissions).toHaveBeenCalledTimes(1);
    expect(onOpenLogs).toHaveBeenCalledTimes(1);

    // Git conflict binds restore_checkpoint and inspect_logs.
    const gitModel = resolveWebFailureDiagnosticViewModel({
      errorMessage: "CONFLICT (content): Merge conflict in src/app.tsx",
      onRestoreCheckpoint,
      onOpenLogs,
    });
    expect(gitModel?.diagnosis.category).toBe("git_conflict");
    expect(gitModel?.actions.map((a) => a.kind)).toEqual(["restore_checkpoint", "inspect_logs"]);
    gitModel?.actions[0]?.onClick();
    expect(onRestoreCheckpoint).toHaveBeenCalledTimes(1);
  });

  it("renders Chinese diagnostic copy, action buttons, and collapsed/expanded redacted details", () => {
    const collapsedHtml = renderToStaticMarkup(
      createElement(FailureDiagnosticCard, {
        errorMessage: "HTTP 429 Too Many Requests with Authorization: Bearer secret_token_123456",
        fallbackModelLabel: "GPT 6.2 Sol",
        onSwitchFallbackModel: vi.fn(),
        onRetry: vi.fn(),
      }),
    );
    expect(collapsedHtml).toContain("当前模型繁忙或额度受限");
    expect(collapsedHtml).toContain("切备用模型重试");
    expect(collapsedHtml).toContain("重新运行");
    expect(collapsedHtml).toContain("GPT 6.2 Sol");
    expect(collapsedHtml).toContain("查看原始报错");
    expect(collapsedHtml).not.toContain("secret_token_123456");

    const expandedHtml = renderToStaticMarkup(
      createElement(FailureDiagnosticCard, {
        errorMessage: "HTTP 429 Too Many Requests with Authorization: Bearer secret_token_123456",
        defaultDetailsOpen: true,
        onRetry: vi.fn(),
      }),
    );
    expect(expandedHtml).toContain("收起原始报错");
    expect(expandedHtml).toContain("Bearer [REDACTED]");
    expect(expandedHtml).not.toContain("secret_token_123456");
  });

  it("resolves cross-provider modelFallbackChains, filters unavailable providers, and handles options", () => {
    const codexMain = ProviderInstanceId.make("codex-main");
    const claudeDisabled = ProviderInstanceId.make("claude-disabled");
    const claudeUnauth = ProviderInstanceId.make("claude-unauth");
    const claudeReady = ProviderInstanceId.make("claude-ready");
    const geminiReady = ProviderInstanceId.make("gemini-ready");

    const providers: WebFallbackProviderLike[] = [
      {
        instanceId: codexMain,
        driver: "codex",
        displayName: "Codex Main",
        enabled: true,
        installed: true,
        status: "ready",
        availability: "available",
        auth: { status: "authenticated" },
        models: [
          { slug: "gpt-6.2-sol", name: "GPT 6.2 Sol", isDefault: true, capabilities: null },
          { slug: "gpt-6.1-terra", name: "GPT 6.1 Terra", capabilities: null },
        ],
      },
      {
        instanceId: claudeDisabled,
        driver: "claudeAgent",
        displayName: "Claude Disabled",
        enabled: false,
        installed: true,
        status: "disabled",
        availability: "available",
        auth: { status: "authenticated" },
        models: [{ slug: "claude-sonnet-4-6", name: "Claude Sonnet 4.6", capabilities: null }],
      },
      {
        instanceId: claudeUnauth,
        driver: "claudeAgent",
        displayName: "Claude Logged Out",
        enabled: true,
        installed: true,
        status: "warning",
        availability: "available",
        auth: { status: "unauthenticated" },
        models: [{ slug: "claude-sonnet-4-6", name: "Claude Sonnet 4.6", capabilities: null }],
      },
      {
        instanceId: claudeReady,
        driver: "claudeAgent",
        displayName: "Claude",
        enabled: true,
        installed: true,
        status: "ready",
        availability: "available",
        auth: { status: "authenticated" },
        models: [
          {
            slug: "claude-sonnet-4-6",
            name: "Claude Sonnet 4.6",
            isDefault: true,
            capabilities: {
              optionDescriptors: [
                {
                  id: "effort",
                  type: "select",
                  options: [{ id: "high" }, { id: "medium" }],
                },
              ],
            },
          },
        ],
      },
      {
        instanceId: geminiReady,
        driver: "antigravity",
        displayName: "Gemini",
        enabled: true,
        installed: true,
        status: "ready",
        availability: "available",
        auth: { status: "authenticated" },
        models: [
          { slug: "gemini-2.5-pro", name: "Gemini 2.5 Pro", isDefault: true, capabilities: null },
        ],
      },
    ];

    // Cross-provider model configured first in modelFallbackChains wins over same-provider models.
    const crossChain = resolveWebFallbackModelCandidate({
      currentModelSelection: {
        instanceId: codexMain,
        model: "gpt-6.2-sol",
        options: [
          { id: "effort", value: "high" },
          { id: "codexOnlyFlag", value: true },
        ],
      },
      providers,
      modelFallbackChains: {
        "gpt-6.2-sol": ["claude-sonnet-4-6", "gpt-6.1-terra"],
      },
      failure: { errorMessage: "Selected model is at capacity" },
    });

    expect(crossChain).toEqual({
      instanceId: claudeReady,
      model: "claude-sonnet-4-6",
      label: "Claude Sonnet 4.6",
      providerLabel: "Claude",
      selection: {
        instanceId: claudeReady,
        model: "claude-sonnet-4-6",
        options: [{ id: "effort", value: "high" }],
      },
    });
    expect(formatWebFallbackModelLabel(crossChain, codexMain)).toBe("Claude · Claude Sonnet 4.6");

    // Transitive chain with cycle skips missing slugs and drops incompatible options across drivers without descriptors.
    const transitive = resolveWebFallbackModelCandidate({
      currentModelSelection: {
        instanceId: codexMain,
        model: "gpt-6.2-sol",
        options: [{ id: "codexOnlyFlag", value: true }],
      },
      providers,
      modelFallbackChains: {
        "gpt-6.2-sol": ["missing-model"],
        "missing-model": ["gpt-6.2-sol", "gemini-2.5-pro"],
      },
    });
    expect(transitive).toEqual({
      instanceId: geminiReady,
      model: "gemini-2.5-pro",
      label: "Gemini 2.5 Pro",
      providerLabel: "Gemini",
      selection: {
        instanceId: geminiReady,
        model: "gemini-2.5-pro",
      },
    });
  });

  it("skips same-provider models first on provider-level rate limit, quota, or auth failures, then falls back to same provider if alone", () => {
    const codexMain = ProviderInstanceId.make("codex-main");
    const claudeReady = ProviderInstanceId.make("claude-ready");
    const geminiReady = ProviderInstanceId.make("gemini-ready");

    const codexProvider: WebFallbackProviderLike = {
      instanceId: codexMain,
      driver: "codex",
      displayName: "Codex",
      enabled: true,
      installed: true,
      status: "ready",
      availability: "available",
      auth: { status: "authenticated" },
      models: [
        { slug: "gpt-6.2-sol", name: "GPT 6.2 Sol", isDefault: true, capabilities: null },
        { slug: "gpt-6.1-terra", name: "GPT 6.1 Terra", capabilities: null },
      ],
    };
    const claudeProvider: WebFallbackProviderLike = {
      instanceId: claudeReady,
      driver: "claudeAgent",
      displayName: "Claude",
      enabled: true,
      installed: true,
      status: "ready",
      availability: "available",
      auth: { status: "authenticated" },
      models: [
        {
          slug: "claude-sonnet-4-6",
          name: "Claude Sonnet 4.6",
          isDefault: true,
          capabilities: null,
        },
      ],
    };
    const geminiProvider: WebFallbackProviderLike = {
      instanceId: geminiReady,
      driver: "antigravity",
      displayName: "Gemini",
      enabled: true,
      installed: true,
      status: "ready",
      availability: "available",
      auth: { status: "authenticated" },
      models: [
        { slug: "gemini-2.5-pro", name: "Gemini 2.5 Pro", isDefault: true, capabilities: null },
      ],
    };

    // Even when same-provider gpt-6.1-terra is listed first, HTTP 429 skips codex-main and switches provider.
    const rateLimited = resolveWebFallbackModelCandidate({
      currentModelSelection: { instanceId: codexMain, model: "gpt-6.2-sol" },
      providers: [codexProvider, geminiProvider, claudeProvider],
      modelFallbackChains: {
        "gpt-6.2-sol": ["gpt-6.1-terra", "claude-sonnet-4-6"],
      },
      failure: {
        errorMessage: "HTTP 429 Too Many Requests",
        errorClass: "usage_limit",
        errorCode: "rate_limit_exceeded",
      },
    });
    expect(rateLimited).toMatchObject({
      instanceId: claudeReady,
      model: "claude-sonnet-4-6",
      label: "Claude Sonnet 4.6",
      providerLabel: "Claude",
    });

    // Auth failure with only same-provider chain still jumps to another provider honoring providerFallbackChains.
    const authFailed = resolveWebFallbackModelCandidate({
      currentModelSelection: { instanceId: codexMain, model: "gpt-6.2-sol" },
      providers: [codexProvider, geminiProvider, claudeProvider],
      modelFallbackChains: {
        "gpt-6.2-sol": ["gpt-6.1-terra"],
      },
      providerFallbackChains: {
        [codexMain]: [claudeReady, geminiReady],
      },
      failure: {
        errorMessage: "401 Unauthorized: invalid_api_key",
        errorClass: "auth_error",
      },
    });
    expect(authFailed).toMatchObject({
      instanceId: claudeReady,
      model: "claude-sonnet-4-6",
      providerLabel: "Claude",
    });

    // When no other provider is enabled/available, falls back to same-provider model.
    const sameProviderFallback = resolveWebFallbackModelCandidate({
      currentModelSelection: { instanceId: codexMain, model: "gpt-6.2-sol" },
      providers: [codexProvider, { ...claudeProvider, enabled: false }],
      modelFallbackChains: {
        "gpt-6.2-sol": ["gpt-6.1-terra", "claude-sonnet-4-6"],
      },
      failure: { errorMessage: "HTTP 429 Too Many Requests" },
    });
    expect(sameProviderFallback).toMatchObject({
      instanceId: codexMain,
      model: "gpt-6.1-terra",
      label: "GPT 6.1 Terra",
      providerLabel: "Codex",
    });
    expect(formatWebFallbackModelLabel(sameProviderFallback, codexMain)).toBe("GPT 6.1 Terra");
  });

  it("preserves uploaded attachments, pure-attachment turns, citation context, and plan interactionMode on web retry", () => {
    const threadId = ThreadId.make("thread-web-1");
    const msgId = MessageId.make("msg-retry-1");
    const runId = RunId.make("run-failed-1");
    const modelSelection = {
      instanceId: ProviderInstanceId.make("claude-ready"),
      model: "claude-sonnet-4-6",
    };
    const uploadedImage = {
      type: "image" as const,
      id: ChatAttachmentId.make("att_img_1"),
      name: "error-screenshot.png",
      mimeType: "image/png",
      sizeBytes: 24_576,
      previewUrl: "blob:http://localhost/preview-only",
    };
    const uploadedFile = {
      type: "file" as const,
      id: ChatAttachmentId.make("att_file_1"),
      name: "trace.log",
      mimeType: "text/plain",
      sizeBytes: 1_024,
      downloadable: true,
    };
    const contextRecord = {
      kind: "file" as const,
      contextId: "ctx-1",
      path: "apps/web/src/components/ChatView.tsx",
    } as unknown as OrchestrationMessageContext["records"][number];
    const messageContext: OrchestrationMessageContext = {
      version: 1,
      records: [contextRecord],
    };

    // Pure image message without text must stay text: "" and keep sanitized contract attachments.
    const pureImageSource = findWebRetrySourceUserMessage(
      [
        { id: MessageId.make("m-1"), role: "user", text: "Earlier text", attachments: [] },
        {
          id: MessageId.make("m-2"),
          role: "user",
          text: "   ",
          attachments: [uploadedImage as unknown as ChatAttachment],
        },
      ],
      [{ id: "run-2", status: "failed", ordinal: 2, userMessageId: MessageId.make("m-2") }],
    );
    expect(pureImageSource?.id).toBe("m-2");

    const pureImagePayload = buildWebFailureRetryTurnInput({
      threadId,
      messageId: msgId,
      modelSelection,
      runtimeMode: "full-access",
      interactionMode: "plan",
      sourceUserMessage: pureImageSource,
      fallbackText: "Retry the previous step.",
    });
    expect(pureImagePayload).toEqual({
      threadId,
      modelSelection,
      message: {
        messageId: msgId,
        role: "user",
        text: "",
        attachments: [
          {
            type: "image",
            id: ChatAttachmentId.make("att_img_1"),
            name: "error-screenshot.png",
            mimeType: "image/png",
            sizeBytes: 24_576,
          },
        ],
      },
      runtimeMode: "full-access",
      interactionMode: "plan",
      dispatchMode: "start",
    });

    // Preserves text + file attachment + structured context while omitting server-only guest attribution.
    const contextPayload = buildWebFailureRetryTurnInput({
      threadId,
      messageId: msgId,
      modelSelection,
      runtimeMode: "auto",
      interactionMode: "plan",
      sourceUserMessage: {
        role: "user",
        text: "Inspect this trace",
        attachments: [uploadedFile as unknown as ChatAttachment],
        context: {
          ...messageContext,
          guest: {
            guestMessageId: "guest-1" as NonNullable<
              OrchestrationMessageContext["guest"]
            >["guestMessageId"],
            name: "Guest",
            text: "Inspect this trace",
          },
        },
      },
      fallbackText: "Retry the previous step.",
    });
    expect(contextPayload.message).toEqual({
      messageId: msgId,
      role: "user",
      text: "Inspect this trace",
      attachments: [
        {
          type: "file",
          id: ChatAttachmentId.make("att_file_1"),
          name: "trace.log",
          mimeType: "text/plain",
          sizeBytes: 1_024,
        },
      ],
      context: {
        version: 1,
        records: [contextRecord],
      },
    });
    expect(contextPayload.interactionMode).toBe("plan");

    // Resumable continuation carries manualContinuationOfRunId and keeps plan interactionMode.
    const continuationPayload = buildWebFailureRetryTurnInput({
      threadId,
      messageId: msgId,
      modelSelection,
      runtimeMode: "full-access",
      interactionMode: "plan",
      resumableRunId: runId,
      canResume: true,
      sourceUserMessage: pureImageSource,
      fallbackText: "Retry the previous step.",
    });
    expect(continuationPayload).toEqual({
      threadId,
      manualContinuationOfRunId: runId,
      modelSelection,
      message: {
        messageId: msgId,
        role: "user",
        text: "",
        attachments: [],
      },
      runtimeMode: "full-access",
      interactionMode: "plan",
      dispatchMode: "start",
    });

    // Empty timeline falls back to fallbackText only when no user message has content.
    const fallbackOnlyPayload = buildWebFailureRetryTurnInput({
      threadId,
      messageId: msgId,
      runtimeMode: "full-access",
      interactionMode: null,
      sourceUserMessage: null,
      fallbackText: "Retry the previous step.",
    });
    expect(fallbackOnlyPayload.message).toEqual({
      messageId: msgId,
      role: "user",
      text: "Retry the previous step.",
      attachments: [],
    });
    expect(fallbackOnlyPayload.interactionMode).toBe("default");
  });

  it("renders guided /compact and re-auth recovery buttons for context_overflow and auth_expired in zh and en", () => {
    const overflowZh = renderToStaticMarkup(
      createElement(FailureDiagnosticCard, {
        errorMessage: "maximum context length exceeded (210000 > 200000 tokens)",
        locale: "zh-CN",
        onCompactContext: vi.fn(),
        onRetry: vi.fn(),
      }),
    );
    expect(overflowZh).toContain('data-category="context_overflow"');
    expect(overflowZh).toContain("一键 /compact 压缩");

    const overflowEn = renderToStaticMarkup(
      createElement(FailureDiagnosticCard, {
        errorMessage: "maximum context length exceeded (210000 > 200000 tokens)",
        locale: "en",
        onCompactContext: vi.fn(),
        onRetry: vi.fn(),
      }),
    );
    expect(overflowEn).toContain('data-category="context_overflow"');
    expect(overflowEn).toContain("Compact now (/compact)");
    expect(overflowEn).toContain("Show raw error");

    const authEn = renderToStaticMarkup(
      createElement(FailureDiagnosticCard, {
        errorMessage: "HTTP 401 Unauthorized: invalid_api_key",
        locale: "en",
        onReauthenticate: vi.fn(),
        onRetry: vi.fn(),
      }),
    );
    expect(authEn).toContain('data-category="auth_expired"');
    expect(authEn).toContain("Sign in / Update credentials");
  });
});
