import {
  PHONE_LOCAL_ENV_ID,
  PHONE_LOCAL_PROVIDER_PROTOCOLS,
  type PhoneControlDiagnostics,
} from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { useLocale } from "gt-react-native";
import { useRef, useState, useSyncExternalStore, type ComponentRef } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Chip } from "../../components/ui/Chip";
import * as Dialog from "../../components/ui/Dialog";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import {
  getPhoneControlBridgeStatus,
  subscribePhoneControlBridgeStatus,
} from "../../custom/phoneControl/phoneControlBridge";
import { usePhoneControlCopy } from "../../custom/phoneControl/phoneControlCopy";
import {
  clearPhoneControlEmergencyStop,
  DEFAULT_IOS_TUNNEL_ADDRESS,
  DEFAULT_IOS_WDA_URL,
  getPhoneControlSettings,
  subscribePhoneControlSettings,
  updatePhoneControlSettings,
} from "../../custom/phoneControl/phoneControlSettings";
import {
  deleteLocalProvider,
  getLocalProvidersSnapshot,
  subscribeLocalProviders,
  type LocalProviderRecord,
} from "../../custom/phoneLocal/phoneLocalDb";
import { PHONE_LOCAL_PROJECT_ID } from "../../custom/phoneLocal/phoneLocalProjection";
import {
  addManualModelToEditor,
  applyPcProviderToEditor,
  applyQuickPresetToEditor,
  applyScannedModelsToEditor,
  clearSelectedModelsInEditor,
  createEmptyProviderEditor,
  createProviderEditorFromRecord,
  DEFAULT_EMPTY_PROVIDER_EDITOR,
  extractImportablePcProviders,
  filterEditorScannedModels,
  isProviderEditorOriginChanged,
  PHONE_LOCAL_PROTOCOL_LABELS,
  PHONE_LOCAL_PROTOCOL_PLACEHOLDERS,
  PHONE_LOCAL_QUICK_PRESETS,
  preparePhoneLocalChatReady,
  removeProviderEditorModel,
  resolveEditorSelectedModels,
  runProviderConnectionTest,
  runProviderModelScan,
  selectScannedModelsInEditor,
  summarizeLocalModelReadiness,
  toggleProviderEditorModel,
  updateProviderEditorBaseUrl,
  updateProviderEditorProtocol,
  verifyAndSaveLocalProvider,
  type ImportablePcProvider,
  type PhoneLocalProviderEditorState,
  type PhoneLocalQuickPreset,
  type SaveProviderBannerSummary,
} from "../../custom/phoneLocal/phoneLocalQuickSetup";
import { cn } from "../../lib/cn";
import { uuidv4 } from "../../lib/uuid";
import { useEnvironments } from "../../state/environments";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import {
  getPhoneControlDiagnosticsSnapshot,
  isPhoneLocalWorkspaceReady,
  PhoneLocalDiagnosticsCard,
  PhoneLocalReadinessCard,
  PhoneLocalSafetyCard,
  PhoneLocalStatusBanner,
  refreshPhoneControlDiagnostics,
  subscribePhoneControlDiagnostics,
  subscribePhoneLocalWorkspaceReady,
  type RefreshDiagnosticsProbeOptions,
} from "./components/PhoneLocalSetupCards";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";

const INITIAL_VISIBLE_SCANNED_MODELS = 30;

export function PhoneLocalControlRouteScreen() {
  const t = usePhoneControlCopy();
  const locale = useLocale();
  const insets = useSafeAreaInsets();
  const selectDetail = useSelectWorkspaceDetail();
  const { environments } = useEnvironments();

  const settings = useSyncExternalStore(
    subscribePhoneControlSettings,
    getPhoneControlSettings,
    getPhoneControlSettings,
  );
  const providers = useSyncExternalStore(
    subscribeLocalProviders,
    getLocalProvidersSnapshot,
    getLocalProvidersSnapshot,
  );
  const bridgeStatus = useSyncExternalStore(
    subscribePhoneControlBridgeStatus,
    getPhoneControlBridgeStatus,
    getPhoneControlBridgeStatus,
  );
  const diagnosticsState = useSyncExternalStore(
    subscribePhoneControlDiagnostics,
    getPhoneControlDiagnosticsSnapshot,
    getPhoneControlDiagnosticsSnapshot,
  );

  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const providersSectionYRef = useRef(0);
  const iosControlSectionYRef = useRef(0);
  const baseUrlInputRef = useRef<ComponentRef<typeof AppTextInput>>(null);
  const apiKeyInputRef = useRef<ComponentRef<typeof AppTextInput>>(null);
  const editorSessionRef = useRef(0);
  const startingChatRef = useRef(false);

  const [editor, setEditor] = useState<PhoneLocalProviderEditorState | null>(null);
  const [editorDismissedWhileEmpty, setEditorDismissedWhileEmpty] = useState(false);
  const [showAllScannedModels, setShowAllScannedModels] = useState(false);
  const [savingProvider, setSavingProvider] = useState(false);
  const [testingProvider, setTestingProvider] = useState(false);
  const [scanningModels, setScanningModels] = useState(false);
  const [startingChat, setStartingChat] = useState(false);
  const [editorNotice, setEditorNotice] = useState<{
    readonly tone: "ok" | "error";
    readonly text: string;
  } | null>(null);
  const [saveBanner, setSaveBanner] = useState<SaveProviderBannerSummary | null>(null);

  const [wdaDraft, setWdaDraft] = useState<string | null>(null);
  const [tunnelDraft, setTunnelDraft] = useState<string | null>(null);
  const [labelDraft, setLabelDraft] = useState<string | null>(null);

  const activeEditor =
    editor ??
    (providers.length === 0 && !editorDismissedWhileEmpty ? DEFAULT_EMPTY_PROVIDER_EDITOR : null);
  const modelReadiness = summarizeLocalModelReadiness(providers);
  const importablePcProviders = extractImportablePcProviders(
    environments.map((env) => ({
      environmentId: String(env.environmentId),
      label: env.label,
      connected: env.connection.phase === "connected",
      providerInstances: env.serverConfig?.settings.providerInstances,
    })),
    locale,
  );

  const bumpEditorSession = () => {
    editorSessionRef.current += 1;
    setSavingProvider(false);
    setTestingProvider(false);
    setScanningModels(false);
  };

  const updateEditor = (
    updater: (current: PhoneLocalProviderEditorState) => PhoneLocalProviderEditorState,
  ) => {
    setEditor((current) => {
      const base = current ?? activeEditor;
      return base ? updater(base) : null;
    });
  };

  const commitWdaUrl = (): boolean => {
    if (wdaDraft === null) return false;
    const cleaned = wdaDraft.trim() || DEFAULT_IOS_WDA_URL;
    const changed = cleaned !== settings.iosWdaUrl;
    if (changed) {
      updatePhoneControlSettings({ iosWdaUrl: cleaned });
    }
    setWdaDraft(null);
    return changed;
  };

  const commitTunnelAddress = (): boolean => {
    if (tunnelDraft === null) return false;
    const cleaned = tunnelDraft.trim() || DEFAULT_IOS_TUNNEL_ADDRESS;
    const changed = cleaned !== settings.iosTunnelAddress;
    if (changed) {
      updatePhoneControlSettings({ iosTunnelAddress: cleaned });
    }
    setTunnelDraft(null);
    return changed;
  };

  const handleScrollToIosControl = () => {
    void Haptics.selectionAsync();
    scrollRef.current?.scrollTo({
      y: Math.max(0, iosControlSectionYRef.current - 12),
      animated: true,
    });
  };

  const commitDeviceLabel = () => {
    if (labelDraft === null) return;
    const cleaned = labelDraft.trim();
    if (cleaned.length > 0) {
      updatePhoneControlSettings({ deviceLabel: cleaned });
    }
    setLabelDraft(null);
  };

  const handleStartLocalChat = async () => {
    if (startingChatRef.current) return;
    startingChatRef.current = true;
    setStartingChat(true);
    void Haptics.selectionAsync();
    await preparePhoneLocalChatReady({
      isReady: isPhoneLocalWorkspaceReady,
      subscribeReady: subscribePhoneLocalWorkspaceReady,
      timeoutMs: 400,
    });
    startingChatRef.current = false;
    setStartingChat(false);
    selectDetail({
      name: "Thread",
      params: {
        draft: {
          requestId: uuidv4(),
          environmentId: PHONE_LOCAL_ENV_ID,
          projectId: String(PHONE_LOCAL_PROJECT_ID),
          title: t("Phone Local"),
        },
      },
    });
  };

  const openAddProvider = () => {
    void Haptics.selectionAsync();
    bumpEditorSession();
    setEditorDismissedWhileEmpty(false);
    setEditorNotice(null);
    setEditor(createEmptyProviderEditor());
  };

  const handleQuickConnectModel = () => {
    void Haptics.selectionAsync();
    setEditorDismissedWhileEmpty(false);
    if (activeEditor === null) {
      bumpEditorSession();
      setEditorNotice(null);
      setEditor(createEmptyProviderEditor());
    }
    scrollRef.current?.scrollTo({
      y: Math.max(0, providersSectionYRef.current - 12),
      animated: true,
    });
  };

  const openEditProvider = (record: LocalProviderRecord) => {
    void Haptics.selectionAsync();
    bumpEditorSession();
    setEditorDismissedWhileEmpty(false);
    setShowAllScannedModels(false);
    setEditorNotice(null);
    setEditor(createProviderEditorFromRecord(record));
  };

  const applyQuickPreset = (preset: PhoneLocalQuickPreset) => {
    if (!activeEditor) return;
    void Haptics.selectionAsync();
    bumpEditorSession();
    const next = applyQuickPresetToEditor(activeEditor, preset);
    setEditor(next.editor);
    setEditorNotice(
      next.clearedApiKey
        ? {
            tone: "error",
            text: t(
              "Endpoint changed. Cleared the typed API Key to prevent cross-site leaks; please enter the key for the new endpoint.",
            ),
          }
        : null,
    );
    if (preset.id === "custom-relay") {
      baseUrlInputRef.current?.focus();
    } else if (preset.requiresApiKey) {
      apiKeyInputRef.current?.focus();
    }
  };

  const applyPcProvider = (item: ImportablePcProvider) => {
    if (!activeEditor) return;
    void Haptics.selectionAsync();
    bumpEditorSession();
    const next = applyPcProviderToEditor(activeEditor, item);
    setEditor(next.editor);
    setEditorNotice(
      next.clearedApiKey
        ? {
            tone: "error",
            text: t(
              "Endpoint changed. Cleared the typed API Key to prevent cross-site leaks; please enter the key for the new endpoint.",
            ),
          }
        : {
            tone: "ok",
            text: t("Imported from {source}. Paste your API Key and tap Verify & Save.", {
              source: item.sourceLabel,
            }),
          },
    );
    if (item.protocol !== "ollama") {
      apiKeyInputRef.current?.focus();
    }
  };

  const handleBaseUrlChange = (nextBaseUrl: string) => {
    if (!activeEditor) return;
    const next = updateProviderEditorBaseUrl(activeEditor, nextBaseUrl);
    setEditor(next.editor);
    if (next.clearedApiKey) {
      setEditorNotice({
        tone: "error",
        text: t(
          "Endpoint changed. Cleared the typed API Key to prevent cross-site leaks; please enter the key for the new endpoint.",
        ),
      });
    }
  };

  const handleProtocolChange = (protocol: (typeof PHONE_LOCAL_PROVIDER_PROTOCOLS)[number]) => {
    if (!activeEditor) return;
    void Haptics.selectionAsync();
    const next = updateProviderEditorProtocol(activeEditor, protocol);
    setEditor(next.editor);
    if (next.clearedApiKey) {
      setEditorNotice({
        tone: "error",
        text: t(
          "Endpoint changed. Cleared the typed API Key to prevent cross-site leaks; please enter the key for the new endpoint.",
        ),
      });
    }
  };

  const handleTestProvider = async () => {
    if (!activeEditor || testingProvider) return;
    const sessionId = editorSessionRef.current;
    const draftSnapshot = activeEditor;
    setTestingProvider(true);
    setEditorNotice(null);
    const notice = await runProviderConnectionTest(draftSnapshot, t);
    if (editorSessionRef.current !== sessionId) return;
    setEditorNotice(notice);
    setTestingProvider(false);
  };

  const handleScanModels = async () => {
    if (!activeEditor || scanningModels) return;
    const sessionId = editorSessionRef.current;
    const draftSnapshot = activeEditor;
    setScanningModels(true);
    setEditorNotice(null);
    const result = await runProviderModelScan(draftSnapshot, t);
    if (editorSessionRef.current !== sessionId) return;
    if (result.ok) {
      setShowAllScannedModels(false);
      updateEditor((current) => applyScannedModelsToEditor(current, result.rawModels));
      setEditorNotice({ tone: "ok", text: result.text });
    } else {
      setEditorNotice({ tone: "error", text: result.text });
    }
    setScanningModels(false);
  };

  const handleAddManualModel = () => {
    if (!activeEditor) return;
    const next = addManualModelToEditor(activeEditor);
    if (next.editor !== activeEditor) {
      void Haptics.selectionAsync();
      setEditor(next.editor);
    }
  };

  const handleVerifyAndSave = async () => {
    if (!activeEditor || savingProvider) return;
    const sessionId = editorSessionRef.current;
    const draftSnapshot = activeEditor;
    setSavingProvider(true);
    setEditorNotice(null);
    const outcome = await verifyAndSaveLocalProvider(draftSnapshot, t);
    if (editorSessionRef.current !== sessionId) return;
    if (!outcome.ok) {
      setEditorNotice({ tone: "error", text: outcome.error });
    } else {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      editorSessionRef.current += 1;
      setEditor(null);
      setEditorDismissedWhileEmpty(false);
      setEditorNotice(null);
      setSaveBanner(outcome.banner);
      scrollRef.current?.scrollTo({ y: 0, animated: true });
    }
    setSavingProvider(false);
  };

  const confirmDeleteProvider = (record: LocalProviderRecord) => {
    Dialog.confirm({
      title: t("Delete this provider?"),
      message: t(
        "The provider configuration and its saved API key will be removed from this phone.",
      ),
      confirmText: t("Delete"),
      destructive: true,
      onConfirm: () => {
        void deleteLocalProvider(record.id);
        if (editor?.id === record.id) {
          bumpEditorSession();
          setEditor(null);
          setEditorNotice(null);
        }
      },
    });
  };

  const handleRunDiagnostics = async (
    options?: Pick<RefreshDiagnosticsProbeOptions, "explicitCoreDeviceProbe" | "explicitWdaTest">,
  ): Promise<PhoneControlDiagnostics | null> => {
    void Haptics.selectionAsync();
    const nextWdaUrl =
      wdaDraft !== null ? wdaDraft.trim() || DEFAULT_IOS_WDA_URL : settings.iosWdaUrl;
    const nextTunnelAddress =
      tunnelDraft !== null
        ? tunnelDraft.trim() || DEFAULT_IOS_TUNNEL_ADDRESS
        : settings.iosTunnelAddress;
    commitWdaUrl();
    commitTunnelAddress();
    return refreshPhoneControlDiagnostics(nextWdaUrl, {
      iosTunnelAddress: nextTunnelAddress,
      ...(options?.explicitCoreDeviceProbe ? { explicitCoreDeviceProbe: true } : {}),
      ...(options?.explicitWdaTest ? { explicitWdaTest: true } : {}),
    });
  };

  const activeOriginChanged = activeEditor !== null && isProviderEditorOriginChanged(activeEditor);
  const canSubmitProvider = activeEditor !== null && activeEditor.baseUrl.trim().length > 0;
  const activeSelectedModels = activeEditor ? resolveEditorSelectedModels(activeEditor) : [];
  const activeSelectedModelSet = new Set(activeSelectedModels);
  const filteredScannedModels = activeEditor
    ? filterEditorScannedModels(activeEditor.scannedModels, activeEditor.modelSearch)
    : [];
  const displayedScannedModels = showAllScannedModels
    ? filteredScannedModels
    : filteredScannedModels.slice(0, INITIAL_VISIBLE_SCANNED_MODELS);
  const selectedScannedCount = activeEditor
    ? activeEditor.scannedModels.filter((modelId) => activeSelectedModelSet.has(modelId)).length
    : 0;

  return (
    <SettingsScreen title={t("On-Device & Phone Control")}>
      <ScrollView
        ref={scrollRef}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-5 px-4 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 28 }}
      >
        {settings.emergencyStopped ? (
          <View
            className="gap-3 rounded-2xl border border-danger-border bg-danger/10 p-4"
            style={{ borderWidth: StyleSheet.hairlineWidth }}
          >
            <View className="flex-row items-center gap-2">
              <SymbolView
                name="exclamationmark.shield"
                size={18}
                tintColorClassName="accent-danger-foreground"
                type="monochrome"
              />
              <Text className="font-t3-semibold text-sm text-danger-foreground">
                {t("Emergency Stop Active")}
              </Text>
            </View>
            <Text className="text-xs leading-relaxed text-danger-foreground">
              {t(
                "All local and remote phone-control actions are blocked immediately until resumed.",
              )}
            </Text>
            <Button
              label={t("Resume Phone Control")}
              tone="primary"
              size="compact"
              onPress={() => {
                void Haptics.selectionAsync();
                clearPhoneControlEmergencyStop();
              }}
            />
          </View>
        ) : null}

        <PhoneLocalReadinessCard
          t={t}
          settings={settings}
          bridgeStatus={bridgeStatus}
          modelReadiness={modelReadiness}
          hasAnyProviders={providers.length > 0}
          diagnostics={diagnosticsState.diagnostics}
          checkingDiagnostics={diagnosticsState.checking}
          startingChat={startingChat}
          onQuickConnectModel={handleQuickConnectModel}
          onStartLocalChat={() => void handleStartLocalChat()}
          onRecheckDiagnostics={() => void handleRunDiagnostics({ explicitCoreDeviceProbe: true })}
          onOpenIosControlSetup={handleScrollToIosControl}
        />

        {saveBanner ? (
          <PhoneLocalStatusBanner
            banner={saveBanner}
            t={t}
            startingChat={startingChat}
            onStartLocalChat={() => void handleStartLocalChat()}
            onDismiss={() => setSaveBanner(null)}
          />
        ) : null}

        <View
          onLayout={(event) => {
            providersSectionYRef.current = event.nativeEvent.layout.y;
          }}
        >
          <SettingsSection
            title={t("Direct API Providers")}
            trailing={
              activeEditor === null ? (
                <Pressable
                  accessibilityRole="button"
                  hitSlop={6}
                  onPress={openAddProvider}
                  className="flex-row items-center gap-1 px-1.5 py-0.5 active:opacity-70"
                >
                  <SymbolView
                    name="plus"
                    size={13}
                    tintColorClassName="accent-primary"
                    type="monochrome"
                  />
                  <Text className="text-xs font-t3-semibold text-primary-text">
                    {t("Add Provider")}
                  </Text>
                </Pressable>
              ) : null
            }
          >
            {providers.length === 0 && activeEditor === null ? (
              <View className="gap-2 px-4 py-4">
                <Text className="text-sm font-t3-medium text-foreground">
                  {t("No local API providers configured yet.")}
                </Text>
                <Text className="text-xs leading-relaxed text-foreground-muted">
                  {t(
                    "Add an OpenAI, Anthropic, Gemini, or Ollama endpoint to start chatting offline.",
                  )}
                </Text>
                <View className="pt-1">
                  <Button
                    label={t("Add Provider")}
                    icon="plus"
                    tone="primary"
                    size="compact"
                    onPress={openAddProvider}
                  />
                </View>
              </View>
            ) : null}

            {providers.map((record, index) => (
              <View
                key={record.id}
                className={cn("gap-2 px-4 py-3", index > 0 && "border-t border-border-subtle")}
              >
                <View className="flex-row items-center justify-between gap-2">
                  <View className="min-w-0 flex-1 gap-0.5">
                    <View className="flex-row flex-wrap items-center gap-1.5">
                      <Text
                        numberOfLines={1}
                        className="min-w-0 shrink text-sm font-t3-semibold text-foreground"
                      >
                        {record.name}
                      </Text>
                      <View className="rounded bg-subtle px-1.5 py-0.5">
                        <Text className="text-3xs font-t3-medium text-foreground-muted">
                          {t(PHONE_LOCAL_PROTOCOL_LABELS[record.protocol])}
                        </Text>
                      </View>
                      <View className="rounded bg-subtle px-1.5 py-0.5">
                        <Text className="text-3xs font-t3-medium text-foreground-muted">
                          {record.hasApiKey ? t("Key Saved") : t("No Key")}
                        </Text>
                      </View>
                    </View>
                    <Text numberOfLines={1} className="font-mono text-2xs text-foreground-muted">
                      {record.baseUrl}
                    </Text>
                    <Text className="text-2xs text-foreground-muted">
                      {t("{count} models", { count: record.models.length })} ·{" "}
                      {record.enabled ? t("Enabled") : t("Disabled")}
                    </Text>
                  </View>

                  <View className="flex-row items-center gap-1.5">
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={t("Edit")}
                      hitSlop={6}
                      onPress={() => openEditProvider(record)}
                      className="size-8 items-center justify-center rounded-lg bg-subtle active:opacity-70"
                    >
                      <SymbolView
                        name="pencil"
                        size={14}
                        tintColorClassName="accent-icon"
                        type="monochrome"
                      />
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={t("Delete")}
                      hitSlop={6}
                      onPress={() => confirmDeleteProvider(record)}
                      className="size-8 items-center justify-center rounded-lg bg-subtle active:opacity-70"
                    >
                      <SymbolView
                        name="trash"
                        size={14}
                        tintColorClassName="accent-danger-foreground"
                        type="monochrome"
                      />
                    </Pressable>
                  </View>
                </View>
              </View>
            ))}

            {activeEditor !== null ? (
              <View
                className={cn(
                  "gap-3.5 px-4 py-4",
                  providers.length > 0 && "border-t border-border-subtle",
                )}
              >
                <Text className="font-t3-semibold text-sm text-foreground">
                  {activeEditor.id ? t("Edit Provider") : t("Add Provider")}
                </Text>

                {importablePcProviders.length > 0 ? (
                  <View className="gap-2 rounded-2xl bg-subtle/60 p-3">
                    <View className="flex-row items-center gap-1.5">
                      <SymbolView
                        name="bolt.circle"
                        size={15}
                        tintColorClassName="accent-primary"
                        type="monochrome"
                      />
                      <Text className="text-xs font-t3-semibold text-foreground">
                        {t("One-Tap Import from Connected PC")}
                      </Text>
                    </View>
                    <Text className="text-2xs text-foreground-muted">
                      {t("Auto-fills endpoint and models; just paste your API Key.")}
                    </Text>
                    <View className="flex-row flex-wrap gap-1.5 pt-0.5">
                      {importablePcProviders.map((item) => (
                        <Chip
                          key={item.id}
                          icon="tray.and.arrow.down"
                          label={`${item.name} · ${item.sourceLabel}`}
                          selected={activeEditor.selectedPcSourceId === item.id}
                          size="small"
                          onPress={() => applyPcProvider(item)}
                        />
                      ))}
                    </View>
                  </View>
                ) : null}

                {activeEditor.compatibilityNote ? (
                  <View
                    className="flex-row items-start gap-2 rounded-xl border border-warning-border bg-warning px-3 py-2.5"
                    style={{ borderWidth: StyleSheet.hairlineWidth }}
                  >
                    <View className="pt-0.5">
                      <SymbolView
                        name="exclamationmark.triangle"
                        size={14}
                        tintColorClassName="accent-warning-foreground"
                        type="monochrome"
                      />
                    </View>
                    <Text className="min-w-0 flex-1 text-2xs leading-relaxed text-warning-foreground">
                      {activeEditor.compatibilityNote}
                    </Text>
                  </View>
                ) : null}

                <View className="gap-1.5">
                  <Text className="text-xs font-t3-medium text-foreground-muted">
                    {t("Popular Presets")}
                  </Text>
                  <View className="flex-row flex-wrap gap-1.5">
                    {PHONE_LOCAL_QUICK_PRESETS.map((preset) => (
                      <Chip
                        key={preset.id}
                        label={t(preset.copyKey)}
                        selected={activeEditor.selectedPresetId === preset.id}
                        size="small"
                        onPress={() => applyQuickPreset(preset)}
                      />
                    ))}
                  </View>
                </View>

                <View className="gap-1.5">
                  <Text className="text-xs font-t3-medium text-foreground-muted">
                    {t("Protocol")}
                  </Text>
                  <View className="flex-row flex-wrap gap-1.5">
                    {PHONE_LOCAL_PROVIDER_PROTOCOLS.map((protocol) => (
                      <Chip
                        key={protocol}
                        label={t(PHONE_LOCAL_PROTOCOL_LABELS[protocol])}
                        selected={activeEditor.protocol === protocol}
                        size="small"
                        onPress={() => handleProtocolChange(protocol)}
                      />
                    ))}
                  </View>
                </View>

                <View className="gap-1">
                  <Text className="text-xs font-t3-medium text-foreground-muted">
                    {t("Provider Name")}
                  </Text>
                  <AppTextInput
                    value={activeEditor.name}
                    onChangeText={(name) => updateEditor((current) => ({ ...current, name }))}
                    placeholder={t(PHONE_LOCAL_PROTOCOL_LABELS[activeEditor.protocol])}
                    className="min-h-10 rounded-xl border border-border-subtle bg-subtle/50 px-3 py-2 text-sm text-foreground"
                  />
                </View>

                <View className="gap-1">
                  <Text className="text-xs font-t3-medium text-foreground-muted">
                    {t("Base URL")}
                  </Text>
                  <AppTextInput
                    ref={baseUrlInputRef}
                    value={activeEditor.baseUrl}
                    onChangeText={handleBaseUrlChange}
                    autoCapitalize="none"
                    autoCorrect={false}
                    keyboardType="url"
                    placeholder={PHONE_LOCAL_PROTOCOL_PLACEHOLDERS[activeEditor.protocol]}
                    className="min-h-10 rounded-xl border border-border-subtle bg-subtle/50 px-3 py-2 font-mono text-xs text-foreground"
                  />
                </View>

                <View className="gap-1">
                  <Text className="text-xs font-t3-medium text-foreground-muted">
                    {t("API Key (stored in device keychain)")}
                  </Text>
                  <AppTextInput
                    ref={apiKeyInputRef}
                    value={activeEditor.apiKey}
                    onChangeText={(apiKey) => updateEditor((current) => ({ ...current, apiKey }))}
                    autoCapitalize="none"
                    autoCorrect={false}
                    secureTextEntry
                    placeholder={
                      activeOriginChanged
                        ? t("Re-enter API Key after changing domain")
                        : activeEditor.hasExistingKey
                          ? t("Saved in Keychain (leave blank to keep)")
                          : activeEditor.protocol === "ollama"
                            ? t("Optional for local Ollama")
                            : "sk-..."
                    }
                    className="min-h-10 rounded-xl border border-border-subtle bg-subtle/50 px-3 py-2 font-mono text-xs text-foreground"
                  />
                  {activeOriginChanged ? (
                    <Text className="text-2xs leading-relaxed text-danger-foreground">
                      {t("Base URL domain changed. Re-enter API Key for security.")}
                    </Text>
                  ) : null}
                </View>

                <View
                  className="gap-3 rounded-2xl border border-border-subtle bg-subtle/35 p-3"
                  style={{ borderWidth: StyleSheet.hairlineWidth }}
                >
                  <View className="flex-row items-center justify-between gap-2">
                    <View className="min-w-0 flex-1 gap-0.5">
                      <Text className="text-xs font-t3-semibold text-foreground">
                        {t("Selected models ({count})", { count: activeSelectedModels.length })}
                      </Text>
                    </View>
                    <Button
                      label={scanningModels ? t("Fetching…") : t("Fetch Models")}
                      icon="arrow.clockwise"
                      tone="secondary"
                      size="compact"
                      loading={scanningModels}
                      disabled={!canSubmitProvider || savingProvider}
                      onPress={() => void handleScanModels()}
                    />
                  </View>

                  {activeSelectedModels.length === 0 ? (
                    <Text className="text-2xs leading-relaxed text-foreground-muted">
                      {t("No models selected yet. Tap Fetch Models above or add a model ID below.")}
                    </Text>
                  ) : (
                    <View className="flex-row flex-wrap gap-1.5">
                      {activeSelectedModels.map((modelId) => (
                        <View
                          key={modelId}
                          className="max-w-full flex-row items-center gap-1.5 rounded-full border border-border-subtle bg-grouped-card px-2.5 py-1"
                          style={{ borderWidth: StyleSheet.hairlineWidth }}
                        >
                          <Text
                            numberOfLines={1}
                            className="max-w-[210px] font-mono text-2xs text-foreground"
                          >
                            {modelId}
                          </Text>
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={t("Remove {model}", { model: modelId })}
                            hitSlop={6}
                            onPress={() => {
                              void Haptics.selectionAsync();
                              updateEditor((current) =>
                                removeProviderEditorModel(current, modelId),
                              );
                            }}
                            className="rounded-full p-0.5 active:opacity-65"
                          >
                            <SymbolView
                              name="xmark"
                              size={11}
                              tintColorClassName="accent-icon-muted"
                              type="monochrome"
                            />
                          </Pressable>
                        </View>
                      ))}
                    </View>
                  )}

                  {activeEditor.scannedModels.length > 0 ? (
                    <View className="gap-2.5 border-t border-border-subtle pt-3">
                      <View
                        className="flex-row items-center gap-2 rounded-xl border border-border-subtle bg-grouped-card px-3"
                        style={{ borderWidth: StyleSheet.hairlineWidth }}
                      >
                        <SymbolView
                          name="magnifyingglass"
                          size={13}
                          tintColorClassName="accent-icon-muted"
                          type="monochrome"
                        />
                        <AppTextInput
                          value={activeEditor.modelSearch}
                          onChangeText={(modelSearch) => {
                            setShowAllScannedModels(false);
                            updateEditor((current) => ({ ...current, modelSearch }));
                          }}
                          placeholder={t("Search models…")}
                          autoCapitalize="none"
                          autoCorrect={false}
                          className="min-w-0 flex-1 py-2 text-xs text-foreground"
                        />
                        {activeEditor.modelSearch.length > 0 ? (
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={t("Clear search")}
                            hitSlop={6}
                            onPress={() =>
                              updateEditor((current) => ({ ...current, modelSearch: "" }))
                            }
                          >
                            <SymbolView
                              name="xmark"
                              size={12}
                              tintColorClassName="accent-icon-muted"
                              type="monochrome"
                            />
                          </Pressable>
                        ) : null}
                      </View>

                      <View className="flex-row flex-wrap items-center justify-between gap-2">
                        <Text className="text-2xs text-foreground-muted">
                          {t("{selected} selected / {total} available", {
                            selected: selectedScannedCount,
                            total: activeEditor.scannedModels.length,
                          })}
                        </Text>
                        <View className="flex-row items-center gap-1.5">
                          <Pressable
                            accessibilityRole="button"
                            onPress={() => {
                              void Haptics.selectionAsync();
                              updateEditor((current) =>
                                selectScannedModelsInEditor(
                                  current,
                                  activeEditor.modelSearch.trim()
                                    ? filteredScannedModels
                                    : current.scannedModels,
                                ),
                              );
                            }}
                            className="rounded-full bg-subtle px-2.5 py-1 active:opacity-75"
                          >
                            <Text className="text-2xs font-t3-medium text-foreground">
                              {t("Select All")}
                            </Text>
                          </Pressable>
                          <Pressable
                            accessibilityRole="button"
                            onPress={() => {
                              void Haptics.selectionAsync();
                              updateEditor((current) =>
                                clearSelectedModelsInEditor(
                                  current,
                                  activeEditor.modelSearch.trim()
                                    ? filteredScannedModels
                                    : current.scannedModels,
                                ),
                              );
                            }}
                            className="rounded-full bg-subtle px-2.5 py-1 active:opacity-75"
                          >
                            <Text className="text-2xs font-t3-medium text-foreground-muted">
                              {t("Clear")}
                            </Text>
                          </Pressable>
                        </View>
                      </View>

                      {displayedScannedModels.length === 0 ? (
                        <Text className="py-1.5 text-center text-xs text-foreground-muted">
                          {t("No models match your search.")}
                        </Text>
                      ) : (
                        <View className="gap-1">
                          {displayedScannedModels.map((modelId) => {
                            const checked = activeSelectedModelSet.has(modelId);
                            return (
                              <Pressable
                                key={modelId}
                                accessibilityRole="checkbox"
                                accessibilityState={{ checked }}
                                accessibilityLabel={modelId}
                                onPress={() => {
                                  void Haptics.selectionAsync();
                                  updateEditor((current) =>
                                    toggleProviderEditorModel(current, modelId),
                                  );
                                }}
                                className={cn(
                                  "flex-row items-center gap-2.5 rounded-xl px-2.5 py-2 active:opacity-75",
                                  checked ? "bg-grouped-card" : "bg-transparent",
                                )}
                              >
                                <SymbolView
                                  name={checked ? "checkmark.circle.fill" : "circle"}
                                  size={17}
                                  tintColorClassName={
                                    checked ? "accent-primary" : "accent-icon-muted"
                                  }
                                  type="monochrome"
                                />
                                <Text
                                  numberOfLines={1}
                                  className="min-w-0 flex-1 font-mono text-xs text-foreground"
                                >
                                  {modelId}
                                </Text>
                              </Pressable>
                            );
                          })}

                          {!showAllScannedModels &&
                          filteredScannedModels.length > INITIAL_VISIBLE_SCANNED_MODELS ? (
                            <Pressable
                              accessibilityRole="button"
                              onPress={() => setShowAllScannedModels(true)}
                              className="items-center rounded-xl bg-subtle py-2 active:opacity-75"
                            >
                              <Text className="text-2xs font-t3-medium text-primary-text">
                                {t("Show {count} more models", {
                                  count:
                                    filteredScannedModels.length - INITIAL_VISIBLE_SCANNED_MODELS,
                                })}
                              </Text>
                            </Pressable>
                          ) : null}
                        </View>
                      )}
                    </View>
                  ) : null}

                  <View className="flex-row items-center gap-2 border-t border-border-subtle pt-2.5">
                    <AppTextInput
                      value={activeEditor.manualModelDraft}
                      onChangeText={(manualModelDraft) =>
                        updateEditor((current) => ({ ...current, manualModelDraft }))
                      }
                      onSubmitEditing={handleAddManualModel}
                      returnKeyType="done"
                      autoCapitalize="none"
                      autoCorrect={false}
                      placeholder={t("Add custom model ID (e.g. deepseek-reasoner)")}
                      className="min-h-10 min-w-0 flex-1 rounded-xl border border-border-subtle bg-grouped-card px-3 py-2 font-mono text-xs text-foreground"
                    />
                    <Button
                      label={t("Add")}
                      icon="plus"
                      tone="secondary"
                      size="compact"
                      disabled={activeEditor.manualModelDraft.trim().length === 0 || savingProvider}
                      onPress={handleAddManualModel}
                    />
                  </View>
                </View>

                {editorNotice ? (
                  <Text
                    className={cn(
                      "text-xs leading-relaxed",
                      editorNotice.tone === "ok" ? "text-primary-text" : "text-danger-foreground",
                    )}
                  >
                    {editorNotice.text}
                  </Text>
                ) : null}

                <View className="gap-2.5 pt-1">
                  <Button
                    label={savingProvider ? t("Verifying…") : t("Verify & Save")}
                    icon="checkmark.circle"
                    tone="primary"
                    fullWidth
                    loading={savingProvider}
                    disabled={!canSubmitProvider}
                    onPress={() => void handleVerifyAndSave()}
                  />

                  <View className="flex-row flex-wrap items-center gap-2">
                    <Button
                      label={t("Test Only")}
                      icon="bolt.circle"
                      tone="secondary"
                      size="compact"
                      loading={testingProvider}
                      disabled={!canSubmitProvider || savingProvider}
                      onPress={() => void handleTestProvider()}
                    />
                    {providers.length > 0 || activeEditor.id ? (
                      <Button
                        label={t("Cancel")}
                        tone="text"
                        size="compact"
                        onPress={() => {
                          bumpEditorSession();
                          setEditor(null);
                          setEditorNotice(null);
                          if (providers.length === 0) {
                            setEditorDismissedWhileEmpty(true);
                          }
                        }}
                      />
                    ) : null}
                  </View>
                </View>
              </View>
            ) : null}
          </SettingsSection>
        </View>

        <View
          onLayout={(event) => {
            iosControlSectionYRef.current = event.nativeEvent.layout.y;
          }}
        >
          <PhoneLocalDiagnosticsCard
            t={t}
            settings={settings}
            diagnostics={diagnosticsState.diagnostics}
            checkingDiagnostics={diagnosticsState.checking}
            wdaDraft={wdaDraft}
            tunnelDraft={tunnelDraft}
            onChangeWdaDraft={setWdaDraft}
            onCommitWdaUrl={() => {
              commitWdaUrl();
            }}
            onChangeTunnelDraft={setTunnelDraft}
            onCommitTunnelAddress={() => {
              commitTunnelAddress();
            }}
            onRunDiagnostics={handleRunDiagnostics}
          />
        </View>

        <PhoneLocalSafetyCard
          t={t}
          settings={settings}
          labelDraft={labelDraft}
          onChangeLabelDraft={setLabelDraft}
          onCommitDeviceLabel={commitDeviceLabel}
        />
      </ScrollView>
    </SettingsScreen>
  );
}
