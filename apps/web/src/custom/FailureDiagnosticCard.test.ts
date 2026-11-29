import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  FailureDiagnosticCard,
  extractLatestThreadFailure,
  resolveWebFailureDiagnosticViewModel,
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
});
