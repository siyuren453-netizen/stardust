import type { EnvironmentId } from "@t3tools/contracts";
import { type RefObject, useEffect, useEffectEvent, useSyncExternalStore } from "react";

import type { ThreadContextDropRef } from "./threadContextDrop.logic";

export const THREAD_CONTEXT_DROP_EVENT = "t3-thread-context-drop";

export interface ThreadContextSplitDrag {
  readonly x: number;
  readonly y: number;
  readonly title: string;
  readonly count: number;
}

export interface ThreadContextSplitDrop {
  readonly point: { readonly x: number; readonly y: number };
  readonly threads: ReadonlyArray<ThreadContextDropRef>;
}

const splitDragListeners = new Set<() => void>();
const splitDropListeners = new Set<(drop: ThreadContextSplitDrop) => void>();
let splitDrag: ThreadContextSplitDrag | null = null;

function setSplitDrag(next: ThreadContextSplitDrag | null) {
  if (splitDrag === next) return;
  splitDrag = next;
  for (const listener of splitDragListeners) listener();
}

export function useThreadContextSplitDrag(): ThreadContextSplitDrag | null {
  return useSyncExternalStore(
    (listener) => {
      splitDragListeners.add(listener);
      return () => splitDragListeners.delete(listener);
    },
    () => splitDrag,
    () => null,
  );
}

export function subscribeThreadContextSplitDrag(
  listener: (drag: ThreadContextSplitDrag | null) => void,
): () => void {
  const notify = () => listener(splitDrag);
  splitDragListeners.add(notify);
  return () => {
    splitDragListeners.delete(notify);
  };
}

export function subscribeThreadContextSplitDrop(
  listener: (drop: ThreadContextSplitDrop) => void,
): () => void {
  splitDropListeners.add(listener);
  return () => splitDropListeners.delete(listener);
}

export function useThreadContextDrop(
  targetRef: RefObject<EventTarget | null>,
  environmentId: EnvironmentId,
  targetKey: string,
  onDrop: (refs: ReadonlyArray<ThreadContextDropRef>, isActive: () => boolean) => void,
) {
  const handleDrop = useEffectEvent(onDrop);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes the target element to thread-context drop events and marks old drops inactive
  useEffect(() => {
    const target = targetRef.current;
    if (!target) return;
    let active = true;
    const listener = (event: Event) =>
      handleDrop((event as CustomEvent<ReadonlyArray<ThreadContextDropRef>>).detail, () => active);
    target.addEventListener(THREAD_CONTEXT_DROP_EVENT, listener);
    return () => {
      active = false;
      target.removeEventListener(THREAD_CONTEXT_DROP_EVENT, listener);
    };
  }, [
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- A new environment or target ends the previous listener, so isActive reports false to drops still in flight for it.
    environmentId,
    targetKey,
    targetRef,
  ]);
}

const DROP_TARGET_ATTRIBUTE = "data-thread-context-drop";
const DROP_OVER_ATTRIBUTE = "data-thread-context-over";

export interface ThreadContextDragGhost {
  readonly x: number;
  readonly y: number;
  readonly title: string;
  readonly count: number;
}

let ghost: ThreadContextDragGhost | null = null;
const listeners = new Set<() => void>();

function setGhost(next: ThreadContextDragGhost | null) {
  if (ghost === next) return;
  ghost = next;
  for (const listener of listeners) listener();
}

export function useThreadContextDragGhost(): ThreadContextDragGhost | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => ghost,
    () => null,
  );
}

let overTarget: HTMLElement | null = null;

function findDropTarget(point: { x: number; y: number }): HTMLElement | null {
  return (
    document
      .elementFromPoint(point.x, point.y)
      ?.closest<HTMLElement>(`[${DROP_TARGET_ATTRIBUTE}]`) ?? null
  );
}

export function moveThreadContextDrag(
  point: { x: number; y: number },
  label: { title: string; count: number },
) {
  const target = findDropTarget(point);
  if (target !== overTarget) {
    overTarget?.removeAttribute(DROP_OVER_ATTRIBUTE);
    target?.setAttribute(DROP_OVER_ATTRIBUTE, "true");
    overTarget = target;
  }
  setGhost({ x: point.x, y: point.y, ...label });
  const stage = document
    .elementFromPoint(point.x, point.y)
    ?.closest<HTMLElement>('[data-slot="split-workbench-stage"]');
  setSplitDrag(stage && !target ? { x: point.x, y: point.y, ...label } : null);
}

export function endThreadContextDrag() {
  overTarget?.removeAttribute(DROP_OVER_ATTRIBUTE);
  overTarget = null;
  setGhost(null);
  setSplitDrag(null);
}

export function dropThreadContext(
  point: { x: number; y: number },
  threads: ReadonlyArray<ThreadContextDropRef>,
): boolean {
  const target = findDropTarget(point);
  if (threads.length === 0) return false;
  if (target) {
    target.dispatchEvent(new CustomEvent(THREAD_CONTEXT_DROP_EVENT, { detail: threads }));
    return true;
  }
  const stage = document
    .elementFromPoint(point.x, point.y)
    ?.closest<HTMLElement>('[data-slot="split-workbench-stage"]');
  if (!stage) return false;
  const drop = { point, threads } satisfies ThreadContextSplitDrop;
  for (const listener of splitDropListeners) listener(drop);
  return true;
}

export function threadContextDropTargetProps() {
  return { [DROP_TARGET_ATTRIBUTE]: "true" } as const;
}
