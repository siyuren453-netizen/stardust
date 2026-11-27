import type { EnvironmentId } from "@t3tools/contracts";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  LayersIcon,
  MessageSquareTextIcon,
  RefreshCwIcon,
  TargetIcon,
  UsersIcon,
} from "lucide-react";
import { useState } from "react";

import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Separator } from "../components/ui/separator";
import { Switch } from "../components/ui/switch";
import { readDesktopPrimaryBearerToken } from "../environments/primary/desktopAuth";
import { cn } from "../lib/utils";
import { readPrimaryEnvironmentId } from "../state/environments";
import { readPreparedConnection } from "../state/session";
import { overviewText, useOverviewText, type OverviewCopyKey } from "./i18n/overviewText";
import { formatCompactRelativeTime } from "./panoramicDashboard.logic";

export interface SwarmBoardGoalData {
  readonly title: string;
  readonly line: string;
}

export interface SwarmBoardTaskData {
  readonly id: string;
  readonly description: string;
}

export interface SwarmBoardThreadGroupData {
  readonly id: string;
  readonly title: string;
  readonly goal: string;
  readonly tasks: readonly string[];
}

export interface SwarmBoardMemberData {
  readonly name: string;
  readonly conversationId: string | null;
  readonly role: string;
  readonly model: string | null;
  readonly phase: string;
  readonly desiredState: string;
  readonly killed: boolean;
  readonly lastReadSeq: number;
}

export interface SwarmBoardMessageData {
  readonly seq: number;
  readonly agent: string;
  readonly text: string;
  readonly time: string;
  readonly kind: string | null;
}

export interface SwarmBoardSummaryData {
  readonly swarmId: string;
  readonly conversationId: string;
  readonly title: string;
  readonly backend: string;
  readonly createdAt: string | null;
  readonly updatedAt: string;
  readonly goal: SwarmBoardGoalData | null;
  readonly tasks: readonly SwarmBoardTaskData[];
  readonly threads: readonly SwarmBoardThreadGroupData[];
  readonly members: readonly SwarmBoardMemberData[];
  readonly messages: readonly SwarmBoardMessageData[];
  readonly counts: {
    readonly totalMembers: number;
    readonly activeMembers: number;
    readonly runningMembers: number;
    readonly waitingMembers: number;
    readonly killedMembers: number;
    readonly messageCount: number;
    readonly lastSeq: number;
  };
  readonly truncatedBoard: boolean;
  readonly hasPlan: boolean;
}

export interface SwarmBoardsPayload {
  readonly scannedAt: string;
  readonly boards: readonly SwarmBoardSummaryData[];
}

export type FetchSwarmBoardsResult =
  | { readonly ok: true; readonly data: SwarmBoardsPayload }
  | { readonly ok: false; readonly error: string };

const SWARM_BOARDS_ENDPOINT = "/api/custom/swarm-boards";
const LONG_MESSAGE_THRESHOLD = 360;

async function resolveSwarmBoardsEndpointAndInit(
  query: string,
  environmentId?: EnvironmentId | null,
): Promise<{ readonly url: string; readonly init: RequestInit }> {
  const pathname = `${SWARM_BOARDS_ENDPOINT}${query}`;
  const resolvedEnvId = environmentId ?? readPrimaryEnvironmentId();
  const connection = resolvedEnvId ? readPreparedConnection(resolvedEnvId) : null;

  let url = pathname;
  if (connection?.httpBaseUrl) {
    try {
      const base = typeof window !== "undefined" ? window.location.href : "http://127.0.0.1";
      url = new URL(pathname, new URL(connection.httpBaseUrl, base)).toString();
    } catch {
      url = pathname;
    }
  }

  let token =
    connection?.httpAuthorization?._tag === "Bearer" ? connection.httpAuthorization.token : null;
  if (
    !token &&
    connection?.target._tag === "PrimaryConnectionTarget" &&
    typeof window !== "undefined" &&
    window.desktopBridge
  ) {
    try {
      token = await readDesktopPrimaryBearerToken();
    } catch {
      token = null;
    }
  }

  const headers: Record<string, string> = {
    Accept: "application/json",
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
    return { url, init: { credentials: "omit", headers } };
  }
  return { url, init: { credentials: "include", headers } };
}

export async function fetchSwarmBoards(input?: {
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly limit?: number | undefined;
  readonly boardTail?: number | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<FetchSwarmBoardsResult> {
  const params = new URLSearchParams();
  if (input?.limit !== undefined) params.set("limit", String(input.limit));
  if (input?.boardTail !== undefined) params.set("boardTail", String(input.boardTail));
  const query = params.size > 0 ? `?${params.toString()}` : "";

  try {
    const { url, init } = await resolveSwarmBoardsEndpointAndInit(query, input?.environmentId);
    const response = await fetch(url, {
      ...init,
      method: "GET",
      ...(input?.signal !== undefined ? { signal: input.signal } : {}),
    });
    const raw = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (!response.ok || !raw || !Array.isArray(raw.boards)) {
      const message =
        raw && typeof raw.error === "string" && raw.error.trim().length > 0
          ? raw.error
          : `HTTP ${response.status}`;
      return { ok: false, error: message };
    }
    return {
      ok: true,
      data: raw as unknown as SwarmBoardsPayload,
    };
  } catch (error) {
    if (input?.signal?.aborted) {
      return { ok: false, error: "aborted" };
    }
    return {
      ok: false,
      error: error instanceof Error ? error.message : overviewText("Network error"),
    };
  }
}

function memberPhaseBadge(member: SwarmBoardMemberData): {
  readonly variant: "success" | "info" | "secondary" | "outline";
  readonly labelKey: OverviewCopyKey;
} {
  if (member.killed || member.phase === "KILLED") {
    return { variant: "outline", labelKey: "Phase KILLED" };
  }
  if (member.phase === "RUNNING") {
    return { variant: "success", labelKey: "Phase RUNNING" };
  }
  if (member.phase === "WAITING") {
    return { variant: "info", labelKey: "Phase WAITING" };
  }
  if (member.phase === "STOPPED") {
    return { variant: "secondary", labelKey: "Phase STOPPED" };
  }
  return { variant: "secondary", labelKey: "Phase UNKNOWN" };
}

function memberPhaseDotClass(member: SwarmBoardMemberData): string {
  if (member.killed || member.phase === "KILLED") return "bg-muted-foreground/45";
  if (member.phase === "RUNNING") return "bg-success";
  if (member.phase === "WAITING") return "bg-info";
  return "bg-muted-foreground/70";
}

function shortModelLabel(model: string | null): string | null {
  if (!model) return null;
  const trimmed = model.trim();
  if (trimmed.length <= 28) return trimmed;
  return `${trimmed.slice(0, 26)}…`;
}

export function SwarmBoardView({
  payload,
  loading,
  error,
  autoRefresh,
  onAutoRefreshChange,
  onRefresh,
  nowMs,
}: {
  readonly payload: SwarmBoardsPayload | null;
  readonly loading: boolean;
  readonly error: string | null;
  readonly autoRefresh: boolean;
  readonly onAutoRefreshChange: (enabled: boolean) => void;
  readonly onRefresh: () => void;
  readonly nowMs: number;
}) {
  const { t, locale } = useOverviewText();
  const [selectedSwarmId, setSelectedSwarmId] = useState<string | null>(null);
  const [showKilledMembers, setShowKilledMembers] = useState(false);
  const [messageFilter, setMessageFilter] = useState("");
  const [newestFirst, setNewestFirst] = useState(true);
  const [expandedMessages, setExpandedMessages] = useState<Record<string, boolean>>({});

  const boards = payload?.boards ?? [];
  const activeBoard =
    boards.find((board) => board.swarmId === selectedSwarmId) ?? boards[0] ?? null;

  const taskDescById = new Map(
    (activeBoard?.tasks ?? []).map((task) => [task.id, task.description] as const),
  );
  const groupedTaskIds = new Set((activeBoard?.threads ?? []).flatMap((thread) => thread.tasks));
  const ungroupedTasks = (activeBoard?.tasks ?? []).filter((task) => !groupedTaskIds.has(task.id));

  const visibleMembers = activeBoard
    ? activeBoard.counts.activeMembers === 0 || showKilledMembers
      ? activeBoard.members
      : activeBoard.members.filter((member) => !member.killed)
    : [];

  const normalizedFilter = messageFilter.trim().toLowerCase();
  const filteredMessages = (activeBoard?.messages ?? []).filter((message) => {
    if (normalizedFilter.length === 0) return true;
    return (
      message.agent.toLowerCase().includes(normalizedFilter) ||
      message.text.toLowerCase().includes(normalizedFilter) ||
      (message.kind ?? "").toLowerCase().includes(normalizedFilter)
    );
  });
  const orderedMessages = newestFirst ? filteredMessages.toReversed() : filteredMessages;

  const toggleMessageExpanded = (messageKey: string) => {
    setExpandedMessages((prev) => ({
      ...prev,
      [messageKey]: !prev[messageKey],
    }));
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* Control strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 bg-card/35 px-4 py-2">
        <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
          {payload?.scannedAt ? (
            <span className="tabular-nums">
              {t("Last scanned {time}", {
                time: formatCompactRelativeTime(payload.scannedAt, nowMs, locale),
              })}
            </span>
          ) : null}
          <span className="hidden text-muted-foreground/80 sm:inline">
            {t("Auto refresh paused hint")}
          </span>
        </div>
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <label
              htmlFor="swarm-auto-refresh-toggle"
              className="cursor-pointer select-none text-xs text-foreground"
            >
              {t("Auto refresh 8s")}
            </label>
            <Switch
              id="swarm-auto-refresh-toggle"
              size="sm"
              checked={autoRefresh}
              onCheckedChange={onAutoRefreshChange}
            />
          </div>
          <Button size="xs" variant="outline" disabled={loading} onClick={onRefresh}>
            <RefreshCwIcon />
            <span>{loading ? t("Swarm refreshing") : t("Swarm refresh")}</span>
          </Button>
        </div>
      </div>

      {error ? (
        <div className="m-4 flex items-center justify-between gap-3 rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-xs text-destructive">
          <div className="min-w-0">
            <p className="font-medium">{t("Swarm load failed")}</p>
            <p className="mt-0.5 truncate opacity-90">{error}</p>
          </div>
          <Button size="xs" variant="outline" onClick={onRefresh}>
            {t("Retry scan")}
          </Button>
        </div>
      ) : null}

      {boards.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 py-12 text-center">
          <div className="flex size-10 items-center justify-center rounded-xl border border-border/70 bg-card/70 text-muted-foreground">
            <UsersIcon className="size-5" />
          </div>
          <p className="text-sm font-medium text-foreground">{t("No swarm boards found")}</p>
          <p className="max-w-md text-xs text-muted-foreground">{t("No swarm boards hint")}</p>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
          {/* Swarm room selector */}
          <aside className="flex shrink-0 flex-col border-b border-border/60 bg-card/30 lg:w-64 lg:border-r lg:border-b-0">
            <div className="flex items-center justify-between px-3 py-2 text-xs font-medium text-muted-foreground">
              <span>{t("Swarm boards list")}</span>
              <Badge size="sm" variant="secondary">
                {boards.length}
              </Badge>
            </div>
            <div className="flex gap-1.5 overflow-x-auto px-2 pb-2 lg:flex-1 lg:flex-col lg:overflow-x-hidden lg:overflow-y-auto">
              {boards.map((board) => {
                const selected = board.swarmId === activeBoard?.swarmId;
                return (
                  <button
                    key={board.swarmId}
                    type="button"
                    onClick={() => {
                      setSelectedSwarmId(board.swarmId);
                      setMessageFilter("");
                    }}
                    className={cn(
                      "flex min-w-52 shrink-0 cursor-pointer flex-col gap-1 rounded-lg border px-2.5 py-2 text-left transition-colors outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring lg:min-w-0",
                      selected
                        ? "border-border bg-accent/65 text-foreground"
                        : "border-transparent bg-background/50 text-muted-foreground hover:border-border/60 hover:bg-accent/30 hover:text-foreground",
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs font-medium text-foreground">
                        {board.title}
                      </span>
                      <span className="shrink-0 text-2xs tabular-nums text-muted-foreground">
                        {formatCompactRelativeTime(board.updatedAt, nowMs, locale)}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 text-2xs tabular-nums text-muted-foreground">
                      <span className="inline-flex items-center gap-1">
                        <span
                          aria-hidden
                          className={cn(
                            "size-1.5 rounded-full",
                            board.counts.runningMembers > 0
                              ? "bg-success"
                              : board.counts.activeMembers > 0
                                ? "bg-info"
                                : "bg-muted-foreground/45",
                          )}
                        />
                        {t("{count} active", { count: board.counts.activeMembers })}
                      </span>
                      <span>·</span>
                      <span>{t("{count} messages", { count: board.counts.messageCount })}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </aside>

          {/* Active swarm detail */}
          {activeBoard ? (
            <div className="min-h-0 flex-1 overflow-y-auto scrollbar-gutter-both p-4">
              <div className="mx-auto flex max-w-6xl flex-col gap-4">
                {/* Goal Banner */}
                <section className="rounded-xl border border-border/70 bg-card/65 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <TargetIcon className="size-4 shrink-0 text-primary" />
                        <span className="text-xs font-medium text-muted-foreground">
                          {t("Goal banner")}
                        </span>
                        <Badge size="sm" variant="outline">
                          {activeBoard.backend}
                        </Badge>
                      </div>
                      <h2 className="mt-1 text-base font-semibold text-foreground">
                        {activeBoard.goal?.title || activeBoard.title}
                      </h2>
                      {activeBoard.goal?.line ? (
                        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                          {activeBoard.goal.line}
                        </p>
                      ) : null}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge
                        size="sm"
                        variant={activeBoard.counts.runningMembers > 0 ? "success" : "secondary"}
                      >
                        {t("Active members {active}/{total}", {
                          active: activeBoard.counts.activeMembers,
                          total: activeBoard.counts.totalMembers,
                        })}
                      </Badge>
                      <Badge size="sm" variant="secondary">
                        #{activeBoard.counts.lastSeq}
                      </Badge>
                    </div>
                  </div>
                </section>

                {/* Task groups */}
                {activeBoard.threads.length > 0 || ungroupedTasks.length > 0 ? (
                  <section className="flex flex-col gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                      <LayersIcon className="size-3.5" />
                      <span>{t("Task groups")}</span>
                    </div>
                    <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2 xl:grid-cols-3">
                      {activeBoard.threads.map((group) => (
                        <div
                          key={group.id}
                          className="flex flex-col gap-2 rounded-xl border border-border/70 bg-card/55 p-3"
                        >
                          <div>
                            <h3 className="text-xs font-semibold text-foreground">{group.title}</h3>
                            {group.goal ? (
                              <p className="mt-0.5 text-2xs leading-relaxed text-muted-foreground">
                                {group.goal}
                              </p>
                            ) : null}
                          </div>
                          {group.tasks.length > 0 ? (
                            <ul className="flex flex-col gap-1 border-t border-border/50 pt-2">
                              {group.tasks.map((taskId) => {
                                const description = taskDescById.get(taskId);
                                return (
                                  <li
                                    key={taskId}
                                    className="text-2xs leading-snug text-foreground"
                                  >
                                    <span className="font-mono font-medium text-primary">
                                      {taskId}
                                    </span>
                                    {description ? (
                                      <span className="text-muted-foreground">: {description}</span>
                                    ) : null}
                                  </li>
                                );
                              })}
                            </ul>
                          ) : null}
                        </div>
                      ))}

                      {ungroupedTasks.length > 0 ? (
                        <div className="flex flex-col gap-2 rounded-xl border border-border/70 bg-card/55 p-3">
                          <h3 className="text-xs font-semibold text-foreground">
                            {t("Ungrouped tasks")}
                          </h3>
                          <ul className="flex flex-col gap-1">
                            {ungroupedTasks.map((task) => (
                              <li key={task.id} className="text-2xs leading-snug text-foreground">
                                <span className="font-mono font-medium text-primary">
                                  {task.id}
                                </span>
                                {task.description ? (
                                  <span className="text-muted-foreground">
                                    : {task.description}
                                  </span>
                                ) : null}
                              </li>
                            ))}
                          </ul>
                        </div>
                      ) : null}
                    </div>
                  </section>
                ) : null}

                {/* Member status wall */}
                <section className="flex flex-col gap-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                      <UsersIcon className="size-3.5" />
                      <span>{t("Members wall")}</span>
                      <Badge size="sm" variant="secondary">
                        {visibleMembers.length}
                      </Badge>
                    </div>
                    {activeBoard.counts.killedMembers > 0 &&
                    activeBoard.counts.activeMembers > 0 ? (
                      <Button
                        size="xs"
                        variant="ghost-muted"
                        onClick={() => setShowKilledMembers((prev) => !prev)}
                      >
                        {showKilledMembers
                          ? t("Hide killed members")
                          : t("Show killed members ({count})", {
                              count: activeBoard.counts.killedMembers,
                            })}
                      </Button>
                    ) : null}
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {visibleMembers.map((member) => {
                      const phaseBadge = memberPhaseBadge(member);
                      const modelLabel = shortModelLabel(member.model);
                      return (
                        <div
                          key={member.name}
                          className={cn(
                            "flex flex-col gap-1.5 rounded-lg border border-border/70 bg-card/60 px-3 py-2.5",
                            member.killed && "opacity-70",
                          )}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="flex min-w-0 items-center gap-1.5">
                              <span
                                aria-hidden
                                className={cn(
                                  "size-2 shrink-0 rounded-full",
                                  memberPhaseDotClass(member),
                                )}
                              />
                              <span className="truncate font-mono text-xs font-medium text-foreground">
                                {member.name}
                              </span>
                            </span>
                            <Badge size="sm" variant={phaseBadge.variant}>
                              {t(phaseBadge.labelKey)}
                            </Badge>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 text-2xs text-muted-foreground">
                            <Badge size="sm" variant="secondary">
                              {member.role === "coordinator"
                                ? t("Role coordinator")
                                : t("Role worker")}
                            </Badge>
                            {modelLabel ? (
                              <span className="truncate font-mono">{modelLabel}</span>
                            ) : null}
                            <span className="ms-auto shrink-0 tabular-nums">
                              {t("Last read #{seq}", { seq: member.lastReadSeq })}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>

                <Separator />

                {/* Live message stream */}
                <section className="flex flex-col gap-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                      <MessageSquareTextIcon className="size-3.5" />
                      <span>{t("Live message stream")}</span>
                      <Badge size="sm" variant="secondary">
                        {orderedMessages.length}
                      </Badge>
                      {activeBoard.truncatedBoard ? (
                        <span className="text-2xs text-muted-foreground/80">
                          {t("Board truncated hint", { count: activeBoard.messages.length })}
                        </span>
                      ) : null}
                    </div>
                    <div className="flex items-center gap-2">
                      <Input
                        size="compact"
                        type="search"
                        value={messageFilter}
                        onChange={(event) => setMessageFilter(event.target.value)}
                        placeholder={t("Filter messages placeholder")}
                        aria-label={t("Filter messages placeholder")}
                        className="w-48 sm:w-56"
                      />
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() => setNewestFirst((prev) => !prev)}
                      >
                        {newestFirst ? t("Newest first") : t("Oldest first")}
                      </Button>
                    </div>
                  </div>

                  {orderedMessages.length === 0 ? (
                    <div className="rounded-xl border border-border/60 bg-card/40 px-4 py-8 text-center text-xs text-muted-foreground">
                      {t("No messages yet")}
                    </div>
                  ) : (
                    <ul className="flex flex-col gap-2">
                      {orderedMessages.map((message) => {
                        const messageKey = `${activeBoard.swarmId}:${message.seq}:${message.time}`;
                        const isLong = message.text.length > LONG_MESSAGE_THRESHOLD;
                        const expanded = expandedMessages[messageKey] === true;
                        const displayText =
                          isLong && !expanded
                            ? `${message.text.slice(0, LONG_MESSAGE_THRESHOLD).trimEnd()}…`
                            : message.text;
                        return (
                          <li
                            key={messageKey}
                            className="rounded-lg border border-border/70 bg-card/55 px-3 py-2.5"
                          >
                            <div className="flex flex-wrap items-center gap-1.5 text-2xs">
                              <span className="font-mono font-semibold text-muted-foreground tabular-nums">
                                #{message.seq}
                              </span>
                              <Badge
                                size="sm"
                                variant={message.agent === "coordinator" ? "info" : "secondary"}
                              >
                                {message.agent}
                              </Badge>
                              {message.kind ? (
                                <Badge size="sm" variant="outline">
                                  {message.kind}
                                </Badge>
                              ) : null}
                              {message.time ? (
                                <span className="ms-auto tabular-nums text-muted-foreground">
                                  {message.time}
                                </span>
                              ) : null}
                            </div>
                            <p className="mt-1.5 whitespace-pre-wrap break-words text-xs leading-relaxed text-foreground">
                              {displayText}
                            </p>
                            {isLong ? (
                              <button
                                type="button"
                                onClick={() => toggleMessageExpanded(messageKey)}
                                className="mt-1 inline-flex cursor-pointer items-center gap-0.5 text-2xs font-medium text-primary hover:underline"
                              >
                                {expanded ? (
                                  <>
                                    <ChevronDownIcon className="size-3" />
                                    <span>{t("Collapse message")}</span>
                                  </>
                                ) : (
                                  <>
                                    <ChevronRightIcon className="size-3" />
                                    <span>{t("Expand message")}</span>
                                  </>
                                )}
                              </button>
                            ) : null}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>
              </div>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
