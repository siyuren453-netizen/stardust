import { DESKTOP_THEMES } from "@t3tools/shared/themePalettes";
import { useGT, useLocale } from "gt-react";
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  MonitorIcon,
  MoonIcon,
  SunIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";

import {
  setPerformancePreset,
  useErgonomicsPreferences,
  type PerformancePreset,
} from "../../custom/ergonomicsPreferences";
import { useCustomThemes } from "../../hooks/useCustomThemes";
import { useEnvironmentThemeDefinitions } from "../../hooks/useEnvironmentTheme";
import { useTheme } from "../../hooks/useTheme";
import { getThemeDefinition } from "../../themePalette";
import { useStardustMotionPreference } from "../chat/StardustParticles";
import { getThemeCardDefinition, previewColorsOf } from "./ThemePreviewCircles";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";

export function DirectionAAppearanceView({
  advancedContent,
}: {
  readonly advancedContent?: ReactNode;
}) {
  const gt = useGT();
  const locale = useLocale();
  const { appearanceMode, resolvedTheme, setAppearanceMode, setTheme, theme, themeHalves } =
    useTheme();
  const [stardustMotion, setStardustMotion] = useStardustMotionPreference();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const ergonomics = useErgonomicsPreferences();
  const customThemes = useCustomThemes();
  const environmentThemes = useEnvironmentThemeDefinitions();
  const [advancedOpen, setAdvancedOpen] = useState(false);

  const visibleEnvironmentThemes = environmentThemes.filter(
    (envTheme) => !customThemes.some((custom) => custom.id === envTheme.id),
  );
  const allThemes = [...DESKTOP_THEMES, ...visibleEnvironmentThemes, ...customThemes];

  const activeThemeId =
    (resolvedTheme === "dark" ? themeHalves?.dark : themeHalves?.light) ??
    getThemeDefinition(theme)?.id ??
    DESKTOP_THEMES[0]?.id ??
    "stardust";

  const motionModeOptions: ReadonlyArray<{
    readonly value: PerformancePreset;
    readonly label: string;
  }> = [
    { value: "focus", label: gt("Follow system") },
    { value: "quiet", label: gt("Always reduce") },
    { value: "full", label: gt("Full motion") },
  ];

  const handleSelectMode = (mode: "light" | "dark" | "system") => {
    setAppearanceMode(mode);
  };

  return (
    <div className="a-set-main">
      <div className="a-set-inner">
        <h1 className="a-set-title">{gt("Appearance")}</h1>

        <section className="a-set-sec" aria-label={gt("Color mode")}>
          <div className="a-set-sec-head">
            <span className="a-set-sec-label">{gt("Color mode")}</span>
          </div>
          <div className="a-mode-seg" role="group" aria-label={gt("Color mode")}>
            <button
              type="button"
              className="a-mode-btn"
              aria-pressed={appearanceMode === "light"}
              onClick={() => handleSelectMode("light")}
            >
              <SunIcon aria-hidden="true" className="size-3.5" />
              <span>{gt("Light")}</span>
            </button>
            <button
              type="button"
              className="a-mode-btn"
              aria-pressed={appearanceMode === "dark"}
              onClick={() => handleSelectMode("dark")}
            >
              <MoonIcon aria-hidden="true" className="size-3.5" />
              <span>{gt("Dark")}</span>
            </button>
            <button
              type="button"
              className="a-mode-btn"
              aria-pressed={appearanceMode === "system"}
              onClick={() => handleSelectMode("system")}
            >
              <MonitorIcon aria-hidden="true" className="size-3.5" />
              <span>{gt("System")}</span>
            </button>
          </div>
        </section>

        <section className="a-set-sec" aria-label={gt("Theme")}>
          <div className="a-set-sec-head">
            <span className="a-set-sec-label">{gt("Theme")}</span>
            <span className="a-set-sec-meta a-tnum">
              {gt("{count} themes", { count: allThemes.length })}
            </span>
          </div>

          <div className="a-theme-grid" role="radiogroup" aria-label={gt("Choose theme")}>
            {allThemes.map((item) => {
              const card = getThemeCardDefinition(item, locale);
              const colors = previewColorsOf(card, resolvedTheme) ??
                card.previews[0]?.colors ?? {
                  sidebar: "#f3f4f6",
                  surface: "#ffffff",
                  accent: "#0071e3",
                };
              const isSelected = activeThemeId === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  data-theme-tile={item.id}
                  className="a-theme-tile"
                  onClick={() => setTheme(item.id)}
                >
                  <span className="a-theme-swatch" aria-hidden="true">
                    <span className="a-theme-swatch-seg" style={{ background: colors.sidebar }} />
                    <span
                      className="a-theme-swatch-seg a-theme-swatch-seg--mid"
                      style={{ background: colors.surface }}
                    />
                    <span
                      className="a-theme-swatch-seg a-theme-swatch-seg--mid"
                      style={{ background: colors.accent }}
                    />
                  </span>
                  <span className="a-theme-name truncate">{card.label}</span>
                  {isSelected ? (
                    <span className="a-theme-check" aria-hidden="true">
                      <CheckIcon className="size-3.5" />
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </section>

        <section className="a-set-sec" aria-label={gt("Display & motion")}>
          <div className="a-set-sec-head">
            <span className="a-set-sec-label">{gt("Display & motion")}</span>
          </div>

          <div className="a-set-rows">
            <div className="a-set-row">
              <div className="a-set-row-text">
                <div className="a-set-row-title">{gt("Keep screen awake")}</div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.keepAwakeWhileAgentsWork}
                aria-label={gt("Keep screen awake")}
                className="a-switch"
                onClick={() =>
                  updateSettings({
                    keepAwakeWhileAgentsWork: !settings.keepAwakeWhileAgentsWork,
                  })
                }
              />
            </div>

            <div className="a-set-row">
              <div className="a-set-row-text">
                <div className="a-set-row-title">{gt("New session fox & stage lights")}</div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={stardustMotion}
                aria-label={gt("New session fox & stage lights")}
                className="a-switch"
                onClick={() => setStardustMotion(!stardustMotion)}
              />
            </div>

            <div className="a-set-row">
              <div className="a-set-row-text">
                <div className="a-set-row-title">{gt("Reduce motion")}</div>
              </div>
              <div className="a-set-row-right relative">
                <select
                  aria-label={gt("Reduce motion")}
                  value={ergonomics.performancePreset}
                  onChange={(event) => {
                    const next = event.currentTarget.value as PerformancePreset;
                    setPerformancePreset(next);
                  }}
                  className="cursor-pointer appearance-none bg-transparent pr-5 text-right text-sm text-(--a-t2) outline-none hover:text-(--a-t1)"
                >
                  {motionModeOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
                <ChevronRightIcon
                  aria-hidden="true"
                  className="pointer-events-none absolute top-1/2 right-0 size-3.5 -translate-y-1/2 text-(--a-t3)"
                />
              </div>
            </div>
          </div>
        </section>

        {advancedContent ? (
          <div className="pt-1">
            <button
              type="button"
              aria-expanded={advancedOpen}
              className="a-btn-ghost text-xs"
              onClick={() => setAdvancedOpen((prev) => !prev)}
            >
              <span>
                {advancedOpen ? gt("Hide advanced appearance") : gt("More appearance options")}
              </span>
              <ChevronDownIcon
                aria-hidden="true"
                className={`size-3.5 transition-transform ${advancedOpen ? "rotate-180" : ""}`}
              />
            </button>
            {advancedOpen ? <div className="mt-4">{advancedContent}</div> : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
