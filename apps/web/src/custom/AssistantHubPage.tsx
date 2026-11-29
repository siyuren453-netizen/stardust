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
  type AssistantProfile,
  type ModelSelection,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import type { TimestampFormat } from "@t3tools/contracts/settings";
import { Link, useNavigate, useRouter, useSearch } from "@tanstack/react-router";
import type { AtomRegistry } from "effect/reactivity";
import {
  ArrowLeftIcon,
  CheckIcon,
  LayoutGridIcon,
  ListTodoIcon,
  PlusIcon,
  SearchIcon,
  XIcon,
} from "lucide-react";
import { use, useEffect, useRef, useState, useSyncExternalStore } from "react";

import { useOpenThreadFamily } from "../components/ThreadRouteView";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Dialog, DialogHeader, DialogPopup, DialogTitle } from "../components/ui/dialog";
import { Input } from "../components/ui/input";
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
import { useStableCallback } from "../hooks/useStableCallback";
import { cn, newThreadId } from "../lib/utils";
import { useThreadShells } from "../state/entities";
import {
  useConnectedEnvironmentIds,
  useEnvironment,
  useEnvironments,
  usePrimaryEnvironmentId,
} from "../state/environments";
import { useEnvironmentScope } from "../state/session";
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
import { useAssistantLocale, useAssistantText } from "./i18n/assistantText";
import { useOverviewText } from "./i18n/overviewText";
import { classifyPanoramicThreadStatus } from "./panoramicDashboard.logic";

const EMPTY_TASK_ROOTS: ReadonlyArray<ScopedThreadRef> = Object.freeze([]);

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
    return (
      <span
        className="size-2 shrink-0 rounded-full bg-warning"
        role="img"
        aria-label={t("Waiting")}
      />
    );
  }
  if (statusSummary.errorCount > 0) {
    return (
      <span
        className="size-2 shrink-0 rounded-full bg-destructive"
        role="img"
        aria-label={t("Error")}
      />
    );
  }
  if (statusSummary.runningCount > 0) {
    return (
      <span
        className="size-2 shrink-0 rounded-full bg-success"
        role="img"
        aria-label={t("Running")}
      />
    );
  }
  if (statusSummary.unreadCount > 0) {
    if (!showUnreadCount) {
      return (
        <span
          className="size-2 shrink-0 rounded-full bg-primary"
          role="img"
          aria-label={t("{count} unread", { count: String(statusSummary.unreadCount) })}
        />
      );
    }
    const label = statusSummary.unreadCount > 99 ? "99+" : String(statusSummary.unreadCount);
    return (
      <span
        className="inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-primary px-1 text-3xs font-semibold leading-none tabular-nums text-primary-foreground"
        aria-label={t("{count} unread", { count: String(statusSummary.unreadCount) })}
      >
        {label}
      </span>
    );
  }
  return null;
}

function PinnedButlerTile({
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
  const tileRef = useRef<HTMLButtonElement | null>(null);
  const { assistant } = group;
  return (
    <div className="flex justify-center pt-1 pb-3">
      <button
        ref={tileRef}
        type="button"
        onClick={onOpen}
        onPointerMove={(event) =>
          updateBotGazeFromPointer(tileRef.current, event.clientX, event.clientY)
        }
        onPointerLeave={() => clearBotGaze(tileRef.current)}
        aria-current={selected ? "true" : undefined}
        className={cn(
          "group/assistant-card assistant-hub-enter relative flex w-[94px] cursor-pointer flex-col items-center gap-2 rounded-2xl px-2.5 py-3 text-center outline-none transition-[background-color,box-shadow] duration-150 ease-out focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring motion-reduce:animate-none motion-reduce:transition-none",
          selected
            ? "bg-accent/85 ring-1 ring-border/75 dark:bg-card/90 dark:ring-border/60"
            : "bg-card/65 ring-1 ring-border/40 hover:bg-accent/55 dark:bg-card/45 dark:hover:bg-accent/45",
        )}
      >
        <span className="pointer-events-none absolute top-2 right-2">
          <StatusMicroIndicator statusSummary={statusSummary} showUnreadCount={false} />
        </span>
        <AssistantAvatar
          preset="butler"
          seed={assistant.id}
          size="lg"
          mood={statusSummary.mood}
          hideStatusDot
        />
        <span className="w-full truncate text-xs font-medium leading-tight text-foreground">
          {assistant.title}
        </span>
      </button>
    </div>
  );
}

function AssistantRow({
  group,
  statusSummary,
  selected,
  onOpen,
  index,
}: {
  group: AssistantGroup;
  statusSummary: AssistantGroupStatusSummary;
  selected: boolean;
  onOpen: () => void;
  index: number;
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
      style={{ animationDelay: `${Math.min(index, 7) * 24}ms` }}
      className={cn(
        "group/assistant-card assistant-hub-enter relative flex w-full cursor-pointer items-center gap-3 rounded-xl px-2.5 py-2.5 text-start outline-none transition-colors duration-150 ease-out focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring motion-reduce:animate-none motion-reduce:transition-none",
        selected
          ? "bg-accent/80 text-foreground dark:bg-accent/65"
          : "bg-transparent hover:bg-accent/45",
      )}
    >
      <AssistantAvatar
        preset={butler ? "butler" : assistant.assistantProfile?.preset}
        seed={assistant.id}
        size="md"
        mood={statusSummary.mood}
        hideStatusDot
      />
      <span className="min-w-0 flex-1 space-y-0.5">
        <span className="flex items-center gap-1.5">
          <span className="min-w-0 truncate text-stardust-body font-medium leading-snug tracking-tight text-foreground">
            {assistant.title}
          </span>
          {butler ? (
            <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-3xs font-medium leading-none text-muted-foreground">
              {t("Primary")}
            </span>
          ) : null}
          <span className="ml-auto flex shrink-0 items-center gap-1.5">
            <StatusMicroIndicator statusSummary={statusSummary} />
            {dateLabel ? (
              <time
                dateTime={latestActivityAt}
                className="text-2xs tabular-nums text-muted-foreground/65"
              >
                {dateLabel}
              </time>
            ) : null}
          </span>
        </span>
        <span className="block truncate text-xs leading-snug text-muted-foreground/75">
          {subtitle ?? "\u00A0"}
        </span>
      </span>
    </button>
  );
}

function DelegatedTaskRow({
  thread,
  assistant,
  localVisit,
  index,
}: {
  thread: EnvironmentThreadShell;
  assistant: EnvironmentThreadShell;
  localVisit?: string | undefined;
  index: number;
}) {
  const { t } = useOverviewText();
  const assistantText = useAssistantText();
  const status = classifyPanoramicThreadStatus(thread);
  if (status === null) return null;
  const unread = hasUnreadDelegatedTask(thread, localVisit);
  const variant = {
    running: "info",
    needs_you: "warning",
    error: "error",
    done: "secondary",
  } as const;
  return (
    <Link
      to="/$environmentId/$threadId"
      params={buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id))}
      onClick={() => {
        useUiStateStore
          .getState()
          .markThreadVisited(assistantThreadKey(thread), new Date().toISOString());
      }}
      style={{ animationDelay: `${Math.min(index, 7) * 24}ms` }}
      className="assistant-hub-enter flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-start outline-none transition-colors duration-150 ease-out hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring motion-reduce:animate-none motion-reduce:transition-none"
    >
      <ListTodoIcon className="size-3.5 shrink-0 text-muted-foreground/80" aria-hidden />
      <span className="min-w-0 flex-1 space-y-0.5">
        <span className="flex items-center gap-1.5">
          <span className="truncate text-xs font-medium leading-snug text-foreground">
            {thread.title}
          </span>
          {unread ? (
            <span
              className="size-1.5 shrink-0 rounded-full bg-primary"
              role="img"
              aria-label={assistantText("Unread")}
            />
          ) : null}
        </span>
        <span className="block truncate text-2xs text-muted-foreground/75">{assistant.title}</span>
      </span>
      <Badge size="sm" variant={variant[status.column]}>
        {t(status.labelKey)}
      </Badge>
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
  preset: (typeof SPECIALIST_PRESETS)[number];
  name: string;
  role: string;
  added: boolean;
  disabled: boolean;
  onAdd: (preset: (typeof SPECIALIST_PRESETS)[number]) => void;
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
        "group/preset flex w-full min-w-0 items-center gap-2.5 rounded-xl px-2 py-2 text-start outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        disabled
          ? "cursor-default text-muted-foreground/55 opacity-60"
          : "cursor-pointer text-foreground/90 hover:bg-accent/60 hover:text-foreground",
      )}
    >
      <AssistantAvatar preset={preset} size="sm" hideStatusDot />
      <span className="min-w-0 flex-1 space-y-0.5">
        <span className="block truncate text-xs font-medium leading-tight">{name}</span>
        <span className="block truncate text-2xs leading-tight text-muted-foreground/75">
          {role}
        </span>
      </span>
      {added ? (
        <>
          <CheckIcon className="size-3.5 shrink-0 text-success-foreground" aria-hidden />
          <span className="sr-only">{t("Added")}</span>
        </>
      ) : (
        <PlusIcon
          className="size-3.5 shrink-0 text-muted-foreground/55 transition-colors duration-150 group-hover/preset:text-foreground"
          aria-hidden
        />
      )}
    </button>
  );
}

export function AssistantHubPage() {
  const t = useAssistantText();
  const locale = useAssistantLocale();
  const singlePane = useMediaQuery("max-lg");
  const navigate = useNavigate();
  const router = useRouter();
  const search = useSearch({ from: "/_chat/bots" });
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const connected = useConnectedEnvironmentIds();
  const { environments } = useEnvironments();
  const initialEnvironmentId = primaryEnvironmentId ?? connected[0] ?? null;
  const environmentId = search.host ? EnvironmentId.make(search.host) : initialEnvironmentId;
  const environment = useEnvironment(environmentId);
  const shellStatus = useEnvironmentShellStatus(environmentId);
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const supported =
    environment?.serverConfig?.environment.capabilities.assistantConversations === true;
  const { openScratchProject, scratchWorkspaceRootFor } = useScratchProject();
  const canCreate =
    canOperate &&
    environment?.serverConfig?.environment.capabilities.assistants === true &&
    scratchWorkspaceRootFor(environmentId) !== null;
  const canEdit = canOperate && environment?.connection.phase === "connected";
  const { defaultModel, runtimeMode } = useAssistantModels(environmentId);
  const hasDefaultModel = defaultModel !== undefined;
  const create = useOrchestrationCommand(threadEnvironment.create, { reportFailure: false });
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [showDelegated, setShowDelegated] = useState(false);
  const [presetsOpen, setPresetsOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const quickAdding = useRef(false);
  const attemptedButlers = useRef(new Set<EnvironmentId>());
  const threads = useThreadShells();
  const localVisitsByKey = useUiStateStore((state) => state.threadLastVisitedAtById);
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
  const selectedRef = selectedAssistant
    ? scopeThreadRef(selectedAssistant.environmentId, selectedAssistant.id)
    : null;
  useOpenThreadFamily(selectedRef, true);
  const activeFilter = showDelegated && !query.trim() ? "Delegated tasks" : "All";
  const results = filterAssistantHub({ threads, groups, filter: activeFilter, query });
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
    reportFailure = true,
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
    if (reportFailure)
      toastManager.add({
        type: "error",
        title: failureTitle,
        description: String(squashAtomCommandFailure(result)),
      });
    return null;
  };

  const ensureButler = useStableCallback((target: EnvironmentId) => {
    if (attemptedButlers.current.has(target) || !defaultModel) return;
    attemptedButlers.current.add(target);
    void createAssistant(
      target,
      { ...createAssistantPreset("butler", locale), model: defaultModel.selection },
      false,
    );
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- provisions the default assistant only after the server shell confirms there is no existing butler
  useEffect(() => {
    if (
      environmentId &&
      canRead &&
      canCreate &&
      supported &&
      shellStatus === "live" &&
      hasDefaultModel &&
      !butler
    ) {
      ensureButler(environmentId);
    }
  }, [
    environmentId,
    canRead,
    canCreate,
    supported,
    shellStatus,
    hasDefaultModel,
    butler,
    ensureButler,
  ]);

  const goToAssistant = (ref: ScopedThreadRef) => {
    const location = router.state.location;
    if (
      location.pathname !== "/bots" ||
      (location.search.host ?? initialEnvironmentId) !== ref.environmentId
    )
      return;
    void navigate({
      to: "/bots",
      search: { host: ref.environmentId, assistant: ref.threadId },
      replace: search.create === true,
    });
  };
  const quickAdd = async (preset: (typeof SPECIALIST_PRESETS)[number]) => {
    if (
      !environmentId ||
      !defaultModel ||
      !canCreate ||
      !supported ||
      quickAdding.current ||
      installed.has(preset)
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
  const closeCreate = () => {
    void navigate({
      to: "/bots",
      search: (previous) => ({ ...previous, create: undefined }),
      replace: true,
    });
  };
  const openGroup = (group: AssistantGroup) => {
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

  return (
    <SidebarInset className="h-svh min-w-0 overflow-hidden md:h-dvh">
      <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
        <aside
          className={cn(
            "flex min-h-0 w-full shrink-0 flex-col bg-muted/20 dark:bg-sidebar/30 lg:flex lg:w-[252px] lg:border-r lg:border-border/45 xl:w-[264px]",
            selectedRef !== null && "hidden",
          )}
        >
          <div
            className={cn(
              "flex h-12 shrink-0 items-center justify-between gap-2 px-3",
              isElectron && "drag-region",
              COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS,
            )}
          >
            <div className="flex min-w-0 items-center gap-1.5 [-webkit-app-region:no-drag]">
              {environments.length > 1 ? (
                <div className="min-w-0 max-w-32 [&_[data-slot=select-trigger]]:max-w-full">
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
                <span className="truncate ps-1 text-xs font-medium text-muted-foreground/80">
                  {t("Assistant")}
                </span>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-1.5 [-webkit-app-region:no-drag]">
              <SharedTooltipTrigger
                label={searching ? t("Close search") : t("Search assistants and tasks")}
                render={
                  <Button
                    size="icon-sm-pill"
                    variant={searching ? "secondary" : "outline"}
                    aria-label={searching ? t("Close search") : t("Search assistants and tasks")}
                    aria-expanded={searching}
                    onClick={() => {
                      const next = !searching;
                      setSearching(next);
                      if (!next) setQuery("");
                    }}
                  />
                }
              >
                {searching ? <XIcon /> : <SearchIcon />}
              </SharedTooltipTrigger>
              <SharedTooltipTrigger
                label={t("New assistant")}
                render={
                  <Button
                    size="icon-sm-pill"
                    variant="outline"
                    disabled={!canCreate}
                    aria-label={t("New assistant")}
                    onClick={() =>
                      void navigate({ to: "/bots", search: { ...search, create: true } })
                    }
                  />
                }
              >
                <PlusIcon />
              </SharedTooltipTrigger>
            </div>
          </div>

          {searching ? (
            <div className="assistant-hub-enter shrink-0 px-3 pb-2 motion-reduce:animate-none">
              <Input
                type="search"
                size="sm"
                autoFocus
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    setSearching(false);
                    setQuery("");
                  }
                }}
                placeholder={t("Search assistants and tasks")}
                aria-label={t("Search assistants and tasks")}
              />
            </div>
          ) : null}

          {showDelegated && !hasQuery ? (
            <div className="flex shrink-0 items-center justify-between gap-2 px-3 pb-1.5">
              <button
                type="button"
                onClick={() => setShowDelegated(false)}
                className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1 py-0.5 text-xs font-medium text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                <ArrowLeftIcon className="size-3.5" aria-hidden />
                <span>{t("Delegated tasks")}</span>
              </button>
              <span className="text-2xs tabular-nums text-muted-foreground/70">
                {results.tasks.length}
              </span>
            </div>
          ) : null}

          <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
            {pinned ? (
              <PinnedButlerTile
                group={pinned}
                statusSummary={
                  hubStatus.byAssistantKey.get(assistantThreadKey(pinned.assistant)) ??
                  EMPTY_GROUP_STATUS
                }
                selected={pinned.assistant.id === selectedAssistant?.id}
                onOpen={() => openGroup(pinned)}
              />
            ) : null}

            <div className="space-y-0.5">
              {rows.map((group, index) => (
                <AssistantRow
                  key={group.assistant.id}
                  group={group}
                  statusSummary={
                    hubStatus.byAssistantKey.get(assistantThreadKey(group.assistant)) ??
                    EMPTY_GROUP_STATUS
                  }
                  index={index}
                  selected={group.assistant.id === selectedAssistant?.id}
                  onOpen={() => openGroup(group)}
                />
              ))}
              {(showDelegated || hasQuery) &&
                results.tasks.map(({ thread, assistant }, index) => (
                  <DelegatedTaskRow
                    key={assistantThreadKey(thread)}
                    thread={thread}
                    assistant={assistant}
                    localVisit={localVisitsByKey[assistantThreadKey(thread)]}
                    index={index + rows.length}
                  />
                ))}
            </div>

            <TaskFamilyState
              roots={taskRoots}
              showStatus={showDelegated || hasQuery}
              empty={showDelegated && !hasQuery && results.tasks.length === 0}
            />

            {hasQuery && results.assistants.length === 0 && results.tasks.length === 0 ? (
              <p className="px-3 py-6 text-center text-xs text-muted-foreground">
                {t("No matching assistants or tasks")}
              </p>
            ) : !showDelegated && !hasQuery && groups.length === 0 ? (
              <p className="px-3 py-6 text-center text-xs text-muted-foreground">
                {t("No assistants yet")}
              </p>
            ) : null}
          </div>

          <div className="pb-safe flex shrink-0 items-center justify-between gap-1.5 border-t border-border/45 px-2.5 py-2 lg:pb-2">
            <button
              type="button"
              onClick={() => setShowDelegated((current) => !current)}
              aria-pressed={showDelegated}
              className={cn(
                "inline-flex min-w-0 cursor-pointer items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                showDelegated
                  ? "bg-accent/80 text-foreground"
                  : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
              )}
            >
              <ListTodoIcon className="size-3.5 shrink-0" aria-hidden />
              <span className="truncate">{t("Delegated tasks")}</span>
              {hubStatus.delegatedCount > 0 ? (
                <span className="shrink-0 text-2xs tabular-nums text-muted-foreground/80">
                  {hubStatus.delegatedCount}
                </span>
              ) : null}
              {delegatedAlertTone ? (
                <span
                  aria-hidden
                  className={cn(
                    "size-1.5 shrink-0 rounded-full",
                    delegatedAlertTone === "warning"
                      ? "bg-warning"
                      : delegatedAlertTone === "error"
                        ? "bg-destructive"
                        : delegatedAlertTone === "running"
                          ? "bg-success"
                          : "bg-primary",
                  )}
                />
              ) : null}
            </button>

            {supported ? (
              <Popover open={presetsOpen} onOpenChange={setPresetsOpen}>
                <PopoverTrigger
                  render={
                    <button
                      type="button"
                      aria-label={t("Quick-add specialist assistants")}
                      className={cn(
                        "inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg px-2 py-1.5 text-xs text-muted-foreground outline-none transition-colors duration-150 hover:bg-accent/50 hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                        presetsOpen && "bg-accent/80 text-foreground",
                      )}
                    />
                  }
                >
                  <LayoutGridIcon className="size-3.5 shrink-0" aria-hidden />
                  {availablePresetCount > 0 ? (
                    <span className="text-2xs font-medium">{t("Add specialist")}</span>
                  ) : null}
                </PopoverTrigger>
                <PopoverPopup side="top" align="end" width="sm" padding="compact" sideOffset={8}>
                  <div className="space-y-1">
                    <div className="px-2 py-1 text-2xs font-medium text-muted-foreground">
                      {availablePresetCount > 0
                        ? t("Quick-add specialist assistants")
                        : t("All specialists added")}
                    </div>
                    <div className="flex flex-col gap-0.5">
                      {SPECIALIST_PRESETS.map((preset) => {
                        const { name, profile } = createAssistantPreset(preset, locale);
                        const added = installed.has(preset);
                        const disabled = added || !canCreate || !defaultModel || creating;
                        return (
                          <QuickAddPresetRow
                            key={preset}
                            preset={preset}
                            name={name}
                            role={profile.role}
                            added={added}
                            disabled={disabled}
                            onAdd={(selectedPreset) => void quickAdd(selectedPreset)}
                          />
                        );
                      })}
                    </div>
                  </div>
                </PopoverPopup>
              </Popover>
            ) : null}
          </div>
        </aside>

        <div
          className={cn(
            "min-h-0 min-w-0 flex-1 flex-col bg-background",
            selected ? "flex" : "hidden lg:flex",
          )}
        >
          {selected && selectedAssistant ? (
            <AssistantConversation
              key={assistantThreadKey(selectedAssistant)}
              assistant={selectedAssistant}
              history={selected.history}
              selectedId={search.conversation}
              isDefault={selectedAssistant.id === butler?.assistant.id}
              supported={supported}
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

      {search.create && environmentId && canCreate && (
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
}
