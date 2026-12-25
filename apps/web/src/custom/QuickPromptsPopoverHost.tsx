import { cloneElement, lazy, Suspense, useState, type MouseEvent, type ReactElement } from "react";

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
  readonly trigger: ReactElement<{ readonly onClick?: (event: MouseEvent) => void }>;
  readonly side?: "top" | "bottom" | "left" | "right";
  readonly align?: "start" | "center" | "end";
}) {
  const [hasInteracted, setHasInteracted] = useState(false);

  if (!hasInteracted) {
    const existingOnClick = trigger.props.onClick;
    return cloneElement(trigger, {
      onClick: (event: MouseEvent) => {
        existingOnClick?.(event);
        setHasInteracted(true);
      },
    });
  }

  return (
    <Suspense fallback={trigger}>
      <LazyQuickPromptsPopover trigger={trigger} side={side} align={align} defaultOpen />
    </Suspense>
  );
}
