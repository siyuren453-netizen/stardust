/* oxlint-disable t3code/no-untranslated-copy -- custom mobile mail screen renders localized Chinese/English copy via useLocale */
/* oxlint-disable react/set-state-in-effect -- screen activation starts an external Mail Butler request */
import type { EnvironmentId } from "@t3tools/contracts";
import { useLocale } from "gt-react-native";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { AppText, AppTextInput } from "../components/ui/AppText";
import { SymbolView } from "../components/ui/AppSymbol";
import { ScreenScrollView } from "../components/ui/ScreenScrollView";
import { RefreshControl } from "../components/ui/RefreshControl";
import { WorkspacePageBar } from "../features/layout/workspace/WorkspacePageBar";
import { useWorkspaceScrollInsets } from "../features/layout/workspace/useWorkspaceScrollInsets";
import {
  glimmerPalettes,
  isGlimmerPalette,
  type GlimmerPaletteColors,
} from "../lib/glimmerPalettes";
import {
  applyMailButlerAction,
  getMailButlerDetail,
  getMailButlerMessages,
  getMailButlerStatus,
  maskEmailAddress,
  syncMailButler,
  type MailAction,
  type MailArchiveFolderKey,
  type MailDetail,
  type MailFolder,
  type MailFolderKey,
  type MailMessage,
  type MailStatus,
  type MobileCustomApiConnection,
} from "./mailButlerClient";
import { publishMailButlerUnread } from "./useMailButlerBadge";
import { MailDetailView } from "./MailDetailView";

export interface MailScreenEnvironmentChoice {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly connected: boolean;
}

export interface MailScreenProps {
  readonly selectedEnvironmentId: EnvironmentId | null;
  readonly environmentLabel?: string | undefined;
  readonly environments: readonly MailScreenEnvironmentChoice[];
  readonly onSelectEnvironment: (environmentId: EnvironmentId) => void;
  readonly onBack?: (() => void) | undefined;
  readonly onOpenButlerThread?:
    | ((environmentId: EnvironmentId, threadId: string) => void)
    | undefined;
  readonly appearance: "light" | "dark";
  readonly themeId: string;
  readonly connection: MobileCustomApiConnection | null;
  readonly active?: boolean | undefined;
}

const FOLDER_KEYS: readonly MailFolderKey[] = [
  "inbox",
  "todo",
  "bills",
  "security",
  "builds",
  "promo",
  "archive",
  "all",
];
function mailCopy(locale: string) {
  const english = locale.toLowerCase().startsWith("en");
  const zh: Record<string, string> = {
    mail: "邮箱",
    loading: "正在加载邮箱",
    retry: "重试",
    notConnected: "请先连接一台运行邮箱管家的电脑。",
    notInstalled: "这台电脑还没有安装邮箱管家。",
    daemonStopped: "邮箱管家没有运行，请在电脑上启动后重试。",
    requestFailed: "暂时没能读取邮箱。",
    noMessages: "没有找到邮件",
    loadMore: "加载更多",
    search: "搜索全部邮件",
    clear: "清空搜索",
    syncing: "同步中",
    sync: "同步",
    daemonRunning: "邮箱管家运行中",
    daemonOffline: "邮箱管家已停止",
    notSynced: "尚未同步",
    allAccounts: "全部账号",
    unread: "未读",
    starred: "星标",
    all: "全部邮件",
    inbox: "收件箱",
    todo: "待办",
    bills: "账单订单",
    security: "安全",
    builds: "构建通知",
    promo: "推广简报",
    archive: "其他归档",
    messages: "封邮件",
    selectMessage: "选择一封邮件查看详情",
    updating: "更新中",
    account: "账号",
    environment: "电脑",
    detailLoading: "正在打开邮件",
    selected: "已选",
    retryRequest: "重试读取",
    statusError: "邮箱状态读取失败",
  };
  const en: Record<string, string> = {
    mail: "Mail",
    loading: "Loading mail",
    retry: "Retry",
    notConnected: "Connect a computer running Mail Butler first.",
    notInstalled: "Mail Butler is not installed on this computer.",
    daemonStopped: "Mail Butler is not running. Start it on the computer and try again.",
    requestFailed: "Mail could not be loaded right now.",
    noMessages: "No messages found",
    loadMore: "Load more",
    search: "Search all mail",
    clear: "Clear search",
    syncing: "Syncing",
    sync: "Sync",
    daemonRunning: "Mail Butler running",
    daemonOffline: "Mail Butler stopped",
    notSynced: "Not synced",
    allAccounts: "All accounts",
    unread: "Unread",
    starred: "Starred",
    all: "All mail",
    inbox: "Inbox",
    todo: "Todo",
    bills: "Bills and orders",
    security: "Security",
    builds: "Build notifications",
    promo: "Promotions",
    archive: "Archive",
    messages: "messages",
    selectMessage: "Select a message to read it",
    updating: "Updating",
    account: "Account",
    environment: "Computer",
    detailLoading: "Opening message",
    selected: "Selected",
    retryRequest: "Retry loading",
    statusError: "Mail status could not be loaded",
  };
  const table = english ? en : zh;
  return (key: keyof typeof zh): string => table[key] ?? key;
}

function paletteFor(themeId: string, appearance: "light" | "dark"): GlimmerPaletteColors {
  const id = isGlimmerPalette(themeId) ? themeId : "rainy-window";
  return (
    glimmerPalettes[id][appearance] ??
    glimmerPalettes["rainy-window"][appearance] ??
    glimmerPalettes.stardust[appearance]
  );
}

function accentForeground(palette: GlimmerPaletteColors): string {
  return palette["accent-fg-text"] ?? palette.accent;
}

function folderLabel(copy: ReturnType<typeof mailCopy>, folder: MailFolderKey): string {
  return copy(folder);
}

function formatDate(value: string, locale: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(locale.toLowerCase().startsWith("en") ? "en-US" : "zh-CN", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

function messageKey(message: Pick<MailMessage, "accountId" | "uid" | "folder">): string {
  return `${message.accountId}:${message.folder}:${message.uid}`;
}

function errorMessage(reason: unknown, fallback: string): string {
  return reason instanceof Error ? reason.message : fallback;
}

export function MailScreen(props: MailScreenProps) {
  const locale = useLocale();
  const copy = useMemo(() => mailCopy(locale), [locale]);
  const palette = useMemo(
    () => paletteFor(props.themeId, props.appearance),
    [props.appearance, props.themeId],
  );
  const scrollInsets = useWorkspaceScrollInsets();
  const [status, setStatus] = useState<MailStatus | null>(null);
  const [messages, setMessages] = useState<readonly MailMessage[]>([]);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [folder, setFolder] = useState<MailFolderKey>("inbox");
  const [accountId, setAccountId] = useState("");
  const [query, setQuery] = useState("");
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [flaggedOnly, setFlaggedOnly] = useState(false);
  const [detail, setDetail] = useState<MailDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const detailRequestRef = useRef(0);
  const mountedRef = useRef(true);
  const accountRef = useRef("");
  const folderRef = useRef<MailFolderKey>("inbox");
  const queryRef = useRef("");
  const unreadRef = useRef(false);
  const flaggedRef = useRef(false);

  const loadMessages = useCallback(
    async (
      overrides: {
        folder?: MailFolderKey;
        accountId?: string;
        query?: string;
        unreadOnly?: boolean;
        flaggedOnly?: boolean;
        offset?: number;
      } = {},
    ) => {
      if (!props.connection) return;
      setLoadingMessages(true);
      try {
        const nextFolder = overrides.folder ?? folderRef.current;
        const nextAccount = overrides.accountId ?? accountRef.current;
        const nextQuery = overrides.query ?? queryRef.current;
        const result = await getMailButlerMessages(props.connection, {
          ...(nextAccount ? { accountId: nextAccount } : {}),
          folder: nextFolder,
          ...(nextQuery ? { query: nextQuery } : {}),
          ...((overrides.unreadOnly ?? unreadRef.current) ? { unreadOnly: true } : {}),
          ...((overrides.flaggedOnly ?? flaggedRef.current) ? { flaggedOnly: true } : {}),
          limit: 50,
          offset: overrides.offset ?? 0,
        });
        if (!mountedRef.current) return;
        setMessages((current) =>
          (overrides.offset ?? 0) > 0 ? [...current, ...result.items] : result.items,
        );
        setTotal(result.total);
        setHasMore(result.hasMore);
      } catch (reason) {
        if (mountedRef.current) setError(errorMessage(reason, copy("requestFailed")));
      } finally {
        if (mountedRef.current) setLoadingMessages(false);
      }
    },
    [copy, props.connection],
  );

  const load = useCallback(async () => {
    if (!props.connection) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const nextStatus = await getMailButlerStatus(props.connection);
      if (!mountedRef.current) return;
      setStatus(nextStatus);
      publishMailButlerUnread(nextStatus.totalUnread);
      if (nextStatus.installed) await loadMessages();
    } catch (reason) {
      if (mountedRef.current) setError(errorMessage(reason, copy("statusError")));
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, [copy, loadMessages, props.connection]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads Mail Butler status and messages when the connected environment becomes active
  useEffect(() => {
    mountedRef.current = true;
    if (props.active !== false) {
      void load();
    }
    return () => {
      mountedRef.current = false;
    };
  }, [load, props.active]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- debounces the search field before requesting the external Mail Butler API
  useEffect(() => {
    const timer = setTimeout(() => {
      const next = query.trim();
      if (status?.installed) void loadMessages({ query: next });
    }, 250);
    return () => clearTimeout(timer);
  }, [loadMessages, query, status?.installed]);

  const refresh = async () => {
    if (!props.connection) return;
    setRefreshing(true);
    setError(null);
    try {
      const nextStatus = await syncMailButler(props.connection, accountId ? { accountId } : {});
      setStatus(nextStatus);
      publishMailButlerUnread(nextStatus.totalUnread);
      await loadMessages();
    } catch (reason) {
      setError(errorMessage(reason, copy("requestFailed")));
    } finally {
      setRefreshing(false);
    }
  };

  const sync = async () => {
    if (!props.connection) return;
    setSyncing(true);
    try {
      const nextStatus = await syncMailButler(props.connection, accountId ? { accountId } : {});
      setStatus(nextStatus);
      publishMailButlerUnread(nextStatus.totalUnread);
      await loadMessages();
    } catch (reason) {
      setError(errorMessage(reason, copy("requestFailed")));
    } finally {
      setSyncing(false);
    }
  };

  const openMessage = async (message: MailMessage) => {
    if (!props.connection) return;
    const requestId = detailRequestRef.current + 1;
    detailRequestRef.current = requestId;
    setDetail(null);
    setDetailLoading(true);
    try {
      const nextDetail = await getMailButlerDetail(props.connection, {
        accountId: message.accountId,
        uid: message.uid,
        folder: message.folder,
      });
      if (detailRequestRef.current === requestId) setDetail(nextDetail);
    } catch (reason) {
      if (detailRequestRef.current === requestId)
        setError(errorMessage(reason, copy("requestFailed")));
    } finally {
      if (detailRequestRef.current === requestId) setDetailLoading(false);
    }
  };

  const runAction = async (action: MailAction, targetFolder?: MailArchiveFolderKey) => {
    if (!props.connection || !detail) return;
    try {
      await applyMailButlerAction(props.connection, {
        accountId: detail.accountId,
        uids: [detail.uid],
        sourceFolder: detail.folder,
        action,
        ...(targetFolder ? { targetFolder } : {}),
      });
      const nextStatus = await getMailButlerStatus(props.connection);
      setStatus(nextStatus);
      publishMailButlerUnread(nextStatus.totalUnread);
      if (action === "archive" || action === "move_to_inbox") {
        setDetail(null);
      } else {
        const nextDetail = await getMailButlerDetail(props.connection, {
          accountId: detail.accountId,
          uid: detail.uid,
          folder: detail.folder,
        });
        setDetail(nextDetail);
      }
      await loadMessages();
    } catch (reason) {
      setError(errorMessage(reason, copy("requestFailed")));
    }
  };

  const chooseFolder = (next: MailFolderKey) => {
    folderRef.current = next;
    setFolder(next);
    void loadMessages({ folder: next });
  };
  const chooseAccount = (next: string) => {
    accountRef.current = next;
    setAccountId(next);
    void loadMessages({ accountId: next });
  };

  if (detailLoading && !detail) {
    return (
      <MailDetailLoading palette={palette} copy={copy} onBack={() => setDetailLoading(false)} />
    );
  }
  if (detail) {
    return (
      <MailDetailView
        detail={detail}
        palette={palette}
        appearance={props.appearance}
        selectedEnvironmentId={props.selectedEnvironmentId}
        onBack={() => {
          setDetail(null);
          setDetailLoading(false);
        }}
        onAction={runAction}
        onOpenButlerThread={props.onOpenButlerThread}
        connection={props.connection}
      />
    );
  }
  if (loading)
    return (
      <MailEmptyState
        palette={palette}
        copy={copy}
        message={copy("loading")}
        loading
        onBack={props.onBack}
      />
    );
  if (!props.connection)
    return (
      <MailEmptyState
        palette={palette}
        copy={copy}
        message={copy("notConnected")}
        onRetry={load}
        onBack={props.onBack}
      />
    );
  if (error && !status)
    return (
      <MailEmptyState
        palette={palette}
        copy={copy}
        message={error}
        onRetry={load}
        onBack={props.onBack}
      />
    );
  if (status?.installed === false)
    return (
      <MailEmptyState
        palette={palette}
        copy={copy}
        message={copy("notInstalled")}
        onRetry={load}
        onBack={props.onBack}
      />
    );

  return (
    <View style={[styles.root, { backgroundColor: palette.bg }]}>
      <WorkspacePageBar
        title={copy("mail")}
        onBack={props.onBack}
        actions={[
          {
            accessibilityLabel: syncing ? copy("syncing") : copy("sync"),
            icon: "arrow.clockwise",
            onPress: () => void sync(),
            loading: syncing,
            disabled: syncing || !props.connection,
          },
        ]}
      />
      <ScreenScrollView
        style={scrollInsets}
        contentInsetAdjustmentBehavior="automatic"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void refresh()}
            tintColor={palette.accent}
          />
        }
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ padding: 16, paddingTop: 10, paddingBottom: 32, gap: 12 }}
      >
        {props.environments.length > 1 ? (
          <EnvironmentChips
            environments={props.environments}
            selectedEnvironmentId={props.selectedEnvironmentId}
            onSelect={props.onSelectEnvironment}
            palette={palette}
          />
        ) : null}
        <View style={[styles.search, { backgroundColor: palette.fill }]}>
          <SymbolView name="magnifyingglass" size={18} tintColor={palette["text-muted"]} />
          <AppTextInput
            testID="mail-search"
            value={query}
            onChangeText={(value) => {
              queryRef.current = value;
              setQuery(value);
            }}
            placeholder={copy("search")}
            accessibilityLabel={copy("search")}
            style={[styles.searchInput, { color: palette.text }]}
          />
          {query ? (
            <Pressable
              testID="mail-search-clear"
              accessibilityRole="button"
              accessibilityLabel={copy("clear")}
              onPress={() => {
                queryRef.current = "";
                setQuery("");
              }}
              style={styles.clearButton}
            >
              <SymbolView name="xmark.circle.fill" size={18} tintColor={palette["text-muted"]} />
            </Pressable>
          ) : null}
        </View>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chipRow}
        >
          {FOLDER_KEYS.map((key) => (
            <FilterChip
              key={key}
              label={`${folderLabel(copy, key)} ${folderCount(status?.folders, key)}`}
              selected={folder === key}
              onPress={() => chooseFolder(key)}
              palette={palette}
              testID={`mail-folder-${key}`}
            />
          ))}
        </ScrollView>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chipRow}
        >
          {status?.accounts.length && status.accounts.length > 1 ? (
            <FilterChip
              label={copy("allAccounts")}
              selected={!accountId}
              onPress={() => chooseAccount("")}
              palette={palette}
              testID="mail-account-all"
            />
          ) : null}
          {status?.accounts.map((account) => (
            <FilterChip
              key={account.id}
              label={`${account.label || maskEmailAddress(account.email)} ${account.unreadCount}`}
              selected={account.id === accountId}
              onPress={() => chooseAccount(account.id)}
              palette={palette}
              testID={`mail-account-${account.id}`}
            />
          ))}
          <FilterChip
            label={copy("unread")}
            selected={unreadOnly}
            onPress={() => {
              const next = !unreadOnly;
              unreadRef.current = next;
              setUnreadOnly(next);
              void loadMessages({ unreadOnly: next });
            }}
            palette={palette}
            testID="mail-filter-unread"
          />
          <FilterChip
            label={copy("starred")}
            selected={flaggedOnly}
            onPress={() => {
              const next = !flaggedOnly;
              flaggedRef.current = next;
              setFlaggedOnly(next);
              void loadMessages({ flaggedOnly: next });
            }}
            palette={palette}
            testID="mail-filter-starred"
          />
        </ScrollView>
        <View style={styles.statusLine}>
          <View style={styles.statusText}>
            <View
              style={[
                styles.statusDot,
                { backgroundColor: status?.daemonRunning ? palette.done : palette.danger },
              ]}
            />
            <AppText style={{ color: palette["text-muted"], fontSize: 13 }}>
              {status?.daemonRunning ? copy("daemonRunning") : copy("daemonOffline")}
            </AppText>
          </View>
          <AppText
            style={{ color: palette["text-muted"], fontSize: 13, fontVariant: ["tabular-nums"] }}
          >
            {status?.lastSyncAt ? formatDate(status.lastSyncAt, locale) : copy("notSynced")}
          </AppText>
        </View>
        {error ? (
          <InlineError
            message={error}
            retry={() => {
              setError(null);
              void loadMessages();
            }}
            palette={palette}
            copy={copy}
          />
        ) : null}
        <View
          testID="mail-list"
          style={[styles.group, { backgroundColor: palette.surface, borderColor: palette.border }]}
        >
          <View style={styles.listHeader}>
            <AppText style={{ color: palette["text-muted"], fontSize: 13 }}>
              {loadingMessages
                ? copy("updating")
                : `${messages.length}/${total} ${copy("messages")}`}
            </AppText>
            <AppText style={{ color: palette["text-muted"], fontSize: 13 }}>
              {folderLabel(copy, folder)}
            </AppText>
          </View>
          {messages.length === 0 ? (
            <View style={styles.emptyInner}>
              <SymbolView name="envelope.badge" size={28} tintColor={palette["text-3"]} />
              <AppText style={{ color: palette["text-muted"], fontSize: 15 }}>
                {copy("noMessages")}
              </AppText>
            </View>
          ) : (
            messages.map((message, index) => (
              <MailRow
                key={messageKey(message)}
                message={message}
                palette={palette}
                locale={locale}
                showMeta={folder === "all" || Boolean(accountId)}
                onPress={() => void openMessage(message)}
                last={index === messages.length - 1}
              />
            ))
          )}
          {hasMore ? (
            <Pressable
              testID="mail-load-more"
              accessibilityRole="button"
              onPress={() => void loadMessages({ offset: messages.length })}
              style={({ pressed }) => [styles.loadMore, { opacity: pressed ? 0.65 : 1 }]}
            >
              <AppText
                style={{ color: accentForeground(palette), fontSize: 15, fontWeight: "600" }}
              >
                {copy("loadMore")}
              </AppText>
            </Pressable>
          ) : null}
        </View>
      </ScreenScrollView>
    </View>
  );
}

function folderCount(folders: readonly MailFolder[] | undefined, key: MailFolderKey): string {
  const item = folders?.find((folder) => folder.key === key);
  return `${item?.unreadCount ?? 0}/${item?.count ?? 0}`;
}

function EnvironmentChips({
  environments,
  selectedEnvironmentId,
  onSelect,
  palette,
}: {
  environments: readonly MailScreenEnvironmentChoice[];
  selectedEnvironmentId: EnvironmentId | null;
  onSelect: (id: EnvironmentId) => void;
  palette: GlimmerPaletteColors;
}) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.chipRow}
    >
      {environments.map((environment) => (
        <FilterChip
          key={environment.environmentId}
          label={environment.label}
          selected={environment.environmentId === selectedEnvironmentId}
          onPress={() => onSelect(environment.environmentId)}
          palette={palette}
          testID={`mail-environment-${environment.environmentId}`}
        />
      ))}
    </ScrollView>
  );
}

function FilterChip({
  label,
  selected,
  onPress,
  palette,
  testID,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
  palette: GlimmerPaletteColors;
  testID?: string;
}) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.chip,
        {
          backgroundColor: selected ? palette["accent-bg"] : palette.fill,
          borderColor: selected ? palette.accent : palette.border,
          opacity: pressed ? 0.7 : 1,
        },
      ]}
    >
      <AppText
        style={{
          color: selected ? accentForeground(palette) : palette["text-muted"],
          fontSize: 13,
          fontWeight: selected ? "600" : "400",
          fontVariant: ["tabular-nums"],
        }}
      >
        {label}
      </AppText>
    </Pressable>
  );
}

function MailRow({
  message,
  palette,
  locale,
  showMeta,
  onPress,
  last,
}: {
  message: MailMessage;
  palette: GlimmerPaletteColors;
  locale: string;
  showMeta: boolean;
  onPress: () => void;
  last: boolean;
}) {
  return (
    <Pressable
      testID="mail-row"
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        !last && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.border },
        { opacity: pressed ? 0.72 : 1 },
      ]}
    >
      <View style={styles.unreadSlot}>
        {!message.isRead ? (
          <View style={[styles.unreadDot, { backgroundColor: palette.accent }]} />
        ) : null}
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <View style={styles.rowTop}>
          <AppText
            numberOfLines={1}
            style={{
              flex: 1,
              color: palette.text,
              fontSize: 17,
              fontWeight: message.isRead ? "400" : "700",
            }}
          >
            {message.fromName || maskEmailAddress(message.fromEmail)}
          </AppText>
          <AppText
            style={{ color: palette["text-muted"], fontSize: 13, fontVariant: ["tabular-nums"] }}
          >
            {formatDate(message.date, locale)}
          </AppText>
        </View>
        <AppText
          numberOfLines={1}
          style={{ color: palette.text, fontSize: 15, fontWeight: message.isRead ? "400" : "600" }}
        >
          {message.subject || ""}
        </AppText>
        <View style={styles.rowBottom}>
          <AppText
            numberOfLines={1}
            style={{ flex: 1, color: palette["text-muted"], fontSize: 13 }}
          >
            {message.snippet}
          </AppText>
          {message.hasAttachments ? (
            <SymbolView name="paperclip" size={15} tintColor={palette["text-muted"]} />
          ) : null}
          {message.isFlagged ? (
            <SymbolView name="star.fill" size={16} tintColor={palette.accent} />
          ) : null}
        </View>
        {showMeta ? (
          <AppText numberOfLines={1} style={{ color: palette["text-3"], fontSize: 12 }}>
            {message.accountLabel || maskEmailAddress(message.accountEmail)} · {message.folderLabel}
          </AppText>
        ) : null}
      </View>
    </Pressable>
  );
}

function InlineError({
  message,
  retry,
  palette,
  copy,
}: {
  message: string;
  retry: () => void;
  palette: GlimmerPaletteColors;
  copy: ReturnType<typeof mailCopy>;
}) {
  return (
    <View
      style={[
        styles.inlineError,
        { backgroundColor: `${palette.danger}18`, borderColor: `${palette.danger}55` },
      ]}
    >
      <AppText style={{ flex: 1, color: palette.danger, fontSize: 13 }}>{message}</AppText>
      <Pressable accessibilityRole="button" onPress={retry}>
        <AppText style={{ color: accentForeground(palette), fontSize: 13, fontWeight: "600" }}>
          {copy("retry")}
        </AppText>
      </Pressable>
    </View>
  );
}

function MailDetailLoading({
  palette,
  copy,
  onBack,
}: {
  palette: GlimmerPaletteColors;
  copy: ReturnType<typeof mailCopy>;
  onBack: () => void;
}) {
  return (
    <View style={[styles.root, { backgroundColor: palette.bg }]}>
      <WorkspacePageBar title={copy("back")} onBack={onBack} />
      <ScreenScrollView contentContainerStyle={styles.detailLoading}>
        <SymbolView name="envelope.badge" size={28} tintColor={palette["text-muted"]} />
        <AppText style={{ color: palette["text-muted"], fontSize: 15 }}>
          {copy("detailLoading")}
        </AppText>
      </ScreenScrollView>
    </View>
  );
}

function MailEmptyState({
  palette,
  copy,
  message,
  loading,
  onRetry,
  onBack,
}: {
  palette: GlimmerPaletteColors;
  copy: ReturnType<typeof mailCopy>;
  message: string;
  loading?: boolean;
  onRetry?: () => void;
  onBack?: (() => void) | undefined;
}) {
  return (
    <View style={[styles.root, { backgroundColor: palette.bg }]}>
      <WorkspacePageBar title={copy("mail")} onBack={onBack} />
      <View style={[styles.root, styles.emptyScreen]}>
        <View
          style={[
            styles.emptyCard,
            { backgroundColor: palette.surface, borderColor: palette.border },
          ]}
        >
          <SymbolView name="envelope.badge" size={32} tintColor={palette["text-muted"]} />
          <AppText
            style={{ color: palette.text, fontSize: 17, lineHeight: 24, textAlign: "center" }}
          >
            {message}
          </AppText>
          {loading ? null : onRetry ? (
            <Pressable
              accessibilityRole="button"
              onPress={onRetry}
              style={({ pressed }) => [
                styles.retry,
                { backgroundColor: palette.accent, opacity: pressed ? 0.7 : 1 },
              ]}
            >
              <AppText style={{ color: palette["accent-text"], fontSize: 15, fontWeight: "600" }}>
                {copy("retry")}
              </AppText>
            </Pressable>
          ) : null}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  search: {
    minHeight: 44,
    borderRadius: 22,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
  },
  searchInput: {
    flex: 1,
    minHeight: 44,
    paddingHorizontal: 0,
    paddingVertical: 0,
    backgroundColor: "transparent",
    borderRadius: 0,
    fontSize: 15,
  },
  clearButton: { minHeight: 44, minWidth: 44, alignItems: "center", justifyContent: "center" },
  chipRow: { gap: 8, paddingVertical: 2 },
  chip: {
    minHeight: 44,
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  statusLine: {
    minHeight: 24,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  statusText: { flexDirection: "row", alignItems: "center", gap: 6 },
  statusDot: { width: 7, height: 7, borderRadius: 4 },
  group: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 20, overflow: "hidden" },
  listHeader: {
    minHeight: 44,
    paddingHorizontal: 16,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  row: { minHeight: 76, flexDirection: "row", gap: 8, paddingHorizontal: 16, paddingVertical: 12 },
  unreadSlot: { width: 12, paddingTop: 7 },
  unreadDot: { width: 8, height: 8, borderRadius: 4 },
  rowTop: { flexDirection: "row", alignItems: "center", gap: 8 },
  rowBottom: { flexDirection: "row", alignItems: "center", gap: 8 },
  loadMore: {
    minHeight: 48,
    alignItems: "center",
    justifyContent: "center",
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  emptyInner: { minHeight: 160, alignItems: "center", justifyContent: "center", gap: 12 },
  detailLoading: {
    flexGrow: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 12,
    padding: 24,
  },
  inlineError: {
    minHeight: 48,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  emptyScreen: { alignItems: "center", justifyContent: "center", padding: 24 },
  emptyCard: {
    maxWidth: 360,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 24,
    alignItems: "center",
    gap: 16,
  },
  retry: {
    minHeight: 44,
    borderRadius: 22,
    paddingHorizontal: 22,
    alignItems: "center",
    justifyContent: "center",
  },
});

export { mailCopy, paletteFor, messageKey, folderCount };
