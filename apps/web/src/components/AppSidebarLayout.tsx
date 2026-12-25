import { compileResolvedKeybindingsConfig } from "@t3tools/shared/keybindings";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { platformProfile } from "~/lib/PlatformProfile";
import { useUiText } from "~/i18n/useUiText";
import { useWorkbenchMode } from "../workbenchMode";
import { useAtomValue } from "@effect/atom-react";
import { useGT } from "gt-react";
import * as Schema from "effect/Schema";
import {
  Suspense,
  lazy,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type MouseEvent,
  type ReactNode,
} from "react";
import { useLocation, useParams, useRouter, type AnyRouter } from "@tanstack/react-router";

import { moveWorkspaceFocus, workspaceAreaProps } from "../lib/workspaceFocus";
import { isCommandPaletteOpen, openCommandPalette } from "../commandPaletteBus";
import { isElectron } from "../env";
import {
  releaseThreadUndoShortcut,
  threadUndoClaimsShortcut,
  undoLatestThreadAction,
} from "../hooks/showThreadUndoNotice";
import { getLocalStorageItem, removeLocalStorageItem } from "../hooks/useLocalStorage";
import {
  isRichTextBoldShortcut,
  isSidebarToggleShortcut,
  resolveShortcutCommand,
  shortcutLabelForCommand,
} from "../keybindings";
import { isEditableFocused } from "../lib/editableFocus";
import { isPreviewFocused } from "../lib/previewFocus";
import { isTerminalFocused } from "../lib/terminalFocus";
import { isModelPickerOpen } from "../modelPickerVisibility";
import {
  ISSUES_PANEL_REF,
  PULL_REQUESTS_PANEL_REF,
  selectActiveRightPanel,
  useRightPanelStore,
} from "../rightPanelStore";
import { selectThreadTerminalUiState, useTerminalUiStateStore } from "../terminalUiStateStore";
import { cn, isMacPlatform } from "../lib/utils";
import { primaryServerKeybindingsAtom } from "../state/server";
import { useEnvironmentIdentificationMode } from "../hooks/useSettings";
import {
  PanelAnimationSuppressionProvider,
  usePanelAnimationSettings,
  usePanelNavigationSuppression,
} from "../panelAnimations";
import { BackgroundThreadAnnouncer } from "./BackgroundThreadAnnouncer";
import { HistorySwipeNavigation } from "./HistorySwipeNavigation";
import { SidebarChromeHeader } from "./sidebar/SidebarChromeHeader";

const LegacyThreadSidebar = lazy(() => import("./LegacySidebar"));
import { WorkspaceShellBar } from "./shell/WorkspaceShellBar";
import { ShellSecondaryNav, showsThreadList } from "./shell/ShellSecondaryNav";
import { ShellStatusBar } from "./shell/ShellStatusBar";
import { PrimaryActivityRail } from "../custom/PrimaryActivityRail";
import type { SidebarRouteReveal } from "./sidebar/routeReveal";
import { useSidebarStageBackdropVariant } from "./SidebarStageBackdrop";
import {
  clampThreadSidebarWidth,
  resolveInitialThreadSidebarWidth,
  resolveThreadSidebarMaximumWidth,
  resolveThreadSidebarMinimumWidth,
  THREAD_MAIN_CONTENT_MIN_WIDTH,
  THREAD_SIDEBAR_WIDTH_STORAGE_KEY,
} from "./threadSidebarWidth";
import {
  Sidebar,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
  useMobileSidebarSheetMounted,
  useSidebar,
  useSidebarVisibility,
} from "./ui/sidebar";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { registerCommands, registerMenuAction } from "../shortcuts/dispatcher";
import { resolveThreadRouteRef } from "../threadRoutes";
import { SharedTooltipTrigger } from "./ui/shared-tooltip";

const DRAWER_SHORTCUT = compileResolvedKeybindingsConfig([
  { key: "meta+\\", command: "sidebar.toggle", when: "isMac && !terminalFocus" },
]);

const MACOS_TRAFFIC_LIGHTS_LEFT_INSET = "var(--desktop-window-controls-inset, 90px)";
const NARROW_SPLIT_COLLAPSE_MAX_WIDTH = 1180;
function subscribeToViewportWidth(onChange: () => void): () => void {
  window.addEventListener("resize", onChange);
  return () => window.removeEventListener("resize", onChange);
}

function readViewportWidth(): number {
  return window.innerWidth;
}

// Cache synchronous window frame IPC reads until subscription.
let windowFullscreenSnapshot: boolean | null = null;
let windowMaximizedSnapshot: boolean | null = null;

function desktopWindowBridge() {
  if (!isElectron) return null;
  return window.desktopBridge ?? null;
}

function subscribeToWindowFullscreen(onChange: () => void): () => void {
  const bridge = desktopWindowBridge();
  if (
    typeof bridge?.getWindowFullscreenState !== "function" ||
    typeof bridge.onWindowFullscreenStateChange !== "function"
  ) {
    return () => {};
  }
  const unsubscribe = bridge.onWindowFullscreenStateChange((fullscreen) => {
    windowFullscreenSnapshot = fullscreen;
    onChange();
  });
  // The window may have changed state between the first render and this subscription.
  windowFullscreenSnapshot = bridge.getWindowFullscreenState();
  return () => {
    unsubscribe();
    windowFullscreenSnapshot = null;
  };
}

function readWindowFullscreen(): boolean {
  if (windowFullscreenSnapshot === null) {
    const getWindowFullscreenState = desktopWindowBridge()?.getWindowFullscreenState;
    windowFullscreenSnapshot =
      typeof getWindowFullscreenState === "function" ? getWindowFullscreenState() : false;
  }
  return windowFullscreenSnapshot;
}

function subscribeToWindowMaximized(onChange: () => void): () => void {
  const bridge = desktopWindowBridge();
  if (
    typeof bridge?.getWindowMaximizedState !== "function" ||
    typeof bridge.onWindowMaximizedStateChange !== "function"
  ) {
    return () => {};
  }
  const unsubscribe = bridge.onWindowMaximizedStateChange((maximized) => {
    windowMaximizedSnapshot = maximized;
    onChange();
  });
  // Sync state in case maximize/unmaximize completed before subscription mounted.
  windowMaximizedSnapshot = bridge.getWindowMaximizedState();
  return () => {
    unsubscribe();
    windowMaximizedSnapshot = null;
  };
}

function readWindowMaximized(): boolean {
  if (windowMaximizedSnapshot === null) {
    const getWindowMaximizedState = desktopWindowBridge()?.getWindowMaximizedState;
    windowMaximizedSnapshot =
      typeof getWindowMaximizedState === "function" ? getWindowMaximizedState() : false;
  }
  return windowMaximizedSnapshot;
}

function subscribeToWindowFocused(onChange: () => void): () => void {
  window.addEventListener("focus", onChange);
  window.addEventListener("blur", onChange);
  document.addEventListener("visibilitychange", onChange);
  return () => {
    window.removeEventListener("focus", onChange);
    window.removeEventListener("blur", onChange);
    document.removeEventListener("visibilitychange", onChange);
  };
}

function readWindowFocused(): boolean {
  if (typeof document === "undefined") return true;
  return document.hasFocus();
}

function readInitialThreadSidebarWidth(): number {
  try {
    return resolveInitialThreadSidebarWidth(
      getLocalStorageItem(THREAD_SIDEBAR_WIDTH_STORAGE_KEY, Schema.Finite),
    );
  } catch (error) {
    console.error("Could not read persisted thread sidebar width.", error);
    return resolveInitialThreadSidebarWidth(null);
  }
}

function readUsagePageOpen(router: AnyRouter) {
  return router.state.location.pathname === "/usage";
}

function isKeybindingCaptureTarget(event: KeyboardEvent) {
  return event.target instanceof HTMLElement && event.target.closest("[data-keybinding-capture]");
}

function readRoutePanelsOpen(router: AnyRouter) {
  const routeThreadRef = resolveThreadRouteRef(router.state.matches.at(-1)?.params ?? {});
  if (!routeThreadRef) return { terminalOpen: false, previewOpen: false };
  return {
    terminalOpen: selectThreadTerminalUiState(
      useTerminalUiStateStore.getState().terminalUiStateByThreadKey,
      routeThreadRef,
    ).terminalOpen,
    previewOpen:
      selectActiveRightPanel(useRightPanelStore.getState().byThreadKey, routeThreadRef) ===
      "preview",
  };
}

export function registerNavigationHistoryCommands(router: AnyRouter): () => void {
  return registerCommands(
    {
      "navigation.back": (event) => {
        event.preventDefault();
        event.stopPropagation();
        window.history.back();
      },
      "navigation.forward": (event) => {
        event.preventDefault();
        event.stopPropagation();
        window.history.forward();
      },
    },
    {
      when: (event) => !isKeybindingCaptureTarget(event),
      context: () => ({
        ...readRoutePanelsOpen(router),
        usagePageOpen: readUsagePageOpen(router),
      }),
    },
  );
}

// Capture phase, so F6 also leaves widgets that swallow keys, such as the terminal.
function registerWorkspaceFocusCommands(router: AnyRouter): () => void {
  const move = (direction: 1 | -1) => (event: KeyboardEvent) => {
    if (event.isComposing) return false;
    // Inside a dialog the move is refused, but the key is still consumed.
    event.preventDefault();
    event.stopPropagation();
    moveWorkspaceFocus(direction);
  };
  const disposers = [
    registerCommands(
      { "workspace.focusNext": move(1), "workspace.focusPrevious": move(-1) },
      {
        capture: true,
        when: (event) => !isKeybindingCaptureTarget(event),
        context: () => readRoutePanelsOpen(router),
      },
    ),
    // A focused desktop browser forwards the keys; its renderer focus is stale.
    registerMenuAction("workspace.focusNext", () => moveWorkspaceFocus(1, "panel")),
    registerMenuAction("workspace.focusPrevious", () => moveWorkspaceFocus(-1, "panel")),
  ];
  return () => {
    for (const dispose of disposers) dispose();
  };
}

// Escape leaves the pull requests page when no scope (a selection, a dialog,
// a drag) claimed it, so it observes after every other scope.
function registerPullRequestsEscapeCommand(router: AnyRouter): () => void {
  return registerCommands(
    {},
    {
      observe: (event, consumed) => {
        if (consumed || event.repeat || event.isComposing || event.key !== "Escape") return;
        if (router.state.location.pathname !== "/pull-requests") return;
        event.preventDefault();
        const activeElement = document.activeElement;
        if (activeElement instanceof HTMLElement) activeElement.blur();
        if (router.state.location.state.__TSR_index !== 0) {
          window.history.back();
          return;
        }
        void router.navigate({ to: "/" });
      },
    },
  );
}

const MODIFIER_KEYS = new Set(["Alt", "Control", "Meta", "Shift"]);

// A held key undoes once. Module state: undoing an archive navigates, and the
// hold must survive whatever that re-renders.
let heldUndoKey: string | null = null;

// Undoes the thread actions in the sidebar's notice. Settings and Usage own
// mod+z while open. Captured so mod+z reaches it before the composer's own
// undo handler consumes the key.
function registerThreadUndoCommands(
  router: AnyRouter,
  readSidebarVisible: () => boolean,
): () => void {
  const threadSidebarShown = () => showsThreadList(router.state.location.pathname);
  const unregister = registerCommands(
    {},
    {
      capture: true,
      when: threadSidebarShown,
      onKeyDown: (event) => {
        // Cancel a held key's repeats so they cannot fall through to the
        // editor's own undo, even after the last notice is gone.
        if (event.repeat) {
          if (event.code !== heldUndoKey) return false;
          event.preventDefault();
          event.stopPropagation();
          return true;
        }
        // A modifier tapped mid-hold leaves the held key repeating.
        if (!MODIFIER_KEYS.has(event.key)) heldUndoKey = null;
        const command = resolveShortcutCommand(
          event,
          appAtomRegistry.get(primaryServerKeybindingsAtom),
          {
            context: {
              terminalFocus: isTerminalFocused(),
              previewFocus: isPreviewFocused(),
              ...readRoutePanelsOpen(router),
              // A collapsed sidebar hides the notice, so text fields keep their own undo.
              editableFocus:
                isEditableFocused(event.target) &&
                !(readSidebarVisible() && threadUndoClaimsShortcut()),
              modelPickerOpen: isModelPickerOpen(),
            },
          },
        );
        if (command !== "thread.undo") {
          if (!MODIFIER_KEYS.has(event.key)) releaseThreadUndoShortcut();
          return false;
        }
        if (isCommandPaletteOpen() || isModelPickerOpen()) return false;
        if (!undoLatestThreadAction()) return false;
        heldUndoKey = event.code;
        event.preventDefault();
        event.stopPropagation();
        return true;
      },
    },
  );
  // Pastes from a menu, dictation and drops edit text without a keypress.
  const onInput = () => {
    if (threadSidebarShown()) releaseThreadUndoShortcut();
  };
  window.addEventListener("input", onInput, true);
  return () => {
    unregister();
    window.removeEventListener("input", onInput, true);
  };
}

/** Keyboard and menu commands that live as long as the app shell. */
function registerAppShellCommands(router: AnyRouter, shellElement: Element): () => void {
  // The provider mirrors the visibility it renders onto its wrapper, so the
  // committed state is readable when a key arrives.
  const readSidebarVisible = () =>
    shellElement.closest('[data-slot="sidebar-wrapper"]')?.getAttribute("data-sidebar-state") ===
    "expanded";
  const disposers = [
    registerThreadUndoCommands(router, readSidebarVisible),
    registerNavigationHistoryCommands(router),
    registerWorkspaceFocusCommands(router),
    registerPullRequestsEscapeCommand(router),
    registerMenuAction("open-settings", () => {
      if (!/^\/settings(\/|$)/.test(router.state.location.pathname))
        void router.navigate({ to: "/settings" });
    }),
    registerMenuAction("open-assistant", () => {
      if (router.state.location.pathname !== "/bots") {
        void router.navigate({ to: "/bots" });
      }
    }),
    registerMenuAction("open-file-transfer", () => {
      if (router.state.location.pathname !== "/transfer") {
        void router.navigate({ to: "/transfer" });
      }
    }),
    registerMenuAction("new-thread", () => {
      openCommandPalette({ open: "new-thread-in" });
    }),
  ];
  return () => {
    for (const dispose of disposers) dispose();
  };
}

function NarrowViewportRightPanelSidebarGuard({
  viewportWidth,
}: {
  readonly viewportWidth: number;
}) {
  const params = useParams({ strict: false });
  const panelRoutePath = useLocation({
    select: (location) =>
      location.pathname === "/pull-requests" || location.pathname === "/issues"
        ? location.pathname
        : null,
  });
  const { setOpen } = useSidebar();
  const routeThreadRef = resolveThreadRouteRef(params);
  const panelThreadKey =
    routeThreadRef !== null
      ? scopedThreadKey(routeThreadRef)
      : panelRoutePath === "/pull-requests"
        ? scopedThreadKey(PULL_REQUESTS_PANEL_REF)
        : panelRoutePath === "/issues"
          ? scopedThreadKey(ISSUES_PANEL_REF)
          : null;
  const isRightPanelOpen = useRightPanelStore((state) =>
    panelThreadKey !== null ? state.byThreadKey[panelThreadKey]?.isOpen === true : false,
  );
  const previousRef = useRef<{
    readonly threadKey: string | null;
    readonly isOpen: boolean;
  } | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- auto-collapses the left sidebar once when the split right panel opens on narrow desktop viewports so the composer never wraps awkwardly
  useEffect(() => {
    const previous = previousRef.current;
    previousRef.current = { threadKey: panelThreadKey, isOpen: isRightPanelOpen };
    if (previous === null) return;
    if (
      !previous.isOpen &&
      isRightPanelOpen &&
      viewportWidth >= 768 &&
      viewportWidth < NARROW_SPLIT_COLLAPSE_MAX_WIDTH
    ) {
      setOpen(false);
    }
  }, [isRightPanelOpen, panelThreadKey, setOpen, viewportWidth]);

  return null;
}

function isSidebarPinToggleShortcut(event: KeyboardEvent, platform: string): boolean {
  if (event.repeat || event.isComposing || event.altKey || !event.shiftKey) return false;
  const modPressed = isMacPlatform(platform)
    ? event.metaKey && !event.ctrlKey
    : event.ctrlKey && !event.metaKey;
  if (!modPressed) return false;
  return event.key.toLowerCase() === "b" || event.code === "KeyB";
}

function FloatingSidebarAutoClose() {
  const pathname = useLocation({ select: (location) => location.pathname });
  const { isMobile, open, pinned, setOpen } = useSidebar();
  const previousPathnameRef = useRef(pathname);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- auto-closes the unpinned floating session drawer after route navigation completes
  useEffect(() => {
    if (previousPathnameRef.current !== pathname) {
      previousPathnameRef.current = pathname;
      if (!isMobile && !pinned && open) {
        setOpen(false);
      }
    }
  }, [isMobile, open, pathname, pinned, setOpen]);

  return null;
}

function SidebarControl({ showSidebar }: { readonly showSidebar: boolean }) {
  const gt = useGT();
  const router = useRouter();
  const usagePageOpen = useLocation({ select: (location) => location.pathname === "/usage" });
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const { isMobile, open, pinned, setOpen, togglePinned, toggleSidebar } = useSidebar();
  const mobileSidebarSheetMounted = useMobileSidebarSheetMounted();
  const isSidebarVisible = useSidebarVisibility();
  const environmentIdentificationMode = useEnvironmentIdentificationMode();
  const stageBackdropVariant = useSidebarStageBackdropVariant(environmentIdentificationMode);
  const drawerBindings = isMobile ? keybindings : [...DRAWER_SHORTCUT, ...keybindings];
  const shortcutLabel = shortcutLabelForCommand(drawerBindings, "sidebar.toggle", {
    context: { usagePageOpen },
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- window keydown listener for sidebar drawer toggle (Mod+B), pin toggle (Shift+Mod+B), and Escape dismissal
  useEffect(() => {
    // A hidden sidebar would still save the toggle, so the shortcut does nothing without one.
    if (!showSidebar) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (
        event.target instanceof HTMLElement &&
        event.target.closest("[data-keybinding-capture]")
      ) {
        return;
      }
      if (
        event.key === "Escape" &&
        !event.repeat &&
        !event.isComposing &&
        !isMobile &&
        !pinned &&
        open &&
        !isCommandPaletteOpen() &&
        !isModelPickerOpen()
      ) {
        const insidePopup =
          event.target instanceof HTMLElement &&
          Boolean(
            event.target.closest(
              '[data-slot="dialog-popup"], [data-slot="alert-dialog-popup"], [data-slot="menu-popup"], [data-slot="popover-popup"]',
            ),
          );
        if (!insidePopup) {
          event.preventDefault();
          event.stopPropagation();
          setOpen(false);
          return;
        }
      }
      if (
        isSidebarPinToggleShortcut(event, platformProfile.platform) &&
        !isTerminalFocused() &&
        !isEditableFocused(event.target)
      ) {
        event.preventDefault();
        event.stopPropagation();
        togglePinned();
        return;
      }
      if (
        isRichTextBoldShortcut(event, window.getSelection()) &&
        event.target instanceof HTMLElement &&
        event.target.closest('[data-composer-rich-text="true"]')
      ) {
        // The rich-text composer claims Mod+B only to bold selected text;
        // the toggle stays available everywhere else.
        return;
      }
      if (
        !isSidebarToggleShortcut(event, drawerBindings, {
          context: {
            terminalFocus: isTerminalFocused(),
            previewFocus: isPreviewFocused(),
            ...readRoutePanelsOpen(router),
            usagePageOpen,
          },
        })
      )
        return;

      event.preventDefault();
      event.stopPropagation();
      toggleSidebar();
    };

    window.addEventListener("keydown", onKeyDown, true);
    const unsubscribe = window.desktopBridge?.onMenuAction((action) => {
      if (action === "sidebar.toggle") {
        toggleSidebar();
      }
    });
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      unsubscribe?.();
    };
  }, [
    isMobile,
    drawerBindings,
    open,
    pinned,
    router,
    setOpen,
    showSidebar,
    togglePinned,
    toggleSidebar,
    usagePageOpen,
  ]);

  // The control lives as long as the shell, so it carries the shell's commands. Created
  // once so re-renders never re-register them.
  const [appShellCommandsRef] = useState(
    () => (node: HTMLDivElement | null) =>
      node === null ? undefined : registerAppShellCommands(router, node),
  );

  const toggle = (
    <SharedTooltipTrigger
      render={
        <SidebarTrigger
          variant={
            isMobile && isSidebarVisible && stageBackdropVariant ? "media-navigation" : "ghost"
          }
          aria-label={gt("Toggle main sidebar")}
        />
      }
      label={
        shortcutLabel
          ? gt("Toggle main sidebar ({shortcut})", { shortcut: shortcutLabel })
          : gt("Toggle main sidebar")
      }
      side="bottom"
    />
  );

  return (
    <div ref={appShellCommandsRef} className="contents">
      {showSidebar &&
        (isMobile ? (
          <div
            data-sidebar-control=""
            className={cn(
              "fixed left-(--workspace-controls-left) top-[var(--workspace-fixed-controls-top,var(--workspace-controls-top))] z-50 flex h-(--workspace-topbar-height) items-center",
              mobileSidebarSheetMounted && "hidden",
            )}
          >
            {toggle}
          </div>
        ) : (
          <WorkspaceShellBar sidebarControl={toggle} />
        ))}
    </div>
  );
}

function AppSidebarDrawerContent({
  pathname,
  sidebarRouteReveal,
}: {
  readonly pathname: string;
  readonly sidebarRouteReveal: SidebarRouteReveal;
}) {
  const { isMobile, open, pinned, setOpen } = useSidebar();
  const handleDrawerBodyClick = (event: MouseEvent<HTMLDivElement>) => {
    if (isMobile || pinned || !open) return;
    if (!(event.target instanceof HTMLElement)) return;
    const interactive = event.target.closest(
      '[data-shell-thread], [data-thread-item] a, [data-thread-item] [role="button"]',
    );
    if (!interactive) return;
    if (
      event.target.closest(
        '[data-row-action], [aria-haspopup], [data-slot="menu-trigger"], [data-slot="popover-trigger"], [data-slot="checkbox"]',
      )
    ) {
      return;
    }
    setOpen(false);
  };

  return (
    <PrimaryActivityRail compactDesktop>
      <div className="shell-sidebar-body" onClick={handleDrawerBodyClick}>
        <div className="shell-sidebar-column">
          <ShellSecondaryNav pathname={pathname}>
            <Suspense fallback={null}>
              <LegacyThreadSidebar routeReveal={sidebarRouteReveal} />
            </Suspense>
          </ShellSecondaryNav>
        </div>
      </div>
    </PrimaryActivityRail>
  );
}

export function AppSidebarLayout({
  children,
  showSidebar = true,
}: {
  children: ReactNode;
  showSidebar?: boolean;
}) {
  const gt = useGT();
  const text = useUiText();
  const sidebarArea = workspaceAreaProps("sidebar", 0, text("Threads"));
  const workbenchMode = useWorkbenchMode((state) => state.mode);
  const [sidebarRouteReveal] = useState<SidebarRouteReveal>(() => ({
    observedKey: null,
    pendingKey: null,
  }));
  const { active: panelAnimationsActive, durationMs: panelAnimationDurationMs } =
    usePanelAnimationSettings();
  const pathname = useLocation({ select: (location) => location.pathname });
  // Keep-alive tool pages (/overview, /board, /bots, /transfer, /metrics) have no sliding side panels,
  // so leaving a parked ChatView for them must not toggle PanelAnimationSuppressionProvider or
  // root data-panel-animations (which would force a full ChatView re-render & style recalc).
  const panelNavPathname =
    pathname === "/overview" ||
    pathname === "/board" ||
    pathname === "/bots" ||
    pathname === "/transfer" ||
    pathname === "/mail" ||
    pathname === "/guard" ||
    pathname === "/usage" ||
    pathname === "/metrics"
      ? null
      : pathname;
  const isSettingsPath = pathname === "/settings" || pathname.startsWith("/settings/");
  const [lastPanelNavKey, setLastPanelNavKey] = useState(panelNavPathname ?? "/");
  if (panelNavPathname !== null && panelNavPathname !== lastPanelNavKey) {
    setLastPanelNavKey(panelNavPathname);
  }
  const panelAnimationsSuppressed = usePanelNavigationSuppression(lastPanelNavKey);
  const routePanelAnimationsActive = panelAnimationsActive && !panelAnimationsSuppressed;
  const isMacosDesktop = isElectron && isMacPlatform(platformProfile.platform);
  const [sidebarWidth, setSidebarWidth] = useState(readInitialThreadSidebarWidth);
  // A clamped drag may not change width, so viewport changes need a separate subscription.
  const viewportWidth = useSyncExternalStore(subscribeToViewportWidth, readViewportWidth);
  const sidebarMinimumWidth = resolveThreadSidebarMinimumWidth(0);
  const sidebarMaximumWidth = resolveThreadSidebarMaximumWidth(viewportWidth, sidebarMinimumWidth);
  const resetSidebarWidth = () => {
    try {
      removeLocalStorageItem(THREAD_SIDEBAR_WIDTH_STORAGE_KEY);
    } catch (error) {
      console.error("Could not clear persisted thread sidebar width.", error);
    }
    setSidebarWidth(resolveInitialThreadSidebarWidth(null));
  };
  const isWindowFullscreen = useSyncExternalStore(
    subscribeToWindowFullscreen,
    readWindowFullscreen,
  );
  const isWindowMaximized = useSyncExternalStore(subscribeToWindowMaximized, readWindowMaximized);
  const isWindowFocused = useSyncExternalStore(subscribeToWindowFocused, readWindowFocused);
  // macOS NSWindow owns rounded corners and its native hairline border; CSS rounding causes clipped double corners.
  const isWindowFrameRounded =
    isElectron && !isMacosDesktop && !isWindowFullscreen && !isWindowMaximized;
  const showMacosTrafficLightsInset = isMacosDesktop && !isWindowFullscreen;
  const windowControlsInsetStyle = (
    showMacosTrafficLightsInset
      ? { "--workspace-controls-left": MACOS_TRAFFIC_LIGHTS_LEFT_INSET }
      : {}
  ) as CSSProperties;
  const sidebarHeaderInsetStyle = {
    "--sidebar-header-left-inset": showMacosTrafficLightsInset
      ? MACOS_TRAFFIC_LIGHTS_LEFT_INSET
      : "0.75rem",
  } as CSSProperties;
  const sidebarProviderStyle = {
    "--sidebar-width": `${clampThreadSidebarWidth(sidebarWidth, sidebarMinimumWidth, sidebarMaximumWidth)}px`,
    "--panel-animation-duration": `${panelAnimationDurationMs}ms`,
    ...windowControlsInsetStyle,
    ...sidebarHeaderInsetStyle,
  } as CSSProperties;

  const focusSuspended = workbenchMode === "focus" && !isSettingsPath;

  return (
    <PanelAnimationSuppressionProvider value={panelAnimationsSuppressed}>
      <SidebarProvider
        defaultOpen={false}
        defaultPinned={false}
        suspended={focusSuspended}
        onResume={() => {
          if (focusSuspended) {
            useWorkbenchMode.getState().setMode(useWorkbenchMode.getState().resumeMode);
          }
        }}
        className="relative h-dvh! min-h-0!"
        data-glimmer-shell={showSidebar || undefined}
        data-window-frame={isElectron ? (isWindowFrameRounded ? "rounded" : "flat") : undefined}
        data-window-focused={isWindowFocused ? "true" : "false"}
        data-macos-window-controls-inset={showMacosTrafficLightsInset ? "" : undefined}
        data-macos-native-fullscreen={isMacosDesktop && isWindowFullscreen ? "" : undefined}
        data-panel-animations={routePanelAnimationsActive ? "true" : "false"}
        storageKey="chat_thread_sidebar_open"
        pinStorageKey="chat_thread_sidebar_pinned"
        style={sidebarProviderStyle}
      >
        {showSidebar ? (
          <>
            <FloatingSidebarAutoClose />
            <NarrowViewportRightPanelSidebarGuard viewportWidth={viewportWidth} />
            <Sidebar
              side="left"
              collapsible="offcanvas"
              data-app-sidebar=""
              {...sidebarArea}
              role="navigation"
              aria-label={gt("Threads")}
              resizable={{
                collapseOnResize: true,
                maxWidth: sidebarMaximumWidth,
                minWidth: sidebarMinimumWidth,
                shouldAcceptWidth: ({ currentWidth, nextWidth, wrapper }) =>
                  nextWidth <= currentWidth ||
                  wrapper.clientWidth - nextWidth >= THREAD_MAIN_CONTENT_MIN_WIDTH,
                storageKey: THREAD_SIDEBAR_WIDTH_STORAGE_KEY,
                onResize: setSidebarWidth,
              }}
              style={{ ...windowControlsInsetStyle, ...sidebarHeaderInsetStyle }}
            >
              <SidebarChromeHeader isElectron={isElectron} showBrandMark={false} />
              <AppSidebarDrawerContent
                pathname={pathname}
                sidebarRouteReveal={sidebarRouteReveal}
              />
              <SidebarRail onDoubleClick={resetSidebarWidth} />
            </Sidebar>
          </>
        ) : null}
        {/* Keep the wrapper around children invariant across utility/session switches so React never unmounts the chat/workbench subtree. */}
        <div
          data-slot="workspace-main-shell"
          className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
        >
          <SidebarControl showSidebar={showSidebar} />
          <div
            data-slot="workspace-content-slot"
            className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
          >
            {children}
          </div>
        </div>
        {showSidebar ? <ShellStatusBar /> : null}
        <BackgroundThreadAnnouncer />
        {isElectron ? <HistorySwipeNavigation /> : null}
      </SidebarProvider>
    </PanelAnimationSuppressionProvider>
  );
}
