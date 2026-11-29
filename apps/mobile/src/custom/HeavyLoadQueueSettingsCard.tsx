/* oxlint-disable t3code/no-untranslated-copy -- custom mobile heavy-load concurrency settings card renders concise Chinese UI copy */
import type { EnvironmentId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { useEffect, useMemo, useState } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../components/ui/AppSymbol";
import { AppText } from "../components/ui/AppText";
import { ListSection } from "../components/ui/ListSection";
import { ListToggleRow } from "../components/ui/ListToggleRow";
import { Notice } from "../components/ui/Notice";
import { cn } from "../lib/cn";
import { usePreparedConnection } from "../state/session";
import {
  resolveCustomServerConnectionFromPrepared,
  type CustomServerConnection,
} from "./customHttp";
import {
  DEFAULT_MOBILE_HEAVY_LOAD_MAX_CONCURRENT,
  EMPTY_MOBILE_HEAVY_LOAD_QUEUE_SNAPSHOT,
  MOBILE_HEAVY_LOAD_MAX_CONCURRENT_OPTIONS,
  fetchMobileHeavyLoadQueueStatus,
  updateMobileHeavyLoadQueueConfig,
  type MobileHeavyLoadQueueSnapshot,
} from "./heavyLoadQueue";

export interface HeavyLoadQueueSettingsCardProps {
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly connection?: CustomServerConnection | null | undefined;
  readonly disabled?: boolean | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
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
  const [errorState, setErrorState] = useState<{
    readonly key: string | null;
    readonly message: string | null;
  }>({ key: null, message: null });

  const isConnected = resolvedConnection !== null && connectionKey !== null;
  const loaded = connectionKey !== null && snapshotState.key === connectionKey;
  const loading = isConnected && !loaded;
  const snapshot = loaded ? snapshotState.snapshot : EMPTY_MOBILE_HEAVY_LOAD_QUEUE_SNAPSHOT;
  const errorMessage =
    connectionKey !== null && errorState.key === connectionKey ? errorState.message : null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads persisted heavy-load queue config from the connected host with abort cleanup on connection change or unmount
  useEffect(() => {
    if (!resolvedConnection || connectionKey === null) {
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
  }, [connectionKey, props.fetchImpl, resolvedConnection]);

  const controlsDisabled = Boolean(props.disabled) || !isConnected || loading || saving;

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
          <AppText textRole="micro" className="px-2 tabular-nums text-foreground-muted">
            {statusLabel}
          </AppText>
        }
        footer={
          isConnected
            ? `默认最多同时运行 ${DEFAULT_MOBILE_HEAVY_LOAD_MAX_CONCURRENT} 个高负载任务，改动即时同步到电脑端。不限制 AGY（Antigravity）及正在运行父会话派出的子代理。`
            : "连接电脑主机后即可调节高负载并发保护。"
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
