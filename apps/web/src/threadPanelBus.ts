const TOGGLE_THREAD_PANEL_EVENT = "t3:toggle-thread-panel";

export function onToggleThreadPanelRequest(listener: () => void) {
  window.addEventListener(TOGGLE_THREAD_PANEL_EVENT, listener);
  return () => window.removeEventListener(TOGGLE_THREAD_PANEL_EVENT, listener);
}
