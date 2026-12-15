import { EnvironmentId } from "@t3tools/contracts";
import { act, createContext, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import { createFileTransferScreenActions } from "./createFileTransferScreenActions";
import type { CustomServerConnection } from "./customHttp";
import type { FileTransferCompletionEvent } from "./fileTransferManager";
import { useFileTransferScreenData } from "./useFileTransferScreenData";

const transfer = vi.hoisted(() => ({
  fetchMobileHostFsRoots: vi.fn(),
  pickTransferDocumentsAsync: vi.fn(),
  listDownloadedMobileFiles: vi.fn(async () => ({ files: [], totalBytes: 0 })),
  listMobileHostFsDirectory: vi.fn(),
  subscribeTransferList: vi.fn(() => () => {}),
  subscribeFileTransferCompletion: vi.fn<
    (listener: (event: FileTransferCompletionEvent) => void) => () => void
  >(() => () => {}),
}));

vi.mock("@react-navigation/native", () => ({ useIsFocused: () => true }));
vi.mock("expo-haptics", () => ({
  notificationAsync: async () => {},
  selectionAsync: async () => {},
  NotificationFeedbackType: { Success: "success" },
}));
vi.mock("react-native", () => ({
  AppState: { currentState: "active", addEventListener: () => ({ remove() {} }) },
  Platform: { OS: "ios" },
  Keyboard: { dismiss() {} },
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ bottom: 0, left: 0, right: 0, top: 0 }),
}));
vi.mock("../components/ui/Dialog", () => ({}));
vi.mock("../components/ui/RefreshControl", () => ({ RefreshControl: () => null }));
vi.mock("../components/ui/ScreenScrollView", () => ({
  ScreenScrollViewBottomInset: createContext(0),
}));
vi.mock("../features/layout/workspace/WorkspaceTabsContext", () => ({
  useWorkspaceTabs: () => undefined,
}));
vi.mock("./downloadedFiles", () => ({
  listDownloadedMobileFiles: transfer.listDownloadedMobileFiles,
  countDownloadedFilesByCategory: () => ({}),
  filterDownloadedMobileFiles: (files: unknown) => files,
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
vi.mock("./fileTransferScreenPlatform", () => ({
  pickTransferDocumentsAsync: transfer.pickTransferDocumentsAsync,
}));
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

it("exits loading after a download list failure and recovers on refresh", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  transfer.listDownloadedMobileFiles.mockRejectedValueOnce(new Error("Storage unavailable"));
  const root = createRoot(document.createElement("div"));
  let data!: ReturnType<typeof useFileTransferScreenData>;
  function Transfer() {
    const current = useFileTransferScreenData({
      connection: null,
      selectedEnvironmentId: null,
      appearance: "light",
    });
    useLayoutEffect(() => {
      data = current;
    }, [current]);
    return null;
  }

  try {
    await act(async () => root.render(<Transfer />));
    expect(data.downloadsLoading).toBe(false);
    expect(data.downloadsLoaded).toBe(false);
    expect(data.downloadsError).toBeTruthy();

    await act(async () => data.refreshDownloadedFilesNow());
    expect(data.downloadsLoaded).toBe(true);
    expect(data.downloadsError).toBeNull();

    transfer.listDownloadedMobileFiles.mockRejectedValueOnce(new Error("Storage unavailable"));
    await act(async () => data.refreshDownloadedFilesNow());
    expect(data.downloadsLoading).toBe(false);
    expect(data.downloadsLoaded).toBe(true);
    expect(data.downloadsError).toBeTruthy();
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("keeps the loaded computer files and retries the same page after a failed read", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const connection = { httpBaseUrl: "http://mac.test", environmentId: EnvironmentId.make("mac") };
  const firstFile = { path: "/Users/a.txt", name: "a.txt", kind: "file" };
  const secondFile = { path: "/Users/b.txt", name: "b.txt", kind: "file" };
  transfer.fetchMobileHostFsRoots.mockResolvedValue({ ok: true, roots: [], defaultPath: "/Users" });
  const page = {
    ok: true,
    path: "/Users",
    parentPath: null,
    breadcrumbs: [],
    totalCount: 2,
    skippedCount: 0,
  };
  transfer.listMobileHostFsDirectory
    .mockReset()
    .mockResolvedValueOnce({ ...page, entries: [firstFile], nextCursor: "page-two" })
    .mockResolvedValueOnce({ ok: false, error: "Connection lost" })
    .mockResolvedValueOnce({ ...page, entries: [secondFile] });

  const root = createRoot(document.createElement("div"));
  let data!: ReturnType<typeof useFileTransferScreenData>;
  function Transfer() {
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

  try {
    await act(async () => root.render(<Transfer />));
    await act(async () => data.setActiveTab("host-fs"));
    const actions = createFileTransferScreenActions(data);
    await act(async () => {
      actions.loadMoreHostFsEntries();
      actions.loadMoreHostFsEntries();
    });
    expect(transfer.listMobileHostFsDirectory).toHaveBeenCalledTimes(2);
    expect(data.currentHost?.listError).toBeNull();
    expect(data.currentHost?.loadMoreError).toBe("Connection lost");
    expect(data.currentHost?.entries).toEqual([firstFile]);

    await act(async () => createFileTransferScreenActions(data).loadMoreHostFsEntries());
    expect(transfer.listMobileHostFsDirectory).toHaveBeenLastCalledWith(
      expect.objectContaining({ path: "/Users", offset: 1, cursor: "page-two" }),
    );
    expect(data.currentHost?.loadMoreError).toBeNull();
    expect(data.currentHost?.entries).toEqual([firstFile, secondFile]);
  } finally {
    await act(async () => data.setActiveTab("dropbox"));
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("opens a single native picker on rapid taps and allows another pick after cancelling", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const connection = { httpBaseUrl: "http://mac.test", environmentId: EnvironmentId.make("mac") };
  const cancelledSelection = { assets: [], error: null };
  let cancelPick!: (result: typeof cancelledSelection) => void;
  const selection = new Promise<typeof cancelledSelection>((resolve) => {
    cancelPick = resolve;
  });
  transfer.pickTransferDocumentsAsync
    .mockReset()
    .mockReturnValueOnce(selection)
    .mockResolvedValueOnce(cancelledSelection);

  const root = createRoot(document.createElement("div"));
  let data!: ReturnType<typeof useFileTransferScreenData>;
  function Transfer() {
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

  try {
    await act(async () => root.render(<Transfer />));
    const actions = createFileTransferScreenActions(data);
    let firstPick!: Promise<void>;
    await act(async () => {
      firstPick = actions.handlePickDocuments();
      await actions.handlePickDocuments();
    });
    expect(transfer.pickTransferDocumentsAsync).toHaveBeenCalledTimes(1);
    expect(createFileTransferScreenActions(data).canUpload).toBe(false);

    await act(async () => {
      cancelPick(cancelledSelection);
      await firstPick;
    });
    expect(createFileTransferScreenActions(data).canUpload).toBe(true);
    await act(async () => createFileTransferScreenActions(data).handlePickDocuments());
    expect(transfer.pickTransferDocumentsAsync).toHaveBeenCalledTimes(2);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
