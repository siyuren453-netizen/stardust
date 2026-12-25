import type { AssistantPreset, AssistantProfile } from "@t3tools/contracts";
import {
  BrainIcon,
  ChartColumnIcon,
  type LucideIcon,
  MessageCircleIcon,
  PaintbrushIcon,
  PencilIcon,
  SearchIcon,
  SquareTerminalIcon,
  SunIcon,
} from "lucide-react";
import { useState } from "react";

import { AgentStatusRing, type AgentStatus } from "../components/shell/AgentStatusMark";
import { cn } from "../lib/utils";

export type AssistantAvatarMood = "idle" | "working" | "waiting" | "unread" | "error";

// The phone draws the same picture for each preset (`assistantSymbols` in apps/mobile).
const PRESET_ICONS: Record<AssistantPreset, LucideIcon> = {
  butler: SunIcon,
  development: SquareTerminalIcon,
  slides: ChartColumnIcon,
  writing: PencilIcon,
  intelligence: BrainIcon,
  research: SearchIcon,
  design: PaintbrushIcon,
};

/** The preset whose icon stands for an assistant, the same on every screen. */
export function assistantAvatarPreset(
  profile: Pick<AssistantProfile, "kind" | "preset" | "avatarPreset"> | null | undefined,
): AssistantPreset | undefined {
  return profile?.avatarPreset ?? (profile?.kind === "butler" ? "butler" : profile?.preset);
}

const PRESET_TONES: Record<AssistantPreset, string> = {
  butler: "bg-primary/10 text-primary border-primary/20",
  development: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20",
  slides: "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20",
  writing: "bg-sky-500/10 text-sky-600 dark:text-sky-400 border-sky-500/20",
  intelligence: "bg-violet-500/10 text-violet-600 dark:text-violet-400 border-violet-500/20",
  research: "bg-teal-500/10 text-teal-600 dark:text-teal-400 border-teal-500/20",
  design: "bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/20",
};

const SIZE_CLASSES = {
  sm: "size-6 rounded-lg",
  md: "size-9 rounded-xl",
  lg: "size-13 rounded-2xl",
} as const;

// Lucide strokes scale with the icon, so larger sizes take a lighter stroke to match the small one.
const STROKE_WIDTH = { sm: 1.85, md: 1.65, lg: 1.45 } as const;

/**
 * An assistant's picture: the line icon of its preset in the surrounding text colour, or the photo
 * its owner uploaded.
 */
export function AssistantAvatar({
  preset,
  size = "md",
  mood = "idle",
  hideStatusDot = false,
  botAvatar,
  avatarUrl,
  statusRing,
  className,
}: {
  preset?: AssistantPreset | undefined;
  size?: "sm" | "md" | "lg";
  mood?: AssistantAvatarMood;
  hideStatusDot?: boolean;
  botAvatar?: string | undefined;
  avatarUrl?: string | undefined;
  statusRing?: AgentStatus;
  className?: string;
}) {
  const [failedPhoto, setFailedPhoto] = useState<string>();
  const photo = botAvatar === "custom" && avatarUrl !== failedPhoto ? avatarUrl : undefined;
  const Icon = preset ? PRESET_ICONS[preset] : MessageCircleIcon;
  const statusTone = {
    working: "text-(--glimmer-lamp-text)",
    waiting: "text-(--glimmer-warn)",
    error: "text-(--glimmer-bad)",
    unread: "text-primary",
    idle: null,
  }[mood];

  const tileTone = preset
    ? PRESET_TONES[preset]
    : "bg-muted/80 text-foreground/80 border-border/75";

  return (
    <span
      data-assistant-avatar={photo ? "photo" : (preset ?? "chat")}
      className={cn(
        "relative inline-grid shrink-0 place-items-center select-none border shadow-xs",
        photo ? "rounded-full border-border/75 bg-card" : tileTone,
        SIZE_CLASSES[size],
        photo && "rounded-full",
        className,
      )}
    >
      {photo ? (
        <img
          src={photo}
          alt=""
          loading="lazy"
          onError={() => setFailedPhoto(photo)}
          className="size-full rounded-full object-cover"
        />
      ) : (
        <Icon aria-hidden strokeWidth={STROKE_WIDTH[size]} className="size-1/2" />
      )}
      {statusRing ? <AgentStatusRing status={statusRing} /> : null}
      {statusTone && !hideStatusDot && !statusRing ? (
        <span
          aria-hidden
          data-bot-status={mood}
          className={cn(
            "pointer-events-none absolute -right-0.5 -bottom-0.5 grid h-2.5 w-2.5 place-items-center rounded-sm border border-current bg-background",
            statusTone,
          )}
        >
          <span className="h-1 w-1 rounded-xs bg-current" />
        </span>
      ) : null}
    </span>
  );
}
