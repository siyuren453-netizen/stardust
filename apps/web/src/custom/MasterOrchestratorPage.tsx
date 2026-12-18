import { useAtomValue } from "@effect/atom-react";
import { humanizeModelSlug } from "~/lib/humanizeModelSlug";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  DEFAULT_SERVER_SETTINGS,
  type EnvironmentId,
  type ModelSelection,
  type ServerConfig,
  type ThreadId,
} from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { useNavigate } from "@tanstack/react-router";
import {
  ArrowUpRightIcon,
  CheckIcon,
  ChevronDownIcon,
  Columns2Icon,
  CompassIcon,
  CopyIcon,
  LayoutGridIcon,
  Link2Icon,
  MessageSquarePlusIcon,
  MessagesSquareIcon,
  PlusIcon,
  QuoteIcon,
  RotateCcwIcon,
  SendIcon,
  Trash2Icon,
  UnlinkIcon,
  WifiOffIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { getMainAppHref, useNavigateToMainApp } from "../components/sidebar/mainAppLocation";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../components/ui/popover";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { Separator } from "../components/ui/separator";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { SidebarInset } from "../components/ui/sidebar";
import { Switch } from "../components/ui/switch";
import { Textarea } from "../components/ui/textarea";
import { toastManager } from "../components/ui/toast";
import { useComposerDraftStore } from "../composerDraftStore";
import { isElectron } from "../env";
import { useHandleNewThread } from "../hooks/useHandleNewThread";
import { cn, newMessageId, newThreadId } from "../lib/utils";
import {
  providerInstanceEntriesFor,
  resolveProjectDefaultProviderModelSelection,
} from "../providerInstances";
import { useProjects, useQuietThreadShells } from "../state/entities";
import { useConnectedEnvironmentIds } from "../state/environments";
import { environmentServerConfigsAtom } from "../state/server";
import { readEnvironmentScope } from "../state/session";
import { threadEnvironment } from "../state/threads";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { buildThreadRouteParams } from "../threadRoutes";
import { DEFAULT_INTERACTION_MODE, DEFAULT_RUNTIME_MODE } from "../types";
import {
  appendComposerSnippet,
  markActiveComposerTarget,
  registerActiveComposerTarget,
} from "./activeComposerRegistry";
import {
  classifyPersonalActiveThread,
  summarizePersonalActiveThreads,
  type PersonalThreadStatusKind,
} from "./activeThreadStatus";
import {
  useOrchestratorRoomsText,
  type OrchestratorQuickTemplate,
} from "./i18n/orchestratorRoomsText";
import { useOverviewText } from "./i18n/overviewText";
import {
  addOrchestratorTemplate,
  buildOrchestratorDispatchPrompt,
  deleteOrchestratorTemplate,
  resetOrchestratorTemplates,
  setPinnedOrchestratorThread,
  useMasterOrchestratorState,
  type OrchestratorSituationSummary,
} from "./orchestratorRooms";
import { dispatchOpenInSplitEvent } from "./panoramicDashboard.logic";
import { appendPromptText } from "./personalPreferences";
import { getProjectDisplayTitle } from "../i18n/projectTitle";

const MAX_SITUATION_PREVIEW_ITEMS = 8;

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) {
    return false;
  }
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

function shortModelLabel(raw: string | null | undefined): string | null {
  return humanizeModelSlug(raw);
}

function statusDotClassName(kind: PersonalThreadStatusKind | "idle"): string {
  if (kind === "error") return "bg-destructive";
  if (kind === "attention") return "bg-warning";
  if (kind === "running") return "bg-sidebar-running-dot";
  return "bg-muted-foreground/45";
}

function statusBadgeVariant(
  kind: PersonalThreadStatusKind | "idle",
): "error" | "warning" | "info" | "secondary" {
  if (kind === "error") return "error";
  if (kind === "attention") return "warning";
  if (kind === "running") return "info";
  return "secondary";
}

function resolveModelSelectionForProject(
  project: EnvironmentProject,
  serverConfig: ServerConfig | undefined,
): ModelSelection | null {
  if (!serverConfig) return null;
  const settings = serverConfig.settings ?? DEFAULT_SERVER_SETTINGS;
  const resolvedProject = resolveProjectSettings(settings, project.id, project);
  if (resolvedProject.settings.defaultModelSelection) {
    return resolvedProject.settings.defaultModelSelection;
  }
  const fromProject = resolveProjectDefaultProviderModelSelection(
    serverConfig.providers,
    settings,
    project.id,
  );
  if (fromProject) return fromProject;

  const entries = providerInstanceEntriesFor(serverConfig.providers, settings, project.id);
  for (const entry of entries) {
    if (!entry.enabled || !entry.isAvailable || entry.models.length === 0) continue;
    const pickedModel =
      entry.models.find((model) => model.isDefault && !model.isCustom) ?? entry.models[0];
    if (pickedModel) {
      return {
        instanceId: entry.instanceId,
        model: pickedModel.slug,
      };
    }
  }
  return null;
}

function rankBindableThreads(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  projectTitleByKey: ReadonlyMap<string, string>,
  query: string,
): readonly EnvironmentThreadShell[] {
  const normalizedQuery = query.trim().toLowerCase();
  const candidates = threads.filter((thread) => {
    if (thread.deletedAt != null || thread.archivedAt != null) return false;
    if (normalizedQuery.length === 0) return true;
    const projectTitle = projectTitleByKey.get(`${thread.environmentId}:${thread.projectId}`) ?? "";
    return (
      thread.title.toLowerCase().includes(normalizedQuery) ||
      projectTitle.toLowerCase().includes(normalizedQuery)
    );
  });

  return candidates.toSorted((left, right) => {
    const rightMs = Date.parse(right.updatedAt);
    const leftMs = Date.parse(left.updatedAt);
    const delta = (Number.isFinite(rightMs) ? rightMs : 0) - (Number.isFinite(leftMs) ? leftMs : 0);
    if (delta !== 0) return delta;
    return left.id.localeCompare(right.id);
  });
}

export function MasterOrchestratorPage({ embedded = false }: { embedded?: boolean } = {}) {
  const { t, locale } = useOrchestratorRoomsText();
  const { t: overviewText } = useOverviewText();
  const navigate = useNavigate();
  const navigateToMainApp = useNavigateToMainApp();
  const orchestrator = useMasterOrchestratorState();
  const threads = useQuietThreadShells();
  const projects = useProjects();
  const connectedEnvironmentIds = useConnectedEnvironmentIds();
  const serverConfigsByEnv = useAtomValue(environmentServerConfigsAtom);
  const { handleNewThread } = useHandleNewThread();

  const createThreadCommand = useOrchestrationCommand(threadEnvironment.create, {
    reportFailure: false,
  });
  const startTurnCommand = useOrchestrationCommand(threadEnvironment.startTurn, {
    reportFailure: false,
  });

  const [pickerOpen, setPickerOpen] = useState(false);
  const [threadQuery, setThreadQuery] = useState("");
  const [selectedProjectKey, setSelectedProjectKey] = useState<string>("");
  const [creatingThread, setCreatingThread] = useState(false);

  const [commandDraft, setCommandDraft] = useState("");
  const commandBoxRef = useRef<HTMLDivElement | null>(null);
  const [attachSituation, setAttachSituation] = useState(true);
  const [dispatching, setDispatching] = useState(false);

  const [templateFormOpen, setTemplateFormOpen] = useState(false);
  const [templateTitle, setTemplateTitle] = useState("");
  const [templateTag, setTemplateTag] = useState("");
  const [templateContent, setTemplateContent] = useState("");
  const [templateIncludeSituation, setTemplateIncludeSituation] = useState(true);
  const [confirmingResetTemplates, setConfirmingResetTemplates] = useState(false);

  const connectedSet = new Set<EnvironmentId>(connectedEnvironmentIds);
  const liveProjects = projects.filter((project) => project.archivedAt == null);
  const projectByKey = new Map<string, EnvironmentProject>();
  const projectTitleByKey = new Map<string, string>();
  for (const project of projects) {
    const key = `${project.environmentId}:${project.id}`;
    projectByKey.set(key, project);
    projectTitleByKey.set(key, getProjectDisplayTitle(project, t("No project")));
  }

  const defaultProject =
    liveProjects.find((project) => connectedSet.has(project.environmentId)) ??
    liveProjects[0] ??
    null;
  const effectiveProjectKey =
    selectedProjectKey.length > 0 && projectByKey.has(selectedProjectKey)
      ? selectedProjectKey
      : defaultProject !== null
        ? `${defaultProject.environmentId}:${defaultProject.id}`
        : "";
  const effectiveProject =
    effectiveProjectKey.length > 0 ? (projectByKey.get(effectiveProjectKey) ?? null) : null;

  const pinnedBinding = orchestrator.pinnedThreadRef;
  const pinnedThread =
    pinnedBinding !== null
      ? (threads.find(
          (thread) =>
            thread.deletedAt == null &&
            thread.environmentId === pinnedBinding.environmentId &&
            thread.id === pinnedBinding.threadId,
        ) ?? null)
      : null;

  const pinnedStatus = pinnedThread ? classifyPersonalActiveThread(pinnedThread) : null;
  const pinnedStatusKind: PersonalThreadStatusKind | "idle" = pinnedStatus?.kind ?? "idle";
  const pinnedProjectTitle = pinnedThread
    ? (projectTitleByKey.get(`${pinnedThread.environmentId}:${pinnedThread.projectId}`) ??
      t("No project"))
    : pinnedBinding?.projectKey
      ? (projectTitleByKey.get(pinnedBinding.projectKey) ?? t("No project"))
      : null;
  const pinnedEnvOnline =
    pinnedBinding !== null && connectedSet.has(pinnedBinding.environmentId as EnvironmentId);
  const pinnedEnvId = pinnedThread?.environmentId ?? null;
  const pinnedThreadId = pinnedThread?.id ?? null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the orchestrator command composer in the unified focused composer registry
  useEffect(() => {
    const draftTarget =
      pinnedEnvId !== null && pinnedThreadId !== null
        ? scopeThreadRef(pinnedEnvId, pinnedThreadId)
        : null;
    return registerActiveComposerTarget({
      id: "orchestrator:command",
      kind: "orchestrator",
      draftTarget,
      insertText: (snippet) => {
        setCommandDraft((prev) => appendComposerSnippet(prev, snippet));
        return true;
      },
      focus: () => {
        commandBoxRef.current?.querySelector<HTMLTextAreaElement>("textarea")?.focus();
      },
    });
  }, [pinnedEnvId, pinnedThreadId, commandBoxRef]);

  const activeSummary = summarizePersonalActiveThreads(threads);
  const activeProjectKeys = new Set(
    activeSummary.ordered.map(({ thread }) => `${thread.environmentId}:${thread.projectId}`),
  );
  const situationSummary: OrchestratorSituationSummary = {
    runningCount: activeSummary.running.length,
    attentionCount: activeSummary.attention.length,
    errorCount: activeSummary.error.length,
    items: activeSummary.ordered.map(({ thread, status }) => ({
      kind: status.kind,
      projectTitle:
        projectTitleByKey.get(`${thread.environmentId}:${thread.projectId}`) ?? t("No project"),
      threadTitle: thread.title.trim() || t("Untitled thread"),
    })),
  };

  const bindableThreads = pickerOpen
    ? rankBindableThreads(threads, projectTitleByKey, threadQuery).slice(0, 60)
    : [];

  const openThreadPrimary = (environmentId: EnvironmentId, threadId: ThreadId) => {
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(environmentId, threadId)),
    });
  };

  const openThreadSplit = (
    environmentId: EnvironmentId,
    threadId: ThreadId,
    title?: string | undefined,
  ) => {
    dispatchOpenInSplitEvent({ environmentId, threadId, title });
    const mainHref = getMainAppHref();
    if (mainHref !== null && mainHref !== "/") {
      void navigateToMainApp();
      return;
    }
    openThreadPrimary(environmentId, threadId);
  };

  const handleBindThread = (thread: EnvironmentThreadShell) => {
    setPinnedOrchestratorThread({
      environmentId: thread.environmentId,
      threadId: thread.id,
      projectKey: `${thread.environmentId}:${thread.projectId}`,
      title: thread.title.trim() || t("Untitled thread"),
    });
    setPickerOpen(false);
    setThreadQuery("");
    toastManager.add({
      type: "success",
      title: t("Master thread bound toast"),
      description: thread.title.trim() || t("Untitled thread"),
    });
  };

  const handleUnbindThread = () => {
    setPinnedOrchestratorThread(null);
    toastManager.add({
      type: "info",
      title: t("Master thread unbound toast"),
    });
  };

  const handleCreateAndBindMaster = async () => {
    if (creatingThread || !effectiveProject) return;
    const environmentId = effectiveProject.environmentId;
    if (!connectedSet.has(environmentId)) {
      toastManager.add({
        type: "warning",
        title: t("Environment offline"),
        description: effectiveProject.title,
      });
      return;
    }
    if (!readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) {
      toastManager.add({
        type: "warning",
        title: t("No operate permission"),
      });
      return;
    }
    const serverConfig = serverConfigsByEnv.get(environmentId);
    const modelSelection = resolveModelSelectionForProject(effectiveProject, serverConfig);
    if (!modelSelection) {
      toastManager.add({
        type: "warning",
        title: t("No ready provider for project"),
      });
      return;
    }

    const projectSettings = resolveProjectSettings(
      serverConfig?.settings ?? DEFAULT_SERVER_SETTINGS,
      effectiveProject.id,
      effectiveProject,
    );
    const threadId = newThreadId();
    const title = `${t("Default master thread title")} · ${effectiveProject.title}`;
    const createdAt = new Date().toISOString();

    setCreatingThread(true);
    const result = await createThreadCommand({
      environmentId,
      input: {
        threadId,
        projectId: effectiveProject.id,
        title,
        modelSelection,
        runtimeMode: projectSettings.settings.defaultRuntimeMode ?? DEFAULT_RUNTIME_MODE,
        interactionMode: DEFAULT_INTERACTION_MODE,
        branch: null,
        worktreePath: null,
        createdAt,
      },
    });
    setCreatingThread(false);

    if (result._tag === "Failure") {
      const error = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: t("Master thread create failed"),
        description: error instanceof Error ? error.message : undefined,
      });
      return;
    }

    setPinnedOrchestratorThread({
      environmentId,
      threadId,
      projectKey: `${environmentId}:${effectiveProject.id}`,
      title,
    });
    toastManager.add({
      type: "success",
      title: t("Master thread created toast"),
      description: title,
    });
  };

  const handlePrefillPrompt = async (promptText: string) => {
    const trimmed = promptText.trim();
    if (trimmed.length === 0) return;

    if (pinnedBinding !== null) {
      if (pinnedThread === null) {
        toastManager.add({
          type: "warning",
          title: t("Master thread missing warning"),
        });
        return;
      }
      const targetRef = scopeThreadRef(
        pinnedBinding.environmentId as EnvironmentId,
        pinnedBinding.threadId as ThreadId,
      );
      const store = useComposerDraftStore.getState();
      const existing = store.getComposerDraft(targetRef)?.prompt ?? "";
      store.setPrompt(targetRef, appendPromptText(existing, trimmed));
      toastManager.add({
        type: "success",
        title: t("Draft prefilled toast"),
      });
      openThreadPrimary(targetRef.environmentId, targetRef.threadId);
      return;
    }

    if (effectiveProject !== null) {
      const projectRef = scopeProjectRef(effectiveProject.environmentId, effectiveProject.id);
      const opened = await handleNewThread(projectRef, { prompt: trimmed });
      if (opened) {
        toastManager.add({
          type: "success",
          title: t("Draft prefilled toast"),
        });
      }
      return;
    }

    toastManager.add({
      type: "warning",
      title: t("Bind master thread first"),
    });
  };

  const handleDispatchPromptDirect = async (promptText: string, clearComposerAfter = false) => {
    const trimmed = promptText.trim();
    if (trimmed.length === 0 || dispatching) return;

    if (pinnedBinding === null) {
      toastManager.add({
        type: "warning",
        title: t("Bind master thread first"),
      });
      return;
    }

    if (pinnedThread === null) {
      toastManager.add({
        type: "warning",
        title: t("Master thread missing warning"),
      });
      return;
    }

    const environmentId = pinnedBinding.environmentId as EnvironmentId;
    const threadId = pinnedBinding.threadId as ThreadId;
    if (!connectedSet.has(environmentId)) {
      toastManager.add({
        type: "warning",
        title: t("Environment offline"),
      });
      return;
    }
    if (!readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) {
      toastManager.add({
        type: "warning",
        title: t("No operate permission"),
      });
      return;
    }

    setDispatching(true);
    const result = await startTurnCommand({
      environmentId,
      input: {
        threadId,
        message: {
          messageId: newMessageId(),
          role: "user",
          text: trimmed,
          attachments: [],
        },
        ...(pinnedThread?.modelSelection ? { modelSelection: pinnedThread.modelSelection } : {}),
        runtimeMode: pinnedThread?.runtimeMode ?? DEFAULT_RUNTIME_MODE,
        interactionMode: pinnedThread?.interactionMode ?? DEFAULT_INTERACTION_MODE,
        createdAt: new Date().toISOString(),
      },
    });
    setDispatching(false);

    if (result._tag === "Failure") {
      const error = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: t("Dispatch failed"),
        description: error instanceof Error ? error.message : undefined,
      });
      return;
    }

    if (clearComposerAfter) {
      setCommandDraft("");
    }
    toastManager.add({
      type: "success",
      title: t("Dispatched to master"),
    });
  };

  const handleCopyPrompt = async (promptText: string) => {
    const ok = await copyTextToClipboard(promptText);
    toastManager.add({
      type: ok ? "success" : "warning",
      title: ok ? t("Copied to clipboard") : t("Copy failed"),
    });
  };

  const buildPromptForTemplate = (template: OrchestratorQuickTemplate): string =>
    buildOrchestratorDispatchPrompt({
      templateContent: template.content,
      includeSituationContext: template.includeSituationContext,
      situation: situationSummary,
      locale,
    });

  const handleQuoteThread = (thread: EnvironmentThreadShell, kind: PersonalThreadStatusKind) => {
    const projectTitle =
      projectTitleByKey.get(`${thread.environmentId}:${thread.projectId}`) ?? t("No project");
    const statusLabel =
      kind === "attention"
        ? t("Needs attention")
        : kind === "error"
          ? t("Status error")
          : t("Status running");
    const snippet = t("Situation item line", {
      status: statusLabel,
      project: projectTitle,
      title: thread.title.trim() || t("Untitled thread"),
    });
    setCommandDraft((prev) => appendPromptText(prev, snippet));
    toastManager.add({
      type: "info",
      title: t("Quoted into command"),
    });
  };

  const handleSaveNewTemplate = () => {
    const created = addOrchestratorTemplate({
      title: templateTitle,
      tag: templateTag,
      content: templateContent,
      includeSituationContext: templateIncludeSituation,
    });
    if (!created) return;
    setTemplateTitle("");
    setTemplateTag("");
    setTemplateContent("");
    setTemplateIncludeSituation(true);
    setTemplateFormOpen(false);
    toastManager.add({
      type: "success",
      title: t("Template added toast"),
      description: created.title,
    });
  };

  const handleDeleteTemplate = (template: OrchestratorQuickTemplate) => {
    if (!deleteOrchestratorTemplate(template.id)) return;
    toastManager.add({
      type: "info",
      title: t("Template deleted toast"),
      description: template.title,
    });
  };

  const handleResetTemplates = () => {
    resetOrchestratorTemplates(locale);
    setConfirmingResetTemplates(false);
    toastManager.add({
      type: "success",
      title: t("Templates reset toast"),
    });
  };

  const statusTextForKind = (kind: PersonalThreadStatusKind | "idle"): string => {
    if (kind === "attention") return t("Needs attention");
    if (kind === "error") return t("Status error");
    if (kind === "running") return t("Status running");
    return t("Status idle");
  };

  const composedDirectPrompt = buildOrchestratorDispatchPrompt({
    templateContent: commandDraft,
    includeSituationContext: attachSituation,
    situation: situationSummary,
    locale,
  });

  const canSaveTemplate = templateTitle.trim().length > 0 && templateContent.trim().length > 0;
  const visibleSituationEntries = activeSummary.ordered.slice(0, MAX_SITUATION_PREVIEW_ITEMS);
  const hiddenSituationCount = Math.max(
    0,
    activeSummary.ordered.length - visibleSituationEntries.length,
  );

  return (
    <SidebarInset
      className={cn("min-h-0 overflow-hidden overscroll-y-none", embedded ? "flex-1" : "h-dvh")}
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        {!embedded ? (
          <WorkspacePageHeader
            electron={isElectron}
            showQuota={false}
            className="relative z-20 gap-2 border-b sm:gap-3"
          >
            <div className="flex h-full min-w-0 flex-1 items-center gap-2">
              <h1 className="inline-flex min-w-0 items-center gap-1.5 text-sm font-semibold text-foreground">
                <CompassIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                <span className="truncate">{t("Master orchestrator")}</span>
              </h1>
              <span className="inline-flex shrink-0 items-center">
                <Badge size="sm" variant={pinnedBinding !== null ? "success" : "secondary"}>
                  {pinnedBinding !== null ? t("Bound status") : t("Unbound status")}
                </Badge>
              </span>
            </div>

            <div className="flex h-full shrink-0 items-center gap-1.5 [-webkit-app-region:no-drag]">
              <Button
                size="compact"
                variant="ghost-muted"
                onClick={() => void navigate({ href: "/rooms" })}
              >
                <MessagesSquareIcon aria-hidden />
                <span>{t("Group chat rooms")}</span>
              </Button>
              <Button
                size="compact"
                variant="ghost-muted"
                onClick={() => void navigate({ href: "/board" })}
              >
                <LayoutGridIcon aria-hidden />
                <span className="hidden sm:inline">{overviewText("Panoramic board")}</span>
              </Button>
            </div>
          </WorkspacePageHeader>
        ) : null}

        <div className="min-h-0 min-w-0 flex-1 overflow-y-auto scrollbar-gutter-both px-3 py-4 sm:px-5 sm:py-5">
          <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 pb-safe sm:gap-5">
            <p className="text-xs text-muted-foreground">{t("Master orchestrator subtitle")}</p>

            {/* 1. Pinned Master Thread Card */}
            <section
              aria-label={t("Pinned master thread")}
              className="flex min-w-0 flex-col gap-3 rounded-xl border border-border/70 bg-card/75 p-3 sm:p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <Link2Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                  <h2 className="text-sm font-semibold text-foreground">
                    {t("Pinned master thread")}
                  </h2>
                  {pinnedBinding !== null ? (
                    <Badge size="sm" variant={pinnedEnvOnline ? "success" : "warning"}>
                      {pinnedEnvOnline ? t("Environment online") : t("Environment offline")}
                    </Badge>
                  ) : null}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
                    <PopoverTrigger
                      render={
                        <Button size="xs" variant="outline">
                          <span>
                            {pinnedBinding !== null
                              ? t("Change master thread")
                              : t("Bind master thread")}
                          </span>
                          <ChevronDownIcon aria-hidden />
                        </Button>
                      }
                    />
                    <PopoverPopup side="bottom" align="end" width="md" padding="compact">
                      <PopoverTitle>{t("Select existing thread")}</PopoverTitle>
                      <div className="mt-2 flex flex-col gap-2">
                        <Input
                          size="compact"
                          type="search"
                          value={threadQuery}
                          onChange={(event) => setThreadQuery(event.currentTarget.value)}
                          placeholder={t("Search thread placeholder")}
                          aria-label={t("Search thread placeholder")}
                        />
                        {pickerOpen &&
                          (bindableThreads.length === 0 ? (
                            <p className="py-4 text-center text-xs text-muted-foreground">
                              {t(
                                threadQuery.trim()
                                  ? "No matching threads"
                                  : "No threads available to bind",
                              )}
                            </p>
                          ) : (
                            <ul className="flex max-h-64 flex-col gap-0.5 overflow-y-auto pr-0.5">
                              {bindableThreads.map((thread) => {
                                const status = classifyPersonalActiveThread(thread);
                                const projectTitle =
                                  projectTitleByKey.get(
                                    `${thread.environmentId}:${thread.projectId}`,
                                  ) ?? t("No project");
                                const isCurrent =
                                  pinnedBinding?.environmentId === thread.environmentId &&
                                  pinnedBinding?.threadId === thread.id;
                                return (
                                  <li key={`${thread.environmentId}:${thread.id}`}>
                                    <button
                                      type="button"
                                      onClick={() => handleBindThread(thread)}
                                      className={cn(
                                        "flex w-full cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 text-left outline-none transition-colors focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
                                        isCurrent
                                          ? "bg-accent text-accent-foreground"
                                          : "text-foreground hover:bg-accent/70",
                                      )}
                                    >
                                      <span
                                        aria-hidden
                                        className={cn(
                                          "mt-1.5 size-1.5 shrink-0 rounded-full",
                                          statusDotClassName(status?.kind ?? "idle"),
                                        )}
                                      />
                                      <span className="min-w-0 flex-1">
                                        <span className="block truncate text-xs font-medium">
                                          {thread.title.trim() || t("Untitled thread")}
                                        </span>
                                        <span className="block truncate text-2xs text-muted-foreground">
                                          {projectTitle}
                                        </span>
                                      </span>
                                      {isCurrent ? (
                                        <CheckIcon
                                          aria-hidden
                                          className="mt-0.5 size-3.5 shrink-0 text-primary"
                                        />
                                      ) : null}
                                    </button>
                                  </li>
                                );
                              })}
                            </ul>
                          ))}
                      </div>
                    </PopoverPopup>
                  </Popover>

                  {pinnedBinding !== null ? (
                    <Button size="xs" variant="ghost-muted" onClick={handleUnbindThread}>
                      <UnlinkIcon aria-hidden />
                      <span>{t("Unbind master thread")}</span>
                    </Button>
                  ) : null}
                </div>
              </div>

              {pinnedBinding !== null ? (
                <div className="flex flex-col gap-3 rounded-lg border border-border/60 bg-background/80 p-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        aria-hidden
                        className={cn(
                          "size-2 shrink-0 rounded-full",
                          statusDotClassName(pinnedStatusKind),
                        )}
                      />
                      <span className="min-w-0 truncate text-sm font-semibold text-foreground">
                        {pinnedThread?.title.trim() || pinnedBinding.title || t("Untitled thread")}
                      </span>
                      <Badge size="sm" variant={statusBadgeVariant(pinnedStatusKind)}>
                        {statusTextForKind(pinnedStatusKind)}
                      </Badge>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-2xs text-muted-foreground">
                      {pinnedProjectTitle ? <span>{pinnedProjectTitle}</span> : null}
                      {shortModelLabel(pinnedThread?.modelSelection?.model) ? (
                        <span className="rounded-sm border border-border/60 px-1.5 py-0.5 font-mono">
                          {shortModelLabel(pinnedThread?.modelSelection?.model)}
                        </span>
                      ) : null}
                    </div>

                    {pinnedThread === null ? (
                      <p className="mt-1 flex items-center gap-1.5 text-2xs text-warning-foreground">
                        <WifiOffIcon aria-hidden className="size-3.5 shrink-0" />
                        <span>{t("Master thread missing warning")}</span>
                      </p>
                    ) : null}
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    <Button
                      size="xs"
                      variant="default"
                      onClick={() =>
                        openThreadPrimary(
                          pinnedBinding.environmentId as EnvironmentId,
                          pinnedBinding.threadId as ThreadId,
                        )
                      }
                    >
                      <span>{t("Open in primary")}</span>
                      <ArrowUpRightIcon aria-hidden />
                    </Button>
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() =>
                        openThreadSplit(
                          pinnedBinding.environmentId as EnvironmentId,
                          pinnedBinding.threadId as ThreadId,
                          pinnedThread?.title.trim() || pinnedBinding.title,
                        )
                      }
                    >
                      <Columns2Icon aria-hidden />
                      <span>{t("Open in split")}</span>
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="rounded-lg border border-dashed border-border/80 bg-muted/25 px-3.5 py-3">
                  <p className="text-xs font-medium text-foreground">
                    {t("No master thread bound")}
                  </p>
                  <p className="mt-0.5 text-2xs text-muted-foreground">
                    {t("No master thread hint")}
                  </p>
                </div>
              )}

              {/* Quick create & bind row */}
              <div className="flex flex-col gap-2 border-t border-border/60 pt-3 sm:flex-row sm:flex-wrap sm:items-center">
                <span className="text-2xs font-medium text-muted-foreground">
                  {t("Select project")}
                </span>
                <div className="w-full min-w-0 sm:min-w-44 sm:max-w-xs sm:flex-1">
                  <Select
                    value={effectiveProjectKey}
                    onValueChange={(value) => {
                      if (typeof value === "string") setSelectedProjectKey(value);
                    }}
                    disabled={liveProjects.length === 0}
                  >
                    <SelectTrigger
                      size="compact"
                      className="w-full min-w-0"
                      aria-label={t("Select project")}
                    >
                      <SelectValue>
                        {effectiveProject ? effectiveProject.title : t("No projects available")}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      {liveProjects.map((project) => {
                        const key = `${project.environmentId}:${project.id}`;
                        const online = connectedSet.has(project.environmentId);
                        return (
                          <SelectItem key={key} value={key}>
                            <span className="flex items-center justify-between gap-2">
                              <span className="truncate">{project.title}</span>
                              {!online ? (
                                <span className="text-2xs text-muted-foreground">
                                  {t("Environment offline")}
                                </span>
                              ) : null}
                            </span>
                          </SelectItem>
                        );
                      })}
                    </SelectPopup>
                  </Select>
                </div>
                <div className="flex shrink-0 justify-end sm:justify-start">
                  <Button
                    size="compact"
                    variant="secondary"
                    disabled={creatingThread || effectiveProject === null}
                    onClick={() => void handleCreateAndBindMaster()}
                  >
                    <MessageSquarePlusIcon aria-hidden />
                    <span>
                      {creatingThread ? t("Creating master thread") : t("Create and bind new")}
                    </span>
                  </Button>
                </div>
              </div>
            </section>

            {/* 2. Cross-project live situation bar */}
            <section
              aria-label={t("Cross-project situation")}
              className="flex min-w-0 flex-col gap-3 rounded-xl border border-border/70 bg-card/75 p-3 sm:p-4"
            >
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-foreground">
                  {t("Cross-project situation")}
                </h2>
                <span className="text-2xs tabular-nums text-muted-foreground">
                  {t("{active}/{total} projects", {
                    active: activeProjectKeys.size,
                    total: liveProjects.length,
                  })}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-2.5">
                {(
                  [
                    {
                      key: "running",
                      label: t("Running threads"),
                      count: activeSummary.running.length,
                      activeDot: "bg-sidebar-running-dot",
                    },
                    {
                      key: "attention",
                      label: t("Attention threads"),
                      count: activeSummary.attention.length,
                      activeDot: "bg-warning",
                    },
                    {
                      key: "error",
                      label: t("Error threads"),
                      count: activeSummary.error.length,
                      activeDot: "bg-destructive",
                    },
                    {
                      key: "projects",
                      label: t("Active projects"),
                      count: activeProjectKeys.size,
                      activeDot: "bg-primary",
                    },
                  ] as const
                ).map((metric) => (
                  <div
                    key={metric.key}
                    className="min-w-0 rounded-lg border border-border/60 bg-background/80 p-2.5 sm:p-3"
                  >
                    <div className="flex items-center gap-1.5 text-2xs text-muted-foreground">
                      <span
                        aria-hidden
                        data-situation-dot={metric.count > 0 ? metric.key : "neutral"}
                        className={cn(
                          "size-2 shrink-0 rounded-full",
                          metric.count > 0 ? metric.activeDot : "bg-muted-foreground/35",
                        )}
                      />
                      <span className="truncate">{metric.label}</span>
                    </div>
                    <div
                      className={cn(
                        "mt-1 text-xl font-semibold tabular-nums",
                        metric.count > 0 ? "text-foreground" : "text-muted-foreground",
                      )}
                    >
                      {metric.count}
                    </div>
                  </div>
                ))}
              </div>

              {visibleSituationEntries.length === 0 ? (
                <div className="rounded-lg border border-border/50 bg-muted/25 px-3 py-3 text-center">
                  <p className="text-xs font-medium text-foreground">{t("All threads idle")}</p>
                  <p className="mt-0.5 text-2xs text-muted-foreground">
                    {t("All threads idle hint")}
                  </p>
                </div>
              ) : (
                <div className="flex flex-col gap-1.5">
                  <ul className="flex flex-col gap-1.5">
                    {visibleSituationEntries.map(({ thread, status }) => {
                      const projectTitle =
                        projectTitleByKey.get(`${thread.environmentId}:${thread.projectId}`) ??
                        t("No project");
                      return (
                        <li
                          key={`${thread.environmentId}:${thread.id}`}
                          className="flex flex-col gap-2 rounded-lg border border-border/60 bg-background/80 px-3 py-2 sm:flex-row sm:items-center sm:justify-between"
                        >
                          <div className="flex min-w-0 flex-1 items-center gap-2">
                            <span
                              aria-hidden
                              className={cn(
                                "size-2 shrink-0 rounded-full",
                                statusDotClassName(status.kind),
                              )}
                            />
                            <Badge size="sm" variant={statusBadgeVariant(status.kind)}>
                              {statusTextForKind(status.kind)}
                            </Badge>
                            <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">
                              {thread.title.trim() || t("Untitled thread")}
                            </span>
                            <span className="hidden max-w-36 shrink-0 truncate text-2xs text-muted-foreground sm:inline">
                              {projectTitle}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2 sm:shrink-0 sm:justify-end">
                            <span className="min-w-0 truncate text-2xs text-muted-foreground sm:hidden">
                              {projectTitle}
                            </span>
                            <div className="flex shrink-0 items-center gap-1">
                              <SharedTooltipTrigger
                                label={t("Quote into command")}
                                render={
                                  <Button
                                    size="icon-xs"
                                    variant="ghost-muted"
                                    aria-label={t("Quote into command")}
                                    onClick={() => handleQuoteThread(thread, status.kind)}
                                  >
                                    <QuoteIcon aria-hidden />
                                  </Button>
                                }
                              />
                              <SharedTooltipTrigger
                                label={t("Open in split")}
                                render={
                                  <Button
                                    size="icon-xs"
                                    variant="ghost-muted"
                                    aria-label={t("Open in split")}
                                    onClick={() =>
                                      openThreadSplit(thread.environmentId, thread.id, thread.title)
                                    }
                                  >
                                    <Columns2Icon aria-hidden />
                                  </Button>
                                }
                              />
                              <SharedTooltipTrigger
                                label={t("Open in primary")}
                                render={
                                  <Button
                                    size="icon-xs"
                                    variant="ghost-muted"
                                    aria-label={t("Open in primary")}
                                    onClick={() =>
                                      openThreadPrimary(thread.environmentId, thread.id)
                                    }
                                  >
                                    <ArrowUpRightIcon aria-hidden />
                                  </Button>
                                }
                              />
                            </div>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                  {hiddenSituationCount > 0 ? (
                    <div className="flex justify-end">
                      <Button
                        size="xs"
                        variant="ghost-muted"
                        onClick={() => void navigate({ href: "/overview" })}
                      >
                        <span>{t("More threads count", { count: hiddenSituationCount })}</span>
                        <ArrowUpRightIcon aria-hidden />
                      </Button>
                    </div>
                  ) : null}
                </div>
              )}
            </section>

            {/* 3. Direct dispatch box */}
            <section
              aria-label={t("Quick command dispatch")}
              className="flex min-w-0 flex-col gap-3 rounded-xl border border-border/70 bg-card/75 p-3 sm:p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-foreground">
                  {t("Quick command dispatch")}
                </h2>
                <label
                  htmlFor="orchestrator-attach-situation"
                  className="inline-flex min-h-6 cursor-pointer select-none items-center gap-2 text-xs text-muted-foreground"
                >
                  <span>{t("Attach live situation")}</span>
                  <Switch
                    id="orchestrator-attach-situation"
                    checked={attachSituation}
                    onCheckedChange={setAttachSituation}
                  />
                </label>
              </div>

              <div
                ref={commandBoxRef}
                onFocusCapture={() => markActiveComposerTarget("orchestrator:command")}
                onPointerDownCapture={() => markActiveComposerTarget("orchestrator:command")}
              >
                <Textarea
                  size="sm"
                  rows={3}
                  value={commandDraft}
                  onChange={(event) => setCommandDraft(event.currentTarget.value)}
                  placeholder={t("Quick command placeholder")}
                  aria-label={t("Quick command dispatch")}
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-2xs text-muted-foreground">
                  {pinnedBinding === null
                    ? t("Bind master thread first")
                    : pinnedThread === null
                      ? t("Master thread missing warning")
                      : ""}
                </span>
                <div className="flex w-full flex-wrap items-center justify-end gap-1.5 sm:w-auto">
                  <Button
                    size="xs"
                    variant="ghost-muted"
                    disabled={composedDirectPrompt.length === 0}
                    onClick={() => void handleCopyPrompt(composedDirectPrompt)}
                  >
                    <CopyIcon aria-hidden />
                    <span>{t("Copy command")}</span>
                  </Button>
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={composedDirectPrompt.length === 0 || pinnedThread === null}
                    onClick={() => void handlePrefillPrompt(composedDirectPrompt)}
                  >
                    <ArrowUpRightIcon aria-hidden />
                    <span>{t("Fill draft and open")}</span>
                  </Button>
                  <Button
                    size="xs"
                    variant={
                      dispatching ||
                      pinnedBinding === null ||
                      pinnedThread === null ||
                      !pinnedEnvOnline ||
                      composedDirectPrompt.length === 0
                        ? "secondary"
                        : "default"
                    }
                    disabled={
                      dispatching ||
                      pinnedBinding === null ||
                      pinnedThread === null ||
                      !pinnedEnvOnline ||
                      composedDirectPrompt.length === 0
                    }
                    onClick={() => void handleDispatchPromptDirect(composedDirectPrompt, true)}
                  >
                    <SendIcon aria-hidden />
                    <span>{dispatching ? t("Sending to master") : t("Send to master")}</span>
                  </Button>
                </div>
              </div>
            </section>

            {/* 4. Quick dispatch templates */}
            <section
              aria-label={t("Quick templates")}
              className="flex min-w-0 flex-col gap-3 rounded-xl border border-border/70 bg-card/75 p-3 sm:p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-semibold text-foreground">{t("Quick templates")}</h2>
                  <Badge size="sm" variant="secondary">
                    {orchestrator.templates.length}
                  </Badge>
                </div>

                <div className="flex items-center gap-1.5">
                  {confirmingResetTemplates ? (
                    <>
                      <Button
                        size="xs"
                        variant="ghost"
                        onClick={() => setConfirmingResetTemplates(false)}
                      >
                        {t("Cancel")}
                      </Button>
                      <Button size="xs" variant="destructive" onClick={handleResetTemplates}>
                        {t("Confirm reset")}
                      </Button>
                    </>
                  ) : (
                    <>
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() => setTemplateFormOpen((open) => !open)}
                      >
                        <PlusIcon aria-hidden />
                        <span>{t("Add template")}</span>
                      </Button>
                      <SharedTooltipTrigger
                        label={t("Reset defaults")}
                        render={
                          <Button
                            size="icon-xs"
                            variant="ghost-muted"
                            aria-label={t("Reset defaults")}
                            onClick={() => setConfirmingResetTemplates(true)}
                          >
                            <RotateCcwIcon aria-hidden />
                          </Button>
                        }
                      />
                    </>
                  )}
                </div>
              </div>

              {templateFormOpen ? (
                <div className="flex flex-col gap-2.5 rounded-lg border border-border/70 bg-background/85 p-3">
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <div className="min-w-0 flex-1">
                      <Input
                        size="compact"
                        value={templateTitle}
                        onChange={(event) => setTemplateTitle(event.currentTarget.value)}
                        placeholder={t("Template title placeholder")}
                        aria-label={t("Template title")}
                      />
                    </div>
                    <div className="sm:w-32">
                      <Input
                        size="compact"
                        value={templateTag}
                        onChange={(event) => setTemplateTag(event.currentTarget.value)}
                        placeholder={t("Template tag placeholder")}
                        aria-label={t("Template tag")}
                      />
                    </div>
                  </div>
                  <Textarea
                    size="sm"
                    rows={3}
                    value={templateContent}
                    onChange={(event) => setTemplateContent(event.currentTarget.value)}
                    placeholder={t("Template content placeholder")}
                    aria-label={t("Template content")}
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label
                      htmlFor="new-template-include-situation"
                      className="inline-flex min-h-6 cursor-pointer select-none items-center gap-2 text-xs text-muted-foreground"
                    >
                      <Switch
                        id="new-template-include-situation"
                        checked={templateIncludeSituation}
                        onCheckedChange={setTemplateIncludeSituation}
                      />
                      <span>{t("Include live situation label")}</span>
                    </label>
                    <div className="flex items-center gap-1.5">
                      <Button size="xs" variant="ghost" onClick={() => setTemplateFormOpen(false)}>
                        {t("Cancel")}
                      </Button>
                      <Button
                        size="xs"
                        variant="default"
                        disabled={!canSaveTemplate}
                        onClick={handleSaveNewTemplate}
                      >
                        <CheckIcon aria-hidden />
                        <span>{t("Save")}</span>
                      </Button>
                    </div>
                  </div>
                </div>
              ) : null}

              {orchestrator.templates.length === 0 ? (
                <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-border/70 py-6 text-center">
                  <p className="text-xs text-muted-foreground">{t("No templates yet")}</p>
                  <Button size="xs" variant="outline" onClick={handleResetTemplates}>
                    {t("Reset defaults")}
                  </Button>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  {orchestrator.templates.map((template) => {
                    const assembledPrompt = buildPromptForTemplate(template);
                    return (
                      <article
                        key={template.id}
                        className="flex min-w-0 flex-col justify-between gap-2.5 rounded-lg border border-border/60 bg-background/85 p-3"
                      >
                        <div className="flex min-w-0 flex-col gap-1.5">
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                              <h3 className="min-w-0 truncate text-xs font-semibold text-foreground">
                                {template.title}
                              </h3>
                              {template.tag.length > 0 ? (
                                <Badge size="sm" variant="secondary">
                                  {template.tag}
                                </Badge>
                              ) : null}
                              {template.includeSituationContext ? (
                                <Badge size="sm" variant="info">
                                  {t("With live situation badge")}
                                </Badge>
                              ) : null}
                            </div>
                            <SharedTooltipTrigger
                              label={t("Delete")}
                              render={
                                <Button
                                  size="icon-micro"
                                  variant="ghost-destructive"
                                  aria-label={`${t("Delete")} ${template.title}`}
                                  onClick={() => handleDeleteTemplate(template)}
                                >
                                  <Trash2Icon aria-hidden />
                                </Button>
                              }
                            />
                          </div>
                          <p className="line-clamp-3 break-words text-2xs leading-relaxed text-muted-foreground">
                            {template.content}
                          </p>
                        </div>

                        <Separator />

                        <div className="flex flex-wrap items-center justify-end gap-1.5">
                          <SharedTooltipTrigger
                            label={t("Copy command")}
                            render={
                              <Button
                                size="icon-xs"
                                variant="ghost-muted"
                                aria-label={t("Copy command")}
                                onClick={() => void handleCopyPrompt(assembledPrompt)}
                              >
                                <CopyIcon aria-hidden />
                              </Button>
                            }
                          />
                          <Button
                            size="xs"
                            variant="outline"
                            onClick={() => void handlePrefillPrompt(assembledPrompt)}
                          >
                            <ArrowUpRightIcon aria-hidden />
                            <span>{t("Prefill and open")}</span>
                          </Button>
                          {pinnedBinding !== null && pinnedThread !== null && pinnedEnvOnline ? (
                            <Button
                              size="xs"
                              variant="default"
                              disabled={dispatching}
                              onClick={() => void handleDispatchPromptDirect(assembledPrompt)}
                            >
                              <SendIcon aria-hidden />
                              <span>{t("Dispatch now")}</span>
                            </Button>
                          ) : null}
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        </div>
      </div>
    </SidebarInset>
  );
}
