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
  extractMobileThreadFailure,
  resolveMobileFailureActionIcon,
  resolveMobileFailureCardViewModel,
  resolveMobileFailureSymbol,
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

  it("maps all 7 failure categories and 5 action kinds to valid mobile SF/Tabler symbols", () => {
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
});
