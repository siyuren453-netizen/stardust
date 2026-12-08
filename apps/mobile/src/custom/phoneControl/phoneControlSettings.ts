import { PHONE_CONTROL_GUARD_MODES, type PhoneControlGuardMode } from "@t3tools/contracts";

import { kvGet, kvSet } from "../phoneLocal/phoneLocalDb";

const SETTINGS_KV_KEY = "phoneControl.settings.v1";
const DEVICE_ID_KV_KEY = "phoneControl.deviceId.v1";

export const DEFAULT_IOS_WDA_URL = "http://127.0.0.1:8100";
export const DEFAULT_IOS_TUNNEL_ADDRESS = "10.7.0.1";
export const DEFAULT_PHONE_DEVICE_LABEL = "我的手机";

export function isDefaultIosWdaUrl(rawUrl: string | null | undefined): boolean {
  const cleaned = (rawUrl ?? "").trim().replace(/\/+$/u, "");
  return cleaned.length === 0 || cleaned === DEFAULT_IOS_WDA_URL;
}

export interface PhoneControlSettings {
  readonly localRuntimeEnabled: boolean;
  readonly remoteControlEnabled: boolean;
  readonly guardMode: PhoneControlGuardMode;
  readonly emergencyStopped: boolean;
  readonly iosWdaUrl: string;
  readonly iosTunnelAddress: string;
  readonly deviceLabel: string;
}

const VALID_GUARD_MODES = new Set<string>(PHONE_CONTROL_GUARD_MODES);

function normalizeGuardMode(value: unknown): PhoneControlGuardMode {
  return typeof value === "string" && VALID_GUARD_MODES.has(value)
    ? (value as PhoneControlGuardMode)
    : "sensitive";
}

function defaultSettings(): PhoneControlSettings {
  return Object.freeze({
    localRuntimeEnabled: true,
    remoteControlEnabled: false,
    guardMode: "sensitive",
    emergencyStopped: false,
    iosWdaUrl: DEFAULT_IOS_WDA_URL,
    iosTunnelAddress: DEFAULT_IOS_TUNNEL_ADDRESS,
    deviceLabel: DEFAULT_PHONE_DEVICE_LABEL,
  });
}

let currentSettings: PhoneControlSettings = defaultSettings();
let hydrated = false;
let hydratePromise: Promise<PhoneControlSettings> | null = null;
let cachedDeviceId: string | null = null;

const listeners = new Set<() => void>();

function notifyListeners(): void {
  for (const listener of listeners) {
    listener();
  }
}

function mergeSettings(
  base: PhoneControlSettings,
  patch: Partial<PhoneControlSettings>,
): PhoneControlSettings {
  const next: PhoneControlSettings = Object.freeze({
    localRuntimeEnabled:
      typeof patch.localRuntimeEnabled === "boolean"
        ? patch.localRuntimeEnabled
        : base.localRuntimeEnabled,
    remoteControlEnabled:
      typeof patch.remoteControlEnabled === "boolean"
        ? patch.remoteControlEnabled
        : base.remoteControlEnabled,
    guardMode: patch.guardMode !== undefined ? normalizeGuardMode(patch.guardMode) : base.guardMode,
    emergencyStopped:
      typeof patch.emergencyStopped === "boolean" ? patch.emergencyStopped : base.emergencyStopped,
    iosWdaUrl:
      typeof patch.iosWdaUrl === "string"
        ? patch.iosWdaUrl.trim() || DEFAULT_IOS_WDA_URL
        : base.iosWdaUrl,
    iosTunnelAddress:
      typeof patch.iosTunnelAddress === "string"
        ? patch.iosTunnelAddress.trim() || DEFAULT_IOS_TUNNEL_ADDRESS
        : base.iosTunnelAddress,
    deviceLabel:
      typeof patch.deviceLabel === "string"
        ? patch.deviceLabel.trim() || DEFAULT_PHONE_DEVICE_LABEL
        : base.deviceLabel,
  });
  return next;
}

function settingsEqual(left: PhoneControlSettings, right: PhoneControlSettings): boolean {
  return (
    left.localRuntimeEnabled === right.localRuntimeEnabled &&
    left.remoteControlEnabled === right.remoteControlEnabled &&
    left.guardMode === right.guardMode &&
    left.emergencyStopped === right.emergencyStopped &&
    left.iosWdaUrl === right.iosWdaUrl &&
    left.iosTunnelAddress === right.iosTunnelAddress &&
    left.deviceLabel === right.deviceLabel
  );
}

async function resolveDefaultDeviceLabel(): Promise<string> {
  try {
    const device = await import("expo-device");
    const candidate =
      (typeof device.deviceName === "string" && device.deviceName.trim()) ||
      (typeof device.modelName === "string" && device.modelName.trim()) ||
      "";
    return candidate || DEFAULT_PHONE_DEVICE_LABEL;
  } catch {
    return DEFAULT_PHONE_DEVICE_LABEL;
  }
}

export function getPhoneControlSettings(): PhoneControlSettings {
  return currentSettings;
}

export function subscribePhoneControlSettings(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function updatePhoneControlSettings(
  patch: Partial<PhoneControlSettings>,
): PhoneControlSettings {
  const next = mergeSettings(currentSettings, patch);
  if (settingsEqual(currentSettings, next)) {
    return currentSettings;
  }
  currentSettings = next;
  notifyListeners();
  void kvSet(SETTINGS_KV_KEY, next);
  return currentSettings;
}

export function triggerPhoneControlEmergencyStop(): void {
  updatePhoneControlSettings({ emergencyStopped: true });
}

export function clearPhoneControlEmergencyStop(): void {
  updatePhoneControlSettings({ emergencyStopped: false });
}

export async function hydratePhoneControlSettings(): Promise<PhoneControlSettings> {
  if (hydrated) return currentSettings;
  if (hydratePromise !== null) return hydratePromise;
  hydratePromise = (async () => {
    try {
      const stored = await kvGet<Partial<PhoneControlSettings>>(SETTINGS_KV_KEY);
      let next = stored ? mergeSettings(currentSettings, stored) : currentSettings;
      if (!stored?.deviceLabel) {
        const detectedLabel = await resolveDefaultDeviceLabel();
        if (detectedLabel !== next.deviceLabel) {
          next = mergeSettings(next, { deviceLabel: detectedLabel });
        }
      }
      hydrated = true;
      if (!settingsEqual(currentSettings, next)) {
        currentSettings = next;
        notifyListeners();
      }
    } catch {
      hydrated = true;
    } finally {
      hydratePromise = null;
    }
    return currentSettings;
  })();
  return hydratePromise;
}

export async function getOrCreatePhoneControlDeviceId(): Promise<string> {
  if (cachedDeviceId) return cachedDeviceId;
  const stored = await kvGet<string>(DEVICE_ID_KV_KEY);
  if (typeof stored === "string" && stored.trim().length > 0) {
    cachedDeviceId = stored.trim();
    return cachedDeviceId;
  }
  const generated = `phone_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  cachedDeviceId = generated;
  await kvSet(DEVICE_ID_KV_KEY, generated);
  return generated;
}

export function __resetPhoneControlSettingsForTests(): void {
  hydrated = false;
  hydratePromise = null;
  cachedDeviceId = null;
  currentSettings = defaultSettings();
  notifyListeners();
}
