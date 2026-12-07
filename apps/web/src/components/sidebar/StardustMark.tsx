import { type ReactNode, useId } from "react";

// Keeps GalaxyEffortFace children aligned in its 250 258 524 492 coordinate space.
const EFFORT_FACE_STAR_PATH =
  "M475.4 324.7Q512 265 548.6 324.7L581.3 378Q600.2 408.6 635.2 417.1L696 431.7Q764 448.1 718.6 501.4L678 549Q654.7 576.4 657.5 612.2L662.3 674.6Q667.8 744.4 603.1 717.6L545.3 693.8Q512 680 478.7 693.8L420.9 717.6Q356.2 744.4 361.7 674.6L366.5 612.2Q369.3 576.4 346 549L305.4 501.4Q260 448.1 328 431.7L388.8 417.1Q423.8 408.6 442.7 378Z";

// Faceted four-point optical star matching the Cobalt Prism app icon.
const OUTER_STAR_PATH =
  "M12 2.4 C13.1 7.3 16.7 10.9 21.6 12 C16.7 13.1 13.1 16.7 12 21.6 C10.9 16.7 7.3 13.1 2.4 12 C7.3 10.9 10.9 7.3 12 2.4 Z";
const INNER_STAR_PATH =
  "M12 4.8 C12.85 8.55 15.45 11.15 19.2 12 C15.45 12.85 12.85 15.45 12 19.2 C11.15 15.45 8.55 12.85 4.8 12 C8.55 11.15 11.15 8.55 12 4.8 Z";
const TOP_LEFT_FACET_PATH = "M12 2.4 C10.9 7.3 7.3 10.9 2.4 12 L12 12 Z";
const BOTTOM_RIGHT_FACET_PATH = "M12 21.6 C13.1 16.7 16.7 13.1 21.6 12 L12 12 Z";

export function StardustMark({
  className,
  tone = "brand",
  children,
}: {
  children?: ReactNode;
  className?: string;
  tone?: "neutral" | "brand";
}) {
  const id = useId();

  if (children) {
    return (
      <svg
        aria-hidden
        data-stardust-mark
        viewBox="250 258 524 492"
        className={className}
        focusable="false"
      >
        <defs>
          <linearGradient id={`${id}-face`} x1=".15" y1=".05" x2=".9" y2="1">
            <stop
              offset="0"
              stopColor="var(--glimmer-mark-top, color-mix(in oklab, var(--primary) 76%, white))"
            />
            <stop offset=".52" stopColor="var(--glimmer-mark-mid, var(--primary))" />
            <stop
              offset="1"
              stopColor="var(--glimmer-mark-bottom, color-mix(in oklab, var(--primary) 78%, black))"
            />
          </linearGradient>
        </defs>
        <path
          d={EFFORT_FACE_STAR_PATH}
          fill={tone === "brand" ? `url(#${id}-face)` : "currentColor"}
        />
        {children}
      </svg>
    );
  }

  if (tone === "neutral") {
    return (
      <svg
        aria-hidden
        data-stardust-mark
        viewBox="0 0 24 24"
        className={className}
        focusable="false"
      >
        <path d={OUTER_STAR_PATH} fill="currentColor" />
      </svg>
    );
  }

  return (
    <svg aria-hidden data-stardust-mark viewBox="0 0 24 24" className={className} focusable="false">
      <defs>
        <linearGradient id={`${id}-bg`} x1="0" y1="0" x2="1" y2="1">
          <stop
            offset="0"
            stopColor="var(--glimmer-mark-bg-top, color-mix(in oklab, var(--primary) 82%, white))"
          />
          <stop offset="0.52" stopColor="var(--glimmer-mark-bg-mid, var(--primary))" />
          <stop
            offset="1"
            stopColor="var(--glimmer-mark-bg-bottom, color-mix(in oklab, var(--primary) 78%, black))"
          />
        </linearGradient>
        <radialGradient id={`${id}-core`} cx="50%" cy="50%" r="48%">
          <stop offset="0" stopColor="var(--glimmer-mark-core, var(--primary-foreground))" />
          <stop
            offset="0.6"
            stopColor="var(--glimmer-mark-halo, color-mix(in oklab, var(--primary-foreground) 92%, var(--primary)))"
          />
          <stop
            offset="1"
            stopColor="var(--glimmer-mark-rim, color-mix(in oklab, var(--primary-foreground) 78%, var(--primary)))"
          />
        </radialGradient>
      </defs>
      <rect x="0.75" y="0.75" width="22.5" height="22.5" rx="5.5" fill={`url(#${id}-bg)`} />
      <path
        d={OUTER_STAR_PATH}
        fill="var(--glimmer-mark-star, color-mix(in oklab, var(--primary-foreground) 86%, var(--primary)))"
        fillOpacity="0.92"
      />
      <path
        d={TOP_LEFT_FACET_PATH}
        fill="var(--glimmer-mark-highlight, var(--primary-foreground))"
        fillOpacity="0.45"
      />
      <path
        d={BOTTOM_RIGHT_FACET_PATH}
        fill="var(--glimmer-mark-shade, color-mix(in oklab, var(--primary-foreground) 48%, var(--primary)))"
        fillOpacity="0.32"
      />
      <path d={INNER_STAR_PATH} fill={`url(#${id}-core)`} />
    </svg>
  );
}
