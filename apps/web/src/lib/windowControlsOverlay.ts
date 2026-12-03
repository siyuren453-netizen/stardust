import { platformProfile } from "~/lib/PlatformProfile";
import { useSyncExternalStore } from "react";

import { isElectron } from "~/env";

import { isMacPlatform, isWindowsPlatform } from "./utils";

const WCO_CLASS_NAME = "wco";
const ELECTRON_CLASS_NAME = "electron";
const ELECTRON_WINDOWS_CLASS_NAME = "electron-windows";
// macOS has no overlay API; traffic lights stay inside this topbar at every zoom level.
const MACOS_TITLEBAR_HEIGHT = 52;

interface WindowControlsOverlayLike {
  readonly visible: boolean;
  getTitlebarAreaRect(): DOMRect;
  addEventListener(type: "geometrychange", listener: EventListener): void;
  removeEventListener(type: "geometrychange", listener: EventListener): void;
}

interface NavigatorWithWindowControlsOverlay extends Navigator {
  readonly windowControlsOverlay?: WindowControlsOverlayLike;
}

function getWindowControlsOverlay(): WindowControlsOverlayLike | null {
  if (typeof navigator === "undefined") {
    return null;
  }

  return (navigator as NavigatorWithWindowControlsOverlay).windowControlsOverlay ?? null;
}

/** Height of the native caption strip drawn over the page, or 0 when the window has none. */
export function windowControlsOverlayHeight(): number {
  const overlay = getWindowControlsOverlay();
  return overlay?.visible ? overlay.getTitlebarAreaRect().height : 0;
}

export function onWindowControlsOverlayGeometryChange(listener: () => void): () => void {
  const overlay = getWindowControlsOverlay();
  if (!overlay) {
    return () => {};
  }

  overlay.addEventListener("geometrychange", listener);
  return () => {
    overlay.removeEventListener("geometrychange", listener);
  };
}

// Windows caption buttons are sized in DIPs, independently of the page zoom.
const WINDOWS_CAPTION_WIDTH = 138;
const WINDOWS_CAPTION_HEIGHT = 40;

export function measureCaptionInsets(
  rect: DOMRectReadOnly | null,
  viewportWidth: number,
  windowsZoomFactor: number | null,
) {
  const fallbackRight =
    windowsZoomFactor === null ? 0 : Math.ceil(WINDOWS_CAPTION_WIDTH / windowsZoomFactor);
  const fallbackBottom =
    windowsZoomFactor === null ? 0 : Math.ceil(WINDOWS_CAPTION_HEIGHT / windowsZoomFactor);
  const left = Math.max(0, rect?.left ?? 0);
  const right = rect ? Math.ceil(Math.max(0, viewportWidth - rect.right)) : 0;
  return {
    left,
    right: left > 0 && right <= 1 ? right : Math.max(right, fallbackRight),
    bottom: Math.max(rect?.bottom ?? 0, fallbackBottom),
  };
}
const CAPTION_PROPERTIES = ["--wco-caption-left", "--wco-caption-right", "--wco-caption-height"];

export function syncDocumentWindowControlsOverlayClass(): () => void {
  if (typeof document === "undefined") {
    return () => {};
  }

  const overlay = getWindowControlsOverlay();
  const root = document.documentElement;
  const windows = platformProfile.id === "windows";
  const bridge = window.desktopBridge;
  const nativeWindows = windows && isElectron;
  let fullscreen = nativeWindows && (bridge?.getWindowFullscreenState?.() ?? false);
  let lastReported: ReturnType<typeof measureCaptionInsets> | null = null;
  const update = () => {
    const visible = !fullscreen && (nativeWindows || overlay?.visible === true);
    root.classList.toggle(WCO_CLASS_NAME, visible);
    let caption = null;
    if (visible) {
      const rect = overlay?.visible ? overlay.getTitlebarAreaRect() : null;
      const zoom = windows ? bridge?.getWindowZoomFactor?.() || 1 : null;
      // A full-width report holds no caption geometry even when its height is valid.
      if (
        rect &&
        rect.width > 0 &&
        rect.height > 0 &&
        (rect.left > 0 || Math.ceil(rect.right) < window.innerWidth)
      ) {
        lastReported = measureCaptionInsets(rect, window.innerWidth, null);
        caption = measureCaptionInsets(rect, window.innerWidth, zoom);
      } else {
        const fallback = measureCaptionInsets(null, window.innerWidth, zoom);
        caption = lastReported?.left
          ? { ...lastReported, bottom: Math.max(lastReported.bottom, fallback.bottom) }
          : {
              left: 0,
              right: Math.max(lastReported?.right ?? 0, fallback.right),
              bottom: Math.max(lastReported?.bottom ?? 0, fallback.bottom),
            };
      }
    } else {
      lastReported = null;
    }
    root.style.setProperty("--wco-caption-left", `${caption?.left ?? 0}px`);
    root.style.setProperty("--wco-caption-right", `${caption?.right ?? 0}px`);
    if (caption) root.style.setProperty("--wco-caption-height", `${caption.bottom}px`);
    else root.style.removeProperty("--wco-caption-height");
  };

  update();
  const stopGeometry = onWindowControlsOverlayGeometryChange(update);
  const stopFullscreen = nativeWindows
    ? bridge?.onWindowFullscreenStateChange?.((value) => {
        fullscreen = value;
        update();
      })
    : undefined;
  if (overlay || nativeWindows) window.addEventListener("resize", update);
  return () => {
    stopGeometry();
    stopFullscreen?.();
    window.removeEventListener("resize", update);
    root.classList.remove(WCO_CLASS_NAME);
    for (const property of CAPTION_PROPERTIES) root.style.removeProperty(property);
  };
}

function subscribeTitlebarArea(listener: () => void): () => void {
  const overlay = getWindowControlsOverlay();
  overlay?.addEventListener("geometrychange", listener);
  return () => overlay?.removeEventListener("geometrychange", listener);
}

function getNativeTitlebarHeight(): number {
  if (isElectron && isMacPlatform(platformProfile.platform)) return MACOS_TITLEBAR_HEIGHT;
  const overlay = getWindowControlsOverlay();
  return overlay?.visible ? overlay.getTitlebarAreaRect().bottom : 0;
}

export function useNativeTitlebarHeight(): number {
  return useSyncExternalStore(subscribeTitlebarArea, getNativeTitlebarHeight, () => 0);
}

function getElectronPlatformClassNames(
  platform: string,
):
  | readonly [typeof ELECTRON_CLASS_NAME]
  | readonly [typeof ELECTRON_CLASS_NAME, typeof ELECTRON_WINDOWS_CLASS_NAME] {
  return isWindowsPlatform(platform)
    ? [ELECTRON_CLASS_NAME, ELECTRON_WINDOWS_CLASS_NAME]
    : [ELECTRON_CLASS_NAME];
}

export function syncDocumentElectronPlatformClasses(platform: string): () => void {
  if (typeof document === "undefined") {
    return () => {};
  }

  const classNames = getElectronPlatformClassNames(platform);
  document.documentElement.classList.add(...classNames);
  return () => {
    document.documentElement.classList.remove(...classNames);
  };
}
