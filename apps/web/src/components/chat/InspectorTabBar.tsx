import { uiText } from "../../i18n";
import { useRef, type CSSProperties } from "react";
import { observeResize } from "~/lib/observeResize";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import type { InspectorTab } from "../../inspectorTabs";

function syncInspectorTabSlider(container: HTMLDivElement, index: number, instant: boolean) {
  const slider = container.querySelector<HTMLSpanElement>("[data-inspector-tab-slider]");
  const buttons = container.querySelectorAll<HTMLButtonElement>('[data-slot="toggle"]');
  const active = buttons[index];
  if (!slider || !active || active.offsetWidth <= 0) return;
  if (instant) slider.style.transition = "none";
  slider.style.width = `${active.offsetWidth}px`;
  slider.style.transform = `translateX(${active.offsetLeft - 2}px)`;
  if (instant) {
    void slider.offsetHeight;
    slider.style.transition = "";
  }
  if (!instant) {
    active.scrollIntoView({ inline: "nearest", block: "nearest" });
  }
}

export function InspectorTabBar({
  tabs,
  labels,
  value,
  onChange,
}: {
  tabs: readonly InspectorTab[];
  labels: Record<InspectorTab, string>;
  value: InspectorTab;
  onChange: (tab: InspectorTab) => void;
}) {
  const index = Math.max(0, tabs.indexOf(value));
  const mountedRef = useRef(false);
  const sliderVars = {
    "--inspector-tab-count": tabs.length,
    "--inspector-tab-index": index,
  } as CSSProperties;

  const attachContainer = (container: HTMLDivElement | null) => {
    if (!container) return;
    syncInspectorTabSlider(container, index, !mountedRef.current);
    mountedRef.current = true;
    const group = container.querySelector<HTMLElement>('[data-slot="toggle-group"]');
    return observeResize(group ? [container, group] : container, () =>
      syncInspectorTabSlider(container, index, true),
    );
  };

  return (
    // The pressed tab's surface is one shared slider aligned to each content-sized tab.
    <div
      ref={attachContainer}
      className="relative mx-3 mt-3 mb-1 w-[calc(100%-1.5rem)] overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      data-inspector-tabs=""
      style={sliderVars}
    >
      <span aria-hidden data-inspector-tab-slider="" />
      <ToggleGroup
        aria-label={uiText("Inspector")}
        className="relative w-max min-w-full *:grow *:shrink-0"
        variant={"segmented"}
        value={[value]}
        onKeyDown={(event) => {
          if (event.altKey && event.key.toLowerCase() === "r" && tabs.includes("subtasks")) {
            event.preventDefault();
            onChange("subtasks");
          }
        }}
        onValueChange={(next) => {
          const tab = tabs.find((candidate) => candidate === next[0]);
          if (tab) onChange(tab);
        }}
      >
        {tabs.map((tab) => (
          <Toggle
            key={tab}
            value={tab}
            aria-keyshortcuts={tab === "subtasks" ? "Alt+R" : undefined}
          >
            {labels[tab]}
          </Toggle>
        ))}
      </ToggleGroup>
    </div>
  );
}
