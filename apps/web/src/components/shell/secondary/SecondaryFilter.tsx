import type { ReactNode } from "react";
import { cn } from "~/lib/utils";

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
      className={cn(
        "rounded-full px-2 py-1 hover:bg-muted",
        selected ? "bg-muted font-medium text-foreground" : "text-muted-foreground",
      )}
    >
      {children}
    </button>
  );
}
