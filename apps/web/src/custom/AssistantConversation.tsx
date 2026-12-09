import { useDeleteBot, useDeleteBotConversation, useNewBotConversation } from "./botConversations";
import { useBotAvatarUrl, useBotHomeByThread } from "./botHomeClient";
import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { threadFamilyRead } from "@t3tools/client-runtime/state/threads";
import type { ScopedThreadRef, ThreadId } from "@t3tools/contracts";
import { formatModelSlugName } from "@t3tools/shared/model";
import { Link, useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { AsyncResult, Atom } from "effect/reactivity";
import {
  ArrowLeftIcon,
  ChevronRightIcon,
  FolderIcon,
  Settings2Icon,
  ZapIcon,
  BookOpenIcon,
  CheckIcon,
  ExternalLinkIcon,
  PanelRightIcon,
  HistoryIcon,
  PencilIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react";
import { use, useState } from "react";

import { ThreadRouteView, useOpenThreadFamily } from "../components/ThreadRouteView";
import { KeepAliveHiddenContext } from "../components/chat/backgroundThread";
import { DirectionAStatusMark } from "../components/shell/DirectionAStatusMark";
import { ContextInspectorToggle } from "../components/shell/ContextInspectorToggle";
import { ComposerHandleContext } from "../composerHandleContext";
import { Button } from "../components/ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../components/ui/popover";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { useComposerDraftStore } from "../composerDraftStore";
import {
  Dialog,
  DialogHeader,
  DialogPopup,
  DialogTitle,
  DialogTrigger,
} from "../components/ui/dialog";
import { useEnvironmentSettings } from "../hooks/useSettings";
import { cn } from "../lib/utils";
import { useProjects } from "../state/entities";
import { useEnvironments } from "../state/environments";
import { threadFamilies } from "../state/threads";
import { buildThreadRouteParams } from "../threadRoutes";
import { formatDateTimeTimestamp } from "../timestampFormat";
import { AssistantAvatar, type AssistantAvatarMood } from "./AssistantAvatar";
import { AssistantMaterialsDialog } from "./AssistantSettingsDialog";
import { AssistantWorkspaceContext } from "./assistantWorkspaceContext";
import { useMultiHostEnvironments } from "./multiHostEnvironments";
import { ThreadSwarmBoardDrawer } from "./ThreadSwarmBoardDrawer";
import { MasterOrchestratorPage } from "./MasterOrchestratorPage";
import { displayThreadTitle } from "../i18n";
import { useAssistantText } from "./i18n/assistantText";
import { appendComposerSnippet } from "./activeComposerRegistry";
import { summarizePersonalActiveThreads } from "./activeThreadStatus";
import { useOrchestratorRoomsText } from "./i18n/orchestratorRoomsText";
import { buildOrchestratorDispatchPrompt, useMasterOrchestratorState } from "./orchestratorRooms";
import { classifyPanoramicThreadStatus } from "./panoramicDashboard.logic";

const idleFamilyAtom = Atom.make(AsyncResult.initial<never, never>());
const HISTORY_PAGE_SIZE = 20;

type AssistantTask = { thread: EnvironmentThreadShell; assistant: EnvironmentThreadShell };
type ActiveButlerTaskStatus = "running" | "needs_you" | "error";
type ActiveButlerTask = AssistantTask & { status: ActiveButlerTaskStatus };

function selectActiveButlerTasks(
  tasks: readonly AssistantTask[],
  active: Pick<EnvironmentThreadShell, "environmentId" | "id">,
): ActiveButlerTask[] {
  const result: ActiveButlerTask[] = [];
  for (const task of tasks) {
    const { thread } = task;
    const belongsToActive =
      (thread.delegatedFrom?.environmentId === active.environmentId &&
        thread.delegatedFrom?.threadId === active.id) ||
      (thread.environmentId === active.environmentId &&
        (thread.lineage?.parentThreadId === active.id ||
          thread.lineage?.rootThreadId === active.id));
    if (!belongsToActive) continue;
    const status = classifyPanoramicThreadStatus(thread)?.column;
    if (status === "running" || status === "needs_you" || status === "error") {
      result.push({ ...task, status });
    }
  }
  return result;
}

function ButlerTaskList({ tasks }: { tasks: readonly ActiveButlerTask[] }) {
  const t = useAssistantText();
  if (!tasks.length) return null;
  let running = 0;
  let waiting = 0;
  let failed = 0;
  for (const { status } of tasks) {
    if (status === "running") running += 1;
    else if (status === "needs_you") waiting += 1;
    else failed += 1;
  }
  const summaryParts = [
    running > 0 ? t("{count} running", { count: String(running) }) : null,
    waiting > 0 ? t("{count} waiting", { count: String(waiting) }) : null,
    failed > 0 ? t("{count} failed", { count: String(failed) }) : null,
  ].filter((part): part is string => part !== null);
  return (
    <section className="my-2 rounded-lg border border-border text-stardust-body">
      <div className="flex min-h-7.5 flex-wrap items-center justify-between gap-x-2 border-b border-border px-3">
        <h2 className="font-medium">
          {t("{count} tasks delegated", { count: String(tasks.length) })}
        </h2>
        <p className="text-xs text-muted-foreground">{summaryParts.join(" · ")}</p>
      </div>
      {tasks.map(({ thread, assistant, status }) => {
        const ring =
          status === "running" ? "running" : status === "needs_you" ? "waiting" : "error";
        return (
          <div
            key={scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))}
            className="grid grid-cols-[22px_auto_minmax(0,1fr)_auto] items-center gap-2.5 border-border px-3 py-1.75 not-last:border-b"
          >
            <AssistantAvatar
              preset={
                assistant.assistantProfile?.avatarPreset ?? assistant.assistantProfile?.preset
              }
              seed={assistant.id}
              size="sm"
              statusRing={ring}
              className="size-5.5"
            />
            <strong className="max-w-28 truncate font-medium">{assistant.title}</strong>
            <span className="truncate text-muted-foreground">
              {displayThreadTitle(thread.title)}
            </span>
            <div className="flex flex-wrap justify-end gap-2 text-xs">
              <span
                className={cn(
                  "whitespace-nowrap",
                  ring === "error"
                    ? "text-destructive"
                    : ring === "waiting"
                      ? "text-warning-foreground"
                      : "text-muted-foreground",
                )}
              >
                {t(ring === "running" ? "Running" : ring === "waiting" ? "Waiting" : "Error")}
              </span>
              <Link
                className="text-primary hover:underline"
                to="/$environmentId/$threadId"
                params={buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id))}
              >
                {t("View task")}
              </Link>
            </div>
          </div>
        );
      })}
    </section>
  );
}

function ButlerWorkspace({
  assistantTitle,
  threads,
  threadRef,
  canOperate,
  children,
}: {
  assistantTitle: string;
  threads: readonly EnvironmentThreadShell[];
  threadRef: ScopedThreadRef;
  canOperate: boolean;
  children: (slots: { situation: React.ReactNode; commands: React.ReactNode }) => React.ReactNode;
}) {
  const t = useAssistantText();
  const { t: roomText, locale } = useOrchestratorRoomsText();
  const projects = useProjects().filter((project) => !project.archivedAt);
  const { templates } = useMasterOrchestratorState();
  const [includeLive, setIncludeLive] = useState(true);
  const projectsByKey = new Map(
    projects.map((project) => [scopeProjectKey(project.environmentId, project.id), project]),
  );
  const active = summarizePersonalActiveThreads(
    threads.filter((thread) =>
      projectsByKey.has(scopeProjectKey(thread.environmentId, thread.projectId)),
    ),
  );
  const situation = {
    runningCount: active.running.length,
    attentionCount: active.attention.length,
    errorCount: active.error.length,
    items: active.ordered.map(({ thread, status }) => ({
      kind: status.kind,
      projectTitle:
        projectsByKey.get(scopeProjectKey(thread.environmentId, thread.projectId))?.title ??
        roomText("No project"),
      threadTitle: thread.title || roomText("Untitled thread"),
    })),
  };
  const insert = (text: string) => {
    const store = useComposerDraftStore.getState();
    const existing = store.getComposerDraft(threadRef)?.prompt ?? "";
    store.setPrompt(threadRef, appendComposerSnippet(existing, text));
  };
  const activeProjectSummaries = projects.flatMap((project) => {
    const belongs = ({ thread }: (typeof active.ordered)[number]) =>
      thread.projectId === project.id && thread.environmentId === project.environmentId;
    const attention = active.attention.filter(belongs).length;
    const errors = active.error.filter(belongs).length;
    const running = active.running.filter(belongs).length;
    if (attention + errors + running === 0) return [];
    return [{ project, attention, errors, running }];
  });
  const situationBar = (
    <div
      role="group"
      aria-label={t("Cross-project status")}
      className="flex min-w-0 items-center gap-2 overflow-hidden text-xs text-muted-foreground [-webkit-app-region:no-drag]"
    >
      {activeProjectSummaries.length > 0 ? (
        <div className="flex min-w-0 items-center gap-2.5 overflow-x-auto whitespace-nowrap [scrollbar-width:none]">
          {activeProjectSummaries.map(({ project, attention, errors, running }) => (
            <span
              key={scopeProjectKey(project.environmentId, project.id)}
              className="inline-flex shrink-0 items-center gap-1"
            >
              <FolderIcon className="size-3 shrink-0" aria-hidden />
              <span>{project.title}</span>
              {attention > 0 ? (
                <span className="text-warning-foreground">
                  {t("{count} approvals", { count: String(attention) })}
                </span>
              ) : null}
              {errors > 0 ? (
                <span className="text-destructive">
                  {t("{count} errors", { count: String(errors) })}
                </span>
              ) : null}
              {running > 0 ? <span>{t("{count} running", { count: String(running) })}</span> : null}
            </span>
          ))}
        </div>
      ) : null}
      <Link
        to="/overview"
        className="inline-flex shrink-0 items-center gap-0.5 rounded-md bg-foreground/5 px-2 py-0.5 text-xs text-muted-foreground transition-colors hover:bg-foreground/8 hover:text-foreground"
      >
        {t("Overview")}
        <ChevronRightIcon className="size-3" aria-hidden />
      </Link>
    </div>
  );
  const commands = (
    <div className="mb-2 flex gap-1.5 overflow-x-auto whitespace-nowrap [scrollbar-width:none]">
      {(
        [
          "Split up and delegate in parallel",
          "Check project blockers",
          "Start a group discussion",
        ] as const
      ).map((key) => (
        <Button
          key={key}
          size="xs-pill"
          variant="outline"
          disabled={!canOperate}
          onClick={() => insert(t(key))}
        >
          {t(key)}
        </Button>
      ))}
      <Popover>
        <PopoverTrigger render={<Button size="xs-pill" variant="outline" />}>
          <PlusIcon />
          {t("Templates")}
        </PopoverTrigger>
        <PopoverPopup align="start" width="sm" padding="compact">
          <div className="grid gap-1">
            {templates.map((template) => (
              <Button
                key={template.id}
                variant="ghost"
                disabled={!canOperate}
                onClick={() =>
                  insert(
                    buildOrchestratorDispatchPrompt({
                      templateContent: template.content,
                      includeSituationContext: template.includeSituationContext && !includeLive,
                      locale,
                      situation,
                    }),
                  )
                }
              >
                {template.title}
              </Button>
            ))}
            <Dialog>
              <DialogTrigger render={<Button variant="outline" />}>
                <Settings2Icon />
                {t("Orchestrator binding")}
              </DialogTrigger>
              <DialogPopup className="h-[min(85dvh,48rem)] sm:max-w-3xl">
                <DialogHeader>
                  <DialogTitle>{t("Orchestrator binding")}</DialogTitle>
                </DialogHeader>
                <MasterOrchestratorPage embedded />
              </DialogPopup>
            </Dialog>
          </div>
        </PopoverPopup>
      </Popover>
    </div>
  );
  return (
    <AssistantWorkspaceContext
      value={{
        composerPlaceholder: t("Ask {name} to coordinate or delegate…", { name: assistantTitle }),
        liveContext: includeLive
          ? buildOrchestratorDispatchPrompt({
              templateContent: "",
              includeSituationContext: true,
              locale,
              situation,
            })
          : undefined,
        liveSituation: {
          enabled: includeLive,
          disabled: !canOperate,
          label: t("Include live situation"),
          onToggle: () => setIncludeLive(!includeLive),
        },
        liveToggle: (
          <Button
            size="xs"
            variant={includeLive ? "secondary" : "ghost-muted"}
            aria-pressed={includeLive}
            disabled={!canOperate}
            onClick={() => setIncludeLive(!includeLive)}
          >
            <ZapIcon />
            {t("Include live situation")}
          </Button>
        ),
      }}
    >
      {children({ situation: situationBar, commands })}
    </AssistantWorkspaceContext>
  );
}

function scopeProjectKey(environmentId: string, projectId: string) {
  return environmentId + ":" + projectId;
}

export function AssistantConversation({
  assistant,
  history,
  selectedId,
  isDefault,
  supported,
  situationThreads,
  delegatedTasks = [],
  canOperate,
  onBack,
  onSelect,
}: {
  assistant: EnvironmentThreadShell;
  history: ReadonlyArray<EnvironmentThreadShell>;
  selectedId?: string | undefined;
  isDefault: boolean;
  supported: boolean;
  situationThreads?: readonly EnvironmentThreadShell[] | undefined;
  delegatedTasks?: readonly AssistantTask[];
  canOperate: boolean;
  onBack?: (() => void) | undefined;
  onSelect: (id: ThreadId) => void;
}) {
  const gt = useGT();
  const t = useAssistantText();
  const { environments } = useEnvironments();
  const { labelById } = useMultiHostEnvironments();
  const keepAliveHidden = use(KeepAliveHiddenContext);
  const timestampFormat = useEnvironmentSettings(
    assistant.environmentId,
    (settings) => settings.timestampFormat,
  );
  const bot = useBotHomeByThread(
    assistant.environmentId,
    keepAliveHidden || !supported ? null : assistant.id,
  )?.data;
  const avatarUrl = useBotAvatarUrl(assistant.environmentId, bot);
  const [materialsOpen, setMaterialsOpen] = useState(false);
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);
  const [historyLimit, setHistoryLimit] = useState(HISTORY_PAGE_SIZE);
  const { creating, openNew } = useNewBotConversation(assistant, canOperate && supported, (id) => {
    setMenuOpen(false);
    onSelect(id);
  });
  const { deletingId: deletingConversationId, deleteConversation } = useDeleteBotConversation();
  const { deletingId: deletingBotId, deleteBot } = useDeleteBot();
  const profile = assistant.assistantProfile;
  const preset = profile?.avatarPreset ?? (profile?.kind === "butler" ? "butler" : profile?.preset);
  const showMenu = menuOpen && !keepAliveHidden;
  const loadFamily = showMenu || selectedId !== undefined;
  useOpenThreadFamily(
    loadFamily ? scopeThreadRef(assistant.environmentId, assistant.id) : null,
    true,
  );
  const family = useAtomValue(
    loadFamily ? threadFamilies.familyAtom(assistant.environmentId, assistant.id) : idleFamilyAtom,
  );
  const familyStatus = loadFamily ? threadFamilyRead(family) : "settled";
  const requested =
    selectedId === undefined ? undefined : history.find((item) => item.id === selectedId);
  const active = requested ?? history[0] ?? assistant;
  const threadRef = scopeThreadRef(active.environmentId, active.id);
  if (!profile) return null;
  const activeStatus = classifyPanoramicThreadStatus(active);
  const activeMood: AssistantAvatarMood =
    activeStatus?.column === "running"
      ? "working"
      : activeStatus?.column === "needs_you"
        ? "waiting"
        : activeStatus?.column === "error"
          ? "error"
          : "idle";

  const env = environments.find((item) => item.environmentId === assistant.environmentId);
  const hostLabel =
    !env || env.entry.target._tag === "PrimaryConnectionTarget"
      ? gt("Local")
      : (labelById.get(assistant.environmentId) ?? env.label);

  const renderHeader = (_situation?: React.ReactNode) => (
    <div data-assistant-conversation-header="" className="a-chat-head">
      <div className="a-chat-title-wrap">
        {onBack ? (
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={t("Back to assistants")}
            onClick={onBack}
          >
            <ArrowLeftIcon />
          </Button>
        ) : null}
        <AssistantAvatar
          preset={preset}
          seed={assistant.id}
          botAvatar={bot?.avatar}
          avatarUrl={avatarUrl}
          size="sm"
          mood={activeMood}
          hideStatusDot
          className="size-7"
        />
        <Popover
          open={showMenu}
          onOpenChange={(open) => {
            if (open) setHistoryLimit(HISTORY_PAGE_SIZE);
            setMenuOpen(open);
          }}
        >
          <PopoverTrigger
            render={
              <button
                type="button"
                aria-label={t("Assistant options")}
                className="inline-flex min-w-0 cursor-pointer items-center gap-1 rounded-md text-left outline-none hover:text-(--a-t2) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              />
            }
          >
            <span className="a-chat-title truncate">{assistant.title}</span>
          </PopoverTrigger>
          <PopoverPopup align="start" side="bottom" width="sm" padding="compact" sideOffset={8}>
            <div className="space-y-2">
              <div className="flex items-center gap-2.5 px-2 pt-0.5 pb-1">
                <AssistantAvatar
                  preset={preset}
                  seed={assistant.id}
                  size="sm"
                  mood={activeMood}
                  hideStatusDot
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-xs font-semibold text-(--glimmer-t1)">
                      {assistant.title}
                    </span>
                    {isDefault ? (
                      <span className="shrink-0 rounded-full bg-(--glimmer-seg) px-1.5 py-0.5 text-3xs font-medium leading-none text-(--glimmer-t3)">
                        {t("Primary")}
                      </span>
                    ) : null}
                  </div>
                  <p className="truncate text-2xs text-(--glimmer-t3)">
                    {formatModelSlugName(active.modelSelection.model)}
                  </p>
                </div>
              </div>

              <div className="flex flex-col gap-0.5 border-t border-(--glimmer-line) pt-1.5">
                <Link
                  to="/$environmentId/$threadId"
                  params={buildThreadRouteParams(threadRef)}
                  onClick={() => setMenuOpen(false)}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-start text-xs text-(--glimmer-t1) outline-none transition-colors hover:bg-(--glimmer-hover)"
                >
                  <ExternalLinkIcon className="size-3.5 shrink-0 text-(--glimmer-t3)" aria-hidden />
                  <span>{t("Full conversation")}</span>
                </Link>
                <Link
                  to="/$environmentId/$threadId"
                  params={buildThreadRouteParams(threadRef)}
                  hash="bot-home"
                  onClick={() => setMenuOpen(false)}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-start text-xs text-(--glimmer-t1) outline-none transition-colors hover:bg-(--glimmer-hover)"
                >
                  <PanelRightIcon className="size-3.5 shrink-0 text-(--glimmer-t3)" aria-hidden />
                  <span>{t("Bot Home")}</span>
                </Link>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    setMaterialsOpen(true);
                  }}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-start text-xs text-(--glimmer-t1) outline-none transition-colors hover:bg-(--glimmer-hover) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  <BookOpenIcon className="size-3.5 shrink-0 text-(--glimmer-t3)" aria-hidden />
                  <span>{t("Materials and rules")}</span>
                </button>
                <button
                  type="button"
                  disabled={!canOperate || !supported}
                  onClick={() => {
                    setMenuOpen(false);
                    void navigate({
                      to: "/bots/$assistantId/settings",
                      params: { assistantId: assistant.id },
                      search: { host: assistant.environmentId },
                    });
                  }}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-start text-xs text-(--glimmer-t1) outline-none transition-colors hover:bg-(--glimmer-hover) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
                >
                  <PencilIcon className="size-3.5 shrink-0 text-(--glimmer-t3)" aria-hidden />
                  <span>{t("Edit settings")}</span>
                </button>
                <button
                  type="button"
                  disabled={creating || !canOperate || !supported}
                  onClick={() => void openNew()}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-start text-xs text-(--glimmer-t1) outline-none transition-colors hover:bg-(--glimmer-hover) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
                >
                  <PlusIcon className="size-3.5 shrink-0 text-(--glimmer-t3)" aria-hidden />
                  <span>{t("New conversation")}</span>
                </button>
                <button
                  type="button"
                  disabled={!canOperate || !supported}
                  onClick={() => {
                    setMenuOpen(false);
                    void navigate({
                      to: "/bots",
                      search: { host: assistant.environmentId, create: true },
                    });
                  }}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-start text-xs text-(--glimmer-t1) outline-none transition-colors hover:bg-(--glimmer-hover) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
                >
                  <PlusIcon className="size-3.5 shrink-0 text-(--glimmer-t3)" aria-hidden />
                  <span>{t("New assistant")}</span>
                </button>
                {canOperate && active.id !== assistant.id ? (
                  <button
                    type="button"
                    disabled={deletingConversationId === active.id}
                    onClick={() =>
                      void deleteConversation(active, {
                        assistant,
                        history,
                        onDeleted: (fallback) => {
                          setMenuOpen(false);
                          if (fallback) onSelect(fallback.id);
                        },
                      })
                    }
                    className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-start text-xs text-destructive-foreground outline-none transition-colors hover:bg-(--glimmer-hover) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
                  >
                    <Trash2Icon className="size-3.5 shrink-0" aria-hidden />
                    <span>{t("Delete current conversation")}</span>
                  </button>
                ) : null}
                {canOperate ? (
                  <button
                    type="button"
                    disabled={deletingBotId === assistant.id}
                    onClick={() =>
                      void deleteBot(assistant, {
                        history,
                        botHomeId: bot?.id,
                        onDeleted: () => {
                          setMenuOpen(false);
                          void navigate({
                            to: "/bots",
                            search: { host: assistant.environmentId },
                          });
                        },
                      })
                    }
                    className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-start text-xs text-destructive-foreground outline-none transition-colors hover:bg-(--glimmer-hover) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
                  >
                    <Trash2Icon className="size-3.5 shrink-0" aria-hidden />
                    <span>{t("Delete assistant")}</span>
                  </button>
                ) : null}
              </div>

              <ThreadSwarmBoardDrawer
                environmentId={active.environmentId}
                watchActive={activeMood === "working"}
                candidateIds={[
                  active.id,
                  active.lineage?.rootThreadId,
                  active.lineage?.parentThreadId,
                  active.activeProviderThreadId,
                ]}
              />
              {showMenu &&
              (history.length > 1 || familyStatus === "pending" || familyStatus === "failed") ? (
                <div className="space-y-1 border-t border-(--glimmer-line) pt-1.5">
                  <div className="flex items-center gap-1.5 px-2 py-0.5 text-2xs font-medium text-(--glimmer-t3)">
                    <HistoryIcon className="size-3 shrink-0" aria-hidden />
                    <span>{t("Conversation history")}</span>
                  </div>
                  <div
                    className="max-h-44 space-y-0.5 overflow-y-auto"
                    onScroll={(event) => {
                      const list = event.currentTarget;
                      if (
                        historyLimit < history.length &&
                        list.scrollHeight - list.scrollTop - list.clientHeight < 24
                      ) {
                        setHistoryLimit(historyLimit + HISTORY_PAGE_SIZE);
                      }
                    }}
                  >
                    {familyStatus !== "settled" ? (
                      <p className="px-2 py-1 text-xs text-muted-foreground" role="status">
                        {t(
                          familyStatus === "failed"
                            ? "Could not load conversation history"
                            : "Loading conversations…",
                        )}
                      </p>
                    ) : null}
                    {history.length > 1
                      ? history.slice(0, historyLimit).map((item) => {
                          const isCurrent = item.id === active.id;
                          const itemThreadRef = scopeThreadRef(active.environmentId, item.id);
                          const title =
                            item.id === assistant.id ? t("First conversation") : item.title;
                          return (
                            <div
                              key={item.id}
                              className={cn(
                                "flex w-full items-center gap-1 rounded-lg transition-colors",
                                isCurrent
                                  ? "bg-(--glimmer-pick) text-(--glimmer-t1) shadow-glimmer-pick"
                                  : "hover:bg-(--glimmer-hover)",
                              )}
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  setMenuOpen(false);
                                  onSelect(item.id);
                                }}
                                className={cn(
                                  "flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-start outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                                  isCurrent ? "text-(--glimmer-t1)" : "text-(--glimmer-t2)",
                                )}
                              >
                                <span className="min-w-0 flex-1">
                                  <span className="block truncate text-xs font-medium leading-tight">
                                    {title}
                                  </span>
                                  <span className="glimmer-num block truncate text-3xs tabular-nums text-(--glimmer-t3)">
                                    {formatDateTimeTimestamp(item.createdAt, timestampFormat)}
                                  </span>
                                </span>
                                {isCurrent ? (
                                  <CheckIcon
                                    className="size-3.5 shrink-0 text-(--glimmer-lamp-text)"
                                    aria-hidden
                                  />
                                ) : null}
                              </button>
                              <Link
                                to="/$environmentId/$threadId"
                                params={buildThreadRouteParams(itemThreadRef)}
                                onClick={() => setMenuOpen(false)}
                                title={t("Open full thread view")}
                                aria-label={`${t("Open full thread view")} · ${title}`}
                                className="inline-flex size-6 shrink-0 items-center justify-center rounded-lg text-(--glimmer-t3) outline-none transition-colors hover:bg-(--glimmer-hover) hover:text-(--glimmer-t1) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                              >
                                <ExternalLinkIcon className="size-3" aria-hidden />
                              </Link>
                              {canOperate && item.id !== assistant.id ? (
                                <button
                                  type="button"
                                  disabled={deletingConversationId === item.id}
                                  onClick={() =>
                                    void deleteConversation(item, {
                                      assistant,
                                      history,
                                      onDeleted: (fallback) => {
                                        if (isCurrent && fallback) onSelect(fallback.id);
                                      },
                                    })
                                  }
                                  aria-label={t("Delete conversation")}
                                  className="me-1 inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-lg text-(--glimmer-t3) outline-none transition-colors hover:bg-(--glimmer-hover) hover:text-destructive-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
                                >
                                  <Trash2Icon className="size-3" aria-hidden />
                                </button>
                              ) : null}
                            </div>
                          );
                        })
                      : null}
                  </div>
                </div>
              ) : null}
            </div>
          </PopoverPopup>
        </Popover>
        <span className="a-chat-meta">
          <span>{hostLabel}</span>
          <span className="a-chat-meta-sep" aria-hidden="true">
            ·
          </span>
          <span className="a-chat-state">
            {activeMood === "working" ? (
              <>
                <DirectionAStatusMark status="running" size={13} />
                <span>{t("Working")}</span>
              </>
            ) : activeMood === "waiting" ? (
              <>
                <DirectionAStatusMark status="approval" size={13} />
                <span>{t("Waiting on you")}</span>
              </>
            ) : (
              <span>{gt("Standby")}</span>
            )}
          </span>
        </span>
      </div>

      <div className="a-bot-head-actions">
        <button type="button" className="a-head-tool-btn" onClick={() => setMaterialsOpen(true)}>
          {t("Materials and rules")}
        </button>
        <button
          type="button"
          className="a-head-tool-btn"
          disabled={!supported}
          onClick={() =>
            void navigate({
              to: "/bots/$assistantId/settings",
              params: { assistantId: assistant.id },
              search: { host: assistant.environmentId },
            })
          }
        >
          {t("Edit settings")}
        </button>
        <button
          type="button"
          className="a-head-tool-btn"
          disabled={creating || !canOperate || !supported}
          onClick={() => void openNew()}
        >
          {t("New conversation")}
        </button>
        <ContextInspectorToggle />
      </div>
    </div>
  );
  const workspaceHeader = (situation?: React.ReactNode) => (
    <>
      {renderHeader(situation)}
      {(!supported ||
        (!showMenu && selectedId !== undefined && !requested && familyStatus === "failed")) && (
        <p className="p-1.5 text-center text-xs text-muted-foreground" role="status">
          {t(
            !supported
              ? "Update the environment to enable assistant settings and new conversations."
              : "Could not load conversation history",
          )}
        </p>
      )}
    </>
  );

  const greeting = (
    <div className="mx-auto my-auto flex w-full max-w-md flex-col items-center gap-2 px-6 py-8 text-center">
      <AssistantAvatar
        preset={preset}
        seed={assistant.id}
        botAvatar={bot?.avatar}
        avatarUrl={avatarUrl}
        size="lg"
        mood={activeMood}
        pokeable
        hideStatusDot
      />
      <SharedTooltipTrigger
        label={profile.role}
        render={<p className="max-w-full truncate text-sm text-muted-foreground">{profile.role}</p>}
      />
    </div>
  );

  const activeButlerTasks =
    profile.kind === "butler" ? selectActiveButlerTasks(delegatedTasks, active) : [];

  const conversation = (slots?: { situation: React.ReactNode; commands: React.ReactNode }) =>
    selectedId !== undefined && !requested && familyStatus === "pending" ? (
      <>
        {workspaceHeader(slots?.situation)}
        <p className="p-6 text-center text-sm text-muted-foreground" role="status">
          {t("Loading conversations…")}
        </p>
      </>
    ) : (
      // Isolate the assistant chat's composer handle so its keep-alive instance never overwrites
      // the primary conversation's shared CommandPalette composer ref (which breaks quotes/replies).
      <ComposerHandleContext value={null}>
        <ThreadRouteView
          key={scopedThreadKey(threadRef)}
          target={{ kind: "server", threadRef }}
          assistantConversation={{
            name: assistant.title,
            header: workspaceHeader(slots?.situation),
            greeting,
            commands: slots?.commands,
            responseAvatar: (
              <AssistantAvatar
                preset={preset}
                seed={assistant.id}
                botAvatar={bot?.avatar}
                avatarUrl={avatarUrl}
                size="sm"
                className="size-4.5"
              />
            ),
            responseFooter:
              activeButlerTasks.length > 0 ? (
                <ButlerTaskList tasks={activeButlerTasks} />
              ) : undefined,
          }}
        />
      </ComposerHandleContext>
    );
  return (
    <div
      data-assistant-workspace=""
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-(--a-bg-surface) [&_.chat-composer-lane]:px-5.5 [&_.messages-timeline-scroll]:px-5.5 [&_[data-user-message-bubble]]:bg-muted"
    >
      {profile.kind === "butler" && situationThreads ? (
        <ButlerWorkspace
          assistantTitle={assistant.title}
          threads={situationThreads}
          threadRef={threadRef}
          canOperate={canOperate && supported}
        >
          {conversation}
        </ButlerWorkspace>
      ) : (
        <AssistantWorkspaceContext
          value={{
            composerPlaceholder: t("Ask {name} to coordinate or delegate…", {
              name: assistant.title,
            }),
            liveContext: undefined,
            liveToggle: null,
          }}
        >
          {conversation()}
        </AssistantWorkspaceContext>
      )}
      {!keepAliveHidden && materialsOpen ? (
        <AssistantMaterialsDialog
          assistant={assistant}
          canSave={canOperate && supported}
          onClose={() => setMaterialsOpen(false)}
        />
      ) : null}
    </div>
  );
}
