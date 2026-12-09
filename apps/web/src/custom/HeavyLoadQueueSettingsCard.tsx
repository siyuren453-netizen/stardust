/* oxlint-disable t3code/no-hardcoded-ui-han, t3code/no-untranslated-copy -- custom heavy-load concurrency settings card carries self-contained zh-CN/en copy */
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  ThreadId,
  type EnvironmentId,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useLocale } from "gt-react";
import { ArrowUpRightIcon, PlayIcon, ShieldCheckIcon, XIcon } from "lucide-react";
import { use, useEffect, useState } from "react";

import { KeepAliveHiddenContext } from "../components/chat/backgroundThread";
import { useOptionalSettingsScope } from "../components/settings/SettingsScopeContext";
import { SettingsRow, SettingsSection } from "../components/settings/settingsLayout";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Spinner } from "../components/ui/spinner";
import { Switch } from "../components/ui/switch";
import { toastManager } from "../components/ui/toast";
import { isChineseLocale } from "../i18n/customLocale";
import { cn } from "../lib/utils";
import { usePrimaryEnvironmentId } from "../state/environments";
import { useEnvironmentScope } from "../state/session";
import { buildThreadRouteParams } from "../threadRoutes";
import {
  DEFAULT_HEAVY_LOAD_MAX_CONCURRENT,
  EMPTY_HEAVY_LOAD_QUEUE_SNAPSHOT,
  HEAVY_LOAD_MAX_CONCURRENT_OPTIONS,
  cancelHeavyLoadQueueEntry,
  fetchHeavyLoadQueueStatus,
  prioritizeHeavyLoadQueueEntry,
  subscribeSharedHeavyLoadQueue,
  updateHeavyLoadQueueConfig,
  type HeavyLoadQueueSnapshot,
} from "./heavyLoadQueueClient";

const COPY_ZH = {
  sectionTitle: "高负载并发保护",
  enableTitle: "启用高负载并发保护",
  enableDescription:
    "限制同时运行的高负载重任务数量，修改即时生效无需重启。不限制 Antigravity 及正在运行父会话派出的子代理。",
  limitTitle: "同时运行上限",
  limitDescription: "超出上限的新重任务自动排队（默认 {defaultLimit} 个），可随时调整。",
  limitAria: "高负载并发上限",
  enableAria: "开启或关闭高负载并发保护",
  runningSummary: "运行中 {active} / 上限 {max}",
  queuedSummary: "排队 {queued}",
  disabledBadge: "已关闭",
  disabledRunning: "已关闭 · 运行中 {active}",
  saving: "保存中…",
  loading: "读取中…",
  noPermission: "当前会话缺少修改并发保护配置的权限。",
  disconnected: "未连接到可用环境。",
  activeSectionHeading: "正在占用并发槽 ({count})",
  queuedSectionHeading: "排队等待中 ({count})",
  untitledThread: "未命名会话",
  bypassedTag: "优先直通",
  openThread: "打开会话",
  runNow: "立即执行",
  cancelQueue: "取消排队",
  cancelling: "取消中…",
  prioritizing: "提权中…",
  cancelSucceeded: "已取消该任务的排队",
  prioritizeSucceeded: "已优先放行该排队任务",
  actionFailed: "队列操作失败",
} as const;

const COPY_EN = {
  sectionTitle: "Heavy-load concurrency guard",
  enableTitle: "Enable heavy-load concurrency guard",
  enableDescription:
    "Limit concurrent heavy tasks to keep the host responsive. Applies immediately. Exempts Antigravity and subagents spawned by active parent threads.",
  limitTitle: "Concurrency limit",
  limitDescription: "Extra heavy runs queue automatically (default {defaultLimit}).",
  limitAria: "Heavy-load concurrency limit",
  enableAria: "Toggle heavy-load concurrency guard",
  runningSummary: "Running {active} / Limit {max}",
  queuedSummary: "Queued {queued}",
  disabledBadge: "Off",
  disabledRunning: "Off · Running {active}",
  saving: "Saving…",
  loading: "Loading…",
  noPermission: "This session lacks permission to change heavy-load guard settings.",
  disconnected: "No connected environment available.",
  activeSectionHeading: "Active slots ({count})",
  queuedSectionHeading: "Queued tasks ({count})",
  untitledThread: "Untitled thread",
  bypassedTag: "Prioritized",
  openThread: "Open thread",
  runNow: "Run now",
  cancelQueue: "Cancel",
  cancelling: "Cancelling…",
  prioritizing: "Starting…",
  cancelSucceeded: "Cancelled queued task",
  prioritizeSucceeded: "Prioritized queued task",
  actionFailed: "Queue action failed",
} as const;

function interpolate(template: string, values: Readonly<Record<string, string | number>>): string {
  return template.replace(/\{([A-Za-z0-9_]+)\}/g, (match, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : match,
  );
}

interface HeavyLoadQueueSettingsState {
  readonly key: string | null;
  readonly loaded: boolean;
  readonly snapshot: HeavyLoadQueueSnapshot;
}

interface HeavyLoadQueueErrorState {
  readonly key: string | null;
  readonly message: string | null;
}

function useHeavyLoadQueueSettings(explicitEnvironmentId?: EnvironmentId | null, paused = false) {
  const keepAliveHidden = use(KeepAliveHiddenContext);
  const scope = useOptionalSettingsScope();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const environmentId =
    explicitEnvironmentId !== undefined
      ? explicitEnvironmentId
      : (scope?.environment?.environmentId ?? primaryEnvironmentId);

  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const envKey = canRead && environmentId !== null ? String(environmentId) : null;
  const activeSubscription = !keepAliveHidden && !paused;

  const [state, setState] = useState<HeavyLoadQueueSettingsState>({
    key: null,
    loaded: false,
    snapshot: EMPTY_HEAVY_LOAD_QUEUE_SNAPSHOT,
  });
  const [errorState, setErrorState] = useState<HeavyLoadQueueErrorState>({
    key: null,
    message: null,
  });
  const [saving, setSaving] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to server SSE heavy-load queue snapshots and fetches persisted config for the active environment
  useEffect(() => {
    if (!activeSubscription || envKey === null || environmentId === null) {
      return;
    }
    const controller = new AbortController();
    let active = true;

    const unsubscribe = subscribeSharedHeavyLoadQueue(environmentId, (nextSnapshot) => {
      if (!active) return;
      if (nextSnapshot.version === 0 && nextSnapshot.updatedAt.length === 0) {
        return;
      }
      setState({ key: envKey, loaded: true, snapshot: nextSnapshot });
      setErrorState({ key: envKey, message: null });
    });

    void fetchHeavyLoadQueueStatus({
      environmentId,
      signal: controller.signal,
    }).then((result) => {
      if (!active || controller.signal.aborted) return;
      if (result.ok) {
        setState({ key: envKey, loaded: true, snapshot: result.snapshot });
        setErrorState({ key: envKey, message: null });
      } else {
        setState((current) =>
          current.key === envKey
            ? current
            : { key: envKey, loaded: true, snapshot: EMPTY_HEAVY_LOAD_QUEUE_SNAPSHOT },
        );
        setErrorState({ key: envKey, message: result.error });
      }
    });

    return () => {
      active = false;
      controller.abort();
      unsubscribe();
    };
  }, [activeSubscription, envKey, environmentId]);

  const currentSnapshot =
    envKey !== null && state.key === envKey ? state.snapshot : EMPTY_HEAVY_LOAD_QUEUE_SNAPSHOT;
  const loaded = envKey !== null && state.key === envKey && state.loaded;
  const loading = envKey !== null && !loaded;
  const errorMessage = envKey !== null && errorState.key === envKey ? errorState.message : null;
  const controlsDisabled = environmentId === null || !canOperate || saving || loading;

  const updateConfig = async (patch: {
    readonly enabled?: boolean | undefined;
    readonly maxConcurrent?: number | undefined;
  }) => {
    if (environmentId === null || envKey === null || !canOperate || saving) return;
    if (
      patch.enabled !== undefined &&
      patch.enabled === currentSnapshot.enabled &&
      patch.maxConcurrent === undefined
    ) {
      return;
    }
    if (
      patch.maxConcurrent !== undefined &&
      patch.maxConcurrent === currentSnapshot.maxConcurrent &&
      patch.enabled === undefined
    ) {
      return;
    }

    setSaving(true);
    setErrorState({ key: envKey, message: null });
    const result = await updateHeavyLoadQueueConfig({
      environmentId,
      ...patch,
    });
    setSaving(false);

    if (result.ok) {
      setState({ key: envKey, loaded: true, snapshot: result.snapshot });
      return;
    }
    setErrorState({ key: envKey, message: result.error });
  };

  const applySnapshot = (nextSnapshot: HeavyLoadQueueSnapshot) => {
    if (envKey === null) return;
    setState({ key: envKey, loaded: true, snapshot: nextSnapshot });
    setErrorState({ key: envKey, message: null });
  };

  return {
    environmentId,
    canOperate,
    snapshot: currentSnapshot,
    loading,
    saving,
    errorMessage,
    controlsDisabled,
    updateConfig,
    applySnapshot,
  };
}

function HeavyLoadQueueDetailsList({
  environmentId,
  snapshot,
  canOperate,
  copy,
  onSnapshotChange,
}: {
  readonly environmentId: EnvironmentId | null;
  readonly snapshot: HeavyLoadQueueSnapshot;
  readonly canOperate: boolean;
  readonly copy: typeof COPY_ZH | typeof COPY_EN;
  readonly onSnapshotChange: (snapshot: HeavyLoadQueueSnapshot) => void;
}) {
  const navigate = useNavigate();
  const [busyKey, setBusyKey] = useState<string | null>(null);

  if (snapshot.active.length === 0 && snapshot.queued.length === 0) {
    return null;
  }

  const openThread = (rawThreadId: string) => {
    if (!environmentId || !rawThreadId.trim()) return;
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams({
        environmentId,
        threadId: ThreadId.make(rawThreadId.trim()),
      }),
    });
  };

  const handlePrioritize = async (queueId: string, threadId: string) => {
    if (!environmentId || !canOperate || busyKey !== null) return;
    setBusyKey(`prioritize:${queueId}`);
    const result = await prioritizeHeavyLoadQueueEntry({
      environmentId,
      queueId,
      threadId,
    });
    setBusyKey(null);
    if (result.ok) {
      onSnapshotChange(result.snapshot);
      toastManager.add({ type: "success", title: copy.prioritizeSucceeded });
    } else {
      toastManager.add({
        type: "error",
        title: copy.actionFailed,
        description: result.error,
      });
    }
  };

  const handleCancel = async (queueId: string, threadId: string) => {
    if (!environmentId || !canOperate || busyKey !== null) return;
    setBusyKey(`cancel:${queueId}`);
    const result = await cancelHeavyLoadQueueEntry({
      environmentId,
      queueId,
      threadId,
    });
    setBusyKey(null);
    if (result.ok) {
      onSnapshotChange(result.snapshot);
      toastManager.add({ type: "success", title: copy.cancelSucceeded });
    } else {
      toastManager.add({
        type: "error",
        title: copy.actionFailed,
        description: result.error,
      });
    }
  };

  return (
    <div
      data-slot="heavy-load-queue-details"
      className="space-y-2.5 border-t border-border/60 pt-2.5 text-xs"
    >
      {snapshot.active.length > 0 ? (
        <div className="space-y-1.5">
          <div className="text-2xs font-medium text-muted-foreground">
            {interpolate(copy.activeSectionHeading, { count: snapshot.active.length })}
          </div>
          <ul className="space-y-1">
            {snapshot.active.map((item) => {
              const title = item.title.trim() || copy.untitledThread;
              const modelSummary = [item.model, item.effort].filter(Boolean).join(" · ");
              return (
                <li
                  key={item.queueId}
                  data-heavy-load-active-item={item.queueId}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/50 bg-muted/25 px-2.5 py-1.5"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <span aria-hidden="true" className="glimmer-lamp-sm shrink-0" />
                    <button
                      type="button"
                      onClick={() => openThread(item.threadId)}
                      className="inline-flex min-w-0 cursor-pointer items-center gap-1 truncate text-left font-medium text-foreground underline-offset-2 hover:text-primary hover:underline"
                    >
                      <span className="truncate">{title}</span>
                      <ArrowUpRightIcon aria-hidden="true" className="size-3 shrink-0 opacity-70" />
                    </button>
                    {item.bypassed ? (
                      <Badge size="sm" variant="info">
                        {copy.bypassedTag}
                      </Badge>
                    ) : null}
                  </div>
                  {modelSummary ? (
                    <span className="shrink-0 font-mono text-2xs text-muted-foreground">
                      {modelSummary}
                    </span>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      {snapshot.queued.length > 0 ? (
        <div className="space-y-1.5">
          <div className="text-2xs font-medium text-muted-foreground">
            {interpolate(copy.queuedSectionHeading, { count: snapshot.queued.length })}
          </div>
          <ul className="space-y-1">
            {snapshot.queued.map((item) => {
              const title = item.title.trim() || copy.untitledThread;
              const modelSummary = [item.model, item.effort].filter(Boolean).join(" · ");
              const cancelling = busyKey === `cancel:${item.queueId}`;
              const prioritizing = busyKey === `prioritize:${item.queueId}`;
              return (
                <li
                  key={item.queueId}
                  data-heavy-load-queued-item={item.queueId}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning/30 bg-warning/8 px-2.5 py-1.5"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <Badge size="sm" variant="warning">
                      <span className="font-mono tabular-nums">{`#${item.position}`}</span>
                    </Badge>
                    <button
                      type="button"
                      onClick={() => openThread(item.threadId)}
                      className="inline-flex min-w-0 cursor-pointer items-center gap-1 truncate text-left font-medium text-foreground underline-offset-2 hover:text-primary hover:underline"
                    >
                      <span className="truncate">{title}</span>
                      <ArrowUpRightIcon aria-hidden="true" className="size-3 shrink-0 opacity-70" />
                    </button>
                    {modelSummary ? (
                      <span className="hidden shrink-0 font-mono text-2xs text-muted-foreground sm:inline">
                        {modelSummary}
                      </span>
                    ) : null}
                  </div>
                  {canOperate ? (
                    <div className="flex shrink-0 items-center gap-1">
                      <Button
                        size="micro"
                        variant="outline"
                        disabled={busyKey !== null}
                        onClick={() => void handlePrioritize(item.queueId, item.threadId)}
                      >
                        <PlayIcon aria-hidden="true" />
                        <span>{prioritizing ? copy.prioritizing : copy.runNow}</span>
                      </Button>
                      <Button
                        size="micro"
                        variant="destructive-outline"
                        disabled={busyKey !== null}
                        onClick={() => void handleCancel(item.queueId, item.threadId)}
                      >
                        <XIcon aria-hidden="true" />
                        <span>{cancelling ? copy.cancelling : copy.cancelQueue}</span>
                      </Button>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

function MaxConcurrentPicker({
  value,
  enabled,
  disabled,
  ariaLabel,
  onSelect,
}: {
  readonly value: number;
  readonly enabled: boolean;
  readonly disabled: boolean;
  readonly ariaLabel: string;
  readonly onSelect: (limit: number) => void;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className={cn(
        "inline-flex items-center gap-0.5 rounded-lg border border-border bg-muted/50 p-0.5",
        !enabled && "opacity-65",
      )}
    >
      {HEAVY_LOAD_MAX_CONCURRENT_OPTIONS.map((limit) => {
        const selected = value === limit;
        return (
          <button
            key={limit}
            type="button"
            role="radio"
            aria-checked={selected}
            disabled={disabled}
            onClick={() => onSelect(limit)}
            className={cn(
              "min-w-7 cursor-pointer rounded-md px-2 py-1 text-xs font-medium tabular-nums outline-none transition-colors focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50",
              selected
                ? "bg-background text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {limit}
          </button>
        );
      })}
    </div>
  );
}

function HeavyLoadQueueStatusBadge({
  snapshot,
  loading,
  copy,
}: {
  readonly snapshot: HeavyLoadQueueSnapshot;
  readonly loading: boolean;
  readonly copy: typeof COPY_ZH | typeof COPY_EN;
}) {
  if (loading) {
    return (
      <Badge size="sm" variant="secondary">
        <Spinner size="xs" />
        <span>{copy.loading}</span>
      </Badge>
    );
  }
  const activeCount = snapshot.active.length;
  const queuedCount = snapshot.queued.length;
  if (!snapshot.enabled) {
    return (
      <Badge size="sm" variant="secondary">
        <span className="tabular-nums">
          {activeCount > 0
            ? interpolate(copy.disabledRunning, { active: activeCount })
            : copy.disabledBadge}
        </span>
      </Badge>
    );
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <Badge size="sm" variant={queuedCount > 0 ? "warning" : "secondary"}>
        <span className="tabular-nums">
          {interpolate(copy.runningSummary, {
            active: activeCount,
            max: snapshot.maxConcurrent,
          })}
        </span>
      </Badge>
      {queuedCount > 0 ? (
        <Badge size="sm" variant="warning">
          <span className="tabular-nums">
            {interpolate(copy.queuedSummary, { queued: queuedCount })}
          </span>
        </Badge>
      ) : null}
    </span>
  );
}

export function HeavyLoadQueueSettingsSection({
  environmentId,
}: {
  readonly environmentId?: EnvironmentId | null | undefined;
} = {}) {
  const locale = useLocale();
  const copy = isChineseLocale(locale) ? COPY_ZH : COPY_EN;
  const controller = useHeavyLoadQueueSettings(environmentId);

  const statusNode = controller.errorMessage ? (
    <span className="text-destructive-foreground">{controller.errorMessage}</span>
  ) : controller.saving ? (
    <span className="inline-flex items-center gap-1.5">
      <Spinner size="xs" />
      <span>{copy.saving}</span>
    </span>
  ) : controller.environmentId === null ? (
    <span>{copy.disconnected}</span>
  ) : !controller.canOperate ? (
    <span>{copy.noPermission}</span>
  ) : undefined;

  return (
    <SettingsSection
      id="heavy-load-queue"
      title={copy.sectionTitle}
      icon={<ShieldCheckIcon className="size-4 text-primary" aria-hidden="true" />}
    >
      <SettingsRow
        title={
          <span className="inline-flex flex-wrap items-center gap-2">
            <span>{copy.enableTitle}</span>
            <HeavyLoadQueueStatusBadge
              snapshot={controller.snapshot}
              loading={controller.loading}
              copy={copy}
            />
          </span>
        }
        description={copy.enableDescription}
        status={statusNode}
        control={
          <Switch
            checked={controller.snapshot.enabled}
            disabled={controller.controlsDisabled}
            aria-label={copy.enableAria}
            onCheckedChange={(checked) => {
              void controller.updateConfig({ enabled: Boolean(checked) });
            }}
          />
        }
      />

      <SettingsRow
        title={copy.limitTitle}
        description={interpolate(copy.limitDescription, {
          defaultLimit: DEFAULT_HEAVY_LOAD_MAX_CONCURRENT,
        })}
        control={
          <MaxConcurrentPicker
            value={controller.snapshot.maxConcurrent}
            enabled={controller.snapshot.enabled}
            disabled={controller.controlsDisabled}
            ariaLabel={copy.limitAria}
            onSelect={(limit) => {
              void controller.updateConfig({ maxConcurrent: limit });
            }}
          />
        }
      />

      <HeavyLoadQueueDetailsList
        environmentId={controller.environmentId}
        snapshot={controller.snapshot}
        canOperate={controller.canOperate}
        copy={copy}
        onSnapshotChange={controller.applySnapshot}
      />
    </SettingsSection>
  );
}

export function HeavyLoadQueueMetricsCard({
  environmentId,
  paused = false,
}: {
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly paused?: boolean | undefined;
} = {}) {
  const locale = useLocale();
  const copy = isChineseLocale(locale) ? COPY_ZH : COPY_EN;
  const controller = useHeavyLoadQueueSettings(environmentId, paused);

  return (
    <section
      data-heavy-load-queue-card="true"
      className="flex flex-col gap-3 rounded-xl border border-border/70 bg-card/55 p-3.5 sm:p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <ShieldCheckIcon aria-hidden="true" className="size-4 shrink-0 text-primary" />
          <h2 className="text-xs font-semibold text-foreground sm:text-sm">{copy.sectionTitle}</h2>
          <HeavyLoadQueueStatusBadge
            snapshot={controller.snapshot}
            loading={controller.loading}
            copy={copy}
          />
          {controller.saving ? (
            <span className="inline-flex items-center gap-1 text-2xs text-muted-foreground">
              <Spinner size="xs" />
              <span>{copy.saving}</span>
            </span>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <span className="text-2xs text-muted-foreground">{copy.limitTitle}</span>
            <MaxConcurrentPicker
              value={controller.snapshot.maxConcurrent}
              enabled={controller.snapshot.enabled}
              disabled={controller.controlsDisabled}
              ariaLabel={copy.limitAria}
              onSelect={(limit) => {
                void controller.updateConfig({ maxConcurrent: limit });
              }}
            />
          </div>
          <Switch
            checked={controller.snapshot.enabled}
            disabled={controller.controlsDisabled}
            aria-label={copy.enableAria}
            onCheckedChange={(checked) => {
              void controller.updateConfig({ enabled: Boolean(checked) });
            }}
          />
        </div>
      </div>

      {controller.errorMessage ? (
        <p className="text-xs text-destructive-foreground">{controller.errorMessage}</p>
      ) : null}

      <HeavyLoadQueueDetailsList
        environmentId={controller.environmentId}
        snapshot={controller.snapshot}
        canOperate={controller.canOperate}
        copy={copy}
        onSnapshotChange={controller.applySnapshot}
      />
    </section>
  );
}
