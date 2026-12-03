import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { threadFamilyRead } from "@t3tools/client-runtime/state/threads";
import type { ScopedThreadRef, ThreadId } from "@t3tools/contracts";
import { formatModelSlugName } from "@t3tools/shared/model";
import { Link } from "@tanstack/react-router";
import { AsyncResult, Atom } from "effect/reactivity";
import {
  ArrowLeftIcon,
  ChevronDownIcon,
  BookOpenIcon,
  CheckIcon,
  EllipsisIcon,
  ExternalLinkIcon,
  HistoryIcon,
  PencilIcon,
  PlusIcon,
} from "lucide-react";
import { use, useRef, useState } from "react";

import { ThreadRouteView, useOpenThreadFamily } from "../components/ThreadRouteView";
import { KeepAliveHiddenContext } from "../components/chat/backgroundThread";
import { Button } from "../components/ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../components/ui/popover";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { toastManager } from "../components/ui/toast";
import { useComposerDraftStore } from "../composerDraftStore";
import { isElectron } from "../env";
import { useEnvironmentSettings } from "../hooks/useSettings";
import { cn, newThreadId } from "../lib/utils";
import { useProjects } from "../state/entities";
import { threadEnvironment, threadFamilies } from "../state/threads";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { buildThreadRouteParams } from "../threadRoutes";
import { formatDateTimeTimestamp } from "../timestampFormat";
import { AssistantAvatar, type AssistantAvatarMood } from "./AssistantAvatar";
import { AssistantSettingsDialog } from "./AssistantSettingsDialog";
import { ThreadSwarmBoardDrawer } from "./ThreadSwarmBoardDrawer";
import { useAssistantText } from "./i18n/assistantText";
import { appendComposerSnippet } from "./activeComposerRegistry";
import { summarizePersonalActiveThreads } from "./activeThreadStatus";
import { useOrchestratorRoomsText } from "./i18n/orchestratorRoomsText";
import { buildOrchestratorDispatchPrompt, useMasterOrchestratorState } from "./orchestratorRooms";
import { classifyPanoramicThreadStatus } from "./panoramicDashboard.logic";

const idleFamilyAtom = Atom.make(AsyncResult.initial<never, never>());
const HISTORY_PAGE_SIZE = 20;

function ButlerSituation({
  threads,
  threadRef,
  canOperate,
}: {
  threads: readonly EnvironmentThreadShell[];
  threadRef: ScopedThreadRef;
  canOperate: boolean;
}) {
  const t = useAssistantText();
  const { t: orchestratorText, locale } = useOrchestratorRoomsText();
  const projects = useProjects();
  const { templates } = useMasterOrchestratorState();
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const archivedProjectKeys = new Set(
    projects
      .filter((project) => project.archivedAt != null)
      .map((project) => `${project.environmentId}:${project.id}`),
  );
  const active = summarizePersonalActiveThreads(
    threads.filter(
      (thread) => !archivedProjectKeys.has(`${thread.environmentId}:${thread.projectId}`),
    ),
  );
  const counts = [
    {
      label: t("Waiting for you"),
      count: active.attention.length,
      tone: "text-warning-foreground",
    },
    { label: t("In progress"), count: active.running.length, tone: "text-(--glimmer-lamp-text)" },
    { label: t("Error"), count: active.error.length, tone: "text-destructive" },
  ];

  return (
    <div
      role="group"
      aria-label={t("Cross-project status")}
      className="flex min-h-9 w-full flex-wrap items-center justify-center gap-x-3 gap-y-1 border-y border-(--glimmer-line) py-1 text-2xs [-webkit-app-region:no-drag] sm:gap-x-4"
    >
      <div className="flex items-center gap-2 sm:gap-3">
        {counts.map(({ label, count, tone }) => (
          <span
            key={label}
            className="inline-flex items-center gap-1 whitespace-nowrap text-muted-foreground"
          >
            {label}
            <span className={cn("font-semibold tabular-nums", count > 0 && tone)}>{count}</span>
          </span>
        ))}
      </div>
      <div className="flex items-center gap-2 border-s border-(--glimmer-line) ps-2">
        <Link
          to="/overview"
          className="whitespace-nowrap font-medium text-primary hover:underline focus-visible:underline"
        >
          {t("Open overview")}
        </Link>
        {canOperate && templates.length > 0 ? (
          <Popover open={templatesOpen} onOpenChange={setTemplatesOpen}>
            <PopoverTrigger render={<Button size="xs" variant="ghost-muted" />}>
              {t("Quick instructions")}
              <ChevronDownIcon aria-hidden />
            </PopoverTrigger>
            <PopoverPopup align="end" width="sm" padding="compact">
              <div className="grid gap-1">
                {templates.map((template) => (
                  <Button
                    key={template.id}
                    variant="ghost"
                    onClick={() => {
                      const projectTitles = new Map(
                        projects.map((project) => [
                          `${project.environmentId}:${project.id}`,
                          project.title,
                        ]),
                      );
                      const prompt = buildOrchestratorDispatchPrompt({
                        templateContent: template.content,
                        includeSituationContext: template.includeSituationContext,
                        locale,
                        situation: {
                          runningCount: active.running.length,
                          attentionCount: active.attention.length,
                          errorCount: active.error.length,
                          items: active.ordered.map(({ thread, status }) => ({
                            kind: status.kind,
                            projectTitle:
                              projectTitles.get(`${thread.environmentId}:${thread.projectId}`) ??
                              orchestratorText("No project"),
                            threadTitle: thread.title.trim() || orchestratorText("Untitled thread"),
                          })),
                        },
                      });
                      const store = useComposerDraftStore.getState();
                      const existing = store.getComposerDraft(threadRef)?.prompt ?? "";
                      store.setPrompt(threadRef, appendComposerSnippet(existing, prompt));
                      setTemplatesOpen(false);
                    }}
                  >
                    {template.title}
                  </Button>
                ))}
              </div>
            </PopoverPopup>
          </Popover>
        ) : null}
      </div>
    </div>
  );
}

export function AssistantConversation({
  assistant,
  history,
  selectedId,
  isDefault,
  supported,
  situationThreads,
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
  canOperate: boolean;
  onBack?: (() => void) | undefined;
  onSelect: (id: ThreadId) => void;
}) {
  const t = useAssistantText();
  const keepAliveHidden = use(KeepAliveHiddenContext);
  const timestampFormat = useEnvironmentSettings(
    assistant.environmentId,
    (settings) => settings.timestampFormat,
  );
  const create = useOrchestrationCommand(threadEnvironment.create, { reportFailure: false });
  const [dialog, setDialog] = useState<"materials" | "settings" | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [historyLimit, setHistoryLimit] = useState(HISTORY_PAGE_SIZE);
  const [creating, setCreating] = useState(false);
  const creatingRef = useRef(false);
  const profile = assistant.assistantProfile;
  const preset = profile?.kind === "butler" ? "butler" : profile?.preset;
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
  const openNew = async () => {
    if (!canOperate || !supported || creatingRef.current) return;
    creatingRef.current = true;
    setCreating(true);
    const threadId = newThreadId();
    const result = await create({
      environmentId: assistant.environmentId,
      input: {
        threadId,
        projectId: assistant.projectId,
        title: assistant.title,
        assistantConversationOf: assistant.id,
        modelSelection: assistant.modelSelection,
        runtimeMode: assistant.runtimeMode,
        interactionMode: assistant.interactionMode,
        branch: null,
        worktreePath: null,
      },
    });
    creatingRef.current = false;
    setCreating(false);
    if (result._tag === "Success") {
      setMenuOpen(false);
      onSelect(threadId);
    } else {
      toastManager.add({
        type: "error",
        title: t("Could not start a conversation"),
        description: String(squashAtomCommandFailure(result)),
      });
    }
  };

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

  const header = (
    <header
      data-assistant-conversation-header=""
      className={cn(
        "relative z-20 flex shrink-0 flex-col items-center px-3 sm:px-5",
        isElectron && !keepAliveHidden && "drag-region",
        isElectron && "wco:pr-(--workspace-native-controls-inset)",
      )}
    >
      <div
        data-assistant-conversation-header-row=""
        className="relative flex min-h-[var(--workspace-topbar-height)] w-full items-stretch justify-center"
      >
        {onBack ? (
          <div className="absolute inset-y-0 start-0 flex h-full items-center [-webkit-app-region:no-drag]">
            <Button
              size="icon-sm-pill"
              variant="ghost-muted"
              aria-label={t("Back to assistants")}
              onClick={onBack}
            >
              <ArrowLeftIcon />
            </Button>
          </div>
        ) : null}

        <div className="flex max-w-[min(22rem,calc(100%-5.5rem))] items-center py-1 [-webkit-app-region:no-drag]">
          <div className="inline-flex max-w-full items-center gap-1 rounded-full border border-(--glimmer-line) bg-(--glimmer-raise) py-1 ps-1.5 pe-1.5 shadow-2xs">
            <AssistantAvatar
              preset={preset}
              seed={assistant.id}
              size="sm"
              mood={activeMood}
              pokeable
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
                    className="inline-flex min-w-0 cursor-pointer items-center gap-1.5 rounded-full px-1.5 py-0.5 text-sm font-medium tracking-tight text-(--glimmer-t1) outline-none transition-colors hover:bg-(--glimmer-hover) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  />
                }
              >
                <span className="truncate">{assistant.title}</span>
                <EllipsisIcon className="size-3.5 shrink-0 text-(--glimmer-t3)" aria-hidden />
              </PopoverTrigger>
              <PopoverPopup
                align="center"
                side="bottom"
                width="sm"
                padding="compact"
                sideOffset={8}
              >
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
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        setDialog("materials");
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
                        setDialog("settings");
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
                    <Link
                      to="/$environmentId/$threadId"
                      params={buildThreadRouteParams(threadRef)}
                      onClick={() => setMenuOpen(false)}
                      className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-start text-xs text-(--glimmer-t1) outline-none transition-colors hover:bg-(--glimmer-hover) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                    >
                      <ExternalLinkIcon
                        className="size-3.5 shrink-0 text-(--glimmer-t3)"
                        aria-hidden
                      />
                      <span>{t("Open full thread view")}</span>
                    </Link>
                  </div>

                  {showMenu &&
                  (history.length > 1 ||
                    familyStatus === "pending" ||
                    familyStatus === "failed") ? (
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
                                    className="me-1 inline-flex size-6 shrink-0 items-center justify-center rounded-lg text-(--glimmer-t3) outline-none transition-colors hover:bg-(--glimmer-hover) hover:text-(--glimmer-t1) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                                  >
                                    <ExternalLinkIcon className="size-3" aria-hidden />
                                  </Link>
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
          </div>
        </div>

        <div className="absolute inset-y-0 end-0 flex h-full items-center gap-1.5 [-webkit-app-region:no-drag]">
          <Link
            to="/$environmentId/$threadId"
            params={buildThreadRouteParams(threadRef)}
            data-assistant-open-full-thread=""
            title={t("Open full thread view")}
            className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full border border-(--glimmer-line) bg-(--glimmer-raise) px-2.5 text-xs font-medium text-(--glimmer-t2) shadow-2xs outline-none transition-colors hover:bg-(--glimmer-hover) hover:text-(--glimmer-t1) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <ExternalLinkIcon className="size-3.5 shrink-0 text-(--glimmer-t3)" aria-hidden />
            <span className="hidden sm:inline">{t("Open full thread")}</span>
          </Link>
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
        </div>
      </div>

      {(!supported ||
        (!showMenu && selectedId !== undefined && !requested && familyStatus === "failed")) && (
        <p className="mt-1 pb-1.5 text-center text-xs text-muted-foreground" role="status">
          {t(
            !supported
              ? "Update the environment to enable assistant settings and new conversations."
              : "Could not load conversation history",
          )}
        </p>
      )}
      {profile.kind === "butler" && situationThreads ? (
        <ButlerSituation
          threads={situationThreads}
          threadRef={threadRef}
          canOperate={canOperate && supported}
        />
      ) : null}
    </header>
  );

  const greeting = (
    <div className="mx-auto my-auto flex w-full max-w-md flex-col items-center gap-2 px-6 py-8 text-center">
      <AssistantAvatar
        preset={preset}
        seed={assistant.id}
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

  return (
    <div
      data-grok-bot-stage="true"
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-background [--chat-content-max-width:44rem]"
    >
      {selectedId !== undefined && !requested && familyStatus === "pending" ? (
        <>
          {header}
          <p className="p-6 text-center text-sm text-muted-foreground" role="status">
            {t("Loading conversations…")}
          </p>
        </>
      ) : (
        <ThreadRouteView
          key={scopedThreadKey(threadRef)}
          target={{ kind: "server", threadRef }}
          assistantConversation={{ name: assistant.title, header, greeting }}
        />
      )}
      {!keepAliveHidden && dialog && (
        <AssistantSettingsDialog
          assistant={assistant}
          mode={dialog}
          canSave={canOperate && supported}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
}
