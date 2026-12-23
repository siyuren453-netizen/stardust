import { displayThreadTitle } from "@t3tools/client-runtime/operations";
import { m } from "../i18n/messages";
import { formatMobileModelDisplayName } from "../lib/modelOptions";
import { latestAssistantReplyText } from "@t3tools/shared/markdownPlainText";
import {
  ThreadId,
  type AssistantPreset,
  type AssistantProfile,
  type EnvironmentId,
  type ScopedThreadRef,
} from "@t3tools/contracts";

type AssistantIdentity = Pick<AssistantProfile, "kind" | "preset"> & {
  readonly avatarPreset?: AssistantPreset;
  readonly allowDelegation?: boolean;
};

export function assistantAvatarPreset(profile: AssistantIdentity | undefined) {
  return profile?.avatarPreset ?? (profile?.kind === "butler" ? "butler" : profile?.preset);
}

export function assistantAllowsDelegation(profile: AssistantIdentity | undefined) {
  return profile !== undefined && profile.allowDelegation !== false;
}

export const ALL_ASSISTANT_PRESETS = [
  "butler",
  "development",
  "slides",
  "writing",
  "intelligence",
  "research",
  "design",
] as const satisfies ReadonlyArray<AssistantPreset>;

export const SPECIALIST_PRESETS = [
  "development",
  "slides",
  "writing",
  "intelligence",
  "research",
  "design",
] as const satisfies ReadonlyArray<AssistantPreset>;

export const ASSISTANT_FILTERS = ["all", "assistants", "delegated"] as const;
export type AssistantFilter = (typeof ASSISTANT_FILTERS)[number];

export const ASSISTANT_FILTER_LABELS: Readonly<Record<AssistantFilter, string>> = {
  all: "全部",
  assistants: "专长助手",
  delegated: "交办任务",
};

export type AssistantMood = "idle" | "working" | "waiting" | "unread" | "happy" | "error";

export type AssistantShapeId =
  | "squircle"
  | "star"
  | "hex"
  | "clover"
  | "teardrop"
  | "capsule"
  | "cloud"
  | "blob";

export type AssistantPaletteId =
  | "violet"
  | "amber"
  | "emerald"
  | "sky"
  | "rose"
  | "indigo"
  | "teal"
  | "coral";

export interface AssistantShapeSpec {
  readonly id: AssistantShapeId;
  readonly path: string;
  readonly tiltDeg: number;
  readonly eyeShiftY: number;
  readonly eyeGap: number;
  readonly eyeHeight: number;
}

export interface AssistantPaletteSpec {
  readonly id: AssistantPaletteId;
  readonly light: readonly [from: string, to: string];
  readonly dark: readonly [from: string, to: string];
}

export interface AssistantVisualSpec {
  readonly shape: AssistantShapeSpec;
  readonly palette: AssistantPaletteSpec;
}

export const ASSISTANT_BOT_SHAPES: Readonly<Record<AssistantShapeId, AssistantShapeSpec>> = {
  squircle: {
    id: "squircle",
    path: "M20 3.5 C31.4 3.5 36.5 8.6 36.5 20 C36.5 31.4 31.4 36.5 20 36.5 C8.6 36.5 3.5 31.4 3.5 20 C3.5 8.6 8.6 3.5 20 3.5 Z",
    tiltDeg: -8,
    eyeShiftY: 0,
    eyeGap: 4.5,
    eyeHeight: 9.2,
  },
  star: {
    id: "star",
    path: "M20 2.8 C23.8 2.8 25.4 9.5 28.6 11.4 C31.8 13.3 37.2 16.2 37.2 20 C37.2 23.8 31.8 26.7 28.6 28.6 C25.4 30.5 23.8 37.2 20 37.2 C16.2 37.2 14.6 30.5 11.4 28.6 C8.2 26.7 2.8 23.8 2.8 20 C2.8 16.2 8.2 13.3 11.4 11.4 C14.6 9.5 16.2 2.8 20 2.8 Z",
    tiltDeg: -5,
    eyeShiftY: 0,
    eyeGap: 4.0,
    eyeHeight: 8.2,
  },
  hex: {
    id: "hex",
    path: "M20 3.2 C22.5 3.2 32 8.2 34 10.6 C36 13 36 27 34 29.4 C32 31.8 22.5 36.8 20 36.8 C17.5 36.8 8 31.8 6 29.4 C4 27 4 13 6 10.6 C8 8.2 17.5 3.2 20 3.2 Z",
    tiltDeg: -6,
    eyeShiftY: 0,
    eyeGap: 4.4,
    eyeHeight: 9.0,
  },
  clover: {
    id: "clover",
    path: "M20 5.58 A10.2 10.2 0 1 1 34.42 20 A10.2 10.2 0 1 1 20 34.42 A10.2 10.2 0 1 1 5.58 20 A10.2 10.2 0 1 1 20 5.58 Z",
    tiltDeg: -9,
    eyeShiftY: -0.2,
    eyeGap: 4.3,
    eyeHeight: 8.6,
  },
  teardrop: {
    id: "teardrop",
    path: "M20 3.2 C25.2 3.2 35.8 14.4 35.8 23.2 C35.8 31.6 29 36.8 20 36.8 C11 36.8 4.2 31.6 4.2 23.2 C4.2 14.4 14.8 3.2 20 3.2 Z",
    tiltDeg: -10,
    eyeShiftY: 2.3,
    eyeGap: 4.3,
    eyeHeight: 8.4,
  },
  capsule: {
    id: "capsule",
    path: "M20 3.8 C30.5 3.8 35.8 10.8 35.8 22.4 C35.8 31.8 32.4 36 20 36 C7.6 36 4.2 31.8 4.2 22.4 C4.2 10.8 9.5 3.8 20 3.8 Z",
    tiltDeg: -6,
    eyeShiftY: 1.2,
    eyeGap: 4.4,
    eyeHeight: 8.8,
  },
  cloud: {
    id: "cloud",
    path: "M20 4.2 C25.2 4.2 28.4 7.2 29.4 10.6 C34.2 11.2 37.2 15.2 36.6 20.2 C36.2 23.8 34.4 26.2 32.6 27.6 C33.2 32.2 29.2 35.8 24.4 35.4 C22.8 35.2 21.4 34.6 20 34.6 C18.6 34.6 17.2 35.2 15.6 35.4 C10.8 35.8 6.8 32.2 7.4 27.6 C5.6 26.2 3.8 23.8 3.4 20.2 C2.8 15.2 5.8 11.2 10.6 10.6 C11.6 7.2 14.8 4.2 20 4.2 Z",
    tiltDeg: -4,
    eyeShiftY: 0.6,
    eyeGap: 4.3,
    eyeHeight: 8.6,
  },
  blob: {
    id: "blob",
    path: "M20 3.5 A16.5 16.5 0 1 1 19.99 3.5 Z",
    tiltDeg: -7,
    eyeShiftY: 0,
    eyeGap: 4.5,
    eyeHeight: 9.0,
  },
};

export const ASSISTANT_BOT_PALETTES: Readonly<Record<AssistantPaletteId, AssistantPaletteSpec>> = {
  violet: { id: "violet", light: ["#B28CFF", "#7040F6"], dark: ["#A780FF", "#6032E0"] },
  amber: { id: "amber", light: ["#FFB647", "#EA6900"], dark: ["#FFA52E", "#D65800"] },
  emerald: { id: "emerald", light: ["#24DC8E", "#009B5A"], dark: ["#18CC80", "#00854C"] },
  sky: { id: "sky", light: ["#52AAFF", "#1074E6"], dark: ["#3F9CFF", "#0B61C8"] },
  rose: { id: "rose", light: ["#FF74B8", "#DE247A"], dark: ["#FF59A8", "#C11B69"] },
  indigo: { id: "indigo", light: ["#8590FF", "#4A56E2"], dark: ["#7682FF", "#3D48C8"] },
  teal: { id: "teal", light: ["#42DEC9", "#00A08E"], dark: ["#27CFB9", "#008778"] },
  coral: { id: "coral", light: ["#FF6D7B", "#E0263A"], dark: ["#FF5466", "#BE1C2E"] },
};

export interface AssistantPresetDefinition {
  readonly preset: AssistantPreset;
  readonly kind: "butler" | "assistant";
  readonly name: string;
  readonly role: string;
  readonly instructions: string;
  readonly shape: AssistantShapeId;
  readonly palette: AssistantPaletteId;
}

export const ASSISTANT_PRESET_CATALOG: Readonly<
  Record<AssistantPreset, AssistantPresetDefinition>
> = {
  butler: {
    preset: "butler",
    kind: "butler",
    name: "常驻管家",
    role: "跨项目统筹工作、将具体任务派发到独立会话并汇总进度",
    instructions:
      "先梳理各项目的目标、优先级与阻塞。交办时，把背景、预期交付物和验收条件写进独立任务，按专长选助手。汇报时按项目列出已完成、进行中、阻塞和待决策，并附原会话；没有回报的事项保持待确认。",
    shape: "squircle",
    palette: "violet",
  },
  development: {
    preset: "development",
    kind: "assistant",
    name: "代码开发",
    role: "定位软件问题、实现改动并验证交付",
    instructions:
      "先读仓库约定和相关入口，复现问题或列清验收条件。提交范围明确的实现，覆盖易回归路径并运行相关检查。交付时列出变更文件、验证结果和仍需留意的行为。",
    shape: "hex",
    palette: "emerald",
  },
  slides: {
    preset: "slides",
    kind: "assistant",
    name: "PPT 助手",
    role: "组织演示叙事并编排投影片",
    instructions:
      "按听众、时长和目标拆分演示。每页给出一句结论、支撑证据、图表或配图建议以及必要的讲者备注。交付可编辑稿时检查文字可读性、数据来源与页面一致性。",
    shape: "capsule",
    palette: "coral",
  },
  writing: {
    preset: "writing",
    kind: "assistant",
    name: "写作",
    role: "按受众、用途和语气撰写并编辑内容",
    instructions:
      "先明确读者、发布渠道、篇幅与读完后应采取的行动。按读者需要组织材料，保留可核实的事实和原有立场。交付成稿并标出待确认的引文、数字和出处。",
    shape: "teardrop",
    palette: "rose",
  },
  intelligence: {
    preset: "intelligence",
    kind: "assistant",
    name: "情报员",
    role: "追踪指定领域的动态，核实来源并整理简报",
    instructions:
      "明确监测范围和时间窗，优先找原始公告、官方数据与一手报道。每条简报写清事件、发生日期、可能影响和推断依据，附原始链接。来源冲突或证据不足时标注待核实项。",
    shape: "star",
    palette: "amber",
  },
  research: {
    preset: "research",
    kind: "assistant",
    name: "科研助理",
    role: "梳理文献、比较证据并协助制定研究计划",
    instructions:
      "把问题转成可检索的关键词和纳入标准，优先读原始论文。记录 DOI、研究方法、样本和局限，区分作者结论与推断。交付证据表、尚未解决的问题及可复查的检索记录。",
    shape: "cloud",
    palette: "teal",
  },
  design: {
    preset: "design",
    kind: "assistant",
    name: "设计与调研",
    role: "调查用户需求并产出可验证的界面与交互方案",
    instructions:
      "先写明用户、使用场景和成功条件。整理现有流程、访谈或竞品证据，标出尚需验证的假设。交付关键界面、交互状态和取舍，并给出可执行的验证任务。",
    shape: "clover",
    palette: "sky",
  },
};

const CUSTOM_SHAPE_POOL: readonly AssistantShapeId[] = [
  "blob",
  "clover",
  "squircle",
  "capsule",
  "cloud",
  "hex",
  "teardrop",
  "star",
];

const CUSTOM_PALETTE_POOL: readonly AssistantPaletteId[] = [
  "sky",
  "emerald",
  "violet",
  "amber",
  "rose",
  "teal",
  "indigo",
  "coral",
];

function fnv1a(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function resolveAssistantVisual(
  preset?: AssistantPreset | undefined,
  seed?: string | undefined,
): AssistantVisualSpec {
  if (preset !== undefined) {
    const def = ASSISTANT_PRESET_CATALOG[preset];
    return {
      shape: ASSISTANT_BOT_SHAPES[def.shape],
      palette: ASSISTANT_BOT_PALETTES[def.palette],
    };
  }
  const hash = fnv1a(seed ?? "assistant");
  const shapeId = CUSTOM_SHAPE_POOL[hash % CUSTOM_SHAPE_POOL.length] ?? "blob";
  const paletteId = CUSTOM_PALETTE_POOL[(hash >>> 4) % CUSTOM_PALETTE_POOL.length] ?? "violet";
  return {
    shape: ASSISTANT_BOT_SHAPES[shapeId],
    palette: ASSISTANT_BOT_PALETTES[paletteId],
  };
}

export function createAssistantPresetDraft(preset: AssistantPreset): {
  readonly preset: AssistantPreset;
  readonly name: string;
  readonly profile: AssistantProfile;
} {
  const def = ASSISTANT_PRESET_CATALOG[preset];
  return {
    preset,
    name: def.name,
    profile: {
      kind: def.kind,
      preset,
      role: def.role,
      instructions: def.instructions,
    },
  };
}

/**
 * Minimal thread shape compatible with `@t3tools/client-runtime`'s `EnvironmentThreadShell`.
 */
export interface MobileAssistantThread {
  readonly id: string;
  readonly environmentId: EnvironmentId;
  readonly title: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly latestUserMessageAt?: string | null | undefined;
  readonly lastVisitedAt?: string | null | undefined;
  readonly deletedAt?: string | null | undefined;
  readonly archivedAt?: string | null | undefined;
  readonly lineage?:
    | {
        readonly relationshipToParent?: string | null | undefined;
        readonly parentThreadId?: string | null | undefined;
        readonly sideChat?: boolean | undefined;
      }
    | undefined;
  readonly delegatedFrom?: ScopedThreadRef | null | undefined;
  readonly assistantProfile?: Pick<AssistantProfile, "kind" | "role" | "preset"> | undefined;
  readonly assistantConversationOf?: string | undefined;
  readonly assistantReply?: { readonly text: string; readonly updatedAt: string } | undefined;
  readonly modelSelection?:
    | {
        readonly model: string;
        readonly provider?: string | undefined;
        readonly instanceId?: string | undefined;
      }
    | undefined;
  readonly hasPendingApprovals?: boolean | undefined;
  readonly hasPendingUserInput?: boolean | undefined;
  readonly pendingSubagentRequest?: "approval" | "user_input" | null | undefined;
  readonly settledOverride?: "settled" | "active" | null | undefined;
  readonly runtime?:
    | { readonly status?: string | null | undefined; readonly lastError?: unknown }
    | null
    | undefined;
  readonly latestRun?:
    | {
        readonly status?: string | null | undefined;
        readonly completedAt?: string | null | undefined;
      }
    | null
    | undefined;
}

export function assistantThreadKey(
  thread: Pick<MobileAssistantThread, "environmentId" | "id">,
): string {
  return `${thread.environmentId}:${thread.id}`;
}

export function isAvailableAssistant(
  thread: MobileAssistantThread,
  environmentId: EnvironmentId | null,
): boolean {
  return (
    (environmentId === null || thread.environmentId === environmentId) &&
    thread.assistantProfile !== undefined &&
    thread.lineage?.relationshipToParent !== "subagent" &&
    thread.lineage?.sideChat !== true &&
    thread.delegatedFrom == null &&
    thread.deletedAt == null &&
    thread.archivedAt == null
  );
}

function isAssistantConversationThread(thread: MobileAssistantThread): boolean {
  return (
    thread.assistantConversationOf !== undefined &&
    thread.delegatedFrom == null &&
    thread.lineage?.relationshipToParent !== "subagent" &&
    thread.lineage?.sideChat !== true
  );
}

function maxIsoTimestamp(left?: string | null, right?: string | null): string {
  const a = left ?? "";
  const b = right ?? "";
  return a >= b ? a : b;
}

export function recordMobileLocalVisit(
  visits: Readonly<Record<string, string>>,
  key: string,
  visitedAt: string,
): Record<string, string> {
  const previous = visits[key];
  if (previous !== undefined && previous >= visitedAt) {
    return { ...visits };
  }
  return { ...visits, [key]: visitedAt };
}

export function hasUnreadAssistantReply(
  thread: Pick<MobileAssistantThread, "assistantReply" | "lastVisitedAt">,
  localVisit?: string | undefined,
): boolean {
  const updatedAt = thread.assistantReply?.updatedAt;
  return (
    updatedAt !== undefined &&
    updatedAt > (thread.lastVisitedAt ?? "") &&
    updatedAt > (localVisit ?? "")
  );
}

export function hasUnreadDelegatedTask(
  thread: Pick<
    MobileAssistantThread,
    | "assistantReply"
    | "lastVisitedAt"
    | "deletedAt"
    | "archivedAt"
    | "settledOverride"
    | "latestRun"
  >,
  localVisit?: string | undefined,
): boolean {
  if (thread.deletedAt != null || thread.archivedAt != null) return false;
  if (thread.settledOverride === "settled") return false;
  if (hasUnreadAssistantReply(thread, localVisit)) return true;
  const runStatus = thread.latestRun?.status ?? null;
  const completedAt = thread.latestRun?.completedAt ?? null;
  if (
    (runStatus === "completed" || runStatus === "failed") &&
    typeof completedAt === "string" &&
    completedAt.length > 0
  ) {
    return completedAt > maxIsoTimestamp(thread.lastVisitedAt, localVisit);
  }
  return false;
}

export function latestAssistantReplyPreview(
  history: ReadonlyArray<Pick<MobileAssistantThread, "assistantReply">>,
): string | null {
  return latestAssistantReplyText(history);
}

function activityAt(thread: MobileAssistantThread): string {
  const replyAt = thread.assistantReply?.updatedAt;
  const userAt = thread.latestUserMessageAt;
  if (!replyAt) return userAt || thread.updatedAt || thread.createdAt;
  return userAt && userAt > replyAt ? userAt : replyAt;
}

const WEEKDAY_LABELS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"] as const;

export function formatAssistantListTime(iso: string, nowMs: number): string {
  const parsed = new Date(iso);
  const parsedMs = parsed.getTime();
  if (Number.isNaN(parsedMs)) return "";

  const diffMs = Math.max(0, nowMs - parsedMs);
  if (diffMs < 60_000) return "刚刚";
  if (diffMs < 3_600_000) {
    return `${Math.floor(diffMs / 60_000)} 分钟前`;
  }

  const now = new Date(nowMs);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfTarget = new Date(
    parsed.getFullYear(),
    parsed.getMonth(),
    parsed.getDate(),
  ).getTime();
  const dayDiff = Math.round((startOfToday - startOfTarget) / 86_400_000);

  if (dayDiff === 0) {
    return `${Math.max(1, Math.floor(diffMs / 3_600_000))} 小时前`;
  }
  if (dayDiff === 1) return "昨天";
  if (dayDiff > 1 && dayDiff < 7) {
    return WEEKDAY_LABELS[parsed.getDay()] ?? `${parsed.getMonth() + 1}月${parsed.getDate()}日`;
  }
  return `${parsed.getMonth() + 1}月${parsed.getDate()}日`;
}

function compareIsoDesc(left: string, right: string): number {
  const leftMs = Date.parse(left);
  const rightMs = Date.parse(right);
  if (Number.isFinite(leftMs) && Number.isFinite(rightMs) && leftMs !== rightMs) {
    return rightMs - leftMs;
  }
  return right.localeCompare(left);
}

export type AssistantConversationStatus = "running" | "waiting" | "error" | "idle";

export interface AssistantConversationItem<
  T extends MobileAssistantThread = MobileAssistantThread,
> {
  readonly id: string;
  readonly title: string;
  readonly isRoot: boolean;
  readonly status: AssistantConversationStatus;
  readonly activityAt: string;
  readonly relativeTime: string;
  readonly preview: string | null;
  readonly thread: T;
}

export function buildAssistantConversationItems<T extends MobileAssistantThread>(input: {
  readonly threads: ReadonlyArray<T>;
  readonly environmentId: EnvironmentId;
  readonly assistantThreadId: string;
  readonly assistantName?: string | undefined;
  readonly nowMs?: number | undefined;
}): readonly AssistantConversationItem<T>[] {
  const matched: T[] = [];
  const seenIds = new Set<string>();
  let rootThread: T | null = null;

  for (const thread of input.threads) {
    if (thread.environmentId !== input.environmentId) continue;
    if (thread.deletedAt != null || thread.archivedAt != null) continue;
    const threadId = String(thread.id);
    const isRoot = threadId === input.assistantThreadId;
    const isChildConversation =
      !isRoot &&
      isAssistantConversationThread(thread) &&
      thread.assistantConversationOf === input.assistantThreadId;
    if (!isRoot && !isChildConversation) continue;
    if (seenIds.has(threadId)) continue;
    seenIds.add(threadId);
    if (isRoot) rootThread = thread;
    matched.push(thread);
  }

  const normalizedAssistantName = (input.assistantName ?? rootThread?.title ?? "").trim();
  const referenceNowMs = input.nowMs ?? Date.now();

  const items = matched.map((thread): AssistantConversationItem<T> => {
    const id = String(thread.id);
    const isRoot = id === input.assistantThreadId;
    const rawTitle = displayThreadTitle(thread.title.trim(), m);
    const hasIndependentTitle =
      rawTitle.length > 0 &&
      (normalizedAssistantName.length === 0 || rawTitle !== normalizedAssistantName);
    const title = isRoot
      ? hasIndependentTitle
        ? rawTitle
        : "主对话"
      : hasIndependentTitle
        ? rawTitle
        : "新对话";
    const workState = classifyThreadWorkState(thread);
    const status: AssistantConversationStatus = workState === "done" ? "idle" : workState;
    const threadActivityAt = activityAt(thread);
    const preview = thread.assistantReply?.text.replace(/\s+/g, " ").trim() || null;

    return {
      id,
      title,
      isRoot,
      status,
      activityAt: threadActivityAt,
      relativeTime: formatAssistantListTime(threadActivityAt, referenceNowMs),
      preview,
      thread,
    };
  });

  items.sort(
    (a, b) =>
      compareIsoDesc(a.activityAt, b.activityAt) ||
      compareIsoDesc(a.thread.createdAt, b.thread.createdAt) ||
      b.id.localeCompare(a.id),
  );

  return items;
}

export function resolveFallbackConversationId(input: {
  readonly conversations: ReadonlyArray<Pick<AssistantConversationItem, "id" | "isRoot">>;
  readonly currentConversationId: string;
  readonly deletedConversationId: string;
  readonly assistantThreadId: string;
}): string | null {
  if (input.deletedConversationId !== input.currentConversationId) {
    return input.currentConversationId;
  }
  const remaining = input.conversations.filter((item) => item.id !== input.deletedConversationId);
  if (remaining.length > 0) {
    return remaining[0]?.id ?? null;
  }
  return input.assistantThreadId !== input.deletedConversationId ? input.assistantThreadId : null;
}

function classifyThreadWorkState(
  thread: MobileAssistantThread,
): "waiting" | "error" | "running" | "done" {
  const runtimeStatus = thread.runtime?.status ?? null;
  const runStatus = thread.latestRun?.status ?? null;
  if (
    thread.hasPendingApprovals ||
    thread.hasPendingUserInput ||
    thread.pendingSubagentRequest === "approval" ||
    thread.pendingSubagentRequest === "user_input" ||
    runtimeStatus === "waiting"
  ) {
    return "waiting";
  }
  if (
    runtimeStatus === "running" ||
    runtimeStatus === "starting" ||
    runtimeStatus === "preparing" ||
    runtimeStatus === "queued" ||
    runStatus === "running" ||
    runStatus === "starting" ||
    runStatus === "preparing" ||
    runStatus === "queued"
  ) {
    return "running";
  }
  if (
    thread.settledOverride !== "settled" &&
    runStatus !== "completed" &&
    runStatus !== "interrupted" &&
    runStatus !== "cancelled" &&
    runStatus !== "rolled_back" &&
    (runtimeStatus === "failed" || runStatus === "failed" || thread.runtime?.lastError != null)
  ) {
    return "error";
  }
  return "done";
}

export function deriveAssistantMood(
  history: ReadonlyArray<MobileAssistantThread>,
  unread: boolean,
  delegatedTasks: ReadonlyArray<MobileAssistantThread> = [],
): AssistantMood {
  let hasWaiting = false;
  let hasError = false;
  let hasRunning = false;
  const seen = new Set<string>();
  for (const thread of [...history, ...delegatedTasks]) {
    const key = assistantThreadKey(thread);
    if (seen.has(key)) continue;
    seen.add(key);
    const state = classifyThreadWorkState(thread);
    if (state === "waiting") hasWaiting = true;
    else if (state === "error") hasError = true;
    else if (state === "running") hasRunning = true;
  }
  if (hasWaiting) return "waiting";
  if (hasError) return "error";
  if (hasRunning) return "working";
  if (unread) return "unread";
  return "idle";
}

export interface AssistantGroup<T extends MobileAssistantThread = MobileAssistantThread> {
  readonly assistant: T;
  readonly history: readonly T[];
  readonly latestActivityAt: string;
}

export function buildAssistantGroups<T extends MobileAssistantThread>(
  threads: ReadonlyArray<T>,
  environmentId: EnvironmentId | null,
): readonly AssistantGroup<T>[] {
  const conversations = new Map<string, T[]>();
  for (const thread of threads) {
    if (
      (environmentId !== null && thread.environmentId !== environmentId) ||
      !isAssistantConversationThread(thread) ||
      thread.deletedAt != null ||
      thread.archivedAt != null
    ) {
      continue;
    }
    const parentKey = `${thread.environmentId}:${thread.assistantConversationOf!}`;
    const group = conversations.get(parentKey);
    if (group) group.push(thread);
    else conversations.set(parentKey, [thread]);
  }

  return threads
    .filter((thread) => isAvailableAssistant(thread, environmentId))
    .map((assistant) => {
      const history = [assistant, ...(conversations.get(assistantThreadKey(assistant)) ?? [])];
      history.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
      const latestActivityAt = history.reduce(
        (latest, thread) => (activityAt(thread) > latest ? activityAt(thread) : latest),
        activityAt(assistant),
      );
      return { assistant, history, latestActivityAt };
    })
    .sort(
      (a, b) =>
        Number(b.assistant.assistantProfile?.kind === "butler") -
          Number(a.assistant.assistantProfile?.kind === "butler") ||
        b.latestActivityAt.localeCompare(a.latestActivityAt),
    );
}

export interface DelegatedAssistantTaskItem<
  T extends MobileAssistantThread = MobileAssistantThread,
> {
  readonly key: string;
  readonly thread: T;
  readonly assistant: T;
  readonly status: "running" | "waiting" | "error" | "done";
  readonly unread: boolean;
}

export type MobileAssistantHubBadgeKind = "waiting" | "error" | "working" | "unread" | "none";

export interface MobileAssistantHubStatusSummary {
  readonly runningCount: number;
  readonly waitingCount: number;
  readonly errorCount: number;
  readonly unreadCount: number;
  readonly delegatedCount: number;
  readonly badgeKind: MobileAssistantHubBadgeKind;
}

export function listDelegatedAssistantTasks<T extends MobileAssistantThread>(
  threads: ReadonlyArray<T>,
  groups: ReadonlyArray<AssistantGroup<T>>,
  localVisitsByKey?: Readonly<Record<string, string>> | undefined,
): readonly DelegatedAssistantTaskItem<T>[] {
  const children = new Map<string, T[]>();
  for (const thread of threads) {
    if (thread.deletedAt != null || thread.archivedAt != null) continue;
    const parentKey =
      thread.delegatedFrom != null
        ? `${thread.delegatedFrom.environmentId}:${thread.delegatedFrom.threadId}`
        : thread.lineage?.relationshipToParent === "subagent" &&
            thread.lineage.parentThreadId != null
          ? `${thread.environmentId}:${thread.lineage.parentThreadId}`
          : null;
    if (parentKey === null) continue;
    const siblings = children.get(parentKey);
    if (siblings) siblings.push(thread);
    else children.set(parentKey, [thread]);
  }

  const visited = new Set(groups.flatMap(({ history }) => history.map(assistantThreadKey)));
  const tasks: DelegatedAssistantTaskItem<T>[] = [];
  for (const { assistant, history } of groups) {
    const queue = history.map(assistantThreadKey);
    for (const parent of queue) {
      for (const thread of children.get(parent) ?? []) {
        const key = assistantThreadKey(thread);
        if (visited.has(key)) continue;
        visited.add(key);
        tasks.push({
          key,
          thread,
          assistant,
          status: classifyThreadWorkState(thread),
          unread: hasUnreadDelegatedTask(thread, localVisitsByKey?.[key]),
        });
        queue.push(key);
      }
    }
  }
  return tasks.sort((a, b) => b.thread.updatedAt.localeCompare(a.thread.updatedAt));
}

export type AssistantHubCardItem<T extends MobileAssistantThread = MobileAssistantThread> =
  | {
      readonly kind: "existing";
      readonly key: string;
      readonly isButler: boolean;
      readonly preset?: AssistantPreset | undefined;
      readonly name: string;
      readonly role: string;
      readonly subtitle: string;
      readonly modelLabel?: string | undefined;
      readonly mood: AssistantMood;
      readonly unread: boolean;
      readonly unreadCount: number;
      readonly runningCount: number;
      readonly waitingCount: number;
      readonly errorCount: number;
      readonly delegatedCount: number;
      readonly delegatedTasks: readonly DelegatedAssistantTaskItem<T>[];
      readonly latestActivityAt: string;
      readonly conversationCount: number;
      readonly thread: T;
      readonly history: readonly T[];
    }
  | {
      readonly kind: "preset";
      readonly key: string;
      readonly isButler: boolean;
      readonly preset: AssistantPreset;
      readonly name: string;
      readonly role: string;
      readonly subtitle: string;
      readonly mood: "idle";
      readonly unread: false;
      readonly profile: AssistantProfile;
    };

export function collectMobileAssistantFamilyRoots<T extends MobileAssistantThread>(
  groups: ReadonlyArray<AssistantGroup<T>>,
  maxRoots = 24,
): ScopedThreadRef[] {
  const roots: ScopedThreadRef[] = [];
  const seen = new Set<string>();
  const add = (thread: T) => {
    if (roots.length >= maxRoots) return;
    const key = assistantThreadKey(thread);
    if (seen.has(key)) return;
    seen.add(key);
    roots.push({
      environmentId: thread.environmentId,
      threadId: ThreadId.make(thread.id),
    });
  };
  for (const { assistant, history } of groups) {
    add(assistant);
    if (history[0]) add(history[0]);
  }
  for (const { history } of groups) {
    for (const thread of history) {
      if (roots.length >= maxRoots) break;
      add(thread);
    }
  }
  return roots;
}

export function buildMobileAssistantCards<T extends MobileAssistantThread>(input: {
  readonly threads: ReadonlyArray<T>;
  readonly environmentId: EnvironmentId | null;
  readonly localVisitsByKey?: Readonly<Record<string, string>> | undefined;
  readonly includeUninstalledPresets?: boolean | undefined;
}): {
  readonly configured: readonly Extract<AssistantHubCardItem<T>, { readonly kind: "existing" }>[];
  readonly presets: readonly Extract<AssistantHubCardItem<T>, { readonly kind: "preset" }>[];
  readonly groups: readonly AssistantGroup<T>[];
  readonly tasks: readonly DelegatedAssistantTaskItem<T>[];
  readonly summary: MobileAssistantHubStatusSummary;
} {
  const groups = buildAssistantGroups(input.threads, input.environmentId);
  const tasks = listDelegatedAssistantTasks(input.threads, groups, input.localVisitsByKey);
  const tasksByAssistantKey = new Map<string, DelegatedAssistantTaskItem<T>[]>();
  for (const task of tasks) {
    const key = assistantThreadKey(task.assistant);
    const list = tasksByAssistantKey.get(key);
    if (list) list.push(task);
    else tasksByAssistantKey.set(key, [task]);
  }

  const installedPresets = new Set<AssistantPreset>();
  let hasButler = false;
  let totalRunning = 0;
  let totalWaiting = 0;
  let totalError = 0;
  let totalUnread = 0;

  const configured = groups.map((group) => {
    const { assistant, history, latestActivityAt } = group;
    const key = assistantThreadKey(assistant);
    const isButler = assistant.assistantProfile?.kind === "butler";
    if (isButler) hasButler = true;
    const preset = isButler ? "butler" : assistant.assistantProfile?.preset;
    if (preset) installedPresets.add(preset);

    const assistantTasks = tasksByAssistantKey.get(key) ?? [];
    let runningCount = 0;
    let waitingCount = 0;
    let errorCount = 0;
    let unreadCount = 0;

    for (const thread of history) {
      const state = classifyThreadWorkState(thread);
      if (state === "waiting") waitingCount += 1;
      else if (state === "error") errorCount += 1;
      else if (state === "running") runningCount += 1;
      if (hasUnreadAssistantReply(thread, input.localVisitsByKey?.[assistantThreadKey(thread)])) {
        unreadCount += 1;
      }
    }
    for (const task of assistantTasks) {
      if (task.status === "waiting") waitingCount += 1;
      else if (task.status === "error") errorCount += 1;
      else if (task.status === "running") runningCount += 1;
      if (task.unread) unreadCount += 1;
    }

    totalRunning += runningCount;
    totalWaiting += waitingCount;
    totalError += errorCount;
    totalUnread += unreadCount;

    const unread = unreadCount > 0;
    const preview = latestAssistantReplyPreview(history);
    const role = assistant.assistantProfile?.role ?? "";
    return {
      kind: "existing" as const,
      key,
      isButler,
      preset: assistantAvatarPreset(assistant.assistantProfile),
      name: assistant.title,
      role,
      subtitle: preview ?? role,
      modelLabel:
        formatMobileModelDisplayName(assistant.modelSelection?.model) ??
        assistant.modelSelection?.model,
      mood: deriveAssistantMood(
        history,
        unread,
        assistantTasks.map((task) => task.thread),
      ),
      unread,
      unreadCount,
      runningCount,
      waitingCount,
      errorCount,
      delegatedCount: assistantTasks.length,
      delegatedTasks: assistantTasks,
      latestActivityAt,
      conversationCount: history.length,
      thread: assistant,
      history,
    };
  });

  const includePresets = input.includeUninstalledPresets ?? true;
  const presets = includePresets
    ? ALL_ASSISTANT_PRESETS.filter((preset) => {
        if (preset === "butler") return !hasButler;
        return !installedPresets.has(preset);
      }).map((preset) => {
        const draft = createAssistantPresetDraft(preset);
        return {
          kind: "preset" as const,
          key: `preset:${preset}`,
          isButler: preset === "butler",
          preset,
          name: draft.name,
          role: draft.profile.role,
          subtitle: draft.profile.role,
          mood: "idle" as const,
          unread: false as const,
          profile: draft.profile,
        };
      })
    : [];

  const badgeKind: MobileAssistantHubBadgeKind =
    totalWaiting > 0
      ? "waiting"
      : totalError > 0
        ? "error"
        : totalRunning > 0
          ? "working"
          : totalUnread > 0
            ? "unread"
            : "none";

  const summary: MobileAssistantHubStatusSummary = {
    runningCount: totalRunning,
    waitingCount: totalWaiting,
    errorCount: totalError,
    unreadCount: totalUnread,
    delegatedCount: tasks.length,
    badgeKind,
  };

  return { configured, presets, groups, tasks, summary };
}

export function summarizeMobileAssistantHubStatus<T extends MobileAssistantThread>(input: {
  readonly threads: ReadonlyArray<T>;
  readonly environmentId: EnvironmentId | null;
  readonly localVisitsByKey?: Readonly<Record<string, string>> | undefined;
}): MobileAssistantHubStatusSummary {
  return buildMobileAssistantCards({
    threads: input.threads,
    environmentId: input.environmentId,
    localVisitsByKey: input.localVisitsByKey,
    includeUninstalledPresets: false,
  }).summary;
}

function normalizeSearch(text: string): string {
  return text.normalize("NFKC").toLocaleLowerCase();
}

function matchesSearch(query: string, ...terms: ReadonlyArray<string | undefined>): boolean {
  return (
    query.length === 0 ||
    terms.some((term) => term !== undefined && normalizeSearch(term).includes(query))
  );
}

export function filterMobileAssistantHub<T extends MobileAssistantThread>(input: {
  readonly configured: readonly Extract<AssistantHubCardItem<T>, { readonly kind: "existing" }>[];
  readonly presets: readonly Extract<AssistantHubCardItem<T>, { readonly kind: "preset" }>[];
  readonly tasks: readonly DelegatedAssistantTaskItem<T>[];
  readonly filter: AssistantFilter;
  readonly query: string;
}) {
  const normalizedQuery = normalizeSearch(input.query.trim());
  return {
    configured:
      input.filter === "delegated"
        ? []
        : input.configured.filter(
            (card) =>
              matchesSearch(
                normalizedQuery,
                card.name,
                card.role,
                card.subtitle,
                card.modelLabel,
              ) ||
              card.history.some((thread) =>
                matchesSearch(
                  normalizedQuery,
                  thread.title,
                  displayThreadTitle(thread.title, m),
                  thread.assistantReply?.text,
                ),
              ),
          ),
    presets:
      input.filter === "delegated"
        ? []
        : input.presets.filter((card) =>
            matchesSearch(normalizedQuery, card.name, card.role, card.preset),
          ),
    tasks:
      input.filter === "assistants"
        ? []
        : input.tasks.filter((task) =>
            matchesSearch(
              normalizedQuery,
              task.thread.title,
              displayThreadTitle(task.thread.title, m),
              task.assistant.title,
              task.thread.modelSelection?.model,
            ),
          ),
  };
}
