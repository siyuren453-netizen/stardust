import { describe, expect, it } from "vite-plus/test";

import {
  EN_FAILURE_ACTION_LABELS,
  EN_FAILURE_CATEGORY_LABELS,
  EN_FAILURE_DIAGNOSTIC_UI_COPY,
  FAILURE_ACTION_LABELS,
  FAILURE_CATEGORY_LABELS,
  diagnoseThreadFailure,
  formatFallbackModelSuggestionHint,
  getFailureActionLabels,
  getFailureCategoryLabels,
  getFailureDiagnosticUiCopy,
  redactFailureDetails,
  resolveFailureDiagnosticLocale,
  type ThreadFailureCategory,
} from "./failureDiagnostics.ts";

const CJK_RE = /[\u4e00-\u9fff]/;

describe("diagnoseThreadFailure", () => {
  it("returns null when message, class, and code are all absent or blank", () => {
    expect(diagnoseThreadFailure({})).toBeNull();
    expect(
      diagnoseThreadFailure({
        errorMessage: "   \n\t  ",
        errorClass: "",
        errorCode: null,
      }),
    ).toBeNull();
  });

  it.each<[string, Parameters<typeof diagnoseThreadFailure>[0], ThreadFailureCategory, string]>([
    [
      "context overflow via context_length_exceeded code",
      {
        errorCode: "context_length_exceeded",
        errorMessage: "This model's maximum context length is 200000 tokens.",
      },
      "context_overflow",
      "当前会话上下文已超限",
    ],
    [
      "context overflow via prompt is too long",
      {
        errorMessage: "API error 400: prompt is too long: 215400 tokens > 200000 maximum",
      },
      "context_overflow",
      "当前会话上下文已超限",
    ],
    [
      "context overflow via Chinese context window error",
      {
        errorMessage: "请求失败：上下文窗口已满，无法继续发送",
      },
      "context_overflow",
      "当前会话上下文已超限",
    ],
    [
      "auth expired via auth class & 401/invalid_credential",
      {
        errorClass: "auth",
        errorCode: "invalid_credential",
        errorMessage: "401 Unauthorized: not logged in",
      },
      "auth_expired",
      "账号登录已过期或凭证无效",
    ],
    [
      "auth expired via invalid_api_key",
      {
        errorMessage: JSON.stringify({
          error: { message: "Incorrect API key provided", code: "invalid_api_key" },
        }),
      },
      "auth_expired",
      "账号登录已过期或凭证无效",
    ],
    [
      "auth expired via session/token expired",
      {
        errorMessage: "OAuth access token has expired; please sign in again",
      },
      "auth_expired",
      "账号登录已过期或凭证无效",
    ],
    [
      "model capacity via usage_limit class",
      { errorClass: "usage_limit", errorMessage: "Limit reached for this window" },
      "model_capacity",
      "当前模型繁忙或额度受限",
    ],
    [
      "model capacity via Selected model is at capacity",
      { errorClass: "provider_error", errorMessage: "Selected model is at capacity" },
      "model_capacity",
      "当前模型繁忙或额度受限",
    ],
    [
      "model capacity via HTTP 429 & rate limit",
      { errorMessage: "HTTP 429 Too Many Requests: rate limit exceeded, cooldown 30s" },
      "model_capacity",
      "当前模型繁忙或额度受限",
    ],
    [
      "model capacity via JSON wrapped quota payload",
      {
        errorMessage: JSON.stringify({
          error: { message: "Overloaded: insufficient quota", code: "rate_limit_exceeded" },
        }),
      },
      "model_capacity",
      "当前模型繁忙或额度受限",
    ],
    [
      "network/proxy via ECONNRESET",
      { errorMessage: "fetch failed: read ECONNRESET via proxy http://127.0.0.1:7890" },
      "network_proxy",
      "网络或代理连接不稳定",
    ],
    [
      "network/proxy via transport_error class",
      { errorClass: "transport_error", errorMessage: "Stream disconnected unexpectedly" },
      "network_proxy",
      "网络或代理连接不稳定",
    ],
    [
      "network/proxy via TLS/502/ETIMEDOUT",
      { errorMessage: "502 Bad Gateway: TLS handshake timed out (ETIMEDOUT)" },
      "network_proxy",
      "网络或代理连接不稳定",
    ],
    [
      "permission blocked via EPERM",
      { errorMessage: "Error: EPERM: operation not permitted, open '/etc/hosts'" },
      "permission_blocked",
      "权限不足或审批受阻",
    ],
    [
      "permission blocked via 403 Forbidden",
      { errorMessage: "HTTP 403 Forbidden: scope required for repository write" },
      "permission_blocked",
      "权限不足或审批受阻",
    ],
    [
      "permission blocked via approval declined / sandbox",
      { errorMessage: "Tool call blocked by sandbox: approval declined by user" },
      "permission_blocked",
      "权限不足或审批受阻",
    ],
    [
      "missing dependency via spawn ENOENT",
      { errorMessage: "Error: spawn pnpm ENOENT" },
      "missing_dependency",
      "缺少依赖包或本机命令",
    ],
    [
      "missing dependency via Windows command recognition error",
      { errorMessage: "'rg' is not recognized as an internal or external command" },
      "missing_dependency",
      "缺少依赖包或本机命令",
    ],
    [
      "missing dependency via Cannot find module / ModuleNotFoundError",
      { errorMessage: "Cannot find module '@t3tools/shared/nonexistent'" },
      "missing_dependency",
      "缺少依赖包或本机命令",
    ],
    [
      "build or test failed via TypeScript error",
      { errorMessage: "src/app.ts(12,5): error TS2322: Type 'string' is not assignable to number" },
      "build_or_test_failed",
      "构建或测试检查未通过",
    ],
    [
      "build or test failed via vitest FAIL / AssertionError",
      { errorMessage: "FAIL src/foo.test.ts\nAssertionError: expected 1 to be 2" },
      "build_or_test_failed",
      "构建或测试检查未通过",
    ],
    [
      "build or test failed via pnpm ERR! / exited with code",
      { errorMessage: "pnpm ERR! Command failed and exited with code 1" },
      "build_or_test_failed",
      "构建或测试检查未通过",
    ],
    [
      "git conflict via CONFLICT (",
      {
        errorMessage:
          "Auto-merging src/index.ts\nCONFLICT (content): Merge conflict in src/index.ts",
      },
      "git_conflict",
      "Git 工作区存在冲突或锁定",
    ],
    [
      "git conflict via index.lock / cannot lock ref / working tree",
      {
        errorMessage:
          "fatal: Unable to create '.git/index.lock': File exists. Working tree is dirty.",
      },
      "git_conflict",
      "Git 工作区存在冲突或锁定",
    ],
    [
      "git conflict via diverged / rebase",
      {
        errorMessage: "Your branch and 'origin/main' have diverged; interactive rebase in progress",
      },
      "git_conflict",
      "Git 工作区存在冲突或锁定",
    ],
    [
      "unknown fallback with cleaned excerpt",
      {
        errorClass: "provider_error",
        errorMessage:
          "Provider Error: Error: Unexpected binary frame header mismatch\n    at Socket.onData (node:internal/net:42:11)\n    at processTicks (node:internal/process:88:5)",
      },
      "unknown",
      "执行过程遇到意外中断",
    ],
  ])("classifies %s into %s", (_label, input, expectedCategory, expectedTitle) => {
    const diagnosis = diagnoseThreadFailure(input);
    expect(diagnosis).not.toBeNull();
    expect(diagnosis?.category).toBe(expectedCategory);
    expect(diagnosis?.title).toBe(expectedTitle);
    expect(diagnosis?.summary.length).toBeGreaterThan(0);
    expect(diagnosis?.suggestion.length).toBeGreaterThan(0);
  });

  it("guides users to /compact or new thread handoff for context_overflow", () => {
    const zh = diagnoseThreadFailure({
      errorMessage: "maximum context length exceeded (210000 tokens)",
    });
    expect(zh?.category).toBe("context_overflow");
    expect(zh?.severity).toBe("warning");
    expect(zh?.suggestion).toContain("/compact");
    expect(zh?.suggestion).toContain("新会话");

    const en = diagnoseThreadFailure({
      locale: "en-US",
      errorMessage: "maximum context length exceeded (210000 tokens)",
    });
    expect(en?.category).toBe("context_overflow");
    expect(en?.suggestion).toContain("/compact");
    expect(en?.suggestion).toContain("new thread");
    expect(en?.title).not.toMatch(CJK_RE);
    expect(en?.summary).not.toMatch(CJK_RE);
    expect(en?.suggestion).not.toMatch(CJK_RE);
  });

  it("emits zero hardcoded Chinese strings across all categories and helpers in English locale", () => {
    expect(resolveFailureDiagnosticLocale("en")).toBe("en");
    expect(resolveFailureDiagnosticLocale("en-US")).toBe("en");
    expect(resolveFailureDiagnosticLocale("zh-CN")).toBe("zh");
    expect(resolveFailureDiagnosticLocale(undefined)).toBe("zh");

    const samples: ReadonlyArray<Parameters<typeof diagnoseThreadFailure>[0]> = [
      { errorMessage: "prompt is too long: exceeded context window" },
      { errorMessage: "401 Unauthorized: invalid_api_key" },
      { errorMessage: "HTTP 429 rate limit exceeded" },
      { errorMessage: "fetch failed: ECONNRESET" },
      { errorMessage: "EPERM: operation not permitted" },
      { errorMessage: "spawn pnpm ENOENT" },
      { errorMessage: "error TS2322: Type mismatch" },
      { errorMessage: "CONFLICT (content): Merge conflict" },
      { errorMessage: "Unexpected binary frame mismatch" },
      { errorCode: "E_WEIRD" },
    ];

    for (const sample of samples) {
      const result = diagnoseThreadFailure({ ...sample, locale: "en" });
      expect(result).not.toBeNull();
      expect(result?.title).not.toMatch(CJK_RE);
      expect(result?.summary).not.toMatch(CJK_RE);
      expect(result?.suggestion).not.toMatch(CJK_RE);
      for (const action of result?.actions ?? []) {
        expect(action.label).not.toMatch(CJK_RE);
      }
    }

    const enCategories = getFailureCategoryLabels("en-GB");
    expect(enCategories).toBe(EN_FAILURE_CATEGORY_LABELS);
    for (const label of Object.values(enCategories)) {
      expect(label).not.toMatch(CJK_RE);
    }

    const enActions = getFailureActionLabels("en");
    expect(enActions).toBe(EN_FAILURE_ACTION_LABELS);
    for (const label of Object.values(enActions)) {
      expect(label).not.toMatch(CJK_RE);
    }

    const enUi = getFailureDiagnosticUiCopy("en");
    expect(enUi).toBe(EN_FAILURE_DIAGNOSTIC_UI_COPY);
    for (const label of Object.values(enUi)) {
      expect(label).not.toMatch(CJK_RE);
    }

    const enHint = formatFallbackModelSuggestionHint("Claude Sonnet", "en-US");
    expect(enHint).toBe(" (Fallback model: Claude Sonnet)");
    expect(enHint).not.toMatch(CJK_RE);

    expect(formatFallbackModelSuggestionHint("Claude Sonnet", "zh-CN")).toBe(
      "（备用模型：Claude Sonnet）",
    );
    expect(FAILURE_CATEGORY_LABELS.context_overflow).toBe("上下文超限");
    expect(FAILURE_CATEGORY_LABELS.auth_expired).toBe("登录认证");
  });

  it("disambiguates overlapping error signals using root-cause priority", () => {
    // Context overflow must win over generic capacity/limit words.
    const contextOverLimit = diagnoseThreadFailure({
      errorMessage: "Request reached your context window limit: maximum context length exceeded",
    });
    expect(contextOverLimit?.category).toBe("context_overflow");

    // Provider error wrapping a capacity message must become model_capacity, not unknown or network_proxy.
    const capacityOver503 = diagnoseThreadFailure({
      errorClass: "provider_error",
      errorMessage: "HTTP 503 Service Unavailable: Selected model is at capacity",
    });
    expect(capacityOver503?.category).toBe("model_capacity");
    expect(capacityOver503?.severity).toBe("warning");

    // 401 unauthorized must route to auth_expired, distinct from permission_blocked.
    const authOverPermission = diagnoseThreadFailure({
      errorMessage: "HTTP 401 Unauthorized: permission denied due to expired token",
    });
    expect(authOverPermission?.category).toBe("auth_expired");

    // Command exited with code 1 caused by EPERM must become permission_blocked, not build_or_test_failed.
    const epermWrapped = diagnoseThreadFailure({
      errorMessage:
        "Command exited with code 1: EPERM: operation not permitted on target directory",
    });
    expect(epermWrapped?.category).toBe("permission_blocked");
    expect(epermWrapped?.severity).toBe("danger");

    // Command exited with code 1 caused by spawn ENOENT must become missing_dependency.
    const enoentWrapped = diagnoseThreadFailure({
      errorMessage: "Command exited with code 127: spawn python3 ENOENT",
    });
    expect(enoentWrapped?.category).toBe("missing_dependency");

    // Command exited with code 1 caused by git merge conflict must become git_conflict.
    const gitWrapped = diagnoseThreadFailure({
      errorMessage: "git pull exited with code 1: error: You have unmerged paths (merge conflict)",
    });
    expect(gitWrapped?.category).toBe("git_conflict");

    // Lowercase prose "fail to" does not falsely trigger the test runner `FAIL ` rule.
    const genericProse = diagnoseThreadFailure({
      errorMessage: "The widget will fail gracefully when payload is malformed.",
    });
    expect(genericProse?.category).toBe("unknown");
  });

  it("filters actions by capability flags and promotes the first available action to primary", () => {
    const fullCapacity = diagnoseThreadFailure({
      errorMessage: "Selected model is at capacity",
      hasFallbackModel: true,
      canRetry: true,
    });
    expect(fullCapacity?.actions).toEqual([
      {
        kind: "switch_fallback_model",
        label: FAILURE_ACTION_LABELS.switch_fallback_model,
        primary: true,
      },
      {
        kind: "retry",
        label: FAILURE_ACTION_LABELS.retry,
        primary: false,
      },
    ]);

    const noFallbackCapacity = diagnoseThreadFailure({
      errorMessage: "Selected model is at capacity",
      hasFallbackModel: false,
      canRetry: true,
    });
    expect(noFallbackCapacity?.actions).toEqual([
      {
        kind: "retry",
        label: FAILURE_ACTION_LABELS.retry,
        primary: true,
      },
    ]);

    const permissionWithoutAdjust = diagnoseThreadFailure({
      errorMessage: "EACCES: permission denied",
      canAdjustPermissions: false,
      hasLogs: true,
      canRetry: true,
    });
    expect(permissionWithoutAdjust?.actions).toEqual([
      { kind: "inspect_logs", label: "查看日志", primary: true },
      { kind: "retry", label: "重新运行", primary: false },
    ]);

    const gitWithoutCheckpoint = diagnoseThreadFailure({
      errorMessage: "CONFLICT (content): Merge conflict in README.md",
      canRestoreCheckpoint: false,
      hasLogs: true,
    });
    expect(gitWithoutCheckpoint?.actions).toEqual([
      { kind: "inspect_logs", label: "查看日志", primary: true },
    ]);

    const buildAllDisabled = diagnoseThreadFailure({
      errorMessage: "error TS2304: Cannot find name 'Foo'",
      canRetry: false,
      canRestoreCheckpoint: false,
      hasLogs: false,
    });
    expect(buildAllDisabled?.actions).toEqual([]);
  });

  it("cleans stack traces and duplicate prefixes in unknown summaries without generic filler", () => {
    const diagnosis = diagnoseThreadFailure({
      errorMessage:
        "Error: Run failed: Internal error: SQLite disk image is malformed\n    at Database.exec (/app/db.ts:12:3)\n    at run (/app/index.ts:99:1)",
    });
    expect(diagnosis?.category).toBe("unknown");
    expect(diagnosis?.summary).toContain("SQLite disk image is malformed");
    expect(diagnosis?.summary).not.toContain("at Database.exec");
    expect(diagnosis?.summary).not.toBe("任务失败");
    expect(diagnosis?.actions.map((action) => action.kind)).toEqual(["retry", "inspect_logs"]);
  });

  it("redacts Bearer tokens, API keys, passwords, and provider secret prefixes from rawDetails and summaries", () => {
    const leakyError = [
      "Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.secretpayload.sig",
      "Request URL: https://api.example.com/v1/chat?api_key=my_super_secret_key_123&token=tok_987654321",
      'Payload: {"api_key": "json-secret-value", "refresh_token": "rt_secret_xyz", "password": "p@ssword!"}',
      "Inline keys: sk-proj-abc1234567890xyz ghp_1234567890abcdef1234567890abcdef",
    ].join("\n");

    const redacted = redactFailureDetails(leakyError);
    expect(redacted).not.toContain("eyJhbGciOi");
    expect(redacted).not.toContain("my_super_secret_key_123");
    expect(redacted).not.toContain("tok_987654321");
    expect(redacted).not.toContain("json-secret-value");
    expect(redacted).not.toContain("rt_secret_xyz");
    expect(redacted).not.toContain("p@ssword!");
    expect(redacted).not.toContain("sk-proj-abc1234567890xyz");
    expect(redacted).not.toContain("ghp_1234567890abcdef1234567890abcdef");
    expect(redacted).toContain("Authorization: Bearer [REDACTED]");
    expect(redacted).toContain("api_key=[REDACTED]");
    expect(redacted).toContain("token=[REDACTED]");

    const diagnosis = diagnoseThreadFailure({ errorMessage: leakyError });
    expect(diagnosis).not.toBeNull();
    expect(diagnosis?.rawDetails).not.toContain("my_super_secret_key_123");
    expect(diagnosis?.rawDetails).not.toContain("sk-proj-abc1234567890xyz");
    expect(diagnosis?.summary).not.toContain("eyJhbGciOi");
  });
});
