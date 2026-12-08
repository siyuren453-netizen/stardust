import {
  PHONE_CONTROL_GUARD_MODES,
  type PhoneControlDiagnostics,
  type PhoneControlGuardMode,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Haptics from "expo-haptics";
import * as Linking from "expo-linking";
import { useState } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text, AppTextInput } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { ThemedSwitch } from "../../../components/ui/ThemedSwitch";
import type { PhoneControlBridgeStatus } from "../../../custom/phoneControl/phoneControlBridge";
import type {
  PhoneControlCopyKey,
  PhoneControlTranslator,
} from "../../../custom/phoneControl/phoneControlCopy";
import {
  clearPhoneControlEmergencyStop,
  DEFAULT_IOS_WDA_URL,
  getPhoneControlSettings,
  subscribePhoneControlSettings,
  triggerPhoneControlEmergencyStop,
  updatePhoneControlSettings,
  type PhoneControlSettings,
} from "../../../custom/phoneControl/phoneControlSettings";
import {
  PHONE_LOCAL_ENVIRONMENT_ID,
  PHONE_LOCAL_PROJECT_ID,
} from "../../../custom/phoneLocal/phoneLocalProjection";
import {
  createPhoneControlDiagnosticsStore,
  type LocalModelReadinessSummary,
  type SaveProviderBannerSummary,
} from "../../../custom/phoneLocal/phoneLocalQuickSetup";
import { subscribeAppActive } from "../../../lib/appState";
import { cn } from "../../../lib/cn";
import {
  executeNativePhoneControlAction,
  getNativePhoneControlDiagnostics,
  openAndroidAccessibilitySettings,
} from "../../../native/phoneControl";
import { appAtomRegistry } from "../../../state/atom-registry";
import { environmentPresentations } from "../../../state/presentation";
import { environmentShell } from "../../../state/shell";
import { SettingsSection } from "./SettingsSection";
import { SettingsSwitchRow } from "./SettingsSwitchRow";

export function isPhoneLocalWorkspaceReady(): boolean {
  const presentation = appAtomRegistry.get(
    environmentPresentations.presentationAtom(PHONE_LOCAL_ENVIRONMENT_ID),
  );
  if (presentation?.connection.phase !== "connected") return false;
  const shellState = appAtomRegistry.get(
    environmentShell.stateValueAtom(PHONE_LOCAL_ENVIRONMENT_ID),
  );
  const snapshot = Option.getOrNull(shellState.snapshot);
  if (!snapshot) return false;
  return snapshot.projects.some((project) => project.id === PHONE_LOCAL_PROJECT_ID);
}

export function subscribePhoneLocalWorkspaceReady(listener: () => void): () => void {
  const unsubPresentation = appAtomRegistry.subscribe(
    environmentPresentations.presentationAtom(PHONE_LOCAL_ENVIRONMENT_ID),
    listener,
  );
  const unsubShell = appAtomRegistry.subscribe(
    environmentShell.stateValueAtom(PHONE_LOCAL_ENVIRONMENT_ID),
    listener,
  );
  return () => {
    unsubPresentation();
    unsubShell();
  };
}

const diagnosticsStore = createPhoneControlDiagnosticsStore({
  runDiagnostics: getNativePhoneControlDiagnostics,
  getSettings: getPhoneControlSettings,
  subscribeSettings: subscribePhoneControlSettings,
  subscribeAppActive,
});

export const subscribePhoneControlDiagnostics = diagnosticsStore.subscribe;
export const getPhoneControlDiagnosticsSnapshot = diagnosticsStore.getSnapshot;
export const refreshPhoneControlDiagnostics = diagnosticsStore.refresh;

const GUARD_MODE_LABELS: Readonly<Record<PhoneControlGuardMode, PhoneControlCopyKey>> = {
  always: "Always Ask",
  sensitive: "Sensitive Only",
  trusted: "Trusted",
};

const CONTROL_MODE_COPY_KEYS: Readonly<
  Record<PhoneControlDiagnostics["controlMode"], PhoneControlCopyKey>
> = {
  android_accessibility: "Android Accessibility",
  ios_wda: "iOS WDA Bridge",
  ios_shortcuts_only: "iOS Shortcuts Only",
  unavailable: "Unavailable",
};

async function openIosShortcutsCheck(iosWdaUrl: string): Promise<boolean> {
  const nativeResult = await executeNativePhoneControlAction(
    { action: "open_app", target: "shortcuts://" },
    { iosWdaUrl },
  );
  if (nativeResult.ok) {
    return true;
  }
  if (nativeResult.errorCode !== "NATIVE_MODULE_UNAVAILABLE") {
    return false;
  }
  try {
    const canOpen = await Linking.canOpenURL("shortcuts://");
    if (!canOpen) return false;
    await Linking.openURL("shortcuts://");
    return true;
  } catch {
    return false;
  }
}

function StatusDot(props: { readonly tone: "ready" | "warning" | "active" | "danger" | "muted" }) {
  const colorClassName =
    props.tone === "ready"
      ? "bg-adaptive-emerald-600-400"
      : props.tone === "warning"
        ? "bg-adaptive-amber-700-400"
        : props.tone === "active"
          ? "bg-primary"
          : props.tone === "danger"
            ? "bg-adaptive-red-600-a80-400-a80"
            : "bg-foreground-muted/35";
  return <View className={cn("size-2.5 shrink-0 rounded-full", colorClassName)} />;
}

export function StatusPill(props: { readonly ready: boolean; readonly label: string }) {
  return (
    <View
      className={cn(
        "rounded-full px-2.5 py-0.5",
        props.ready ? "bg-adaptive-emerald-500-a12-a16" : "bg-adaptive-amber-500-a12-a16",
      )}
    >
      <Text
        className={cn(
          "text-2xs font-t3-semibold",
          props.ready ? "text-adaptive-emerald-700-300" : "text-adaptive-amber-700-300",
        )}
      >
        {props.label}
      </Text>
    </View>
  );
}

export function PhoneLocalStatusBanner(props: {
  readonly banner: SaveProviderBannerSummary;
  readonly t: PhoneControlTranslator;
  readonly startingChat?: boolean | undefined;
  readonly onStartLocalChat: () => void;
  readonly onDismiss: () => void;
}) {
  const isOk = props.banner.tone === "ok";
  return (
    <View
      className={cn(
        "gap-2.5 rounded-2xl border p-3.5",
        isOk ? "border-primary/25 bg-primary/10" : "border-warning-border bg-warning",
      )}
      style={{ borderWidth: StyleSheet.hairlineWidth }}
    >
      <View className="flex-row items-start gap-2.5">
        <View className="pt-0.5">
          <SymbolView
            name={isOk ? "checkmark.circle.fill" : "exclamationmark.triangle"}
            size={16}
            tintColorClassName={isOk ? "accent-primary" : "accent-warning-foreground"}
            type="monochrome"
          />
        </View>
        <Text
          className={cn(
            "min-w-0 flex-1 text-xs leading-relaxed font-t3-medium",
            isOk ? "text-foreground" : "text-warning-foreground",
          )}
        >
          {props.banner.text}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={props.t("Dismiss")}
          hitSlop={8}
          onPress={props.onDismiss}
          className="size-6 items-center justify-center active:opacity-60"
        >
          <SymbolView
            name="xmark"
            size={13}
            tintColorClassName="accent-icon-muted"
            type="monochrome"
          />
        </Pressable>
      </View>
      {props.banner.canChat ? (
        <View className="flex-row">
          <Button
            label={props.t("Verified · Chat Now")}
            icon="bubble.left"
            tone="primary"
            size="compact"
            loading={props.startingChat}
            onPress={props.onStartLocalChat}
          />
        </View>
      ) : null}
    </View>
  );
}

export function PhoneLocalReadinessCard(props: {
  readonly t: PhoneControlTranslator;
  readonly settings: PhoneControlSettings;
  readonly bridgeStatus: PhoneControlBridgeStatus;
  readonly modelReadiness: LocalModelReadinessSummary;
  readonly hasAnyProviders: boolean;
  readonly diagnostics: PhoneControlDiagnostics | null;
  readonly checkingDiagnostics: boolean;
  readonly startingChat?: boolean | undefined;
  readonly onQuickConnectModel: () => void;
  readonly onStartLocalChat: () => void;
  readonly onRecheckDiagnostics: () => void;
}) {
  const { t, settings, bridgeStatus, modelReadiness, diagnostics, checkingDiagnostics } = props;
  const [testingShortcuts, setTestingShortcuts] = useState(false);
  const [shortcutFeedback, setShortcutFeedback] = useState<{
    readonly tone: "ok" | "error";
    readonly text: string;
  } | null>(null);

  const isAndroid = Platform.OS === "android";
  const androidReady = diagnostics?.accessibilityEnabled === true;
  const iosWdaConnected = diagnostics?.iosWdaReachable === true;
  const iosShortcutsReady = diagnostics?.iosShortcutsAvailable !== false;

  const step1Subtitle = modelReadiness.ready
    ? t("Ready · {providers} provider(s) · {models} model(s)", {
        providers: modelReadiness.readyProviderCount,
        models: modelReadiness.modelCount,
      })
    : props.hasAnyProviders
      ? t("Add model IDs or enable a provider")
      : t("Not connected yet");

  const step2DotTone = isAndroid
    ? androidReady
      ? "ready"
      : "warning"
    : iosWdaConnected || iosShortcutsReady
      ? "ready"
      : "warning";

  const step2Subtitle = isAndroid
    ? androidReady
      ? t("Accessibility ready · {count} capabilities", {
          count: diagnostics?.capabilities.length ?? 0,
        })
      : diagnostics === null && checkingDiagnostics
        ? t("Checking accessibility status…")
        : t("Accessibility not enabled")
    : iosWdaConnected
      ? t("WDA connected · All capabilities ready")
      : iosShortcutsReady
        ? t("Shortcuts ready (available now)")
        : t("Shortcuts app not detected");

  const step3DotTone = settings.emergencyStopped
    ? "danger"
    : !settings.remoteControlEnabled
      ? "muted"
      : bridgeStatus.activeHostCount > 0
        ? "ready"
        : "active";

  const step3Subtitle = settings.emergencyStopped
    ? t("Stopped by Emergency Stop")
    : !settings.remoteControlEnabled
      ? t("Off")
      : bridgeStatus.activeHostCount > 0
        ? t("Connected to {count} PC host(s)", { count: bridgeStatus.activeHostCount })
        : t("On · Waiting for connected PC");

  const handleTestShortcuts = async () => {
    if (testingShortcuts) return;
    void Haptics.selectionAsync();
    setTestingShortcuts(true);
    setShortcutFeedback(null);
    const opened = await openIosShortcutsCheck(settings.iosWdaUrl);
    setShortcutFeedback(
      opened
        ? { tone: "ok", text: t("Opened Apple Shortcuts. Return to Glimmer to refresh status.") }
        : {
            tone: "error",
            text: t("Could not open Apple Shortcuts. Make sure the Shortcuts app is installed."),
          },
    );
    setTestingShortcuts(false);
  };

  return (
    <SettingsSection title={t("Quick Setup")}>
      <View className="gap-2.5 px-4 py-3.5">
        <View className="flex-row items-center justify-between gap-3">
          <View className="min-w-0 flex-1 gap-0.5">
            <View className="flex-row items-center gap-2">
              <StatusDot tone={modelReadiness.ready ? "ready" : "warning"} />
              <Text className="text-sm font-t3-semibold text-foreground">
                {t("1. On-Device Model")}
              </Text>
            </View>
            <Text className="pl-4.5 text-xs text-foreground-muted">{step1Subtitle}</Text>
          </View>
          {modelReadiness.ready ? (
            <Button
              label={t("Start Local Chat")}
              icon="bubble.left"
              tone="primary"
              size="compact"
              loading={props.startingChat}
              onPress={props.onStartLocalChat}
            />
          ) : (
            <Button
              label={t("Quick Connect Model")}
              icon="plus"
              tone="primary"
              size="compact"
              onPress={props.onQuickConnectModel}
            />
          )}
        </View>
      </View>

      <View className="gap-2.5 border-t border-border-subtle px-4 py-3.5">
        <View className="flex-row items-center justify-between gap-3">
          <View className="min-w-0 flex-1 gap-0.5">
            <View className="flex-row items-center gap-2">
              <StatusDot tone={step2DotTone} />
              <Text className="text-sm font-t3-semibold text-foreground">
                {t("2. Phone Control Permission")}
              </Text>
            </View>
            <Text className="pl-4.5 text-xs text-foreground-muted">{step2Subtitle}</Text>
          </View>
          {isAndroid ? (
            androidReady ? (
              <Button
                label={t("Recheck")}
                icon="arrow.clockwise"
                tone="secondary"
                size="compact"
                loading={checkingDiagnostics}
                onPress={props.onRecheckDiagnostics}
              />
            ) : (
              <Button
                label={t("Enable Accessibility")}
                icon="gearshape"
                tone="primary"
                size="compact"
                onPress={() => {
                  void Haptics.selectionAsync();
                  void openAndroidAccessibilitySettings();
                }}
              />
            )
          ) : (
            <View className="flex-row items-center gap-1.5">
              {!iosWdaConnected ? (
                <Button
                  label={t("Test Shortcuts")}
                  icon="play"
                  tone="secondary"
                  size="compact"
                  loading={testingShortcuts}
                  onPress={() => void handleTestShortcuts()}
                />
              ) : null}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("Recheck")}
                disabled={checkingDiagnostics}
                hitSlop={6}
                onPress={props.onRecheckDiagnostics}
                className="size-9 items-center justify-center rounded-full bg-subtle active:opacity-70"
              >
                <SymbolView
                  name="arrow.clockwise"
                  size={15}
                  tintColorClassName="accent-icon"
                  type="monochrome"
                />
              </Pressable>
            </View>
          )}
        </View>
        {shortcutFeedback ? (
          <Text
            className={cn(
              "pl-4.5 text-2xs leading-relaxed",
              shortcutFeedback.tone === "ok" ? "text-primary-text" : "text-danger-foreground",
            )}
          >
            {shortcutFeedback.text}
          </Text>
        ) : null}
      </View>

      <View className="border-t border-border-subtle px-4 py-3.5">
        <View className="flex-row items-center justify-between gap-3">
          <View className="min-w-0 flex-1 gap-0.5">
            <View className="flex-row items-center gap-2">
              <StatusDot tone={step3DotTone} />
              <Text className="text-sm font-t3-semibold text-foreground">
                {t("3. PC Remote Control")}
              </Text>
            </View>
            <Text className="pl-4.5 text-xs text-foreground-muted">{step3Subtitle}</Text>
          </View>
          <ThemedSwitch
            accessibilityLabel={t("3. PC Remote Control")}
            value={settings.remoteControlEnabled}
            onValueChange={(remoteControlEnabled) => {
              void Haptics.selectionAsync();
              updatePhoneControlSettings({ remoteControlEnabled });
            }}
          />
        </View>
      </View>
    </SettingsSection>
  );
}

export function PhoneLocalDiagnosticsCard(props: {
  readonly t: PhoneControlTranslator;
  readonly settings: PhoneControlSettings;
  readonly diagnostics: PhoneControlDiagnostics | null;
  readonly checkingDiagnostics: boolean;
  readonly wdaDraft: string | null;
  readonly onChangeWdaDraft: (value: string) => void;
  readonly onCommitWdaUrl: () => void;
  readonly onRunDiagnostics: () => void;
}) {
  const { t, settings, diagnostics, checkingDiagnostics } = props;
  const isAndroid = Platform.OS === "android";
  const hasCustomWdaUrl = settings.iosWdaUrl !== DEFAULT_IOS_WDA_URL;
  const [userExpanded, setUserExpanded] = useState<boolean | null>(null);
  const expanded =
    userExpanded ??
    (isAndroid
      ? diagnostics !== null && (!diagnostics.accessibilityEnabled || diagnostics.issues.length > 0)
      : hasCustomWdaUrl);

  const effectiveWdaUrl = props.wdaDraft ?? settings.iosWdaUrl;
  const iosWdaConnected = diagnostics?.iosWdaReachable === true;

  const headerTitle = isAndroid
    ? t("Diagnostics Details")
    : t("Advanced: iOS Full-Screen WDA Bridge (Optional)");

  const statusReady = isAndroid ? diagnostics?.accessibilityEnabled === true : iosWdaConnected;
  const statusLabel = isAndroid
    ? diagnostics?.accessibilityEnabled === true
      ? t("Ready")
      : t("Needs Setup")
    : iosWdaConnected
      ? t("WDA Connected")
      : t("Optional · Shortcuts Ready");

  return (
    <SettingsSection title={isAndroid ? t("Phone Control Capabilities") : undefined}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={() => {
          void Haptics.selectionAsync();
          setUserExpanded(!expanded);
        }}
        className="flex-row items-center justify-between gap-2 px-4 py-3.5 active:opacity-75"
      >
        <Text className="min-w-0 flex-1 text-sm font-t3-semibold text-foreground">
          {headerTitle}
        </Text>
        <View className="flex-row items-center gap-2">
          <StatusPill ready={statusReady} label={statusLabel} />
          <SymbolView
            name={expanded ? "chevron.up" : "chevron.down"}
            size={14}
            tintColorClassName="accent-icon-muted"
            type="monochrome"
          />
        </View>
      </Pressable>

      {expanded ? (
        <View className="gap-3 border-t border-border-subtle px-4 py-3.5">
          {isAndroid ? (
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
          ) : (
            <View className="gap-2">
              <Text className="text-xs font-t3-medium text-foreground-muted">
                {t("WDA Bridge URL")}
              </Text>
              <AppTextInput
                value={effectiveWdaUrl}
                onChangeText={props.onChangeWdaDraft}
                onBlur={props.onCommitWdaUrl}
                onSubmitEditing={props.onCommitWdaUrl}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                placeholder={DEFAULT_IOS_WDA_URL}
                className="min-h-10 rounded-xl border border-border-subtle bg-subtle/50 px-3 py-2 font-mono text-xs text-foreground"
              />
              <Text className="text-2xs leading-relaxed text-foreground-muted">
                {t(
                  "Shortcuts work out of the box. Only configure WDA if you need full-screen UI tree inspection, tap/swipe, or screenshots. New iPhones (such as 0x8160) should use the latest Xcode DDI or a computer-mounted bridge rather than outdated 0x8150 images; iloader SideStore installs require exporting .mobiledevicepairing over USB first.",
                )}
              </Text>
            </View>
          )}

          <View className="flex-row items-center gap-2 pt-0.5">
            <Button
              label={checkingDiagnostics ? t("Checking…") : t("Run Diagnostics")}
              icon="stethoscope"
              tone="secondary"
              size="compact"
              loading={checkingDiagnostics}
              onPress={props.onRunDiagnostics}
            />
          </View>

          {diagnostics ? (
            <View className="gap-2.5 border-t border-border-subtle pt-3">
              <View className="flex-row items-center justify-between gap-2">
                <Text className="text-xs font-t3-medium text-foreground-muted">
                  {t("Control Mode")}
                </Text>
                <Text className="text-xs font-t3-semibold text-foreground">
                  {t(CONTROL_MODE_COPY_KEYS[diagnostics.controlMode])}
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
          ) : null}
        </View>
      ) : null}
    </SettingsSection>
  );
}

export function PhoneLocalSafetyCard(props: {
  readonly t: PhoneControlTranslator;
  readonly settings: PhoneControlSettings;
  readonly labelDraft: string | null;
  readonly onChangeLabelDraft: (value: string) => void;
  readonly onCommitDeviceLabel: () => void;
}) {
  const { t, settings } = props;
  const effectiveDeviceLabel = props.labelDraft ?? settings.deviceLabel;

  return (
    <SettingsSection
      title={t("Safety Guard & Device Settings")}
      footer={t(
        "Always Ask prompts on every tap, swipe, type, or app launch. Sensitive Only prompts for payment, delete, password, and system settings. Trusted skips prompts unless Emergency Stop is active.",
      )}
    >
      <View className="gap-2.5 px-4 py-3.5">
        <Text className="text-sm font-t3-medium text-foreground">{t("Confirmation Policy")}</Text>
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
          icon="iphone"
          label={t("Run local environment on this phone")}
          value={settings.localRuntimeEnabled}
          onValueChange={(localRuntimeEnabled) => {
            void Haptics.selectionAsync();
            updatePhoneControlSettings({ localRuntimeEnabled });
          }}
        />
      </View>

      <View className="gap-1.5 border-t border-border-subtle px-4 py-3">
        <Text className="text-xs font-t3-medium text-foreground-muted">
          {t("Device Display Name")}
        </Text>
        <AppTextInput
          value={effectiveDeviceLabel}
          onChangeText={props.onChangeLabelDraft}
          onBlur={props.onCommitDeviceLabel}
          onSubmitEditing={props.onCommitDeviceLabel}
          placeholder={t("My Phone")}
          className="min-h-10 rounded-xl border border-border-subtle bg-subtle/50 px-3 py-2 text-sm text-foreground"
        />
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
  );
}
