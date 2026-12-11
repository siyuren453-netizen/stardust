import { lazy, Suspense, useState, type ReactElement } from "react";

const LazyQuickPromptsPopover = lazy(() =>
  import("./QuickPromptsPopover").then((module) => ({
    default: module.QuickPromptsPopover,
  })),
);

export function QuickPromptsPopoverHost({
  trigger,
  side = "right",
  align = "start",
}: {
  readonly trigger: ReactElement<Record<string, unknown>>;
  readonly side?: "top" | "bottom" | "left" | "right";
  readonly align?: "start" | "center" | "end";
}) {
  const [hasInteracted, setHasInteracted] = useState(false);

  if (!hasInteracted) {
    return (
      <span className="contents" onClick={() => setHasInteracted(true)}>
        {trigger}
      </span>
    );
  }

  return (
    <Suspense fallback={trigger}>
      <LazyQuickPromptsPopover trigger={trigger} side={side} align={align} defaultOpen />
    </Suspense>
  );
}
