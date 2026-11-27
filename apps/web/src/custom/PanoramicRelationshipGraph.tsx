import { FolderIcon } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "../lib/utils";
import { PanoramicThreadCard, type PanoramicCardActions } from "./PanoramicThreadCard";
import { useOverviewText } from "./i18n/overviewText";
import type { PanoramicRootGroup, PanoramicThreadNode } from "./panoramicDashboard.logic";

function Branch({ children, nested = false }: { children: ReactNode; nested?: boolean }) {
  return (
    <li
      className={cn(
        "relative min-w-0 pb-2 last:pb-0",
        "before:pointer-events-none before:absolute before:inset-y-0 before:-start-3 before:border-s before:border-muted-foreground/35 first:before:-top-2 last:before:bottom-auto last:before:h-6 only:before:h-8",
        "after:pointer-events-none after:absolute after:end-full after:top-6 after:w-3 after:border-t after:border-muted-foreground/35",
        !nested &&
          "@min-[46rem]:before:-start-4 @min-[46rem]:first:before:top-6 @min-[46rem]:only:before:hidden @min-[46rem]:after:w-4 @min-[46rem]:first:after:w-8",
      )}
    >
      {children}
    </li>
  );
}

function ChildBranches({
  nodes,
  nested = false,
  ...cardActions
}: PanoramicCardActions & {
  readonly nodes: readonly PanoramicThreadNode[];
  readonly nested?: boolean;
}) {
  return (
    <ul className={cn("min-w-0", nested && "ms-3 pt-2")}>
      {nodes.map((node) => (
        <Branch key={node.key} nested={nested}>
          <PanoramicThreadCard node={node} viewMode="tree" {...cardActions} />
          {node.children.length > 0 && (
            <ChildBranches nodes={node.children} nested {...cardActions} />
          )}
        </Branch>
      ))}
    </ul>
  );
}

export function PanoramicRelationshipGraph({
  groups,
  ...cardActions
}: PanoramicCardActions & {
  readonly groups: readonly PanoramicRootGroup[];
}) {
  const { t } = useOverviewText();
  return (
    <div className="panoramic-graph @container scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto px-3 py-4 sm:px-4">
      <div className="mx-auto flex max-w-[100rem] flex-col gap-5">
        {groups.length === 0 && (
          <p className="py-12 text-center text-xs text-muted-foreground">{t("No threads yet")}</p>
        )}
        {groups.map((group) => (
          <section
            key={group.key}
            className="grid min-w-0 @min-[46rem]:grid-cols-[minmax(8rem,1fr)_minmax(0,4fr)] @min-[46rem]:gap-8"
          >
            <header className="flex min-h-12 min-w-0 items-center gap-2 self-start rounded-xl border border-border bg-card px-3 text-foreground shadow-xs">
              <FolderIcon aria-hidden className="size-4 shrink-0 text-primary" />
              <h2 className="line-clamp-2 text-xs font-semibold break-words">
                {group.title ?? t("No project")}
              </h2>
            </header>
            <ul className="ms-3 min-w-0 pt-2 @min-[46rem]:ms-0 @min-[46rem]:pt-0">
              {group.roots.map((node) => (
                <Branch key={node.key}>
                  <div className="grid min-w-0 items-start @min-[46rem]:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] @min-[46rem]:gap-8">
                    <div
                      className={cn(
                        "min-w-0",
                        node.children.length === 0 && "@min-[46rem]:col-span-2",
                      )}
                    >
                      <PanoramicThreadCard node={node} viewMode="tree" {...cardActions} />
                    </div>
                    {node.children.length > 0 && (
                      <div className="ms-3 min-w-0 pt-2 @min-[46rem]:ms-0 @min-[46rem]:pt-0">
                        <ChildBranches nodes={node.children} {...cardActions} />
                      </div>
                    )}
                  </div>
                </Branch>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
