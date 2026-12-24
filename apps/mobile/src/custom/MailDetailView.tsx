/* oxlint-disable t3code/no-untranslated-copy -- custom mobile mail screen renders localized Chinese/English copy via useLocale */
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import { useLocale } from "gt-react-native";
import type { EnvironmentId } from "@t3tools/contracts";
import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { WebView } from "react-native-webview";
import { AppText } from "../components/ui/AppText";
import { SymbolView, type AppSymbolName } from "../components/ui/AppSymbol";
import { ScreenScrollView } from "../components/ui/ScreenScrollView";
import { WorkspacePageBar } from "../features/layout/workspace/WorkspacePageBar";
import { useWorkspaceScrollInsets } from "../features/layout/workspace/useWorkspaceScrollInsets";
import { themeColorWithAlpha } from "../lib/mobileTheme";
import type { GlimmerPaletteColors } from "../lib/glimmerPalettes";
import {
  formatMailReference,
  readableTextFromDetail,
  translateMailDetail,
  type MailArchiveFolderKey,
  type MailDetail,
  type MailAction,
  type MailTranslationResult,
  type MobileCustomApiConnection,
} from "./mailButlerClient";

const BUTLER_THREAD_ID = "91b7c4d5-eee3-4249-a45a-0110849bcdcb";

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

function safeHtmlDocument(html: string, palette: GlimmerPaletteColors, isDark: boolean): string {
  const linkColor = accentForeground(palette);
  const darkOverride = isDark
    ? `#mail-root,#mail-root *{background:transparent!important;background-image:none!important;color:inherit!important;border-color:${palette.border}!important}`
    : "";
  return `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=3.0"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'none';"><meta name="color-scheme" content="${isDark ? "dark" : "light"}"><style>
html,body{font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","PingFang SC",sans-serif;color:${palette.text}!important;background:${palette.surface}!important;line-height:1.6;margin:0;padding:0;max-width:100%!important;overflow-x:hidden;word-break:break-word}
#mail-root{display:flow-root;height:auto!important;padding-bottom:16px}
table,tbody,tr,td,th,div,section,article,pre,blockquote{max-width:100%!important;box-sizing:border-box!important}
table{width:100%!important;height:auto!important}
td,th{word-break:break-word!important}
#mail-root img[src=""],#mail-root img{display:none!important}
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
  readonly onOpenButlerThread?:
    | ((environmentId: EnvironmentId, threadId: string) => void)
    | undefined;
  readonly selectedEnvironmentId: EnvironmentId | null;
  readonly connection: MobileCustomApiConnection | null;
}

export function MailDetailView(props: MailDetailViewProps) {
  const locale = useLocale();
  const copy = mailCopy(locale);
  const scrollInsets = useWorkspaceScrollInsets();
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [plainText, setPlainText] = useState(!props.detail.htmlBody);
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
  const [copied, setCopied] = useState(false);
  const warning = containsClaude(props.detail);
  const htmlDocument = useMemo(
    () =>
      props.detail.htmlBody
        ? safeHtmlDocument(props.detail.htmlBody, props.palette, props.appearance === "dark")
        : null,
    [props.appearance, props.detail.htmlBody, props.palette],
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- abort the HTTP request when the keyed mail or locale leaves the screen
  useEffect(() => () => translationAbortRef.current?.abort(), []);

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
    if (giveToButler && props.selectedEnvironmentId) {
      props.onOpenButlerThread?.(props.selectedEnvironmentId, BUTLER_THREAD_ID);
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
            onPress: () => void action(props.detail.isFlagged ? "unflag" : "flag"),
          },
        ]}
      />
      <ScreenScrollView
        style={scrollInsets}
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 16 }}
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
                fontSize: 15,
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
          <DetailLine
            label={copy("from")}
            value={`${props.detail.fromName ? `${props.detail.fromName} ` : ""}<${props.detail.fromEmail}>`}
            palette={props.palette}
          />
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
          <DetailLine
            label={copy("message")}
            value={`${formatDate(props.detail.date, locale)} · ${props.detail.folderLabel}`}
            palette={props.palette}
            tabular
          />
        </View>

        <View
          style={[
            styles.group,
            { backgroundColor: props.palette.surface, borderColor: props.palette.border },
          ]}
        >
          {props.actionError ? (
            <AppText
              accessibilityRole="alert"
              style={{ color: props.palette.danger, fontSize: 14 }}
            >
              {props.actionError}
            </AppText>
          ) : null}
          <ActionRow
            label={props.detail.isRead ? copy("markUnread") : copy("markRead")}
            icon="envelope.badge"
            palette={props.palette}
            onPress={() => void action(props.detail.isRead ? "unread" : "read")}
            disabled={props.actionBusy}
          />
          <ActionRow
            label={props.detail.isFlagged ? copy("unstar") : copy("star")}
            icon={props.detail.isFlagged ? "star.fill" : "star"}
            palette={props.palette}
            onPress={() => void action(props.detail.isFlagged ? "unflag" : "flag")}
            disabled={props.actionBusy}
          />
          <ActionRow
            label={copy("archive")}
            icon="archivebox"
            palette={props.palette}
            onPress={() => setArchiveOpen((value) => !value)}
            disabled={props.actionBusy}
          />
          {props.detail.folder !== "inbox" ? (
            <ActionRow
              label={copy("moveInbox")}
              icon="tray.and.arrow.down"
              palette={props.palette}
              onPress={() => void action("move_to_inbox")}
              disabled={props.actionBusy}
            />
          ) : null}
          <ActionRow
            label={copied ? copy("copied") : copy("copy")}
            icon="doc.on.doc"
            palette={props.palette}
            onPress={() => void copyReference(false)}
          />
          <ActionRow
            label={copy("butler")}
            icon="person.crop.circle"
            palette={props.palette}
            onPress={() => void copyReference(true)}
            last={false}
          />
          <ActionRow
            label={translating ? copy("translating") : copy("translate")}
            icon="globe"
            palette={props.palette}
            onPress={() => void translate()}
            last
          />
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
              {copy("attachments")}
            </AppText>
            {props.detail.attachments.map((attachment) => (
              <View
                key={attachment.filename}
                style={[styles.attachmentRow, { borderTopColor: props.palette.border }]}
              >
                <SymbolView name="paperclip" size={18} tintColor={props.palette["text-muted"]} />
                <AppText
                  style={{ flex: 1, color: props.palette.text, fontSize: 15 }}
                  numberOfLines={1}
                >
                  {attachment.filename}
                </AppText>
                <AppText
                  style={{
                    color: props.palette["text-muted"],
                    fontSize: 13,
                    fontVariant: ["tabular-nums"],
                  }}
                >
                  {formatSize(attachment.size, copy)}
                </AppText>
              </View>
            ))}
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
            {props.detail.htmlBody ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => setPlainText((value) => !value)}
                style={styles.viewSwitch}
              >
                <AppText style={{ color: accentForeground(props.palette), fontSize: 15 }}>
                  {plainText ? copy("html") : copy("plain")}
                </AppText>
              </Pressable>
            ) : null}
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
            <View style={styles.translationModes}>
              {(["original", "translated", "bilingual"] as const).map((mode) => (
                <Pressable
                  key={mode}
                  accessibilityRole="button"
                  accessibilityState={{ selected: translationMode === mode }}
                  onPress={() => setTranslationMode(mode)}
                  style={[
                    styles.translationMode,
                    {
                      backgroundColor:
                        translationMode === mode ? props.palette["accent-bg"] : "transparent",
                    },
                  ]}
                >
                  <AppText
                    style={{
                      color:
                        translationMode === mode
                          ? accentForeground(props.palette)
                          : props.palette["text-muted"],
                      fontSize: 14,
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
            <AppText style={[styles.translatedSubject, { color: accentForeground(props.palette) }]}>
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
                    <AppText
                      selectable
                      style={{ color: props.palette["text-muted"], fontSize: 16, lineHeight: 23 }}
                    >
                      {paragraph.original}
                    </AppText>
                    <AppText
                      selectable
                      style={{ color: props.palette.text, fontSize: 17, lineHeight: 24 }}
                    >
                      {paragraph.translated}
                    </AppText>
                  </View>
                ))}
              </View>
            ) : (
              <AppText
                selectable
                style={{ color: props.palette.text, fontSize: 17, lineHeight: 24 }}
              >
                {translation.fullTranslated}
              </AppText>
            )
          ) : props.detail.htmlBody && !plainText && htmlDocument ? (
            <WebView
              key={`${props.detail.uid}:${webViewGeneration}`}
              source={{ html: htmlDocument, baseUrl: "about:blank" }}
              javaScriptEnabled={true}
              injectedJavaScript={INJECTED_HEIGHT_SCRIPT}
              originWhitelist={["about:blank"]}
              setSupportMultipleWindows={false}
              onShouldStartLoadWithRequest={(request) => request.url === "about:blank"}
              onContentProcessDidTerminate={restartWebView}
              onRenderProcessGone={restartWebView}
              onMessage={(event) => {
                try {
                  const payload: unknown = JSON.parse(event.nativeEvent.data);
                  if (
                    typeof payload === "object" &&
                    payload !== null &&
                    "type" in payload &&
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
                  }
                } catch {
                  // Ignore messages that are not height reports from our document.
                }
              }}
              scrollEnabled={false}
              style={[
                styles.webView,
                { height: webViewHeight, backgroundColor: props.palette.surface },
              ]}
            />
          ) : (
            <AppText selectable style={{ color: props.palette.text, fontSize: 17, lineHeight: 24 }}>
              {readableTextFromDetail(props.detail)}
            </AppText>
          )}
        </View>
      </ScreenScrollView>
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
      <AppText style={{ width: 76, color: palette["text-muted"], fontSize: 13 }}>{label}</AppText>
      <AppText
        selectable
        style={{
          flex: 1,
          color: palette.text,
          fontSize: 15,
          ...(tabular ? { fontVariant: ["tabular-nums"] } : null),
        }}
      >
        {value}
      </AppText>
    </View>
  );
}

function ActionRow({
  label,
  icon,
  palette,
  onPress,
  disabled,
  last,
}: {
  label: string;
  icon: AppSymbolName;
  palette: GlimmerPaletteColors;
  onPress: () => void;
  disabled?: boolean;
  last?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        styles.actionRow,
        !last && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.border },
        { opacity: pressed ? 0.65 : 1 },
      ]}
    >
      <SymbolView name={icon} size={19} tintColor={accentForeground(palette)} />
      <AppText style={{ flex: 1, color: palette.text, fontSize: 17, fontWeight: "600" }}>
        {label}
      </AppText>
      <SymbolView name="chevron.right" size={16} tintColor={palette["text-muted"]} />
    </Pressable>
  );
}

export const mailSafeHtmlDocument = safeHtmlDocument;

const styles = StyleSheet.create({
  root: { flex: 1 },
  group: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 20,
    overflow: "hidden",
    padding: 16,
    gap: 12,
  },
  subject: { fontSize: 22, lineHeight: 28, fontWeight: "700" },
  detailLine: { flexDirection: "row", alignItems: "flex-start", gap: 8, minHeight: 22 },
  warning: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    borderRadius: 16,
    borderWidth: 1,
    padding: 12,
  },
  actionRow: { minHeight: 48, flexDirection: "row", alignItems: "center", gap: 12 },
  archivePanel: {
    marginHorizontal: -16,
    marginBottom: -16,
    borderTopWidth: StyleSheet.hairlineWidth,
    padding: 16,
    gap: 8,
  },
  archiveButton: {
    minHeight: 44,
    borderRadius: 12,
    paddingHorizontal: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  cancelButton: { minHeight: 44, alignItems: "center", justifyContent: "center" },
  groupTitle: { fontSize: 13, lineHeight: 18 },
  attachmentRow: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 8,
    marginTop: 4,
  },
  bodyHeader: {
    minHeight: 32,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  viewSwitch: { minHeight: 44, justifyContent: "center", paddingHorizontal: 8 },
  webView: { borderRadius: 12 },
  translationModes: {
    flexDirection: "row",
    alignSelf: "flex-start",
    borderRadius: 999,
    padding: 3,
    backgroundColor: "transparent",
  },
  translationMode: {
    minHeight: 34,
    paddingHorizontal: 12,
    borderRadius: 999,
    justifyContent: "center",
  },
  translatedSubject: { fontSize: 18, lineHeight: 24, fontWeight: "600" },
  bilingualBody: { gap: 16 },
  bilingualParagraph: { gap: 8 },
  translationBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    borderRadius: 12,
    padding: 10,
  },
});
