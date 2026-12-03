import { displayThreadTitle } from "../i18n";
import { RegistryContext } from "@effect/atom-react";
import {
  parseScopedThreadKey,
  scopeThreadRef,
  scopedThreadKey,
} from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { threadFamilyRead, type ThreadFamilyRead } from "@t3tools/client-runtime/state/threads";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  EnvironmentId,
  type AssistantPreset,
  type AssistantProfile,
  type ModelSelection,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import type { TimestampFormat } from "@t3tools/contracts/settings";
import { Link, useLocation, useNavigate, useRouter } from "@tanstack/react-router";
import type { AtomRegistry } from "effect/reactivity";
import {
  ArrowLeftIcon,
  CheckIcon,
  ListTodoIcon,
  MessagesSquareIcon,
  PlusIcon,
  SearchIcon,
  XIcon,
} from "lucide-react";
import { memo, use, useEffect, useRef, useState, useSyncExternalStore } from "react";

import { useOpenThreadFamily } from "../components/ThreadRouteView";
import { KeepAliveHiddenContext } from "../components/chat/backgroundThread";
import { Dialog, DialogHeader, DialogPopup, DialogTitle } from "../components/ui/dialog";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../components/ui/input-group";
import { Popover, PopoverPopup, PopoverTrigger } from "../components/ui/popover";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { SidebarInset } from "../components/ui/sidebar";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { toastManager } from "../components/ui/toast";
import { isElectron } from "../env";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { useScratchProject } from "../hooks/useScratchProject";
import { useEnvironmentSettings } from "../hooks/useSettings";
import { cn, newThreadId } from "../lib/utils";
import { useThreadShells } from "../state/entities";
import {
  useConnectedEnvironmentIds,
  useEnvironment,
  useEnvironments,
  usePrimaryEnvironmentId,
} from "../state/environments";
import { useEnvironmentScope, useEnvironmentsWithScope } from "../state/session";
import { useEnvironmentShellStatus } from "../state/shell";
import { threadEnvironment, threadFamilies } from "../state/threads";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { buildThreadRouteParams } from "../threadRoutes";
import { formatDayAwareTimestamp } from "../timestampFormat";
import { useUiStateStore } from "../uiStateStore";
import { COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS } from "../workspaceTitlebar";
import { AssistantAvatar, clearBotGaze, updateBotGazeFromPointer } from "./AssistantAvatar";
import { AssistantConversation } from "./AssistantConversation";
import { AssistantProfileForm, useAssistantModels } from "./AssistantSettingsDialog";
import {
  SPECIALIST_PRESETS,
  assistantThreadKey,
  buildAssistantGroups,
  collectAssistantFamilyRoots,
  createAssistantPreset,
  filterAssistantHub,
  hasUnreadDelegatedTask,
  latestAssistantReplyPreview,
  summarizeAssistantHubStatus,
  type AssistantGroupStatusSummary,
} from "./assistantHub.logic";
import { useActiveGroupRoomCount } from "./groupRoomRunManager";
import { useGroupChatRoomsState } from "./orchestratorRooms";
import { useAssistantLocale, useAssistantText } from "./i18n/assistantText";
import { useOverviewText } from "./i18n/overviewText";
import { classifyPanoramicThreadStatus } from "./panoramicDashboard.logic";

const EMPTY_TASK_ROOTS: ReadonlyArray<ScopedThreadRef> = Object.freeze([]);

const ASSISTANT_SHORTCUT_CLASS =
  "inline-flex h-8 min-w-0 items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-muted-foreground outline-none hover:bg-(--glimmer-hover) hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

const GLIMMER_INV_DOT_CLASS = "inline-block size-[7px] shrink-0 rounded-full bg-(--glimmer-inv)";

const GLIMMER_INV_PILL_CLASS =
  "inline-flex h-5 shrink-0 items-center rounded-full bg-(--glimmer-inv) px-2.5 text-xs leading-5 font-semibold whitespace-nowrap text-(--glimmer-inv-ink)";

function formatElapsedSeconds(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  const mm = String(minutes).padStart(2, "0");
  const ss = String(seconds).padStart(2, "0");
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

function LiveTaskTimer({
  startedAt,
  fallbackLabel,
}: {
  readonly startedAt: string | null;
  readonly fallbackLabel: string;
}) {
  const keepAliveHidden = use(KeepAliveHiddenContext);
  const startedMs = startedAt ? Date.parse(startedAt) : Number.NaN;
  const hasStart = Number.isFinite(startedMs);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Updates running task elapsed text every second while visible and stops immediately when keep-alive hidden.
  useEffect(() => {
    if (!hasStart || keepAliveHidden) return;
    let timer: number | null = null;
    const stopTimer = () => {
      if (timer !== null) {
        window.clearInterval(timer);
        timer = null;
      }
    };
    const startTimer = () => {
      if (timer === null && !document.hidden) {
        timer = window.setInterval(() => setNowMs(Date.now()), 1000);
      }
    };
    const handleVisibilityChange = () => {
      if (document.hidden) {
        stopTimer();
      } else {
        setNowMs(Date.now());
        startTimer();
      }
    };
    const refreshFrame = window.requestAnimationFrame(() => setNowMs(Date.now()));
    startTimer();
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      window.cancelAnimationFrame(refreshFrame);
      stopTimer();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [hasStart, keepAliveHidden]);

  if (!hasStart) {
    return (
      <span className="text-xs font-medium whitespace-nowrap text-(--glimmer-lamp-text)">
        {fallbackLabel}
      </span>
    );
  }

  return (
    <span className="glimmer-num text-xs leading-snug font-medium whitespace-nowrap text-(--glimmer-lamp-text)">
      {formatElapsedSeconds(Math.max(0, Math.floor((nowMs - startedMs) / 1000)))}
    </span>
  );
}

function parseTaskRootsSignature(signature: string): ReadonlyArray<ScopedThreadRef> {
  if (signature.length === 0) return EMPTY_TASK_ROOTS;
  const refs: ScopedThreadRef[] = [];
  for (const key of signature.split("\0")) {
    const ref = parseScopedThreadKey(key);
    if (ref !== null) {
      refs.push(ref);
    }
  }
  return refs;
}

function readTaskFamilyStatus(
  registry: AtomRegistry.AtomRegistry,
  roots: ReadonlyArray<ScopedThreadRef>,
): ThreadFamilyRead {
  let hasPending = false;
  let hasFailed = false;
  for (const { environmentId, threadId } of roots) {
    const status = threadFamilyRead(
      registry.get(threadFamilies.familyAtom(environmentId, threadId)),
    );
    if (status === "pending") {
      hasPending = true;
    } else if (status === "failed") {
      hasFailed = true;
    }
  }
  return hasPending ? "pending" : hasFailed ? "failed" : "settled";
}

function useTaskFamilyStatus(
  roots: ReadonlyArray<ScopedThreadRef>,
  enabled: boolean,
): ThreadFamilyRead {
  const rootsSignature = enabled ? roots.map(scopedThreadKey).join("\0") : "";
  const registry = use(RegistryContext);

  const subscribe = (onStoreChange: () => void) => {
    const refs = parseTaskRootsSignature(rootsSignature);
    if (refs.length === 0) return () => {};
    const unsubscribes = refs.map(({ environmentId, threadId }) => {
      const atom = threadFamilies.familyAtom(environmentId, threadId);
      const unsubscribe = registry.subscribe(atom, onStoreChange);
      registry.get(atom);
      return unsubscribe;
    });
    return () => {
      for (const unsubscribe of unsubscribes) {
        unsubscribe();
      }
    };
  };

  const getSnapshot = (): ThreadFamilyRead => {
    const refs = parseTaskRootsSignature(rootsSignature);
    if (refs.length === 0) return "settled";
    return readTaskFamilyStatus(registry, refs);
  };

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

function MountedTaskFamily({ root }: { root: ScopedThreadRef }) {
  useOpenThreadFamily(root, true);
  return null;
}

export function TaskFamilyState({
  roots,
  empty,
  showStatus,
}: {
  roots: ScopedThreadRef[];
  empty: boolean;
  showStatus: boolean;
}) {
  const t = useAssistantText();
  const status = useTaskFamilyStatus(roots, showStatus);
  const label = !showStatus
    ? null
    : status === "failed"
      ? t("Could not load all delegated tasks")
      : status === "pending"
        ? empty
          ? t("Loading delegated tasks…")
          : null
        : empty
          ? t("No delegated tasks yet")
          : null;
  return (
    <>
      {roots.map((root) => (
        <MountedTaskFamily key={`${root.environmentId}:${root.threadId}`} root={root} />
      ))}
      {label && (
        <p className="px-3 py-3 text-xs text-muted-foreground" role="status">
          {label}
        </p>
      )}
    </>
  );
}

type AssistantGroup = ReturnType<typeof buildAssistantGroups<EnvironmentThreadShell>>[number];

const EMPTY_GROUP_STATUS: AssistantGroupStatusSummary = {
  runningCount: 0,
  waitingCount: 0,
  errorCount: 0,
  unreadCount: 0,
  delegatedCount: 0,
  delegatedRunningCount: 0,
  delegatedWaitingCount: 0,
  delegatedErrorCount: 0,
  delegatedUnreadCount: 0,
  mood: "idle",
};

function formatCompactContactDate(
  iso: string,
  locale: "en" | "zh",
  timestampFormat: TimestampFormat,
): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return "";
  const now = new Date();
  const sameDay =
    parsed.getFullYear() === now.getFullYear() &&
    parsed.getMonth() === now.getMonth() &&
    parsed.getDate() === now.getDate();
  if (sameDay) {
    return formatDayAwareTimestamp(iso, timestampFormat);
  }
  if (locale === "zh") {
    return new Intl.DateTimeFormat("zh-CN", { month: "long", day: "numeric" }).format(parsed);
  }
  return new Intl.DateTimeFormat("en", { month: "short", day: "numeric" }).format(parsed);
}

function StatusMicroIndicator({
  statusSummary,
  showUnreadCount = true,
}: {
  statusSummary: AssistantGroupStatusSummary;
  showUnreadCount?: boolean;
}) {
  const t = useAssistantText();
  if (statusSummary.waitingCount > 0) {
    return <span className={GLIMMER_INV_DOT_CLASS} role="img" aria-label={t("Waiting")} />;
  }
  if (statusSummary.errorCount > 0) {
    return (
      <span
        className="size-[7px] shrink-0 rounded-full bg-(--glimmer-bad)"
        role="img"
        aria-label={t("Error")}
      />
    );
  }
  if (statusSummary.runningCount > 0) {
    return <span className="glimmer-lamp-sm" role="img" aria-label={t("Running")} />;
  }
  if (statusSummary.unreadCount > 0) {
    if (!showUnreadCount) {
      return (
        <span
          className="size-1.5 shrink-0 rounded-full bg-foreground"
          role="img"
          aria-label={t("{count} unread", { count: String(statusSummary.unreadCount) })}
        />
      );
    }
    const label = statusSummary.unreadCount > 99 ? "99+" : String(statusSummary.unreadCount);
    return (
      <span
        className="glimmer-num inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-(--glimmer-inv) px-1 text-3xs leading-none font-semibold text-(--glimmer-inv-ink)"
        aria-label={t("{count} unread", { count: String(statusSummary.unreadCount) })}
      >
        {label}
      </span>
    );
  }
  return null;
}

function PinnedButlerRow({
  group,
  statusSummary,
  selected,
  onOpen,
}: {
  group: AssistantGroup;
  statusSummary: AssistantGroupStatusSummary;
  selected: boolean;
  onOpen: () => void;
}) {
  const rowRef = useRef<HTMLButtonElement | null>(null);
  const { assistant, history } = group;
  const latestReply = latestAssistantReplyPreview(history);
  const subtitle = latestReply ?? assistant.assistantProfile?.role ?? null;

  return (
    <button
      ref={rowRef}
      type="button"
      onClick={onOpen}
      onPointerMove={(event) =>
        updateBotGazeFromPointer(rowRef.current, event.clientX, event.clientY)
      }
      onPointerLeave={() => clearBotGaze(rowRef.current)}
      aria-current={selected ? "true" : undefined}
      className={cn(
        "group/assistant-card relative mt-2 flex w-full cursor-pointer items-center gap-3 rounded-xl px-2 py-2 text-start outline-none transition-colors duration-(--motion-hover) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        selected
          ? "bg-(--glimmer-pick) shadow-xs dark:shadow-none"
          : "bg-transparent hover:bg-(--glimmer-hover)",
      )}
    >
      <AssistantAvatar
        preset="butler"
        seed={assistant.id}
        size="md"
        mood={statusSummary.mood}
        hideStatusDot
        className="size-[38px] shrink-0"
      />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="min-w-0 truncate text-sm leading-5 font-semibold text-foreground">
            {assistant.title}
          </span>
          <span className="ml-auto flex shrink-0 items-center">
            <StatusMicroIndicator statusSummary={statusSummary} showUnreadCount={false} />
          </span>
        </span>
        {subtitle ? (
          <span className="mt-0.5 block truncate text-xs leading-4 text-muted-foreground">
            {subtitle}
          </span>
        ) : null}
      </span>
    </button>
  );
}

function AssistantRow({
  group,
  statusSummary,
  selected,
  onOpen,
}: {
  group: AssistantGroup;
  statusSummary: AssistantGroupStatusSummary;
  selected: boolean;
  onOpen: () => void;
}) {
  const t = useAssistantText();
  const locale = useAssistantLocale();
  const rowRef = useRef<HTMLButtonElement | null>(null);
  const { assistant, history, latestActivityAt } = group;
  const timestampFormat = useEnvironmentSettings(
    assistant.environmentId,
    (settings) => settings.timestampFormat,
  );
  const butler = assistant.assistantProfile?.kind === "butler";
  const latestReply = latestAssistantReplyPreview(history);
  const subtitle = latestReply ?? assistant.assistantProfile?.role ?? null;
  const dateLabel = formatCompactContactDate(latestActivityAt, locale, timestampFormat);

  return (
    <button
      ref={rowRef}
      type="button"
      onClick={onOpen}
      onPointerMove={(event) =>
        updateBotGazeFromPointer(rowRef.current, event.clientX, event.clientY)
      }
      onPointerLeave={() => clearBotGaze(rowRef.current)}
      aria-current={selected ? "true" : undefined}
      className={cn(
        "group/assistant-card relative grid w-full cursor-pointer grid-cols-[26px_minmax(0,1fr)_auto] items-center gap-x-2.5 rounded-lg px-2 py-1.5 text-start outline-none transition-colors duration-(--motion-hover) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        selected
          ? "bg-(--glimmer-pick) text-foreground shadow-xs dark:shadow-none"
          : "bg-transparent hover:bg-(--glimmer-hover)",
      )}
    >
      <AssistantAvatar
        preset={butler ? "butler" : assistant.assistantProfile?.preset}
        seed={assistant.id}
        size="sm"
        mood={statusSummary.mood}
        hideStatusDot
        className="size-[26px]"
      />
      <span className="min-w-0">
        <span className="flex items-center gap-1.5">
          <span className="min-w-0 truncate text-stardust-body leading-snug font-medium text-foreground">
            {assistant.title}
          </span>
          {butler ? (
            <span className="shrink-0 text-xs text-muted-foreground">{t("Primary")}</span>
          ) : null}
        </span>
        <span className="block truncate text-xs leading-4 text-muted-foreground">
          {subtitle ?? "\u00A0"}
        </span>
      </span>
      <span className="flex shrink-0 flex-col items-end gap-1 self-start">
        {dateLabel ? (
          <time
            dateTime={latestActivityAt}
            className="glimmer-num text-xs leading-snug whitespace-nowrap text-muted-foreground"
          >
            {dateLabel}
          </time>
        ) : null}
        <StatusMicroIndicator statusSummary={statusSummary} />
      </span>
    </button>
  );
}

function SidebarDelegatedTaskRow({
  thread,
  assistant,
  localVisit,
}: {
  thread: EnvironmentThreadShell;
  assistant: EnvironmentThreadShell;
  localVisit?: string | undefined;
}) {
  const { t } = useOverviewText();
  const assistantText = useAssistantText();
  const status = classifyPanoramicThreadStatus(thread);
  if (status === null) return null;
  const unread = hasUnreadDelegatedTask(thread, localVisit);
  const startedAt = thread.latestRun?.startedAt ?? thread.runtime?.updatedAt ?? thread.createdAt;

  return (
    <Link
      to="/$environmentId/$threadId"
      params={buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id))}
      onClick={() => {
        useUiStateStore
          .getState()
          .markThreadVisited(assistantThreadKey(thread), new Date().toISOString());
      }}
      className="grid w-full grid-cols-[14px_minmax(0,1fr)_auto] items-center gap-x-2 rounded-lg px-2 py-1.5 text-start outline-none transition-colors duration-(--motion-hover) hover:bg-(--glimmer-hover) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      <span aria-hidden className="inline-grid h-4.5 w-3.5 place-items-center">
        {status.column === "running" ? (
          <span className="glimmer-lamp-sm" />
        ) : status.column === "needs_you" ? (
          <span className={GLIMMER_INV_DOT_CLASS} />
        ) : status.column === "error" ? (
          <span className="size-[7px] rounded-full bg-(--glimmer-bad)" />
        ) : (
          <CheckIcon className="size-3.5 stroke-2 text-muted-foreground/75" />
        )}
      </span>

      <span className="min-w-0">
        <span className="flex items-center gap-1.5">
          <span className="truncate text-stardust-body leading-snug font-medium text-foreground">
            {displayThreadTitle(thread.title)}
          </span>
          {unread ? (
            <span
              className="size-1.5 shrink-0 rounded-full bg-foreground"
              role="img"
              aria-label={assistantText("Unread")}
            />
          ) : null}
        </span>
        <span className="block truncate text-xs leading-4 text-muted-foreground">
          {assistant.title}
        </span>
      </span>

      <span className="shrink-0">
        {status.column === "running" ? (
          <LiveTaskTimer startedAt={startedAt} fallbackLabel={t(status.labelKey)} />
        ) : status.column === "needs_you" ? (
          <span className={GLIMMER_INV_PILL_CLASS}>{t(status.labelKey)}</span>
        ) : status.column === "error" ? (
          <span className="text-xs font-medium whitespace-nowrap text-(--glimmer-bad)">
            {t(status.labelKey)}
          </span>
        ) : (
          <span className="text-xs whitespace-nowrap text-muted-foreground">
            {t(status.labelKey)}
          </span>
        )}
      </span>
    </Link>
  );
}

function DelegatedTaskFeedRow({
  thread,
  assistant,
  localVisit,
}: {
  thread: EnvironmentThreadShell;
  assistant: EnvironmentThreadShell;
  localVisit?: string | undefined;
}) {
  const { t } = useOverviewText();
  const assistantText = useAssistantText();
  const locale = useAssistantLocale();
  const timestampFormat = useEnvironmentSettings(
    thread.environmentId,
    (settings) => settings.timestampFormat,
  );
  const status = classifyPanoramicThreadStatus(thread);
  if (status === null) return null;
  const unread = hasUnreadDelegatedTask(thread, localVisit);
  const startedAt = thread.latestRun?.startedAt ?? thread.runtime?.updatedAt ?? thread.createdAt;
  const updatedLabel = formatCompactContactDate(thread.updatedAt, locale, timestampFormat);

  return (
    <Link
      to="/$environmentId/$threadId"
      params={buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id))}
      onClick={() => {
        useUiStateStore
          .getState()
          .markThreadVisited(assistantThreadKey(thread), new Date().toISOString());
      }}
      className="grid grid-cols-[14px_minmax(0,1fr)_auto] items-start gap-x-2.5 border-t border-(--glimmer-line) py-3 text-start outline-none transition-colors duration-(--motion-hover) first:border-t-0 hover:bg-(--glimmer-hover) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      <span aria-hidden className="inline-grid h-5 w-3.5 place-items-center">
        {status.column === "running" ? (
          <span className="glimmer-lamp" />
        ) : status.column === "needs_you" ? (
          <span className={GLIMMER_INV_DOT_CLASS} />
        ) : status.column === "error" ? (
          <span className="size-[7px] rounded-full bg-(--glimmer-bad)" />
        ) : (
          <CheckIcon className="size-3.5 stroke-2 text-muted-foreground/75" />
        )}
      </span>

      <span className="min-w-0">
        <span className="flex items-center gap-1.5">
          <span className="truncate text-sm leading-5 font-medium text-foreground">
            {displayThreadTitle(thread.title)}
          </span>
          {unread ? (
            <span
              className="size-1.5 shrink-0 rounded-full bg-foreground"
              role="img"
              aria-label={assistantText("Unread")}
            />
          ) : null}
        </span>
        <span className="mt-0.5 block truncate text-stardust-body leading-snug text-muted-foreground">
          {assistant.title}
        </span>
      </span>

      <span className="shrink-0">
        {status.column === "running" ? (
          <LiveTaskTimer startedAt={startedAt} fallbackLabel={t(status.labelKey)} />
        ) : status.column === "needs_you" ? (
          <span className={GLIMMER_INV_PILL_CLASS}>{t(status.labelKey)}</span>
        ) : status.column === "error" ? (
          <span className="text-xs font-medium whitespace-nowrap text-(--glimmer-bad)">
            {t(status.labelKey)}
          </span>
        ) : (
          <span className="glimmer-num text-xs whitespace-nowrap text-muted-foreground">
            {updatedLabel || t(status.labelKey)}
          </span>
        )}
      </span>
    </Link>
  );
}

function QuickAddPresetRow({
  preset,
  name,
  role,
  added,
  disabled,
  onAdd,
}: {
  preset: AssistantPreset;
  name: string;
  role: string;
  added: boolean;
  disabled: boolean;
  onAdd: (preset: AssistantPreset) => void;
}) {
  const t = useAssistantText();
  const rowRef = useRef<HTMLButtonElement | null>(null);
  return (
    <button
      ref={rowRef}
      type="button"
      disabled={disabled}
      onClick={() => onAdd(preset)}
      onPointerMove={(event) => {
        if (!disabled) {
          updateBotGazeFromPointer(rowRef.current, event.clientX, event.clientY);
        }
      }}
      onPointerLeave={() => clearBotGaze(rowRef.current)}
      className={cn(
        "group/preset flex w-full min-w-0 items-center gap-2.5 rounded-lg px-2 py-2 text-start outline-none transition-colors duration-(--motion-hover) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        disabled
          ? "cursor-default text-muted-foreground/55 opacity-60"
          : "cursor-pointer text-foreground/90 hover:bg-(--glimmer-hover) hover:text-foreground",
      )}
    >
      <AssistantAvatar preset={preset} size="sm" hideStatusDot />
      <span className="min-w-0 flex-1 space-y-0.5">
        <span className="block truncate text-xs leading-tight font-medium">{name}</span>
        <span className="block truncate text-xs leading-tight text-muted-foreground">{role}</span>
      </span>
      {added ? (
        <>
          <CheckIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <span className="sr-only">{t("Added")}</span>
        </>
      ) : (
        <PlusIcon
          className="size-3.5 shrink-0 text-muted-foreground/65 transition-colors duration-(--motion-hover) group-hover/preset:text-foreground"
          aria-hidden
        />
      )}
    </button>
  );
}

interface AssistantSearch {
  readonly host?: string | undefined;
  readonly assistant?: string | undefined;
  readonly conversation?: string | undefined;
  readonly create?: boolean | undefined;
}

function readAssistantSearch(raw: unknown): AssistantSearch {
  if (typeof raw !== "object" || raw === null) return {};
  const record = raw as Record<string, unknown>;
  return {
    host: typeof record.host === "string" ? record.host : undefined,
    assistant: typeof record.assistant === "string" ? record.assistant : undefined,
    conversation: typeof record.conversation === "string" ? record.conversation : undefined,
    create: record.create === true ? true : undefined,
  };
}

interface AssistantHubContentProps {
  readonly hidden: boolean;
  readonly search: AssistantSearch;
  readonly threads: ReturnType<typeof useThreadShells>;
  readonly localVisitsByKey: Readonly<Record<string, string>>;
}

function areAssistantHubContentPropsEqual(
  prev: AssistantHubContentProps,
  next: AssistantHubContentProps,
): boolean {
  if (prev.hidden && next.hidden) return true;
  return (
    prev.hidden === next.hidden &&
    prev.threads === next.threads &&
    prev.localVisitsByKey === next.localVisitsByKey &&
    prev.search.host === next.search.host &&
    prev.search.assistant === next.search.assistant &&
    prev.search.conversation === next.search.conversation &&
    prev.search.create === next.search.create
  );
}

const AssistantHubContent = memo(function AssistantHubContent({
  hidden,
  search,
  threads,
  localVisitsByKey,
}: AssistantHubContentProps) {
  const t = useAssistantText();
  const locale = useAssistantLocale();
  const singlePane = useMediaQuery("max-lg");
  const navigate = useNavigate();
  const router = useRouter();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const connected = useConnectedEnvironmentIds();
  const { environments } = useEnvironments();
  const readableOnlineEnvironments = useEnvironmentsWithScope(
    connected.map((environmentId) => ({ environmentId })),
    AuthOrchestrationReadScope,
  );
  const initialEnvironmentId = primaryEnvironmentId ?? connected[0] ?? null;
  const environmentId = search.host ? EnvironmentId.make(search.host) : initialEnvironmentId;
  const environment = useEnvironment(environmentId);
  const shellStatus = useEnvironmentShellStatus(environmentId);
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const supported =
    environment?.serverConfig?.environment.capabilities.assistantConversations === true;
  const { openScratchProject, scratchWorkspaceRootFor } = useScratchProject();
  const canEdit = canOperate && environment?.connection.phase === "connected";
  const { defaultModel, runtimeMode } = useAssistantModels(environmentId);
  const createBlockedReason =
    environment?.connection.phase !== "connected"
      ? t("Connect a computer to add assistants.")
      : !canOperate
        ? t("You do not have permission to add assistants.")
        : !supported ||
            environment.serverConfig?.environment.capabilities.assistants !== true ||
            scratchWorkspaceRootFor(environmentId) === null
          ? t("This computer does not support adding assistants. Update Glimmer on it.")
          : !defaultModel
            ? t("Set up a model before adding assistants.")
            : shellStatus !== "live"
              ? t("Loading assistants…")
              : null;
  const canCreate = createBlockedReason === null;
  const create = useOrchestrationCommand(threadEnvironment.create, { reportFailure: false });
  const { rooms } = useGroupChatRoomsState();
  const activeRoomCount = useActiveGroupRoomCount(rooms.map(({ id }) => id));
  const [query, setQuery] = useState("");
  const [showDelegated, setShowDelegated] = useState(false);
  const [presetsOpen, setPresetsOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const quickAdding = useRef(false);
  const hubStatus = summarizeAssistantHubStatus({
    threads,
    environmentId: canRead ? environmentId : null,
    localVisitsByKey,
  });
  const groups = hubStatus.groups;
  const butler = groups.find(({ assistant }) => assistant.assistantProfile?.kind === "butler");
  const selected = search.assistant
    ? groups.find(({ assistant }) => assistant.id === search.assistant)
    : singlePane
      ? undefined
      : (butler ?? groups[0]);
  const selectedAssistant = selected?.assistant;
  const activeFilter = showDelegated && !query.trim() ? "Delegated tasks" : "All";
  const results = filterAssistantHub({ threads, groups, filter: activeFilter, query });
  const allDelegatedTasks = filterAssistantHub({
    threads,
    groups,
    filter: "Delegated tasks",
    query: "",
  }).tasks;
  const activeDelegatedTasks = allDelegatedTasks.filter(({ thread }) => {
    const status = classifyPanoramicThreadStatus(thread);
    return status?.column === "running" || status?.column === "needs_you";
  });
  const installed = new Set(groups.map(({ assistant }) => assistant.assistantProfile?.preset));
  const availablePresetCount = SPECIALIST_PRESETS.filter((preset) => !installed.has(preset)).length;
  const taskRoots = collectAssistantFamilyRoots(groups);
  const hasQuery = query.trim().length > 0;

  let delegatedAlertTone: "warning" | "error" | "running" | "unread" | null = null;
  for (const summary of hubStatus.byAssistantKey.values()) {
    if (summary.delegatedWaitingCount > 0) {
      delegatedAlertTone = "warning";
      break;
    }
    if (summary.delegatedErrorCount > 0) {
      delegatedAlertTone = "error";
    } else if (summary.delegatedRunningCount > 0 && delegatedAlertTone !== "error") {
      delegatedAlertTone = "running";
    } else if (summary.delegatedUnreadCount > 0 && delegatedAlertTone === null) {
      delegatedAlertTone = "unread";
    }
  }

  const createAssistant = async (
    target: EnvironmentId,
    draft: { name: string; profile: AssistantProfile; model: ModelSelection },
  ) => {
    const failureTitle = t("Could not create assistant");
    const project = await openScratchProject(target, failureTitle);
    if (!project) return null;
    const threadId = newThreadId();
    const result = await create({
      environmentId: target,
      input: {
        threadId,
        projectId: project.id,
        title: draft.name,
        assistantProfile: draft.profile,
        modelSelection: draft.model,
        runtimeMode,
        interactionMode: "default",
        branch: null,
        worktreePath: null,
      },
    });
    if (result._tag === "Success") return scopeThreadRef(target, threadId);
    toastManager.add({
      type: "error",
      title: failureTitle,
      description: String(squashAtomCommandFailure(result)),
    });
    return null;
  };

  const goToAssistant = (ref: ScopedThreadRef) => {
    const location = router.state.location;
    if (
      location.pathname !== "/bots" ||
      (location.search.host ?? initialEnvironmentId) !== ref.environmentId
    )
      return;
    setShowDelegated(false);
    void navigate({
      to: "/bots",
      search: { host: ref.environmentId, assistant: ref.threadId },
      replace: search.create === true,
    });
  };
  const quickAdd = async (preset: AssistantPreset) => {
    if (
      !environmentId ||
      !defaultModel ||
      !canCreate ||
      !supported ||
      quickAdding.current ||
      installed.has(preset) ||
      (preset === "butler" && !!butler)
    )
      return;
    quickAdding.current = true;
    setCreating(true);
    const ref = await createAssistant(environmentId, {
      ...createAssistantPreset(preset, locale),
      model: defaultModel.selection,
    });
    quickAdding.current = false;
    setCreating(false);
    if (ref) {
      setPresetsOpen(false);
      goToAssistant(ref);
    }
  };
  const presetRows = (presets: readonly AssistantPreset[]) =>
    presets.map((preset) => {
      const { name, profile } = createAssistantPreset(preset, locale);
      const added = preset === "butler" ? !!butler : installed.has(preset);
      return (
        <QuickAddPresetRow
          key={preset}
          preset={preset}
          name={name}
          role={profile.role}
          added={added}
          disabled={added || !canCreate || creating}
          onAdd={(selectedPreset) => void quickAdd(selectedPreset)}
        />
      );
    });
  const closeCreate = () => {
    void navigate({
      to: "/bots",
      search: (previous) => ({ ...previous, create: undefined }),
      replace: true,
    });
  };
  const openGroup = (group: AssistantGroup) => {
    setShowDelegated(false);
    const openedThread = group.history[0] ?? group.assistant;
    useUiStateStore
      .getState()
      .markThreadVisited(assistantThreadKey(openedThread), new Date().toISOString());
    void navigate({
      to: "/bots",
      search: { host: group.assistant.environmentId, assistant: group.assistant.id },
    });
  };

  const firstAssistant = results.assistants[0];
  const pinned =
    !hasQuery && !showDelegated && firstAssistant?.assistant.assistantProfile?.kind === "butler"
      ? firstAssistant
      : undefined;
  const rows = pinned ? results.assistants.slice(1) : results.assistants;
  const showDesktopDelegatedMain = showDelegated && !singlePane;

  return (
    <SidebarInset className="h-svh min-w-0 overflow-hidden md:h-dvh">
      <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden bg-transparent">
        {/* Left 264px frameless assistant sidebar */}
        <aside
          className={cn(
            "flex min-h-0 w-full shrink-0 flex-col bg-transparent lg:flex lg:w-[264px] lg:border-r lg:border-(--glimmer-line)",
            selectedAssistant !== undefined && !showDelegated && "hidden",
          )}
        >
          <div
            data-assistant-sidebar-header=""
            className={cn(
              "relative z-20 flex h-[var(--workspace-topbar-height)] min-h-[var(--workspace-topbar-height)] max-h-[var(--workspace-topbar-height)] shrink-0 items-center justify-between gap-2 px-3",
              isElectron && !hidden && "drag-region",
              COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS,
            )}
          >
            <div className="flex h-full min-w-0 items-center gap-1.5 [-webkit-app-region:no-drag]">
              {environments.length > 1 ? (
                <div className="min-w-0 max-w-44 [&_[data-slot=select-trigger]]:max-w-full">
                  <Select
                    value={environmentId}
                    onValueChange={(host) =>
                      void navigate({ to: "/bots", search: { host: host ?? undefined } })
                    }
                  >
                    <SelectTrigger size="compact" variant="ghost" aria-label={t("Environment")}>
                      <SelectValue>{environment?.label}</SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      {environments.map(({ environmentId: id, label }) => (
                        <SelectItem key={id} value={id}>
                          {label}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </div>
              ) : (
                <span className="truncate text-sm leading-5 font-semibold tracking-tight text-foreground">
                  {t("Assistant")}
                </span>
              )}
            </div>
          </div>

          {/* Persistent search + quick new button row */}
          <div className="flex shrink-0 items-center gap-1.5 px-2.5 pb-1 [-webkit-app-region:no-drag]">
            <InputGroup className="min-w-0 flex-1">
              <InputGroupAddon align="inline-start">
                <SearchIcon aria-hidden className="size-3.5 text-muted-foreground" />
              </InputGroupAddon>
              <InputGroupInput
                type="search"
                size="compact"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    setQuery("");
                  }
                }}
                placeholder={t("Search assistants and tasks")}
                aria-label={t("Search assistants and tasks")}
              />
              {query.length > 0 ? (
                <InputGroupAddon align="inline-end">
                  <button
                    type="button"
                    aria-label={t("Close search")}
                    onClick={() => setQuery("")}
                    className="inline-flex size-5 cursor-pointer items-center justify-center rounded-sm text-muted-foreground hover:text-foreground"
                  >
                    <XIcon className="size-3" />
                  </button>
                </InputGroupAddon>
              ) : null}
            </InputGroup>

            <SharedTooltipTrigger
              label={createBlockedReason ?? t("New assistant")}
              render={
                <button
                  type="button"
                  disabled={!canCreate}
                  aria-label={t("New assistant")}
                  onClick={() =>
                    void navigate({ to: "/bots", search: { ...search, create: true } })
                  }
                  className="inline-grid size-7 shrink-0 cursor-pointer place-items-center rounded-lg bg-(--glimmer-seg) text-foreground outline-none transition-colors duration-(--motion-hover) hover:bg-(--glimmer-seg-on) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-45"
                >
                  <PlusIcon className="size-4" aria-hidden />
                </button>
              }
            />
          </div>

          {createBlockedReason ? (
            <p className="px-3 py-1 text-xs text-pretty text-muted-foreground">
              {createBlockedReason}
            </p>
          ) : null}

          {showDelegated && singlePane && !hasQuery ? (
            <div className="flex shrink-0 items-center justify-between gap-2 px-3 pt-1.5 pb-1">
              <button
                type="button"
                onClick={() => setShowDelegated(false)}
                className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1 py-0.5 text-xs font-medium text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                <ArrowLeftIcon className="size-3.5" aria-hidden />
                <span>{t("Delegated tasks")}</span>
              </button>
              <span className="glimmer-num text-xs text-muted-foreground">
                {results.tasks.length}
              </span>
            </div>
          ) : null}

          <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
            {pinned ? (
              <PinnedButlerRow
                group={pinned}
                statusSummary={
                  hubStatus.byAssistantKey.get(assistantThreadKey(pinned.assistant)) ??
                  EMPTY_GROUP_STATUS
                }
                selected={
                  !showDesktopDelegatedMain && pinned.assistant.id === selectedAssistant?.id
                }
                onOpen={() => openGroup(pinned)}
              />
            ) : null}

            {/* Active delegated tasks inline section (when not searching / filtered) */}
            {!hasQuery && !showDelegated && activeDelegatedTasks.length > 0 ? (
              <div className="mt-3">
                <div className="flex h-6 items-center justify-between px-2 text-xs font-medium text-muted-foreground">
                  <span>{t("Delegated tasks")}</span>
                  <span className="glimmer-num">{activeDelegatedTasks.length}</span>
                </div>
                <div className="space-y-0.5">
                  {activeDelegatedTasks.map(({ thread, assistant }) => (
                    <SidebarDelegatedTaskRow
                      key={assistantThreadKey(thread)}
                      thread={thread}
                      assistant={assistant}
                      localVisit={localVisitsByKey[assistantThreadKey(thread)]}
                    />
                  ))}
                </div>
              </div>
            ) : null}

            {/* Specialist assistants section */}
            {rows.length > 0 ? (
              <div className="mt-3">
                {!hasQuery && !showDelegated ? (
                  <div className="flex h-6 items-center justify-between px-2 text-xs font-medium text-muted-foreground">
                    <span>{t("Specialist presets")}</span>
                    <span className="glimmer-num">{rows.length}</span>
                  </div>
                ) : null}
                <div className="space-y-0.5">
                  {rows.map((group) => (
                    <AssistantRow
                      key={group.assistant.id}
                      group={group}
                      statusSummary={
                        hubStatus.byAssistantKey.get(assistantThreadKey(group.assistant)) ??
                        EMPTY_GROUP_STATUS
                      }
                      selected={
                        !showDesktopDelegatedMain && group.assistant.id === selectedAssistant?.id
                      }
                      onOpen={() => openGroup(group)}
                    />
                  ))}
                </div>
              </div>
            ) : null}

            {/* Delegated task rows when searching or on narrow mobile delegated view */}
            {(hasQuery || (showDelegated && singlePane)) && results.tasks.length > 0 ? (
              <div className="mt-3">
                {hasQuery ? (
                  <div className="flex h-6 items-center justify-between px-2 text-xs font-medium text-muted-foreground">
                    <span>{t("Delegated tasks")}</span>
                    <span className="glimmer-num">{results.tasks.length}</span>
                  </div>
                ) : null}
                <div className="space-y-0.5">
                  {results.tasks.map(({ thread, assistant }) => (
                    <SidebarDelegatedTaskRow
                      key={assistantThreadKey(thread)}
                      thread={thread}
                      assistant={assistant}
                      localVisit={localVisitsByKey[assistantThreadKey(thread)]}
                    />
                  ))}
                </div>
              </div>
            ) : null}

            <TaskFamilyState
              roots={taskRoots}
              showStatus={!hidden && (showDelegated || hasQuery)}
              empty={showDelegated && !hasQuery && results.tasks.length === 0}
            />

            {hasQuery && results.assistants.length === 0 && results.tasks.length === 0 ? (
              <p className="px-3 py-6 text-center text-xs text-muted-foreground">
                {t("No matching assistants or tasks")}
              </p>
            ) : !showDelegated && !hasQuery && groups.length === 0 ? (
              <div className="flex flex-col gap-2 px-2 py-5">
                <div className="px-1 text-center">
                  <p className="text-sm font-medium text-foreground">{t("No assistants yet")}</p>
                  {canCreate ? (
                    <p className="mt-1 text-xs text-pretty text-muted-foreground">
                      {t("Choose a preset assistant to get started.")}
                    </p>
                  ) : null}
                </div>
                <div className="flex flex-col gap-0.5">
                  {presetRows(["butler", ...SPECIALIST_PRESETS])}
                </div>
              </div>
            ) : null}
          </div>

          <div
            data-slot="assistant-shortcuts"
            className="pb-safe flex shrink-0 flex-wrap items-center gap-x-1 border-t border-(--glimmer-line) px-2 py-1.5 lg:pb-1.5"
          >
            <Link to="/rooms" className={ASSISTANT_SHORTCUT_CLASS}>
              <MessagesSquareIcon className="size-3.5 shrink-0" aria-hidden />
              {t("Group chat rooms")}
              {activeRoomCount > 0 ? (
                <span className="tabular-nums text-(--glimmer-lamp-text)">
                  <span className="sr-only">{t("Active rooms")}</span>
                  {activeRoomCount}
                </span>
              ) : null}
            </Link>
            {supported && groups.length > 0 ? (
              <Popover open={presetsOpen && !hidden} onOpenChange={setPresetsOpen}>
                <PopoverTrigger
                  render={
                    <button
                      type="button"
                      aria-label={t("Add specialist")}
                      className={cn(
                        "inline-flex h-7.5 min-w-0 cursor-pointer items-center gap-2 rounded-lg px-2 text-stardust-body font-medium text-muted-foreground outline-none transition-colors duration-(--motion-hover) hover:bg-(--glimmer-hover) hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                        presetsOpen && "bg-(--glimmer-pick-desk) text-foreground",
                      )}
                    />
                  }
                >
                  <PlusIcon className="size-4 shrink-0" aria-hidden />
                  <span className="truncate">{t("Add specialist")}</span>
                </PopoverTrigger>
                <PopoverPopup side="top" align="start" width="sm" padding="compact" sideOffset={8}>
                  <div className="space-y-1">
                    <div className="px-2 py-1 text-xs font-medium text-muted-foreground">
                      {availablePresetCount > 0 ? t("Add specialist") : t("All specialists added")}
                    </div>
                    <div className="flex flex-col gap-0.5">{presetRows(SPECIALIST_PRESETS)}</div>
                  </div>
                </PopoverPopup>
              </Popover>
            ) : null}

            <button
              type="button"
              onClick={() => setShowDelegated((current) => !current)}
              aria-pressed={showDelegated}
              className={cn(
                ASSISTANT_SHORTCUT_CLASS,
                "cursor-pointer",
                showDelegated
                  ? "bg-(--glimmer-pick-desk) text-foreground"
                  : "text-muted-foreground hover:bg-(--glimmer-hover) hover:text-foreground",
              )}
            >
              <ListTodoIcon className="size-3.5 shrink-0" aria-hidden />
              <span>{t("Delegated tasks")}</span>
              {hubStatus.delegatedCount > 0 ? (
                <span className="glimmer-num text-xs text-muted-foreground">
                  {hubStatus.delegatedCount}
                </span>
              ) : null}
              {delegatedAlertTone ? (
                <span
                  aria-hidden
                  className={cn(
                    "shrink-0",
                    delegatedAlertTone === "warning"
                      ? GLIMMER_INV_DOT_CLASS
                      : delegatedAlertTone === "error"
                        ? "size-1.5 rounded-full bg-(--glimmer-bad)"
                        : delegatedAlertTone === "running"
                          ? "glimmer-lamp-sm"
                          : "size-1.5 rounded-full bg-foreground",
                  )}
                />
              ) : null}
            </button>
          </div>
        </aside>

        {/* Right main workspace: frameless conversation or delegated task stream */}
        <div
          className={cn(
            "min-h-0 min-w-0 flex-1 flex-col bg-transparent",
            selected || showDesktopDelegatedMain ? "flex" : "hidden lg:flex",
          )}
        >
          {showDesktopDelegatedMain ? (
            <section className="flex min-h-0 min-w-0 flex-1 flex-col bg-transparent">
              <header
                data-assistant-delegated-header=""
                className={cn(
                  "relative z-20 flex h-[var(--workspace-topbar-height)] min-h-[var(--workspace-topbar-height)] max-h-[var(--workspace-topbar-height)] shrink-0 items-center justify-between gap-2 border-b border-(--glimmer-line) px-7",
                  isElectron && !hidden && "drag-region",
                  isElectron && "wco:pr-(--workspace-native-controls-inset)",
                )}
              >
                <div className="flex h-full min-w-0 items-center gap-2 [-webkit-app-region:no-drag]">
                  <h2 className="truncate text-sm leading-5 font-semibold text-foreground">
                    {t("Delegated tasks")}
                  </h2>
                  <span className="glimmer-num text-xs text-muted-foreground">
                    {allDelegatedTasks.length}
                  </span>
                </div>
              </header>
              <div className="min-h-0 flex-1 overflow-y-auto px-7 py-5 scrollbar-gutter-both">
                <div className="mx-auto w-full max-w-[736px]">
                  {allDelegatedTasks.length > 0 ? (
                    allDelegatedTasks.map(({ thread, assistant }) => (
                      <DelegatedTaskFeedRow
                        key={assistantThreadKey(thread)}
                        thread={thread}
                        assistant={assistant}
                        localVisit={localVisitsByKey[assistantThreadKey(thread)]}
                      />
                    ))
                  ) : (
                    <p className="py-12 text-center text-sm text-muted-foreground">
                      {t("No delegated tasks yet")}
                    </p>
                  )}
                </div>
              </div>
            </section>
          ) : selected && selectedAssistant ? (
            <AssistantConversation
              key={assistantThreadKey(selectedAssistant)}
              assistant={selectedAssistant}
              history={selected.history}
              selectedId={search.conversation}
              isDefault={selectedAssistant.id === butler?.assistant.id}
              supported={supported}
              situationThreads={
                selectedAssistant.assistantProfile?.kind === "butler"
                  ? threads.filter(({ environmentId }) =>
                      readableOnlineEnvironments.has(environmentId),
                    )
                  : undefined
              }
              canOperate={canEdit}
              onBack={
                singlePane
                  ? () =>
                      void navigate({
                        to: "/bots",
                        search: { host: environmentId ?? undefined },
                      })
                  : undefined
              }
              onSelect={(id) => {
                const location = router.state.location;
                if (
                  location.pathname !== "/bots" ||
                  (location.search.host ?? initialEnvironmentId) !== selectedAssistant.environmentId
                )
                  return;
                if (
                  location.search.assistant !== search.assistant ||
                  location.search.conversation !== search.conversation
                )
                  return;
                void navigate({
                  to: "/bots",
                  search: {
                    host: selectedAssistant.environmentId,
                    assistant: selectedAssistant.id,
                    conversation: id,
                  },
                });
              }}
            />
          ) : (
            <p className="m-auto px-6 text-center text-sm text-muted-foreground">
              {t("Choose an assistant to open its conversation")}
            </p>
          )}
        </div>
      </div>

      {!hidden && search.create && environmentId && canCreate && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) closeCreate();
          }}
        >
          <DialogPopup>
            <DialogHeader>
              <DialogTitle>{t("New assistant")}</DialogTitle>
            </DialogHeader>
            <AssistantProfileForm
              key={environmentId}
              environmentId={environmentId}
              canCreateButler={!butler}
              canSave={canCreate}
              onClose={closeCreate}
              onSave={async (draft) => {
                const ref = await createAssistant(environmentId, draft);
                if (ref) goToAssistant(ref);
              }}
            />
          </DialogPopup>
        </Dialog>
      )}
    </SidebarInset>
  );
}, areAssistantHubContentPropsEqual);

export function AssistantHubPage() {
  const keepAliveHidden = use(KeepAliveHiddenContext);
  const rawRouteSearch = useLocation({
    select: (location) => (location.pathname === "/bots" ? location.search : null),
  });
  const [rememberedSearch, setRememberedSearch] = useState<AssistantSearch>(() =>
    readAssistantSearch(rawRouteSearch),
  );
  const liveSearch = rawRouteSearch !== null ? readAssistantSearch(rawRouteSearch) : null;
  if (
    liveSearch !== null &&
    (liveSearch.host !== rememberedSearch.host ||
      liveSearch.assistant !== rememberedSearch.assistant ||
      liveSearch.conversation !== rememberedSearch.conversation ||
      liveSearch.create !== rememberedSearch.create)
  ) {
    setRememberedSearch(liveSearch);
  }
  const search = liveSearch ?? rememberedSearch;
  const threads = useThreadShells();
  const localVisitsByKey = useUiStateStore((state) => state.threadLastVisitedAtById);

  return (
    <AssistantHubContent
      hidden={keepAliveHidden}
      search={search}
      threads={threads}
      localVisitsByKey={localVisitsByKey}
    />
  );
}
