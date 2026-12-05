import {
  ASSISTANT_CITATION_MAX_TEXT_LENGTH,
  MessageId,
  type AssistantCitation,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { MessageSquarePlusIcon, QuoteIcon } from "lucide-react";
import { use, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useErgonomicsText } from "~/custom/i18n/ergonomicsText";
import {
  captureAssistantTextSelection,
  type AssistantCitationSourceAnchor,
} from "~/lib/assistantTextSelection";
import {
  isSelectionRectVisible,
  observeSelectionActions,
  resolveSelectionActionPosition,
  type SelectionActionPoint,
} from "~/lib/selectionActions";
import { useUiText } from "~/i18n/useUiText";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { BackgroundThreadContext, KeepAliveHiddenContext } from "./backgroundThread";

export function AssistantSelectionToolbar({
  viewport,
  threadRef,
  onCite,
  onAskInSideChat,
}: {
  viewport: HTMLElement | null;
  threadRef: ScopedThreadRef;
  onCite: (citation: AssistantCitation, sourceAnchor: AssistantCitationSourceAnchor) => boolean;
  onAskInSideChat?: ((citation: AssistantCitation) => void) | undefined;
}) {
  const [selection, setSelection] = useState<{
    citation: AssistantCitation;
    x: number;
    top: number;
    bottom: number;
    sourceAnchor: AssistantCitationSourceAnchor;
  } | null>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const actionsRef = useRef<ReturnType<typeof observeSelectionActions> | null>(null);
  const backgroundThread = use(BackgroundThreadContext);
  const keepAliveHidden = use(KeepAliveHiddenContext);
  const [previousHidden, setPreviousHidden] = useState(keepAliveHidden);
  if (previousHidden !== keepAliveHidden) {
    setPreviousHidden(keepAliveHidden);
    if (keepAliveHidden && selection !== null) {
      setSelection(null);
    }
  }
  const uiText = useUiText();
  const { t: ergonomicsT } = useErgonomicsText();
  const triggerSideChat = useEffectEvent((citation: AssistantCitation) => {
    if (!onAskInSideChat) return false;
    onAskInSideChat(citation);
    return true;
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the toolbar DOM node and clamps its position inside the window before paint
  useLayoutEffect(() => {
    const toolbar = toolbarRef.current;
    if (!toolbar || !selection) return;
    const rect = toolbar.getBoundingClientRect();
    const gap = 6;
    const inset = 8;
    const above = selection.top - rect.height - gap;
    const below = selection.bottom + gap;
    const fitsAbove = above >= inset;
    const fitsBelow = below + rect.height <= window.innerHeight - inset;
    const clampedTop = Math.max(inset, Math.min(below, window.innerHeight - rect.height - inset));
    toolbar.style.left = `${Math.max(inset, Math.min(selection.x, window.innerWidth - rect.width - inset))}px`;
    toolbar.style.top = `${fitsAbove ? above : fitsBelow ? below : clampedTop}px`;
    toolbar.style.visibility = "visible";
  }, [selection]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to document selectionchange and keydown to track text selections in the viewport
  useEffect(() => {
    if (!viewport || keepAliveHidden) return;
    let contextMenuFrame: number | null = null;
    const clear = () => {
      if (contextMenuFrame !== null) {
        window.cancelAnimationFrame(contextMenuFrame);
        contextMenuFrame = null;
      }
      setSelection(null);
    };
    const update = (pointer: SelectionActionPoint | null) => {
      const nativeSelection = window.getSelection();
      const captured = captureAssistantTextSelection(viewport, nativeSelection);
      const messageId = captured?.source.dataset.assistantCitationSource;
      if (!captured || !messageId) {
        clear();
        return;
      }
      const rect = captured.range.getBoundingClientRect();
      const viewportRect = viewport.getBoundingClientRect();
      if (!isSelectionRectVisible(rect, [viewportRect])) {
        clear();
        return;
      }
      // A selection can cross blocks with different clipping ancestors.
      const common = captured.range.commonAncestorContainer;
      const walker = document.createTreeWalker(common, NodeFilter.SHOW_TEXT);
      let node = common.nodeType === Node.TEXT_NODE ? common : walker.nextNode();
      let visible = false;
      for (; node && !visible; node = walker.nextNode()) {
        if (!captured.range.intersectsNode(node)) continue;
        if (node.parentElement && getComputedStyle(node.parentElement).userSelect === "none")
          continue;
        const fragment = document.createRange();
        fragment.selectNodeContents(node);
        if (node === captured.range.startContainer) {
          fragment.setStart(node, captured.range.startOffset);
        }
        if (node === captured.range.endContainer) {
          fragment.setEnd(node, captured.range.endOffset);
        }
        if (!fragment.toString().trim()) continue;
        const lines = Array.from(fragment.getClientRects());
        if (!lines.some((line) => isSelectionRectVisible(line, [viewportRect]))) continue;
        const clips: Pick<DOMRect, "left" | "right" | "top" | "bottom">[] = [viewportRect];
        for (
          let element = node.parentElement;
          element && element !== viewport;
          element = element.parentElement
        ) {
          const style = getComputedStyle(element);
          const clipX = style.overflowX !== "visible";
          const clipY = style.overflowY !== "visible";
          if (!clipX && !clipY) continue;
          const bounds = element.getBoundingClientRect();
          const left = bounds.left + element.clientLeft;
          const top = bounds.top + element.clientTop;
          clips.push({
            left: clipX ? left : -Infinity,
            right: clipX ? left + element.clientWidth : Infinity,
            top: clipY ? top : -Infinity,
            bottom: clipY ? top + element.clientHeight : Infinity,
          });
        }
        visible = lines.some((line) => isSelectionRectVisible(line, clips));
      }
      if (!visible) {
        clear();
        return;
      }
      const rects = captured.range.getClientRects();
      const pointerOnText =
        pointer !== null &&
        Array.from(rects).some(
          (line) =>
            pointer.x >= line.left - 8 &&
            pointer.x <= line.right + 8 &&
            pointer.y >= line.top - 8 &&
            pointer.y <= line.bottom + 8,
        );
      setSelection({
        sourceAnchor: { source: captured.source, range: captured.range, viewport },
        citation: {
          version: 1,
          ...threadRef,
          messageId: MessageId.make(messageId),
          ...captured.selector,
        },
        top: rect.top,
        bottom: rect.bottom,
        x: resolveSelectionActionPosition({
          bounds: viewportRect,
          selectionRect: rects.item(rects.length - 1) ?? rect,
          pointer: pointerOnText ? pointer : null,
          viewport: { width: window.innerWidth, height: window.innerHeight },
        }).x,
      });
    };
    const actions = observeSelectionActions({
      element: viewport,
      getActionElement: () => toolbarRef.current,
      restoreAfterScroll: true,
      immediateMultiClick: true,
      onSelection: update,
      onDismiss: clear,
    });
    actionsRef.current = actions;
    const onViewportContextMenu = (event: MouseEvent) => {
      // Preserve native Copy/Inspect menu: only resurface the floating /btw toolbar above a valid selection.
      const captured = captureAssistantTextSelection(viewport, window.getSelection());
      const messageId = captured?.source.dataset.assistantCitationSource;
      if (!captured || !messageId) return;
      if (captured.selector.text.length > ASSISTANT_CITATION_MAX_TEXT_LENGTH) return;
      const point: SelectionActionPoint = { x: event.clientX, y: event.clientY };
      if (contextMenuFrame !== null) window.cancelAnimationFrame(contextMenuFrame);
      contextMenuFrame = window.requestAnimationFrame(() => {
        contextMenuFrame = null;
        update(point);
      });
    };
    const focusActions = (event: KeyboardEvent) => {
      if (
        event.altKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.shiftKey &&
        !event.isComposing &&
        !event.defaultPrevented &&
        event.code === "KeyB"
      ) {
        const captured = captureAssistantTextSelection(viewport, window.getSelection());
        const messageId = captured?.source.dataset.assistantCitationSource;
        if (
          captured &&
          messageId &&
          captured.selector.text.length <= ASSISTANT_CITATION_MAX_TEXT_LENGTH
        ) {
          const handled = triggerSideChat({
            version: 1,
            ...threadRef,
            messageId: MessageId.make(messageId),
            ...captured.selector,
          });
          if (handled) {
            event.preventDefault();
            event.stopPropagation();
            window.getSelection()?.removeAllRanges();
            actions.cancel();
            clear();
            return;
          }
        }
      }
      const toolbar = toolbarRef.current;
      if (
        event.key !== "Tab" ||
        event.shiftKey ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.isComposing ||
        event.defaultPrevented ||
        !toolbar?.checkVisibility({ visibilityProperty: true }) ||
        toolbar.contains(event.target as Node)
      ) {
        return;
      }
      const firstAction = toolbar.querySelector<HTMLButtonElement>("button:enabled");
      if (!firstAction) return;
      event.preventDefault();
      event.stopPropagation();
      firstAction.focus({ preventScroll: true });
    };
    // Tab belongs to the foreground chat; a background timeline only follows its selection.
    if (!backgroundThread) document.addEventListener("keydown", focusActions, true);
    viewport.addEventListener("contextmenu", onViewportContextMenu);
    document.addEventListener("selectionchange", actions.selectionChanged);
    return () => {
      if (contextMenuFrame !== null) window.cancelAnimationFrame(contextMenuFrame);
      document.removeEventListener("keydown", focusActions, true);
      viewport.removeEventListener("contextmenu", onViewportContextMenu);
      document.removeEventListener("selectionchange", actions.selectionChanged);
      actions.dispose();
      actionsRef.current = null;
    };
  }, [backgroundThread, keepAliveHidden, threadRef, viewport]);

  if (!selection || keepAliveHidden) return null;
  const tooLong = selection.citation.text.length > ASSISTANT_CITATION_MAX_TEXT_LENGTH;
  const dismiss = () => {
    actionsRef.current?.cancel();
    setSelection(null);
  };
  const cite = () => {
    if (tooLong || !onCite(selection.citation, selection.sourceAnchor)) return false;
    window.getSelection()?.removeAllRanges();
    dismiss();
    return true;
  };
  const askInSideChat = () => {
    if (tooLong || !onAskInSideChat) return;
    onAskInSideChat(selection.citation);
    window.getSelection()?.removeAllRanges();
    dismiss();
  };
  return createPortal(
    <div
      ref={toolbarRef}
      role="group"
      aria-label={uiText("Cite selection in composer")}
      className="fixed z-50 flex max-w-[calc(100vw-1rem)] gap-1"
      style={{ left: selection.x }}
      onPointerDown={(event) => event.preventDefault()}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Escape" && !event.nativeEvent.isComposing) {
          event.preventDefault();
          dismiss();
        }
      }}
    >
      <Button
        type="button"
        size="xs"
        variant="glass"
        disabled={tooLong}
        aria-label={
          tooLong ? uiText("Selection is too long to cite") : uiText("Cite selection in composer")
        }
        onClick={cite}
      >
        <QuoteIcon aria-hidden="true" className="size-3.5" />
        {tooLong ? uiText("Shorten selection") : uiText("Cite")}
      </Button>
      {onAskInSideChat && !tooLong ? (
        <SharedTooltipTrigger
          label={ergonomicsT("Side chat ask tooltip")}
          side="top"
          render={
            <Button
              type="button"
              size="xs"
              variant="glass"
              aria-label={ergonomicsT("Side chat ask tooltip")}
              onClick={askInSideChat}
            />
          }
        >
          <MessageSquarePlusIcon aria-hidden="true" className="size-3.5" />
          <span className="font-mono text-2xs opacity-80">/btw</span>
          <span>{ergonomicsT("Side chat ask")}</span>
        </SharedTooltipTrigger>
      ) : null}
    </div>,
    document.body,
  );
}
