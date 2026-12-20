/* oxlint-disable t3code/no-untranslated-copy -- custom mobile mail screen renders localized Chinese/English copy via useLocale */
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import { useLocale } from "gt-react-native";
import type { EnvironmentId } from "@t3tools/contracts";
import { useEffect, useMemo, useState } from "react";
import { BackHandler, Platform, Pressable, StyleSheet, View } from "react-native";
import { WebView } from "react-native-webview";
import { AppText } from "../components/ui/AppText";
import { SymbolView, type AppSymbolName } from "../components/ui/AppSymbol";
import { ScreenScrollView } from "../components/ui/ScreenScrollView";
import { WorkspacePageBar } from "../features/layout/workspace/WorkspacePageBar";
import { useWorkspaceScrollInsets } from "../features/layout/workspace/useWorkspaceScrollInsets";
import type { GlimmerPaletteColors } from "../lib/glimmerPalettes";
import {
  formatMailReference,
  type MailArchiveFolderKey,
  type MailDetail,
  type MailAction,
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
    ? `html,body,table,tbody,tr,td,th,div,section,article,header,footer,p,span,li,h1,h2,h3,h4,h5,h6{background-color:transparent!important;color:inherit!important;border-color:${palette.border}!important}`
    : "";
  return `<!doctype html><html><head><meta name="color-scheme" content="${isDark ? "dark" : "light"}"><style>html,body{font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","PingFang SC",sans-serif;color:${palette.text};background:${palette.surface};line-height:1.6;margin:16px;word-break:break-word}img{max-width:100%;height:auto}img[src=""],img:not([src]){display:none!important}a{color:${linkColor}!important}${darkOverride}</style></head><body>${html}</body></html>`;
}

export interface MailDetailViewProps {
  readonly detail: MailDetail;
  readonly palette: GlimmerPaletteColors;
  readonly appearance: "light" | "dark";
  readonly onBack: () => void;
  readonly onAction: (action: MailAction, targetFolder?: MailArchiveFolderKey) => Promise<void>;
  readonly onOpenButlerThread?:
    | ((environmentId: EnvironmentId, threadId: string) => void)
    | undefined;
  readonly selectedEnvironmentId: EnvironmentId | null;
}

export function MailDetailView(props: MailDetailViewProps) {
  const locale = useLocale();
  const copy = mailCopy(locale);
  const scrollInsets = useWorkspaceScrollInsets();
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [plainText, setPlainText] = useState(true);
  const [copied, setCopied] = useState(false);
  const onBack = props.onBack;
  const warning = containsClaude(props.detail);
  const htmlDocument = useMemo(
    () =>
      props.detail.htmlBody
        ? safeHtmlDocument(props.detail.htmlBody, props.palette, props.appearance === "dark")
        : null,
    [props.appearance, props.detail.htmlBody, props.palette],
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- owns the Android hardware back listener while the detail screen is mounted
  useEffect(() => {
    if (Platform.OS !== "android") return undefined;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      onBack();
      return true;
    });
    return () => subscription.remove();
  }, [onBack]);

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

  return (
    <View style={[styles.root, { backgroundColor: props.palette.bg }]}>
      <WorkspacePageBar
        title={copy("back")}
        onBack={props.onBack}
        actions={[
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
                backgroundColor: `${props.palette.warning}20`,
                borderColor: `${props.palette.warning}55`,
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
          <ActionRow
            label={props.detail.isRead ? copy("markUnread") : copy("markRead")}
            icon="envelope.badge"
            palette={props.palette}
            onPress={() => void action(props.detail.isRead ? "unread" : "read")}
          />
          <ActionRow
            label={props.detail.isFlagged ? copy("unstar") : copy("star")}
            icon={props.detail.isFlagged ? "star.fill" : "star"}
            palette={props.palette}
            onPress={() => void action(props.detail.isFlagged ? "unflag" : "flag")}
          />
          <ActionRow
            label={copy("archive")}
            icon="archivebox"
            palette={props.palette}
            onPress={() => setArchiveOpen((value) => !value)}
          />
          {props.detail.folder !== "inbox" ? (
            <ActionRow
              label={copy("moveInbox")}
              icon="tray.and.arrow.down"
              palette={props.palette}
              onPress={() => void action("move_to_inbox")}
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
              <View key={attachment.filename} style={styles.attachmentRow}>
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
          {props.detail.htmlBody && !plainText && htmlDocument ? (
            <WebView
              source={{ html: htmlDocument, baseUrl: "about:blank" }}
              javaScriptEnabled={false}
              originWhitelist={["about:blank"]}
              setSupportMultipleWindows={false}
              onShouldStartLoadWithRequest={(request) => request.url === "about:blank"}
              style={[styles.webView, { backgroundColor: props.palette.surface }]}
            />
          ) : (
            <AppText selectable style={{ color: props.palette.text, fontSize: 17, lineHeight: 24 }}>
              {props.detail.textBody}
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
  last,
}: {
  label: string;
  icon: AppSymbolName;
  palette: GlimmerPaletteColors;
  onPress: () => void;
  last?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        styles.actionRow,
        !last && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.border },
        { opacity: pressed ? 0.65 : 1 },
      ]}
    >
      <SymbolView name={icon} size={19} tintColor={palette["accent-text"]} />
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
  webView: { minHeight: 460, borderRadius: 12 },
});
