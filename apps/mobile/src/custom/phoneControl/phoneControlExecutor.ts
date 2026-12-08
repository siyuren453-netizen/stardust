import type {
  PhoneControlActionPayload,
  PhoneControlApprovalStatus,
  PhoneControlCommandResponse,
} from "@t3tools/contracts";
import { msg } from "gt-react-native";

import { m } from "../../i18n/messages";
import {
  executeNativePhoneControlAction,
  getNativePhoneControlDiagnostics,
} from "../../native/phoneControl";
import {
  cancelShortcutCallback,
  registerShortcutCallback,
  type PhoneControlShortcutCallbackResult,
} from "./phoneControlCallbacks";
import {
  classifyPhoneControlRisk,
  inspectUiTreeForAction,
  needsUserApproval,
  requestPhoneControlApproval,
  type PhoneControlCommandSource,
  type PhoneControlScreenVerification,
} from "./phoneControlGuard";
import { getPhoneControlSettings } from "./phoneControlSettings";

export interface ExecutePhoneControlCommandInput {
  readonly requestId?: string | undefined;
  readonly source?: PhoneControlCommandSource | undefined;
  readonly payload: PhoneControlActionPayload;
  readonly callerLabel: string;
  readonly reason?: string | undefined;
  readonly timeoutMs?: number | undefined;
  readonly deadlineMs?: number | undefined;
  readonly signal?: AbortSignal | undefined;
}

const DEFAULT_COMMAND_TIMEOUT_MS = 45_000;
const SCREEN_VERIFICATION_ACTIONS = new Set<PhoneControlActionPayload["action"]>([
  "tap",
  "swipe",
  "type",
]);

let commandCounter = 0;

function nextRequestId(): string {
  commandCounter += 1;
  return `pc_req_${Date.now().toString(36)}_${commandCounter}`;
}

async function resolveCallbackScheme(): Promise<string> {
  try {
    const Linking = await import("expo-linking");
    const created = Linking.createURL("");
    const match = /^([a-z][a-z0-9+.-]*):/iu.exec(created);
    if (match?.[1]) {
      const scheme = match[1].toLowerCase();
      if (scheme !== "http" && scheme !== "https") {
        return match[1];
      }
    }
  } catch {
    // Fallback outside Expo native runtime.
  }
  return "glimmer";
}

function checkPreconditions(input: {
  readonly requestId: string;
  readonly source: PhoneControlCommandSource;
  readonly signal?: AbortSignal | undefined;
  readonly deadlineMs?: number | undefined;
  readonly approvalStatus: PhoneControlApprovalStatus;
  readonly elapsed: () => number;
}): PhoneControlCommandResponse | null {
  const settings = getPhoneControlSettings();
  if (settings.emergencyStopped) {
    return {
      requestId: input.requestId,
      ok: false,
      errorCode: "EMERGENCY_STOPPED",
      errorMessage: m(msg("Phone control is paused by Emergency Stop. Resume it in Settings.")),
      approvalStatus: input.approvalStatus === "approved" ? "approved" : "denied",
      durationMs: input.elapsed(),
    };
  }
  if (input.source === "remote" && !settings.remoteControlEnabled) {
    return {
      requestId: input.requestId,
      ok: false,
      errorCode: "REMOTE_DISABLED",
      errorMessage: m(msg("Remote PC phone control is disabled on this phone.")),
      approvalStatus: input.approvalStatus === "approved" ? "approved" : "denied",
      durationMs: input.elapsed(),
    };
  }
  if (input.signal?.aborted) {
    return {
      requestId: input.requestId,
      ok: false,
      errorCode: "CANCELLED",
      errorMessage: m(msg("Phone control request was cancelled.")),
      approvalStatus: input.approvalStatus === "approved" ? "approved" : "denied",
      durationMs: input.elapsed(),
    };
  }
  if (input.deadlineMs !== undefined && Date.now() >= input.deadlineMs) {
    return {
      requestId: input.requestId,
      ok: false,
      errorCode: "TIMEOUT",
      errorMessage: m(msg("Phone control request timed out before execution.")),
      approvalStatus: input.approvalStatus === "approved" ? "approved" : "denied",
      durationMs: input.elapsed(),
    };
  }
  return null;
}

function waitCallbackWithSignal(
  requestId: string,
  callbackPromise: Promise<PhoneControlShortcutCallbackResult>,
  signal: AbortSignal | undefined,
): Promise<PhoneControlShortcutCallbackResult> {
  if (!signal) return callbackPromise;
  if (signal.aborted) {
    cancelShortcutCallback(requestId);
    return Promise.resolve({ status: "cancelled" });
  }
  return new Promise<PhoneControlShortcutCallbackResult>((resolve) => {
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      cancelShortcutCallback(requestId);
      resolve({ status: "cancelled" });
    };
    signal.addEventListener("abort", onAbort, { once: true });
    void callbackPromise.then((result) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", onAbort);
      resolve(result);
    });
  });
}

export async function executePhoneControlCommand(
  request: ExecutePhoneControlCommandInput,
): Promise<PhoneControlCommandResponse> {
  const startedAt = Date.now();
  const requestId = request.requestId?.trim() || nextRequestId();
  const source: PhoneControlCommandSource = request.source ?? "local";
  const deadlineMs =
    request.deadlineMs ??
    (typeof request.timeoutMs === "number" && request.timeoutMs > 0
      ? startedAt + request.timeoutMs
      : startedAt + DEFAULT_COMMAND_TIMEOUT_MS);
  const elapsed = () => Math.max(0, Date.now() - startedAt);

  const initialBlocked = checkPreconditions({
    requestId,
    source,
    signal: request.signal,
    deadlineMs,
    approvalStatus: "not_required",
    elapsed,
  });
  if (initialBlocked) return initialBlocked;

  const settings = getPhoneControlSettings();

  if (request.payload.action === "diagnostics") {
    try {
      const diagnostics = await getNativePhoneControlDiagnostics({
        iosWdaUrl: settings.iosWdaUrl,
        guardMode: settings.guardMode,
        emergencyStopped: settings.emergencyStopped,
      });
      return {
        requestId,
        ok: true,
        data: diagnostics,
        approvalStatus: "not_required",
        durationMs: elapsed(),
      };
    } catch (error) {
      return {
        requestId,
        ok: false,
        errorCode: "DIAGNOSTICS_FAILED",
        errorMessage: error instanceof Error ? error.message : String(error),
        approvalStatus: "not_required",
        durationMs: elapsed(),
      };
    }
  }

  // Under "sensitive" guard mode, never trust caller-supplied labels/reasons alone for UI
  // interactions: inspect the real foreground UI hierarchy on-device first.
  let screenVerification: PhoneControlScreenVerification | undefined;
  if (
    settings.guardMode === "sensitive" &&
    SCREEN_VERIFICATION_ACTIONS.has(request.payload.action)
  ) {
    try {
      const treeResult = await executeNativePhoneControlAction(
        { action: "ui_tree", maxDepth: 10, maxNodes: 120 },
        { iosWdaUrl: settings.iosWdaUrl },
      );
      screenVerification = treeResult.ok
        ? inspectUiTreeForAction(request.payload, treeResult.data)
        : {
            verified: false,
            matchedTexts: [],
            verificationFailureReason:
              treeResult.errorMessage ||
              m(msg("Could not inspect foreground UI tree before executing this action.")),
          };
    } catch {
      screenVerification = {
        verified: false,
        matchedTexts: [],
        verificationFailureReason: m(
          msg("Could not inspect foreground UI tree before executing this action."),
        ),
      };
    }
  }

  const postInspectBlocked = checkPreconditions({
    requestId,
    source,
    signal: request.signal,
    deadlineMs,
    approvalStatus: "not_required",
    elapsed,
  });
  if (postInspectBlocked) return postInspectBlocked;

  const risk = classifyPhoneControlRisk(request.payload, {
    callerLabel: request.callerLabel,
    reason: request.reason,
    screen: screenVerification,
  });

  let approvalStatus: PhoneControlApprovalStatus = "not_required";
  if (needsUserApproval(risk, settings.guardMode)) {
    const decision = await requestPhoneControlApproval({
      source,
      callerLabel: request.callerLabel,
      payload: request.payload,
      risk,
      reason: request.reason,
      screen: screenVerification,
      signal: request.signal,
      deadlineMs,
    });
    if (decision !== "approved") {
      const errorCode =
        decision === "emergency_stopped"
          ? "EMERGENCY_STOPPED"
          : decision === "remote_disabled"
            ? "REMOTE_DISABLED"
            : decision === "cancelled"
              ? "CANCELLED"
              : decision === "timeout"
                ? "TIMEOUT"
                : "USER_DENIED";
      const errorMessage =
        decision === "emergency_stopped"
          ? m(msg("Phone control is paused by Emergency Stop."))
          : decision === "remote_disabled"
            ? m(msg("Remote PC phone control was disabled."))
            : decision === "cancelled"
              ? m(msg("Phone control request was cancelled."))
              : decision === "timeout"
                ? m(msg("Phone control approval timed out."))
                : m(msg("User denied this phone control request."));
      return {
        requestId,
        ok: false,
        errorCode,
        errorMessage,
        approvalStatus: "denied",
        durationMs: elapsed(),
      };
    }
    approvalStatus = "approved";
  }

  // Re-verify all safety gates synchronously right before invoking the native actuator.
  const preExecBlocked = checkPreconditions({
    requestId,
    source,
    signal: request.signal,
    deadlineMs,
    approvalStatus,
    elapsed,
  });
  if (preExecBlocked) return preExecBlocked;

  const latestSettings = getPhoneControlSettings();
  const effectivePayload: PhoneControlActionPayload =
    request.payload.action === "ios_shortcut"
      ? {
          ...request.payload,
          waitForCallback: request.payload.waitForCallback ?? true,
        }
      : request.payload;

  const expectsShortcutCallback =
    effectivePayload.action === "ios_shortcut" && effectivePayload.waitForCallback !== false;
  const remainingTimeoutMs = Math.max(1_000, deadlineMs - Date.now());
  const callbackScheme = expectsShortcutCallback ? await resolveCallbackScheme() : undefined;

  // Final check after async callbackScheme lookup before native dispatch.
  const finalBlocked = checkPreconditions({
    requestId,
    source,
    signal: request.signal,
    deadlineMs,
    approvalStatus,
    elapsed,
  });
  if (finalBlocked) return finalBlocked;

  const callbackPromise = expectsShortcutCallback
    ? registerShortcutCallback(requestId, remainingTimeoutMs)
    : null;

  const nativeOptions: {
    readonly iosWdaUrl?: string | null;
    readonly callbackRequestId?: string;
    readonly callbackScheme?: string;
  } = {
    iosWdaUrl: latestSettings.iosWdaUrl,
    ...(expectsShortcutCallback
      ? { callbackRequestId: requestId, callbackScheme: callbackScheme ?? "glimmer" }
      : {}),
  };

  try {
    const nativeResult = await executeNativePhoneControlAction(effectivePayload, nativeOptions);

    if (!nativeResult.ok) {
      if (expectsShortcutCallback) {
        cancelShortcutCallback(requestId);
      }
      return {
        requestId,
        ok: false,
        ...(nativeResult.data !== undefined ? { data: nativeResult.data } : {}),
        errorCode: nativeResult.errorCode ?? "NATIVE_ACTION_FAILED",
        errorMessage: nativeResult.errorMessage ?? m(msg("Native phone control action failed.")),
        approvalStatus,
        durationMs: elapsed(),
      };
    }

    if (callbackPromise !== null) {
      const callbackResult = await waitCallbackWithSignal(
        requestId,
        callbackPromise,
        request.signal,
      );
      if (callbackResult.status === "success") {
        return {
          requestId,
          ok: true,
          data: {
            ...(nativeResult.data && typeof nativeResult.data === "object"
              ? (nativeResult.data as Record<string, unknown>)
              : {}),
            status: "success",
            result: callbackResult.result ?? null,
          },
          approvalStatus,
          durationMs: elapsed(),
        };
      }
      return {
        requestId,
        ok: false,
        errorCode:
          callbackResult.status === "cancelled" ? "SHORTCUT_CANCELLED" : "SHORTCUT_CALLBACK_ERROR",
        errorMessage:
          callbackResult.errorMessage ??
          (callbackResult.status === "cancelled"
            ? m(msg("Shortcut was cancelled."))
            : m(msg("Shortcut callback timed out or failed."))),
        approvalStatus,
        durationMs: elapsed(),
      };
    }

    return {
      requestId,
      ok: true,
      ...(nativeResult.data !== undefined ? { data: nativeResult.data } : {}),
      approvalStatus,
      durationMs: elapsed(),
    };
  } catch (error) {
    if (expectsShortcutCallback) {
      cancelShortcutCallback(requestId);
    }
    return {
      requestId,
      ok: false,
      errorCode: "EXECUTION_ERROR",
      errorMessage: error instanceof Error ? error.message : String(error),
      approvalStatus,
      durationMs: elapsed(),
    };
  }
}
