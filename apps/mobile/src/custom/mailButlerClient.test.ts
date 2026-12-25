import { describe, expect, it, vi } from "vite-plus/test";

const fetchCustomApi = vi.hoisted(() => vi.fn());
vi.mock("./customHttp", () => ({ fetchCustomApi }));

import {
  applyMailButlerAction,
  buildMailButlerAttachmentPath,
  formatMailReference,
  getMailButlerDetail,
  getMailButlerMessages,
  getMailButlerStatus,
  htmlToReadableText,
  maskEmailAddress,
  readableTextFromDetail,
  syncMailButler,
  translateMailDetail,
} from "./mailButlerClient";

const connection = { httpBaseUrl: "http://mail.test" };

describe("mailButlerClient", () => {
  it("masks addresses and formats a stable message reference", () => {
    expect(maskEmailAddress("siyu53@gmail.com")).toBe("si•••53@gmail.com");
    expect(maskEmailAddress("abc@example.com")).toBe("a•••@example.com");
    expect(
      formatMailReference({
        accountId: "a",
        accountEmail: "a@example.com",
        accountLabel: "A",
        uid: "1",
        folder: "inbox",
        folderLabel: "Inbox",
        fromName: "思宇",
        fromEmail: "siyu@example.com",
        subject: "测试邮件",
        date: "2026-01-01",
        isRead: false,
        isFlagged: false,
        attachments: [],
        to: [],
        cc: [],
        textBody: "正文",
        htmlBody: null,
      }),
    ).toBe("[a@example.com] Inbox | 思宇 <siyu@example.com> | 测试邮件 | 2026-01-01 | UID 1");
  });

  it("calls status and messages operations with the expected timeout", async () => {
    fetchCustomApi
      .mockResolvedValueOnce(
        Response.json({
          installed: true,
          daemonRunning: true,
          totalUnread: 3,
          accounts: [],
          folders: [],
        }),
      )
      .mockResolvedValueOnce(
        Response.json({ items: [], total: 0, hasMore: false, lastSyncAt: null }),
      );

    await expect(getMailButlerStatus(connection)).resolves.toMatchObject({
      installed: true,
      totalUnread: 3,
    });
    await expect(getMailButlerMessages(connection, { folder: "inbox" })).resolves.toMatchObject({
      items: [],
      total: 0,
    });
    expect(fetchCustomApi.mock.calls[0]?.[0]).toMatchObject({
      pathname: "/api/custom/mail-butler/status",
      timeoutMs: 20_000,
    });
    expect(fetchCustomApi.mock.calls[1]?.[0]).toMatchObject({
      pathname: "/api/custom/mail-butler/messages",
      timeoutMs: 20_000,
    });
  });

  it("posts detail, sync and action requests with the longer timeout and abort signal", async () => {
    const { signal } = new AbortController();
    const message = { accountId: "a", uid: "1", folder: "inbox" };
    const status = { installed: true, totalUnread: 2 };
    const action = {
      accountId: "a",
      sourceFolder: "inbox",
      uids: ["1"],
      action: "archive",
      targetFolder: "todo",
    } as const;
    fetchCustomApi
      .mockResolvedValueOnce(Response.json(message))
      .mockResolvedValueOnce(Response.json({ ...status, syncedMessages: 6 }))
      .mockResolvedValueOnce(Response.json({ ok: true, updated: 1, status }));

    await expect(getMailButlerDetail(connection, message, signal)).resolves.toEqual(message);
    await expect(syncMailButler(connection, { full: true }, signal)).resolves.toMatchObject({
      syncedMessages: 6,
    });
    await expect(applyMailButlerAction(connection, action, signal)).resolves.toEqual({
      ok: true,
      updated: 1,
      status,
    });
    for (const [operation, body] of [
      ["detail", message],
      ["sync", { full: true }],
      ["action", action],
    ] as const) {
      expect(fetchCustomApi).toHaveBeenCalledWith({
        connection,
        pathname: `/api/custom/mail-butler/${operation}`,
        method: "POST",
        includeJsonContentType: true,
        body: JSON.stringify(body),
        timeoutMs: 60_000,
        signal,
      });
    }
  });

  it.each([
    [401, "Reconnect to your computer"],
    [403, "permission to access Mail"],
    [404, "Update and restart Stardust"],
    [503, "temporarily unavailable"],
  ])("explains HTTP %s even without a JSON error", async (status, message) => {
    fetchCustomApi.mockResolvedValueOnce(new Response("Not JSON", { status }));
    await expect(getMailButlerStatus(connection)).rejects.toThrow(message);
  });

  it("preserves an error returned by the host", async () => {
    fetchCustomApi.mockResolvedValueOnce(
      Response.json({ error: "Mailbox unavailable" }, { status: 503 }),
    );
    await expect(getMailButlerStatus(connection)).rejects.toThrow("Mailbox unavailable");
  });

  it("extracts readable text from HTML and falls back when textBody is empty", () => {
    const html = `<head><style>.hidden{display:none}</style></head><body><h1>Hello &amp; welcome</h1><p>First<br>line</p><script>alert('no')</script></body>`;
    expect(htmlToReadableText(html)).toBe("Hello & welcome\nFirst\nline");
    expect(
      readableTextFromDetail({
        accountId: "a",
        accountEmail: "a@example.com",
        accountLabel: "A",
        uid: "html-1",
        folder: "inbox",
        folderLabel: "Inbox",
        fromName: "Sender",
        fromEmail: "sender@example.com",
        subject: "HTML",
        date: "2026-01-01",
        isRead: true,
        isFlagged: false,
        attachments: [],
        to: ["a@example.com"],
        cc: [],
        textBody: "",
        htmlBody: "<div>Rendered from HTML</div>",
      }),
    ).toBe("Rendered from HTML");
  });

  it("translates a detail and reuses the account-folder-UID cache", async () => {
    fetchCustomApi.mockClear();
    fetchCustomApi.mockImplementation(() =>
      Promise.resolve(Response.json({ ok: true, translatedText: "中文译文" })),
    );
    const detail = {
      accountId: "translate-account",
      accountEmail: "a@example.com",
      accountLabel: "A",
      uid: "translate-1",
      folder: "inbox",
      folderLabel: "Inbox",
      fromName: "Sender",
      fromEmail: "sender@example.com",
      subject: "Subject to translate",
      date: "2026-01-01",
      isRead: true,
      isFlagged: false,
      attachments: [],
      to: ["a@example.com"],
      cc: [],
      textBody: "Paragraph to translate",
      htmlBody: null,
    } as const;
    const first = await translateMailDetail(connection, detail);
    const second = await translateMailDetail(connection, detail);
    expect(first).toEqual({
      subject: "中文译文",
      paragraphs: [{ original: "Paragraph to translate", translated: "中文译文" }],
      fullTranslated: "中文译文",
    });
    expect(second).toBe(first);
    expect(fetchCustomApi).toHaveBeenCalledTimes(2);
    expect(fetchCustomApi).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        pathname: "/api/custom/translate",
        timeoutMs: 30_000,
        body: expect.stringContaining('"mode":"machine"'),
      }),
    );
    const other = { httpBaseUrl: "http://other-mail.test" };
    const controller = new AbortController();
    await translateMailDetail(other, detail, "en", controller.signal);
    expect(fetchCustomApi.mock.calls[2]?.[0].signal).toBe(controller.signal);
    expect(fetchCustomApi).toHaveBeenCalledTimes(4);
    expect(fetchCustomApi.mock.calls[2]?.[0].body).toContain('"targetLang":"en"');
    await translateMailDetail(other, detail);
    await translateMailDetail(connection, detail, "en");
    expect(fetchCustomApi).toHaveBeenCalledTimes(8);
    const cancelled = new AbortController();
    const one = { ...detail, subject: "", uid: "retry" };
    const pending = Promise.withResolvers<Response>();
    fetchCustomApi.mockReturnValueOnce(pending.promise);
    const old = translateMailDetail(connection, one, "en", cancelled.signal);
    cancelled.abort();
    const retry = translateMailDetail(connection, one, "en");
    pending.resolve(Response.json({ ok: true, translatedText: "stale" }));
    await expect(old).rejects.toMatchObject({ name: "AbortError" });
    await expect(retry).resolves.toMatchObject({ fullTranslated: "中文译文" });
    for (let index = 0; index < 49; index++) {
      await translateMailDetail(connection, { ...one, uid: String(index) }, "en");
    }
    expect(await translateMailDetail(connection, one, "en")).toBe(await retry);
    await translateMailDetail(connection, { ...one, uid: "newest" }, "en");
    expect(await translateMailDetail(connection, one, "en")).not.toBe(await retry);
  });

  it("builds attachment download paths matching the backend contract", () => {
    expect(
      buildMailButlerAttachmentPath({
        accountId: "acc-1",
        uid: "42",
        folder: "inbox",
        index: 0,
        download: false,
      }),
    ).toBe(
      "/api/custom/mail-butler/attachment?accountId=acc-1&uid=42&folder=inbox&index=0&download=0",
    );
    expect(
      buildMailButlerAttachmentPath({
        accountId: "acc-1",
        uid: "42",
        folder: "bills",
        index: 2,
        download: true,
      }),
    ).toBe(
      "/api/custom/mail-butler/attachment?accountId=acc-1&uid=42&folder=bills&index=2&download=1",
    );
  });
});
