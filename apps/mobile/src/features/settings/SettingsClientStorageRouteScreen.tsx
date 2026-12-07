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
      title: gt("Clear downloaded File Transfer files?"),
      message: gt(
        "{count, plural, one {This permanently deletes {count} downloaded file ({size}) on this device.} other {This permanently deletes {count} downloaded files ({size}) on this device.}}",
        {
          count: downloadedSummary.count,
          size: formatBytes(downloadedSummary.totalBytes),
        },
      ),
      confirmText: gt("Clear Downloads"),
      destructive: true,
      onConfirm: () => {
        setClearingDownloads(true);
        setLocalStorageNotice(null);
        void clearAllDownloadedMobileFiles()
          .then((result) => {
            setLocalStorageNotice(
              result.deletedCount > 0
                ? gt(
                    "{count, plural, one {Cleared {count} downloaded file, freeing {size}.} other {Cleared {count} downloaded files, freeing {size}.}}",
                    {
                      count: result.deletedCount,
                      size: formatBytes(result.freedBytes),
                    },
                  )
                : gt("The local downloads folder is already clean."),
            );
            refreshLocalStorageSummary();
          })
          .catch(() => {
            setLocalStorageNotice(gt("Could not clear downloaded files. Try again in a moment."));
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
      title: gt("Clear image and temporary file caches?"),
      message: gt(
        "This clears the image disk cache, temporary upload copies, chat attachment temp files, and chart preview caches. Connections, credentials, and unsent drafts stay intact.",
      ),
      confirmText: gt("Clear Caches"),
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
                ? gt("Cleared the image disk cache and {size} of temporary files.", {
                    size: formatBytes(result.freedBytes),
                  })
                : gt("Cleared the image disk cache and temporary preview files."),
            );
            refreshLocalStorageSummary();
          })
          .catch(() => {
            setLocalStorageNotice(
              gt("Could not clear image and temporary caches. Try again in a moment."),
            );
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
    title: gt("Switch host"),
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
      title={gt("Storage")}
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
          <SettingsSection title={gt("Session data")}>
            <View className="p-4">
              <Notice
                message={
                  availableTargets.length > 0
                    ? gt("Selected host is disconnected. Switch hosts in the top-right menu.")
                    : gt("Connect to a host to inspect and clean session data.")
                }
              />
            </View>
          </SettingsSection>
        )}

        <SettingsSection title={gt("Local cache")}>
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

        <SettingsSection title={gt("Local downloads & temporary caches")}>
          <SettingsActionRow
            icon="tray.and.arrow.down"
            label={gt("Clear File Transfer downloads")}
            description={
              downloadedSummary === null
                ? gt("Inspecting downloaded files…")
                : downloadedSummary.count > 0
                  ? gt(
                      "{count, plural, one {{count} file · {size}} other {{count} files · {size}}}",
                      {
                        count: downloadedSummary.count,
                        size: formatBytes(downloadedSummary.totalBytes),
                      },
                    )
                  : gt("No downloaded files")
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
              label={gt("Clear image and temporary file caches")}
              description={
                tempCacheSummary === null
                  ? gt("Inspecting temporary caches…")
                  : tempCacheSummary.totalBytes > 0
                    ? gt("{size} of temporary files, plus the image disk cache", {
                        size: formatBytes(tempCacheSummary.totalBytes),
                      })
                    : gt(
                        "Clears image disk cache, temporary upload copies, attachments, and preview caches",
                      )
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
