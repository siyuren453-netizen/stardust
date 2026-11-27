import type { ComponentProps } from "react";
import type { ResizableWidthHandlers } from "~/hooks/useResizableWidth";
import { cn } from "~/lib/utils";

interface Props extends Pick<
  ComponentProps<"div">,
  "tabIndex" | "onKeyDown" | "aria-valuenow" | "aria-valuemin" | "aria-valuemax"
> {
  handlers: ResizableWidthHandlers;
  className?: string;
  label?: string;
  orientation?: "horizontal" | "vertical";
  inGrid?: boolean;
}

export function RightPanelResizeHandle({
  handlers,
  className,
  label,
  orientation = "vertical",
  inGrid = false,
  ...separatorProps
}: Props) {
  return (
    <div
      role="separator"
      data-keybinding-capture={inGrid ? "" : undefined}
      aria-label={label}
      aria-orientation={orientation}
      {...separatorProps}
      className={cn(
        "group z-40 touch-none select-none",
        inGrid
          ? "relative focus-visible:outline-none [-webkit-app-region:no-drag]"
          : "absolute inset-y-0 left-0 w-1 any-pointer-coarse:w-2",
        orientation === "vertical" ? "cursor-col-resize" : "cursor-row-resize",
        className,
      )}
      {...handlers}
    >
      <span
        aria-hidden
        className={cn(
          "pointer-events-none absolute bg-transparent transition-colors duration-150 group-hover:bg-border group-focus-visible:bg-primary/60 group-active:bg-primary/60",
          orientation === "horizontal"
            ? "inset-x-0 top-1/2 h-px -translate-y-1/2"
            : inGrid
              ? "inset-y-0 left-1/2 w-px -translate-x-1/2"
              : "inset-y-0 left-0 w-px -translate-x-1/2",
        )}
      />
    </div>
  );
}
