import { lazy, Suspense, useSyncExternalStore } from "react";

const LazyShellStatusBarContent = lazy(() =>
  import("./ShellStatusBarContent").then((module) => ({ default: module.ShellStatusBarContent })),
);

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

function attachShellStatusBar(node: HTMLElement | null) {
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
      <Suspense fallback={null}>
        <LazyShellStatusBarContent />
      </Suspense>
    </footer>
  );
}
