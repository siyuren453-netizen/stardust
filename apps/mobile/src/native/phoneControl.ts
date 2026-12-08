import {
  PHONE_CONTROL_CAPABILITIES,
  type PhoneControlActionPayload,
  type PhoneControlCapability,
  type PhoneControlDiagnostics,
  type PhoneControlGuardMode,
  type PhoneControlPlatform,
} from "@t3tools/contracts";
import { requireOptionalNativeModule } from "expo";
import { msg } from "gt-react-native";

import { getNativePlatformOS } from "../custom/nativePlatform";
import { m } from "../i18n/messages";

export interface NativePhoneControlActionResult {
  readonly ok: boolean;
  readonly data?: unknown;
  readonly errorCode?: string;
  readonly errorMessage?: string;
}

interface GlimmerPhoneControlNativeModule {
  getStatus(options?: Readonly<Record<string, unknown>>): Promise<unknown>;
  openAccessibilitySettings?(): Promise<boolean>;
  consumePendingAssistantPrompt?(): Promise<string | null>;
  executeAction(
    payload: Readonly<Record<string, unknown>>,
    options?: Readonly<Record<string, unknown>>,
  ): Promise<unknown>;
}

const VALID_CAPABILITIES = new Set<string>(PHONE_CONTROL_CAPABILITIES);
const VALID_CONTROL_MODES = new Set<PhoneControlDiagnostics["controlMode"]>([
  "android_accessibility",
  "ios_wda",
  "ios_shortcuts_only",
  "unavailable",
]);

function emergencyStopIssue(): string {
  return m(msg("Emergency Stop is enabled; all phone control commands are paused."));
}

function resolveNativeModule(): GlimmerPhoneControlNativeModule | null {
  try {
    return requireOptionalNativeModule<GlimmerPhoneControlNativeModule>("GlimmerPhoneControl");
  } catch {
    return null;
  }
}

function resolveCurrentPlatform(): PhoneControlPlatform {
  try {
    return getNativePlatformOS() === "ios" ? "ios" : "android";
  } catch {
    return "android";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeOptionalUrl(value: string | null | undefined): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    if (typeof item === "string") {
      const trimmed = item.trim();
      if (trimmed.length > 0 && !out.includes(trimmed)) {
        out.push(trimmed);
      }
    }
  }
  return out;
}

function normalizeCapabilities(value: unknown): PhoneControlCapability[] {
  if (!Array.isArray(value)) return [];
  const out: PhoneControlCapability[] = [];
  for (const item of value) {
    if (typeof item === "string" && VALID_CAPABILITIES.has(item)) {
      const cap = item as PhoneControlCapability;
      if (!out.includes(cap)) {
        out.push(cap);
      }
    }
  }
  return out;
}

function normalizeControlMode(value: unknown): PhoneControlDiagnostics["controlMode"] {
  if (
    typeof value === "string" &&
    VALID_CONTROL_MODES.has(value as PhoneControlDiagnostics["controlMode"])
  ) {
    return value as PhoneControlDiagnostics["controlMode"];
  }
  return "unavailable";
}

function buildFallbackDiagnostics(input: {
  readonly platform: PhoneControlPlatform;
  readonly guardMode: PhoneControlGuardMode;
  readonly emergencyStopped: boolean;
  readonly iosWdaUrl: string | null | undefined;
  readonly issue: string;
  readonly guidance: string;
}): PhoneControlDiagnostics {
  const issues = input.emergencyStopped ? [emergencyStopIssue(), input.issue] : [input.issue];
  if (input.platform === "ios") {
    return {
      platform: "ios",
      ready: false,
      controlMode: "unavailable",
      capabilities: [],
      guardMode: input.guardMode,
      emergencyStopped: input.emergencyStopped,
      iosWdaUrl: input.iosWdaUrl ?? null,
      iosWdaReachable: false,
      iosWdaStatus: null,
      iosShortcutsAvailable: false,
      issues,
      guidance: [input.guidance],
    };
  }
  return {
    platform: "android",
    ready: false,
    controlMode: "unavailable",
    capabilities: [],
    guardMode: input.guardMode,
    emergencyStopped: input.emergencyStopped,
    accessibilityEnabled: false,
    issues,
    guidance: [input.guidance],
  };
}

function normalizeNativeDiagnostics(
  raw: unknown,
  fallbackPlatform: PhoneControlPlatform,
  options: {
    readonly iosWdaUrl: string | null | undefined;
    readonly guardMode: PhoneControlGuardMode;
    readonly emergencyStopped: boolean;
  },
): PhoneControlDiagnostics {
  if (!isRecord(raw)) {
    return buildFallbackDiagnostics({
      platform: fallbackPlatform,
      guardMode: options.guardMode,
      emergencyStopped: options.emergencyStopped,
      iosWdaUrl: options.iosWdaUrl,
      issue: m(msg("Native phone control module returned an invalid status payload.")),
      guidance: m(msg("Restart Glimmer and run the phone control check again.")),
    });
  }

  const platform: PhoneControlPlatform =
    raw.platform === "ios" || raw.platform === "android" ? raw.platform : fallbackPlatform;
  const controlMode = normalizeControlMode(raw.controlMode);
  const capabilities = normalizeCapabilities(raw.capabilities);
  const issues = normalizeStringArray(raw.issues);
  const emergencyIssue = emergencyStopIssue();
  if (options.emergencyStopped && !issues.includes(emergencyIssue)) {
    issues.unshift(emergencyIssue);
  }
  const guidance = normalizeStringArray(raw.guidance);
  const nativeReady =
    typeof raw.ready === "boolean"
      ? raw.ready
      : controlMode === "android_accessibility" ||
        controlMode === "ios_wda" ||
        controlMode === "ios_shortcuts_only";

  const diagnostics: {
    platform: PhoneControlPlatform;
    ready: boolean;
    controlMode: PhoneControlDiagnostics["controlMode"];
    capabilities: PhoneControlCapability[];
    guardMode: PhoneControlGuardMode;
    emergencyStopped: boolean;
    accessibilityEnabled?: boolean;
    androidApiLevel?: number;
    iosWdaUrl?: string | null;
    iosWdaReachable?: boolean;
    iosWdaStatus?: string | null;
    iosShortcutsAvailable?: boolean;
    issues: string[];
    guidance: string[];
  } = {
    platform,
    ready: !options.emergencyStopped && nativeReady,
    controlMode,
    capabilities,
    guardMode: options.guardMode,
    emergencyStopped: options.emergencyStopped,
    issues,
    guidance,
  };

  if (typeof raw.accessibilityEnabled === "boolean") {
    diagnostics.accessibilityEnabled = raw.accessibilityEnabled;
  }
  if (typeof raw.androidApiLevel === "number" && Number.isInteger(raw.androidApiLevel)) {
    diagnostics.androidApiLevel = raw.androidApiLevel;
  }
  if (typeof raw.iosWdaUrl === "string" || raw.iosWdaUrl === null) {
    diagnostics.iosWdaUrl = raw.iosWdaUrl;
  } else if (platform === "ios" && options.iosWdaUrl !== undefined) {
    diagnostics.iosWdaUrl = options.iosWdaUrl;
  }
  if (typeof raw.iosWdaReachable === "boolean") {
    diagnostics.iosWdaReachable = raw.iosWdaReachable;
  }
  if (typeof raw.iosWdaStatus === "string" || raw.iosWdaStatus === null) {
    diagnostics.iosWdaStatus = raw.iosWdaStatus;
  }
  if (typeof raw.iosShortcutsAvailable === "boolean") {
    diagnostics.iosShortcutsAvailable = raw.iosShortcutsAvailable;
  }

  return diagnostics;
}

function normalizeActionResult(raw: unknown): NativePhoneControlActionResult {
  if (!isRecord(raw)) {
    return {
      ok: false,
      errorCode: "INVALID_NATIVE_RESPONSE",
      errorMessage: m(msg("Native phone control module returned an invalid action result.")),
    };
  }
  const ok = Boolean(raw.ok);
  const errorCode = typeof raw.errorCode === "string" ? raw.errorCode : undefined;
  const errorMessage = typeof raw.errorMessage === "string" ? raw.errorMessage : undefined;
  return {
    ok,
    ...(raw.data !== undefined ? { data: raw.data } : {}),
    ...(errorCode !== undefined ? { errorCode } : {}),
    ...(errorMessage !== undefined ? { errorMessage } : {}),
  };
}

function readNativeError(error: unknown): { readonly code: string; readonly message: string } {
  if (isRecord(error)) {
    const code =
      typeof error.code === "string" && error.code.trim().length > 0
        ? error.code.trim()
        : "NATIVE_ACTION_ERROR";
    const message =
      typeof error.message === "string" && error.message.trim().length > 0
        ? error.message.trim()
        : m(msg("Native phone control action failed."));
    return { code, message };
  }
  if (error instanceof Error) {
    return {
      code: "NATIVE_ACTION_ERROR",
      message:
        error.message.trim().length > 0
          ? error.message.trim()
          : m(msg("Native phone control action failed.")),
    };
  }
  return { code: "NATIVE_ACTION_ERROR", message: m(msg("Native phone control action failed.")) };
}

export function isNativePhoneControlModuleAvailable(): boolean {
  return resolveNativeModule() !== null;
}

export async function openAndroidAccessibilitySettings(): Promise<boolean> {
  if (resolveCurrentPlatform() !== "android") {
    return false;
  }
  const native = resolveNativeModule();
  if (!native?.openAccessibilitySettings) {
    return false;
  }
  try {
    return Boolean(await native.openAccessibilitySettings());
  } catch {
    return false;
  }
}

export async function consumePendingIosAssistantPrompt(): Promise<string | null> {
  if (resolveCurrentPlatform() !== "ios") {
    return null;
  }
  const native = resolveNativeModule();
  if (!native?.consumePendingAssistantPrompt) {
    return null;
  }
  try {
    const prompt = await native.consumePendingAssistantPrompt();
    if (typeof prompt !== "string") {
      return null;
    }
    const trimmed = prompt.trim();
    return trimmed.length > 0 ? trimmed : null;
  } catch {
    return null;
  }
}

export async function getNativePhoneControlDiagnostics(options?: {
  readonly iosWdaUrl?: string | null;
  readonly guardMode?: PhoneControlGuardMode;
  readonly emergencyStopped?: boolean;
  readonly explicitWdaTest?: boolean;
}): Promise<PhoneControlDiagnostics> {
  const platform = resolveCurrentPlatform();
  const guardMode = options?.guardMode ?? "sensitive";
  const emergencyStopped = options?.emergencyStopped ?? false;
  const iosWdaUrl = normalizeOptionalUrl(options?.iosWdaUrl);

  const native = resolveNativeModule();
  if (!native) {
    return buildFallbackDiagnostics({
      platform,
      guardMode,
      emergencyStopped,
      iosWdaUrl,
      issue: m(msg("GlimmerPhoneControl native module is not loaded in this runtime.")),
      guidance: m(msg("Install a rebuilt Glimmer mobile app that includes the native module.")),
    });
  }

  try {
    const raw = await native.getStatus({
      iosWdaUrl: iosWdaUrl ?? null,
      ...(options?.explicitWdaTest ? { explicitWdaTest: true } : {}),
    });
    return normalizeNativeDiagnostics(raw, platform, {
      iosWdaUrl,
      guardMode,
      emergencyStopped,
    });
  } catch (error) {
    const detail = readNativeError(error);
    return buildFallbackDiagnostics({
      platform,
      guardMode,
      emergencyStopped,
      iosWdaUrl,
      issue: m(msg("Failed to check native phone control status: {message}"), {
        message: detail.message,
      }),
      guidance: m(msg("Keep Glimmer in the foreground and retry diagnostics.")),
    });
  }
}

export async function executeNativePhoneControlAction(
  payload: PhoneControlActionPayload,
  options?: {
    readonly iosWdaUrl?: string | null;
    readonly callbackRequestId?: string;
    readonly callbackScheme?: string | null;
  },
): Promise<NativePhoneControlActionResult> {
  const native = resolveNativeModule();
  if (!native) {
    return {
      ok: false,
      errorCode: "NATIVE_MODULE_UNAVAILABLE",
      errorMessage: m(
        msg(
          "Native phone control module is not loaded in this build. Please install the updated Glimmer app.",
        ),
      ),
    };
  }

  const nativeOptions: Record<string, unknown> = {
    iosWdaUrl: normalizeOptionalUrl(options?.iosWdaUrl) ?? null,
    callbackRequestId: options?.callbackRequestId ?? null,
    callbackScheme: normalizeOptionalUrl(options?.callbackScheme) ?? null,
  };

  try {
    const raw = await native.executeAction(
      payload as unknown as Readonly<Record<string, unknown>>,
      nativeOptions,
    );
    return normalizeActionResult(raw);
  } catch (error) {
    const detail = readNativeError(error);
    return {
      ok: false,
      errorCode: detail.code,
      errorMessage: detail.message,
    };
  }
}
