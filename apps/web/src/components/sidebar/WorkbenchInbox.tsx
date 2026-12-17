import { activeWorkStatus } from "../../sidebarActiveWork";
import { stardustDisplayText } from "@t3tools/shared/stardustDisplayText";
import { uiText } from "../../i18n";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import { useNowMinute } from "../../hooks/useNowMinute";
import { type BoardTask } from "../../taskBoard.logic";
import {
  boardResumeReason,
  boardResumeToken,
  linkedBoardThread,
  threadResumeToken,
  resumeRequestHidden,
} from "../../resumeCard";
import { useResumeCardStore } from "../../resumeCardStore";
import { useInboxRequestLabel } from "./InboxStatusDetail";
import { isInboxReason } from "../../i18n/inboxLabel";
import { useTaskBoard, type InboxThreadRequest } from "../../taskBoard";
import { useAtomValue } from "@effect/atom-react";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { resolveShortcutCommand } from "../../keybindings";
import { isTerminalFocused } from "../../lib/terminalFocus";
import { isEditableFocused } from "../../lib/editableFocus";
import { isCommandPaletteOpen } from "../../commandPaletteBus";
import { isModelPickerOpen } from "../../modelPickerVisibility";
import { sidebarProviderLabel } from "../../sidebarProviderGrouping";
import { useContext, useEffect, useRef, useState } from "react";
import { BookmarkIcon, XIcon, ListFilterIcon } from "lucide-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import type { SidebarThreadSummary } from "../../types";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import { useAllEnvironmentShellsBootstrapped } from "../../state/entities";
import { useEnvironments } from "../../state/environments";
import { useUiStateStore } from "../../uiStateStore";
import {
  inboxReason,
  inboxThreadKey,
  resumableThreads,
  resumeVisits,
  inboxHoldsBackgroundWork,
} from "../../workbenchInbox";
import { useWorkbenchInboxStore } from "../../workbenchInboxStore";
import {
  nextAttentionThread,
  attentionThreadLabel,
  attentionPage,
  attentionTimestamp,
  sortedAttentionThreads,
  sidebarRelativeTime,
} from "../../sidebarInboxPresentation";
import { observeSidebarList } from "~/lib/sidebarListMotion";
import {
  MOTION,
  useInboxCountBounce,
  useInboxExitRows,
  withExitingRows,
} from "~/lib/workbenchMotion";
import { StatusThreadRow } from "./ActiveWorkOverview";
import { useGT } from "gt-react";
import {
  SidebarEnvironmentDisplayContext,
  ThreadProjectNameContext,
} from "./glimmer/sidebarContexts";
import { buildSubtaskTree } from "../../sidebarSubtasks";
import { Menu, MenuTrigger, MenuPopup, MenuRadioGroup, MenuRadioItem } from "../ui/menu";
import { useThreadActions } from "../../hooks/useThreadActions";
import { onOpenRecentWork } from "../../workbenchNavigation";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import { Button } from "../ui/button";
import { Dialog, DialogPopup, DialogTitle, DialogClose } from "../ui/dialog";

// Read the clock only from event handlers and the committed-navigation effect.
const visitTimestamp = () => new Date().toISOString();

export function WorkbenchInbox({
  threads,
  projects,
  activeKey,
  navigate,
  showRecent = true,
  byProject = false,
  activeThreadKeys = null,
  threadJumpLabelByKey = new Map(),
}: {
  threads: readonly SidebarThreadSummary[];
  projects: readonly SidebarProjectSnapshot[];
  activeKey: string | null;
  navigate: (ref: ScopedThreadRef) => void;
  showRecent?: boolean;
  byProject?: boolean;
  activeThreadKeys?: ReadonlySet<string> | null;
  threadJumpLabelByKey?: ReadonlyMap<string, string>;
}) {
  const boardTasks = useTaskBoard((s) => (s.error ? null : s.data));
  const hidden = useResumeCardStore((state) => state.hidden);
  const selected = useResumeCardStore((state) => state.selected);
  const hiddenUntil = useResumeCardStore((state) => state.hiddenUntil);
  const nowMinute = useNowMinute();
  const now = Date.parse(`${nowMinute}:00Z`);
  const boardAttention =
    boardTasks?.tasks.filter(
      (task) =>
        !task.snoozed &&
        (task.state === "user" || task.state === "blocked") &&
        linkedBoardThread(task, threads) !== null &&
        !resumeRequestHidden(
          `board:${task.folder}`,
          boardResumeToken(task),
          hidden,
          hiddenUntil,
          now,
        ),
    ) ?? [];
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const gt = useGT();
  const requestLabel = useInboxRequestLabel();
  const env = useContext(SidebarEnvironmentDisplayContext);
  const names = useContext(ThreadProjectNameContext);
  const [view, setView] = useState<"resume" | null>(null);
  const [showAllAttention, setShowAllAttention] = useState(false);
  const [showAllRecent, setShowAllRecent] = useState(false);
  const [filter, setFilter] = useState("all");
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const [previousKey, setPreviousKey] = useState(activeKey);
  if (previousKey !== activeKey) {
    setPreviousKey(activeKey);
    setCollapsed(new Set());
    setFilter("all");
  }
  const { settleThread, unsettleThread, markThreadUnread, unsnoozeThread } = useThreadActions();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Subscribe to the command that opens the recent-work dialog.
  useEffect(() => onOpenRecentWork(() => setView("resume")), []);
  const visitThread = useAtomCommand(threadEnvironment.visit, { reportFailure: false });
  const [storageError, setStorageError] = useState(false);
  const { saved, visits, acknowledgedErrors, update } = useWorkbenchInboxStore();
  const localVisits = useUiStateStore((state) => state.threadLastVisitedAtById);
  const { environments, isReady } = useEnvironments();
  const bootstrapped = useAllEnvironmentShellsBootstrapped();
  const incomplete =
    !bootstrapped ||
    !isReady ||
    environments.length === 0 ||
    environments.some((environment) => environment.connection.phase !== "connected");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Persist the visit only after navigation commits to the active thread.
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- Display a failed persistence write without recording visits during render.
    if (activeKey) setStorageError(!update("visits", activeKey, visitTimestamp()));
  }, [activeKey, update]);
  const projectByThread = (() => {
    const result = new Map<string, SidebarProjectSnapshot>();
    for (const project of projects)
      for (const key of project.providerThreadKeys ?? []) result.set(key, project);
    return result;
  })();
  const projectByScopedId = (() => {
    const result = new Map<string, SidebarProjectSnapshot>();
    for (const project of projects) {
      result.set(`${project.environmentId}:${project.id}`, project);
      for (const ref of project.memberProjectRefs ?? []) {
        result.set(`${ref.environmentId}:${ref.projectId}`, project);
      }
    }
    return result;
  })();
  const projectNameForThread = (thread: SidebarThreadSummary | null) => {
    if (!thread) return null;
    const project =
      projectByThread.get(inboxThreadKey(thread)) ??
      projectByScopedId.get(`${thread.environmentId}:${thread.projectId}`);
    return (
      names?.get(`${thread.environmentId}:${thread.projectId}`) ||
      project?.displayName?.trim() ||
      project?.title?.trim() ||
      uiText("No project")
    );
  };
  const reasons = (() =>
    new Map(
      threads.map((thread) => [
        inboxThreadKey(thread),
        inboxReason(thread, localVisits[inboxThreadKey(thread)]),
      ]),
    ))();
  // Opening a result updates the normal unread watermark, but only an explicit action
  // resolves Needs you. Retain the exact observed turn, never an older or running turn.
  const retained = threads.filter((thread) => {
    const request = selected[inboxThreadKey(thread)];
    return (
      request?.reason === "有新结果" &&
      !request.boardFolder &&
      // Sub-agent results belong to the parent thread; also clears items recorded before this rule.
      thread.lineage.relationshipToParent !== "subagent" &&
      !thread.deletedAt &&
      !thread.archivedAt &&
      thread.latestRun?.status === "completed" &&
      !inboxHoldsBackgroundWork(thread) &&
      request.token === threadResumeToken(thread, request.reason)
    );
  });
  for (const thread of retained) reasons.set(inboxThreadKey(thread), "有新结果");
  const unread = sortedAttentionThreads(threads, acknowledgedErrors, localVisits);
  const attention = [
    ...unread,
    ...retained.filter(
      (thread) => !unread.some((item) => inboxThreadKey(item) === inboxThreadKey(thread)),
    ),
  ].filter(
    (thread) =>
      !effectiveSnoozed(thread, { now: `${nowMinute}:00Z` }) &&
      !resumeRequestHidden(
        inboxThreadKey(thread),
        threadResumeToken(thread, reasons.get(inboxThreadKey(thread)) ?? "有新结果"),
        hidden,
        hiddenUntil,
        now,
      ),
  );
  const resumeRequest = (thread: SidebarThreadSummary) => {
    const key = inboxThreadKey(thread);
    const reason = reasons.get(key) ?? "有新结果";
    return {
      key,
      token: threadResumeToken(thread, reason),
      ref: scopeThreadRef(thread.environmentId, thread.id),
      title: thread.title,
      reason,
    };
  };
  const openThread = (thread: SidebarThreadSummary) => {
    const request = resumeRequest(thread);
    useResumeCardStore.getState().open(request);
    navigate(request.ref);
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keep the inbox keyboard shortcut listener in sync with current actionable threads.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || isCommandPaletteOpen() || isModelPickerOpen())
        return;
      const command = resolveShortcutCommand(event, keybindings, {
        context: {
          terminalFocus: isTerminalFocused(),
          editableFocus: isEditableFocused(event.target),
        },
      });
      if (command !== "inbox.next") return;
      const target = nextAttentionThread(attention, activeKey);
      if (!target) return;
      event.preventDefault();
      event.stopPropagation();
      const reason = reasons.get(inboxThreadKey(target)) ?? "有新结果";
      const ref = scopeThreadRef(target.environmentId, target.id);
      useResumeCardStore.getState().open({
        key: inboxThreadKey(target),
        token: threadResumeToken(target, reason),
        ref,
        title: target.title,
        reason,
      });
      navigate(ref);
    };
    // Handle inbox navigation before rich-text keymaps consume shifted Mod-I.
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [attention, activeKey, keybindings, navigate, reasons]);
  const requests: InboxThreadRequest[] = attention.map((thread) => {
    const key = inboxThreadKey(thread);
    const reason = reasons.get(key) ?? "有新结果";
    const project = projectByThread.get(key);
    const label = attentionThreadLabel(thread, threads, reason);
    return {
      key,
      ref: scopeThreadRef(thread.environmentId, thread.id),
      title: label.title,
      reason,
      place:
        label.detail ??
        `${project?.displayName ?? uiText("Project")} · ${project?.providerLabel ?? sidebarProviderLabel(thread.modelSelection.instanceId)}`,
      dismissLabel: isInboxReason(reason, "Run failed")
        ? uiText("Acknowledged")
        : isInboxReason(reason, "New results")
          ? uiText("Seen")
          : null,
      dismiss: isInboxReason(reason, "Run failed")
        ? () => change("acknowledgedErrors", thread, thread.latestRun?.runId ?? null)
        : isInboxReason(reason, "New results")
          ? () => void markSeen(thread)
          : null,
    };
  });
  const requestSignature = JSON.stringify(
    requests.map((request) => [request.key, request.reason, request.title, request.place]),
  );
  const publishedSignature = useRef<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Publish conversation requests to the right-panel inbox whenever their visible content changes.
  useEffect(() => {
    if (publishedSignature.current === requestSignature) return;
    publishedSignature.current = requestSignature;
    useTaskBoard.setState({ threadRequests: requests });
  });
  const markSeen = async (thread: SidebarThreadSummary) => {
    const request = resumeRequest(thread);
    const visitedAt = visitTimestamp();
    const result = await visitThread({
      environmentId: thread.environmentId,
      input: { threadId: thread.id, visitedAt },
    });
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) setStorageError(true);
      return;
    }
    useUiStateStore.getState().markThreadVisited(request.key, visitedAt);
    useResumeCardStore.getState().hide(request);
    setStorageError(!update("visits", request.key, visitedAt));
  };
  const completeThread = (thread: SidebarThreadSummary, failed: boolean) => {
    if (failed) change("acknowledgedErrors", thread, thread.latestRun?.runId ?? null);
    else void markSeen(thread);
    void settleThread(scopeThreadRef(thread.environmentId, thread.id));
  };
  const reopenThread = (thread: SidebarThreadSummary) => {
    const ref = scopeThreadRef(thread.environmentId, thread.id);
    void (async () => {
      await unsettleThread(ref);
      markThreadUnread(ref);
    })();
  };
  const visitHistory = (() => resumeVisits(threads, localVisits, visits))();
  const recent = (() => resumableThreads(threads, visitHistory, saved))();
  const current = threads.find((thread) => inboxThreadKey(thread) === activeKey);
  const change = (
    field: "saved" | "acknowledgedErrors",
    thread: SidebarThreadSummary,
    value: string | null,
  ) => setStorageError(!update(field, inboxThreadKey(thread), value));
  const renderRows = (items: readonly SidebarThreadSummary[]) =>
    items.map((thread) => {
      const key = inboxThreadKey(thread);
      const project = projectByThread.get(key);
      const isSaved = Boolean(saved[key]);
      return (
        <li key={key} className="flex items-start gap-1 rounded-md p-1 hover:bg-accent/50">
          <button
            type="button"
            className="min-w-0 flex-1 rounded-md p-1 text-left hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
            onClick={() => {
              navigate(scopeThreadRef(thread.environmentId, thread.id));
              setView(null);
            }}
          >
            <span className="block break-words text-sm font-medium">
              {stardustDisplayText(thread.title) || uiText("Untitled thread")}
            </span>
            <span className="mt-1 block text-xs text-muted-foreground">
              {project?.displayName ?? uiText("Project")} ·{" "}
              {project?.providerLabel ?? thread.modelSelection.instanceId}
              {thread.lineage.relationshipToParent === "subagent" ? uiText(" · Subtask") : ""}
            </span>
            <span className="mt-1 block text-xs text-muted-foreground">
              {isSaved ? uiText("Saved for later") : uiText("Recently visited")} ·{" "}
              {sidebarRelativeTime(visitHistory[key] ?? saved[key] ?? thread.updatedAt)}
            </span>
          </button>
          <div className="flex shrink-0 flex-col items-end gap-1">
            <Button
              size="icon"
              variant={isSaved ? "secondary" : "ghost"}
              aria-label={isSaved ? uiText("Remove saved conversation") : uiText("Saved for later")}
              aria-pressed={isSaved}
              title={isSaved ? uiText("Remove saved conversation") : uiText("Saved for later")}
              onClick={() => change("saved", thread, isSaved ? null : visitTimestamp())}
            >
              <BookmarkIcon />
            </Button>
          </div>
        </li>
      );
    });
  const section = (title: string, items: readonly SidebarThreadSummary[], empty: string) => (
    <section className="space-y-1">
      <h3 className="text-sm font-medium">
        {title} <span className="text-muted-foreground">{items.length}</span>
      </h3>
      {items.length ? (
        <ul className="space-y-1">{renderRows(items)}</ul>
      ) : (
        <p className="text-xs text-muted-foreground">{empty}</p>
      )}
    </section>
  );
  const panel = (
    <DialogPopup showCloseButton={false}>
      <div className="p-4">
        <div className="mb-3 border-b px-1 pb-3 pt-1">
          <div className="flex items-center justify-between gap-2">
            <DialogTitle>{uiText("Recent and saved for later")}</DialogTitle>
            <DialogClose
              render={<Button variant="ghost" size="icon" aria-label={uiText("Close panel")} />}
            >
              <XIcon />
            </DialogClose>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {uiText("Find recently visited or saved conversations.")}
          </p>
        </div>
        <div className="max-h-[min(65vh,640px)] space-y-4 overflow-y-auto px-1 pb-2">
          {incomplete ? (
            <p role="status" className="rounded-md border p-3 text-sm">
              {uiText("Some connections are still starting. Cached results may be incomplete.")}
            </p>
          ) : null}
          {storageError ? (
            <p role="alert" className="text-sm text-destructive">
              {uiText("Couldn’t save locally. Check browser storage and try again.")}
            </p>
          ) : null}

          <>
            {current ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  change("saved", current, saved[inboxThreadKey(current)] ? null : visitTimestamp())
                }
              >
                {saved[inboxThreadKey(current)]
                  ? uiText("Stop saving this conversation")
                  : uiText("Save this conversation for later")}
              </Button>
            ) : null}
            {section(
              uiText("Saved for later"),
              recent.filter((thread) => saved[inboxThreadKey(thread)]),
              uiText("Bookmark work to return to it later. Remove the bookmark anytime."),
            )}
            {section(
              uiText("Recently visited"),
              recent.filter((thread) => !saved[inboxThreadKey(thread)]).slice(0, 20),
              uiText("Conversations you open appear here."),
            )}
            <p className="text-xs text-muted-foreground">
              {uiText(
                "Bookmarks and visits are saved on this device and leave task completion unchanged.",
              )}
            </p>
          </>
        </div>
      </div>
    </DialogPopup>
  );
  const openBoardTask = (task: BoardTask) => {
    const thread = linkedBoardThread(task, threads);
    if (!thread) return;
    const ref = scopeThreadRef(thread.environmentId, thread.id);
    useResumeCardStore.getState().open({
      key: `board:${task.folder}`,
      token: boardResumeToken(task),
      ref,
      title: task.title,
      reason: boardResumeReason(task),
      boardFolder: task.folder,
    });
    navigate(ref);
  };
  const tree = buildSubtaskTree(
    threads.filter(
      (thread) =>
        !byProject &&
        (!activeThreadKeys || activeThreadKeys.has(inboxThreadKey(thread))) &&
        (!thread.archivedAt || activeWorkStatus(thread)),
    ),
  );
  const attentionKeys = new Set(attention.map(inboxThreadKey));
  const boardByKey = new Map<string, BoardTask>();
  for (const task of boardAttention) {
    const thread = linkedBoardThread(task, threads);
    if (thread && !boardByKey.has(inboxThreadKey(thread)))
      boardByKey.set(inboxThreadKey(thread), task);
  }
  const requestByRoot = new Map<string, SidebarThreadSummary>();
  const runningByRoot = new Map<string, SidebarThreadSummary>();
  const addRequest = (thread: SidebarThreadSummary) => {
    if (!tree.byKey.has(inboxThreadKey(thread))) return;
    const rootKey = inboxThreadKey(tree.rootFor(thread));
    if (!requestByRoot.has(rootKey)) requestByRoot.set(rootKey, thread);
  };
  for (const thread of attention) addRequest(thread);
  for (const [key, thread] of tree.byKey) {
    if (boardByKey.has(key)) addRequest(thread);
    if (activeWorkStatus(thread)) {
      const rootKey = inboxThreadKey(tree.rootFor(thread));
      if (key === rootKey || !runningByRoot.has(rootKey)) runningByRoot.set(rootKey, thread);
    }
  }
  const active = activeKey ? tree.byKey.get(activeKey) : undefined;
  const activeRoot = active ? inboxThreadKey(tree.rootFor(active)) : null;
  const ancestors = new Set<string>();
  let parent = activeKey ? tree.parentByKey.get(activeKey) : undefined;
  while (parent) {
    ancestors.add(inboxThreadKey(parent));
    parent = tree.parentByKey.get(inboxThreadKey(parent));
  }
  const snoozed = (thread: SidebarThreadSummary) =>
    effectiveSnoozed(thread, { now: `${nowMinute}:00Z` });
  const done = (thread: SidebarThreadSummary) =>
    thread.settledOverride === "settled" || thread.settledAt != null;
  const recentRoots = tree.roots
    .filter((thread) => {
      const key = inboxThreadKey(thread);
      return !requestByRoot.has(key) && !runningByRoot.has(key);
    })
    .sort(
      (a, b) =>
        Number(Boolean(b.pinnedAt)) - Number(Boolean(a.pinnedAt)) ||
        (a.pinOrderKey ?? "").localeCompare(b.pinOrderKey ?? "") ||
        b.updatedAt.localeCompare(a.updatedAt),
    );
  const filters = [
    { id: "all", label: uiText("All"), matches: () => true },
    {
      id: "pinned",
      label: uiText("Pinned"),
      matches: (t: SidebarThreadSummary) => Boolean(t.pinnedAt),
    },
    { id: "snoozed", label: uiText("Snoozed"), matches: snoozed },
    { id: "done", label: uiText("Done"), matches: done },
    {
      id: "today",
      label: uiText("Done today"),
      matches: (t: SidebarThreadSummary) =>
        done(t) &&
        t.settledAt != null &&
        new Date(t.settledAt).toDateString() === new Date(now).toDateString(),
    },
  ];
  const selectedFilter = filters.find((item) => item.id === filter) ?? filters[0]!;
  const filtered = recentRoots.filter(selectedFilter.matches);
  const recentRows = showAllRecent
    ? filtered
    : filtered.filter((thread, index) => index < 10 || inboxThreadKey(thread) === activeRoot);
  const runningRows = tree.roots
    .filter(
      (thread) =>
        runningByRoot.has(inboxThreadKey(thread)) && !requestByRoot.has(inboxThreadKey(thread)),
    )
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const attentionRows = [...requestByRoot].map(([key, request], index) => ({
    key,
    index,
    thread: tree.rootFor(request),
  }));
  const badgeRef = useInboxCountBounce(attentionRows.length);
  const preview = attentionPage(attentionRows, showAllAttention);
  const page =
    preview.hidden && attentionRows.slice(preview.rows.length).some((row) => row.key === activeRoot)
      ? attentionPage(attentionRows, true)
      : preview;
  const exiting = useInboxExitRows(
    page.rows,
    new Set(tree.byKey.keys()),
    (row) => row.thread.title,
    MOTION.exit,
  );
  const displayedRows = withExitingRows(page.rows, exiting);
  const isExpanded = (key: string) =>
    expanded.has(key) || (ancestors.has(key) && !collapsed.has(key));
  const toggle = (key: string) => {
    const open = isExpanded(key);
    setExpanded((current) => {
      const next = new Set(current);
      if (open) next.delete(key);
      else next.add(key);
      return next;
    });
    setCollapsed((current) => {
      const next = new Set(current);
      if (open) next.add(key);
      else next.delete(key);
      return next;
    });
  };
  const flatten = (roots: readonly SidebarThreadSummary[]) => {
    const result: { thread: SidebarThreadSummary; depth: number }[] = [];
    const append = (thread: SidebarThreadSummary, depth: number) => {
      result.push({ thread, depth });
      const key = inboxThreadKey(thread);
      if (isExpanded(key))
        for (const child of tree.children.get(key) ?? []) append(child, depth + 1);
    };
    for (const root of roots) append(root, 0);
    return result;
  };
  const needsRows = flatten(displayedRows.map((row) => row.thread));
  const workingRows = flatten(runningRows);
  const historyRows = flatten(recentRows);
  const orderedKeys = [...needsRows, ...workingRows, ...historyRows].map((row) =>
    inboxThreadKey(row.thread),
  );
  const renderRow = ({ thread, depth }: (typeof needsRows)[number]) => {
    const key = inboxThreadKey(thread);
    const boardTask = boardByKey.get(key);
    const reason =
      attentionKeys.has(key) || !tree.byKey.has(key)
        ? (reasons.get(key) ?? inboxReason(thread))
        : null;
    const descendant = requestByRoot.get(key);
    const delegated = descendant && descendant !== thread && !reason && !boardTask;
    const descendantReason = delegated
      ? (reasons.get(inboxThreadKey(descendant)) ?? inboxReason(descendant))
      : null;
    const pending = reason ?? (boardTask ? boardResumeReason(boardTask) : null);
    const running = runningByRoot.get(key) ?? (activeWorkStatus(thread) ? thread : null);
    const status =
      isInboxReason(pending, "Run failed") ||
      (delegated && isInboxReason(descendantReason, "Run failed"))
        ? "failed"
        : pending === "有新结果"
          ? "result"
          : pending || delegated
            ? "needs-you"
            : running
              ? "running"
              : snoozed(thread)
                ? "snoozed"
                : done(thread)
                  ? "done"
                  : "recent";
    const request = pending
      ? requestLabel(thread, pending)
      : delegated
        ? requestLabel(descendant, reasons.get(inboxThreadKey(descendant)) ?? "Needs an answer")
        : status === "snoozed"
          ? uiText("Snoozed")
          : status === "done"
            ? uiText("Done")
            : null;
    const leaving = !tree.byKey.has(key);
    const machine =
      thread.environmentId === env.primaryEnvironmentId
        ? null
        : env.environmentLabelById.get(thread.environmentId)?.trim() || null;
    return (
      <StatusThreadRow
        key={key}
        thread={thread}
        active={!leaving && activeKey === key}
        project={stardustDisplayText(projectNameForThread(thread) ?? uiText("No project"))}
        machine={machine}
        depth={depth}
        status={status}
        request={request}
        boardFolder={boardTask?.folder}
        runningThread={running ?? undefined}
        timestamp={
          pending
            ? (boardTask?.state_since ?? attentionTimestamp(thread))
            : (running?.runtime?.activityStartedAt ?? thread.updatedAt)
        }
        childCount={tree.children.get(key)?.length ?? 0}
        expanded={isExpanded(key)}
        toggle={() => toggle(key)}
        open={() => {
          if (reason || (delegated && isInboxReason(descendantReason, "Run failed")))
            openThread(delegated ? descendant : thread);
          else if (boardTask) openBoardTask(boardTask);
          else navigate(scopeThreadRef(thread.environmentId, thread.id));
        }}
        complete={() => {
          if (reason || (delegated && isInboxReason(descendantReason, "Run failed")))
            completeThread(delegated ? descendant : thread, status === "failed");
          else void settleThread(scopeThreadRef(thread.environmentId, thread.id));
        }}
        restore={() => {
          if (status === "snoozed")
            void unsnoozeThread(scopeThreadRef(thread.environmentId, thread.id));
          else reopenThread(thread);
        }}
        orderedKeys={orderedKeys}
        jumpLabel={threadJumpLabelByKey.get(key) ?? null}
        leaving={leaving}
      />
    );
  };
  const heading =
    "flex min-w-0 items-center gap-2 px-2 pt-3 pb-1 font-semibold text-sidebar-muted-foreground";
  const countClass = "shrink-0 text-xs font-normal tabular-nums text-sidebar-muted-foreground";
  return (
    <>
      {!byProject ? (
        <>
          {incomplete ? (
            <p role="status" className="px-2 pt-2 text-xs text-sidebar-muted-foreground">
              {uiText("Connection pending. Some statuses may be out of date.")}
            </p>
          ) : null}
          {needsRows.length ? (
            <section>
              <h3 className={heading} data-sidebar-cap="">
                <span>{uiText("Needs your attention")}</span>
                <span
                  className={countClass}
                  aria-label={uiText("{count} items", { count: attentionRows.length })}
                  ref={badgeRef}
                >
                  {attentionRows.length}
                </span>
              </h3>
              <ul
                ref={observeSidebarList}
                className="relative"
                aria-label={uiText("Conversations that need my attention")}
              >
                {needsRows.map(renderRow)}
              </ul>
              {page.hidden > 0 || showAllAttention ? (
                <Button
                  variant="ghost-muted"
                  size="sm"
                  aria-expanded={showAllAttention}
                  onClick={() => setShowAllAttention(!showAllAttention)}
                >
                  {showAllAttention
                    ? uiText("Show less")
                    : uiText("{hidden} more", { hidden: page.hidden })}
                </Button>
              ) : null}
            </section>
          ) : null}
          {storageError ? (
            <p role="alert" className="px-2 py-1 text-xs text-destructive">
              {uiText("Couldn’t save locally. Check browser storage and try again.")}
            </p>
          ) : null}
          {workingRows.length > 0 ? (
            <section>
              <h3 data-sidebar-cap="" className={heading}>
                {uiText("In progress")}
                <span className={countClass}>{runningRows.length}</span>
              </h3>
              <ul ref={observeSidebarList} aria-label={uiText("Active tasks")}>
                {workingRows.map(renderRow)}
              </ul>
            </section>
          ) : null}
          {showRecent || activeThreadKeys ? (
            <section>
              <div className="flex items-center justify-between">
                <h3 data-sidebar-cap="" className={heading}>
                  <span className="truncate">
                    {filter === "all" ? uiText("Recent") : selectedFilter.label}
                  </span>
                  <span className={countClass}>{filtered.length}</span>
                </h3>
                <Menu>
                  <MenuTrigger
                    render={
                      <Button variant="ghost-muted" size="icon-sm" aria-label={uiText("Filter")} />
                    }
                  >
                    <ListFilterIcon />
                  </MenuTrigger>
                  <MenuPopup align="end">
                    <MenuRadioGroup
                      value={filter}
                      onValueChange={(value) => {
                        setFilter(String(value));
                        setShowAllRecent(false);
                      }}
                    >
                      {filters.map((item) => (
                        <MenuRadioItem key={item.id} value={item.id}>
                          {item.label}
                        </MenuRadioItem>
                      ))}
                    </MenuRadioGroup>
                  </MenuPopup>
                </Menu>
              </div>
              {historyRows.length ? (
                <ul ref={observeSidebarList}>{historyRows.map(renderRow)}</ul>
              ) : !incomplete && !activeThreadKeys ? (
                <p className="px-2 py-3 text-sm text-sidebar-muted-foreground">
                  {uiText("No conversations yet")}
                </p>
              ) : null}
              {filtered.length > 10 ? (
                <Button
                  size="sm"
                  variant="ghost-muted"
                  aria-expanded={showAllRecent}
                  onClick={() => setShowAllRecent(!showAllRecent)}
                >
                  {showAllRecent ? uiText("Show less") : gt("View all")}
                </Button>
              ) : null}
            </section>
          ) : null}
        </>
      ) : null}
      <Dialog open={view === "resume"} onOpenChange={(open) => setView(open ? "resume" : null)}>
        {panel}
      </Dialog>
    </>
  );
}
