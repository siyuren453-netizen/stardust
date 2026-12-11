import { AuthOrchestrationReadScope, type EnvironmentId } from "@t3tools/contracts";

import {
  parsePeerWaitsSnapshot as parseSnapshot,
  peerWaitUnwatchPath,
  readWaitElapsedSeconds,
  type ActivePeerWait,
  type PeerWaitsSnapshot,
} from "@t3tools/shared/custom/peer-dispatch-protocol";
export type { ActivePeerWait };

import type { uiText } from "../i18n";
import { subscribeAtomChanges } from "../rpc/atomRegistry";
import { environmentSession, sessionHasScope } from "../state/session";
import { fetchWebCustomApi } from "./customHttpClient";
import { consumeCustomEvents } from "./customEventsClient";

const INITIAL_RETRY_MS = 1_500;
const MAX_RETRY_MS = 30_000;
const AUTH_RETRY_INITIAL_MS = 2_000;
const AUTH_RETRY_MAX_MS = 60_000;
const RECOVERY_DEBOUNCE_MS = 250;

type SnapshotListener = (snapshot: PeerWaitsSnapshot, receivedAtMs: number) => void;

function createSubscription(environmentId: EnvironmentId) {
  const listeners = new Set<SnapshotListener>();
  const controller = new AbortController();
  const { signal } = controller;
  let latest: { snapshot: PeerWaitsSnapshot; receivedAtMs: number } | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let retryDelayMs = INITIAL_RETRY_MS;
  let connecting = false;
  let endpointMissing = false;
  let authBlocked = false;
  let authFailureCount = 0;
  let lastAuthFailureAtMs: number | null = null;

  const scheduleReconnect = (delayMs: number) => {
    if (signal.aborted || endpointMissing || connecting) return;
    clearTimeout(retryTimer);
    retryTimer = setTimeout(() => {
      retryTimer = undefined;
      void connect();
    }, delayMs);
  };

  const publish = (snapshot: PeerWaitsSnapshot) => {
    if (signal.aborted || (latest && snapshot.serverNowMs < latest.snapshot.serverNowMs)) return;
    const receivedAtMs = Date.now();
    latest = { snapshot, receivedAtMs };
    for (const listener of listeners) listener(snapshot, receivedAtMs);
  };

  const connect = async () => {
    if (signal.aborted || endpointMissing || connecting) return;
    connecting = true;
    try {
      const status = await consumeCustomEvents({
        environmentId,
        topic: "peer-dispatch",
        signal,
        onMessage(payload) {
          const snapshot = parseSnapshot(payload);
          if (!snapshot) return;
          retryDelayMs = INITIAL_RETRY_MS;
          authBlocked = false;
          authFailureCount = 0;
          lastAuthFailureAtMs = null;
          publish(snapshot);
        },
      });
      if (!signal.aborted) {
        if (status === 404) {
          endpointMissing = true;
          return;
        }
        if (status === 401 || status === 403) {
          authBlocked = true;
          authFailureCount += 1;
          lastAuthFailureAtMs = Date.now();
          return;
        }
      }
    } catch {
      // A transient network or framing error can be recovered with a new full snapshot.
    } finally {
      connecting = false;
    }
    if (signal.aborted || endpointMissing || authBlocked) return;
    const delay = retryDelayMs;
    retryDelayMs = Math.min(MAX_RETRY_MS, retryDelayMs * 2);
    scheduleReconnect(delay);
  };

  const unsubscribeSession = subscribeAtomChanges(
    environmentSession.sessionStateAtom(environmentId),
    (session) => {
      if (signal.aborted || endpointMissing || !authBlocked) return;
      if (!sessionHasScope(session, AuthOrchestrationReadScope)) return;
      const backoffMs = Math.min(
        AUTH_RETRY_MAX_MS,
        AUTH_RETRY_INITIAL_MS * 2 ** Math.max(0, authFailureCount - 1),
      );
      const elapsedMs = lastAuthFailureAtMs === null ? backoffMs : Date.now() - lastAuthFailureAtMs;
      const delayMs =
        authFailureCount === 1
          ? RECOVERY_DEBOUNCE_MS
          : Math.max(RECOVERY_DEBOUNCE_MS, backoffMs - elapsedMs);
      authBlocked = false;
      scheduleReconnect(delayMs);
    },
  );

  const start = () => {
    void connect();
  };

  return {
    listeners,
    publish,
    start,
    getLatest: () => latest,
    stop: () => {
      controller.abort();
      clearTimeout(retryTimer);
      unsubscribeSession();
    },
  };
}

const subscriptions = new Map<EnvironmentId, ReturnType<typeof createSubscription>>();

export function subscribeSharedPeerWaits(
  environmentId: EnvironmentId,
  listener: SnapshotListener,
): () => void {
  let subscription = subscriptions.get(environmentId);
  if (!subscription) {
    subscription = createSubscription(environmentId);
    subscriptions.set(environmentId, subscription);
    subscription.start();
  }
  subscription.listeners.add(listener);
  const latest = subscription.getLatest();
  if (latest) listener(latest.snapshot, latest.receivedAtMs);
  return () => {
    subscription.listeners.delete(listener);
    if (subscription.listeners.size === 0) {
      subscriptions.delete(environmentId);
      subscription.stop();
    }
  };
}

export async function unwatchPeerWait(
  taskId: string,
  environmentId: EnvironmentId,
): Promise<boolean> {
  try {
    const response = await fetchWebCustomApi(peerWaitUnwatchPath(taskId), {
      method: "POST",
      environmentId,
      headers: { Accept: "application/json" },
    });
    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined);
      return false;
    }
    const payload: unknown = await response.json();
    const snapshot = parseSnapshot(payload);
    if (!snapshot) return false;
    const subscription = subscriptions.get(environmentId);
    subscription?.publish(snapshot);
    return !(subscription?.getLatest()?.snapshot ?? snapshot).waits.some(
      (wait) => wait.taskId === taskId,
    );
  } catch {
    return false;
  }
}

export function formatWaitElapsed(createdAtMs: number, nowMs: number, text: typeof uiText): string {
  const seconds = readWaitElapsedSeconds(createdAtMs, nowMs);
  const minutes = Math.floor(seconds / 60);
  const rest = String(seconds % 60).padStart(2, "0");
  if (minutes === 0) return text("{seconds}s", { seconds });
  if (minutes < 60) return text("{minutes}m {seconds}s", { minutes, seconds: rest });
  return text("{hours}h {minutes}m {seconds}s", {
    hours: Math.floor(minutes / 60),
    minutes: String(minutes % 60).padStart(2, "0"),
    seconds: rest,
  });
}
