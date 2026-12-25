/* oxlint-disable t3code/no-untranslated-copy -- custom mobile mail screen renders localized Chinese/English copy via useLocale and gt() */
import type { EnvironmentId } from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { useGT, useLocale } from "gt-react-native";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import ReanimatedSwipeable, {
  type SwipeableMethods,
} from "react-native-gesture-handler/ReanimatedSwipeable";
import { LegendList } from "@legendapp/list/react-native";
import { NativeScrollView } from "../native/NativeScrollViewMarker";
import { useHardwareBack } from "../lib/backHandler";
import { useGlimmerDepthTokens } from "../lib/useGlimmerDepthTokens";
import { AppText, AppTextInput } from "../components/ui/AppText";
import { SymbolView } from "../components/ui/AppSymbol";
import { ScreenScrollView } from "../components/ui/ScreenScrollView";
import { RefreshControl } from "../components/ui/RefreshControl";
import { WorkspacePageBar } from "../features/layout/workspace/WorkspacePageBar";
import { useWorkspaceScrollInsets } from "../features/layout/workspace/useWorkspaceScrollInsets";
import { themeColorWithAlpha } from "../lib/mobileTheme";
import type { GlimmerPaletteColors } from "../lib/glimmerPalettes";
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
import {
  getCachedMailDetail,
  getCachedMailMessages,
  getCachedMailStatus,
  groupMailMessagesByAccountAndFolder,
  invalidateMailHostCache,
  setCachedMailDetail,
  setCachedMailMessages,
  setCachedMailStatus,
} from "./mailButlerHelpers";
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
  readonly onHandToButler?: ((detail: MailDetail) => void) | undefined;
  readonly appearance: "light" | "dark";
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
    back: "返回列表",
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
    back: "Back to list",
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

function paletteFor(tokens: ReturnType<typeof useGlimmerDepthTokens>): GlimmerPaletteColors {
  return {
    bg: tokens.bg,
    surface: tokens.surfaceCard,
    fill: tokens.sheet2,
    "fill-2": tokens.bubble,
    border: tokens.hairline,
    "border-2": tokens.hairlineStrong,
    text: tokens.t1,
    "text-muted": tokens.t2,
    "text-3": tokens.t3,
    accent: tokens.accent,
    "accent-text": tokens.accentFg,
    "accent-bg": tokens.accentSoft,
    "accent-fg-text": tokens.accentText,
    warning: tokens.warn,
    "warning-text": tokens.warn,
    danger: tokens.bad,
    done: tokens.ok,
  };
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
  const gt = useGT();
  const locale = useLocale();
  const copy = useMemo(() => mailCopy(locale), [locale]);
  const tokens = useGlimmerDepthTokens(props.appearance);
  const palette = useMemo(() => paletteFor(tokens), [tokens]);
  const scrollInsets = useWorkspaceScrollInsets();
  const hostBaseUrl = props.connection?.httpBaseUrl;
  const [status, setStatus] = useState<MailStatus | null>(() => getCachedMailStatus(hostBaseUrl));
  const [messages, setMessages] = useState<readonly MailMessage[]>(() => {
    const cached = getCachedMailMessages(hostBaseUrl, { folder: "inbox" });
    return cached?.items ?? [];
  });
  const [total, setTotal] = useState(() => {
    const cached = getCachedMailMessages(hostBaseUrl, { folder: "inbox" });
    return cached?.total ?? 0;
  });
  const [hasMore, setHasMore] = useState(() => {
    const cached = getCachedMailMessages(hostBaseUrl, { folder: "inbox" });
    return cached?.hasMore ?? false;
  });
  const [folder, setFolder] = useState<MailFolderKey>("inbox");
  const [accountId, setAccountId] = useState("");
  const [query, setQuery] = useState("");
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [flaggedOnly, setFlaggedOnly] = useState(false);
  const [detail, setDetail] = useState<MailDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [loading, setLoading] = useState(() => !getCachedMailStatus(hostBaseUrl));
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedKeys, setSelectedKeys] = useState<ReadonlySet<string>>(() => new Set());
  const [batchArchiveOpen, setBatchArchiveOpen] = useState(false);
  const detailRequestRef = useRef(0);
  const messagesRequestRef = useRef(0);
  const mountedRef = useRef(true);
  const openSwipeableRef = useRef<SwipeableMethods | null>(null);
  const accountRef = useRef("");
  const folderRef = useRef<MailFolderKey>("inbox");
  const queryRef = useRef("");
  const nextOffsetRef = useRef(0);
  const pagingRef = useRef(false);
  const unreadRef = useRef(false);
  const flaggedRef = useRef(false);

  const loadMessages = useCallback(
    async (offset?: number) => {
      if (!props.connection || !mountedRef.current) return;
      const paging = offset !== undefined;
      if (paging && pagingRef.current) return;
      pagingRef.current = paging;
      const requestId = ++messagesRequestRef.current;
      setError(null);
      setLoadingMessages(true);
      try {
        const nextFolder = folderRef.current;
        const nextAccount = accountRef.current;
        const nextQuery = queryRef.current;
        const nextUnread = unreadRef.current;
        const nextFlagged = flaggedRef.current;
        const result = await getMailButlerMessages(props.connection, {
          ...(nextAccount ? { accountId: nextAccount } : {}),
          folder: nextFolder,
          ...(nextQuery ? { query: nextQuery } : {}),
          ...(nextUnread ? { unreadOnly: true } : {}),
          ...(nextFlagged ? { flaggedOnly: true } : {}),
          limit: 50,
          offset: offset ?? 0,
        });
        if (!mountedRef.current || messagesRequestRef.current !== requestId) return;
        setError(null);
        nextOffsetRef.current = (offset ?? 0) + result.items.length;
        setMessages((current) => {
          const rows = new Map<string, MailMessage>();
          if (paging) for (const item of current) rows.set(messageKey(item), item);
          for (const item of result.items) rows.set(messageKey(item), item);
          const merged = [...rows.values()];
          setCachedMailMessages(
            props.connection?.httpBaseUrl,
            {
              accountId: nextAccount,
              folder: nextFolder,
              query: nextQuery,
              unreadOnly: nextUnread,
              flaggedOnly: nextFlagged,
            },
            {
              items: merged,
              total: result.total,
              hasMore: result.hasMore,
              lastSyncAt: result.lastSyncAt,
            },
          );
          return merged;
        });
        setTotal(result.total);
        setHasMore(result.hasMore);
      } catch (reason) {
        if (mountedRef.current && messagesRequestRef.current === requestId)
          setError(errorMessage(reason, copy("requestFailed")));
      } finally {
        if (mountedRef.current && messagesRequestRef.current === requestId) {
          pagingRef.current = false;
          setLoadingMessages(false);
        }
      }
    },
    [copy, props.connection],
  );

  const load = useCallback(
    async (signal?: AbortSignal) => {
      if (!props.connection) {
        setLoading(false);
        return;
      }
      const cachedStatus = getCachedMailStatus(props.connection.httpBaseUrl);
      if (cachedStatus) {
        setStatus(cachedStatus);
        setLoading(false);
      } else {
        setLoading(true);
      }
      setError(null);
      try {
        const nextStatus = await getMailButlerStatus(props.connection, signal);
        if (signal?.aborted || !mountedRef.current) return;
        setStatus(nextStatus);
        setCachedMailStatus(props.connection.httpBaseUrl, nextStatus);
        if (props.selectedEnvironmentId)
          publishMailButlerUnread(props.selectedEnvironmentId, nextStatus.totalUnread);
        if (nextStatus.installed) await loadMessages();
      } catch (reason) {
        if (mountedRef.current && !signal?.aborted)
          setError(errorMessage(reason, copy("statusError")));
      } finally {
        if (mountedRef.current && !signal?.aborted) setLoading(false);
      }
    },
    [copy, loadMessages, props.connection, props.selectedEnvironmentId],
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads Mail Butler status and messages when the connected environment becomes active
  useEffect(() => {
    const controller = new AbortController();
    mountedRef.current = props.active !== false;
    if (mountedRef.current) void load(controller.signal);
    return () => {
      controller.abort();
      messagesRequestRef.current++;
      mountedRef.current = false;
    };
  }, [load, props.active]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- debounces the search field before requesting the external Mail Butler API
  useEffect(() => {
    const next = query.trim();
    if (!status?.installed || props.active === false || queryRef.current === next) return;
    const timer = setTimeout(() => {
      queryRef.current = next;
      void loadMessages();
    }, 250);
    return () => clearTimeout(timer);
  }, [loadMessages, props.active, query, status?.installed]);

  const sync = async (pull = false) => {
    const setBusy = pull ? setRefreshing : setSyncing;
    if (!props.connection) return;
    setBusy(true);
    setError(null);
    try {
      const nextStatus = await syncMailButler(props.connection, accountId ? { accountId } : {});
      setStatus(nextStatus);
      setCachedMailStatus(props.connection.httpBaseUrl, nextStatus);
      invalidateMailHostCache(props.connection.httpBaseUrl);
      if (props.selectedEnvironmentId)
        publishMailButlerUnread(props.selectedEnvironmentId, nextStatus.totalUnread);
      await loadMessages();
    } catch (reason) {
      setError(errorMessage(reason, copy("requestFailed")));
    } finally {
      setBusy(false);
    }
  };

  const openMessage = async (message: MailMessage) => {
    if (!props.connection) return;
    openSwipeableRef.current?.close();
    setError(null);
    const requestId = detailRequestRef.current + 1;
    detailRequestRef.current = requestId;
    const cachedDetail = getCachedMailDetail(props.connection.httpBaseUrl, message);
    if (cachedDetail) {
      setDetail(cachedDetail);
      setDetailLoading(false);
    } else {
      setDetail(null);
      setDetailLoading(true);
    }
    try {
      const nextDetail = await getMailButlerDetail(props.connection, {
        accountId: message.accountId,
        uid: message.uid,
        folder: message.folder,
      });
      if (detailRequestRef.current === requestId) {
        setCachedMailDetail(props.connection.httpBaseUrl, nextDetail);
        setDetail(nextDetail);
      }
    } catch (reason) {
      if (detailRequestRef.current === requestId && !cachedDetail)
        setError(errorMessage(reason, copy("requestFailed")));
    } finally {
      if (detailRequestRef.current === requestId) setDetailLoading(false);
    }
  };

  const runAction = async (action: MailAction, targetFolder?: MailArchiveFolderKey) => {
    if (!props.connection || !detail || actionBusy) return;
    setActionBusy(true);
    setActionError(null);
    const requestId = detailRequestRef.current;
    try {
      await applyMailButlerAction(props.connection, {
        accountId: detail.accountId,
        uids: [detail.uid],
        sourceFolder: detail.folder,
        action,
        ...(targetFolder ? { targetFolder } : {}),
      });
      invalidateMailHostCache(props.connection.httpBaseUrl);
      const nextStatus = await getMailButlerStatus(props.connection);
      setStatus(nextStatus);
      setCachedMailStatus(props.connection.httpBaseUrl, nextStatus);
      if (props.selectedEnvironmentId)
        publishMailButlerUnread(props.selectedEnvironmentId, nextStatus.totalUnread);
      if (requestId === detailRequestRef.current) {
        if (action === "archive" || action === "move_to_inbox") {
          setDetail(null);
        } else {
          const nextDetail = await getMailButlerDetail(props.connection, {
            accountId: detail.accountId,
            uid: detail.uid,
            folder: detail.folder,
          });
          if (requestId === detailRequestRef.current) {
            setCachedMailDetail(props.connection.httpBaseUrl, nextDetail);
            setDetail(nextDetail);
          }
        }
      }
      await loadMessages();
    } catch (reason) {
      setActionError(errorMessage(reason, copy("requestFailed")));
    } finally {
      setActionBusy(false);
    }
  };

  const runListAction = async (
    targets: readonly MailMessage[],
    action: MailAction,
    targetFolder?: MailArchiveFolderKey,
  ) => {
    if (!props.connection || actionBusy || targets.length === 0) return;
    openSwipeableRef.current?.close();
    setActionBusy(true);
    setError(null);
    try {
      const groups = groupMailMessagesByAccountAndFolder(targets);
      for (const group of groups) {
        await applyMailButlerAction(props.connection, {
          accountId: group.accountId,
          uids: group.uids,
          sourceFolder: group.sourceFolder,
          action,
          ...(targetFolder ? { targetFolder } : {}),
        });
      }
      invalidateMailHostCache(props.connection.httpBaseUrl);
      const nextStatus = await getMailButlerStatus(props.connection);
      setStatus(nextStatus);
      setCachedMailStatus(props.connection.httpBaseUrl, nextStatus);
      if (props.selectedEnvironmentId) {
        publishMailButlerUnread(props.selectedEnvironmentId, nextStatus.totalUnread);
      }
      setBatchArchiveOpen(false);
      setSelectionMode(false);
      setSelectedKeys(new Set());
      await loadMessages();
    } catch (reason) {
      setError(errorMessage(reason, copy("requestFailed")));
    } finally {
      setActionBusy(false);
    }
  };

  const applyCachedSliceIfPresent = (params: {
    readonly accountId: string;
    readonly folder: MailFolderKey;
    readonly query: string;
    readonly unreadOnly: boolean;
    readonly flaggedOnly: boolean;
  }) => {
    const cached = getCachedMailMessages(props.connection?.httpBaseUrl, params);
    if (cached) {
      setMessages(cached.items);
      setTotal(cached.total);
      setHasMore(cached.hasMore);
      nextOffsetRef.current = cached.items.length;
    }
  };

  const chooseFolder = (next: MailFolderKey) => {
    folderRef.current = next;
    setFolder(next);
    setSelectionMode(false);
    setSelectedKeys(new Set());
    setBatchArchiveOpen(false);
    applyCachedSliceIfPresent({
      accountId: accountRef.current,
      folder: next,
      query: queryRef.current,
      unreadOnly: unreadRef.current,
      flaggedOnly: flaggedRef.current,
    });
    void loadMessages();
  };
  const chooseAccount = (next: string) => {
    accountRef.current = next;
    setAccountId(next);
    setSelectionMode(false);
    setSelectedKeys(new Set());
    applyCachedSliceIfPresent({
      accountId: next,
      folder: folderRef.current,
      query: queryRef.current,
      unreadOnly: unreadRef.current,
      flaggedOnly: flaggedRef.current,
    });
    void loadMessages();
  };

  const toggleSelectMessage = (message: MailMessage) => {
    const key = messageKey(message);
    setSelectedKeys((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const exitSelectionMode = () => {
    setSelectionMode(false);
    setSelectedKeys(new Set());
    setBatchArchiveOpen(false);
  };

  const selectedMessages = messages.filter((item) => selectedKeys.has(messageKey(item)));
  const allVisibleSelected = messages.length > 0 && selectedMessages.length === messages.length;

  const closeDetail = () => {
    detailRequestRef.current++;
    setDetail(null);
    setDetailLoading(false);
    setActionError(null);
  };
  useHardwareBack(props.active !== false && (detailLoading || !!detail || selectionMode), () => {
    if (detailLoading || detail) {
      closeDetail();
      return true;
    }
    if (selectionMode) {
      exitSelectionMode();
      return true;
    }
    return false;
  });
  if (detailLoading && !detail) {
    return <MailDetailLoading palette={palette} copy={copy} onBack={closeDetail} />;
  }
  if (detail) {
    return (
      <MailDetailView
        key={JSON.stringify([props.connection?.httpBaseUrl, messageKey(detail), locale])}
        detail={detail}
        palette={palette}
        appearance={props.appearance}
        selectedEnvironmentId={props.selectedEnvironmentId}
        onBack={closeDetail}
        actionBusy={actionBusy}
        actionError={actionError}
        onAction={runAction}
        onHandToButler={props.onHandToButler}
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

  const listHeader = (
    <View style={styles.listHeaderWrap}>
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
          onChangeText={setQuery}
          placeholder={copy("search")}
          accessibilityLabel={copy("search")}
          style={[styles.searchInput, { color: palette.text }]}
        />
        {query ? (
          <Pressable
            testID="mail-search-clear"
            accessibilityRole="button"
            accessibilityLabel={copy("clear")}
            onPress={() => setQuery("")}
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
            void loadMessages();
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
            void loadMessages();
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
        style={[
          styles.listHeader,
          styles.groupTop,
          { backgroundColor: palette.surface, borderColor: palette.border },
        ]}
      >
        <AppText style={{ color: palette["text-muted"], fontSize: 13 }}>
          {loadingMessages ? copy("updating") : `${messages.length}/${total} ${copy("messages")}`}
        </AppText>
        <AppText style={{ color: palette["text-muted"], fontSize: 13 }}>
          {folderLabel(copy, folder)}
        </AppText>
      </View>
    </View>
  );

  return (
    <View style={[styles.root, { backgroundColor: palette.bg }]}>
      <WorkspacePageBar
        title={
          selectionMode ? gt("{count} selected", { count: selectedMessages.length }) : copy("mail")
        }
        onBack={selectionMode ? exitSelectionMode : props.onBack}
        actions={
          selectionMode
            ? [
                {
                  accessibilityLabel: allVisibleSelected ? gt("Clear selection") : gt("Select all"),
                  icon: allVisibleSelected ? "checkmark.circle.fill" : "checkmark.circle",
                  selected: allVisibleSelected,
                  onPress: () => {
                    if (allVisibleSelected) {
                      setSelectedKeys(new Set());
                    } else {
                      setSelectedKeys(new Set(messages.map(messageKey)));
                    }
                  },
                },
                {
                  accessibilityLabel: gt("Done selecting"),
                  icon: "xmark",
                  onPress: exitSelectionMode,
                },
              ]
            : [
                {
                  accessibilityLabel: syncing ? copy("syncing") : copy("sync"),
                  icon: "arrow.clockwise",
                  onPress: () => void sync(),
                  loading: syncing,
                  disabled: syncing || !props.connection,
                },
                {
                  accessibilityLabel: gt("Select messages"),
                  icon: "checkmark.circle",
                  disabled: messages.length === 0 || !props.connection,
                  onPress: () => {
                    void Haptics.selectionAsync().catch(() => undefined);
                    openSwipeableRef.current?.close();
                    setSelectionMode(true);
                  },
                },
              ]
        }
      />
      <LegendList
        testID="mail-list"
        data={messages}
        extraData={{ selectionMode, selectedCount: selectedKeys.size, actionBusy }}
        renderScrollComponent={NativeScrollView}
        estimatedItemSize={92}
        keyExtractor={messageKey}
        style={[styles.root, scrollInsets]}
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{
          padding: 16,
          paddingTop: 10,
          paddingBottom: selectionMode ? 120 : 32,
        }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void sync(true)}
            tintColor={palette.accent}
          />
        }
        ListHeaderComponent={listHeader}
        ListEmptyComponent={
          <View
            style={[
              styles.emptyInner,
              styles.groupSide,
              styles.groupBottom,
              { backgroundColor: palette.surface, borderColor: palette.border },
            ]}
          >
            <SymbolView name="envelope.badge" size={28} tintColor={palette["text-3"]} />
            <AppText style={{ color: palette["text-muted"], fontSize: 15 }}>
              {copy("noMessages")}
            </AppText>
          </View>
        }
        ListFooterComponent={
          hasMore ? (
            <Pressable
              testID="mail-load-more"
              accessibilityRole="button"
              disabled={loadingMessages}
              onPress={() => {
                if (!loadingMessages) void loadMessages(nextOffsetRef.current);
              }}
              style={({ pressed }) => [
                styles.loadMore,
                styles.groupSide,
                styles.groupBottom,
                {
                  backgroundColor: palette.surface,
                  borderColor: palette.border,
                  opacity: loadingMessages ? 0.45 : pressed ? 0.65 : 1,
                },
              ]}
            >
              <AppText
                style={{ color: accentForeground(palette), fontSize: 15, fontWeight: "600" }}
              >
                {copy("loadMore")}
              </AppText>
            </Pressable>
          ) : null
        }
        renderItem={({ item: message, index }) => {
          const isLastRow = index === messages.length - 1;
          const isSelected = selectedKeys.has(messageKey(message));
          const rowElement = (
            <MailRow
              message={message}
              palette={palette}
              locale={locale}
              showMeta={folder === "all" || Boolean(accountId)}
              selectionMode={selectionMode}
              selected={isSelected}
              onPress={() => {
                if (selectionMode) {
                  void Haptics.selectionAsync().catch(() => undefined);
                  toggleSelectMessage(message);
                } else {
                  void openMessage(message);
                }
              }}
              onLongPress={() => {
                if (selectionMode) return;
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
                openSwipeableRef.current?.close();
                setSelectionMode(true);
                setSelectedKeys(new Set([messageKey(message)]));
              }}
              last={isLastRow}
            />
          );
          return (
            <View
              style={[
                styles.groupSide,
                isLastRow && !hasMore ? styles.groupBottom : null,
                { backgroundColor: palette.surface, borderColor: palette.border },
              ]}
            >
              {selectionMode ? (
                rowElement
              ) : (
                <SwipeableMailRow
                  message={message}
                  actionBusy={actionBusy}
                  palette={palette}
                  onSwipeOpen={(swipeable) => {
                    if (openSwipeableRef.current && openSwipeableRef.current !== swipeable) {
                      openSwipeableRef.current.close();
                    }
                    openSwipeableRef.current = swipeable;
                  }}
                  onToggleRead={() => {
                    void runListAction([message], message.isRead ? "unread" : "read");
                  }}
                  onQuickArchive={() => {
                    if (message.folder === "inbox") {
                      void runListAction([message], "archive", "todo");
                    } else {
                      void runListAction([message], "move_to_inbox");
                    }
                  }}
                >
                  {rowElement}
                </SwipeableMailRow>
              )}
            </View>
          );
        }}
      />
      {selectionMode ? (
        <View
          testID="mail-batch-bar"
          style={[
            styles.batchBar,
            {
              backgroundColor: palette.surface,
              borderTopColor: palette.border,
            },
          ]}
        >
          {batchArchiveOpen ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.batchArchiveRow}
            >
              {(["todo", "bills", "security", "builds", "promo"] as const).map((target) => (
                <Pressable
                  key={target}
                  accessibilityRole="button"
                  disabled={actionBusy || selectedMessages.length === 0}
                  onPress={() => void runListAction(selectedMessages, "archive", target)}
                  style={[
                    styles.batchChip,
                    { backgroundColor: palette["accent-bg"], borderColor: palette.accent },
                  ]}
                >
                  <AppText
                    style={{ color: accentForeground(palette), fontSize: 13, fontWeight: "600" }}
                  >
                    {copy(target)}
                  </AppText>
                </Pressable>
              ))}
              <Pressable
                accessibilityRole="button"
                onPress={() => setBatchArchiveOpen(false)}
                style={[
                  styles.batchChip,
                  { backgroundColor: palette.fill, borderColor: palette.border },
                ]}
              >
                <AppText style={{ color: palette["text-muted"], fontSize: 13 }}>
                  {gt("Cancel")}
                </AppText>
              </Pressable>
            </ScrollView>
          ) : null}
          <View style={styles.batchButtonsRow}>
            <BatchActionButton
              label={gt("Read")}
              icon="checkmark.circle"
              palette={palette}
              disabled={actionBusy || selectedMessages.length === 0}
              onPress={() => void runListAction(selectedMessages, "read")}
            />
            <BatchActionButton
              label={gt("Unread")}
              icon="envelope.badge"
              palette={palette}
              disabled={actionBusy || selectedMessages.length === 0}
              onPress={() => void runListAction(selectedMessages, "unread")}
            />
            <BatchActionButton
              label={gt("Star")}
              icon="star.fill"
              palette={palette}
              disabled={actionBusy || selectedMessages.length === 0}
              onPress={() => void runListAction(selectedMessages, "flag")}
            />
            <BatchActionButton
              label={gt("Archive")}
              icon="archivebox"
              palette={palette}
              disabled={actionBusy || selectedMessages.length === 0}
              onPress={() => setBatchArchiveOpen((value) => !value)}
            />
            {folder !== "inbox" ? (
              <BatchActionButton
                label={gt("Inbox")}
                icon="tray.and.arrow.down"
                palette={palette}
                disabled={actionBusy || selectedMessages.length === 0}
                onPress={() => void runListAction(selectedMessages, "move_to_inbox")}
              />
            ) : null}
          </View>
        </View>
      ) : null}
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

function BatchActionButton({
  label,
  icon,
  palette,
  disabled,
  onPress,
}: {
  label: string;
  icon: Parameters<typeof SymbolView>[0]["name"];
  palette: GlimmerPaletteColors;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.batchButton,
        { opacity: disabled ? 0.4 : pressed ? 0.65 : 1 },
      ]}
    >
      <SymbolView name={icon} size={18} tintColor={accentForeground(palette)} />
      <AppText style={{ color: palette.text, fontSize: 11, fontWeight: "500" }}>{label}</AppText>
    </Pressable>
  );
}

function MailRow({
  message,
  palette,
  locale,
  showMeta,
  selectionMode,
  selected,
  onPress,
  onLongPress,
  last,
}: {
  message: MailMessage;
  palette: GlimmerPaletteColors;
  locale: string;
  showMeta: boolean;
  selectionMode: boolean;
  selected: boolean;
  onPress: () => void;
  onLongPress: () => void;
  last: boolean;
}) {
  return (
    <Pressable
      testID="mail-row"
      accessibilityRole="button"
      accessibilityState={selectionMode ? { selected } : undefined}
      onPress={onPress}
      onLongPress={onLongPress}
      style={({ pressed }) => [
        styles.row,
        !last && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.border },
        {
          backgroundColor: selected ? palette["accent-bg"] : palette.surface,
          opacity: pressed ? 0.72 : 1,
        },
      ]}
    >
      {selectionMode ? (
        <View style={styles.selectionSlot}>
          <SymbolView
            name={selected ? "checkmark.circle.fill" : "circle"}
            size={20}
            tintColor={selected ? accentForeground(palette) : palette["text-3"]}
          />
        </View>
      ) : (
        <View style={styles.unreadSlot}>
          {!message.isRead ? (
            <View style={[styles.unreadDot, { backgroundColor: palette.accent }]} />
          ) : null}
        </View>
      )}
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

function SwipeableMailRow({
  message,
  actionBusy,
  palette,
  onSwipeOpen,
  onToggleRead,
  onQuickArchive,
  children,
}: {
  message: MailMessage;
  actionBusy: boolean;
  palette: GlimmerPaletteColors;
  onSwipeOpen: (swipeable: SwipeableMethods | null) => void;
  onToggleRead: () => void;
  onQuickArchive: () => void;
  children: ReactNode;
}) {
  const gt = useGT();
  const swipeableRef = useRef<SwipeableMethods | null>(null);
  return (
    <ReanimatedSwipeable
      ref={swipeableRef}
      overshootRight={false}
      rightThreshold={36}
      onSwipeableWillOpen={() => onSwipeOpen(swipeableRef.current)}
      renderRightActions={(_progress, _drag, swipeable) => (
        <View style={styles.swipeActionsRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={message.isRead ? gt("Mark unread") : gt("Mark read")}
            disabled={actionBusy}
            onPress={() => {
              swipeable.close();
              onToggleRead();
            }}
            style={[styles.swipeActionButton, { backgroundColor: palette.accent }]}
          >
            <SymbolView
              name={message.isRead ? "envelope.badge" : "checkmark.circle"}
              size={18}
              tintColor={palette["accent-text"]}
            />
            <AppText
              style={{
                color: palette["accent-text"],
                fontSize: 12,
                fontWeight: "600",
              }}
            >
              {message.isRead ? gt("Unread") : gt("Read")}
            </AppText>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={message.folder === "inbox" ? gt("Archive") : gt("Move to inbox")}
            disabled={actionBusy}
            onPress={() => {
              swipeable.close();
              onQuickArchive();
            }}
            style={[styles.swipeActionButton, { backgroundColor: palette.warning }]}
          >
            <SymbolView
              name={message.folder === "inbox" ? "archivebox" : "tray.and.arrow.down"}
              size={18}
              tintColor="#ffffff"
            />
            <AppText style={{ color: "#ffffff", fontSize: 12, fontWeight: "600" }}>
              {message.folder === "inbox" ? gt("Archive") : gt("Inbox")}
            </AppText>
          </Pressable>
        </View>
      )}
    >
      {children}
    </ReanimatedSwipeable>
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
        {
          backgroundColor: themeColorWithAlpha(palette.danger, 0.095),
          borderColor: themeColorWithAlpha(palette.danger, 0.33),
        },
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
      <WorkspacePageBar title={copy("back")} onBack={onBack} guardBack />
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
              onPress={() => onRetry()}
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
  statusDot: { width: 3, height: 11, borderRadius: 1.5 },
  listHeaderWrap: { gap: 12 },
  groupTop: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderRightWidth: StyleSheet.hairlineWidth,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    overflow: "hidden",
  },
  groupSide: {
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderRightWidth: StyleSheet.hairlineWidth,
  },
  groupBottom: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomLeftRadius: 20,
    borderBottomRightRadius: 20,
    overflow: "hidden",
  },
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
  selectionSlot: { width: 24, paddingTop: 2, alignItems: "center" },
  unreadDot: { width: 3.5, height: 14, borderRadius: 2 },
  swipeActionsRow: { flexDirection: "row", alignItems: "stretch" },
  swipeActionButton: {
    width: 72,
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    paddingHorizontal: 6,
  },
  batchBar: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 8,
  },
  batchArchiveRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  batchChip: {
    minHeight: 34,
    borderRadius: 17,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  batchButtonsRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-around",
    gap: 4,
  },
  batchButton: {
    minHeight: 44,
    minWidth: 52,
    alignItems: "center",
    justifyContent: "center",
    gap: 3,
    paddingHorizontal: 6,
  },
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
