import { describe, expect, it, vi } from "vite-plus/test";

import { act, render } from "../../test/render";
import { KeepAliveHiddenContext } from "../components/chat/backgroundThread";
import type { FileTransferItem, FileTransferSendTextResult } from "./fileTransferClient";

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
    vi.fn<(input: { readonly text: string }) => Promise<FileTransferSendTextResult>>();
  const toastAdd = vi.fn();
  const listFileTransferItems = vi.fn(async () => ({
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
  return {
    sendFileTransferText,
    toastAdd,
    listFileTransferItems,
    fetchHostFsRoots,
    sseUnsubscribe,
    subscribeFileTransferEvents,
  };
});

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
  };
});

import { FileTransferPage, restoreTextDraftAfterFailedSend } from "./FileTransferPage";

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

    await using screen = await render(<FileTransferPage />, { router: false });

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

    await using screen = await render(<FileTransferPage />, { router: false });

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
      { router: false },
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
});
