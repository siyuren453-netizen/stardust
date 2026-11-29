import { describe, expect, it } from "vite-plus/test";

import {
  classifyMobileResumeWakeup,
  createMobileWakeupTracker,
  isMobileWakeupEnvironment,
  MOBILE_LONG_BACKGROUND_AFTER_MS,
  MOBILE_WAKEUP_DEDUPE_WINDOW_MS,
  subscribeWebLifecycleWakeups,
  type MobileEnvironmentSnapshot,
  type WebLifecycleEventHost,
  type WebLifecycleWakeup,
} from "./mobileWakeups";

function makeSnapshot(
  overrides: Partial<MobileEnvironmentSnapshot> = {},
): MobileEnvironmentSnapshot {
  return {
    identity: {
      userAgent:
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36",
      platform: "MacIntel",
      maxTouchPoints: 0,
    },
    hasDesktopBridge: false,
    iosStandalone: false,
    displayModeStandalone: false,
    coarsePointer: false,
    ...overrides,
  };
}

function makeMockHost(initialVisibility: DocumentVisibilityState = "visible") {
  let visibilityState: DocumentVisibilityState = initialVisibility;
  const docTarget = new EventTarget();
  const winTarget = new EventTarget();

  const host: WebLifecycleEventHost = {
    document: {
      get visibilityState() {
        return visibilityState;
      },
      addEventListener: docTarget.addEventListener.bind(docTarget),
      removeEventListener: docTarget.removeEventListener.bind(docTarget),
    },
    window: {
      addEventListener: winTarget.addEventListener.bind(winTarget),
      removeEventListener: winTarget.removeEventListener.bind(winTarget),
    },
  };

  return {
    host,
    setVisibility(next: DocumentVisibilityState) {
      visibilityState = next;
      docTarget.dispatchEvent(new Event("visibilitychange"));
    },
    dispatchPageHide() {
      winTarget.dispatchEvent(new Event("pagehide"));
    },
    dispatchPageShow(persisted: boolean) {
      const event = new Event("pageshow");
      Object.defineProperty(event, "persisted", { value: persisted });
      winTarget.dispatchEvent(event);
    },
    dispatchFocus() {
      winTarget.dispatchEvent(new Event("focus"));
    },
  };
}

describe("isMobileWakeupEnvironment", () => {
  it("keeps desktop browsers and Electron on desktop wakeup behavior", () => {
    expect(isMobileWakeupEnvironment(makeSnapshot())).toBe(false);
    expect(
      isMobileWakeupEnvironment(
        makeSnapshot({
          identity: {
            userAgent:
              "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/135.0.0.0 Safari/537.36",
            platform: "Win32",
            maxTouchPoints: 0,
          },
          displayModeStandalone: true,
        }),
      ),
    ).toBe(false);
    expect(
      isMobileWakeupEnvironment(
        makeSnapshot({
          hasDesktopBridge: true,
          coarsePointer: true,
          iosStandalone: true,
        }),
      ),
    ).toBe(false);
  });

  it("detects iOS Safari, iPadOS desktop UA, Android, iOS standalone PWA, and coarse pointer browsers", () => {
    expect(
      isMobileWakeupEnvironment(
        makeSnapshot({
          identity: {
            userAgent:
              "Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Mobile/15E148 Safari/604.1",
            platform: "iPhone",
            maxTouchPoints: 5,
          },
        }),
      ),
    ).toBe(true);

    expect(
      isMobileWakeupEnvironment(
        makeSnapshot({
          identity: {
            userAgent:
              "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Safari/605.1.15",
            platform: "MacIntel",
            maxTouchPoints: 5,
          },
        }),
      ),
    ).toBe(true);

    expect(
      isMobileWakeupEnvironment(
        makeSnapshot({
          identity: {
            userAgent:
              "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Mobile Safari/537.36",
            platform: "Linux armv8l",
            maxTouchPoints: 5,
          },
        }),
      ),
    ).toBe(true);

    expect(isMobileWakeupEnvironment(makeSnapshot({ iosStandalone: true }))).toBe(true);
    expect(isMobileWakeupEnvironment(makeSnapshot({ coarsePointer: true }))).toBe(true);
    expect(
      isMobileWakeupEnvironment(
        makeSnapshot({
          identity: { userAgent: "", platform: "", maxTouchPoints: 5 },
          displayModeStandalone: true,
        }),
      ),
    ).toBe(true);
  });
});

describe("classifyMobileResumeWakeup", () => {
  it("emits application-active-long at or above the long-background threshold and on persisted pageshow", () => {
    expect(
      classifyMobileResumeWakeup({
        backgroundedAtMs: 1_000,
        activeAtMs: 1_000 + MOBILE_LONG_BACKGROUND_AFTER_MS - 1,
      }),
    ).toBe("application-active-probe");

    expect(
      classifyMobileResumeWakeup({
        backgroundedAtMs: 1_000,
        activeAtMs: 1_000 + MOBILE_LONG_BACKGROUND_AFTER_MS,
      }),
    ).toBe("application-active-long");

    expect(
      classifyMobileResumeWakeup({
        backgroundedAtMs: 1_000,
        activeAtMs: 1_200,
        persisted: true,
      }),
    ).toBe("application-active-long");

    expect(
      classifyMobileResumeWakeup({
        backgroundedAtMs: null,
        activeAtMs: 5_000,
      }),
    ).toBe("application-active-probe");
  });
});

describe("createMobileWakeupTracker", () => {
  it("keeps the earliest background timestamp across visibilitychange(hidden) and pagehide", () => {
    const tracker = createMobileWakeupTracker();
    tracker.onHide(1_000);
    tracker.onHide(1_000 + MOBILE_LONG_BACKGROUND_AFTER_MS - 500);

    expect(tracker.onVisible(1_000 + MOBILE_LONG_BACKGROUND_AFTER_MS + 200)).toBe(
      "application-active-long",
    );
  });

  it("deduplicates duplicate resume signals within 300ms", () => {
    const tracker = createMobileWakeupTracker();
    tracker.onHide(1_000);
    const resumeAt = 1_000 + MOBILE_LONG_BACKGROUND_AFTER_MS + 1_000;

    expect(tracker.onVisible(resumeAt)).toBe("application-active-long");
    expect(tracker.onPageShow(resumeAt + 50, true)).toBeNull();
    expect(tracker.onFocus(resumeAt + 100)).toBeNull();
    expect(tracker.onVisible(resumeAt + MOBILE_WAKEUP_DEDUPE_WINDOW_MS - 1)).toBeNull();
  });

  it("allows a persisted pageshow to upgrade an immediately preceding short probe", () => {
    const tracker = createMobileWakeupTracker();
    tracker.onHide(1_000);

    expect(tracker.onVisible(2_000)).toBe("application-active-probe");
    expect(tracker.onPageShow(2_020, true)).toBe("application-active-long");
    expect(tracker.onPageShow(2_040, true)).toBeNull();
  });

  it("ignores initial non-persisted pageshow and focus events when never hidden", () => {
    const tracker = createMobileWakeupTracker();
    expect(tracker.onPageShow(1_000, false)).toBeNull();
    expect(tracker.onFocus(1_500)).toBeNull();
  });

  it("recovers via focus when returning from hidden without visibilitychange", () => {
    const tracker = createMobileWakeupTracker();
    tracker.onHide(1_000);
    const resumeAt = 1_000 + MOBILE_LONG_BACKGROUND_AFTER_MS + 500;

    expect(tracker.onFocus(resumeAt)).toBe("application-active-long");
    expect(tracker.onFocus(resumeAt + 500)).toBeNull();
  });
});

describe("subscribeWebLifecycleWakeups", () => {
  it("preserves exact desktop visibilitychange and focus wakeups", () => {
    const mock = makeMockHost("visible");
    const emitted: WebLifecycleWakeup[] = [];
    const unsubscribe = subscribeWebLifecycleWakeups((wakeup) => emitted.push(wakeup), {
      mobile: false,
      host: mock.host,
    });

    mock.setVisibility("hidden");
    mock.setVisibility("visible");
    mock.dispatchFocus();
    mock.dispatchPageShow(true);

    expect(emitted).toEqual(["application-active", "application-focused"]);

    unsubscribe();
    mock.setVisibility("hidden");
    mock.setVisibility("visible");
    expect(emitted).toEqual(["application-active", "application-focused"]);
  });

  it("emits mobile probe/long wakeups with deduplication across visibilitychange, pageshow, and focus", () => {
    let nowMs = 10_000;
    const mock = makeMockHost("visible");
    const emitted: WebLifecycleWakeup[] = [];

    const unsubscribe = subscribeWebLifecycleWakeups((wakeup) => emitted.push(wakeup), {
      mobile: true,
      now: () => nowMs,
      host: mock.host,
    });

    // Initial load pageshow(persisted=false) and foreground focus do nothing.
    mock.dispatchPageShow(false);
    mock.dispatchFocus();
    expect(emitted).toEqual([]);

    // Short background (< 3s) -> application-active-probe, deduped against trailing focus/pageshow.
    mock.setVisibility("hidden");
    nowMs += 1_500;
    mock.setVisibility("visible");
    nowMs += 20;
    mock.dispatchPageShow(false);
    nowMs += 20;
    mock.dispatchFocus();
    expect(emitted).toEqual(["application-active-probe"]);

    // Long background (>= MOBILE_LONG_BACKGROUND_AFTER_MS) -> application-active-long.
    nowMs += 1_000;
    mock.setVisibility("hidden");
    nowMs += 50;
    mock.dispatchPageHide();
    nowMs += MOBILE_LONG_BACKGROUND_AFTER_MS + 100;
    mock.setVisibility("visible");
    nowMs += 15;
    mock.dispatchPageShow(true);
    nowMs += 15;
    mock.dispatchFocus();
    expect(emitted).toEqual(["application-active-probe", "application-active-long"]);

    // Focus-only recovery after pagehide when visibilitychange did not fire.
    nowMs += 1_000;
    mock.dispatchPageHide();
    nowMs += MOBILE_LONG_BACKGROUND_AFTER_MS + 500;
    mock.dispatchFocus();
    expect(emitted).toEqual([
      "application-active-probe",
      "application-active-long",
      "application-active-long",
    ]);

    // Persisted bfcache restore always emits application-active-long even after brief hide.
    nowMs += 1_000;
    mock.setVisibility("hidden");
    nowMs += 500;
    mock.dispatchPageShow(true);
    expect(emitted).toEqual([
      "application-active-probe",
      "application-active-long",
      "application-active-long",
      "application-active-long",
    ]);

    unsubscribe();
    nowMs += 5_000;
    mock.setVisibility("hidden");
    nowMs += 5_000;
    mock.setVisibility("visible");
    expect(emitted).toHaveLength(4);
  });
});
