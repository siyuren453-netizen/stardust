import {
  PHONE_CONTROL_GUARD_MODES,
  type PhoneControlCapability,
  type PhoneControlDiagnostics,
  type PhoneControlGuardMode,
  type PhoneControlKeyEvent,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Haptics from "expo-haptics";
import * as Linking from "expo-linking";
import { useState, useSyncExternalStore } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text, AppTextInput } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import * as Dialog from "../../../components/ui/Dialog";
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
  revokePhoneControlTaskSession,
  usePhoneControlTaskGrant,
} from "../../../custom/phoneControl/phoneControlGuard";
import {
  clearPhoneControlEmergencyStop,
  DEFAULT_IOS_TUNNEL_ADDRESS,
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
import { beginForegroundHandoff } from "../../../lib/foreground-handoff";
import {
  clearIosPairingFile,
  executeNativePhoneControlAction,
  getIosPairingFileInfo,
  getNativePhoneControlDiagnostics,
  importIosPairingFile,
  openAndroidAccessibilitySettings,
  type IosPairingFileInfo,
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

export interface RefreshDiagnosticsProbeOptions {
  readonly iosTunnelAddress?: string | undefined;
  readonly explicitCoreDeviceProbe?: boolean | undefined;
  readonly explicitWdaTest?: boolean | undefined;
}

let pendingDiagnosticsProbe: RefreshDiagnosticsProbeOptions | null = null;

const diagnosticsStore = createPhoneControlDiagnosticsStore({
  runDiagnostics: (options) => {
    const probe = pendingDiagnosticsProbe;
    pendingDiagnosticsProbe = null;
    return getNativePhoneControlDiagnostics({
      ...options,
      iosTunnelAddress: probe?.iosTunnelAddress ?? getPhoneControlSettings().iosTunnelAddress,
      ...(probe?.explicitCoreDeviceProbe ? { explicitCoreDeviceProbe: true } : {}),
      ...(probe?.explicitWdaTest ? { explicitWdaTest: true } : {}),
    });
  },
  getSettings: getPhoneControlSettings,
  subscribeSettings: subscribePhoneControlSettings,
  subscribeAppActive,
});

export const subscribePhoneControlDiagnostics = diagnosticsStore.subscribe;
export const getPhoneControlDiagnosticsSnapshot = diagnosticsStore.getSnapshot;
export function refreshPhoneControlDiagnostics(
  overrideIosWdaUrl?: string,
  options?: RefreshDiagnosticsProbeOptions,
): Promise<PhoneControlDiagnostics | null> {
  pendingDiagnosticsProbe = options ?? null;
  return diagnosticsStore.refresh(overrideIosWdaUrl);
}

let pairingInfoSnapshot: IosPairingFileInfo | null = null;
let pairingInfoLoaded = false;
const pairingInfoListeners = new Set<() => void>();

function emitPairingInfo(next: IosPairingFileInfo | null): void {
  pairingInfoSnapshot = next;
  for (const listener of pairingInfoListeners) {
    listener();
  }
}

async function refreshIosPairingFileInfo(): Promise<IosPairingFileInfo | null> {
  if (Platform.OS !== "ios") return null;
  try {
    const info = await getIosPairingFileInfo();
    pairingInfoLoaded = true;
    emitPairingInfo(info);
    return info;
  } catch {
    return pairingInfoSnapshot;
  }
}

function subscribeIosPairingFileInfo(listener: () => void): () => void {
  pairingInfoListeners.add(listener);
  if (pairingInfoListeners.size === 1 && Platform.OS === "ios" && !pairingInfoLoaded) {
    void refreshIosPairingFileInfo();
  }
  return () => {
    pairingInfoListeners.delete(listener);
  };
}

function useIosPairingFileInfo(): IosPairingFileInfo | null {
  return useSyncExternalStore(
    subscribeIosPairingFileInfo,
    () => pairingInfoSnapshot,
    () => pairingInfoSnapshot,
  );
}

const IOS_NATIVE_TOOL_CAPABILITIES: ReadonlyArray<PhoneControlCapability> = [
  "reminders",
  "calendar",
  "contacts",
  "sms_draft",
  "navigation",
  "ocr",
];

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
  ios_coredevice: "iOS CoreDevice Bridge",
  ios_wda: "iOS WDA Bridge",
  ios_native_tools: "iOS Native System Tools",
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

async function openIosShortcutsCheck(
  iosWdaUrl: string,
  iosTunnelAddress: string,
): Promise<boolean> {
  const nativeResult = await executeNativePhoneControlAction(
    { action: "open_app", target: "shortcuts://" },
    { iosWdaUrl, iosTunnelAddress },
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

function abbreviateUdid(udid: string | null | undefined): string | null {
  const trimmed = udid?.trim();
  if (!trimmed) return null;
  if (trimmed.length <= 14) return trimmed;
  return `${trimmed.slice(0, 8)}…${trimmed.slice(-4)}`;
}

function formatPairingDeviceLabel(
  info: IosPairingFileInfo | null,
  diagnostics: PhoneControlDiagnostics | null,
): string | null {
  const name = info?.deviceName?.trim() || diagnostics?.iosPairingDeviceName?.trim() || null;
  const shortUdid = abbreviateUdid(info?.udid);
  if (name && shortUdid) return `${name} (${shortUdid})`;
  return name ?? shortUdid;
}

function countUiTreeTextItems(data: unknown): number {
  const seen = new Set<string>();
  const addText = (value: unknown) => {
    if (typeof value === "string") {
      const trimmed = value.trim();
      if (trimmed.length > 0) seen.add(trimmed);
    }
  };
  const visitList = (items: ReadonlyArray<unknown>) => {
    for (const item of items) {
      if (typeof item === "string") {
        addText(item);
      } else if (item && typeof item === "object") {
        const node = item as Record<string, unknown>;
        addText(node.text);
        addText(node.contentDescription);
        addText(node.label);
      }
    }
  };
  if (Array.isArray(data)) {
    visitList(data);
    return seen.size;
  }
  if (data && typeof data === "object") {
    const record = data as Record<string, unknown>;
    if (Array.isArray(record.texts)) visitList(record.texts);
    if (Array.isArray(record.nodes)) visitList(record.nodes);
    if (Array.isArray(record.elements)) visitList(record.elements);
  }
  return seen.size;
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
  readonly onOpenIosControlSetup?: () => void;
}) {
  const { t, settings, bridgeStatus, modelReadiness, diagnostics, checkingDiagnostics } = props;

  const isAndroid = Platform.OS === "android";
  const androidReady = diagnostics?.accessibilityEnabled === true;
  const iosCoreDeviceConnected = diagnostics?.iosCoreDeviceConnected === true;
  const iosWdaConnected = diagnostics?.iosWdaReachable === true;

  const step1Subtitle = modelReadiness.ready
    ? t("Ready · {providers} provider(s) · {models} model(s)", {
        providers: modelReadiness.readyProviderCount,
        models: modelReadiness.modelCount,
      })
    : props.hasAnyProviders
      ? t("Add model IDs or enable a provider")
      : t("Not connected yet");

  const step2DotTone = isAndroid ? (androidReady ? "ready" : "warning") : "ready";

  const step2Subtitle = isAndroid
    ? androidReady
      ? t("Accessibility ready · {count} capabilities", {
          count: diagnostics?.capabilities.length ?? 0,
        })
      : diagnostics === null && checkingDiagnostics
        ? t("Checking accessibility status…")
        : t("Accessibility not enabled")
    : iosCoreDeviceConnected && iosWdaConnected
      ? t("Full-screen reading & tapping ready")
      : iosCoreDeviceConnected
        ? t("Native tools + cross-app screen reading ready")
        : t("Native system tools ready (Reminders / Contacts / SMS / Maps)");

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
              {!iosCoreDeviceConnected && props.onOpenIosControlSetup ? (
                <Button
                  label={t("Enable Screen Read")}
                  icon="eye"
                  tone="secondary"
                  size="compact"
                  onPress={props.onOpenIosControlSetup}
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
  readonly tunnelDraft: string | null;
  readonly onChangeWdaDraft: (value: string) => void;
  readonly onCommitWdaUrl: () => void;
  readonly onChangeTunnelDraft: (value: string) => void;
  readonly onCommitTunnelAddress: () => void;
  readonly onRunDiagnostics: (
    options?: Pick<RefreshDiagnosticsProbeOptions, "explicitCoreDeviceProbe" | "explicitWdaTest">,
  ) => Promise<PhoneControlDiagnostics | null> | void;
}) {
  if (Platform.OS !== "android") {
    return <IosPhoneControlCard {...props} />;
  }
  return <AndroidDiagnosticsCard {...props} />;
}

function AndroidDiagnosticsCard(props: {
  readonly t: PhoneControlTranslator;
  readonly diagnostics: PhoneControlDiagnostics | null;
  readonly checkingDiagnostics: boolean;
  readonly onRunDiagnostics: () => Promise<PhoneControlDiagnostics | null> | void;
}) {
  const { t, diagnostics, checkingDiagnostics } = props;
  const [expanded, setExpanded] = useState(false);
  const ready = diagnostics?.accessibilityEnabled === true;

  return (
    <SettingsSection title={t("Phone Control Capabilities")}>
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
          {t("Diagnostics Details")}
        </Text>
        <View className="flex-row items-center gap-2">
          <StatusPill ready={ready} label={ready ? t("Ready") : t("Needs Setup")} />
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
              onPress={() => void props.onRunDiagnostics()}
            />
          </View>

          {diagnostics ? (
            <DiagnosticsDetailsSection
              t={t}
              diagnostics={diagnostics}
              issues={diagnostics.issues}
              guidance={diagnostics.guidance}
              highlightIssuesAsDanger
            />
          ) : null}
        </View>
      ) : null}
    </SettingsSection>
  );
}

async function withPickedPairingFile(onFile: (content: string, name: string) => Promise<void>) {
  const endHandoff = beginForegroundHandoff();
  let cachedPickedUri: string | null = null;
  try {
    const { getDocumentAsync } = await import("expo-document-picker");
    const picked = await getDocumentAsync({ multiple: false, copyToCacheDirectory: true });
    if (picked.canceled || !picked.assets[0]) return;
    const asset = picked.assets[0];
    cachedPickedUri = asset.uri;
    const { File } = await import("expo-file-system");
    await onFile(await new File(asset.uri).base64(), asset.name);
  } finally {
    if (cachedPickedUri) {
      try {
        const { File } = await import("expo-file-system");
        new File(cachedPickedUri).delete();
      } catch {
        // The picker copy may have already been removed.
      }
    }
    endHandoff();
  }
}

function IosPhoneControlCard(props: {
  readonly t: PhoneControlTranslator;
  readonly settings: PhoneControlSettings;
  readonly diagnostics: PhoneControlDiagnostics | null;
  readonly checkingDiagnostics: boolean;
  readonly wdaDraft: string | null;
  readonly tunnelDraft: string | null;
  readonly onChangeWdaDraft: (value: string) => void;
  readonly onCommitWdaUrl: () => void;
  readonly onChangeTunnelDraft: (value: string) => void;
  readonly onCommitTunnelAddress: () => void;
  readonly onRunDiagnostics: (
    options?: Pick<RefreshDiagnosticsProbeOptions, "explicitCoreDeviceProbe" | "explicitWdaTest">,
  ) => Promise<PhoneControlDiagnostics | null> | void;
}) {
  const { t, settings, diagnostics, checkingDiagnostics } = props;
  const pairingInfo = useIosPairingFileInfo();
  const [advancedExpanded, setAdvancedExpanded] = useState(false);
  const [importingPairing, setImportingPairing] = useState(false);
  const [testingScreenRead, setTestingScreenRead] = useState(false);
  const [testingShortcuts, setTestingShortcuts] = useState(false);
  const [pairingFeedback, setPairingFeedback] = useState<{
    readonly tone: "ok" | "error" | "neutral";
    readonly text: string;
  } | null>(null);
  const [tunnelFeedback, setTunnelFeedback] = useState<{
    readonly tone: "ok" | "error" | "neutral";
    readonly text: string;
  } | null>(null);
  const [wdaFeedback, setWdaFeedback] = useState<{
    readonly tone: "ok" | "neutral";
    readonly text: string;
  } | null>(null);
  const [shortcutFeedback, setShortcutFeedback] = useState<{
    readonly tone: "ok" | "error";
    readonly text: string;
  } | null>(null);

  const effectiveTunnelAddress = props.tunnelDraft ?? settings.iosTunnelAddress;
  const effectiveWdaUrl = props.wdaDraft ?? settings.iosWdaUrl;
  const usingDefaultWdaUrl = isDefaultIosWdaUrl(effectiveWdaUrl);

  const pairingImported =
    pairingInfo?.imported === true || diagnostics?.iosPairingFileImported === true;
  const pairingDeviceLabel = formatPairingDeviceLabel(pairingInfo, diagnostics);
  const iosCoreDeviceConnected = diagnostics?.iosCoreDeviceConnected === true;
  const iosWdaConnected = diagnostics?.iosWdaReachable === true;

  const coreDevicePillReady = iosCoreDeviceConnected;
  const coreDevicePillLabel =
    iosCoreDeviceConnected && iosWdaConnected
      ? t("Full Control Ready")
      : iosCoreDeviceConnected
        ? t("CoreDevice Connected")
        : pairingImported
          ? t("Tunnel Offline")
          : t("Pairing Needed");

  const visibleIssues = (diagnostics?.issues ?? []).filter((issue) => {
    if (iosWdaConnected) return true;
    if (usingDefaultWdaUrl && wdaFeedback === null) {
      return !LEGACY_DEFAULT_WDA_NOISE_PATTERN.test(issue);
    }
    return true;
  });

  const visibleGuidance = (diagnostics?.guidance ?? []).filter((step) => {
    if (iosWdaConnected) return true;
    if (usingDefaultWdaUrl && wdaFeedback === null) {
      return !LEGACY_DEFAULT_WDA_NOISE_PATTERN.test(step);
    }
    return true;
  });

  const handleImportPairingFile = async () => {
    if (importingPairing) return;
    void Haptics.selectionAsync();
    setImportingPairing(true);
    setPairingFeedback(null);
    await withPickedPairingFile(async (base64Content, fileName) => {
      if (!base64Content || base64Content.trim().length === 0) {
        setPairingFeedback({ tone: "error", text: t("Selected file is empty.") });
        return;
      }
      const imported = await importIosPairingFile(base64Content, fileName);
      if (!imported.ok) {
        setPairingFeedback({
          tone: "error",
          text: t("Failed to import pairing file: {error}", {
            error: imported.error || t("Unknown error"),
          }),
        });
        return;
      }
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      const nextInfo = imported.info ?? (await refreshIosPairingFileInfo());
      if (imported.info) {
        pairingInfoLoaded = true;
        emitPairingInfo(imported.info);
      }
      const nextDevice = formatPairingDeviceLabel(nextInfo, diagnostics);
      setPairingFeedback({
        tone: "ok",
        text: nextDevice
          ? t("Pairing file imported ({device}).", { device: nextDevice })
          : t("Pairing file imported."),
      });
      await props.onRunDiagnostics({ explicitCoreDeviceProbe: true });
    })
      .catch((error: unknown) => {
        setPairingFeedback({
          tone: "error",
          text: t("Failed to import pairing file: {error}", {
            error: error instanceof Error ? error.message : String(error),
          }),
        });
      })
      .finally(() => setImportingPairing(false));
  };

  const handleRemovePairingFile = () => {
    Dialog.confirm({
      title: t("Remove pairing file?"),
      message: t("Cross-app screen reading will pause until you import a pairing file again."),
      confirmText: t("Remove"),
      destructive: true,
      onConfirm: () => {
        void (async () => {
          const cleared = await clearIosPairingFile().catch(() => false);
          if (cleared) {
            pairingInfoLoaded = true;
            emitPairingInfo({ imported: false });
            setPairingFeedback({ tone: "neutral", text: t("Pairing file removed.") });
            await props.onRunDiagnostics({ explicitCoreDeviceProbe: false });
          } else {
            setPairingFeedback({ tone: "error", text: t("Failed to remove pairing file.") });
          }
        })();
      },
    });
  };

  const handleCheckCoreDeviceConnection = async () => {
    setTunnelFeedback(null);
    const testedAddress = effectiveTunnelAddress.trim() || DEFAULT_IOS_TUNNEL_ADDRESS;
    const result = await props.onRunDiagnostics({ explicitCoreDeviceProbe: true });
    if (result?.iosCoreDeviceConnected) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setTunnelFeedback({
        tone: "ok",
        text: t("CoreDevice tunnel connected ({address}).", { address: testedAddress }),
      });
    } else {
      setTunnelFeedback({
        tone: "neutral",
        text: t("CoreDevice tunnel not reachable at {address}. Open LocalDevVPN and try again.", {
          address: testedAddress,
        }),
      });
    }
  };

  const handleTestScreenRead = async () => {
    if (testingScreenRead) return;
    void Haptics.selectionAsync();
    props.onCommitTunnelAddress();
    props.onCommitWdaUrl();
    setTestingScreenRead(true);
    setTunnelFeedback(null);
    const nextTunnel = effectiveTunnelAddress.trim() || DEFAULT_IOS_TUNNEL_ADDRESS;
    const nextWda = effectiveWdaUrl.trim() || DEFAULT_IOS_WDA_URL;
    await executeNativePhoneControlAction(
      { action: "ui_tree", maxDepth: 10, maxNodes: 120 },
      { iosWdaUrl: nextWda, iosTunnelAddress: nextTunnel },
    )
      .then((result) => {
        if (result.ok) {
          const count = countUiTreeTextItems(result.data);
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          setTunnelFeedback({
            tone: "ok",
            text:
              count > 0
                ? t("Read {count} screen text item(s) successfully.", { count })
                : t("Screen read succeeded (0 text elements on current view)."),
          });
        } else {
          setTunnelFeedback({
            tone: "error",
            text: t("Screen read failed: {error}", {
              error: result.errorMessage || t("Unknown error"),
            }),
          });
        }
      })
      .catch((error: unknown) => {
        setTunnelFeedback({
          tone: "error",
          text: t("Screen read failed: {error}", {
            error: error instanceof Error ? error.message : String(error),
          }),
        });
      })
      .finally(() => setTestingScreenRead(false));
  };

  const handleTestWdaConnection = async () => {
    setWdaFeedback(null);
    const testedUrl = effectiveWdaUrl.trim() || DEFAULT_IOS_WDA_URL;
    const result = await props.onRunDiagnostics({ explicitWdaTest: true });
    if (result?.iosWdaReachable) {
      setWdaFeedback({
        tone: "ok",
        text: t("WDA bridge connected ({url}).", { url: testedUrl }),
      });
    } else {
      setWdaFeedback({
        tone: "neutral",
        text: t(
          "No local WDA service detected at {url}. Built-in tools and CoreDevice still work normally.",
          { url: testedUrl },
        ),
      });
    }
  };

  const handleTestShortcuts = async () => {
    if (testingShortcuts) return;
    void Haptics.selectionAsync();
    setTestingShortcuts(true);
    setShortcutFeedback(null);
    const opened = await openIosShortcutsCheck(
      effectiveWdaUrl.trim() || DEFAULT_IOS_WDA_URL,
      effectiveTunnelAddress.trim() || DEFAULT_IOS_TUNNEL_ADDRESS,
    );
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
    <SettingsSection title={t("iOS Phone Control")}>
      <View className="gap-2.5 px-4 py-3.5">
        <View className="flex-row items-center justify-between gap-2">
          <Text className="min-w-0 flex-1 text-sm font-t3-semibold text-foreground">
            {t("Built-in System Tools (Ready Out of the Box)")}
          </Text>
          <StatusPill ready label={t("Ready to Use")} />
        </View>
        <View className="flex-row flex-wrap gap-1.5">
          {IOS_NATIVE_TOOL_CAPABILITIES.map((cap) => (
            <View key={cap} className="rounded-lg bg-subtle px-2.5 py-1">
              <Text className="text-2xs font-t3-medium text-foreground">
                {t(PHONE_CONTROL_CAPABILITY_COPY_KEYS[cap])}
              </Text>
            </View>
          ))}
        </View>
        <Text className="text-xs leading-relaxed text-foreground-muted">
          {t(
            "No pairing needed. Ask directly in chat, and every action still asks for your confirmation first.",
          )}
        </Text>
      </View>

      <View className="gap-3.5 border-t border-border-subtle px-4 py-3.5">
        <View className="flex-row items-center justify-between gap-2">
          <Text className="min-w-0 flex-1 text-sm font-t3-semibold text-foreground">
            {t("Cross-App Screen Reading & Control (CoreDevice)")}
          </Text>
          <StatusPill ready={coreDevicePillReady} label={coreDevicePillLabel} />
        </View>

        <View className="gap-2 rounded-2xl bg-subtle/45 p-3">
          <View className="flex-row items-center justify-between gap-2">
            <View className="min-w-0 flex-1 gap-0.5">
              <View className="flex-row items-center gap-2">
                <StatusDot tone={pairingImported ? "ready" : "warning"} />
                <Text className="min-w-0 flex-1 text-xs font-t3-semibold text-foreground">
                  {t("1. Pairing File (.mobiledevicepairing)")}
                </Text>
              </View>
              <Text className="pl-4.5 text-2xs text-foreground-muted">
                {pairingImported
                  ? pairingDeviceLabel
                    ? t("Imported · {device}", { device: pairingDeviceLabel })
                    : t("Imported")
                  : t("Not imported yet")}
              </Text>
            </View>
          </View>
          <View className="flex-row flex-wrap items-center gap-2 pl-4.5">
            {!pairingImported ? (
              <Button
                label={importingPairing ? t("Importing…") : t("Import Pairing File")}
                icon="tray.and.arrow.down"
                tone="primary"
                size="compact"
                loading={importingPairing}
                onPress={() => void handleImportPairingFile()}
              />
            ) : (
              <>
                <Button
                  label={importingPairing ? t("Importing…") : t("Re-import")}
                  icon="tray.and.arrow.down"
                  tone="secondary"
                  size="compact"
                  loading={importingPairing}
                  onPress={() => void handleImportPairingFile()}
                />
                <Button
                  label={t("Remove")}
                  tone="text"
                  size="compact"
                  disabled={importingPairing}
                  onPress={handleRemovePairingFile}
                />
              </>
            )}
          </View>
          {pairingFeedback ? (
            <Text
              className={cn(
                "pl-4.5 text-2xs leading-relaxed",
                pairingFeedback.tone === "ok"
                  ? "text-primary-text"
                  : pairingFeedback.tone === "error"
                    ? "text-danger-foreground"
                    : "text-foreground-muted",
              )}
            >
              {pairingFeedback.text}
            </Text>
          ) : null}
        </View>

        <View className="gap-2.5 rounded-2xl bg-subtle/45 p-3">
          <View className="flex-row items-center justify-between gap-2">
            <View className="min-w-0 flex-1 flex-row items-center gap-2">
              <StatusDot
                tone={iosCoreDeviceConnected ? "ready" : pairingImported ? "warning" : "muted"}
              />
              <Text className="min-w-0 flex-1 text-xs font-t3-semibold text-foreground">
                {t("2. Local Developer Tunnel (LocalDevVPN)")}
              </Text>
            </View>
            <Text
              className={cn(
                "text-2xs font-t3-medium",
                iosCoreDeviceConnected ? "text-adaptive-emerald-700-300" : "text-foreground-muted",
              )}
            >
              {iosCoreDeviceConnected ? t("Connected") : t("Not connected")}
            </Text>
          </View>

          <View className="gap-1 pl-4.5">
            <Text className="text-2xs font-t3-medium text-foreground-muted">
              {t("Tunnel Address")}
            </Text>
            <AppTextInput
              value={effectiveTunnelAddress}
              onChangeText={(value) => {
                setTunnelFeedback(null);
                props.onChangeTunnelDraft(value);
              }}
              onBlur={props.onCommitTunnelAddress}
              onSubmitEditing={props.onCommitTunnelAddress}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              placeholder={DEFAULT_IOS_TUNNEL_ADDRESS}
              className="min-h-10 rounded-xl border border-border-subtle bg-grouped-card px-3 py-2 font-mono text-xs text-foreground"
            />
          </View>

          <View className="flex-row flex-wrap items-center gap-2 pl-4.5">
            <Button
              label={checkingDiagnostics ? t("Checking…") : t("Check Connection")}
              icon="stethoscope"
              tone={pairingImported && !iosCoreDeviceConnected ? "primary" : "secondary"}
              size="compact"
              loading={checkingDiagnostics}
              onPress={() => void handleCheckCoreDeviceConnection()}
            />
            <Button
              label={testingScreenRead ? t("Reading…") : t("Test Screen Read")}
              icon="eye"
              tone="secondary"
              size="compact"
              loading={testingScreenRead}
              onPress={() => void handleTestScreenRead()}
            />
          </View>

          {tunnelFeedback ? (
            <View
              className={cn(
                "ml-4.5 rounded-xl border px-3 py-2",
                tunnelFeedback.tone === "ok"
                  ? "border-primary/25 bg-primary/10"
                  : tunnelFeedback.tone === "error"
                    ? "border-danger-border bg-danger/10"
                    : "border-border-subtle bg-grouped-card",
              )}
              style={{ borderWidth: StyleSheet.hairlineWidth }}
            >
              <Text
                className={cn(
                  "text-2xs leading-relaxed",
                  tunnelFeedback.tone === "ok"
                    ? "text-primary-text"
                    : tunnelFeedback.tone === "error"
                      ? "text-danger-foreground"
                      : "text-foreground-muted",
                )}
              >
                {tunnelFeedback.text}
              </Text>
            </View>
          ) : null}
        </View>

        {!iosCoreDeviceConnected ? (
          <View
            className="gap-1.5 rounded-2xl border border-border-subtle bg-subtle/35 px-3 py-2.5"
            style={{ borderWidth: StyleSheet.hairlineWidth }}
          >
            <View className="flex-row items-center gap-1.5">
              <SymbolView
                name="info.circle"
                size={13}
                tintColorClassName="accent-icon-muted"
                type="monochrome"
              />
              <Text className="text-2xs font-t3-semibold text-foreground">
                {t("3-Step Pairing Guide")}
              </Text>
            </View>
            <Text className="text-2xs leading-relaxed text-foreground-muted">
              1. {t("Enable Developer Mode in iPhone Settings > Privacy & Security.")}
            </Text>
            <Text className="text-2xs leading-relaxed text-foreground-muted">
              2. {t("Export .mobiledevicepairing from your computer and import it here.")}
            </Text>
            <Text className="text-2xs leading-relaxed text-foreground-muted">
              3. {t("Turn on LocalDevVPN, then tap Check Connection above.")}
            </Text>
          </View>
        ) : null}

        <View className="rounded-2xl bg-subtle/45">
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: advancedExpanded }}
            onPress={() => {
              void Haptics.selectionAsync();
              setAdvancedExpanded((current) => !current);
            }}
            className="flex-row items-center justify-between gap-2 px-3 py-3 active:opacity-75"
          >
            <View className="min-w-0 flex-1 gap-0.5">
              <View className="flex-row items-center gap-2">
                <StatusDot tone={iosWdaConnected ? "ready" : "muted"} />
                <Text className="min-w-0 flex-1 text-xs font-t3-semibold text-foreground">
                  {t("3. Tap Engine (XCTest / WDA)")}
                </Text>
              </View>
              <Text className="pl-4.5 text-2xs text-foreground-muted">
                {iosWdaConnected
                  ? t("WDA Connected")
                  : t("Advanced: Tap Engine & Compatibility (Optional)")}
              </Text>
            </View>
            <SymbolView
              name={advancedExpanded ? "chevron.up" : "chevron.down"}
              size={14}
              tintColorClassName="accent-icon-muted"
              type="monochrome"
            />
          </Pressable>

          {advancedExpanded ? (
            <View className="gap-3 border-t border-border-subtle px-3 py-3">
              <View className="gap-1.5">
                <Text className="text-2xs font-t3-medium text-foreground-muted">
                  {t("WDA Bridge URL")}
                </Text>
                <AppTextInput
                  value={effectiveWdaUrl}
                  onChangeText={(value) => {
                    setWdaFeedback(null);
                    props.onChangeWdaDraft(value);
                  }}
                  onBlur={props.onCommitWdaUrl}
                  onSubmitEditing={props.onCommitWdaUrl}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  placeholder={DEFAULT_IOS_WDA_URL}
                  className="min-h-10 rounded-xl border border-border-subtle bg-grouped-card px-3 py-2 font-mono text-xs text-foreground"
                />
              </View>

              <View className="flex-row flex-wrap items-center gap-2">
                <Button
                  label={checkingDiagnostics ? t("Testing…") : t("Test WDA Connection")}
                  icon="stethoscope"
                  tone="secondary"
                  size="compact"
                  loading={checkingDiagnostics}
                  onPress={() => void handleTestWdaConnection()}
                />
              </View>

              {wdaFeedback ? (
                <View
                  className={cn(
                    "rounded-xl border px-3 py-2",
                    wdaFeedback.tone === "ok"
                      ? "border-primary/25 bg-primary/10"
                      : "border-border-subtle bg-grouped-card",
                  )}
                  style={{ borderWidth: StyleSheet.hairlineWidth }}
                >
                  <Text
                    className={cn(
                      "text-2xs leading-relaxed",
                      wdaFeedback.tone === "ok" ? "text-primary-text" : "text-foreground-muted",
                    )}
                  >
                    {wdaFeedback.text}
                  </Text>
                </View>
              ) : null}

              <View className="gap-2 border-t border-border-subtle pt-2.5">
                <Text className="text-2xs font-t3-medium text-foreground-muted">
                  {t("Apple Shortcuts (Compatibility)")}
                </Text>
                <Button
                  label={t("Test Shortcuts")}
                  icon="play"
                  tone="secondary"
                  size="compact"
                  loading={testingShortcuts}
                  onPress={() => void handleTestShortcuts()}
                />
                {shortcutFeedback ? (
                  <Text
                    className={cn(
                      "text-2xs leading-relaxed",
                      shortcutFeedback.tone === "ok"
                        ? "text-primary-text"
                        : "text-danger-foreground",
                    )}
                  >
                    {shortcutFeedback.text}
                  </Text>
                ) : null}
              </View>

              {diagnostics ? (
                <DiagnosticsDetailsSection
                  t={t}
                  diagnostics={diagnostics}
                  issues={visibleIssues}
                  guidance={visibleGuidance}
                  highlightIssuesAsDanger={false}
                />
              ) : null}
            </View>
          ) : null}
        </View>
      </View>
    </SettingsSection>
  );
}

function DiagnosticsDetailsSection(props: {
  readonly t: PhoneControlTranslator;
  readonly diagnostics: PhoneControlDiagnostics;
  readonly issues: ReadonlyArray<string>;
  readonly guidance: ReadonlyArray<string>;
  readonly highlightIssuesAsDanger: boolean;
}) {
  const { t, diagnostics, issues, guidance, highlightIssuesAsDanger } = props;
  return (
    <View className="gap-2.5 border-t border-border-subtle pt-3">
      <View className="flex-row items-center justify-between gap-2">
        <Text className="text-xs font-t3-medium text-foreground-muted">{t("Control Mode")}</Text>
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
              <View key={cap} className="rounded-lg bg-grouped-card px-2.5 py-1">
                <Text className="text-2xs font-t3-medium text-foreground">
                  {t(PHONE_CONTROL_CAPABILITY_COPY_KEYS[cap])}
                </Text>
              </View>
            ))}
          </View>
        </View>
      ) : null}

      {issues.length > 0 ? (
        <View className="gap-1">
          <Text
            className={cn(
              "text-xs font-t3-medium",
              highlightIssuesAsDanger ? "text-danger-foreground" : "text-foreground-muted",
            )}
          >
            {t("Issues")}
          </Text>
          {issues.map((issue) => (
            <Text
              key={issue}
              className={cn(
                "text-xs leading-relaxed",
                highlightIssuesAsDanger ? "text-danger-foreground" : "text-foreground-muted",
              )}
            >
              • {issue}
            </Text>
          ))}
        </View>
      ) : null}

      {guidance.length > 0 ? (
        <View className="gap-1">
          <Text className="text-xs font-t3-medium text-foreground-muted">{t("Guidance")}</Text>
          {guidance.map((step, idx) => (
            <Text key={step} className="text-xs leading-relaxed text-foreground">
              {idx + 1}. {step}
            </Text>
          ))}
        </View>
      ) : null}
    </View>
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
  const taskGrant = usePhoneControlTaskGrant();
  const [historyExpanded, setHistoryExpanded] = useState(false);

  const taskGrantText =
    taskGrant && taskGrant.active
      ? taskGrant.remainingMs < 60_000
        ? t("Task grant active · <1 min left · Sensitive & privacy actions still ask")
        : t("Task grant active · {minutes} min left · Sensitive & privacy actions still ask", {
            minutes: Math.max(1, Math.ceil(taskGrant.remainingMs / 60_000)),
          })
      : null;

  return (
    <SettingsSection title={t("Safety Guard & Device Settings")}>
      {taskGrantText ? (
        <View className="gap-2.5 border-b border-border-subtle bg-primary/10 px-4 py-3">
          <View className="flex-row items-center justify-between gap-3">
            <View className="min-w-0 flex-1 flex-row items-start gap-2">
              <View className="pt-0.5">
                <SymbolView
                  name="timer"
                  size={15}
                  tintColorClassName="accent-primary"
                  type="monochrome"
                />
              </View>
              <Text className="min-w-0 flex-1 text-xs leading-relaxed font-t3-medium text-foreground">
                {taskGrantText}
              </Text>
            </View>
            <Button
              label={t("Revoke Now")}
              tone="secondary"
              size="compact"
              onPress={() => {
                void Haptics.selectionAsync();
                revokePhoneControlTaskSession();
              }}
            />
          </View>
        </View>
      ) : null}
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
