import type { ScopedThreadRef } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { OpenPreviewMutation } from "~/browser/openFileInPreview";
import * as previewRuntime from "~/browser/previewRuntime";
import { openTerminalLinkInPreview } from "./openTerminalLinkInPreview";

vi.mock("~/previewStateStore", () => ({
  applyPreviewServerSnapshot: vi.fn(),
  isPreviewSupportedInRuntime: () => true,
}));

vi.mock("~/rightPanelStore", () => ({
  useRightPanelStore: {
    getState: () => ({ openBrowser: vi.fn() }),
  },
}));

const browserDefaultsMocks = vi.hoisted(() => ({
  resolve: vi.fn(),
}));

vi.mock("~/browser/browserDefaults", () => ({
  resolveBrowserDefaults: browserDefaultsMocks.resolve,
}));

const linkTargetMocks = vi.hoisted(() => ({
  preference: vi.fn<() => "system" | "app">(),
}));

vi.mock("~/browser/browserLinkTarget", () => ({
  resolveBrowserLinkTargetPreference: async () => linkTargetMocks.preference(),
  isWebUrl: (url: string) => /^https?:/u.test(url),
}));

const hydratedDefaults = {
  viewport: { _tag: "fixed", width: 1280, height: 720 } as const,
  profileId: "work",
  zoomFactor: 0.8,
  appearance: "dark",
};

const threadRef = {
  environmentId: "local" as ScopedThreadRef["environmentId"],
  threadId: "thread-1" as ScopedThreadRef["threadId"],
};

beforeEach(() => {
  browserDefaultsMocks.resolve.mockReset();
  browserDefaultsMocks.resolve.mockResolvedValue(hydratedDefaults);
  linkTargetMocks.preference.mockReturnValue("app");
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("openTerminalLinkInPreview", () => {
  it("does not report or fall back when opening the preview is interrupted", async () => {
    linkTargetMocks.preference.mockReturnValue("system");
    const fallbackToBrowser = vi.fn();
    const reportError = vi.spyOn(console, "error").mockImplementation(() => undefined);

    await openTerminalLinkInPreview({
      url: "http://localhost:5173/",
      threadRef,
      openPreview: async () => AsyncResult.failure(Cause.interrupt()),
      fallbackToBrowser,
      forceBrowser: false,
    });

    expect(reportError).not.toHaveBeenCalled();
    expect(fallbackToBrowser).not.toHaveBeenCalled();
  });

  it("opens a server tab with the default zoom and appearance", async () => {
    vi.spyOn(previewRuntime, "previewRuntimeFor").mockReturnValue("server");
    const openPreview = vi.fn<OpenPreviewMutation>(async () =>
      AsyncResult.failure(Cause.interrupt()),
    );

    await openTerminalLinkInPreview({
      url: "https://t3.chat/",
      threadRef,
      openPreview,
      fallbackToBrowser: vi.fn(),
      forceBrowser: false,
    });

    expect(openPreview).toHaveBeenCalledExactlyOnceWith({
      environmentId: threadRef.environmentId,
      input: expect.objectContaining({ runtime: "server", zoomFactor: 0.8, colorScheme: "dark" }),
    });
  });

  it("opens localhost and private network URLs in built-in preview even when preference is system", async () => {
    linkTargetMocks.preference.mockReturnValue("system");
    const openPreview = vi.fn<OpenPreviewMutation>(async () =>
      AsyncResult.failure(Cause.interrupt()),
    );
    const fallbackToBrowser = vi.fn();

    for (const url of [
      "http://localhost:3000/app",
      "http://127.0.0.1:8080",
      "http://192.168.1.25:5173",
    ]) {
      await openTerminalLinkInPreview({
        url,
        threadRef,
        openPreview,
        fallbackToBrowser,
        forceBrowser: false,
      });
    }

    expect(openPreview).toHaveBeenCalledTimes(3);
    expect(fallbackToBrowser).not.toHaveBeenCalled();
  });

  it("falls back to external browser for public URLs when preference is system or when forceBrowser is true", async () => {
    linkTargetMocks.preference.mockReturnValue("system");
    const openPreview = vi.fn<OpenPreviewMutation>(async () =>
      AsyncResult.failure(Cause.interrupt()),
    );
    const fallbackToBrowser = vi.fn();

    await openTerminalLinkInPreview({
      url: "https://example.com/docs",
      threadRef,
      openPreview,
      fallbackToBrowser,
      forceBrowser: false,
    });
    await openTerminalLinkInPreview({
      url: "http://localhost:5173/",
      threadRef,
      openPreview,
      fallbackToBrowser,
      forceBrowser: true,
    });

    expect(openPreview).not.toHaveBeenCalled();
    expect(fallbackToBrowser).toHaveBeenCalledTimes(2);
  });
});
