import type { AnyRouter } from "@tanstack/react-router";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useSyncExternalStore } from "react";

import { readDesktopPrimaryBearerToken } from "../environments/primary/desktopAuth";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { readPrimaryEnvironmentId } from "../state/environments";
import { primaryServerConfigAtom } from "../state/server";
import { readPreparedConnection } from "../state/session";
import { webPushText } from "./i18n/webPushText";

const SERVICE_WORKER_URL = "/sw.js";
const WEB_PUSH_OPT_IN_STORAGE_KEY = "stardust.custom.webPush.enabled.v1";

export type WebPushSupportState =
  | "electron"
  | "insecure"
  | "ios-needs-home-screen"
  | "unsupported"
  | "supported";

export interface WebPushEnvironmentInfo {
  readonly supportState: WebPushSupportState;
  readonly isElectron: boolean;
  readonly isIos: boolean;
  readonly isStandalone: boolean;
  readonly isSecureContext: boolean;
  readonly permission: NotificationPermission | "unsupported";
}

export interface WebPushTestDeviceResult {
  readonly endpoint: string;
  readonly ok: boolean;
  readonly statusCode: number | null;
  readonly removed: boolean;
  readonly error?: string | undefined;
}

export interface WebPushTestResult {
  readonly ok: boolean;
  readonly attempted: number;
  readonly delivered: number;
  readonly removed: number;
  readonly results: ReadonlyArray<WebPushTestDeviceResult>;
  readonly message: string;
}

export interface WebPushActionResult {
  readonly ok: boolean;
  readonly message: string;
  readonly endpoint?: string | null | undefined;
  readonly subscriptionCount?: number | null | undefined;
}

export interface WebPushStateSnapshot {
  readonly supportState: WebPushSupportState;
  readonly permission: NotificationPermission | "unsupported";
  readonly subscribed: boolean;
  readonly loading: boolean;
  readonly busy: boolean;
  readonly testing: boolean;
  readonly endpoint: string | null;
  readonly serverSubscriptionCount: number | null;
  readonly feedbackMessage: string | null;
  readonly feedbackTone: "neutral" | "success" | "error";
}

function detectWebPushEnvironment(): WebPushEnvironmentInfo {
  if (typeof window === "undefined" || typeof navigator === "undefined") {
    return {
      supportState: "unsupported",
      isElectron: false,
      isIos: false,
      isStandalone: false,
      isSecureContext: false,
      permission: "unsupported",
    };
  }

  const electron = Boolean(window.desktopBridge);
  const ua = navigator.userAgent;
  const maxTouchPoints = navigator.maxTouchPoints ?? 0;
  const isIos = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && maxTouchPoints > 1);
  const isStandalone =
    window.matchMedia?.("(display-mode: standalone)").matches === true ||
    (navigator as Navigator & { readonly standalone?: boolean }).standalone === true;
  const isSecureContext = Boolean(window.isSecureContext);
  const hasNotification = typeof Notification !== "undefined";
  const permission: NotificationPermission | "unsupported" = hasNotification
    ? Notification.permission
    : "unsupported";

  if (electron) {
    return {
      supportState: "electron",
      isElectron: true,
      isIos,
      isStandalone,
      isSecureContext,
      permission,
    };
  }
  if (!isSecureContext) {
    return {
      supportState: "insecure",
      isElectron: false,
      isIos,
      isStandalone,
      isSecureContext,
      permission,
    };
  }
  if (isIos && !isStandalone) {
    return {
      supportState: "ios-needs-home-screen",
      isElectron: false,
      isIos,
      isStandalone,
      isSecureContext,
      permission,
    };
  }
  const hasApis = "serviceWorker" in navigator && "PushManager" in window && hasNotification;
  return {
    supportState: hasApis ? "supported" : "unsupported",
    isElectron: false,
    isIos,
    isStandalone,
    isSecureContext,
    permission,
  };
}

function readOptInFlag(): boolean {
  if (typeof localStorage === "undefined") return false;
  try {
    return localStorage.getItem(WEB_PUSH_OPT_IN_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function writeOptInFlag(enabled: boolean): void {
  if (typeof localStorage === "undefined") return;
  try {
    if (enabled) {
      localStorage.setItem(WEB_PUSH_OPT_IN_STORAGE_KEY, "1");
    } else {
      localStorage.removeItem(WEB_PUSH_OPT_IN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota or private browsing errors.
  }
}

function createInitialSnapshot(): WebPushStateSnapshot {
  const env = detectWebPushEnvironment();
  return Object.freeze({
    supportState: env.supportState,
    permission: env.permission,
    subscribed: false,
    loading: false,
    busy: false,
    testing: false,
    endpoint: null,
    serverSubscriptionCount: null,
    feedbackMessage: null,
    feedbackTone: "neutral",
  });
}

let stateSnapshot: WebPushStateSnapshot = createInitialSnapshot();
const stateListeners = new Set<() => void>();
let initialRefreshStarted = false;

function updateSnapshot(patch: Partial<WebPushStateSnapshot>): void {
  const env = detectWebPushEnvironment();
  stateSnapshot = Object.freeze({
    ...stateSnapshot,
    supportState: env.supportState,
    permission: env.permission,
    ...patch,
  });
  for (const listener of stateListeners) {
    listener();
  }
}

function getWebPushStateSnapshot(): WebPushStateSnapshot {
  return stateSnapshot;
}

function subscribeWebPushState(listener: () => void): () => void {
  stateListeners.add(listener);
  if (!initialRefreshStarted && detectWebPushEnvironment().supportState === "supported") {
    initialRefreshStarted = true;
    void refreshWebPushState();
  }
  return () => {
    stateListeners.delete(listener);
  };
}

export function useWebPushState(): WebPushStateSnapshot {
  return useSyncExternalStore(
    subscribeWebPushState,
    getWebPushStateSnapshot,
    createInitialSnapshot,
  );
}

function urlBase64ToUint8Array(base64Url: string): Uint8Array<ArrayBuffer> {
  const normalized = base64Url.trim().replace(/-/gu, "+").replace(/_/gu, "/");
  const padding = "=".repeat((4 - (normalized.length % 4)) % 4);
  const raw = atob(normalized + padding);
  const output = new Uint8Array(new ArrayBuffer(raw.length));
  for (let index = 0; index < raw.length; index += 1) {
    output[index] = raw.charCodeAt(index);
  }
  return output;
}

function bytesEqual(left: Uint8Array, right: Uint8Array): boolean {
  if (left.byteLength !== right.byteLength) return false;
  for (let index = 0; index < left.byteLength; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

async function resolveWebPushEndpointAndInit(
  pathname: string,
  environmentId?: EnvironmentId | null,
): Promise<{ readonly url: string; readonly init: RequestInit }> {
  const resolvedEnvId = environmentId ?? readPrimaryEnvironmentId();
  const connection = resolvedEnvId ? readPreparedConnection(resolvedEnvId) : null;

  let url = pathname;
  if (connection?.httpBaseUrl) {
    try {
      const base = typeof window !== "undefined" ? window.location.href : "http://127.0.0.1";
      url = new URL(pathname, new URL(connection.httpBaseUrl, base)).toString();
    } catch {
      url = pathname;
    }
  }

  let token =
    connection?.httpAuthorization?._tag === "Bearer" ? connection.httpAuthorization.token : null;
  if (
    !token &&
    connection?.target._tag === "PrimaryConnectionTarget" &&
    typeof window !== "undefined" &&
    window.desktopBridge
  ) {
    try {
      token = await readDesktopPrimaryBearerToken();
    } catch {
      token = null;
    }
  }

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
    return { url, init: { credentials: "omit", headers } };
  }
  return { url, init: { credentials: "include", headers } };
}

async function registerWebPushServiceWorker(): Promise<ServiceWorkerRegistration> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
    throw new Error(webPushText("Service Worker registration failed."));
  }
  await navigator.serviceWorker.register(SERVICE_WORKER_URL, { scope: "/" });
  return await navigator.serviceWorker.ready;
}

async function fetchServerWebPushConfig(
  environmentId?: EnvironmentId | null,
): Promise<{ readonly vapidPublicKey: string; readonly subscriptionCount: number } | null> {
  try {
    const { url, init } = await resolveWebPushEndpointAndInit(
      "/api/custom/web-push/config",
      environmentId,
    );
    const response = await fetch(url, { ...init, method: "GET" });
    if (!response.ok) return null;
    const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (!payload || payload.ok !== true || typeof payload.vapidPublicKey !== "string") {
      return null;
    }
    return {
      vapidPublicKey: payload.vapidPublicKey,
      subscriptionCount:
        typeof payload.subscriptionCount === "number" ? payload.subscriptionCount : 0,
    };
  } catch {
    return null;
  }
}

async function getCurrentBrowserSubscription(): Promise<PushSubscription | null> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
    return null;
  }
  try {
    const registration =
      (await navigator.serviceWorker.getRegistration("/")) ??
      (await navigator.serviceWorker.getRegistration());
    if (!registration?.pushManager) return null;
    return await registration.pushManager.getSubscription();
  } catch {
    return null;
  }
}

async function refreshWebPushState(): Promise<WebPushStateSnapshot> {
  const env = detectWebPushEnvironment();
  if (env.supportState !== "supported") {
    updateSnapshot({
      subscribed: false,
      loading: false,
      endpoint: null,
      serverSubscriptionCount: null,
    });
    return stateSnapshot;
  }

  updateSnapshot({ loading: true });
  const [browserSub, serverConfig] = await Promise.all([
    getCurrentBrowserSubscription(),
    fetchServerWebPushConfig(),
  ]);
  updateSnapshot({
    loading: false,
    subscribed: browserSub !== null && Notification.permission === "granted",
    endpoint: browserSub?.endpoint ?? null,
    serverSubscriptionCount:
      serverConfig?.subscriptionCount ?? stateSnapshot.serverSubscriptionCount,
  });
  return stateSnapshot;
}

async function uploadSubscriptionToServer(
  subscription: PushSubscription,
  environmentId?: EnvironmentId | null,
): Promise<
  | { readonly ok: true; readonly subscriptionCount: number }
  | { readonly ok: false; readonly message: string }
> {
  const json = subscription.toJSON();
  const p256dh = json.keys?.p256dh;
  const auth = json.keys?.auth;
  if (!json.endpoint || !p256dh || !auth) {
    return { ok: false, message: webPushText("Push subscription is missing encryption keys.") };
  }

  try {
    const { url, init } = await resolveWebPushEndpointAndInit(
      "/api/custom/web-push/subscribe",
      environmentId,
    );
    const response = await fetch(url, {
      ...init,
      method: "POST",
      body: JSON.stringify({
        endpoint: json.endpoint,
        expirationTime: json.expirationTime ?? null,
        keys: { p256dh, auth },
      }),
    });
    const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (!response.ok || !payload || payload.ok !== true) {
      const serverMessage =
        payload && typeof payload.message === "string" && payload.message.trim().length > 0
          ? payload.message
          : webPushText("Failed to save push subscription on server.");
      return { ok: false, message: serverMessage };
    }
    return {
      ok: true,
      subscriptionCount:
        typeof payload.subscriptionCount === "number" ? payload.subscriptionCount : 1,
    };
  } catch {
    return { ok: false, message: webPushText("Failed to save push subscription on server.") };
  }
}

export async function subscribeWebPush(options?: {
  readonly requestPermission?: boolean | undefined;
  readonly silent?: boolean | undefined;
  readonly environmentId?: EnvironmentId | null | undefined;
}): Promise<WebPushActionResult> {
  const silent = options?.silent === true;
  const env = detectWebPushEnvironment();
  if (env.supportState !== "supported") {
    const message =
      env.supportState === "ios-needs-home-screen"
        ? webPushText(
            "In iOS Safari, tap Share and Add to Home Screen, then open the app from your home screen to enable push.",
          )
        : env.supportState === "insecure"
          ? webPushText("Background push requires opening the app over HTTPS.")
          : webPushText("This browser does not support standard Web Push notifications.");
    if (!silent) {
      updateSnapshot({ feedbackMessage: message, feedbackTone: "error" });
    }
    return { ok: false, message };
  }

  if (!silent) {
    updateSnapshot({ busy: true, feedbackMessage: null, feedbackTone: "neutral" });
  }

  try {
    let permission = Notification.permission;
    if (permission === "default" && options?.requestPermission !== false) {
      permission = await Notification.requestPermission();
    }
    if (permission !== "granted") {
      const message = webPushText(
        "Notification permission is blocked. Allow notifications in system or browser settings first.",
      );
      if (!silent) {
        updateSnapshot({
          busy: false,
          subscribed: false,
          feedbackMessage: message,
          feedbackTone: "error",
        });
      }
      return { ok: false, message };
    }

    const serverConfig = await fetchServerWebPushConfig(options?.environmentId);
    if (!serverConfig) {
      const message = webPushText("Unable to load push configuration from server.");
      if (!silent) {
        updateSnapshot({ busy: false, feedbackMessage: message, feedbackTone: "error" });
      }
      return { ok: false, message };
    }

    const registration = await registerWebPushServiceWorker();
    const expectedKey = urlBase64ToUint8Array(serverConfig.vapidPublicKey);
    let subscription = await registration.pushManager.getSubscription();

    if (subscription) {
      const existingKeyBuffer = subscription.options.applicationServerKey;
      const existingKeyBytes = existingKeyBuffer ? new Uint8Array(existingKeyBuffer) : null;
      if (existingKeyBytes && !bytesEqual(existingKeyBytes, expectedKey)) {
        await subscription.unsubscribe().catch(() => undefined);
        subscription = null;
      }
    }

    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: expectedKey,
      });
    }

    const uploaded = await uploadSubscriptionToServer(subscription, options?.environmentId);
    if (!uploaded.ok) {
      if (!silent) {
        updateSnapshot({ busy: false, feedbackMessage: uploaded.message, feedbackTone: "error" });
      }
      return { ok: false, message: uploaded.message };
    }

    writeOptInFlag(true);
    const successMessage = webPushText("Background push enabled on this device.");
    updateSnapshot({
      busy: false,
      subscribed: true,
      endpoint: subscription.endpoint,
      serverSubscriptionCount: uploaded.subscriptionCount,
      ...(silent ? {} : { feedbackMessage: successMessage, feedbackTone: "success" as const }),
    });
    return {
      ok: true,
      message: successMessage,
      endpoint: subscription.endpoint,
      subscriptionCount: uploaded.subscriptionCount,
    };
  } catch (error) {
    const message =
      error instanceof Error && error.message.trim().length > 0
        ? error.message
        : webPushText("Service Worker registration failed.");
    if (!silent) {
      updateSnapshot({ busy: false, feedbackMessage: message, feedbackTone: "error" });
    }
    return { ok: false, message };
  }
}

export async function unsubscribeWebPush(options?: {
  readonly environmentId?: EnvironmentId | null | undefined;
}): Promise<WebPushActionResult> {
  updateSnapshot({ busy: true, feedbackMessage: null, feedbackTone: "neutral" });
  try {
    const subscription = await getCurrentBrowserSubscription();
    const endpoint = subscription?.endpoint ?? stateSnapshot.endpoint;
    let nextCount: number | null = stateSnapshot.serverSubscriptionCount;

    if (endpoint) {
      try {
        const { url, init } = await resolveWebPushEndpointAndInit(
          "/api/custom/web-push/unsubscribe",
          options?.environmentId,
        );
        const response = await fetch(url, {
          ...init,
          method: "POST",
          body: JSON.stringify({ endpoint }),
        });
        const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
        if (response.ok && payload && typeof payload.subscriptionCount === "number") {
          nextCount = payload.subscriptionCount;
        }
      } catch {
        // Proceed with local unsubscribe even if server is currently unreachable.
      }
    }

    if (subscription) {
      await subscription.unsubscribe().catch(() => undefined);
    }

    writeOptInFlag(false);
    const message = webPushText("Background push disabled on this device.");
    updateSnapshot({
      busy: false,
      subscribed: false,
      endpoint: null,
      serverSubscriptionCount: nextCount,
      feedbackMessage: message,
      feedbackTone: "neutral",
    });
    return { ok: true, message, subscriptionCount: nextCount };
  } catch (error) {
    const message =
      error instanceof Error && error.message.trim().length > 0
        ? error.message
        : webPushText("Failed to save push subscription on server.");
    updateSnapshot({ busy: false, feedbackMessage: message, feedbackTone: "error" });
    return { ok: false, message };
  }
}

export async function sendTestWebPush(options?: {
  readonly environmentId?: EnvironmentId | null | undefined;
}): Promise<WebPushTestResult> {
  updateSnapshot({ testing: true, feedbackMessage: null, feedbackTone: "neutral" });
  try {
    const browserSub = await getCurrentBrowserSubscription();
    const endpoint = browserSub?.endpoint ?? stateSnapshot.endpoint ?? undefined;

    const { url, init } = await resolveWebPushEndpointAndInit(
      "/api/custom/web-push/test",
      options?.environmentId,
    );
    const response = await fetch(url, {
      ...init,
      method: "POST",
      body: JSON.stringify(endpoint ? { endpoint } : {}),
    });
    const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (!response.ok || !payload) {
      const message = webPushText("Failed to send test notification.");
      updateSnapshot({ testing: false, feedbackMessage: message, feedbackTone: "error" });
      return { ok: false, attempted: 0, delivered: 0, removed: 0, results: [], message };
    }

    const results = Array.isArray(payload.results)
      ? (payload.results as WebPushTestDeviceResult[])
      : [];
    const attempted = typeof payload.attempted === "number" ? payload.attempted : results.length;
    const delivered = typeof payload.delivered === "number" ? payload.delivered : 0;
    const removed = typeof payload.removed === "number" ? payload.removed : 0;
    const ok = payload.ok === true && delivered > 0;
    const firstResult = results[0];

    let message: string;
    if (ok) {
      message =
        attempted === 1 && firstResult?.statusCode
          ? webPushText("Test notification sent (HTTP {status}).", {
              status: firstResult.statusCode,
            })
          : webPushText("Test notification sent to {delivered}/{attempted} device(s).", {
              delivered,
              attempted,
            });
    } else if (removed > 0) {
      message = webPushText("Subscription expired on push service. Please enable push again.");
      if (browserSub) {
        await browserSub.unsubscribe().catch(() => undefined);
      }
      updateSnapshot({ subscribed: false, endpoint: null });
    } else if (firstResult?.statusCode) {
      message = webPushText("Push delivery failed (HTTP {status}).", {
        status: firstResult.statusCode,
      });
    } else if (firstResult?.error) {
      message = webPushText("Push delivery failed: {detail}", { detail: firstResult.error });
    } else {
      message = webPushText("Failed to send test notification.");
    }

    updateSnapshot({
      testing: false,
      feedbackMessage: message,
      feedbackTone: ok ? "success" : "error",
    });
    return { ok, attempted, delivered, removed, results, message };
  } catch {
    const message = webPushText("Failed to send test notification.");
    updateSnapshot({ testing: false, feedbackMessage: message, feedbackTone: "error" });
    return { ok: false, attempted: 0, delivered: 0, removed: 0, results: [], message };
  }
}

function navigateToNotificationUrl(router: AnyRouter | undefined, rawUrl: string): void {
  const trimmed = rawUrl.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return;

  const threadMatch = /^\/([^/?#]+)\/([^/?#]+)$/u.exec(trimmed);
  if (router && threadMatch) {
    const environmentId = decodeURIComponent(threadMatch[1]!) as EnvironmentId;
    const threadId = decodeURIComponent(threadMatch[2]!) as ThreadId;
    void router.navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId, threadId },
    });
    return;
  }

  if (router && trimmed === "/") {
    void router.navigate({ to: "/" });
    return;
  }

  if (typeof window !== "undefined") {
    window.location.assign(trimmed);
  }
}

/**
 * Registers the Service Worker navigation bridge and silently resynchronizes any
 * existing browser push subscription after startup or primary environment readiness.
 */
export function startWebPushSync(router?: AnyRouter): () => void {
  if (typeof window === "undefined" || typeof navigator === "undefined" || window.desktopBridge) {
    return () => {};
  }

  const disposers: Array<() => void> = [];

  if ("serviceWorker" in navigator) {
    const handleSwMessage = (event: MessageEvent) => {
      const data = event.data as { readonly type?: unknown; readonly url?: unknown } | null;
      if (!data || data.type !== "stardust:navigate" || typeof data.url !== "string") {
        return;
      }
      navigateToNotificationUrl(router, data.url);
      event.ports[0]?.postMessage({ ok: true });
    };
    navigator.serviceWorker.addEventListener("message", handleSwMessage);
    disposers.push(() => {
      navigator.serviceWorker.removeEventListener("message", handleSwMessage);
    });
  }

  let resyncing = false;
  let lastSyncedEndpoint: string | null = null;

  const trySilentSync = async () => {
    if (resyncing) return;
    const env = detectWebPushEnvironment();
    if (env.supportState !== "supported" || Notification.permission !== "granted") {
      return;
    }

    resyncing = true;
    try {
      const registration = await registerWebPushServiceWorker().catch(() => null);
      if (!registration?.pushManager) return;

      const existing = await registration.pushManager.getSubscription();
      if (!existing && !readOptInFlag()) {
        return;
      }
      if (existing && lastSyncedEndpoint === existing.endpoint && stateSnapshot.subscribed) {
        return;
      }

      const result = await subscribeWebPush({ requestPermission: false, silent: true });
      if (result.ok && result.endpoint) {
        lastSyncedEndpoint = result.endpoint;
      }
    } finally {
      resyncing = false;
    }
  };

  void trySilentSync();

  // Re-run silent sync once the primary server environment connects and authenticates.
  try {
    const unsubscribePrimary = appAtomRegistry.subscribe(primaryServerConfigAtom, (config) => {
      if (config !== null) {
        void trySilentSync();
      }
    });
    disposers.push(unsubscribePrimary);
  } catch {
    // Atom registry may be unavailable in isolated test environments.
  }

  return () => {
    for (const dispose of disposers) {
      dispose();
    }
  };
}
