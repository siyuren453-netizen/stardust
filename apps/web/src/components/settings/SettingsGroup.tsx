import type { ComponentProps } from "react";

import { cn } from "../../lib/utils";

export function SettingsGroup({
  variant = "grouped",
  divided = true,
  className,
  ...props
}: ComponentProps<"div"> & {
  variant?: "grouped" | "plain";
  divided?: boolean;
}) {
  return (
    <div
      data-slot="settings-group"
      {...props}
      className={cn(
        "relative overflow-visible text-foreground",
        variant === "grouped"
          ? "rounded-xl border border-border/80 bg-card contrast-more:outline contrast-more:outline-border"
          : "space-y-1",
        variant === "grouped" &&
          divided &&
          "divide-y divide-border/60 [&>[data-slot=settings-row]]:rounded-none",
        className,
      )}
    />
  );
}
