import type { Wakeups } from "@t3tools/client-runtime/connection";

import { browserClientOs, type BrowserIdentity } from "./clientMetadata";

export const MOBILE_LONG_BACKGROUND_AFTER_MS = 12_000;
export const MOBILE_WAKEUP_DEDUPE_WINDOW_MS = 300;
export const MOBILE_RESUME_TOAST_SUPPRESSION_MS = 5_000;

export type MobileApplicationActiveWakeup = Extract<
  Wakeups.ConnectionWakeup,
  "application-active-probe" | "application-active-long"
>;

export type WebLifecycleWakeup = Extract<
  Wakeups.ConnectionWakeup,
  | "application-active"
  | "application-active-probe"
  | "application-active-long"
  | "application-focused"
>;

export interface MobileEnvironmentSnapshot {
  readonly identity: BrowserIdentity;
  readonly hasDesktopBridge: boolean;
  readonly iosStandalone: boolean;
  readonly displayModeStandalone: boolean;
  readonly coarsePointer: boolean;
}

function matchMediaSafe(query: string): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  try {
    return window.matchMedia(query).matches;
  } catch {
    return false;
  }
}

function readMobileEnvironmentSnapshot(): MobileEnvironmentSnapshot {
  const nav =
    typeof navigator === "undefined"
      ? undefined
      : (navigator as Navigator & { readonly standalone?: boolean });
  const hasDesktopBridge =
    typeof window !== "undefined" &&
    (window as Window & { readonly desktopBridge?: unknown }).desktopBridge !== undefined;
  return {
    identity: {
      userAgent: nav?.userAgent ?? "",
      platform: nav?.platform ?? "",
      maxTouchPoints: nav?.maxTouchPoints ?? 0,
    },
    hasDesktopBridge,
    iosStandalone: nav?.standalone === true,
    displayModeStandalone:
      matchMediaSafe("(display-mode: standalone)") || matchMediaSafe("(display-mode: fullscreen)"),
    coarsePointer: matchMediaSafe("(pointer: coarse)"),
  };
}

/**
 * Mobile browsers (iOS Safari, Android browsers, and mobile PWAs) suspend pages
 * and silently drop WebSockets without close frames. Desktop browsers and the
 * Electron app keep the original `"application-active"` behavior unchanged.
 */
export function isMobileWakeupEnvironment(
  snapshot: MobileEnvironmentSnapshot = readMobileEnvironmentSnapshot(),
): boolean {
  if (snapshot.hasDesktopBridge) {
    return false;
  }
  const os = browserClientOs(snapshot.identity);
  if (os === "iOS" || os === "Android") {
    return true;
  }
  if (snapshot.iosStandalone || snapshot.coarsePointer) {
    return true;
  }
  if (
    snapshot.displayModeStandalone &&
    (snapshot.identity.maxTouchPoints > 0 || os === "unknown" || os === "other")
  ) {
    return true;
  }
  return false;
}

export function classifyMobileResumeWakeup(input: {
  readonly backgroundedAtMs: number | null;
  readonly activeAtMs: number;
  readonly persisted?: boolean;
}): MobileApplicationActiveWakeup {
  if (input.persisted === true) {
    return "application-active-long";
  }
  if (
    input.backgroundedAtMs !== null &&
    input.activeAtMs - input.backgroundedAtMs >= MOBILE_LONG_BACKGROUND_AFTER_MS
  ) {
    return "application-active-long";
  }
  return "application-active-probe";
}

export interface MobileWakeupTracker {
  readonly onHide: (nowMs: number) => void;
  readonly onVisible: (nowMs: number) => MobileApplicationActiveWakeup | null;
  readonly onPageShow: (nowMs: number, persisted: boolean) => MobileApplicationActiveWakeup | null;
  readonly onFocus: (nowMs: number) => MobileApplicationActiveWakeup | null;
}

export function createMobileWakeupTracker(options?: {
  readonly initialHidden?: boolean;
  readonly initialNowMs?: number;
  readonly dedupeWindowMs?: number;
}): MobileWakeupTracker {
  const dedupeWindowMs = options?.dedupeWindowMs ?? MOBILE_WAKEUP_DEDUPE_WINDOW_MS;
  let wasHidden = options?.initialHidden === true;
  let backgroundedAtMs: number | null = wasHidden ? (options?.initialNowMs ?? 0) : null;
  let lastEmittedAtMs: number | null = null;
  let lastEmittedWakeup: MobileApplicationActiveWakeup | null = null;

  const emitResume = (nowMs: number, persisted: boolean): MobileApplicationActiveWakeup | null => {
    const wakeup = classifyMobileResumeWakeup({
      backgroundedAtMs,
      activeAtMs: nowMs,
      persisted,
    });
    backgroundedAtMs = null;
    wasHidden = false;

    const withinDedupeWindow =
      lastEmittedAtMs !== null &&
      nowMs >= lastEmittedAtMs &&
      nowMs - lastEmittedAtMs < dedupeWindowMs;
    if (withinDedupeWindow) {
      // Allow a bfcache pageshow to upgrade a just-emitted short probe to a long resume.
      if (
        wakeup === "application-active-long" &&
        lastEmittedWakeup === "application-active-probe"
      ) {
        lastEmittedAtMs = nowMs;
        lastEmittedWakeup = wakeup;
        return wakeup;
      }
      return null;
    }

    lastEmittedAtMs = nowMs;
    lastEmittedWakeup = wakeup;
    return wakeup;
  };

  return {
    onHide(nowMs) {
      wasHidden = true;
      // Keep the earliest hide timestamp when visibilitychange(hidden) is followed by pagehide.
      if (backgroundedAtMs === null) {
        backgroundedAtMs = nowMs;
      }
    },
    onVisible(nowMs) {
      return emitResume(nowMs, false);
    },
    onPageShow(nowMs, persisted) {
      if (!persisted && !wasHidden) {
        return null;
      }
      return emitResume(nowMs, persisted);
    },
    onFocus(nowMs) {
      if (!wasHidden) {
        return null;
      }
      return emitResume(nowMs, false);
    },
  };
}

export interface WebLifecycleEventHost {
  readonly document: Pick<Document, "visibilityState" | "addEventListener" | "removeEventListener">;
  readonly window: Pick<Window, "addEventListener" | "removeEventListener">;
}

export function subscribeWebLifecycleWakeups(
  emit: (wakeup: WebLifecycleWakeup) => void,
  options?: {
    readonly mobile?: boolean;
    readonly now?: () => number;
    readonly host?: WebLifecycleEventHost;
  },
): () => void {
  const host =
    options?.host ??
    (typeof document !== "undefined" && typeof window !== "undefined"
      ? { document, window }
      : undefined);
  if (
    host === undefined ||
    typeof host.document.addEventListener !== "function" ||
    typeof host.window.addEventListener !== "function"
  ) {
    return () => {};
  }

  const mobile = options?.mobile ?? isMobileWakeupEnvironment();
  if (!mobile) {
    const onVisibilityChange = () => {
      if (host.document.visibilityState === "visible") {
        emit("application-active");
      }
    };
    // A window left visible beside another app never fires visibilitychange when refocused.
    const onFocus = () => {
      if (host.document.visibilityState === "visible") {
        emit("application-focused");
      }
    };
    host.document.addEventListener("visibilitychange", onVisibilityChange);
    host.window.addEventListener("focus", onFocus);
    return () => {
      host.document.removeEventListener("visibilitychange", onVisibilityChange);
      host.window.removeEventListener("focus", onFocus);
    };
  }

  const now = options?.now ?? Date.now;
  const tracker = createMobileWakeupTracker({
    initialHidden: host.document.visibilityState === "hidden",
    initialNowMs: now(),
  });

  const emitIfPresent = (wakeup: MobileApplicationActiveWakeup | null) => {
    if (wakeup !== null) {
      emit(wakeup);
    }
  };

  const onVisibilityChange = () => {
    if (host.document.visibilityState === "hidden") {
      tracker.onHide(now());
      return;
    }
    if (host.document.visibilityState === "visible") {
      emitIfPresent(tracker.onVisible(now()));
    }
  };

  const onPageHide = () => {
    tracker.onHide(now());
  };

  const onPageShow = (event: Event) => {
    const persisted = "persisted" in event && (event as PageTransitionEvent).persisted === true;
    emitIfPresent(tracker.onPageShow(now(), persisted));
  };

  const onFocus = () => {
    if (host.document.visibilityState !== "hidden") {
      emitIfPresent(tracker.onFocus(now()));
    }
  };

  host.document.addEventListener("visibilitychange", onVisibilityChange);
  host.window.addEventListener("pagehide", onPageHide);
  host.window.addEventListener("pageshow", onPageShow);
  host.window.addEventListener("focus", onFocus);

  return () => {
    host.document.removeEventListener("visibilitychange", onVisibilityChange);
    host.window.removeEventListener("pagehide", onPageHide);
    host.window.removeEventListener("pageshow", onPageShow);
    host.window.removeEventListener("focus", onFocus);
  };
}
