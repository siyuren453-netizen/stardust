import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { SidebarCategorySettings } from "@t3tools/contracts/settings";
import { ChevronRightIcon } from "lucide-react";
import React from "react";
import { uiText } from "~/i18n";
import { useUiText } from "~/i18n/useUiText";
import { cn } from "~/lib/utils";
import type { CategorySection } from "../../../sidebarCategoryActivity";
import { PROJECT_FIRST_LABEL } from "../../../sidebarProjectFirst";
import type { SidebarProjectSnapshot } from "../../../sidebarProjectGrouping";
import { providerExpansionKey } from "../../../sidebarProviderGrouping";
import { subtaskThreadKey } from "../../../sidebarSubtasks";
import {
  CATEGORY_PROJECT_KEY_PREFIX,
  resolveThreadCategory,
  type ThreadCategory,
} from "../../../threadCategories";
import type { SidebarThreadSummary } from "../../../types";
import { useUiStateStore } from "../../../uiStateStore";
import { InboxGroupBadge } from "../InboxGroupBadge";
import { MORE_PROJECTS_EXPANSION_KEY } from "./sidebarHelpers";

export type SortableProjectHandleProps = Pick<
  ReturnType<typeof useSortable>,
  "attributes" | "listeners" | "setActivatorNodeRef"
>;

export function SortableProjectItem({
  projectId,
  disabled = false,
  children,
}: {
  projectId: string;
  disabled?: boolean;
  children: (handleProps: SortableProjectHandleProps) => React.ReactNode;
}) {
  const {
    attributes,
    listeners,
    setActivatorNodeRef,
    setNodeRef,
    transform,
    transition,
    isDragging,
    isOver,
  } = useSortable({ id: projectId, disabled });
  return (
    <li
      ref={setNodeRef}
      style={{
        transform: CSS.Translate.toString(transform),
        transition,
      }}
      className={`group/menu-item relative rounded-md ${isDragging ? "z-20 opacity-80" : ""} ${isOver && !isDragging ? "ring-1 ring-inset ring-primary/40" : ""}`}
      data-sidebar="menu-item"
      data-slot="sidebar-menu-item"
    >
      {children({ attributes, listeners, setActivatorNodeRef })}
    </li>
  );
}

export function ProviderProjectSection({
  provider,
  projectCount,
  threadKeys,
  children,
}: {
  provider: string;
  projectCount: number;
  threadKeys: ReadonlySet<string>;
  children: React.ReactNode;
}) {
  const key = providerExpansionKey(provider);
  const expanded = useUiStateStore(
    (state) => state.projectExpandedById[key] ?? ["Codex", "Claude"].includes(provider),
  );
  const setExpanded = useUiStateStore((state) => state.setProjectExpanded);
  return (
    <section className="mb-2" aria-label={uiText("{provider} projects", { provider })}>
      <button
        type="button"
        className="flex w-full items-center gap-1.5 rounded-md px-2 py-2 text-sm font-semibold hover:bg-accent"
        aria-expanded={expanded}
        onClick={() => setExpanded([key], !expanded)}
      >
        <ChevronRightIcon className={cn("size-3.5", expanded && "rotate-90")} />
        <span>{provider}</span>
        <InboxGroupBadge threadKeys={threadKeys} fallbackCount={projectCount} />
      </button>
      {expanded ? (
        <div className="ml-2 border-l border-sidebar-border pl-1">
          {children}
          {projectCount === 0 ? (
            <p className="px-3 py-2 text-xs text-muted-foreground">
              {uiText("No projects or conversation history")}
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

export function ProjectListSection({
  label,
  projects,
  children,
}: {
  label: string;
  projects: readonly SidebarProjectSnapshot[];
  children: React.ReactNode;
}) {
  const text = useUiText();
  return (
    <section className="mb-2" aria-label={label || undefined}>
      {label ? (
        <div
          className="px-2 pt-3 pb-1 text-2xs tracking-wider text-sidebar-muted-foreground"
          data-sidebar-cap=""
        >
          {label}
        </div>
      ) : null}
      {children}
      {projects.length === 0 ? (
        <p className="px-3 py-2 text-xs text-muted-foreground">{text("No projects yet")}</p>
      ) : null}
    </section>
  );
}

export function MoreProjectsSection({
  projects,
  routeThreadKey,
  children,
}: {
  projects: readonly SidebarProjectSnapshot[];
  routeThreadKey: string | null;
  children: React.ReactNode;
}) {
  const stored = useUiStateStore((state) => state.projectExpandedById[MORE_PROJECTS_EXPANSION_KEY]);
  const setExpanded = useUiStateStore((state) => state.setProjectExpanded);
  // A thread opened from search or a link must not hide inside a collapsed section.
  const holdsActiveThread =
    routeThreadKey !== null &&
    projects.some((project) => project.providerThreadKeys?.has(routeThreadKey));
  const expanded = stored ?? holdsActiveThread;
  return (
    <section className="mb-2" aria-label={uiText("More projects")}>
      <button
        type="button"
        className="flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium text-sidebar-muted-foreground hover:bg-accent"
        aria-expanded={expanded}
        onClick={() => setExpanded([MORE_PROJECTS_EXPANSION_KEY], !expanded)}
      >
        <ChevronRightIcon className={cn("size-3.5", expanded && "rotate-90")} />
        <span>{uiText("More projects ({count})", { count: projects.length })}</span>
      </button>
      {expanded ? children : null}
    </section>
  );
}

/**
 * One virtual row per category. Each row lists threads from any project; the underlying
 * projects, workspaces and thread ids are untouched.
 */
export function buildCategorySections(
  projects: readonly SidebarProjectSnapshot[],
  threads: readonly SidebarThreadSummary[],
  parentByKey: ReadonlyMap<string, SidebarThreadSummary>,
  overrides: Readonly<Record<string, string>>,
  settings: SidebarCategorySettings,
  categories: readonly ThreadCategory[],
  groups: readonly string[],
): CategorySection[] {
  const threadByKey = new Map(
    threads.map(
      (thread) =>
        [scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)), thread] as const,
    ),
  );
  const rootOf = (thread: SidebarThreadSummary) => {
    let root = thread;
    for (let depth = 0; depth < 8; depth++) {
      const parent = parentByKey.get(subtaskThreadKey(root));
      if (!parent) break;
      root = parent;
    }
    return root;
  };
  const buckets = new Map<
    string,
    {
      base: SidebarProjectSnapshot;
      keys: Set<string>;
      members: Map<string, SidebarProjectSnapshot["memberProjects"][number]>;
      refs: Map<string, SidebarProjectSnapshot["memberProjectRefs"][number]>;
    }
  >();
  const projectNameByThreadKey = new Map<string, string>();
  for (const project of projects)
    for (const key of project.providerThreadKeys ?? [])
      projectNameByThreadKey.set(key, project.displayName);
  for (const project of projects) {
    for (const key of project.providerThreadKeys ?? []) {
      const thread = threadByKey.get(key);
      if (!thread) continue;
      // Subtasks follow their root conversation, so a thread tree never splits.
      const root = rootOf(thread);
      const rootKey = scopedThreadKey(scopeThreadRef(root.environmentId, root.id));
      const category = resolveThreadCategory(
        overrides,
        rootKey,
        {
          title: root.title,
          projectName: projectNameByThreadKey.get(rootKey) ?? project.displayName,
        },
        settings,
        categories,
      );
      let bucket = buckets.get(category);
      if (!bucket) {
        bucket = { base: project, keys: new Set(), members: new Map(), refs: new Map() };
        buckets.set(category, bucket);
      }
      bucket.keys.add(key);
      for (const member of project.memberProjects)
        bucket.members.set(member.physicalProjectKey, member);
      for (const ref of project.memberProjectRefs) bucket.refs.set(JSON.stringify(ref), ref);
    }
  }
  return groups.flatMap((group) => {
    const rows = categories
      .filter((category) => (category.group ?? "") === group)
      .flatMap((category) => {
        const bucket = buckets.get(category.id);
        if (!bucket) return [];
        const projectKey = `${CATEGORY_PROJECT_KEY_PREFIX}${category.id}`;
        return [
          {
            ...bucket.base,
            projectKey,
            sourceProjectKey: projectKey,
            displayName: category.label,
            providerLabel: PROJECT_FIRST_LABEL,
            providerThreadKeys: bucket.keys,
            memberProjects: [...bucket.members.values()],
            memberProjectRefs: [...bucket.refs.values()],
            groupedProjectCount: bucket.members.size,
            pinned: false,
          } satisfies SidebarProjectSnapshot,
        ];
      });
    return rows.length ? [{ group, projects: rows }] : [];
  });
}
