/* oxlint-disable t3code/no-untranslated-copy -- custom mobile mail screen renders localized Chinese/English copy via useLocale and gt() */
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import { useGT, useLocale } from "gt-react-native";
import type { EnvironmentId } from "@t3tools/contracts";
import { useEffect, useMemo, useRef, useState } from "react";
import { Linking, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { WebView } from "react-native-webview";
import { AppActivityIndicator } from "../components/ui/AppActivityIndicator";
import type { AppBarMenuItem } from "../components/ui/AppBar.types";
import { AppText } from "../components/ui/AppText";
import { SymbolView, type AppSymbolName } from "../components/ui/AppSymbol";
import * as Dialog from "../components/ui/Dialog";
import { FilePreviewModal, type FilePreviewSource } from "../components/ui/FilePreviewModal";
import { ScreenScrollView } from "../components/ui/ScreenScrollView";
import { WorkspacePageBar } from "../features/layout/workspace/WorkspacePageBar";
import { useWorkspaceScrollInsets } from "../features/layout/workspace/useWorkspaceScrollInsets";
import { GLIMMER_TABULAR_NUM_STYLE, type GlimmerDepthTokens } from "../lib/glimmerDepthSurface";
import { themeColorWithAlpha } from "../lib/mobileTheme";
import { useGlimmerDepthTokens } from "../lib/useGlimmerDepthTokens";
import type { GlimmerPaletteColors } from "../lib/glimmerPalettes";
import { openOrShareTransferLocalFileAsync } from "./fileTransferScreenPlatform";
import {
  downloadMailButlerAttachment,
  formatMailReference,
  readableTextFromDetail,
  translateMailDetail,
  type MailArchiveFolderKey,
  type MailAttachment,
  type MailDetail,
  type MailAction,
  type MailTranslationResult,
  type MobileCustomApiConnection,
} from "./mailButlerClient";
import { classifyMailAttachmentPreviewKind, classifyMailExternalLink } from "./mailButlerHelpers";

function mailCopy(locale: string) {
  const english = locale.toLowerCase().startsWith("en");
  const zh: Record<string, string> = {
    back: "返回列表",
    markRead: "标为已读",
    markUnread: "标为未读",
    star: "星标",
    unstar: "取消星标",
    archive: "归档到标签",
    moveInbox: "移回收件箱",
    copy: "复制引用",
    copied: "已复制",
    butler: "交给邮箱管家处理",
    from: "发件人",
    account: "所属账号",
    to: "收件人",
    cc: "抄送",
    attachments: "附件",
    message: "正文",
    plain: "纯文本",
    html: "HTML 视图",
    retry: "重试",
    translate: "翻译邮件",
    translating: "翻译中…",
    original: "原文",
    translated: "译文",
    bilingual: "双语",
    translationFailed: "翻译失败",
    noSubject: "无主题",
    warning:
      "这封邮件提到了 Anthropic 或 Claude。请不要在普通浏览器中直接点击邮件里的验证链接，以免触发账号串 IP 风控。",
    archiveTitle: "选择归档标签",
    cancel: "取消",
    todo: "待办",
    bills: "账单订单",
    security: "安全",
    builds: "构建通知",
    promo: "推广简报",
    sizeB: "B",
    sizeKB: "KB",
    sizeMB: "MB",
  };
  const en: Record<string, string> = {
    back: "Back to list",
    markRead: "Mark read",
    markUnread: "Mark unread",
    star: "Star",
    unstar: "Unstar",
    archive: "Archive to label",
    moveInbox: "Move to inbox",
    copy: "Copy mail reference",
    copied: "Copied",
    butler: "Give to Mail Butler",
    from: "From",
    account: "Account",
    to: "To",
    cc: "Cc",
    attachments: "Attachments",
    message: "Message",
    plain: "Plain text",
    html: "HTML view",
    retry: "Retry",
    translate: "Translate email",
    translating: "Translating…",
    original: "Original",
    translated: "Translation",
    bilingual: "Bilingual",
    translationFailed: "Translation failed",
    noSubject: "No subject",
    warning:
      "This message mentions Anthropic or Claude. Avoid opening verification links in a regular browser because it can trigger account IP risk controls.",
    archiveTitle: "Choose an archive label",
    cancel: "Cancel",
    todo: "Todo",
    bills: "Bills and orders",
    security: "Security",
    builds: "Build notifications",
    promo: "Promotions",
    sizeB: "B",
    sizeKB: "KB",
    sizeMB: "MB",
  };
  const table = english ? en : zh;
  return (key: keyof typeof zh): string => table[key] ?? key;
}

function formatDate(value: string, locale: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(locale.toLowerCase().startsWith("en") ? "en-US" : "zh-CN", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

function formatSize(size: number, copy: ReturnType<typeof mailCopy>): string {
  if (size < 1024) return `${size} ${copy("sizeB")}`;
  if (size < 1024 * 1024) return `${Math.round(size / 1024)} ${copy("sizeKB")}`;
  return `${(size / (1024 * 1024)).toFixed(1)} ${copy("sizeMB")}`;
}

export function containsClaude(detail: MailDetail): boolean {
  const content = [
    detail.fromName,
    detail.fromEmail,
    detail.subject,
    detail.textBody,
    detail.htmlBody ?? "",
  ]
    .join(" ")
    .toLowerCase();
  return content.includes("anthropic") || content.includes("claude");
}

function accentForeground(palette: GlimmerPaletteColors): string {
  return palette["accent-fg-text"] ?? palette.accent;
}

function safeHtmlDocument(
  html: string,
  palette: GlimmerPaletteColors,
  isDark: boolean,
  allowRemoteImages = false,
): string {
  const linkColor = accentForeground(palette);
  const darkOverride = isDark
    ? `#mail-root,#mail-root *{background:transparent!important;background-image:none!important;color:inherit!important;border-color:${palette.border}!important}`
    : "";
  const imgCsp = allowRemoteImages ? "img-src https: http: data: cid:;" : "img-src 'none';";
  const imgCss = allowRemoteImages
    ? `#mail-root img[src=""]{display:none!important}#mail-root img{max-width:100%!important;height:auto!important}`
    : `#mail-root img[src=""],#mail-root img{display:none!important}`;
  return `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=3.0"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; ${imgCsp}"><meta name="color-scheme" content="${isDark ? "dark" : "light"}"><style>
html,body{font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","PingFang SC",sans-serif;color:${palette.text}!important;background:${palette.surface}!important;line-height:1.6;margin:0;padding:0;max-width:100%!important;overflow-x:hidden;word-break:break-word}
#mail-root{display:flow-root;height:auto!important;padding-bottom:16px}
table,tbody,tr,td,th,div,section,article,pre,blockquote{max-width:100%!important;box-sizing:border-box!important}
table{width:100%!important;height:auto!important}
td,th{word-break:break-word!important}
${imgCss}
${darkOverride}
#mail-root a,#mail-root a *{color:${linkColor}!important}
</style></head><body><div id="mail-root">${html}</div></body></html>`;
}

const INJECTED_HEIGHT_SCRIPT = `
(function () {
  var root = document.getElementById("mail-root");
  function reportHeight() {
    var value = Math.max(root.scrollHeight, root.getBoundingClientRect().height);
    window.ReactNativeWebView.postMessage(JSON.stringify({ type: "height", value: value }));
  }
  reportHeight();
  if (typeof ResizeObserver !== "undefined") new ResizeObserver(reportHeight).observe(root);
  if (typeof document.addEventListener === "function") {
    document.addEventListener("click", function (event) {
      var node = event.target;
      while (node && node.tagName !== "A") node = node.parentElement;
      if (node && node.href) {
        event.preventDefault();
        window.ReactNativeWebView.postMessage(JSON.stringify({ type: "link", href: String(node.href) }));
      }
    }, true);
  }
})(); true;
`;

export interface MailDetailViewProps {
  readonly detail: MailDetail;
  readonly palette: GlimmerPaletteColors;
  readonly appearance: "light" | "dark";
  readonly onBack: () => void;
  readonly actionBusy?: boolean | undefined;
  readonly actionError?: string | null | undefined;
  readonly onAction: (action: MailAction, targetFolder?: MailArchiveFolderKey) => Promise<void>;
  readonly onHandToButler?: ((detail: MailDetail) => void) | undefined;
  readonly onOpenButlerThread?:
    | ((environmentId: EnvironmentId, threadId: string) => void)
    | undefined;
  readonly selectedEnvironmentId: EnvironmentId | null;
  readonly connection: MobileCustomApiConnection | null;
}

export function MailDetailView(props: MailDetailViewProps) {
  const gt = useGT();
  const locale = useLocale();
  const copy = mailCopy(locale);
  const tokens = useGlimmerDepthTokens(props.appearance);
  const scrollInsets = useWorkspaceScrollInsets();
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [headersExpanded, setHeadersExpanded] = useState(false);
  const [plainText, setPlainText] = useState(!props.detail.htmlBody);
  const [allowRemoteImages, setAllowRemoteImages] = useState(false);
  const [webViewHeight, setWebViewHeight] = useState(200);
  const [webViewGeneration, setWebViewGeneration] = useState(0);
  const webViewCrashes = useRef(0);
  const restartWebView = () => {
    webViewCrashes.current += 1;
    if (webViewCrashes.current > 1) {
      setPlainText(true);
      return;
    }
    setWebViewGeneration((value) => value + 1);
  };
  const [translation, setTranslation] = useState<MailTranslationResult | null>(null);
  const [translationMode, setTranslationMode] = useState<"original" | "translated" | "bilingual">(
    "translated",
  );
  const [translating, setTranslating] = useState(false);
  const [translationError, setTranslationError] = useState<string | null>(null);
  const translationAbortRef = useRef<AbortController | null>(null);
  const attachmentAbortRef = useRef<AbortController | null>(null);
  const [loadingAttachmentIndex, setLoadingAttachmentIndex] = useState<number | null>(null);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [previewFile, setPreviewFile] = useState<FilePreviewSource | null>(null);
  const [copied, setCopied] = useState(false);
  const warning = containsClaude(props.detail);
  const hasHtmlImages = Boolean(props.detail.htmlBody && /<img\b/iu.test(props.detail.htmlBody));
  const htmlDocument = useMemo(
    () =>
      props.detail.htmlBody
        ? safeHtmlDocument(
            props.detail.htmlBody,
            props.palette,
            props.appearance === "dark",
            allowRemoteImages,
          )
        : null,
    [allowRemoteImages, props.appearance, props.detail.htmlBody, props.palette],
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- abort in-flight translation or attachment downloads when leaving the email
  useEffect(
    () => () => {
      translationAbortRef.current?.abort();
      attachmentAbortRef.current?.abort();
    },
    [],
  );

  const action = async (value: MailAction, targetFolder?: MailArchiveFolderKey) => {
    setArchiveOpen(false);
    await props.onAction(value, targetFolder);
  };

  const copyReference = async (giveToButler: boolean) => {
    try {
      await Clipboard.setStringAsync(formatMailReference(props.detail));
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch {
      setCopied(false);
    }
    if (giveToButler) {
      props.onHandToButler?.(props.detail);
    }
  };

  const translate = async () => {
    if (!props.connection) return;
    translationAbortRef.current?.abort();
    const controller = new AbortController();
    translationAbortRef.current = controller;
    setTranslating(true);
    setTranslationError(null);
    try {
      const result = await translateMailDetail(
        props.connection,
        props.detail,
        locale === "zh" ? "zh-CN" : locale,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      setTranslation(result);
      setTranslationMode("translated");
    } catch (error) {
      if (controller.signal.aborted) return;
      setTranslationError(error instanceof Error ? error.message : copy("translationFailed"));
    } finally {
      if (!controller.signal.aborted) setTranslating(false);
    }
  };

  const handleOpenExternalUrl = (rawUrl: string) => {
    const classified = classifyMailExternalLink(rawUrl, { messageMentionsClaude: warning });
    if (classified.kind === "ignore" || classified.kind === "blocked") return;
    if (classified.kind === "claude-risk") {
      Dialog.alert(
        gt("High-risk Claude / Anthropic link blocked"),
        gt(
          "Opening {host} in a regular browser can trigger IP risk controls. Copy the link to open it in an isolated browser instead.",
          { host: classified.host },
        ),
        [
          { text: copy("cancel"), style: "cancel" },
          {
            text: gt("Copy link"),
            onPress: () => {
              void Clipboard.setStringAsync(classified.url).catch(() => undefined);
            },
          },
        ],
      );
      return;
    }
    Dialog.confirm({
      title: gt("Open external link?"),
      message: gt("Open {host} in your browser?\n\n{url}", {
        host: classified.host,
        url: classified.url,
      }),
      confirmText: gt("Open"),
      cancelText: copy("cancel"),
      onConfirm: () => {
        void Linking.openURL(classified.url).catch(() => undefined);
      },
    });
  };

  const handlePressAttachment = async (attachment: MailAttachment, index: number) => {
    if (!props.connection || loadingAttachmentIndex !== null) return;
    const previewKind = classifyMailAttachmentPreviewKind(
      attachment.filename,
      attachment.contentType,
    );
    attachmentAbortRef.current?.abort();
    const controller = new AbortController();
    attachmentAbortRef.current = controller;
    setLoadingAttachmentIndex(index);
    setAttachmentError(null);
    try {
      const downloaded = await downloadMailButlerAttachment(
        props.connection,
        {
          accountId: props.detail.accountId,
          uid: props.detail.uid,
          folder: props.detail.folder,
          index,
          filename: attachment.filename,
          contentType: attachment.contentType,
          download: previewKind === "other",
        },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      if (previewKind === "image" || previewKind === "pdf") {
        setPreviewFile({
          kind: previewKind,
          uri: downloaded.localUri,
          name: downloaded.filename,
          mimeType: downloaded.contentType,
          actionsSource: {
            uri: downloaded.localUri,
            name: downloaded.filename,
            mimeType: downloaded.contentType,
          },
        });
      } else {
        const shareError = await openOrShareTransferLocalFileAsync({
          localUri: downloaded.localUri,
          fileName: downloaded.filename,
          mimeType: downloaded.contentType,
          dialogTitle: downloaded.filename,
        });
        if (shareError) {
          setAttachmentError(shareError);
        }
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        setAttachmentError(
          error instanceof Error ? error.message : gt("Could not load attachment."),
        );
      }
    } finally {
      if (!controller.signal.aborted) setLoadingAttachmentIndex(null);
    }
  };

  const senderLabel = props.detail.fromName
    ? `${props.detail.fromName} <${props.detail.fromEmail}>`
    : props.detail.fromEmail;

  const moreMenuItems: AppBarMenuItem[] = [
    {
      id: "read-toggle",
      title: props.detail.isRead ? copy("markUnread") : copy("markRead"),
      icon: "envelope.badge",
      disabled: Boolean(props.actionBusy),
      onPress: () => {
        void action(props.detail.isRead ? "unread" : "read");
      },
    },
    ...(props.detail.folder !== "inbox"
      ? [
          {
            id: "move-inbox",
            title: copy("moveInbox"),
            icon: "tray.and.arrow.down",
            disabled: Boolean(props.actionBusy),
            onPress: () => {
              void action("move_to_inbox");
            },
          } satisfies AppBarMenuItem,
        ]
      : []),
    {
      id: "copy-ref",
      title: copied ? copy("copied") : copy("copy"),
      icon: "doc.on.doc",
      onPress: () => {
        void copyReference(false);
      },
    },
    {
      id: "butler",
      title: copy("butler"),
      icon: "person.crop.circle",
      onPress: () => {
        void copyReference(true);
      },
    },
  ];

  return (
    <View style={[styles.root, { backgroundColor: props.palette.bg }]}>
      <WorkspacePageBar
        title={copy("back")}
        onBack={props.onBack}
        guardBack
        actions={[
          {
            accessibilityLabel: translating ? copy("translating") : copy("translate"),
            icon: "globe",
            selected: Boolean(translation && translationMode !== "original"),
            loading: translating,
            tintColor:
              translation && translationMode !== "original"
                ? accentForeground(props.palette)
                : props.palette.text,
            disabled: translating || !props.connection,
            onPress: () => {
              if (translation) {
                setTranslationMode((mode) => (mode === "original" ? "translated" : "original"));
              } else {
                void translate();
              }
            },
          },
          {
            accessibilityLabel: props.detail.isFlagged ? copy("unstar") : copy("star"),
            icon: props.detail.isFlagged ? "star.fill" : "star",
            selected: props.detail.isFlagged,
            tintColor: props.detail.isFlagged ? props.palette.accent : props.palette.text,
            onPress: () => {
              void action(props.detail.isFlagged ? "unflag" : "flag");
            },
          },
        ]}
        menus={[
          {
            title: gt("More actions"),
            icon: "ellipsis",
            items: moreMenuItems,
          },
        ]}
      />
      <ScreenScrollView
        style={scrollInsets}
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 12 }}
      >
        {warning ? (
          <View
            testID="mail-claude-warning"
            accessibilityRole="alert"
            style={[
              styles.warning,
              {
                backgroundColor: themeColorWithAlpha(props.palette.warning, 0.125),
                borderColor: themeColorWithAlpha(props.palette.warning, 0.33),
              },
            ]}
          >
            <SymbolView
              name="exclamationmark.triangle"
              size={18}
              tintColor={props.palette.warning}
            />
            <AppText
              style={{
                flex: 1,
                color: props.palette["warning-text"],
                fontSize: 14,
                lineHeight: 20,
              }}
            >
              {copy("warning")}
            </AppText>
          </View>
        ) : null}

        <View
          style={[
            styles.group,
            { backgroundColor: props.palette.surface, borderColor: props.palette.border },
          ]}
        >
          <AppText style={[styles.subject, { color: props.palette.text }]}>
            {props.detail.subject || copy("noSubject")}
          </AppText>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: headersExpanded }}
            onPress={() => setHeadersExpanded((value) => !value)}
            style={styles.compactMetaRow}
          >
            <View style={{ flex: 1, gap: 2 }}>
              <AppText
                numberOfLines={headersExpanded ? undefined : 1}
                style={{ color: props.palette.text, fontSize: 14, fontWeight: "600" }}
              >
                {senderLabel}
              </AppText>
              <AppText
                style={{
                  color: props.palette["text-muted"],
                  fontSize: 12,
                  fontVariant: ["tabular-nums"],
                }}
              >
                {formatDate(props.detail.date, locale)} · {props.detail.folderLabel}
              </AppText>
            </View>
            <SymbolView
              name={headersExpanded ? "chevron.up" : "chevron.down"}
              size={13}
              tintColor={props.palette["text-muted"]}
            />
          </Pressable>
          {headersExpanded ? (
            <View
              style={{
                gap: 6,
                paddingTop: 8,
                borderTopWidth: StyleSheet.hairlineWidth,
                borderTopColor: props.palette.border,
              }}
            >
              <DetailLine
                label={copy("account")}
                value={props.detail.accountEmail}
                palette={props.palette}
              />
              <DetailLine
                label={copy("to")}
                value={props.detail.to.join(", ")}
                palette={props.palette}
              />
              {props.detail.cc.length ? (
                <DetailLine
                  label={copy("cc")}
                  value={props.detail.cc.join(", ")}
                  palette={props.palette}
                />
              ) : null}
            </View>
          ) : null}

          {props.actionError ? (
            <AppText
              accessibilityRole="alert"
              style={{ color: props.palette.danger, fontSize: 13 }}
            >
              {props.actionError}
            </AppText>
          ) : null}

          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.compactActionBar}
          >
            <CompactActionPill
              label={props.detail.isRead ? copy("markUnread") : copy("markRead")}
              icon="envelope.badge"
              tokens={tokens}
              onPress={() => void action(props.detail.isRead ? "unread" : "read")}
              disabled={props.actionBusy}
            />
            <CompactActionPill
              label={copy("archive")}
              icon="archivebox"
              tokens={tokens}
              selected={archiveOpen}
              onPress={() => setArchiveOpen((value) => !value)}
              disabled={props.actionBusy}
            />
            {props.detail.folder !== "inbox" ? (
              <CompactActionPill
                label={copy("moveInbox")}
                icon="tray.and.arrow.down"
                tokens={tokens}
                onPress={() => void action("move_to_inbox")}
                disabled={props.actionBusy}
              />
            ) : null}
            <CompactActionPill
              label={copy("butler")}
              icon="person.crop.circle"
              tokens={tokens}
              onPress={() => void copyReference(true)}
            />
            <CompactActionPill
              label={copied ? copy("copied") : copy("copy")}
              icon="doc.on.doc"
              tokens={tokens}
              onPress={() => void copyReference(false)}
            />
          </ScrollView>

          {archiveOpen ? (
            <View
              style={[
                styles.archivePanel,
                { backgroundColor: props.palette.fill, borderTopColor: props.palette.border },
              ]}
            >
              <AppText style={{ color: props.palette["text-muted"], fontSize: 13 }}>
                {copy("archiveTitle")}
              </AppText>
              {(["todo", "bills", "security", "builds", "promo"] as const).map((folder) => (
                <Pressable
                  key={folder}
                  accessibilityRole="button"
                  onPress={() => void action("archive", folder)}
                  disabled={props.actionBusy}
                  style={({ pressed }) => [
                    styles.archiveButton,
                    { backgroundColor: pressed ? props.palette["fill-2"] : props.palette.surface },
                  ]}
                >
                  <AppText style={{ color: props.palette.text, fontSize: 15, fontWeight: "600" }}>
                    {copy(folder)}
                  </AppText>
                  <SymbolView
                    name="chevron.right"
                    size={15}
                    tintColor={props.palette["text-muted"]}
                  />
                </Pressable>
              ))}
              <Pressable
                accessibilityRole="button"
                onPress={() => setArchiveOpen(false)}
                style={styles.cancelButton}
              >
                <AppText style={{ color: accentForeground(props.palette), fontSize: 15 }}>
                  {copy("cancel")}
                </AppText>
              </Pressable>
            </View>
          ) : null}
        </View>

        {props.detail.attachments.length ? (
          <View
            style={[
              styles.group,
              { backgroundColor: props.palette.surface, borderColor: props.palette.border },
            ]}
          >
            <AppText style={[styles.groupTitle, { color: props.palette["text-muted"] }]}>
              {copy("attachments")} ({props.detail.attachments.length})
            </AppText>
            {attachmentError ? (
              <AppText
                accessibilityRole="alert"
                style={{ color: props.palette.danger, fontSize: 13 }}
              >
                {attachmentError}
              </AppText>
            ) : null}
            {props.detail.attachments.map((attachment, index) => {
              const previewKind = classifyMailAttachmentPreviewKind(
                attachment.filename,
                attachment.contentType,
              );
              const busy = loadingAttachmentIndex === index;
              const iconName: AppSymbolName =
                previewKind === "image"
                  ? "photo"
                  : previewKind === "pdf"
                    ? "doc.text"
                    : "paperclip";
              return (
                <Pressable
                  // oxlint-disable-next-line react/no-array-index-key -- backend attachment endpoint indexes attachments by 0-based position
                  key={`${index}:${attachment.filename}`}
                  testID={`mail-attachment-${index}`}
                  accessibilityRole="button"
                  accessibilityLabel={
                    previewKind === "other"
                      ? gt("Save or share {name}", { name: attachment.filename })
                      : gt("Preview {name}", { name: attachment.filename })
                  }
                  disabled={!props.connection || loadingAttachmentIndex !== null}
                  onPress={() => void handlePressAttachment(attachment, index)}
                  style={({ pressed }) => [
                    styles.attachmentRow,
                    {
                      borderTopColor: tokens.insetDividerColor,
                      opacity: pressed ? 0.65 : loadingAttachmentIndex !== null && !busy ? 0.5 : 1,
                    },
                  ]}
                >
                  <View
                    style={[
                      styles.attachmentBadge,
                      {
                        backgroundColor: tokens.surfaceSubtle,
                        borderColor: tokens.hairline,
                      },
                    ]}
                  >
                    {busy ? (
                      <AppActivityIndicator size="small" color={tokens.t1} />
                    ) : (
                      <SymbolView name={iconName} size={16} tintColor={tokens.t2} />
                    )}
                  </View>
                  <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <AppText
                      style={{ color: tokens.t1, fontSize: 14, fontWeight: "500" }}
                      numberOfLines={1}
                    >
                      {attachment.filename}
                    </AppText>
                    <AppText
                      style={[GLIMMER_TABULAR_NUM_STYLE, { color: tokens.t3, fontSize: 12 }]}
                    >
                      {formatSize(attachment.size, copy)} ·{" "}
                      {previewKind === "other" ? gt("Download / Share") : gt("Preview")}
                    </AppText>
                  </View>
                  <SymbolView
                    name={previewKind === "other" ? "square.and.arrow.up" : "chevron.right"}
                    size={13}
                    tintColor={tokens.t3}
                  />
                </Pressable>
              );
            })}
          </View>
        ) : null}

        <View
          style={[
            styles.group,
            { backgroundColor: props.palette.surface, borderColor: props.palette.border },
          ]}
        >
          <View style={styles.bodyHeader}>
            <AppText style={[styles.groupTitle, { color: props.palette["text-muted"] }]}>
              {copy("message")}
            </AppText>
            <View style={styles.bodyHeaderActions}>
              {props.detail.htmlBody && !plainText && hasHtmlImages ? (
                <Pressable
                  testID="mail-remote-images-toggle"
                  accessibilityRole="button"
                  accessibilityState={{ selected: allowRemoteImages }}
                  onPress={() => setAllowRemoteImages((value) => !value)}
                  style={[
                    styles.inlineTogglePill,
                    {
                      backgroundColor: allowRemoteImages
                        ? props.palette["accent-bg"]
                        : props.palette.fill,
                    },
                  ]}
                >
                  <SymbolView
                    name="photo"
                    size={13}
                    tintColor={
                      allowRemoteImages
                        ? accentForeground(props.palette)
                        : props.palette["text-muted"]
                    }
                  />
                  <AppText
                    style={{
                      color: allowRemoteImages
                        ? accentForeground(props.palette)
                        : props.palette["text-muted"],
                      fontSize: 13,
                      fontWeight: "500",
                    }}
                  >
                    {allowRemoteImages ? gt("Hide images") : gt("Load external images")}
                  </AppText>
                </Pressable>
              ) : null}
              {props.detail.htmlBody ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setPlainText((value) => !value)}
                  style={styles.viewSwitch}
                >
                  <AppText style={{ color: accentForeground(props.palette), fontSize: 14 }}>
                    {plainText ? copy("html") : copy("plain")}
                  </AppText>
                </Pressable>
              ) : null}
            </View>
          </View>
          {translating || translationError ? (
            <View
              style={styles.translationBanner}
              accessibilityRole={translationError ? "alert" : undefined}
            >
              <AppText
                style={{
                  flex: 1,
                  color: translationError ? props.palette.danger : props.palette.text,
                  fontSize: 14,
                }}
              >
                {translationError ?? copy("translating")}
              </AppText>
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  if (!translating) return void translate();
                  translationAbortRef.current?.abort();
                  setTranslating(false);
                }}
              >
                <AppText style={{ color: accentForeground(props.palette), fontSize: 14 }}>
                  {copy(translating ? "cancel" : "retry")}
                </AppText>
              </Pressable>
            </View>
          ) : null}
          {translation ? (
            <View style={[styles.translationModes, { backgroundColor: tokens.seg }]}>
              {(["original", "translated", "bilingual"] as const).map((mode) => (
                <Pressable
                  key={mode}
                  accessibilityRole="button"
                  accessibilityState={{ selected: translationMode === mode }}
                  onPress={() => setTranslationMode(mode)}
                  style={[
                    styles.translationMode,
                    {
                      backgroundColor: translationMode === mode ? tokens.segOn : "transparent",
                    },
                  ]}
                >
                  <AppText
                    style={{
                      color: translationMode === mode ? tokens.t1 : tokens.t2,
                      fontSize: 13,
                      fontWeight: translationMode === mode ? "600" : "400",
                    }}
                  >
                    {copy(mode)}
                  </AppText>
                </Pressable>
              ))}
            </View>
          ) : null}
          {translation && translationMode !== "original" && translation.subject ? (
            <AppText style={[styles.translatedSubject, { color: tokens.t1 }]}>
              {translation.subject}
            </AppText>
          ) : null}
          {translation && translationMode !== "original" ? (
            translationMode === "bilingual" ? (
              <View style={styles.bilingualBody}>
                {translation.paragraphs.map((paragraph, index) => (
                  <View
                    // oxlint-disable-next-line react/no-array-index-key -- a translation is immutable and may repeat an identical paragraph
                    key={`${index}:${paragraph.original.slice(0, 24)}`}
                    style={styles.bilingualParagraph}
                  >
                    <AppText selectable style={{ color: tokens.t3, fontSize: 15, lineHeight: 23 }}>
                      {paragraph.original}
                    </AppText>
                    <AppText selectable style={{ color: tokens.t1, fontSize: 16, lineHeight: 25 }}>
                      {paragraph.translated}
                    </AppText>
                  </View>
                ))}
              </View>
            ) : (
              <AppText selectable style={{ color: tokens.t1, fontSize: 16, lineHeight: 25 }}>
                {translation.fullTranslated}
              </AppText>
            )
          ) : props.detail.htmlBody && !plainText && htmlDocument ? (
            <WebView
              key={`${props.detail.uid}:${allowRemoteImages ? "img" : "noimg"}:${webViewGeneration}`}
              source={{ html: htmlDocument, baseUrl: "about:blank" }}
              javaScriptEnabled={true}
              injectedJavaScript={INJECTED_HEIGHT_SCRIPT}
              originWhitelist={["about:blank"]}
              setSupportMultipleWindows={false}
              onShouldStartLoadWithRequest={(request) => {
                if (request.url === "about:blank") return true;
                handleOpenExternalUrl(request.url);
                return false;
              }}
              onContentProcessDidTerminate={restartWebView}
              onRenderProcessGone={restartWebView}
              onMessage={(event) => {
                try {
                  const payload: unknown = JSON.parse(event.nativeEvent.data);
                  if (typeof payload !== "object" || payload === null || !("type" in payload)) {
                    return;
                  }
                  if (
                    payload.type === "height" &&
                    "value" in payload &&
                    typeof payload.value === "number" &&
                    Number.isFinite(payload.value)
                  ) {
                    const nextHeight = Math.ceil(payload.value);
                    if (
                      nextHeight > 0 &&
                      nextHeight <= 20_000 &&
                      Math.abs(webViewHeight - nextHeight) > 2
                    ) {
                      setWebViewHeight(nextHeight);
                    }
                  } else if (
                    payload.type === "link" &&
                    "href" in payload &&
                    typeof payload.href === "string"
                  ) {
                    handleOpenExternalUrl(payload.href);
                  }
                } catch {
                  // Ignore messages that are not structured reports from our document.
                }
              }}
              scrollEnabled={false}
              style={[
                styles.webView,
                { height: webViewHeight, backgroundColor: props.palette.surface },
              ]}
            />
          ) : (
            <AppText selectable style={{ color: tokens.t1, fontSize: 16, lineHeight: 25 }}>
              {readableTextFromDetail(props.detail)}
            </AppText>
          )}
        </View>
      </ScreenScrollView>
      <FilePreviewModal source={previewFile} onRequestClose={() => setPreviewFile(null)} />
    </View>
  );
}

function DetailLine({
  label,
  value,
  palette,
  tabular,
}: {
  label: string;
  value: string;
  palette: GlimmerPaletteColors;
  tabular?: boolean;
}) {
  return (
    <View style={styles.detailLine}>
      <AppText style={{ width: 68, color: palette["text-muted"], fontSize: 12.5 }}>{label}</AppText>
      <AppText
        selectable
        style={{
          flex: 1,
          color: palette.text,
          fontSize: 13.5,
          ...(tabular ? { fontVariant: ["tabular-nums"] } : null),
        }}
      >
        {value}
      </AppText>
    </View>
  );
}

function CompactActionPill({
  label,
  icon,
  tokens,
  onPress,
  disabled,
  selected,
}: {
  label: string;
  icon: AppSymbolName;
  tokens: GlimmerDepthTokens;
  onPress: () => void;
  disabled?: boolean;
  selected?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected, disabled }}
      hitSlop={{ top: 4, bottom: 4 }}
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        styles.actionPill,
        {
          backgroundColor: selected ? tokens.inv : tokens.surfaceSubtle,
          borderColor: selected ? tokens.inv : tokens.hairline,
          opacity: disabled ? 0.45 : pressed ? 0.65 : 1,
        },
      ]}
    >
      <SymbolView name={icon} size={14} tintColor={selected ? tokens.invInk : tokens.t1} />
      <AppText
        style={{
          color: selected ? tokens.invInk : tokens.t1,
          fontSize: 13,
          fontWeight: "600",
        }}
      >
        {label}
      </AppText>
    </Pressable>
  );
}

export const mailSafeHtmlDocument = safeHtmlDocument;

const styles = StyleSheet.create({
  root: { flex: 1 },
  group: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 16,
    borderCurve: "continuous",
    overflow: "hidden",
    padding: 16,
    gap: 11,
  },
  subject: { fontSize: 20, lineHeight: 27, fontWeight: "700", letterSpacing: -0.3 },
  compactMetaRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: 36,
  },
  detailLine: { flexDirection: "row", alignItems: "flex-start", gap: 8, minHeight: 20 },
  warning: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    borderRadius: 14,
    borderCurve: "continuous",
    borderWidth: StyleSheet.hairlineWidth,
    padding: 12,
  },
  compactActionBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingTop: 2,
  },
  actionPill: {
    minHeight: 36,
    borderRadius: 999,
    borderCurve: "continuous",
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  archivePanel: {
    marginHorizontal: -16,
    marginBottom: -16,
    borderTopWidth: StyleSheet.hairlineWidth,
    padding: 14,
    gap: 8,
  },
  archiveButton: {
    minHeight: 44,
    borderRadius: 12,
    borderCurve: "continuous",
    paddingHorizontal: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  cancelButton: { minHeight: 44, alignItems: "center", justifyContent: "center" },
  groupTitle: { fontSize: 12, lineHeight: 16, fontWeight: "600", letterSpacing: 0.2 },
  attachmentRow: {
    minHeight: 54,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 11,
  },
  attachmentBadge: {
    width: 36,
    height: 36,
    borderRadius: 10,
    borderCurve: "continuous",
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  bodyHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  bodyHeaderActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  inlineTogglePill: {
    minHeight: 32,
    borderRadius: 999,
    borderCurve: "continuous",
    paddingHorizontal: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  viewSwitch: { minHeight: 36, justifyContent: "center", paddingHorizontal: 4 },
  translationBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  translationModes: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    padding: 3,
    borderRadius: 12,
    borderCurve: "continuous",
  },
  translationMode: {
    flex: 1,
    minHeight: 34,
    borderRadius: 9,
    borderCurve: "continuous",
    paddingHorizontal: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  translatedSubject: { fontSize: 18, lineHeight: 24, fontWeight: "700", letterSpacing: -0.2 },
  bilingualBody: { gap: 16 },
  bilingualParagraph: { gap: 5 },
  webView: { width: "100%", opacity: 0.99 },
});
