import { msg } from "gt-react-native";

import { m } from "../../i18n/messages";

export interface PhoneControlShortcutCallbackResult {
  readonly status: "success" | "cancelled" | "error";
  readonly result?: string | undefined;
  readonly errorMessage?: string | undefined;
}

interface PendingShortcutCallback {
  readonly resolve: (value: PhoneControlShortcutCallbackResult) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

const DEFAULT_SHORTCUT_CALLBACK_TIMEOUT_MS = 45_000;
const pendingCallbacks = new Map<string, PendingShortcutCallback>();

export function registerShortcutCallback(
  requestId: string,
  timeoutMs: number = DEFAULT_SHORTCUT_CALLBACK_TIMEOUT_MS,
): Promise<PhoneControlShortcutCallbackResult> {
  const existing = pendingCallbacks.get(requestId);
  if (existing) {
    clearTimeout(existing.timer);
    pendingCallbacks.delete(requestId);
    existing.resolve({
      status: "cancelled",
      errorMessage: m(msg("Superseded by a newer request.")),
    });
  }

  const boundedTimeoutMs = Math.max(1_000, Math.min(120_000, Math.floor(timeoutMs)));
  return new Promise<PhoneControlShortcutCallbackResult>((resolve) => {
    const timer = setTimeout(() => {
      pendingCallbacks.delete(requestId);
      resolve({
        status: "error",
        errorMessage: m(msg("Shortcuts callback timed out.")),
      });
    }, boundedTimeoutMs);
    pendingCallbacks.set(requestId, { resolve, timer });
  });
}

export function cancelShortcutCallback(requestId: string): void {
  const pending = pendingCallbacks.get(requestId);
  if (!pending) return;
  clearTimeout(pending.timer);
  pendingCallbacks.delete(requestId);
  pending.resolve({ status: "cancelled" });
}

function isPhoneControlCallbackUrl(parsed: URL): boolean {
  const hostPath = `${parsed.host}${parsed.pathname}`.replace(/^\/+|\/+$/g, "").toLowerCase();
  if (hostPath === "phone-control/callback") return true;
  // Support Expo Go / dev client `/--/phone-control/callback` paths as well.
  const normalizedPath = parsed.pathname.replace(/^\/+|\/+$/g, "").toLowerCase();
  return (
    normalizedPath === "phone-control/callback" ||
    normalizedPath.endsWith("/--/phone-control/callback")
  );
}

export function handlePhoneControlDeepLink(rawUrl: string): boolean {
  if (typeof rawUrl !== "string" || rawUrl.trim().length === 0) return false;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (!isPhoneControlCallbackUrl(parsed)) return false;

  const requestId = parsed.searchParams.get("requestId")?.trim();
  if (!requestId) return true;

  const pending = pendingCallbacks.get(requestId);
  if (!pending) return true;

  clearTimeout(pending.timer);
  pendingCallbacks.delete(requestId);

  const rawStatus = parsed.searchParams.get("status")?.trim().toLowerCase();
  const rawResult = parsed.searchParams.get("result") ?? undefined;
  const rawError =
    parsed.searchParams.get("errorMessage") ?? parsed.searchParams.get("error") ?? undefined;

  if (rawStatus === "cancelled" || rawStatus === "cancel") {
    pending.resolve({ status: "cancelled", ...(rawError ? { errorMessage: rawError } : {}) });
    return true;
  }
  if (rawStatus === "error" || rawStatus === "failed") {
    pending.resolve({
      status: "error",
      errorMessage: rawError || m(msg("Shortcut reported an error.")),
      ...(rawResult !== undefined ? { result: rawResult } : {}),
    });
    return true;
  }

  pending.resolve({
    status: "success",
    ...(rawResult !== undefined ? { result: rawResult } : {}),
  });
  return true;
}

export function __resetPhoneControlCallbacksForTests(): void {
  for (const [, pending] of pendingCallbacks) {
    clearTimeout(pending.timer);
  }
  pendingCallbacks.clear();
}
