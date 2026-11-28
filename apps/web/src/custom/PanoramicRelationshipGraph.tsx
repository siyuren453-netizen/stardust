import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { ArchiveIcon, ChevronRightIcon, FolderIcon, XIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { ProjectFavicon } from "../components/ProjectFavicon";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { cn } from "../lib/utils";
import { PanoramicThreadCard, type PanoramicCardActions } from "./PanoramicThreadCard";
import { useOverviewText } from "./i18n/overviewText";
import {
  splitPanoramicChildren,
  type PanoramicRootGroup,
  type PanoramicThreadNode,
} from "./panoramicDashboard.logic";

interface PanoramicBranchProps extends PanoramicCardActions {
  readonly node: PanoramicThreadNode;
  readonly nested?: boolean;
  readonly staggerIndex?: number;
  readonly archivableCompletedByParent: ReadonlyMap<string, readonly PanoramicThreadNode[]>;
  readonly fadingOutKeys: ReadonlySet<string>;
  readonly archivingParentKey: string | null;
  readonly onRequestArchiveCompleted: (
    parentNode: PanoramicThreadNode,
    targets: readonly PanoramicThreadNode[],
  ) => void;
}

function PanoramicThreadBranch({
  node,
  nested = false,
  staggerIndex,
  archivableCompletedByParent,
  fadingOutKeys,
  archivingParentKey,
  onRequestArchiveCompleted,
  ...cardActions
}: PanoramicBranchProps) {
  const { t } = useOverviewText();
  const [expanded, setExpanded] = useState(false);

  const { visible, hiddenCompleted, completedCount } = splitPanoramicChildren(node.children);
  const safeArchivable = archivableCompletedByParent.get(node.key) ?? [];
  const archivableTargets = completedCount > 0 ? safeArchivable : [];
  const hasFooter = hiddenCompleted.length > 0 || archivableTargets.length > 0;
  const isArchivingThisParent = archivingParentKey === node.key;

  const renderChildNode = (child: PanoramicThreadNode) =>
    child.children.length > 0 ? (
      <PanoramicThreadBranch
        key={child.key}
        node={child}
        nested
        archivableCompletedByParent={archivableCompletedByParent}
        fadingOutKeys={fadingOutKeys}
        archivingParentKey={archivingParentKey}
        onRequestArchiveCompleted={onRequestArchiveCompleted}
        {...cardActions}
      />
    ) : (
      <PanoramicThreadCard
        key={child.key}
        node={child}
        viewMode="tree"
        density="child"
        isArchiving={fadingOutKeys.has(child.key)}
        {...cardActions}
      />
    );

  return (
    <div className="col-span-full min-w-0">
      <PanoramicThreadCard
        node={node}
        viewMode="tree"
        density={nested ? "child" : "default"}
        {...(staggerIndex !== undefined ? { staggerIndex } : {})}
        isArchiving={fadingOutKeys.has(node.key)}
        {...cardActions}
      />

      <div className="relative ms-4 mt-1.5 ps-4">
        <span
          aria-hidden
          className={cn(
            "pointer-events-none absolute start-0 -top-1.5 w-3.5 rounded-bl-lg border-s border-b border-border/65",
            hasFooter ? "bottom-3" : "h-7",
          )}
        />
        {hasFooter ? (
          <span
            aria-hidden
            className="pointer-events-none absolute start-px top-5 h-px w-3.5 bg-border/65"
          />
        ) : null}

        <div className="grid min-w-0 grid-cols-1 gap-2 @min-[44rem]:grid-cols-2 @min-[56rem]:grid-cols-3">
          {visible.map(renderChildNode)}
        </div>

        {hiddenCompleted.length > 0 ? (
          <div
            className={cn(
              "grid transition-[grid-template-rows,opacity] duration-180 ease-out motion-reduce:transition-none",
              expanded ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
            )}
            aria-hidden={!expanded}
            inert={!expanded}
          >
            <div className="min-h-0 overflow-hidden">
              <div className="grid min-w-0 grid-cols-1 gap-2 pt-2 @min-[44rem]:grid-cols-2 @min-[56rem]:grid-cols-3">
                {hiddenCompleted.map(renderChildNode)}
              </div>
            </div>
          </div>
        ) : null}

        {hasFooter ? (
          <div className="mt-1.5 flex min-h-6 flex-wrap items-center gap-1.5">
            {hiddenCompleted.length > 0 ? (
              <button
                type="button"
                aria-expanded={expanded}
                onClick={() => setExpanded((current) => !current)}
                className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-2 text-2xs font-medium text-muted-foreground outline-none transition-[background-color,color,transform] duration-120 ease-out hover:bg-accent/70 hover:text-foreground active:scale-[0.98] focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring motion-reduce:transition-colors motion-reduce:active:scale-100"
              >
                <ChevronRightIcon
                  aria-hidden
                  className={cn(
                    "size-3 shrink-0 transition-transform duration-180 ease-out motion-reduce:transition-none",
                    expanded && "rotate-90",
                  )}
                />
                <span>
                  {expanded
                    ? t("Collapse completed children")
                    : t("More completed children", { count: hiddenCompleted.length })}
                </span>
              </button>
            ) : null}

            {archivableTargets.length > 0 ? (
              <button
                type="button"
                disabled={archivingParentKey !== null}
                onClick={() => onRequestArchiveCompleted(node, archivableTargets)}
                className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-2 text-2xs font-medium text-muted-foreground outline-none transition-[background-color,color,transform] duration-120 ease-out hover:bg-accent/70 hover:text-foreground disabled:pointer-events-none disabled:opacity-50 active:scale-[0.98] focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring motion-reduce:transition-colors motion-reduce:active:scale-100"
              >
                <ArchiveIcon aria-hidden className="size-3 shrink-0 opacity-75" />
                <span>
                  {isArchivingThisParent
                    ? t("Archiving completed children")
                    : t("Archive completed children")}
                </span>
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function PanoramicTransitionContainer({
  className,
  children,
}: {
  readonly className: string;
  readonly children: ReactNode;
}) {
  const [settled, setSettled] = useState(false);
  return (
    <div
      onAnimationEnd={(event) => {
        if (event.target === event.currentTarget) {
          setSettled(true);
        }
      }}
      className={cn(!settled && "panoramic-switch", className)}
    >
      {children}
    </div>
  );
}

export function PanoramicRelationshipGraph({
  groups,
  projectsByKey,
  selectedProjectKey,
  archivableCompletedByParent,
  fadingOutKeys,
  archivingParentKey,
  transitionKey,
  onToggleProjectFilter,
  onRequestArchiveCompleted,
  ...cardActions
}: PanoramicCardActions & {
  readonly groups: readonly PanoramicRootGroup[];
  readonly projectsByKey: ReadonlyMap<string, EnvironmentProject>;
  readonly selectedProjectKey: string | null;
  readonly archivableCompletedByParent: ReadonlyMap<string, readonly PanoramicThreadNode[]>;
  readonly fadingOutKeys: ReadonlySet<string>;
  readonly archivingParentKey: string | null;
  readonly transitionKey: string;
  readonly onToggleProjectFilter: (projectKey: string) => void;
  readonly onRequestArchiveCompleted: (
    parentNode: PanoramicThreadNode,
    targets: readonly PanoramicThreadNode[],
  ) => void;
}) {
  const { t } = useOverviewText();
  const rootStaggerIndex = new Map<string, number>();
  let nextStagger = 0;
  for (const group of groups) {
    for (const root of group.roots) {
      if (nextStagger >= 6) break;
      rootStaggerIndex.set(root.key, nextStagger);
      nextStagger += 1;
    }
    if (nextStagger >= 6) break;
  }

  return (
    <div className="@container scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-6">
      <PanoramicTransitionContainer
        key={transitionKey}
        className="mx-auto flex w-full max-w-[78rem] flex-col gap-6"
      >
        {groups.length === 0 ? (
          <p className="py-12 text-center text-xs text-muted-foreground">{t("No threads yet")}</p>
        ) : (
          groups.map((group) => {
            const project = projectsByKey.get(group.key);
            const isProjectFiltered = selectedProjectKey === group.key;
            return (
              <section key={group.key} className="flex min-w-0 flex-col gap-2.5">
                <header className="flex min-w-0 items-center justify-between gap-2 border-b border-border/50 pb-2">
                  <SharedTooltipTrigger
                    side="right"
                    label={
                      isProjectFiltered ? t("Clear project filter") : t("Filter by this project")
                    }
                    render={
                      <button
                        type="button"
                        onClick={() => onToggleProjectFilter(group.key)}
                        className={cn(
                          "group -ms-1.5 inline-flex min-w-0 cursor-pointer items-center gap-2 rounded-md px-1.5 py-0.5 text-left outline-none transition-colors duration-120 hover:bg-accent/70 focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring motion-reduce:transition-none",
                          isProjectFiltered && "bg-accent/60",
                        )}
                      >
                        {project ? (
                          <ProjectFavicon project={project} className="size-3.5 shrink-0" />
                        ) : (
                          <FolderIcon
                            aria-hidden
                            className="size-3.5 shrink-0 text-muted-foreground"
                          />
                        )}
                        <h2 className="truncate text-stardust-body font-semibold tracking-tight text-foreground">
                          {group.title ?? t("No project")}
                        </h2>
                        <span className="shrink-0 text-2xs font-medium tabular-nums text-muted-foreground">
                          {group.threadCount}
                        </span>
                        {isProjectFiltered ? (
                          <XIcon
                            aria-hidden
                            className="size-3 shrink-0 text-muted-foreground transition-colors group-hover:text-foreground"
                          />
                        ) : null}
                      </button>
                    }
                  />
                </header>

                <div className="grid min-w-0 grid-cols-1 gap-2.5 @min-[44rem]:grid-cols-2 @min-[56rem]:grid-cols-3">
                  {group.roots.map((node) => {
                    const cardIndex = rootStaggerIndex.get(node.key);
                    if (node.children.length > 0) {
                      return (
                        <PanoramicThreadBranch
                          key={node.key}
                          node={node}
                          {...(cardIndex !== undefined ? { staggerIndex: cardIndex } : {})}
                          archivableCompletedByParent={archivableCompletedByParent}
                          fadingOutKeys={fadingOutKeys}
                          archivingParentKey={archivingParentKey}
                          onRequestArchiveCompleted={onRequestArchiveCompleted}
                          {...cardActions}
                        />
                      );
                    }
                    return (
                      <PanoramicThreadCard
                        key={node.key}
                        node={node}
                        viewMode="tree"
                        {...(cardIndex !== undefined ? { staggerIndex: cardIndex } : {})}
                        isArchiving={fadingOutKeys.has(node.key)}
                        {...cardActions}
                      />
                    );
                  })}
                </div>
              </section>
            );
          })
        )}
      </PanoramicTransitionContainer>
    </div>
  );
}
