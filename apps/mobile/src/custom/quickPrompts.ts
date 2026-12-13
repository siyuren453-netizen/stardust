/* oxlint-disable t3code/no-untranslated-copy -- custom mobile quick prompts intentionally provide concise Chinese built-in templates */
import { useSyncExternalStore } from "react";

export interface MobileQuickPrompt {
  readonly id: string;
  readonly title: string;
  readonly tag: string;
  readonly content: string;
  readonly builtin?: boolean;
}

export interface QuickPromptsStorageAdapter {
  readonly read: () => Promise<string | null> | string | null;
  readonly write: (serialized: string) => Promise<void> | void;
}

export interface UpdateMobileQuickPromptInput {
  readonly title: string;
  readonly prompt?: string | undefined;
  readonly content?: string | undefined;
  readonly tag?: string | undefined;
}

export const QUICK_PROMPTS_STORAGE_FILE = "mobile-quick-prompts.json";

export const DEFAULT_MOBILE_QUICK_PROMPTS: ReadonlyArray<MobileQuickPrompt> = Object.freeze([
  Object.freeze({
    id: "debug-root-cause",
    title: "排查 Bug 找根因",
    tag: "调试",
    content:
      "请先查看报错信息和相关源码，定位真正的根因再动手修改。动手前先用几句话说明根因与修复思路，改完后跑定向检查确认问题已解决。",
    builtin: true,
  }),
  Object.freeze({
    id: "paper-polish",
    title: "改论文降 AI 味",
    tag: "写作",
    content:
      "只修改我指定的段落，保持原格式和学术严谨度不变。删掉空泛套话和模板式过渡词，把论点改得更具体自然，少用破折号，别硬凑排比。",
    builtin: true,
  }),
  Object.freeze({
    id: "data-analysis-chart",
    title: "数据分析与画图",
    tag: "数据",
    content:
      "先检查数据字段、缺失值和异常值，再编写可复现的 Python 脚本完成统计分析和画图。图表标题、坐标轴和图例要清晰可读，所有结论数字必须来自实际运行结果。",
    builtin: true,
  }),
  Object.freeze({
    id: "change-self-check",
    title: "改动自查与收尾",
    tag: "验收",
    content:
      "请复查本次所有改动，核对是否遗漏同类入口、深浅色与窄屏兼容、边界条件或文案，再跑类型检查、lint 和相关测试，最后简短汇总改动内容与验证结果。",
    builtin: true,
  }),
  Object.freeze({
    id: "summarize-progress",
    title: "总结当前进展",
    tag: "复盘",
    content:
      "请用简单中文简短总结当前已经完成了什么、还有哪些遗留项或风险，以及下一步最推荐先做什么。",
    builtin: true,
  }),
  Object.freeze({
    id: "explain-code",
    title: "逐段讲解逻辑",
    tag: "学习",
    content:
      "请用通俗易懂的中文分步骤讲解这段代码的核心流程、关键数据流向和容易踩坑的边界条件，不要堆砌术语。",
    builtin: true,
  }),
]);

interface PersistQuickPromptsJob {
  readonly serialized: string;
  readonly adapter: QuickPromptsStorageAdapter | null;
  readonly generation: number;
}

const MAX_CUSTOM_PROMPTS = 200;
const listeners = new Set<() => void>();
let cachedPrompts: ReadonlyArray<MobileQuickPrompt> = DEFAULT_MOBILE_QUICK_PROMPTS;
let storageAdapter: QuickPromptsStorageAdapter | null = null;
let hydrated = false;
let editBase: readonly MobileQuickPrompt[] | undefined;
let hydratePromise: Promise<ReadonlyArray<MobileQuickPrompt>> | null = null;
let sequenceCounter = 0;
let persistGeneration = 0;
let persistRunning = false;
const persistPendingJobs: PersistQuickPromptsJob[] = [];
const persistIdleWaiters = new Set<() => void>();

function notifyPersistIdleIfDone(): void {
  if (persistRunning || persistPendingJobs.length > 0) return;
  for (const resolve of persistIdleWaiters) {
    resolve();
  }
  persistIdleWaiters.clear();
}

function resetPersistQueue(): void {
  persistGeneration += 1;
  persistPendingJobs.length = 0;
  persistRunning = false;
  notifyPersistIdleIfDone();
}

function emitChange(): void {
  for (const listener of listeners) {
    listener();
  }
}

function sanitizePrompt(raw: unknown, index: number): MobileQuickPrompt | null {
  if (typeof raw !== "object" || raw === null) return null;
  const candidate = raw as Record<string, unknown>;
  const title = typeof candidate.title === "string" ? candidate.title.trim() : "";
  const content = typeof candidate.content === "string" ? candidate.content.trim() : "";
  if (title.length === 0 || content.length === 0) return null;
  const rawId = typeof candidate.id === "string" ? candidate.id.trim() : "";
  const id = rawId.length > 0 ? rawId : `quick-prompt-${index + 1}`;
  const tag = typeof candidate.tag === "string" ? candidate.tag.trim() : "";
  const builtin = candidate.builtin === true;
  return Object.freeze(
    builtin ? { id, title, tag, content, builtin: true } : { id, title, tag, content },
  );
}

export function parseQuickPromptsJson(raw: string | null): ReadonlyArray<MobileQuickPrompt> | null {
  if (raw === null || raw.trim().length === 0) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    const list = Array.isArray(parsed)
      ? parsed
      : typeof parsed === "object" &&
          parsed !== null &&
          Array.isArray((parsed as Record<string, unknown>).prompts)
        ? ((parsed as Record<string, unknown>).prompts as ReadonlyArray<unknown>)
        : null;
    if (list === null) return null;
    const seen = new Set<string>();
    const normalized: MobileQuickPrompt[] = [];
    for (const [index, entry] of list.entries()) {
      const prompt = sanitizePrompt(entry, index);
      if (!prompt || seen.has(prompt.id)) continue;
      seen.add(prompt.id);
      normalized.push(prompt);
      if (normalized.length >= MAX_CUSTOM_PROMPTS) break;
    }
    return Object.freeze(normalized);
  } catch {
    return null;
  }
}

async function resolveDefaultFileStorage(): Promise<QuickPromptsStorageAdapter | null> {
  try {
    const { File, Paths } = await import("expo-file-system");
    const targetFile = new File(Paths.document, QUICK_PROMPTS_STORAGE_FILE);
    return {
      read: async () => {
        if (!targetFile.exists) return null;
        return await targetFile.text();
      },
      write: async (serialized: string) => {
        targetFile.create({ intermediates: true, overwrite: true });
        await targetFile.write(serialized);
      },
    };
  } catch {
    return null;
  }
}

function executePersistJob(job: PersistQuickPromptsJob): Promise<void> | void {
  if (job.generation !== persistGeneration) return;
  if (job.adapter !== null) {
    try {
      const writeResult = job.adapter.write(job.serialized);
      if (writeResult && typeof (writeResult as PromiseLike<void>).then === "function") {
        return Promise.resolve(writeResult).then(
          () => undefined,
          () => undefined,
        );
      }
    } catch {
      // Ignore storage write errors so in-memory quick prompts remain usable.
    }
    return;
  }
  return resolveDefaultFileStorage()
    .then(async (resolved) => {
      if (!resolved || job.generation !== persistGeneration) return;
      await resolved.write(job.serialized);
    })
    .catch(() => undefined);
}

function pumpPersistQueue(): void {
  if (persistRunning) return;
  persistRunning = true;
  const runGeneration = persistGeneration;
  while (persistPendingJobs.length > 0) {
    const nextJob = persistPendingJobs.shift();
    if (!nextJob) break;
    const pendingPromise = executePersistJob(nextJob);
    if (pendingPromise) {
      void pendingPromise.then(() => {
        if (runGeneration !== persistGeneration) return;
        persistRunning = false;
        pumpPersistQueue();
      });
      return;
    }
  }
  if (runGeneration === persistGeneration) {
    persistRunning = false;
    notifyPersistIdleIfDone();
  }
}

function persistPrompts(prompts: ReadonlyArray<MobileQuickPrompt>): void {
  persistPendingJobs.push({
    serialized: JSON.stringify({ version: 1, prompts, editBase }),
    adapter: storageAdapter,
    generation: persistGeneration,
  });
  pumpPersistQueue();
}

export function flushMobileQuickPromptsPersistence(): Promise<void> {
  if (!persistRunning && persistPendingJobs.length === 0) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    persistIdleWaiters.add(resolve);
  });
}

export function configureQuickPromptsStorage(adapter: QuickPromptsStorageAdapter | null): void {
  resetPersistQueue();
  storageAdapter = adapter;
  hydrated = false;
  hydratePromise = null;
}

export async function hydrateMobileQuickPrompts(): Promise<ReadonlyArray<MobileQuickPrompt>> {
  if (hydrated) return cachedPrompts;
  if (hydratePromise) return hydratePromise;
  hydratePromise = (async () => {
    try {
      const adapter = storageAdapter ?? (await resolveDefaultFileStorage());
      const raw = adapter ? await adapter.read() : null;
      const parsed = parseQuickPromptsJson(raw);
      if (parsed !== null && !editBase) {
        const envelope = JSON.parse(raw!) as { editBase?: unknown };
        if (Array.isArray(envelope.editBase)) {
          editBase = parseQuickPromptsJson(JSON.stringify(envelope.editBase)) ?? undefined;
        }
        cachedPrompts = parsed;
        emitChange();
      }
    } catch {
      // Keep built-in prompts usable when local disk storage is unavailable.
    }
    hydrated = true;
    hydratePromise = null;
    return cachedPrompts;
  })();
  return hydratePromise;
}

export function getMobileQuickPromptsSnapshot(): ReadonlyArray<MobileQuickPrompt> {
  return cachedPrompts;
}

function subscribeMobileQuickPrompts(listener: () => void): () => void {
  listeners.add(listener);
  if (!hydrated && !hydratePromise) {
    void hydrateMobileQuickPrompts();
  }
  return () => {
    listeners.delete(listener);
  };
}

export function useMobileQuickPrompts(): ReadonlyArray<MobileQuickPrompt> {
  return useSyncExternalStore(
    subscribeMobileQuickPrompts,
    getMobileQuickPromptsSnapshot,
    () => DEFAULT_MOBILE_QUICK_PROMPTS,
  );
}

export function addMobileQuickPrompt(input: {
  readonly title: string;
  readonly content: string;
  readonly tag?: string | undefined;
}): MobileQuickPrompt | null {
  const title = input.title.trim();
  const content = input.content.trim();
  if (title.length === 0 || content.length === 0) return null;
  const tag = (input.tag ?? "").trim() || "自定义";
  if (
    cachedPrompts.length >= MAX_CUSTOM_PROMPTS ||
    title.length > 120 ||
    tag.length > 64 ||
    content.length > 8_000
  )
    return null;
  sequenceCounter += 1;
  const created: MobileQuickPrompt = Object.freeze({
    id: `custom-${Date.now().toString(36)}-${sequenceCounter}`,
    title,
    tag,
    content,
  });
  editBase ??= cachedPrompts;
  cachedPrompts = Object.freeze([created, ...cachedPrompts]);
  persistPrompts(cachedPrompts);
  emitChange();
  return created;
}

export function updateMobileQuickPromptInList(
  prompts: ReadonlyArray<MobileQuickPrompt>,
  id: string,
  input: UpdateMobileQuickPromptInput,
): {
  readonly prompts: ReadonlyArray<MobileQuickPrompt>;
  readonly updated: MobileQuickPrompt | null;
} {
  const trimmedId = id.trim();
  const title = input.title.trim();
  const content = (input.content ?? input.prompt ?? "").trim();
  if (trimmedId.length === 0 || title.length === 0 || content.length === 0) {
    return { prompts, updated: null };
  }
  const targetIndex = prompts.findIndex((item) => item.id === trimmedId);
  if (targetIndex < 0) {
    return { prompts, updated: null };
  }
  const existing = prompts[targetIndex]!;
  const tag = input.tag !== undefined ? input.tag.trim() : existing.tag;
  if (title.length > 120 || tag.length > 64 || content.length > 8_000) {
    return { prompts, updated: null };
  }
  const updated: MobileQuickPrompt = Object.freeze(
    existing.builtin === true
      ? { id: existing.id, title, tag, content, builtin: true }
      : { id: existing.id, title, tag, content },
  );
  const next = prompts.map((item, index) => (index === targetIndex ? updated : item));
  return { prompts: Object.freeze(next), updated };
}

export function updateMobileQuickPrompt(
  id: string,
  input: UpdateMobileQuickPromptInput,
): MobileQuickPrompt | null {
  const result = updateMobileQuickPromptInList(cachedPrompts, id, input);
  if (result.updated === null) return null;
  editBase ??= cachedPrompts;
  cachedPrompts = result.prompts;
  persistPrompts(cachedPrompts);
  emitChange();
  return result.updated;
}

export function removeMobileQuickPrompt(id: string): boolean {
  const next = cachedPrompts.filter((item) => item.id !== id);
  if (next.length === cachedPrompts.length) return false;
  editBase ??= cachedPrompts;
  cachedPrompts = Object.freeze(next);
  persistPrompts(cachedPrompts);
  emitChange();
  return true;
}

export function resetMobileQuickPrompts(): ReadonlyArray<MobileQuickPrompt> {
  editBase ??= cachedPrompts;
  cachedPrompts = DEFAULT_MOBILE_QUICK_PROMPTS;
  persistPrompts(cachedPrompts);
  emitChange();
  return cachedPrompts;
}

export function hasLocalMobileQuickPromptsMutation(): boolean {
  return editBase !== undefined;
}

export function getMobileQuickPromptsEditBase() {
  return editBase;
}

export function acknowledgeMobileQuickPrompts(
  sent: readonly MobileQuickPrompt[],
  saved: readonly MobileQuickPrompt[],
): void {
  if (sent !== cachedPrompts) {
    // During the request, only edits after this batch are still pending.
    editBase = sent;
    persistPrompts(cachedPrompts);
    return;
  }
  editBase = undefined;
  const before = cachedPrompts;
  if (applySyncedMobileQuickPrompts(saved) === before) persistPrompts(cachedPrompts);
}

export function applySyncedMobileQuickPrompts(
  remotePrompts: ReadonlyArray<MobileQuickPrompt>,
): ReadonlyArray<MobileQuickPrompt> {
  const seen = new Set<string>();
  const normalized: MobileQuickPrompt[] = [];
  for (const [index, entry] of remotePrompts.entries()) {
    const prompt = sanitizePrompt(entry, index);
    if (!prompt || seen.has(prompt.id)) continue;
    seen.add(prompt.id);
    normalized.push(prompt);
    if (normalized.length >= MAX_CUSTOM_PROMPTS) break;
  }
  const next = Object.freeze(normalized);
  const unchanged =
    next.length === cachedPrompts.length &&
    next.every((item, index) => {
      const existing = cachedPrompts[index];
      return (
        existing !== undefined &&
        existing.id === item.id &&
        existing.title === item.title &&
        existing.tag === item.tag &&
        existing.content === item.content &&
        Boolean(existing.builtin) === Boolean(item.builtin)
      );
    });
  if (unchanged) {
    return cachedPrompts;
  }
  cachedPrompts = next;
  persistPrompts(cachedPrompts);
  emitChange();
  return cachedPrompts;
}

export function appendQuickPromptToDraft(currentDraft: string, promptContent: string): string {
  const normalizedPrompt = promptContent.trim();
  if (normalizedPrompt.length === 0) return currentDraft;
  const trimmedDraft = currentDraft.trimEnd();
  if (trimmedDraft.length === 0) return normalizedPrompt;
  return `${trimmedDraft}\n\n${normalizedPrompt}`;
}

export function __resetQuickPromptsForTests(): void {
  resetPersistQueue();
  storageAdapter = null;
  cachedPrompts = DEFAULT_MOBILE_QUICK_PROMPTS;
  hydrated = false;
  editBase = undefined;
  hydratePromise = null;
  sequenceCounter = 0;
  listeners.clear();
}
