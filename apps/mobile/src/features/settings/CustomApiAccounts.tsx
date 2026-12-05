import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationReadScope,
  AuthProvidersManageScope,
  type CustomApiProtocol,
  type EnvironmentId,
  type ProviderInstanceId,
  type ProviderInstanceMutation,
  type ServerProvider,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { useGT } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { Notice } from "../../components/ui/Notice";
import { SecretTextInput } from "../../components/ui/SecretTextInput";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { Sheet } from "../../components/ui/Sheet";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { CustomApiBalancePanel } from "../../custom/CustomApiBalancePanel";
import type { CustomServerConnection } from "../../custom/customHttp";
import {
  CUSTOM_API_PROTOCOL_OPTIONS,
  DEFAULT_OLLAMA_BASE_URL,
  addManualCustomApiModel,
  bridgeCustomApiToAgent,
  clearCustomApiModels,
  createEmptyCustomApiDraft,
  filterScannedCustomApiModels,
  hasCustomApiBaseUrlChangedFromSaved,
  listCustomApiInstanceSummaries,
  normalizeCustomApiBaseUrl,
  placeholderForCustomApiProtocol,
  planCustomApiInstanceRemove,
  planCustomApiInstanceSave,
  planCustomApiInstanceToggleEnabled,
  readCustomApiInstanceDraft,
  removeCustomApiModel,
  resolveMobileCustomApiConnection,
  scanCustomApiModelsOnMobile,
  selectCustomApiModels,
  toggleCustomApiModelEntry,
  type BridgeCustomApiTarget,
  type CustomApiInstanceDraft,
  type CustomApiInstanceSummary,
  type ScannedCustomApiModel,
} from "../../custom/customApiClient";
import { m } from "../../i18n/messages";
import { cn } from "../../lib/cn";
import { serverEnvironment } from "../../state/server";
import {
  readEnvironmentScope,
  useEnvironmentScope,
  usePreparedConnection,
} from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsSection } from "./components/SettingsSection";
import type { SettingsTarget } from "./settings-environment-filter";

/* oxlint-disable t3code/no-untranslated-copy -- custom mobile third-party API configuration UI intentionally renders concise Chinese copy */

const INITIAL_VISIBLE_SCANNED_MODELS = 50;

const PROTOCOL_SEGMENT_OPTIONS = CUSTOM_API_PROTOCOL_OPTIONS.map((option) => ({
  value: option.value,
  label: option.shortLabel,
  accessibilityLabel: option.label,
}));

function useCustomApiSettingsWriter(environment: SettingsTarget) {
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    reportFailure: false,
    reportDefect: false,
  });
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
    reportDefect: false,
  });
  const pendingRef = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function commitMutation(
    providerInstanceMutation: ProviderInstanceMutation,
    options?: { readonly refreshInstanceId?: ProviderInstanceId; readonly refreshModels?: boolean },
  ): Promise<boolean> {
    if (pendingRef.current) return false;
    pendingRef.current = true;
    setPending(true);
    setError(null);

    const result = await updateSettings({
      environmentId: environment.environmentId,
      input: { patch: {}, providerInstanceMutation },
    });

    if (result._tag === "Success") {
      if (readEnvironmentScope(environment.environmentId, AuthOrchestrationReadScope)) {
        await refreshProviders({
          environmentId: environment.environmentId,
          input: {
            ...(options?.refreshInstanceId ? { instanceId: options.refreshInstanceId } : {}),
            ...(options?.refreshModels === true ? { refreshModels: true } : {}),
          },
        }).catch(() => undefined);
      }
      pendingRef.current = false;
      setPending(false);
      return true;
    }

    pendingRef.current = false;
    setPending(false);
    if (!isAtomCommandInterrupted(result)) {
      const failure = squashAtomCommandFailure(result);
      setError(
        failure instanceof Error
          ? (errorDisplayMessage(failure, m) ?? failure.message)
          : "保存第三方 API 设置失败，请重试。",
      );
    }
    return false;
  }

  return { commitMutation, pending, error, setError };
}

type EditorTarget =
  | { readonly mode: "create" }
  | { readonly mode: "edit"; readonly instanceId: ProviderInstanceId };

export function CustomApiAccountsSection({
  environment,
  providers,
  showEnvironmentLabel = false,
}: {
  readonly environment: SettingsTarget;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly showEnvironmentLabel?: boolean | undefined;
}) {
  const gt = useGT();
  const [editorTarget, setEditorTarget] = useState<EditorTarget | null>(null);
  const [busyInstanceId, setBusyInstanceId] = useState<ProviderInstanceId | null>(null);
  const { commitMutation, pending, error, setError } = useCustomApiSettingsWriter(environment);
  const prepared = usePreparedConnection(environment.environmentId);
  const canBridge = useEnvironmentScope(environment.environmentId, AuthProvidersManageScope);
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
    reportDefect: false,
  });
  const bridgePending = useRef(false);
  const [bridging, setBridging] = useState<ProviderInstanceId | null>(null);
  const [bridgeNotice, setBridgeNotice] = useState<string | null>(null);
  const connection = resolveMobileCustomApiConnection(Option.getOrNull(prepared));
  const disabled = pending || bridging !== null;

  const handleBridge = async (
    sourceInstanceId: ProviderInstanceId,
    targetDriver: BridgeCustomApiTarget,
  ) => {
    if (!canBridge || !connection || pending || bridgePending.current) return;
    bridgePending.current = true;
    setBridging(sourceInstanceId);
    setError(null);
    setBridgeNotice(null);
    // React Compiler cannot lower try/finally without catch; Promise#finally keeps this component compiled.
    const bridge = async () => {
      const result = await bridgeCustomApiToAgent({ connection, sourceInstanceId, targetDriver });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setBridgeNotice(`已接入「${result.displayName}」，共 ${result.modelCount} 个模型。`);
      if (readEnvironmentScope(environment.environmentId, AuthOrchestrationReadScope)) {
        await refreshProviders({
          environmentId: environment.environmentId,
          input: { instanceId: result.instanceId },
        }).catch(() => undefined);
      }
    };
    await bridge().finally(() => {
      bridgePending.current = false;
      setBridging(null);
    });
  };

  const summaries = listCustomApiInstanceSummaries({
    providerInstances: environment.serverConfig.settings.providerInstances,
    providers,
    policy: environment.serverConfig.managedPolicy,
  });

  const handleToggleEnabled = (summary: CustomApiInstanceSummary, nextEnabled: boolean) => {
    if (pending || summary.managedLocked) return;
    const plan = planCustomApiInstanceToggleEnabled({
      providerInstances: environment.serverConfig.settings.providerInstances,
      policy: environment.serverConfig.managedPolicy,
      instanceId: summary.instanceId,
      enabled: nextEnabled,
    });
    if (!plan.ok) {
      setError(plan.error);
      return;
    }
    setBusyInstanceId(summary.instanceId);
    void commitMutation(plan.mutation, { refreshInstanceId: summary.instanceId }).finally(() => {
      setBusyInstanceId(null);
    });
  };

  const handleDelete = (summary: CustomApiInstanceSummary) => {
    if (pending || summary.managedLocked) return;
    Dialog.alert(
      gt("Delete {name}?", { name: summary.displayName }),
      gt(
        "This custom API and its models will disappear from the model picker on {environment}. Your existing conversations will be kept.",
        { environment: environment.label },
      ),
      [
        { text: gt("Cancel"), style: "cancel" },
        {
          text: gt("Delete"),
          style: "destructive",
          onPress: () => {
            const plan = planCustomApiInstanceRemove({
              policy: environment.serverConfig.managedPolicy,
              instanceId: summary.instanceId,
            });
            if (!plan.ok) {
              setError(plan.error);
              return;
            }
            setBusyInstanceId(summary.instanceId);
            void commitMutation(plan.mutation).finally(() => {
              setBusyInstanceId(null);
            });
          },
        },
      ],
    );
  };

  const editingInstance =
    editorTarget?.mode === "edit"
      ? environment.serverConfig.settings.providerInstances[editorTarget.instanceId]
      : undefined;

  const sectionTitle = showEnvironmentLabel
    ? `第三方 API（自定义接口）· ${environment.label}`
    : "第三方 API（自定义接口）";

  return (
    <>
      <SettingsSection
        title={sectionTitle}
        titleIcon={
          <SymbolView name="cable.connector" size={14} tintColorClassName="accent-icon-muted" />
        }
        footer="支持 OpenAI 兼容、Anthropic 兼容中转站与本地 Ollama；保存后可在对话模型选择器中直接选用。"
      >
        {summaries.length === 0 ? (
          <View className="px-4 py-3.5">
            <AppText textRole="caption" className="text-foreground-muted">
              暂未配置第三方 API。点击下方「新增第三方 API」填写中转站地址与密钥即可开始使用。
            </AppText>
          </View>
        ) : (
          summaries.map((summary, index) => (
            <CustomApiInstanceRow
              key={summary.instanceId}
              environmentId={environment.environmentId}
              summary={summary}
              connection={connection}
              divider={index > 0}
              busy={
                (pending && busyInstanceId === summary.instanceId) ||
                bridging === summary.instanceId
              }
              disabled={disabled}
              canBridge={canBridge && connection !== null}
              onBridge={(driver) => void handleBridge(summary.instanceId, driver)}
              onToggleEnabled={(next) => handleToggleEnabled(summary, next)}
              onEdit={() => {
                setError(null);
                setEditorTarget({ mode: "edit", instanceId: summary.instanceId });
              }}
              onDelete={() => handleDelete(summary)}
            />
          ))
        )}

        {bridgeNotice ? (
          <View className="border-t border-border-subtle px-4 py-2.5">
            <Notice
              message={bridgeNotice}
              icon="checkmark.circle"
              onDismiss={() => setBridgeNotice(null)}
            />
          </View>
        ) : null}
        {error ? (
          <View className="border-t border-border-subtle px-4 py-2.5">
            <Notice
              message={error}
              tone="danger"
              icon="exclamationmark.triangle"
              onDismiss={() => setError(null)}
            />
          </View>
        ) : null}

        <View className="border-t border-border-subtle">
          <ListActionRow
            icon="plus"
            label="新增第三方 API"
            description="接入 OpenAI 兼容、Anthropic 兼容或本地 Ollama"
            disabled={disabled}
            onPress={() => {
              setError(null);
              setEditorTarget({ mode: "create" });
            }}
          />
        </View>
      </SettingsSection>

      {editorTarget !== null ? (
        <CustomApiEditorSheet
          key={editorTarget.mode === "edit" ? editorTarget.instanceId : "create"}
          environment={environment}
          instanceId={editorTarget.mode === "edit" ? editorTarget.instanceId : null}
          initialDraft={
            editorTarget.mode === "edit"
              ? readCustomApiInstanceDraft(editingInstance)
              : createEmptyCustomApiDraft()
          }
          onClose={() => setEditorTarget(null)}
        />
      ) : null}
    </>
  );
}

function CustomApiInstanceRow({
  environmentId,
  summary,
  connection,
  divider,
  busy,
  disabled,
  canBridge,
  onBridge,
  onToggleEnabled,
  onEdit,
  onDelete,
}: {
  readonly environmentId: EnvironmentId;
  readonly summary: CustomApiInstanceSummary;
  readonly connection: CustomServerConnection | null;
  readonly divider: boolean;
  readonly busy: boolean;
  readonly disabled: boolean;
  readonly canBridge: boolean;
  readonly onBridge: (driver: BridgeCustomApiTarget) => void;
  readonly onToggleEnabled: (enabled: boolean) => void;
  readonly onEdit: () => void;
  readonly onDelete: () => void;
}) {
  const statusLabel = summary.enabled ? "已启用" : "已停用";
  const modelLabel = summary.modelCount > 0 ? `${summary.modelCount} 个模型` : "未配置模型";

  return (
    <View className={cn("gap-2.5 px-4 py-3.5", divider && "border-t border-border-subtle")}>
      <View className="flex-row items-center gap-2.5">
        <View className="min-w-0 flex-1 gap-1">
          <View className="flex-row flex-wrap items-center gap-1.5">
            <AppText
              textRole="body"
              numberOfLines={1}
              className={cn(
                "min-w-0 shrink font-t3-semibold",
                summary.enabled ? "text-foreground" : "text-foreground-muted",
              )}
            >
              {summary.displayName}
            </AppText>
            <View className="rounded-md bg-subtle px-2 py-0.5">
              <AppText textRole="micro" className="font-t3-medium text-primary-text">
                {summary.protocolLabel}
              </AppText>
            </View>
          </View>
          <AppText textRole="caption" numberOfLines={1} className="font-mono text-foreground-muted">
            {summary.normalizedBaseUrl || "未设置接口地址"}
          </AppText>
          <AppText textRole="footnote" className="text-foreground-muted">
            {`${statusLabel} · ${modelLabel}`}
            {summary.hasSavedApiKey ? " · 已配置密钥" : ""}
          </AppText>
          {summary.statusMessage && summary.modelCount === 0 ? (
            <AppText textRole="footnote" className="text-foreground-secondary" numberOfLines={2}>
              {summary.statusMessage}
            </AppText>
          ) : null}
        </View>

        <View className="shrink-0 items-end justify-center">
          {busy ? (
            <View className="h-8 w-12 items-center justify-center">
              <AppActivityIndicator size="small" colorClassName="accent-icon" />
            </View>
          ) : (
            <ThemedSwitch
              accessibilityLabel={`${summary.enabled ? "停用" : "启用"} ${summary.displayName}`}
              value={summary.enabled}
              disabled={disabled || summary.managedLocked}
              onValueChange={onToggleEnabled}
            />
          )}
        </View>
      </View>

      <View className="flex-row flex-wrap items-center justify-end gap-2">
        <Button
          label="接入 Claude"
          tone="secondary"
          size="compact"
          disabled={disabled || !canBridge}
          onPress={() => onBridge("claudeAgent")}
        />
        <Button
          label="接入 Codex"
          tone="secondary"
          size="compact"
          disabled={disabled || !canBridge}
          onPress={() => onBridge("codex")}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`编辑 ${summary.displayName}`}
          disabled={disabled}
          onPress={onEdit}
          hitSlop={4}
          className="flex-row items-center gap-1 rounded-full border border-border-subtle bg-subtle px-3 py-1.5 active:opacity-70"
          style={{ borderWidth: StyleSheet.hairlineWidth }}
        >
          <SymbolView name="pencil" size={12} tintColorClassName="accent-icon" />
          <AppText textRole="micro" className="font-t3-medium text-foreground">
            编辑
          </AppText>
        </Pressable>

        {!summary.managedLocked ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`删除 ${summary.displayName}`}
            disabled={disabled}
            onPress={onDelete}
            hitSlop={4}
            className="flex-row items-center gap-1 rounded-full border border-border-subtle bg-subtle px-3 py-1.5 active:opacity-70"
            style={{ borderWidth: StyleSheet.hairlineWidth }}
          >
            <SymbolView name="trash" size={12} tintColorClassName="accent-danger-foreground" />
            <AppText textRole="micro" className="font-t3-medium text-danger-foreground">
              删除
            </AppText>
          </Pressable>
        ) : null}
      </View>

      <View
        className="border-t border-border-subtle pt-2.5"
        style={{ borderTopWidth: StyleSheet.hairlineWidth }}
      >
        <CustomApiBalancePanel
          environmentId={environmentId}
          connection={connection}
          queryInput={{ instanceId: summary.instanceId }}
          providerLabel={summary.displayName}
          disabled={disabled}
        />
      </View>
    </View>
  );
}

function CustomApiEditorSheet({
  environment,
  instanceId,
  initialDraft,
  onClose,
}: {
  readonly environment: SettingsTarget;
  readonly instanceId: ProviderInstanceId | null;
  readonly initialDraft: CustomApiInstanceDraft;
  readonly onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const preparedOption = usePreparedConnection(environment.environmentId);
  const connection = resolveMobileCustomApiConnection(Option.getOrNull(preparedOption));
  const {
    commitMutation,
    pending: saving,
    error: saveError,
    setError: setSaveError,
  } = useCustomApiSettingsWriter(environment);

  const [draft, setDraft] = useState<CustomApiInstanceDraft>(initialDraft);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [scanNotice, setScanNotice] = useState<string | null>(null);
  const [scannedModels, setScannedModels] = useState<ReadonlyArray<ScannedCustomApiModel>>([]);
  const [scanFilter, setScanFilter] = useState("");
  const [selectedOnly, setSelectedOnly] = useState(false);
  const [showAllScanned, setShowAllScanned] = useState(false);
  const [manualSlug, setManualSlug] = useState("");
  const [manualName, setManualName] = useState("");

  const scanControllerRef = useRef<AbortController | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- aborts any in-flight model scan HTTP request if the editor sheet unmounts
  useEffect(
    () => () => {
      scanControllerRef.current?.abort();
      scanControllerRef.current = null;
    },
    [],
  );

  const isEditing = instanceId !== null;
  const urlValidation = normalizeCustomApiBaseUrl(draft.protocol, draft.baseUrl);
  const baseUrlChangedFromSaved = hasCustomApiBaseUrlChangedFromSaved(draft);
  const selectedSlugs = new Set(draft.models.map((entry) => entry.slug));
  const filteredScannedModels = filterScannedCustomApiModels(
    scannedModels,
    scanFilter,
    selectedOnly,
    selectedSlugs,
  );
  const displayedScannedModels =
    showAllScanned || filteredScannedModels.length <= INITIAL_VISIBLE_SCANNED_MODELS
      ? filteredScannedModels
      : filteredScannedModels.slice(0, INITIAL_VISIBLE_SCANNED_MODELS);
  const selectedScannedCount = scannedModels.filter((item) => selectedSlugs.has(item.slug)).length;
  const hasFilterQuery = scanFilter.trim().length > 0;

  const handleProtocolChange = (nextProtocol: CustomApiProtocol) => {
    setDraft((current) => ({
      ...current,
      protocol: nextProtocol,
      baseUrl:
        nextProtocol === "ollama" && current.baseUrl.trim().length === 0
          ? DEFAULT_OLLAMA_BASE_URL
          : current.baseUrl,
    }));
    setScanError(null);
    setScanNotice(null);
    setSaveError(null);
  };

  const handleScanModels = async () => {
    if (scanning || saving) return;
    scanControllerRef.current?.abort();
    const controller = new AbortController();
    scanControllerRef.current = controller;

    setScanning(true);
    setScanError(null);
    setScanNotice(null);

    const outcome = await scanCustomApiModelsOnMobile({
      connection,
      draft,
      instanceId,
      signal: controller.signal,
    });

    if (scanControllerRef.current === controller) {
      scanControllerRef.current = null;
    }
    if (controller.signal.aborted) {
      setScanning(false);
      return;
    }

    setScanning(false);
    if (!outcome.ok) {
      setScanError(outcome.error);
      return;
    }

    setScannedModels(outcome.models);
    setSelectedOnly(false);
    setShowAllScanned(false);

    if (outcome.models.length === 0) {
      setScanNotice("接口未返回可用模型，你仍可在下方手动添加模型 ID。");
      return;
    }

    setScanNotice(`已扫描到 ${outcome.models.length} 个模型`);

    // On first scan when no models are configured yet, auto-select up to 20 scanned models.
    if (draft.models.length === 0) {
      setDraft((current) => ({
        ...current,
        models: selectCustomApiModels(current.models, outcome.models.slice(0, 20)),
      }));
    }
  };

  const handleAddManualModel = () => {
    const slug = manualSlug.trim();
    if (!slug) return;
    setDraft((current) => ({
      ...current,
      models: addManualCustomApiModel(current.models, slug, manualName),
    }));
    setManualSlug("");
    setManualName("");
  };

  const handleSave = () => {
    if (saving) return;
    const plan = planCustomApiInstanceSave({
      providerInstances: environment.serverConfig.settings.providerInstances,
      policy: environment.serverConfig.managedPolicy,
      instanceId,
      draft,
    });
    if (!plan.ok) {
      setSaveError(plan.error);
      return;
    }
    void commitMutation(plan.mutation, {
      refreshInstanceId: plan.instanceId,
      refreshModels: draft.models.length === 0,
    }).then((saved) => {
      if (saved) onClose();
    });
  };

  const isKeyUnchanged = draft.apiKeyMode === "unchanged" && draft.hasSavedApiKey;

  return (
    <Sheet
      title={isEditing ? "编辑第三方 API" : "新增第三方 API"}
      onClose={onClose}
      dismissDisabled={saving}
    >
      <KeyboardAvoidingView automaticOffset behavior="padding" className="flex-1">
        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          automaticallyAdjustKeyboardInsets={false}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
          contentContainerStyle={{
            paddingHorizontal: 16,
            paddingTop: 12,
            paddingBottom: Math.max(insets.bottom, 20) + 28,
            gap: 16,
          }}
        >
          <View className="gap-2">
            <AppText textRole="caption" className="font-t3-medium text-foreground-muted">
              协议类型
            </AppText>
            <SegmentedControl
              options={PROTOCOL_SEGMENT_OPTIONS}
              selected={draft.protocol}
              onSelect={handleProtocolChange}
              size="compact"
            />
          </View>

          <View className="gap-1.5">
            <AppText textRole="caption" className="font-t3-medium text-foreground-muted">
              显示名称
            </AppText>
            <AppTextInput
              accessibilityLabel="显示名称"
              value={draft.displayName}
              onChangeText={(value) => {
                setDraft((current) => ({ ...current, displayName: value }));
                setSaveError(null);
              }}
              placeholder="例如：DeepSeek / 硅基流动 / 本地 Ollama"
              editable={!saving}
              returnKeyType="next"
            />
          </View>

          <View className="gap-1.5">
            <AppText textRole="caption" className="font-t3-medium text-foreground-muted">
              接口地址（Base URL）
            </AppText>
            <AppTextInput
              accessibilityLabel="接口地址（Base URL）"
              value={draft.baseUrl}
              onChangeText={(value) => {
                setDraft((current) => ({ ...current, baseUrl: value }));
                setScanError(null);
                setSaveError(null);
              }}
              placeholder={placeholderForCustomApiProtocol(draft.protocol)}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="off"
              keyboardType="url"
              editable={!saving}
              returnKeyType="next"
            />
            {!urlValidation.ok && draft.baseUrl.trim().length > 0 ? (
              <AppText textRole="footnote" className="text-danger-foreground">
                {urlValidation.error}
              </AppText>
            ) : urlValidation.ok && urlValidation.wasNormalized ? (
              <AppText textRole="footnote" className="font-mono text-foreground-muted">
                将自动规范化为：{urlValidation.normalizedUrl}
              </AppText>
            ) : (
              <AppText textRole="footnote" className="text-foreground-muted">
                填写根地址即可，粘贴 /v1/chat/completions 或 /api/chat 也会自动规范化。
              </AppText>
            )}
          </View>

          <View className="gap-1.5">
            <View className="flex-row items-center justify-between gap-2">
              <AppText textRole="caption" className="font-t3-medium text-foreground-muted">
                API 密钥
              </AppText>
              {isKeyUnchanged ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="清除已保存的 API 密钥"
                  disabled={saving}
                  onPress={() =>
                    setDraft((current) => ({
                      ...current,
                      apiKeyInput: "",
                      apiKeyMode: "clear",
                    }))
                  }
                  hitSlop={6}
                  className="rounded-lg px-2 py-0.5 active:opacity-70"
                >
                  <AppText textRole="micro" className="font-t3-medium text-danger-foreground">
                    清除密钥
                  </AppText>
                </Pressable>
              ) : draft.hasSavedApiKey && draft.apiKeyMode === "clear" ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="恢复保留原密钥"
                  disabled={saving}
                  onPress={() =>
                    setDraft((current) => ({
                      ...current,
                      apiKeyInput: "",
                      apiKeyMode: "unchanged",
                    }))
                  }
                  hitSlop={6}
                  className="rounded-lg px-2 py-0.5 active:opacity-70"
                >
                  <AppText textRole="micro" className="font-t3-medium text-primary-text">
                    保留原密钥
                  </AppText>
                </Pressable>
              ) : null}
            </View>

            <SecretTextInput
              accessibilityLabel="API 密钥"
              value={draft.apiKeyInput}
              onChangeText={(value) => {
                setDraft((current) => ({
                  ...current,
                  apiKeyInput: value,
                  apiKeyMode:
                    value.trim().length > 0
                      ? "replace"
                      : current.hasSavedApiKey && current.apiKeyMode !== "clear"
                        ? "unchanged"
                        : current.apiKeyMode,
                }));
                setScanError(null);
                setSaveError(null);
              }}
              onSubmitEditing={() => undefined}
              editable={!saving}
              placeholder={
                isKeyUnchanged
                  ? "••••••（已保存，留空保留原密钥）"
                  : draft.protocol === "ollama"
                    ? "本机 Ollama 可留空"
                    : "输入 API Key（如 sk-...）"
              }
            />

            {isKeyUnchanged && baseUrlChangedFromSaved && draft.protocol !== "ollama" ? (
              <AppText textRole="footnote" className="text-danger-foreground">
                接口地址已变更，出于安全不会复用旧密钥，请重新输入 API 密钥。
              </AppText>
            ) : isKeyUnchanged ? (
              <AppText textRole="footnote" className="text-foreground-muted">
                {draft.existingSecretReference
                  ? "当前使用主机密钥库引用，留空保存将保留原引用。"
                  : "密钥已加密保存在主机上，留空保存将保留原密钥。"}
              </AppText>
            ) : draft.apiKeyMode === "clear" ? (
              <AppText textRole="footnote" className="text-foreground-muted">
                保存后将清空已保存的 API 密钥。
              </AppText>
            ) : null}
          </View>

          <View
            className="gap-3 rounded-2xl border border-border-subtle bg-card p-3.5"
            style={{ borderWidth: StyleSheet.hairlineWidth }}
          >
            <View className="flex-row items-center justify-between gap-2">
              <View className="min-w-0 flex-1 gap-0.5">
                <AppText textRole="body" className="font-t3-semibold text-foreground">
                  扫描可用模型
                </AppText>
                <AppText textRole="footnote" className="text-foreground-muted">
                  从接口拉取模型目录并勾选启用
                </AppText>
              </View>
              <Button
                label={scanning ? "扫描中…" : "一键扫描模型"}
                icon="arrow.clockwise"
                tone="secondary"
                size="compact"
                loading={scanning}
                disabled={saving || !connection || !urlValidation.ok}
                onPress={() => void handleScanModels()}
              />
            </View>

            {scanError ? (
              <Notice
                message={scanError}
                tone="danger"
                icon="exclamationmark.triangle"
                onDismiss={() => setScanError(null)}
              />
            ) : scanNotice ? (
              <Notice
                message={scanNotice}
                tone="default"
                icon="checkmark.circle"
                onDismiss={() => setScanNotice(null)}
              />
            ) : null}

            {scannedModels.length > 0 ? (
              <View className="gap-2.5 border-t border-border-subtle pt-3">
                <View className="flex-row items-center gap-2 rounded-xl border border-input-border bg-input px-3">
                  <SymbolView
                    name="magnifyingglass"
                    size={14}
                    tintColorClassName="accent-icon-muted"
                  />
                  <AppTextInput
                    accessibilityLabel="筛选扫描到的模型"
                    value={scanFilter}
                    onChangeText={(value) => {
                      setScanFilter(value);
                      setShowAllScanned(false);
                    }}
                    placeholder="搜索模型 ID 或名称…"
                    autoCapitalize="none"
                    autoCorrect={false}
                    className="min-w-0 flex-1 border-0 bg-transparent px-0 py-2 text-sm text-foreground"
                  />
                  {scanFilter.length > 0 ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="清空模型搜索"
                      onPress={() => setScanFilter("")}
                      hitSlop={6}
                    >
                      <SymbolView name="xmark" size={13} tintColorClassName="accent-icon-muted" />
                    </Pressable>
                  ) : null}
                </View>

                <View className="flex-row flex-wrap items-center justify-between gap-2">
                  <AppText textRole="micro" className="text-foreground-muted">
                    已选 {selectedScannedCount} / 共 {scannedModels.length} 个
                  </AppText>
                  <View className="flex-row flex-wrap items-center gap-1.5">
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => setSelectedOnly((current) => !current)}
                      className={cn(
                        "rounded-full px-2.5 py-1 active:opacity-75",
                        selectedOnly ? "bg-primary" : "bg-subtle",
                      )}
                    >
                      <AppText
                        textRole="micro"
                        className={cn(
                          "font-t3-medium",
                          selectedOnly ? "text-primary-foreground" : "text-foreground",
                        )}
                      >
                        仅看已选
                      </AppText>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() =>
                        setDraft((current) => ({
                          ...current,
                          models: selectCustomApiModels(
                            current.models,
                            hasFilterQuery ? filteredScannedModels : scannedModels,
                          ),
                        }))
                      }
                      className="rounded-full bg-subtle px-2.5 py-1 active:opacity-75"
                    >
                      <AppText textRole="micro" className="font-t3-medium text-foreground">
                        {hasFilterQuery ? "全选匹配" : "全选"}
                      </AppText>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() =>
                        setDraft((current) => ({
                          ...current,
                          models: clearCustomApiModels(
                            current.models,
                            hasFilterQuery ? filteredScannedModels : scannedModels,
                          ),
                        }))
                      }
                      className="rounded-full bg-subtle px-2.5 py-1 active:opacity-75"
                    >
                      <AppText textRole="micro" className="font-t3-medium text-foreground-muted">
                        清空勾选
                      </AppText>
                    </Pressable>
                  </View>
                </View>

                {displayedScannedModels.length === 0 ? (
                  <AppText textRole="caption" className="py-2 text-center text-foreground-muted">
                    没有符合当前筛选条件的模型。
                  </AppText>
                ) : (
                  <View className="gap-1">
                    {displayedScannedModels.map((model) => {
                      const checked = selectedSlugs.has(model.slug);
                      return (
                        <Pressable
                          key={model.slug}
                          accessibilityRole="checkbox"
                          accessibilityState={{ checked }}
                          accessibilityLabel={model.slug}
                          onPress={() =>
                            setDraft((current) => ({
                              ...current,
                              models: toggleCustomApiModelEntry(current.models, model),
                            }))
                          }
                          className={cn(
                            "flex-row items-center gap-2.5 rounded-xl px-2.5 py-2 active:opacity-75",
                            checked ? "bg-subtle" : "bg-transparent",
                          )}
                        >
                          <SymbolView
                            name={checked ? "checkmark.circle.fill" : "circle"}
                            size={18}
                            tintColorClassName={checked ? "accent-primary" : "accent-icon-muted"}
                          />
                          <View className="min-w-0 flex-1">
                            <AppText
                              textRole="caption"
                              numberOfLines={1}
                              className="font-mono text-foreground"
                            >
                              {model.slug}
                            </AppText>
                            {model.name !== model.slug ? (
                              <AppText
                                textRole="micro"
                                numberOfLines={1}
                                className="text-foreground-muted"
                              >
                                {model.name}
                              </AppText>
                            ) : null}
                          </View>
                        </Pressable>
                      );
                    })}

                    {!showAllScanned &&
                    filteredScannedModels.length > INITIAL_VISIBLE_SCANNED_MODELS ? (
                      <Pressable
                        accessibilityRole="button"
                        onPress={() => setShowAllScanned(true)}
                        className="items-center rounded-xl bg-subtle py-2 active:opacity-75"
                      >
                        <AppText textRole="micro" className="font-t3-medium text-primary-text">
                          展开剩余 {filteredScannedModels.length - INITIAL_VISIBLE_SCANNED_MODELS}{" "}
                          个模型
                        </AppText>
                      </Pressable>
                    ) : null}
                  </View>
                )}
              </View>
            ) : null}
          </View>

          <View
            className="gap-3 rounded-2xl border border-border-subtle bg-card p-3.5"
            style={{ borderWidth: StyleSheet.hairlineWidth }}
          >
            <AppText textRole="body" className="font-t3-semibold text-foreground">
              已配置模型（{draft.models.length}）
            </AppText>

            {draft.models.length === 0 ? (
              <AppText textRole="caption" className="text-foreground-muted">
                暂未选择模型。可点击上方「一键扫描模型」，或在下方手动添加模型 ID。
              </AppText>
            ) : (
              <View className="flex-row flex-wrap gap-2">
                {draft.models.map((entry) => (
                  <View
                    key={entry.slug}
                    className="max-w-full flex-row items-center gap-1.5 rounded-full border border-border-subtle bg-subtle px-3 py-1"
                    style={{ borderWidth: StyleSheet.hairlineWidth }}
                  >
                    <AppText
                      textRole="micro"
                      numberOfLines={1}
                      className="max-w-[200px] font-mono text-foreground"
                    >
                      {entry.slug}
                    </AppText>
                    {entry.name !== entry.slug ? (
                      <AppText
                        textRole="micro"
                        numberOfLines={1}
                        className="max-w-[110px] text-foreground-muted"
                      >
                        ({entry.name})
                      </AppText>
                    ) : null}
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`移除模型 ${entry.slug}`}
                      disabled={saving}
                      onPress={() =>
                        setDraft((current) => ({
                          ...current,
                          models: removeCustomApiModel(current.models, entry.slug),
                        }))
                      }
                      hitSlop={6}
                      className="rounded-full p-0.5 active:opacity-65"
                    >
                      <SymbolView name="xmark" size={12} tintColorClassName="accent-icon-muted" />
                    </Pressable>
                  </View>
                ))}
              </View>
            )}

            <View className="gap-2 border-t border-border-subtle pt-3">
              <AppText textRole="footnote" className="font-t3-medium text-foreground-muted">
                手动添加模型
              </AppText>
              <AppTextInput
                accessibilityLabel="手动模型 ID"
                value={manualSlug}
                onChangeText={setManualSlug}
                placeholder="模型 ID（例如 deepseek-reasoner）"
                autoCapitalize="none"
                autoCorrect={false}
                editable={!saving}
                onSubmitEditing={handleAddManualModel}
                returnKeyType="done"
              />
              <View className="flex-row items-center gap-2">
                <View className="min-w-0 flex-1">
                  <AppTextInput
                    accessibilityLabel="模型显示名称（可选）"
                    value={manualName}
                    onChangeText={setManualName}
                    placeholder="显示名称（可选）"
                    editable={!saving}
                    onSubmitEditing={handleAddManualModel}
                    returnKeyType="done"
                  />
                </View>
                <Button
                  label="添加"
                  icon="plus"
                  tone="secondary"
                  size="compact"
                  disabled={saving || manualSlug.trim().length === 0}
                  onPress={handleAddManualModel}
                />
              </View>
            </View>
          </View>

          <View
            className="flex-row items-center justify-between gap-3 rounded-2xl border border-border-subtle bg-card px-4 py-3"
            style={{ borderWidth: StyleSheet.hairlineWidth }}
          >
            <View className="min-w-0 flex-1 gap-0.5">
              <AppText textRole="body" className="text-foreground">
                启用该第三方 API
              </AppText>
              <AppText textRole="footnote" className="text-foreground-muted">
                停用后将暂时从对话模型选择器中隐藏
              </AppText>
            </View>
            <ThemedSwitch
              accessibilityLabel="启用该第三方 API"
              value={draft.enabled}
              disabled={saving}
              onValueChange={(next) => setDraft((current) => ({ ...current, enabled: next }))}
            />
          </View>

          {saveError ? (
            <Notice
              message={saveError}
              tone="danger"
              icon="exclamationmark.triangle"
              onDismiss={() => setSaveError(null)}
            />
          ) : null}

          <View className="flex-row items-center gap-3 pt-1">
            <View className="flex-1">
              <Button label="取消" tone="secondary" fullWidth disabled={saving} onPress={onClose} />
            </View>
            <View className="flex-1">
              <Button
                label={isEditing ? "保存更改" : "保存并启用"}
                tone="primary"
                fullWidth
                loading={saving}
                disabled={saving || !urlValidation.ok}
                onPress={handleSave}
              />
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </Sheet>
  );
}
/* oxlint-enable t3code/no-untranslated-copy */
