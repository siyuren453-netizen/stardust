import type { ReactNode } from "react";

export const ASSISTANT_FILTER_BAR =
  "flex shrink-0 flex-wrap items-center gap-0.5 px-2 pb-2 text-xs";
export const ASSISTANT_FILTER_ITEM =
  "inline-flex min-h-7 cursor-pointer items-center justify-center gap-1 rounded-md px-1.5 text-muted-foreground outline-none transition-colors hover:bg-sidebar-row-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-pressed:bg-sidebar-row-active aria-pressed:font-medium aria-pressed:text-foreground aria-[current=page]:bg-sidebar-row-active aria-[current=page]:font-medium aria-[current=page]:text-foreground";

export function SecondaryFilter({
  selected,
  onClick,
  children,
}: {
  selected: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={ASSISTANT_FILTER_ITEM}
    >
      {children}
    </button>
  );
}
