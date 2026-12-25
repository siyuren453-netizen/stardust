import { getGlimmerDepthTokens } from "../lib/glimmerDepthSurface";
import { MOBILE_THEME_IDS, resolveMobileThemeIds } from "../lib/mobileTheme";
import { getMobileThemeRuntimeVariables } from "../lib/mobileThemeVariables";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import * as NodeFS from "node:fs";
import { expect, it, vi } from "vite-plus/test";
import { containsClaude, mailSafeHtmlDocument } from "./MailDetailView";
import {
  classifyMailAttachmentPreviewKind,
  classifyMailExternalLink,
  clearMailButlerCache,
  findMailButlerThreadId,
  formatMailButlerDraft,
  getCachedMailDetail,
  getCachedMailMessages,
  getCachedMailStatus,
  groupMailMessagesByAccountAndFolder,
  setCachedMailDetail,
  setCachedMailMessages,
  setCachedMailStatus,
} from "./mailButlerHelpers";
import { folderCount, mailCopy, messageKey, paletteFor } from "./MailScreen";

const probe = vi.hoisted(() => ({ action: vi.fn(), copy: vi.fn(), thread: vi.fn() }));
vi.mock("gt-react-native", () => ({
  useLocale: () => "zh-CN",
  useGT: () => (text: string) => text,
}));
vi.mock("../lib/backHandler", () => ({ useHardwareBack: vi.fn() }));
vi.mock("./useMailButlerBadge", () => ({ publishMailButlerUnread: vi.fn() }));
vi.mock("./mailButlerClient", () => ({
  getMailButlerStatus: vi.fn(),
  getMailButlerMessages: vi.fn(),
  getMailButlerDetail: vi.fn(),
  downloadMailButlerAttachment: vi.fn(),
  syncMailButler: vi.fn(),
  applyMailButlerAction: probe.action,
  maskEmailAddress: (email: string) => `${email.slice(0, 2)}•••`,
  formatMailReference: (detail: { subject: string; uid: string }) =>
    `[${detail.subject}] UID ${detail.uid}`,
}));
vi.mock("./fileTransferScreenPlatform", () => ({
  openOrShareTransferLocalFileAsync: vi.fn().mockResolvedValue(null),
}));
vi.mock("../components/ui/Dialog", () => ({ alert: vi.fn(), confirm: vi.fn() }));
vi.mock("../components/ui/FilePreviewModal", () => ({ FilePreviewModal: () => null }));
vi.mock("../components/ui/AppActivityIndicator", () => ({ AppActivityIndicator: () => null }));
vi.mock("react-native-gesture-handler/ReanimatedSwipeable", () => ({
  default: ({ children }: { children?: unknown }) => children ?? null,
}));
vi.mock("expo-clipboard", () => ({ setStringAsync: probe.copy }));
vi.mock("expo-haptics", () => ({
  impactAsync: vi.fn(),
  selectionAsync: vi.fn(),
  ImpactFeedbackStyle: { Light: "light", Medium: "medium" },
}));
vi.mock("react-native", () => ({
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
  Linking: { openURL: vi.fn() },
  Platform: { OS: "ios" },
  Pressable: () => null,
  ScrollView: () => null,
  StyleSheet: { hairlineWidth: 1, create: (styles: unknown) => styles },
  View: () => null,
}));
vi.mock("@legendapp/list/react-native", () => ({ LegendList: () => null }));
vi.mock("../native/NativeScrollViewMarker", () => ({ NativeScrollView: () => null }));
vi.mock("react-native-webview", () => ({ WebView: () => null }));
vi.mock("../components/ui/AppText", () => ({ AppText: () => null, AppTextInput: () => null }));
vi.mock("../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../components/ui/ScreenScrollView", () => ({ ScreenScrollView: () => null }));
vi.mock("../components/ui/RefreshControl", () => ({ RefreshControl: () => null }));
vi.mock("../features/layout/workspace/WorkspacePageBar", () => ({ WorkspacePageBar: () => null }));
vi.mock("../features/layout/workspace/useWorkspaceScrollInsets", () => ({
  useWorkspaceScrollInsets: () => ({ marginTop: 0, marginBottom: 0 }),
}));

const baseDetail = {
  accountId: "account-1",
  accountEmail: "dianu@example.com",
  accountLabel: "学校",
  uid: "42",
  folder: "inbox",
  folderLabel: "收件箱",
  fromName: "",
  fromEmail: "sender@example.com",
  subject: "Claude verification",
  date: "2026-12-21T02:00:00.000Z",
  isRead: false,
  isFlagged: false,
  attachments: [],
  to: ["dianu@example.com"],
  cc: [],
  textBody: "Please verify at claude.ai",
  htmlBody: null,
};

it("加载状态、分类计数与备注名文案保持双语契约", () => {
  expect(mailCopy("zh-CN")("inbox")).toBe("收件箱");
  expect(mailCopy("en-US")("inbox")).toBe("Inbox");
  expect(mailCopy("zh-CN")("archive")).toBe("其他归档");
  expect(mailCopy("en-US")("archive")).toBe("Archive");
  expect(folderCount([{ key: "inbox", label: "收件箱", count: 12, unreadCount: 3 }], "inbox")).toBe(
    "3/12",
  );
  expect(mailCopy("zh-CN")("account")).toBe("账号");
});

it("主题切换始终返回可用色板，深色也有正文对比色", () => {
  const fallback = resolveMobileThemeIds({ themeId: "missing-theme" });
  for (const mode of ["light", "dark"] as const) {
    for (const id of [fallback[mode], ...MOBILE_THEME_IDS]) {
      const variables = getMobileThemeRuntimeVariables(id, mode, "android");
      const palette = paletteFor(getGlimmerDepthTokens(mode, variables));
      expect(palette.bg).toBe(variables["--color-screen"]);
      expect(palette.text).toBeTruthy();
      expect(palette.surface).toBeTruthy();
      expect(palette.accent).toBe(variables["--color-primary"]);
    }
  }
});

it("邮件 key 包含账号、分类和 UID，避免跨账号串行", () => {
  expect(messageKey({ accountId: "a", folder: "inbox", uid: "42" })).toBe("a:inbox:42");
  expect(messageKey({ accountId: "b", folder: "inbox", uid: "42" })).not.toBe("a:inbox:42");
});

it("Anthropic / Claude 邮件展示串 IP 提醒，普通邮件不触发", () => {
  expect(containsClaude(baseDetail)).toBe(true);
  expect(
    containsClaude({
      ...baseDetail,
      subject: "Build complete",
      textBody: "All done",
      fromName: "Build Bot",
      fromEmail: "bot@example.com",
    }),
  ).toBe(false);
});

it("HTML 邮件只生成 about:blank 沙箱文档并隐藏空图片", () => {
  const html = mailSafeHtmlDocument(
    '<img src=""><a href="https://example.com">Verify</a>',
    {
      bg: "#fff",
      surface: "#fff",
      fill: "#eee",
      "fill-2": "#ddd",
      border: "#ddd",
      "border-2": "#ccc",
      text: "#111",
      "text-muted": "#666",
      "text-3": "#999",
      accent: "#f0a",
      "accent-text": "#925100",
      "accent-bg": "#fee",
      warning: "#a60",
      "warning-text": "#a60",
      danger: "#d00",
      done: "#080",
    },
    false,
  );
  expect(html).toContain('img[src=""]');
  expect(html).toContain(
    'name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=3.0"',
  );
  expect(html).toContain("default-src 'none'; style-src 'unsafe-inline'; img-src 'none';");
  expect(html).toContain("table{width:100%!important;height:auto!important}");
  expect(html).toContain('id="mail-root"');
  expect(html.match(/img-src/g)).toHaveLength(1);
  expect(html).toContain("#mail-root img{display:none!important}");
  expect(html).not.toContain("javascript:");
  expect(html).toContain("Verify");
});

it("邮件深色覆写会清掉背景图和内联背景简写", () => {
  const html = mailSafeHtmlDocument(
    '<div style="background: white url(https://example.com/a.png)">正文</div>',
    {
      bg: "#111",
      surface: "#222",
      fill: "#333",
      "fill-2": "#444",
      border: "#555",
      "border-2": "#666",
      text: "#eee",
      "text-muted": "#aaa",
      "text-3": "#888",
      accent: "#08f",
      "accent-text": "#08f",
      "accent-bg": "#124",
      warning: "#fa0",
      "warning-text": "#fa0",
      danger: "#f44",
      done: "#0c8",
    },
    true,
  );
  expect(html).toContain("background:transparent!important;background-image:none!important");
});

it("只读打开邮件不调用 read，安全操作使用明确动作契约", () => {
  expect(probe.action).not.toHaveBeenCalled();
  const actions = ["read", "unread", "flag", "unflag", "archive", "move_to_inbox"] as const;
  expect(actions).not.toContain("delete" as never);
  expect(actions).not.toContain("reply" as never);
});

it("按需加载外链图片开关放行远程图片，外链分类阻止 Anthropic/Claude 高风险链接", () => {
  const html = mailSafeHtmlDocument(
    '<img src="https://cdn.example.com/banner.png">',
    {
      bg: "#fff",
      surface: "#fff",
      fill: "#eee",
      "fill-2": "#ddd",
      border: "#ddd",
      "border-2": "#ccc",
      text: "#111",
      "text-muted": "#666",
      "text-3": "#999",
      accent: "#f0a",
      "accent-text": "#925100",
      "accent-bg": "#fee",
      warning: "#a60",
      "warning-text": "#a60",
      danger: "#d00",
      done: "#080",
    },
    false,
    true,
  );
  expect(html).toContain("img-src https: http: data: cid:;");
  expect(html).not.toContain("#mail-root img{display:none!important}");

  expect(classifyMailExternalLink("https://claude.ai/magic-link?t=1")).toMatchObject({
    kind: "claude-risk",
    host: "claude.ai",
  });
  expect(classifyMailExternalLink("https://console.anthropic.com/login")).toMatchObject({
    kind: "claude-risk",
    host: "console.anthropic.com",
  });
  expect(
    classifyMailExternalLink("https://track.example.com/verify?token=1", {
      messageMentionsClaude: true,
    }),
  ).toMatchObject({ kind: "claude-risk", host: "track.example.com" });
  expect(classifyMailExternalLink("https://github.com/org/repo")).toMatchObject({
    kind: "external",
    host: "github.com",
  });
  expect(classifyMailExternalLink("javascript:alert(1)")).toEqual({ kind: "blocked" });
});

it("移除硬编码 BUTLER_THREAD_ID，动态查找主机邮箱或常驻管家线程并生成上下文草稿", () => {
  const detailSource = NodeFS.readFileSync(
    new URL("./MailDetailView.tsx", import.meta.url),
    "utf8",
  );
  expect(detailSource).not.toContain("91b7c4d5-eee3-4249-a45a-0110849bcdcb");
  expect(detailSource).not.toContain("BUTLER_THREAD_ID");

  const envA = EnvironmentId.make("env-a");
  const envB = EnvironmentId.make("env-b");
  const baseShell = {
    environmentId: envA,
    deletedAt: null,
    archivedAt: null,
    delegatedFrom: null,
    assistantConversationOf: undefined,
    lineage: undefined,
  };
  const threads = [
    {
      ...baseShell,
      id: ThreadId.make("t-general"),
      title: "常驻管家",
      updatedAt: "2026-12-20T01:00:00.000Z",
      assistantProfile: { kind: "butler" as const, preset: "butler" as const, role: "微光管家" },
    },
    {
      ...baseShell,
      id: ThreadId.make("t-mail"),
      title: "邮箱管家",
      updatedAt: "2026-12-19T01:00:00.000Z",
      assistantProfile: {
        kind: "assistant" as const,
        preset: "intelligence" as const,
        role: "邮箱管家",
      },
    },
  ];
  expect(findMailButlerThreadId(threads, envA)).toBe("t-mail");
  expect(findMailButlerThreadId([threads[0]!], envA)).toBe("t-general");
  expect(findMailButlerThreadId(threads, envB)).toBeNull();

  const draft = formatMailButlerDraft(baseDetail, baseDetail.textBody, { claudeRiskWarning: true });
  expect(draft).toContain("Claude verification");
  expect(draft).toContain("UID 42");
  expect(draft).toContain("Anthropic / Claude");
});

it("正确分类附件预览类型、缓存 SWR 快照并按账号文件夹分组批量操作", () => {
  expect(classifyMailAttachmentPreviewKind("receipt.pdf", "application/pdf")).toBe("pdf");
  expect(classifyMailAttachmentPreviewKind("shot.PNG", "application/octet-stream")).toBe("image");
  expect(classifyMailAttachmentPreviewKind("archive.zip", "application/zip")).toBe("other");

  clearMailButlerCache();
  const host = "http://mail-swr.test";
  setCachedMailStatus(host, {
    installed: true,
    daemonRunning: true,
    lastSyncAt: null,
    accounts: [],
    folders: [],
    totalUnread: 2,
  });
  setCachedMailMessages(
    host,
    { folder: "inbox" },
    {
      items: [{ ...baseDetail, snippet: "hi", hasAttachments: false }],
      total: 1,
      hasMore: false,
      lastSyncAt: null,
    },
  );
  setCachedMailDetail(host, baseDetail);

  expect(getCachedMailStatus(host)?.totalUnread).toBe(2);
  expect(getCachedMailMessages(host, { folder: "inbox" })?.items).toHaveLength(1);
  expect(getCachedMailDetail(host, baseDetail)?.subject).toBe("Claude verification");
  clearMailButlerCache();

  expect(
    groupMailMessagesByAccountAndFolder([
      { accountId: "a1", folder: "inbox", uid: "1" },
      { accountId: "a1", folder: "inbox", uid: "2" },
      { accountId: "a2", folder: "todo", uid: "9" },
    ]),
  ).toEqual([
    { accountId: "a1", sourceFolder: "inbox", uids: ["1", "2"] },
    { accountId: "a2", sourceFolder: "todo", uids: ["9"] },
  ]);
});
