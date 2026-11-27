import type { AssistantPreset } from "@t3tools/contracts";
import {
  BinocularsIcon,
  BotIcon,
  CodeXmlIcon,
  FlaskConicalIcon,
  PenLineIcon,
  PresentationIcon,
  ShapesIcon,
} from "lucide-react";

import { cn } from "../lib/utils";

const appearances = {
  butler: [BotIcon, "bg-violet-600 text-white"],
  intelligence: [BinocularsIcon, "bg-warning-surface text-warning-foreground"],
  development: [CodeXmlIcon, "bg-success/18 text-success-foreground"],
  design: [ShapesIcon, "bg-info/18 text-info-foreground"],
  writing: [PenLineIcon, "bg-rose-500/18 text-rose-700 dark:text-rose-300"],
  slides: [PresentationIcon, "bg-indigo-500/20 text-indigo-700 dark:text-indigo-300"],
  research: [FlaskConicalIcon, "bg-cyan-500/18 text-cyan-700 dark:text-cyan-300"],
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
      <Icon className={cn("text-inherit", small ? "size-3" : "size-4")} />
    </span>
  );
}
