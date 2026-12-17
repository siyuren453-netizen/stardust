import type { AnyRouter } from "@tanstack/react-router";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useSyncExternalStore } from "react";

import { readWebPushOptIn, writeWebPushOptIn } from "../clientPersistenceStorage";
import {
  ensureClientSettingsHydrated,
  getClientSettings,
  persistClientSettingsPatch,
  subscribeClientSettings,
} from "../hooks/useSettings";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { readPrimaryEnvironmentId, usePrimaryEnvironmentId } from "../state/environments";
import { primaryServerConfigAtom } from "../state/server";
import { fetchWebCustomApi } from "./customHttpClient";
import { webPushText } from "./i18n/webPushText";

const SERVICE_WORKER_URL = "/sw.js";
const DEFAULT_ENVIRONMENT_KEY = "__default__";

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
  readonly loadError: string | null;
  readonly feedbackMessage: string | null;
  readonly feedbackTone: "neutral" | "success" | "error";
}

type ServerWebPushConfigResult =
  | {
      readonly ok: true;
      readonly vapidPublicKey: string;
      readonly subscriptionCount: number;
    }
  | {
      readonly ok: false;
      readonly message: string;
    };

interface WebPushEnvSlot {
  readonly key: string;
  readonly environmentId: EnvironmentId | null;
  snapshot: WebPushStateSnapshot;
  readonly listeners: Set<() => void>;
  inFlight: { readonly promise: Promise<WebPushStateSnapshot>; readonly revision: number } | null;
  loadedSuccess: boolean;
  revision: number;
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

const initialSnapshotCache = new Map<string, WebPushStateSnapshot>();
const envSlots = new Map<string, WebPushEnvSlot>();

function getInitialSnapshotForEnv(env: WebPushEnvironmentInfo): WebPushStateSnapshot {
  const cacheKey = `${env.supportState}:${env.permission}`;
  const cached = initialSnapshotCache.get(cacheKey);
  if (cached) {
    return cached;
  }
  const created: WebPushStateSnapshot = Object.freeze({
    supportState: env.supportState,
    permission: env.permission,
    subscribed: false,
    loading: false,
    busy: false,
    testing: false,
    endpoint: null,
    serverSubscriptionCount: null,
    loadError: null,
    feedbackMessage: null,
    feedbackTone: "neutral",
  });
  initialSnapshotCache.set(cacheKey, created);
  return created;
}

function resolveEnvironmentTarget(environmentId?: EnvironmentId | null): {
  readonly key: string;
  readonly environmentId: EnvironmentId | null;
} {
  const resolvedId = environmentId ?? readPrimaryEnvironmentId();
  return {
    key: resolvedId ?? DEFAULT_ENVIRONMENT_KEY,
    environmentId: resolvedId,
  };
}

function extractEnvironmentId(
  input?:
    | EnvironmentId
    | null
    | {
        readonly environmentId?: EnvironmentId | null | undefined;
      },
): EnvironmentId | null | undefined {
  if (input === null || input === undefined) {
    return input;
  }
  return typeof input === "string" ? input : input.environmentId;
}

function getOrCreateSlot(key: string, environmentId: EnvironmentId | null): WebPushEnvSlot {
  const existing = envSlots.get(key);
  if (existing) {
    return existing;
  }
  const created: WebPushEnvSlot = {
    key,
    environmentId,
    snapshot: getInitialSnapshotForEnv(detectWebPushEnvironment()),
    listeners: new Set(),
    inFlight: null,
    loadedSuccess: false,
    revision: 0,
  };
  envSlots.set(key, created);
  return created;
}

function notifySlotListeners(slot: WebPushEnvSlot): void {
  for (const listener of slot.listeners) {
    listener();
  }
}

function updateSlotSnapshot(slot: WebPushEnvSlot, patch: Partial<WebPushStateSnapshot>): void {
  const env = detectWebPushEnvironment();
  slot.snapshot = Object.freeze({
    ...slot.snapshot,
    supportState: env.supportState,
    permission: env.permission,
    ...patch,
  });
  notifySlotListeners(slot);
}

function getWebPushSnapshotByKey(key: string): WebPushStateSnapshot {
  const existing = envSlots.get(key);
  if (existing) {
    return existing.snapshot;
  }
  return getInitialSnapshotForEnv(detectWebPushEnvironment());
}

function subscribeWebPushForTarget(
  key: string,
  environmentId: EnvironmentId | null,
  listener: () => void,
): () => void {
  const slot = getOrCreateSlot(key, environmentId);
  slot.listeners.add(listener);
  if (
    !slot.inFlight &&
    !slot.loadedSuccess &&
    detectWebPushEnvironment().supportState === "supported"
  ) {
    void refreshWebPushState(environmentId);
  }
  return () => {
    slot.listeners.delete(listener);
  };
}

export function useWebPushState(environmentId?: EnvironmentId | null): WebPushStateSnapshot {
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const resolvedEnvironmentId = environmentId ?? primaryEnvironmentId;
  const envKey = resolvedEnvironmentId ?? DEFAULT_ENVIRONMENT_KEY;
  return useSyncExternalStore(
    (listener) => subscribeWebPushForTarget(envKey, resolvedEnvironmentId, listener),
    () => getWebPushSnapshotByKey(envKey),
    () => getWebPushSnapshotByKey(envKey),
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

function readErrorMessage(payload: Record<string, unknown> | null, fallback: string): string {
  if (payload) {
    if (typeof payload.error === "string" && payload.error.trim().length > 0) {
      return payload.error.trim();
    }
    if (typeof payload.message === "string" && payload.message.trim().length > 0) {
      return payload.message.trim();
    }
  }
  return fallback;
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
): Promise<ServerWebPushConfigResult> {
  const fallbackMessage = webPushText("Unable to load push configuration from server.");
  try {
    const response = await fetchWebCustomApi("/api/custom/web-push/config", {
      method: "GET",
      environmentId,
      headers: { Accept: "application/json" },
    });
    const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (
      !response.ok ||
      !payload ||
      payload.ok !== true ||
      typeof payload.vapidPublicKey !== "string"
    ) {
      return {
        ok: false,
        message: readErrorMessage(payload, fallbackMessage),
      };
    }
    return {
      ok: true,
      vapidPublicKey: payload.vapidPublicKey,
      subscriptionCount:
        typeof payload.subscriptionCount === "number" ? payload.subscriptionCount : 0,
    };
  } catch {
    return {
      ok: false,
      message: fallbackMessage,
    };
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

export function refreshWebPushState(
  environmentOrOptions?:
    | EnvironmentId
    | null
    | {
        readonly environmentId?: EnvironmentId | null | undefined;
      },
): Promise<WebPushStateSnapshot> {
  const target = resolveEnvironmentTarget(extractEnvironmentId(environmentOrOptions));
  const slot = getOrCreateSlot(target.key, target.environmentId);
  if (slot.inFlight) {
    return slot.inFlight.promise;
  }

  const env = detectWebPushEnvironment();
  if (env.supportState !== "supported") {
    slot.loadedSuccess = false;
    updateSlotSnapshot(slot, {
      subscribed: false,
      loading: false,
      endpoint: null,
      serverSubscriptionCount: null,
      loadError: null,
    });
    return Promise.resolve(slot.snapshot);
  }

  slot.revision += 1;
  const requestRevision = slot.revision;
  slot.snapshot = Object.freeze({
    ...slot.snapshot,
    supportState: env.supportState,
    permission: env.permission,
    loading: true,
    loadError: null,
  });

  const promise = (async (): Promise<WebPushStateSnapshot> => {
    const [browserSub, serverConfig] = await Promise.all([
      getCurrentBrowserSubscription(),
      fetchServerWebPushConfig(target.environmentId),
    ]);
    if (slot.inFlight?.revision === requestRevision) {
      slot.inFlight = null;
    }
    if (slot.revision !== requestRevision) {
      return slot.snapshot;
    }

    const subscribed = browserSub !== null && Notification.permission === "granted";
    const endpoint = browserSub?.endpoint ?? null;
    if (serverConfig.ok) {
      slot.loadedSuccess = true;
      updateSlotSnapshot(slot, {
        loading: false,
        subscribed,
        endpoint,
        serverSubscriptionCount: serverConfig.subscriptionCount,
        loadError: null,
      });
    } else {
      slot.loadedSuccess = false;
      updateSlotSnapshot(slot, {
        loading: false,
        subscribed,
        endpoint,
        loadError: serverConfig.message,
      });
    }
    return slot.snapshot;
  })();

  slot.inFlight = { promise, revision: requestRevision };
  notifySlotListeners(slot);
  return promise;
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
    const response = await fetchWebCustomApi("/api/custom/web-push/subscribe", {
      method: "POST",
      environmentId,
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        endpoint: json.endpoint,
        notificationEvents: getClientSettings().notificationEvents,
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
  const target = resolveEnvironmentTarget(options?.environmentId);
  const slot = getOrCreateSlot(target.key, target.environmentId);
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
      updateSlotSnapshot(slot, { feedbackMessage: message, feedbackTone: "error" });
    }
    return { ok: false, message };
  }

  if (!silent) {
    updateSlotSnapshot(slot, { busy: true, feedbackMessage: null, feedbackTone: "neutral" });
  }

  try {
    await ensureClientSettingsHydrated();
    let permission = Notification.permission;
    if (permission === "default" && options?.requestPermission !== false) {
      permission = await Notification.requestPermission();
    }
    if (permission !== "granted") {
      const message = webPushText(
        "Notification permission is blocked. Allow notifications in system or browser settings first.",
      );
      if (!silent) {
        updateSlotSnapshot(slot, {
          busy: false,
          subscribed: false,
          feedbackMessage: message,
          feedbackTone: "error",
        });
      }
      return { ok: false, message };
    }

    const serverConfig = await fetchServerWebPushConfig(target.environmentId);
    if (!serverConfig.ok) {
      if (!silent) {
        updateSlotSnapshot(slot, {
          busy: false,
          loadError: serverConfig.message,
          feedbackMessage: serverConfig.message,
          feedbackTone: "error",
        });
      }
      return { ok: false, message: serverConfig.message };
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

    const uploaded = await uploadSubscriptionToServer(subscription, target.environmentId);
    if (!uploaded.ok) {
      if (!silent) {
        updateSlotSnapshot(slot, {
          busy: false,
          feedbackMessage: uploaded.message,
          feedbackTone: "error",
        });
      }
      return { ok: false, message: uploaded.message };
    }

    if (!readWebPushOptIn()) {
      await persistClientSettingsPatch({
        notificationEvents: getClientSettings().notificationEvents,
      });
      writeWebPushOptIn(true);
    }
    const successMessage = webPushText("Background push enabled on this device.");
    slot.revision += 1;
    slot.inFlight = null;
    slot.loadedSuccess = true;
    updateSlotSnapshot(slot, {
      busy: false,
      loading: false,
      loadError: null,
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
      updateSlotSnapshot(slot, { busy: false, feedbackMessage: message, feedbackTone: "error" });
    }
    return { ok: false, message };
  }
}

export async function unsubscribeWebPush(options?: {
  readonly environmentId?: EnvironmentId | null | undefined;
}): Promise<WebPushActionResult> {
  const target = resolveEnvironmentTarget(options?.environmentId);
  const slot = getOrCreateSlot(target.key, target.environmentId);
  updateSlotSnapshot(slot, { busy: true, feedbackMessage: null, feedbackTone: "neutral" });
  try {
    const subscription = await getCurrentBrowserSubscription();
    const endpoint = subscription?.endpoint ?? slot.snapshot.endpoint;
    let nextCount: number | null = slot.snapshot.serverSubscriptionCount;

    if (endpoint) {
      try {
        const response = await fetchWebCustomApi("/api/custom/web-push/unsubscribe", {
          method: "POST",
          environmentId: target.environmentId,
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
          },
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

    writeWebPushOptIn(false);
    const message = webPushText("Background push disabled on this device.");
    updateSlotSnapshot(slot, {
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
    updateSlotSnapshot(slot, { busy: false, feedbackMessage: message, feedbackTone: "error" });
    return { ok: false, message };
  }
}

export async function sendTestWebPush(options?: {
  readonly environmentId?: EnvironmentId | null | undefined;
}): Promise<WebPushTestResult> {
  const target = resolveEnvironmentTarget(options?.environmentId);
  const slot = getOrCreateSlot(target.key, target.environmentId);
  updateSlotSnapshot(slot, { testing: true, feedbackMessage: null, feedbackTone: "neutral" });
  try {
    const browserSub = await getCurrentBrowserSubscription();
    const endpoint = browserSub?.endpoint ?? slot.snapshot.endpoint ?? undefined;

    const response = await fetchWebCustomApi("/api/custom/web-push/test", {
      method: "POST",
      environmentId: target.environmentId,
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(endpoint ? { endpoint } : {}),
    });
    const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (!response.ok || !payload) {
      const message = webPushText("Failed to send test notification.");
      updateSlotSnapshot(slot, { testing: false, feedbackMessage: message, feedbackTone: "error" });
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
      updateSlotSnapshot(slot, { subscribed: false, endpoint: null });
    } else if (firstResult?.statusCode) {
      message = webPushText("Push delivery failed (HTTP {status}).", {
        status: firstResult.statusCode,
      });
    } else if (firstResult?.error) {
      message = webPushText("Push delivery failed: {detail}", { detail: firstResult.error });
    } else {
      message = webPushText("Failed to send test notification.");
    }

    updateSlotSnapshot(slot, {
      testing: false,
      feedbackMessage: message,
      feedbackTone: ok ? "success" : "error",
    });
    return { ok, attempted, delivered, removed, results, message };
  } catch {
    const message = webPushText("Failed to send test notification.");
    updateSlotSnapshot(slot, { testing: false, feedbackMessage: message, feedbackTone: "error" });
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
  let lastSyncedKey: string | null = null;
  let events = getClientSettings().notificationEvents;

  const trySilentSync = async () => {
    if (resyncing) return;
    const env = detectWebPushEnvironment();
    if (env.supportState !== "supported" || Notification.permission !== "granted") {
      return;
    }

    resyncing = true;
    const syncingEvents = events;
    try {
      const registration = await registerWebPushServiceWorker().catch(() => null);
      if (!registration?.pushManager) return;

      const existing = await registration.pushManager.getSubscription();
      if (!existing && !readWebPushOptIn()) {
        return;
      }
      const target = resolveEnvironmentTarget();
      const syncKey = existing
        ? `${target.key}:${existing.endpoint}:${JSON.stringify(syncingEvents)}`
        : null;
      if (syncKey && lastSyncedKey === syncKey && getWebPushSnapshotByKey(target.key).subscribed) {
        return;
      }

      const result = await subscribeWebPush({
        requestPermission: false,
        silent: true,
        environmentId: target.environmentId,
      });
      if (result.ok && result.endpoint) {
        lastSyncedKey = `${target.key}:${result.endpoint}:${JSON.stringify(syncingEvents)}`;
      }
    } finally {
      resyncing = false;
      if (events !== syncingEvents) void trySilentSync();
    }
  };

  disposers.push(
    subscribeClientSettings(() => {
      const next = getClientSettings().notificationEvents;
      if (next === events) return;
      events = next;
      void trySilentSync();
    }),
  );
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

export function __subscribeWebPushStateForTests(
  environmentId: EnvironmentId | null | undefined,
  listener: () => void,
): () => void {
  const target = resolveEnvironmentTarget(environmentId);
  return subscribeWebPushForTarget(target.key, target.environmentId, listener);
}

export function __getWebPushSnapshotForTests(
  environmentId?: EnvironmentId | null,
): WebPushStateSnapshot {
  const target = resolveEnvironmentTarget(environmentId);
  return getWebPushSnapshotByKey(target.key);
}

export function __resetWebPushClientForTests(): void {
  envSlots.clear();
  initialSnapshotCache.clear();
}
