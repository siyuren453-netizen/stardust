import {
  buildCustomApiUrl,
  buildCustomAuthHeaders,
  type CustomServerConnection,
} from "./customHttp";

export const MOBILE_SWARM_BOARDS_PATH = "/api/custom/swarm-boards";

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

function parseBoard(raw: unknown): MobileSwarmBoardSummary | null {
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
  const members = Array.isArray(raw.members)
    ? raw.members.map(parseMember).filter((entry): entry is MobileSwarmMember => entry !== null)
    : [];
  const messages = Array.isArray(raw.messages)
    ? raw.messages.map(parseMessage).filter((entry): entry is MobileSwarmMessage => entry !== null)
    : [];
  const countsRaw = isRecord(raw.counts) ? raw.counts : {};
  const runningMembers = readNumber(
    countsRaw.runningMembers,
    members.filter((member) => !member.killed && member.phase === "working").length,
  );
  const killedMembers = readNumber(
    countsRaw.killedMembers,
    members.filter((member) => member.killed || member.phase === "killed").length,
  );
  const totalMembers = readNumber(countsRaw.totalMembers, members.length);
  const activeMembers = readNumber(
    countsRaw.activeMembers,
    Math.max(0, totalMembers - killedMembers),
  );
  const waitingMembers = readNumber(
    countsRaw.waitingMembers,
    members.filter((member) => !member.killed && member.phase === "waiting").length,
  );
  return {
    swarmId,
    conversationId: readString(raw.conversationId),
    title: readString(raw.title).trim() || swarmId,
    backend: readString(raw.backend, "native"),
    updatedAt: readString(raw.updatedAt),
    goal,
    members,
    messages,
    counts: {
      totalMembers,
      activeMembers,
      runningMembers,
      waitingMembers,
      killedMembers,
      messageCount: readNumber(countsRaw.messageCount, messages.length),
      lastSeq: readNumber(countsRaw.lastSeq, messages[messages.length - 1]?.seq ?? 0),
    },
  };
}

export async function fetchMobileSwarmBoards(input: {
  readonly connection: CustomServerConnection | null | undefined;
  readonly limit?: number | undefined;
  readonly boardTail?: number | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<FetchMobileSwarmBoardsResult> {
  if (!input.connection) {
    return { ok: false, error: "当前未连接服务端" };
  }
  const limit = input.limit ?? 10;
  const boardTail = input.boardTail ?? 25;
  const url = buildCustomApiUrl(
    input.connection.httpBaseUrl,
    `${MOBILE_SWARM_BOARDS_PATH}?limit=${limit}&boardTail=${boardTail}`,
  );
  if (!url) {
    return { ok: false, error: "服务端地址无效" };
  }

  const doFetch = input.fetchImpl ?? fetch;
  try {
    const response = await doFetch(url, {
      method: "GET",
      headers: buildCustomAuthHeaders(input.connection),
      ...(input.signal ? { signal: input.signal } : {}),
    });
    if (!response.ok) {
      return { ok: false, error: `请求失败 (${response.status})` };
    }
    const payload: unknown = await response.json();
    if (!isRecord(payload)) {
      return { ok: false, error: "返回格式异常" };
    }
    const boards = Array.isArray(payload.boards)
      ? payload.boards
          .map(parseBoard)
          .filter((entry): entry is MobileSwarmBoardSummary => entry !== null)
      : [];
    return {
      ok: true,
      scannedAt: readString(payload.scannedAt),
      boards,
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "网络请求失败",
    };
  }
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
  if (boards.length === 0) return null;
  const matched = boards.find((board) => boardMatchesThread(board, threadId));
  if (matched) return matched;
  const running = boards.find((board) => board.counts.runningMembers > 0);
  if (running) return running;
  const active = boards.find((board) => board.counts.activeMembers > 0);
  return active ?? null;
}

export function formatSwarmMemberPhaseLabel(member: Pick<MobileSwarmMember, "phase" | "killed">): {
  readonly label: string;
  readonly tone: "running" | "waiting" | "stopped" | "killed";
} {
  if (member.killed || member.phase === "killed") {
    return { label: "已结束", tone: "killed" };
  }
  if (member.phase === "working" || member.phase === "running") {
    return { label: "运行中", tone: "running" };
  }
  if (member.phase === "waiting" || member.phase === "idle") {
    return { label: "待命", tone: "waiting" };
  }
  return { label: "已暂停", tone: "stopped" };
}
