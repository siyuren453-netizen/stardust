import { formatDiffCount } from "@t3tools/client-runtime/diff-count";
import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { memo } from "react";

import { cn } from "~/lib/utils";
import { useEnvironmentQuery } from "~/state/query";
import { vcsEnvironment } from "~/state/vcs";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

export interface TopbarDiffPillProps {
  readonly environmentId: EnvironmentId;
  readonly cwd: string | null;
  readonly diffOpen: boolean;
  readonly onToggleDiff: () => void;
  readonly className?: string | undefined;
}

export const TopbarDiffPill = memo(function TopbarDiffPill({
  environmentId,
  cwd,
  diffOpen,
  onToggleDiff,
  className,
}: TopbarDiffPillProps) {
  const gt = useGT();
  const status = useEnvironmentQuery(
    cwd === null
      ? null
      : vcsEnvironment.status({
          environmentId,
          input: { cwd },
        }),
  );

  const data = status.data;
  if (!data?.isRepo) return null;

  const additions = data.workingTree.insertions;
  const deletions = data.workingTree.deletions;
  if (additions === 0 && deletions === 0) return null;

  const formattedAdditions = formatDiffCount(additions);
  const formattedDeletions = formatDiffCount(deletions);

  return (
    <SharedTooltipTrigger
      render={
        <button
          type="button"
          data-topbar-diff-pill=""
          data-active={diffOpen ? "true" : "false"}
          aria-pressed={diffOpen}
          aria-label={gt("Toggle code diff (+{additions} -{deletions})", {
            additions: formattedAdditions,
            deletions: formattedDeletions,
          })}
          onClick={onToggleDiff}
          className={cn(
            "inline-flex h-6.5 shrink-0 cursor-pointer items-center gap-1 rounded-composer-control border px-2 font-mono text-2xs leading-none tabular-nums transition-[border-color,background-color] duration-120 ease-out [-webkit-app-region:no-drag] focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
            diffOpen
              ? "border-primary/45 bg-primary/10 dark:bg-primary/15"
              : "border-border bg-code hover:border-input",
            className,
          )}
        />
      }
      label={gt("Toggle code changes panel")}
      side="bottom"
    >
      <span className="font-medium text-diff-addition-foreground">+{formattedAdditions}</span>
      <span className="font-medium text-diff-deletion-foreground">-{formattedDeletions}</span>
    </SharedTooltipTrigger>
  );
});
