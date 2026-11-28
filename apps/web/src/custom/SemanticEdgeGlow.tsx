import type { ReactNode } from "react";

import { cn } from "../lib/utils";
import { classifyPersonalActiveThread, type ActiveThreadStatusInput } from "./activeThreadStatus";

export type SemanticEdgeGlowTone = "attention" | "error" | "done" | "none";

export type SemanticEdgeGlowThreadInput = ActiveThreadStatusInput & {
  readonly lastVisitedAt?: string | null | undefined;
};

function hasUnseenBackgroundDone(thread: SemanticEdgeGlowThreadInput): boolean {
  if (thread.deletedAt != null || thread.archivedAt != null) {
    return false;
  }
  if (thread.settledOverride === "settled") {
    return false;
  }
  if (thread.latestRun?.status !== "completed" || !thread.latestRun.completedAt) {
    return false;
  }
  const completedAtMs = Date.parse(thread.latestRun.completedAt);
  if (!Number.isFinite(completedAtMs)) {
    return false;
  }
  if (!thread.lastVisitedAt) {
    return false;
  }
  const lastVisitedAtMs = Date.parse(thread.lastVisitedAt);
  if (!Number.isFinite(lastVisitedAtMs)) {
    return true;
  }
  return completedAtMs > lastVisitedAtMs;
}

export function resolveSemanticEdgeGlowTone(
  thread: SemanticEdgeGlowThreadInput | null | undefined,
): SemanticEdgeGlowTone {
  if (!thread) {
    return "none";
  }
  const active = classifyPersonalActiveThread(thread);
  if (active?.kind === "attention") {
    return "attention";
  }
  if (active?.kind === "error") {
    return "error";
  }
  if (active?.kind === "running") {
    return "none";
  }
  return hasUnseenBackgroundDone(thread) ? "done" : "none";
}

function edgeGlowSurfaceClassName(
  tone: SemanticEdgeGlowTone,
  framed: boolean,
  edgeToEdge: boolean,
): string {
  if (!framed) {
    return "";
  }
  if (edgeToEdge) {
    switch (tone) {
      case "attention":
        return "shadow-[inset_0_0_0_2px_color-mix(in_srgb,var(--warning)_58%,transparent)]";
      case "error":
        return "shadow-[inset_0_0_0_2px_color-mix(in_srgb,var(--destructive)_58%,transparent)]";
      case "done":
        return "shadow-[inset_0_0_0_2px_color-mix(in_srgb,var(--success)_58%,transparent)]";
      case "none":
        return "shadow-none";
    }
  }
  switch (tone) {
    case "attention":
      return "border-warning/75 shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--warning)_42%,transparent),0_0_16px_-6px_color-mix(in_srgb,var(--warning)_38%,transparent)]";
    case "error":
      return "border-destructive/75 shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--destructive)_42%,transparent),0_0_16px_-6px_color-mix(in_srgb,var(--destructive)_38%,transparent)]";
    case "done":
      return "border-success/75 shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--success)_42%,transparent),0_0_16px_-6px_color-mix(in_srgb,var(--success)_38%,transparent)]";
    case "none":
      return "border-border/65 shadow-none";
  }
}

export function SemanticEdgeGlow({
  tone,
  enabled = true,
  framed = true,
  edgeToEdge = false,
  className,
  children,
}: {
  readonly tone: SemanticEdgeGlowTone;
  readonly enabled?: boolean;
  readonly framed?: boolean;
  readonly edgeToEdge?: boolean;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  const effectiveTone: SemanticEdgeGlowTone = enabled ? tone : "none";

  return (
    <div
      data-slot="semantic-edge-glow"
      data-semantic-edge-glow={effectiveTone}
      className={cn(
        "relative flex min-h-0 min-w-0 flex-col",
        framed &&
          (edgeToEdge
            ? "overflow-hidden bg-background transition-[box-shadow] duration-200 motion-reduce:transition-none"
            : "overflow-hidden rounded-lg border bg-background transition-[border-color,box-shadow] duration-200 motion-reduce:transition-none"),
        edgeGlowSurfaceClassName(effectiveTone, framed, edgeToEdge),
        className,
      )}
    >
      {children}
    </div>
  );
}
