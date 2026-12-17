import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

function createLocalStorageStub(): Storage {
  const store = new Map<string, string>();
  return {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => {
      store.set(key, value);
    },
    removeItem: (key) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
    key: (index) => [...store.keys()][index] ?? null,
    get length() {
      return store.size;
    },
  };
}

function getTestWindow(): Window & typeof globalThis {
  const localStorage = createLocalStorageStub();
  const testWindow = {
    localStorage,
  } as Window & typeof globalThis;
  vi.stubGlobal("window", testWindow);
  vi.stubGlobal("localStorage", localStorage);
  return testWindow;
}

afterEach(() => {
  vi.resetModules();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("clientPersistenceStorage", () => {
  it.each(["not-json", '{"wordWrap":"invalid"}'])(
    "does not treat invalid saved settings as absent: %s",
    async (value) => {
      const testWindow = getTestWindow();
      testWindow.localStorage.setItem("t3code:client-settings:v1", value);
      const { readBrowserClientSettings } = await import("./clientPersistenceStorage");

      expect(() => readBrowserClientSettings()).toThrow(
        expect.objectContaining({
          _tag: "LocalStorageOperationError",
          operation: "decode",
          storageKey: "t3code:client-settings:v1",
        }),
      );
      expect(testWindow.localStorage.getItem("t3code:client-settings:v1")).toBe(value);
    },
  );

  it.each([{ notificationMode: "off" }, { inAppNotificationsEnabled: true }])(
    "preserves legacy notification delivery and subsequent event choices for %j",
    async (saved) => {
      const testWindow = getTestWindow();
      testWindow.localStorage.setItem("t3code:client-settings:v1", JSON.stringify(saved));
      const { readBrowserClientSettings, writeBrowserClientSettings } =
        await import("./clientPersistenceStorage");
      const settings = readBrowserClientSettings()!;
      expect(settings).toMatchObject({
        ...saved,
        notificationEvents: { approval: true, input: true, completion: true, failure: true },
      });
      writeBrowserClientSettings({
        ...settings,
        notificationEvents: DEFAULT_CLIENT_SETTINGS.notificationEvents,
      });
      expect(readBrowserClientSettings()?.notificationEvents).toEqual(
        DEFAULT_CLIENT_SETTINGS.notificationEvents,
      );
    },
  );

  it("keeps a pre-existing browser push subscription even without other client settings", async () => {
    const testWindow = getTestWindow();
    testWindow.localStorage.setItem("stardust.custom.webPush.enabled.v1", "1");
    const { readBrowserClientSettings } = await import("./clientPersistenceStorage");
    expect(readBrowserClientSettings()?.notificationEvents).toEqual({
      approval: true,
      input: true,
      completion: true,
      failure: true,
    });
  });

  it("enables legacy math once and persists a later choice to disable it", async () => {
    const testWindow = getTestWindow();
    const key = "t3code:client-settings:v1";
    testWindow.localStorage.setItem(key, '{"mathRenderingEnabled":false,"otherPreference":"keep"}');
    const { readBrowserClientSettings, writeBrowserClientSettings } =
      await import("./clientPersistenceStorage");
    const migrated = readBrowserClientSettings()!;
    expect(migrated.mathRenderingEnabled).toBe(true);
    expect(JSON.parse(testWindow.localStorage.getItem(key)!)).toEqual({
      mathRenderingEnabled: true,
      otherPreference: "keep",
      stardustMathDefaultMigrationVersion: 1,
    });
    writeBrowserClientSettings({ ...migrated, mathRenderingEnabled: false });
    expect(readBrowserClientSettings()?.mathRenderingEnabled).toBe(false);
  });

  it("preserves saved settings across a transient read failure", async () => {
    const testWindow = getTestWindow();
    const settings = { ...DEFAULT_CLIENT_SETTINGS, timestampFormat: "12-hour" as const };
    testWindow.localStorage.setItem("t3code:client-settings:v1", JSON.stringify(settings));
    const write = vi.spyOn(testWindow.localStorage, "setItem");
    const failure = new Error("storage unavailable");
    vi.spyOn(testWindow.localStorage, "getItem").mockImplementationOnce(() => {
      throw failure;
    });
    const { readBrowserClientSettings } = await import("./clientPersistenceStorage");

    expect(() => readBrowserClientSettings()).toThrow(
      expect.objectContaining({
        _tag: "LocalStorageOperationError",
        operation: "read",
        storageKey: "t3code:client-settings:v1",
        cause: failure,
      }),
    );
    expect(readBrowserClientSettings()).toEqual(settings);
    expect(write).not.toHaveBeenCalled();
  });
});
