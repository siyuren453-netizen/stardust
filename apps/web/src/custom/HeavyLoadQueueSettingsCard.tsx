/* oxlint-disable t3code/no-hardcoded-ui-han, t3code/no-untranslated-copy -- custom heavy-load concurrency settings card carries self-contained zh-CN/en copy */
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  type EnvironmentId,
} from "@t3tools/contracts";
import { useLocale } from "gt-react";
import { ShieldCheckIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { useOptionalSettingsScope } from "../components/settings/SettingsScopeContext";
import { SettingsRow, SettingsSection } from "../components/settings/settingsLayout";
import { Badge } from "../components/ui/badge";
import { Spinner } from "../components/ui/spinner";
import { Switch } from "../components/ui/switch";
import { isChineseLocale } from "../i18n/customLocale";
import { cn } from "../lib/utils";
import { usePrimaryEnvironmentId } from "../state/environments";
import { useEnvironmentScope } from "../state/session";
import {
  DEFAULT_HEAVY_LOAD_MAX_CONCURRENT,
  EMPTY_HEAVY_LOAD_QUEUE_SNAPSHOT,
  HEAVY_LOAD_MAX_CONCURRENT_OPTIONS,
  fetchHeavyLoadQueueStatus,
  subscribeSharedHeavyLoadQueue,
  updateHeavyLoadQueueConfig,
  type HeavyLoadQueueSnapshot,
} from "./heavyLoadQueueClient";

const COPY_ZH = {
  sectionTitle: "高负载并发保护",
  enableTitle: "启用高负载并发保护",
  enableDescription:
    "限制同时运行的高负载重任务数量，修改即时生效无需重启。不限制 AGY（Antigravity）及正在运行父会话派出的子代理。",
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
} as const;

const COPY_EN = {
  sectionTitle: "Heavy-load concurrency guard",
  enableTitle: "Enable heavy-load concurrency guard",
  enableDescription:
    "Limit concurrent heavy tasks to keep the host responsive. Applies immediately. Exempts AGY (Antigravity) and subagents spawned by active parent threads.",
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

function useHeavyLoadQueueSettings(explicitEnvironmentId?: EnvironmentId | null) {
  const scope = useOptionalSettingsScope();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const environmentId =
    explicitEnvironmentId !== undefined
      ? explicitEnvironmentId
      : (scope?.environment?.environmentId ?? primaryEnvironmentId);

  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const envKey = canRead && environmentId !== null ? String(environmentId) : null;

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
    if (envKey === null || environmentId === null) {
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
  }, [envKey, environmentId]);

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

  return {
    environmentId,
    canOperate,
    snapshot: currentSnapshot,
    loading,
    saving,
    errorMessage,
    controlsDisabled,
    updateConfig,
  };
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
    </SettingsSection>
  );
}

export function HeavyLoadQueueMetricsCard({
  environmentId,
}: {
  readonly environmentId?: EnvironmentId | null | undefined;
} = {}) {
  const locale = useLocale();
  const copy = isChineseLocale(locale) ? COPY_ZH : COPY_EN;
  const controller = useHeavyLoadQueueSettings(environmentId);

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
    </section>
  );
}
