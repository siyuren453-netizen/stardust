import { useAtomValue } from "@effect/atom-react";
import { displayThreadTitle } from "@t3tools/client-runtime/operations";
import type { EnvironmentId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { msg, useGT, useMessages } from "gt-react-native";
import { useEffect, useMemo, useRef, useState } from "react";
import { View } from "react-native";

import { AppActivityIndicator } from "../components/ui/AppActivityIndicator";
import { SymbolView } from "../components/ui/AppSymbol";
import { AppText } from "../components/ui/AppText";
import { Button } from "../components/ui/Button";
import * as Dialog from "../components/ui/Dialog";
import { Notice } from "../components/ui/Notice";
import { RowPressable } from "../components/ui/RowPressable";
import { SegmentedControl } from "../components/ui/SegmentedControl";
import { ThemedSwitch } from "../components/ui/ThemedSwitch";
import { SettingsSection } from "../features/settings/components/SettingsSection";
import { m } from "../i18n/messages";
import { serverEnvironment } from "../state/server";
import { usePreparedConnection } from "../state/session";
import { useAtomCommand } from "../state/use-atom-command";
import { resolveMobileCustomApiConnection } from "./customApiClient";
import {
  archiveSubagentCandidate,
  cleanProviderSessionData,
  compactSessionDatabase,
  deleteSessionDataThreads,
  deleteSubagentArchive,
  estimateCleanableBucketBytes,
  estimateSessionDataThreadBytes,
  fetchSessionDataOverview,
  fetchSubagentArchives,
  filterSessionDataThreads,
  formatSessionDataBytes,
  getCleanableSessionDataBucketId,
  isSessionDataThreadProtected,
  restoreSubagentArchive,
  type SessionDataOverview,
  type SessionDataThread,
  type SessionDataThreadFilter,
  type SubagentArchiveEntry,
  type SubagentArchivesOverview,
} from "./sessionDataClient";

const RETENTION_DAY_VALUES = [7, 14, 30] as const;
const CLEANUP_DAY_VALUES = [3, 7, 14, 30] as const;
const THREAD_FILTERS = [
  { value: "all", label: msg("All") },
  { value: "archived", label: msg("Archived") },
  { value: "subagents", label: msg("Subagents") },
] as const;
const THREAD_PAGE_SIZE = 30;

type CleanupAction = "database" | "provider" | "threads" | "retention" | "subagent-archives";
type RetentionField = "archivedThreadsAfterDays" | "providerSessionDataAfterDays";

interface ActionNotice {
  readonly action: CleanupAction;
  readonly message: string;
  readonly failed: boolean;
}

function errorMessage(error: unknown) {
  return error instanceof Error && error.message !== "Network request failed"
    ? error.message
    : m(msg("Could not reach the host. Check your connection and try again."));
}

export function SessionDataManagementSection(props: {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
}) {
  const gt = useGT();
  const resolveMessages = useMessages();
  const prepared = Option.getOrNull(usePreparedConnection(props.environmentId));
  const connection = useMemo(() => resolveMobileCustomApiConnection(prepared), [prepared]);
  const canSaveRetention = useAtomValue(
    serverEnvironment.updateSettings.permissionAtom(props.environmentId),
  );
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  const [scanVersion, setScanVersion] = useState(0);
  const [scan, setScan] = useState<{
    readonly version: number;
    readonly overview?: SessionDataOverview;
    readonly subagentArchives?: SubagentArchivesOverview;
    readonly error?: string;
  }>();
  const [notice, setNotice] = useState<ActionNotice>();
  const [pending, setPending] = useState<CleanupAction>();
  const [cacheDays, setCacheDays] = useState(7);
  const [archiveDays, setArchiveDays] = useState(30);
  const [filter, setFilter] = useState<SessionDataThreadFilter>("all");
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(new Set());
  const [visibleCount, setVisibleCount] = useState(THREAD_PAGE_SIZE);
  const requestInFlight = useRef(false);
  const scanLifetime = useRef<AbortController | null>(null);

  const cleanupOptions = CLEANUP_DAY_VALUES.map((value) => ({
    value,
    label: gt("{days, plural, one {{days} day} other {{days} days}}", { days: value }),
  }));
  const threadFilterOptions = THREAD_FILTERS.map((entry) => ({
    value: entry.value,
    label: resolveMessages(entry.label),
  }));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches storage from the selected host and cancels stale scans
  useEffect(() => {
    if (!connection) return;
    const controller = new AbortController();
    scanLifetime.current = controller;
    void Promise.all([
      fetchSessionDataOverview(connection, {
        signal: controller.signal,
        ...(scanVersion > 0 ? { refresh: true } : {}),
      }),
      fetchSubagentArchives(connection, { signal: controller.signal }).catch(() => undefined),
    ]).then(
      ([overview, subagentArchives]) => {
        if (!controller.signal.aborted) {
          setScan({ version: scanVersion, overview, subagentArchives });
        }
      },
      (error: unknown) => {
        if (!controller.signal.aborted)
          setScan({ version: scanVersion, error: errorMessage(error) });
      },
    );
    return () => controller.abort();
  }, [connection, scanVersion]);

  const overview = connection ? scan?.overview : undefined;
  const subagentArchives = connection ? scan?.subagentArchives : undefined;
  const scanning = !!connection && scan?.version !== scanVersion;
  const busy = pending !== undefined || scanning;
  const refresh = () => setScanVersion((version) => version + 1);

  function run(action: CleanupAction, operation: () => Promise<string>): Promise<void> {
    const lifetime = scanLifetime.current;
    if (busy || !lifetime || lifetime.signal.aborted || requestInFlight.current) {
      return Promise.resolve();
    }
    requestInFlight.current = true;
    setPending(action);
    setNotice(undefined);
    return Promise.resolve()
      .then(operation)
      .then(
        (message) => {
          if (lifetime.signal.aborted) return;
          setNotice({ action, message, failed: false });
          if (action === "threads") setSelectedIds(new Set());
        },
        (error: unknown) => {
          if (!lifetime.signal.aborted) {
            setNotice({ action, message: errorMessage(error), failed: true });
          }
        },
      )
      .finally(() => {
        requestInFlight.current = false;
        setPending(undefined);
        if (!lifetime.signal.aborted) refresh();
      });
  }

  function showConfirm(title: string, message: string, onConfirm: () => void) {
    const lifetime = scanLifetime.current;
    Dialog.alert(title, gt("Host: {host}\n{message}", { host: props.environmentLabel, message }), [
      { text: gt("Cancel"), style: "cancel" },
      {
        text: gt("Confirm cleanup"),
        style: "destructive",
        onPress: () => {
          if (lifetime && !lifetime.signal.aborted) onConfirm();
        },
      },
    ]);
  }

  function actionNotice(action: CleanupAction) {
    return notice?.action === action ? (
      <Notice message={notice.message} tone={notice.failed ? "danger" : "default"} />
    ) : null;
  }

  const totals = (
    <SettingsSection title={gt("Session data")}>
      <View className="gap-3 p-4">
        <View className="flex-row flex-wrap items-center justify-between gap-2">
          <View className="min-w-0 flex-1 gap-1">
            <AppText textRole="footnote" className="text-foreground-muted">
              {props.environmentLabel}
            </AppText>
            {overview ? (
              <AppText className="font-t3-semibold text-2xl text-foreground">
                {formatSessionDataBytes(overview.totalBytes)}
              </AppText>
            ) : null}
          </View>
          <Button
            label={gt("Refresh usage")}
            tone="secondary"
            size="compact"
            disabled={!connection || busy}
            loading={scanning && !!overview}
            onPress={refresh}
          />
        </View>
        {!connection ? <Notice message={gt("Waiting for host connection.")} /> : null}
        {scanning && !overview ? (
          <View className="flex-row items-center gap-2">
            <AppActivityIndicator />
            <AppText className="text-foreground-muted">{gt("Measuring host storage…")}</AppText>
          </View>
        ) : null}
        {scan?.error && !scanning && connection ? (
          <Notice message={scan.error} tone="danger" />
        ) : null}
        {overview ? <StorageBreakdown overview={overview} /> : null}
      </View>
    </SettingsSection>
  );

  if (!overview || !connection) {
    return (
      <View className="gap-3">
        {totals}
        {notice ? actionNotice(notice.action) : null}
      </View>
    );
  }

  const activeConnection = connection;

  const cleanableEntries = overview.buckets.flatMap((bucket) => {
    const cleanableId = getCleanableSessionDataBucketId(bucket);
    return cleanableId !== null ? [{ bucket, cleanableId }] : [];
  });
  const hasCleanableItems = cleanableEntries.some(({ bucket }) =>
    bucket.olderThanDaysDefault === cacheDays
      ? bucket.cleanableItemCount > 0
      : bucket.itemCount > 0,
  );
  const threads = filterSessionDataThreads(overview.threads, filter);
  const selectedThreads = threads.filter(
    (thread) => selectedIds.has(thread.threadId) && !isSessionDataThreadProtected(thread),
  );
  const selectedBytes = estimateSessionDataThreadBytes(selectedThreads);
  const hasDeletableArchives = overview.threads.some(
    (thread) => thread.archived && !isSessionDataThreadProtected(thread),
  );

  function confirmDelete(input: Parameters<typeof deleteSessionDataThreads>[1], summary: string) {
    showConfirm(gt("Delete sessions permanently?"), summary, () => {
      void run("threads", async () => {
        const result = await deleteSessionDataThreads(activeConnection, input);
        return m(
          msg("Deleted {deleted} sessions, skipped {skipped}, freed {size} of attachments.", {
            deleted: result.deletedCount,
            skipped: result.skippedCount,
            size: formatSessionDataBytes(result.freedAttachmentBytes),
          }),
        );
      });
    });
  }

  function saveRetention(field: RetentionField, days: number | null) {
    if (!canSaveRetention) return;
    const storageCleanup =
      field === "archivedThreadsAfterDays"
        ? { archivedThreadsAfterDays: days }
        : { providerSessionDataAfterDays: days };
    void run("retention", async () => {
      const result = await updateSettings({
        environmentId: props.environmentId,
        // The server contract accepts these newly added retention keys while older generated
        // client types may still omit them during a rolling update.
        input: { patch: { storageCleanup } as never },
      });
      if (result._tag !== "Success") {
        throw new Error(
          m(msg("Could not save settings. Check the host connection and try again.")),
        );
      }
      return m(msg("Automatic cleanup settings saved to the host."));
    });
  }

  return (
    <View className="gap-6">
      {totals}
      <SettingsSection title={gt("Quick cleanup")}>
        <View className="gap-3 p-4">
          <AppText className="text-foreground-muted">
            {gt("Estimated reclaimable database space: {size}", {
              size: formatSessionDataBytes(overview.database.reclaimableBytes),
            })}
          </AppText>
          <Button
            label={gt("Compact database and reclaim space")}
            tone="secondary"
            fullWidth
            disabled={busy}
            loading={pending === "database"}
            onPress={() => {
              void run("database", async () => {
                const result = await compactSessionDatabase(activeConnection);
                return m(
                  msg("Compacted from {before} to {after}, freeing {freed}.", {
                    before: formatSessionDataBytes(result.beforeBytes),
                    after: formatSessionDataBytes(result.afterBytes),
                    freed: formatSessionDataBytes(result.freedBytes),
                  }),
                );
              });
            }}
          />
          {actionNotice("database")}
        </View>
        <View className="gap-3 border-t border-border-subtle p-4">
          <AppText className="font-t3-medium text-foreground">
            {gt("Clean expired caches and history")}
          </AppText>
          <SegmentedControl
            options={cleanupOptions}
            selected={cacheDays}
            onSelect={(days) => {
              if (!busy) setCacheDays(days);
            }}
          />
          {cleanableEntries.length > 0 ? (
            <View className="gap-2">
              {cleanableEntries.map(({ bucket }) => {
                const bytes = estimateCleanableBucketBytes(bucket, cacheDays);
                return (
                  <SizeRow
                    key={bucket.id}
                    label={bucket.label}
                    value={
                      bytes === null
                        ? gt("Total {size} · calculated on cleanup", {
                            size: formatSessionDataBytes(bucket.totalBytes),
                          })
                        : gt("{size} cleanable", { size: formatSessionDataBytes(bytes) })
                    }
                  />
                );
              })}
            </View>
          ) : (
            <AppText className="text-foreground-muted">
              {gt("No cleanable data items on this host.")}
            </AppText>
          )}
          <Button
            label={gt(
              "{days, plural, one {Clean data older than {days} day} other {Clean data older than {days} days}}",
              { days: cacheDays },
            )}
            tone="danger"
            fullWidth
            disabled={busy || !hasCleanableItems}
            loading={pending === "provider"}
            onPress={() =>
              showConfirm(
                gt("Clean expired data?"),
                gt(
                  "{days, plural, one {Clean data older than {days} day.\n{buckets}} other {Clean data older than {days} days.\n{buckets}}}",
                  {
                    days: cacheDays,
                    buckets: cleanableEntries.map(({ bucket }) => bucket.label).join(", "),
                  },
                ),
                () => {
                  void run("provider", async () => {
                    const result = await cleanProviderSessionData(activeConnection, {
                      bucketIds: cleanableEntries.map(({ cleanableId }) => cleanableId),
                      olderThanDays: cacheDays,
                    });
                    return m(
                      msg("Cleaned {removed} items, skipped {skipped}, freed {freed}.", {
                        removed: result.removedCount,
                        skipped: result.skippedCount,
                        freed: formatSessionDataBytes(result.freedBytes),
                      }),
                    );
                  });
                },
              )
            }
          />
          {actionNotice("provider")}
        </View>
      </SettingsSection>

      <SettingsSection title={gt("Session storage")}>
        <View className="gap-3 p-4">
          <SegmentedControl
            options={cleanupOptions}
            selected={archiveDays}
            onSelect={(days) => {
              if (!busy) setArchiveDays(days);
            }}
          />
          <Button
            label={gt(
              "{days, plural, one {Clean archived sessions older than {days} day} other {Clean archived sessions older than {days} days}}",
              { days: archiveDays },
            )}
            tone="danger"
            fullWidth
            disabled={busy || !hasDeletableArchives}
            onPress={() =>
              confirmDelete(
                { archivedOlderThanDays: archiveDays },
                gt(
                  "{days, plural, one {Clean archived sessions older than {days} day. Protected assistants, pinned threads, and active threads are kept. Deleted sessions cannot be recovered.} other {Clean archived sessions older than {days} days. Protected assistants, pinned threads, and active threads are kept. Deleted sessions cannot be recovered.}}",
                  { days: archiveDays },
                ),
              )
            }
          />
          {actionNotice("threads")}
        </View>
        <View className="gap-3 border-t border-border-subtle p-4">
          <SegmentedControl
            options={threadFilterOptions}
            selected={filter}
            onSelect={(value) => {
              if (busy || value === filter) return;
              setFilter(value);
              setSelectedIds(new Set());
              setVisibleCount(THREAD_PAGE_SIZE);
            }}
          />
          {threads.length === 0 ? (
            <AppText className="text-foreground-muted">{gt("No sessions here yet.")}</AppText>
          ) : (
            <View>
              {threads.slice(0, visibleCount).map((thread) => (
                <ThreadRow
                  key={thread.threadId}
                  thread={thread}
                  disabled={busy}
                  selected={selectedIds.has(thread.threadId)}
                  onPress={() => {
                    setSelectedIds((current) => {
                      const next = new Set(current);
                      if (next.has(thread.threadId)) next.delete(thread.threadId);
                      else next.add(thread.threadId);
                      return next;
                    });
                  }}
                />
              ))}
            </View>
          )}
          {selectedThreads.length > 0 ? (
            <View className="gap-2">
              <AppText className="text-foreground-muted">
                {gt("Sessions ~{estimated} · Attachments {attachments}", {
                  estimated: formatSessionDataBytes(selectedBytes.estimatedBytes),
                  attachments: formatSessionDataBytes(selectedBytes.attachmentBytes),
                })}
              </AppText>
              <Button
                label={gt(
                  "{count, plural, one {Delete {count} selected session} other {Delete {count} selected sessions}}",
                  { count: selectedThreads.length },
                )}
                tone="danger"
                fullWidth
                disabled={busy}
                loading={pending === "threads"}
                onPress={() =>
                  confirmDelete(
                    { threadIds: selectedThreads.map((thread) => thread.threadId) },
                    gt(
                      "{count, plural, one {Permanently delete {count} selected session and its attachments.} other {Permanently delete {count} selected sessions and their attachments.}}",
                      { count: selectedThreads.length },
                    ),
                  )
                }
              />
            </View>
          ) : null}
          {threads.length > visibleCount ? (
            <Button
              label={gt("Show more ({shown}/{total})", {
                shown: visibleCount,
                total: threads.length,
              })}
              tone="secondary"
              fullWidth
              onPress={() => setVisibleCount((count) => count + THREAD_PAGE_SIZE)}
            />
          ) : null}
        </View>
      </SettingsSection>

      {subagentArchives &&
      (subagentArchives.archives.length > 0 || subagentArchives.candidates.length > 0) ? (
        <SettingsSection title={gt("Subagent archives")}>
          <View className="gap-3 p-4">
            <AppText className="text-foreground-muted">
              {subagentArchives.archives.length > 0
                ? gt(
                    "{count, plural, one {{count} archived item ({size}). Permanently delete to free host disk space right away.} other {{count} archived items ({size}). Permanently delete to free host disk space right away.}}",
                    {
                      count: subagentArchives.archives.length,
                      size: formatSessionDataBytes(
                        subagentArchives.archives.reduce((sum, item) => sum + item.totalBytes, 0),
                      ),
                    },
                  )
                : gt(
                    "{count, plural, one {Found {count} subagent directory inactive for over {days} days. Archive first, then delete permanently as needed.} other {Found {count} subagent directories inactive for over {days} days. Archive first, then delete permanently as needed.}}",
                    {
                      count: subagentArchives.candidates.length,
                      days: subagentArchives.staleAfterDays,
                    },
                  )}
            </AppText>
            {subagentArchives.archives.length > 0 ? (
              <View className="gap-2.5">
                {subagentArchives.archives.map((archive) => (
                  <SubagentArchiveItemRow
                    key={archive.id}
                    archive={archive}
                    disabled={busy}
                    onRestore={() => {
                      void run("subagent-archives", async () => {
                        await restoreSubagentArchive(activeConnection, archive.id);
                        return m(msg('Restored archive "{name}".', { name: archive.name }));
                      });
                    }}
                    onPermanentDelete={() => {
                      showConfirm(
                        gt("Delete archive permanently?"),
                        gt(
                          '{count, plural, one {Permanently delete subagent archive "{name}" ({count} file, {size}) to free disk space. This cannot be undone.} other {Permanently delete subagent archive "{name}" ({count} files, {size}) to free disk space. This cannot be undone.}}',
                          {
                            name: archive.name,
                            count: archive.fileCount,
                            size: formatSessionDataBytes(archive.totalBytes),
                          },
                        ),
                        () => {
                          void run("subagent-archives", async () => {
                            const result = await deleteSubagentArchive(
                              activeConnection,
                              archive.id,
                            );
                            const freed =
                              result.freedBytes > 0 ? result.freedBytes : archive.totalBytes;
                            return m(
                              msg('Permanently deleted archive "{name}", freeing {size}.', {
                                name: archive.name,
                                size: formatSessionDataBytes(freed),
                              }),
                            );
                          });
                        },
                      );
                    }}
                  />
                ))}
              </View>
            ) : null}
            {subagentArchives.candidates.length > 0 ? (
              <View className="gap-2 border-t border-border-subtle pt-3">
                <AppText textRole="footnote" className="font-t3-medium text-foreground-muted">
                  {gt("Archivable old directories (first {count})", {
                    count: Math.min(5, subagentArchives.candidates.length),
                  })}
                </AppText>
                {subagentArchives.candidates.slice(0, 5).map((candidate) => (
                  <View
                    key={candidate.id}
                    className="flex-row items-center justify-between gap-2 py-1"
                  >
                    <View className="min-w-0 flex-1">
                      <AppText numberOfLines={1} className="text-foreground">
                        {candidate.name}
                      </AppText>
                      <AppText textRole="footnote" className="text-foreground-muted">
                        {gt(
                          "{files, plural, one {{source} · {files} file · {size} · {days}d ago} other {{source} · {files} files · {size} · {days}d ago}}",
                          {
                            source:
                              candidate.sourceKind === "antigravity-brain"
                                ? "Antigravity"
                                : gt("Temp directory"),
                            files: candidate.fileCount,
                            size: formatSessionDataBytes(candidate.totalBytes),
                            days: candidate.ageDays,
                          },
                        )}
                      </AppText>
                    </View>
                    <Button
                      label={gt("Archive", { $context: "verb, archives an item" })}
                      tone="secondary"
                      size="compact"
                      disabled={busy}
                      onPress={() => {
                        void run("subagent-archives", async () => {
                          await archiveSubagentCandidate(activeConnection, candidate.id);
                          return m(msg('Archived "{name}".', { name: candidate.name }));
                        });
                      }}
                    />
                  </View>
                ))}
              </View>
            ) : null}
            {actionNotice("subagent-archives")}
          </View>
        </SettingsSection>
      ) : null}

      <SettingsSection title={gt("Automatic cleanup")}>
        <View className="gap-4 p-4">
          <RetentionRow
            label={gt("Auto-clean expired archived sessions")}
            days={overview.retention.archivedThreadsAfterDays}
            disabled={busy || !canSaveRetention}
            onChange={(days) => saveRetention("archivedThreadsAfterDays", days)}
          />
          <RetentionRow
            label={gt("Auto-clean expired agent history cache")}
            days={overview.retention.providerSessionDataAfterDays}
            disabled={busy || !canSaveRetention}
            onChange={(days) => saveRetention("providerSessionDataAfterDays", days)}
          />
          {!canSaveRetention ? (
            <AppText className="text-foreground-muted">
              {gt("This connection does not have permission to change host settings.")}
            </AppText>
          ) : null}
          {actionNotice("retention")}
        </View>
      </SettingsSection>
    </View>
  );
}

function StorageBreakdown({ overview }: { readonly overview: SessionDataOverview }) {
  const gt = useGT();
  const cacheBytes = overview.buckets
    .filter((bucket) => bucket.id.startsWith("antigravity-") || bucket.id === "codex-cache")
    .reduce((sum, bucket) => sum + bucket.totalBytes, 0);
  const rows = [
    {
      key: "database",
      label: gt("Database"),
      bytes: overview.database.fileBytes + overview.database.walBytes,
    },
    { key: "cache", label: gt("Agent cache"), bytes: cacheBytes },
    {
      key: "attachments",
      label: gt("Attachments"),
      bytes: overview.buckets.find((bucket) => bucket.id === "attachments")?.totalBytes,
    },
    {
      key: "logs",
      label: gt("Logs"),
      bytes: overview.buckets.find((bucket) => bucket.id === "logs")?.totalBytes,
    },
    {
      key: "file-transfer",
      label: gt("File Transfer"),
      bytes: overview.buckets.find((bucket) => bucket.id === "file-transfer")?.totalBytes,
    },
  ];
  return (
    <View className="gap-2 border-t border-border-subtle pt-3">
      {rows.map((row) => (
        <SizeRow key={row.key} label={row.label} value={formatSessionDataBytes(row.bytes ?? 0)} />
      ))}
    </View>
  );
}

function SizeRow(props: { readonly label: string; readonly value: string }) {
  return (
    <View className="flex-row flex-wrap items-baseline justify-between gap-x-3">
      <AppText textRole="footnote" className="text-foreground">
        {props.label}
      </AppText>
      <AppText textRole="footnote" className="text-foreground-muted">
        {props.value}
      </AppText>
    </View>
  );
}

function SubagentArchiveItemRow(props: {
  readonly archive: SubagentArchiveEntry;
  readonly disabled: boolean;
  readonly onRestore: () => void;
  readonly onPermanentDelete: () => void;
}) {
  const gt = useGT();
  const { archive } = props;
  const sourceLabel =
    archive.sourceKind === "antigravity-brain" ? "Antigravity" : gt("Temp directory");
  return (
    <View className="gap-2 rounded-xl border border-border-subtle bg-subtle/40 p-3">
      <View className="gap-0.5">
        <AppText numberOfLines={1} className="font-t3-medium text-foreground">
          {archive.name}
        </AppText>
        <AppText textRole="footnote" className="text-foreground-muted">
          {gt(
            "{files, plural, one {{source} · {files} file · {size}} other {{source} · {files} files · {size}}}",
            {
              source: sourceLabel,
              files: archive.fileCount,
              size: formatSessionDataBytes(archive.totalBytes),
            },
          )}
        </AppText>
      </View>
      <View className="flex-row gap-2">
        <View className="flex-1">
          <Button
            label={
              archive.originalExists
                ? gt("Original path exists")
                : gt("Restore", { $context: "verb, restores an archive" })
            }
            tone="secondary"
            size="compact"
            fullWidth
            disabled={props.disabled || archive.originalExists}
            onPress={props.onRestore}
          />
        </View>
        <View className="flex-1">
          <Button
            label={gt("Delete permanently")}
            tone="danger"
            size="compact"
            fullWidth
            disabled={props.disabled}
            onPress={props.onPermanentDelete}
          />
        </View>
      </View>
    </View>
  );
}

function ThreadRow(props: {
  readonly thread: SessionDataThread;
  readonly selected: boolean;
  readonly disabled: boolean;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const resolveMessages = useMessages();
  const { thread } = props;
  const protectedThread = isSessionDataThreadProtected(thread);
  const checked = props.selected && !protectedThread;
  const title = thread.title
    ? displayThreadTitle(thread.title, resolveMessages)
    : gt("Untitled session");
  const otherProtectionReasons = [
    thread.pinned ? gt("Pinned") : "",
    thread.active ? gt("Running") : "",
  ]
    .filter(Boolean)
    .join(", ");
  const protectionLabel = thread.protectedAssistant
    ? otherProtectionReasons
      ? gt("Protected assistant ({reasons})", { reasons: otherProtectionReasons })
      : gt("Protected assistant")
    : otherProtectionReasons
      ? gt("{reasons}, protected", { reasons: otherProtectionReasons })
      : "";
  const size = formatSessionDataBytes(thread.estimatedBytes);
  const details = [
    thread.projectName,
    thread.archived ? gt("Archived") : "",
    thread.isSubagent ? gt("Subagent") : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <RowPressable
      accessibilityRole="checkbox"
      accessibilityLabel={[title, details, size, protectionLabel].filter(Boolean).join(", ")}
      accessibilityState={{ checked, disabled: protectedThread || props.disabled }}
      disabled={protectedThread || props.disabled}
      onPress={props.onPress}
      className="min-h-12 flex-row items-center gap-3 border-b border-border-subtle py-2.5 active:opacity-70"
    >
      <SymbolView
        name={
          protectedThread
            ? { ios: "lock.fill", android: "lock" }
            : checked
              ? "checkmark.circle.fill"
              : "circle"
        }
        size={20}
        tintColorClassName={checked ? "accent-icon" : "accent-icon-muted"}
      />
      <View className="min-w-0 flex-1 gap-1">
        <AppText numberOfLines={2} className="text-foreground">
          {title}
        </AppText>
        <AppText textRole="footnote" className="text-foreground-muted">
          {[details, size, protectionLabel].filter(Boolean).join(" · ")}
        </AppText>
      </View>
    </RowPressable>
  );
}

function RetentionRow(props: {
  readonly label: string;
  readonly days: number | null;
  readonly disabled: boolean;
  readonly onChange: (days: number | null) => void;
}) {
  const gt = useGT();
  const { days } = props;
  const dayValues =
    days !== null && !(RETENTION_DAY_VALUES as readonly number[]).includes(days)
      ? [...RETENTION_DAY_VALUES, days].sort((left, right) => left - right)
      : [...RETENTION_DAY_VALUES];
  const options = dayValues.map((value) => ({
    value,
    label: gt("{days, plural, one {{days} day} other {{days} days}}", { days: value }),
  }));
  return (
    <View className="gap-2">
      <View className="flex-row items-center gap-3">
        <AppText className="flex-1 text-foreground">{props.label}</AppText>
        <ThemedSwitch
          accessibilityLabel={props.label}
          disabled={props.disabled}
          value={days !== null}
          onValueChange={(enabled) => props.onChange(enabled ? 30 : null)}
        />
      </View>
      {days !== null ? (
        <SegmentedControl
          options={options}
          selected={days}
          onSelect={(value) => {
            if (!props.disabled && value !== days) props.onChange(value);
          }}
        />
      ) : null}
    </View>
  );
}
