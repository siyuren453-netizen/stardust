import "~/index.css";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

vi.mock(import("./mailButlerClient"), () => ({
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
      { key: "all" as const, label: "全部邮件", count: 1, unreadCount: 1 },
    ],
  })),
  getMailButlerMessages: vi.fn(async () => ({
    total: 1,
    hasMore: false,
    lastSyncAt: null,
    items: [
      {
        accountId: "a1",
        accountEmail: "person@example.com",
        accountLabel: "工作",
        uid: "u1",
        folder: "inbox",
        folderLabel: "收件箱",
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
    textBody: "Do not click",
    htmlBody: null,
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
}));

import { render } from "../../test/render";
import { testUiLocale } from "../../test/uiLocale";
import { MailPage } from "./MailPage";
import { applyMailButlerAction } from "./mailButlerClient";

describe("mail page", () => {
  it("loads messages, opens detail, shows the Claude warning and keeps controls safe", async () => {
    vi.clearAllMocks();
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
});
