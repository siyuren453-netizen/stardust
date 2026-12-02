import { createContext } from "react";

/**
 * True for a thread kept mounted under Settings or Usage, or shown as a side chat in its
 * parent's panel; its global shortcuts and listeners stand down.
 */
export const BackgroundThreadContext = createContext(false);

/** True only for a thread kept mounted out of sight under Settings or Usage, or in a hidden keep-alive slot. */
export const HiddenThreadContext = createContext(false);

/** True only for a thread parked in an off-screen keep-alive layer (utility page or inactive LRU timeline). */
export const KeepAliveHiddenContext = createContext(false);

export const SplitChatPaneContext = createContext<string | null>(null);

/** True when SplitWorkbenchHost renders the pane's unified tab bar so ChatView suppresses its own top header. */
export const SplitManagedHeaderContext = createContext(false);

export function splitChatPaneId(target: EventTarget | null): string | null {
  return target instanceof Element
    ? (target.closest("[data-split-chat-pane]")?.getAttribute("data-split-chat-pane") ?? null)
    : null;
}
