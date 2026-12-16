import {
  scopeThreadShell,
  type EnvironmentProject,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import type { ArchivedSnapshotEntry } from "@t3tools/client-runtime/state/threads";
import {
  resolveThreadActivityTimestamp,
  resolveSettledThreadTimestamp,
  toSortableTimestamp,
} from "@t3tools/client-runtime/state/thread-sort";
import {
  isListedThreadLineage,
  type EnvironmentId,
  type ProjectId,
  type ThreadId,
} from "@t3tools/contracts";
import { msg } from "gt-react-native";

import { keepMarked, m, type MessageResolver } from "../../i18n/messages";
import { getGlimmerDepthTokens } from "../../lib/glimmerDepthSurface";
import type { MobileThemeAppearance, MobileThemeVariables } from "../../lib/mobileTheme";
import { scopedProjectKey, scopedThreadKey } from "../../lib/scopedEntities";
import { relativeTime } from "../../lib/time";
import {
  resolveThreadListV2RowStatus,
  threadHasUnseenCompletion,
  type ThreadListV2ListItem,
} from "../threads/threadListV2";
import { isAssistantOwnedThread } from "./homeThreadList";

export type HomeProjectLike = {
  readonly title: string;
  readonly isScratch?: boolean | null | undefined;
};

export function isHomeNoProject(project: HomeProjectLike | null | undefined): boolean {
  if (!project || project.isScratch === true) return true;
  const trimmed = project.title.trim();
  return trimmed.length === 0 || trimmed.toLowerCase() === "no project";
}

export function resolveHomeProjectLabel(
  project: HomeProjectLike | null | undefined,
  resolve: MessageResolver = m,
): string {
  if (isHomeNoProject(project)) {
    return resolve(msg("No project"));
  }
  return project!.title.trim();
}

export function formatHomeProjectMachineLabel(
  project: string,
  machine: string | null | undefined,
): string {
  const label = machine?.trim();
  return label && !project.includes("·") ? `${project} · ${label}` : project;
}

function readEnvironmentLabel(
  environmentLabelById:
    | ReadonlyMap<string, string>
    | Readonly<Record<string, string>>
    | null
    | undefined,
  environmentId: string,
): string | null {
  if (!environmentLabelById) return null;
  const raw =
    environmentLabelById instanceof Map
      ? environmentLabelById.get(environmentId)
      : (environmentLabelById as Readonly<Record<string, string>>)[environmentId];
  const trimmed = raw?.trim() ?? "";
  return trimmed.length > 0 ? trimmed : null;
}

function homeRecentActivityTimestamp(thread: EnvironmentThreadShell): string {
  return resolveThreadActivityTimestamp(thread) ?? thread.createdAt;
}

export function buildHomeDisplayListItems(input: {
  readonly items: ReadonlyArray<ThreadListV2ListItem>;
  readonly heroThreadKeys: ReadonlySet<string>;
  readonly showGlimmerHero: boolean;
  readonly isRainyWindow: boolean;
  readonly nowMs: number;
}): ReadonlyArray<ThreadListV2ListItem> {
  const filtered = input.items.filter((entry) => {
    if (input.showGlimmerHero && entry.type === "v2-working-shelf") {
      return false;
    }
    if (
      input.heroThreadKeys.size > 0 &&
      entry.type === "v2-thread" &&
      input.heroThreadKeys.has(
        scopedThreadKey(entry.item.thread.environmentId, entry.item.thread.id),
      )
    ) {
      return false;
    }
    return true;
  });

  const recent = input.showGlimmerHero
    ? filtered
        .flatMap((entry) =>
          entry.type === "v2-thread" && entry.item.variant === "card" && !entry.item.pinned
            ? [
                {
                  entry,
                  time:
                    toSortableTimestamp(homeRecentActivityTimestamp(entry.item.thread)) ??
                    Number.NEGATIVE_INFINITY,
                },
              ]
            : [],
        )
        .sort((left, right) => right.time - left.time)
    : [];
  let recentIndex = 0;
  const ordered =
    recent.length > 1
      ? filtered.map((entry) =>
          entry.type === "v2-thread" && entry.item.variant === "card" && !entry.item.pinned
            ? recent[recentIndex++]!.entry
            : entry,
        )
      : filtered;

  // Use calendar boundaries rather than 24-hour intervals across daylight-saving changes.
  const midnight = new Date(input.nowMs);
  const today = midnight.setHours(0, 0, 0, 0);
  const yesterday = midnight.setDate(midnight.getDate() - 1);
  const days = input.showGlimmerHero
    ? ordered.map((entry) => {
        if (entry.type !== "v2-thread" || entry.item.pinned || entry.item.snoozed) return undefined;
        const { thread, variant } = entry.item;
        const timestamp = Date.parse(
          variant === "slim"
            ? (resolveSettledThreadTimestamp(thread) ?? thread.createdAt)
            : homeRecentActivityTimestamp(thread),
        );
        return timestamp >= today ? "today" : timestamp >= yesterday ? "yesterday" : "earlier";
      })
    : [];

  return ordered.map((entry, index): ThreadListV2ListItem => {
    const groupPosition = resolveHomeRowGroupPosition(ordered, index, days);
    if (entry.type === "v2-pending") {
      const showTrailingDivider = groupPosition === "first" || groupPosition === "middle";
      return showTrailingDivider === entry.showTrailingDivider &&
        groupPosition === entry.groupPosition
        ? entry
        : { ...entry, showTrailingDivider, groupPosition };
    }
    if (entry.type !== "v2-thread") return entry;
    const startsAfterPending = ordered[index - 1]?.type === "v2-pending";
    const dayHeading =
      groupPosition === "solo" || groupPosition === "first" ? days[index] : undefined;
    const showTrailingDivider = groupPosition === "first" || groupPosition === "middle";
    const needsUnreadTimeLabel =
      input.isRainyWindow &&
      entry.item.variant === "card" &&
      entry.timeLabel === "" &&
      entry.item.wokeAt === null &&
      resolveThreadListV2RowStatus(entry.item.thread) === "ready" &&
      threadHasUnseenCompletion(entry.item.thread);
    const hasRecentTimeLabel = input.showGlimmerHero && entry.item.variant === "card";
    const timeLabel =
      needsUnreadTimeLabel || hasRecentTimeLabel
        ? relativeTime(
            homeRecentActivityTimestamp(entry.item.thread),
            Number.isFinite(input.nowMs) ? input.nowMs : undefined,
            keepMarked,
          )
        : entry.timeLabel;
    if (
      !startsAfterPending &&
      dayHeading === entry.dayHeading &&
      showTrailingDivider === entry.showTrailingDivider &&
      timeLabel === entry.timeLabel &&
      groupPosition === entry.groupPosition
    ) {
      return entry;
    }
    return {
      ...entry,
      ...(startsAfterPending ? { showActiveDivider: true } : {}),
      dayHeading,
      showTrailingDivider,
      timeLabel,
      groupPosition,
    };
  });
}

export interface HomeQuotaThemeColors {
  readonly accent: string;
  readonly ok: string;
  readonly warn: string;
  readonly bad: string;
  readonly t1: string;
  readonly t2: string;
  readonly t3: string;
  readonly mutedDot: string;
}

export function resolveHomeQuotaThemeColors(input: {
  readonly appearance: MobileThemeAppearance;
  readonly isRainyWindow: boolean;
  readonly themeVariables?: MobileThemeVariables | undefined;
}): HomeQuotaThemeColors {
  if (input.isRainyWindow || !input.themeVariables) {
    const tokens = getGlimmerDepthTokens(input.appearance);
    return {
      accent: tokens.accent,
      ok: tokens.ok,
      warn: tokens.warn,
      bad: tokens.bad,
      t1: tokens.t1,
      t2: tokens.t2,
      t3: tokens.t3,
      mutedDot: tokens.isDark ? "rgba(255, 255, 255, 0.14)" : "rgba(15, 23, 36, 0.14)",
    };
  }
  return {
    accent: input.themeVariables["--color-primary"],
    ok: input.appearance === "dark" ? "#34D399" : "#059669",
    warn: input.themeVariables["--color-warning-foreground"],
    bad: input.themeVariables["--color-danger-foreground"],
    t1: input.themeVariables["--color-foreground"],
    t2: input.themeVariables["--color-foreground-secondary"],
    t3: input.themeVariables["--color-foreground-muted"],
    mutedDot: input.themeVariables["--color-border"],
  };
}

export interface CompactHomeQuotaRingLike {
  readonly id: string;
  readonly kind?: "claude" | "codex" | "gemini" | "other";
  readonly label: string;
  readonly percent: number | null;
}

const COMPACT_QUOTA_ALERT_THRESHOLD = 25;

export function selectCompactHomeQuotaRing<T extends CompactHomeQuotaRingLike>(
  rings: ReadonlyArray<T>,
): { readonly ring: T; readonly isAlert: boolean } | null {
  const valid = rings.filter(
    (item): item is T & { readonly percent: number } => item.percent !== null,
  );
  if (valid.length === 0) return null;
  const sortedByPercent = [...valid].sort((left, right) => left.percent - right.percent);
  const lowest = sortedByPercent[0]!;
  return {
    ring: lowest,
    isAlert: lowest.percent <= COMPACT_QUOTA_ALERT_THRESHOLD,
  };
}

export type HomeRowGroupPosition = "solo" | "first" | "middle" | "last";

function rowGroupFamily(
  item: ThreadListV2ListItem | undefined,
): "pending" | "card" | "slim" | null {
  if (!item) return null;
  if (item.type === "v2-pending") return "pending";
  if (item.type === "v2-thread") return item.item.variant;
  return null;
}

function startsNewRowGroup(item: ThreadListV2ListItem | undefined): boolean {
  return item?.type === "v2-pending"
    ? item.showPendingDivider
    : item?.type === "v2-thread" && item.showActiveDivider === true;
}

export function resolveHomeRowGroupPosition(
  items: ReadonlyArray<ThreadListV2ListItem>,
  index: number,
  days: readonly (string | undefined)[] = [],
): HomeRowGroupPosition | undefined {
  const current = items[index];
  const family = rowGroupFamily(current);
  if (family === null) return undefined;
  const previous = index > 0 ? items[index - 1] : undefined;
  const next = items[index + 1];
  const connectsPrevious =
    days[index - 1] === days[index] &&
    !startsNewRowGroup(current) &&
    rowGroupFamily(previous) === family;
  const connectsNext =
    days[index + 1] === days[index] && !startsNewRowGroup(next) && rowGroupFamily(next) === family;
  if (connectsPrevious && connectsNext) return "middle";
  if (connectsPrevious) return "last";
  if (connectsNext) return "first";
  return "solo";
}

export interface HomeFallbackArchivedThread {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly projectId: ProjectId;
  readonly title: string;
  readonly projectLabel: string;
  readonly environmentLabel: string | null;
  readonly timestamp: string;
}

export function selectHomeFallbackArchivedThreads(input: {
  readonly snapshots: ReadonlyArray<ArchivedSnapshotEntry>;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly environmentId: EnvironmentId | null;
  readonly projectRefs?: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly projectId: ProjectId;
  }> | null;
  readonly excludedThreadKeys?: ReadonlySet<string>;
  readonly environmentLabelById?:
    | ReadonlyMap<string, string>
    | Readonly<Record<string, string>>
    | null;
  readonly hasMultipleEnvironments?: boolean;
  readonly limit?: number;
  readonly resolve?: MessageResolver;
}): ReadonlyArray<HomeFallbackArchivedThread> {
  const resolve = input.resolve ?? m;
  const limit = input.limit ?? 5;
  const projectByKey = new Map<string, HomeProjectLike>();
  for (const project of input.projects) {
    projectByKey.set(scopedProjectKey(project.environmentId, project.id), project);
  }
  const allowedProjectKeys = input.projectRefs
    ? new Set(input.projectRefs.map((ref) => scopedProjectKey(ref.environmentId, ref.projectId)))
    : null;
  const seen = new Set<string>();
  const candidates: Array<HomeFallbackArchivedThread & { readonly sortMs: number }> = [];

  for (const entry of input.snapshots) {
    if (input.environmentId !== null && entry.environmentId !== input.environmentId) continue;
    for (const project of entry.snapshot.projects) {
      const key = scopedProjectKey(entry.environmentId, project.id);
      if (!projectByKey.has(key)) projectByKey.set(key, project);
    }
    for (const rawThread of entry.snapshot.threads) {
      const thread = scopeThreadShell(entry.environmentId, rawThread);
      if (!isListedThreadLineage(thread.lineage)) continue;
      if (isAssistantOwnedThread(thread)) continue;
      const key = scopedThreadKey(entry.environmentId, thread.id);
      if (seen.has(key) || input.excludedThreadKeys?.has(key)) continue;
      if (
        allowedProjectKeys !== null &&
        !allowedProjectKeys.has(scopedProjectKey(entry.environmentId, thread.projectId))
      ) {
        continue;
      }
      seen.add(key);
      const project = projectByKey.get(scopedProjectKey(entry.environmentId, thread.projectId));
      const timestamp = thread.archivedAt ?? thread.updatedAt ?? thread.createdAt;
      candidates.push({
        environmentId: entry.environmentId,
        threadId: thread.id,
        projectId: thread.projectId,
        title: thread.title,
        projectLabel: resolveHomeProjectLabel(project, resolve),
        environmentLabel: input.hasMultipleEnvironments
          ? readEnvironmentLabel(input.environmentLabelById, String(entry.environmentId))
          : null,
        timestamp,
        sortMs: toSortableTimestamp(timestamp) ?? Number.NEGATIVE_INFINITY,
      });
    }
  }

  candidates.sort((left, right) => {
    if (right.sortMs !== left.sortMs) return right.sortMs - left.sortMs;
    return String(left.threadId).localeCompare(String(right.threadId));
  });
  return candidates.slice(0, limit).map(({ sortMs: _sortMs, ...item }) => item);
}
