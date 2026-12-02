import { T, useGT } from "gt-react-native";
import * as Dialog from "../../components/ui/Dialog";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  type EnvironmentId,
  type EnvironmentMachineKind,
  resolveEnvironmentMachineKind,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { Image } from "expo-image";
import { useEffect, useMemo, useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import type { AppBarMenu } from "../../components/ui/AppBar.types";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Notice } from "../../components/ui/Notice";
import { ENVIRONMENT_MACHINE_SYMBOLS } from "../../components/EnvironmentMachineSymbol";
import {
  clearAllDownloadedMobileFiles,
  listDownloadedMobileFiles,
} from "../../custom/downloadedFiles";
import {
  clearMobileTempCaches,
  inspectMobileTempCacheSummary,
  type MobileTempCacheSummary,
} from "../../custom/localStorageCleanup";
import { SessionDataManagementSection } from "../../custom/SessionDataManagementSection";
import {
  clearClientCacheAtom,
  clientCacheSummaryAtom,
  type EnvironmentClientCacheSummary,
} from "../../state/client-cache-state";
import { useServerConfigs } from "../../state/entities";
import { useSavedRemoteConnections } from "../../state/use-remote-environment-registry";
import { ListActionRow as SettingsActionRow } from "../../components/ui/ListActionRow";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsScreen } from "./components/SettingsScreen";
import { useSettingsEnvironmentFilter } from "./settings-environment-filter";
import { formatBytes } from "../../lib/formatBytes";

/* oxlint-disable t3code/no-untranslated-copy -- Glimmer session data settings use concise Chinese copy */

async function loadLocalStorageSummary() {
  const [downloads, tempCache] = await Promise.all([
    listDownloadedMobileFiles().catch(() => ({ files: [], totalBytes: 0 })),
    inspectMobileTempCacheSummary().catch(() => ({ fileCount: 0, totalBytes: 0 })),
  ]);
  return {
    downloads: { count: downloads.files.length, totalBytes: downloads.totalBytes },
    tempCache,
  };
}

export function SettingsClientStorageRouteScreen() {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const summaryResult = useAtomValue(clientCacheSummaryAtom);
  const clearResult = useAtomValue(clearClientCacheAtom);
  const clearCache = useAtomSet(clearClientCacheAtom);
  const { savedConnectionsById } = useSavedRemoteConnections();
  const { availableTargets, selectedTargets } = useSettingsEnvironmentFilter();
  const [pickedHost, setPickedHost] = useState<EnvironmentId | null>(null);
  const [downloadedSummary, setDownloadedSummary] = useState<{
    readonly count: number;
    readonly totalBytes: number;
  } | null>(null);
  const [tempCacheSummary, setTempCacheSummary] = useState<MobileTempCacheSummary | null>(null);
  const [clearingDownloads, setClearingDownloads] = useState(false);
  const [clearingTempCache, setClearingTempCache] = useState(false);
  const [localStorageNotice, setLocalStorageNotice] = useState<string | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scans local downloaded files and temp caches on mount
  useEffect(() => {
    let cancelled = false;
    void loadLocalStorageSummary().then((summaryData) => {
      if (cancelled) return;
      setDownloadedSummary(summaryData.downloads);
      setTempCacheSummary(summaryData.tempCache);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const refreshLocalStorageSummary = () => {
    void loadLocalStorageSummary().then((summaryData) => {
      setDownloadedSummary(summaryData.downloads);
      setTempCacheSummary(summaryData.tempCache);
    });
  };

  const confirmClearDownloadedFiles = () => {
    if (!downloadedSummary || downloadedSummary.count === 0 || clearingDownloads) return;
    Dialog.confirm({
      title: "清空文件互传已下载文件？",
      message: `将删除本机保存的 ${downloadedSummary.count} 个文件（共 ${formatBytes(downloadedSummary.totalBytes)}），此操作不可撤销。`,
      confirmText: "清空已下载",
      destructive: true,
      onConfirm: () => {
        setClearingDownloads(true);
        setLocalStorageNotice(null);
        void clearAllDownloadedMobileFiles()
          .then((result) => {
            setLocalStorageNotice(
              result.deletedCount > 0
                ? `已清空 ${result.deletedCount} 个已下载文件，释放 ${formatBytes(result.freedBytes)}。`
                : "本机已下载目录已清理干净。",
            );
            refreshLocalStorageSummary();
          })
          .catch(() => {
            setLocalStorageNotice("清空已下载文件时出现异常，请稍后重试。");
          })
          .finally(() => {
            setClearingDownloads(false);
          });
      },
    });
  };

  const confirmClearTempCaches = () => {
    if (clearingTempCache) return;
    Dialog.confirm({
      title: "清理图片与临时文件缓存？",
      message:
        "将清空图片磁盘缓存、文件上传临时副本、聊天附件临时文件和图表预览缓存，不会影响连接配置、登录状态和未发送草稿。",
      confirmText: "清理缓存",
      destructive: true,
      onConfirm: () => {
        setClearingTempCache(true);
        setLocalStorageNotice(null);
        void clearMobileTempCaches({
          clearImageCache: async () => {
            await Promise.all([Image.clearDiskCache(), Image.clearMemoryCache()]);
          },
        })
          .then((result) => {
            setLocalStorageNotice(
              result.freedBytes > 0
                ? `已清理图片磁盘缓存和 ${formatBytes(result.freedBytes)} 临时文件。`
                : "已清理图片磁盘缓存和临时预览文件。",
            );
            refreshLocalStorageSummary();
          })
          .catch(() => {
            setLocalStorageNotice("清理图片与临时缓存时出现异常，请稍后重试。");
          })
          .finally(() => {
            setClearingTempCache(false);
          });
      },
    });
  };
  const host = pickedHost
    ? availableTargets.find((target) => target.environmentId === pickedHost)
    : (selectedTargets[0] ?? availableTargets[0]);
  const hostMenu: AppBarMenu = {
    title: "切换主机",
    icon: "desktopcomputer",
    items: availableTargets.map((target) => ({
      id: target.environmentId,
      title: target.label,
      subtitle: target.displayUrl ?? undefined,
      icon: ENVIRONMENT_MACHINE_SYMBOLS[resolveEnvironmentMachineKind(target.serverConfig)],
      selected: target.environmentId === host?.environmentId,
      onPress: () => setPickedHost(target.environmentId),
    })),
  };
  const serverConfigs = useServerConfigs();
  const isClearing = clearResult.waiting;
  const summary = AsyncResult.isSuccess(summaryResult) ? summaryResult.value : null;
  const environmentSummaries = useMemo(
    () =>
      [...(summary?.environments ?? [])].sort((left, right) => {
        const leftLabel = savedConnectionsById[left.environmentId]?.environmentLabel ?? "";
        const rightLabel = savedConnectionsById[right.environmentId]?.environmentLabel ?? "";
        return leftLabel.localeCompare(rightLabel);
      }),
    [savedConnectionsById, summary?.environments],
  );

  const confirmClearEnvironment = (environment: EnvironmentClientCacheSummary) => {
    const label =
      savedConnectionsById[environment.environmentId]?.environmentLabel ??
      environment.environmentId;
    Dialog.confirm({
      title: gt("Clear cache for {environment}?", { environment: label }),
      message: gt(
        "This removes offline threads, server metadata, and cached branches for this environment. The saved connection and credentials stay intact.",
      ),
      confirmText: gt("Clear Cache"),
      destructive: true,
      onConfirm: () =>
        clearCache({ type: "environment", environmentId: environment.environmentId }),
    });
  };

  const confirmClearAll = () => {
    Dialog.confirm({
      title: gt("Clear all client caches?"),
      message: gt(
        "This removes offline data for every environment. Connections, credentials, account data, and app preferences stay intact.",
      ),
      confirmText: gt("Clear All Caches"),
      destructive: true,
      onConfirm: () => clearCache({ type: "all" }),
    });
  };

  return (
    <SettingsScreen
      title="存储"
      menus={
        availableTargets.length > 1 || (!host && availableTargets.length > 0)
          ? [hostMenu]
          : undefined
      }
    >
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-5 px-4 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        {host ? (
          <SessionDataManagementSection
            key={host.environmentId}
            environmentId={host.environmentId}
            environmentLabel={host.label}
          />
        ) : (
          <SettingsSection title="会话数据管理">
            <View className="p-4">
              <Notice
                message={
                  availableTargets.length > 0
                    ? "所选主机已断开，可在右上角切换主机。"
                    : "连接主机后即可查看和清理会话数据。"
                }
              />
            </View>
          </SettingsSection>
        )}

        <SettingsSection title="本机缓存">
          {AsyncResult.isFailure(summaryResult) ? (
            <View className="items-center gap-2 px-6 py-8">
              <SymbolView
                name="exclamationmark.triangle"
                size={28}
                tintColorClassName="accent-danger-foreground"
                type="monochrome"
                weight="regular"
              />
              <Text className="text-center text-base text-foreground">
                <T>Storage unavailable</T>
              </Text>
              <Text className="text-center text-sm text-foreground-muted">
                <T>Restart the app and try again.</T>
              </Text>
            </View>
          ) : !summary ? (
            <View className="items-center gap-3 px-6 py-8">
              <AppActivityIndicator />
              <Text className="text-center text-sm text-foreground-muted">
                <T>Inspecting cached data…</T>
              </Text>
            </View>
          ) : environmentSummaries.length > 0 ? (
            environmentSummaries.map((environment, index) => (
              <CacheEnvironmentRow
                key={environment.environmentId}
                environment={environment}
                environmentLabel={
                  savedConnectionsById[environment.environmentId]?.environmentLabel ??
                  environment.environmentId
                }
                machine={resolveEnvironmentMachineKind(
                  serverConfigs.get(environment.environmentId) ?? null,
                )}
                disabled={isClearing}
                first={index === 0}
                onClear={() => confirmClearEnvironment(environment)}
              />
            ))
          ) : (
            <View className="items-center gap-2 px-6 py-8">
              <SymbolView
                name="checkmark.circle"
                size={28}
                tintColorClassName="accent-icon"
                type="monochrome"
                weight="regular"
              />
              <Text className="text-center text-base text-foreground">
                <T>No cached data</T>
              </Text>
              <Text className="text-center text-sm text-foreground-muted">
                <T>Offline cache records will appear here after environments are used.</T>
              </Text>
            </View>
          )}
        </SettingsSection>

        <SettingsSection title="本机下载与临时缓存">
          <SettingsActionRow
            icon="tray.and.arrow.down"
            label="清空文件互传已下载"
            description={
              downloadedSummary === null
                ? "正在统计本机已下载文件…"
                : downloadedSummary.count > 0
                  ? `${downloadedSummary.count} 个文件 · 共 ${formatBytes(downloadedSummary.totalBytes)}`
                  : "暂无已下载文件"
            }
            tone="danger"
            disabled={
              clearingDownloads || downloadedSummary === null || downloadedSummary.count === 0
            }
            loading={clearingDownloads}
            onPress={confirmClearDownloadedFiles}
          />
          <View className="border-t border-border">
            <SettingsActionRow
              icon="photo"
              label="清理图片与临时文件缓存"
              description={
                tempCacheSummary === null
                  ? "正在统计临时缓存…"
                  : tempCacheSummary.totalBytes > 0
                    ? `临时文件 ${formatBytes(tempCacheSummary.totalBytes)}，同时清空图片磁盘缓存`
                    : "清空图片磁盘缓存、上传临时副本、附件与图表临时预览"
              }
              tone="danger"
              disabled={clearingTempCache}
              loading={clearingTempCache}
              onPress={confirmClearTempCaches}
            />
          </View>
          {localStorageNotice ? (
            <View className="border-t border-border p-3">
              <Notice message={localStorageNotice} onDismiss={() => setLocalStorageNotice(null)} />
            </View>
          ) : null}
        </SettingsSection>

        <View className="gap-3">
          <SettingsSection title={gt("Actions")}>
            <SettingsActionRow
              icon="trash"
              label={
                summary
                  ? gt("Clear {size}", { size: formatBytes(summary.payloadBytes) })
                  : gt("Clear caches")
              }
              tone="danger"
              disabled={isClearing || !summary || summary.recordCount === 0}
              loading={isClearing}
              onPress={confirmClearAll}
            />
          </SettingsSection>
          <Text className="px-2 text-sm leading-normal text-foreground-muted">
            <T>
              Clearing caches never removes environment connections, credentials, account data, or
              appearance preferences.
            </T>
          </Text>
          {AsyncResult.isFailure(summaryResult) || AsyncResult.isFailure(clearResult) ? (
            <Text selectable className="px-2 text-sm text-danger-foreground">
              <T>Client storage is temporarily unavailable. Try again after restarting the app.</T>
            </Text>
          ) : null}
        </View>
      </ScrollView>
    </SettingsScreen>
  );
}

/* oxlint-enable t3code/no-untranslated-copy */

function CacheEnvironmentRow(props: {
  readonly environment: EnvironmentClientCacheSummary;
  readonly environmentLabel: string;
  readonly machine: EnvironmentMachineKind;
  readonly disabled: boolean;
  readonly first: boolean;
  readonly onClear: () => void;
}) {
  const gt = useGT();
  return (
    <View className={props.first ? undefined : "border-t border-border"}>
      <SettingsActionRow
        icon={ENVIRONMENT_MACHINE_SYMBOLS[props.machine]}
        label={props.environmentLabel}
        description={gt("Clear {size} of cached data", {
          size: formatBytes(props.environment.payloadBytes),
        })}
        tone="danger"
        disabled={props.disabled}
        onPress={props.onClear}
      />
    </View>
  );
}
