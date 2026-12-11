import type { AnyRouter } from "@tanstack/react-router";
import type { AtomRegistry } from "effect/reactivity";

import { useGuideRunStore } from "./guideRunStore";

/**
 * Defers loading PullRequestGuideRunCoordinator (and its pull-request/markdown graph)
 * until at least one review-guide run is actively watched.
 */
export function startGuideRunNotificationsLazy(
  registry: AtomRegistry.AtomRegistry,
  router: AnyRouter,
): () => void {
  let stopped = false;
  let started = false;
  let stopCoordinator: (() => void) | null = null;

  const ensureStarted = () => {
    if (stopped || started) return;
    if (Object.keys(useGuideRunStore.getState().watches).length === 0) return;
    started = true;
    void import("./PullRequestGuideRunCoordinator").then((mod) => {
      if (stopped) return;
      stopCoordinator = mod.startGuideRunNotifications(registry, router);
    });
  };

  ensureStarted();
  const unsubscribe = useGuideRunStore.subscribe((state, previous) => {
    if (state.watches !== previous.watches) {
      ensureStarted();
    }
  });

  return () => {
    stopped = true;
    unsubscribe();
    stopCoordinator?.();
    stopCoordinator = null;
  };
}
