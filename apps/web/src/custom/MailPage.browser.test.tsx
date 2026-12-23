import "~/index.css";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

const mailFixture = vi.hoisted(() => ({
  htmlBody: null as string | null,
  textBody: "Do not click",
}));
const translationApi = vi.hoisted(() => ({ request: vi.fn() }));

vi.mock(import("./customHttpClient"), async (importOriginal) => ({
  ...(await importOriginal()),
  fetchWebCustomApi: translationApi.request,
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
  getMailButlerMessages: vi.fn(async (input?: { readonly folder?: string }) => ({
    total: 1,
    hasMore: false,
    lastSyncAt: null,
    items: [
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
        hasAttachments: false,
        attachments: [],
      },
    ],
  })),
  getMailButlerDetail: vi.fn(async () => ({
    accountId: "a1",
    accountEmail: "person@example.com",
    accountLabel: "工作",
    uid: "u1",
    folder: "inbox",
    folderLabel: "收件箱",
    fromName: "Anthropic",
    fromEmail: "sender@anthropic.com",
    to: ["person@example.com"],
    cc: [],
    subject: "Claude verification",
    date: "2026-12-21T10:00:00Z",
    isRead: false,
    isFlagged: false,
    attachments: [],
    textBody: mailFixture.textBody,
    htmlBody: mailFixture.htmlBody,
  })),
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
});
