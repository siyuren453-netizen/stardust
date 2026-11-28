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
  butler: {
    icon: BotIcon,
    base: "bg-violet-600 text-white",
    interactive: "group-hover/preset:bg-violet-700",
  },
  intelligence: {
    icon: BinocularsIcon,
    base: "bg-warning-surface text-warning-foreground/85",
    interactive: "group-hover/preset:bg-warning/25 group-hover/preset:text-warning-foreground",
  },
  development: {
    icon: CodeXmlIcon,
    base: "bg-success/16 text-success-foreground/85",
    interactive: "group-hover/preset:bg-success/28 group-hover/preset:text-success-foreground",
  },
  design: {
    icon: ShapesIcon,
    base: "bg-info/16 text-info-foreground/85",
    interactive: "group-hover/preset:bg-info/28 group-hover/preset:text-info-foreground",
  },
  writing: {
    icon: PenLineIcon,
    base: "bg-rose-500/15 text-rose-600/85 dark:text-rose-300/85",
    interactive:
      "group-hover/preset:bg-rose-500/26 group-hover/preset:text-rose-700 dark:group-hover/preset:text-rose-200",
  },
  slides: {
    icon: PresentationIcon,
    base: "bg-indigo-500/16 text-indigo-600/85 dark:text-indigo-300/85",
    interactive:
      "group-hover/preset:bg-indigo-500/28 group-hover/preset:text-indigo-700 dark:group-hover/preset:text-indigo-200",
  },
  research: {
    icon: FlaskConicalIcon,
    base: "bg-cyan-500/15 text-cyan-700/85 dark:text-cyan-300/85",
    interactive:
      "group-hover/preset:bg-cyan-500/26 group-hover/preset:text-cyan-800 dark:group-hover/preset:text-cyan-200",
  },
} as const;

export function AssistantAvatar({
  preset,
  small = false,
  interactive = false,
}: {
  preset?: AssistantPreset | undefined;
  small?: boolean;
  interactive?: boolean;
}) {
  const appearance = preset === undefined ? undefined : appearances[preset];
  const Icon = appearance?.icon ?? BotIcon;
  return (
    <span
      aria-hidden
      className={cn(
        "grid shrink-0 place-items-center rounded-full transition-colors duration-150 motion-reduce:transition-none",
        small ? "size-5" : "size-8",
        appearance?.base ?? "bg-secondary text-secondary-foreground",
        interactive && appearance?.interactive,
      )}
    >
      <Icon className={cn("text-inherit", small ? "size-3" : "size-4")} />
    </span>
  );
}
