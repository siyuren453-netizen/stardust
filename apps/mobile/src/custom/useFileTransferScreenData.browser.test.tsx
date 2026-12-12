import { EnvironmentId } from "@t3tools/contracts";
import { act, createContext, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import type { CustomServerConnection } from "./customHttp";
import type { FileTransferCompletionEvent } from "./fileTransferManager";
import { useFileTransferScreenData } from "./useFileTransferScreenData";

const transfer = vi.hoisted(() => ({
  fetchMobileHostFsRoots: vi.fn(),
  listMobileHostFsDirectory: vi.fn(),
  subscribeTransferList: vi.fn(() => () => {}),
  subscribeFileTransferCompletion: vi.fn<
    (listener: (event: FileTransferCompletionEvent) => void) => () => void
  >(() => () => {}),
}));

vi.mock("@react-navigation/native", () => ({ useIsFocused: () => true }));
vi.mock("expo-haptics", () => ({
  notificationAsync: async () => {},
  NotificationFeedbackType: { Success: "success" },
}));
vi.mock("react-native", () => ({
  AppState: { currentState: "active", addEventListener: () => ({ remove() {} }) },
  Platform: { OS: "ios" },
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ bottom: 0, left: 0, right: 0, top: 0 }),
}));
vi.mock("../components/ui/ScreenScrollView", () => ({
  ScreenScrollViewBottomInset: createContext(0),
}));
vi.mock("../features/layout/workspace/WorkspaceTabsContext", () => ({
  useWorkspaceTabs: () => undefined,
}));
vi.mock("./downloadedFiles", () => ({
  listDownloadedMobileFiles: async () => ({ files: [], totalBytes: 0 }),
}));
vi.mock("./fileTransfer", () => ({
  ...transfer,
  MOBILE_FILE_TRANSFER_MAX_BYTES: 100,
  MOBILE_HOST_FS_DEFAULT_PAGE_SIZE: 24,
  resolveMobileSourceClient: () => "ios",
  startMobileHostFsRead(ref: { current: AbortController | null }) {
    ref.current?.abort();
    ref.current = new AbortController();
    return ref.current.signal;
  },
}));
vi.mock("./fileTransferManager", async () => {
  const state = await import("@t3tools/client-runtime/file-transfer/state");
  return {
    resolveFileTransferEnvironmentId: state.resolveFileTransferEnvironmentId,
    resolveFileTransferHostKey: state.resolveFileTransferHostKey,
    useFileTransferLifecycleSnapshotForHost: () => ({ busy: false, lastNotice: null }),
    doesFileTransferCompletionMatchHost: state.doesFileTransferCompletionMatchHost,
    subscribeFileTransferCompletion: transfer.subscribeFileTransferCompletion,
  };
});
vi.mock("./fileTransferScreenPlatform", () => ({}));
vi.mock("./useFileTransferBadge", () => ({}));

it("only reads computer files on that tab, resumes the current path, and scopes it to the host", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  transfer.fetchMobileHostFsRoots.mockReset();
  transfer.listMobileHostFsDirectory.mockReset();
  transfer.subscribeFileTransferCompletion.mockClear();
  const mac = { httpBaseUrl: "http://mac.test", environmentId: EnvironmentId.make("mac") };
  const pc = { httpBaseUrl: "http://pc.test", environmentId: EnvironmentId.make("pc") };
  transfer.fetchMobileHostFsRoots.mockImplementation(async ({ connection }) => ({
    ok: true,
    roots: [],
    defaultPath: connection === mac ? "/Users" : "C:\\Users",
  }));
  const successfulList = ({ path }: { path: string }) => ({
    ok: true,
    path,
    parentPath: null,
    breadcrumbs: [],
    entries: [],
    totalCount: 0,
    skippedCount: 0,
  });
  transfer.listMobileHostFsDirectory.mockImplementation(async (request) => successfulList(request));
  const root = createRoot(document.createElement("div"));
  let data!: ReturnType<typeof useFileTransferScreenData>;
  type TestConnection = CustomServerConnection & { readonly environmentId: EnvironmentId };
  function Transfer({ connection }: { connection: TestConnection }) {
    const current = useFileTransferScreenData({
      connection,
      selectedEnvironmentId: connection.environmentId,
      appearance: "light",
    });
    useLayoutEffect(() => {
      data = current;
    }, [current]);
    return null;
  }
  const switchHost = (connection: TestConnection) =>
    act(async () => root.render(<Transfer connection={connection} />));

  try {
    await switchHost(mac);
    expect(data.activeTab).toBe("dropbox");
    expect(transfer.fetchMobileHostFsRoots).not.toHaveBeenCalled();
    expect(transfer.listMobileHostFsDirectory).not.toHaveBeenCalled();

    await act(async () => data.setActiveTab("host-fs"));
    expect(data.currentHost?.currentPath).toBe("/Users");

    let resolveOldList!: (result: ReturnType<typeof successfulList>) => void;
    const oldList = new Promise<ReturnType<typeof successfulList>>((resolve) => {
      resolveOldList = resolve;
    });
    transfer.listMobileHostFsDirectory.mockReturnValueOnce(oldList);
    await act(async () => {
      void data.loadHostDirectoryNow("/Users/Projects", "", "mtime");
    });
    const pending = transfer.listMobileHostFsDirectory.mock.lastCall?.[0];
    await act(async () => data.setActiveTab("downloads"));
    expect(pending.signal.aborted).toBe(true);

    await act(async () => data.setActiveTab("host-fs"));
    expect(data.currentHost?.currentPath).toBe("/Users/Projects");
    expect(transfer.fetchMobileHostFsRoots).toHaveBeenCalledTimes(1);

    const notice = {
      id: 1,
      hostKey: "mac",
      environmentId: mac.environmentId,
      direction: "upload",
      scope: "host-fs",
      status: "completed",
      tone: "default",
      fileName: "image.jpg",
      message: "",
      completedAtMs: 0,
    } as const;
    const completion: FileTransferCompletionEvent = {
      ...notice,
      notice,
      taskId: "upload-1",
      refreshHostDir: "/Users/Projects",
      refreshDropbox: false,
      refreshDownloads: false,
      addedDropboxItems: [],
    };
    const completeUpload = transfer.subscribeFileTransferCompletion.mock.lastCall![0];
    transfer.listMobileHostFsDirectory.mockClear();
    await act(async () => completeUpload(completion));
    expect(transfer.listMobileHostFsDirectory).toHaveBeenCalledWith(
      expect.objectContaining({ connection: mac, path: "/Users/Projects" }),
    );
    await act(async () => data.setActiveTab("dropbox"));
    transfer.listMobileHostFsDirectory.mockClear();
    await act(async () => completeUpload(completion));
    expect(transfer.listMobileHostFsDirectory).not.toHaveBeenCalled();

    await switchHost(pc);
    await act(async () => resolveOldList(successfulList({ path: "/stale" })));
    expect(transfer.fetchMobileHostFsRoots).toHaveBeenCalledTimes(1);
    expect(data.currentHost).toBeNull();

    await act(async () => data.setActiveTab("host-fs"));
    expect(data.currentHost?.currentPath).toBe("C:\\Users");
    expect(transfer.listMobileHostFsDirectory).toHaveBeenLastCalledWith(
      expect.objectContaining({ connection: pc, path: "C:\\Users" }),
    );
  } finally {
    await act(async () => data.setActiveTab("dropbox"));
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
