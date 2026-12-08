import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const nativeMocks = vi.hoisted(() => ({
  executeAction: vi.fn(),
  getDiagnostics: vi.fn(),
}));

vi.mock("../../native/phoneControl", () => ({
  isNativePhoneControlModuleAvailable: () => true,
  openAndroidAccessibilitySettings: async () => true,
  getNativePhoneControlDiagnostics: nativeMocks.getDiagnostics,
  executeNativePhoneControlAction: nativeMocks.executeAction,
}));

import {
  __resetPhoneControlCallbacksForTests,
  handlePhoneControlDeepLink,
  registerShortcutCallback,
} from "./phoneControlCallbacks";
import {
  MAX_PHONE_CONTROL_HISTORY_ENTRIES,
  __resetPhoneControlExecutorForTests,
  clearPhoneControlActionHistory,
  executePhoneControlCommand,
  getPhoneControlActionHistory,
} from "./phoneControlExecutor";
import {
  __resetPhoneControlGuardForTests,
  classifyPhoneControlRisk,
  getPendingPhoneControlApprovals,
  inspectUiTreeForAction,
  needsUserApproval,
  requestPhoneControlApproval,
  resolvePhoneControlApproval,
} from "./phoneControlGuard";
import {
  __resetPhoneControlSettingsForTests,
  clearPhoneControlEmergencyStop,
  triggerPhoneControlEmergencyStop,
  updatePhoneControlSettings,
} from "./phoneControlSettings";

afterEach(() => {
  vi.useRealTimers();
  __resetPhoneControlGuardForTests();
  __resetPhoneControlExecutorForTests();
  __resetPhoneControlCallbacksForTests();
  __resetPhoneControlSettingsForTests();
  nativeMocks.executeAction.mockReset();
  nativeMocks.getDiagnostics.mockReset();
});

describe("classifyPhoneControlRisk", () => {
  it("treats read-only actions as read risk regardless of context", () => {
    expect(classifyPhoneControlRisk({ action: "ui_tree" })).toBe("read");
    expect(classifyPhoneControlRisk({ action: "screenshot" })).toBe("read");
    expect(classifyPhoneControlRisk({ action: "list_apps", query: "支付宝" })).toBe("read");
    expect(classifyPhoneControlRisk({ action: "diagnostics" }, { reason: "检查支付页面" })).toBe(
      "read",
    );
  });

  it("treats verified ordinary interactive actions as interactive risk", () => {
    expect(classifyPhoneControlRisk({ action: "tap", x: 120, y: 340, label: "下一步" })).toBe(
      "interactive",
    );
    expect(
      classifyPhoneControlRisk({
        action: "swipe",
        x1: 200,
        y1: 800,
        x2: 200,
        y2: 200,
        durationMs: 300,
      }),
    ).toBe("interactive");
    expect(classifyPhoneControlRisk({ action: "type", text: "今天天气不错" })).toBe("interactive");
    expect(classifyPhoneControlRisk({ action: "keyevent", key: "home" })).toBe("interactive");
  });

  it("elevates payment, deletion, settings, password, OTP, lock, enter, open_app, ios_shortcut, and unverified screen targets to sensitive risk", () => {
    expect(
      classifyPhoneControlRisk({ action: "tap", x: 500, y: 900, label: "确认支付 ¥99.00" }),
    ).toBe("sensitive");
    expect(
      classifyPhoneControlRisk(
        { action: "tap", x: 300, y: 400 },
        { reason: "Transfer funds to bank account" },
      ),
    ).toBe("sensitive");
    expect(classifyPhoneControlRisk({ action: "open_app", target: "com.android.chrome" })).toBe(
      "sensitive",
    );
    expect(classifyPhoneControlRisk({ action: "ios_shortcut", name: "记录今日待办" })).toBe(
      "sensitive",
    );
    expect(classifyPhoneControlRisk({ action: "keyevent", key: "lock" })).toBe("sensitive");
    expect(classifyPhoneControlRisk({ action: "keyevent", key: "enter" })).toBe("sensitive");
    expect(
      classifyPhoneControlRisk(
        { action: "type", text: "482910", nodeId: "sms_code_input" },
        { reason: "填写登录验证码" },
      ),
    ).toBe("sensitive");
    expect(
      classifyPhoneControlRisk(
        { action: "tap", x: 100, y: 100 },
        { screen: { verified: false, matchedTexts: [] } },
      ),
    ).toBe("sensitive");
  });
});

describe("on-device UI tree verification under sensitive guard mode (P0)", () => {
  it("inspects real foreground UI tree and forces approval when unlabeled tap hits a payment button", async () => {
    nativeMocks.executeAction.mockImplementation(async (payload: { readonly action: string }) => {
      if (payload.action === "ui_tree") {
        return {
          ok: true,
          data: {
            packageName: "com.eg.android.alipaygphone",
            nodes: [
              {
                id: "n_root",
                parentId: null,
                depth: 0,
                packageName: "com.eg.android.alipaygphone",
                bounds: { x: 0, y: 0, width: 1080, height: 2400 },
                clickable: false,
                editable: false,
                scrollable: false,
                focused: false,
              },
              {
                id: "n_pay",
                parentId: "n_root",
                depth: 2,
                packageName: "com.eg.android.alipaygphone",
                text: "立即付款 ¥199",
                bounds: { x: 400, y: 860, width: 280, height: 100 },
                clickable: true,
                editable: false,
                scrollable: false,
                focused: false,
              },
            ],
          },
        };
      }
      return { ok: true, data: { tapped: true } };
    });

    const execPromise = executePhoneControlCommand({
      payload: { action: "tap", x: 500, y: 900 },
      callerLabel: "手机本机智能体",
    });

    await vi.waitFor(() => {
      expect(getPendingPhoneControlApprovals()).toHaveLength(1);
    });

    const pending = getPendingPhoneControlApprovals()[0]!;
    expect(pending.risk).toBe("sensitive");
    expect(pending.foregroundApp).toBe("com.eg.android.alipaygphone");
    expect(pending.verifiedTarget).toContain("立即付款");

    resolvePhoneControlApproval(pending.id, "denied");
    const response = await execPromise;
    expect(response.ok).toBe(false);
    expect(response.errorCode).toBe("USER_DENIED");
    expect(nativeMocks.executeAction).toHaveBeenCalledTimes(1);
  });

  it("forces approval when UI tree inspection fails or cannot verify the tap target", async () => {
    nativeMocks.executeAction.mockResolvedValueOnce({
      ok: false,
      errorCode: "WDA_UNREACHABLE",
      errorMessage: "WDA unavailable",
    });

    const execPromise = executePhoneControlCommand({
      payload: { action: "tap", x: 50, y: 60 },
      callerLabel: "电脑端微光",
    });

    await vi.waitFor(() => {
      expect(getPendingPhoneControlApprovals()).toHaveLength(1);
    });
    const pending = getPendingPhoneControlApprovals()[0]!;
    expect(pending.verificationWarning).toBeTruthy();

    resolvePhoneControlApproval(pending.id, "denied");
    const response = await execPromise;
    expect(response.ok).toBe(false);
    expect(response.errorCode).toBe("USER_DENIED");
  });

  it("allows verified non-sensitive UI tap without prompting under sensitive mode", async () => {
    nativeMocks.executeAction.mockImplementation(async (payload: { readonly action: string }) => {
      if (payload.action === "ui_tree") {
        return {
          ok: true,
          data: {
            packageName: "com.example.notes",
            nodes: [
              {
                id: "n_new",
                parentId: null,
                depth: 1,
                packageName: "com.example.notes",
                text: "新建笔记",
                bounds: { x: 100, y: 100, width: 200, height: 80 },
                clickable: true,
                editable: false,
                scrollable: false,
                focused: false,
              },
            ],
          },
        };
      }
      return { ok: true, data: { tapped: true } };
    });

    const response = await executePhoneControlCommand({
      payload: { action: "tap", x: 150, y: 140 },
      callerLabel: "手机本机智能体",
    });
    expect(response.ok).toBe(true);
    expect(response.approvalStatus).toBe("not_required");
    expect(getPendingPhoneControlApprovals()).toHaveLength(0);
  });

  it("detects password-masked input fields as sensitive during type inspection", () => {
    const verification = inspectUiTreeForAction(
      { action: "type", text: "my-secret" },
      {
        packageName: "com.example.app",
        nodes: [
          {
            id: "pwd_input",
            parentId: null,
            depth: 1,
            text: "",
            bounds: { x: 0, y: 0, width: 300, height: 60 },
            clickable: true,
            editable: true,
            scrollable: false,
            focused: true,
            passwordMasked: true,
          },
        ],
      },
    );
    expect(verification.hasPasswordField).toBe(true);
    expect(
      classifyPhoneControlRisk({ action: "type", text: "abc" }, { screen: verification }),
    ).toBe("sensitive");
  });

  it("refuses to fall back to a focused input when an explicit nodeId is no longer present in the UI tree", () => {
    const verification = inspectUiTreeForAction(
      { action: "type", text: "hello", nodeId: "w0.2.1" },
      {
        activePackage: "com.example.chat",
        nodes: [
          {
            id: "w0.9.0",
            parentId: null,
            depth: 1,
            text: "另一处输入框",
            bounds: { x: 0, y: 0, width: 300, height: 60 },
            clickable: true,
            editable: true,
            scrollable: false,
            focused: true,
          },
        ],
      },
    );

    expect(verification.verified).toBe(false);
    expect(verification.foregroundPackage).toBe("com.example.chat");
    expect(verification.verificationFailureReason).toContain("重新读取屏幕");
    expect(
      classifyPhoneControlRisk(
        { action: "type", text: "hello", nodeId: "w0.2.1" },
        { screen: verification },
      ),
    ).toBe("sensitive");
  });

  it("recognizes Android activePackage on UI tree snapshots for financial app protection", () => {
    const verification = inspectUiTreeForAction(
      { action: "tap", x: 120, y: 120 },
      {
        activePackage: "com.eg.android.alipaygphone",
        nodes: [
          {
            id: "w0.1",
            parentId: null,
            depth: 1,
            text: "确认",
            bounds: { x: 80, y: 80, width: 100, height: 80 },
            clickable: true,
            editable: false,
            scrollable: false,
            focused: false,
          },
        ],
      },
    );

    expect(verification.foregroundPackage).toBe("com.eg.android.alipaygphone");
    expect(
      classifyPhoneControlRisk({ action: "tap", x: 120, y: 120 }, { screen: verification }),
    ).toBe("sensitive");
  });
});

describe("on-device serial execution queue and privacy-safe action history", () => {
  it("serializes concurrent commands on the same device without overlapping native calls", async () => {
    updatePhoneControlSettings({ guardMode: "trusted" });
    const events: string[] = [];
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    nativeMocks.executeAction.mockImplementation(async (payload: { readonly label?: string }) => {
      events.push(`start:${payload.label ?? "unknown"}`);
      if (payload.label === "first") {
        await firstGate;
      }
      events.push(`end:${payload.label ?? "unknown"}`);
      return { ok: true, data: { label: payload.label } };
    });

    const first = executePhoneControlCommand({
      payload: { action: "tap", x: 10, y: 20, label: "first" },
      callerLabel: "手机本机智能体",
    });
    const second = executePhoneControlCommand({
      payload: { action: "tap", x: 30, y: 40, label: "second" },
      callerLabel: "手机本机智能体",
    });

    await vi.waitFor(() => {
      expect(events).toEqual(["start:first"]);
    });

    releaseFirst();
    const [firstResult, secondResult] = await Promise.all([first, second]);
    expect(firstResult.ok).toBe(true);
    expect(secondResult.ok).toBe(true);
    expect(events).toEqual(["start:first", "end:first", "start:second", "end:second"]);
  });

  it("keeps at most 20 recent history entries in memory and never records typed text, passwords, or screen contents", async () => {
    updatePhoneControlSettings({ guardMode: "trusted" });
    nativeMocks.executeAction.mockResolvedValue({
      ok: true,
      data: {
        nodes: [{ id: "n1", text: "SENSITIVE_SCREEN_BODY" }],
        base64: "SECRET_IMAGE_DATA",
      },
    });

    await executePhoneControlCommand({
      payload: { action: "type", text: "MySuperSecretPassword123!" },
      callerLabel: "手机本机智能体",
    });
    await executePhoneControlCommand({
      payload: {
        action: "ios_shortcut",
        name: "发送通知",
        inputText: "秘密验证码 998877",
        waitForCallback: false,
      },
      callerLabel: "手机本机智能体",
    });
    await executePhoneControlCommand({
      payload: { action: "ui_tree" },
      callerLabel: "手机本机智能体",
    });

    const initialHistory = getPhoneControlActionHistory();
    expect(initialHistory).toHaveLength(3);
    const serialized = JSON.stringify(initialHistory);
    expect(serialized).not.toContain("MySuperSecretPassword123!");
    expect(serialized).not.toContain("998877");
    expect(serialized).not.toContain("SENSITIVE_SCREEN_BODY");
    expect(serialized).not.toContain("SECRET_IMAGE_DATA");
    expect(initialHistory[1]?.target).toBe("发送通知");

    for (let i = 0; i < MAX_PHONE_CONTROL_HISTORY_ENTRIES + 5; i += 1) {
      await executePhoneControlCommand({
        payload: { action: "open_app", target: `App-${i}` },
        callerLabel: "手机本机智能体",
      });
    }

    const capped = getPhoneControlActionHistory();
    expect(capped).toHaveLength(MAX_PHONE_CONTROL_HISTORY_ENTRIES);
    expect(capped[0]?.target).toBe(`App-${MAX_PHONE_CONTROL_HISTORY_ENTRIES + 4}`);

    clearPhoneControlActionHistory();
    expect(getPhoneControlActionHistory()).toHaveLength(0);
  });
});

describe("approval cancellation, timeout, remote toggle revocation, and shortcut options (P0/P1)", () => {
  it("revokes pending remote approval immediately when remoteControlEnabled turns off", async () => {
    vi.useFakeTimers();
    const fixedNow = 1_700_000_000_000;
    vi.setSystemTime(fixedNow);
    updatePhoneControlSettings({ remoteControlEnabled: true, guardMode: "always" });
    nativeMocks.executeAction.mockResolvedValue({ ok: true });

    const execPromise = executePhoneControlCommand({
      source: "remote",
      payload: { action: "tap", x: 10, y: 20, label: "按钮" },
      callerLabel: "电脑端微光",
      deadlineMs: fixedNow + 30_000,
    });

    await Promise.resolve();
    expect(getPendingPhoneControlApprovals()).toHaveLength(1);

    updatePhoneControlSettings({ remoteControlEnabled: false });

    const response = await execPromise;
    expect(response.ok).toBe(false);
    expect(response.errorCode).toBe("REMOTE_DISABLED");
    expect(getPendingPhoneControlApprovals()).toHaveLength(0);
    expect(nativeMocks.executeAction).not.toHaveBeenCalled();
  });

  it("revokes pending approval immediately when AbortSignal fires", async () => {
    updatePhoneControlSettings({ guardMode: "always" });
    const controller = new AbortController();

    const execPromise = executePhoneControlCommand({
      source: "local",
      payload: { action: "tap", x: 10, y: 20, label: "按钮" },
      callerLabel: "手机本机智能体",
      signal: controller.signal,
    });

    await vi.waitFor(() => {
      expect(getPendingPhoneControlApprovals()).toHaveLength(1);
    });

    controller.abort();

    const response = await execPromise;
    expect(response.ok).toBe(false);
    expect(response.errorCode).toBe("CANCELLED");
    expect(getPendingPhoneControlApprovals()).toHaveLength(0);
    expect(nativeMocks.executeAction).not.toHaveBeenCalled();
  });

  it("expires pending approval once deadlineMs passes", async () => {
    vi.useFakeTimers();
    const fixedNow = 1_700_000_000_000;
    vi.setSystemTime(fixedNow);
    updatePhoneControlSettings({ guardMode: "always" });

    const execPromise = executePhoneControlCommand({
      source: "local",
      payload: { action: "tap", x: 10, y: 20, label: "按钮" },
      callerLabel: "手机本机智能体",
      deadlineMs: fixedNow + 25,
    });

    await Promise.resolve();
    expect(getPendingPhoneControlApprovals()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(30);

    const response = await execPromise;
    expect(response.ok).toBe(false);
    expect(response.errorCode).toBe("TIMEOUT");
    expect(getPendingPhoneControlApprovals()).toHaveLength(0);
    expect(nativeMocks.executeAction).not.toHaveBeenCalled();
  });

  it("passes waitForCallback=true and callbackScheme when running ios_shortcut", async () => {
    updatePhoneControlSettings({ guardMode: "trusted" });
    nativeMocks.executeAction.mockImplementation(
      async (
        _payload: unknown,
        options?: { readonly callbackRequestId?: string; readonly callbackScheme?: string },
      ) => {
        if (options?.callbackRequestId) {
          queueMicrotask(() => {
            handlePhoneControlDeepLink(
              `${options.callbackScheme ?? "glimmer"}://phone-control/callback?requestId=${options.callbackRequestId}&status=success&result=ok`,
            );
          });
        }
        return { ok: true, data: { launched: true } };
      },
    );

    const response = await executePhoneControlCommand({
      requestId: "req_sc_scheme",
      payload: { action: "ios_shortcut", name: "测试快捷指令" },
      callerLabel: "手机本机智能体",
    });

    expect(response.ok).toBe(true);
    expect(nativeMocks.executeAction).toHaveBeenCalledWith(
      expect.objectContaining({ action: "ios_shortcut", waitForCallback: true }),
      expect.objectContaining({
        callbackRequestId: "req_sc_scheme",
        callbackScheme: expect.any(String),
      }),
    );
  });
});

describe("needsUserApproval", () => {
  it("applies always, sensitive, and trusted guard modes consistently", () => {
    expect(needsUserApproval("read", "always")).toBe(false);
    expect(needsUserApproval("interactive", "always")).toBe(true);
    expect(needsUserApproval("sensitive", "always")).toBe(true);

    expect(needsUserApproval("read", "sensitive")).toBe(false);
    expect(needsUserApproval("interactive", "sensitive")).toBe(false);
    expect(needsUserApproval("sensitive", "sensitive")).toBe(true);

    expect(needsUserApproval("read", "trusted")).toBe(false);
    expect(needsUserApproval("interactive", "trusted")).toBe(false);
    expect(needsUserApproval("sensitive", "trusted")).toBe(false);
  });
});

describe("phone control approval queue and emergency stop", () => {
  it("queues approval requests and resolves them when user approves or denies", async () => {
    const firstPromise = requestPhoneControlApproval({
      callerLabel: "手机本机智能体",
      payload: { action: "tap", x: 100, y: 200, label: "确认支付" },
      risk: "sensitive",
      reason: "完成订单付款",
    });
    const secondPromise = requestPhoneControlApproval({
      callerLabel: "电脑端微光",
      payload: { action: "open_app", target: "com.android.settings" },
      risk: "sensitive",
    });

    const pending = getPendingPhoneControlApprovals();
    expect(pending).toHaveLength(2);
    expect(pending[0]?.summary).toContain("确认支付");
    expect(pending[0]?.reason).toBe("完成订单付款");

    expect(resolvePhoneControlApproval(pending[0]!.id, "approved")).toBe(true);
    expect(resolvePhoneControlApproval(pending[1]!.id, "denied")).toBe(true);

    await expect(firstPromise).resolves.toBe("approved");
    await expect(secondPromise).resolves.toBe("denied");
    expect(getPendingPhoneControlApprovals()).toHaveLength(0);
  });

  it("immediately denies all pending and new approvals when emergency stop is triggered", async () => {
    const pendingPromise = requestPhoneControlApproval({
      callerLabel: "电脑端微光",
      payload: { action: "type", text: "123456" },
      risk: "sensitive",
    });
    expect(getPendingPhoneControlApprovals()).toHaveLength(1);

    triggerPhoneControlEmergencyStop();

    await expect(pendingPromise).resolves.toBe("emergency_stopped");
    expect(getPendingPhoneControlApprovals()).toHaveLength(0);

    const blockedAfterStop = await requestPhoneControlApproval({
      callerLabel: "电脑端微光",
      payload: { action: "tap", x: 10, y: 20 },
      risk: "interactive",
    });
    expect(blockedAfterStop).toBe("emergency_stopped");

    clearPhoneControlEmergencyStop();
  });
});

describe("phoneControlCallbacks deep link handling", () => {
  it("resolves pending shortcut callbacks from glimmer://phone-control/callback URLs", async () => {
    const callbackPromise = registerShortcutCallback("req_shortcut_1", 10_000);
    const handled = handlePhoneControlDeepLink(
      "glimmer://phone-control/callback?requestId=req_shortcut_1&status=success&result=done",
    );
    expect(handled).toBe(true);
    await expect(callbackPromise).resolves.toEqual({
      status: "success",
      result: "done",
    });

    expect(handlePhoneControlDeepLink("glimmer://settings/about")).toBe(false);
  });

  it("propagates cancelled and error statuses from shortcut callbacks", async () => {
    const cancelPromise = registerShortcutCallback("req_cancel", 10_000);
    expect(
      handlePhoneControlDeepLink(
        "glimmer://phone-control/callback?requestId=req_cancel&status=cancelled",
      ),
    ).toBe(true);
    await expect(cancelPromise).resolves.toEqual({ status: "cancelled" });

    const errorPromise = registerShortcutCallback("req_err", 10_000);
    expect(
      handlePhoneControlDeepLink(
        "glimmer://phone-control/callback?requestId=req_err&status=error&errorMessage=Permission%20denied",
      ),
    ).toBe(true);
    await expect(errorPromise).resolves.toEqual({
      status: "error",
      errorMessage: "Permission denied",
    });
  });
});
