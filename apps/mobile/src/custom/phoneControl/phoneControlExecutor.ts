import type {
  PhoneControlActionPayload,
  PhoneControlApprovalStatus,
  PhoneControlCommandResponse,
} from "@t3tools/contracts";
import { msg } from "gt-react-native";
import { useSyncExternalStore } from "react";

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
import { phoneControlText } from "./phoneControlCopy";
import {
  evaluatePhoneControlPolicy,
  inspectUiTreeForAction,
  requestPhoneControlApproval,
  type PhoneControlCommandSource,
  type PhoneControlScreenVerification,
} from "./phoneControlGuard";
import { getPhoneControlSettings } from "./phoneControlSettings";

export interface ExecutePhoneControlCommandInput {
  readonly requestId?: string | undefined;
  readonly source?: PhoneControlCommandSource | undefined;
  readonly taskId?: string | null | undefined;
  readonly payload: PhoneControlActionPayload;
  readonly callerLabel: string;
  readonly reason?: string | undefined;
  readonly timeoutMs?: number | undefined;
  readonly deadlineMs?: number | undefined;
  readonly signal?: AbortSignal | undefined;
}

export type PhoneControlHistoryOutcome = "success" | "denied" | "blocked" | "failed";

export type PhoneControlSwipeDirection = "up" | "down" | "left" | "right";

export interface PhoneControlActionHistoryEntry {
  readonly id: string;
  readonly action: PhoneControlActionPayload["action"];
  readonly target?: string | undefined;
  readonly swipeDirection?: PhoneControlSwipeDirection | undefined;
  readonly source: PhoneControlCommandSource;
  readonly callerLabel: string;
  readonly timestamp: number;
  readonly durationMs: number;
  readonly outcome: PhoneControlHistoryOutcome;
  readonly errorCode?: string | undefined;
}

export const MAX_PHONE_CONTROL_HISTORY_ENTRIES = 20;

const DEFAULT_COMMAND_TIMEOUT_MS = 45_000;
const SCREEN_VERIFICATION_ACTIONS = new Set<PhoneControlActionPayload["action"]>([
  "tap",
  "swipe",
  "type",
]);
const SENSITIVE_HISTORY_LABEL_PATTERN =
  /(?:password|passcode|pin|otp|secret|token|验证码|密码|校验码|\d{4,})/iu;

let commandCounter = 0;
let activeQueueTail: Promise<void> | null = null;
let actionHistory: ReadonlyArray<PhoneControlActionHistoryEntry> = Object.freeze([]);
const historyListeners = new Set<() => void>();

function emitHistoryChanged(): void {
  for (const listener of historyListeners) {
    listener();
  }
}

export function getPhoneControlActionHistory(): ReadonlyArray<PhoneControlActionHistoryEntry> {
  return actionHistory;
}

export function subscribePhoneControlActionHistory(listener: () => void): () => void {
  historyListeners.add(listener);
  return () => {
    historyListeners.delete(listener);
  };
}

export function clearPhoneControlActionHistory(): void {
  if (actionHistory.length === 0) return;
  actionHistory = Object.freeze([]);
  emitHistoryChanged();
}

export function usePhoneControlActionHistory(): ReadonlyArray<PhoneControlActionHistoryEntry> {
  return useSyncExternalStore(
    subscribePhoneControlActionHistory,
    getPhoneControlActionHistory,
    getPhoneControlActionHistory,
  );
}

function classifySwipeDirection(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): PhoneControlSwipeDirection {
  const dx = x2 - x1;
  const dy = y2 - y1;
  if (Math.abs(dy) >= Math.abs(dx)) {
    return dy <= 0 ? "up" : "down";
  }
  return dx <= 0 ? "left" : "right";
}

function sanitizeHistoryLabel(raw: string | undefined): string | undefined {
  const trimmed = raw?.trim();
  if (!trimmed || SENSITIVE_HISTORY_LABEL_PATTERN.test(trimmed)) {
    return undefined;
  }
  return trimmed.slice(0, 32);
}

function extractHistoryTarget(
  payload: PhoneControlActionPayload,
  screen?: PhoneControlScreenVerification,
): {
  readonly target?: string | undefined;
  readonly swipeDirection?: PhoneControlSwipeDirection | undefined;
} {
  const appPackage = screen?.foregroundPackage?.trim().slice(0, 48);
  switch (payload.action) {
    case "open_app":
      return { target: payload.target.trim().slice(0, 48) };
    case "ios_shortcut":
      return { target: payload.name.trim().slice(0, 48) };
    case "list_apps": {
      const safeQuery = sanitizeHistoryLabel(payload.query);
      return safeQuery ? { target: safeQuery } : {};
    }
    case "keyevent":
      return { target: payload.key };
    case "type":
      return appPackage ? { target: appPackage } : {};
    case "tap": {
      if (appPackage) return { target: appPackage };
      if (screen?.hasPasswordField) return {};
      const safeLabel = sanitizeHistoryLabel(payload.label);
      return {
        target: safeLabel ?? `(${Math.round(payload.x)}, ${Math.round(payload.y)})`,
      };
    }
    case "swipe": {
      const swipeDirection = classifySwipeDirection(payload.x1, payload.y1, payload.x2, payload.y2);
      if (appPackage) return { target: appPackage, swipeDirection };
      const safeLabel = screen?.hasPasswordField ? undefined : sanitizeHistoryLabel(payload.label);
      return { ...(safeLabel ? { target: safeLabel } : {}), swipeDirection };
    }
    case "reminders_list": {
      const safeList = sanitizeHistoryLabel(payload.listName);
      return safeList ? { target: safeList } : {};
    }
    case "reminders_create": {
      const safeTitle = sanitizeHistoryLabel(payload.title);
      return safeTitle ? { target: safeTitle } : {};
    }
    case "reminders_complete": {
      const safeTitle = sanitizeHistoryLabel(payload.title);
      return safeTitle ? { target: safeTitle } : {};
    }
    case "calendar_create": {
      const safeTitle = sanitizeHistoryLabel(payload.title);
      return safeTitle ? { target: safeTitle } : {};
    }
    case "contacts_search":
      return {
        target: phoneControlText("Keyword ({count} chars)", {
          count: payload.query.trim().length,
        }),
      };
    case "sms_draft": {
      const recipientCount = payload.recipients.map((item) => item.trim()).filter(Boolean).length;
      return recipientCount > 0
        ? { target: phoneControlText("{count} recipient(s)", { count: recipientCount }) }
        : {};
    }
    case "open_navigation": {
      const safeDest = sanitizeHistoryLabel(payload.destination);
      return safeDest ? { target: safeDest } : {};
    }
    case "calendar_list":
    case "ocr_image":
    case "ui_tree":
    case "screenshot":
    case "diagnostics":
      return {};
  }
}

function resolveHistoryOutcome(response: PhoneControlCommandResponse): PhoneControlHistoryOutcome {
  if (response.ok) return "success";
  if (response.errorCode === "USER_DENIED") return "denied";
  if (
    response.errorCode === "EMERGENCY_STOPPED" ||
    response.errorCode === "REMOTE_DISABLED" ||
    response.errorCode === "CANCELLED" ||
    response.errorCode === "TIMEOUT"
  ) {
    return "blocked";
  }
  return "failed";
}

function recordActionHistory(input: {
  readonly requestId: string;
  readonly source: PhoneControlCommandSource;
  readonly callerLabel: string;
  readonly payload: PhoneControlActionPayload;
  readonly screen?: PhoneControlScreenVerification | undefined;
  readonly response: PhoneControlCommandResponse;
}): void {
  const descriptor = extractHistoryTarget(input.payload, input.screen);
  const entry: PhoneControlActionHistoryEntry = Object.freeze({
    id: input.requestId,
    action: input.payload.action,
    ...(descriptor.target ? { target: descriptor.target } : {}),
    ...(descriptor.swipeDirection ? { swipeDirection: descriptor.swipeDirection } : {}),
    source: input.source,
    callerLabel: input.callerLabel.trim().slice(0, 48),
    timestamp: Date.now(),
    durationMs: input.response.durationMs ?? 0,
    outcome: resolveHistoryOutcome(input.response),
    ...(input.response.errorCode ? { errorCode: input.response.errorCode } : {}),
  });
  actionHistory = Object.freeze(
    [entry, ...actionHistory].slice(0, MAX_PHONE_CONTROL_HISTORY_ENTRIES),
  );
  emitHistoryChanged();
}

function waitForPreviousTurn(
  prev: Promise<void>,
  signal: AbortSignal | undefined,
  deadlineMs: number | undefined,
): Promise<"ready" | "cancelled" | "timeout"> {
  if (signal?.aborted) {
    return Promise.resolve("cancelled");
  }
  const remainingMs = deadlineMs !== undefined ? deadlineMs - Date.now() : null;
  if (remainingMs !== null && remainingMs <= 0) {
    return Promise.resolve("timeout");
  }

  return new Promise<"ready" | "cancelled" | "timeout">((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const finish = (outcome: "ready" | "cancelled" | "timeout") => {
      if (settled) return;
      settled = true;
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      signal?.removeEventListener("abort", onAbort);
      resolve(outcome);
    };
    const onAbort = () => finish("cancelled");
    signal?.addEventListener("abort", onAbort, { once: true });
    if (remainingMs !== null) {
      timer = setTimeout(() => finish("timeout"), remainingMs);
    }
    void prev.then(() => finish("ready"));
  });
}

async function runSerializedOnDevice<T>(
  fn: () => Promise<T>,
  options: {
    readonly signal?: AbortSignal | undefined;
    readonly deadlineMs?: number | undefined;
    readonly onQueuedAbort: (reason: "cancelled" | "timeout") => T;
  },
): Promise<T> {
  const prev = activeQueueTail;
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  activeQueueTail = current;

  if (prev !== null) {
    const waitResult = await waitForPreviousTurn(prev, options.signal, options.deadlineMs);
    if (waitResult !== "ready") {
      // Keep subsequent queued items serialized behind `prev` before releasing this slot.
      void prev.finally(() => {
        if (activeQueueTail === current) {
          activeQueueTail = null;
        }
        release();
      });
      return options.onQueuedAbort(waitResult);
    }
  }

  try {
    return await fn();
  } finally {
    if (activeQueueTail === current) {
      activeQueueTail = null;
    }
    release();
  }
}

export function __resetPhoneControlExecutorForTests(): void {
  commandCounter = 0;
  activeQueueTail = null;
  actionHistory = Object.freeze([]);
  emitHistoryChanged();
}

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

  let screenVerification: PhoneControlScreenVerification | undefined;

  const finalize = (response: PhoneControlCommandResponse): PhoneControlCommandResponse => {
    recordActionHistory({
      requestId,
      source,
      callerLabel: request.callerLabel,
      payload: request.payload,
      screen: screenVerification,
      response,
    });
    return response;
  };

  const initialBlocked = checkPreconditions({
    requestId,
    source,
    signal: request.signal,
    deadlineMs,
    approvalStatus: "not_required",
    elapsed,
  });
  if (initialBlocked) return finalize(initialBlocked);

  return runSerializedOnDevice(
    async () => {
      const dequeuedBlocked = checkPreconditions({
        requestId,
        source,
        signal: request.signal,
        deadlineMs,
        approvalStatus: "not_required",
        elapsed,
      });
      if (dequeuedBlocked) return finalize(dequeuedBlocked);

      const settings = getPhoneControlSettings();

      if (request.payload.action === "diagnostics") {
        try {
          const diagnostics = await getNativePhoneControlDiagnostics({
            iosWdaUrl: settings.iosWdaUrl,
            iosTunnelAddress: settings.iosTunnelAddress,
            guardMode: settings.guardMode,
            emergencyStopped: settings.emergencyStopped,
          });
          return finalize({
            requestId,
            ok: true,
            data: diagnostics,
            approvalStatus: "not_required",
            durationMs: elapsed(),
          });
        } catch (error) {
          return finalize({
            requestId,
            ok: false,
            errorCode: "DIAGNOSTICS_FAILED",
            errorMessage: error instanceof Error ? error.message : String(error),
            approvalStatus: "not_required",
            durationMs: elapsed(),
          });
        }
      }

      // Under "sensitive" guard mode, never trust caller-supplied labels/reasons alone for UI
      // interactions: inspect the real foreground UI hierarchy on-device first.
      if (
        settings.guardMode === "sensitive" &&
        SCREEN_VERIFICATION_ACTIONS.has(request.payload.action)
      ) {
        try {
          const treeResult = await executeNativePhoneControlAction(
            { action: "ui_tree", maxDepth: 10, maxNodes: 120 },
            {
              iosWdaUrl: settings.iosWdaUrl,
              iosTunnelAddress: settings.iosTunnelAddress,
            },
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
      if (postInspectBlocked) return finalize(postInspectBlocked);

      const policy = evaluatePhoneControlPolicy({
        source,
        taskId: request.taskId,
        payload: request.payload,
        guardMode: settings.guardMode,
        context: {
          callerLabel: request.callerLabel,
          reason: request.reason,
          screen: screenVerification,
        },
      });

      let approvalStatus: PhoneControlApprovalStatus = policy.bypassedByTaskGrant
        ? "approved"
        : "not_required";
      if (policy.requiresApproval) {
        const decision = await requestPhoneControlApproval({
          source,
          taskId: request.taskId,
          callerLabel: request.callerLabel,
          payload: request.payload,
          risk: policy.risk,
          allowTaskGrant: policy.allowTaskGrant,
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
          return finalize({
            requestId,
            ok: false,
            errorCode,
            errorMessage,
            approvalStatus: "denied",
            durationMs: elapsed(),
          });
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
      if (preExecBlocked) return finalize(preExecBlocked);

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
      if (finalBlocked) return finalize(finalBlocked);

      const callbackPromise = expectsShortcutCallback
        ? registerShortcutCallback(requestId, remainingTimeoutMs)
        : null;

      const nativeOptions: {
        readonly iosWdaUrl?: string | null;
        readonly iosTunnelAddress?: string | null;
        readonly callbackRequestId?: string;
        readonly callbackScheme?: string;
      } = {
        iosWdaUrl: latestSettings.iosWdaUrl,
        iosTunnelAddress: latestSettings.iosTunnelAddress,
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
          return finalize({
            requestId,
            ok: false,
            ...(nativeResult.data !== undefined ? { data: nativeResult.data } : {}),
            errorCode: nativeResult.errorCode ?? "NATIVE_ACTION_FAILED",
            errorMessage:
              nativeResult.errorMessage ?? m(msg("Native phone control action failed.")),
            approvalStatus,
            durationMs: elapsed(),
          });
        }

        if (callbackPromise !== null) {
          const callbackResult = await waitCallbackWithSignal(
            requestId,
            callbackPromise,
            request.signal,
          );
          if (callbackResult.status === "success") {
            return finalize({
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
            });
          }
          return finalize({
            requestId,
            ok: false,
            errorCode:
              callbackResult.status === "cancelled"
                ? "SHORTCUT_CANCELLED"
                : "SHORTCUT_CALLBACK_ERROR",
            errorMessage:
              callbackResult.errorMessage ??
              (callbackResult.status === "cancelled"
                ? m(msg("Shortcut was cancelled."))
                : m(msg("Shortcut callback timed out or failed."))),
            approvalStatus,
            durationMs: elapsed(),
          });
        }

        return finalize({
          requestId,
          ok: true,
          ...(nativeResult.data !== undefined ? { data: nativeResult.data } : {}),
          approvalStatus,
          durationMs: elapsed(),
        });
      } catch (error) {
        if (expectsShortcutCallback) {
          cancelShortcutCallback(requestId);
        }
        return finalize({
          requestId,
          ok: false,
          errorCode: "EXECUTION_ERROR",
          errorMessage: error instanceof Error ? error.message : String(error),
          approvalStatus,
          durationMs: elapsed(),
        });
      }
    },
    {
      signal: request.signal,
      deadlineMs,
      onQueuedAbort: (reason) =>
        finalize({
          requestId,
          ok: false,
          errorCode: reason === "cancelled" ? "CANCELLED" : "TIMEOUT",
          errorMessage:
            reason === "cancelled"
              ? m(msg("Phone control request was cancelled."))
              : m(msg("Phone control request timed out before execution.")),
          approvalStatus: "denied",
          durationMs: elapsed(),
        }),
    },
  );
}
