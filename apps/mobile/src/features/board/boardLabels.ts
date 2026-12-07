import { msg } from "gt-react-native";

import type {
  BoardBucket,
  BoardChildItem,
  BoardCounts,
  BoardItem,
  BoardRange,
  BoardRelationKind,
} from "../../custom/panoramicBoard";
import { m, type MessageResolver } from "../../i18n/messages";

export interface BoardTabFilters {
  readonly range: BoardRange;
  readonly bucket: BoardBucket;
  readonly environmentId: string | null;
  readonly projectKey: string | null;
  readonly query: string;
}

export const DEFAULT_BOARD_TAB_FILTERS: BoardTabFilters = {
  range: "all",
  bucket: "all",
  environmentId: null,
  projectKey: null,
  query: "",
};

const RANGE_OPTION_DEFS = [
  { value: "today" as const, label: msg("Today"), shortLabel: msg("Today") },
  { value: "7d" as const, label: msg("Last 7 days"), shortLabel: msg("7d") },
  { value: "30d" as const, label: msg("Last 30 days"), shortLabel: msg("30d") },
  { value: "all" as const, label: msg("All time"), shortLabel: msg("All") },
] as const;

export const RANGE_OPTIONS: readonly {
  readonly value: BoardRange;
  readonly label: string;
  readonly shortLabel: string;
}[] = RANGE_OPTION_DEFS.map((entry) => ({
  value: entry.value,
  get label() {
    return m(entry.label);
  },
  get shortLabel() {
    return m(entry.shortLabel);
  },
}));

export function resolveBoardRangeOption(
  range: BoardRange,
  resolve: MessageResolver = m,
): { readonly value: BoardRange; readonly label: string; readonly shortLabel: string } {
  const entry = RANGE_OPTION_DEFS.find((opt) => opt.value === range) ?? RANGE_OPTION_DEFS[3];
  return {
    value: entry.value,
    label: resolve(entry.label),
    shortLabel: resolve(entry.shortLabel),
  };
}

const RELATION_LABEL_MESSAGES: Readonly<Record<BoardRelationKind, string>> = {
  subagent: msg("Subagent"),
  delegated: msg("Delegated task"),
  side_chat: msg("Side chat"),
  workflow_step: msg("Workflow step"),
  assistant_conversation: msg("Assistant chat"),
};

export const RELATION_LABELS: Readonly<Record<BoardRelationKind, string>> = {
  get subagent() {
    return m(RELATION_LABEL_MESSAGES.subagent);
  },
  get delegated() {
    return m(RELATION_LABEL_MESSAGES.delegated);
  },
  get side_chat() {
    return m(RELATION_LABEL_MESSAGES.side_chat);
  },
  get workflow_step() {
    return m(RELATION_LABEL_MESSAGES.workflow_step);
  },
  get assistant_conversation() {
    return m(RELATION_LABEL_MESSAGES.assistant_conversation);
  },
};

export type BoardTileTone = "warn" | "live" | "error" | "done";

export interface BoardKpiTile {
  readonly bucket: Exclude<BoardBucket, "all">;
  readonly label: string;
  readonly count: number;
  readonly totalCount?: number | undefined;
  readonly tone: BoardTileTone;
  readonly subtitle: string;
  readonly badge?: string | undefined;
}

export function selectBoardKpiTiles(
  input: {
    readonly counts: BoardCounts;
    readonly totalActiveSubagents: number;
    readonly rangeShortLabel: string;
  },
  resolve: MessageResolver = m,
): readonly [BoardKpiTile, BoardKpiTile, BoardKpiTile, BoardKpiTile] {
  const { counts, totalActiveSubagents, rangeShortLabel } = input;
  return [
    {
      bucket: "needs_you",
      label: resolve(msg("Needs attention")),
      count: counts.needsYou,
      tone: "warn",
      subtitle: counts.needsYou > 0 ? resolve(msg("Waiting on you")) : resolve(msg("All clear")),
    },
    {
      bucket: "running",
      label: resolve(msg("Running")),
      count: counts.running,
      tone: "live",
      subtitle:
        totalActiveSubagents > 0
          ? resolve(
              msg(
                "Includes {count, plural, one {{count} active subtask} other {{count} active subtasks}}",
                { count: totalActiveSubagents },
              ),
            )
          : counts.running > 0
            ? resolve(msg("In progress"))
            : resolve(msg("Idle")),
    },
    {
      bucket: "error",
      label: resolve(msg("Errors", { $context: "board KPI tile" })),
      count: counts.error,
      tone: "error",
      subtitle: counts.error > 0 ? resolve(msg("Needs review")) : resolve(msg("Healthy")),
    },
    {
      bucket: "done",
      label: resolve(msg("Completed")),
      count: counts.done,
      totalCount: counts.total,
      tone: "done",
      badge: rangeShortLabel,
      subtitle: resolve(msg("{count} total", { count: counts.total })),
    },
  ];
}

export function formatBoardMetaLine(input: {
  readonly item: BoardItem;
  readonly hostLabel?: string | null | undefined;
  readonly showHost?: boolean | undefined;
}): string {
  const { item, hostLabel, showHost } = input;
  const parts: string[] = [item.projectName];
  if (item.modelLabel) parts.push(item.modelLabel);
  const branch = item.thread.branch?.trim();
  if (branch) parts.push(branch);
  if (showHost && hostLabel?.trim()) {
    parts.push(hostLabel.trim());
  }
  return parts.join(" · ");
}

export function formatBoardSubtaskProgress(
  item: BoardItem,
  resolve: MessageResolver = m,
): {
  readonly total: number;
  readonly done: number;
  readonly running: number;
  readonly needsYou: number;
  readonly error: number;
  readonly summaryText: string;
} | null {
  const total = item.childItems.length;
  if (total === 0) return null;
  const running = item.activeChildren;
  const needsYou = item.needsYouChildren;
  const error = item.errorChildren;
  const done = Math.max(0, total - running - needsYou - error);
  const parts: string[] = [resolve(msg("Subtasks {done}/{total}", { done, total }))];
  if (running > 0) parts.push(resolve(msg("{count} running", { count: running })));
  if (needsYou > 0) {
    const firstNeedsYou = item.childItems.find((child) => child.status === "needs_you");
    if (needsYou === 1 && firstNeedsYou) {
      parts.push(resolve(msg("1 {status}", { status: firstNeedsYou.statusLabel })));
    } else {
      parts.push(resolve(msg("{count} waiting", { count: needsYou })));
    }
  }
  if (error > 0) parts.push(resolve(msg("{count} failed", { count: error })));
  if (running === 0 && needsYou === 0 && error === 0) {
    parts.push(resolve(msg("All done")));
  }
  return {
    total,
    done,
    running,
    needsYou,
    error,
    summaryText: parts.join(" · "),
  };
}

type ChildSourceBrand =
  | "Claude"
  | "Gemini"
  | "Codex"
  | "Devin"
  | "Cursor"
  | "Grok"
  | "OpenCode"
  | "Kiro";

const CHILD_SOURCE_BRAND_RULES: ReadonlyArray<{
  readonly keywords: readonly string[];
  readonly brand: ChildSourceBrand;
}> = [
  { keywords: ["claude"], brand: "Claude" },
  { keywords: ["gemini", "antigravity"], brand: "Gemini" },
  { keywords: ["codex", "gpt", "openai"], brand: "Codex" },
  { keywords: ["devin"], brand: "Devin" },
  { keywords: ["cursor"], brand: "Cursor" },
  { keywords: ["grok"], brand: "Grok" },
  { keywords: ["opencode"], brand: "OpenCode" },
  { keywords: ["kiro"], brand: "Kiro" },
];

export function formatBoardChildSourceLabel(
  child: BoardChildItem,
  resolve: MessageResolver = m,
): string {
  const candidates = [
    child.modelLabel,
    child.thread.runtime?.providerName,
    String(child.thread.providerInstanceId ?? ""),
  ]
    .filter((value): value is string => typeof value === "string" && value.trim().length > 0)
    .map((value) => value.trim());

  for (const candidate of candidates) {
    const lower = candidate.toLowerCase();
    const matched = CHILD_SOURCE_BRAND_RULES.find((rule) =>
      rule.keywords.some((keyword) => lower.includes(keyword)),
    );
    if (matched) return matched.brand;
  }

  const providerName = child.thread.runtime?.providerName?.trim();
  if (providerName) return providerName;
  if (child.modelLabel) return child.modelLabel;
  return resolve(RELATION_LABEL_MESSAGES[child.relation]);
}

export function resolveBoardTreeProjectHeaderLabel(input: {
  readonly item: Pick<BoardItem, "projectKey" | "projectName" | "isScratchProject" | "thread">;
  readonly allItems: ReadonlyArray<
    Pick<BoardItem, "projectKey" | "projectName" | "isScratchProject" | "thread">
  >;
  readonly environmentLabelById: ReadonlyMap<string, string>;
  readonly projectNameByKey?: ReadonlyMap<string, string> | undefined;
  readonly resolve?: MessageResolver | undefined;
}): string {
  const resolve = input.resolve ?? m;
  const { item, allItems, environmentLabelById } = input;
  const hostLabel = environmentLabelById.get(String(item.thread.environmentId))?.trim() ?? "";

  if (item.isScratchProject) {
    const noProjectLabel = resolve(msg("No project"));
    const scratchKeys = new Set(
      allItems
        .filter((candidate) => candidate.isScratchProject)
        .map((candidate) => candidate.projectKey),
    );
    return scratchKeys.size > 1 && hostLabel.length > 0
      ? `${noProjectLabel} · ${hostLabel}`
      : noProjectLabel;
  }

  const mappedOptionName = input.projectNameByKey?.get(item.projectKey)?.trim();
  if (mappedOptionName && mappedOptionName.length > 0) {
    return mappedOptionName;
  }

  const matchingKeys = new Set(
    allItems
      .filter(
        (candidate) => !candidate.isScratchProject && candidate.projectName === item.projectName,
      )
      .map((candidate) => candidate.projectKey),
  );
  return matchingKeys.size > 1 && hostLabel.length > 0
    ? `${item.projectName} · ${hostLabel}`
    : item.projectName;
}

export function resolveBoardTaskPreview(item: BoardItem): string | null {
  const goalObjective = item.thread.goal?.objective?.replace(/\s+/g, " ").trim() ?? "";
  if (item.status === "running" && goalObjective.length > 0) {
    return goalObjective;
  }
  const replyText = item.thread.assistantReply?.text?.replace(/\s+/g, " ").trim() ?? "";
  if (replyText.length > 0) {
    return replyText;
  }
  return goalObjective.length > 0 ? goalObjective : null;
}

export function hasBoardFiltersActive(filters: BoardTabFilters): boolean {
  return (
    filters.bucket !== "all" ||
    filters.range !== "all" ||
    filters.environmentId !== null ||
    filters.projectKey !== null ||
    filters.query.trim().length > 0
  );
}

export function describeActiveBoardFilters(
  input: {
    readonly filters: BoardTabFilters;
    readonly environmentLabelById: ReadonlyMap<string, string>;
    readonly projectNameByKey: ReadonlyMap<string, string>;
  },
  resolve: MessageResolver = m,
): readonly string[] {
  const { filters } = input;
  const labels: string[] = [];
  if (filters.bucket !== "all") {
    const bucketText =
      filters.bucket === "needs_you"
        ? resolve(msg("Needs attention"))
        : filters.bucket === "running"
          ? resolve(msg("Running"))
          : filters.bucket === "error"
            ? resolve(msg("Errors", { $context: "board KPI tile" }))
            : resolve(msg("Completed"));
    labels.push(resolve(msg("Status: {value}", { value: bucketText })));
  }
  if (filters.range !== "all") {
    const rangeLabel = resolveBoardRangeOption(filters.range, resolve).label;
    labels.push(resolve(msg("Time: {value}", { value: rangeLabel })));
  }
  if (filters.environmentId !== null) {
    const hostName = input.environmentLabelById.get(filters.environmentId) ?? filters.environmentId;
    labels.push(resolve(msg("Host: {value}", { value: hostName })));
  }
  if (filters.projectKey !== null) {
    const projectName =
      input.projectNameByKey.get(filters.projectKey) ?? resolve(msg("Selected project"));
    labels.push(resolve(msg("Project: {value}", { value: projectName })));
  }
  if (filters.query.trim().length > 0) {
    labels.push(resolve(msg('Query: "{value}"', { value: filters.query.trim() })));
  }
  return labels;
}

export function shouldShowProjectFilterRow(
  projectOptionCount: number,
  selectedProjectKey: string | null,
  hostCount = 1,
): boolean {
  return hostCount > 1 || projectOptionCount > 1 || selectedProjectKey !== null;
}

export function buildBoardSnoozePresets(
  nowMs: number,
  resolve: MessageResolver = m,
): readonly {
  readonly id: string;
  readonly label: string;
  readonly untilIso: string;
}[] {
  const tomorrowNine = new Date(nowMs);
  tomorrowNine.setDate(tomorrowNine.getDate() + 1);
  tomorrowNine.setHours(9, 0, 0, 0);
  return [
    {
      id: "snooze:1h",
      label: resolve(msg("In 1 hour")),
      untilIso: new Date(nowMs + 60 * 60_000).toISOString(),
    },
    {
      id: "snooze:3h",
      label: resolve(msg("In 3 hours")),
      untilIso: new Date(nowMs + 3 * 60 * 60_000).toISOString(),
    },
    {
      id: "snooze:tomorrow",
      label: resolve(msg("Tomorrow 9:00 AM")),
      untilIso: tomorrowNine.toISOString(),
    },
  ];
}
