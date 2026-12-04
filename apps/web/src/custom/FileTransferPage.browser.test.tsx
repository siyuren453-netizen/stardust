import { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";

import { act, render } from "../../test/render";
import { KeepAliveHiddenContext } from "../components/chat/backgroundThread";
import type {
  FileTransferDeleteResult,
  FileTransferItem,
  FileTransferSendTextResult,
  FileTransferUploadResult,
  HostFsEntry,
} from "./fileTransferClient";
import { fetchHostFsRoots, listHostFsDirectory } from "./fileTransferClient";
import { fileTransferText } from "./i18n/fileTransferText";
import type { MultiHostEnvironmentsResult } from "./multiHostEnvironments";

interface Deferred<T> {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
  readonly reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const mocks = vi.hoisted(() => {
  const sendFileTransferText =
    vi.fn<
      (input: {
        readonly text: string;
        readonly environmentId?: EnvironmentId;
      }) => Promise<FileTransferSendTextResult>
    >();
  const toastAdd = vi.fn();
  const deleteFileTransferItem =
    vi.fn<
      (id: string, options?: { environmentId?: EnvironmentId }) => Promise<FileTransferDeleteResult>
    >();
  const listFileTransferItems = vi.fn(async (_input?: { environmentId?: EnvironmentId }) => ({
    ok: true as const,
    data: {
      version: 1,
      retentionDays: 7,
      maxFileBytes: 500 * 1024 * 1024,
      items: [] as readonly FileTransferItem[],
    },
  }));
  const fetchHostFsRoots = vi.fn(async () => ({
    ok: true as const,
    data: {
      roots: [],
      defaultPath: "",
    },
  }));
  const sseUnsubscribe = vi.fn();
  const subscribeFileTransferEvents = vi.fn(() => sseUnsubscribe);
  const useMultiHostEnvironments = vi.fn<() => MultiHostEnvironmentsResult>(() => ({
    targets: [],
    allTargets: [],
    primaryEnvironmentId: null,
    isMultiHost: false,
    labelById: new Map(),
  }));
  return {
    sendFileTransferText,
    toastAdd,
    deleteFileTransferItem,
    listFileTransferItems,
    fetchHostFsRoots,
    sseUnsubscribe,
    subscribeFileTransferEvents,
    useMultiHostEnvironments,
  };
});

vi.mock("./multiHostEnvironments", () => ({
  useMultiHostEnvironments: mocks.useMultiHostEnvironments,
}));

vi.mock("../components/ui/toast", () => ({
  toastManager: {
    add: mocks.toastAdd,
  },
}));

vi.mock("./fileTransferClient", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./fileTransferClient")>();
  return {
    ...actual,
    listFileTransferItems: mocks.listFileTransferItems,
    fetchHostFsRoots: mocks.fetchHostFsRoots,
    listHostFsDirectory: vi.fn(async () => ({
      ok: true as const,
      data: {
        path: "",
        parentPath: null,
        breadcrumbs: [],
        entries: [],
        totalCount: 0,
        skippedCount: 0,
      },
    })),
    subscribeFileTransferEvents: mocks.subscribeFileTransferEvents,
    sendFileTransferText: mocks.sendFileTransferText,
    deleteFileTransferItem: mocks.deleteFileTransferItem,
  };
});

import { FileTransferPage, restoreTextDraftAfterFailedSend } from "./FileTransferPage";
import { enqueueWebDropboxUploads } from "./webFileTransferManager";

function makeTextItem(id: string, text: string): FileTransferItem {
  return {
    id,
    kind: "text",
    name: text.slice(0, 24),
    mimeType: "text/plain; charset=utf-8",
    sizeBytes: text.length,
    textContent: text,
    textPreview: text,
    hasFullText: true,
    isImage: false,
    sourceClient: "web",
    sourceLabel: "网页端",
    createdAt: "2026-12-01T00:00:00.000Z",
    expiresAt: "2026-12-08T00:00:00.000Z",
  };
}

function setTextareaValue(textarea: HTMLTextAreaElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
  setter?.call(textarea, value);
  textarea.dispatchEvent(new Event("input", { bubbles: true }));
}

function pressCtrlEnter(textarea: HTMLTextAreaElement): void {
  textarea.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: "Enter",
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    }),
  );
}

it("keeps long names above metadata and actions at 393px while hiding system files", async () => {
  const root = "C:\\";
  const filename = "meeting-notes-and-actions-for-next-week.txt";
  const entries: HostFsEntry[] = [filename, "Desktop.ini", "Thumbs.db", ".DS_Store"].map(
    (name) => ({ name, path: root + name, kind: "file", size: 2048, mtimeMs: 0, isImage: false }),
  );
  vi.mocked(fetchHostFsRoots).mockResolvedValueOnce({
    ok: true,
    data: { defaultPath: root, roots: [{ id: "drive-c", label: "C:", path: root, kind: "drive" }] },
  });
  vi.mocked(listHostFsDirectory).mockResolvedValueOnce({
    ok: true,
    data: {
      path: root,
      parentPath: null,
      breadcrumbs: [{ name: "C:", path: root }],
      entries,
      totalCount: entries.length,
      skippedCount: 0,
      effectiveSort: "mtime",
    },
  });
  await page.viewport(393, 852);
  try {
    await using screen = await render(<FileTransferPage />);
    await screen.getByRole("tab", { name: /Host files|主机文件|电脑文件/ }).click();
    const name = screen.getByText(filename, { exact: true });
    await expect.element(name).toBeVisible();
    const search = screen.getByRole("textbox", { name: fileTransferText("Search folder aria") });
    const sort = screen.getByRole("combobox", { name: fileTransferText("Sort files") });
    await expect.element(sort).toBeVisible();
    const searchBounds = search.element().getBoundingClientRect();
    const sortBounds = sort.element().getBoundingClientRect();
    expect(sortBounds.top).toBeLessThan(searchBounds.bottom);
    expect(sortBounds.left).toBeGreaterThanOrEqual(searchBounds.right);
    const nameRect = name.element().getBoundingClientRect();
    const preview = screen.getByRole("button", {
      name: new RegExp(`^(Preview|预览) ${filename}$`),
    });
    const previewRect = preview.element().getBoundingClientRect();
    expect(nameRect.bottom).toBeLessThanOrEqual(previewRect.top + 1);
    expect(previewRect.right).toBeLessThanOrEqual(393);
    expect(screen.container.textContent).not.toMatch(/desktop\.ini|thumbs\.db|\.ds_store/i);
    expect(screen.getByText("C:", { exact: true }).elements()).toHaveLength(1);
  } finally {
    await page.viewport(1280, 800);
  }
});

describe("FileTransferPage handleSendText draft preservation", () => {
  it("restores failed draft only when the user has not entered new text", () => {
    expect(restoreTextDraftAfterFailedSend("", "第一段文字")).toBe("第一段文字");
    expect(restoreTextDraftAfterFailedSend("第二段新输入", "第一段文字")).toBe("第二段新输入");
  });

  it("keeps new text typed while waiting for the first send response and prevents duplicate submits", async () => {
    mocks.sendFileTransferText.mockReset();
    mocks.toastAdd.mockReset();

    const firstRequest = createDeferred<FileTransferSendTextResult>();
    mocks.sendFileTransferText.mockImplementationOnce(() => firstRequest.promise);

    await using screen = await render(<FileTransferPage />);

    const textarea = screen.container.querySelector("textarea");
    expect(textarea).not.toBeNull();

    // 1. Enter first draft and submit via Ctrl+Enter (twice in the same tick to test concurrency safety).
    await act(async () => {
      setTextareaValue(textarea!, "第一段文字");
    });
    expect(textarea!.value).toBe("第一段文字");

    await act(async () => {
      pressCtrlEnter(textarea!);
      pressCtrlEnter(textarea!);
    });

    expect(mocks.sendFileTransferText).toHaveBeenCalledTimes(1);
    expect(mocks.sendFileTransferText).toHaveBeenCalledWith({ text: "第一段文字" });
    expect(textarea!.value).toBe("");

    // 2. While first request is still pending, user types a second message (and even hits Ctrl+Enter).
    await act(async () => {
      setTextareaValue(textarea!, "第二段新输入");
    });
    expect(textarea!.value).toBe("第二段新输入");

    await act(async () => {
      pressCtrlEnter(textarea!);
    });
    expect(mocks.sendFileTransferText).toHaveBeenCalledTimes(1);
    expect(textarea!.value).toBe("第二段新输入");

    // 3. First request succeeds -> first item appears in list, second draft stays intact.
    await act(async () => {
      firstRequest.resolve({
        ok: true,
        version: 2,
        item: makeTextItem("text-1", "第一段文字"),
      });
      await Promise.resolve();
    });

    expect(textarea!.value).toBe("第二段新输入");
    expect(screen.container.textContent).toContain("第一段文字");
  });

  it("restores the failed draft when idle, but preserves new input typed before failure settles", async () => {
    mocks.sendFileTransferText.mockReset();
    mocks.toastAdd.mockReset();

    const failedIdleRequest = createDeferred<FileTransferSendTextResult>();
    const failedWithNewInputRequest = createDeferred<FileTransferSendTextResult>();
    mocks.sendFileTransferText
      .mockImplementationOnce(() => failedIdleRequest.promise)
      .mockImplementationOnce(() => failedWithNewInputRequest.promise);

    await using screen = await render(<FileTransferPage />);

    const textarea = screen.container.querySelector("textarea");
    expect(textarea).not.toBeNull();

    // Case A: User does not type anything while sending -> draft is restored on failure.
    await act(async () => {
      setTextareaValue(textarea!, "失败后应恢复");
    });
    await act(async () => {
      pressCtrlEnter(textarea!);
    });
    expect(textarea!.value).toBe("");

    await act(async () => {
      failedIdleRequest.resolve({ ok: false, error: "网络断开" });
      await Promise.resolve();
    });
    expect(textarea!.value).toBe("失败后应恢复");

    // Case B: User types new content while request is in flight -> failure must NOT overwrite new content.
    await act(async () => {
      setTextareaValue(textarea!, "第一段会失败");
    });
    await act(async () => {
      pressCtrlEnter(textarea!);
    });
    await act(async () => {
      setTextareaValue(textarea!, "新输入的第二段");
    });
    await act(async () => {
      failedWithNewInputRequest.resolve({ ok: false, error: "服务端超时" });
      await Promise.resolve();
    });
    expect(textarea!.value).toBe("新输入的第二段");
  });

  it("keeps pending sends, upload receipts and drafts with the originating host", async () => {
    const hostA = EnvironmentId.make("host-a");
    const hostB = EnvironmentId.make("host-b");
    let selected = hostA;
    const environments = [hostA, hostB].map((environmentId) => ({
      environmentId,
      label: environmentId,
      isPrimary: environmentId === selected,
      connected: true,
      presentation: null,
    }));
    const failedText = createDeferred<FileTransferSendTextResult>();
    const otherText = createDeferred<FileTransferSendTextResult>();
    const deleteOnA = createDeferred<FileTransferDeleteResult>();
    const upload = createDeferred<FileTransferUploadResult>();
    const uploadedFile: FileTransferItem = {
      ...makeTextItem("a-file", "A-upload.txt"),
      kind: "file",
    };
    const sentOnB = makeTextItem("b-text", "B 的文字");
    const retriedOnA = makeTextItem("a-text", "A 的文字");
    const itemOnA = makeTextItem("same-id", "A 要删除的记录");
    const itemOnB = makeTextItem("same-id", "B 要保留的记录");
    const aRefresh = createDeferred<Awaited<ReturnType<typeof mocks.listFileTransferItems>>>();
    const emptyList = {
      ok: true as const,
      data: { version: 1, retentionDays: 7, maxFileBytes: 1000, items: [] },
    };
    mocks.toastAdd.mockClear();
    mocks.sendFileTransferText.mockReset();
    mocks.sendFileTransferText
      .mockImplementationOnce(() => failedText.promise)
      .mockImplementationOnce(() => otherText.promise)
      .mockResolvedValueOnce({ ok: true, version: 4, item: retriedOnA });
    mocks.deleteFileTransferItem.mockReset().mockImplementationOnce(() => deleteOnA.promise);
    mocks.listFileTransferItems
      .mockResolvedValueOnce({
        ...emptyList,
        data: { ...emptyList.data, items: [itemOnA] },
      })
      .mockResolvedValueOnce({
        ...emptyList,
        data: { ...emptyList.data, items: [itemOnB] },
      })
      .mockImplementationOnce(() => aRefresh.promise)
      .mockResolvedValueOnce({
        ...emptyList,
        data: { ...emptyList.data, version: 2, items: [sentOnB, itemOnB] },
      });

    await mocks.useMultiHostEnvironments.withImplementation(
      () => ({
        primaryEnvironmentId: selected,
        targets: environments,
        allTargets: environments,
        labelById: new Map(environments.map((entry) => [entry.environmentId, entry.label])),
        isMultiHost: true,
      }),
      async () => {
        // Both hosts are supplied by the environment hook instead of routing.
        await using screen = await render(<FileTransferPage />);
        const textarea = () => screen.container.querySelector("textarea")!;
        const switchHost = async (host: EnvironmentId) => {
          selected = host;
          await screen.rerender(<FileTransferPage />);
        };
        await act(() => setTextareaValue(textarea(), "A 的文字"));
        await act(() => {
          pressCtrlEnter(textarea());
          screen.container
            .querySelector<HTMLButtonElement>(
              'button[aria-label="Delete"], button[aria-label="删除"]',
            )!
            .click();
          enqueueWebDropboxUploads([new File(["a"], uploadedFile.name)], {
            environmentId: hostA,
            uploadImpl: () => ({ promise: upload.promise, cancel: vi.fn() }),
          });
        });

        await switchHost(hostB);
        expect(textarea().value).toBe("");
        await act(() => setTextareaValue(textarea(), "B 的文字"));
        await act(() => pressCtrlEnter(textarea()));
        await act(() => setTextareaValue(textarea(), "B 的新草稿"));
        await act(() => {
          failedText.resolve({ ok: false, error: "A 发送失败" });
          deleteOnA.resolve({ ok: true, version: 2, deletedId: itemOnA.id });
          upload.resolve({ ok: true, version: 3, item: uploadedFile });
        });
        expect(mocks.deleteFileTransferItem).toHaveBeenCalledWith(itemOnA.id, {
          environmentId: hostA,
        });
        expect(mocks.sendFileTransferText.mock.calls).toEqual([
          [{ environmentId: hostA, text: "A 的文字" }],
          [{ environmentId: hostB, text: "B 的文字" }],
        ]);
        expect(textarea().value).toBe("B 的新草稿");
        expect(screen.container.textContent).not.toContain(uploadedFile.name);
        expect(screen.container.textContent).toContain(itemOnB.name);
        expect(mocks.toastAdd).not.toHaveBeenCalled();

        await switchHost(hostA);
        expect(textarea().value).toBe("A 的文字");
        expect(screen.container.textContent).toContain(uploadedFile.name);
        expect(screen.container.textContent).not.toContain(itemOnA.name);
        expect(mocks.toastAdd).toHaveBeenCalledWith({ type: "error", title: "A 发送失败" });
        await act(() => otherText.resolve({ ok: true, version: 2, item: sentOnB }));
        expect(screen.container.textContent).not.toContain("B 的文字");
        await act(() =>
          aRefresh.resolve({
            ...emptyList,
            data: { ...emptyList.data, version: 3, items: [uploadedFile] },
          }),
        );
        await act(() => pressCtrlEnter(textarea()));
        expect(mocks.sendFileTransferText).toHaveBeenLastCalledWith({
          environmentId: hostA,
          text: "A 的文字",
        });
        expect(textarea().value).toBe("");
        await switchHost(hostB);
        expect(textarea().value).toBe("B 的新草稿");
        expect(screen.container.textContent).toContain("B 的文字");
        expect(screen.container.textContent).not.toContain(uploadedFile.name);
        const removed = environments.pop()!;
        await switchHost(hostA);
        environments.push(removed);
        await switchHost(hostB);
        expect(textarea().value).toBe("");
      },
    );
  });

  it("tears down SSE and global paste listener when keep-alive hidden and refreshes silently on resume without resetting host roots", async () => {
    mocks.subscribeFileTransferEvents.mockClear();
    mocks.sseUnsubscribe.mockClear();
    mocks.listFileTransferItems.mockClear();
    mocks.fetchHostFsRoots.mockClear();
    mocks.toastAdd.mockClear();

    await using screen = await render(
      <KeepAliveHiddenContext value={false}>
        <FileTransferPage />
      </KeepAliveHiddenContext>,
    );

    await vi.waitFor(() => expect(mocks.subscribeFileTransferEvents).toHaveBeenCalledTimes(1));
    expect(mocks.fetchHostFsRoots).toHaveBeenCalledTimes(1);
    expect(mocks.listFileTransferItems).toHaveBeenCalledTimes(1);

    // Parking the page tears down SSE immediately and prevents window paste hijacking.
    await screen.rerender(
      <KeepAliveHiddenContext value={true}>
        <FileTransferPage />
      </KeepAliveHiddenContext>,
    );
    expect(mocks.sseUnsubscribe).toHaveBeenCalledTimes(1);

    const textarea = screen.container.querySelector("textarea")!;
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", "should-not-hijack-while-hidden");
    const pasteEvent = new ClipboardEvent("paste", {
      clipboardData,
      bubbles: true,
      cancelable: true,
    });
    await act(async () => {
      window.dispatchEvent(pasteEvent);
    });
    expect(textarea.value).toBe("");

    // Returning reconnects SSE and refreshes dropbox silently without reloading host roots.
    await screen.rerender(
      <KeepAliveHiddenContext value={false}>
        <FileTransferPage />
      </KeepAliveHiddenContext>,
    );
    await vi.waitFor(() => expect(mocks.subscribeFileTransferEvents).toHaveBeenCalledTimes(2));
    expect(mocks.listFileTransferItems).toHaveBeenCalledTimes(2);
    expect(mocks.fetchHostFsRoots).toHaveBeenCalledTimes(1);
  });

  it("shows wide split panes, keeps text composer expanded, separates clear actions from upload zone, and accepts Ctrl+V text from any tab", async () => {
    mocks.listFileTransferItems.mockResolvedValue({
      ok: true,
      data: {
        version: 1,
        retentionDays: 7,
        maxFileBytes: 500 * 1024 * 1024,
        items: [makeTextItem("t-1", "跨设备测试文字")],
      },
    });
    await page.viewport(1280, 800);
    await using screen = await render(<FileTransferPage />);

    // Both host-fs and dropbox headings are visible side-by-side at >= 900px
    const uploadZone = screen.container.querySelector("[data-dropbox-upload-zone]")!;
    const listToolbar = screen.container.querySelector("[data-dropbox-list-toolbar]")!;
    expect(uploadZone).not.toBeNull();
    expect(listToolbar).not.toBeNull();
    expect(uploadZone.textContent).not.toContain(fileTransferText("Clear expired"));
    expect(uploadZone.textContent).not.toContain(fileTransferText("Clear all"));
    expect(listToolbar.textContent).toContain(fileTransferText("Clear expired"));
    expect(listToolbar.textContent).toContain(fileTransferText("Clear all"));
    expect(listToolbar.textContent).toContain(fileTransferText("Retention policy", { days: 7 }));
    expect(listToolbar.textContent).not.toContain("1 items");

    // Text composer is expanded by default (no <details>)
    expect(screen.container.querySelector("details")).toBeNull();
    await expect
      .element(screen.getByRole("textbox", { name: fileTransferText("Text input aria") }))
      .toBeVisible();

    // Narrow mode on host-fs tab: Ctrl+V text paste still populates dropbox textarea
    await page.viewport(640, 800);
    try {
      await screen.getByRole("tab", { name: /Host files|电脑文件/ }).click();
      const clipboardData = new DataTransfer();
      clipboardData.setData("text/plain", "从电脑文件标签直接粘贴");
      await act(async () => {
        window.dispatchEvent(
          new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
        );
      });
      const textarea = screen.container.querySelector("textarea")!;
      expect(textarea.value).toBe("从电脑文件标签直接粘贴");
    } finally {
      await page.viewport(1280, 800);
    }
  });
});
