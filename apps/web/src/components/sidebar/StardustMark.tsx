import { type ReactNode, useId } from "react";

// Keeps GalaxyEffortFace children aligned in its 250 258 524 492 coordinate space.
const EFFORT_FACE_STAR_PATH =
  "M475.4 324.7Q512 265 548.6 324.7L581.3 378Q600.2 408.6 635.2 417.1L696 431.7Q764 448.1 718.6 501.4L678 549Q654.7 576.4 657.5 612.2L662.3 674.6Q667.8 744.4 603.1 717.6L545.3 693.8Q512 680 478.7 693.8L420.9 717.6Q356.2 744.4 361.7 674.6L366.5 612.2Q369.3 576.4 346 549L305.4 501.4Q260 448.1 328 431.7L388.8 417.1Q423.8 408.6 442.7 378Z";

// 19x19 integer pixel grid matching the Glimmer warm-amber pixel star lantern.
const GLIMMER_STAR_BODY_PATH =
  "M9 1h1v2h1v3h1v1h1v1h3v1h2v1h-2v1h-3v1h-1v1h-1v3h-1v2H9v-2H8v-3H7v-1H6v-1H3v-1H1V9h2V8h3V7h1V6h1V3h1V1Z";
const GLIMMER_DIAGONAL_RAYS_PATH =
  "M5 5h1v1H5V5Zm1 1h1v1H6V6Zm7-1h1v1h-1V5Zm-1 1h1v1h-1V6ZM5 13h1v1H5v-1Zm1-1h1v1H6v-1Zm7 1h1v1h-1v-1Zm-1-1h1v1h-1v-1Z";
const GLIMMER_SPARKLES_PATH = "M3 4h1v1H3V4Zm12-1h1v1h-1V3ZM3 15h1v1H3v-1Zm12-1h1v1h-1v-1Z";
const GLIMMER_HIGHLIGHT_PATH = "M9 1h1v5H8V3h1V1ZM3 8h3v1H1v1h2V8Zm2-3h1v1H5V5Zm1 1h1v1H6V6Z";
const GLIMMER_SHADE_PATH =
  "M10 3h1v3h-1V3Zm6 6h2v1h-5v1h3V9Zm-6 4h1v3h-1v-3Zm-1 3h1v2H9v-2Zm4-3h1v1h-1v-1Zm-1-1h1v1h-1v-1Z";
const GLIMMER_LANTERN_HALO_PATH = "M9 6h1v1h1v1h1v3h-1v1h-1v1H9v-1H8v-1H7V8h1V7h1V6Z";
const GLIMMER_LANTERN_FRAME_PATH = "M9 7h1v1H9V7ZM8 8h1v3H8V8Zm2 0h1v3h-1V8ZM9 11h1v1H9v-1Z";
const GLIMMER_LANTERN_GLOW_PATH = "M9 8h1v1h1v1h-1v1H9v-1H8V9h1V8Z";
const GLIMMER_NEUTRAL_CUTOUT_PATH = "M9 7h1v1h1v3h-1v1H9v-1H8V8h1V7Z";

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
            <stop offset="0" stopColor="var(--glimmer-mark-gold, #ffd87a)" />
            <stop offset=".55" stopColor="var(--glimmer-mark-amber, #f6a041)" />
            <stop offset="1" stopColor="var(--glimmer-mark-ember, #e56b32)" />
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

  return (
    <svg
      aria-hidden
      data-stardust-mark
      viewBox="0 0 19 19"
      shapeRendering="crispEdges"
      className={className}
      focusable="false"
    >
      {tone === "brand" ? (
        <>
          <defs>
            <linearGradient id={`${id}-amber`} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="var(--glimmer-mark-gold, #ffd470)" />
              <stop offset=".52" stopColor="var(--glimmer-mark-amber, #f59b3c)" />
              <stop offset="1" stopColor="var(--glimmer-mark-ember, #e2642d)" />
            </linearGradient>
          </defs>
          <path
            d={GLIMMER_SPARKLES_PATH}
            fill="var(--glimmer-mark-spark, #f6b252)"
            fillOpacity="0.88"
          />
          <path d={GLIMMER_DIAGONAL_RAYS_PATH} fill="var(--glimmer-mark-ray, #e87a35)" />
          <path d={GLIMMER_STAR_BODY_PATH} fill={`url(#${id}-amber)`} />
          <path
            d={GLIMMER_HIGHLIGHT_PATH}
            fill="var(--glimmer-mark-highlight, #ffe08a)"
            fillOpacity="0.72"
          />
          <path
            d={GLIMMER_SHADE_PATH}
            fill="var(--glimmer-mark-shade, #dd5f2b)"
            fillOpacity="0.65"
          />
          <path d={GLIMMER_LANTERN_HALO_PATH} fill="var(--glimmer-mark-halo, #fff0bd)" />
          <path d={GLIMMER_LANTERN_FRAME_PATH} fill="var(--glimmer-mark-frame, #e66832)" />
          <path d={GLIMMER_LANTERN_GLOW_PATH} fill="var(--glimmer-mark-glow, #ffd570)" />
          <rect x="9" y="9" width="1" height="1" fill="var(--glimmer-mark-core, #fffdf2)" />
        </>
      ) : (
        <>
          <path d={GLIMMER_SPARKLES_PATH} fill="currentColor" fillOpacity="0.65" />
          <path d={GLIMMER_DIAGONAL_RAYS_PATH} fill="currentColor" fillOpacity="0.82" />
          <path
            d={GLIMMER_STAR_BODY_PATH + GLIMMER_NEUTRAL_CUTOUT_PATH}
            fillRule="evenodd"
            fill="currentColor"
          />
          <rect x="9" y="9" width="1" height="1" fill="currentColor" />
        </>
      )}
    </svg>
  );
}
