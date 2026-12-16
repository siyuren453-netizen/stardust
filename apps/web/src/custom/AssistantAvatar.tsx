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

const SIZE_CLASSES = {
  sm: "size-6",
  md: "size-9",
  lg: "size-[52px]",
} as const;

// Lucide strokes scale with the icon, so larger sizes take a lighter stroke to match the small one.
const STROKE_WIDTH = { sm: 1.75, md: 1.5, lg: 1.25 } as const;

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

  return (
    <span
      data-assistant-avatar={photo ? "photo" : (preset ?? "chat")}
      className={cn(
        "relative inline-grid shrink-0 place-items-center select-none",
        SIZE_CLASSES[size],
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
        <Icon aria-hidden strokeWidth={STROKE_WIDTH[size]} className="size-2/3" />
      )}
      {statusRing ? <AgentStatusRing status={statusRing} /> : null}
      {statusTone && !hideStatusDot && !statusRing ? (
        <span
          aria-hidden
          data-bot-status={mood}
          className={cn(
            "pointer-events-none absolute -right-0.5 -bottom-0.5 grid size-2.5 place-items-center rounded-full border border-current bg-background",
            statusTone,
          )}
        >
          <span className="size-1 rounded-full bg-current" />
        </span>
      ) : null}
    </span>
  );
}
