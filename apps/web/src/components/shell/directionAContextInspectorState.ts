import { useSyncExternalStore } from "react";

let contextInspectorOpen = true;
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function readSnapshot(): boolean {
  return contextInspectorOpen;
}

export function useDirectionAContextInspectorOpen(): boolean {
  return useSyncExternalStore(subscribe, readSnapshot, readSnapshot);
}

function setDirectionAContextInspectorOpen(open: boolean): void {
  if (contextInspectorOpen === open) return;
  contextInspectorOpen = open;
  for (const listener of listeners) {
    listener();
  }
}

export function toggleDirectionAContextInspector(): void {
  setDirectionAContextInspectorOpen(!contextInspectorOpen);
}
