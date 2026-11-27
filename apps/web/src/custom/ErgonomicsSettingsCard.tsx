import {
  ImageIcon,
  SlidersHorizontalIcon,
  Trash2Icon,
  UploadIcon,
  XCircleIcon,
} from "lucide-react";
import { useRef, useState, type CSSProperties, type ChangeEvent } from "react";

import {
  SettingResetButton,
  SettingsRow,
  SettingsSection,
} from "../components/settings/settingsLayout";
import { Button } from "../components/ui/button";
import { Switch } from "../components/ui/switch";
import { cn } from "../lib/utils";
import {
  DEFAULT_WALLPAPER_PREFERENCES,
  WALLPAPER_LIMITS,
  clearCustomWallpaperImage,
  resetWallpaperPreferences,
  setCustomWallpaperImage,
  setGhostTextEnabled,
  setPerformancePreset,
  updateWallpaperPreferences,
  useCustomWallpaperImage,
  useErgonomicsPreferences,
  validateWallpaperFile,
  type PerformancePreset,
} from "./ergonomicsPreferences";
import { useErgonomicsText, type ErgonomicsCopyKey } from "./i18n/ergonomicsText";
import { setWorkspaceSpacesEnabled, useWorkspaceSpaces } from "./workspaceSpaces";

const PERFORMANCE_OPTIONS: readonly {
  readonly value: PerformancePreset;
  readonly labelKey: ErgonomicsCopyKey;
  readonly detailKey: ErgonomicsCopyKey;
}[] = [
  {
    value: "full",
    labelKey: "Performance full",
    detailKey: "Performance full detail",
  },
  {
    value: "focus",
    labelKey: "Performance focus",
    detailKey: "Performance focus detail",
  },
  {
    value: "quiet",
    labelKey: "Performance quiet",
    detailKey: "Performance quiet detail",
  },
];

function buildSliderStyle(value: number, min: number, max: number): CSSProperties {
  const ratio = max > min ? (value - min) / (max - min) : 0;
  return {
    "--settings-slider-progress": `${ratio * 100}%`,
    "--settings-slider-fill-offset": `${0.5 - ratio}rem`,
  } as CSSProperties;
}

function readFileAsDataUrl(file: File): Promise<string | null> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => {
      resolve(typeof reader.result === "string" ? reader.result : null);
    };
    reader.onerror = () => resolve(null);
    reader.onabort = () => resolve(null);
    reader.readAsDataURL(file);
  });
}

export function ErgonomicsSettingsCard() {
  const { t } = useErgonomicsText();
  const spaces = useWorkspaceSpaces();
  const preferences = useErgonomicsPreferences();
  const wallpaperImage = useCustomWallpaperImage();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [wallpaperError, setWallpaperError] = useState<string | null>(null);
  const [savingWallpaper, setSavingWallpaper] = useState(false);

  const activePerfOption =
    PERFORMANCE_OPTIONS.find((option) => option.value === preferences.performancePreset) ??
    PERFORMANCE_OPTIONS[0]!;

  const hasCustomWallpaperTuning =
    preferences.wallpaper.opacity !== DEFAULT_WALLPAPER_PREFERENCES.opacity ||
    preferences.wallpaper.blurPx !== DEFAULT_WALLPAPER_PREFERENCES.blurPx ||
    preferences.wallpaper.scrimOpacity !== DEFAULT_WALLPAPER_PREFERENCES.scrimOpacity;

  const hasSavedWallpaper = preferences.wallpaper.hasCustomImage && wallpaperImage !== null;

  const handleWallpaperFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;

    setWallpaperError(null);
    const validation = validateWallpaperFile(file);
    if (!validation.ok) {
      setWallpaperError(
        validation.reason === "too_large" ? t("Wallpaper too large") : t("Wallpaper invalid type"),
      );
      return;
    }

    setSavingWallpaper(true);
    const dataUrl = await readFileAsDataUrl(file);
    if (dataUrl === null) {
      setWallpaperError(t("Wallpaper read failed"));
      setSavingWallpaper(false);
      return;
    }

    const saved = await setCustomWallpaperImage(dataUrl);
    setSavingWallpaper(false);
    if (!saved.ok) {
      setWallpaperError(
        saved.reason === "storage_quota"
          ? t("Wallpaper storage full")
          : t("Wallpaper invalid type"),
      );
    }
  };

  return (
    <SettingsSection
      id="custom-ergonomics-settings"
      title={t("Ergonomics & visual comfort")}
      icon={<SlidersHorizontalIcon className="size-4 text-primary" aria-hidden="true" />}
    >
      <SettingsRow
        title={t("Dual workspace spaces")}
        description={t("Dual workspace spaces description")}
        devicePreference
        control={
          <Switch
            aria-label={t("Dual workspace spaces")}
            checked={spaces.enabled}
            onCheckedChange={(checked) => setWorkspaceSpacesEnabled(Boolean(checked))}
          />
        }
      />

      <SettingsRow
        title={t("Composer ghost text")}
        description={t("Composer ghost text description")}
        devicePreference
        control={
          <Switch
            aria-label={t("Composer ghost text")}
            checked={preferences.ghostTextEnabled}
            onCheckedChange={(checked) => setGhostTextEnabled(Boolean(checked))}
          />
        }
      />

      <SettingsRow
        title={t("Performance preset")}
        description={t("Performance preset description")}
        status={t(activePerfOption.detailKey)}
        devicePreference
        resetAction={
          preferences.performancePreset !== "full" ? (
            <SettingResetButton
              ariaLabel={t("Performance full")}
              onClick={() => setPerformancePreset("full")}
            />
          ) : null
        }
        control={
          <div
            role="radiogroup"
            aria-label={t("Performance preset")}
            className="inline-flex items-center gap-0.5 rounded-lg border border-border bg-muted/50 p-0.5"
          >
            {PERFORMANCE_OPTIONS.map((option) => {
              const selected = preferences.performancePreset === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => setPerformancePreset(option.value)}
                  className={cn(
                    "cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium outline-none transition-colors focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
                    selected
                      ? "bg-background text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {t(option.labelKey)}
                </button>
              );
            })}
          </div>
        }
      />

      <SettingsRow
        title={t("Theme-safe custom wallpaper")}
        description={t("Theme-safe custom wallpaper description")}
        status={hasSavedWallpaper ? t("Wallpaper ready") : t("Wallpaper empty")}
        devicePreference
        resetAction={
          hasSavedWallpaper && hasCustomWallpaperTuning ? (
            <SettingResetButton
              ariaLabel={t("Reset wallpaper tuning")}
              onClick={() => resetWallpaperPreferences()}
            />
          ) : null
        }
        control={
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
              className="hidden"
              onChange={(event) => void handleWallpaperFileChange(event)}
            />
            <Button
              size="sm"
              variant="outline"
              disabled={savingWallpaper}
              onClick={() => fileInputRef.current?.click()}
            >
              <UploadIcon aria-hidden="true" />
              {hasSavedWallpaper ? t("Replace wallpaper") : t("Upload wallpaper")}
            </Button>
            {hasSavedWallpaper ? (
              <Button
                size="sm"
                variant="ghost-destructive"
                disabled={savingWallpaper}
                onClick={() => {
                  setWallpaperError(null);
                  void clearCustomWallpaperImage();
                }}
              >
                <Trash2Icon aria-hidden="true" />
                {t("Clear wallpaper")}
              </Button>
            ) : null}
          </div>
        }
      >
        {wallpaperError ? (
          <div className="mt-2 flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            <XCircleIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            <span>{wallpaperError}</span>
          </div>
        ) : null}

        {hasSavedWallpaper ? (
          <div className="mt-3 space-y-3 rounded-lg border border-border/70 bg-muted/25 p-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="relative h-10 w-16 shrink-0 overflow-hidden rounded-md border border-border bg-background">
                  <img
                    alt=""
                    src={wallpaperImage}
                    className="h-full w-full object-cover"
                    style={{
                      opacity: preferences.wallpaper.enabled
                        ? preferences.wallpaper.opacity / 100
                        : 0.15,
                      filter:
                        preferences.wallpaper.blurPx > 0
                          ? `blur(${Math.min(6, preferences.wallpaper.blurPx)}px)`
                          : undefined,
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
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground">
                  <ImageIcon className="size-3.5 text-muted-foreground" aria-hidden="true" />
                  {t("Enable wallpaper")}
                </span>
              </div>
              <Switch
                aria-label={t("Enable wallpaper")}
                checked={preferences.wallpaper.enabled}
                onCheckedChange={(checked) =>
                  updateWallpaperPreferences({ enabled: Boolean(checked) })
                }
              />
            </div>

            <div className="grid gap-2.5 sm:grid-cols-3">
              <label className="flex flex-col gap-1.5">
                <span className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>{t("Wallpaper opacity")}</span>
                  <output className="font-mono text-2xs tabular-nums text-foreground">
                    {preferences.wallpaper.opacity}%
                  </output>
                </span>
                <input
                  aria-label={t("Wallpaper opacity")}
                  className="settings-slider w-full"
                  type="range"
                  min={WALLPAPER_LIMITS.opacityMin}
                  max={WALLPAPER_LIMITS.opacityMax}
                  step={1}
                  value={preferences.wallpaper.opacity}
                  style={buildSliderStyle(
                    preferences.wallpaper.opacity,
                    WALLPAPER_LIMITS.opacityMin,
                    WALLPAPER_LIMITS.opacityMax,
                  )}
                  onChange={(event) =>
                    updateWallpaperPreferences({ opacity: Number(event.currentTarget.value) })
                  }
                />
              </label>

              <label className="flex flex-col gap-1.5">
                <span className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>{t("Wallpaper blur")}</span>
                  <output className="font-mono text-2xs tabular-nums text-foreground">
                    {preferences.wallpaper.blurPx} px
                  </output>
                </span>
                <input
                  aria-label={t("Wallpaper blur")}
                  className="settings-slider w-full"
                  type="range"
                  min={WALLPAPER_LIMITS.blurMin}
                  max={WALLPAPER_LIMITS.blurMax}
                  step={1}
                  value={preferences.wallpaper.blurPx}
                  style={buildSliderStyle(
                    preferences.wallpaper.blurPx,
                    WALLPAPER_LIMITS.blurMin,
                    WALLPAPER_LIMITS.blurMax,
                  )}
                  onChange={(event) =>
                    updateWallpaperPreferences({ blurPx: Number(event.currentTarget.value) })
                  }
                />
              </label>

              <label className="flex flex-col gap-1.5">
                <span className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>{t("Wallpaper scrim")}</span>
                  <output className="font-mono text-2xs tabular-nums text-foreground">
                    {preferences.wallpaper.scrimOpacity}%
                  </output>
                </span>
                <input
                  aria-label={t("Wallpaper scrim")}
                  className="settings-slider w-full"
                  type="range"
                  min={WALLPAPER_LIMITS.scrimMin}
                  max={WALLPAPER_LIMITS.scrimMax}
                  step={5}
                  value={preferences.wallpaper.scrimOpacity}
                  style={buildSliderStyle(
                    preferences.wallpaper.scrimOpacity,
                    WALLPAPER_LIMITS.scrimMin,
                    WALLPAPER_LIMITS.scrimMax,
                  )}
                  onChange={(event) =>
                    updateWallpaperPreferences({ scrimOpacity: Number(event.currentTarget.value) })
                  }
                />
              </label>
            </div>
          </div>
        ) : null}
      </SettingsRow>
    </SettingsSection>
  );
}
