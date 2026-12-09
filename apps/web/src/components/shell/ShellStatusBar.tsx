import { useSyncExternalStore } from "react";
import { SidebarHostStatusRow } from "../sidebar/SidebarHostStatusRow";
import { ShellQuotaSummary } from "../usage/QuotaTopbar";

let mountedShellStatusBars = 0;
const shellStatusBarListeners = new Set<() => void>();

function subscribeShellStatusBar(listener: () => void) {
  shellStatusBarListeners.add(listener);
  return () => {
    shellStatusBarListeners.delete(listener);
  };
}

function getHasShellStatusBar() {
  return mountedShellStatusBars > 0;
}

export function attachShellStatusBar(node: HTMLElement | null) {
  if (!node) return;
  mountedShellStatusBars += 1;
  for (const listener of shellStatusBarListeners) listener();
  return () => {
    mountedShellStatusBars -= 1;
    for (const listener of shellStatusBarListeners) listener();
  };
}

export function useHasShellStatusBar(): boolean {
  return useSyncExternalStore(subscribeShellStatusBar, getHasShellStatusBar, getHasShellStatusBar);
}

export function ShellStatusBar() {
  return (
    <footer ref={attachShellStatusBar} className="shell-status-bar">
      <ShellQuotaSummary />
      <SidebarHostStatusRow />
    </footer>
  );
}
