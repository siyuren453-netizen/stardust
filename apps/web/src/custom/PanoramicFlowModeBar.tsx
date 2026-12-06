import { ListIcon, WorkflowIcon } from "lucide-react";

import { cn } from "../lib/utils";
import { useUiText } from "~/i18n/useUiText";
import { useOverviewText } from "./i18n/overviewText";

export function MobileCanvasModeBar({
  summary,
  viewMode,
  onChange,
}: {
  readonly summary: string;
  readonly viewMode: "list" | "canvas";
  readonly onChange: (mode: "list" | "canvas") => void;
}) {
  const { t } = useOverviewText();
  const uiText = useUiText();
  const listLabel = uiText("Flat view");
  const canvasLabel = t("Flow graph");

  return (
    <div
      data-slot="panoramic-mobile-mode-bar"
      className="flex shrink-0 items-center justify-between gap-2 border-b border-(--glimmer-line) px-3.5 py-1.5"
    >
      <span className="glimmer-num tabular-nums min-w-0 truncate text-2xs font-medium text-muted-foreground">
        {summary}
      </span>
      <div
        role="group"
        aria-label={t("Panoramic board")}
        className="inline-flex shrink-0 items-center gap-0.5 rounded-lg bg-(--glimmer-seg) p-0.5"
      >
        <button
          type="button"
          aria-pressed={viewMode === "list"}
          onClick={() => onChange("list")}
          className={cn(
            "inline-flex h-5.5 min-w-0 cursor-pointer items-center gap-1 rounded-composer-control px-2 text-2xs leading-none font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
            viewMode === "list"
              ? "bg-(--glimmer-seg-on) text-foreground"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          <ListIcon className="size-3 shrink-0" aria-hidden />
          <span>{listLabel}</span>
        </button>
        <button
          type="button"
          aria-pressed={viewMode === "canvas"}
          onClick={() => onChange("canvas")}
          className={cn(
            "inline-flex h-5.5 min-w-0 cursor-pointer items-center gap-1 rounded-composer-control px-2 text-2xs leading-none font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
            viewMode === "canvas"
              ? "bg-(--glimmer-seg-on) text-foreground"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          <WorkflowIcon className="size-3 shrink-0" aria-hidden />
          <span>{canvasLabel}</span>
        </button>
      </div>
    </div>
  );
}
