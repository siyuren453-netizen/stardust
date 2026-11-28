import type { AssistantPreset } from "@t3tools/contracts";
import { useId, useRef, useState, type PointerEvent } from "react";

import { cn } from "../lib/utils";
import { useAssistantText } from "./i18n/assistantText";

export type AssistantAvatarMood = "idle" | "working" | "waiting" | "unread" | "happy" | "error";

type BotShapeId =
  | "squircle"
  | "star"
  | "hex"
  | "clover"
  | "teardrop"
  | "capsule"
  | "cloud"
  | "blob";

interface BotShapeSpec {
  readonly path: string;
  readonly tiltDeg: number;
  readonly eyeShiftY: number;
  readonly eyeGap: number;
  readonly eyeHeight: number;
}

const BOT_SHAPES: Record<BotShapeId, BotShapeSpec> = {
  squircle: {
    path: "M20 3.5 C31.4 3.5 36.5 8.6 36.5 20 C36.5 31.4 31.4 36.5 20 36.5 C8.6 36.5 3.5 31.4 3.5 20 C3.5 8.6 8.6 3.5 20 3.5 Z",
    tiltDeg: -8,
    eyeShiftY: 0,
    eyeGap: 4.5,
    eyeHeight: 9.2,
  },
  star: {
    path: "M20 2.8 C23.8 2.8 25.4 9.5 28.6 11.4 C31.8 13.3 37.2 16.2 37.2 20 C37.2 23.8 31.8 26.7 28.6 28.6 C25.4 30.5 23.8 37.2 20 37.2 C16.2 37.2 14.6 30.5 11.4 28.6 C8.2 26.7 2.8 23.8 2.8 20 C2.8 16.2 8.2 13.3 11.4 11.4 C14.6 9.5 16.2 2.8 20 2.8 Z",
    tiltDeg: -5,
    eyeShiftY: 0,
    eyeGap: 4.0,
    eyeHeight: 8.2,
  },
  hex: {
    path: "M20 3.2 C22.5 3.2 32 8.2 34 10.6 C36 13 36 27 34 29.4 C32 31.8 22.5 36.8 20 36.8 C17.5 36.8 8 31.8 6 29.4 C4 27 4 13 6 10.6 C8 8.2 17.5 3.2 20 3.2 Z",
    tiltDeg: -6,
    eyeShiftY: 0,
    eyeGap: 4.4,
    eyeHeight: 9.0,
  },
  clover: {
    path: "M20 5.58 A10.2 10.2 0 1 1 34.42 20 A10.2 10.2 0 1 1 20 34.42 A10.2 10.2 0 1 1 5.58 20 A10.2 10.2 0 1 1 20 5.58 Z",
    tiltDeg: -9,
    eyeShiftY: -0.2,
    eyeGap: 4.3,
    eyeHeight: 8.6,
  },
  teardrop: {
    path: "M20 3.2 C25.2 3.2 35.8 14.4 35.8 23.2 C35.8 31.6 29 36.8 20 36.8 C11 36.8 4.2 31.6 4.2 23.2 C4.2 14.4 14.8 3.2 20 3.2 Z",
    tiltDeg: -10,
    eyeShiftY: 2.3,
    eyeGap: 4.3,
    eyeHeight: 8.4,
  },
  capsule: {
    path: "M20 3.8 C30.5 3.8 35.8 10.8 35.8 22.4 C35.8 31.8 32.4 36 20 36 C7.6 36 4.2 31.8 4.2 22.4 C4.2 10.8 9.5 3.8 20 3.8 Z",
    tiltDeg: -6,
    eyeShiftY: 1.2,
    eyeGap: 4.4,
    eyeHeight: 8.8,
  },
  cloud: {
    path: "M20 4.2 C25.2 4.2 28.4 7.2 29.4 10.6 C34.2 11.2 37.2 15.2 36.6 20.2 C36.2 23.8 34.4 26.2 32.6 27.6 C33.2 32.2 29.2 35.8 24.4 35.4 C22.8 35.2 21.4 34.6 20 34.6 C18.6 34.6 17.2 35.2 15.6 35.4 C10.8 35.8 6.8 32.2 7.4 27.6 C5.6 26.2 3.8 23.8 3.4 20.2 C2.8 15.2 5.8 11.2 10.6 10.6 C11.6 7.2 14.8 4.2 20 4.2 Z",
    tiltDeg: -4,
    eyeShiftY: 0.6,
    eyeGap: 4.3,
    eyeHeight: 8.6,
  },
  blob: {
    path: "M20 3.5 A16.5 16.5 0 1 1 19.99 3.5 Z",
    tiltDeg: -7,
    eyeShiftY: 0,
    eyeGap: 4.5,
    eyeHeight: 9.0,
  },
};

interface BotPalette {
  readonly toneClass: string;
}

const BOT_PALETTES = {
  violet: {
    toneClass:
      "[--bot-from:#B28CFF] [--bot-to:#7040F6] dark:[--bot-from:#A780FF] dark:[--bot-to:#6032E0]",
  },
  amber: {
    toneClass:
      "[--bot-from:#FFB647] [--bot-to:#EA6900] dark:[--bot-from:#FFA52E] dark:[--bot-to:#D65800]",
  },
  emerald: {
    toneClass:
      "[--bot-from:#24DC8E] [--bot-to:#009B5A] dark:[--bot-from:#18CC80] dark:[--bot-to:#00854C]",
  },
  sky: {
    toneClass:
      "[--bot-from:#52AAFF] [--bot-to:#1074E6] dark:[--bot-from:#3F9CFF] dark:[--bot-to:#0B61C8]",
  },
  rose: {
    toneClass:
      "[--bot-from:#FF74B8] [--bot-to:#DE247A] dark:[--bot-from:#FF59A8] dark:[--bot-to:#C11B69]",
  },
  indigo: {
    toneClass:
      "[--bot-from:#8590FF] [--bot-to:#4A56E2] dark:[--bot-from:#7682FF] dark:[--bot-to:#3D48C8]",
  },
  teal: {
    toneClass:
      "[--bot-from:#42DEC9] [--bot-to:#00A08E] dark:[--bot-from:#27CFB9] dark:[--bot-to:#008778]",
  },
  coral: {
    toneClass:
      "[--bot-from:#FF6D7B] [--bot-to:#E0263A] dark:[--bot-from:#FF5466] dark:[--bot-to:#BE1C2E]",
  },
} as const satisfies Record<string, BotPalette>;

const PRESET_CHARACTERS: Record<
  AssistantPreset,
  { readonly shape: BotShapeId; readonly palette: keyof typeof BOT_PALETTES }
> = {
  butler: { shape: "squircle", palette: "violet" },
  intelligence: { shape: "star", palette: "amber" },
  development: { shape: "hex", palette: "emerald" },
  design: { shape: "clover", palette: "sky" },
  writing: { shape: "teardrop", palette: "rose" },
  slides: { shape: "capsule", palette: "coral" },
  research: { shape: "cloud", palette: "teal" },
};

const CUSTOM_SHAPE_POOL: readonly BotShapeId[] = [
  "blob",
  "clover",
  "squircle",
  "capsule",
  "cloud",
  "hex",
  "teardrop",
  "star",
];

const CUSTOM_PALETTE_POOL: readonly (keyof typeof BOT_PALETTES)[] = [
  "sky",
  "emerald",
  "violet",
  "amber",
  "rose",
  "teal",
  "indigo",
  "coral",
];

function fnv1a(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function resolveAssistantCharacter(preset?: AssistantPreset, seed?: string) {
  if (preset !== undefined) {
    return PRESET_CHARACTERS[preset];
  }
  const hash = fnv1a(seed ?? "assistant");
  return {
    shape: CUSTOM_SHAPE_POOL[hash % CUSTOM_SHAPE_POOL.length] ?? "blob",
    palette: CUSTOM_PALETTE_POOL[(hash >>> 4) % CUSTOM_PALETTE_POOL.length] ?? "violet",
  };
}

function clampUnit(value: number): number {
  return Math.max(-1, Math.min(1, value));
}

export function updateBotGazeFromPointer(
  target: HTMLElement | null,
  clientX: number,
  clientY: number,
) {
  if (!target) return;
  const rect = target.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;
  const dx = clampUnit((clientX - (rect.left + rect.width / 2)) / (rect.width * 0.45));
  const dy = clampUnit((clientY - (rect.top + rect.height / 2)) / (rect.height * 0.45));
  target.style.setProperty("--bot-gaze-x", dx.toFixed(3));
  target.style.setProperty("--bot-gaze-y", dy.toFixed(3));
}

export function clearBotGaze(target: HTMLElement | null) {
  if (!target) return;
  target.style.removeProperty("--bot-gaze-x");
  target.style.removeProperty("--bot-gaze-y");
}

function BotEyes({ shape, mood }: { shape: BotShapeSpec; mood: AssistantAvatarMood }) {
  const cy = 20 + shape.eyeShiftY;
  const leftX = 20 - shape.eyeGap;
  const rightX = 20 + shape.eyeGap;
  const eyeW = 4.2;
  const eyeH = shape.eyeHeight;

  if (mood === "happy") {
    return (
      <g
        fill="none"
        stroke="currentColor"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path
          d={`M ${leftX - 2.6} ${cy + 1.2} Q ${leftX} ${cy - 3.6} ${leftX + 2.6} ${cy + 1.2}`}
        />
        <path
          d={`M ${rightX - 2.6} ${cy + 1.2} Q ${rightX} ${cy - 3.6} ${rightX + 2.6} ${cy + 1.2}`}
        />
      </g>
    );
  }

  if (mood === "error") {
    return (
      <g
        fill="none"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path
          d={`M ${leftX - 2.2} ${cy - 2.4} L ${leftX + 1.8} ${cy} L ${leftX - 2.2} ${cy + 2.4}`}
        />
        <path
          d={`M ${rightX + 2.2} ${cy - 2.4} L ${rightX - 1.8} ${cy} L ${rightX + 2.2} ${cy + 2.4}`}
        />
      </g>
    );
  }

  const leftH = mood === "waiting" ? eyeH * 1.08 : mood === "working" ? eyeH * 0.86 : eyeH;
  const rightH = mood === "waiting" ? eyeH * 0.78 : mood === "working" ? eyeH * 0.86 : eyeH;
  const rightOffsetY = mood === "waiting" ? -0.8 : 0;

  return (
    <g className="assistant-bot-working-scan">
      <rect
        x={leftX - eyeW / 2}
        y={cy - leftH / 2}
        width={eyeW}
        height={leftH}
        rx={eyeW / 2}
        fill="currentColor"
      />
      <rect
        x={rightX - eyeW / 2}
        y={cy - rightH / 2 + rightOffsetY}
        width={eyeW}
        height={rightH}
        rx={eyeW / 2}
        fill="currentColor"
      />
    </g>
  );
}

const SIZE_CLASSES = {
  sm: "size-6",
  md: "size-9",
  lg: "size-11",
} as const;

export function AssistantAvatar({
  preset,
  seed,
  small = false,
  size,
  mood = "idle",
  interactive = false,
  pokeable = false,
  className,
}: {
  preset?: AssistantPreset | undefined;
  seed?: string | undefined;
  small?: boolean;
  size?: "sm" | "md" | "lg";
  mood?: AssistantAvatarMood;
  interactive?: boolean;
  pokeable?: boolean;
  className?: string;
}) {
  const t = useAssistantText();
  const id = useId();
  const rootRef = useRef<HTMLSpanElement | null>(null);
  const [pokeTick, setPokeTick] = useState(0);
  const [poking, setPoking] = useState(false);

  const resolvedSize = size ?? (small ? "sm" : "md");
  const { shape: shapeId, palette: paletteId } = resolveAssistantCharacter(preset, seed);
  const shape = BOT_SHAPES[shapeId];
  const palette = BOT_PALETTES[paletteId];
  const effectiveMood: AssistantAvatarMood = poking ? "happy" : mood;
  const gradId = `bot-grad-${id}`;
  const sheenId = `bot-sheen-${id}`;
  const clipId = `bot-clip-${id}`;

  const handlePointerMove = (event: PointerEvent<HTMLElement>) => {
    if (!interactive && !pokeable) return;
    updateBotGazeFromPointer(rootRef.current, event.clientX, event.clientY);
  };

  const handlePointerLeave = () => {
    if (!interactive && !pokeable) return;
    clearBotGaze(rootRef.current);
  };

  const handlePoke = () => {
    if (!pokeable) return;
    const reduced =
      typeof window !== "undefined" &&
      (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ||
        document.documentElement.dataset.stardustPerf === "quiet");
    if (reduced) return;
    setPokeTick((count) => count + 1);
    setPoking(true);
  };

  const visual = (
    <span
      ref={rootRef}
      data-assistant-avatar=""
      data-bot-shape={shapeId}
      data-bot-mood={effectiveMood}
      data-bot-poking={poking ? "true" : undefined}
      onPointerMove={interactive && !pokeable ? handlePointerMove : undefined}
      onPointerLeave={interactive && !pokeable ? handlePointerLeave : undefined}
      className={cn(
        "relative inline-grid shrink-0 place-items-center select-none",
        SIZE_CLASSES[resolvedSize],
        palette.toneClass,
        (interactive || pokeable) && "assistant-bot-interactive",
        className,
      )}
    >
      <span
        key={pokeTick}
        onAnimationEnd={
          poking
            ? (event) => {
                if (event.target === event.currentTarget) setPoking(false);
              }
            : undefined
        }
        className={cn("grid size-full place-items-center", poking && "assistant-bot-hop")}
      >
        <span className="assistant-bot-working-body grid size-full place-items-center">
          <span className="assistant-bot-stage grid size-full place-items-center">
            <svg
              viewBox="0 0 40 40"
              aria-hidden
              className="size-full overflow-visible text-white drop-shadow-xs"
            >
              <defs>
                <linearGradient id={gradId} x1="12%" y1="8%" x2="88%" y2="94%">
                  <stop offset="0%" stopColor="var(--bot-from)" />
                  <stop offset="100%" stopColor="var(--bot-to)" />
                </linearGradient>
                <radialGradient id={sheenId} cx="32%" cy="22%" r="62%">
                  <stop offset="0%" stopColor="currentColor" stopOpacity="0.32" />
                  <stop offset="68%" stopColor="currentColor" stopOpacity="0" />
                </radialGradient>
                <clipPath id={clipId}>
                  <path d={shape.path} />
                </clipPath>
              </defs>
              <g transform={`rotate(${shape.tiltDeg} 20 20)`}>
                <path
                  d={shape.path}
                  fill={`url(#${gradId})`}
                  stroke="currentColor"
                  strokeOpacity="0.24"
                  strokeWidth="0.9"
                />
                <path d={shape.path} fill={`url(#${sheenId})`} clipPath={`url(#${clipId})`} />
                <g className="assistant-bot-eyes-gaze">
                  <g className="assistant-bot-eyes-lid">
                    <BotEyes shape={shape} mood={effectiveMood} />
                  </g>
                </g>
              </g>
            </svg>
          </span>
        </span>
      </span>
      {mood === "working" ? (
        <span
          aria-hidden
          className="pointer-events-none absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full border-2 border-background bg-info"
        />
      ) : mood === "waiting" ? (
        <span
          aria-hidden
          className="pointer-events-none absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full border-2 border-background bg-warning"
        />
      ) : mood === "error" ? (
        <span
          aria-hidden
          className="pointer-events-none absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full border-2 border-background bg-destructive"
        />
      ) : null}
    </span>
  );

  if (pokeable) {
    return (
      <button
        type="button"
        onClick={handlePoke}
        onPointerMove={handlePointerMove}
        onPointerLeave={handlePointerLeave}
        aria-label={t("Poke assistant")}
        className="inline-flex shrink-0 cursor-pointer items-center justify-center rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        {visual}
      </button>
    );
  }

  return visual;
}
