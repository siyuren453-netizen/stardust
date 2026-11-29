import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  EnvironmentId,
  type AssistantPreset,
  type AssistantProfile,
  type ModelSelection,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { Link, useNavigate, useRouter, useSearch } from "@tanstack/react-router";
import { useAtomValue } from "@effect/atom-react";
import { threadFamilyRead } from "@t3tools/client-runtime/state/threads";
import { Atom } from "effect/reactivity";
import {
  ArrowLeftIcon,
  CheckIcon,
  ChevronRightIcon,
  ListTodoIcon,
  PlusIcon,
  SearchIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { useOpenThreadFamily } from "../components/ThreadRouteView";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Dialog, DialogHeader, DialogPopup, DialogTitle } from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { SidebarInset } from "../components/ui/sidebar";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { Toggle, ToggleGroup } from "../components/ui/toggle-group";
import { toastManager } from "../components/ui/toast";
import { isElectron } from "../env";
import { useIsMobile, useMediaQuery } from "../hooks/useMediaQuery";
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
import { AssistantAvatar, clearBotGaze, updateBotGazeFromPointer } from "./AssistantAvatar";
import { AssistantConversation } from "./AssistantConversation";
import { AssistantProfileForm, useAssistantModels } from "./AssistantSettingsDialog";
import {
  ASSISTANT_FILTERS,
  SPECIALIST_PRESETS,
  assistantThreadKey,
  buildAssistantGroups,
  collectAssistantFamilyRoots,
  createAssistantPreset,
  filterAssistantHub,
  hasUnreadDelegatedTask,
  latestAssistantReplyPreview,
  summarizeAssistantHubStatus,
  type AssistantFilter,
  type AssistantGroupStatusSummary,
} from "./assistantHub.logic";
import { useAssistantLocale, useAssistantText } from "./i18n/assistantText";
import { useOverviewText } from "./i18n/overviewText";
import { classifyPanoramicThreadStatus } from "./panoramicDashboard.logic";

const taskFamilyStatusAtom = Atom.family((key: string) =>
  Atom.make((get) => {
    const roots = JSON.parse(key) as ScopedThreadRef[];
    const statuses = roots.map(({ environmentId, threadId }) =>
      threadFamilyRead(get(threadFamilies.familyAtom(environmentId, threadId))),
    );
    return statuses.includes("pending")
      ? "pending"
      : statuses.includes("failed")
        ? "failed"
        : "settled";
  }),
);

function MountedTaskFamily({ root }: { root: ScopedThreadRef }) {
  useOpenThreadFamily(root, true);
  return null;
}

function TaskFamilyState({
  roots,
  empty,
  showStatus,
}: {
  roots: ScopedThreadRef[];
  empty: boolean;
  showStatus: boolean;
}) {
  const t = useAssistantText();
  const status = useAtomValue(taskFamilyStatusAtom(JSON.stringify(roots)));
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
        <p className="px-3 py-3 text-sm text-muted-foreground" role="status">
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
  const rowRef = useRef<HTMLButtonElement | null>(null);
  const { assistant, history, latestActivityAt } = group;
  const timestampFormat = useEnvironmentSettings(
    assistant.environmentId,
    (settings) => settings.timestampFormat,
  );
  const butler = assistant.assistantProfile?.kind === "butler";
  const latestReply = latestAssistantReplyPreview(history);
  const subtitle = latestReply ?? assistant.assistantProfile?.role ?? null;
  const mood = statusSummary.mood;
  const unreadLabel = statusSummary.unreadCount > 99 ? "99+" : String(statusSummary.unreadCount);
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
      style={{ animationDelay: `${Math.min(index, 7) * 30}ms` }}
      className={cn(
        "group/assistant-card assistant-hub-enter relative flex w-full cursor-pointer items-center gap-3 rounded-xl px-2.5 py-2 text-start outline-none transition-colors duration-150 ease-out focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring motion-reduce:animate-none motion-reduce:transition-none",
        selected
          ? "bg-accent/85 text-foreground dark:bg-accent/70"
          : "bg-transparent hover:bg-accent/45",
      )}
    >
      {selected ? (
        <span
          aria-hidden
          className="pointer-events-none absolute inset-y-2.5 start-0 w-0.5 rounded-full bg-primary"
        />
      ) : null}
      <AssistantAvatar
        preset={butler ? "butler" : assistant.assistantProfile?.preset}
        seed={assistant.id}
        mood={mood}
      />
      <span className="min-w-0 flex-1 space-y-0.5">
        <span className="flex items-center justify-between gap-2">
          <span className="truncate text-stardust-body font-medium leading-snug tracking-tight text-foreground">
            {assistant.title}
          </span>
          <span className="flex shrink-0 items-center gap-1.5 text-2xs tabular-nums text-muted-foreground/70">
            {statusSummary.waitingCount > 0 ? (
              <Badge size="sm" variant="warning">
                {statusSummary.waitingCount > 1
                  ? t("{count} waiting", { count: String(statusSummary.waitingCount) })
                  : t("Waiting")}
              </Badge>
            ) : statusSummary.errorCount > 0 ? (
              <Badge size="sm" variant="error">
                {statusSummary.errorCount > 1
                  ? t("{count} failed", { count: String(statusSummary.errorCount) })
                  : t("Error")}
              </Badge>
            ) : statusSummary.runningCount > 0 ? (
              <Badge size="sm" variant="success">
                <span className="size-1.5 rounded-full bg-success" aria-hidden />
                {statusSummary.runningCount > 1
                  ? t("{count} running", { count: String(statusSummary.runningCount) })
                  : t("Running")}
              </Badge>
            ) : statusSummary.unreadCount > 0 ? (
              <span
                className="inline-flex min-w-4 items-center justify-center rounded-full bg-primary px-1.5 py-0.5 text-2xs font-semibold leading-none text-primary-foreground"
                aria-label={t("{count} unread", { count: String(statusSummary.unreadCount) })}
              >
                {unreadLabel}
              </span>
            ) : null}
            <time dateTime={latestActivityAt}>
              {formatDayAwareTimestamp(latestActivityAt, timestampFormat)}
            </time>
          </span>
        </span>
        {subtitle ? (
          <span className="block truncate text-xs leading-snug text-muted-foreground/80">
            {subtitle}
          </span>
        ) : null}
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
      style={{ animationDelay: `${Math.min(index, 7) * 30}ms` }}
      className="assistant-hub-enter flex items-center gap-2.5 rounded-xl border border-transparent px-3 py-2.5 text-start outline-none transition-[background-color,border-color,box-shadow,transform] duration-150 ease-out hover:-translate-y-px hover:border-border/60 hover:bg-card/85 hover:shadow-2xs focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring active:scale-[0.985] motion-reduce:animate-none motion-reduce:transform-none motion-reduce:transition-colors dark:hover:bg-card/65"
    >
      <ListTodoIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <span className="min-w-0 flex-1 space-y-0.5">
        <span className="flex items-center gap-1.5">
          <span className="truncate text-sm font-medium leading-snug">{thread.title}</span>
          {unread ? (
            <span
              className="size-1.5 shrink-0 rounded-full bg-primary"
              role="img"
              aria-label={assistantText("Unread")}
            />
          ) : null}
        </span>
        <span className="block truncate text-2xs text-muted-foreground">{assistant.title}</span>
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
    <SharedTooltipTrigger
      label={role}
      side="right"
      render={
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
            "group/preset flex h-9 w-full min-w-0 items-center gap-2.5 rounded-xl px-2 text-start outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
            disabled
              ? "cursor-default text-muted-foreground/55 opacity-60"
              : "cursor-pointer text-foreground/85 hover:bg-accent/55 hover:text-foreground",
          )}
        />
      }
    >
      <AssistantAvatar preset={preset} size="sm" />
      <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
        <span className="shrink-0 text-xs font-medium">{name}</span>
        <span className="min-w-0 truncate text-2xs text-muted-foreground/65">{role}</span>
      </span>
      {added ? (
        <>
          <CheckIcon className="size-3.5 shrink-0 text-success-foreground" aria-hidden />
          <span className="sr-only">{t("Added")}</span>
        </>
      ) : (
        <PlusIcon
          className="size-3.5 shrink-0 text-muted-foreground/45 transition-colors duration-150 group-hover/preset:text-foreground"
          aria-hidden
        />
      )}
    </SharedTooltipTrigger>
  );
}

function QuickAddAssistants({
  installed,
  enabled,
  creating,
  onAdd,
}: {
  installed: ReadonlySet<AssistantPreset | undefined>;
  enabled: boolean;
  creating: boolean;
  onAdd: (preset: (typeof SPECIALIST_PRESETS)[number]) => void;
}) {
  const t = useAssistantText();
  const locale = useAssistantLocale();
  const [expanded, setExpanded] = useState(true);
  const availableCount = SPECIALIST_PRESETS.filter((preset) => !installed.has(preset)).length;
  if (availableCount === 0) return null;
  return (
    <section className="mt-3 border-t border-border/50 pt-3">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((current) => !current)}
        className="mb-1 flex w-full cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-start text-2xs font-medium text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <ChevronRightIcon
          aria-hidden
          className={cn(
            "size-3 shrink-0 transition-transform duration-150 ease-out motion-reduce:transition-none",
            expanded && "rotate-90",
          )}
        />
        <span className="min-w-0 flex-1 truncate">{t("Quick-add specialist assistants")}</span>
      </button>
      {expanded ? (
        <div className="flex flex-col gap-0.5">
          {SPECIALIST_PRESETS.map((preset) => {
            const { name, profile } = createAssistantPreset(preset, locale);
            const added = installed.has(preset);
            const disabled = added || !enabled || creating;
            return (
              <QuickAddPresetRow
                key={preset}
                preset={preset}
                name={name}
                role={profile.role}
                added={added}
                disabled={disabled}
                onAdd={onAdd}
              />
            );
          })}
        </div>
      ) : null}
    </section>
  );
}

export function AssistantHubPage() {
  const t = useAssistantText();
  const locale = useAssistantLocale();
  const isMobile = useIsMobile();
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
  const [filter, setFilter] = useState<AssistantFilter>("All");
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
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
  const results = filterAssistantHub({ threads, groups, filter, query });
  const installed = new Set(groups.map(({ assistant }) => assistant.assistantProfile?.preset));
  const taskRoots = collectAssistantFamilyRoots(groups);
  const showPresets = filter !== "Delegated tasks" && !query.trim() && supported;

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
    if (ref) goToAssistant(ref);
  };
  const closeCreate = () => {
    void navigate({
      to: "/bots",
      search: (previous) => ({ ...previous, create: undefined }),
      replace: true,
    });
  };
  const firstAssistant = results.assistants[0];
  const pinned =
    firstAssistant?.assistant.assistantProfile?.kind === "butler" ? firstAssistant : undefined;
  const rows = pinned ? results.assistants.slice(1) : results.assistants;
  const renderAssistantRow = (group: AssistantGroup, index: number) => (
    <AssistantRow
      key={group.assistant.id}
      group={group}
      statusSummary={
        hubStatus.byAssistantKey.get(assistantThreadKey(group.assistant)) ?? EMPTY_GROUP_STATUS
      }
      index={index}
      selected={group.assistant.id === selectedAssistant?.id}
      onOpen={() => {
        const openedThread = group.history[0] ?? group.assistant;
        useUiStateStore
          .getState()
          .markThreadVisited(assistantThreadKey(openedThread), new Date().toISOString());
        void navigate({
          to: "/bots",
          search: { host: group.assistant.environmentId, assistant: group.assistant.id },
        });
      }}
    />
  );

  return (
    <SidebarInset className="h-svh min-w-0 overflow-hidden md:h-dvh">
      <WorkspacePageHeader electron={isElectron} showQuota={!isMobile} className="max-sm:gap-1.5">
        {singlePane && selectedRef && (
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={t("Back to assistants")}
            onClick={() =>
              void navigate({ to: "/bots", search: { host: environmentId ?? undefined } })
            }
          >
            <ArrowLeftIcon />
          </Button>
        )}
        <h1 className="min-w-0 truncate text-sm font-semibold">{t("Assistant messages")}</h1>
        {environments.length > 1 && (
          <div className="min-w-0 max-w-24 sm:max-w-40 [&_[data-slot=select-trigger]]:max-w-full">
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
        )}
        <div className="ml-auto shrink-0">
          <Button
            size="sm"
            disabled={!canCreate}
            onClick={() => void navigate({ to: "/bots", search: { ...search, create: true } })}
          >
            <PlusIcon />
            <span className={selectedRef ? "max-sm:sr-only" : undefined}>{t("New assistant")}</span>
          </Button>
        </div>
      </WorkspacePageHeader>
      <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden border-t border-border/60">
        <div
          className={cn(
            "min-h-0 w-full shrink-0 overflow-auto bg-muted/15 p-3 dark:bg-muted/10 lg:block lg:w-72 lg:border-r lg:border-border/60 xl:w-[21rem]",
            selectedRef !== null && "hidden",
          )}
        >
          <div className="pb-safe lg:pb-0">
            <div className="mb-3 flex items-center justify-between gap-1.5">
              <div className="min-w-0 flex-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                <ToggleGroup
                  value={[filter]}
                  onValueChange={([value]) => {
                    const next = ASSISTANT_FILTERS.find((item) => item === value);
                    if (next) setFilter(next);
                  }}
                  aria-label={t("Assistant messages")}
                >
                  {ASSISTANT_FILTERS.map((item) => (
                    <Toggle key={item} value={item}>
                      {t(item)}
                    </Toggle>
                  ))}
                </ToggleGroup>
              </div>
              <Button
                size="icon-sm"
                variant="ghost-muted"
                aria-label={t("Search assistants and tasks")}
                aria-expanded={searching}
                onClick={() => {
                  setSearching(!searching);
                  if (searching) setQuery("");
                }}
              >
                <SearchIcon />
              </Button>
            </div>
            {searching && (
              <div className="assistant-hub-enter mb-2.5 motion-reduce:animate-none">
                <Input
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={t("Search assistants and tasks")}
                  aria-label={t("Search assistants and tasks")}
                />
              </div>
            )}
            <div className="space-y-0.5">
              {pinned && renderAssistantRow(pinned, 0)}
              {rows.map((group, index) => renderAssistantRow(group, index + (pinned ? 1 : 0)))}
              {results.tasks.map(({ thread, assistant }, index) => (
                <DelegatedTaskRow
                  key={assistantThreadKey(thread)}
                  thread={thread}
                  assistant={assistant}
                  localVisit={localVisitsByKey[assistantThreadKey(thread)]}
                  index={index + results.assistants.length}
                />
              ))}
            </div>
            {showPresets && (
              <QuickAddAssistants
                installed={installed}
                enabled={canCreate && !!defaultModel}
                creating={creating}
                onAdd={(preset) => void quickAdd(preset)}
              />
            )}
            <TaskFamilyState
              roots={taskRoots}
              showStatus={filter !== "Assistant"}
              empty={filter === "Delegated tasks" && !query.trim() && results.tasks.length === 0}
            />
            {query.trim() && results.assistants.length === 0 && results.tasks.length === 0 ? (
              <p className="px-3 py-5 text-sm text-muted-foreground">
                {t("No matching assistants or tasks")}
              </p>
            ) : !showPresets && filter !== "Delegated tasks" && results.assistants.length === 0 ? (
              <p className="px-3 py-5 text-sm text-muted-foreground">{t("No assistants yet")}</p>
            ) : null}
          </div>
        </div>
        <div
          className={cn("min-h-0 min-w-0 flex-1 flex-col", selected ? "flex" : "hidden lg:flex")}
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
