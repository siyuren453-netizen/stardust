import { useEffect } from "react";

import {
  applyPerformancePresetToDocument,
  useCustomWallpaperImage,
  useErgonomicsPreferences,
} from "./ergonomicsPreferences";

export function CustomWallpaperLayer() {
  const preferences = useErgonomicsPreferences();
  const wallpaperImage = useCustomWallpaperImage();
  const wallpaperActive =
    preferences.wallpaper.enabled &&
    preferences.wallpaper.hasCustomImage &&
    wallpaperImage !== null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mirrors performance preset and wallpaper active flag onto documentElement dataset for global CSS rules
  useEffect(() => {
    applyPerformancePresetToDocument(preferences.performancePreset);
    if (typeof document !== "undefined" && document.documentElement) {
      if (wallpaperActive) {
        document.documentElement.dataset.stardustWallpaper = "on";
      } else {
        delete document.documentElement.dataset.stardustWallpaper;
      }
    }
    return () => {
      if (typeof document !== "undefined" && document.documentElement) {
        delete document.documentElement.dataset.stardustWallpaper;
      }
    };
  }, [preferences.performancePreset, wallpaperActive]);

  if (!wallpaperActive || wallpaperImage === null) {
    return null;
  }

  const isQuietMode = preferences.performancePreset === "quiet";
  const applyBlur = !isQuietMode && preferences.wallpaper.blurPx > 0;

  return (
    <div
      aria-hidden="true"
      data-slot="stardust-custom-wallpaper"
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden [contain:paint]"
    >
      <img
        alt=""
        src={wallpaperImage}
        decoding="async"
        className="h-full w-full object-cover select-none"
        style={{
          opacity: preferences.wallpaper.opacity / 100,
          filter: applyBlur ? `blur(${preferences.wallpaper.blurPx}px)` : undefined,
          transform: applyBlur ? "scale(1.04)" : undefined,
        }}
      />
      {preferences.wallpaper.scrimOpacity > 0 ? (
        <div
          className="absolute inset-0"
          style={{
            backgroundColor: "var(--background)",
            opacity: preferences.wallpaper.scrimOpacity / 100,
          }}
        />
      ) : null}
    </div>
  );
}
