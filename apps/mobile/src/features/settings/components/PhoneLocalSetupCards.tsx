import {
  PHONE_CONTROL_GUARD_MODES,
  type PhoneControlDiagnostics,
  type PhoneControlGuardMode,
  type PhoneControlKeyEvent,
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
import {
  PHONE_CONTROL_ACTION_COPY_KEYS,
  PHONE_CONTROL_CAPABILITY_COPY_KEYS,
  PHONE_CONTROL_KEY_EVENT_COPY_KEYS,
  type PhoneControlCopyKey,
  type PhoneControlTranslator,
} from "../../../custom/phoneControl/phoneControlCopy";
import {
  clearPhoneControlActionHistory,
  usePhoneControlActionHistory,
  type PhoneControlActionHistoryEntry,
  type PhoneControlHistoryOutcome,
  type PhoneControlSwipeDirection,
} from "../../../custom/phoneControl/phoneControlExecutor";
import {
  clearPhoneControlEmergencyStop,
  DEFAULT_IOS_WDA_URL,
  getPhoneControlSettings,
  isDefaultIosWdaUrl,
  subscribePhoneControlSettings,
  triggerPhoneControlEmergencyStop,
  updatePhoneControlSettings,
  type PhoneControlSettings,
} from "../../../custom/phoneControl/phoneControlSettings";
import { getLocalProvidersSnapshot } from "../../../custom/phoneLocal/phoneLocalDb";
import {
  PHONE_LOCAL_ENVIRONMENT_ID,
  PHONE_LOCAL_PROJECT_ID,
} from "../../../custom/phoneLocal/phoneLocalProjection";
import {
  createPhoneControlDiagnosticsStore,
  summarizeLocalModelReadiness,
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
import { serverEnvironment } from "../../../state/server";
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
  if (!snapshot.projects.some((project) => project.id === PHONE_LOCAL_PROJECT_ID)) {
    return false;
  }
  const hasLocalModels = summarizeLocalModelReadiness(getLocalProvidersSnapshot()).ready;
  if (!hasLocalModels) return true;
  const serverConfig = appAtomRegistry.get(
    serverEnvironment.configValueAtom(PHONE_LOCAL_ENVIRONMENT_ID),
  );
  return Boolean(serverConfig?.providers.some((provider) => provider.models.length > 0));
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
  const unsubServerConfig = appAtomRegistry.subscribe(
    serverEnvironment.configValueAtom(PHONE_LOCAL_ENVIRONMENT_ID),
    listener,
  );
  return () => {
    unsubPresentation();
    unsubShell();
    unsubServerConfig();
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

const GUARD_MODE_DESCRIPTIONS: Readonly<Record<PhoneControlGuardMode, PhoneControlCopyKey>> = {
  always: "Every tap, swipe, typing, or app launch will ask for your confirmation first.",
  sensitive:
    "Routine browsing runs automatically; payments, transfers, deletions, passwords, verification codes, app launches, and system settings still ask first.",
  trusted:
    "All phone-control actions run without popups. Tap Emergency Stop below anytime to block everything immediately.",
};

const CONTROL_MODE_COPY_KEYS: Readonly<
  Record<PhoneControlDiagnostics["controlMode"], PhoneControlCopyKey>
> = {
  android_accessibility: "Android Accessibility",
  ios_wda: "iOS WDA Bridge",
  ios_shortcuts_only: "iOS Shortcuts Only",
  unavailable: "Unavailable",
};

const SWIPE_DIRECTION_COPY_KEYS: Readonly<Record<PhoneControlSwipeDirection, PhoneControlCopyKey>> =
  {
    up: "Swipe up",
    down: "Swipe down",
    left: "Swipe left",
    right: "Swipe right",
  };

const HISTORY_OUTCOME_COPY_KEYS: Readonly<Record<PhoneControlHistoryOutcome, PhoneControlCopyKey>> =
  {
    success: "Succeeded",
    denied: "Denied",
    blocked: "Blocked",
    failed: "Failed",
  };

const LEGACY_DEFAULT_WDA_NOISE_PATTERN =
  /WebDriverAgent|Could not connect|127\.0\.0\.1:8100|0x8160|0x8150|iloader|LocalDevVPN/iu;

function isKnownKeyEvent(value: string): value is PhoneControlKeyEvent {
  return Object.hasOwn(PHONE_CONTROL_KEY_EVENT_COPY_KEYS, value);
}

function formatHistoryTarget(
  entry: PhoneControlActionHistoryEntry,
  t: PhoneControlTranslator,
): string | null {
  if (entry.action === "keyevent" && entry.target && isKnownKeyEvent(entry.target)) {
    return t(PHONE_CONTROL_KEY_EVENT_COPY_KEYS[entry.target]);
  }
  if (entry.target) {
    return entry.target;
  }
  if (entry.action === "swipe" && entry.swipeDirection) {
    return t(SWIPE_DIRECTION_COPY_KEYS[entry.swipeDirection]);
  }
  return null;
}

function formatHistoryClock(timestamp: number): string {
  const date = new Date(timestamp);
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  const ss = String(date.getSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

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
      ? t("Full-screen control ready (WDA connected)")
      : iosShortcutsReady
        ? t("Basic control ready (Shortcuts & app launch)")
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
  readonly onRunDiagnostics: () => Promise<PhoneControlDiagnostics | null> | void;
}) {
  const { t, settings, diagnostics, checkingDiagnostics } = props;
  const isAndroid = Platform.OS === "android";
  const [expanded, setExpanded] = useState(false);
  const [guideExpanded, setGuideExpanded] = useState(false);
  const [wdaTestNotice, setWdaTestNotice] = useState<{
    readonly tone: "ok" | "neutral";
    readonly text: string;
  } | null>(null);

  const effectiveWdaUrl = props.wdaDraft ?? settings.iosWdaUrl;
  const usingDefaultWdaUrl = isDefaultIosWdaUrl(effectiveWdaUrl);
  const iosWdaConnected = diagnostics?.iosWdaReachable === true;
  const iosShortcutsReady = diagnostics?.iosShortcutsAvailable !== false;

  const headerTitle = isAndroid
    ? t("Diagnostics Details")
    : t("Advanced: iOS Full-Screen WDA Bridge (Optional)");

  const statusReady = isAndroid
    ? diagnostics?.accessibilityEnabled === true
    : iosWdaConnected || iosShortcutsReady;
  const statusLabel = isAndroid
    ? diagnostics?.accessibilityEnabled === true
      ? t("Ready")
      : t("Needs Setup")
    : iosWdaConnected
      ? t("WDA Connected")
      : iosShortcutsReady
        ? t("Basic Ready")
        : t("Needs Setup");

  const visibleIssues = (diagnostics?.issues ?? []).filter((issue) => {
    if (isAndroid || iosWdaConnected) return true;
    if (usingDefaultWdaUrl && wdaTestNotice === null) {
      return !LEGACY_DEFAULT_WDA_NOISE_PATTERN.test(issue);
    }
    return true;
  });

  const visibleGuidance = (diagnostics?.guidance ?? []).filter((step) => {
    if (isAndroid || iosWdaConnected) return true;
    if (usingDefaultWdaUrl && wdaTestNotice === null) {
      return !LEGACY_DEFAULT_WDA_NOISE_PATTERN.test(step);
    }
    return true;
  });

  const handleTestWdaOrDiagnostics = async () => {
    setWdaTestNotice(null);
    const result = await props.onRunDiagnostics();
    if (isAndroid) return;
    const testedUrl = effectiveWdaUrl.trim() || DEFAULT_IOS_WDA_URL;
    if (result?.iosWdaReachable) {
      setWdaTestNotice({
        tone: "ok",
        text: t("WDA bridge connected ({url}).", { url: testedUrl }),
      });
    } else {
      setWdaTestNotice({
        tone: "neutral",
        text: t(
          "No local WDA service detected at {url}. Shortcuts and app launches still work normally.",
          { url: testedUrl },
        ),
      });
    }
  };

  return (
    <SettingsSection title={isAndroid ? t("Phone Control Capabilities") : undefined}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={() => {
          void Haptics.selectionAsync();
          setExpanded((current) => !current);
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
            <View className="flex-row flex-wrap items-center gap-2">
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
              <Button
                label={checkingDiagnostics ? t("Checking…") : t("Run Diagnostics")}
                icon="stethoscope"
                tone="secondary"
                size="compact"
                loading={checkingDiagnostics}
                onPress={() => void handleTestWdaOrDiagnostics()}
              />
            </View>
          ) : (
            <View className="gap-2.5">
              <View className="gap-1.5">
                <Text className="text-xs font-t3-medium text-foreground-muted">
                  {t("WDA Bridge URL")}
                </Text>
                <AppTextInput
                  value={effectiveWdaUrl}
                  onChangeText={(value) => {
                    setWdaTestNotice(null);
                    props.onChangeWdaDraft(value);
                  }}
                  onBlur={props.onCommitWdaUrl}
                  onSubmitEditing={props.onCommitWdaUrl}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  placeholder={DEFAULT_IOS_WDA_URL}
                  className="min-h-10 rounded-xl border border-border-subtle bg-subtle/50 px-3 py-2 font-mono text-xs text-foreground"
                />
              </View>

              <View className="flex-row items-center gap-2">
                <Button
                  label={checkingDiagnostics ? t("Testing…") : t("Test WDA Connection")}
                  icon="stethoscope"
                  tone="secondary"
                  size="compact"
                  loading={checkingDiagnostics}
                  onPress={() => void handleTestWdaOrDiagnostics()}
                />
              </View>

              {wdaTestNotice ? (
                <View
                  className={cn(
                    "rounded-xl border px-3 py-2",
                    wdaTestNotice.tone === "ok"
                      ? "border-primary/25 bg-primary/10"
                      : "border-border-subtle bg-subtle/60",
                  )}
                  style={{ borderWidth: StyleSheet.hairlineWidth }}
                >
                  <Text
                    className={cn(
                      "text-xs leading-relaxed",
                      wdaTestNotice.tone === "ok" ? "text-primary-text" : "text-foreground-muted",
                    )}
                  >
                    {wdaTestNotice.text}
                  </Text>
                </View>
              ) : null}
            </View>
          )}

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
                      <View key={cap} className="rounded-lg bg-subtle px-2.5 py-1">
                        <Text className="text-2xs font-t3-medium text-foreground">
                          {t(PHONE_CONTROL_CAPABILITY_COPY_KEYS[cap])}
                        </Text>
                      </View>
                    ))}
                  </View>
                </View>
              ) : null}

              {visibleIssues.length > 0 ? (
                <View className="gap-1">
                  <Text
                    className={cn(
                      "text-xs font-t3-medium",
                      isAndroid ? "text-danger-foreground" : "text-foreground-muted",
                    )}
                  >
                    {t("Issues")}
                  </Text>
                  {visibleIssues.map((issue) => (
                    <Text
                      key={issue}
                      className={cn(
                        "text-xs leading-relaxed",
                        isAndroid ? "text-danger-foreground" : "text-foreground-muted",
                      )}
                    >
                      • {issue}
                    </Text>
                  ))}
                </View>
              ) : null}

              {visibleGuidance.length > 0 ? (
                <View className="gap-1">
                  <Text className="text-xs font-t3-medium text-foreground-muted">
                    {t("Guidance")}
                  </Text>
                  {visibleGuidance.map((step, idx) => (
                    <Text key={step} className="text-xs leading-relaxed text-foreground">
                      {idx + 1}. {step}
                    </Text>
                  ))}
                </View>
              ) : null}
            </View>
          ) : null}

          {!isAndroid ? (
            <View className="border-t border-border-subtle pt-2.5">
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: guideExpanded }}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setGuideExpanded((current) => !current);
                }}
                className="flex-row items-center justify-between gap-2 py-1 active:opacity-75"
              >
                <View className="flex-row items-center gap-1.5">
                  <SymbolView
                    name="info.circle"
                    size={14}
                    tintColorClassName="accent-icon-muted"
                    type="monochrome"
                  />
                  <Text className="text-xs font-t3-medium text-foreground-muted">
                    {t("New iPhone Pairing & Image Guide")}
                  </Text>
                </View>
                <SymbolView
                  name={guideExpanded ? "chevron.up" : "chevron.down"}
                  size={13}
                  tintColorClassName="accent-icon-muted"
                  type="monochrome"
                />
              </Pressable>
              {guideExpanded ? (
                <View className="gap-1.5 pt-2">
                  <Text className="text-2xs leading-relaxed text-foreground-muted">
                    1.{" "}
                    {t(
                      "Basic shortcuts and app launches work immediately without configuring WDA.",
                    )}
                  </Text>
                  <Text className="text-2xs leading-relaxed text-foreground-muted">
                    2.{" "}
                    {t(
                      "Only set up WDA when you need full-screen UI inspection, tap/swipe gestures, or screenshots.",
                    )}
                  </Text>
                  <Text className="text-2xs leading-relaxed text-foreground-muted">
                    3.{" "}
                    {t(
                      "For newer iPhones, use the latest Xcode developer image or a computer-mounted WDA URL; local 127.0.0.1 loopback requires USB pairing and LocalDevVPN.",
                    )}
                  </Text>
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
  const history = usePhoneControlActionHistory();
  const [historyExpanded, setHistoryExpanded] = useState(false);

  return (
    <SettingsSection title={t("Safety Guard & Device Settings")}>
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
        <Text className="text-xs leading-relaxed text-foreground-muted">
          {t(GUARD_MODE_DESCRIPTIONS[settings.guardMode])}
        </Text>
        <View
          className="flex-row items-start gap-2 rounded-xl border border-border-subtle bg-subtle/50 px-3 py-2.5"
          style={{ borderWidth: StyleSheet.hairlineWidth }}
        >
          <View className="pt-0.5">
            <SymbolView
              name="exclamationmark.shield"
              size={14}
              tintColorClassName="accent-primary"
              type="monochrome"
            />
          </View>
          <View className="min-w-0 flex-1 gap-0.5">
            <Text className="text-2xs font-t3-semibold text-foreground">
              {t("Financial & sensitive protection")}
            </Text>
            <Text className="text-2xs leading-relaxed text-foreground-muted">
              {t(
                "By default, payment apps, bank transfers, passwords, verification codes, deletions, and system settings require your confirmation.",
              )}
            </Text>
          </View>
        </View>
      </View>

      <View className="border-t border-border-subtle">
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: historyExpanded }}
          onPress={() => {
            void Haptics.selectionAsync();
            setHistoryExpanded((current) => !current);
          }}
          className="flex-row items-center justify-between gap-2 px-4 py-3.5 active:opacity-75"
        >
          <View className="flex-row items-center gap-2">
            <SymbolView
              name="clock"
              size={15}
              tintColorClassName="accent-icon-muted"
              type="monochrome"
            />
            <Text className="text-sm font-t3-medium text-foreground">{t("Recent Activity")}</Text>
          </View>
          <View className="flex-row items-center gap-2">
            <Text className="text-xs text-foreground-muted">
              {t("{count} items", { count: history.length })}
            </Text>
            <SymbolView
              name={historyExpanded ? "chevron.up" : "chevron.down"}
              size={14}
              tintColorClassName="accent-icon-muted"
              type="monochrome"
            />
          </View>
        </Pressable>

        {historyExpanded ? (
          <View className="gap-2.5 border-t border-border-subtle px-4 py-3">
            {history.length === 0 ? (
              <Text className="text-2xs leading-relaxed text-foreground-muted">
                {t(
                  "No phone-control actions yet this session. Actions stay in memory only, and screen contents or passwords are never recorded.",
                )}
              </Text>
            ) : (
              <>
                <View className="gap-2">
                  {history.map((entry) => {
                    const targetText = formatHistoryTarget(entry, t);
                    const isSuccess = entry.outcome === "success";
                    return (
                      <View
                        key={entry.id}
                        className="flex-row items-center justify-between gap-2 rounded-xl bg-subtle/50 px-3 py-2"
                      >
                        <View className="min-w-0 flex-1 gap-0.5">
                          <View className="flex-row flex-wrap items-center gap-1.5">
                            <Text className="text-xs font-t3-semibold text-foreground">
                              {t(PHONE_CONTROL_ACTION_COPY_KEYS[entry.action])}
                            </Text>
                            {targetText ? (
                              <Text
                                numberOfLines={1}
                                className="min-w-0 shrink text-2xs text-foreground-muted"
                              >
                                · {targetText}
                              </Text>
                            ) : null}
                          </View>
                          <Text className="text-3xs text-foreground-muted">
                            {entry.source === "remote" ? t("Remote PC") : t("Local")} ·{" "}
                            {formatHistoryClock(entry.timestamp)}
                          </Text>
                        </View>
                        <View
                          className={cn(
                            "rounded-full px-2 py-0.5",
                            isSuccess
                              ? "bg-adaptive-emerald-500-a12-a16"
                              : "bg-adaptive-amber-500-a12-a16",
                          )}
                        >
                          <Text
                            className={cn(
                              "text-3xs font-t3-semibold",
                              isSuccess
                                ? "text-adaptive-emerald-700-300"
                                : "text-adaptive-amber-700-300",
                            )}
                          >
                            {t(HISTORY_OUTCOME_COPY_KEYS[entry.outcome])}
                          </Text>
                        </View>
                      </View>
                    );
                  })}
                </View>
                <View className="flex-row justify-end">
                  <Button
                    label={t("Clear History")}
                    tone="text"
                    size="compact"
                    onPress={() => {
                      void Haptics.selectionAsync();
                      clearPhoneControlActionHistory();
                    }}
                  />
                </View>
              </>
            )}
          </View>
        ) : null}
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
