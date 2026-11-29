/* oxlint-disable t3code/no-untranslated-copy -- custom mobile Swarm board client intentionally returns concise Chinese status and error copy */
import { buildCustomApiUrl, fetchCustomApi, type CustomServerConnection } from "./customHttp";

export const MOBILE_SWARM_BOARDS_PATH = "/api/custom/swarm-boards";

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
  | { readonly ok: false; readonly error: string };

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
      return { ok: false, error: `请求失败 (${response.status})` };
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
