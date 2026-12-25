import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { stardustDisplayText } from "@t3tools/shared/stardustDisplayText";
import {
  Maximize2Icon,
  Minimize2Icon,
  PlusIcon,
  SplitSquareHorizontalIcon,
  SplitSquareVerticalIcon,
  XIcon,
} from "lucide-react";
import {
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useRef,
  useState,
} from "react";

import { Button } from "../components/ui/button";
import { displayThreadTitle } from "../i18n";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { isElectron } from "../env";
import { cn } from "../lib/utils";
import {
  COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS,
  TITLEBAR_LAYOUT_CONTROLS_INSET_CLASS,
} from "../workspaceTitlebar";
import { useSplitWorkbenchText } from "./i18n/splitWorkbenchText";
import { resolvePaneThreadStatus, statusDotClassName } from "./SplitPaneCard";
import { MAX_SPLIT_PANES, type SplitDirection, type SplitPaneTarget } from "./splitWorkbench";

export interface SplitPaneTabBarProps {
  readonly paneId: string;
  readonly tabs: readonly SplitPaneTarget[];
  readonly activeTabIndex: number;
  readonly isActive: boolean;
  readonly isSplitActive: boolean;
  readonly isMaximized: boolean;
  readonly isTopEdge: boolean;
  readonly disableWindowDrag?: boolean;
  readonly canSplit: boolean;
  readonly canCreateNewThread?: boolean;
  readonly reserveTitlebarControlsRight: boolean;
  readonly reserveSidebarControlLeft: boolean;
  readonly threadByKey: ReadonlyMap<string, EnvironmentThreadShell>;
  readonly projectTitleByKey: ReadonlyMap<string, string>;
  readonly tabInsertIndex?: number | null;
  readonly onToolbarSlotElement?: ((el: HTMLDivElement | null) => void) | undefined;
  readonly onActivateTab: (tabIndex: number) => void;
  readonly onNewThread: () => void;
  readonly onCloseTab: (tabIndex: number) => void;
  readonly onCloseOtherTabs: (keepIndex: number) => void;
  readonly onCloseTabsToRight: (fromIndex: number) => void;
  readonly onSplitTab: (tabIndex: number, direction: SplitDirection) => void;
  readonly onSplitPane: (direction: SplitDirection) => void;
  readonly onToggleMaximize: () => void;
  readonly onClosePane: () => void;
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

interface TabContextMenuState {
  readonly tabIndex: number;
  readonly x: number;
  readonly y: number;
}

export function SplitPaneTabBar({
  paneId,
  tabs,
  activeTabIndex,
  isActive,
  isSplitActive,
  isMaximized,
  isTopEdge,
  disableWindowDrag = false,
  canSplit,
  canCreateNewThread = true,
  reserveTitlebarControlsRight,
  reserveSidebarControlLeft,
  threadByKey,
  projectTitleByKey,
  tabInsertIndex = null,
  onToolbarSlotElement,
  onActivateTab,
  onNewThread,
  onCloseTab,
  onCloseOtherTabs,
  onCloseTabsToRight,
  onSplitTab,
  onSplitPane,
  onToggleMaximize,
  onClosePane,
  onStartTabDrag,
  onStartPaneDrag,
}: SplitPaneTabBarProps) {
  const { t } = useSplitWorkbenchText();
  const [contextMenu, setContextMenu] = useState<TabContextMenuState | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const splitDisabledLabel = t("Split max panes reached ({max})", { max: MAX_SPLIT_PANES });
  const activeTab = tabs[activeTabIndex] ?? tabs[0] ?? null;
  const activeShell = activeTab
    ? (threadByKey.get(`${activeTab.environmentId}:${activeTab.threadId}`) ?? null)
    : null;
  const paneDragLabel = displayThreadTitle(
    activeShell?.title.trim() ||
      activeTab?.title?.trim() ||
      (activeTab?.draftId ? t("New thread") : t("Select a thread")),
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- closes the custom tab context menu on outside click, blur, or Escape
  useEffect(() => {
    if (!contextMenu) return;
    const onPointerDown = (event: PointerEvent) => {
      if (menuRef.current?.contains(event.target as Node)) return;
      setContextMenu(null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setContextMenu(null);
      }
    };
    const onBlur = () => setContextMenu(null);
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("blur", onBlur);
    };
  }, [contextMenu]);

  const handleEmptyAreaPointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    if (!isSplitActive || isMaximized) return;
    onStartPaneDrag(paneId, paneDragLabel, event);
  };

  const handleTabAuxClick = (event: ReactMouseEvent<HTMLElement>, index: number) => {
    if (event.button !== 1) return;
    event.preventDefault();
    event.stopPropagation();
    onCloseTab(index);
  };

  const handleTabContextMenu = (event: ReactMouseEvent<HTMLElement>, index: number) => {
    event.preventDefault();
    event.stopPropagation();
    const clampedX = Math.max(8, Math.min(window.innerWidth - 188, event.clientX));
    const clampedY = Math.max(8, Math.min(window.innerHeight - 210, event.clientY));
    setContextMenu({ tabIndex: index, x: clampedX, y: clampedY });
  };

  const canCloseSingleTab = isSplitActive || tabs.length > 1;

  return (
    <>
      <header
        data-slot="split-pane-tabbar"
        data-pane-tabbar={paneId}
        data-pane-active={isActive ? "true" : "false"}
        data-top-edge={isTopEdge ? "true" : "false"}
        data-split-active={isSplitActive ? "true" : "false"}
        className={cn(
          "relative flex shrink-0 items-stretch justify-between border-b border-border/55 bg-muted/25 select-none transition-opacity duration-150 motion-reduce:transition-none",
          isTopEdge
            ? "h-[var(--workspace-topbar-height)] min-h-[var(--workspace-topbar-height)]"
            : "h-9 min-h-9",
          isSplitActive && (isActive ? "bg-muted/35" : "opacity-75 hover:opacity-100"),
          reserveSidebarControlLeft && COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS,
          reserveTitlebarControlsRight &&
            (onToolbarSlotElement
              ? "pr-(--workspace-controls-right) wco:pr-(--workspace-native-controls-inset)"
              : TITLEBAR_LAYOUT_CONTROLS_INSET_CLASS),
        )}
      >
        {isSplitActive && isActive ? (
          <span
            aria-hidden
            data-slot="split-pane-focus-bar"
            className="pointer-events-none absolute inset-x-0 top-0 z-20 h-0.5 bg-primary"
          />
        ) : null}
        <div
          data-slot="split-pane-tab-strip"
          data-pane-tab-strip={paneId}
          className="flex min-w-0 flex-1 items-stretch overflow-hidden"
        >
          {tabs.length > 0 ? (
            <div className="flex min-w-0 flex-initial items-stretch overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {tabs.map((tab, index) => {
                const shell = threadByKey.get(`${tab.environmentId}:${tab.threadId}`) ?? null;
                const isDraft = tab.draftId !== undefined && shell === null;
                const statusKind = resolvePaneThreadStatus(shell);
                const title = displayThreadTitle(
                  shell?.title.trim() ||
                    tab.title?.trim() ||
                    (isDraft ? t("New thread") : t("Untitled thread")),
                );
                const rawProjectTitle = shell
                  ? (projectTitleByKey.get(`${shell.environmentId}:${shell.projectId}`) ?? null)
                  : null;
                const projectTitle = rawProjectTitle?.trim()
                  ? stardustDisplayText(rawProjectTitle.trim())
                  : null;
                const tabLabel = projectTitle ? `${title} · ${projectTitle}` : title;
                const selected = index === activeTabIndex;
                const showInsertBefore = tabInsertIndex === index;
                const showInsertAfter =
                  tabInsertIndex !== null &&
                  index === tabs.length - 1 &&
                  tabInsertIndex >= tabs.length;

                return (
                  <SharedTooltipTrigger
                    key={`${tab.environmentId}:${tab.threadId}`}
                    label={tabLabel}
                    side="bottom"
                    render={
                      <div
                        role="tab"
                        aria-selected={selected}
                        aria-label={tabLabel}
                        tabIndex={selected ? 0 : -1}
                        data-slot="split-pane-tab"
                        data-pane-id={paneId}
                        data-tab-index={index}
                        data-tab-active={selected ? "true" : "false"}
                        data-tab-draft={isDraft ? "true" : undefined}
                        onAuxClick={(event) => handleTabAuxClick(event, index)}
                        onContextMenu={(event) => handleTabContextMenu(event, index)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter" || event.key === " ") {
                            event.preventDefault();
                            onActivateTab(index);
                          }
                        }}
                        onPointerDown={(event) => {
                          if (event.button !== 0) return;
                          if ((event.target as HTMLElement).closest("[data-tab-close-btn]")) return;
                          onActivateTab(index);
                          onStartTabDrag(paneId, index, title, event);
                        }}
                        className={cn(
                          "group/tab relative flex h-full max-w-60 min-w-20 shrink-0 cursor-pointer items-center gap-1.5 border-r border-border/45 px-3 text-xs outline-none transition-colors focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring [-webkit-app-region:no-drag]",
                          selected
                            ? "bg-background font-medium text-foreground"
                            : "bg-transparent text-muted-foreground hover:bg-background/55 hover:text-foreground",
                        )}
                      />
                    }
                  >
                    {showInsertBefore ? (
                      <span
                        aria-hidden
                        data-slot="tab-drop-indicator"
                        className="pointer-events-none absolute inset-y-1 left-0 z-20 w-0.5 rounded-full bg-primary"
                      />
                    ) : null}
                    {showInsertAfter ? (
                      <span
                        aria-hidden
                        data-slot="tab-drop-indicator"
                        className="pointer-events-none absolute inset-y-1 right-0 z-20 w-0.5 rounded-full bg-primary"
                      />
                    ) : null}

                    <span
                      aria-hidden
                      data-slot="split-pane-tab-dot"
                      data-status-kind={isDraft ? "draft" : statusKind}
                      className={cn(
                        "h-2.5 w-[2px] shrink-0 rounded-full",
                        isDraft ? "bg-primary/65" : statusDotClassName(statusKind),
                      )}
                    />
                    {projectTitle ? (
                      <>
                        <span
                          data-slot="split-pane-tab-project"
                          className="max-w-[42%] shrink truncate text-2xs font-normal text-muted-foreground"
                        >
                          {projectTitle}
                        </span>
                        <span aria-hidden className="shrink-0 text-2xs text-muted-foreground/55">
                          /
                        </span>
                      </>
                    ) : null}
                    <span className="min-w-0 flex-1 truncate">{title}</span>

                    {canCloseSingleTab ? (
                      <button
                        type="button"
                        data-tab-close-btn=""
                        aria-label={t("Close tab")}
                        onClick={(event) => {
                          event.stopPropagation();
                          onCloseTab(index);
                        }}
                        className={cn(
                          "flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-xs text-muted-foreground transition-opacity hover:bg-accent hover:text-foreground",
                          selected
                            ? "opacity-65 hover:opacity-100"
                            : "opacity-0 group-hover/tab:opacity-75 hover:opacity-100",
                        )}
                      >
                        <XIcon aria-hidden className="size-3" />
                      </button>
                    ) : null}

                    {selected ? (
                      <span
                        aria-hidden
                        data-slot="split-pane-tab-indicator"
                        className={cn(
                          "pointer-events-none absolute inset-x-0 bottom-0",
                          isSplitActive
                            ? isActive
                              ? "h-px bg-primary/70"
                              : "h-px bg-border"
                            : "h-0.5 bg-primary",
                        )}
                      />
                    ) : null}
                  </SharedTooltipTrigger>
                );
              })}
            </div>
          ) : null}

          <SharedTooltipTrigger
            render={
              <span className="flex shrink-0 items-center px-1 [-webkit-app-region:no-drag]" />
            }
            label={t("New conversation")}
            side="bottom"
          >
            <Button
              size="icon-xs"
              variant="ghost-muted"
              disabled={!canCreateNewThread}
              aria-label={t("New conversation")}
              data-pane-add-tab={paneId}
              onClick={onNewThread}
            >
              <PlusIcon aria-hidden className="size-3.5" />
            </Button>
          </SharedTooltipTrigger>

          <div
            data-pane-drag-handle={paneId}
            onPointerDown={handleEmptyAreaPointerDown}
            className={cn(
              "min-w-2 flex-1 self-stretch",
              isSplitActive && !isMaximized
                ? "cursor-grab active:cursor-grabbing [-webkit-app-region:no-drag]"
                : isElectron && isTopEdge && !disableWindowDrag
                  ? "drag-region"
                  : "",
            )}
          />
        </div>

        {onToolbarSlotElement || isSplitActive ? (
          <div
            data-slot="split-pane-tabbar-actions"
            data-no-pane-drag=""
            className={cn(
              "flex shrink-0 items-center gap-0.5 [-webkit-app-region:no-drag]",
              reserveTitlebarControlsRight && onToolbarSlotElement ? "pl-1" : "px-1.5",
            )}
          >
            {onToolbarSlotElement ? (
              <div
                ref={onToolbarSlotElement}
                data-pane-toolbar-slot={paneId}
                className="peer flex shrink-0 items-center gap-0.5 [-webkit-app-region:no-drag] empty:hidden"
              />
            ) : null}

            {isSplitActive ? (
              <>
                {onToolbarSlotElement ? (
                  <span
                    aria-hidden
                    data-slot="split-pane-toolbar-divider"
                    className="mx-1 h-3.5 w-px shrink-0 bg-border/60 peer-empty:hidden"
                  />
                ) : null}

                <SharedTooltipTrigger
                  render={<span className="flex shrink-0" />}
                  label={canSplit ? t("Split right") : splitDisabledLabel}
                  side="bottom"
                >
                  <Button
                    size="icon-xs"
                    variant="ghost-muted"
                    disabled={!canSplit}
                    aria-label={t("Split right")}
                    data-pane-split-right={paneId}
                    onClick={() => onSplitPane("horizontal")}
                  >
                    <SplitSquareHorizontalIcon aria-hidden />
                  </Button>
                </SharedTooltipTrigger>

                <SharedTooltipTrigger
                  render={<span className="flex shrink-0" />}
                  label={canSplit ? t("Split down") : splitDisabledLabel}
                  side="bottom"
                >
                  <Button
                    size="icon-xs"
                    variant="ghost-muted"
                    disabled={!canSplit}
                    aria-label={t("Split down")}
                    data-pane-split-down={paneId}
                    onClick={() => onSplitPane("vertical")}
                  >
                    <SplitSquareVerticalIcon aria-hidden />
                  </Button>
                </SharedTooltipTrigger>

                <SharedTooltipTrigger
                  render={<span className="flex shrink-0" />}
                  label={isMaximized ? t("Restore split layout") : t("Maximize pane")}
                  side="bottom"
                >
                  <Button
                    size="icon-xs"
                    variant="ghost-muted"
                    aria-label={isMaximized ? t("Restore split layout") : t("Maximize pane")}
                    data-pane-maximize={paneId}
                    onClick={onToggleMaximize}
                  >
                    {isMaximized ? <Minimize2Icon aria-hidden /> : <Maximize2Icon aria-hidden />}
                  </Button>
                </SharedTooltipTrigger>

                <SharedTooltipTrigger
                  render={<span className="flex shrink-0" />}
                  label={t("Close pane")}
                  side="bottom"
                >
                  <Button
                    size="icon-xs"
                    variant="ghost-muted"
                    aria-label={t("Close pane")}
                    data-pane-close={paneId}
                    onClick={onClosePane}
                  >
                    <XIcon aria-hidden />
                  </Button>
                </SharedTooltipTrigger>
              </>
            ) : null}
          </div>
        ) : null}
      </header>

      {contextMenu ? (
        <div
          ref={menuRef}
          role="menu"
          data-slot="split-tab-context-menu"
          style={{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }}
          className="fixed z-50 min-w-44 rounded-md border border-border bg-popover p-1 text-xs text-popover-foreground shadow-md"
        >
          <button
            type="button"
            role="menuitem"
            disabled={!canSplit}
            onClick={() => {
              onSplitTab(contextMenu.tabIndex, "horizontal");
              setContextMenu(null);
            }}
            className="flex w-full cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-left transition-colors hover:bg-accent disabled:cursor-default disabled:opacity-45"
          >
            <SplitSquareHorizontalIcon aria-hidden className="size-3.5 text-muted-foreground" />
            <span>{t("Split tab right")}</span>
          </button>
          <button
            type="button"
            role="menuitem"
            disabled={!canSplit}
            onClick={() => {
              onSplitTab(contextMenu.tabIndex, "vertical");
              setContextMenu(null);
            }}
            className="flex w-full cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-left transition-colors hover:bg-accent disabled:cursor-default disabled:opacity-45"
          >
            <SplitSquareVerticalIcon aria-hidden className="size-3.5 text-muted-foreground" />
            <span>{t("Split tab down")}</span>
          </button>

          <div className="my-1 h-px bg-border/70" />

          <button
            type="button"
            role="menuitem"
            disabled={!canCloseSingleTab}
            onClick={() => {
              onCloseTab(contextMenu.tabIndex);
              setContextMenu(null);
            }}
            className="flex w-full cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-left transition-colors hover:bg-accent disabled:cursor-default disabled:opacity-45"
          >
            <XIcon aria-hidden className="size-3.5 text-muted-foreground" />
            <span>{t("Close tab")}</span>
          </button>
          {tabs.length > 1 ? (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onCloseOtherTabs(contextMenu.tabIndex);
                setContextMenu(null);
              }}
              className="flex w-full cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-left transition-colors hover:bg-accent"
            >
              <span>{t("Close other tabs")}</span>
            </button>
          ) : null}
          {contextMenu.tabIndex < tabs.length - 1 ? (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onCloseTabsToRight(contextMenu.tabIndex);
                setContextMenu(null);
              }}
              className="flex w-full cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-left transition-colors hover:bg-accent"
            >
              <span>{t("Close tabs to right")}</span>
            </button>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
