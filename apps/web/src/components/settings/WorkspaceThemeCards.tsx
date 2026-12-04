import { STARDUST_THEME_ID } from "@t3tools/shared/themePalettes";
import { useTheme } from "../../hooks/useTheme";
import { useUiText } from "../../i18n/useUiText";
import { cn } from "../../lib/utils";
import { getThemeDefinition, resolveThemeHalf } from "../../themePalette";

export function WorkspaceThemeCards() {
  const text = useUiText();
  const { theme, resolvedTheme, themeHalves, setTheme, appearanceMode, setAppearanceMode } =
    useTheme();
  const activeThemeId =
    getThemeDefinition(resolveThemeHalf(theme, themeHalves, resolvedTheme))?.id ??
    STARDUST_THEME_ID;
  const options = [
    {
      id: "stardust",
      title: text("Night Voyage"),
      detail: text("Neutral graphite · Default"),
      colors: ["bg-[#18191C]", "bg-[#6EA2FF]"],
    },
    {
      id: "glimmer-paper",
      title: text("Paper"),
      detail: text("Warm ivory paper"),
      colors: ["bg-[#F2EEE6]", "bg-[#2F4D8A]"],
    },
    {
      id: "glimmer-celadon",
      title: text("Celadon"),
      detail: text("Quiet green-gray"),
      colors: ["bg-[#0B100E]", "bg-[#55C4B0]"],
    },
  ] as const;
  return (
    <section>
      <div className="mb-2.5 flex flex-wrap items-baseline justify-between gap-2 px-3 sm:px-4">
        <h2 className="text-base font-semibold text-foreground">{text("Appearance themes")}</h2>
        <span className="text-xs text-muted-foreground">
          {text("Three themes, switch anytime")}
        </span>
      </div>
      <div className="grid gap-2.5 sm:grid-cols-3">
        {options.map((option) => (
          <button
            key={option.id}
            type="button"
            aria-pressed={activeThemeId === option.id}
            onClick={() => {
              if (setTheme(option.id)) setAppearanceMode(appearanceMode);
            }}
            className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-border bg-card/60 px-3 py-2.5 text-start transition-colors hover:bg-accent focus-visible:outline-ring aria-pressed:border-primary aria-pressed:bg-primary/8"
          >
            <span aria-hidden className="flex gap-0.75">
              {option.colors.map((color) => (
                <span
                  key={color}
                  className={cn("size-3 rounded-full border border-border", color)}
                />
              ))}
            </span>
            <span className="min-w-0">
              <strong className="block text-stardust-body font-semibold">{option.title}</strong>
              <span className="block text-xs text-muted-foreground">{option.detail}</span>
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}
