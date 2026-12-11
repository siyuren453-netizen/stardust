export const MAX_BOARD_TAIL = 100;
const MAX_MESSAGE_TEXT_CHARS = 2_000;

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

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function readNonEmptyString(value: unknown): string | null {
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

export function parseBoardFile(raw: string, readFromTail: boolean) {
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

export function parsePlan(raw: unknown): {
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

export function isCoordinatorMember(member: Pick<SwarmBoardMember, "role" | "name">): boolean {
  return (
    member.role.trim().toLowerCase() === "coordinator" ||
    member.name.trim().toLowerCase() === "coordinator"
  );
}

export function memberSortRank(member: SwarmBoardMember): number {
  const coordinator = isCoordinatorMember(member);
  if (coordinator && !member.killed) return 0;
  if (!member.killed && member.phase.toUpperCase() === "RUNNING") return 1;
  if (!member.killed && member.phase.toUpperCase() === "WAITING") return 2;
  if (!member.killed) return 3;
  return coordinator ? 4 : 5;
}

export function parseMembers(raw: unknown): {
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
