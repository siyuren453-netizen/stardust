import { cn } from "~/lib/utils";
import { observeVisibleAnimation } from "~/lib/visibleAnimation";

export type DirectionAStatus = "running" | "approval" | "done" | "unread" | "idle" | "error";

/** Neutral shape-coded status mark following Direction A rules (no hue noise; unread is neutral gray). */
export function DirectionAStatusMark({
  status,
  className,
  label,
  size,
}: {
  readonly status: DirectionAStatus;
  readonly className?: string;
  readonly label?: string;
  readonly size?: number;
}) {
  const sizeStyle = size ? { width: size, height: size } : undefined;
  const ariaProps = label
    ? { role: "img" as const, "aria-label": label }
    : { "aria-hidden": true as const };

  if (status === "running") {
    return (
      <svg
        ref={observeVisibleAnimation}
        {...ariaProps}
        style={sizeStyle}
        viewBox="0 0 14 14"
        fill="none"
        className={cn(
          "size-3.5 shrink-0 text-(--a-t2,var(--muted-foreground)) motion-safe:visible-animate-spin",
          className,
        )}
      >
        <circle cx="7" cy="7" r="4.8" stroke="var(--a-track-bg, var(--border))" strokeWidth="1.8" />
        <path
          d="M7 2.2a4.8 4.8 0 1 1-4.16 7.2"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  if (status === "approval") {
    return (
      <svg
        {...ariaProps}
        style={sizeStyle}
        viewBox="0 0 14 14"
        fill="none"
        className={cn("size-3.5 shrink-0 text-(--a-t1,var(--foreground))", className)}
      >
        <circle cx="7" cy="7" r="6" fill="currentColor" />
        <path
          d="M7 3.9v3.6"
          stroke="var(--a-bg-chrome, var(--background))"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
        <circle cx="7" cy="10.1" r="0.95" fill="var(--a-bg-chrome, var(--background))" />
      </svg>
    );
  }

  if (status === "done") {
    return (
      <svg
        {...ariaProps}
        style={sizeStyle}
        viewBox="0 0 14 14"
        fill="none"
        className={cn("size-3.5 shrink-0 text-(--a-t3,var(--muted-foreground))", className)}
      >
        <path
          d="M2.8 7.3 5.6 10.1 11.2 4.3"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  if (status === "error") {
    return (
      <svg
        {...ariaProps}
        style={sizeStyle}
        viewBox="0 0 14 14"
        fill="none"
        className={cn("size-3.5 shrink-0 text-(--a-del-text,var(--destructive))", className)}
      >
        <path
          d="M3.6 3.6 10.4 10.4M10.4 3.6 3.6 10.4"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  if (status === "unread") {
    return (
      <svg
        {...ariaProps}
        style={sizeStyle}
        viewBox="0 0 14 14"
        fill="none"
        className={cn("size-3.5 shrink-0 text-(--a-t3,var(--muted-foreground))", className)}
      >
        <circle cx="7" cy="7" r="3.2" fill="currentColor" />
      </svg>
    );
  }

  return (
    <svg
      {...ariaProps}
      style={sizeStyle}
      viewBox="0 0 14 14"
      fill="none"
      className={cn("size-3.5 shrink-0 text-(--a-t3,var(--muted-foreground))", className)}
    >
      <circle cx="7" cy="7" r="3" stroke="currentColor" strokeWidth="1.45" />
    </svg>
  );
}

const FOX_PALETTE: Readonly<Record<string, string>> = {
  d: "#3D1C0E",
  o: "#E86824",
  h: "#FA9B52",
  s: "#B84514",
  w: "#FFFDF7",
  m: "#D4B395",
  p: "#F299A6",
  y: "#F59E0B",
  k: "#2B1707",
};

const FOX_POSES = {
  idle: [
    ".mm....d....d...",
    "mwwm...do..do...",
    "mwwwm..dpodpo...",
    "mwwwo..oohhooo..",
    ".oohho.oohhoooo.",
    ".ooohs.oodooodo.",
    "..oohsomwwwwwmwd",
    "...sssoomwwwwm..",
    "....ssooowwwo...",
    ".....ssooowwo...",
    "......ss...oo...",
    "......dd...dd...",
  ],
  work: [
    ".mm.....d....d..",
    "mwwm....do..do..",
    "mwwwm...dpodpo..",
    "mwwwo...oohhooo.",
    ".oohho..oohhoooo",
    ".ooohs.oohdooodo",
    "..oohsoomwwwwwmd",
    "...sssooomwwwm..",
    "....ssoooowwo...",
    ".....ssooowwo...",
    "......ss...oo...",
    "......dd...dd...",
  ],
  cheer: [
    "mm.....d....d...",
    "wwwm...do..do...",
    "wwwwm..dpodpo...",
    "mwwwo..oohhooo..",
    ".oohho.oohhoooo.",
    ".ooohs.odddoddd.",
    "..oohsompwwwwpwd",
    "...sssoomwwwwm..",
    "....ssooowwwo...",
    ".....ssooowwo...",
    "......ss...oo...",
    "......dd...dd...",
  ],
  approval: [
    ".mm...d...d..yyy",
    "mwwm..do.do..yky",
    "mwwwm.dpodpo.yyy",
    "mwwwo.oohhooo...",
    ".oohhooohhoooo..",
    ".ooohsoodooodo..",
    "..oohsomwwwwwmwd",
    "...sssoomwwwwm..",
    "....ssooowwwo...",
    ".....ssooowwo...",
    "......ss...oo...",
    "......dd...dd...",
  ],
} as const;

export type PixelFoxPose = keyof typeof FOX_POSES;

function buildFoxPaths(
  pose: PixelFoxPose,
): ReadonlyArray<{ readonly color: string; readonly d: string }> {
  const matrix = FOX_POSES[pose];
  const byColor = new Map<string, string[]>();
  for (let r = 0; r < matrix.length; r += 1) {
    const row = matrix[r]!;
    let c = 0;
    while (c < row.length) {
      const ch = row[c]!;
      const color = FOX_PALETTE[ch];
      if (!color) {
        c += 1;
        continue;
      }
      let end = c + 1;
      while (end < row.length && row[end] === ch) end += 1;
      const list = byColor.get(color) ?? [];
      list.push(`M${c} ${r}h${end - c}v1h-${end - c}Z`);
      byColor.set(color, list);
      c = end;
    }
  }
  return [...byColor.entries()].map(([color, segs]) => ({ color, d: segs.join("") }));
}

const FOX_PATHS: Readonly<
  Record<PixelFoxPose, ReadonlyArray<{ readonly color: string; readonly d: string }>>
> = {
  idle: buildFoxPaths("idle"),
  work: buildFoxPaths("work"),
  cheer: buildFoxPaths("cheer"),
  approval: buildFoxPaths("approval"),
};

/** Crisp integer-scaled 16×12 native Glimmer pixel fox. */
export function PixelFoxIcon({
  pose = "idle",
  scale = 2,
  className,
}: {
  readonly pose?: PixelFoxPose;
  readonly scale?: 1 | 2 | 3;
  readonly className?: string;
}) {
  const paths = FOX_PATHS[pose];
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 16 12"
      width={16 * scale}
      height={12 * scale}
      shapeRendering="crispEdges"
      className={cn("shrink-0 select-none", className)}
    >
      {paths.map((entry) => (
        <path key={entry.color} fill={entry.color} d={entry.d} />
      ))}
    </svg>
  );
}
