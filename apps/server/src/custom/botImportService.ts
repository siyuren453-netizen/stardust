// @effect-diagnostics nodeBuiltinImport:off - inspects allowlisted local files without following links.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeOS from "node:os";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { isBotMascotAvatar, type BotMascotAvatar } from "@t3tools/shared/custom/orca-bot-mascots";
import { parseBotMemoryFacts } from "@t3tools/shared/custom/orca-bot-soul";
import {
  MAX_BOT_AVATAR_BYTES,
  type BotImportCandidate,
  type BotImportPreviewPlan,
  type BotImportResult,
  type BotImportSource,
  type BotMemoryTopic,
  type BotScheduleDraft,
  type BotSkillEntry,
} from "@t3tools/shared/custom/orca-bot-types";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { ServerConfig } from "../config.ts";
import {
  avatarFormat,
  avatarFormats,
  canonicalBotPath,
  type BotAvatarUpload,
  fileInfo,
  pathKindError,
  readBotBytes,
  readBotText,
  validBotSegment,
} from "./botHomeFiles.ts";
import * as Home from "./botHomeService.ts";

export type BotImportInput = {
  readonly sourcePath: string;
  readonly name?: string;
  readonly avatar?: BotMascotAvatar | "custom";
  readonly threadId?: string | null;
  readonly includeSoul?: boolean;
  readonly includeMemory?: boolean;
  readonly includeSkills?: boolean;
};

type ImportEffect<A> = Effect.Effect<A, Home.BotHomeError>;
export class BotImportService extends Context.Service<
  BotImportService,
  {
    readonly listSources: () => ImportEffect<readonly BotImportSource[]>;
    readonly previewImport: (sourcePath: string) => ImportEffect<BotImportPreviewPlan>;
    readonly executeImport: (input: BotImportInput) => ImportEffect<BotImportResult>;
  }
>()("t3/custom/botImportService") {}

const isBotHomeError = Schema.is(Home.BotHomeError);

const sensitiveName =
  /^\.env|^\.(?:git|ssh)$|secret|token|key|auth|credential|password|cookie|\.pem$|\.sqlite(?:3|[-.].*)?$|\.db(?:[-.].*)?$/iu;
const sensitiveLine =
  /\b(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-|AKIA[A-Z0-9]{8}|eyJ[A-Za-z0-9_=-]+\.|Bearer\s+\S|(?:api[_ -]?key|(?:access[_ -]?|refresh[_ -]?)?token|(?:client[_ -]?)?secret|password|credentials?|authorization|cookie)["']?\s*[:=]\s*\S)|-----BEGIN [A-Z ]*PRIVATE KEY-----|:\/\/[^/\s:@]+:[^/\s@]+@/iu;
const MAX_ENTRIES = 200;
const MAX_SCAN_ENTRIES = 5000;
const MAX_IMPORTED_WIRE_BYTES = 12 * 1024 * 1024;

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

const clean = (value: unknown, limit: number) =>
  typeof value === "string" &&
  !value.split(/\r?\n/u).some((line) => sensitiveLine.test(line)) &&
  value.trim().length <= limit
    ? value.trim()
    : "";

function decodeJson(text: string | null): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

const directory = async (path: string) => (await fileInfo(path))?.isDirectory() === true;

async function entries(path: string) {
  if (!(await directory(path))) return [];
  return (await NodeFSP.readdir(path, { withFileTypes: true })).sort((a, b) =>
    a.name.localeCompare(b.name, "en"),
  );
}

async function folders(path: string) {
  return (await entries(path))
    .filter(
      (entry) => entry.isDirectory() && !entry.isSymbolicLink() && !sensitiveName.test(entry.name),
    )
    .slice(0, MAX_ENTRIES)
    .map((entry) => entry.name);
}

async function safeChild(root: string, ...parts: string[]) {
  let path = root;
  for (const part of parts) {
    if (sensitiveName.test(part)) return null;
    path = NodePath.join(path, part);
    const info = await fileInfo(path);
    if (!info || info.isSymbolicLink()) return null;
  }
  return path;
}

async function textAt(root: string, parts: readonly string[]) {
  const path = await safeChild(root, ...parts);
  return path === null ? null : readBotText(path);
}

async function sourceName(path: string, fallback: string) {
  const bot = record(decodeJson(await textAt(path, ["bot.json"])));
  const identity = await textAt(path, ["IDENTITY.md"]);
  const match = identity?.match(/^[\t *-]*name[\t *]*:[\t *]*(.+)$/imu);
  return (
    clean(bot.name, 200) ||
    clean(match?.[1], 200) ||
    clean(fallback.replace(/[_-]+/gu, " "), 200) ||
    "导入的助手"
  );
}

async function candidate(agent: string, path: string): Promise<BotImportCandidate> {
  return { agent, name: await sourceName(path, agent), path, absolutePath: path };
}

async function discover(home: string, env: NodeJS.ProcessEnv): Promise<BotImportSource[]> {
  const sources: BotImportSource[] = [];
  const orca = NodePath.join(home, ".orca", "bots");
  if (await safeChild(home, ".orca", "bots")) {
    const bots = await Promise.all(
      (await folders(orca)).map((id) => candidate(id, NodePath.join(orca, id))),
    );
    if (bots.length) sources.push({ app: "orca", home: orca, bots });
  }
  const roots = new Map<string, BotImportSource["app"]>();
  if (env.OPENCLAW_STATE_DIR) roots.set(NodePath.resolve(env.OPENCLAW_STATE_DIR), "openclaw");
  roots.set(NodePath.join(home, ".openclaw"), "openclaw");
  roots.set(NodePath.join(home, ".clawdbot"), "clawdbot");
  roots.set(NodePath.join(home, ".moltbot"), "moltbot");
  for (const [root, app] of roots) {
    if (!(await directory(root))) continue;
    const ids = new Set(await folders(NodePath.join(root, "agents")));
    if (await safeChild(root, "workspace")) ids.add("main");
    for (const name of await folders(root)) {
      if (name.startsWith("workspace-")) ids.add(name.slice(10));
    }
    const bots: BotImportCandidate[] = [];
    for (const id of [...ids].slice(0, MAX_ENTRIES)) {
      const locations = [
        ...(id === "main" ? [["workspace"]] : []),
        ["workspace-" + id],
        ["workspace", id],
        ["agents", id],
      ];
      for (const parts of locations) {
        const path = await safeChild(root, ...parts);
        if (path && (await directory(path))) {
          bots.push(await candidate(id, path));
          break;
        }
      }
    }
    if (
      !bots.length &&
      ((await safeChild(root, "SOUL.md")) || (await safeChild(root, "IDENTITY.md")))
    ) {
      bots.push(await candidate("main", root));
    }
    if (bots.length) sources.push({ app, home: root, bots });
  }
  const hermesHome = env.HERMES_HOME
    ? NodePath.resolve(env.HERMES_HOME)
    : NodePath.join(home, ".hermes");
  const hermesRoot =
    NodePath.basename(NodePath.dirname(hermesHome)) === "profiles"
      ? NodePath.dirname(NodePath.dirname(hermesHome))
      : hermesHome;
  if (await directory(hermesRoot)) {
    const bots: BotImportCandidate[] = [];
    if ((await safeChild(hermesRoot, "SOUL.md")) || (await safeChild(hermesRoot, "config.yaml"))) {
      bots.push(await candidate("default", hermesRoot));
    }
    const profiles = await safeChild(hermesRoot, "profiles");
    if (profiles) {
      for (const id of await folders(profiles)) {
        const path = NodePath.join(profiles, id);
        if ((await safeChild(path, "SOUL.md")) || (await safeChild(path, "config.yaml"))) {
          bots.push(await candidate(id, path));
        }
      }
    }
    if (bots.length) sources.push({ app: "hermes", home: hermesRoot, bots });
  }
  return sources;
}

async function countSensitive(root: string): Promise<number> {
  let count = 0;
  let remaining = MAX_SCAN_ENTRIES;
  const scan = async (path: string, depth: number): Promise<void> => {
    for (const entry of await entries(path)) {
      if (remaining-- <= 0) return;
      if (entry.isSymbolicLink()) continue;
      if (sensitiveName.test(entry.name)) {
        count++;
      } else if (depth > 0 && entry.isDirectory()) {
        await scan(NodePath.join(path, entry.name), depth - 1);
      }
    }
  };
  await scan(root, 3);
  return count;
}

function scheduleDrafts(value: unknown): BotScheduleDraft[] {
  const jobs = Array.isArray(value) ? value : record(value).jobs;
  if (!Array.isArray(jobs)) return [];
  const unique = new Map<string, BotScheduleDraft>();
  for (const [index, raw] of jobs.slice(0, MAX_ENTRIES).entries()) {
    const job = record(raw);
    const when = clean(job.when, 200);
    const what = clean(typeof raw === "string" ? raw : (job.what ?? job.name), 200);
    const rrule = clean(job.rrule ?? job.cron ?? record(job.schedule).expr, 200);
    const prompt = clean(job.prompt ?? record(job.payload).message, 20_000);
    if (!what && !prompt) continue;
    const id = clean(job.id, 120) || "imported-" + (index + 1);
    unique.set(what + "\n" + rrule + "\n" + prompt, {
      id,
      when,
      what,
      rrule,
      prompt,
      enabled: false,
    });
  }
  return [...unique.values()];
}

async function prepare(root: string) {
  let redactedLines = 0;
  let remaining = MAX_IMPORTED_WIRE_BYTES;
  const sanitize = (raw: string) => {
    let inPrivateKey = false;
    return raw
      .split(/\r?\n/u)
      .filter((line) => {
        const hidden = inPrivateKey || sensitiveLine.test(line);
        if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/u.test(line)) inPrivateKey = true;
        if (/-----END [A-Z ]*PRIVATE KEY-----/u.test(line)) inPrivateKey = false;
        if (hidden) redactedLines++;
        return !hidden;
      })
      .join(raw.includes("\r\n") ? "\r\n" : "\n");
  };
  const read = async (...parts: string[]) => {
    const raw = await textAt(root, parts);
    if (raw === null || raw.includes("\0")) return null;
    const text = sanitize(raw);
    remaining -= Buffer.byteLength(text);
    if (remaining < 0)
      throw new Home.BotHomeError({ code: "invalid", message: "导入内容超过大小上限。" });
    return text;
  };
  const readStructured = async (...parts: string[]) => {
    const raw = await textAt(root, parts);
    if (raw === null || raw.includes("\0")) return null;
    sanitize(raw);
    // Parse intact so a credential on one line cannot hide safe fields on other lines.
    return decodeJson(raw);
  };
  const metadata = record(await readStructured("bot.json"));
  const name = clean(metadata.name, 200) || (await sourceName(root, NodePath.basename(root)));
  const soul = (await read("SOUL.md")) ?? (await read("IDENTITY.md")) ?? (await read("AGENTS.md"));
  const memory = (await read("MEMORY.md")) ?? (await read("memories", "MEMORY.md"));
  const memoryTopics: BotMemoryTopic[] = [];
  const topicNames = new Set<string>();
  for (const folder of ["memory", "memories"]) {
    const path = await safeChild(root, folder);
    if (!path) continue;
    for (const entry of (await entries(path)).slice(0, MAX_ENTRIES)) {
      if (!entry.isFile() || !/\.md$/iu.test(entry.name) || /^memory\.md$/iu.test(entry.name))
        continue;
      const topic = entry.name.slice(0, -3);
      if (!validBotSegment(topic) || topicNames.has(topic.toLowerCase())) continue;
      const content = await read(folder, entry.name);
      if (content === null) continue;
      topicNames.add(topic.toLowerCase());
      memoryTopics.push({ topic, content });
    }
  }
  const skills: BotSkillEntry[] = [];
  const skillNames = new Set<string>();
  for (const parts of [["skills"], [".agents", "skills"], [".claude", "skills"]]) {
    const path = await safeChild(root, ...parts);
    if (!path) continue;
    for (const name of await folders(path)) {
      if (!validBotSegment(name) || skillNames.has(name.toLowerCase())) continue;
      const content = await read(...parts, name, "SKILL.md");
      if (content === null || !content.trim()) continue;
      skillNames.add(name.toLowerCase());
      skills.push({ name, content });
    }
  }
  const setup = record(await readStructured("import", "shared-setup.json"));
  const setupSchedules = scheduleDrafts(setup.schedules);
  const schedules = scheduleDrafts([
    ...scheduleDrafts(await readStructured("schedules.json")),
    ...scheduleDrafts(await readStructured("cron", "jobs.json")),
    ...setupSchedules,
    ...scheduleDrafts(setup.schedulesOff).filter(
      (draft) => !setupSchedules.some((schedule) => schedule.what === draft.what),
    ),
  ]);
  let avatarImage: BotAvatarUpload | undefined;
  for (const [ext, mime] of [...Object.entries(avatarFormats), ["jpg", "image/jpeg"]] as const) {
    const path = await safeChild(root, "avatar." + ext);
    const bytes = path && (await readBotBytes(path, MAX_BOT_AVATAR_BYTES));
    if (bytes && avatarFormat({ mime, bytes })) {
      avatarImage = { mime, bytes };
      break;
    }
  }
  const mascot = isBotMascotAvatar(metadata.avatar) ? metadata.avatar : null;
  const unsupportedConnectors = new Set<string>();
  for (const raw of [setup.connectors, setup.toolsToSignIn]) {
    if (!Array.isArray(raw)) continue;
    for (const value of raw) {
      const label = clean(typeof value === "string" ? value : record(value).name, 80);
      if (label && /^[\p{L}\p{N}][\p{L}\p{N} _.-]*$/u.test(label) && !sensitiveName.test(label)) {
        unsupportedConnectors.add(label);
      }
    }
  }
  const preview: BotImportPreviewPlan = {
    sourcePath: root,
    name,
    comesOver: {
      soul: Boolean(soul?.trim()),
      memoryFactCount: parseBotMemoryFacts(memory ?? "").length,
      memoryTopicCount: memoryTopics.length,
      skills: skills.map((skill) => skill.name),
      schedules,
      avatar: avatarImage ? "custom" : mascot,
    },
    staysBehind: {
      sensitiveFiles: await countSensitive(root),
      redactedLines,
      unsupportedConnectors: [...unsupportedConnectors],
    },
  };
  return { preview, soul, memory, memoryTopics, skills, schedules, mascot, avatarImage };
}

const attempt = <A>(task: () => Promise<A>): ImportEffect<A> =>
  Effect.tryPromise({
    try: task,
    catch: (cause) =>
      isBotHomeError(cause)
        ? cause
        : new Home.BotHomeError({
            code: pathKindError(cause, "ENOENT") ? "invalid" : "storage",
            message: "无法读取这个导入目录。",
            cause,
          }),
  });

const contains = (parent: string, child: string) => {
  const relative = NodePath.relative(parent, child);
  return (
    relative === "" ||
    (!NodePath.isAbsolute(relative) &&
      relative !== ".." &&
      !relative.startsWith(".." + NodePath.sep))
  );
};

const make = Effect.gen(function* () {
  const homes = yield* Home.BotHomeService;
  const { stateDir } = yield* ServerConfig;
  const platform = yield* HostProcess.Platform;
  const listSources = () => discover(NodeOS.homedir(), process.env);
  const sourcePath = async (input: string) => {
    const invalidSource = new Home.BotHomeError({
      code: "invalid",
      message: "请选择从来源列表中发现的助手目录。",
    });
    if (!NodePath.isAbsolute(input)) throw invalidSource;
    const requested = NodePath.resolve(input);
    const comparable = (path: string) => {
      if (platform === "darwin") {
        return path.toLowerCase().replace(/^\/private(?=\/(?:var|tmp)(?:\/|$))/u, "");
      }
      return platform === "win32" ? path.toLowerCase() : path;
    };

    for (const source of await listSources()) {
      for (const bot of source.bots) {
        if (
          NodePath.basename(requested).toLowerCase() !== NodePath.basename(bot.path).toLowerCase()
        )
          continue;
        if (!(await directory(bot.path))) continue;
        const allowed = await NodeFSP.realpath(bot.path).catch(() => null);
        if (
          allowed === null ||
          (comparable(requested) !== comparable(bot.path) &&
            comparable(requested) !== comparable(allowed))
        )
          continue;
        // A case-insensitive spelling still has to resolve to the discovered directory.
        const canonical = await NodeFSP.realpath(requested).catch(() => null);
        if (canonical === null || NodePath.relative(allowed, canonical) !== "") continue;
        const destination = await canonicalBotPath(NodePath.join(stateDir, "bots"));
        if (contains(allowed, destination) || contains(destination, allowed)) {
          throw new Home.BotHomeError({
            code: "invalid",
            message: "请选择微光助手目录之外的来源。",
          });
        }
        return allowed;
      }
    }
    throw invalidSource;
  };

  return BotImportService.of({
    listSources: Effect.fn("BotImportService.listSources")(() => attempt(listSources)),
    previewImport: Effect.fn("BotImportService.previewImport")((path) =>
      attempt(async () => (await prepare(await sourcePath(path))).preview),
    ),
    executeImport: Effect.fn("BotImportService.executeImport")(function* (input) {
      const data = yield* attempt(async () => prepare(await sourcePath(input.sourcePath)));
      const avatar = input.avatar ?? (data.avatarImage ? "custom" : (data.mascot ?? undefined));
      return yield* homes.create(
        {
          name: input.name ?? data.preview.name,
          ...(input.threadId !== undefined ? { threadId: input.threadId } : {}),
          ...(avatar !== undefined ? { avatar } : {}),
        },
        {
          ...(input.includeSoul !== false && data.soul?.trim() ? { soul: data.soul } : {}),
          ...(input.includeMemory !== false
            ? {
                ...(data.memory !== null ? { memory: data.memory } : {}),
                memoryTopics: data.memoryTopics,
              }
            : {}),
          ...(input.includeSkills !== false ? { skills: data.skills } : {}),
          ...(avatar === "custom" && data.avatarImage ? { avatarImage: data.avatarImage } : {}),
          schedules: data.schedules,
        },
      );
    }),
  });
});

export const layer = Layer.effect(BotImportService, make);
