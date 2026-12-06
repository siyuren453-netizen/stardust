import { consumeCustomEvents } from "./customEventsClient";
import { isAuthFailureStatus } from "@t3tools/client-runtime/file-transfer/http";
import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import { AuthOrchestrationReadScope, type EnvironmentId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { subscribeAtomChanges } from "../rpc/atomRegistry";
import { readPrimaryEnvironmentId } from "../state/environments";
import { primaryEnvironmentIdAtom } from "../state/primaryEnvironment";
import { environmentSession, readPreparedConnection, sessionHasScope } from "../state/session";
import { fileTransferText } from "./i18n/fileTransferText";

export interface FileTransferSseEvent {
  readonly type: "ready" | "change";
  readonly version?: number | undefined;
  readonly data: Record<string, unknown> | null;
}

export type FileTransferConnectionState = "connecting" | "connected" | "reconnecting" | "paused";

const SSE_INITIAL_RETRY_MS = 1_000;
const SSE_MAX_RETRY_MS = 30_000;
const FOCUS_REFRESH_THROTTLE_MS = 1_500;

interface ActiveFileTransferSubscriptionRecovery {
  readonly environmentId: EnvironmentId | null;
  readonly recoverIfAuthBlocked: () => void;
}

const activeFileTransferSubscriptions = new Set<ActiveFileTransferSubscriptionRecovery>();

function resolveEnvironmentMatchKeys(environmentId: EnvironmentId | null): ReadonlySet<string> {
  const keys = new Set<string>();
  const primaryEnvId = readPrimaryEnvironmentId();
  if (environmentId === null) {
    keys.add("__primary__");
    if (primaryEnvId !== null) {
      keys.add(String(primaryEnvId));
    }
  } else {
    keys.add(String(environmentId));
    if (primaryEnvId !== null && environmentId === primaryEnvId) {
      keys.add("__primary__");
    }
  }
  return keys;
}

export function notifyAuthRecoveredSubscriptions(environmentId: EnvironmentId | null): void {
  if (activeFileTransferSubscriptions.size === 0) return;
  const targetKeys = resolveEnvironmentMatchKeys(environmentId);
  for (const subscription of Array.from(activeFileTransferSubscriptions)) {
    const subKeys = resolveEnvironmentMatchKeys(subscription.environmentId);
    for (const key of subKeys) {
      if (targetKeys.has(key)) {
        subscription.recoverIfAuthBlocked();
        break;
      }
    }
  }
}

function readPreparedConnectionFingerprint(prepared: PreparedConnection | null): string {
  if (!prepared) return "none";
  const auth = prepared.httpAuthorization;
  if (auth?._tag === "Bearer") {
    return `${prepared.httpBaseUrl}|bearer:${auth.token}`;
  }
  if (auth?._tag === "Dpop") {
    return `${prepared.httpBaseUrl}|dpop:${auth.accessToken}`;
  }
  return `${prepared.httpBaseUrl}|target:${prepared.target._tag}`;
}

function subscribeEnvironmentAuthRecovery(
  environmentId: EnvironmentId | null,
  onAuthReady: () => void,
): () => void {
  if (typeof window === "undefined") {
    return () => {};
  }

  let currentEnvId: EnvironmentId | null = environmentId ?? readPrimaryEnvironmentId();
  let lastFingerprint = readPreparedConnectionFingerprint(
    currentEnvId ? readPreparedConnection(currentEnvId) : null,
  );
  let unsubscribeEnvAtoms: (() => void) | null = null;

  const detachEnvAtoms = () => {
    unsubscribeEnvAtoms?.();
    unsubscribeEnvAtoms = null;
  };

  const attachEnvAtoms = (targetEnvId: EnvironmentId | null) => {
    detachEnvAtoms();
    if (!targetEnvId) return;

    const unsubPrepared = subscribeAtomChanges(
      environmentSession.preparedConnectionValueAtom(targetEnvId),
      (preparedOption) => {
        if (Option.isNone(preparedOption)) {
          lastFingerprint = "none";
          return;
        }
        const nextFingerprint = readPreparedConnectionFingerprint(preparedOption.value);
        const changed = nextFingerprint !== lastFingerprint;
        lastFingerprint = nextFingerprint;
        if (changed) {
          onAuthReady();
        }
      },
    );

    const unsubSession = subscribeAtomChanges(
      environmentSession.sessionStateAtom(targetEnvId),
      (result) => {
        if (sessionHasScope(result, AuthOrchestrationReadScope)) {
          onAuthReady();
        }
      },
    );

    unsubscribeEnvAtoms = () => {
      unsubPrepared();
      unsubSession();
    };
  };

  attachEnvAtoms(currentEnvId);

  const unsubPrimary =
    environmentId === null
      ? subscribeAtomChanges(primaryEnvironmentIdAtom, (nextPrimaryEnvId) => {
          if (nextPrimaryEnvId === currentEnvId) return;
          currentEnvId = nextPrimaryEnvId;
          lastFingerprint = readPreparedConnectionFingerprint(
            currentEnvId ? readPreparedConnection(currentEnvId) : null,
          );
          attachEnvAtoms(currentEnvId);
          if (currentEnvId !== null) {
            onAuthReady();
          }
        })
      : () => {};

  return () => {
    unsubPrimary();
    detachEnvAtoms();
  };
}

export function subscribeFileTransferEvents(input: {
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly onChange: (event: FileTransferSseEvent) => void;
  readonly onStateChange?: ((state: FileTransferConnectionState) => void) | undefined;
  readonly onResumeRefresh?: (() => void) | undefined;
  readonly onError?: ((message: string) => void) | undefined;
}): () => void {
  let disposed = false;
  let authBlocked = false;
  let activeController: AbortController | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let retryDelayMs = SSE_INITIAL_RETRY_MS;
  let lastFocusRefreshAt = 0;
  let currentState: FileTransferConnectionState = "connecting";

  const emitState = (next: FileTransferConnectionState) => {
    if (disposed || currentState === next) return;
    currentState = next;
    input.onStateChange?.(next);
  };

  const clearRetryTimer = () => {
    if (retryTimer !== null) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
  };

  const abortActiveStream = () => {
    if (activeController) {
      activeController.abort();
      activeController = null;
    }
  };

  const isDocumentHidden = () =>
    typeof document !== "undefined" && document.visibilityState === "hidden";

  const stopForAuthFailure = (message: string) => {
    authBlocked = true;
    clearRetryTimer();
    abortActiveStream();
    emitState("paused");
    input.onError?.(message);
  };

  const scheduleReconnect = () => {
    if (disposed || authBlocked || isDocumentHidden()) return;
    clearRetryTimer();
    emitState("reconnecting");
    const delay = retryDelayMs;
    retryDelayMs = Math.min(SSE_MAX_RETRY_MS, retryDelayMs * 2);
    retryTimer = setTimeout(() => {
      retryTimer = null;
      if (!disposed && !authBlocked && !isDocumentHidden()) {
        void connect();
      }
    }, delay);
  };

  const connect = async () => {
    if (disposed || input.signal?.aborted) return;
    if (isDocumentHidden()) {
      clearRetryTimer();
      abortActiveStream();
      emitState("paused");
      return;
    }

    clearRetryTimer();
    abortActiveStream();
    const controller = new AbortController();
    activeController = controller;
    if (currentState !== "reconnecting") {
      emitState("connecting");
    }

    const status = await consumeCustomEvents({
      environmentId: input.environmentId,
      topic: "file-transfer",
      signal: controller.signal,
      onOpen() {
        authBlocked = false;
        retryDelayMs = SSE_INITIAL_RETRY_MS;
        emitState("connected");
      },
      onReconnect: () => emitState("reconnecting"),
      onMessage(payload, kind) {
        if (!payload || typeof payload !== "object" || Array.isArray(payload)) return;
        const data = payload as Record<string, unknown>;
        input.onChange({
          type: kind === "snapshot" ? "ready" : "change",
          data,
          ...(typeof data.version === "number" ? { version: data.version } : {}),
        });
      },
    }).catch((error: unknown) => {
      if (!controller.signal.aborted)
        input.onError?.(
          error instanceof Error ? error.message : fileTransferText("List network error"),
        );
      return 0;
    });
    if (disposed || controller.signal.aborted) return;
    activeController = null;
    if (isAuthFailureStatus(status)) {
      stopForAuthFailure(fileTransferText("Upload auth error"));
      return;
    }
    if (status >= 400) input.onError?.(`HTTP ${status}`);
    scheduleReconnect();
  };

  const recoverIfAuthBlocked = () => {
    if (disposed || !authBlocked || isDocumentHidden() || activeController !== null) {
      return;
    }
    authBlocked = false;
    retryDelayMs = SSE_INITIAL_RETRY_MS;
    void connect();
  };

  const recoveryHandle: ActiveFileTransferSubscriptionRecovery = {
    environmentId: input.environmentId ?? null,
    recoverIfAuthBlocked,
  };
  activeFileTransferSubscriptions.add(recoveryHandle);

  const unsubscribeEnvRecovery = subscribeEnvironmentAuthRecovery(
    input.environmentId ?? null,
    recoverIfAuthBlocked,
  );

  const triggerResumeRefresh = () => {
    const now = Date.now();
    if (now - lastFocusRefreshAt < FOCUS_REFRESH_THROTTLE_MS) return;
    lastFocusRefreshAt = now;
    input.onResumeRefresh?.();
  };

  const handleVisibilityChange = () => {
    if (disposed) return;
    if (isDocumentHidden()) {
      clearRetryTimer();
      abortActiveStream();
      emitState("paused");
      return;
    }
    if (activeController !== null && currentState === "connected") {
      triggerResumeRefresh();
      return;
    }
    authBlocked = false;
    retryDelayMs = SSE_INITIAL_RETRY_MS;
    triggerResumeRefresh();
    void connect();
  };

  const handleWindowFocus = () => {
    if (disposed || authBlocked || isDocumentHidden()) return;
    triggerResumeRefresh();
    if (currentState !== "connected" || activeController === null) {
      retryDelayMs = SSE_INITIAL_RETRY_MS;
      void connect();
    }
  };

  const handleOuterAbort = () => {
    cleanup();
  };

  const cleanup = () => {
    if (disposed) return;
    disposed = true;
    activeFileTransferSubscriptions.delete(recoveryHandle);
    unsubscribeEnvRecovery();
    clearRetryTimer();
    abortActiveStream();
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    }
    if (typeof window !== "undefined") {
      window.removeEventListener("focus", handleWindowFocus);
    }
    input.signal?.removeEventListener("abort", handleOuterAbort);
  };

  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", handleVisibilityChange);
  }
  if (typeof window !== "undefined") {
    window.addEventListener("focus", handleWindowFocus);
  }
  input.signal?.addEventListener("abort", handleOuterAbort, { once: true });

  if (isDocumentHidden()) {
    emitState("paused");
  } else {
    void connect();
  }

  return cleanup;
}
