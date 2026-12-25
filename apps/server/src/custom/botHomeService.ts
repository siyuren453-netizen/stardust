// @effect-diagnostics nodeBuiltinImport:off - uses lstat and same-directory renames for bot homes.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeCrypto from "node:crypto";
import * as NodeOS from "node:os";
import type { AssistantProfile } from "@t3tools/contracts";
import {
  isBotMascotAvatar,
  mascotAvatar,
  pickBotMascotForSeed,
} from "@t3tools/shared/custom/orca-bot-mascots";
import {
  addBotMemoryFact,
  botMemoryDate,
  BOT_MEMORY_SEED_INTRO,
  dropBotMemoryFact,
  parseBotMemoryFacts,
  soulDescription,
  starterSoul,
} from "@t3tools/shared/custom/orca-bot-soul";
import {
  BOT_TEMPLATE_SKILL_TEXT,
  botTemplate,
  botTemplateSoul,
} from "@t3tools/shared/custom/orca-bot-templates";
import type {
  BotAvatar,
  BotBackgroundRunRecord,
  BotHomeChange,
  BotHomeContext,
  BotHomeMeta,
  BotHomeSnapshot,
  BotHomeSummary,
  BotItem,
  BotItemStatus,
  BotMemoryTopic,
  BotRunPage,
  BotScheduleDraft,
  BotSkillEntry,
} from "@t3tools/shared/custom/orca-bot-types";
import { MAX_BOT_AVATAR_BYTES } from "@t3tools/shared/custom/orca-bot-types";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import { ServerConfig } from "../config.ts";
import {
  avatarFormat,
  avatarFormats,
  BOT_DOCUMENT_BYTES,
  canonicalBotPath,
  type BotAvatarUpload,
  fileInfo,
  ownPath,
  readBotBytes,
  readBotText,
  validBotSegment,
  writeBotFile,
} from "./botHomeFiles.ts";
import {
  BOT_RUN_LIMIT,
  botRunPage,
  finishBotRun,
  readBotRuns,
  startBotRun,
  writeBotRuns,
  type BotRunFinish,
  type BotRunStart,
} from "./botHomeRuns.ts";

export class BotHomeError extends Schema.TaggedError<BotHomeError>()("BotHomeError", {
  code: Schema.Literals(["invalid", "missing", "conflict", "storage"]),
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {}

const invalid = (message: string) => new BotHomeError({ code: "invalid", message });
const missing = (message: string) => new BotHomeError({ code: "missing", message });
const conflict = (message: string) => new BotHomeError({ code: "conflict", message });
type HomeResult<A> = Effect.Effect<A, BotHomeError>;

type HomeUpdate = {
  readonly name?: string;
  readonly threadId?: string | null;
  readonly avatar?: BotAvatar;
  readonly templateId?: string | null;
};

export type BotHomeSeed = {
  readonly soul?: string;
  readonly memory?: string;
  readonly memoryTopics?: readonly BotMemoryTopic[];
  readonly skills?: readonly BotSkillEntry[];
  readonly schedules?: readonly BotScheduleDraft[];
  readonly avatarImage?: BotAvatarUpload;
};

export type BotItemPatch = {
  readonly title?: string;
  readonly details?: string;
  readonly status?: BotItemStatus;
  readonly threadId?: string | null;
  readonly assignee?: string;
  readonly comment?: {
    readonly text: string;
    readonly kind?: "comment" | "decision";
    readonly author?: string;
  };
} & Pick<BotItem, "kind" | "options" | "dueAt" | "sourceUrl">;

type BotDocumentWriteMode = "replace" | "append";

type AssistantSeed = { readonly name: string; readonly profile: AssistantProfile };

export class BotHomeService extends Context.Service<
  BotHomeService,
  {
    readonly list: () => HomeResult<readonly BotHomeSummary[]>;
    readonly get: (id: string) => HomeResult<BotHomeSnapshot>;
    readonly byThread: (
      threadId: string,
      assistant?: AssistantSeed,
    ) => HomeResult<BotHomeSnapshot | null>;
    readonly contextByThread: (
      threadId: string,
      assistant?: AssistantSeed,
    ) => HomeResult<BotHomeContext | null>;
    readonly create: (input: HomeUpdate, seed?: BotHomeSeed) => HomeResult<BotHomeSnapshot>;
    readonly upsert: (id: string, input: HomeUpdate) => HomeResult<BotHomeSnapshot>;
    readonly remove: (id: string) => HomeResult<void>;
    readonly writeSoul: (
      id: string,
      content: string,
      mode?: BotDocumentWriteMode,
    ) => HomeResult<BotHomeSnapshot>;
    readonly writeMemory: (
      id: string,
      input: { readonly content: string } | { readonly fact: string },
    ) => HomeResult<BotHomeSnapshot>;
    readonly forgetFact: (
      id: string,
      input: { readonly fact: string } | { readonly keyword: string },
    ) => HomeResult<BotHomeSnapshot>;
    readonly writeTopic: (
      id: string,
      topic: string,
      content: string | null,
      mode?: BotDocumentWriteMode,
    ) => HomeResult<BotHomeSnapshot>;
    readonly writeSkill: (
      id: string,
      name: string,
      content: string | null,
    ) => HomeResult<BotHomeSnapshot>;
    readonly setAvatar: (id: string, upload: BotAvatarUpload) => HomeResult<BotHomeSnapshot>;
    readonly getAvatar: (id: string) => HomeResult<BotAvatarUpload>;
    readonly createItem: (
      id: string,
      item: BotItemPatch & { readonly title: string },
    ) => HomeResult<BotHomeSnapshot>;
    readonly patchItem: (
      id: string,
      itemId: string,
      item: BotItemPatch,
    ) => HomeResult<BotHomeSnapshot>;
    readonly removeItem: (id: string, itemId: string) => HomeResult<BotHomeSnapshot>;
    readonly subscribe: Effect.Effect<Stream.Stream<BotHomeChange>, never, Scope.Scope>;
    readonly listRuns: (id: string, offset?: number, limit?: number) => HomeResult<BotRunPage>;
    readonly recordRunStart: (id: string, input: BotRunStart) => HomeResult<BotBackgroundRunRecord>;
    readonly recordRunFinish: (
      id: string,
      runId: string,
      input: BotRunFinish,
    ) => HomeResult<BotBackgroundRunRecord | null>;
    readonly clearOldRuns: (id: string, before: string) => HomeResult<number>;
  }
>()("t3/custom/botHomeService") {}

const isBotHomeError = Schema.is(BotHomeError);

const memorySeed = "# Memory\n\n" + BOT_MEMORY_SEED_INTRO + "\n";
const skillsRoots = [["skills"], [".agents", "skills"], [".claude", "skills"]] as const;
const json = (value: unknown) => JSON.stringify(value, null, 2) + "\n";
const cleanName = (name: string) => name.replace(/\s+/gu, " ").trim();
const slugFor = (name: string) => {
  const slug = name
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .slice(0, 60)
    .replace(/^-+|-+$/gu, "");
  return validBotSegment(slug) ? slug : "bot";
};
const requireSegment = (value: string) => {
  if (!validBotSegment(value)) throw invalid("文件名无效。");
};
const requireId = (id: string) => {
  if (!/^[a-z0-9][a-z0-9_.-]{0,127}$/iu.test(id)) throw invalid("助手编号无效。");
};
const marker = (threadId: string) =>
  ".removed-" + NodeCrypto.createHash("sha256").update(threadId).digest("hex");

function agentGuide(name: string) {
  return [
    "# " + name,
    "Read SOUL.md for your role, operating instructions, and rules.",
    "Read MEMORY.md for durable facts. Keep one fact per line and put longer notes in memory/<topic>.md.",
    "Read the relevant skills/<name>/SKILL.md before using a local skill.",
    "",
  ].join("\n\n");
}

function assistantSoul({ name, profile }: AssistantSeed) {
  return (
    [
      "# " + cleanName(name),
      profile.role,
      profile.instructions,
      profile.references && "## References\n\n" + profile.references,
      profile.rules && "## Rules\n\n" + profile.rules,
    ]
      .filter(Boolean)
      .join("\n\n") + "\n"
  );
}

async function readJson<A>(home: string, filename: string, fallback: A): Promise<A> {
  const path = await ownPath(home, filename);
  const content = await readBotText(path, 16 * BOT_DOCUMENT_BYTES);
  if (content !== null) return JSON.parse(content) as A;
  if (await fileInfo(path)) throw new Error("Unable to read bot JSON");
  return fallback;
}

async function readMemory(home: string) {
  const path = await ownPath(home, "MEMORY.md");
  const text = await readBotText(path);
  if (text === null && (await fileInfo(path))) throw new Error("Unable to read bot memory");
  return text ?? "";
}

type HomeRecord = { readonly home: string; readonly meta: BotHomeMeta };
type FileEdit = { readonly parts: readonly string[]; readonly content: string | Uint8Array | null };

async function applyEdits(home: string, edits: readonly FileEdit[]) {
  const files = await Promise.all(
    edits.map(async ({ parts, content }) => {
      if (
        typeof content === "string" &&
        parts.at(-1)?.endsWith(".md") &&
        Buffer.byteLength(content) > BOT_DOCUMENT_BYTES
      ) {
        throw invalid("文档已达到容量上限。");
      }
      const path = await ownPath(home, ...parts);
      const before = await readBotBytes(path, 16 * BOT_DOCUMENT_BYTES);
      if (before === null && (await fileInfo(path))) throw new Error("Invalid bot file");
      return { path, before, content };
    }),
  );
  const apply = async (path: string, content: string | Uint8Array | null) => {
    if (content === null) {
      await NodeFSP.rm(path, { force: true });
    } else {
      await NodeFSP.mkdir(NodePath.dirname(path), { recursive: true, mode: 0o700 });
      await writeBotFile(path, content);
    }
  };
  const completed: typeof files = [];
  try {
    for (const file of files) {
      await apply(file.path, file.content);
      completed.push(file);
    }
  } catch (cause) {
    for (const file of completed.reverse()) await apply(file.path, file.before);
    throw cause;
  }
}

const file = (name: string, content: string | Uint8Array | null): FileEdit => ({
  parts: [name],
  content,
});
const guides = (name: string) => [
  file("AGENTS.md", agentGuide(name)),
  file("CLAUDE.md", agentGuide(name)),
];
const skillEdits = (name: string, content: string | null): FileEdit[] => {
  requireSegment(name);
  return skillsRoots.map((root) => ({ parts: [...root, name, "SKILL.md"], content }));
};
const topicEdit = (topic: string, content: string | null): FileEdit => {
  requireSegment(topic);
  return { parts: ["memory", topic + ".md"], content };
};

async function folders(path: string) {
  if (!(await fileInfo(path))?.isDirectory()) return [];
  const entries = await NodeFSP.readdir(path, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isDirectory() && validBotSegment(entry.name))
    .map((entry) => entry.name)
    .sort();
}

async function records(root: string): Promise<HomeRecord[]> {
  const found = await Promise.all(
    (await folders(root)).map(async (slug) => {
      const home = await ownPath(root, slug);
      const meta = await readJson<BotHomeMeta | null>(home, "bot.json", null);
      return meta?.slug === slug ? { home, meta } : null;
    }),
  );
  return found.filter((record) => record !== null);
}

async function summary({ home, meta }: HomeRecord) {
  const [soul, items] = await Promise.all([
    readBotText(await ownPath(home, "SOUL.md")),
    readJson<readonly BotItem[]>(home, "items.json", []),
  ]);
  const itemCounts: Record<BotItemStatus, number> = {
    needs_you: 0,
    in_progress: 0,
    waiting: 0,
    planned: 0,
    open: 0,
    closed: 0,
    done: 0,
    dismissed: 0,
  };
  for (const { status } of items) itemCounts[status]++;
  return {
    ...meta,
    description: soulDescription(soul ?? ""),
    needsYouCount: itemCounts.needs_you,
    itemCounts,
    soul: soul ?? "",
    items,
  };
}

async function snapshot(record: HomeRecord): Promise<BotHomeSnapshot> {
  const { home } = record;
  const skillRoot = await ownPath(home, "skills");
  const topicRoot = await ownPath(home, "memory");
  const topics = (await fileInfo(topicRoot))?.isDirectory()
    ? (await NodeFSP.readdir(topicRoot, { withFileTypes: true }))
        .filter(
          (entry) =>
            entry.isFile() &&
            entry.name.endsWith(".md") &&
            validBotSegment(entry.name.slice(0, -3)),
        )
        .map((entry) => entry.name)
        .sort()
    : [];
  const [base, memory, memoryTopics, skills, schedules] = await Promise.all([
    summary(record),
    ownPath(home, "MEMORY.md").then((path) => readBotText(path)),
    Promise.all(
      topics.map(async (name) => ({
        topic: name.slice(0, -3),
        content: (await readBotText(await ownPath(topicRoot, name))) ?? "",
      })),
    ),
    folders(skillRoot).then((names) =>
      Promise.all(
        names.map(async (name) => {
          const content = await readBotText(await ownPath(skillRoot, name, "SKILL.md"));
          return content === null ? null : { name, content };
        }),
      ),
    ),
    readJson<readonly BotScheduleDraft[]>(home, "schedules.json", []),
  ]);
  return {
    ...base,
    homeDir: home,
    memory: memory ?? "",
    memoryTopics,
    skills: skills.filter((skill) => skill !== null),
    schedules,
  };
}

async function botContext({ home }: HomeRecord): Promise<BotHomeContext> {
  const skillRoot = await ownPath(home, "skills");
  const [soul, memory, names] = await Promise.all([
    ownPath(home, "SOUL.md").then((path) => readBotText(path)),
    ownPath(home, "MEMORY.md").then((path) => readBotText(path)),
    folders(skillRoot),
  ]);
  const skills: Pick<BotSkillEntry, "name">[] = [];
  for (const name of names) {
    if ((await fileInfo(await ownPath(skillRoot, name, "SKILL.md")))?.isFile()) {
      skills.push({ name });
      if (skills.length === 50) break;
    }
  }
  return { homeDir: home, soul: soul ?? "", memory: memory ?? "", skills };
}

function templateEdits(templateId: string | null, name: string): FileEdit[] {
  if (templateId === null) return [];
  const template = botTemplate(templateId);
  if (!template) throw invalid("找不到这个助手模板。");
  return [
    file("SOUL.md", botTemplateSoul(name, template)),
    file("schedules.json", json(template.schedules)),
    ...template.skills.flatMap((skill) => skillEdits(skill, BOT_TEMPLATE_SKILL_TEXT[skill])),
  ];
}

async function findAvatar(home: string): Promise<BotAvatarUpload | null> {
  for (const [ext, mime] of Object.entries(avatarFormats)) {
    const bytes = await readBotBytes(await ownPath(home, "avatar." + ext), MAX_BOT_AVATAR_BYTES);
    if (bytes && avatarFormat({ mime, bytes })) return { mime, bytes };
  }
  return null;
}

function avatarEdits(upload: BotAvatarUpload): FileEdit[] {
  const ext = avatarFormat(upload);
  if (!ext) throw invalid("头像须为 5 MB 以内的 PNG、JPEG、WebP 或 GIF 图片。");
  return Object.keys(avatarFormats).map((format) =>
    file("avatar." + format, format === ext ? upload.bytes : null),
  );
}

function itemFields(
  patch: BotItemPatch,
  known: readonly HomeRecord[],
  now: string,
  previous?: BotItem,
): BotItem {
  const title = patch.title?.trim() ?? previous?.title;
  if (!title) throw invalid("请填写工作项标题。");
  const assignee = patch.assignee ?? previous?.assignee ?? "owner";
  if (
    patch.assignee !== undefined &&
    assignee !== "owner" &&
    !known.some(({ meta }) => meta.id === assignee)
  ) {
    throw invalid("找不到这个工作项的负责人。");
  }
  const comments = [...(previous?.comments ?? [])];
  if (patch.comment) {
    const text = patch.comment.text.trim();
    if (!text) throw invalid("请填写回复内容。");
    comments.push({
      id: NodeCrypto.randomUUID(),
      author: patch.comment.author?.trim() || "owner",
      kind: patch.comment.kind ?? "comment",
      text,
      createdAt: now,
    });
  }
  const kind = patch.kind ?? previous?.kind;
  const options =
    patch.options === undefined
      ? previous?.options
      : [...new Set(patch.options.map((option) => option.trim()).filter(Boolean))].slice(0, 8);
  const dueAt = patch.dueAt?.trim() ?? previous?.dueAt;
  if (dueAt && !Number.isFinite(Date.parse(dueAt))) throw invalid("截止时间无效。");
  const sourceUrl = patch.sourceUrl?.trim() ?? previous?.sourceUrl;
  if (sourceUrl) {
    let url: URL;
    try {
      url = new URL(sourceUrl);
    } catch {
      throw invalid("来源链接无效。");
    }
    if (url.protocol !== "http:" && url.protocol !== "https:")
      throw invalid("来源链接仅支持 HTTP 或 HTTPS。");
  }
  return {
    id: previous?.id ?? NodeCrypto.randomUUID(),
    title,
    ...(kind === undefined ? {} : { kind }),
    ...(options?.length ? { options } : {}),
    ...(dueAt ? { dueAt } : {}),
    ...(sourceUrl ? { sourceUrl } : {}),
    details: patch.details ?? previous?.details ?? "",
    threadId: patch.threadId === undefined ? (previous?.threadId ?? null) : patch.threadId,
    status: patch.status ?? previous?.status ?? "planned",
    assignee,
    comments,
    createdAt: previous?.createdAt ?? now,
    updatedAt: now,
  };
}

async function appendDocument(home: string, edit: FileEdit, mode: BotDocumentWriteMode) {
  if (mode !== "append" || typeof edit.content !== "string") return edit;
  const path = await ownPath(home, ...edit.parts);
  const existing = await readBotText(path);
  if (existing === null && (await fileInfo(path))) throw invalid("无法追加到现有文档。");
  if (!existing || !edit.content) return { ...edit, content: existing || edit.content };
  return { ...edit, content: existing + (existing.endsWith("\n") ? "" : "\n") + edit.content };
}

const make = Effect.gen(function* () {
  const { stateDir } = yield* ServerConfig;
  const gate = yield* Semaphore.make(1);
  const changes = yield* PubSub.sliding<BotHomeChange>(64);
  const orcaBots = NodePath.join(NodeOS.homedir(), ".orca", "bots");

  const refuseOrcaPath = (source: string, destination: string) => {
    const relative = NodePath.relative(source, destination);
    if (
      relative === "" ||
      (!NodePath.isAbsolute(relative) &&
        relative !== ".." &&
        !relative.startsWith(".." + NodePath.sep))
    ) {
      throw invalid("微光的助手目录不能设在 Orca 的助手目录内。");
    }
  };

  const byId = new Map<string, HomeRecord>();
  const byThreadId = new Map<string, HomeRecord>();
  const summaryCache = new Map<string, BotHomeSummary>();
  const snapshotCache = new Map<string, BotHomeSnapshot>();
  const contextCache = new Map<string, BotHomeContext>();
  const runsCache = new Map<string, readonly BotBackgroundRunRecord[]>();
  let loading: Promise<string> | undefined;

  const summaryFromSnapshot = (snap: BotHomeSnapshot): BotHomeSummary => ({
    id: snap.id,
    threadId: snap.threadId,
    slug: snap.slug,
    name: snap.name,
    avatar: snap.avatar,
    templateId: snap.templateId,
    createdAt: snap.createdAt,
    updatedAt: snap.updatedAt,
    description: snap.description,
    needsYouCount: snap.needsYouCount,
    itemCounts: { ...snap.itemCounts },
  });

  const contextFromSnapshot = (snap: BotHomeSnapshot): BotHomeContext => ({
    homeDir: snap.homeDir,
    soul: snap.soul,
    memory: snap.memory,
    skills: snap.skills.slice(0, 50).map(({ name }) => ({ name })),
  });

  const cacheSnapshot = (snap: BotHomeSnapshot): BotHomeSnapshot => {
    snapshotCache.set(snap.id, snap);
    summaryCache.set(snap.id, summaryFromSnapshot(snap));
    contextCache.set(snap.id, contextFromSnapshot(snap));
    return snap;
  };

  const evictCache = (id: string) => {
    summaryCache.delete(id);
    snapshotCache.delete(id);
    contextCache.delete(id);
    runsCache.delete(id);
  };

  const readCachedSummary = async (record: HomeRecord): Promise<BotHomeSummary> => {
    const cached = summaryCache.get(record.meta.id);
    if (cached) return cached;
    const { soul: _soul, items: _items, ...info } = await summary(await checked(record));
    summaryCache.set(record.meta.id, info);
    return info;
  };

  const readCachedSnapshot = async (record: HomeRecord): Promise<BotHomeSnapshot> => {
    const cached = snapshotCache.get(record.meta.id);
    if (cached) return cached;
    return cacheSnapshot(await snapshot(await checked(record)));
  };

  const readCachedContext = async (record: HomeRecord): Promise<BotHomeContext> => {
    const cached = contextCache.get(record.meta.id);
    if (cached) return cached;
    const snap = snapshotCache.get(record.meta.id);
    if (snap) {
      const derived = contextFromSnapshot(snap);
      contextCache.set(record.meta.id, derived);
      return derived;
    }
    const ctx = await botContext(await checked(record));
    contextCache.set(record.meta.id, ctx);
    return ctx;
  };

  const readCachedRuns = async (record: HomeRecord): Promise<readonly BotBackgroundRunRecord[]> => {
    const cached = runsCache.get(record.meta.id);
    if (cached) return cached;
    const loaded = await readBotRuns(record.home);
    runsCache.set(record.meta.id, loaded);
    return loaded;
  };

  const removeFromIndex = (record: HomeRecord) => {
    byId.delete(record.meta.id);
    if (record.meta.threadId !== null) byThreadId.delete(record.meta.threadId);
    evictCache(record.meta.id);
  };

  const index = (record: HomeRecord) => {
    const previousThread = byId.get(record.meta.id)?.meta.threadId;
    if (typeof previousThread === "string") byThreadId.delete(previousThread);
    byId.set(record.meta.id, record);
    if (record.meta.threadId !== null) byThreadId.set(record.meta.threadId, record);
  };

  const initialize = async () => {
    refuseOrcaPath(orcaBots, NodePath.resolve(stateDir, "bots"));
    const state = await canonicalBotPath(stateDir);
    refuseOrcaPath(await canonicalBotPath(orcaBots), NodePath.join(state, "bots"));
    const root = await ownPath(state, "bots");
    await NodeFSP.mkdir(root, { recursive: true, mode: 0o700 });
    for (const record of await records(root)) index(record);
    return root;
  };

  const ready = () =>
    (loading ??= initialize().catch((cause: unknown) => {
      loading = undefined;
      throw cause;
    }));

  const read = <A>(task: (root: string) => Promise<A> | A) =>
    Effect.tryPromise({
      try: async () => task(await ready()),
      catch: (cause) =>
        isBotHomeError(cause)
          ? cause
          : new BotHomeError({ code: "storage", message: "无法访问助手目录。", cause }),
    });

  const run = <A>(task: (root: string, now: string) => Promise<A>) =>
    gate.withPermit(
      Effect.gen(function* () {
        const now = DateTime.formatIso(yield* DateTime.now);
        return yield* read(async (root) =>
          task(await ownPath(NodePath.dirname(root), "bots"), now),
        );
      }).pipe(Effect.uninterruptible),
    );

  const checked = async (record: HomeRecord) => {
    const root = await ready();
    await ownPath(NodePath.dirname(root), "bots", record.meta.slug);
    return record;
  };

  const find = (id: string) => {
    requireId(id);
    const record = byId.get(id);
    if (!record) throw missing("找不到这个助手。");
    return checked(record);
  };

  const publish = (botId: string, kind: BotHomeChange["kind"]) =>
    PubSub.publishUnsafe(changes, { botId, kind });

  async function save(
    root: string,
    now: string,
    id: string,
    input: HomeUpdate,
    seed: BotHomeSeed = {},
  ) {
    requireId(id);
    const previous = byId.get(id);
    const old = previous && (await checked(previous));
    const name = cleanName(
      input.name ?? old?.meta.name ?? botTemplate(input.templateId)?.nameZh ?? "",
    );
    if (!name || name.length > 200) throw invalid("助手名称须为 1 至 200 个字符。");
    const templateId =
      input.templateId === undefined ? (old?.meta.templateId ?? null) : input.templateId;
    const template = botTemplate(templateId);
    if (templateId !== null && !template) throw invalid("找不到这个助手模板。");
    const threadId = input.threadId === undefined ? (old?.meta.threadId ?? null) : input.threadId;
    if (threadId !== null && byThreadId.has(threadId) && byThreadId.get(threadId)?.meta.id !== id) {
      throw conflict("这个会话已关联到其他助手。");
    }
    const avatar =
      input.avatar ??
      (seed.avatarImage
        ? "custom"
        : (old?.meta.avatar ?? mascotAvatar(template?.mascot ?? pickBotMascotForSeed(id))));
    if (avatar === "custom") {
      if (!seed.avatarImage && (!old || !(await findAvatar(old.home))))
        throw invalid("请先上传头像。");
    } else if (!isBotMascotAvatar(avatar)) throw invalid("助手头像无效。");

    const base = slugFor(template?.name ?? name);
    let slug = old?.meta.slug ?? base;
    if (!old) {
      for (let suffix = 2; await fileInfo(NodePath.join(root, slug)); suffix++)
        slug = base + "-" + suffix;
    }
    const meta: BotHomeMeta = {
      id,
      threadId,
      slug,
      name,
      avatar,
      templateId,
      createdAt: old?.meta.createdAt ?? now,
      updatedAt: now,
    };
    const overrides = new Map<string, FileEdit>();
    const add = (edits: readonly FileEdit[]) => {
      for (const edit of edits) overrides.set(edit.parts.join("/"), edit);
    };
    if (!old)
      add([
        file("SOUL.md", starterSoul(name)),
        file("MEMORY.md", memorySeed),
        file("items.json", json([])),
      ]);
    if (name !== old?.meta.name) add(guides(name));
    if (templateId !== (old?.meta.templateId ?? null)) add(templateEdits(templateId, name));
    if (seed.soul !== undefined) add([file("SOUL.md", seed.soul)]);
    if (seed.memory !== undefined) add([file("MEMORY.md", seed.memory)]);
    if (seed.schedules !== undefined) add([file("schedules.json", json(seed.schedules))]);
    for (const topic of seed.memoryTopics ?? []) add([topicEdit(topic.topic, topic.content)]);
    for (const skill of seed.skills ?? []) add(skillEdits(skill.name, skill.content));
    if (seed.avatarImage) add(avatarEdits(seed.avatarImage));
    add([file("bot.json", json(meta))]);
    const home = await ownPath(root, slug);
    if (old) {
      await applyEdits(old.home, [...overrides.values()]);
    } else {
      const stage = await NodeFSP.mkdtemp(NodePath.join(root, ".creating-"));
      try {
        await Promise.all(
          ["memory", "skills"].map((name) =>
            NodeFSP.mkdir(NodePath.join(stage, name), { mode: 0o700 }),
          ),
        );
        await applyEdits(stage, [...overrides.values()]);
        await NodeFSP.rename(stage, home);
      } finally {
        await NodeFSP.rm(stage, { recursive: true, force: true });
      }
    }
    const record = { home, meta };
    index(record);
    const snap = cacheSnapshot(await snapshot(record));
    publish(id, "home");
    return { record, snapshot: snap };
  }

  const forThread = (threadId: string, assistant?: AssistantSeed) =>
    read(() => byThreadId.get(threadId)).pipe(
      Effect.flatMap((found) => {
        if (found) return Effect.succeed(found);
        if (!assistant) return Effect.succeed(null);
        return run(async (root, now) => {
          const existing = byThreadId.get(threadId);
          if (existing) return existing;
          if (await fileInfo(await ownPath(root, marker(threadId)))) return null;
          return (
            await save(
              root,
              now,
              NodeCrypto.randomUUID(),
              { name: assistant.name, threadId },
              { soul: assistantSoul(assistant) },
            )
          ).record;
        });
      }),
    );

  const edit = (
    id: string,
    kind: BotHomeChange["kind"],
    plan: (
      record: HomeRecord,
      known: readonly HomeRecord[],
      now: string,
    ) => Promise<readonly FileEdit[]> | readonly FileEdit[],
  ) =>
    run(async (_root, now) => {
      const known = [...byId.values()];
      const record = await find(id);
      const edits = await plan(record, known, now);
      if (edits.length === 0) return readCachedSnapshot(record);
      const meta = {
        ...record.meta,
        updatedAt: now,
        ...(kind === "avatar" ? { avatar: "custom" as const } : {}),
      };
      await applyEdits(record.home, [...edits, file("bot.json", json(meta))]);
      const updated = { home: record.home, meta };
      index(updated);
      const snap = cacheSnapshot(await snapshot(updated));
      publish(id, kind);
      return snap;
    });

  const editItems = (
    id: string,
    change: (
      items: readonly BotItem[],
      known: readonly HomeRecord[],
      now: string,
    ) => readonly BotItem[],
  ) =>
    edit(id, "items", async ({ home }, known, now) => {
      const content = json(
        change(await readJson<readonly BotItem[]>(home, "items.json", []), known, now),
      );
      if (Buffer.byteLength(content) > 16 * BOT_DOCUMENT_BYTES)
        throw invalid("工作项已达到容量上限。");
      return [file("items.json", content)];
    });

  return BotHomeService.of({
    list: Effect.fn("BotHomeService.list")(() =>
      read(() =>
        Promise.all(
          [...byId.values()]
            .sort((a, b) => (a.meta.slug === b.meta.slug ? 0 : a.meta.slug < b.meta.slug ? -1 : 1))
            .map((record) => readCachedSummary(record)),
        ),
      ),
    ),
    get: Effect.fn("BotHomeService.get")((id) =>
      read(async () => {
        requireId(id);
        const record = byId.get(id);
        if (!record) throw missing("找不到这个助手。");
        return readCachedSnapshot(record);
      }),
    ),
    byThread: Effect.fn("BotHomeService.byThread")((threadId, assistant) =>
      forThread(threadId, assistant).pipe(
        Effect.flatMap((found) =>
          found ? read(() => readCachedSnapshot(found)) : Effect.succeed(null),
        ),
      ),
    ),
    contextByThread: Effect.fn("BotHomeService.contextByThread")((threadId, assistant) =>
      forThread(threadId, assistant).pipe(
        Effect.flatMap((found) =>
          found ? read(() => readCachedContext(found)) : Effect.succeed(null),
        ),
      ),
    ),
    create: Effect.fn("BotHomeService.create")((input, seed) =>
      run(
        async (root, now) => (await save(root, now, NodeCrypto.randomUUID(), input, seed)).snapshot,
      ),
    ),
    upsert: Effect.fn("BotHomeService.upsert")((id, input) =>
      run(async (root, now) => (await save(root, now, id, input)).snapshot),
    ),
    remove: Effect.fn("BotHomeService.remove")((id) =>
      run(async (root) => {
        const record = await find(id);
        const { meta, home } = record;
        if (meta.threadId !== null)
          await writeBotFile(await ownPath(root, marker(meta.threadId)), "");
        const removed = NodePath.join(root, ".removing-" + NodeCrypto.randomUUID());
        await NodeFSP.rename(home, removed);
        removeFromIndex(record);
        publish(id, "deleted");
        await NodeFSP.rm(removed, { recursive: true, force: true });
      }),
    ),
    writeSoul: Effect.fn("BotHomeService.writeSoul")((id, content, mode = "replace") =>
      edit(id, "soul", async ({ home }) => [
        await appendDocument(home, file("SOUL.md", content), mode),
      ]),
    ),
    writeMemory: Effect.fn("BotHomeService.writeMemory")((id, input) =>
      edit(id, "memory", async ({ home }, _known, now) => {
        if ("content" in input) return [file("MEMORY.md", input.content)];
        if (!input.fact.trim()) throw invalid("请填写要记住的内容。");
        const old = await readMemory(home);
        const next = addBotMemoryFact(
          old,
          input.fact,
          botMemoryDate(DateTime.toDate(DateTime.makeUnsafe(now))),
        );
        if (Buffer.byteLength(next) > BOT_DOCUMENT_BYTES) throw invalid("记忆已达到容量上限。");
        return old === next ? [] : [file("MEMORY.md", next)];
      }),
    ),
    forgetFact: Effect.fn("BotHomeService.forgetFact")((id, input) =>
      edit(id, "memory", async ({ home }) => {
        const search = ("fact" in input ? input.fact : input.keyword).trim();
        if (!search) throw invalid("请填写要忘记的事实或关键词。");
        const old = await readMemory(home);
        const next =
          "fact" in input
            ? dropBotMemoryFact(old, search).text
            : (() => {
                const term = search.toLowerCase();
                const lines = new Set(
                  parseBotMemoryFacts(old)
                    .filter(({ text }) => text.toLowerCase().includes(term))
                    .map(({ line }) => line),
                );
                return old
                  .split(/\r?\n/u)
                  .filter((_, index) => !lines.has(index))
                  .join(old.includes("\r\n") ? "\r\n" : "\n");
              })();
        return old === next ? [] : [file("MEMORY.md", next)];
      }),
    ),
    writeTopic: Effect.fn("BotHomeService.writeTopic")((id, topic, content, mode = "replace") =>
      edit(id, "memory", async ({ home }) => [
        await appendDocument(home, topicEdit(topic, content), mode),
      ]),
    ),
    writeSkill: Effect.fn("BotHomeService.writeSkill")((id, name, content) =>
      edit(id, "skills", () => skillEdits(name, content)),
    ),
    setAvatar: Effect.fn("BotHomeService.setAvatar")((id, upload) =>
      edit(id, "avatar", () => avatarEdits(upload)),
    ),
    getAvatar: Effect.fn("BotHomeService.getAvatar")((id) =>
      read(async () => {
        const record = await find(id);
        const image = record.meta.avatar === "custom" ? await findAvatar(record.home) : null;
        if (!image) throw missing("这个助手没有自定义头像。");
        return image;
      }),
    ),
    createItem: Effect.fn("BotHomeService.createItem")((id, item) =>
      editItems(id, (items, known, now) => [...items, itemFields(item, known, now)]),
    ),
    patchItem: Effect.fn("BotHomeService.patchItem")((id, itemId, patch) =>
      editItems(id, (items, known, now) => {
        if (!items.some((item) => item.id === itemId)) throw missing("找不到这个工作项。");
        return items.map((item) =>
          item.id === itemId ? itemFields(patch, known, now, item) : item,
        );
      }),
    ),
    removeItem: Effect.fn("BotHomeService.removeItem")((id, itemId) =>
      editItems(id, (items) => {
        if (!items.some((item) => item.id === itemId)) throw missing("找不到这个工作项。");
        return items.filter((item) => item.id !== itemId);
      }),
    ),
    subscribe: Effect.map(PubSub.subscribe(changes), Stream.fromSubscription),
    listRuns: Effect.fn("BotHomeService.listRuns")((id, offset = 0, limit = BOT_RUN_LIMIT) =>
      read(async () => {
        requireId(id);
        const record = byId.get(id);
        if (!record) throw missing("找不到这个助手。");
        return botRunPage(await readCachedRuns(record), record.meta.threadId, offset, limit);
      }),
    ),
    recordRunStart: Effect.fn("BotHomeService.recordRunStart")((id, input) =>
      run(async (_root, now) => {
        if (!input.title.trim()) throw invalid("请填写运行标题。");
        const record = await find(id);
        const existing = await readCachedRuns(record);
        const previous = existing.find((entry) => entry.id === input.id);
        if (previous) return previous;
        const entry = startBotRun(id, input, now);
        const next = [entry, ...existing]
          .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))
          .slice(0, BOT_RUN_LIMIT);
        await writeBotRuns(record.home, next);
        runsCache.set(id, next);
        publish(id, "runs");
        return entry;
      }),
    ),
    recordRunFinish: Effect.fn("BotHomeService.recordRunFinish")((id, runId, input) =>
      run(async (_root, now) => {
        const record = await find(id);
        const existing = await readCachedRuns(record);
        const previous = existing.find((entry) => entry.id === runId);
        if (!previous || previous.status !== "running") return previous ?? null;
        const entry = finishBotRun(previous, input, now);
        const next = existing.map((item) => (item.id === runId ? entry : item));
        await writeBotRuns(record.home, next);
        runsCache.set(id, next);
        publish(id, "runs");
        return entry;
      }),
    ),
    clearOldRuns: Effect.fn("BotHomeService.clearOldRuns")((id, before) =>
      run(async (_root) => {
        const record = await find(id);
        const existing = await readCachedRuns(record);
        const kept = existing.filter(
          (entry) =>
            entry.finishedAt === null || !(Date.parse(entry.finishedAt) < Date.parse(before)),
        );
        if (kept.length !== existing.length) {
          await writeBotRuns(record.home, kept);
          runsCache.set(id, kept);
          publish(id, "runs");
        }
        return existing.length - kept.length;
      }),
    ),
  });
});

export const layer = Layer.effect(BotHomeService, make);
