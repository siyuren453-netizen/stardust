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
  PHONE_CONTROL_TASK_GRANT_MS,
  __resetPhoneControlGuardForTests,
  classifyPhoneControlRisk,
  describePhoneControlAction,
  evaluatePhoneControlPolicy,
  getPendingPhoneControlApprovals,
  getPhoneControlTaskGrant,
  grantPhoneControlTaskSession,
  inspectUiTreeForAction,
  isTaskGrantActiveFor,
  needsUserApproval,
  requestPhoneControlApproval,
  resolvePhoneControlApproval,
  revokePhoneControlTaskSession,
  subscribePhoneControlTaskGrant,
} from "./phoneControlGuard";
import {
  DEFAULT_IOS_TUNNEL_ADDRESS,
  __resetPhoneControlSettingsForTests,
  clearPhoneControlEmergencyStop,
  getPhoneControlSettings,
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

describe("30-minute task grant, native system tools, and iosTunnelAddress", () => {
  it("persists and sanitizes iosTunnelAddress with 10.7.0.1 default and forwards it to native calls", async () => {
    expect(getPhoneControlSettings().iosTunnelAddress).toBe(DEFAULT_IOS_TUNNEL_ADDRESS);
    expect(DEFAULT_IOS_TUNNEL_ADDRESS).toBe("10.7.0.1");

    updatePhoneControlSettings({ iosTunnelAddress: "  10.7.0.9  " });
    expect(getPhoneControlSettings().iosTunnelAddress).toBe("10.7.0.9");

    nativeMocks.getDiagnostics.mockResolvedValueOnce({
      platform: "ios",
      ready: true,
      controlMode: "ios_coredevice",
      capabilities: ["ui_tree", "reminders"],
      guardMode: "sensitive",
      emergencyStopped: false,
      issues: [],
      guidance: [],
    });
    const diagRes = await executePhoneControlCommand({
      payload: { action: "diagnostics" },
      callerLabel: "手机本机智能体",
    });
    expect(diagRes.ok).toBe(true);
    expect(nativeMocks.getDiagnostics).toHaveBeenCalledWith(
      expect.objectContaining({ iosTunnelAddress: "10.7.0.9" }),
    );

    nativeMocks.executeAction.mockResolvedValueOnce({ ok: true, data: { nodes: [] } });
    await executePhoneControlCommand({
      payload: { action: "ui_tree" },
      callerLabel: "手机本机智能体",
    });
    expect(nativeMocks.executeAction).toHaveBeenCalledWith(
      { action: "ui_tree" },
      expect.objectContaining({ iosTunnelAddress: "10.7.0.9" }),
    );

    updatePhoneControlSettings({ iosTunnelAddress: "   " });
    expect(getPhoneControlSettings().iosTunnelAddress).toBe(DEFAULT_IOS_TUNNEL_ADDRESS);
  });

  it("classifies and describes all 9 new native tool actions with clear Chinese summaries", () => {
    expect(classifyPhoneControlRisk({ action: "ocr_image", filePath: "/tmp/a.png" })).toBe("read");
    expect(
      classifyPhoneControlRisk({
        action: "open_navigation",
        destination: "北京南站",
        mode: "transit",
      }),
    ).toBe("interactive");
    expect(classifyPhoneControlRisk({ action: "reminders_list" })).toBe("sensitive");
    expect(classifyPhoneControlRisk({ action: "reminders_create", title: "买牛奶" })).toBe(
      "sensitive",
    );
    expect(classifyPhoneControlRisk({ action: "reminders_complete", title: "买牛奶" })).toBe(
      "sensitive",
    );
    expect(classifyPhoneControlRisk({ action: "calendar_list" })).toBe("sensitive");
    expect(
      classifyPhoneControlRisk({
        action: "calendar_create",
        title: "组会",
        startIso: "2026-12-09T10:00:00Z",
      }),
    ).toBe("sensitive");
    expect(classifyPhoneControlRisk({ action: "contacts_search", query: "妈妈" })).toBe(
      "sensitive",
    );
    expect(
      classifyPhoneControlRisk({
        action: "sms_draft",
        recipients: ["13800138000"],
        body: "我快到了",
      }),
    ).toBe("sensitive");

    expect(
      describePhoneControlAction({ action: "reminders_create", title: "买牛奶" }).summary,
    ).toBe("新建提醒事项");
    expect(describePhoneControlAction({ action: "contacts_search", query: "妈妈" })).toEqual({
      summary: "查询联系人",
      detail: "关键词：妈妈",
    });
    expect(
      describePhoneControlAction({
        action: "sms_draft",
        recipients: ["妈妈"],
        body: "晚上回家吃饭",
      }),
    ).toEqual({
      summary: "生成短信草稿",
      detail: "收件人：妈妈 · 内容：晚上回家吃饭",
    });
    expect(
      describePhoneControlAction({
        action: "open_navigation",
        destination: "天安门",
        mode: "driving",
      }),
    ).toEqual({
      summary: "发起地图导航",
      detail: "天安门 · 驾车",
    });
    expect(describePhoneControlAction({ action: "ocr_image" }).summary).toBe("识别图片文字");
  });

  it("auto-allows ordinary screen/app actions for 30 minutes after task grant, while still prompting on sensitive and privacy tools", async () => {
    vi.useFakeTimers();
    const t0 = 1_750_000_000_000;
    vi.setSystemTime(t0);
    updatePhoneControlSettings({ guardMode: "always", remoteControlEnabled: true });
    nativeMocks.executeAction.mockResolvedValue({ ok: true, data: { ok: true } });

    const firstTap = executePhoneControlCommand({
      source: "local",
      taskId: "thread-alpha",
      payload: { action: "tap", x: 120, y: 300, label: "下一页" },
      callerLabel: "手机本机智能体",
    });
    await Promise.resolve();
    const pending = getPendingPhoneControlApprovals();
    expect(pending).toHaveLength(1);
    expect(pending[0]?.allowTaskGrant).toBe(true);
    expect(pending[0]?.taskId).toBe("thread-alpha");

    resolvePhoneControlApproval(pending[0]!.id, "approved", { grantTask30m: true });
    expect((await firstTap).ok).toBe(true);

    const activeGrant = getPhoneControlTaskGrant();
    expect(activeGrant).not.toBeNull();
    expect(activeGrant?.active).toBe(true);
    expect(activeGrant?.source).toBe("local");
    expect(activeGrant?.taskId).toBe("thread-alpha");
    expect(activeGrant?.remainingMs).toBe(PHONE_CONTROL_TASK_GRANT_MS);
    expect(
      isTaskGrantActiveFor("local", "interactive", undefined, undefined, undefined, "thread-alpha"),
    ).toBe(true);
    // Another task on the same source MUST NOT reuse thread-alpha's grant.
    expect(
      isTaskGrantActiveFor("local", "interactive", undefined, undefined, undefined, "thread-beta"),
    ).toBe(false);
    expect(isTaskGrantActiveFor("local", "interactive")).toBe(false);
    expect(
      isTaskGrantActiveFor(
        "remote",
        "interactive",
        undefined,
        undefined,
        undefined,
        "thread-alpha",
      ),
    ).toBe(false);

    // A different task (thread-beta) must still prompt even during thread-alpha's active 30m grant.
    const otherTaskTap = executePhoneControlCommand({
      source: "local",
      taskId: "thread-beta",
      payload: { action: "tap", x: 150, y: 250, label: "另一会话操作" },
      callerLabel: "手机本机智能体",
    });
    await Promise.resolve();
    const otherTaskPending = getPendingPhoneControlApprovals();
    expect(otherTaskPending).toHaveLength(1);
    expect(otherTaskPending[0]?.taskId).toBe("thread-beta");
    resolvePhoneControlApproval(otherTaskPending[0]!.id, "denied");
    expect((await otherTaskTap).errorCode).toBe("USER_DENIED");

    // Ordinary tap, open_app (non-sensitive), and open_navigation in the SAME task auto-pass without prompting.
    const autoTap = await executePhoneControlCommand({
      source: "local",
      taskId: "thread-alpha",
      payload: { action: "tap", x: 200, y: 400, label: "刷新" },
      callerLabel: "手机本机智能体",
    });
    expect(autoTap.ok).toBe(true);
    expect(autoTap.approvalStatus).toBe("approved");

    const autoOpenApp = await executePhoneControlCommand({
      source: "local",
      taskId: "thread-alpha",
      payload: { action: "open_app", target: "com.android.chrome" },
      callerLabel: "手机本机智能体",
    });
    expect(autoOpenApp.ok).toBe(true);
    expect(autoOpenApp.approvalStatus).toBe("approved");

    const autoNav = await executePhoneControlCommand({
      source: "local",
      taskId: "thread-alpha",
      payload: { action: "open_navigation", destination: "国贸" },
      callerLabel: "手机本机智能体",
    });
    expect(autoNav.ok).toBe(true);
    expect(autoNav.approvalStatus).toBe("approved");
    expect(getPendingPhoneControlApprovals()).toHaveLength(0);

    // Personal privacy tools and high-risk actions MUST still require confirmation with allowTaskGrant=false.
    const mustPromptPayloads = [
      { action: "contacts_search", query: "妈妈" } as const,
      { action: "sms_draft", recipients: ["13800138000"], body: "秘密短信内容" } as const,
      { action: "reminders_create", title: "续费房租" } as const,
      { action: "reminders_complete", title: "续费房租" } as const,
      { action: "calendar_create", title: "面试", startIso: "2026-12-10T09:00:00Z" } as const,
      { action: "tap", x: 500, y: 900, label: "确认支付 ¥99" } as const,
      { action: "open_app", target: "com.android.settings" } as const,
    ];

    for (const payload of mustPromptPayloads) {
      const policy = evaluatePhoneControlPolicy({
        source: "local",
        taskId: "thread-alpha",
        payload,
        guardMode: "always",
      });
      expect(policy.requiresApproval).toBe(true);
      expect(policy.allowTaskGrant).toBe(false);
      expect(policy.bypassedByTaskGrant).toBe(false);

      const cmdPromise = executePhoneControlCommand({
        source: "local",
        taskId: "thread-alpha",
        payload,
        callerLabel: "手机本机智能体",
      });
      await Promise.resolve();
      const queued = getPendingPhoneControlApprovals();
      expect(queued).toHaveLength(1);
      expect(queued[0]?.allowTaskGrant).toBe(false);
      resolvePhoneControlApproval(queued[0]!.id, "denied");
      const res = await cmdPromise;
      expect(res.ok).toBe(false);
      expect(res.errorCode).toBe("USER_DENIED");
    }

    // After 30 minutes elapse, the task grant expires and ordinary taps prompt again.
    await vi.advanceTimersByTimeAsync(PHONE_CONTROL_TASK_GRANT_MS + 1);
    expect(getPhoneControlTaskGrant()).toBeNull();

    const afterExpiry = executePhoneControlCommand({
      source: "local",
      taskId: "thread-alpha",
      payload: { action: "tap", x: 100, y: 120, label: "继续" },
      callerLabel: "手机本机智能体",
    });
    await Promise.resolve();
    const expiredPending = getPendingPhoneControlApprovals();
    expect(expiredPending).toHaveLength(1);
    resolvePhoneControlApproval(expiredPending[0]!.id, "denied");
    expect((await afterExpiry).errorCode).toBe("USER_DENIED");
  });

  it("never activates 30-minute task grant from a privacy action and revokes immediately on emergency stop or manual revoke", async () => {
    const listener = vi.fn();
    const unsub = subscribePhoneControlTaskGrant(listener);

    const privacyReq = requestPhoneControlApproval({
      source: "local",
      callerLabel: "手机本机智能体",
      payload: { action: "contacts_search", query: "爸爸" },
      risk: "sensitive",
    });
    const pending = getPendingPhoneControlApprovals()[0]!;
    expect(pending.allowTaskGrant).toBe(false);
    resolvePhoneControlApproval(pending.id, "approved", { grantTask30m: true });
    await expect(privacyReq).resolves.toBe("approved");
    expect(getPhoneControlTaskGrant()).toBeNull();

    grantPhoneControlTaskSession(PHONE_CONTROL_TASK_GRANT_MS, "local", "task-1");
    expect(getPhoneControlTaskGrant()?.active).toBe(true);
    expect(getPhoneControlTaskGrant()?.taskId).toBe("task-1");
    expect(listener).toHaveBeenCalled();

    triggerPhoneControlEmergencyStop();
    expect(getPhoneControlTaskGrant()).toBeNull();

    clearPhoneControlEmergencyStop();
    grantPhoneControlTaskSession(PHONE_CONTROL_TASK_GRANT_MS, "all", "task-2");
    expect(getPhoneControlTaskGrant()?.source).toBe("all");
    expect(getPhoneControlTaskGrant()?.taskId).toBe("task-2");
    revokePhoneControlTaskSession();
    expect(getPhoneControlTaskGrant()).toBeNull();
    unsub();
  });

  it("records privacy-safe history summaries for SMS drafts, contact lookups, and OCR without leaking content", async () => {
    updatePhoneControlSettings({ guardMode: "trusted" });
    nativeMocks.executeAction.mockResolvedValue({ ok: true, data: { ok: true } });

    await executePhoneControlCommand({
      payload: { action: "contacts_search", query: "张伟 13800138000" },
      callerLabel: "手机本机智能体",
    });
    await executePhoneControlCommand({
      payload: {
        action: "sms_draft",
        recipients: ["13800138000", "13900139000"],
        body: "秘密银行卡密码 889900",
      },
      callerLabel: "手机本机智能体",
    });
    await executePhoneControlCommand({
      payload: { action: "ocr_image", base64: "RAW_PRIVATE_PHOTO_BASE64" },
      callerLabel: "手机本机智能体",
    });
    await executePhoneControlCommand({
      payload: { action: "open_navigation", destination: "清华大学" },
      callerLabel: "手机本机智能体",
    });

    const history = getPhoneControlActionHistory();
    const serialized = JSON.stringify(history);
    expect(serialized).not.toContain("张伟");
    expect(serialized).not.toContain("13800138000");
    expect(serialized).not.toContain("13900139000");
    expect(serialized).not.toContain("秘密银行卡密码");
    expect(serialized).not.toContain("889900");
    expect(serialized).not.toContain("RAW_PRIVATE_PHOTO_BASE64");
    expect(history[0]?.target).toBe("清华大学");
    expect(history[2]?.target).toBe("2 位收件人");
  });

  it("blocks open_app targeting Settings or 设置 from bypassing approval during a 30-minute task grant", () => {
    updatePhoneControlSettings({ guardMode: "sensitive" });
    grantPhoneControlTaskSession(PHONE_CONTROL_TASK_GRANT_MS, "local", "thread-settings-check");

    for (const target of ["设置", "Settings", "系统设置", "Apple Settings"]) {
      const payload = { action: "open_app" as const, target };
      const policy = evaluatePhoneControlPolicy({
        source: "local",
        taskId: "thread-settings-check",
        payload,
        guardMode: "sensitive",
      });
      expect(policy.requiresApproval).toBe(true);
      expect(policy.allowTaskGrant).toBe(false);
      expect(policy.bypassedByTaskGrant).toBe(false);
    }
  });
});
