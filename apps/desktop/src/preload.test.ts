import type { DesktopBridge } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";

import * as IpcChannels from "./ipc/channels.ts";

const electron = vi.hoisted(() => {
  const listeners = new Map<string, (event: unknown, payload: unknown) => void>();
  return {
    expose: vi.fn<(name: string, bridge: DesktopBridge) => void>(),
    invoke: vi.fn<(channel: string) => Promise<unknown>>(),
    sendSync: vi.fn<(channel: string) => unknown>(),
    listeners,
  };
});

vi.mock("electron", () => ({
  contextBridge: { exposeInMainWorld: electron.expose },
  ipcRenderer: {
    sendSync: electron.sendSync,
    invoke: electron.invoke,
    on: electron.listeners.set.bind(electron.listeners),
  },
  webFrame: {},
  webUtils: {},
}));

vi.mock("@clerk/electron/preload", () => ({ exposeClerkBridge: vi.fn() }));

it("reads startup metadata once and serves fresh window and backend state from events", async () => {
  const localStorage = new Map<string, string>();
  vi.stubGlobal("window", {
    addEventListener: vi.fn(),
    localStorage: {
      getItem: (key: string) => localStorage.get(key) ?? null,
      setItem: (key: string, value: string) => localStorage.set(key, value),
    },
  });
  vi.stubGlobal("document", { fullscreenElement: null, addEventListener: vi.fn() });
  let resolveTelemetry: (enabled: boolean) => void = () => {
    throw new Error("Expected an asynchronous telemetry request");
  };
  const telemetry = new Promise<boolean>((resolve) => {
    resolveTelemetry = resolve;
  });
  electron.invoke.mockImplementation((channel) =>
    channel === IpcChannels.GET_RELAY_TELEMETRY_ENABLED_CHANNEL
      ? telemetry
      : Promise.resolve(undefined),
  );
  electron.sendSync.mockReturnValue({
    branding: { productName: "Glimmer" },
    systemLocale: "en-GB",
    preferredSystemLanguages: ["en-GB", "zh-CN"],
    primaryPasteEnabled: false,
    localEnvironmentEnabled: false,
    localEnvironmentBootstraps: [],
    windowFullscreen: true,
    windowMaximized: false,
    legacyLocalStorage: { theme: "dark" },
  });
  try {
    await import("./preload.ts");
    const bridge = electron.expose.mock.calls.find(([name]) => name === "desktopBridge")?.[1];
    expect(bridge).toBeDefined();
    expect(bridge?.getAppBranding()).toEqual({ productName: "Glimmer" });
    expect(bridge?.getSystemLocale()).toBe("en-GB");
    expect(bridge?.getPreferredSystemLanguages()).toEqual(["en-GB", "zh-CN"]);
    expect(bridge?.getPrimaryPasteEnabled?.()).toBe(false);
    expect(bridge?.getLocalEnvironmentEnabled()).toBe(false);
    expect(bridge?.getLocalEnvironmentBootstraps()).toEqual([]);
    expect(bridge?.getWindowFullscreenState()).toBe(true);
    expect(bridge?.getWindowMaximizedState?.()).toBe(false);
    expect(bridge?.getRelayTelemetryEnabled()).toBe(null);
    expect(localStorage.get("theme")).toBe("dark");
    expect(electron.invoke).toHaveBeenCalledWith(IpcChannels.COMPLETE_LEGACY_LOCAL_STORAGE_CHANNEL);

    const entries = [{ id: "local", label: "Glimmer", httpBaseUrl: null, wsBaseUrl: null }];
    electron.listeners.get(IpcChannels.LOCAL_ENVIRONMENT_BOOTSTRAPS_CHANGED_CHANNEL)?.({}, entries);
    electron.listeners.get(IpcChannels.WINDOW_FULLSCREEN_STATE_CHANNEL)?.({}, false);
    electron.listeners.get(IpcChannels.WINDOW_MAXIMIZED_STATE_CHANNEL)?.({}, true);
    resolveTelemetry(true);
    await telemetry;
    expect(bridge?.getLocalEnvironmentBootstraps()).toEqual(entries);
    expect(bridge?.getWindowFullscreenState()).toBe(false);
    expect(bridge?.getWindowMaximizedState?.()).toBe(true);
    expect(bridge?.getRelayTelemetryEnabled()).toBe(true);
    expect(electron.sendSync.mock.calls).toEqual([[IpcChannels.GET_BOOTSTRAP_META_CHANNEL]]);
  } finally {
    vi.unstubAllGlobals();
  }
});
