import { PhoneControlDiagnostics } from "@t3tools/contracts";
import { Schema } from "effect";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  platformOS: "android" as string,
  nativeModule: null as null | {
    getStatus: ReturnType<typeof vi.fn>;
    getPairingFileInfo?: ReturnType<typeof vi.fn>;
    importPairingFile?: ReturnType<typeof vi.fn>;
    clearPairingFile?: ReturnType<typeof vi.fn>;
    openAccessibilitySettings: ReturnType<typeof vi.fn>;
    consumePendingAssistantPrompt?: ReturnType<typeof vi.fn>;
    executeAction: ReturnType<typeof vi.fn>;
  },
}));

vi.mock("expo", () => ({
  requireOptionalNativeModule: (name: string) =>
    name === "GlimmerPhoneControl" ? mocks.nativeModule : null,
}));

vi.mock("../custom/nativePlatform", () => ({
  getNativePlatformOS: () => mocks.platformOS,
}));

import {
  clearIosPairingFile,
  consumePendingIosAssistantPrompt,
  executeNativePhoneControlAction,
  getIosPairingFileInfo,
  getNativePhoneControlDiagnostics,
  importIosPairingFile,
  isNativePhoneControlModuleAvailable,
  openAndroidAccessibilitySettings,
} from "./phoneControl";

const decodeDiagnostics = Schema.decodeUnknownSync(PhoneControlDiagnostics);

describe("native phoneControl bridge", () => {
  beforeEach(() => {
    mocks.platformOS = "android";
    mocks.nativeModule = null;
  });

  it("returns safe unavailable fallbacks when the native module is missing", async () => {
    expect(isNativePhoneControlModuleAvailable()).toBe(false);
    expect(await openAndroidAccessibilitySettings()).toBe(false);

    const androidDiagnostics = await getNativePhoneControlDiagnostics({
      guardMode: "always",
      emergencyStopped: false,
    });
    expect(decodeDiagnostics(androidDiagnostics)).toEqual(androidDiagnostics);
    expect(androidDiagnostics).toMatchObject({
      platform: "android",
      ready: false,
      controlMode: "unavailable",
      capabilities: [],
      guardMode: "always",
      emergencyStopped: false,
      accessibilityEnabled: false,
    });
    expect(androidDiagnostics.issues.length).toBeGreaterThan(0);

    mocks.platformOS = "ios";
    const iosDiagnostics = await getNativePhoneControlDiagnostics({
      iosWdaUrl: " http://127.0.0.1:8100 ",
      guardMode: "trusted",
      emergencyStopped: true,
    });
    expect(decodeDiagnostics(iosDiagnostics)).toEqual(iosDiagnostics);
    expect(iosDiagnostics).toMatchObject({
      platform: "ios",
      ready: false,
      controlMode: "unavailable",
      guardMode: "trusted",
      emergencyStopped: true,
      iosWdaUrl: "http://127.0.0.1:8100",
      iosWdaReachable: false,
      iosShortcutsAvailable: false,
    });

    const actionResult = await executeNativePhoneControlAction({ action: "diagnostics" });
    expect(actionResult).toEqual({
      ok: false,
      errorCode: "NATIVE_MODULE_UNAVAILABLE",
      errorMessage: expect.stringContaining("Native phone control module"),
    });
  });

  it("normalizes Android accessibility diagnostics and enforces emergency stop readiness", async () => {
    const getStatus = vi.fn().mockResolvedValue({
      platform: "android",
      ready: true,
      controlMode: "android_accessibility",
      accessibilityEnabled: true,
      androidApiLevel: 35,
      capabilities: ["ui_tree", "tap", "screenshot", "unknown_future_cap", "tap"],
      issues: ["  ", "提示信息"],
      guidance: ["保持后台运行"],
    });
    const openAccessibilitySettings = vi.fn().mockResolvedValue(true);
    mocks.nativeModule = {
      getStatus,
      openAccessibilitySettings,
      executeAction: vi.fn(),
    };

    expect(isNativePhoneControlModuleAvailable()).toBe(true);
    expect(await openAndroidAccessibilitySettings()).toBe(true);
    expect(openAccessibilitySettings).toHaveBeenCalledTimes(1);

    const readyDiag = await getNativePhoneControlDiagnostics({
      guardMode: "sensitive",
      emergencyStopped: false,
    });
    expect(decodeDiagnostics(readyDiag)).toEqual(readyDiag);
    expect(readyDiag).toEqual({
      platform: "android",
      ready: true,
      controlMode: "android_accessibility",
      accessibilityEnabled: true,
      androidApiLevel: 35,
      capabilities: ["ui_tree", "tap", "screenshot"],
      guardMode: "sensitive",
      emergencyStopped: false,
      issues: ["提示信息"],
      guidance: ["保持后台运行"],
    });

    const stoppedDiag = await getNativePhoneControlDiagnostics({
      guardMode: "always",
      emergencyStopped: true,
    });
    expect(stoppedDiag.ready).toBe(false);
    expect(stoppedDiag.emergencyStopped).toBe(true);
    expect(stoppedDiag.issues[0]).toContain("Emergency Stop");
  });

  it("normalizes iOS WDA / Shortcuts diagnostics and blocks Android settings call on iOS", async () => {
    mocks.platformOS = "ios";
    const getStatus = vi.fn().mockResolvedValue({
      platform: "ios",
      ready: true,
      controlMode: "ios_wda",
      capabilities: ["ui_tree", "tap", "ios_shortcut", "diagnostics"],
      iosWdaUrl: "http://127.0.0.1:8100",
      iosWdaReachable: true,
      iosWdaStatus: "已连接 WebDriverAgent",
      iosShortcutsAvailable: true,
      issues: [],
      guidance: [],
    });
    const openAccessibilitySettings = vi.fn().mockResolvedValue(true);
    mocks.nativeModule = {
      getStatus,
      openAccessibilitySettings,
      executeAction: vi.fn(),
    };

    expect(await openAndroidAccessibilitySettings()).toBe(false);
    expect(openAccessibilitySettings).not.toHaveBeenCalled();

    const diagnostics = await getNativePhoneControlDiagnostics({
      iosWdaUrl: "http://127.0.0.1:8100",
      guardMode: "trusted",
    });
    expect(decodeDiagnostics(diagnostics)).toEqual(diagnostics);
    expect(getStatus).toHaveBeenCalledWith({ iosWdaUrl: "http://127.0.0.1:8100" });
    expect(diagnostics).toMatchObject({
      platform: "ios",
      ready: true,
      controlMode: "ios_wda",
      iosWdaUrl: "http://127.0.0.1:8100",
      iosWdaReachable: true,
      iosShortcutsAvailable: true,
      guardMode: "trusted",
    });
  });

  it("keeps default iOS shortcuts-only diagnostics free of WDA errors and truthfully reports unavailable when neither WDA nor Shortcuts works", async () => {
    mocks.platformOS = "ios";
    const getStatus = vi
      .fn()
      .mockResolvedValueOnce({
        platform: "ios",
        ready: true,
        controlMode: "ios_shortcuts_only",
        capabilities: ["open_app", "list_apps", "ios_shortcut", "diagnostics"],
        iosWdaUrl: "http://127.0.0.1:8100",
        iosWdaReachable: false,
        iosWdaStatus: "基础操控已就绪（快捷指令与应用跳转）",
        iosShortcutsAvailable: true,
        issues: [],
        guidance: [],
      })
      .mockResolvedValueOnce({
        platform: "ios",
        ready: false,
        controlMode: "unavailable",
        capabilities: ["diagnostics"],
        iosWdaUrl: "http://127.0.0.1:8100",
        iosWdaReachable: false,
        iosWdaStatus: "基础操控已就绪（快捷指令与应用跳转）",
        iosShortcutsAvailable: false,
        issues: ["未检测到系统“快捷指令”应用，请确认未卸载快捷指令。"],
        guidance: ["可在 App Store 重新安装 Apple 官方“快捷指令”应用以启用基础操控。"],
      });

    mocks.nativeModule = {
      getStatus,
      openAccessibilitySettings: vi.fn(),
      executeAction: vi.fn(),
    };

    const shortcutsOnly = await getNativePhoneControlDiagnostics({
      iosWdaUrl: "http://127.0.0.1:8100",
      guardMode: "sensitive",
    });
    expect(decodeDiagnostics(shortcutsOnly)).toEqual(shortcutsOnly);
    expect(shortcutsOnly).toMatchObject({
      platform: "ios",
      ready: true,
      controlMode: "ios_shortcuts_only",
      iosWdaReachable: false,
      iosShortcutsAvailable: true,
      issues: [],
      guidance: [],
    });

    const unavailable = await getNativePhoneControlDiagnostics({
      iosWdaUrl: "http://127.0.0.1:8100",
      guardMode: "sensitive",
    });
    expect(decodeDiagnostics(unavailable)).toEqual(unavailable);
    expect(unavailable).toMatchObject({
      platform: "ios",
      ready: false,
      controlMode: "unavailable",
      iosWdaReachable: false,
      iosShortcutsAvailable: false,
    });
    expect(unavailable.issues).toHaveLength(1);
  });

  it("delegates actions with options and converts native rejections into structured errors", async () => {
    const executeAction = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        data: { name: "发微信给思宇", waitForCallback: true },
      })
      .mockRejectedValueOnce(Object.assign(new Error("WDA timed out"), { code: "WDA_TIMEOUT" }));

    mocks.nativeModule = {
      getStatus: vi.fn(),
      openAccessibilitySettings: vi.fn(),
      executeAction,
    };

    const okResult = await executeNativePhoneControlAction(
      {
        action: "ios_shortcut",
        name: "发微信给思宇",
        inputText: "晚点到",
        waitForCallback: true,
      },
      {
        iosWdaUrl: " http://127.0.0.1:8100 ",
        callbackRequestId: "req-123",
        callbackScheme: " t3code-dev ",
      },
    );
    expect(executeAction).toHaveBeenNthCalledWith(
      1,
      {
        action: "ios_shortcut",
        name: "发微信给思宇",
        inputText: "晚点到",
        waitForCallback: true,
      },
      {
        iosWdaUrl: "http://127.0.0.1:8100",
        callbackRequestId: "req-123",
        callbackScheme: "t3code-dev",
      },
    );
    expect(okResult).toEqual({
      ok: true,
      data: { name: "发微信给思宇", waitForCallback: true },
    });

    const errResult = await executeNativePhoneControlAction({
      action: "tap",
      x: 100,
      y: 200,
    });
    expect(errResult).toEqual({
      ok: false,
      errorCode: "WDA_TIMEOUT",
      errorMessage: "WDA timed out",
    });
  });

  it("consumes pending iOS assistant prompts safely and ignores non-iOS platforms", async () => {
    const consumePendingAssistantPrompt = vi
      .fn()
      .mockResolvedValueOnce("  帮我发一条消息  ")
      .mockResolvedValueOnce("   ")
      .mockRejectedValueOnce(new Error("unavailable"));

    mocks.nativeModule = {
      getStatus: vi.fn(),
      openAccessibilitySettings: vi.fn(),
      consumePendingAssistantPrompt,
      executeAction: vi.fn(),
    };

    mocks.platformOS = "android";
    expect(await consumePendingIosAssistantPrompt()).toBeNull();
    expect(consumePendingAssistantPrompt).not.toHaveBeenCalled();

    mocks.platformOS = "ios";
    expect(await consumePendingIosAssistantPrompt()).toBe("帮我发一条消息");
    expect(await consumePendingIosAssistantPrompt()).toBeNull();
    expect(await consumePendingIosAssistantPrompt()).toBeNull();
  });

  it("normalizes ios_coredevice and ios_native_tools diagnostics and forwards iosTunnelAddress & explicitCoreDeviceProbe", async () => {
    mocks.platformOS = "ios";
    const getStatus = vi
      .fn()
      .mockResolvedValueOnce({
        platform: "ios",
        ready: true,
        controlMode: "ios_coredevice",
        capabilities: [
          "reminders",
          "calendar",
          "contacts",
          "sms_draft",
          "navigation",
          "ocr",
          "open_app",
          "list_apps",
          "diagnostics",
          "screenshot",
          "ui_tree",
        ],
        iosCoreDeviceBundled: true,
        iosPairingFileImported: true,
        iosPairingDeviceName: "Siyu's iPhone",
        iosTunnelAddress: "10.7.0.1",
        iosCoreDeviceConnected: true,
        iosCoreDeviceScreenshotReady: true,
        iosCoreDeviceStatus: "CoreDevice 已连接（可截屏、OCR 读屏与启动任意应用）",
        iosNativeToolsAvailable: true,
        iosWdaUrl: "http://127.0.0.1:8100",
        iosWdaReachable: false,
        iosWdaStatus: "未连接 WDA",
        iosShortcutsAvailable: true,
        issues: [],
        guidance: [],
      })
      .mockResolvedValueOnce({
        platform: "ios",
        controlMode: "ios_native_tools",
        capabilities: [
          "reminders",
          "calendar",
          "contacts",
          "sms_draft",
          "navigation",
          "ocr",
          "diagnostics",
        ],
        iosCoreDeviceBundled: true,
        iosPairingFileImported: false,
        iosPairingDeviceName: null,
        iosTunnelAddress: "10.7.0.2",
        iosCoreDeviceConnected: false,
        iosCoreDeviceScreenshotReady: false,
        iosCoreDeviceStatus: "未导入配对文件（原生系统工具已就绪）",
        iosNativeToolsAvailable: true,
        iosWdaUrl: "http://127.0.0.1:8100",
        iosWdaReachable: false,
        iosShortcutsAvailable: true,
        issues: [],
        guidance: [],
      });

    mocks.nativeModule = {
      getStatus,
      openAccessibilitySettings: vi.fn(),
      executeAction: vi.fn(),
    };

    const coreDeviceDiag = await getNativePhoneControlDiagnostics({
      iosWdaUrl: "http://127.0.0.1:8100",
      iosTunnelAddress: " 10.7.0.1 ",
      explicitCoreDeviceProbe: true,
      guardMode: "trusted",
    });
    expect(decodeDiagnostics(coreDeviceDiag)).toEqual(coreDeviceDiag);
    expect(getStatus).toHaveBeenNthCalledWith(1, {
      iosWdaUrl: "http://127.0.0.1:8100",
      iosTunnelAddress: "10.7.0.1",
      explicitCoreDeviceProbe: true,
    });
    expect(coreDeviceDiag).toMatchObject({
      platform: "ios",
      ready: true,
      controlMode: "ios_coredevice",
      iosCoreDeviceBundled: true,
      iosPairingFileImported: true,
      iosPairingDeviceName: "Siyu's iPhone",
      iosTunnelAddress: "10.7.0.1",
      iosCoreDeviceConnected: true,
      iosCoreDeviceScreenshotReady: true,
      iosCoreDeviceStatus: "CoreDevice 已连接（可截屏、OCR 读屏与启动任意应用）",
      iosNativeToolsAvailable: true,
    });

    const nativeToolsDiag = await getNativePhoneControlDiagnostics({
      iosTunnelAddress: "10.7.0.2",
      guardMode: "sensitive",
    });
    expect(decodeDiagnostics(nativeToolsDiag)).toEqual(nativeToolsDiag);
    expect(nativeToolsDiag).toMatchObject({
      platform: "ios",
      ready: true,
      controlMode: "ios_native_tools",
      iosCoreDeviceBundled: true,
      iosPairingFileImported: false,
      iosPairingDeviceName: null,
      iosTunnelAddress: "10.7.0.2",
      iosCoreDeviceConnected: false,
      iosCoreDeviceScreenshotReady: false,
      iosNativeToolsAvailable: true,
      issues: [],
    });
  });

  it("forwards iosTunnelAddress in executeNativePhoneControlAction and supports iOS pairing file management", async () => {
    const executeAction = vi.fn().mockResolvedValue({
      ok: true,
      data: { mode: "coredevice_ocr", nodeCount: 3, fullText: "设置 蓝牙" },
    });
    const getPairingFileInfo = vi.fn().mockResolvedValue({
      imported: true,
      deviceName: "Siyu iPhone",
      udid: "00008130-0011223344556677",
      updatedAt: "2026-12-08T12:00:00Z",
    });
    const importPairingFile = vi.fn().mockResolvedValue({
      ok: true,
      info: {
        imported: true,
        deviceName: "Siyu iPhone",
        udid: "00008130-0011223344556677",
        updatedAt: "2026-12-08T12:00:00Z",
      },
    });
    const clearPairingFile = vi.fn().mockResolvedValue(true);

    mocks.nativeModule = {
      getStatus: vi.fn(),
      getPairingFileInfo,
      importPairingFile,
      clearPairingFile,
      openAccessibilitySettings: vi.fn(),
      executeAction,
    };

    // Guard against calling pairing APIs on Android.
    mocks.platformOS = "android";
    expect(await getIosPairingFileInfo()).toEqual({ imported: false });
    expect(await importIosPairingFile("abc", "test.plist")).toMatchObject({ ok: false });
    expect(await clearIosPairingFile()).toBe(false);
    expect(getPairingFileInfo).not.toHaveBeenCalled();
    expect(importPairingFile).not.toHaveBeenCalled();
    expect(clearPairingFile).not.toHaveBeenCalled();

    // iOS path.
    mocks.platformOS = "ios";
    expect(await getIosPairingFileInfo()).toEqual({
      imported: true,
      deviceName: "Siyu iPhone",
      udid: "00008130-0011223344556677",
      updatedAt: "2026-12-08T12:00:00Z",
    });
    expect(await importIosPairingFile("  PHBsaXN0Lz4=  ", "iphone.mobiledevicepairing")).toEqual({
      ok: true,
      info: {
        imported: true,
        deviceName: "Siyu iPhone",
        udid: "00008130-0011223344556677",
        updatedAt: "2026-12-08T12:00:00Z",
      },
    });
    expect(importPairingFile).toHaveBeenCalledWith("PHBsaXN0Lz4=", "iphone.mobiledevicepairing");
    expect(await importIosPairingFile("   ")).toMatchObject({ ok: false });
    expect(await clearIosPairingFile()).toBe(true);

    const ocrTreeRes = await executeNativePhoneControlAction(
      { action: "ui_tree", maxDepth: 10, maxNodes: 100 },
      { iosTunnelAddress: " 10.7.0.1 " },
    );
    expect(executeAction).toHaveBeenCalledWith(
      { action: "ui_tree", maxDepth: 10, maxNodes: 100 },
      {
        iosWdaUrl: null,
        callbackRequestId: null,
        callbackScheme: null,
        iosTunnelAddress: "10.7.0.1",
      },
    );
    expect(ocrTreeRes).toEqual({
      ok: true,
      data: { mode: "coredevice_ocr", nodeCount: 3, fullText: "设置 蓝牙" },
    });
  });
});
