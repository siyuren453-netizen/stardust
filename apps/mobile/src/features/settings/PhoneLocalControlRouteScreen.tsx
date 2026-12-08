import {
  PHONE_CONTROL_GUARD_MODES,
  PHONE_LOCAL_PROVIDER_PROTOCOLS,
  type PhoneControlDiagnostics,
  type PhoneControlGuardMode,
  type PhoneLocalProviderProtocol,
} from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { useState, useSyncExternalStore } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";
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
import {
  usePhoneControlCopy,
  type PhoneControlCopyKey,
} from "../../custom/phoneControl/phoneControlCopy";
import {
  clearPhoneControlEmergencyStop,
  DEFAULT_IOS_WDA_URL,
  getPhoneControlSettings,
  subscribePhoneControlSettings,
  triggerPhoneControlEmergencyStop,
  updatePhoneControlSettings,
} from "../../custom/phoneControl/phoneControlSettings";
import {
  deleteLocalProvider,
  getLocalProviderApiKey,
  getLocalProvidersSnapshot,
  normalizeProviderOrigin,
  subscribeLocalProviders,
  upsertLocalProvider,
  type LocalProviderRecord,
} from "../../custom/phoneLocal/phoneLocalDb";
import {
  scanLocalProviderModels,
  testLocalProviderConnection,
} from "../../custom/phoneLocal/phoneLocalProviderClient";
import { cn } from "../../lib/cn";
import {
  getNativePhoneControlDiagnostics,
  openAndroidAccessibilitySettings,
} from "../../native/phoneControl";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";

const PROTOCOL_LABELS: Readonly<Record<PhoneLocalProviderProtocol, PhoneControlCopyKey>> = {
  "openai-compatible": "OpenAI Compatible",
  "anthropic-compatible": "Anthropic Compatible",
  gemini: "Gemini",
  ollama: "Ollama",
};

const PROTOCOL_PLACEHOLDERS: Readonly<Record<PhoneLocalProviderProtocol, string>> = {
  "openai-compatible": "https://api.openai.com/v1",
  "anthropic-compatible": "https://api.anthropic.com",
  gemini: "https://generativelanguage.googleapis.com",
  ollama: "http://127.0.0.1:11434",
};

const GUARD_MODE_LABELS: Readonly<Record<PhoneControlGuardMode, PhoneControlCopyKey>> = {
  always: "Always Ask",
  sensitive: "Sensitive Only",
  trusted: "Trusted",
};

interface ProviderEditorState {
  readonly id?: string | undefined;
  readonly name: string;
  readonly protocol: PhoneLocalProviderProtocol;
  readonly baseUrl: string;
  readonly originalBaseUrl: string;
  readonly apiKeyOrigin: string | null;
  readonly apiKey: string;
  readonly hasExistingKey: boolean;
  readonly modelsText: string;
  readonly enabled: boolean;
}

function emptyEditorState(): ProviderEditorState {
  const defaultUrl = PROTOCOL_PLACEHOLDERS["openai-compatible"];
  return {
    name: "",
    protocol: "openai-compatible",
    baseUrl: defaultUrl,
    originalBaseUrl: defaultUrl,
    apiKeyOrigin: null,
    apiKey: "",
    hasExistingKey: false,
    modelsText: "",
    enabled: true,
  };
}

function isEditorOriginChanged(draft: ProviderEditorState): boolean {
  if (!draft.id || !draft.hasExistingKey || draft.apiKey.trim().length > 0) {
    return false;
  }
  const savedOrigin = draft.apiKeyOrigin ?? normalizeProviderOrigin(draft.originalBaseUrl);
  const currentOrigin = normalizeProviderOrigin(draft.baseUrl);
  return savedOrigin !== currentOrigin;
}

function parseModelsText(raw: string): ReadonlyArray<string> {
  return raw
    .split(/[,\n]+/u)
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

const CONTROL_MODE_COPY_KEYS: Readonly<
  Record<PhoneControlDiagnostics["controlMode"], PhoneControlCopyKey>
> = {
  android_accessibility: "Android Accessibility",
  ios_wda: "iOS WDA Bridge",
  ios_shortcuts_only: "iOS Shortcuts Only",
  unavailable: "Unavailable",
};

function formatControlModeLabel(mode: PhoneControlDiagnostics["controlMode"]): PhoneControlCopyKey {
  return CONTROL_MODE_COPY_KEYS[mode];
}

export function PhoneLocalControlRouteScreen() {
  const t = usePhoneControlCopy();
  const insets = useSafeAreaInsets();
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

  const [editor, setEditor] = useState<ProviderEditorState | null>(null);
  const [savingProvider, setSavingProvider] = useState(false);
  const [testingProvider, setTestingProvider] = useState(false);
  const [scanningModels, setScanningModels] = useState(false);
  const [editorNotice, setEditorNotice] = useState<{
    readonly tone: "ok" | "error";
    readonly text: string;
  } | null>(null);

  const [wdaDraft, setWdaDraft] = useState<string | null>(null);
  const [labelDraft, setLabelDraft] = useState<string | null>(null);
  const [diagnostics, setDiagnostics] = useState<PhoneControlDiagnostics | null>(null);
  const [checkingDiagnostics, setCheckingDiagnostics] = useState(false);

  const effectiveWdaUrl = wdaDraft ?? settings.iosWdaUrl;
  const effectiveDeviceLabel = labelDraft ?? settings.deviceLabel;

  const commitWdaUrl = () => {
    if (wdaDraft === null) return;
    const cleaned = wdaDraft.trim() || DEFAULT_IOS_WDA_URL;
    updatePhoneControlSettings({ iosWdaUrl: cleaned });
    setWdaDraft(null);
  };

  const commitDeviceLabel = () => {
    if (labelDraft === null) return;
    const cleaned = labelDraft.trim();
    if (cleaned.length > 0) {
      updatePhoneControlSettings({ deviceLabel: cleaned });
    }
    setLabelDraft(null);
  };

  const openAddProvider = () => {
    void Haptics.selectionAsync();
    setEditorNotice(null);
    setEditor(emptyEditorState());
  };

  const openEditProvider = (record: LocalProviderRecord) => {
    void Haptics.selectionAsync();
    setEditorNotice(null);
    setEditor({
      id: record.id,
      name: record.name,
      protocol: record.protocol,
      baseUrl: record.baseUrl,
      originalBaseUrl: record.baseUrl,
      apiKeyOrigin: record.apiKeyOrigin,
      apiKey: "",
      hasExistingKey: record.hasApiKey,
      modelsText: record.models.join(", "),
      enabled: record.enabled,
    });
  };

  const resolveEditorApiKey = async (draft: ProviderEditorState): Promise<string | null> => {
    const typed = draft.apiKey.trim();
    if (typed.length > 0) return typed;
    if (draft.id && draft.hasExistingKey) {
      if (isEditorOriginChanged(draft)) {
        throw new Error(t("Please re-enter the API Key because the Base URL domain changed."));
      }
      return getLocalProviderApiKey(draft.id);
    }
    return null;
  };

  const handleTestProvider = async () => {
    if (!editor || testingProvider) return;
    setTestingProvider(true);
    setEditorNotice(null);
    let result: Awaited<ReturnType<typeof testLocalProviderConnection>> | null = null;
    let errorMessage: string | null = null;
    try {
      const apiKey = await resolveEditorApiKey(editor);
      result = await testLocalProviderConnection({
        protocol: editor.protocol,
        baseUrl: editor.baseUrl,
        apiKey,
      });
    } catch (error) {
      errorMessage = error instanceof Error ? error.message : String(error);
    }
    if (errorMessage !== null) {
      setEditorNotice({
        tone: "error",
        text: t("Connection failed: {error}", { error: errorMessage }),
      });
    } else if (result?.ok) {
      setEditorNotice({
        tone: "ok",
        text: t("Connection succeeded ({latencyMs}ms)", { latencyMs: result.latencyMs }),
      });
    } else {
      setEditorNotice({
        tone: "error",
        text: t("Connection failed: {error}", {
          error: result?.error ?? t("Unknown error"),
        }),
      });
    }
    setTestingProvider(false);
  };

  const handleScanModels = async () => {
    if (!editor || scanningModels) return;
    setScanningModels(true);
    setEditorNotice(null);
    try {
      const apiKey = await resolveEditorApiKey(editor);
      const models = await scanLocalProviderModels({
        protocol: editor.protocol,
        baseUrl: editor.baseUrl,
        apiKey,
      });
      setEditor((current) => (current ? { ...current, modelsText: models.join(", ") } : null));
      setEditorNotice({
        tone: "ok",
        text: t("Found {count} models", { count: models.length }),
      });
    } catch (error) {
      setEditorNotice({
        tone: "error",
        text: t("Scan failed: {error}", {
          error: error instanceof Error ? error.message : String(error),
        }),
      });
    }
    setScanningModels(false);
  };

  const handleSaveProvider = async () => {
    if (!editor || savingProvider) return;
    const baseUrl = editor.baseUrl.trim();
    if (!baseUrl) return;
    if (isEditorOriginChanged(editor)) {
      setEditorNotice({
        tone: "error",
        text: t("Please re-enter the API Key because the Base URL domain changed."),
      });
      return;
    }
    const nextApiKey =
      editor.apiKey.trim().length > 0
        ? editor.apiKey.trim()
        : editor.id && editor.hasExistingKey
          ? undefined
          : null;
    const providerPayload = {
      id: editor.id,
      name: editor.name.trim() || t(PROTOCOL_LABELS[editor.protocol]),
      protocol: editor.protocol,
      baseUrl,
      models: parseModelsText(editor.modelsText),
      enabled: editor.enabled,
      ...(nextApiKey !== undefined ? { apiKey: nextApiKey } : {}),
    };
    setSavingProvider(true);
    let saveError: string | null = null;
    try {
      await upsertLocalProvider(providerPayload);
    } catch (error) {
      saveError = error instanceof Error ? error.message : String(error);
    }
    if (saveError !== null) {
      setEditorNotice({ tone: "error", text: saveError });
    } else {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setEditor(null);
      setEditorNotice(null);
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
          setEditor(null);
        }
      },
    });
  };

  const runDiagnostics = async () => {
    if (checkingDiagnostics) return;
    commitWdaUrl();
    const nextUrl = (wdaDraft ?? settings.iosWdaUrl).trim() || DEFAULT_IOS_WDA_URL;
    setCheckingDiagnostics(true);
    try {
      const result = await getNativePhoneControlDiagnostics({
        iosWdaUrl: nextUrl,
        guardMode: settings.guardMode,
        emergencyStopped: settings.emergencyStopped,
      });
      setDiagnostics(result);
    } catch {
      // getNativePhoneControlDiagnostics already normalizes native errors.
    }
    setCheckingDiagnostics(false);
  };

  const bridgeStatusText = settings.emergencyStopped
    ? t("Stopped by Emergency Stop")
    : !settings.remoteControlEnabled
      ? t("Off")
      : bridgeStatus.activeHostCount > 0
        ? t("Connected to {count} PC host(s)", { count: bridgeStatus.activeHostCount })
        : t("Waiting for connected PC");

  return (
    <SettingsScreen title={t("On-Device & Phone Control")}>
      <ScrollView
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

        <SettingsSection
          title={t("On-Device Local Runtime")}
          footer={t(
            "Chat directly with API models and run phone-control tools offline without a connected PC.",
          )}
        >
          <SettingsSwitchRow
            icon="iphone"
            label={t("Run local environment on this phone")}
            value={settings.localRuntimeEnabled}
            onValueChange={(localRuntimeEnabled) => {
              void Haptics.selectionAsync();
              updatePhoneControlSettings({ localRuntimeEnabled });
            }}
          />
        </SettingsSection>

        <SettingsSection
          title={t("Direct API Providers")}
          trailing={
            editor === null ? (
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
          {providers.length === 0 && editor === null ? (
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
                        {t(PROTOCOL_LABELS[record.protocol])}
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

          {editor !== null ? (
            <View
              className={cn(
                "gap-3 px-4 py-4",
                providers.length > 0 && "border-t border-border-subtle",
              )}
            >
              <Text className="font-t3-semibold text-sm text-foreground">
                {editor.id ? t("Edit Provider") : t("Add Provider")}
              </Text>

              <View className="gap-1.5">
                <Text className="text-xs font-t3-medium text-foreground-muted">
                  {t("Protocol")}
                </Text>
                <View className="flex-row flex-wrap gap-1.5">
                  {PHONE_LOCAL_PROVIDER_PROTOCOLS.map((protocol) => (
                    <Chip
                      key={protocol}
                      label={t(PROTOCOL_LABELS[protocol])}
                      selected={editor.protocol === protocol}
                      size="small"
                      onPress={() => {
                        void Haptics.selectionAsync();
                        setEditor((current) => {
                          if (!current) return null;
                          const prevPlaceholder = PROTOCOL_PLACEHOLDERS[current.protocol];
                          const nextBaseUrl =
                            current.baseUrl.trim() === "" ||
                            current.baseUrl.trim() === prevPlaceholder
                              ? PROTOCOL_PLACEHOLDERS[protocol]
                              : current.baseUrl;
                          return { ...current, protocol, baseUrl: nextBaseUrl };
                        });
                      }}
                    />
                  ))}
                </View>
              </View>

              <View className="gap-1">
                <Text className="text-xs font-t3-medium text-foreground-muted">
                  {t("Provider Name")}
                </Text>
                <AppTextInput
                  value={editor.name}
                  onChangeText={(name) =>
                    setEditor((current) => (current ? { ...current, name } : null))
                  }
                  placeholder={t(PROTOCOL_LABELS[editor.protocol])}
                  className="min-h-10 rounded-xl border border-border-subtle bg-subtle/50 px-3 py-2 text-sm text-foreground"
                />
              </View>

              <View className="gap-1">
                <Text className="text-xs font-t3-medium text-foreground-muted">
                  {t("Base URL")}
                </Text>
                <AppTextInput
                  value={editor.baseUrl}
                  onChangeText={(baseUrl) =>
                    setEditor((current) => (current ? { ...current, baseUrl } : null))
                  }
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  placeholder={PROTOCOL_PLACEHOLDERS[editor.protocol]}
                  className="min-h-10 rounded-xl border border-border-subtle bg-subtle/50 px-3 py-2 font-mono text-xs text-foreground"
                />
              </View>

              <View className="gap-1">
                <Text className="text-xs font-t3-medium text-foreground-muted">
                  {t("API Key (stored in device keychain)")}
                </Text>
                <AppTextInput
                  value={editor.apiKey}
                  onChangeText={(apiKey) =>
                    setEditor((current) => (current ? { ...current, apiKey } : null))
                  }
                  autoCapitalize="none"
                  autoCorrect={false}
                  secureTextEntry
                  placeholder={
                    isEditorOriginChanged(editor)
                      ? t("Re-enter API Key after changing domain")
                      : editor.hasExistingKey
                        ? t("Saved in Keychain (leave blank to keep)")
                        : "sk-..."
                  }
                  className="min-h-10 rounded-xl border border-border-subtle bg-subtle/50 px-3 py-2 font-mono text-xs text-foreground"
                />
                {isEditorOriginChanged(editor) ? (
                  <Text className="text-2xs leading-relaxed text-danger-foreground">
                    {t("Base URL domain changed. Re-enter API Key for security.")}
                  </Text>
                ) : null}
              </View>

              <View className="gap-1">
                <Text className="text-xs font-t3-medium text-foreground-muted">
                  {t("Model IDs (comma or newline separated)")}
                </Text>
                <AppTextInput
                  value={editor.modelsText}
                  onChangeText={(modelsText) =>
                    setEditor((current) => (current ? { ...current, modelsText } : null))
                  }
                  autoCapitalize="none"
                  autoCorrect={false}
                  multiline
                  placeholder="gpt-4.1, claude-sonnet-4-5, gemini-2.5-pro"
                  className="min-h-16 rounded-xl border border-border-subtle bg-subtle/50 px-3 py-2 font-mono text-xs text-foreground"
                />
              </View>

              <View className="flex-row flex-wrap gap-2">
                <Button
                  label={t("Scan Models")}
                  icon="magnifyingglass"
                  tone="secondary"
                  size="compact"
                  loading={scanningModels}
                  disabled={!editor.baseUrl.trim()}
                  onPress={() => void handleScanModels()}
                />
                <Button
                  label={t("Test Connection")}
                  icon="bolt.circle"
                  tone="secondary"
                  size="compact"
                  loading={testingProvider}
                  disabled={!editor.baseUrl.trim()}
                  onPress={() => void handleTestProvider()}
                />
              </View>

              {editorNotice ? (
                <Text
                  className={cn(
                    "text-xs",
                    editorNotice.tone === "ok" ? "text-primary-text" : "text-danger-foreground",
                  )}
                >
                  {editorNotice.text}
                </Text>
              ) : null}

              <View className="flex-row gap-2 pt-1">
                <Button
                  label={t("Save")}
                  tone="primary"
                  size="compact"
                  loading={savingProvider}
                  disabled={!editor.baseUrl.trim()}
                  onPress={() => void handleSaveProvider()}
                />
                <Button
                  label={t("Cancel")}
                  tone="secondary"
                  size="compact"
                  onPress={() => {
                    setEditor(null);
                    setEditorNotice(null);
                  }}
                />
              </View>
            </View>
          ) : null}
        </SettingsSection>

        <SettingsSection title={t("Phone Control Capabilities")}>
          <View className="gap-3 px-4 py-3.5">
            {Platform.OS === "android" ? (
              <View className="gap-2.5">
                <View className="flex-row items-center justify-between gap-2">
                  <Text className="text-sm font-t3-medium text-foreground">
                    {t("Android Accessibility")}
                  </Text>
                  <StatusPill
                    ready={diagnostics?.accessibilityEnabled === true}
                    label={
                      diagnostics === null
                        ? t("Needs Setup")
                        : diagnostics.accessibilityEnabled
                          ? t("Ready")
                          : t("Needs Setup")
                    }
                  />
                </View>
                <Button
                  label={t("Open System Accessibility Settings")}
                  icon="gearshape"
                  tone="secondary"
                  size="compact"
                  onPress={() => {
                    void Haptics.selectionAsync();
                    void openAndroidAccessibilitySettings();
                  }}
                />
              </View>
            ) : (
              <View className="gap-2">
                <View className="flex-row items-center justify-between gap-2">
                  <Text className="text-sm font-t3-medium text-foreground">
                    {t("WDA Bridge URL")}
                  </Text>
                  {diagnostics ? (
                    <StatusPill
                      ready={diagnostics.ready}
                      label={diagnostics.ready ? t("Ready") : t("Needs Setup")}
                    />
                  ) : null}
                </View>
                <AppTextInput
                  value={effectiveWdaUrl}
                  onChangeText={setWdaDraft}
                  onBlur={commitWdaUrl}
                  onSubmitEditing={commitWdaUrl}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  placeholder={DEFAULT_IOS_WDA_URL}
                  className="min-h-10 rounded-xl border border-border-subtle bg-subtle/50 px-3 py-2 font-mono text-xs text-foreground"
                />
                <Text className="text-2xs leading-relaxed text-foreground-muted">
                  {t(
                    "Default http://127.0.0.1:8100, or reuse a WDA/DDI bridge already mounted on your computer (LAN/Tailscale). Newer iPhone models should not use outdated third-party DDI images.",
                  )}
                </Text>
              </View>
            )}

            <View className="flex-row items-center gap-2 pt-1">
              <Button
                label={checkingDiagnostics ? t("Checking…") : t("Run Diagnostics")}
                icon="stethoscope"
                tone="primary"
                size="compact"
                loading={checkingDiagnostics}
                onPress={() => void runDiagnostics()}
              />
            </View>

            {diagnostics ? (
              <View className="gap-2.5 border-t border-border-subtle pt-3">
                <View className="flex-row items-center justify-between gap-2">
                  <Text className="text-xs font-t3-medium text-foreground-muted">
                    {t("Control Mode")}
                  </Text>
                  <Text className="text-xs font-t3-semibold text-foreground">
                    {t(formatControlModeLabel(diagnostics.controlMode))}
                  </Text>
                </View>

                {diagnostics.capabilities.length > 0 ? (
                  <View className="gap-1.5">
                    <Text className="text-xs font-t3-medium text-foreground-muted">
                      {t("Supported Capabilities")}
                    </Text>
                    <View className="flex-row flex-wrap gap-1.5">
                      {diagnostics.capabilities.map((cap) => (
                        <View key={cap} className="rounded-lg bg-subtle px-2 py-0.5">
                          <Text className="font-mono text-2xs text-foreground">{cap}</Text>
                        </View>
                      ))}
                    </View>
                  </View>
                ) : null}

                {diagnostics.issues.length > 0 ? (
                  <View className="gap-1">
                    <Text className="text-xs font-t3-medium text-danger-foreground">
                      {t("Issues")}
                    </Text>
                    {diagnostics.issues.map((issue) => (
                      <Text key={issue} className="text-xs text-danger-foreground">
                        • {issue}
                      </Text>
                    ))}
                  </View>
                ) : null}

                {diagnostics.guidance.length > 0 ? (
                  <View className="gap-1">
                    <Text className="text-xs font-t3-medium text-foreground-muted">
                      {t("Guidance")}
                    </Text>
                    {diagnostics.guidance.map((step, idx) => (
                      <Text key={step} className="text-xs leading-relaxed text-foreground">
                        {idx + 1}. {step}
                      </Text>
                    ))}
                  </View>
                ) : null}
              </View>
            ) : (
              <Text className="text-xs leading-relaxed text-foreground-muted">
                {t("Tap Run Diagnostics to inspect permissions and bridge connectivity.")}
              </Text>
            )}
          </View>
        </SettingsSection>

        <SettingsSection
          title={t("Safety Guard & PC Remote Control")}
          footer={t(
            "Always Ask prompts on every tap, swipe, type, or app launch. Sensitive Only prompts for payment, delete, password, and system settings. Trusted skips prompts unless Emergency Stop is active.",
          )}
        >
          <View className="gap-2.5 px-4 py-3.5">
            <Text className="text-sm font-t3-medium text-foreground">
              {t("Confirmation Policy")}
            </Text>
            <View className="flex-row gap-1.5 rounded-2xl bg-subtle p-1">
              {PHONE_CONTROL_GUARD_MODES.map((mode) => {
                const selected = settings.guardMode === mode;
                return (
                  <Pressable
                    key={mode}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      updatePhoneControlSettings({ guardMode: mode });
                    }}
                    className={cn(
                      "min-h-9 flex-1 items-center justify-center rounded-xl px-2 py-1.5 active:opacity-75",
                      selected && "bg-grouped-card",
                    )}
                  >
                    <Text
                      numberOfLines={1}
                      className={cn(
                        "text-xs",
                        selected
                          ? "font-t3-semibold text-foreground"
                          : "font-t3-medium text-foreground-muted",
                      )}
                    >
                      {t(GUARD_MODE_LABELS[mode])}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View className="border-t border-border-subtle">
            <SettingsSwitchRow
              icon="desktopcomputer"
              label={t("Allow PC Glimmer Agent to Control Phone")}
              subtitle={t(
                "Stream commands from connected desktop hosts to this phone over your authenticated connection.",
              )}
              value={settings.remoteControlEnabled}
              onValueChange={(remoteControlEnabled) => {
                void Haptics.selectionAsync();
                updatePhoneControlSettings({ remoteControlEnabled });
              }}
            />
          </View>

          <View className="gap-2 border-t border-border-subtle px-4 py-3">
            <View className="flex-row items-center justify-between gap-2">
              <Text className="text-xs font-t3-medium text-foreground-muted">
                {t("Remote Bridge Status")}
              </Text>
              <Text
                className={cn(
                  "text-xs font-t3-medium",
                  bridgeStatus.activeHostCount > 0 && !settings.emergencyStopped
                    ? "text-primary-text"
                    : "text-foreground-muted",
                )}
              >
                {bridgeStatusText}
              </Text>
            </View>
            <View className="gap-1">
              <Text className="text-xs font-t3-medium text-foreground-muted">
                {t("Device Display Name")}
              </Text>
              <AppTextInput
                value={effectiveDeviceLabel}
                onChangeText={setLabelDraft}
                onBlur={commitDeviceLabel}
                onSubmitEditing={commitDeviceLabel}
                placeholder={t("My Phone")}
                className="min-h-10 rounded-xl border border-border-subtle bg-subtle/50 px-3 py-2 text-sm text-foreground"
              />
            </View>
          </View>

          <View className="border-t border-border-subtle px-4 py-3.5">
            {settings.emergencyStopped ? (
              <Button
                label={t("Resume Phone Control")}
                icon="play"
                tone="primary"
                fullWidth
                onPress={() => {
                  void Haptics.selectionAsync();
                  clearPhoneControlEmergencyStop();
                }}
              />
            ) : (
              <Button
                label={t("Emergency Stop")}
                icon="stop.fill"
                tone="danger"
                fullWidth
                onPress={() => {
                  void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
                  triggerPhoneControlEmergencyStop();
                }}
              />
            )}
          </View>
        </SettingsSection>
      </ScrollView>
    </SettingsScreen>
  );
}

function StatusPill(props: { readonly ready: boolean; readonly label: string }) {
  return (
    <View
      className={cn("rounded-full px-2.5 py-0.5", props.ready ? "bg-primary/15" : "bg-warning/15")}
    >
      <Text
        className={cn(
          "text-2xs font-t3-semibold",
          props.ready ? "text-primary-text" : "text-warning-foreground",
        )}
      >
        {props.label}
      </Text>
    </View>
  );
}
