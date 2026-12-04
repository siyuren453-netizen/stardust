import { useComposerDraftStore, type ComposerThreadTarget } from "../composerDraftStore";
import type { ComposerHandleRef } from "../composerHandleContext";

export type ActiveComposerKind = "thread" | "assistant" | "rooms" | "orchestrator";

export interface ActiveComposerRegistration {
  readonly id: string;
  readonly kind: ActiveComposerKind;
  readonly draftTarget?: ComposerThreadTarget | null;
  readonly composerRef?: ComposerHandleRef | null;
  readonly hidden?: boolean;
  readonly insertText: (text: string) => boolean;
  readonly focus?: () => void;
}

interface StoredComposerEntry {
  target: ActiveComposerRegistration;
  lastActivatedSeq: number;
  registeredSeq: number;
}

let nextSeq = 1;
const registeredTargets = new Map<string, StoredComposerEntry>();
let lastRememberedDraftTarget: ComposerThreadTarget | null = null;

export function appendComposerSnippet(existing: string, snippet: string): string {
  const cleanSnippet = snippet.trim();
  if (!cleanSnippet) return existing;
  if (!existing.trim()) return cleanSnippet;
  return existing.endsWith("\n") ? `${existing}${cleanSnippet}` : `${existing}\n\n${cleanSnippet}`;
}

export function insertTextIntoDraftTarget(
  target: ComposerThreadTarget,
  snippet: string,
  composerRef?: ComposerHandleRef | null,
): boolean {
  const clean = snippet.trim();
  if (!clean) return false;
  const store = useComposerDraftStore.getState();
  const existing = store.getComposerDraft(target)?.prompt ?? "";
  store.setPrompt(target, appendComposerSnippet(existing, clean));
  composerRef?.current?.focusAtEnd();
  return true;
}

export function registerActiveComposerTarget(target: ActiveComposerRegistration): () => void {
  const existing = registeredTargets.get(target.id);
  const seq = nextSeq++;
  const entry: StoredComposerEntry = existing
    ? {
        target,
        registeredSeq: existing.registeredSeq,
        lastActivatedSeq: existing.lastActivatedSeq,
      }
    : {
        target,
        registeredSeq: seq,
        lastActivatedSeq: 0,
      };
  registeredTargets.set(target.id, entry);
  if (!target.hidden && target.draftTarget) {
    lastRememberedDraftTarget = target.draftTarget;
  }
  return () => {
    const current = registeredTargets.get(target.id);
    if (current && current.target === target) {
      registeredTargets.delete(target.id);
    }
  };
}

export function markActiveComposerTarget(id: string): void {
  const entry = registeredTargets.get(id);
  if (!entry || entry.target.hidden) return;
  entry.lastActivatedSeq = nextSeq++;
  if (entry.target.draftTarget) {
    lastRememberedDraftTarget = entry.target.draftTarget;
  }
}

export function resolveActiveComposerTarget(): ActiveComposerRegistration | null {
  let best: StoredComposerEntry | null = null;
  for (const entry of registeredTargets.values()) {
    if (entry.target.hidden) continue;
    if (best === null) {
      best = entry;
      continue;
    }
    if (entry.lastActivatedSeq !== best.lastActivatedSeq) {
      if (entry.lastActivatedSeq > best.lastActivatedSeq) best = entry;
      continue;
    }
    if (entry.registeredSeq > best.registeredSeq) {
      best = entry;
    }
  }
  return best?.target ?? null;
}

export function resolveActiveCaptureTarget(): ComposerThreadTarget | null {
  const active = resolveActiveComposerTarget();
  if (active?.draftTarget) {
    return active.draftTarget;
  }
  return null;
}

export function resolveTransferDraftTarget(): ComposerThreadTarget | null {
  return resolveActiveCaptureTarget() ?? lastRememberedDraftTarget;
}

export function insertTextIntoActiveComposer(
  snippet: string,
  options?: { readonly allowRememberedFallback?: boolean },
): { readonly inserted: boolean; readonly kind: ActiveComposerKind | "remembered-draft" | null } {
  const active = resolveActiveComposerTarget();
  if (active && active.insertText(snippet)) {
    active.focus?.();
    return { inserted: true, kind: active.kind };
  }
  if (options?.allowRememberedFallback && lastRememberedDraftTarget !== null) {
    const inserted = insertTextIntoDraftTarget(lastRememberedDraftTarget, snippet);
    return { inserted, kind: inserted ? "remembered-draft" : null };
  }
  return { inserted: false, kind: null };
}

export function focusActiveComposerTarget(): boolean {
  const active = resolveActiveComposerTarget();
  if (!active) return false;
  if (active.focus) {
    active.focus();
    return true;
  }
  if (active.composerRef?.current) {
    active.composerRef.current.focusAtEnd();
    return true;
  }
  return false;
}

export function __resetActiveComposerRegistryForTests(): void {
  registeredTargets.clear();
  lastRememberedDraftTarget = null;
  nextSeq = 1;
}
