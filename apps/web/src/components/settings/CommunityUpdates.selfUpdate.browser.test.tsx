import { testUiLocale } from "../../../test/uiLocale";
import "~/index.css";
import type { DesktopBridge, DesktopUpdateState } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { render } from "../../../test/render";
import { CommunityUpdatePreferences, CommunityUpdateSettings } from "./CommunityUpdateSettings";
import { useCommunityUpdates } from "../../state/communityUpdates";

const offered: DesktopUpdateState = {
  enabled: true,
  status: "available",
  channel: "latest",
  currentVersion: "1.2.1",
  hostArch: "arm64",
  appArch: "arm64",
  runningUnderArm64Translation: false,
  availableVersion: "1.2.2",
  downloadedVersion: null,
  releaseNotes: [],
  omittedReleaseCount: 0,
  downloadPercent: null,
  checkedAt: null,
  message: null,
  errorContext: null,
  canRetry: true,
};

function installDesktopBridge(bridge: unknown): Disposable {
  (window as { desktopBridge?: unknown }).desktopBridge = bridge;
  return {
    [Symbol.dispose]: () => {
      delete (window as { desktopBridge?: DesktopBridge }).desktopBridge;
    },
  };
}

it("offers one-click update and restart when the Mac app can update itself", async () => {
  using _locale = testUiLocale("zh-CN");
  let state = offered;
  const listeners = new Set<(next: DesktopUpdateState) => void>();
  const calls: string[] = [];
  const bridge = {
    getUpdateState: vi.fn(async () => state),
    onUpdateState: vi.fn((listener: (next: DesktopUpdateState) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }),
    checkForUpdate: vi.fn(async () => ({ checked: true, state })),
    downloadUpdate: vi.fn(async () => {
      calls.push("download");
      state = { ...state, status: "downloaded", downloadedVersion: "1.2.2", downloadPercent: 100 };
      for (const listener of listeners) listener(state);
      return { accepted: true, completed: true, state };
    }),
    installUpdate: vi.fn(async (version?: string) => {
      calls.push(`install ${version}`);
      return { accepted: true, completed: false, state };
    }),
    setUpdateAutoInstall: vi.fn(async () => state),
    openExternal: vi.fn(async () => true),
  };
  using _bridge = installDesktopBridge(bridge);
  useCommunityUpdates.setState({
    mode: "standard",
    automatic: false,
    autoInstall: false,
    status: "idle",
    release: null,
    error: null,
    lastAttempt: 0,
  });

  await using screen = await render(
    <>
      <CommunityUpdateSettings />
      <CommunityUpdatePreferences />
    </>,
  );
  await expect.element(screen.getByText("当前 v1.2.1 · 新版本 v1.2.2")).toBeVisible();
  await expect
    .element(screen.getByRole("switch", { name: "自动下载更新，下次启动时安装" }))
    .not.toBeChecked();
  await expect.element(screen.getByRole("button", { name: "查看更新说明" })).toBeVisible();
  expect(document.body.textContent).not.toContain("前往下载页");

  await screen.getByRole("button", { name: "更新并重启" }).click();
  await vi.waitFor(() => expect(calls).toEqual(["download", "install 1.2.2"]));
});

it("offers auto-restart after tasks and force restart buttons when active tasks block installation", async () => {
  using _locale = testUiLocale("zh-CN");
  const warning =
    "Restart paused. Still running: 1 active task. Wait for the work to finish or force restart to install the update.";
  let state: DesktopUpdateState = {
    ...offered,
    status: "downloaded",
    availableVersion: "4.2.0",
    downloadedVersion: "4.2.0",
    downloadPercent: 100,
  };
  const listeners = new Set<(next: DesktopUpdateState) => void>();
  const calls: string[] = [];
  const bridge = {
    getUpdateState: vi.fn(async () => state),
    onUpdateState: vi.fn((listener: (next: DesktopUpdateState) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }),
    checkForUpdate: vi.fn(async () => ({ checked: true, state })),
    downloadUpdate: vi.fn(async () => ({ accepted: true, completed: true, state })),
    installUpdate: vi.fn(async (version?: string, options?: { readonly force?: boolean }) => {
      calls.push(options?.force ? `install ${version} force` : `install ${version}`);
      if (options?.force) {
        return { accepted: true, completed: false, state };
      }
      state = {
        ...state,
        status: "error",
        errorContext: "install",
        message: warning,
      };
      for (const listener of listeners) listener(state);
      return { accepted: false, completed: false, state, warning };
    }),
    setUpdateAutoInstall: vi.fn(async () => state),
    openExternal: vi.fn(async () => true),
  };
  using _bridge = installDesktopBridge(bridge);
  useCommunityUpdates.setState({
    mode: "standard",
    automatic: false,
    autoInstall: false,
    status: "idle",
    release: null,
    error: null,
    blockedInstall: null,
    waitingForIdleInstallVersion: null,
    lastAttempt: 0,
  });

  await using screen = await render(<CommunityUpdateSettings />);
  await screen.getByRole("button", { name: "更新并重启" }).click();
  await expect
    .element(screen.getByRole("button", { name: "等当前任务完成后自动重启安装" }))
    .toBeVisible();
  await expect.element(screen.getByRole("button", { name: "强制立即重启安装" })).toBeVisible();

  await screen.getByRole("button", { name: "等当前任务完成后自动重启安装" }).click();
  await expect.element(screen.getByRole("button", { name: "取消自动重启" })).toBeVisible();
  expect(useCommunityUpdates.getState().waitingForIdleInstallVersion).toBe("4.2.0");

  await screen.getByRole("button", { name: "强制立即重启安装" }).click();
  await vi.waitFor(() => expect(calls).toEqual(["install 4.2.0", "install 4.2.0 force"]));
});
