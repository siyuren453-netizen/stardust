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
    base: "bg-warning/16 text-warning-foreground dark:bg-warning/18",
    interactive: "group-hover/preset:bg-warning/26 dark:group-hover/preset:bg-warning/30",
  },
  development: {
    icon: CodeXmlIcon,
    base: "bg-success/16 text-success-foreground dark:bg-success/18",
    interactive: "group-hover/preset:bg-success/26 dark:group-hover/preset:bg-success/30",
  },
  design: {
    icon: ShapesIcon,
    base: "bg-info/16 text-info-foreground dark:bg-info/18",
    interactive: "group-hover/preset:bg-info/26 dark:group-hover/preset:bg-info/30",
  },
  writing: {
    icon: PenLineIcon,
    base: "bg-rose-500/16 text-rose-600 dark:bg-rose-400/18 dark:text-rose-300",
    interactive:
      "group-hover/preset:bg-rose-500/26 group-hover/preset:text-rose-700 dark:group-hover/preset:bg-rose-400/28 dark:group-hover/preset:text-rose-200",
  },
  slides: {
    icon: PresentationIcon,
    base: "bg-indigo-500/16 text-indigo-600 dark:bg-indigo-400/18 dark:text-indigo-300",
    interactive:
      "group-hover/preset:bg-indigo-500/26 group-hover/preset:text-indigo-700 dark:group-hover/preset:bg-indigo-400/28 dark:group-hover/preset:text-indigo-200",
  },
  research: {
    icon: FlaskConicalIcon,
    base: "bg-cyan-500/16 text-cyan-700 dark:bg-cyan-400/18 dark:text-cyan-300",
    interactive:
      "group-hover/preset:bg-cyan-500/26 group-hover/preset:text-cyan-800 dark:group-hover/preset:bg-cyan-400/28 dark:group-hover/preset:text-cyan-200",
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
