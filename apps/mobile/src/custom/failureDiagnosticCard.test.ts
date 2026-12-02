import {
  ChatAttachmentId,
  MessageId,
  ProviderInstanceId,
  RunId,
  ThreadId,
  type ChatAttachment,
  type OrchestrationMessageContext,
} from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("react-native", () => ({
  Pressable: () => null,
  View: () => null,
}));
vi.mock("expo-clipboard", () => ({
  setStringAsync: vi.fn(async () => undefined),
}));
vi.mock("../components/ui/AppSymbol", () => ({
  SymbolView: () => null,
}));
vi.mock("../components/ui/AppText", () => ({
  AppText: () => null,
}));
vi.mock("../components/ui/Button", () => ({
  Button: () => null,
}));

import {
  buildMobileFailureRetryTurnInput,
  extractMobileThreadFailure,
  findMobileRetrySourceUserMessage,
  formatMobileFallbackModelLabel,
  resolveMobileFailureActionIcon,
  resolveMobileFailureCardViewModel,
  resolveMobileFailureSymbol,
  resolveMobileFallbackModelCandidate,
  type MobileFallbackProviderLike,
} from "./FailureDiagnosticCard";

describe("mobile FailureDiagnosticCard logic", () => {
  it("extracts failed runtime errors while skipping stale errors on running threads", () => {
    expect(
      extractMobileThreadFailure({
        runtime: {
          status: "failed",
          lastError: "fetch failed: ECONNRESET",
          lastErrorClass: "transport_error",
          lastErrorCode: "ECONNRESET",
        },
      }),
    ).toEqual({
      errorMessage: "fetch failed: ECONNRESET",
      errorClass: "transport_error",
      errorCode: "ECONNRESET",
      source: "runtime",
    });

    expect(
      extractMobileThreadFailure({
        runtime: {
          status: "running",
          lastError: "Previous network glitch",
          lastErrorClass: "transport_error",
        },
      }),
    ).toBeNull();

    expect(
      extractMobileThreadFailure({
        errorMessage: "Selected model is at capacity",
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
  });

  it("maps all 9 failure categories and 5 action kinds to valid mobile SF/Tabler symbols", () => {
    expect(resolveMobileFailureSymbol("context_overflow")).toBe(
      "arrow.down.right.and.arrow.up.left",
    );
    expect(resolveMobileFailureSymbol("auth_expired")).toBe("person.fill.xmark");
    expect(resolveMobileFailureSymbol("model_capacity")).toBe("bolt.circle");
    expect(resolveMobileFailureSymbol("network_proxy")).toBe("wifi.slash");
    expect(resolveMobileFailureSymbol("permission_blocked")).toBe("exclamationmark.shield");
    expect(resolveMobileFailureSymbol("missing_dependency")).toBe("wrench.and.screwdriver");
    expect(resolveMobileFailureSymbol("build_or_test_failed")).toBe("hammer");
    expect(resolveMobileFailureSymbol("git_conflict")).toBe("arrow.triangle.branch");
    expect(resolveMobileFailureSymbol("unknown")).toBe("exclamationmark.triangle");

    expect(resolveMobileFailureActionIcon("switch_fallback_model")).toBe("arrow.left.arrow.right");
    expect(resolveMobileFailureActionIcon("retry")).toBe("arrow.clockwise");
    expect(resolveMobileFailureActionIcon("restore_checkpoint")).toBe("arrow.uturn.backward");
    expect(resolveMobileFailureActionIcon("inspect_logs")).toBe("doc.text");
    expect(resolveMobileFailureActionIcon("adjust_permissions")).toBe("slider.horizontal.3");
  });

  it("builds mobile action buttons from provided callbacks and dispatches presses accurately", () => {
    const onSwitchFallbackModel = vi.fn();
    const onRetry = vi.fn();
    const onRestoreCheckpoint = vi.fn();
    const onOpenLogs = vi.fn();
    const onAdjustPermissions = vi.fn();

    const capacityModel = resolveMobileFailureCardViewModel({
      runtime: {
        status: "failed",
        lastError: "Selected model is at capacity",
        lastErrorClass: "usage_limit",
      },
      onSwitchFallbackModel,
      onRetry,
    });
    expect(capacityModel?.diagnosis.category).toBe("model_capacity");
    expect(capacityModel?.categoryBadgeLabel).toBe("模型容量");
    expect(capacityModel?.actions.map((a) => [a.kind, a.label, a.tone, a.primary])).toEqual([
      ["switch_fallback_model", "切备用模型重试", "primary", true],
      ["retry", "重新运行", "secondary", false],
    ]);
    capacityModel?.actions[0]?.onPress();
    capacityModel?.actions[1]?.onPress();
    expect(onSwitchFallbackModel).toHaveBeenCalledTimes(1);
    expect(onRetry).toHaveBeenCalledTimes(1);

    const buildModel = resolveMobileFailureCardViewModel({
      errorMessage: "error TS2345: Argument of type 'number' is not assignable to 'string'",
      busyAction: "restore_checkpoint",
      onRetry,
      onRestoreCheckpoint,
      onOpenLogs,
    });
    expect(buildModel?.diagnosis.category).toBe("build_or_test_failed");
    expect(buildModel?.actions.map((a) => [a.kind, a.loading, a.disabled])).toEqual([
      ["retry", false, true],
      ["restore_checkpoint", true, true],
      ["inspect_logs", false, true],
    ]);
    buildModel?.actions[1]?.onPress();
    expect(onRestoreCheckpoint).toHaveBeenCalledTimes(1);

    const permissionModel = resolveMobileFailureCardViewModel({
      errorMessage: "403 Forbidden: scope required",
      onAdjustPermissions,
      onOpenLogs,
    });
    expect(permissionModel?.diagnosis.category).toBe("permission_blocked");
    expect(permissionModel?.actions.map((a) => [a.kind, a.tone])).toEqual([
      ["adjust_permissions", "primary"],
      ["inspect_logs", "secondary"],
    ]);
    permissionModel?.actions[0]?.onPress();
    permissionModel?.actions[1]?.onPress();
    expect(onAdjustPermissions).toHaveBeenCalledTimes(1);
    expect(onOpenLogs).toHaveBeenCalledTimes(1);

    // Secrets in rawDetails are redacted before rendering in the mobile expandable panel.
    const secretModel = resolveMobileFailureCardViewModel({
      errorMessage: "Network error with api_key=mobile_secret_999 and Bearer tok_abc123456",
      onRetry,
    });
    expect(secretModel?.diagnosis.rawDetails).not.toContain("mobile_secret_999");
    expect(secretModel?.diagnosis.rawDetails).not.toContain("tok_abc123456");
    expect(secretModel?.diagnosis.rawDetails).toContain("api_key=[REDACTED]");
    expect(secretModel?.diagnosis.rawDetails).toContain("Bearer [REDACTED]");
  });

  it("resolves cross-provider modelFallbackChains on mobile and skips rate-limited/auth-failed provider channels", () => {
    const codexMain = ProviderInstanceId.make("codex-main");
    const claudeBroken = ProviderInstanceId.make("claude-broken");
    const claudeReady = ProviderInstanceId.make("claude-ready");
    const geminiReady = ProviderInstanceId.make("gemini-ready");

    const providers: MobileFallbackProviderLike[] = [
      {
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
      },
      {
        instanceId: claudeBroken,
        driver: "claudeAgent",
        displayName: "Claude Broken",
        enabled: true,
        installed: true,
        status: "error",
        availability: "available",
        auth: { status: "authenticated" },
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
                  options: [{ id: "high" }],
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

    // Cross-provider configured chain resolves across providers and skips broken provider instances.
    const chainMatch = resolveMobileFallbackModelCandidate({
      currentModelSelection: {
        instanceId: codexMain,
        model: "gpt-6.2-sol",
        options: [
          { id: "effort", value: "high" },
          { id: "unsupported", value: "x" },
        ],
      },
      providers,
      modelFallbackChains: {
        "gpt-6.2-sol": ["claude-sonnet-4-6", "gpt-6.1-terra"],
      },
      failure: { errorMessage: "Selected model is at capacity" },
    });
    expect(chainMatch).toEqual({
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
    expect(formatMobileFallbackModelLabel(chainMatch, codexMain)).toBe(
      "Claude · Claude Sonnet 4.6",
    );

    // Rate-limit / quota failure skips same-provider gpt-6.1-terra and jumps to healthy backup provider.
    const rateLimited = resolveMobileFallbackModelCandidate({
      currentModelSelection: { instanceId: codexMain, model: "gpt-6.2-sol" },
      providers,
      modelFallbackChains: {
        "gpt-6.2-sol": ["gpt-6.1-terra", "gemini-2.5-pro"],
      },
      failure: {
        errorMessage: "HTTP 429 Too Many Requests: insufficient_quota",
        errorClass: "usage_limit",
      },
    });
    expect(rateLimited).toMatchObject({
      instanceId: geminiReady,
      model: "gemini-2.5-pro",
      label: "Gemini 2.5 Pro",
      providerLabel: "Gemini",
    });

    // When all other providers are unavailable, falls back to same-provider model.
    const sameProviderFallback = resolveMobileFallbackModelCandidate({
      currentModelSelection: { instanceId: codexMain, model: "gpt-6.2-sol" },
      providers: [providers[0]!, providers[1]!],
      modelFallbackChains: {
        "gpt-6.2-sol": ["claude-sonnet-4-6", "gpt-6.1-terra"],
      },
      failure: { errorMessage: "HTTP 429 Too Many Requests" },
    });
    expect(sameProviderFallback).toMatchObject({
      instanceId: codexMain,
      model: "gpt-6.1-terra",
      label: "GPT 6.1 Terra",
      providerLabel: "Codex",
    });
    expect(formatMobileFallbackModelLabel(sameProviderFallback, codexMain)).toBe("GPT 6.1 Terra");
  });

  it("preserves pure attachments, structured context, and attaches manualContinuationOfRunId when resumable on mobile", () => {
    const threadId = ThreadId.make("thread-mobile-1");
    const messageId = MessageId.make("msg-mobile-retry-1");
    const resumableRunId = RunId.make("run-mobile-failed-1");
    const modelSelection = {
      instanceId: ProviderInstanceId.make("claude-ready"),
      model: "claude-sonnet-4-6",
    };
    const imageAttachment: ChatAttachment = {
      type: "image",
      id: ChatAttachmentId.make("att_mobile_img_1"),
      name: "photo.jpg",
      mimeType: "image/jpeg",
      sizeBytes: 12_345,
    };
    const contextRecord = {
      kind: "file" as const,
      contextId: "ctx-mobile-1",
      path: "apps/mobile/src/custom/FailureDiagnosticCard.tsx",
    } as unknown as OrchestrationMessageContext["records"][number];
    const messageContext: OrchestrationMessageContext = {
      version: 1,
      records: [contextRecord],
    };

    // Walks continuation chain back past empty synthetic continuation message to real pure-image message.
    const retrySource = findMobileRetrySourceUserMessage(
      [
        {
          id: MessageId.make("u-1"),
          role: "user",
          text: "",
          attachments: [imageAttachment],
          context: messageContext,
        },
        {
          id: MessageId.make("u-2"),
          role: "user",
          text: "",
          attachments: [],
        },
      ],
      [
        { id: "run-1", status: "failed", ordinal: 1, userMessageId: MessageId.make("u-1") },
        {
          id: "run-2",
          status: "failed",
          ordinal: 2,
          userMessageId: MessageId.make("u-2"),
          manualContinuationOfRunId: "run-1",
        },
      ],
    );
    expect(retrySource?.id).toBe("u-1");

    // Non-resumable retry keeps pure attachment + context with empty text (no "Retry the previous step.").
    const nonResumablePayload = buildMobileFailureRetryTurnInput({
      threadId,
      messageId,
      modelSelection,
      runtimeMode: "full-access",
      interactionMode: "plan",
      resumableRunId: null,
      canResume: false,
      sourceUserMessage: retrySource,
      fallbackText: "Retry the previous step.",
    });
    expect(nonResumablePayload).toEqual({
      creationSource: "mobile",
      threadId,
      modelSelection,
      message: {
        messageId,
        role: "user",
        text: "",
        attachments: [imageAttachment],
        context: {
          version: 1,
          records: [contextRecord],
        },
      },
      runtimeMode: "full-access",
      interactionMode: "plan",
      dispatchMode: "start",
    });

    // Resumable switch-fallback-model attaches manualContinuationOfRunId so no duplicate user bubble is created.
    const resumablePayload = buildMobileFailureRetryTurnInput({
      threadId,
      messageId,
      modelSelection,
      runtimeMode: "full-access",
      interactionMode: "plan",
      resumableRunId,
      canResume: true,
      sourceUserMessage: retrySource,
      fallbackText: "Retry the previous step.",
    });
    expect(resumablePayload).toEqual({
      creationSource: "mobile",
      threadId,
      manualContinuationOfRunId: resumableRunId,
      modelSelection,
      message: {
        messageId,
        role: "user",
        text: "",
        attachments: [],
      },
      runtimeMode: "full-access",
      interactionMode: "plan",
      dispatchMode: "start",
    });
  });
});
