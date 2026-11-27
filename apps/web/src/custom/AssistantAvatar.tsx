import type { AssistantPreset } from "@t3tools/contracts";
import {
  BinocularsIcon,
  BotIcon,
  CodeXmlIcon,
  FlaskConicalIcon,
  HeadsetIcon,
  PenLineIcon,
  PresentationIcon,
  ShapesIcon,
} from "lucide-react";

import { cn } from "../lib/utils";

const appearances = {
  butler: [HeadsetIcon, "bg-primary/15 text-primary"],
  intelligence: [BinocularsIcon, "bg-warning/12 text-warning-foreground"],
  development: [CodeXmlIcon, "bg-success/12 text-success-foreground"],
  design: [ShapesIcon, "bg-info/12 text-info-foreground"],
  writing: [PenLineIcon, "bg-annotation/12 text-annotation"],
  slides: [PresentationIcon, "bg-primary/15 text-primary"],
  research: [FlaskConicalIcon, "bg-info/12 text-info-foreground"],
} as const;

export function AssistantAvatar({
  preset,
  small = false,
}: {
  preset?: AssistantPreset | undefined;
  small?: boolean;
}) {
  const [Icon, tone] =
    preset === undefined
      ? [BotIcon, "bg-secondary text-secondary-foreground"]
      : appearances[preset];
  return (
    <span
      aria-hidden
      className={cn(
        "grid shrink-0 place-items-center rounded-full",
        small ? "size-5" : "size-8",
        tone,
      )}
    >
      <Icon className={small ? "size-3" : "size-4"} />
    </span>
  );
}
