import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ResolvedKeybindingsConfig, ScopedThreadRef } from "@t3tools/contracts";
import { useEffect, useSyncExternalStore } from "react";
import { platformProfile } from "~/lib/PlatformProfile";
import { isCommandPaletteOpen } from "../../../commandPaletteBus";
import { useTerminalFocus } from "../../../hooks/useTerminalFocus";
import {
  resolveShortcutCommand,
  shortcutLabelForCommand,
  shouldShowThreadJumpHintsForModifiers,
  threadJumpCommandForIndex,
  threadJumpIndexFromCommand,
  threadTraversalDirectionFromCommand,
} from "../../../keybindings";
import { isPreviewFocused } from "../../../lib/previewFocus";
import { isTerminalFocused } from "../../../lib/terminalFocus";
import { isModelPickerOpen } from "../../../modelPickerVisibility";
import { selectActiveRightPanel, useRightPanelStore } from "../../../rightPanelStore";
import { useShortcutModifierState } from "../../../shortcutModifierState";
import {
  selectThreadTerminalUiState,
  useTerminalUiStateStore,
} from "../../../terminalUiStateStore";
import type { SidebarThreadSummary } from "../../../types";
import { resolveAdjacentThreadId, useThreadJumpHintsVisible } from "../../LegacySidebar.logic";
import {
  EMPTY_THREAD_JUMP_LABELS,
  buildThreadJumpLabelMap,
  clearThreadSelectionOnOutsideMouseDown,
} from "./sidebarHelpers";

function subscribeToFocusChanges(listener: () => void): () => void {
  window.addEventListener("focusin", listener, true);
  window.addEventListener("focusout", listener, true);
  return () => {
    window.removeEventListener("focusin", listener, true);
    window.removeEventListener("focusout", listener, true);
  };
}

export function useGlimmerSidebarShortcuts(input: {
  readonly keybindings: ResolvedKeybindingsConfig;
  readonly routeThreadRef: ScopedThreadRef | null;
  readonly routeThreadKey: string | null;
  readonly visibleSidebarThreadKeys: readonly string[];
  readonly sidebarThreadByKey: ReadonlyMap<string, SidebarThreadSummary>;
  readonly navigateToThread: (threadRef: ScopedThreadRef) => void;
}) {
  const {
    keybindings,
    routeThreadRef,
    routeThreadKey,
    visibleSidebarThreadKeys,
    sidebarThreadByKey,
    navigateToThread,
  } = input;
  const platform = platformProfile.platform;
  const shortcutModifiers = useShortcutModifierState();
  const terminalFocused = useTerminalFocus();
  const previewFocused = useSyncExternalStore(
    subscribeToFocusChanges,
    isPreviewFocused,
    () => false,
  );
  const routeTerminalOpen = useTerminalUiStateStore((state) =>
    routeThreadRef
      ? selectThreadTerminalUiState(state.terminalUiStateByThreadKey, routeThreadRef).terminalOpen
      : false,
  );
  const routePreviewOpen = useRightPanelStore((state) =>
    routeThreadRef
      ? selectActiveRightPanel(state.byThreadKey, routeThreadRef) === "preview"
      : false,
  );

  const getCurrentSidebarShortcutContext = () => ({
    terminalFocus: isTerminalFocused(),
    terminalOpen: routeTerminalOpen,
    previewFocus: isPreviewFocused(),
    previewOpen: routePreviewOpen,
    modelPickerOpen: isModelPickerOpen(),
  });

  const newThreadShortcutLabel = shortcutLabelForCommand(keybindings, "chat.new", {
    platform,
    context: {
      terminalFocus: false,
      terminalOpen: false,
    },
  });

  const threadJumpCommandByKey = (() => {
    const mapping = new Map<string, NonNullable<ReturnType<typeof threadJumpCommandForIndex>>>();
    for (const [visibleThreadIndex, threadKey] of visibleSidebarThreadKeys.entries()) {
      const jumpCommand = threadJumpCommandForIndex(visibleThreadIndex);
      if (!jumpCommand) {
        return mapping;
      }
      mapping.set(threadKey, jumpCommand);
    }
    return mapping;
  })();
  const sidebarShortcutContext = {
    terminalFocus: terminalFocused,
    terminalOpen: routeTerminalOpen,
    previewFocus: previewFocused,
    previewOpen: routePreviewOpen,
    modelPickerOpen: isModelPickerOpen(),
  };
  const threadJumpLabelByKey = buildThreadJumpLabelMap({
    keybindings,
    platform,
    terminalOpen: sidebarShortcutContext.terminalOpen,
    previewOpen: sidebarShortcutContext.previewOpen,
    threadJumpCommandByKey,
  });
  const shouldShowThreadJumpHintsNow = shouldShowThreadJumpHintsForModifiers(
    shortcutModifiers,
    keybindings,
    {
      platform,
      context: sidebarShortcutContext,
    },
  );
  const showThreadJumpHints = useThreadJumpHintsVisible(shouldShowThreadJumpHintsNow);
  const visibleThreadJumpLabelByKey = showThreadJumpHints
    ? threadJumpLabelByKey
    : EMPTY_THREAD_JUMP_LABELS;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Bind global thread-navigation shortcuts to the visible sidebar order.
  useEffect(() => {
    const onWindowKeyDown = (event: globalThis.KeyboardEvent) => {
      const shortcutContext = getCurrentSidebarShortcutContext();
      if (event.defaultPrevented || event.repeat || isCommandPaletteOpen() || isModelPickerOpen()) {
        return;
      }
      const command = resolveShortcutCommand(event, keybindings, {
        platform,
        context: shortcutContext,
      });
      const traversalDirection = threadTraversalDirectionFromCommand(command);
      const jumpIndex = threadJumpIndexFromCommand(command ?? "");
      if (traversalDirection === null && jumpIndex === null) return;
      const renderedKeys = [
        ...document.querySelectorAll<HTMLElement>(
          "[data-app-sidebar] [data-thread-key]:not([inert] *)",
        ),
      ].flatMap((node) => (node.dataset.threadKey ? [node.dataset.threadKey] : []));
      if (traversalDirection !== null) {
        const targetThreadKey = resolveAdjacentThreadId({
          threadIds: renderedKeys,
          currentThreadId: routeThreadKey,
          direction: traversalDirection,
        });
        if (!targetThreadKey) {
          return;
        }
        const targetThread = sidebarThreadByKey.get(targetThreadKey);
        if (!targetThread) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        navigateToThread(scopeThreadRef(targetThread.environmentId, targetThread.id));
        return;
      }
      if (jumpIndex === null) {
        return;
      }
      const targetThreadKey = renderedKeys[jumpIndex];
      if (!targetThreadKey) {
        return;
      }
      const targetThread = sidebarThreadByKey.get(targetThreadKey);
      if (!targetThread) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      navigateToThread(scopeThreadRef(targetThread.environmentId, targetThread.id));
    };
    window.addEventListener("keydown", onWindowKeyDown);
    return () => {
      window.removeEventListener("keydown", onWindowKeyDown);
    };
  }, [
    getCurrentSidebarShortcutContext,
    keybindings,
    navigateToThread,
    platform,
    routeThreadKey,
    sidebarThreadByKey,
  ]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Clear sidebar selection when a browser mouse event occurs outside it.
  useEffect(() => {
    window.addEventListener("mousedown", clearThreadSelectionOnOutsideMouseDown);
    return () => window.removeEventListener("mousedown", clearThreadSelectionOnOutsideMouseDown);
  }, []);

  return {
    newThreadShortcutLabel,
    visibleThreadJumpLabelByKey,
  };
}
