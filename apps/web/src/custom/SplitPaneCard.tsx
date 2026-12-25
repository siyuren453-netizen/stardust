import { RegistryContext, useAtomValue } from "@effect/atom-react";
import {
  parseScopedThreadKey,
  scopeThreadRef,
  scopedThreadKey,
} from "@t3tools/client-runtime/environment";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId, ScopedThreadRef, ThreadId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import type { AtomRegistry } from "effect/reactivity";
import { T } from "gt-react";
import { PlusIcon, WifiOffIcon } from "lucide-react";
import {
  type PointerEvent as ReactPointerEvent,
  use,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import ChatView from "../components/ChatView";
import type { ChatComposerHandle } from "../components/chat/ChatComposer";
import {
  BackgroundThreadContext,
  HiddenThreadContext,
  SplitChatPaneContext,
  SplitManagedHeaderContext,
} from "../components/chat/backgroundThread";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Spinner } from "../components/ui/spinner";
import { type DraftId, useComposerDraftStore } from "../composerDraftStore";
import { ComposerHandleContext } from "../composerHandleContext";
import { useUiText } from "../i18n/useUiText";
import { cn } from "../lib/utils";
import { useProjects, useQuietThreadShell, useVisibleThreadShells } from "../state/entities";
import { useConnectedEnvironmentIds } from "../state/environments";
import { environmentUnreachableAtom, useEnvironmentPresentation } from "../state/presentation";
import { environmentThreadShells, useEnvironmentThread } from "../state/threads";
import { classifyPersonalActiveThread } from "./activeThreadStatus";
import { markActiveComposerTarget } from "./activeComposerRegistry";
import { useSplitWorkbenchText, type SplitWorkbenchCopyKey } from "./i18n/splitWorkbenchText";
import { SemanticEdgeGlow, resolveSemanticEdgeGlowTone } from "./SemanticEdgeGlow";
import { SplitPaneToolbarTargetContext } from "./splitPaneControlsPortal";
import { SplitPaneTabBar, type SplitPaneTabBarProps } from "./SplitPaneTabBar";
import {
  isSameSplitPaneTarget,
  type SplitDirection,
  type SplitPaneSlot,
  type SplitPaneTabGroup,
  type SplitPaneTarget,
} from "./splitWorkbench";

export type PaneThreadStatusKind = "attention" | "error" | "running" | "done" | "idle";

export function resolvePaneThreadStatus(
  thread: EnvironmentThreadShell | null,
): PaneThreadStatusKind {
  if (!thread) return "idle";
  const active = classifyPersonalActiveThread(thread);
  if (active?.kind === "attention") return "attention";
  if (active?.kind === "error") return "error";
  if (active?.kind === "running") return "running";
  return resolveSemanticEdgeGlowTone(thread) === "done" ? "done" : "idle";
}

export function statusDotClassName(kind: PaneThreadStatusKind): string {
  switch (kind) {
    case "attention":
      return "bg-warning";
    case "error":
      return "bg-destructive";
    case "done":
      return "bg-success";
    case "running":
      return "bg-primary";
    case "idle":
      return "bg-muted-foreground/45";
  }
}

const STATUS_SHORT_LABEL_KEYS = new Map<PaneThreadStatusKind, SplitWorkbenchCopyKey>([
  ["attention", "Waiting"],
  ["error", "Error"],
  ["running", "Running"],
  ["done", "Done"],
  ["idle", "Idle"],
]);

function statusShortLabelKey(kind: PaneThreadStatusKind): SplitWorkbenchCopyKey {
  return STATUS_SHORT_LABEL_KEYS.get(kind)!;
}

interface RankedThreadChoice {
  readonly thread: EnvironmentThreadShell;
  readonly status: PaneThreadStatusKind;
  readonly priority: number;
  readonly projectTitle: string | null;
}

function rankThreadChoices(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  projectTitleByKey: ReadonlyMap<string, string>,
  connectedEnvironmentIds: ReadonlySet<EnvironmentId>,
  query: string,
): {
  readonly prioritized: readonly RankedThreadChoice[];
  readonly recent: readonly RankedThreadChoice[];
} {
  const normalizedQuery = query.trim().toLowerCase();
  const ranked: RankedThreadChoice[] = [];

  for (const thread of threads) {
    if (thread.deletedAt != null || thread.archivedAt != null) continue;
    const projectTitle =
      projectTitleByKey.get(`${thread.environmentId}:${thread.projectId}`) ?? null;
    if (normalizedQuery.length > 0) {
      const hayTitle = thread.title.toLowerCase();
      const hayProject = (projectTitle ?? "").toLowerCase();
      if (!hayTitle.includes(normalizedQuery) && !hayProject.includes(normalizedQuery)) {
        continue;
      }
    }

    const status = resolvePaneThreadStatus(thread);
    const connected = connectedEnvironmentIds.has(thread.environmentId);
    let priority = connected ? 4 : 5;
    if (status === "attention") priority = 0;
    else if (status === "error") priority = 1;
    else if (status === "running") priority = 2;
    else if (status === "done") priority = 3;

    ranked.push({ thread, status, priority, projectTitle });
  }

  ranked.sort((left, right) => {
    if (left.priority !== right.priority) {
      return left.priority - right.priority;
    }
    const rightMs = Date.parse(right.thread.updatedAt);
    const leftMs = Date.parse(left.thread.updatedAt);
    const delta = (Number.isFinite(rightMs) ? rightMs : 0) - (Number.isFinite(leftMs) ? leftMs : 0);
    if (delta !== 0) return delta;
    return left.thread.id.localeCompare(right.thread.id);
  });

  const prioritized = ranked.filter((entry) => entry.priority <= 3);
  const recent = ranked.filter((entry) => entry.priority > 3).slice(0, 40);
  return { prioritized, recent };
}

const EMPTY_TAB_REFS: ReadonlyArray<ScopedThreadRef> = Object.freeze([]);
const EMPTY_THREAD_BY_KEY: ReadonlyMap<string, EnvironmentThreadShell> = new Map();

function parseTabRefsSignature(signature: string): ReadonlyArray<ScopedThreadRef> {
  if (signature.length === 0) return EMPTY_TAB_REFS;
  const refs: ScopedThreadRef[] = [];
  for (const key of signature.split("\0")) {
    const ref = parseScopedThreadKey(key);
    if (ref !== null) {
      refs.push(ref);
    }
  }
  return refs;
}

function createScopedTabShellMapStore(registry: AtomRegistry.AtomRegistry, tabsSignature: string) {
  const refs = parseTabRefsSignature(tabsSignature);
  let cachedShells: Array<EnvironmentThreadShell | null> | null = null;
  let cachedMap: ReadonlyMap<string, EnvironmentThreadShell> = EMPTY_THREAD_BY_KEY;
  const getAtom =
    typeof environmentThreadShells?.quietThreadShellAtom === "function"
      ? environmentThreadShells.quietThreadShellAtom
      : null;

  const subscribe = (onStoreChange: () => void) => {
    if (getAtom === null || refs.length === 0) return () => {};
    const unsubscribes = refs.map((ref) => {
      const atom = getAtom(ref);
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

  const getSnapshot = (): ReadonlyMap<string, EnvironmentThreadShell> => {
    if (getAtom === null || refs.length === 0) {
      return EMPTY_THREAD_BY_KEY;
    }
    let unchanged = cachedShells !== null && cachedShells.length === refs.length;
    const nextShells: Array<EnvironmentThreadShell | null> = new Array(refs.length);
    for (let i = 0; i < refs.length; i += 1) {
      const shell = registry.get(getAtom(refs[i]!));
      nextShells[i] = shell;
      if (unchanged && !Object.is(cachedShells![i], shell)) {
        unchanged = false;
      }
    }
    if (unchanged) {
      return cachedMap;
    }
    cachedShells = nextShells;
    const nextMap = new Map<string, EnvironmentThreadShell>();
    for (let i = 0; i < refs.length; i += 1) {
      const shell = nextShells[i];
      if (shell !== null && shell !== undefined) {
        nextMap.set(`${refs[i]!.environmentId}:${refs[i]!.threadId}`, shell);
      }
    }
    cachedMap = nextMap;
    return nextMap;
  };

  return { subscribe, getSnapshot };
}

function useScopedTabShellMap(tabsSignature: string): ReadonlyMap<string, EnvironmentThreadShell> {
  const registry = use(RegistryContext);
  const store = createScopedTabShellMapStore(registry, tabsSignature);
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}

export function SplitPaneTabBarWithShells({
  activeShellRef,
  activeShell,
  tabs,
  ...rest
}: Omit<SplitPaneTabBarProps, "threadByKey"> & {
  readonly activeShellRef: ScopedThreadRef | null;
  readonly activeShell: EnvironmentThreadShell | null;
}) {
  const activeShellKey = activeShellRef !== null ? scopedThreadKey(activeShellRef) : null;
  const otherTabKeys: string[] = [];
  for (const tab of tabs) {
    const key = `${tab.environmentId}:${tab.threadId}`;
    if (key !== activeShellKey) {
      otherTabKeys.push(key);
    }
  }
  const otherTabsSignature = otherTabKeys.join("\0");
  const otherThreadByKey = useScopedTabShellMap(otherTabsSignature);

  let threadByKey: ReadonlyMap<string, EnvironmentThreadShell> = otherThreadByKey;
  if (activeShellKey !== null && activeShell !== null) {
    const merged = new Map(otherThreadByKey);
    merged.set(activeShellKey, activeShell);
    threadByKey = merged;
  }

  return <SplitPaneTabBar {...rest} tabs={tabs} threadByKey={threadByKey} />;
}

function SplitThreadPickerList({
  projectTitleByKey,
  currentTarget,
  primaryTarget,
  allSecondarySlots,
  mode = "secondary",
  onSelect,
  onClear,
}: {
  readonly projectTitleByKey: ReadonlyMap<string, string>;
  readonly currentTarget: SplitPaneTarget | null;
  readonly primaryTarget: SplitPaneTarget | null;
  readonly allSecondarySlots: ReadonlyArray<SplitPaneSlot>;
  readonly mode?: "secondary" | "primary" | "tab";
  readonly onSelect: (target: SplitPaneTarget) => void;
  readonly onClear?: (() => void) | undefined;
}) {
  const { t } = useSplitWorkbenchText();
  const threads = useVisibleThreadShells();
  const connectedEnvironmentIds = useConnectedEnvironmentIds();
  const connectedSet = new Set(connectedEnvironmentIds);
  const [query, setQuery] = useState("");
  const { prioritized, recent } = rankThreadChoices(
    threads,
    projectTitleByKey,
    connectedSet,
    query,
  );
  const totalMatches = prioritized.length + recent.length;

  const renderItem = (choice: RankedThreadChoice) => {
    const candidateTarget: SplitPaneTarget = {
      environmentId: choice.thread.environmentId,
      threadId: choice.thread.id,
      ...(choice.thread.title.trim().length > 0 ? { title: choice.thread.title.trim() } : {}),
    };
    const isPrimary = isSameSplitPaneTarget(primaryTarget, candidateTarget);
    const isSelected =
      mode === "primary" ? isPrimary : isSameSplitPaneTarget(currentTarget, candidateTarget);
    const inOtherSplit =
      !isSelected &&
      allSecondarySlots.some((slot) => isSameSplitPaneTarget(slot.target, candidateTarget));

    return (
      <li key={`${choice.thread.environmentId}:${choice.thread.id}`}>
        <button
          type="button"
          onClick={() => onSelect(candidateTarget)}
          className={cn(
            "flex w-full cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 text-left outline-none transition-colors focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
            isSelected ? "bg-accent text-accent-foreground" : "text-foreground hover:bg-accent/70",
          )}
        >
          <span
            aria-hidden
            className={cn(
              "mt-1 h-2.5 w-[2.5px] shrink-0 rounded-full",
              statusDotClassName(choice.status),
            )}
          />
          <span className="min-w-0 flex-1">
            <span className="flex min-w-0 items-center justify-between gap-1.5">
              <span className="min-w-0 truncate text-xs font-medium">
                {choice.thread.title.trim() || t("Untitled thread")}
              </span>
              <span className="flex shrink-0 items-center gap-1">
                {choice.status !== "idle" ? (
                  <span
                    className={cn(
                      "text-3xs font-medium",
                      choice.status === "error"
                        ? "text-destructive"
                        : choice.status === "attention"
                          ? "text-warning-foreground"
                          : choice.status === "done"
                            ? "text-success-foreground"
                            : "text-primary",
                    )}
                  >
                    {t(statusShortLabelKey(choice.status))}
                  </span>
                ) : null}
                {isPrimary || inOtherSplit ? (
                  <Badge size="sm" variant="outline">
                    {t("In split")}
                  </Badge>
                ) : null}
              </span>
            </span>
            {choice.projectTitle ? (
              <span className="block truncate text-3xs text-muted-foreground">
                {choice.projectTitle}
              </span>
            ) : null}
          </span>
        </button>
      </li>
    );
  };

  return (
    <div className="flex min-h-0 flex-col gap-2">
      <Input
        size="compact"
        type="search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder={t("Search threads...")}
        aria-label={t("Search threads...")}
      />

      {totalMatches === 0 ? (
        <p className="py-4 text-center text-xs text-muted-foreground">
          {query.trim().length > 0 ? t("No matching threads") : t("No threads available")}
        </p>
      ) : (
        <div className="max-h-60 space-y-2 overflow-y-auto pr-0.5">
          {prioritized.length > 0 ? (
            <div>
              <div className="px-2 pb-1 text-3xs font-medium text-muted-foreground">
                {t("Active & attention")}
              </div>
              <ul className="space-y-0.5">{prioritized.map(renderItem)}</ul>
            </div>
          ) : null}
          {recent.length > 0 ? (
            <div>
              <div className="px-2 pb-1 text-3xs font-medium text-muted-foreground">
                {t("Recent threads")}
              </div>
              <ul className="space-y-0.5">{recent.map(renderItem)}</ul>
            </div>
          ) : null}
        </div>
      )}

      {onClear && currentTarget !== null ? (
        <div className="flex justify-end border-t border-border/60 pt-1.5">
          <Button size="xs" variant="ghost-muted" onClick={onClear}>
            {t("Clear pane")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function SplitPaneThreadBody({
  slotId,
  environmentId,
  threadId,
  draftId,
  isActive,
  canCreateNewThread,
  onNewThread,
  onClearPane,
  onClosePane,
  hidden,
}: {
  readonly slotId: string;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly draftId?: DraftId | undefined;
  readonly isActive: boolean;
  readonly canCreateNewThread: boolean;
  readonly onNewThread: () => void;
  readonly onClearPane: () => void;
  readonly onClosePane: () => void;
  readonly hidden: boolean;
}) {
  const { t } = useSplitWorkbenchText();
  const uiText = useUiText();
  const paneComposerRef = useRef<ChatComposerHandle | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- promotes this secondary split pane in the unified active composer registry when activated
  useEffect(() => {
    if (isActive && !hidden) {
      markActiveComposerTarget(`split:${slotId}`);
    }
  }, [hidden, isActive, slotId]);
  const draftIdByRef = useComposerDraftStore((store) =>
    store.getDraftIdByRef(scopeThreadRef(environmentId, threadId)),
  );
  const effectiveDraftId = draftId ?? draftIdByRef ?? null;
  const draftSession = useComposerDraftStore((store) =>
    effectiveDraftId === null ? null : store.getDraftSession(effectiveDraftId),
  );
  const draftRedirect = useComposerDraftStore((store) =>
    effectiveDraftId === null ? null : store.getPromotedDraftRedirect(effectiveDraftId),
  );

  const isLiveDraft = draftSession !== null && effectiveDraftId !== null;
  const resolvedEnvId = draftRedirect?.environmentId ?? environmentId;
  const resolvedThreadId = draftRedirect?.threadId ?? threadId;

  const threadState = useEnvironmentThread(
    isLiveDraft ? null : resolvedEnvId,
    isLiveDraft ? null : resolvedThreadId,
  );
  const { presentation } = useEnvironmentPresentation(
    isLiveDraft ? draftSession.environmentId : resolvedEnvId,
  );
  const environmentUnreachable = useAtomValue(
    environmentUnreachableAtom(isLiveDraft ? draftSession.environmentId : resolvedEnvId),
  );
  const hiddenThreadKeys = useAtomValue(environmentThreadShells.hiddenThreadKeysAtom);
  const connectionPhase = presentation?.connection.phase;
  const environmentDisconnected =
    environmentUnreachable ||
    (connectionPhase !== undefined &&
      connectionPhase !== "connected" &&
      connectionPhase !== "connecting");
  const unavailable =
    hiddenThreadKeys.has(threadKey({ environmentId: resolvedEnvId, threadId: resolvedThreadId })) ||
    threadState.status === "deleted" ||
    (Option.isNone(threadState.data) && Option.isSome(threadState.error));

  if (
    !isLiveDraft &&
    draftRedirect === null &&
    (environmentDisconnected || unavailable || Option.isNone(threadState.data))
  ) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2.5 p-6 text-center">
        {environmentDisconnected ? (
          <>
            <span className="flex size-8 items-center justify-center rounded-md border border-border/60 bg-muted/30 text-muted-foreground">
              <WifiOffIcon aria-hidden className="size-4" />
            </span>
            <p className="text-sm font-medium text-foreground">
              {uiText("Environment disconnected")}
            </p>
            <p className="max-w-xs text-xs text-muted-foreground">
              <T>This thread is on an environment this app is not connected to.</T>
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-0.5">
              <Button size="xs" variant="outline" onClick={onClearPane}>
                {t("Switch thread")}
              </Button>
              <Button size="xs" variant="ghost-muted" onClick={onClosePane}>
                {t("Close pane")}
              </Button>
            </div>
          </>
        ) : unavailable ? (
          <>
            <p className="text-sm font-medium text-foreground">{t("Thread unavailable")}</p>
            <p className="max-w-xs text-xs text-muted-foreground">
              {t("Thread was deleted or disconnected.")}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-0.5">
              {canCreateNewThread ? (
                <Button size="xs" variant="outline" onClick={onNewThread}>
                  {t("New conversation")}
                </Button>
              ) : null}
              <Button size="xs" variant="outline" onClick={onClearPane}>
                {t("Switch thread")}
              </Button>
              <Button size="xs" variant="ghost-muted" onClick={onClosePane}>
                {t("Close pane")}
              </Button>
            </div>
          </>
        ) : (
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Spinner size="sm" />
            <span>{t("Thread loading...")}</span>
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      data-side-chat-pane={resolvedThreadId}
      onFocusCapture={() => markActiveComposerTarget(`split:${slotId}`)}
      onPointerDownCapture={() => markActiveComposerTarget(`split:${slotId}`)}
      className="flex min-h-0 min-w-0 flex-1 flex-col"
    >
      <BackgroundThreadContext value>
        <HiddenThreadContext value={hidden}>
          <SplitChatPaneContext value={slotId}>
            <ComposerHandleContext value={paneComposerRef}>
              {isLiveDraft ? (
                <ChatView
                  environmentId={draftSession.environmentId}
                  threadId={draftSession.threadId}
                  routeKind="draft"
                  draftId={effectiveDraftId}
                  embedded="split"
                />
              ) : (
                <ChatView
                  environmentId={resolvedEnvId}
                  threadId={resolvedThreadId}
                  routeKind="server"
                  embedded="split"
                />
              )}
            </ComposerHandleContext>
          </SplitChatPaneContext>
        </HiddenThreadContext>
      </BackgroundThreadContext>
    </div>
  );
}

interface SplitPaneCardProps {
  readonly group: SplitPaneTabGroup;
  readonly paneIndex: number;
  readonly isActive: boolean;
  readonly isMaximized: boolean;
  readonly isTopEdge: boolean;
  readonly canSplit: boolean;
  readonly canCreateNewThread: boolean;
  readonly defaultProjectTitle: string | null;
  readonly hidden?: boolean;
  readonly edgeGlowEnabled: boolean;
  readonly primaryTarget: SplitPaneTarget | null;
  readonly allSecondarySlots: ReadonlyArray<SplitPaneSlot>;
  readonly reserveTitlebarControlsRight: boolean;
  readonly reserveSidebarControlLeft: boolean;
  readonly tabInsertIndex?: number | null;
  readonly onFocusPane: (paneId: string) => void;
  readonly onActivateTab: (paneId: string, tabIndex: number) => void;
  readonly onNewThread: (paneId: string) => void;
  readonly onSelectThread: (paneId: string, target: SplitPaneTarget) => void;
  readonly onCloseTab: (paneId: string, tabIndex: number) => void;
  readonly onCloseOtherTabs: (paneId: string, keepIndex: number) => void;
  readonly onCloseTabsToRight: (paneId: string, fromIndex: number) => void;
  readonly onSplitTab: (paneId: string, tabIndex: number, direction: SplitDirection) => void;
  readonly onClearPane: (paneId: string) => void;
  readonly onSplitPane: (paneId: string, direction: SplitDirection) => void;
  readonly onToggleMaximize: (paneId: string) => void;
  readonly onClosePane: (paneId: string) => void;
  readonly onStartTabDrag: (
    paneId: string,
    tabIndex: number,
    label: string,
    event: ReactPointerEvent<HTMLElement>,
  ) => void;
  readonly onStartPaneDrag: (
    paneId: string,
    label: string,
    event: ReactPointerEvent<HTMLElement>,
  ) => void;
}

export function SplitPaneCard({
  group,
  paneIndex,
  isActive,
  isMaximized,
  isTopEdge,
  canSplit,
  canCreateNewThread,
  defaultProjectTitle,
  hidden = false,
  edgeGlowEnabled,
  primaryTarget,
  allSecondarySlots,
  reserveTitlebarControlsRight,
  reserveSidebarControlLeft,
  tabInsertIndex = null,
  onFocusPane,
  onActivateTab,
  onNewThread,
  onSelectThread,
  onCloseTab,
  onCloseOtherTabs,
  onCloseTabsToRight,
  onSplitTab,
  onClearPane,
  onSplitPane,
  onToggleMaximize,
  onClosePane,
  onStartTabDrag,
  onStartPaneDrag,
}: SplitPaneCardProps) {
  const { t } = useSplitWorkbenchText();
  const [toolbarSlotEl, setToolbarSlotEl] = useState<HTMLDivElement | null>(null);
  const projects = useProjects();

  const activeTab = group.tabs[group.activeTabIndex] ?? group.tabs[0] ?? null;
  const targetRef =
    activeTab !== null
      ? scopeThreadRef(activeTab.environmentId as EnvironmentId, activeTab.threadId as ThreadId)
      : null;
  const threadShell = useQuietThreadShell(targetRef);
  const isDuplicatePrimary = isSameSplitPaneTarget(primaryTarget, activeTab);

  const projectTitleByKey = new Map(
    projects.map((project) => [`${project.environmentId}:${project.id}`, project.title] as const),
  );
  const glowTone = resolveSemanticEdgeGlowTone(threadShell);

  return (
    <SemanticEdgeGlow
      tone={glowTone}
      enabled={edgeGlowEnabled}
      framed
      edgeToEdge
      className="min-h-0 min-w-0 flex-1"
    >
      <section
        aria-label={t("Split pane {index}", { index: paneIndex })}
        data-slot="split-pane-card"
        data-pane-id={group.id}
        data-pane-focus-root={group.id}
        data-pane-active={isActive ? "true" : "false"}
        data-split-chat-pane={group.id}
        tabIndex={-1}
        inert={hidden}
        onPointerDownCapture={() => onFocusPane(group.id)}
        onFocusCapture={() => onFocusPane(group.id)}
        className="@container relative flex min-h-0 flex-1 flex-col bg-background outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <SplitPaneTabBarWithShells
          paneId={group.id}
          tabs={group.tabs}
          activeTabIndex={group.activeTabIndex}
          activeShellRef={targetRef}
          activeShell={threadShell}
          isActive={isActive}
          isSplitActive
          isMaximized={isMaximized}
          isTopEdge={isTopEdge}
          disableWindowDrag={hidden}
          canSplit={canSplit}
          canCreateNewThread={canCreateNewThread}
          reserveTitlebarControlsRight={reserveTitlebarControlsRight}
          reserveSidebarControlLeft={reserveSidebarControlLeft}
          projectTitleByKey={projectTitleByKey}
          tabInsertIndex={tabInsertIndex}
          onToolbarSlotElement={setToolbarSlotEl}
          onActivateTab={(index) => onActivateTab(group.id, index)}
          onNewThread={() => onNewThread(group.id)}
          onCloseTab={(index) => onCloseTab(group.id, index)}
          onCloseOtherTabs={(keepIndex) => onCloseOtherTabs(group.id, keepIndex)}
          onCloseTabsToRight={(fromIndex) => onCloseTabsToRight(group.id, fromIndex)}
          onSplitTab={(tabIndex, direction) => onSplitTab(group.id, tabIndex, direction)}
          onSplitPane={(direction) => onSplitPane(group.id, direction)}
          onToggleMaximize={() => onToggleMaximize(group.id)}
          onClosePane={() => onClosePane(group.id)}
          onStartTabDrag={onStartTabDrag}
          onStartPaneDrag={onStartPaneDrag}
        />

        {activeTab === null ? (
          <div
            data-slot="split-pane-landing"
            className="scrollbar-gutter-both flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto p-5"
          >
            <div className="flex w-full max-w-[380px] flex-col items-center gap-3">
              <div className="w-full space-y-2.5 rounded-xl border border-border/70 bg-card/55 p-3 shadow-xs">
                <button
                  type="button"
                  data-slot="split-pane-new-thread"
                  disabled={!canCreateNewThread}
                  onClick={() => onNewThread(group.id)}
                  className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg border border-border/75 bg-background px-3 py-2 text-left outline-none transition-colors hover:border-primary/45 hover:bg-accent/60 focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-default disabled:opacity-50"
                >
                  <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-primary/12 text-primary">
                    <PlusIcon aria-hidden className="size-3.5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-medium text-foreground">
                      {t("New conversation")}
                    </span>
                    <span className="block truncate text-3xs text-muted-foreground">
                      {defaultProjectTitle
                        ? t("Start new conversation in {project}", {
                            project: defaultProjectTitle,
                          })
                        : t("Empty pane hint")}
                    </span>
                  </span>
                </button>

                <div className="h-px bg-border/60" />

                <SplitThreadPickerList
                  projectTitleByKey={projectTitleByKey}
                  currentTarget={null}
                  primaryTarget={primaryTarget}
                  allSecondarySlots={allSecondarySlots}
                  onSelect={(nextTarget) => onSelectThread(group.id, nextTarget)}
                />
              </div>

              <Button size="xs" variant="ghost-muted" onClick={() => onClosePane(group.id)}>
                {t("Close pane")}
              </Button>
            </div>
          </div>
        ) : isDuplicatePrimary ? (
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 p-4 text-center">
            <p className="text-sm text-muted-foreground">
              {t("This thread is open in the primary pane.")}
            </p>
            <Button size="xs" variant="outline" onClick={() => onClearPane(group.id)}>
              {t("Switch thread")}
            </Button>
          </div>
        ) : (
          <SplitManagedHeaderContext value={true}>
            <SplitPaneToolbarTargetContext value={toolbarSlotEl}>
              <SplitPaneThreadBody
                key={`${activeTab.environmentId}:${activeTab.threadId}:${activeTab.draftId ?? ""}`}
                slotId={group.id}
                environmentId={activeTab.environmentId as EnvironmentId}
                threadId={activeTab.threadId as ThreadId}
                draftId={activeTab.draftId as DraftId | undefined}
                isActive={isActive}
                canCreateNewThread={canCreateNewThread}
                onNewThread={() => onNewThread(group.id)}
                onClearPane={() => onClearPane(group.id)}
                onClosePane={() => onClosePane(group.id)}
                hidden={hidden}
              />
            </SplitPaneToolbarTargetContext>
          </SplitManagedHeaderContext>
        )}
      </section>
    </SemanticEdgeGlow>
  );
}
