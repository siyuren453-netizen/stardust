import "~/index.css";
import { EnvironmentId, type ScopedThreadRef, ThreadId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

const mailFixture = vi.hoisted(() => ({
  htmlBody: null as string | null,
  textBody: "Do not click",
  messages: null as ReadonlyArray<{
    accountId: string;
    accountEmail: string;
    accountLabel: string;
    uid: string;
    folder: string;
    folderLabel: string;
    fromName: string;
    fromEmail: string;
    subject: string;
    snippet: string;
    date: string;
    isRead: boolean;
    isFlagged: boolean;
    hasAttachments: boolean;
    attachments: ReadonlyArray<{ filename: string; contentType: string; size: number }>;
  }> | null,
  attachments: [] as ReadonlyArray<{ filename: string; contentType: string; size: number }>,
  refreshListener: null as
    | ((status: {
        installed: boolean;
        daemonRunning: boolean;
        lastSyncAt: string | null;
        totalUnread: number;
        accounts: readonly [];
        folders: readonly [];
      }) => void)
    | null,
  draftTarget: null as ScopedThreadRef | null,
}));
const translationApi = vi.hoisted(() => ({ request: vi.fn() }));
const transferMocks = vi.hoisted(() => ({
  triggerAnchorDownload: vi.fn(),
  enqueueWebDropboxUploads: vi.fn(),
  addFiles: vi.fn((_target: unknown, files: readonly unknown[]) => files),
}));

vi.mock(import("./customHttpClient"), async (importOriginal) => ({
  ...(await importOriginal()),
  fetchWebCustomApi: translationApi.request,
}));

vi.mock(import("./fileTransferTransport"), async (importOriginal) => ({
  ...(await importOriginal()),
  triggerAnchorDownload: transferMocks.triggerAnchorDownload,
}));

vi.mock(import("./webFileTransferManager"), async (importOriginal) => ({
  ...(await importOriginal()),
  enqueueWebDropboxUploads: transferMocks.enqueueWebDropboxUploads,
}));

vi.mock(import("./activeComposerRegistry"), async (importOriginal) => ({
  ...(await importOriginal()),
  resolveTransferDraftTarget: () => mailFixture.draftTarget,
}));

vi.mock(import("../composerDraftStore"), async (importOriginal) => {
  const original = await importOriginal();
  const originalGetState = original.useComposerDraftStore.getState.bind(
    original.useComposerDraftStore,
  );
  return {
    ...original,
    useComposerDraftStore: Object.assign(original.useComposerDraftStore, {
      getState: () => ({
        ...originalGetState(),
        addFiles: transferMocks.addFiles,
      }),
    }),
  };
});

vi.mock(import("./mailButlerBadgeStore"), async (importOriginal) => ({
  ...(await importOriginal()),
  publishMailButlerBadge: vi.fn(),
  subscribeMailRefresh: vi.fn((listener: typeof mailFixture.refreshListener) => {
    mailFixture.refreshListener = listener;
    return () => {
      if (mailFixture.refreshListener === listener) {
        mailFixture.refreshListener = null;
      }
    };
  }),
}));

vi.mock(import("./mailButlerClient"), async (importOriginal) => ({
  ...(await importOriginal()),
  getMailButlerStatus: vi.fn(async () => ({
    installed: true,
    daemonRunning: true,
    lastSyncAt: "2026-12-21T10:00:00Z",
    totalUnread: 1,
    accounts: [
      {
        id: "a1",
        email: "person@example.com",
        label: "工作",
        provider: "imap",
        inboxCount: 1,
        unreadCount: 1,
        lastSyncAt: null,
      },
    ],
    folders: [
      { key: "inbox" as const, label: "收件箱", count: 1, unreadCount: 1 },
      { key: "archive" as const, label: "其他归档", count: 0, unreadCount: 0 },
      { key: "all" as const, label: "全部邮件", count: 1, unreadCount: 1 },
    ],
  })),
  getMailButlerMessages: vi.fn(async (input?: { readonly folder?: string }) => {
    const items = mailFixture.messages ?? [
      {
        accountId: "a1",
        accountEmail: "person@example.com",
        accountLabel: "工作",
        uid: "u1",
        folder: input?.folder ?? "inbox",
        folderLabel: input?.folder === "archive" ? "其他归档" : "收件箱",
        fromName: "Anthropic",
        fromEmail: "sender@anthropic.com",
        subject: "Claude verification",
        snippet: "Please verify",
        date: "2026-12-21T10:00:00Z",
        isRead: false,
        isFlagged: false,
        hasAttachments: mailFixture.attachments.length > 0,
        attachments: [...mailFixture.attachments],
      },
    ];
    return {
      total: items.length,
      hasMore: false,
      lastSyncAt: null,
      items,
    };
  }),
  getMailButlerDetail: vi.fn(async (_accountId: string, uid = "u1", folder = "inbox") => {
    const matched = mailFixture.messages?.find((item) => item.uid === uid);
    return {
      accountId: matched?.accountId ?? "a1",
      accountEmail: matched?.accountEmail ?? "person@example.com",
      accountLabel: matched?.accountLabel ?? "工作",
      uid,
      folder: matched?.folder ?? folder,
      folderLabel: matched?.folderLabel ?? "收件箱",
      fromName: matched?.fromName ?? "Anthropic",
      fromEmail: matched?.fromEmail ?? "sender@anthropic.com",
      to: ["person@example.com"],
      cc: [],
      subject: matched?.subject ?? "Claude verification",
      date: matched?.date ?? "2026-12-21T10:00:00Z",
      isRead: matched?.isRead ?? false,
      isFlagged: matched?.isFlagged ?? false,
      attachments: matched?.attachments ?? mailFixture.attachments,
      textBody: mailFixture.textBody,
      htmlBody: mailFixture.htmlBody,
    };
  }),
  applyMailButlerAction: vi.fn(async () => ({
    ok: true as const,
    updated: 1,
    status: {
      installed: true,
      daemonRunning: true,
      lastSyncAt: null,
      totalUnread: 0,
      accounts: [],
      folders: [],
    },
  })),
  syncMailButler: vi.fn(async () => ({
    installed: true,
    daemonRunning: true,
    lastSyncAt: null,
    totalUnread: 1,
    accounts: [],
    folders: [],
    syncedMessages: 1,
  })),
  translateMailDetail: vi.fn(
    async (detail: { readonly subject: string; readonly textBody: string }) => {
      const translate = async (text: string) => {
        const response = await translationApi.request("/api/custom/translate", {
          method: "POST",
          body: JSON.stringify({ mode: "machine", text, targetLang: "zh-CN", kind: "thought" }),
        });
        return ((await response.json()) as { readonly translatedText: string }).translatedText;
      };
      const translatedSubject = await translate(detail.subject);
      const translatedText = await translate(detail.textBody);
      return {
        subject: translatedSubject,
        paragraphs: [{ original: detail.textBody, translated: translatedText }],
        fullTranslated: translatedText,
      };
    },
  ),
}));

import { render } from "../../test/render";
import { testUiLocale } from "../../test/uiLocale";
import { MailPage } from "./MailPage";
import {
  applyMailButlerAction,
  getMailButlerMessages,
  translateMailDetail,
} from "./mailButlerClient";

describe("mail page", () => {
  it("loads messages, opens detail, shows the Claude warning and keeps controls safe", async () => {
    vi.clearAllMocks();
    mailFixture.htmlBody = null;
    mailFixture.textBody = "Do not click";
    await page.viewport(390, 844);
    using _locale = testUiLocale("zh-CN");
    await using screen = await render(<MailPage />);
    await vi.waitFor(() => expect(screen.getByTestId("mail-row")).toBeTruthy());
    await userEvent.click(screen.getByTestId("mail-row"));
    await vi.waitFor(() => expect(screen.getByTestId("claude-warning")).toBeTruthy());
    expect(applyMailButlerAction).not.toHaveBeenCalledWith(
      expect.objectContaining({ action: "read" }),
    );
    expect(screen.getByRole("button", { name: "归档" })).toBeTruthy();
    expect(screen.container.querySelector('option[value="archive"]')).toBeNull();
    expect(screen.getByText("sender@anthropic.com")).toBeTruthy();
    expect(
      screen.container.querySelector(
        "button[aria-label*=删除], button[aria-label*=写信], button[aria-label*=回复], button[aria-label*=转发]",
      ),
    ).toBeNull();
    expect(screen.container.scrollWidth).toBeLessThanOrEqual(390);
    await userEvent.click(screen.getByRole("button", { name: "返回列表" }));
    expect(screen.getByTestId("mail-list")).toBeTruthy();
  });

  it("renders complete sanitized HTML and keeps safe links usable", async () => {
    vi.clearAllMocks();
    mailFixture.textBody = "HTML fallback";
    mailFixture.htmlBody =
      '<form><p>Visible body</p></form><script>window.bad = true</script><img src="https://tracking.example/pixel"><a href="https://example.com">Safe link</a><a href="javascript:alert(1)">Bad link</a>';
    using _locale = testUiLocale("zh-CN");
    await using screen = await render(<MailPage />);
    await vi.waitFor(() => expect(screen.getByTestId("mail-row")).toBeTruthy());
    await userEvent.click(screen.getByTestId("mail-row"));
    await vi.waitFor(() => expect(screen.getByText("Visible body")).toBeTruthy());
    expect(screen.container.querySelector("script, img")).toBeNull();
    const link = screen.container.querySelector('a[href="https://example.com"]');
    expect(link?.getAttribute("rel")).toBe("noopener noreferrer");
    expect(screen.container.querySelector('a[href^="javascript:"]')).toBeNull();
  });

  it("uses readable text when a pure HTML message has no text body", async () => {
    vi.clearAllMocks();
    mailFixture.textBody = "";
    mailFixture.htmlBody = "<div>First line<br>Second line</div>";
    using _locale = testUiLocale("zh-CN");
    await using screen = await render(<MailPage />);
    await vi.waitFor(() => expect(screen.getByTestId("mail-row")).toBeTruthy());
    await userEvent.click(screen.getByTestId("mail-row"));
    await userEvent.click(screen.getByRole("button", { name: "纯文本视图" }));
    expect(screen.getByText(/First line/)).toBeTruthy();
    expect(screen.getByText(/Second line/)).toBeTruthy();
  });

  it("translates the message and switches between original, translated, and bilingual views", async () => {
    vi.clearAllMocks();
    translationApi.request.mockImplementation(async (_path: string, options: RequestInit) => {
      const body = JSON.parse(String(options.body)) as { readonly text: string };
      return new Response(
        JSON.stringify({
          translatedText: body.text === "Claude verification" ? "Claude 验证" : "不要点击",
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });
    mailFixture.textBody = "Do not click";
    mailFixture.htmlBody = null;
    using _locale = testUiLocale("zh-CN");
    await using screen = await render(<MailPage />);
    await vi.waitFor(() => expect(screen.getByTestId("mail-row")).toBeTruthy());
    await userEvent.click(screen.getByTestId("mail-row"));
    await userEvent.click(screen.getByRole("button", { name: "翻译" }));
    await vi.waitFor(() => expect(screen.getByText("不要点击")).toBeTruthy());
    expect(translationApi.request).toHaveBeenCalledWith(
      "/api/custom/translate",
      expect.objectContaining({ method: "POST" }),
    );
    expect(screen.getByText("Claude 验证")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "原文" }));
    expect(screen.getByText("Do not click")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "译文" }));
    expect(screen.getByText("不要点击")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "双语" }));
    expect(screen.getByText("Do not click")).toBeTruthy();
    expect(screen.getByText("不要点击")).toBeTruthy();
  });

  it("shows the translation service's failure reason", async () => {
    vi.clearAllMocks();
    vi.mocked(translateMailDetail).mockRejectedValueOnce(new Error("Translation quota exhausted"));
    mailFixture.textBody = "Do not click";
    mailFixture.htmlBody = null;
    using _locale = testUiLocale("zh-CN");
    await using screen = await render(<MailPage />);
    await vi.waitFor(() => expect(screen.getByTestId("mail-row")).toBeTruthy());
    await userEvent.click(screen.getByTestId("mail-row"));
    await userEvent.click(screen.getByRole("button", { name: "翻译" }));
    await vi.waitFor(() => expect(screen.getByText("Translation quota exhausted")).toBeTruthy());
  });

  it("switches to the other archive folder", async () => {
    vi.clearAllMocks();
    mailFixture.messages = null;
    mailFixture.attachments = [];
    mailFixture.textBody = "Do not click";
    mailFixture.htmlBody = null;
    await page.viewport(390, 844);
    using _locale = testUiLocale("zh-CN");
    await using screen = await render(<MailPage />);
    await vi.waitFor(() => expect(screen.getByTestId("mail-folder-tabs")).toBeTruthy());
    await userEvent.click(screen.getByRole("button", { name: /其他归档/ }));
    expect(getMailButlerMessages).toHaveBeenCalledWith(
      expect.objectContaining({ folder: "archive" }),
    );
  });

  it("downloads attachments, sends them to file transfer, and attaches them to the active conversation", async () => {
    vi.clearAllMocks();
    mailFixture.messages = null;
    mailFixture.htmlBody = null;
    mailFixture.textBody = "See report";
    mailFixture.attachments = [
      { filename: "report.pdf", contentType: "application/pdf", size: 2048 },
    ];
    mailFixture.draftTarget = {
      environmentId: EnvironmentId.make("env-local"),
      threadId: ThreadId.make("thread-1"),
    };
    translationApi.request.mockImplementation(
      async () =>
        new Response(new Blob(["%PDF-1.4"], { type: "application/pdf" }), {
          status: 200,
          headers: { "content-type": "application/pdf" },
        }),
    );

    await page.viewport(1280, 900);
    await using screen = await render(<MailPage />);
    await vi.waitFor(() => expect(screen.getByTestId("mail-row")).toBeTruthy());
    await userEvent.click(screen.getByTestId("mail-row"));
    await vi.waitFor(() => expect(screen.getByText("report.pdf")).toBeTruthy());

    await userEvent.click(screen.getByRole("button", { name: "Download attachment" }));
    await vi.waitFor(() => expect(transferMocks.triggerAnchorDownload).toHaveBeenCalledTimes(1));
    expect(translationApi.request).toHaveBeenCalledWith(
      "/api/custom/mail-butler/attachment?accountId=a1&uid=u1&folder=inbox&index=0&download=1",
      expect.objectContaining({ method: "GET", throwOnHttpError: true }),
    );

    await userEvent.click(screen.getByRole("button", { name: "Send to file transfer" }));
    await vi.waitFor(() => expect(transferMocks.enqueueWebDropboxUploads).toHaveBeenCalledTimes(1));
    expect(translationApi.request).toHaveBeenCalledWith(
      "/api/custom/mail-butler/attachment?accountId=a1&uid=u1&folder=inbox&index=0&download=0",
      expect.objectContaining({ method: "GET", throwOnHttpError: true }),
    );

    await userEvent.click(screen.getByRole("button", { name: "Attach to current conversation" }));
    await vi.waitFor(() => expect(transferMocks.addFiles).toHaveBeenCalledTimes(1));
    expect(transferMocks.addFiles).toHaveBeenCalledWith(mailFixture.draftTarget, [
      expect.objectContaining({ name: "report.pdf", mimeType: "application/pdf" }),
    ]);
  });

  it("supports multi-select batch actions, keyboard shortcuts j/k/e/s/r, ignores shortcuts in search input, and refreshes on SSE", async () => {
    vi.clearAllMocks();
    mailFixture.attachments = [];
    mailFixture.htmlBody = null;
    mailFixture.textBody = "Body";
    mailFixture.messages = [
      {
        accountId: "a1",
        accountEmail: "person@example.com",
        accountLabel: "工作",
        uid: "u1",
        folder: "inbox",
        folderLabel: "收件箱",
        fromName: "Alice",
        fromEmail: "alice@example.com",
        subject: "First mail",
        snippet: "Hello 1",
        date: "2026-12-21T10:00:00Z",
        isRead: false,
        isFlagged: false,
        hasAttachments: false,
        attachments: [],
      },
      {
        accountId: "a1",
        accountEmail: "person@example.com",
        accountLabel: "工作",
        uid: "u2",
        folder: "inbox",
        folderLabel: "收件箱",
        fromName: "Bob",
        fromEmail: "bob@example.com",
        subject: "Second mail",
        snippet: "Hello 2",
        date: "2026-12-21T11:00:00Z",
        isRead: true,
        isFlagged: false,
        hasAttachments: false,
        attachments: [],
      },
    ];

    await page.viewport(1280, 900);
    await using screen = await render(<MailPage />);
    await vi.waitFor(() => expect(screen.getByText("First mail")).toBeTruthy());

    // Multi-select all and run batch star.
    await userEvent.click(screen.getByRole("checkbox", { name: "Select all messages" }));
    const listHeader = screen.getByTestId("mail-list").element().firstElementChild!;
    const batchStarButton = listHeader.querySelector<HTMLButtonElement>(
      'button[aria-label="Starred"], button[aria-label="星标"]',
    )!;
    expect(batchStarButton).toBeTruthy();
    await userEvent.click(batchStarButton);
    await vi.waitFor(() =>
      expect(applyMailButlerAction).toHaveBeenCalledWith(
        expect.objectContaining({
          accountId: "a1",
          sourceFolder: "inbox",
          uids: ["u1", "u2"],
          action: "flag",
        }),
      ),
    );

    vi.mocked(applyMailButlerAction).mockClear();

    // Keyboard j opens first message, j again moves to second, k returns to first.
    await userEvent.keyboard("j");
    await vi.waitFor(() =>
      expect(screen.getByTestId("mail-detail-content").element().textContent).toContain(
        "First mail",
      ),
    );
    await userEvent.keyboard("j");
    await vi.waitFor(() =>
      expect(screen.getByTestId("mail-detail-content").element().textContent).toContain(
        "Second mail",
      ),
    );
    await userEvent.keyboard("k");
    await vi.waitFor(() =>
      expect(screen.getByTestId("mail-detail-content").element().textContent).toContain(
        "First mail",
      ),
    );

    // Keyboard r marks unread message as read, s stars it, e archives it.
    await userEvent.keyboard("r");
    await vi.waitFor(() =>
      expect(applyMailButlerAction).toHaveBeenCalledWith(
        expect.objectContaining({ uids: ["u1"], action: "read" }),
      ),
    );
    await userEvent.keyboard("s");
    await vi.waitFor(() =>
      expect(applyMailButlerAction).toHaveBeenCalledWith(
        expect.objectContaining({ uids: ["u1"], action: "flag" }),
      ),
    );

    // Typing j/k/e/s/r while focused in search input does NOT fire shortcuts.
    vi.mocked(applyMailButlerAction).mockClear();
    const search = screen.getByTestId("mail-search");
    await userEvent.click(search);
    await userEvent.keyboard("jkesr");
    expect(applyMailButlerAction).not.toHaveBeenCalled();

    // Blur search and press e to archive selected message.
    (search.element() as HTMLElement).blur();
    await userEvent.keyboard("e");
    await vi.waitFor(() =>
      expect(applyMailButlerAction).toHaveBeenCalledWith(
        expect.objectContaining({ uids: ["u1"], action: "archive" }),
      ),
    );

    // SSE refresh pushes status and triggers message list reload while visible.
    const callsBeforeSse = vi.mocked(getMailButlerMessages).mock.calls.length;
    mailFixture.refreshListener?.({
      installed: true,
      daemonRunning: true,
      lastSyncAt: "2026-12-25T12:00:00Z",
      totalUnread: 3,
      accounts: [],
      folders: [],
    });
    await vi.waitFor(() =>
      expect(vi.mocked(getMailButlerMessages).mock.calls.length).toBeGreaterThan(callsBeforeSse),
    );
  });
});
