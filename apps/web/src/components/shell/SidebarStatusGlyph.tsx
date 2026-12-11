import { cn } from "~/lib/utils";
import { observeVisibleAnimation } from "~/lib/visibleAnimation";

export type SidebarGlyphStatus = "running" | "waiting" | "error" | "unread" | "done";

/** Shape- and color-coded micro status glyph so state never relies on hue alone. */
export function SidebarStatusGlyph({
  status,
  className,
}: {
  readonly status: SidebarGlyphStatus;
  readonly className?: string;
}) {
  if (status === "running") {
    return (
      <svg
        ref={observeVisibleAnimation}
        aria-hidden="true"
        viewBox="0 0 12 12"
        fill="none"
        strokeWidth={1.75}
        className={cn("size-2.5 shrink-0 motion-safe:visible-animate-spin", className)}
      >
        <circle cx="6" cy="6" r="4.3" className="stroke-(--glimmer-ok,var(--success))/28" />
        <circle
          cx="6"
          cy="6"
          r="4.3"
          pathLength={100}
          transform="rotate(-90 6 6)"
          className="stroke-(--glimmer-ok,var(--success)) [stroke-dasharray:44_100] [stroke-linecap:round]"
        />
      </svg>
    );
  }
  if (status === "waiting") {
    return (
      <svg
        aria-hidden="true"
        viewBox="0 0 12 12"
        fill="none"
        className={cn("size-2.5 shrink-0 text-(--glimmer-warn,var(--warning))", className)}
      >
        <path
          d="M6 1.6L10.4 6L6 10.4L1.6 6Z"
          fill="currentColor"
          stroke="currentColor"
          strokeWidth={0.8}
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  if (status === "error") {
    return (
      <svg
        aria-hidden="true"
        viewBox="0 0 12 12"
        fill="none"
        className={cn("size-2.5 shrink-0 text-(--glimmer-del,var(--destructive))", className)}
      >
        <path
          d="M3.1 3.1L8.9 8.9M8.9 3.1L3.1 8.9"
          stroke="currentColor"
          strokeWidth={1.9}
          strokeLinecap="round"
        />
      </svg>
    );
  }
  if (status === "done") {
    return (
      <svg
        aria-hidden="true"
        viewBox="0 0 12 12"
        fill="none"
        className={cn("size-2.5 shrink-0 text-(--glimmer-t3)", className)}
      >
        <path
          d="M2.5 6.3L4.9 8.7L9.6 3.5"
          stroke="currentColor"
          strokeWidth={1.7}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 12 12"
      fill="none"
      className={cn("size-2.5 shrink-0 text-(--glimmer-accent,var(--primary))", className)}
    >
      <circle cx="6" cy="6" r="3.1" fill="currentColor" />
    </svg>
  );
}
