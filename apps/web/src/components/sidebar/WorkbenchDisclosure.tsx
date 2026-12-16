import { ChevronRightIcon } from "lucide-react";
import { cn } from "../../lib/utils";

/** One chevron that turns with its disclosure instead of swapping icons. */
export function DisclosureChevron({ open, className }: { open: boolean; className?: string }) {
  return (
    <ChevronRightIcon
      aria-hidden
      className={cn(
        "size-3 transition-transform duration-(--motion-expand) ease-standard motion-reduce:transition-none",
        open && "rotate-90",
        className,
      )}
    />
  );
}
