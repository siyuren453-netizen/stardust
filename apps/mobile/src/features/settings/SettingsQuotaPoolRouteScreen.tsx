import { formatModelChoiceLabel } from "@t3tools/shared/model";
import { formatProviderPlanName } from "@t3tools/shared/usageFormatCopy";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthSettingsWriteScope,
  DEFAULT_MODEL_FALLBACK_CHAINS,
  PROVIDER_DISPLAY_NAMES,
  ProviderInstanceId,
  isManagedSettingPath,
  isProviderDriverKind,
  type EnvironmentId,
  type ServerProvider,
  type ServerSettingsPatch,
} from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { use, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ProviderIcon } from "../../components/ProviderIcon";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Chip } from "../../components/ui/Chip";
import * as Dialog from "../../components/ui/Dialog";
import { Menu } from "../../components/ui/Menu";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import {
  CODEX_QUOTA_POOL_THRESHOLDS,
  appendFallbackItem,
  buildCodexQuotaPoolSummary,
  canRestoreModelFallbackDefault,
  collectEffectiveModelFallbackSummaries,
  collectFallbackModelCatalogOptions,
  formatCodexResetDuration,
  quotaRemainingTone,
  removeFallbackItemAt,
  reorderFallbackItems,
  resolveEffectiveModelFallbackChain,
  resolveProviderFallbackInstances,
  useCodexQuotaPoolText,
  type CodexPoolAccountStatus,
  type QuotaRemainingTone,
} from "../../custom/codexQuotaPool";
import { useNowMinuteMs } from "../../lib/clock";
import { cn } from "../../lib/cn";
import { getGlimmerDepthTokens } from "../../lib/glimmerDepthSurface";
import type { MobileThemeId, MobileThemeVariables } from "../../lib/mobileTheme";
import { formatMobileModelDisplayName } from "../../lib/modelOptions";
import { useAppearancePreferences } from "./appearance/AppearancePreferencesProvider";
import { environmentPresentations } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope, useEnvironmentsWithScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { refreshEnvironmentLimits } from "../usage/usageLimitsRefresh";
import { useSettingsEnvironmentMenu } from "./components/SettingsEnvironmentFilterHeader";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import { useSettingsEnvironmentFilter, type SettingsTarget } from "./settings-environment-filter";

export const SETTINGS_QUOTA_POOL_ROUTE_NAME = "SettingsQuotaPool";

function humanizeFallbackInstanceSegment(value: string): string {
  return value
    .replace(/([a-z])([A-Z])/gu, "$1 $2")
    .replace(/[_-]+/gu, " ")
    .trim()
    .replace(/\b\w/gu, (char) => char.toUpperCase());
}

function formatFallbackProviderInstanceId(instanceId: string): string {
  const trimmed = instanceId.trim();
  if (!trimmed) return instanceId;
  const acpMatch = /^acpRegistry[:_](.+)$/u.exec(trimmed);
  if (acpMatch?.[1]) {
    return humanizeFallbackInstanceSegment(acpMatch[1]);
  }
  const colonIndex = trimmed.indexOf(":");
  if (colonIndex > 0) {
    const prefix = trimmed.slice(0, colonIndex);
    const suffix = trimmed.slice(colonIndex + 1);
    if (isProviderDriverKind(prefix)) {
      const driverLabel = PROVIDER_DISPLAY_NAMES[prefix] ?? humanizeFallbackInstanceSegment(prefix);
      const suffixLabel = humanizeFallbackInstanceSegment(suffix);
      return suffixLabel ? `${driverLabel} · ${suffixLabel}` : driverLabel;
    }
  }
  if (isProviderDriverKind(trimmed)) {
    return PROVIDER_DISPLAY_NAMES[trimmed] ?? humanizeFallbackInstanceSegment(trimmed);
  }
  return humanizeFallbackInstanceSegment(trimmed);
}

function resolveQuotaToneColor(
  tone: QuotaRemainingTone,
  appearance: "light" | "dark",
  themeId: MobileThemeId,
  themeVariables: MobileThemeVariables,
): string {
  if (themeId === "rainy-window") {
    const tokens = getGlimmerDepthTokens(appearance);
    switch (tone) {
      case "healthy":
        return tokens.ok;
      case "warning":
        return tokens.warn;
      case "critical":
        return tokens.bad;
      default:
        return tokens.t3;
    }
  }
  switch (tone) {
    case "healthy":
      return appearance === "dark" ? "#4CC38A" : "#157A42";
    case "warning":
      return themeVariables["--color-warning-foreground"];
    case "critical":
      return themeVariables["--color-danger-foreground"];
    default:
      return themeVariables["--color-foreground-muted"];
  }
}

function QuotaProgressBar(props: {
  readonly label: string;
  readonly percent: number;
  readonly resetsInMs: number | null;
}) {
  const t = useCodexQuotaPoolText();
  const { themeAppearance, themeId, themeVariables } = useAppearancePreferences();
  const tone = quotaRemainingTone(props.percent);
  const toneColor = resolveQuotaToneColor(tone, themeAppearance, themeId, themeVariables);
  const clamped = Math.max(0, Math.min(100, props.percent));
  return (
    <View className="flex-row items-center gap-2">
      <Text numberOfLines={1} className="w-11 shrink-0 text-2xs text-foreground-muted">
        {props.label}
      </Text>
      <View className="h-1.5 min-w-0 flex-1 flex-row overflow-hidden rounded-full bg-subtle">
        <View
          className="h-full rounded-full"
          style={{ flex: clamped, backgroundColor: toneColor }}
        />
        <View style={{ flex: 100 - clamped }} />
      </View>
      <Text className="w-9 shrink-0 text-right text-2xs font-t3-semibold tabular-nums text-foreground">
        {clamped}%
      </Text>
      {props.resetsInMs !== null ? (
        <Text
          numberOfLines={1}
          className="w-16 shrink-0 text-right text-2xs tabular-nums text-foreground-muted"
        >
          {formatCodexResetDuration(props.resetsInMs, t)}
        </Text>
      ) : null}
    </View>
  );
}

function CodexPoolPreviewAccountRow(props: {
  readonly account: CodexPoolAccountStatus;
  readonly isFirst: boolean;
}) {
  const t = useCodexQuotaPoolText();
  const { themeAppearance, themeId, themeVariables } = useAppearancePreferences();
  const { account } = props;
  const unusable = !account.usable;
  const dotTone = unusable ? "unavailable" : quotaRemainingTone(account.bottleneckRemainingPercent);
  const dotColor = resolveQuotaToneColor(dotTone, themeAppearance, themeId, themeVariables);
  const statusLabel = account.authIssue
    ? t(account.authIssue)
    : account.blocked
      ? t(account.blocked)
      : !account.available
        ? t("Unavailable")
        : account.exhausted
          ? t("Exhausted")
          : account.usingCredits
            ? t("Using workspace credits")
            : !account.inPool && !account.active
              ? t("Outside pool")
              : account.windows.length === 0
                ? t("No quota data")
                : t("Ready");
  const isError = Boolean(account.authIssue || account.blocked || account.exhausted);

  return (
    <View
      className={cn(
        "gap-1.5 px-4 py-3",
        !props.isFirst && "border-t border-border-subtle",
        unusable && "opacity-60",
      )}
    >
      <View className="flex-row items-center gap-2">
        <View className="size-2 shrink-0 rounded-full" style={{ backgroundColor: dotColor }} />
        <Text numberOfLines={1} className="min-w-0 shrink text-sm font-t3-medium text-foreground">
          {account.identity.name}
        </Text>
        {account.identity.plan ? (
          <View className="rounded bg-subtle px-1.5 py-0.5">
            <Text className="text-3xs font-t3-medium text-foreground-muted">
              {formatProviderPlanName(account.identity.plan)}
            </Text>
          </View>
        ) : null}
        <View className="flex-1" />
        <Text
          className={cn(
            "text-xs font-t3-medium",
            isError
              ? "text-danger-foreground"
              : account.usable && !account.usingCredits
                ? "text-primary-text"
                : "text-foreground-muted",
          )}
        >
          {statusLabel}
        </Text>
      </View>
      {!unusable && account.windows.length > 0 ? (
        <View className="gap-1 pl-4">
          {account.windows.map((window) => (
            <QuotaProgressBar
              key={window.id}
              label={
                window.kind === "session"
                  ? t("5h")
                  : window.kind === "weekly"
                    ? t("Weekly")
                    : window.label
              }
              percent={window.remainingPercent}
              resetsInMs={window.resetsInMs}
            />
          ))}
        </View>
      ) : !unusable ? (
        <Text className="pl-4 text-xs text-foreground-muted">
          {account.needsRefresh ? t("Refresh due") : t("No quota data")}
        </Text>
      ) : null}
    </View>
  );
}

function OrderedFallbackRow(props: {
  readonly index: number;
  readonly total: number;
  readonly title: string;
  readonly badge?: string | undefined;
  readonly mono?: boolean | undefined;
  readonly disabled: boolean;
  readonly onMoveUp: () => void;
  readonly onMoveDown: () => void;
  readonly onRemove: () => void;
}) {
  const t = useCodexQuotaPoolText();
  return (
    <View className="min-h-12 flex-row items-center gap-2 border-t border-border-subtle px-4 py-2.5">
      <Text className="w-5 text-xs font-t3-medium tabular-nums text-foreground-muted">
        {props.index + 1}.
      </Text>
      <View className="min-w-0 flex-1 flex-row flex-wrap items-center gap-1.5">
        <Text
          numberOfLines={1}
          className={cn(
            "min-w-0 shrink text-sm text-foreground",
            props.mono ? "font-mono text-xs" : "font-t3-medium",
          )}
        >
          {props.title}
        </Text>
        {props.badge ? (
          <View className="rounded bg-subtle px-1.5 py-0.5">
            <Text className="text-3xs font-t3-medium text-foreground-muted">{props.badge}</Text>
          </View>
        ) : null}
      </View>
      <View className="flex-row items-center gap-1">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("Move up")}
          disabled={props.disabled || props.index === 0}
          onPress={props.onMoveUp}
          hitSlop={6}
          className={cn(
            "size-8 items-center justify-center rounded-lg bg-subtle active:opacity-70",
            (props.disabled || props.index === 0) && "opacity-35",
          )}
        >
          <SymbolView
            name="arrow.up"
            size={13}
            tintColorClassName="accent-icon"
            type="monochrome"
          />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("Move down")}
          disabled={props.disabled || props.index === props.total - 1}
          onPress={props.onMoveDown}
          hitSlop={6}
          className={cn(
            "size-8 items-center justify-center rounded-lg bg-subtle active:opacity-70",
            (props.disabled || props.index === props.total - 1) && "opacity-35",
          )}
        >
          <SymbolView
            name="arrow.down"
            size={13}
            tintColorClassName="accent-icon"
            type="monochrome"
          />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("Remove")}
          disabled={props.disabled}
          onPress={props.onRemove}
          hitSlop={6}
          className={cn(
            "size-8 items-center justify-center rounded-lg bg-subtle active:opacity-70",
            props.disabled && "opacity-35",
          )}
        >
          <SymbolView
            name="xmark"
            size={13}
            tintColorClassName="accent-danger-foreground"
            type="monochrome"
          />
        </Pressable>
      </View>
    </View>
  );
}

function EnvironmentQuotaPoolContent(props: {
  readonly target: SettingsTarget;
  readonly canWriteSettings: boolean;
}) {
  const t = useCodexQuotaPoolText();
  const nowMs = useNowMinuteMs();
  const { target, canWriteSettings } = props;
  const settings = target.serverConfig.settings;
  const providersByEnvironment = useAtomValue(environmentPresentations.providersByEnvironmentAtom);
  const providers = providersByEnvironment.get(target.environmentId) ?? [];
  const managedPolicy = target.serverConfig.managedPolicy;

  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    label: "quota pool settings update",
    reportFailure: false,
  });
  const [pendingWrites, setPendingWrites] = useState(0);
  const writeInFlight = useRef(false);
  const queuedPatch = useRef<ServerSettingsPatch | null>(null);

  const [selectedSourceModel, setSelectedSourceModel] = useState<string | null>(null);
  const [customBackupModel, setCustomBackupModel] = useState("");
  const [selectedSourceProviderId, setSelectedSourceProviderId] =
    useState<ProviderInstanceId | null>(null);

  const write = (patch: ServerSettingsPatch) => {
    if (!readEnvironmentScope(target.environmentId, AuthSettingsWriteScope)) return;
    if (writeInFlight.current) {
      queuedPatch.current = queuedPatch.current ? { ...queuedPatch.current, ...patch } : patch;
      return;
    }
    writeInFlight.current = true;
    setPendingWrites((count) => count + 1);
    void updateSettings({
      environmentId: target.environmentId,
      input: { patch },
    }).then((result) => {
      writeInFlight.current = false;
      setPendingWrites((count) => count - 1);
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        Dialog.alert(
          t("Could not save settings"),
          error instanceof Error ? error.message : String(error),
        );
      }
      const nextQueued = queuedPatch.current;
      queuedPatch.current = null;
      if (nextQueued) write(nextQueued);
    });
  };

  const isLocked = (key: string) => isManagedSettingPath(managedPolicy, key);
  const disabledBase = !canWriteSettings || pendingWrites > 0;

  const codexPoolSummary = buildCodexQuotaPoolSummary({
    providers,
    settings,
    now: nowMs,
    connected: target.connection.phase === "connected",
  });

  const currentThreshold = settings.codexQuotaPoolThreshold;
  const thresholdValues = (CODEX_QUOTA_POOL_THRESHOLDS as ReadonlyArray<number>).includes(
    currentThreshold,
  )
    ? [...CODEX_QUOTA_POOL_THRESHOLDS]
    : [...CODEX_QUOTA_POOL_THRESHOLDS, currentThreshold].sort((left, right) => left - right);

  const configuredModelChains = settings.modelFallbackChains;
  const providerModelBySlug = new Map<string, ServerProvider["models"][number]>();
  for (const provider of providers) {
    for (const model of provider.models) {
      if (!providerModelBySlug.has(model.slug)) {
        providerModelBySlug.set(model.slug, model);
      }
    }
  }
  const formatFallbackModelLabel = (slug: string) =>
    formatModelChoiceLabel(
      formatMobileModelDisplayName(slug, providerModelBySlug.get(slug)) ?? slug,
    );
  const modelCatalog = collectFallbackModelCatalogOptions(providers, configuredModelChains);
  const modelLabelBySlug = new Map(
    modelCatalog.map((option) => [option.slug, formatFallbackModelLabel(option.slug)]),
  );
  const activeModelSummaries = collectEffectiveModelFallbackSummaries(configuredModelChains);
  const activeSourceModel =
    (selectedSourceModel && modelLabelBySlug.has(selectedSourceModel)
      ? selectedSourceModel
      : null) ??
    activeModelSummaries[0]?.source ??
    modelCatalog[0]?.slug ??
    null;
  const currentModelChainState =
    activeSourceModel === null
      ? { chain: [] as ReadonlyArray<string>, isDefault: false }
      : resolveEffectiveModelFallbackChain(configuredModelChains, activeSourceModel);
  const currentModelChain = currentModelChainState.chain;
  const canRestoreDefault = canRestoreModelFallbackDefault(
    configuredModelChains,
    activeSourceModel,
  );
  const availableBackupModels = modelCatalog.filter(
    (option) => option.slug !== activeSourceModel && !currentModelChain.includes(option.slug),
  );

  const updateModelChain = (next: ReadonlyArray<string>) => {
    if (activeSourceModel === null) return;
    void Haptics.selectionAsync();
    write({
      modelFallbackChains: {
        ...configuredModelChains,
        [activeSourceModel]: [...next],
      },
    });
  };

  const addBackupModelSlug = (rawSlug: string) => {
    if (activeSourceModel === null) return;
    const next = appendFallbackItem(currentModelChain, rawSlug, activeSourceModel);
    if (next === currentModelChain) return;
    updateModelChain(next);
    setCustomBackupModel("");
  };

  const providerInstances = resolveProviderFallbackInstances(providers, settings);
  const activeSourceProvider =
    providerInstances.find((entry) => entry.instanceId === selectedSourceProviderId) ??
    providerInstances[0] ??
    null;
  const providerChain =
    activeSourceProvider === null
      ? []
      : (settings.providerFallbackChains[activeSourceProvider.instanceId] ?? []);
  const providerEntryById = new Map(
    providerInstances.map((entry) => [entry.instanceId, entry] as const),
  );
  const availableBackupProviders = providerInstances.filter(
    (entry) =>
      entry.enabled &&
      entry.instanceId !== activeSourceProvider?.instanceId &&
      !providerChain.includes(entry.instanceId),
  );

  const updateProviderChain = (next: ReadonlyArray<ProviderInstanceId>) => {
    if (activeSourceProvider === null) return;
    void Haptics.selectionAsync();
    write({
      providerFallbackChains: {
        ...settings.providerFallbackChains,
        [activeSourceProvider.instanceId]: [...next],
      },
    });
  };

  const thresholdDisabled =
    disabledBase || !settings.codexQuotaPoolEnabled || isLocked("codexQuotaPoolThreshold");
  const modelChainDisabled = disabledBase || isLocked("modelFallbackChains");
  const providerChainDisabled = disabledBase || isLocked("providerFallbackChains");

  return (
    <View className="gap-6">
      {!canWriteSettings ? (
        <View className="flex-row items-start gap-2 rounded-2xl border border-warning-border bg-warning px-3.5 py-3">
          <SymbolView
            name="exclamationmark.triangle"
            size={15}
            tintColorClassName="accent-warning-foreground"
            type="monochrome"
          />
          <View className="min-w-0 flex-1 gap-0.5">
            <Text className="text-sm font-t3-medium text-warning-foreground">
              {t("Read-only permissions")}
            </Text>
            <Text className="text-xs text-warning-foreground">
              {t(
                "This session can view {environment}''s quota pool settings but cannot modify them.",
                { environment: target.label },
              )}
            </Text>
          </View>
        </View>
      ) : null}

      {managedPolicy && managedPolicy.lockedSettings.length > 0 ? (
        <Text className="px-2 text-xs text-foreground-muted">
          {t("Managed by {organization}.", { organization: managedPolicy.organization })}
        </Text>
      ) : null}

      <SettingsSection
        title={t("Codex smart account pool")}
        footer={t(
          "Switch to another account before starting a new turn once usage reaches this limit.",
        )}
      >
        <SettingsSwitchRow
          icon="arrow.left.arrow.right"
          label={t("Codex auto-switch")}
          subtitle={t(
            "When a Codex account runs low or hits a limit, automatically switch to another pooled account with more remaining quota (including background tasks).",
          )}
          value={settings.codexQuotaPoolEnabled}
          disabled={disabledBase || isLocked("codexQuotaPoolEnabled")}
          onValueChange={(codexQuotaPoolEnabled) => {
            void Haptics.selectionAsync();
            write({ codexQuotaPoolEnabled });
          }}
        />
        <View className="gap-2.5 border-t border-border-subtle px-4 py-3.5">
          <View className="flex-row items-center justify-between gap-2">
            <Text className="text-sm font-t3-medium text-foreground">{t("Switch threshold")}</Text>
            <Text className="text-xs font-t3-medium tabular-nums text-foreground-muted">
              {currentThreshold === 100 ? `100% · ${t("When empty")}` : `${currentThreshold}%`}
            </Text>
          </View>
          <View className="flex-row flex-wrap gap-2">
            {thresholdValues.map((value) => (
              <Chip
                key={String(value)}
                label={value === 100 ? `100% (${t("When empty")})` : `${value}%`}
                selected={value === currentThreshold}
                disabled={thresholdDisabled}
                onPress={() => {
                  void Haptics.selectionAsync();
                  write({ codexQuotaPoolThreshold: value });
                }}
              />
            ))}
          </View>
        </View>
      </SettingsSection>

      <SettingsSection
        title={t("Pooled Codex accounts")}
        titleIcon={<ProviderIcon provider="codex" size={14} />}
        trailing={
          codexPoolSummary ? (
            <Text className="px-2 text-xs tabular-nums text-foreground-muted">
              {t("Can continue {canTakeOver}/{total} · Available {usable}/{totalAccounts}", {
                canTakeOver: codexPoolSummary.canTakeOverCount,
                total: codexPoolSummary.takeOverCandidateCount,
                usable: codexPoolSummary.totalUsableCount,
                totalAccounts: codexPoolSummary.totalCount,
              })}
            </Text>
          ) : null
        }
        footer={
          codexPoolSummary && codexPoolSummary.totalCount === 1
            ? t("Add at least 2 enabled Codex accounts to enable smart multi-account switching.")
            : undefined
        }
      >
        {!codexPoolSummary ? (
          <Text className="px-4 py-3.5 text-sm text-foreground-muted">
            {t("No enabled Codex accounts in this environment.")}
          </Text>
        ) : (
          <>
            {codexPoolSummary.totalCount >= 2 &&
            (codexPoolSummary.sessionRemainingPercent !== null ||
              codexPoolSummary.weeklyRemainingPercent !== null) ? (
              <View className="gap-1.5 border-b border-border-subtle bg-subtle/35 px-4 py-3">
                <Text className="text-xs font-t3-medium text-foreground-muted">
                  {t("Codex Smart Quota Pool")}
                </Text>
                {codexPoolSummary.sessionRemainingPercent !== null ? (
                  <QuotaProgressBar
                    label={t("5h")}
                    percent={codexPoolSummary.sessionRemainingPercent}
                    resetsInMs={codexPoolSummary.sessionResetsInMs}
                  />
                ) : null}
                {codexPoolSummary.weeklyRemainingPercent !== null ? (
                  <QuotaProgressBar
                    label={t("Weekly")}
                    percent={codexPoolSummary.weeklyRemainingPercent}
                    resetsInMs={codexPoolSummary.weeklyResetsInMs}
                  />
                ) : null}
              </View>
            ) : null}
            {codexPoolSummary.unknownCount > 0 ? (
              <Text className="px-4 pb-2 text-xs text-foreground-muted">
                {t("Quota unknown · {count}", { count: codexPoolSummary.unknownCount })}
              </Text>
            ) : null}
            {codexPoolSummary.accounts.map((account, index) => (
              <CodexPoolPreviewAccountRow
                key={account.instanceId}
                account={account}
                isFirst={index === 0}
              />
            ))}
          </>
        )}
      </SettingsSection>

      <SettingsSection title={t("Model fallback chains")}>
        <SettingsSwitchRow
          icon="bolt.circle"
          label={t("Auto-switch on quota or capacity limit")}
          subtitle={t(
            "Retries the current message on quota limits or model capacity errors. Capacity errors try backup models on the same account first, then backup providers.",
          )}
          value={settings.providerFallbackEnabled}
          disabled={disabledBase || isLocked("providerFallbackEnabled")}
          onValueChange={(providerFallbackEnabled) => {
            void Haptics.selectionAsync();
            write({ providerFallbackEnabled });
          }}
        />

        <View className="gap-2 border-t border-border-subtle px-4 py-3">
          <Text className="text-xs font-t3-medium text-foreground-muted">
            {t("Active fallback rules")}
          </Text>
          {activeModelSummaries.length === 0 ? (
            <Text className="text-xs text-foreground-muted">
              {t("No active model fallback rules")}
            </Text>
          ) : (
            <View className="flex-row flex-wrap gap-1.5">
              {activeModelSummaries.map((entry) => {
                const isSelected = entry.source === activeSourceModel;
                return (
                  <Pressable
                    key={entry.source}
                    accessibilityRole="button"
                    accessibilityState={{ selected: isSelected }}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setSelectedSourceModel(entry.source);
                    }}
                    className={cn(
                      "max-w-full flex-row items-center gap-1.5 rounded-xl border px-2.5 py-1.5 active:opacity-75",
                      isSelected
                        ? "border-primary bg-primary/10"
                        : "border-border-subtle bg-subtle/60",
                    )}
                    style={{ borderWidth: StyleSheet.hairlineWidth }}
                  >
                    <Text className="min-w-0 shrink text-2xs font-t3-medium text-foreground">
                      {formatFallbackModelLabel(entry.source)} →{" "}
                      {entry.targets.map(formatFallbackModelLabel).join(" → ")}
                    </Text>
                    {entry.isDefault ? (
                      <View className="shrink-0 rounded bg-subtle-strong px-1 py-0.5">
                        <Text className="text-3xs font-t3-medium text-foreground-muted">
                          {t("Default")}
                        </Text>
                      </View>
                    ) : null}
                  </Pressable>
                );
              })}
            </View>
          )}
        </View>

        {activeSourceModel !== null ? (
          <>
            <View className="gap-2 border-t border-border-subtle px-4 py-3">
              <View className="flex-row items-center justify-between gap-2">
                <Text className="text-xs font-t3-medium text-foreground-muted">
                  {t("Source model")}
                </Text>
                {canRestoreDefault ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t("Restore default")}
                    disabled={modelChainDisabled}
                    onPress={() =>
                      updateModelChain(DEFAULT_MODEL_FALLBACK_CHAINS[activeSourceModel] ?? [])
                    }
                    hitSlop={6}
                    className={cn(
                      "flex-row items-center gap-1 rounded-lg bg-subtle px-2 py-1 active:opacity-70",
                      modelChainDisabled && "opacity-45",
                    )}
                  >
                    <SymbolView
                      name="arrow.uturn.backward"
                      size={11}
                      tintColorClassName="accent-primary"
                      type="monochrome"
                    />
                    <Text className="text-2xs font-t3-medium text-primary-text">
                      {t("Restore default")}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
              <Menu
                accessibilityLabel={t("Source model")}
                title={t("Source model")}
                actions={modelCatalog.map((option) => ({
                  id: option.slug,
                  title: formatFallbackModelLabel(option.slug),
                  state: option.slug === activeSourceModel ? ("on" as const) : ("off" as const),
                }))}
                onPressAction={({ nativeEvent }) => setSelectedSourceModel(nativeEvent.event)}
              >
                <View className="min-h-11 flex-row items-center justify-between gap-2 rounded-xl border border-border-subtle bg-subtle/50 px-3 py-2">
                  <Text
                    numberOfLines={1}
                    className="min-w-0 flex-1 text-sm font-t3-medium text-foreground"
                  >
                    {modelLabelBySlug.get(activeSourceModel) ??
                      formatFallbackModelLabel(activeSourceModel)}
                  </Text>
                  <SymbolView
                    name="chevron.down"
                    size={12}
                    tintColorClassName="accent-icon-muted"
                    type="monochrome"
                  />
                </View>
              </Menu>
            </View>

            {currentModelChain.length === 0 ? (
              <Text className="border-t border-border-subtle px-4 py-3 text-xs text-foreground-muted">
                {t("No backup models configured")}
              </Text>
            ) : (
              currentModelChain.map((slug, index) => (
                <OrderedFallbackRow
                  key={slug}
                  index={index}
                  total={currentModelChain.length}
                  title={modelLabelBySlug.get(slug) ?? formatFallbackModelLabel(slug)}
                  badge={currentModelChainState.isDefault ? t("Default") : undefined}
                  disabled={modelChainDisabled}
                  onMoveUp={() =>
                    updateModelChain(reorderFallbackItems(currentModelChain, index, -1))
                  }
                  onMoveDown={() =>
                    updateModelChain(reorderFallbackItems(currentModelChain, index, 1))
                  }
                  onRemove={() => updateModelChain(removeFallbackItemAt(currentModelChain, index))}
                />
              ))
            )}

            <View className="gap-2.5 border-t border-border-subtle px-4 py-3">
              {availableBackupModels.length > 0 ? (
                <Menu
                  accessibilityLabel={t("Add from catalog")}
                  title={t("Add from catalog")}
                  actions={availableBackupModels.map((option) => ({
                    id: option.slug,
                    title: formatFallbackModelLabel(option.slug),
                  }))}
                  onPressAction={({ nativeEvent }) => addBackupModelSlug(nativeEvent.event)}
                >
                  <View
                    className={cn(
                      "min-h-10 flex-row items-center justify-between gap-2 rounded-xl border border-border-subtle bg-subtle/50 px-3 py-2",
                      modelChainDisabled && "opacity-45",
                    )}
                  >
                    <View className="flex-row items-center gap-1.5">
                      <SymbolView
                        name="plus"
                        size={13}
                        tintColorClassName="accent-primary"
                        type="monochrome"
                      />
                      <Text className="text-xs font-t3-medium text-primary-text">
                        {t("Add from catalog")}
                      </Text>
                    </View>
                    <SymbolView
                      name="chevron.down"
                      size={11}
                      tintColorClassName="accent-icon-muted"
                      type="monochrome"
                    />
                  </View>
                </Menu>
              ) : null}

              <View className="flex-row items-center gap-2">
                <View className="min-w-0 flex-1">
                  <AppTextInput
                    accessibilityLabel={t("Custom model slug (e.g. gpt-6.1-terra)")}
                    value={customBackupModel}
                    onChangeText={setCustomBackupModel}
                    placeholder={t("Custom model slug (e.g. gpt-6.1-terra)")}
                    autoCapitalize="none"
                    autoCorrect={false}
                    autoComplete="off"
                    editable={!modelChainDisabled}
                    returnKeyType="done"
                    onSubmitEditing={() => addBackupModelSlug(customBackupModel)}
                  />
                </View>
                <Button
                  label={t("Add")}
                  tone="secondary"
                  size="compact"
                  disabled={
                    modelChainDisabled ||
                    customBackupModel.trim().length === 0 ||
                    customBackupModel.trim() === activeSourceModel ||
                    currentModelChain.includes(customBackupModel.trim())
                  }
                  onPress={() => addBackupModelSlug(customBackupModel)}
                />
              </View>
            </View>
          </>
        ) : null}
      </SettingsSection>

      <SettingsSection
        title={t("Provider fallback order")}
        footer={t(
          "Set backup provider instances to try in order when the current provider runs out of quota or capacity.",
        )}
      >
        {!activeSourceProvider ? (
          <Text className="px-4 py-3.5 text-sm text-foreground-muted">
            {t("No providers available in this environment.")}
          </Text>
        ) : (
          <>
            <View className="gap-2 px-4 py-3">
              <Text className="text-xs font-t3-medium text-foreground-muted">
                {t("Source provider")}
              </Text>
              <Menu
                accessibilityLabel={t("Source provider")}
                title={t("Source provider")}
                actions={providerInstances.map((entry) => ({
                  id: entry.instanceId,
                  title:
                    entry.billingMode === "metered"
                      ? `${entry.label} · ${t("Usage-based")}`
                      : entry.label,
                  state:
                    entry.instanceId === activeSourceProvider.instanceId
                      ? ("on" as const)
                      : ("off" as const),
                }))}
                onPressAction={({ nativeEvent }) =>
                  setSelectedSourceProviderId(ProviderInstanceId.make(nativeEvent.event))
                }
              >
                <View className="min-h-11 flex-row items-center justify-between gap-2 rounded-xl border border-border-subtle bg-subtle/50 px-3 py-2">
                  <View className="min-w-0 flex-1 flex-row items-center gap-2">
                    <ProviderIcon provider={activeSourceProvider.driver} size={15} />
                    <Text
                      numberOfLines={1}
                      className="min-w-0 flex-1 text-sm font-t3-medium text-foreground"
                    >
                      {activeSourceProvider.label}
                    </Text>
                  </View>
                  <SymbolView
                    name="chevron.down"
                    size={12}
                    tintColorClassName="accent-icon-muted"
                    type="monochrome"
                  />
                </View>
              </Menu>
            </View>

            {providerChain.length === 0 ? (
              <Text className="border-t border-border-subtle px-4 py-3 text-xs text-foreground-muted">
                {t("No backup providers configured")}
              </Text>
            ) : (
              providerChain.map((instanceId, index) => {
                const entry = providerEntryById.get(instanceId);
                return (
                  <OrderedFallbackRow
                    key={instanceId}
                    index={index}
                    total={providerChain.length}
                    title={entry?.label ?? formatFallbackProviderInstanceId(instanceId)}
                    badge={entry?.billingMode === "metered" ? t("Usage-based") : undefined}
                    disabled={providerChainDisabled}
                    onMoveUp={() =>
                      updateProviderChain(reorderFallbackItems(providerChain, index, -1))
                    }
                    onMoveDown={() =>
                      updateProviderChain(reorderFallbackItems(providerChain, index, 1))
                    }
                    onRemove={() => updateProviderChain(removeFallbackItemAt(providerChain, index))}
                  />
                );
              })
            )}

            <View className="border-t border-border-subtle px-4 py-3">
              {availableBackupProviders.length > 0 ? (
                <Menu
                  accessibilityLabel={t("Add backup provider")}
                  title={t("Add backup provider")}
                  actions={availableBackupProviders.map((entry) => ({
                    id: entry.instanceId,
                    title:
                      entry.billingMode === "metered"
                        ? `${entry.label} · ${t("Usage-based")}`
                        : entry.label,
                  }))}
                  onPressAction={({ nativeEvent }) => {
                    if (providerChainDisabled) return;
                    const id = ProviderInstanceId.make(nativeEvent.event);
                    const next = appendFallbackItem(
                      providerChain,
                      id,
                      activeSourceProvider.instanceId,
                    );
                    if (next !== providerChain) updateProviderChain(next);
                  }}
                >
                  <View
                    className={cn(
                      "min-h-10 flex-row items-center justify-between gap-2 rounded-xl border border-border-subtle bg-subtle/50 px-3 py-2",
                      providerChainDisabled && "opacity-45",
                    )}
                  >
                    <View className="flex-row items-center gap-1.5">
                      <SymbolView
                        name="plus"
                        size={13}
                        tintColorClassName="accent-primary"
                        type="monochrome"
                      />
                      <Text className="text-xs font-t3-medium text-primary-text">
                        {t("Add backup provider")}
                      </Text>
                    </View>
                    <SymbolView
                      name="chevron.down"
                      size={11}
                      tintColorClassName="accent-icon-muted"
                      type="monochrome"
                    />
                  </View>
                </Menu>
              ) : (
                <Text className="text-xs text-foreground-muted">
                  {t("No providers available in this environment.")}
                </Text>
              )}
            </View>
          </>
        )}
      </SettingsSection>
    </View>
  );
}

export function SettingsQuotaPoolRouteScreen() {
  const t = useCodexQuotaPoolText();
  const registry = use(RegistryContext);
  const environmentMenu = useSettingsEnvironmentMenu();
  const { selectedTargets } = useSettingsEnvironmentFilter();
  const writableEnvironments = useEnvironmentsWithScope(selectedTargets, AuthSettingsWriteScope);
  const insets = useSafeAreaInsets();
  const [pickedEnvironmentId, setPickedEnvironmentId] = useState<EnvironmentId | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const activeTarget =
    selectedTargets.find((entry) => entry.environmentId === pickedEnvironmentId) ??
    selectedTargets[0] ??
    null;

  const handleRefresh = () => {
    if (!activeTarget || refreshing) return;
    setRefreshing(true);
    void refreshEnvironmentLimits(registry, activeTarget.environmentId).then(() => {
      setRefreshing(false);
    });
  };

  return (
    <SettingsScreen title={t("Quota pool & fallback")} menus={[environmentMenu]}>
      <ScreenScrollView
        className="flex-1"
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-5 px-4 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 24 }}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        refreshControl={
          activeTarget ? (
            <RefreshControl refreshing={refreshing} onRefresh={handleRefresh} />
          ) : undefined
        }
      >
        {selectedTargets.length > 1 ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: 8 }}
          >
            {selectedTargets.map((entry) => (
              <Chip
                key={entry.environmentId}
                icon="server.rack"
                label={entry.label}
                selected={entry.environmentId === activeTarget?.environmentId}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setPickedEnvironmentId(entry.environmentId);
                }}
              />
            ))}
          </ScrollView>
        ) : null}

        {activeTarget === null ? (
          <Text className="px-2 text-base text-foreground-muted">
            {t("Select a connected environment.")}
          </Text>
        ) : (
          <EnvironmentQuotaPoolContent
            key={activeTarget.environmentId}
            target={activeTarget}
            canWriteSettings={writableEnvironments.has(activeTarget.environmentId)}
          />
        )}
      </ScreenScrollView>
    </SettingsScreen>
  );
}
