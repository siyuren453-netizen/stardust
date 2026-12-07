import type { BotMascotAvatar } from "./orcaBotMascots.ts";

export const BOT_ITEM_STATUSES = [
  "needs_you",
  "in_progress",
  "waiting",
  "planned",
  "open",
  "closed",
  "done",
  "dismissed",
] as const;
export const BOT_ITEM_KINDS = ["task", "question", "proposal", "note"] as const;
export const MAX_BOT_AVATAR_BYTES = 5 * 1024 * 1024;
export type BotItemStatus = (typeof BOT_ITEM_STATUSES)[number];
export type BotItemKind = (typeof BOT_ITEM_KINDS)[number];
export const isBotItemTerminal = (status: BotItemStatus) =>
  status === "closed" || status === "done" || status === "dismissed";
export type BotAvatar = BotMascotAvatar | "custom";

export interface BotHomeMeta {
  readonly id: string;
  readonly threadId: string | null;
  readonly slug: string;
  readonly name: string;
  readonly avatar: BotAvatar;
  readonly templateId: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface BotSkillEntry {
  readonly name: string;
  readonly content: string;
}

export interface BotMemoryTopic {
  readonly topic: string;
  readonly content: string;
}

export interface BotItemComment {
  readonly id: string;
  readonly author: string;
  readonly kind: "comment" | "decision";
  readonly text: string;
  readonly createdAt: string;
}

export interface BotItem {
  readonly id: string;
  readonly status: BotItemStatus;
  readonly title: string;
  readonly kind?: BotItemKind;
  readonly options?: readonly string[];
  readonly dueAt?: string;
  readonly sourceUrl?: string;
  readonly details: string;
  readonly threadId: string | null;
  readonly assignee: string;
  readonly comments: readonly BotItemComment[];
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface BotScheduleDraft {
  readonly id: string;
  readonly when: string;
  readonly what: string;
  readonly rrule: string;
  readonly prompt: string;
  readonly enabled: false;
}

export interface BotHomeSummary extends BotHomeMeta {
  readonly description: string | null;
  readonly needsYouCount: number;
  readonly itemCounts: Readonly<Record<BotItemStatus, number>>;
}

export interface BotHomeSnapshot extends BotHomeSummary {
  readonly homeDir: string;
  readonly soul: string;
  readonly memory: string;
  readonly memoryTopics: readonly BotMemoryTopic[];
  readonly skills: readonly BotSkillEntry[];
  readonly schedules: readonly BotScheduleDraft[];
  readonly items: readonly BotItem[];
}

export type BotHomeContext = Pick<BotHomeSnapshot, "homeDir" | "soul" | "memory"> & {
  readonly skills: readonly Pick<BotSkillEntry, "name">[];
};

export interface BotImportCandidate {
  readonly agent: string;
  readonly name: string;
  readonly path: string;
  readonly absolutePath: string;
}

export interface BotImportSource {
  readonly app: "orca" | "openclaw" | "clawdbot" | "moltbot" | "hermes" | "custom";
  readonly home: string;
  readonly bots: readonly BotImportCandidate[];
}

export interface BotImportPreviewPlan {
  readonly sourcePath: string;
  readonly name: string;
  readonly comesOver: {
    readonly soul: boolean;
    readonly memoryFactCount: number;
    readonly memoryTopicCount: number;
    readonly skills: readonly string[];
    readonly schedules: readonly BotScheduleDraft[];
    readonly avatar: BotAvatar | null;
  };
  readonly staysBehind: {
    readonly sensitiveFiles: number;
    readonly redactedLines: number;
    readonly unsupportedConnectors: readonly string[];
  };
}

export type BotImportResult = BotHomeSnapshot;

export const BOT_RUN_TRIGGERS = [
  "schedule",
  "tidy",
  "look_around",
  "group",
  "delegated",
  "manual",
] as const;
export const BOT_RUN_OUTCOMES = ["completed", "failed", "cancelled"] as const;

export interface BotBackgroundRunRecord {
  readonly id: string;
  readonly botId: string;
  readonly trigger: (typeof BOT_RUN_TRIGGERS)[number];
  readonly title: string;
  readonly status: "running" | (typeof BOT_RUN_OUTCOMES)[number];
  readonly startedAt: string;
  readonly finishedAt: string | null;
  readonly summary: string | null;
  readonly threadId: string | null;
  readonly parentThreadId: string | null;
  readonly scheduleId: string | null;
  readonly error: string | null;
}

export interface BotRunTreeNode {
  readonly threadId: string;
  readonly parentThreadId: string | null;
  readonly title: string;
  readonly children: readonly BotRunTreeNode[];
}

export interface BotRunPage {
  readonly runs: readonly BotBackgroundRunRecord[];
  readonly tree: readonly BotRunTreeNode[];
  readonly nextOffset: number | null;
}

export function buildBotRunTree(
  entries: readonly Omit<BotRunTreeNode, "children">[],
  existing: readonly BotRunTreeNode[] = [],
) {
  const nodes = new Map<string, BotRunTreeNode & { children: BotRunTreeNode[] }>();
  for (const entry of entries) {
    if (!nodes.has(entry.threadId)) nodes.set(entry.threadId, { ...entry, children: [] });
  }
  const add = (entries: readonly BotRunTreeNode[]) => {
    for (const { children, ...entry } of entries) {
      if (!nodes.has(entry.threadId)) nodes.set(entry.threadId, { ...entry, children: [] });
      add(children);
    }
  };
  add(existing);
  const roots: BotRunTreeNode[] = [];
  for (const node of nodes.values()) {
    const parent = node.parentThreadId === null ? undefined : nodes.get(node.parentThreadId);
    const seen = new Set([node.threadId]);
    let ancestor = parent;
    while (ancestor && !seen.has(ancestor.threadId)) {
      seen.add(ancestor.threadId);
      ancestor = ancestor.parentThreadId === null ? undefined : nodes.get(ancestor.parentThreadId);
    }
    if (parent && !ancestor) parent.children.push(node);
    else roots.push(node);
  }
  return roots;
}

export interface BotHomeChange {
  readonly botId: string;
  readonly kind: "home" | "items" | "memory" | "soul" | "skills" | "avatar" | "runs" | "deleted";
}
