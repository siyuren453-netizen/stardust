/* oxlint-disable t3code/no-untranslated-copy -- custom mobile heavy-load concurrency settings card renders concise Chinese UI copy */
import { displayThreadTitle } from "@t3tools/client-runtime/operations";
import { localizeReasoningEffortLabel } from "@t3tools/client-runtime/state/thread-execution";
import { ThreadId, type EnvironmentId } from "@t3tools/contracts";
import { NavigationContext, StackActions } from "@react-navigation/native";
import * as Option from "effect/Option";
import * as Haptics from "expo-haptics";
import { use, useEffect, useMemo, useState } from "react";
import { Pressable, View } from "react-native";

import { AppActivityIndicator } from "../components/ui/AppActivityIndicator";
import { SymbolView } from "../components/ui/AppSymbol";
import { AppText } from "../components/ui/AppText";
import { ListSection } from "../components/ui/ListSection";
import { ListToggleRow } from "../components/ui/ListToggleRow";
import { Notice } from "../components/ui/Notice";
import { m } from "../i18n/messages";
import { cn } from "../lib/cn";
import { useTabScreenActive } from "../lib/useTabScreenActive";
import { usePreparedConnection } from "../state/session";
import { startOpeningEnvironmentThread } from "../state/threads";
import {
  resolveCustomServerConnectionFromPrepared,
  type CustomServerConnection,
} from "./customHttp";
import {
  DEFAULT_MOBILE_HEAVY_LOAD_MAX_CONCURRENT,
  EMPTY_MOBILE_HEAVY_LOAD_QUEUE_SNAPSHOT,
  MOBILE_HEAVY_LOAD_MAX_CONCURRENT_OPTIONS,
  cancelMobileHeavyLoadQueueEntry,
  fetchMobileHeavyLoadQueueStatus,
  formatMobileQueueElapsed,
  prioritizeMobileHeavyLoadQueueEntry,
  updateMobileHeavyLoadQueueConfig,
  type MobileHeavyLoadQueueSnapshot,
} from "./heavyLoadQueue";

export interface HeavyLoadQueueSettingsCardProps {
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly connection?: CustomServerConnection | null | undefined;
  readonly disabled?: boolean | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly onOpenThread?: ((threadId: string) => void) | undefined;
}

function formatQueueItemTitle(title: string, threadId: string): string {
  const trimmed = title.trim();
  if (trimmed.length > 0) return displayThreadTitle(trimmed, m);
  return `会话 ${threadId.slice(0, 8)}`;
}

function formatQueueItemModelMeta(model: string, effort: string | null): string {
  const trimmedModel = model.trim();
  const localizedEffort = localizeReasoningEffortLabel(effort, m);
  if (!trimmedModel) return localizedEffort ? `强度 ${localizedEffort}` : "高负载模型";
  return localizedEffort ? `${trimmedModel} · ${localizedEffort}` : trimmedModel;
}

function formatStatusLabel(input: {
  readonly isConnected: boolean;
  readonly loading: boolean;
  readonly saving: boolean;
  readonly snapshot: MobileHeavyLoadQueueSnapshot;
}): string {
  if (!input.isConnected) return "未连接";
  if (input.saving) return "保存中…";
  if (input.loading) return "读取中…";
  const activeCount = input.snapshot.active.length;
  const queuedCount = input.snapshot.queued.length;
  if (!input.snapshot.enabled) {
    return activeCount > 0 ? `已关闭 · 运行中 ${activeCount}` : "已关闭";
  }
  const base = `运行中 ${activeCount} / 上限 ${input.snapshot.maxConcurrent}`;
  return queuedCount > 0 ? `${base} · 排队 ${queuedCount}` : base;
}

export function HeavyLoadQueueSettingsCard(props: HeavyLoadQueueSettingsCardProps) {
  const navigation = use(NavigationContext);
  const preparedOption = usePreparedConnection(props.environmentId ?? null);

  const resolvedConnection = useMemo<CustomServerConnection | null>(() => {
    if (props.connection !== undefined) return props.connection;
    return resolveCustomServerConnectionFromPrepared(Option.getOrNull(preparedOption));
  }, [preparedOption, props.connection]);

  const connectionKey = resolvedConnection
    ? `${resolvedConnection.httpBaseUrl}\0${resolvedConnection.authorizationHeader ?? resolvedConnection.bearerToken ?? ""}`
    : null;

  const [snapshotState, setSnapshotState] = useState<{
    readonly key: string | null;
    readonly snapshot: MobileHeavyLoadQueueSnapshot;
  }>({
    key: null,
    snapshot: EMPTY_MOBILE_HEAVY_LOAD_QUEUE_SNAPSHOT,
  });
  const [saving, setSaving] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [busyQueueId, setBusyQueueId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [errorState, setErrorState] = useState<{
    readonly key: string | null;
    readonly message: string | null;
  }>({ key: null, message: null });

  const screenActive = useTabScreenActive();
  const isConnected = resolvedConnection !== null && connectionKey !== null;
  const loaded = connectionKey !== null && snapshotState.key === connectionKey;
  const loading = isConnected && !loaded;
  const snapshot = loaded ? snapshotState.snapshot : EMPTY_MOBILE_HEAVY_LOAD_QUEUE_SNAPSHOT;
  const errorMessage =
    connectionKey !== null && errorState.key === connectionKey ? errorState.message : null;
  const hasQueueActivity = snapshot.active.length > 0 || snapshot.queued.length > 0;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads persisted heavy-load queue config and live entries from the connected host with abort cleanup on connection change or unmount
  useEffect(() => {
    if (!screenActive || !resolvedConnection || connectionKey === null) {
      return;
    }
    const controller = new AbortController();
    let mounted = true;

    void fetchMobileHeavyLoadQueueStatus({
      connection: resolvedConnection,
      fetchImpl: props.fetchImpl,
      signal: controller.signal,
    }).then((result) => {
      if (!mounted || controller.signal.aborted) return;
      if (result.ok) {
        setSnapshotState({ key: connectionKey, snapshot: result.snapshot });
        setErrorState({ key: connectionKey, message: null });
      } else {
        setSnapshotState((current) =>
          current.key === connectionKey
            ? current
            : { key: connectionKey, snapshot: EMPTY_MOBILE_HEAVY_LOAD_QUEUE_SNAPSHOT },
        );
        setErrorState({ key: connectionKey, message: result.error });
      }
    });

    return () => {
      mounted = false;
      controller.abort();
    };
  }, [connectionKey, props.fetchImpl, resolvedConnection, screenActive]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refreshes active/queued rows every 4s only while queue entries are live and this screen is active, with in-flight deduplication
  useEffect(() => {
    if (!screenActive || !resolvedConnection || connectionKey === null || !hasQueueActivity) {
      return;
    }
    let active = true;
    let inFlight = false;
    const controller = new AbortController();
    const pollTimer = setInterval(() => {
      setNowMs(Date.now());
      if (inFlight) return;
      inFlight = true;
      void fetchMobileHeavyLoadQueueStatus({
        connection: resolvedConnection,
        fetchImpl: props.fetchImpl,
        signal: controller.signal,
      })
        .then((result) => {
          if (!active || controller.signal.aborted || !result.ok) return;
          setSnapshotState({ key: connectionKey, snapshot: result.snapshot });
        })
        .finally(() => {
          inFlight = false;
        });
    }, 4_000);
    return () => {
      active = false;
      clearInterval(pollTimer);
      controller.abort();
    };
  }, [connectionKey, hasQueueActivity, props.fetchImpl, resolvedConnection, screenActive]);

  const controlsDisabled = Boolean(props.disabled) || !isConnected || loading || saving;
  const canOpenThread =
    props.onOpenThread !== undefined || (props.environmentId != null && navigation !== undefined);

  const handleOpenThread = (threadId: string) => {
    if (!canOpenThread) return;
    void Haptics.selectionAsync();
    if (props.onOpenThread) {
      props.onOpenThread(threadId);
      return;
    }
    if (props.environmentId != null && navigation !== undefined) {
      startOpeningEnvironmentThread(props.environmentId, ThreadId.make(threadId));
      navigation.dispatch(
        StackActions.push("Thread", {
          environmentId: String(props.environmentId),
          threadId,
        }),
      );
    }
  };

  const handleRefresh = async () => {
    if (!resolvedConnection || connectionKey === null || refreshing) return;
    void Haptics.selectionAsync();
    setRefreshing(true);
    setNowMs(Date.now());
    const result = await fetchMobileHeavyLoadQueueStatus({
      connection: resolvedConnection,
      fetchImpl: props.fetchImpl,
    });
    setRefreshing(false);
    if (result.ok) {
      setSnapshotState({ key: connectionKey, snapshot: result.snapshot });
      setErrorState({ key: connectionKey, message: null });
    } else {
      setErrorState({ key: connectionKey, message: result.error });
    }
  };

  const handlePrioritizeEntry = async (queueId: string, threadId: string) => {
    if (!resolvedConnection || connectionKey === null || props.disabled || busyQueueId !== null) {
      return;
    }
    void Haptics.selectionAsync();
    setBusyQueueId(queueId);
    setErrorState({ key: connectionKey, message: null });
    const result = await prioritizeMobileHeavyLoadQueueEntry({
      connection: resolvedConnection,
      queueId,
      threadId,
      fetchImpl: props.fetchImpl,
    });
    setBusyQueueId(null);
    if (result.ok) {
      setSnapshotState({ key: connectionKey, snapshot: result.snapshot });
      return;
    }
    setErrorState({ key: connectionKey, message: result.error });
  };

  const handleCancelEntry = async (queueId: string, threadId: string) => {
    if (!resolvedConnection || connectionKey === null || props.disabled || busyQueueId !== null) {
      return;
    }
    void Haptics.selectionAsync();
    setBusyQueueId(queueId);
    setErrorState({ key: connectionKey, message: null });
    const result = await cancelMobileHeavyLoadQueueEntry({
      connection: resolvedConnection,
      queueId,
      threadId,
      fetchImpl: props.fetchImpl,
    });
    setBusyQueueId(null);
    if (result.ok) {
      setSnapshotState({ key: connectionKey, snapshot: result.snapshot });
      return;
    }
    setErrorState({ key: connectionKey, message: result.error });
  };

  const handleUpdate = async (patch: {
    readonly enabled?: boolean | undefined;
    readonly maxConcurrent?: number | undefined;
  }) => {
    if (!resolvedConnection || connectionKey === null || controlsDisabled) return;
    if (
      patch.enabled !== undefined &&
      patch.enabled === snapshot.enabled &&
      patch.maxConcurrent === undefined
    ) {
      return;
    }
    if (
      patch.maxConcurrent !== undefined &&
      patch.maxConcurrent === snapshot.maxConcurrent &&
      patch.enabled === undefined
    ) {
      return;
    }

    setSaving(true);
    setErrorState({ key: connectionKey, message: null });
    const result = await updateMobileHeavyLoadQueueConfig({
      connection: resolvedConnection,
      fetchImpl: props.fetchImpl,
      ...patch,
    });
    setSaving(false);

    if (result.ok) {
      setSnapshotState({ key: connectionKey, snapshot: result.snapshot });
      return;
    }
    setErrorState({ key: connectionKey, message: result.error });
  };

  const statusLabel = formatStatusLabel({
    isConnected,
    loading,
    saving,
    snapshot,
  });

  return (
    <View className="gap-3">
      <ListSection
        title="高负载并发保护"
        titleIcon={
          <SymbolView name="slider.horizontal.3" size={14} tintColorClassName="accent-icon-muted" />
        }
        trailing={
          <View className="flex-row items-center gap-1.5 px-2">
            <AppText textRole="micro" className="tabular-nums text-foreground-muted">
              {statusLabel}
            </AppText>
            {isConnected ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="刷新高负载队列明细"
                disabled={refreshing}
                hitSlop={8}
                onPress={() => {
                  void handleRefresh();
                }}
                className="p-1 active:opacity-60"
              >
                {refreshing ? (
                  <AppActivityIndicator size="small" colorClassName="accent-icon-muted" />
                ) : (
                  <SymbolView
                    name="arrow.clockwise"
                    size={12}
                    tintColorClassName="accent-icon-muted"
                  />
                )}
              </Pressable>
            ) : null}
          </View>
        }
        footer={
          isConnected
            ? `默认最多同时运行 ${DEFAULT_MOBILE_HEAVY_LOAD_MAX_CONCURRENT} 个高负载任务，改动即时同步到电脑端。不限制 AGY（Antigravity）及正在运行父会话派出的子代理。`
            : "连接环境后即可调节高负载并发保护。"
        }
      >
        <ListToggleRow
          label="启用高负载并发保护"
          description="限制同时运行的高负载重任务数量，防止卡顿"
          value={snapshot.enabled}
          disabled={controlsDisabled}
          onValueChange={(next) => {
            void handleUpdate({ enabled: next });
          }}
        />

        <View className="gap-2.5 border-t border-border-subtle px-4 py-3.5">
          <View className="flex-row items-center justify-between gap-2">
            <AppText textRole="caption" className="font-t3-medium text-foreground-muted">
              同时运行上限
            </AppText>
            <AppText textRole="caption" className="font-t3-semibold tabular-nums text-foreground">
              {snapshot.maxConcurrent} 个
            </AppText>
          </View>

          <View
            accessibilityRole="radiogroup"
            accessibilityLabel="高负载并发上限"
            className={cn("flex-row items-center gap-1.5", !snapshot.enabled && "opacity-65")}
          >
            {MOBILE_HEAVY_LOAD_MAX_CONCURRENT_OPTIONS.map((limit) => {
              const selected = snapshot.maxConcurrent === limit;
              return (
                <Pressable
                  key={limit}
                  accessibilityRole="radio"
                  accessibilityLabel={`上限 ${limit} 个`}
                  accessibilityState={{ selected, disabled: controlsDisabled }}
                  disabled={controlsDisabled}
                  onPress={() => {
                    void handleUpdate({ maxConcurrent: limit });
                  }}
                  className={cn(
                    "min-h-9 flex-1 items-center justify-center rounded-xl border active:opacity-70",
                    selected ? "border-primary bg-primary" : "border-border-subtle bg-subtle",
                    controlsDisabled && "opacity-55",
                  )}
                >
                  <AppText
                    textRole="caption"
                    className={cn(
                      "tabular-nums",
                      selected
                        ? "font-t3-semibold text-primary-foreground"
                        : "font-t3-medium text-foreground-muted",
                    )}
                  >
                    {limit}
                  </AppText>
                </Pressable>
              );
            })}
          </View>
        </View>

        {isConnected && loaded ? (
          <View className="gap-3 border-t border-border-subtle px-4 py-3.5">
            {snapshot.active.length === 0 && snapshot.queued.length === 0 ? (
              <AppText textRole="caption" className="text-foreground-muted">
                当前暂无占槽或排队中的重负载任务
              </AppText>
            ) : (
              <>
                {snapshot.active.length > 0 ? (
                  <View className="gap-2">
                    <AppText textRole="micro" className="font-t3-semibold text-foreground-muted">
                      {`当前占槽（${snapshot.active.length}）`}
                    </AppText>
                    {snapshot.active.map((item) => (
                      <Pressable
                        key={`active:${item.queueId}`}
                        accessibilityRole={canOpenThread ? "button" : undefined}
                        accessibilityLabel={`打开占槽会话 ${formatQueueItemTitle(item.title, item.threadId)}`}
                        disabled={!canOpenThread}
                        onPress={() => handleOpenThread(item.threadId)}
                        className="flex-row items-center justify-between gap-2.5 rounded-xl bg-subtle px-3 py-2.5 active:opacity-75"
                      >
                        <View className="min-w-0 flex-1 gap-0.5">
                          <View className="flex-row items-center gap-1.5">
                            <View className="size-2 shrink-0 rounded-full bg-primary" />
                            <AppText
                              textRole="caption"
                              numberOfLines={1}
                              className="shrink font-t3-medium text-foreground"
                            >
                              {formatQueueItemTitle(item.title, item.threadId)}
                            </AppText>
                          </View>
                          <AppText
                            textRole="micro"
                            numberOfLines={1}
                            className="pl-3.5 tabular-nums text-foreground-muted"
                          >
                            {`${formatQueueItemModelMeta(item.model, item.effort)} · 已运行 ${formatMobileQueueElapsed(item.startedAtMs, nowMs)}`}
                          </AppText>
                        </View>
                        {canOpenThread ? (
                          <SymbolView
                            name="chevron.right"
                            size={12}
                            tintColorClassName="accent-icon-muted"
                          />
                        ) : null}
                      </Pressable>
                    ))}
                  </View>
                ) : null}

                {snapshot.queued.length > 0 ? (
                  <View className="gap-2">
                    <AppText textRole="micro" className="font-t3-semibold text-warning-foreground">
                      {`排队等待（${snapshot.queued.length}）`}
                    </AppText>
                    {snapshot.queued.map((item) => {
                      const entryBusy = busyQueueId === item.queueId;
                      return (
                        <View
                          key={`queued:${item.queueId}`}
                          className="flex-row items-center justify-between gap-2 rounded-xl border border-warning-border bg-subtle px-3 py-2.5"
                        >
                          <Pressable
                            accessibilityRole={canOpenThread ? "button" : undefined}
                            accessibilityLabel={`打开排队会话 ${formatQueueItemTitle(item.title, item.threadId)}`}
                            disabled={!canOpenThread}
                            onPress={() => handleOpenThread(item.threadId)}
                            className="min-w-0 flex-1 gap-0.5 active:opacity-75"
                          >
                            <View className="flex-row items-center gap-1.5">
                              <View className="rounded-full bg-warning px-1.5 py-0.5">
                                <AppText
                                  textRole="micro"
                                  className="font-t3-semibold tabular-nums text-warning-foreground"
                                >
                                  #{item.position}
                                </AppText>
                              </View>
                              <AppText
                                textRole="caption"
                                numberOfLines={1}
                                className="shrink font-t3-medium text-foreground"
                              >
                                {formatQueueItemTitle(item.title, item.threadId)}
                              </AppText>
                            </View>
                            <AppText
                              textRole="micro"
                              numberOfLines={1}
                              className="tabular-nums text-foreground-muted"
                            >
                              {`${formatQueueItemModelMeta(item.model, item.effort)} · 已等 ${formatMobileQueueElapsed(item.enqueuedAtMs, nowMs)}`}
                            </AppText>
                          </Pressable>

                          <View className="shrink-0 flex-row items-center gap-1.5">
                            {item.position > 1 && !props.disabled ? (
                              <Pressable
                                accessibilityRole="button"
                                accessibilityLabel={`优先执行 ${formatQueueItemTitle(item.title, item.threadId)}`}
                                disabled={busyQueueId !== null}
                                hitSlop={6}
                                onPress={() => {
                                  void handlePrioritizeEntry(item.queueId, item.threadId);
                                }}
                                className={cn(
                                  "min-h-8 items-center justify-center rounded-lg bg-card px-2.5 py-1 active:opacity-70",
                                  busyQueueId !== null && "opacity-55",
                                )}
                              >
                                <AppText
                                  textRole="micro"
                                  className="font-t3-medium text-primary-text"
                                >
                                  优先
                                </AppText>
                              </Pressable>
                            ) : null}
                            {!props.disabled ? (
                              <Pressable
                                accessibilityRole="button"
                                accessibilityLabel={`取消排队 ${formatQueueItemTitle(item.title, item.threadId)}`}
                                disabled={busyQueueId !== null}
                                hitSlop={6}
                                onPress={() => {
                                  void handleCancelEntry(item.queueId, item.threadId);
                                }}
                                className={cn(
                                  "min-h-8 items-center justify-center rounded-lg bg-danger px-2.5 py-1 active:opacity-70",
                                  busyQueueId !== null && "opacity-55",
                                )}
                              >
                                {entryBusy ? (
                                  <AppActivityIndicator
                                    size="small"
                                    colorClassName="accent-danger-foreground"
                                  />
                                ) : (
                                  <AppText
                                    textRole="micro"
                                    className="font-t3-medium text-danger-foreground"
                                  >
                                    取消排队
                                  </AppText>
                                )}
                              </Pressable>
                            ) : null}
                          </View>
                        </View>
                      );
                    })}
                  </View>
                ) : null}
              </>
            )}
          </View>
        ) : null}
      </ListSection>

      {errorMessage ? (
        <Notice
          message={errorMessage}
          tone="danger"
          icon="exclamationmark.triangle"
          onDismiss={() => setErrorState({ key: connectionKey, message: null })}
        />
      ) : null}
    </View>
  );
}
