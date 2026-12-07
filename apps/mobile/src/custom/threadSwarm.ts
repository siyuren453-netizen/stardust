/* oxlint-disable t3code/no-untranslated-copy -- custom mobile Swarm board client intentionally returns concise Chinese status and error copy */
import { buildCustomApiUrl, fetchCustomApi, type CustomServerConnection } from "./customHttp";

export const MOBILE_SWARM_BOARDS_PATH = "/api/custom/swarm-boards";
export const MOBILE_SUBAGENT_STATUSES_PATH = "/api/custom/subagent-statuses";

const MOBILE_IDLE_NO_RUNNING_TIMEOUT_MS = 30 * 60 * 1000;
const MOBILE_COORDINATOR_ONLY_TIMEOUT_MS = 15 * 60 * 1000;

export type MobileSwarmBoardStatus = "active" | "completed";

export interface MobileSwarmGoal {
  readonly title: string;
  readonly line: string;
}

export interface MobileSwarmMember {
  readonly name: string;
  readonly conversationId: string | null;
  readonly role: string;
  readonly model: string | null;
  readonly phase: string;
  readonly desiredState: string;
  readonly killed: boolean;
  readonly lastReadSeq: number;
}

export interface MobileSwarmMessage {
  readonly seq: number;
  readonly agent: string;
  readonly text: string;
  readonly time: string;
  readonly kind: string | null;
}

export interface MobileSwarmBoardSummary {
  readonly swarmId: string;
  readonly conversationId: string;
  readonly status: MobileSwarmBoardStatus;
  readonly title: string;
  readonly backend: string;
  readonly updatedAt: string;
  readonly goal: MobileSwarmGoal | null;
  readonly members: ReadonlyArray<MobileSwarmMember>;
  readonly messages: ReadonlyArray<MobileSwarmMessage>;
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
}

export type FetchMobileSwarmBoardsResult =
  | {
      readonly ok: true;
      readonly scannedAt: string;
      readonly boards: ReadonlyArray<MobileSwarmBoardSummary>;
    }
  | { readonly ok: false; readonly error: string; readonly status?: number | undefined };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function readNumber(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function parseMember(raw: unknown): MobileSwarmMember | null {
  if (!isRecord(raw)) return null;
  const name = readString(raw.name).trim();
  if (name.length === 0) return null;
  return {
    name,
    conversationId: typeof raw.conversationId === "string" ? raw.conversationId : null,
    role: readString(raw.role, "worker"),
    model: typeof raw.model === "string" && raw.model.trim().length > 0 ? raw.model.trim() : null,
    phase: readString(raw.phase, "waiting"),
    desiredState: readString(raw.desiredState, "running"),
    killed: raw.killed === true,
    lastReadSeq: readNumber(raw.lastReadSeq, 0),
  };
}

function parseMessage(raw: unknown): MobileSwarmMessage | null {
  if (!isRecord(raw)) return null;
  const seq = readNumber(raw.seq, -1);
  if (seq < 0) return null;
  return {
    seq,
    agent: readString(raw.agent, "system"),
    text: readString(raw.text),
    time: readString(raw.time),
    kind: typeof raw.kind === "string" ? raw.kind : null,
  };
}

function isMobileCoordinator(member: Pick<MobileSwarmMember, "role" | "name">): boolean {
  return (
    member.role.trim().toLowerCase() === "coordinator" ||
    member.name.trim().toLowerCase() === "coordinator"
  );
}

function isMemberKilled(member: Pick<MobileSwarmMember, "killed" | "phase">): boolean {
  return member.killed || member.phase.trim().toLowerCase() === "killed";
}

function isMemberRunning(member: Pick<MobileSwarmMember, "killed" | "phase">): boolean {
  if (isMemberKilled(member)) return false;
  const phase = member.phase.trim().toLowerCase();
  return phase === "running" || phase === "working";
}

function isMemberWaiting(member: Pick<MobileSwarmMember, "killed" | "phase">): boolean {
  if (isMemberKilled(member)) return false;
  const phase = member.phase.trim().toLowerCase();
  return phase === "waiting" || phase === "idle";
}

function parseBoard(raw: unknown, referenceNowMs: number): MobileSwarmBoardSummary | null {
  if (!isRecord(raw)) return null;
  const swarmId = readString(raw.swarmId).trim();
  if (swarmId.length === 0) return null;
  const goal =
    isRecord(raw.goal) && typeof raw.goal.title === "string"
      ? {
          title: raw.goal.title,
          line: readString(raw.goal.line),
        }
      : null;
  const rawMembers = Array.isArray(raw.members)
    ? raw.members.map(parseMember).filter((entry): entry is MobileSwarmMember => entry !== null)
    : [];
  const messages = Array.isArray(raw.messages)
    ? raw.messages.map(parseMessage).filter((entry): entry is MobileSwarmMessage => entry !== null)
    : [];
  const countsRaw = isRecord(raw.counts) ? raw.counts : {};
  const rawRunningMembers = readNumber(
    countsRaw.runningMembers,
    rawMembers.filter((member) => isMemberRunning(member)).length,
  );
  const rawKilledMembers = readNumber(
    countsRaw.killedMembers,
    rawMembers.filter((member) => isMemberKilled(member)).length,
  );
  const totalMembers = readNumber(countsRaw.totalMembers, rawMembers.length);
  const rawActiveMembers = readNumber(
    countsRaw.activeMembers,
    Math.max(0, totalMembers - rawKilledMembers),
  );
  const rawWaitingMembers = readNumber(
    countsRaw.waitingMembers,
    rawMembers.filter((member) => isMemberWaiting(member)).length,
  );

  const workers = rawMembers.filter((member) => !isMobileCoordinator(member));
  const totalWorkers = readNumber(countsRaw.totalWorkers, workers.length);
  const rawActiveWorkers = readNumber(
    countsRaw.activeWorkers,
    workers.filter((member) => !isMemberKilled(member)).length,
  );
  const rawRunningWorkers = readNumber(
    countsRaw.runningWorkers,
    workers.filter((member) => isMemberRunning(member)).length,
  );

  const updatedAt = readString(raw.updatedAt);
  const updatedAtMs = Date.parse(updatedAt);
  const ageMs =
    Number.isFinite(updatedAtMs) && Number.isFinite(referenceNowMs)
      ? Math.max(0, referenceNowMs - updatedAtMs)
      : null;
  const rawStatus = readString(raw.status).trim().toLowerCase();
  const derivedCompleted =
    (rawActiveMembers <= 0 && rawRunningMembers <= 0) ||
    (totalWorkers > 0 && rawActiveWorkers <= 0) ||
    (totalWorkers === 0 && ageMs !== null && ageMs > MOBILE_COORDINATOR_ONLY_TIMEOUT_MS) ||
    (rawRunningMembers <= 0 && ageMs !== null && ageMs > MOBILE_IDLE_NO_RUNNING_TIMEOUT_MS);
  const status: MobileSwarmBoardStatus =
    rawStatus === "completed"
      ? "completed"
      : rawStatus === "active"
        ? "active"
        : derivedCompleted
          ? "completed"
          : "active";

  const members: ReadonlyArray<MobileSwarmMember> =
    status === "completed"
      ? rawMembers.map((member) =>
          member.killed
            ? member
            : { ...member, phase: "KILLED", desiredState: "KILLED", killed: true },
        )
      : rawMembers;

  return {
    swarmId,
    conversationId: readString(raw.conversationId),
    status,
    title: readString(raw.title).trim() || swarmId,
    backend: readString(raw.backend, "native"),
    updatedAt,
    goal,
    members,
    messages,
    counts: {
      totalMembers,
      activeMembers: status === "completed" ? 0 : rawActiveMembers,
      runningMembers: status === "completed" ? 0 : rawRunningMembers,
      waitingMembers: status === "completed" ? 0 : rawWaitingMembers,
      killedMembers: status === "completed" ? totalMembers : rawKilledMembers,
      totalWorkers,
      activeWorkers: status === "completed" ? 0 : rawActiveWorkers,
      runningWorkers: status === "completed" ? 0 : rawRunningWorkers,
      messageCount: readNumber(countsRaw.messageCount, messages.length),
      lastSeq: readNumber(countsRaw.lastSeq, messages[messages.length - 1]?.seq ?? 0),
    },
  };
}

export async function fetchMobileSwarmBoards(input: {
  readonly connection: CustomServerConnection | null | undefined;
  readonly limit?: number | undefined;
  readonly boardTail?: number | undefined;
  readonly activeOnly?: boolean | undefined;
  readonly includeStale?: boolean | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<FetchMobileSwarmBoardsResult> {
  if (!input.connection) {
    return { ok: false, error: "当前未连接服务端" };
  }
  const limit = input.limit ?? 10;
  const boardTail = input.boardTail ?? 25;
  const extraParams = [
    input.activeOnly === true ? "&activeOnly=1" : "",
    input.includeStale === true ? "&includeStale=1" : "",
  ].join("");
  const pathname = `${MOBILE_SWARM_BOARDS_PATH}?limit=${limit}&boardTail=${boardTail}${extraParams}`;
  if (!buildCustomApiUrl(input.connection.httpBaseUrl, pathname)) {
    return { ok: false, error: "服务端地址无效" };
  }

  try {
    const response = await fetchCustomApi({
      connection: input.connection,
      pathname,
      method: "GET",
      fetchImpl: input.fetchImpl,
      signal: input.signal,
    });
    if (!response.ok) {
      return { ok: false, status: response.status, error: `请求失败 (${response.status})` };
    }
    const payload: unknown = await response.json();
    if (!isRecord(payload)) {
      return { ok: false, error: "返回格式异常" };
    }
    const scannedAt = readString(payload.scannedAt);
    const parsedScannedAt = Date.parse(scannedAt);
    const referenceNowMs = Number.isFinite(parsedScannedAt) ? parsedScannedAt : Date.now();
    const boards = Array.isArray(payload.boards)
      ? payload.boards
          .map((entry) => parseBoard(entry, referenceNowMs))
          .filter((entry): entry is MobileSwarmBoardSummary => entry !== null)
      : [];
    return {
      ok: true,
      scannedAt,
      boards,
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "网络请求失败",
    };
  }
}

export function isMobileSwarmBoardActive(board: MobileSwarmBoardSummary): boolean {
  if (board.status === "completed") return false;
  if (board.counts.activeMembers <= 0 && board.counts.runningMembers <= 0) return false;
  if (board.counts.totalWorkers > 0 && board.counts.activeWorkers <= 0) return false;
  return true;
}

export function boardMatchesThread(
  board: MobileSwarmBoardSummary,
  threadId: string | null | undefined,
): boolean {
  if (!threadId) return false;
  if (board.conversationId === threadId || board.swarmId === threadId) {
    return true;
  }
  return board.members.some((member) => member.conversationId === threadId);
}

export function selectRelevantSwarmBoard(
  boards: ReadonlyArray<MobileSwarmBoardSummary>,
  threadId: string | null | undefined,
): MobileSwarmBoardSummary | null {
  const activeBoards = boards.filter(isMobileSwarmBoardActive);
  if (activeBoards.length === 0) return null;
  const matched = activeBoards.find((board) => boardMatchesThread(board, threadId));
  if (matched) return matched;
  const running = activeBoards.find((board) => board.counts.runningMembers > 0);
  if (running) return running;
  return activeBoards[0] ?? null;
}

/**
 * Selects the live Swarm board if active; otherwise keeps the most recently updated completed
 * Swarm board associated with `threadId` so users retain a read-only review entry after completion.
 */
export function selectRelevantSwarmBoardForReview(
  boards: ReadonlyArray<MobileSwarmBoardSummary>,
  threadId: string | null | undefined,
): MobileSwarmBoardSummary | null {
  const active = selectRelevantSwarmBoard(boards, threadId);
  if (active) return active;
  if (!threadId) return null;
  const completedMatches = boards.filter(
    (board) => !isMobileSwarmBoardActive(board) && boardMatchesThread(board, threadId),
  );
  if (completedMatches.length === 0) return null;
  return (
    [...completedMatches].sort(
      (left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt),
    )[0] ?? null
  );
}

export interface MobileSubagentStatusEntry {
  readonly subagentId: string;
  readonly parentThreadId: string;
  readonly childThreadId: string;
  readonly origin: string;
  readonly status: string;
  readonly title: string | null;
  readonly role: string | null;
  readonly providerInstanceId: string | null;
  readonly startedAt: string | null;
  readonly completedAt: string | null;
  readonly updatedAt: string;
  readonly depth: number;
  readonly parentSubagentId: string | null;
  readonly rootThreadId?: string | null | undefined;
  readonly isBoost?: boolean | undefined;
}

export type FetchMobileSubagentStatusesResult =
  | {
      readonly ok: true;
      readonly scannedAt: string;
      readonly subagents: ReadonlyArray<MobileSubagentStatusEntry>;
    }
  | { readonly ok: false; readonly error: string; readonly status?: number | undefined };

const BOOST_MARKER_RE = /(?:^|[\s([{\-_/])\/?boost\b/i;

export function isBoostSubagentMarkerText(value: string | null | undefined): boolean {
  if (!value) return false;
  const trimmed = value.trim();
  if (trimmed.length === 0) return false;
  return BOOST_MARKER_RE.test(trimmed);
}

export function isBoostSubagentEntry(entry: {
  readonly origin?: string | null | undefined;
  readonly title?: string | null | undefined;
  readonly role?: string | null | undefined;
  readonly isBoost?: boolean | undefined;
}): boolean {
  if (entry.isBoost === true) return true;
  if (entry.origin && isBoostSubagentOrigin(entry.origin)) return true;
  if (isBoostSubagentMarkerText(entry.title)) return true;
  if (isBoostSubagentMarkerText(entry.role)) return true;
  return false;
}

function parseSubagentStatusEntry(raw: unknown): MobileSubagentStatusEntry | null {
  if (!isRecord(raw)) return null;
  const subagentId = readString(raw.subagentId).trim();
  const parentThreadId = readString(raw.parentThreadId).trim();
  const childThreadId = readString(raw.childThreadId).trim();
  if (!subagentId || !parentThreadId || !childThreadId) return null;
  const rawDepth = readNumber(raw.depth, 1);
  const origin = readString(raw.origin, "subagent");
  const title =
    typeof raw.title === "string" && raw.title.trim().length > 0 ? raw.title.trim() : null;
  const role = typeof raw.role === "string" && raw.role.trim().length > 0 ? raw.role.trim() : null;
  const rawMode = readString(raw.mode).trim().toLowerCase();
  const rawKind = readString(raw.kind).trim().toLowerCase();
  const explicitBoost =
    raw.isBoost === true ||
    raw.boost === true ||
    rawMode === "boost" ||
    rawKind === "boost" ||
    isBoostSubagentEntry({ origin, title, role });
  const rootThreadId =
    typeof raw.rootThreadId === "string" && raw.rootThreadId.trim().length > 0
      ? raw.rootThreadId.trim()
      : null;
  return {
    subagentId,
    parentThreadId,
    childThreadId,
    origin,
    status: readString(raw.status, "completed"),
    title,
    role,
    providerInstanceId:
      typeof raw.providerInstanceId === "string" && raw.providerInstanceId.trim().length > 0
        ? raw.providerInstanceId.trim()
        : null,
    startedAt: typeof raw.startedAt === "string" ? raw.startedAt : null,
    completedAt: typeof raw.completedAt === "string" ? raw.completedAt : null,
    updatedAt: readString(raw.updatedAt),
    depth: Math.max(1, Math.trunc(rawDepth)),
    parentSubagentId:
      typeof raw.parentSubagentId === "string" && raw.parentSubagentId.trim().length > 0
        ? raw.parentSubagentId.trim()
        : null,
    ...(rootThreadId !== null ? { rootThreadId } : {}),
    ...(explicitBoost ? { isBoost: true } : {}),
  };
}

export async function fetchMobileSubagentStatuses(input: {
  readonly connection: CustomServerConnection | null | undefined;
  readonly rootThreadId?: string | null | undefined;
  readonly limit?: number | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<FetchMobileSubagentStatusesResult> {
  if (!input.connection) {
    return { ok: false, error: "当前未连接服务端" };
  }
  const limit = input.limit ?? 120;
  const trimmedRoot = input.rootThreadId?.trim();
  const rootParam = trimmedRoot ? `rootThreadId=${encodeURIComponent(trimmedRoot)}&` : "";
  const pathname = `${MOBILE_SUBAGENT_STATUSES_PATH}?${rootParam}limit=${limit}`;
  if (!buildCustomApiUrl(input.connection.httpBaseUrl, pathname)) {
    return { ok: false, error: "服务端地址无效" };
  }
  try {
    const response = await fetchCustomApi({
      connection: input.connection,
      pathname,
      method: "GET",
      fetchImpl: input.fetchImpl,
      signal: input.signal,
    });
    if (!response.ok) {
      return { ok: false, status: response.status, error: `请求失败 (${response.status})` };
    }
    const payload: unknown = await response.json();
    if (!isRecord(payload)) {
      return { ok: false, error: "返回格式异常" };
    }
    const subagents = Array.isArray(payload.subagents)
      ? payload.subagents
          .map(parseSubagentStatusEntry)
          .filter((entry): entry is MobileSubagentStatusEntry => entry !== null)
      : [];
    return {
      ok: true,
      scannedAt: readString(payload.scannedAt),
      subagents,
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "网络请求失败",
    };
  }
}

export function isMobileSubagentRunning(entry: Pick<MobileSubagentStatusEntry, "status">): boolean {
  const status = entry.status.trim().toLowerCase();
  return (
    status === "pending" ||
    status === "starting" ||
    status === "running" ||
    status === "waiting" ||
    status === "working"
  );
}

export function isBoostSubagentOrigin(origin: string): boolean {
  const lower = origin.trim().toLowerCase();
  return lower.includes("boost") || lower.includes("workflow");
}

export function formatMobileSubagentOriginLabel(origin: string): string {
  const lower = origin.trim().toLowerCase();
  if (lower.includes("boost")) return "Boost";
  if (lower.includes("workflow")) return "工作流";
  if (lower.includes("delegate")) return "委派";
  return "子代理";
}

export function formatMobileSubagentStatusLabel(status: string): {
  readonly label: string;
  readonly tone: "running" | "waiting" | "done" | "error";
} {
  const lower = status.trim().toLowerCase();
  if (lower === "running" || lower === "working" || lower === "starting") {
    return { label: "运行中", tone: "running" };
  }
  if (lower === "pending" || lower === "waiting") {
    return { label: "等待中", tone: "waiting" };
  }
  if (lower === "failed" || lower === "error") {
    return { label: "失败", tone: "error" };
  }
  if (lower === "cancelled" || lower === "interrupted" || lower === "killed") {
    return { label: "已中止", tone: "error" };
  }
  return { label: "已完成", tone: "done" };
}

export interface FilterSubagentsForThreadOptions {
  /** Direct L1 child thread IDs already hydrated outside the HTTP subagent table (e.g. thread lineage). */
  readonly extraRootThreadIds?: ReadonlyArray<string> | undefined;
  /** True when `subagents` came from `?rootThreadId=<threadId>` so server-resolved descendants bridged through unloaded intermediates are preserved. */
  readonly scopedToRoot?: boolean | undefined;
  readonly parentBoostByThreadId?: ReadonlyMap<string, boolean> | undefined;
}

/**
 * Collects all direct and nested descendant subagents rooted at `threadId` in DFS pre-order so
 * `/boost` multi-layer delegations and ordinary subagents appear together with accurate depth.
 */
export function filterSubagentsForThread(
  subagents: ReadonlyArray<MobileSubagentStatusEntry>,
  threadId: string | null | undefined,
  options?: FilterSubagentsForThreadOptions,
): ReadonlyArray<MobileSubagentStatusEntry> {
  const root = threadId?.trim();
  if (!root || subagents.length === 0) return [];

  const byParentThread = new Map<string, MobileSubagentStatusEntry[]>();
  const byParentSubagent = new Map<string, MobileSubagentStatusEntry[]>();
  for (const entry of subagents) {
    const byThread = byParentThread.get(entry.parentThreadId);
    if (byThread) byThread.push(entry);
    else byParentThread.set(entry.parentThreadId, [entry]);

    if (entry.parentSubagentId) {
      const bySubagent = byParentSubagent.get(entry.parentSubagentId);
      if (bySubagent) bySubagent.push(entry);
      else byParentSubagent.set(entry.parentSubagentId, [entry]);
    }
  }
  const sortEntries = (list: MobileSubagentStatusEntry[]) =>
    list.sort((left, right) => {
      const runningDiff =
        Number(isMobileSubagentRunning(right)) - Number(isMobileSubagentRunning(left));
      if (runningDiff !== 0) return runningDiff;
      return (
        Date.parse(right.updatedAt) - Date.parse(left.updatedAt) ||
        left.subagentId.localeCompare(right.subagentId)
      );
    });

  const visitedChildThreads = new Set<string>([root]);
  const visitedSubagents = new Set<string>();
  const ordered: MobileSubagentStatusEntry[] = [];

  const collectChildren = (parentThreadId: string, parentSubagentId: string | null) => {
    const combined: MobileSubagentStatusEntry[] = [];
    const seenIds = new Set<string>();
    for (const candidate of byParentThread.get(parentThreadId) ?? []) {
      if (seenIds.has(candidate.subagentId)) continue;
      seenIds.add(candidate.subagentId);
      combined.push(candidate);
    }
    if (parentSubagentId) {
      for (const candidate of byParentSubagent.get(parentSubagentId) ?? []) {
        if (seenIds.has(candidate.subagentId)) continue;
        seenIds.add(candidate.subagentId);
        combined.push(candidate);
      }
    }
    return sortEntries(combined);
  };

  const walk = (
    parentThreadId: string,
    parentSubagentId: string | null,
    depth: number,
    inheritedBoost: boolean,
  ) => {
    if (depth > 8) return;
    const children = collectChildren(parentThreadId, parentSubagentId);
    for (const child of children) {
      if (visitedChildThreads.has(child.childThreadId) || visitedSubagents.has(child.subagentId)) {
        continue;
      }
      visitedChildThreads.add(child.childThreadId);
      visitedSubagents.add(child.subagentId);
      const childBoost = inheritedBoost || isBoostSubagentEntry(child);
      ordered.push({
        ...child,
        depth: Math.max(depth, child.depth),
        ...(childBoost ? { isBoost: true } : {}),
      });
      walk(child.childThreadId, child.subagentId, depth + 1, childBoost);
    }
  };

  walk(root, null, 1, false);

  for (const rawExtraRoot of options?.extraRootThreadIds ?? []) {
    const extraRoot = rawExtraRoot.trim();
    if (!extraRoot || extraRoot === root) continue;
    const inheritedBoost = options?.parentBoostByThreadId?.get(extraRoot) === true;
    walk(extraRoot, null, 2, inheritedBoost);
  }

  // Preserve server-scoped descendants bridged through an intermediate lineage thread not present in `subagents`.
  const remaining = subagents.filter(
    (entry) =>
      !visitedChildThreads.has(entry.childThreadId) &&
      !visitedSubagents.has(entry.subagentId) &&
      (options?.scopedToRoot === true || entry.rootThreadId === root),
  );
  if (remaining.length > 0) {
    const remainingChildren = new Set(remaining.map((entry) => entry.childThreadId));
    const remainingSubagents = new Set(remaining.map((entry) => entry.subagentId));
    const orphanRoots = sortEntries(
      remaining.filter(
        (entry) =>
          !remainingChildren.has(entry.parentThreadId) &&
          (!entry.parentSubagentId || !remainingSubagents.has(entry.parentSubagentId)),
      ),
    );
    const rootsToWalk = orphanRoots.length > 0 ? orphanRoots : sortEntries([...remaining]);
    for (const orphan of rootsToWalk) {
      if (
        visitedChildThreads.has(orphan.childThreadId) ||
        visitedSubagents.has(orphan.subagentId)
      ) {
        continue;
      }
      visitedChildThreads.add(orphan.childThreadId);
      visitedSubagents.add(orphan.subagentId);
      const startDepth = Math.max(2, orphan.depth);
      const childBoost = isBoostSubagentEntry(orphan);
      ordered.push({
        ...orphan,
        depth: startDepth,
        ...(childBoost ? { isBoost: true } : {}),
      });
      walk(orphan.childThreadId, orphan.subagentId, startDepth + 1, childBoost);
    }
  }

  return ordered;
}

export function formatSwarmMemberPhaseLabel(member: Pick<MobileSwarmMember, "phase" | "killed">): {
  readonly label: string;
  readonly tone: "running" | "waiting" | "stopped" | "killed";
} {
  const phase = member.phase.trim().toLowerCase();
  if (member.killed || phase === "killed") {
    return { label: "已结束", tone: "killed" };
  }
  if (phase === "working" || phase === "running") {
    return { label: "运行中", tone: "running" };
  }
  if (phase === "waiting" || phase === "idle") {
    return { label: "待命", tone: "waiting" };
  }
  return { label: "已暂停", tone: "stopped" };
}
