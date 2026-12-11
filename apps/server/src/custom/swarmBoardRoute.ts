// @effect-diagnostics nodeBuiltinImport:off - bounded read-only file tail reads and lstat symlink guards require direct Node fs/path APIs.
import * as Input from "./customInput.ts";
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { AuthOrchestrationReadScope } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { ServerConfig } from "../config.ts";
import { authenticateRawRouteWithScope } from "../http.ts";

export const SWARM_BOARDS_PATH = "/api/custom/swarm-boards";

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 30;
const DEFAULT_BOARD_TAIL = 40;
const MAX_BOARD_TAIL = 100;
const validBoardQuery = Input.queryValidator({
  limit: Input.queryInteger(1, MAX_LIMIT),
  boardTail: Input.queryInteger(0, MAX_BOARD_TAIL),
  fresh: Input.queryFlag,
  refresh: Input.queryFlag,
  activeOnly: Input.queryFlag,
  includeStale: Input.queryFlag,
});
const MAX_FILE_BYTES = 512 * 1024;
const MAX_MESSAGE_TEXT_CHARS = 2_000;
const MAX_RESPONSE_BYTES = 512 * 1024;
const DEFAULT_CACHE_TTL_MS = 2_500;
const MAX_CACHE_ENTRIES = 64;
const MAX_CACHED_FILES = 512;
const MAX_CACHED_FILE_BYTES = 8 * 1024 * 1024;
const BRAIN_SCAN_CONCURRENCY = 8;
const MAX_PROFILES_PER_ROOT = 64;
const MAX_BRAINS_PER_PROFILE = 500;
const IDLE_NO_RUNNING_TIMEOUT_MS = 30 * 60 * 1000;
const COORDINATOR_ONLY_TIMEOUT_MS = 15 * 60 * 1000;
const STALE_COMPLETED_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const JSON_HEADERS = { "cache-control": "no-store" } as const;

export type SwarmBoardStatus = "active" | "completed";

interface SwarmBoardGoal {
  readonly title: string;
  readonly line: string;
}

interface SwarmBoardTask {
  readonly id: string;
  readonly description: string;
}

interface SwarmBoardThreadGroup {
  readonly id: string;
  readonly title: string;
  readonly goal: string;
  readonly tasks: ReadonlyArray<string>;
}

export interface SwarmBoardMember {
  readonly name: string;
  readonly conversationId: string | null;
  readonly role: string;
  readonly model: string | null;
  readonly phase: string;
  readonly desiredState: string;
  readonly killed: boolean;
  readonly lastReadSeq: number;
}

export interface SwarmBoardMessage {
  readonly seq: number;
  readonly agent: string;
  readonly text: string;
  readonly time: string;
  readonly kind: string | null;
  readonly truncated?: boolean;
}

export interface SwarmBoardSummary {
  readonly swarmId: string;
  readonly conversationId: string;
  readonly rootKey: string;
  readonly nativeAvailable: boolean;
  readonly status: SwarmBoardStatus;
  readonly title: string;
  readonly backend: string;
  readonly createdAt: string | null;
  readonly updatedAt: string;
  readonly goal: SwarmBoardGoal | null;
  readonly tasks: ReadonlyArray<SwarmBoardTask>;
  readonly threads: ReadonlyArray<SwarmBoardThreadGroup>;
  readonly members: ReadonlyArray<SwarmBoardMember>;
  readonly messages: ReadonlyArray<SwarmBoardMessage>;
  readonly counts: {
    readonly totalMembers: number;
    readonly activeMembers: number;
    readonly runningMembers: number;
    readonly waitingMembers: number;
    readonly killedMembers: number;
    readonly totalWorkers: number;
    readonly activeWorkers: number;
    readonly runningWorkers: number;
    readonly messageCount: number;
    readonly lastSeq: number;
  };
  readonly truncatedBoard: boolean;
  readonly hasPlan: boolean;
}

export interface SwarmBoardsResponse {
  readonly scannedAt: string;
  readonly boards: ReadonlyArray<SwarmBoardSummary>;
  readonly truncated: boolean;
}

interface ScanSwarmBoardsOptions {
  readonly fileCache?: SwarmFileCache | undefined;
  readonly fresh?: boolean | undefined;
  readonly appDataRoots?: ReadonlyArray<string> | undefined;
  readonly limit?: number | undefined;
  readonly boardTail?: number | undefined;
  readonly nowMs?: number | undefined;
  readonly activeOnly?: boolean | undefined;
  readonly includeStale?: boolean | undefined;
}

function clampInteger(raw: string | null, fallback: number, min: number, max: number): number {
  if (raw === null || raw.trim().length === 0) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, parsed));
}

function normalizeLimit(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return DEFAULT_LIMIT;
  return Math.max(1, Math.min(MAX_LIMIT, Math.trunc(value)));
}

function normalizeBoardTail(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return DEFAULT_BOARD_TAIL;
  return Math.max(0, Math.min(MAX_BOARD_TAIL, Math.trunc(value)));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readNonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function truncateMessageText(raw: string): {
  readonly text: string;
  readonly truncated: boolean;
} {
  if (raw.length <= MAX_MESSAGE_TEXT_CHARS) {
    return { text: raw, truncated: false };
  }
  let cut = MAX_MESSAGE_TEXT_CHARS - 1;
  const lastCodeUnit = raw.charCodeAt(cut - 1);
  if (lastCodeUnit >= 0xd800 && lastCodeUnit <= 0xdbff) {
    cut -= 1;
  }
  return { text: `${raw.slice(0, cut)}…`, truncated: true };
}

export function isPathInsideRoot(rootRealPath: string, candidateRealPath: string): boolean {
  const relative = NodePath.relative(rootRealPath, candidateRealPath);
  return relative === "" || (!relative.startsWith("..") && !NodePath.isAbsolute(relative));
}

async function statRealDirectory(dirPath: string): Promise<boolean> {
  try {
    const stat = await NodeFSP.lstat(dirPath);
    return !stat.isSymbolicLink() && stat.isDirectory();
  } catch {
    return false;
  }
}

async function readDirNamesBounded(dirPath: string, maxEntries: number): Promise<string[]> {
  try {
    const entries = await NodeFSP.readdir(dirPath, { withFileTypes: true });
    const names: string[] = [];
    for (const entry of entries) {
      if (names.length >= maxEntries) break;
      if (entry.isSymbolicLink() || !entry.isDirectory()) continue;
      names.push(entry.name);
    }
    return names;
  } catch {
    return [];
  }
}

interface CachedSwarmFile<A> {
  readonly revision: string;
  readonly realPath: string;
  readonly size: number;
  readonly data: A;
  readonly mtimeMs: number;
}

function makeSwarmFileReader<A>(parse: (raw: string, readFromTail: boolean) => A, tail: boolean) {
  const cache = new Map<string, CachedSwarmFile<A>>();
  let cachedBytes = 0;
  const evict = (path: string) => {
    const entry = cache.get(path);
    if (entry !== undefined) {
      cachedBytes -= entry.size;
      cache.delete(path);
    }
  };
  return async (
    filePath: string,
    rootRealPath: string,
    fresh: boolean,
  ): Promise<CachedSwarmFile<A> | null> => {
    try {
      const stat = await NodeFSP.lstat(filePath, { bigint: true });
      if (!stat.isFile() || (!tail && stat.size > MAX_FILE_BYTES)) return null;
      const revision = `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;
      const cached = cache.get(filePath);
      if (
        !fresh &&
        cached?.revision === revision &&
        isPathInsideRoot(rootRealPath, cached.realPath)
      ) {
        cache.delete(filePath);
        cache.set(filePath, cached);
        return cached;
      }

      const realPath = await NodeFSP.realpath(filePath);
      if (!isPathInsideRoot(rootRealPath, realPath)) return null;
      const handle = await NodeFSP.open(realPath, "r");
      try {
        const readFromTail = stat.size > MAX_FILE_BYTES;
        const size = readFromTail ? MAX_FILE_BYTES : Number(stat.size);
        const startOffset = readFromTail ? Number(stat.size) - size : 0;
        const buffer = Buffer.allocUnsafe(size);
        const { bytesRead } = await handle.read(buffer, 0, size, startOffset);
        let raw = buffer.subarray(0, bytesRead).toString("utf8");
        if (readFromTail) {
          const firstNewline = raw.indexOf("\n");
          raw = firstNewline >= 0 ? raw.slice(firstNewline + 1) : "";
        }
        const data = parse(raw, readFromTail);
        const entry = { revision, realPath, size, data, mtimeMs: Number(stat.mtimeNs) / 1e6 };
        evict(filePath);
        cache.set(filePath, entry);
        cachedBytes += size;
        for (const key of cache.keys()) {
          if (cache.size <= MAX_CACHED_FILES && cachedBytes <= MAX_CACHED_FILE_BYTES) break;
          evict(key);
        }
        return entry;
      } finally {
        await handle.close().catch(() => undefined);
      }
    } catch {
      return null;
    }
  };
}

function parseBoardFile(raw: string, readFromTail: boolean) {
  const parsedMessages: SwarmBoardMessage[] = [];
  let lastSeq = 0;
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (!isRecord(parsed)) continue;
    const seq =
      typeof parsed.seq === "number" && Number.isFinite(parsed.seq) ? Math.trunc(parsed.seq) : 0;
    const agent = readNonEmptyString(parsed.agent) ?? "unknown";
    const rawText = typeof parsed.text === "string" ? parsed.text : "";
    const { text, truncated: textTruncated } = truncateMessageText(rawText);
    const time = readNonEmptyString(parsed.time) ?? "";
    const kind = readNonEmptyString(parsed.kind);
    if (seq > lastSeq) lastSeq = seq;
    parsedMessages.push(
      textTruncated
        ? { seq, agent, text, time, kind, truncated: true }
        : { seq, agent, text, time, kind },
    );
  }

  return {
    messages: parsedMessages.slice(-MAX_BOARD_TAIL),
    totalParsedCount: parsedMessages.length,
    lastSeq,
    readFromTail,
  };
}

function makeSwarmFileCache() {
  return {
    json: makeSwarmFileReader((raw): unknown => JSON.parse(raw), false),
    board: makeSwarmFileReader(parseBoardFile, true),
  };
}

type SwarmFileCache = ReturnType<typeof makeSwarmFileCache>;

function parsePlan(raw: unknown): {
  readonly goal: SwarmBoardGoal | null;
  readonly tasks: ReadonlyArray<SwarmBoardTask>;
  readonly threads: ReadonlyArray<SwarmBoardThreadGroup>;
} {
  if (!isRecord(raw)) {
    return { goal: null, tasks: [], threads: [] };
  }

  let goal: SwarmBoardGoal | null = null;
  if (isRecord(raw.goal)) {
    const title = readNonEmptyString(raw.goal.title) ?? "";
    const line = readNonEmptyString(raw.goal.line) ?? "";
    if (title.length > 0 || line.length > 0) {
      goal = { title, line };
    }
  }

  const tasks: SwarmBoardTask[] = [];
  if (isRecord(raw.tasks)) {
    for (const [id, value] of Object.entries(raw.tasks)) {
      if (typeof value === "string") {
        tasks.push({ id, description: value.trim() });
      } else if (isRecord(value)) {
        const desc =
          readNonEmptyString(value.description) ??
          readNonEmptyString(value.title) ??
          readNonEmptyString(value.summary) ??
          "";
        tasks.push({ id, description: desc });
      }
    }
  } else if (Array.isArray(raw.tasks)) {
    for (const item of raw.tasks) {
      if (!isRecord(item)) continue;
      const id = readNonEmptyString(item.id) ?? readNonEmptyString(item.name);
      if (!id) continue;
      const description =
        readNonEmptyString(item.description) ?? readNonEmptyString(item.title) ?? "";
      tasks.push({ id, description });
    }
  }

  const threads: SwarmBoardThreadGroup[] = [];
  if (Array.isArray(raw.threads)) {
    for (const entry of raw.threads) {
      if (!isRecord(entry)) continue;
      const id = readNonEmptyString(entry.id) ?? `group-${threads.length + 1}`;
      const title = readNonEmptyString(entry.title) ?? id;
      const groupGoal = readNonEmptyString(entry.goal) ?? "";
      const groupTasks = Array.isArray(entry.tasks)
        ? entry.tasks.filter((task): task is string => typeof task === "string" && task.length > 0)
        : [];
      threads.push({ id, title, goal: groupGoal, tasks: groupTasks });
    }
  }

  return { goal, tasks, threads };
}

function isCoordinatorMember(member: Pick<SwarmBoardMember, "role" | "name">): boolean {
  return (
    member.role.trim().toLowerCase() === "coordinator" ||
    member.name.trim().toLowerCase() === "coordinator"
  );
}

function memberSortRank(member: SwarmBoardMember): number {
  const coordinator = isCoordinatorMember(member);
  if (coordinator && !member.killed) return 0;
  if (!member.killed && member.phase.toUpperCase() === "RUNNING") return 1;
  if (!member.killed && member.phase.toUpperCase() === "WAITING") return 2;
  if (!member.killed) return 3;
  return coordinator ? 4 : 5;
}

function parseMembers(raw: unknown): {
  readonly title: string | null;
  readonly members: ReadonlyArray<SwarmBoardMember>;
} {
  if (!isRecord(raw)) {
    return { title: null, members: [] };
  }
  const title = readNonEmptyString(raw.title);
  const members: SwarmBoardMember[] = [];
  if (isRecord(raw.members)) {
    for (const [name, entry] of Object.entries(raw.members)) {
      if (!isRecord(entry)) continue;
      const rawPhase = readNonEmptyString(entry.phase)?.toUpperCase() ?? "UNKNOWN";
      const desiredState = readNonEmptyString(entry.desired_state)?.toUpperCase() ?? rawPhase;
      const wakeMode = readNonEmptyString(entry.wake_mode)?.toLowerCase() ?? null;
      const killed = entry.killed === true || rawPhase === "KILLED";
      // Native swarm persists wake_mode="mentions"|"all" when a running member parks in swarm_wait.
      const phase =
        !killed && rawPhase === "RUNNING" && (wakeMode === "mentions" || wakeMode === "all")
          ? "WAITING"
          : rawPhase;
      const model =
        readNonEmptyString(entry.applied_model) ??
        readNonEmptyString(entry.model) ??
        readNonEmptyString(entry.desired_model);
      const lastReadSeq =
        typeof entry.last_read_seq === "number" && Number.isFinite(entry.last_read_seq)
          ? Math.max(0, Math.trunc(entry.last_read_seq))
          : 0;
      members.push({
        name,
        conversationId: readNonEmptyString(entry.conversation_id),
        role: readNonEmptyString(entry.role) ?? "worker",
        model,
        phase,
        desiredState,
        killed,
        lastReadSeq,
      });
    }
  }
  members.sort(
    (left, right) =>
      memberSortRank(left) - memberSortRank(right) || left.name.localeCompare(right.name),
  );
  return { title, members };
}

async function readSingleSwarmDir(input: {
  readonly swarmDir: string;
  readonly brainId: string;
  readonly root: SwarmAppDataRoot;
  readonly boardTail: number;
  readonly nowMs: number;
  readonly fileCache: SwarmFileCache;
  readonly fresh: boolean;
}): Promise<{ readonly summary: SwarmBoardSummary; readonly updatedAtMs: number } | null> {
  if (!(await statRealDirectory(input.swarmDir))) {
    return null;
  }
  let swarmRealPath: string;
  try {
    swarmRealPath = await NodeFSP.realpath(input.swarmDir);
  } catch {
    return null;
  }
  const rootRealPath = input.root.appDataDir;
  if (!isPathInsideRoot(rootRealPath, swarmRealPath)) {
    return null;
  }

  const [swarmFile, planFile, membersFile, boardFile] = await Promise.all([
    input.fileCache.json(NodePath.join(swarmRealPath, "swarm.json"), rootRealPath, input.fresh),
    input.fileCache.json(NodePath.join(swarmRealPath, "plan.json"), rootRealPath, input.fresh),
    input.fileCache.json(NodePath.join(swarmRealPath, "members.json"), rootRealPath, input.fresh),
    input.fileCache.board(NodePath.join(swarmRealPath, "board.jsonl"), rootRealPath, input.fresh),
  ]);

  if (swarmFile === null && planFile === null && membersFile === null && boardFile === null) {
    return null;
  }

  const swarmRecord = swarmFile && isRecord(swarmFile.data) ? swarmFile.data : null;
  const swarmId = readNonEmptyString(swarmRecord?.swarm_id) ?? input.brainId;
  const backend = readNonEmptyString(swarmRecord?.backend) ?? "local";
  const createdAt = readNonEmptyString(swarmRecord?.created_at);
  const parsedPlan = parsePlan(planFile?.data);
  const parsedMembers = parseMembers(membersFile?.data);

  const mtimeCandidates = [
    swarmFile?.mtimeMs,
    planFile?.mtimeMs,
    membersFile?.mtimeMs,
    boardFile?.mtimeMs,
    createdAt ? Date.parse(createdAt) : Number.NaN,
  ].filter((value): value is number => typeof value === "number" && Number.isFinite(value));
  const updatedAtMs = mtimeCandidates.length > 0 ? Math.max(...mtimeCandidates) : input.nowMs;

  let rawActiveMembers = 0;
  let rawRunningMembers = 0;
  let rawWaitingMembers = 0;
  let rawKilledMembers = 0;
  let totalWorkers = 0;
  let rawActiveWorkers = 0;
  let rawRunningWorkers = 0;
  let maxMemberSeq = 0;
  for (const member of parsedMembers.members) {
    if (member.lastReadSeq > maxMemberSeq) maxMemberSeq = member.lastReadSeq;
    const isWorker = !isCoordinatorMember(member);
    if (isWorker) {
      totalWorkers += 1;
    }
    if (member.killed) {
      rawKilledMembers += 1;
    } else {
      rawActiveMembers += 1;
      if (isWorker) {
        rawActiveWorkers += 1;
      }
      if (member.phase === "RUNNING") {
        rawRunningMembers += 1;
        if (isWorker) {
          rawRunningWorkers += 1;
        }
      } else if (member.phase === "WAITING") {
        rawWaitingMembers += 1;
      }
    }
  }

  const ageMs = Math.max(0, input.nowMs - updatedAtMs);
  const allWorkersKilled = totalWorkers > 0 && rawActiveWorkers === 0;
  const coordinatorOnlyTimedOut = totalWorkers === 0 && ageMs > COORDINATOR_ONLY_TIMEOUT_MS;
  const idleTimedOut = rawRunningMembers === 0 && ageMs > IDLE_NO_RUNNING_TIMEOUT_MS;
  const status: SwarmBoardStatus =
    rawActiveMembers === 0 || allWorkersKilled || coordinatorOnlyTimedOut || idleTimedOut
      ? "completed"
      : "active";

  // Native swarms never mark coordinator as killed on disk; normalize completed boards so UIs never show zombie online counts.
  const members: ReadonlyArray<SwarmBoardMember> =
    status === "completed"
      ? parsedMembers.members
          .map((member) =>
            member.killed
              ? member
              : {
                  ...member,
                  phase: "KILLED",
                  desiredState: "KILLED",
                  killed: true,
                },
          )
          .toSorted(
            (left, right) =>
              memberSortRank(left) - memberSortRank(right) || left.name.localeCompare(right.name),
          )
      : parsedMembers.members;

  const activeMembers = status === "completed" ? 0 : rawActiveMembers;
  const runningMembers = status === "completed" ? 0 : rawRunningMembers;
  const waitingMembers = status === "completed" ? 0 : rawWaitingMembers;
  const killedMembers = status === "completed" ? members.length : rawKilledMembers;
  const activeWorkers = status === "completed" ? 0 : rawActiveWorkers;
  const runningWorkers = status === "completed" ? 0 : rawRunningWorkers;

  const title = parsedMembers.title ?? parsedPlan.goal?.title ?? swarmId;
  const board = boardFile?.data;
  const messages = input.boardTail === 0 ? [] : (board?.messages.slice(-input.boardTail) ?? []);
  const lastSeq = Math.max(board?.lastSeq ?? 0, maxMemberSeq);

  return {
    updatedAtMs,
    summary: {
      swarmId,
      conversationId: input.brainId,
      rootKey: input.root.rootKey,
      nativeAvailable: input.root.nativeBoardDir !== null,
      status,
      title,
      backend,
      createdAt,
      updatedAt: DateTime.formatIso(DateTime.makeUnsafe(updatedAtMs)),
      goal: parsedPlan.goal,
      tasks: parsedPlan.tasks,
      threads: parsedPlan.threads,
      members,
      messages,
      counts: {
        totalMembers: members.length,
        activeMembers,
        runningMembers,
        waitingMembers,
        killedMembers,
        totalWorkers,
        activeWorkers,
        runningWorkers,
        messageCount: board?.totalParsedCount ?? 0,
        lastSeq,
      },
      truncatedBoard:
        board !== undefined && (board.readFromTail || board.totalParsedCount > input.boardTail),
      hasPlan: planFile !== null,
    },
  };
}

function isAntigravityProviderRootPath(resolvedPath: string): boolean {
  return (
    NodePath.basename(resolvedPath).toLowerCase() === "antigravity" &&
    NodePath.basename(NodePath.dirname(resolvedPath)).toLowerCase() === "providers"
  );
}

async function resolveAntigravityProviderRoots(
  rawRoots: ReadonlyArray<string>,
): Promise<readonly string[]> {
  const candidates = new Set<string>();
  const resolvedRoots = new Set<string>();

  for (const rawRoot of rawRoots) {
    const trimmed = rawRoot.trim();
    if (trimmed.length === 0) continue;
    const resolved = NodePath.resolve(trimmed);
    if (isAntigravityProviderRootPath(resolved)) {
      candidates.add(resolved);
    } else {
      candidates.add(NodePath.join(resolved, "providers", "antigravity"));
    }
  }

  for (const candidate of candidates) {
    if (!(await statRealDirectory(candidate))) continue;
    try {
      const realCandidate = await NodeFSP.realpath(candidate);
      resolvedRoots.add(realCandidate);
    } catch {
      continue;
    }
  }

  return [...resolvedRoots];
}

function applyResponseByteBudget(input: {
  readonly scannedAt: string;
  readonly orderedBoards: ReadonlyArray<SwarmBoardSummary>;
  readonly maxBytes: number;
}): SwarmBoardsResponse {
  // Measure shell with truncated:false (1 byte longer than truncated:true) as a conservative floor.
  let usedBytes = Buffer.byteLength(
    JSON.stringify({ scannedAt: input.scannedAt, boards: [], truncated: false }),
    "utf8",
  );
  const boards: SwarmBoardSummary[] = [];
  let truncated = false;

  for (const board of input.orderedBoards) {
    const separatorBytes = boards.length > 0 ? 1 : 0;
    const fullBoardBytes = Buffer.byteLength(JSON.stringify(board), "utf8");
    if (usedBytes + separatorBytes + fullBoardBytes <= input.maxBytes) {
      boards.push(board);
      usedBytes += separatorBytes + fullBoardBytes;
      continue;
    }

    truncated = true;
    const emptyMessagesBoard: SwarmBoardSummary = {
      ...board,
      messages: [],
      truncatedBoard: board.truncatedBoard || board.messages.length > 0,
    };
    const skeletonBytes = Buffer.byteLength(JSON.stringify(emptyMessagesBoard), "utf8");
    if (usedBytes + separatorBytes + skeletonBytes > input.maxBytes) {
      break;
    }

    let remainingMessageBytes = input.maxBytes - usedBytes - separatorBytes - skeletonBytes;
    const keptMessagesReversed: SwarmBoardMessage[] = [];
    for (let index = board.messages.length - 1; index >= 0; index -= 1) {
      const message = board.messages[index]!;
      const messageBytes = Buffer.byteLength(JSON.stringify(message), "utf8");
      const messageSeparatorBytes = keptMessagesReversed.length > 0 ? 1 : 0;
      if (messageBytes + messageSeparatorBytes > remainingMessageBytes) {
        break;
      }
      keptMessagesReversed.push(message);
      remainingMessageBytes -= messageBytes + messageSeparatorBytes;
    }
    keptMessagesReversed.reverse();
    boards.push({
      ...emptyMessagesBoard,
      messages: keptMessagesReversed,
    });
    break;
  }

  return {
    scannedAt: input.scannedAt,
    boards,
    truncated,
  };
}

export interface SwarmScanSources {
  readonly roots: ReadonlyArray<string>;
  readonly appDataRoots: ReadonlyArray<string>;
}

export interface SwarmAppDataRoot {
  readonly rootKey: string;
  readonly appDataDir: string;
  readonly nativeBoardDir: string | null;
}

const NATIVE_BOARD_REQUIRED_FILES = ["main.mjs", "index.html", "app.js", "hive.js", "styles.css"];

export function swarmRootKey(appDataRealPath: string): string {
  return NodeCrypto.createHash("sha256").update(appDataRealPath).digest("hex").slice(0, 16);
}

function defaultGeminiAntigravityDir(): string {
  return NodePath.join(NodeOS.homedir(), ".gemini", "antigravity");
}

async function discoverNativeSwarmBoardDir(appDataDir: string): Promise<string | null> {
  const boardDir = NodePath.join(
    appDataDir,
    "builtin",
    "plugins",
    "swarm",
    "sidecars",
    "swarm_board",
  );
  try {
    const realBoardDir = await NodeFSP.realpath(boardDir);
    const stats = await Promise.all(
      NATIVE_BOARD_REQUIRED_FILES.map((name) => NodeFSP.stat(NodePath.join(realBoardDir, name))),
    );
    return stats.every((stat) => stat.isFile()) ? realBoardDir : null;
  } catch {
    return null;
  }
}

async function resolveAppDataCandidate(rawDir: string): Promise<string | null> {
  if (!(await statRealDirectory(rawDir))) return null;
  if (!(await statRealDirectory(NodePath.join(rawDir, "brain")))) return null;
  try {
    return await NodeFSP.realpath(rawDir);
  } catch {
    return null;
  }
}

export async function discoverSwarmAppDataRoots(
  sources: SwarmScanSources,
): Promise<ReadonlyArray<SwarmAppDataRoot>> {
  const appDataDirs = new Set<string>();
  for (const providerRoot of await resolveAntigravityProviderRoots(sources.roots)) {
    for (const profile of await readDirNamesBounded(providerRoot, MAX_PROFILES_PER_ROOT)) {
      const appDataDir = await resolveAppDataCandidate(
        NodePath.join(providerRoot, profile, "antigravity-acp"),
      );
      if (appDataDir !== null) appDataDirs.add(appDataDir);
    }
  }
  for (const rawRoot of sources.appDataRoots) {
    const trimmed = rawRoot.trim();
    if (trimmed.length === 0) continue;
    const appDataDir = await resolveAppDataCandidate(NodePath.resolve(trimmed));
    if (appDataDir !== null) appDataDirs.add(appDataDir);
  }

  const discovered = await Promise.all(
    [...appDataDirs].map(async (appDataDir) => ({
      appDataDir,
      ownBoardDir: await discoverNativeSwarmBoardDir(appDataDir),
    })),
  );
  const fallbackBoardDir = discovered.find((entry) => entry.ownBoardDir !== null)?.ownBoardDir;
  return discovered.map((entry) => ({
    rootKey: swarmRootKey(entry.appDataDir),
    appDataDir: entry.appDataDir,
    nativeBoardDir: entry.ownBoardDir ?? fallbackBoardDir ?? null,
  }));
}

export async function resolveSwarmAppDataRootByKey(
  rootKey: string,
  sources: SwarmScanSources,
): Promise<SwarmAppDataRoot | null> {
  const roots = await discoverSwarmAppDataRoots(sources);
  return roots.find((root) => root.rootKey === rootKey) ?? null;
}

function statusSortRank(status: SwarmBoardStatus): number {
  return status === "active" ? 0 : 1;
}

export async function scanSwarmBoards(
  roots: ReadonlyArray<string>,
  options: ScanSwarmBoardsOptions = {},
): Promise<SwarmBoardsResponse> {
  const limit = normalizeLimit(options.limit);
  const boardTail = normalizeBoardTail(options.boardTail);
  const nowMs = options.nowMs ?? DateTime.toEpochMillis(DateTime.nowUnsafe());
  const activeOnly = options.activeOnly === true;
  const includeStale = options.includeStale === true;
  const fileCache = options.fileCache ?? makeSwarmFileCache();
  const appDataRoots = await discoverSwarmAppDataRoots({
    roots,
    appDataRoots: options.appDataRoots ?? [],
  });

  const bySwarmId = new Map<
    string,
    { readonly summary: SwarmBoardSummary; readonly updatedAtMs: number }
  >();

  for (const root of appDataRoots) {
    const brainRoot = NodePath.join(root.appDataDir, "brain");
    const brainIds = await readDirNamesBounded(brainRoot, MAX_BRAINS_PER_PROFILE);
    for (let offset = 0; offset < brainIds.length; offset += BRAIN_SCAN_CONCURRENCY) {
      const parsedBoards = await Promise.all(
        brainIds.slice(offset, offset + BRAIN_SCAN_CONCURRENCY).map(async (brainId) => {
          const sysGenDir = NodePath.join(brainRoot, brainId, ".system_generated");
          if (!(await statRealDirectory(sysGenDir))) return null;
          return readSingleSwarmDir({
            swarmDir: NodePath.join(sysGenDir, "swarm"),
            brainId,
            root,
            boardTail,
            nowMs,
            fileCache,
            fresh: options.fresh === true,
          });
        }),
      );
      for (const parsed of parsedBoards) {
        if (parsed === null) continue;
        const existing = bySwarmId.get(parsed.summary.swarmId);
        if (!existing || parsed.updatedAtMs > existing.updatedAtMs) {
          bySwarmId.set(parsed.summary.swarmId, parsed);
        }
      }
    }
  }

  const ordered = [...bySwarmId.values()]
    .filter((entry) => {
      if (activeOnly && entry.summary.status !== "active") {
        return false;
      }
      if (
        !includeStale &&
        entry.summary.status === "completed" &&
        nowMs - entry.updatedAtMs > STALE_COMPLETED_RETENTION_MS
      ) {
        return false;
      }
      return true;
    })
    .toSorted(
      (left, right) =>
        statusSortRank(left.summary.status) - statusSortRank(right.summary.status) ||
        right.updatedAtMs - left.updatedAtMs ||
        left.summary.swarmId.localeCompare(right.summary.swarmId),
    )
    .slice(0, limit)
    .map((entry) => entry.summary);

  return applyResponseByteBudget({
    scannedAt: DateTime.formatIso(DateTime.makeUnsafe(nowMs)),
    orderedBoards: ordered,
    maxBytes: MAX_RESPONSE_BYTES,
  });
}

function resolveDefaultScanRootsFromStateDir(stateDir: string): readonly string[] {
  return [NodePath.join(NodePath.resolve(stateDir), "providers", "antigravity")];
}

export interface SwarmScanSourceOptions {
  readonly scanRoots?: ReadonlyArray<string> | undefined;
  readonly appDataRoots?: ReadonlyArray<string> | undefined;
}

export const resolveSwarmScanSources = Effect.fnUntraced(function* (
  options: SwarmScanSourceOptions | undefined,
) {
  if (options?.scanRoots !== undefined) {
    const sources: SwarmScanSources = {
      roots: options.scanRoots,
      appDataRoots: options.appDataRoots ?? [],
    };
    return sources;
  }
  const configOption = yield* Effect.serviceOption(ServerConfig);
  const sources: SwarmScanSources = {
    roots: Option.isSome(configOption)
      ? resolveDefaultScanRootsFromStateDir(configOption.value.stateDir)
      : [],
    appDataRoots: options?.appDataRoots ?? [defaultGeminiAntigravityDir()],
  };
  return sources;
});

class SwarmScanError {
  readonly _tag = "SwarmScanError";
  readonly cause: unknown;
  constructor(cause: unknown) {
    this.cause = cause;
  }
}

interface SwarmBoardCacheEntry {
  readonly cachedAtMs: number;
  readonly payload: SwarmBoardsResponse;
}

function parseBooleanQueryParam(raw: string | null): boolean {
  const normalized = raw?.trim().toLowerCase();
  return normalized === "1" || normalized === "true";
}

function buildSwarmBoardCacheKey(
  sources: SwarmScanSources,
  limit: number,
  boardTail: number,
  activeOnly: boolean,
  includeStale: boolean,
): string {
  return [
    limit,
    boardTail,
    activeOnly ? "1" : "0",
    includeStale ? "1" : "0",
    ...sources.roots,
    "",
    ...sources.appDataRoots,
  ].join("\u0000");
}

function jsonError(status: number, error: string, code: string) {
  return HttpServerResponse.jsonUnsafe({ error, code }, { status, headers: JSON_HEADERS });
}

export function createSwarmBoardRouteLayer(options?: {
  readonly scanRoots?: ReadonlyArray<string> | undefined;
  readonly appDataRoots?: ReadonlyArray<string> | undefined;
  readonly cacheTtlMs?: number | undefined;
  readonly scanBoards?: typeof scanSwarmBoards | undefined;
  readonly nowMs?: number | undefined;
  readonly now?: (() => number) | undefined;
}) {
  const cacheTtlMs =
    typeof options?.cacheTtlMs === "number" && Number.isFinite(options.cacheTtlMs)
      ? Math.max(0, Math.trunc(options.cacheTtlMs))
      : DEFAULT_CACHE_TTL_MS;
  const runScan = options?.scanBoards ?? scanSwarmBoards;
  const fileCache = makeSwarmFileCache();
  const cache = new Map<string, SwarmBoardCacheEntry>();
  const inFlight = new Map<string, Promise<SwarmBoardsResponse>>();

  const writeCache = (cacheKey: string, cachedAtMs: number, payload: SwarmBoardsResponse) => {
    if (cacheTtlMs <= 0) return;
    for (const [key, entry] of cache) {
      if (cachedAtMs < entry.cachedAtMs || cachedAtMs - entry.cachedAtMs >= cacheTtlMs) {
        cache.delete(key);
      }
    }
    const existing = cache.get(cacheKey);
    if (existing !== undefined && cachedAtMs < existing.cachedAtMs) {
      return;
    }
    cache.delete(cacheKey);
    cache.set(cacheKey, { cachedAtMs, payload });
    while (cache.size > MAX_CACHE_ENTRIES) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey === undefined) break;
      cache.delete(oldestKey);
    }
  };

  return HttpRouter.add(
    "GET",
    SWARM_BOARDS_PATH,
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationReadScope);
      const request = yield* HttpServerRequest.HttpServerRequest;
      const parsedUrl = new URL(request.url, "http://127.0.0.1");
      if (!validBoardQuery(parsedUrl.searchParams)) return Input.invalidQuery();
      const limit = clampInteger(parsedUrl.searchParams.get("limit"), DEFAULT_LIMIT, 1, MAX_LIMIT);
      const boardTail = clampInteger(
        parsedUrl.searchParams.get("boardTail"),
        DEFAULT_BOARD_TAIL,
        0,
        MAX_BOARD_TAIL,
      );
      const bypassCache =
        parseBooleanQueryParam(parsedUrl.searchParams.get("fresh")) ||
        parseBooleanQueryParam(parsedUrl.searchParams.get("refresh"));
      const activeOnly = parseBooleanQueryParam(parsedUrl.searchParams.get("activeOnly"));
      const includeStale = parseBooleanQueryParam(parsedUrl.searchParams.get("includeStale"));

      const sources = yield* resolveSwarmScanSources(options);
      const nowMs = options?.now
        ? options.now()
        : (options?.nowMs ?? (yield* Clock.currentTimeMillis));
      const cacheKey = buildSwarmBoardCacheKey(sources, limit, boardTail, activeOnly, includeStale);

      if (cacheTtlMs > 0 && !bypassCache) {
        const cached = cache.get(cacheKey);
        if (
          cached !== undefined &&
          nowMs >= cached.cachedAtMs &&
          nowMs - cached.cachedAtMs < cacheTtlMs
        ) {
          return HttpServerResponse.jsonUnsafe(cached.payload, {
            status: 200,
            headers: JSON_HEADERS,
          });
        }
      }

      const existingScan = bypassCache ? undefined : inFlight.get(cacheKey);
      let scanPromise: Promise<SwarmBoardsResponse>;
      if (existingScan !== undefined) {
        scanPromise = existingScan;
      } else {
        let settled = false;
        const started = Promise.resolve()
          .then(() =>
            runScan(sources.roots, {
              appDataRoots: sources.appDataRoots,
              limit,
              boardTail,
              nowMs,
              activeOnly,
              includeStale,
              fileCache,
              fresh: bypassCache,
            }),
          )
          .then((payload) => {
            writeCache(cacheKey, nowMs, payload);
            return payload;
          })
          .finally(() => {
            settled = true;
            if (inFlight.get(cacheKey) === started) {
              inFlight.delete(cacheKey);
            }
          });
        if (!settled) {
          inFlight.set(cacheKey, started);
        }
        scanPromise = started;
      }

      const payload = yield* Effect.tryPromise({
        try: () => scanPromise,
        catch: (cause) => new SwarmScanError(cause),
      });

      return HttpServerResponse.jsonUnsafe(payload, { status: 200, headers: JSON_HEADERS });
    }).pipe(
      Effect.catchTags({
        EnvironmentAuthInvalidError: () =>
          Effect.succeed(jsonError(401, "Authentication required.", "unauthorized")),
        EnvironmentScopeRequiredError: () =>
          Effect.succeed(
            jsonError(403, "Missing required orchestration:read permission.", "forbidden"),
          ),
      }),
      Effect.orElseSucceed(() =>
        jsonError(500, "Unexpected error while scanning swarm boards.", "internal_error"),
      ),
    ),
  );
}

export const layerSwarmBoardRoute = createSwarmBoardRouteLayer();
