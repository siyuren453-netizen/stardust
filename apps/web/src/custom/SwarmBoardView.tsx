import type { EnvironmentId } from "@t3tools/contracts";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  LayersIcon,
  LayoutDashboardIcon,
  ListIcon,
  MessageSquareTextIcon,
  RefreshCwIcon,
  TargetIcon,
  UsersIcon,
} from "lucide-react";
import { useEffect, useEffectEvent, useId, useRef, useState } from "react";

import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Separator } from "../components/ui/separator";
import { Switch } from "../components/ui/switch";
import { toastManager } from "../components/ui/toast";
import { readDesktopPrimaryBearerToken } from "../environments/primary/desktopAuth";
import { writeTextToClipboard } from "../hooks/useCopyToClipboard";
import { cn } from "../lib/utils";
import { readPrimaryEnvironmentId } from "../state/environments";
import { readPreparedConnection } from "../state/session";
import { overviewText, useOverviewText, type OverviewCopyKey } from "./i18n/overviewText";
import { useSwarmNativeText } from "./i18n/swarmNativeText";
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
  readonly rootKey?: string;
  readonly nativeAvailable?: boolean;
}

export interface SwarmBoardsPayload {
  readonly scannedAt: string;
  readonly boards: readonly SwarmBoardSummaryData[];
}

export type FetchSwarmBoardsResult =
  | { readonly ok: true; readonly data: SwarmBoardsPayload }
  | { readonly ok: false; readonly error: string };

export interface SubagentStatusEntryData {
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
}

export interface SubagentStatusesPayload {
  readonly scannedAt: string;
  readonly subagents: readonly SubagentStatusEntryData[];
}

export type FetchSubagentStatusesResult =
  | { readonly ok: true; readonly data: SubagentStatusesPayload }
  | { readonly ok: false; readonly error: string };

const SWARM_BOARDS_ENDPOINT = "/api/custom/swarm-boards";
const SWARM_NATIVE_ENDPOINT = "/api/custom/swarm-native";
const SUBAGENT_STATUSES_ENDPOINT = "/api/custom/subagent-statuses";
const LONG_MESSAGE_THRESHOLD = 360;

async function resolveCustomEndpointAndInit(
  pathname: string,
  environmentId?: EnvironmentId | null,
): Promise<{ readonly url: string; readonly init: RequestInit }> {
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
    const { url, init } = await resolveCustomEndpointAndInit(
      `${SWARM_BOARDS_ENDPOINT}${query}`,
      input?.environmentId,
    );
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

export async function fetchSubagentStatuses(input?: {
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly limit?: number | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<FetchSubagentStatusesResult> {
  const params = new URLSearchParams();
  if (input?.limit !== undefined) params.set("limit", String(input.limit));
  const query = params.size > 0 ? `?${params.toString()}` : "";

  try {
    const { url, init } = await resolveCustomEndpointAndInit(
      `${SUBAGENT_STATUSES_ENDPOINT}${query}`,
      input?.environmentId,
    );
    const response = await fetch(url, {
      ...init,
      method: "GET",
      ...(input?.signal !== undefined ? { signal: input.signal } : {}),
    });
    const raw = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (!response.ok || !raw || !Array.isArray(raw.subagents)) {
      const message =
        raw && typeof raw.error === "string" && raw.error.trim().length > 0
          ? raw.error
          : `HTTP ${response.status}`;
      return { ok: false, error: message };
    }
    return {
      ok: true,
      data: raw as unknown as SubagentStatusesPayload,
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

export type OpenSwarmNativeBoardResult =
  | { readonly ok: true; readonly src: string }
  | { readonly ok: false; readonly error: string };

async function openSwarmNativeBoard(input: {
  readonly rootKey: string;
  readonly conversationId: string;
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<OpenSwarmNativeBoardResult> {
  const signal = input.signal !== undefined ? { signal: input.signal } : {};
  try {
    const { url, init } = await resolveCustomEndpointAndInit(
      `${SWARM_NATIVE_ENDPOINT}/ticket`,
      input.environmentId,
    );
    const response = await fetch(url, { ...init, method: "POST", ...signal });
    const raw = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    const ticket = typeof raw?.ticket === "string" ? raw.ticket : null;
    if (!response.ok || !ticket) {
      return {
        ok: false,
        error: typeof raw?.error === "string" ? raw.error : `HTTP ${response.status}`,
      };
    }

    const frameUrl = new URL(
      `${SWARM_NATIVE_ENDPOINT}/${encodeURIComponent(input.rootKey)}/`,
      new URL(url, window.location.href),
    );
    // Starts the native sidecar and proves the whole chain answers before the iframe points at it.
    const probeUrl = new URL("api/swarm", frameUrl);
    probeUrl.search = new URLSearchParams({
      conversationId: input.conversationId,
      omitRaw: "1",
      tail: "1",
      token: ticket,
    }).toString();
    const probe = await fetch(probeUrl, { credentials: "omit", ...signal });
    if (!probe.ok) {
      return { ok: false, error: `HTTP ${probe.status}` };
    }

    frameUrl.search = new URLSearchParams({
      conversationId: input.conversationId,
      token: ticket,
    }).toString();
    return { ok: true, src: frameUrl.toString() };
  } catch (error) {
    if (input.signal?.aborted) return { ok: false, error: "aborted" };
    return {
      ok: false,
      error: error instanceof Error ? error.message : overviewText("Network error"),
    };
  }
}

const NATIVE_THEME_TOKENS: ReadonlyArray<readonly [string, ReadonlyArray<string>]> = [
  ["--background", ["--background"]],
  ["--foreground", ["--contrast-foreground", "--foreground"]],
  ["--card", ["--card"]],
  ["--secondary", ["--secondary"]],
  ["--secondary-foreground", ["--secondary-foreground"]],
  ["--muted", ["--muted"]],
  ["--muted-foreground", ["--contrast-muted-foreground", "--muted-foreground"]],
  ["--placeholder", ["--placeholder", "--muted-foreground"]],
  ["--border", ["--contrast-border", "--border"]],
  ["--card-border", ["--contrast-border", "--border"]],
  ["--primary", ["--primary"]],
  ["--primary-foreground", ["--primary-foreground"]],
  ["--error", ["--destructive"]],
];
const NATIVE_FONT_TOKENS: ReadonlyArray<readonly [string, string]> = [
  ["--font-family", "--font-sans"],
  ["--editor-font-family", "--font-mono"],
];

function readFirstVariable(styles: CSSStyleDeclaration, names: ReadonlyArray<string>) {
  for (const name of names) {
    const value = styles.getPropertyValue(name).trim();
    if (value.length > 0) return value;
  }
  return null;
}

// The native board derives light/dark from rgb() channels, so oklch and color-mix tokens are
// resolved to sRGB by painting them once.
function toRgbColor(value: string, context: CanvasRenderingContext2D): string | null {
  if (!CSS.supports("color", value)) return null;
  context.clearRect(0, 0, 1, 1);
  context.fillStyle = value;
  context.fillRect(0, 0, 1, 1);
  const [r = 0, g = 0, b = 0, a = 0] = context.getImageData(0, 0, 1, 1).data;
  return a === 255 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${(a / 255).toFixed(3)})`;
}

export function collectSwarmNativeTheme(): {
  readonly theme: "dark" | "light";
  readonly cssVariables: Record<string, string>;
} {
  const root = document.documentElement;
  const styles = getComputedStyle(root);
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  const cssVariables: Record<string, string> = {};
  for (const [target, sources] of NATIVE_THEME_TOKENS) {
    const value = readFirstVariable(styles, sources);
    const color = value && context ? toRgbColor(value, context) : value;
    if (color) cssVariables[target] = color;
  }
  for (const [target, source] of NATIVE_FONT_TOKENS) {
    const value = readFirstVariable(styles, [source]);
    if (value) cssVariables[target] = value;
  }
  return { theme: root.classList.contains("dark") ? "dark" : "light", cssVariables };
}

function isToggleConversationMessage(
  data: unknown,
): data is { readonly type: string; readonly conversationId: string } {
  return (
    typeof data === "object" &&
    data !== null &&
    "type" in data &&
    data.type === "glimmer-swarm-toggle-conversation" &&
    "conversationId" in data &&
    typeof data.conversationId === "string" &&
    data.conversationId.length > 0
  );
}

function SwarmNativeFrame({
  rootKey,
  conversationId,
  onFailed,
  onOpenConversation,
}: {
  readonly rootKey: string;
  readonly conversationId: string;
  readonly onFailed: (message: string) => void;
  readonly onOpenConversation: (conversationId: string) => void;
}) {
  const tn = useSwarmNativeText();
  const [src, setSrc] = useState<string | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const reportFailure = useEffectEvent((message: string) => onFailed(message));
  const openConversation = useEffectEvent((id: string) => onOpenConversation(id));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches a short-lived server ticket and warms the native sidecar before pointing the iframe at it
  useEffect(() => {
    const controller = new AbortController();
    void openSwarmNativeBoard({ rootKey, conversationId, signal: controller.signal }).then(
      (result) => {
        if (controller.signal.aborted) return;
        if (result.ok) setSrc(result.src);
        else reportFailure(result.error);
      },
    );
    return () => controller.abort();
  }, [rootKey, conversationId]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mirrors host theme tokens into the native board iframe document whenever the app theme or skin changes
  useEffect(() => {
    const iframe = iframeRef.current;
    if (!src || !iframe) return;
    // The sandboxed frame has an opaque origin, so only "*" reaches it; theme tokens are not secret.
    const post = () => {
      iframe.contentWindow?.postMessage(
        { type: "theme-change", payload: collectSwarmNativeTheme() },
        "*",
      );
    };
    let frameId: number | undefined;
    const schedule = () => {
      if (frameId !== undefined) return;
      frameId = window.requestAnimationFrame(() => {
        frameId = undefined;
        post();
      });
    };
    const rootObserver = new MutationObserver(schedule);
    rootObserver.observe(document.documentElement, { attributes: true });
    const headObserver = new MutationObserver(schedule);
    headObserver.observe(document.head, { childList: true, subtree: true, characterData: true });
    iframe.addEventListener("load", post);
    return () => {
      if (frameId !== undefined) window.cancelAnimationFrame(frameId);
      rootObserver.disconnect();
      headObserver.disconnect();
      iframe.removeEventListener("load", post);
    };
  }, [src]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens for conversation-open requests posted by the native board iframe
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const frameWindow = iframeRef.current?.contentWindow;
      if (!frameWindow || event.source !== frameWindow) return;
      if (isToggleConversationMessage(event.data)) openConversation(event.data.conversationId);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  if (!src) {
    return (
      <div className="flex flex-1 items-center justify-center gap-2 text-xs text-muted-foreground">
        <RefreshCwIcon className="size-3.5 animate-spin" />
        <span>{tn("Starting native board")}</span>
      </div>
    );
  }
  return (
    <iframe
      ref={iframeRef}
      src={src}
      title={tn("Native board title")}
      allow="clipboard-read; clipboard-write"
      sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox allow-downloads"
      referrerPolicy="no-referrer"
      className="block min-h-0 w-full flex-1 border-0 bg-transparent"
    />
  );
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
  preferredSwarmId,
}: {
  readonly payload: SwarmBoardsPayload | null;
  readonly loading: boolean;
  readonly error: string | null;
  readonly autoRefresh: boolean;
  readonly onAutoRefreshChange: (enabled: boolean) => void;
  readonly onRefresh: () => void;
  readonly nowMs: number;
  readonly preferredSwarmId?: string | null | undefined;
}) {
  const { t, locale } = useOverviewText();
  const tn = useSwarmNativeText();
  const autoRefreshToggleId = useId();
  const [selectedSwarmId, setSelectedSwarmId] = useState<string | null>(null);
  const [preferClassic, setPreferClassic] = useState(false);
  const [nativeFailure, setNativeFailure] = useState<{
    readonly key: string;
    readonly message: string;
  } | null>(null);
  const [nativeAttempt, setNativeAttempt] = useState(0);
  const [showKilledMembers, setShowKilledMembers] = useState(false);
  const [messageFilter, setMessageFilter] = useState("");
  const [newestFirst, setNewestFirst] = useState(true);
  const [expandedMessages, setExpandedMessages] = useState<Record<string, boolean>>({});

  const boards = payload?.boards ?? [];
  const activeBoard =
    boards.find((board) => board.swarmId === selectedSwarmId) ??
    (preferredSwarmId ? boards.find((board) => board.swarmId === preferredSwarmId) : undefined) ??
    boards[0] ??
    null;
  const nativeRootKey =
    activeBoard?.nativeAvailable === true && activeBoard.rootKey ? activeBoard.rootKey : null;
  const nativeKey =
    activeBoard && nativeRootKey ? `${nativeRootKey}:${activeBoard.conversationId}` : null;
  const nativeFailed = nativeKey !== null && nativeFailure?.key === nativeKey;
  const showNative = nativeKey !== null && !preferClassic && !nativeFailed;
  const showBoardList = !showNative || boards.length > 1;

  const handleNativeFailed = (message: string) => {
    if (nativeKey !== null) setNativeFailure({ key: nativeKey, message });
  };
  const handleRetryNative = () => {
    setNativeFailure(null);
    setPreferClassic(false);
    setNativeAttempt((attempt) => attempt + 1);
  };
  const handleOpenNativeConversation = (conversationId: string) => {
    void writeTextToClipboard(conversationId)
      .catch(() => false)
      .then((copied) => {
        toastManager.add(
          copied
            ? {
                type: "success",
                title: tn("Conversation ID copied"),
                description: tn("Conversation ID copied hint"),
              }
            : { type: "error", title: tn("Conversation ID copy failed") },
        );
      });
  };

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
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      {/* Control strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 bg-card/35 px-3 py-2 sm:px-4">
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs text-muted-foreground sm:gap-3">
          {showNative && !showBoardList && activeBoard ? (
            <span className="truncate font-medium text-foreground">{activeBoard.title}</span>
          ) : null}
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
        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
          <div className="flex items-center gap-2">
            <label
              htmlFor={autoRefreshToggleId}
              className="cursor-pointer select-none text-xs whitespace-nowrap text-foreground"
            >
              {t("Auto refresh 8s")}
            </label>
            <Switch
              id={autoRefreshToggleId}
              size="sm"
              checked={autoRefresh}
              onCheckedChange={onAutoRefreshChange}
            />
          </div>
          {nativeKey !== null && !nativeFailed ? (
            <Button
              size="xs"
              variant="ghost-muted"
              onClick={() => setPreferClassic((prev) => !prev)}
            >
              {showNative ? <ListIcon /> : <LayoutDashboardIcon />}
              <span>{showNative ? tn("Classic view") : tn("Native board")}</span>
            </Button>
          ) : null}
          <Button
            size="xs"
            variant="outline"
            disabled={loading}
            onClick={() => {
              if (showNative) setNativeAttempt((attempt) => attempt + 1);
              onRefresh();
            }}
          >
            <RefreshCwIcon />
            <span>{loading ? t("Swarm refreshing") : t("Swarm refresh")}</span>
          </Button>
        </div>
      </div>

      {nativeFailed ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 bg-muted/40 px-3 py-2 text-xs text-muted-foreground sm:px-4">
          <p className="min-w-0 flex-1 break-words">
            {tn("Native board failed")}
            {nativeFailure?.message ? ` (${nativeFailure.message})` : null}
          </p>
          <Button size="xs" variant="outline" onClick={handleRetryNative}>
            {tn("Retry native board")}
          </Button>
        </div>
      ) : null}

      {error ? (
        <div className="m-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/40 bg-destructive/10 px-3 py-3 text-xs text-destructive sm:m-4 sm:px-4">
          <div className="min-w-0 flex-1">
            <p className="font-medium">{t("Swarm load failed")}</p>
            <p className="mt-0.5 break-words opacity-90">{error}</p>
          </div>
          <Button size="xs" variant="outline" onClick={onRefresh}>
            {t("Retry scan")}
          </Button>
        </div>
      ) : null}

      {boards.length === 0 ? (
        <div className="flex flex-1 flex-col pb-safe">
          <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 py-12 text-center">
            <div className="flex size-10 items-center justify-center rounded-xl border border-border/70 bg-card/70 text-muted-foreground">
              <UsersIcon className="size-5" />
            </div>
            <p className="text-sm font-medium text-foreground">{t("No swarm boards found")}</p>
            <p className="max-w-md text-xs text-muted-foreground">{t("No swarm boards hint")}</p>
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden lg:flex-row">
          {/* Swarm room selector */}
          {showBoardList ? (
            <aside
              className={cn(
                "flex min-w-0 shrink-0 flex-col border-b border-border/60 bg-card/30 lg:border-r lg:border-b-0",
                showNative ? "lg:w-56" : "lg:w-64",
              )}
            >
              <div className="flex items-center justify-between px-3 py-2 text-xs font-medium text-muted-foreground">
                <span>{t("Swarm boards list")}</span>
                <Badge size="sm" variant="secondary">
                  {boards.length}
                </Badge>
              </div>
              <div className="flex gap-1.5 overflow-x-auto px-2 pb-2 [-webkit-overflow-scrolling:touch] lg:flex-1 lg:flex-col lg:overflow-x-hidden lg:overflow-y-auto">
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
                        "flex min-w-44 max-w-64 shrink-0 cursor-pointer flex-col gap-1 rounded-lg border px-2.5 py-2 text-left transition-colors outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring lg:min-w-0 lg:max-w-none",
                        selected
                          ? "border-border bg-accent/65 text-foreground"
                          : "border-transparent bg-background/50 text-muted-foreground hover:border-border/60 hover:bg-accent/30 hover:text-foreground",
                      )}
                    >
                      <div className="flex w-full min-w-0 items-center justify-between gap-2">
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
          ) : null}

          {showNative && activeBoard && nativeRootKey ? (
            <div className="flex min-h-0 min-w-0 flex-1 flex-col pb-safe">
              <SwarmNativeFrame
                key={`${nativeKey}:${nativeAttempt}`}
                rootKey={nativeRootKey}
                conversationId={activeBoard.conversationId}
                onFailed={handleNativeFailed}
                onOpenConversation={handleOpenNativeConversation}
              />
            </div>
          ) : activeBoard ? (
            <div className="min-h-0 min-w-0 flex-1 overflow-y-auto scrollbar-gutter-both p-3 sm:p-4">
              <div className="mx-auto flex max-w-6xl flex-col gap-4 pb-safe">
                {/* Goal Banner */}
                <section className="rounded-xl border border-border/70 bg-card/65 p-3 sm:p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <TargetIcon className="size-4 shrink-0 text-primary" />
                        <span className="text-xs font-medium text-muted-foreground">
                          {t("Goal banner")}
                        </span>
                        <Badge size="sm" variant="outline">
                          {activeBoard.backend}
                        </Badge>
                      </div>
                      <h2 className="mt-1 break-words text-base font-semibold text-foreground">
                        {activeBoard.goal?.title || activeBoard.title}
                      </h2>
                      {activeBoard.goal?.line ? (
                        <p className="mt-1 break-words text-xs leading-relaxed text-muted-foreground">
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
                          className="flex min-w-0 flex-col gap-2 rounded-xl border border-border/70 bg-card/55 p-3"
                        >
                          <div>
                            <h3 className="break-words text-xs font-semibold text-foreground">
                              {group.title}
                            </h3>
                            {group.goal ? (
                              <p className="mt-0.5 break-words text-2xs leading-relaxed text-muted-foreground">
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
                                    className="break-words text-2xs leading-snug text-foreground"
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
                        <div className="flex min-w-0 flex-col gap-2 rounded-xl border border-border/70 bg-card/55 p-3">
                          <h3 className="text-xs font-semibold text-foreground">
                            {t("Ungrouped tasks")}
                          </h3>
                          <ul className="flex flex-col gap-1">
                            {ungroupedTasks.map((task) => (
                              <li
                                key={task.id}
                                className="break-words text-2xs leading-snug text-foreground"
                              >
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
                            "flex min-w-0 flex-col gap-1.5 rounded-lg border border-border/70 bg-card/60 px-3 py-2.5",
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
                    <div className="flex flex-wrap items-center gap-1.5 text-xs font-medium text-muted-foreground">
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
                    <div className="flex w-full items-center gap-2 sm:w-auto">
                      <Input
                        size="compact"
                        type="search"
                        value={messageFilter}
                        onChange={(event) => setMessageFilter(event.target.value)}
                        placeholder={t("Filter messages placeholder")}
                        aria-label={t("Filter messages placeholder")}
                        className="min-w-0 flex-1 sm:w-56 sm:flex-none"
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
                            className="min-w-0 rounded-lg border border-border/70 bg-card/55 px-3 py-2.5"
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
                            <p className="mt-1.5 whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-xs leading-relaxed text-foreground">
                              {displayText}
                            </p>
                            {isLong ? (
                              <button
                                type="button"
                                onClick={() => toggleMessageExpanded(messageKey)}
                                className="mt-1 inline-flex min-h-0 min-w-0 cursor-pointer items-center gap-0.5 py-1 text-2xs font-medium text-primary hover:underline"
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
