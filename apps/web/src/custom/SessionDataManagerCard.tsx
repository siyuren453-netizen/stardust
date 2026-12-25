import type { EnvironmentId } from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { DatabaseIcon, HardDriveIcon, RefreshCwIcon, SearchIcon } from "lucide-react";
import { useEffect, useId, useState } from "react";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../components/ui/alert-dialog";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Checkbox } from "../components/ui/checkbox";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../components/ui/input-group";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { Switch } from "../components/ui/switch";
import { toastManager } from "../components/ui/toast";
import { serverEnvironment } from "../state/server";
import { useAtomCommand } from "../state/use-atom-command";
import { useSessionDataText, type SessionDataCopy } from "./i18n/sessionDataText";
import {
  cleanProviderSessionData,
  compactSessionDatabase,
  requestSessionReclaim,
  deleteSessionThreads,
  filterSessionThreads,
  formatBytes,
  getSessionDataOverview,
  isProtectedSessionThread,
  sessionThreadBytes,
  summarizeSelectedSessions,
  type CleanableBucketId,
  type SessionDataOverview,
  type SessionDataThread,
  type SessionThreadFilter,
  type SessionThreadSort,
} from "./sessionDataClient";

type Copy = SessionDataCopy;
type RetentionKey = "archivedThreadsAfterDays" | "providerSessionDataAfterDays";
type CleanupAction =
  | { readonly type: "compact" | "reclaim" }
  | {
      readonly type: "clean";
      readonly bucketIds: readonly CleanableBucketId[];
      readonly days: number | null;
    }
  | { readonly type: "delete"; readonly threadIds: readonly string[]; readonly bytes: number }
  | { readonly type: "archived"; readonly days: number };

const DAY_OPTIONS = [3, 7, 14, 30] as const;
const PAGE_SIZE = 20;
const FILTERS: readonly SessionThreadFilter[] = ["all", "archived", "subagents"];

function toggleMember<T>(selection: ReadonlySet<T>, id: T, checked: boolean) {
  const next = new Set(selection);
  if (checked) next.add(id);
  else next.delete(id);
  return next;
}

function DaysSelect({
  label,
  value,
  defaultLabel,
  onChange,
  disabled,
  t,
}: {
  readonly label: string;
  readonly value: number | null;
  readonly defaultLabel?: string;
  readonly onChange: (days: number | null) => void;
  readonly disabled: boolean;
  readonly t: Copy;
}) {
  const options = [...new Set([...DAY_OPTIONS, ...(value === null ? [] : [value])])].sort(
    (a, b) => a - b,
  );
  const items = options.map((days) => ({ value: String(days), label: t("days", { days }) }));
  if (defaultLabel) items.unshift({ value: "default", label: defaultLabel });
  return (
    <Select
      items={items}
      value={value === null ? "default" : String(value)}
      disabled={disabled}
      onValueChange={(next) => {
        if (next !== null) onChange(next === "default" ? null : Number(next));
      }}
    >
      <SelectTrigger aria-label={label} size="sm">
        <SelectValue />
      </SelectTrigger>
      <SelectPopup>
        {items.map((item) => (
          <SelectItem key={item.value} value={item.value}>
            {item.label}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

function UsageOverview({
  overview,
  t,
}: {
  readonly overview: SessionDataOverview;
  readonly t: Copy;
}) {
  const databaseBytes = overview.database.fileBytes + overview.database.walBytes;
  const sizes = { database: databaseBytes, history: 0, supportingFiles: 0, transfers: 0 };
  for (const bucket of overview.buckets) {
    if (bucket.id === "file-transfer") sizes.transfers += bucket.totalBytes;
    else if (bucket.id === "attachments" || bucket.id === "logs")
      sizes.supportingFiles += bucket.totalBytes;
    else sizes.history += bucket.totalBytes;
  }
  const categories = [
    { key: "database", color: "bg-primary" },
    { key: "history", color: "bg-info" },
    { key: "supportingFiles", color: "bg-success" },
    { key: "transfers", color: "bg-warning" },
  ] as const;
  return (
    <div className="space-y-3 rounded-lg border border-border/70 bg-muted/20 p-3.5">
      <dl>
        <dt className="text-xs text-muted-foreground">{t("total")}</dt>
        <dd className="mt-0.5 text-2xl font-semibold tracking-tight tabular-nums">
          {formatBytes(overview.totalBytes)}
        </dd>
      </dl>
      <div aria-hidden="true" className="flex h-2 gap-px overflow-hidden rounded-full bg-muted">
        {categories
          .filter(({ key }) => sizes[key] > 0)
          .map(({ key, color }) => (
            <span
              key={key}
              className={`min-w-0 basis-0 ${color}`}
              style={{ flexGrow: sizes[key] }}
            />
          ))}
      </div>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-2 lg:grid-cols-4">
        {categories.map(({ key, color }) => (
          <div key={key} className="space-y-0.5">
            <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <span aria-hidden="true" className={`h-[3px] w-2.5 shrink-0 rounded-full ${color}`} />
              {t(key)}
            </dt>
            <dd className="ps-3.5 text-sm font-medium tabular-nums">{formatBytes(sizes[key])}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function ThreadRow({
  thread,
  checked,
  disabled,
  onCheckedChange,
  dateFormat,
  t,
}: {
  readonly thread: SessionDataThread;
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly onCheckedChange: (checked: boolean) => void;
  readonly dateFormat: Intl.DateTimeFormat;
  readonly t: Copy;
}) {
  const protectedThread = isProtectedSessionThread(thread);
  const title = thread.title.trim() || t("unknownThread");
  const timestamp = Date.parse(thread.updatedAt);
  const statuses = [
    thread.protectedAssistant && "protectedAssistant",
    thread.pinned && "pinned",
    thread.active && "active",
    thread.archived && "archivedStatus",
    thread.isSubagent && "isSubagent",
  ] as const;
  return (
    <li className="flex items-start gap-3 px-3 py-2.5">
      <span className="mt-0.5">
        <Checkbox
          aria-label={t("selectThread", { title })}
          checked={checked && !protectedThread}
          disabled={disabled || protectedThread}
          onCheckedChange={onCheckedChange}
        />
      </span>
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="truncate text-sm font-medium">{title}</span>
          {statuses.map(
            (status) =>
              status && (
                <Badge key={status} size="sm" variant="outline">
                  {t(status)}
                </Badge>
              ),
          )}
        </div>
        <div className="flex flex-wrap gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
          {thread.projectName ? <span className="truncate">{thread.projectName}</span> : null}
          <span>{t("messageCount", { count: thread.messageCount })}</span>
          {Number.isFinite(timestamp) && (
            <time dateTime={thread.updatedAt}>
              {t("updated", { time: dateFormat.format(timestamp) })}
            </time>
          )}
          {protectedThread && !thread.protectedAssistant && <span>{t("protected")}</span>}
        </div>
      </div>
      <span className="shrink-0 text-sm font-medium tabular-nums">
        {formatBytes(sessionThreadBytes(thread))}
      </span>
    </li>
  );
}

function RetentionRow({
  setting,
  days,
  disabled,
  onChange,
  t,
}: {
  readonly setting: RetentionKey;
  readonly days: number | null;
  readonly disabled: boolean;
  readonly onChange: (days: number | null) => void;
  readonly t: Copy;
}) {
  const labelId = useId();
  const archived = setting === "archivedThreadsAfterDays";
  const effectiveDays = days ?? (archived ? 30 : 7);
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex min-w-0 items-center gap-2">
        <Switch
          aria-labelledby={labelId}
          checked={days !== null}
          disabled={disabled}
          onCheckedChange={(checked) => onChange(checked ? effectiveDays : null)}
        />
        <span id={labelId} className="text-sm">
          {t(archived ? "automaticArchived" : "automaticProvider", { days: effectiveDays })}
        </span>
      </div>
      <DaysSelect
        label={t(archived ? "automaticArchiveDays" : "automaticProviderDays")}
        value={effectiveDays}
        disabled={disabled || days === null}
        onChange={onChange}
        t={t}
      />
    </div>
  );
}

async function runCleanup(
  environmentId: EnvironmentId,
  action: CleanupAction,
  t: Copy,
): Promise<string | null> {
  switch (action.type) {
    case "reclaim": {
      const result = await requestSessionReclaim(environmentId);
      return result.ok ? t("scheduled") : null;
    }
    case "compact": {
      const result = await compactSessionDatabase(environmentId);
      return result.ok ? t("compacted", { size: formatBytes(result.data.freedBytes) }) : null;
    }
    case "clean": {
      const result = await cleanProviderSessionData(environmentId, {
        bucketIds: action.bucketIds,
        ...(action.days === null ? {} : { olderThanDays: action.days }),
      });
      if (!result.ok) return null;
      const { removedCount, freedBytes, skippedCount } = result.data;
      return t("cleaned", {
        count: removedCount,
        size: formatBytes(freedBytes),
        skipped: skippedCount,
      });
    }
    case "delete":
    case "archived": {
      const result = await deleteSessionThreads(
        environmentId,
        action.type === "delete"
          ? { threadIds: action.threadIds }
          : { archivedOlderThanDays: action.days },
      );
      if (!result.ok) return null;
      const { deletedCount, skippedCount, freedAttachmentBytes } = result.data;
      return t("deleted", {
        count: deletedCount,
        size: formatBytes(freedAttachmentBytes),
        skipped: skippedCount,
      });
    }
  }
}

function confirmationCopy(
  action: Exclude<CleanupAction, { type: "compact" | "reclaim" }>,
  t: Copy,
  isZh: boolean,
) {
  switch (action.type) {
    case "clean": {
      const buckets = action.bucketIds.map((id) => t(id)).join(isZh ? "、" : ", ");
      return {
        title: t("cleanSelected"),
        description:
          action.days === null
            ? t("cleanConfirmDefault", { buckets })
            : t("cleanConfirmDays", { days: action.days, buckets }),
        confirm: t("confirm"),
      };
    }
    case "delete":
      return {
        title: t("delete"),
        description: t("deleteConfirm", {
          count: action.threadIds.length,
          size: formatBytes(action.bytes),
        }),
        confirm: t("confirmDelete"),
      };
    case "archived":
      return {
        title: t("deleteArchived", { days: action.days }),
        description: t("archivedConfirm", { days: action.days }),
        confirm: t("confirmDelete"),
      };
  }
}

export function SessionDataManagerCard({
  environmentId,
  canWrite,
}: {
  readonly environmentId: EnvironmentId;
  readonly canWrite: boolean;
}) {
  const { t, isZh, locale } = useSessionDataText();
  const dateFormat = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });
  const headingId = useId();
  const canSaveSettings = useAtomValue(
    serverEnvironment.updateSettings.permissionAtom(environmentId),
  );
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  const [load, setLoad] = useState<{
    environmentId: EnvironmentId;
    revision: number;
    overview: SessionDataOverview | null;
  } | null>(null);
  const [revision, setRevision] = useState(0);
  const [working, setWorking] = useState(false);
  const [confirmation, setConfirmation] = useState<Exclude<
    CleanupAction,
    { type: "compact" | "reclaim" }
  > | null>(null);
  const [cleanDays, setCleanDays] = useState<number | null>(null);
  const [archiveDays, setArchiveDays] = useState(30);
  const [selectedBuckets, setSelectedBuckets] = useState<ReadonlySet<CleanableBucketId>>(
    () => new Set(),
  );
  const [selectedThreads, setSelectedThreads] = useState<ReadonlySet<string>>(() => new Set());
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<SessionThreadFilter>("all");
  const [sort, setSort] = useState<SessionThreadSort>("size");
  const [limit, setLimit] = useState(PAGE_SIZE);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Read the selected server's HTTP overview on mount and after a refresh request.
  useEffect(() => {
    const controller = new AbortController();
    void getSessionDataOverview(
      environmentId,
      controller.signal,
      revision > 0 ? { refresh: true } : undefined,
    ).then((result) => {
      if (!controller.signal.aborted) {
        setLoad({ environmentId, revision, overview: result.ok ? result.data : null });
      }
    });
    return () => controller.abort();
  }, [environmentId, revision]);

  const overview = load?.environmentId === environmentId ? load.overview : null;
  const loading = load?.environmentId !== environmentId || load.revision !== revision;
  const disabled = !canWrite || working || loading;
  const settingsDisabled = canSaveSettings !== true || working || loading;
  const breakdown = overview?.database.breakdown;
  const directory = overview?.heavyDataDir;
  const visibleThreads = overview
    ? filterSessionThreads(overview.threads, { filter, search, sort })
    : [];
  const selection = summarizeSelectedSessions(overview?.threads ?? [], selectedThreads);
  const buckets = (overview?.buckets ?? []).flatMap(
    (
      bucket,
    ): Array<
      Omit<SessionDataOverview["buckets"][number], "id"> & { readonly id: CleanableBucketId }
    > => {
      if (!bucket.cleanable || bucket.id === "file-transfer") return [];
      const id: CleanableBucketId = bucket.id === "attachments" ? "orphan-attachments" : bucket.id;
      return [{ ...bucket, id }];
    },
  );
  const bucketIds = buckets.filter(({ id }) => selectedBuckets.has(id)).map(({ id }) => id);
  const dialog = confirmation ? confirmationCopy(confirmation, t, isZh) : null;

  async function execute(action: CleanupAction) {
    if (disabled) return;
    setConfirmation(null);
    setWorking(true);
    const notice = await runCleanup(environmentId, action, t);
    if (notice) {
      toastManager.add({ type: "success", title: notice });
      if (action.type === "delete" || action.type === "archived") setSelectedThreads(new Set());
      if (action.type === "clean") setSelectedBuckets(new Set());
    } else {
      toastManager.add({ type: "error", title: t("failed") });
    }
    setRevision((value) => value + 1);
    setWorking(false);
  }

  async function setRetention(setting: RetentionKey, days: number | null) {
    if (settingsDisabled) return;
    setWorking(true);
    const result = await updateSettings({
      environmentId,
      input: { patch: { storageCleanup: { [setting]: days } } },
    });
    if (result._tag === "Success") setRevision((value) => value + 1);
    else toastManager.add({ type: "error", title: t("settingsFailed") });
    setWorking(false);
  }

  return (
    <section
      aria-labelledby={headingId}
      className="space-y-4 rounded-xl border border-border bg-card p-4 shadow-xs/5 sm:p-5"
    >
      <header className="flex items-center justify-between gap-3">
        <h2 id={headingId} className="flex items-center gap-2 text-base font-semibold">
          <HardDriveIcon aria-hidden="true" className="size-4 shrink-0 text-primary" />
          {t("title")}
        </h2>
        <Button
          variant="outline"
          size="sm"
          disabled={loading || working}
          onClick={() => setRevision((value) => value + 1)}
        >
          <RefreshCwIcon aria-hidden="true" />
          {t("refresh")}
        </Button>
      </header>
      {loading || working ? (
        <p role="status" className="text-xs text-muted-foreground">
          {t(working ? "pending" : "loading")}
        </p>
      ) : null}
      {!overview && !loading ? (
        <p role="alert" className="text-sm text-destructive">
          {t("loadFailed")}
        </p>
      ) : null}
      {overview && (
        <>
          <UsageOverview overview={overview} t={t} />
          {breakdown && (
            <dl className="grid grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] gap-2 text-xs">
              {(
                [
                  ["turn_items", breakdown.turnItemsBytes],
                  ["nodes", breakdown.nodesBytes],
                  ["events", breakdown.eventsBytes],
                  ["legacy_events", breakdown.legacyEventsBytes],
                  ["messages", breakdown.messagesBytes],
                  ["indexes", breakdown.indexesBytes],
                  ["freelist", breakdown.freelistBytes],
                ] as const
              ).map(([table, bytes]) => (
                <div key={table} className="rounded-lg bg-muted/60 px-3 py-2">
                  <dt className="text-muted-foreground">{table}</dt>
                  <dd className="tabular-nums">{formatBytes(bytes)}</dd>
                </div>
              ))}
            </dl>
          )}
          {directory && (
            <div className="space-y-1 text-xs break-all">
              <p>
                {t("external")} · {directory.configuredPath ?? t("defaultPath")}
              </p>
              {directory.activePath && <p>{t("activePath", { path: directory.activePath })}</p>}
              {directory.warning || (directory.configuredPath && !directory.mounted) ? (
                <p role="alert" className="text-warning-foreground">
                  {directory.warning ?? t("unmounted")}
                </p>
              ) : directory.configuredPath ? (
                <p>{t("mounted")}</p>
              ) : null}
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">
              {t("databaseUsage", {
                size: formatBytes(overview.database.fileBytes + overview.database.walBytes),
                events: formatBytes(overview.database.eventsBytes),
              })}
            </p>
            <Button
              variant="outline"
              size="sm"
              disabled={disabled}
              onClick={() => void execute({ type: "compact" })}
            >
              <DatabaseIcon aria-hidden="true" />
              {t("compact")}
            </Button>
            {overview.reclaimScheduled !== undefined && (
              <Button
                variant="outline"
                size="sm"
                disabled={disabled || overview.reclaimScheduled}
                onClick={() => void execute({ type: "reclaim" })}
              >
                {t(overview.reclaimScheduled ? "scheduled" : "reclaim")}
              </Button>
            )}
          </div>

          <div className="space-y-3 border-t border-border/70 pt-4">
            <h3 className="text-sm font-semibold">{t("clean")}</h3>
            {buckets.length ? (
              <>
                <ul className="grid gap-2 sm:grid-cols-2">
                  {buckets.map((bucket) => (
                    <li key={bucket.id}>
                      <label className="flex h-full items-start gap-2 rounded-lg border border-border/70 px-3 py-2">
                        <span className="mt-0.5">
                          <Checkbox
                            aria-label={t(bucket.id)}
                            checked={selectedBuckets.has(bucket.id)}
                            disabled={disabled}
                            onCheckedChange={(checked) =>
                              setSelectedBuckets((current) =>
                                toggleMember(current, bucket.id, checked),
                              )
                            }
                          />
                        </span>
                        <span className="min-w-0 space-y-0.5">
                          <span className="block text-sm font-medium">{t(bucket.id)}</span>
                          <span className="block text-xs text-muted-foreground">
                            {cleanDays === null || cleanDays === bucket.olderThanDaysDefault
                              ? t("bucketStats", {
                                  days: bucket.olderThanDaysDefault,
                                  count: bucket.cleanableItemCount,
                                  size: formatBytes(bucket.cleanableBytes),
                                })
                              : t("bucketTotal", {
                                  count: bucket.itemCount,
                                  size: formatBytes(bucket.totalBytes),
                                })}
                          </span>
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <DaysSelect
                    label={t("cacheAge")}
                    value={cleanDays}
                    defaultLabel={t("useDefaults")}
                    onChange={setCleanDays}
                    disabled={disabled}
                    t={t}
                  />
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={disabled || bucketIds.length === 0}
                    onClick={() => setConfirmation({ type: "clean", bucketIds, days: cleanDays })}
                  >
                    {t("cleanSelected")}
                  </Button>
                </div>
              </>
            ) : (
              <p className="text-xs text-muted-foreground">{t("nothingCleanable")}</p>
            )}
          </div>

          <div className="space-y-3 border-t border-border/70 pt-4">
            <h3 className="text-sm font-semibold">{t("ranking")}</h3>
            <div className="flex flex-wrap items-center gap-2">
              {FILTERS.map((value) => (
                <Button
                  key={value}
                  size="sm"
                  variant={filter === value ? "secondary" : "ghost"}
                  aria-pressed={filter === value}
                  onClick={() => {
                    setFilter(value);
                    setLimit(PAGE_SIZE);
                  }}
                >
                  {t(value)}
                </Button>
              ))}
            </div>
            <div className="flex flex-wrap gap-2">
              <div className="min-w-36 flex-1">
                <InputGroup>
                  <InputGroupAddon align="inline-start">
                    <SearchIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
                  </InputGroupAddon>
                  <InputGroupInput
                    type="search"
                    aria-label={t("search")}
                    placeholder={t("search")}
                    size="sm"
                    value={search}
                    onChange={(event) => {
                      setSearch(event.target.value);
                      setLimit(PAGE_SIZE);
                    }}
                  />
                </InputGroup>
              </div>
              <Select
                items={[
                  { value: "size", label: t("size") },
                  { value: "recent", label: t("recent") },
                ]}
                value={sort}
                onValueChange={(next) => {
                  if (next !== null) {
                    setSort(next);
                    setLimit(PAGE_SIZE);
                  }
                }}
              >
                <SelectTrigger aria-label={t("sort")} size="sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectPopup>
                  <SelectItem value="size">{t("size")}</SelectItem>
                  <SelectItem value="recent">{t("recent")}</SelectItem>
                </SelectPopup>
              </Select>
            </div>
            {visibleThreads.length ? (
              <ul className="divide-y divide-border/60 overflow-hidden rounded-lg border border-border/70">
                {visibleThreads.slice(0, limit).map((thread) => (
                  <ThreadRow
                    key={thread.threadId}
                    thread={thread}
                    checked={selectedThreads.has(thread.threadId)}
                    disabled={disabled}
                    onCheckedChange={(checked) =>
                      setSelectedThreads((current) =>
                        toggleMember(current, thread.threadId, checked),
                      )
                    }
                    dateFormat={dateFormat}
                    t={t}
                  />
                ))}
              </ul>
            ) : (
              <p className="rounded-lg border border-dashed border-border px-3 py-2.5 text-xs text-muted-foreground">
                {t("emptyThreads")}
              </p>
            )}
            {limit < visibleThreads.length && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setLimit((count) => count + PAGE_SIZE)}
              >
                {t("more")}
              </Button>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p role="status" className="text-xs text-muted-foreground">
                {t("selection", { count: selection.count, size: formatBytes(selection.bytes) })}
              </p>
              <Button
                variant="destructive-outline"
                size="sm"
                disabled={disabled || selection.count === 0}
                onClick={() =>
                  setConfirmation({
                    type: "delete",
                    threadIds: selection.threadIds,
                    bytes: selection.bytes,
                  })
                }
              >
                {t("delete")}
              </Button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <DaysSelect
                label={t("archiveAge")}
                value={archiveDays}
                onChange={(days) => {
                  if (days !== null) setArchiveDays(days);
                }}
                disabled={disabled}
                t={t}
              />
              <Button
                variant="outline"
                size="sm"
                disabled={disabled}
                onClick={() => setConfirmation({ type: "archived", days: archiveDays })}
              >
                {t("deleteArchived", { days: archiveDays })}
              </Button>
            </div>
          </div>

          <div className="space-y-3 border-t border-border/70 pt-4">
            <h3 className="text-sm font-semibold">{t("automatic")}</h3>
            <RetentionRow
              setting="archivedThreadsAfterDays"
              days={overview.retention.archivedThreadsAfterDays}
              disabled={settingsDisabled}
              onChange={(days) => void setRetention("archivedThreadsAfterDays", days)}
              t={t}
            />
            <RetentionRow
              setting="providerSessionDataAfterDays"
              days={overview.retention.providerSessionDataAfterDays}
              disabled={settingsDisabled}
              onChange={(days) => void setRetention("providerSessionDataAfterDays", days)}
              t={t}
            />
          </div>
        </>
      )}
      <AlertDialog
        open={dialog !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmation(null);
        }}
      >
        {dialog && (
          <AlertDialogPopup>
            <AlertDialogHeader>
              <AlertDialogTitle>{dialog.title}</AlertDialogTitle>
              <AlertDialogDescription>{dialog.description}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogAction variant="outline" onClick={() => setConfirmation(null)}>
                {t("cancel")}
              </AlertDialogAction>
              <AlertDialogAction
                variant="default"
                disabled={disabled}
                onClick={() => {
                  if (confirmation) void execute(confirmation);
                }}
              >
                {dialog.confirm}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogPopup>
        )}
      </AlertDialog>
    </section>
  );
}
