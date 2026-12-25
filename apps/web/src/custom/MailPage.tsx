import { useNavigate } from "@tanstack/react-router";
import {
  ArchiveIcon,
  ListChecksIcon,
  ReceiptIcon,
  HammerIcon,
  TagIcon,
  MailsIcon,
  ArrowLeftIcon,
  CheckIcon,
  CopyIcon,
  InboxIcon,
  LanguagesIcon,
  LoaderCircleIcon,
  MailIcon,
  MailOpenIcon,
  PaperclipIcon,
  RefreshCwIcon,
  SearchIcon,
  ShieldAlertIcon,
  StarIcon,
  UserRoundIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { useGT } from "gt-react";
import { use, useEffectEvent } from "react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { PROVIDER_SEND_TURN_MAX_FILE_BYTES } from "@t3tools/contracts";
import { DownloadIcon, SendIcon, FolderInputIcon } from "lucide-react";
import { PageTopBar } from "../components/shell/PageTopBar";
import { KeepAliveHiddenContext } from "../components/chat/backgroundThread";
import { composerFileAttachmentMimeType } from "../components/chat/composerAttachmentFiles";
import { useComposerDraftStore } from "../composerDraftStore";
import { randomUUID } from "../lib/utils";
import { readThreadShells } from "../state/entities";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { Checkbox } from "../components/ui/checkbox";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../components/ui/input-group";
import { toastManager } from "../components/ui/toast";
import { insertTextIntoDraftTarget, resolveTransferDraftTarget } from "./activeComposerRegistry";
import { buildAssistantGroups } from "./assistantHub.logic";
import { fetchWebCustomApi } from "./customHttpClient";
import { triggerAnchorDownload } from "./fileTransferTransport";
import { enqueueWebDropboxUploads } from "./webFileTransferManager";
import { isEditableElement } from "./fileTransferPagePresentation";
import { Button } from "../components/ui/button";
import { SidebarInset } from "../components/ui/sidebar";
import { useStableCallback } from "../hooks/useStableCallback";
import { readPrimaryEnvironmentId } from "../state/environments";
import { useCustomText } from "./i18n/customText";
import {
  applyMailButlerAction,
  getMailButlerDetail,
  getMailButlerMessages,
  getMailButlerStatus,
  htmlToReadableText,
  sanitizeMailHtml,
  syncMailButler,
  translateMailDetail,
  type MailTranslation,
  type MailDetail,
  type MailAction,
  type MailFolderKey,
  type MailMessage,
  type MailStatus,
} from "./mailButlerClient";
import { publishMailButlerBadge, subscribeMailRefresh } from "./mailButlerBadgeStore";

/* oxlint-disable t3code/no-untranslated-copy -- Mail Butler API errors and sandbox document markup stay in the feature boundary */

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

const folderIcons = {
  inbox: InboxIcon,
  todo: ListChecksIcon,
  bills: ReceiptIcon,
  security: ShieldAlertIcon,
  builds: HammerIcon,
  promo: TagIcon,
  archive: ArchiveIcon,
  all: MailsIcon,
};

function maskEmail(email: string): string {
  const [local, domain] = email.split("@", 2);
  if (!local || !domain) return email;
  if (local.length <= 3) return `${local[0] ?? ""}•••@${domain}`;
  return `${local.slice(0, 2)}•••${local.slice(-2)}@${domain}`;
}

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

function formatSize(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${Math.round(size / 1024)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function containsClaude(detail: MailDetail): boolean {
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

function messageKey(message: Pick<MailMessage, "accountId" | "uid" | "folder">): string {
  return `${message.accountId}:${message.folder}:${message.uid}`;
}

export function MailPage() {
  const text = useCustomText();
  const navigate = useNavigate();
  const gt = useGT();
  const hidden = use(KeepAliveHiddenContext);
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set());
  const [acting, setActing] = useState(false);
  const [status, setStatus] = useState<MailStatus | null>(null);
  const [messages, setMessages] = useState<readonly MailMessage[]>([]);
  const [messagesTotal, setMessagesTotal] = useState(0);
  const [selected, setSelected] = useState<MailDetail | null>(null);
  const [selectedMessageKey, setSelectedMessageKey] = useState<string | null>(null);
  const [folder, setFolder] = useState<MailFolderKey>("inbox");
  const [accountId, setAccountId] = useState("");
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [flaggedOnly, setFlaggedOnly] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [archiveFolder, setArchiveFolder] = useState<MailFolderKey>("todo");
  const [plainText, setPlainText] = useState(false);
  const [copied, setCopied] = useState(false);
  const detailRequestRef = useRef(0);
  const messagesRequestRef = useRef(0);
  const loadMoreInFlightRef = useRef(false);
  const initializedRef = useRef(false);

  const refreshStatus = useStableCallback(async () => {
    const next = await getMailButlerStatus();
    setStatus(next);
    publishMailButlerBadge(next.totalUnread);
    return next;
  });

  const refreshMessages = useStableCallback(
    async (
      overrides: {
        readonly folder?: MailFolderKey;
        readonly accountId?: string;
        readonly query?: string;
        readonly unreadOnly?: boolean;
        readonly flaggedOnly?: boolean;
      } = {},
    ) => {
      const requestId = messagesRequestRef.current + 1;
      messagesRequestRef.current = requestId;
      setLoadingMessages(true);
      try {
        const result = await getMailButlerMessages({
          ...((overrides.accountId ?? accountId)
            ? { accountId: overrides.accountId ?? accountId }
            : {}),
          folder: overrides.folder ?? folder,
          ...((overrides.query ?? debouncedQuery)
            ? { query: overrides.query ?? debouncedQuery }
            : {}),
          ...((overrides.unreadOnly ?? unreadOnly) ? { unreadOnly: true } : {}),
          ...((overrides.flaggedOnly ?? flaggedOnly) ? { flaggedOnly: true } : {}),
          limit: 50,
          offset: 0,
        });
        if (messagesRequestRef.current !== requestId) return;
        setMessages(result.items);
        setChecked((current) =>
          current.size
            ? new Set(result.items.map(messageKey).filter((key) => current.has(key)))
            : current,
        );
        setMessagesTotal(result.total);
        setHasMore(result.hasMore);
      } catch (reason: unknown) {
        if (messagesRequestRef.current === requestId) {
          setError(
            reason instanceof Error ? reason.message : text("Mail request failed. Try again"),
          );
        }
      }
      if (messagesRequestRef.current === requestId) setLoadingMessages(false);
    },
  );
  const reload = useStableCallback(async () => {
    setError(null);
    await refreshStatus();
    await refreshMessages();
  });

  /* oxlint-disable t3code/no-unreasoned-state-sync -- loads Mail Butler data and keeps the external API query in sync */
  useEffect(() => {
    let active = true;
    void refreshStatus()
      .then(() => refreshMessages())
      .then(() => {
        initializedRef.current = true;
      })
      .catch((reason: unknown) => {
        if (!active) return;
        setError(reason instanceof Error ? reason.message : text("Mail request failed. Try again"));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [refreshMessages, refreshStatus, text]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- debounces the search field before requesting the external API
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const nextQuery = query.trim();
      setDebouncedQuery(nextQuery);
      if (initializedRef.current) void refreshMessages({ query: nextQuery });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [query, refreshMessages]);

  const selectedRows = messages.filter((message) => checked.has(messageKey(message)));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- synchronize the visible list with the shared mailbox stream.
  useEffect(() => {
    if (hidden) return;
    return subscribeMailRefresh((status) => {
      setStatus(status);
      if (initializedRef.current) void refreshMessages();
    });
  }, [hidden, refreshMessages]);

  const loadMore = async () => {
    if (loadMoreInFlightRef.current || !hasMore) return;
    loadMoreInFlightRef.current = true;
    const requestId = messagesRequestRef.current + 1;
    messagesRequestRef.current = requestId;
    const offset = messages.length;
    setLoadingMessages(true);
    try {
      const result = await getMailButlerMessages({
        ...(accountId ? { accountId } : {}),
        folder,
        ...(debouncedQuery ? { query: debouncedQuery } : {}),
        ...(unreadOnly ? { unreadOnly: true } : {}),
        ...(flaggedOnly ? { flaggedOnly: true } : {}),
        limit: 50,
        offset,
      });
      if (messagesRequestRef.current === requestId) {
        setMessages((current) => [...current, ...result.items]);
        setMessagesTotal(result.total);
        setHasMore(result.hasMore);
      }
    } catch (reason: unknown) {
      if (messagesRequestRef.current === requestId) {
        setError(reason instanceof Error ? reason.message : text("Mail request failed. Try again"));
      }
    }
    if (messagesRequestRef.current === requestId) setLoadingMessages(false);
    loadMoreInFlightRef.current = false;
  };

  const openMessage = async (message: MailMessage) => {
    const requestId = detailRequestRef.current + 1;
    detailRequestRef.current = requestId;
    setError(null);
    setSelected(null);
    setSelectedMessageKey(messageKey(message));
    setLoadingDetail(true);
    try {
      const detail = await getMailButlerDetail(message.accountId, message.uid, message.folder);
      if (detailRequestRef.current === requestId) {
        setSelected(detail);
        setPlainText(false);
      }
    } catch (reason: unknown) {
      if (detailRequestRef.current === requestId) {
        setError(reason instanceof Error ? reason.message : text("Mail request failed. Try again"));
      }
    }
    if (detailRequestRef.current === requestId) setLoadingDetail(false);
  };

  const runAction = async (
    action: MailAction,
    targetFolder?: MailFolderKey,
    rows: readonly Pick<MailMessage, "accountId" | "uid" | "folder">[] = selected ? [selected] : [],
  ) => {
    if (!rows.length || acting) return;
    setActing(true);
    setError(null);
    const request = detailRequestRef.current;
    const updateSelected =
      selected !== null && rows.some((row) => messageKey(row) === messageKey(selected));
    try {
      const groups = new Map<string, { accountId: string; sourceFolder: string; uids: string[] }>();
      for (const row of rows) {
        const key = JSON.stringify([row.accountId, row.folder]);
        const group = groups.get(key) ?? {
          accountId: row.accountId,
          sourceFolder: row.folder,
          uids: [],
        };
        group.uids.push(row.uid);
        groups.set(key, group);
      }
      for (const group of groups.values()) {
        const result = await applyMailButlerAction({
          ...group,
          action,
          ...(action === "archive" ? { targetFolder: targetFolder ?? archiveFolder } : {}),
        });
        setStatus(result.status);
        publishMailButlerBadge(result.status.totalUnread);
      }
      setChecked(new Set());
      if (selected && updateSelected && request === detailRequestRef.current) {
        if (action === "archive" || action === "move_to_inbox") {
          setSelected(null);
          setSelectedMessageKey(null);
        } else {
          setSelected({
            ...selected,
            isRead: action === "read" || (action !== "unread" && selected.isRead),
            isFlagged: action === "flag" || (action !== "unflag" && selected.isFlagged),
          });
        }
      }
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : text("Mail action failed. Try again"));
    }
    await refreshMessages();
    setActing(false);
  };

  const onShortcut = useEffectEvent((event: KeyboardEvent) => {
    if (
      event.defaultPrevented ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      event.isComposing ||
      isEditableElement(event.target) ||
      document.querySelector('[role="dialog"], [role="listbox"], [role="menu"]')
    )
      return;
    const index = messages.findIndex((row) => messageKey(row) === selectedMessageKey);
    const key = event.key;
    if (key === "j" || key === "k") {
      const next =
        messages[
          index < 0 ? (key === "j" ? 0 : messages.length - 1) : index + (key === "j" ? 1 : -1)
        ];
      if (!next) return;
      event.preventDefault();
      void openMessage(next);
      document
        .querySelectorAll('[data-testid="mail-row"]')
        .item(messages.indexOf(next))
        ?.scrollIntoView({ block: "nearest" });
      return;
    }
    const rows = selectedRows.length ? selectedRows : selected ? [selected] : [];
    if (!rows.length || event.repeat || !["e", "s", "r"].includes(key)) return;
    event.preventDefault();
    const action =
      key === "e"
        ? "archive"
        : key === "s"
          ? rows.every((row) => row.isFlagged)
            ? "unflag"
            : "flag"
          : rows.every((row) => row.isRead)
            ? "unread"
            : "read";
    void runAction(action, undefined, rows);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- register shortcuts only while this mailbox is visible.
  useEffect(() => {
    if (hidden) return;
    const listener = (event: KeyboardEvent) => onShortcut(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, [hidden]);

  const sync = async () => {
    setError(null);
    setSyncing(true);
    try {
      const next = await syncMailButler(accountId ? { accountId } : {});
      setStatus(next);
      publishMailButlerBadge(next.totalUnread);
      await refreshMessages();
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : text("Sync failed. Try again"));
    }
    setSyncing(false);
  };

  const copyReference = async () => {
    if (!selected) return;
    const reference = `[${selected.accountEmail}] ${selected.folderLabel} | ${selected.fromName} <${selected.fromEmail}> | ${selected.subject} | ${selected.date} | UID ${selected.uid}`;
    try {
      await navigator.clipboard?.writeText(reference);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1200);
    } catch {
      setCopied(false);
    }
  };

  const handToButler = async () => {
    if (!selected) return;
    const environmentId = readPrimaryEnvironmentId();
    if (!environmentId) return;
    const threads = readThreadShells();
    const groups = buildAssistantGroups(threads, environmentId).filter(
      ({ assistant }) => assistant.archivedAt === null && assistant.deletedAt === null,
    );
    const group =
      groups.find(({ assistant }) =>
        /\u90ae\u7bb1|\u90ae\u4ef6|\b(?:e?mail|mailbox)\b/i.test(
          assistant.assistantProfile?.role ?? "",
        ),
      ) ?? groups.find(({ assistant }) => assistant.assistantProfile?.kind === "butler");
    if (!group) {
      setError(gt("No mail assistant or resident butler is available on this host."));
      return;
    }
    const conversation =
      group.history.find((thread) => thread.archivedAt === null && thread.deletedAt === null) ??
      group.assistant;
    const reference = `[${selected.accountEmail}] ${selected.folderLabel} | ${selected.fromName} <${selected.fromEmail}> | ${selected.subject} | ${selected.date} | UID ${selected.uid}`;
    insertTextIntoDraftTarget(
      scopeThreadRef(environmentId, conversation.id),
      [
        text("Give to Mail Butler"),
        reference,
        selected.textBody || htmlToReadableText(selected.htmlBody ?? ""),
      ].join("\n"),
    );
    await navigate({
      to: "/bots",
      search: { host: environmentId, assistant: group.assistant.id, conversation: conversation.id },
    });
  };

  if (loading) {
    return (
      <MailShell>
        <div
          className="flex h-full items-center justify-center text-sm text-muted-foreground"
          data-testid="mail-loading"
        >
          <LoaderCircleIcon className="mr-2 size-4" />
          {text("Loading mail")}
        </div>
      </MailShell>
    );
  }
  if (error && status === null) {
    return <MailEmptyState message={error} action={text("Retry")} onAction={() => void reload()} />;
  }
  if (status?.installed === false) {
    return (
      <MailEmptyState
        message={text(
          "Mail Butler is not installed. Install and start Mail Butler to see your messages.",
        )}
        action={text("Retry")}
        onAction={() => void reload()}
      />
    );
  }

  const accountFilter = (
    <Select
      value={accountId}
      onValueChange={(value) => {
        if (value === null) return;
        setAccountId(value);
        void refreshMessages({ accountId: value });
      }}
    >
      <SelectTrigger
        size="xs"
        variant="ghost"
        aria-label={text("Account")}
        data-testid="mail-account-filter"
      >
        <SelectValue>
          {accountId
            ? status?.accounts.find((account) => account.id === accountId)?.label ||
              maskEmail(status?.accounts.find((account) => account.id === accountId)?.email ?? "")
            : text("All accounts")}
        </SelectValue>
      </SelectTrigger>
      <SelectPopup>
        <SelectItem value="">{text("All accounts")}</SelectItem>
        {status?.accounts.map((account) => (
          <SelectItem key={account.id} value={account.id}>
            {account.label || maskEmail(account.email)} · {account.unreadCount}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
  return (
    <MailShell>
      <PageTopBar
        className="border-border bg-(--glimmer-raise)"
        title={text("Mail")}
        tags={
          <div className="flex min-w-0 items-center gap-2 [-webkit-app-region:no-drag]">
            <div className="min-w-0 lg:hidden">{accountFilter}</div>
            <span className="hidden truncate text-xs text-muted-foreground md:inline">
              {status?.daemonRunning ? text("Daemon running") : text("Daemon stopped")}
            </span>
          </div>
        }
        actions={
          <>
            <InputGroup className="w-32 sm:w-52">
              <InputGroupAddon align="inline-start">
                <SearchIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
              </InputGroupAddon>
              <InputGroupInput
                type="search"
                size="compact"
                aria-label={text("Search all mail")}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={text("Search all mail")}
                data-testid="mail-search"
              />
            </InputGroup>
            <Button
              size="compact"
              variant="secondary"
              disabled={syncing}
              onClick={() => void sync()}
              data-testid="mail-sync"
            >
              <RefreshCwIcon className="size-4" aria-hidden="true" />
              {syncing ? text("Syncing") : text("Sync")}
            </Button>
          </>
        }
      />
      <div className="flex items-center gap-2 overflow-x-auto border-b border-border bg-(--glimmer-raise) px-4 py-2">
        <div className="hidden items-center gap-1.5 lg:flex" data-testid="mail-desktop-filters">
          <FilterButton
            active={unreadOnly}
            onClick={() => {
              const next = !unreadOnly;
              setUnreadOnly(next);
              void refreshMessages({ unreadOnly: next });
            }}
          >
            {text("Unread")}
          </FilterButton>
          <FilterButton
            active={flaggedOnly}
            onClick={() => {
              const next = !flaggedOnly;
              setFlaggedOnly(next);
              void refreshMessages({ flaggedOnly: next });
            }}
          >
            {text("Starred")}
          </FilterButton>
        </div>
        <div
          className="flex min-w-0 gap-2 overflow-x-auto pb-0.5 lg:hidden"
          data-testid="mail-folder-tabs"
        >
          {FOLDER_KEYS.map((key) => (
            <FolderTab
              key={key}
              folder={folder}
              setFolder={(next) => {
                setFolder(next);
                void refreshMessages({ folder: next });
              }}
              status={status}
              text={text}
              folderKey={key}
            />
          ))}
          <FilterButton
            active={unreadOnly}
            onClick={() => {
              const next = !unreadOnly;
              setUnreadOnly(next);
              void refreshMessages({ unreadOnly: next });
            }}
          >
            {text("Unread")}
          </FilterButton>
          <FilterButton
            active={flaggedOnly}
            onClick={() => {
              const next = !flaggedOnly;
              setFlaggedOnly(next);
              void refreshMessages({ flaggedOnly: next });
            }}
          >
            {text("Starred")}
          </FilterButton>
        </div>
      </div>

      {error ? (
        <div
          role="alert"
          className="mx-4 mt-3 rounded-lg border border-destructive/25 bg-destructive/10 px-4 py-3 text-sm text-destructive"
        >
          {error}{" "}
          <button
            type="button"
            className="ml-2 underline"
            onClick={() => {
              setError(null);
              void refreshMessages();
            }}
          >
            {text("Retry")}
          </button>
        </div>
      ) : null}
      <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden bg-transparent lg:divide-x lg:divide-border">
        <aside
          className="hidden w-48 shrink-0 flex-col overflow-y-auto bg-(--glimmer-desk) lg:flex"
          aria-label={text("Mail folders")}
          data-testid="mail-folder-sidebar"
        >
          <div className="flex min-w-0 items-center gap-1 border-b border-border px-3 py-3">
            <UserRoundIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            <div className="min-w-0 flex-1">{accountFilter}</div>
          </div>
          <div className="px-4 pt-4 text-xs font-medium text-muted-foreground">
            {text("Folders")}
          </div>
          <nav className="space-y-0.5 p-2">
            {FOLDER_KEYS.map((key) => (
              <FolderRow
                key={key}
                folder={folder}
                setFolder={(next) => {
                  setFolder(next);
                  void refreshMessages({ folder: next });
                }}
                status={status}
                text={text}
                folderKey={key}
              />
            ))}
          </nav>
        </aside>
        <section
          className={`${selectedMessageKey ? "hidden lg:flex" : "flex"} min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-(--glimmer-raise) lg:w-[clamp(18rem,30%,25rem)] lg:flex-none`}
          data-testid="mail-list"
        >
          <div className="flex items-center justify-between border-b border-(--glimmer-line)/50 px-4 py-2.5 text-xs text-muted-foreground">
            <Checkbox
              aria-label={gt("Select all messages")}
              checked={messages.length > 0 && selectedRows.length === messages.length}
              disabled={!messages.length}
              onCheckedChange={(value) =>
                setChecked(new Set(value ? messages.map(messageKey) : []))
              }
            />
            {selectedRows.length ? (
              <div className="flex min-w-0 items-center gap-1 overflow-x-auto">
                <span className="tabular-nums">{selectedRows.length}</span>
                <MailQuickActions rows={selectedRows} runAction={runAction} busy={acting} />
              </div>
            ) : (
              <>
                <span className="tabular-nums">
                  {loadingMessages ? text("Updating") : `${messages.length} / ${messagesTotal}`}
                </span>
                <span className="tabular-nums">
                  {status?.lastSyncAt ? formatDate(status.lastSyncAt) : text("Not synced")}
                </span>
              </>
            )}
          </div>
          <div className="min-h-0 flex-1 divide-y divide-(--glimmer-line)/45 overflow-y-auto scrollbar-gutter-both">
            {messages.length === 0 ? (
              <div className="p-8 text-center text-sm text-muted-foreground">
                {text("No messages found")}
              </div>
            ) : (
              messages.map((message) => {
                const current = selectedMessageKey === messageKey(message);
                return (
                  <div
                    className={`group relative flex items-center gap-2.5 px-4 transition-colors duration-120 ${
                      !message.isRead
                        ? "before:pointer-events-none before:absolute before:top-[18px] before:left-[5px] before:size-[6px] before:rounded-full before:bg-(--glimmer-accent)"
                        : ""
                    } ${current ? "bg-(--shell-selected-row)" : "hover:bg-(--glimmer-hover)"}`}
                    key={messageKey(message)}
                  >
                    <Checkbox
                      aria-label={gt("Select message {subject}", { subject: message.subject })}
                      checked={checked.has(messageKey(message))}
                      onCheckedChange={(value) => {
                        const next = new Set(checked);
                        if (value) next.add(messageKey(message));
                        else next.delete(messageKey(message));
                        setChecked(next);
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => void openMessage(message)}
                      className="flex min-h-18 min-w-0 flex-1 cursor-pointer gap-2 py-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                      data-testid="mail-row"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-2">
                          <div className="min-w-0 truncate text-sm font-semibold text-foreground">
                            {!message.isRead ? (
                              <span className="sr-only">{text("Unread")} </span>
                            ) : null}
                            {message.fromName || maskEmail(message.fromEmail)}
                          </div>
                          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                            {formatDate(message.date)}
                          </span>
                        </div>
                        <div className="mt-0.5 truncate text-sm font-normal text-foreground/90">
                          {message.subject || text("No subject")}
                        </div>
                        <div className="mt-0.5 truncate text-xs text-muted-foreground">
                          {message.snippet}
                        </div>
                        {folder === "all" || accountId || message.hasAttachments ? (
                          <div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
                            {folder === "all" || accountId ? (
                              <span className="truncate">
                                {message.accountLabel || maskEmail(message.accountEmail)} ·{" "}
                                {message.folderLabel}
                              </span>
                            ) : null}
                            {message.hasAttachments ? (
                              <PaperclipIcon
                                className="size-3.5 shrink-0"
                                aria-label={text("Has attachments")}
                              />
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                      {message.isFlagged ? (
                        <span className="pt-0.5">
                          <StarIcon
                            className="size-4 fill-primary text-(--glimmer-lamp-text)"
                            aria-label={text("Starred")}
                          />
                        </span>
                      ) : null}
                    </button>
                    <div className="absolute top-1.5 right-2 hidden items-center rounded-md bg-(--glimmer-elev) shadow-xs ring-1 ring-(--glimmer-line) group-focus-within:flex group-hover:flex">
                      <MailQuickActions rows={[message]} runAction={runAction} busy={acting} />
                    </div>
                  </div>
                );
              })
            )}
            {hasMore ? (
              <div className="flex justify-center border-t border-(--glimmer-line)/50 p-3">
                <Button variant="secondary" size="compact" onClick={() => void loadMore()}>
                  {text("Load more")}
                </Button>
              </div>
            ) : null}
          </div>
        </section>
        <section
          className={`${selected || loadingDetail ? "flex" : "hidden lg:flex"} min-h-0 min-w-0 flex-1 flex-col overflow-y-auto scrollbar-gutter-both bg-(--glimmer-raise)`}
          data-testid="mail-detail"
        >
          {loadingDetail ? (
            <div
              className="m-auto flex items-center gap-2 text-sm text-muted-foreground"
              data-testid="mail-detail-loading"
            >
              <LoaderCircleIcon className="size-4" />
              {text("Loading message")}
            </div>
          ) : !selected ? (
            <div className="m-auto max-w-xs px-6 text-center text-sm text-muted-foreground">
              <MailOpenIcon className="mx-auto mb-3 size-8" />
              {text("Select a message to read it")}
            </div>
          ) : (
            <MailDetailView
              key={selectedMessageKey}
              detail={selected}
              text={text}
              plainText={plainText}
              setPlainText={setPlainText}
              archiveFolder={archiveFolder}
              setArchiveFolder={setArchiveFolder}
              runAction={runAction}
              copyReference={copyReference}
              handToButler={handToButler}
              copied={copied}
              onBack={() => {
                setSelected(null);
                setSelectedMessageKey(null);
              }}
            />
          )}
        </section>
      </div>
    </MailShell>
  );
}

function MailQuickActions({
  rows,
  runAction,
  busy,
}: {
  rows: readonly MailMessage[];
  busy: boolean;
  runAction: (
    action: MailAction,
    folder: MailFolderKey | undefined,
    rows: readonly MailMessage[],
  ) => Promise<void>;
}) {
  const text = useCustomText();
  const read = rows.every((row) => row.isRead);
  const starred = rows.every((row) => row.isFlagged);
  return (
    <>
      <Button
        size="icon-xs"
        variant="ghost"
        disabled={busy}
        aria-label={read ? text("Mark unread") : text("Mark read")}
        onClick={() => void runAction(read ? "unread" : "read", undefined, rows)}
      >
        {read ? <MailIcon /> : <MailOpenIcon />}
      </Button>
      <Button
        size="icon-xs"
        variant="ghost"
        disabled={busy}
        aria-label={starred ? text("Remove star") : text("Starred")}
        onClick={() => void runAction(starred ? "unflag" : "flag", undefined, rows)}
      >
        <StarIcon />
      </Button>
      <Button
        size="icon-xs"
        variant="ghost"
        disabled={busy}
        aria-label={text("Archive")}
        onClick={() => void runAction("archive", undefined, rows)}
      >
        <ArchiveIcon />
      </Button>
    </>
  );
}

function AttachmentRow({ detail, index }: { detail: MailDetail; index: number }) {
  const gt = useGT();
  const [busy, setBusy] = useState(false);
  const attachment = detail.attachments[index]!;
  async function take(action: "download" | "transfer" | "attach") {
    const target = action === "attach" ? resolveTransferDraftTarget() : null;
    if (action === "attach" && !target) {
      toastManager.add({ type: "info", title: gt("Open a conversation first.") });
      return;
    }
    setBusy(true);
    try {
      const params = new URLSearchParams({
        accountId: detail.accountId,
        uid: detail.uid,
        folder: detail.folder,
        index: String(index),
        download: action === "download" ? "1" : "0",
      });
      const response = await fetchWebCustomApi(`/api/custom/mail-butler/attachment?${params}`, {
        method: "GET",
        throwOnHttpError: true,
      });
      const blob = await response.blob();
      const name = attachment.filename;
      const mimeType = composerFileAttachmentMimeType({
        name,
        type: attachment.contentType || blob.type,
      });
      const file = new File([blob], name, { type: mimeType });
      if (action === "download") {
        const url = URL.createObjectURL(file);
        triggerAnchorDownload(url, name);
        window.setTimeout(() => URL.revokeObjectURL(url), 0);
      } else if (action === "transfer") {
        enqueueWebDropboxUploads([file]);
        toastManager.add({ type: "success", title: gt("Attachment sent to file transfer.") });
      } else if (target) {
        if (file.size > PROVIDER_SEND_TURN_MAX_FILE_BYTES) {
          toastManager.add({
            type: "error",
            title: gt("This attachment is too large for the conversation."),
          });
        } else {
          const added = useComposerDraftStore
            .getState()
            .addFiles(target, [
              { type: "file", id: randomUUID(), name, mimeType, sizeBytes: file.size, file },
            ]);
          toastManager.add({
            type: added.length ? "success" : "error",
            title: added.length
              ? gt("Attachment added to the draft.")
              : gt("Could not add this attachment."),
          });
        }
      }
    } catch (reason) {
      toastManager.add({
        type: "error",
        title: reason instanceof Error ? reason.message : gt("Could not download the attachment."),
      });
    }
    setBusy(false);
  }
  return (
    <li className="flex items-center gap-1.5 py-2 text-sm">
      <PaperclipIcon className="size-4" />
      <button
        type="button"
        disabled={busy}
        className="min-w-0 flex-1 truncate text-left hover:underline"
        onClick={() => void take("download")}
      >
        {attachment.filename}
      </button>
      <span className="text-xs tabular-nums text-muted-foreground">
        {formatSize(attachment.size)}
      </span>
      <Button
        size="icon-xs"
        variant="ghost"
        disabled={busy}
        onClick={() => void take("download")}
        aria-label={gt("Download attachment")}
        title={gt("Download attachment")}
      >
        <DownloadIcon />
      </Button>
      <Button
        size="icon-xs"
        variant="ghost"
        disabled={busy}
        onClick={() => void take("transfer")}
        aria-label={gt("Send to file transfer")}
        title={gt("Send to file transfer")}
      >
        <FolderInputIcon />
      </Button>
      <Button
        size="icon-xs"
        variant="ghost"
        disabled={busy}
        onClick={() => void take("attach")}
        aria-label={gt("Attach to current conversation")}
        title={gt("Attach to current conversation")}
      >
        <SendIcon />
      </Button>
    </li>
  );
}

function MailShell({ children }: { children: ReactNode }) {
  return (
    <SidebarInset data-testid="mail-page" className="h-dvh min-h-0 overflow-hidden">
      {children}
    </SidebarInset>
  );
}

function FilterButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`shrink-0 cursor-pointer rounded-md px-3 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${active ? "bg-foreground/8 text-foreground" : "text-muted-foreground hover:bg-foreground/4 hover:text-foreground"}`}
    >
      {children}
    </button>
  );
}

function folderLabelKey(
  folder: MailFolderKey,
):
  | "All mail"
  | "Mail"
  | "Todo"
  | "Bills and orders"
  | "Security"
  | "Build notifications"
  | "Promotions"
  | "Archive mail" {
  if (folder === "all") return "All mail";
  if (folder === "inbox") return "Mail";
  if (folder === "todo") return "Todo";
  if (folder === "bills") return "Bills and orders";
  if (folder === "security") return "Security";
  if (folder === "builds") return "Build notifications";
  if (folder === "archive") return "Archive mail";
  return "Promotions";
}

function FolderTab(props: {
  folder: MailFolderKey;
  setFolder: (folder: MailFolderKey) => void;
  status: MailStatus | null;
  text: ReturnType<typeof useCustomText>;
  folderKey: MailFolderKey;
}) {
  const { folder, setFolder, status, text, folderKey } = props;
  const item = status?.folders.find((candidate) => candidate.key === folderKey);
  const selected = folder === folderKey;
  return (
    <button
      type="button"
      onClick={() => setFolder(folderKey)}
      aria-current={selected ? "page" : undefined}
      className={`shrink-0 rounded-md px-3 py-1.5 text-sm ${selected ? "bg-foreground/8 font-medium text-foreground" : "bg-secondary text-muted-foreground"}`}
    >
      {item?.label ?? text(folderLabelKey(folderKey))}
      <span className="ml-1 tabular-nums">
        {item?.unreadCount ?? 0}/{item?.count ?? 0}
      </span>
    </button>
  );
}

function FolderRow(props: {
  folder: MailFolderKey;
  setFolder: (folder: MailFolderKey) => void;
  status: MailStatus | null;
  text: ReturnType<typeof useCustomText>;
  folderKey: MailFolderKey;
}) {
  const { folder, setFolder, status, text, folderKey } = props;
  const item = status?.folders.find((candidate) => candidate.key === folderKey);
  const selected = folder === folderKey;
  const Icon = folderIcons[folderKey];
  return (
    <button
      type="button"
      onClick={() => setFolder(folderKey)}
      aria-current={selected ? "page" : undefined}
      className={`flex min-h-8 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-left text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${selected ? "bg-foreground/8 font-medium text-foreground" : "text-foreground/90 hover:bg-(--glimmer-hover)"}`}
    >
      <Icon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1 truncate">
        {item?.label ?? text(folderLabelKey(folderKey))}
      </span>
      <span className="tabular-nums text-xs text-muted-foreground">
        {item?.unreadCount || null}
      </span>
    </button>
  );
}

function MailDetailView(props: {
  detail: MailDetail;
  text: ReturnType<typeof useCustomText>;
  plainText: boolean;
  setPlainText: (value: boolean) => void;
  archiveFolder: MailFolderKey;
  setArchiveFolder: (value: MailFolderKey) => void;
  runAction: (
    action: "read" | "unread" | "flag" | "unflag" | "archive" | "move_to_inbox",
    targetFolder?: MailFolderKey,
  ) => Promise<void>;
  copyReference: () => Promise<void>;
  handToButler: () => Promise<void>;
  copied: boolean;
  onBack: () => void;
}) {
  const {
    detail,
    text,
    plainText,
    setPlainText,
    archiveFolder,
    setArchiveFolder,
    runAction,
    copyReference,
    handToButler,
    copied,
    onBack,
  } = props;
  const warning = containsClaude(detail);
  const [translation, setTranslation] = useState<MailTranslation | null>(null);
  const [translationView, setTranslationView] = useState<"original" | "translated" | "bilingual">(
    "original",
  );
  const [translating, setTranslating] = useState(false);
  const [translationError, setTranslationError] = useState<string | null>(null);
  const translationAbortRef = useRef<AbortController | null>(null);
  const html = detail.htmlBody ?? "";
  const readableText = detail.textBody.trim() || htmlToReadableText(html);
  const sanitizedHtml = html ? sanitizeMailHtml(html, false) : "";
  useEffect(() => {
    return () => translationAbortRef.current?.abort();
  }, []);
  const translate = async () => {
    translationAbortRef.current?.abort();
    const controller = new AbortController();
    translationAbortRef.current = controller;
    setTranslating(true);
    setTranslationError(null);
    try {
      const result = await translateMailDetail(detail, "zh-CN", controller.signal);
      setTranslation(result);
      setTranslationView("bilingual");
    } catch (reason: unknown) {
      if (!controller.signal.aborted) {
        setTranslationError(
          reason instanceof Error ? reason.message : text("Translation failed. Try again"),
        );
      }
    }
    if (translationAbortRef.current === controller) {
      translationAbortRef.current = null;
      setTranslating(false);
    }
  };

  const showOriginal = translationView === "original" || translation === null;
  return (
    <article className="flex min-h-full min-w-0 flex-col" data-testid="mail-detail-content">
      <div
        className={`sticky top-0 z-1 border-b border-(--glimmer-line)/55 bg-(--glimmer-desk)/90 px-4 py-3 backdrop-blur-md ${warning ? "" : "lg:hidden"}`}
      >
        <Button
          variant="ghost"
          size="sm"
          className="lg:hidden"
          onClick={onBack}
          aria-label={text("Back to list")}
        >
          <ArrowLeftIcon className="size-4" />
          {text("Back to list")}
        </Button>
        {warning ? (
          <div
            className="mx-auto flex max-w-[68ch] items-start gap-2 rounded-lg bg-(--glimmer-warn-soft) px-3.5 py-2.5 text-sm text-(--glimmer-warn) ring-1 ring-inset ring-(--glimmer-warn)/25 max-lg:mt-2"
            role="note"
            data-testid="claude-warning"
          >
            <ShieldAlertIcon className="mt-0.5 size-4 shrink-0" />
            {text(
              "This message mentions Anthropic or Claude. Avoid opening verification links in a regular browser because it can trigger account IP risk controls.",
            )}
          </div>
        ) : null}
      </div>
      <div className="mx-auto w-full max-w-[76ch] px-5 py-6 md:px-8 md:py-8">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <h2 className="break-words text-xl leading-snug font-semibold tracking-tight text-foreground">
              {detail.subject || text("No subject")}
            </h2>
            {translation && translationView !== "original" && translation.subject ? (
              <p className="mt-2 break-words text-base font-medium text-(--glimmer-lamp-text)">
                {translation.subject}
              </p>
            ) : null}
            <div className="mt-4 space-y-0.5 text-xs leading-5 [overflow-wrap:anywhere]">
              <div className="text-sm text-foreground">
                <span className="font-semibold">{detail.fromName || text("From")}</span>{" "}
                <span className="text-muted-foreground">&lt;{detail.fromEmail}&gt;</span>
              </div>
              <div className="text-muted-foreground">
                {text("Account")} <span className="text-foreground/90">{detail.accountEmail}</span>
              </div>
              <div className="text-muted-foreground">
                {text("To")} {detail.to.join(", ") || ""}
              </div>
              {detail.cc.length ? (
                <div className="text-muted-foreground">
                  {text("Cc")} {detail.cc.join(", ")}
                </div>
              ) : null}
              <div className="text-muted-foreground">
                <span className="tabular-nums">{formatDate(detail.date)}</span> ·{" "}
                {detail.folderLabel}
              </div>
            </div>
          </div>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => void runAction(detail.isFlagged ? "unflag" : "flag")}
            aria-label={detail.isFlagged ? text("Remove star") : text("Starred")}
          >
            <StarIcon
              className={detail.isFlagged ? "fill-primary text-(--glimmer-lamp-text)" : ""}
            />
          </Button>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-1.5 border-y border-border py-2.5">
          <Button variant="default" size="compact" onClick={() => void handToButler()}>
            {text("Give to Mail Butler")}
          </Button>
          <Button
            variant="secondary"
            size="compact"
            onClick={() => void translate()}
            disabled={translating}
            data-testid="mail-translate"
          >
            <LanguagesIcon className="size-4" aria-hidden="true" />
            {translating ? text("Translating") : text("Translate")}
          </Button>
          <Button
            variant="ghost-muted"
            size="compact"
            onClick={() => void runAction(detail.isRead ? "unread" : "read")}
          >
            <CheckIcon className="size-4" />
            {detail.isRead ? text("Mark unread") : text("Mark read")}
          </Button>
          {translation ? (
            <div
              className="flex items-center gap-1 rounded-md bg-(--glimmer-seg) p-1"
              role="group"
              aria-label={text("Translation view")}
            >
              {(["original", "translated", "bilingual"] as const).map((view) => (
                <button
                  key={view}
                  type="button"
                  onClick={() => setTranslationView(view)}
                  aria-pressed={translationView === view}
                  className={`cursor-pointer rounded-md px-3 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${translationView === view ? "bg-foreground/8 text-foreground" : "text-muted-foreground hover:text-foreground"}`}
                >
                  {text(
                    view === "original"
                      ? "Original"
                      : view === "translated"
                        ? "Translated"
                        : "Bilingual",
                  )}
                </button>
              ))}
            </div>
          ) : null}
          <Select
            value={archiveFolder}
            onValueChange={(value) => {
              if (value) setArchiveFolder(value);
            }}
          >
            <SelectTrigger size="xs" aria-label={text("Archive to")}>
              <SelectValue>{text(folderLabelKey(archiveFolder))}</SelectValue>
            </SelectTrigger>
            <SelectPopup>
              {(["todo", "bills", "security", "builds", "promo"] as const).map((key) => (
                <SelectItem value={key} key={key}>
                  {text(folderLabelKey(key))}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
          <Button
            variant="ghost-muted"
            size="compact"
            onClick={() => void runAction("archive", archiveFolder)}
            aria-label={text("Archive")}
          >
            <ArchiveIcon className="size-4" />
            {text("Archive")}
          </Button>
          {detail.folder !== "inbox" ? (
            <Button
              variant="ghost-muted"
              size="compact"
              onClick={() => void runAction("move_to_inbox")}
            >
              <InboxIcon className="size-4" />
              {text("Move to inbox")}
            </Button>
          ) : null}
          <Button variant="ghost-muted" size="compact" onClick={() => void copyReference()}>
            <CopyIcon className="size-4" />
            {copied ? text("Copied") : text("Copy mail reference")}
          </Button>
        </div>
        {detail.attachments.length ? (
          <div className="mt-5">
            <h3 className="text-xs font-medium text-muted-foreground">{text("Attachments")}</h3>
            <ul className="mt-2 divide-y divide-border rounded-md border border-border bg-(--glimmer-desk) px-3">
              {detail.attachments.map((attachment, index) => {
                let duplicateCount = 0;
                for (let prior = 0; prior < index; prior += 1) {
                  const earlier = detail.attachments[prior];
                  if (
                    earlier?.filename === attachment.filename &&
                    earlier?.size === attachment.size
                  ) {
                    duplicateCount += 1;
                  }
                }
                return (
                  <AttachmentRow
                    key={`${attachment.filename}:${attachment.contentType}:${attachment.size}:${duplicateCount}`}
                    detail={detail}
                    index={index}
                  />
                );
              })}
            </ul>
          </div>
        ) : null}
        <div className="mt-6">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-xs font-medium text-muted-foreground">{text("Message")}</h3>
            {detail.htmlBody ? (
              <Button variant="ghost-muted" size="compact" onClick={() => setPlainText(!plainText)}>
                {plainText ? text("HTML view") : text("Plain text view")}
              </Button>
            ) : null}
          </div>
          {translationError ? (
            <div className="mb-3 flex items-center justify-between gap-3 rounded-lg bg-destructive/10 px-3.5 py-2.5 text-sm text-destructive ring-1 ring-inset ring-destructive/25">
              <span>{translationError}</span>
              <Button variant="ghost" size="compact" onClick={() => void translate()}>
                {text("Retry translation")}
              </Button>
            </div>
          ) : null}
          {showOriginal ? (
            detail.htmlBody && !plainText ? (
              <div
                className="w-full overflow-x-auto break-words text-stardust-section leading-relaxed text-foreground/95 [&_a]:text-(--glimmer-lamp-text) [&_a]:underline [&_blockquote]:my-3.5 [&_blockquote]:border-l-2 [&_blockquote]:border-(--glimmer-line-strong) [&_blockquote]:pl-3.5 [&_code]:rounded [&_code]:bg-(--glimmer-seg) [&_code]:px-1.5 [&_code]:py-0.5 [&_h1]:mb-3 [&_h1]:text-xl [&_h1]:font-semibold [&_h2]:mb-3 [&_h2]:text-lg [&_h2]:font-semibold [&_h3]:mb-2 [&_h3]:text-base [&_h3]:font-semibold [&_li]:ml-5 [&_ol]:my-3 [&_p]:my-3.5 [&_pre]:my-3.5 [&_pre]:overflow-x-auto [&_table]:my-3.5 [&_table]:w-full [&_table]:border-collapse [&_td]:border [&_td]:border-(--glimmer-line) [&_td]:p-2 [&_th]:border [&_th]:border-(--glimmer-line) [&_th]:bg-(--glimmer-seg) [&_th]:p-2 [&_ul]:my-3"
                dangerouslySetInnerHTML={{ __html: sanitizedHtml }}
              />
            ) : (
              <pre className="whitespace-pre-wrap break-words font-sans text-stardust-section leading-relaxed text-foreground/95">
                {readableText}
              </pre>
            )
          ) : (
            <div className="space-y-4 text-stardust-section leading-relaxed text-foreground/95">
              {translation?.paragraphs.map((paragraph) => (
                <div key={paragraph.id ?? paragraph.original}>
                  {translationView === "bilingual" ? (
                    <>
                      <p className="whitespace-pre-wrap break-words">{paragraph.original}</p>
                      <p className="mt-3 whitespace-pre-wrap break-words border-t border-(--glimmer-line)/55 pt-3 text-(--glimmer-lamp-text)">
                        {paragraph.translated}
                      </p>
                    </>
                  ) : (
                    <p className="whitespace-pre-wrap break-words text-(--glimmer-lamp-text)">
                      {paragraph.translated}
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </article>
  );
}

function MailEmptyState({
  message,
  action,
  onAction,
}: {
  message: string;
  action: string;
  onAction: () => void;
}) {
  return (
    <MailShell>
      <div className="flex h-full items-center justify-center bg-background p-6">
        <div className="max-w-md rounded-group bg-card p-8 text-center">
          <UserRoundIcon className="mx-auto mb-4 size-8 text-muted-foreground" />
          <p className="text-sm text-muted-foreground">{message}</p>
          <Button size="compact" variant="annotation-send" className="mt-5" onClick={onAction}>
            {action}
          </Button>
        </div>
      </div>
    </MailShell>
  );
}

/* oxlint-enable t3code/no-untranslated-copy */
