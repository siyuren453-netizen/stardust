import { useGT } from "gt-react";
import { PanelRightIcon } from "lucide-react";

import { cn } from "~/lib/utils";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import {
  toggleDirectionAContextInspector,
  useDirectionAContextInspectorOpen,
} from "./directionAContextInspectorState";

export function ContextInspectorToggle() {
  const gt = useGT();
  const open = useDirectionAContextInspectorOpen();
  const label = open ? gt("Hide context panel") : gt("Show context panel");
  return (
    <SharedTooltipTrigger
      side="bottom"
      label={label}
      render={
        <button
          type="button"
          data-context-inspector-toggle=""
          aria-label={label}
          aria-pressed={open}
          onClick={toggleDirectionAContextInspector}
          className={cn("a-icon-btn", open && "a-insp-toggle")}
        />
      }
    >
      <PanelRightIcon aria-hidden className="size-3.5" />
    </SharedTooltipTrigger>
  );
}
