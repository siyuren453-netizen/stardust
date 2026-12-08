import {
  scopeThreadShell,
  type EnvironmentProject,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import type { ArchivedSnapshotEntry } from "@t3tools/client-runtime/state/threads";
import {
  resolveThreadActivityTimestamp,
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

export function resolveHomeGlimmerHeroSubtitle<
  TThread extends Pick<EnvironmentThreadShell, "environmentId" | "projectId">,
>(input: {
  readonly thread: TThread;
  readonly project?: HomeProjectLike | null | undefined;
  readonly getProjectLabel?: ((thread: TThread) => string | null) | undefined;
  readonly environmentLabelById?:
    | ReadonlyMap<string, string>
    | Readonly<Record<string, string>>
    | null
    | undefined;
  readonly hasMultipleEnvironments?: boolean | undefined;
  readonly resolve?: MessageResolver | undefined;
}): string {
  const resolve = input.resolve ?? m;
  const customLabel = input.getProjectLabel?.(input.thread)?.trim() ?? "";
  const projectLabel =
    customLabel.length > 0 ? customLabel : resolveHomeProjectLabel(input.project, resolve);
  const environmentLabel = input.hasMultipleEnvironments
    ? readEnvironmentLabel(input.environmentLabelById, String(input.thread.environmentId))
    : null;
  return environmentLabel ? `${projectLabel} · ${environmentLabel}` : projectLabel;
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

  return filtered.map((entry, index): ThreadListV2ListItem => {
    const groupPosition = resolveHomeRowGroupPosition(filtered, index);
    if (entry.type === "v2-pending") {
      const next = filtered[index + 1];
      const showTrailingDivider =
        (next?.type === "v2-pending" && !next.showPendingDivider) ||
        (next?.type === "v2-thread" && next.item.variant === "card");
      return showTrailingDivider === entry.showTrailingDivider &&
        groupPosition === entry.groupPosition
        ? entry
        : { ...entry, showTrailingDivider, groupPosition };
    }
    if (entry.type !== "v2-thread") return entry;
    const next = filtered[index + 1];
    const showTrailingDivider =
      entry.item.variant === "card" &&
      next?.type === "v2-thread" &&
      next.item.variant === "card" &&
      next.showActiveDivider !== true;
    const needsUnreadTimeLabel =
      input.isRainyWindow &&
      entry.item.variant === "card" &&
      entry.timeLabel === "" &&
      entry.item.wokeAt === null &&
      resolveThreadListV2RowStatus(entry.item.thread) === "ready" &&
      threadHasUnseenCompletion(entry.item.thread);
    const timeLabel = needsUnreadTimeLabel
      ? relativeTime(
          resolveThreadActivityTimestamp(entry.item.thread) ?? entry.item.thread.createdAt,
          Number.isFinite(input.nowMs) ? input.nowMs : undefined,
          keepMarked,
        )
      : entry.timeLabel;
    if (
      showTrailingDivider === entry.showTrailingDivider &&
      timeLabel === entry.timeLabel &&
      groupPosition === entry.groupPosition
    ) {
      return entry;
    }
    return { ...entry, showTrailingDivider, timeLabel, groupPosition };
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

export function resolveCompactQuotaShortCode(item: CompactHomeQuotaRingLike): string {
  if (item.kind === "claude") return "C";
  if (item.kind === "codex") return "X";
  if (item.kind === "gemini") return "G";
  const trimmed = item.label.trim();
  return trimmed.length > 0 ? trimmed.slice(0, 1).toUpperCase() : "?";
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

export function resolveHomeHeroPreviewText(
  thread: Pick<EnvironmentThreadShell, "assistantReply">,
): string | null {
  const raw = thread.assistantReply?.text?.trim() ?? "";
  if (raw.length === 0) return null;
  const paragraphs = raw
    .replace(/```[\s\S]*?```/g, "")
    .split(/\r?\n[^\S\r\n]*\r?\n/)
    .map((part) =>
      part
        .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
        .replace(/^[ \t]*(?:#{1,6}|[-*+•]|\d+[.)]|\d+、|>)[ \t]+/gm, "")
        .replace(/`+|\*\*|~~/g, "")
        .replace(/(^|[^\w*])[*_]([^*_\n]+)[*_](?![\w*])/g, "$1$2")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter((part) => part.length > 0);
  return paragraphs.at(-1) ?? null;
}

export function formatHomeHeroElapsed(elapsedMs: number): string {
  const totalSeconds = Number.isFinite(elapsedMs) ? Math.max(0, Math.floor(elapsedMs / 1000)) : 0;
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (value: number) => String(value).padStart(2, "0");
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${pad(minutes)}:${pad(seconds)}`;
}

export type HomeRowGroupPosition = "solo" | "first" | "middle" | "last";

function rowGroupFamily(item: ThreadListV2ListItem | undefined): "card" | "slim" | null {
  if (!item) return null;
  if (item.type === "v2-pending") return "card";
  if (item.type === "v2-thread") return item.item.variant;
  return null;
}

function startsNewRowGroup(item: ThreadListV2ListItem | undefined): boolean {
  return item?.type === "v2-thread" && item.showActiveDivider === true;
}

export function resolveHomeRowGroupPosition(
  items: ReadonlyArray<ThreadListV2ListItem>,
  index: number,
): HomeRowGroupPosition | undefined {
  const current = items[index];
  const family = rowGroupFamily(current);
  if (family === null) return undefined;
  const previous = index > 0 ? items[index - 1] : undefined;
  const next = items[index + 1];
  const connectsPrevious = !startsNewRowGroup(current) && rowGroupFamily(previous) === family;
  const connectsNext = !startsNewRowGroup(next) && rowGroupFamily(next) === family;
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
