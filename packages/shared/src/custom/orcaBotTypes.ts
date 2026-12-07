import type { BotMascotAvatar } from "./orcaBotMascots.ts";

export const BOT_ITEM_STATUSES = [
  "needs_you",
  "in_progress",
  "waiting",
  "planned",
  "closed",
] as const;
export const MAX_BOT_AVATAR_BYTES = 5 * 1024 * 1024;
export type BotItemStatus = (typeof BOT_ITEM_STATUSES)[number];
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

export interface BotHomeChange {
  readonly botId: string;
  readonly kind: "home" | "items" | "memory" | "soul" | "skills" | "avatar" | "deleted";
}
