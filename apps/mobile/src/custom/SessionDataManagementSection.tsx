import { useAtomValue } from "@effect/atom-react";
import { displayThreadTitle } from "@t3tools/client-runtime/operations";
import type { EnvironmentId } from "@t3tools/contracts";
import * as Option from "effect/Option";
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

/* oxlint-disable t3code/no-untranslated-copy -- Glimmer session data management uses concise Chinese copy */

const RETENTION_OPTIONS = [7, 14, 30].map((value) => ({ value, label: `${value} 天` }));
const CLEANUP_OPTIONS = [{ value: 3, label: "3 天" }, ...RETENTION_OPTIONS];
const THREAD_FILTERS = [
  { value: "all", label: "全部" },
  { value: "archived", label: "已归档" },
  { value: "subagents", label: "子智能体" },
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
    : "暂时无法连接主机，请检查连接后再试。";
}

export function SessionDataManagementSection(props: {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
}) {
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
    Dialog.alert(title, `主机：${props.environmentLabel}\n${message}`, [
      { text: "取消", style: "cancel" },
      {
        text: "确认清理",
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
    <SettingsSection title="会话数据管理">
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
            label="刷新占用"
            tone="secondary"
            size="compact"
            disabled={!connection || busy}
            loading={scanning && !!overview}
            onPress={refresh}
          />
        </View>
        {!connection ? <Notice message="正在等待主机连接。" /> : null}
        {scanning && !overview ? (
          <View className="flex-row items-center gap-2">
            <AppActivityIndicator />
            <AppText className="text-foreground-muted">正在统计主机占用…</AppText>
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
    showConfirm("永久删除会话？", summary, () => {
      void run("threads", async () => {
        const result = await deleteSessionDataThreads(activeConnection, input);
        return `已删除 ${result.deletedCount} 个会话，跳过 ${result.skippedCount} 个，释放附件 ${formatSessionDataBytes(result.freedAttachmentBytes)}。`;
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
      if (result._tag !== "Success") throw new Error("保存失败，请检查主机连接后再试。");
      return "自动清理设置已保存到主机。";
    });
  }

  return (
    <View className="gap-6">
      {totals}
      <SettingsSection title="一键瘦身">
        <View className="gap-3 p-4">
          <AppText className="text-foreground-muted">
            数据库预计可回收 {formatSessionDataBytes(overview.database.reclaimableBytes)}
          </AppText>
          <Button
            label="压缩数据库并回收空间"
            tone="secondary"
            fullWidth
            disabled={busy}
            loading={pending === "database"}
            onPress={() => {
              void run("database", async () => {
                const result = await compactSessionDatabase(activeConnection);
                return `压缩前 ${formatSessionDataBytes(result.beforeBytes)}，压缩后 ${formatSessionDataBytes(result.afterBytes)}，已释放 ${formatSessionDataBytes(result.freedBytes)}。`;
              });
            }}
          />
          {actionNotice("database")}
        </View>
        <View className="gap-3 border-t border-border-subtle p-4">
          <AppText className="font-t3-medium text-foreground">清理过期缓存与历史记录</AppText>
          <SegmentedControl
            options={CLEANUP_OPTIONS}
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
                        ? `共 ${formatSessionDataBytes(bucket.totalBytes)} · 清理时核算`
                        : `可清理 ${formatSessionDataBytes(bytes)}`
                    }
                  />
                );
              })}
            </View>
          ) : (
            <AppText className="text-foreground-muted">这台主机没有可清理的数据项。</AppText>
          )}
          <Button
            label={`清理 ${cacheDays} 天前的数据`}
            tone="danger"
            fullWidth
            disabled={busy || !hasCleanableItems}
            loading={pending === "provider"}
            onPress={() =>
              showConfirm(
                "清理过期数据？",
                `清理超过 ${cacheDays} 天的数据。\n${cleanableEntries.map(({ bucket }) => bucket.label).join("、")}`,
                () => {
                  void run("provider", async () => {
                    const result = await cleanProviderSessionData(activeConnection, {
                      bucketIds: cleanableEntries.map(({ cleanableId }) => cleanableId),
                      olderThanDays: cacheDays,
                    });
                    return `已清理 ${result.removedCount} 项，跳过 ${result.skippedCount} 项，释放 ${formatSessionDataBytes(result.freedBytes)}。`;
                  });
                },
              )
            }
          />
          {actionNotice("provider")}
        </View>
      </SettingsSection>

      <SettingsSection title="会话占用管理">
        <View className="gap-3 p-4">
          <SegmentedControl
            options={CLEANUP_OPTIONS}
            selected={archiveDays}
            onSelect={(days) => {
              if (!busy) setArchiveDays(days);
            }}
          />
          <Button
            label={`清理 ${archiveDays} 天前已归档会话`}
            tone="danger"
            fullWidth
            disabled={busy || !hasDeletableArchives}
            onPress={() =>
              confirmDelete(
                { archivedOlderThanDays: archiveDays },
                `清理 ${archiveDays} 天前已归档的会话，受保护助手、置顶和运行中的会话会保留。删除后无法找回。`,
              )
            }
          />
          {actionNotice("threads")}
        </View>
        <View className="gap-3 border-t border-border-subtle p-4">
          <SegmentedControl
            options={THREAD_FILTERS}
            selected={filter}
            onSelect={(value) => {
              if (busy || value === filter) return;
              setFilter(value);
              setSelectedIds(new Set());
              setVisibleCount(THREAD_PAGE_SIZE);
            }}
          />
          {threads.length === 0 ? (
            <AppText className="text-foreground-muted">这里还没有会话。</AppText>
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
                {`会话约 ${formatSessionDataBytes(selectedBytes.estimatedBytes)} · 附件 ${formatSessionDataBytes(selectedBytes.attachmentBytes)}`}
              </AppText>
              <Button
                label={`删除选中的 ${selectedThreads.length} 个会话`}
                tone="danger"
                fullWidth
                disabled={busy}
                loading={pending === "threads"}
                onPress={() =>
                  confirmDelete(
                    { threadIds: selectedThreads.map((thread) => thread.threadId) },
                    `将永久删除选中的 ${selectedThreads.length} 个会话及其附件。`,
                  )
                }
              />
            </View>
          ) : null}
          {threads.length > visibleCount ? (
            <Button
              label={`显示更多（${visibleCount}/${threads.length}）`}
              tone="secondary"
              fullWidth
              onPress={() => setVisibleCount((count) => count + THREAD_PAGE_SIZE)}
            />
          ) : null}
        </View>
      </SettingsSection>

      {subagentArchives &&
      (subagentArchives.archives.length > 0 || subagentArchives.candidates.length > 0) ? (
        <SettingsSection title="子代理归档管理">
          <View className="gap-3 p-4">
            <AppText className="text-foreground-muted">
              {subagentArchives.archives.length > 0
                ? `已归档 ${subagentArchives.archives.length} 项（共 ${formatSessionDataBytes(subagentArchives.archives.reduce((sum, item) => sum + item.totalBytes, 0))}），永久删除后可立即释放主机磁盘空间。`
                : `发现 ${subagentArchives.candidates.length} 个超过 ${subagentArchives.staleAfterDays} 天未更新的子代理目录，可先归档再按需永久删除。`}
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
                        return `已还原归档「${archive.name}」。`;
                      });
                    }}
                    onPermanentDelete={() => {
                      showConfirm(
                        "永久删除该归档？",
                        `将永久删除子代理归档「${archive.name}」（${archive.fileCount} 个文件，${formatSessionDataBytes(archive.totalBytes)}）以释放磁盘空间，删除后无法恢复。`,
                        () => {
                          void run("subagent-archives", async () => {
                            const result = await deleteSubagentArchive(
                              activeConnection,
                              archive.id,
                            );
                            const freed =
                              result.freedBytes > 0 ? result.freedBytes : archive.totalBytes;
                            return `已永久删除归档「${archive.name}」，释放 ${formatSessionDataBytes(freed)}。`;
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
                  可归档旧目录（前 {Math.min(5, subagentArchives.candidates.length)} 项）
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
                        {`${candidate.sourceKind === "antigravity-brain" ? "Antigravity" : "临时目录"} · ${candidate.fileCount} 文件 · ${formatSessionDataBytes(candidate.totalBytes)} · ${candidate.ageDays} 天前`}
                      </AppText>
                    </View>
                    <Button
                      label="归档"
                      tone="secondary"
                      size="compact"
                      disabled={busy}
                      onPress={() => {
                        void run("subagent-archives", async () => {
                          await archiveSubagentCandidate(activeConnection, candidate.id);
                          return `已归档「${candidate.name}」。`;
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

      <SettingsSection title="自动定期瘦身">
        <View className="gap-4 p-4">
          <RetentionRow
            label="自动清理过期已归档会话"
            days={overview.retention.archivedThreadsAfterDays}
            disabled={busy || !canSaveRetention}
            onChange={(days) => saveRetention("archivedThreadsAfterDays", days)}
          />
          <RetentionRow
            label="自动清理过期 Agent 历史缓存"
            days={overview.retention.providerSessionDataAfterDays}
            disabled={busy || !canSaveRetention}
            onChange={(days) => saveRetention("providerSessionDataAfterDays", days)}
          />
          {!canSaveRetention ? (
            <AppText className="text-foreground-muted">当前连接没有权限修改主机设置。</AppText>
          ) : null}
          {actionNotice("retention")}
        </View>
      </SettingsSection>
    </View>
  );
}

function StorageBreakdown({ overview }: { readonly overview: SessionDataOverview }) {
  const cacheBytes = overview.buckets
    .filter((bucket) => bucket.id.startsWith("antigravity-") || bucket.id === "codex-cache")
    .reduce((sum, bucket) => sum + bucket.totalBytes, 0);
  const rows = [
    { label: "数据库", bytes: overview.database.fileBytes + overview.database.walBytes },
    { label: "Agent 缓存", bytes: cacheBytes },
    {
      label: "附件",
      bytes: overview.buckets.find((bucket) => bucket.id === "attachments")?.totalBytes,
    },
    { label: "日志", bytes: overview.buckets.find((bucket) => bucket.id === "logs")?.totalBytes },
    {
      label: "中转箱",
      bytes: overview.buckets.find((bucket) => bucket.id === "file-transfer")?.totalBytes,
    },
  ];
  return (
    <View className="gap-2 border-t border-border-subtle pt-3">
      {rows.map((row) => (
        <SizeRow key={row.label} label={row.label} value={formatSessionDataBytes(row.bytes ?? 0)} />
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
  const { archive } = props;
  const sourceLabel = archive.sourceKind === "antigravity-brain" ? "Antigravity" : "临时目录";
  return (
    <View className="gap-2 rounded-xl border border-border-subtle bg-subtle/40 p-3">
      <View className="gap-0.5">
        <AppText numberOfLines={1} className="font-t3-medium text-foreground">
          {archive.name}
        </AppText>
        <AppText textRole="footnote" className="text-foreground-muted">
          {`${sourceLabel} · ${archive.fileCount} 个文件 · ${formatSessionDataBytes(archive.totalBytes)}`}
        </AppText>
      </View>
      <View className="flex-row gap-2">
        <View className="flex-1">
          <Button
            label={archive.originalExists ? "原路径已存在" : "还原"}
            tone="secondary"
            size="compact"
            fullWidth
            disabled={props.disabled || archive.originalExists}
            onPress={props.onRestore}
          />
        </View>
        <View className="flex-1">
          <Button
            label="永久删除"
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
  const { thread } = props;
  const protectedThread = isSessionDataThreadProtected(thread);
  const checked = props.selected && !protectedThread;
  const title = thread.title ? displayThreadTitle(thread.title, m) : "无标题会话";
  const otherProtectionReasons = [thread.pinned ? "置顶" : "", thread.active ? "运行中" : ""]
    .filter(Boolean)
    .join("、");
  const protectionLabel = thread.protectedAssistant
    ? otherProtectionReasons
      ? `受保护助手（${otherProtectionReasons}）`
      : "受保护助手"
    : otherProtectionReasons
      ? `${otherProtectionReasons}，受保护`
      : "";
  const size = formatSessionDataBytes(thread.estimatedBytes);
  const details = [
    thread.projectName,
    thread.archived ? "已归档" : "",
    thread.isSubagent ? "子智能体" : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <RowPressable
      accessibilityRole="checkbox"
      accessibilityLabel={[title, details, size, protectionLabel].filter(Boolean).join("，")}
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
  const { days } = props;
  const options =
    days !== null && !RETENTION_OPTIONS.some((entry) => entry.value === days)
      ? [...RETENTION_OPTIONS, { value: days, label: `${days} 天` }].sort(
          (left, right) => left.value - right.value,
        )
      : RETENTION_OPTIONS;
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

/* oxlint-enable t3code/no-untranslated-copy */
