import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { resolveThreadActivityTimestamp } from "@t3tools/client-runtime/state/thread-sort";
import { msg } from "gt-react-native";

import { keepMarked, m, type MessageResolver } from "../../i18n/messages";
import { getGlimmerDepthTokens } from "../../lib/glimmerDepthSurface";
import type { MobileThemeAppearance, MobileThemeVariables } from "../../lib/mobileTheme";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { relativeTime } from "../../lib/time";
import {
  resolveThreadListV2RowStatus,
  threadHasUnseenCompletion,
  type ThreadListV2ListItem,
} from "../threads/threadListV2";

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
    if (entry.type === "v2-pending") {
      const next = filtered[index + 1];
      const showTrailingDivider =
        (next?.type === "v2-pending" && !next.showPendingDivider) ||
        (next?.type === "v2-thread" && next.item.variant === "card");
      return showTrailingDivider === entry.showTrailingDivider
        ? entry
        : { ...entry, showTrailingDivider };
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
    if (showTrailingDivider === entry.showTrailingDivider && timeLabel === entry.timeLabel) {
      return entry;
    }
    return { ...entry, showTrailingDivider, timeLabel };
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
