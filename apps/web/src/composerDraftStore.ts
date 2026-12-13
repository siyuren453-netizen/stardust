import {
  parseScopedProjectKey,
  parseScopedThreadKey,
  scopedThreadKey,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import type {
  EnvironmentShellState,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import {
  DEFAULT_MODEL,
  DEFAULT_MODEL_BY_PROVIDER,
  defaultInstanceIdForDriver,
  type EnvironmentId,
  type ModelSelection,
  type ProviderInstanceId,
  type ScopedThreadRef,
  type ThreadId,
} from "@t3tools/contracts";
import {
  createModelSelection,
  draftModelPickMatchesThread,
  normalizeCustomModelSlug,
} from "@t3tools/shared/model";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import { AsyncResult, Atom, type AtomRegistry } from "effect/reactivity";
import { useSyncExternalStore } from "react";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { useShallow } from "zustand/react/shallow";
import { waitForDraftHeroTransition } from "./components/chat/draftHeroTransition";
import { createDraftContentActions } from "./composerDraft/contentActions";
import { createComposerDraftStorageController } from "./composerDraft/mediaOffload";
import {
  compactModelSelectionByProvider,
  normalizeModelSelection,
  normalizeProviderDriverKind,
} from "./composerDraft/modelSelection";
import {
  getComposerDraftState,
  migratePersistedComposerDraftStoreState,
  normalizeCurrentPersistedComposerDraftStoreState,
  normalizeTerminalContextsForThread,
  resolveComposerDraftKey,
  resolveComposerThreadId,
  scopedThreadRefsEqual,
  toHydratedDraftThreadState,
  toHydratedThreadDraft,
} from "./composerDraft/normalization";
import { createDraftSessionActions } from "./composerDraft/threadSessionActions";
import {
  COMPOSER_DRAFT_STORAGE_KEY,
  COMPOSER_DRAFT_STORAGE_VERSION,
  composerDraftHasUserContent,
  createEmptyThreadDraft,
  DraftId,
  EMPTY_COMPOSER_DRAFT_MODEL_STATE,
  EMPTY_THREAD_DRAFT,
  isRuntimeMode,
  revokeDraftThreadPreviewUrls,
  shouldRemoveDraft,
  type ComposerDraftModelState,
  type ComposerDraftStoreState,
  type ComposerPersistState,
  type ComposerThreadDraftState,
  type ComposerThreadTarget,
  type DraftPromotionShell,
  type DraftThreadState,
} from "./composerDraft/types";
import { terminalContextReference } from "./lib/composerContextRecords";
import {
  ensureInlineContextReferences,
  removeInlineContextReference,
} from "./lib/composerContextReferences";

export {
  checkoutPullRequestUrlToLink,
  COMPOSER_DRAFT_STORAGE_KEY,
  composerDraftHasUserContent,
  composerFileDedupKey,
  composerFileMatchesReattachMarker,
  composerFileNeedsReattach,
  DraftId,
  PersistedComposerDraftFileAttachment,
  PersistedComposerFileAttachment,
  PersistedComposerImageAttachment,
  type ComposerContextAddOptions,
  type ComposerContextInsertionHandler,
  type ComposerFileAttachment,
  type ComposerImageAttachment,
  type ComposerThreadDraftState,
  type ComposerThreadTarget,
  type DraftCheckoutPullRequest,
  type DraftSessionState,
  type DraftThreadEnvMode,
  type DraftThreadState,
  type EffectiveComposerModelState,
} from "./composerDraft/types";
export { deriveEffectiveComposerModelState, isSameModel } from "./composerDraft/modelSelection";
export {
  composerTargetKey,
  hydrateImagesFromPersisted,
  partializeComposerDraftStoreState,
  queuedRunEditDraftId,
  resolveComposerDraftKey,
} from "./composerDraft/normalization";

const storageController = createComposerDraftStorageController();

export function useComposerDraftPersistenceStatus() {
  return useSyncExternalStore(
    storageController.debouncedStorage.subscribe,
    storageController.debouncedStorage.getStatus,
    storageController.debouncedStorage.getStatus,
  );
}

export function retryComposerDraftPersistence(): void {
  if (storageController.debouncedStorage.retry()) {
    void useComposerDraftStore.persist.rehydrate();
  } else {
    void storageController.hydrateOffloadedMediaFromIndexedDb();
  }
}

export function exportComposerDraftRecovery() {
  return storageController.exportRecovery();
}

export function resolveLiveComposerDraftTarget(
  target: ComposerThreadTarget,
): ComposerThreadTarget | null {
  if (typeof target !== "string") return target;
  const state = composerDraftStore.getState();
  const promoted = state.promotedDraftRedirects[target];
  if (promoted) return promoted;
  return state.draftThreadsByThreadKey[target] || state.draftsByThreadKey[target] ? target : null;
}

export function readComposerDraftPrompt(target: ComposerThreadTarget): string | null {
  const live = resolveLiveComposerDraftTarget(target);
  if (live === null) return null;
  const state = composerDraftStore.getState();
  const threadKey = resolveComposerDraftKey(state, live);
  if (!threadKey) return null;
  return state.draftsByThreadKey[threadKey]?.prompt ?? "";
}

const composerDraftStore = create<ComposerDraftStoreState>()(
  persist(
    (set, get) => ({
      draftsByThreadKey: {},
      draftThreadsByThreadKey: {},
      logicalProjectDraftThreadKeyByLogicalProjectKey: {},
      backgroundSubmissionThreadKeys: {},
      promotedDraftRedirects: {},
      rewindingThreadKeys: new Set<string>(),
      stickyModelSelectionByProvider: {},
      stickyOptionsByModelByProvider: {},
      stickyActiveProvider: null,
      ...createDraftSessionActions(set, get),
      setStickyModelSelection: (modelSelection) => {
        const normalized = normalizeModelSelection(modelSelection);
        set((state) => {
          if (!normalized) {
            return state;
          }
          const current = state.stickyModelSelectionByProvider[normalized.instanceId];
          // Model-only updates omit options; preserve sticky traits across model switches and new chats.
          const nextSelection =
            normalized.options !== undefined
              ? normalized
              : createModelSelection(normalized.instanceId, normalized.model, current?.options);
          const nextMap: Partial<Record<ProviderInstanceId, ModelSelection>> = {
            ...state.stickyModelSelectionByProvider,
            [normalized.instanceId]: nextSelection,
          };
          if (Equal.equals(state.stickyModelSelectionByProvider, nextMap)) {
            return state.stickyActiveProvider === normalized.instanceId
              ? state
              : { stickyActiveProvider: normalized.instanceId };
          }
          return {
            stickyModelSelectionByProvider: nextMap,
            stickyActiveProvider: normalized.instanceId,
          };
        });
      },
      applyStickyState: (threadRef) => {
        const threadKey = resolveComposerDraftKey(get(), threadRef) ?? "";
        if (threadKey.length === 0) {
          return;
        }
        set((state) => {
          const stickyMap = state.stickyModelSelectionByProvider;
          const stickyActiveProvider = state.stickyActiveProvider;
          const existing = state.draftsByThreadKey[threadKey];
          const base = existing ?? createEmptyThreadDraft();
          const nextMap = compactModelSelectionByProvider(stickyMap);
          if (
            Equal.equals(base.modelSelectionByProvider, nextMap) &&
            base.activeProvider === stickyActiveProvider &&
            base.modelSelectionExplicit === undefined
          ) {
            return state;
          }
          const { modelSelectionExplicit: _modelSelectionExplicit, ...retained } = base;
          const nextDraft: ComposerThreadDraftState = {
            ...retained,
            modelSelectionByProvider: nextMap,
            activeProvider: stickyActiveProvider,
          };
          const nextDraftsByThreadKey = { ...state.draftsByThreadKey };
          if (shouldRemoveDraft(nextDraft)) {
            delete nextDraftsByThreadKey[threadKey];
          } else {
            nextDraftsByThreadKey[threadKey] = nextDraft;
          }
          return { draftsByThreadKey: nextDraftsByThreadKey };
        });
      },
      setPrompt: (threadRef, prompt) => {
        const threadKey = resolveComposerDraftKey(get(), threadRef) ?? "";
        if (threadKey.length === 0) {
          return;
        }
        set((state) => {
          const existing = state.draftsByThreadKey[threadKey] ?? createEmptyThreadDraft();
          const nextDraft: ComposerThreadDraftState = {
            ...existing,
            prompt,
          };
          const nextDraftsByThreadKey = { ...state.draftsByThreadKey };
          if (shouldRemoveDraft(nextDraft)) {
            delete nextDraftsByThreadKey[threadKey];
          } else {
            nextDraftsByThreadKey[threadKey] = nextDraft;
          }
          return { draftsByThreadKey: nextDraftsByThreadKey };
        });
      },
      setTerminalContexts: (threadRef, contexts) => {
        const threadKey = resolveComposerDraftKey(get(), threadRef);
        const threadId = resolveComposerThreadId(get(), threadRef);
        if (!threadKey || !threadId) {
          return;
        }
        const normalizedContexts = normalizeTerminalContextsForThread(threadId, contexts);
        set((state) => {
          const existing = state.draftsByThreadKey[threadKey] ?? createEmptyThreadDraft();
          const nextDraft: ComposerThreadDraftState = {
            ...existing,
            prompt: ensureInlineContextReferences(
              existing.terminalContexts
                .filter((context) => !normalizedContexts.some((next) => next.id === context.id))
                .reduce(
                  (prompt, context) =>
                    removeInlineContextReference(
                      prompt,
                      terminalContextReference(context).contextId,
                    ).prompt,
                  existing.prompt,
                ),
              normalizedContexts.map(terminalContextReference),
            ),
            terminalContexts: normalizedContexts,
          };
          const nextDraftsByThreadKey = { ...state.draftsByThreadKey };
          if (shouldRemoveDraft(nextDraft)) {
            delete nextDraftsByThreadKey[threadKey];
          } else {
            nextDraftsByThreadKey[threadKey] = nextDraft;
          }
          return { draftsByThreadKey: nextDraftsByThreadKey };
        });
      },
      setModelSelection: (threadRef, modelSelection, opts) => {
        const threadKey = resolveComposerDraftKey(get(), threadRef) ?? "";
        if (threadKey.length === 0) {
          return;
        }
        const normalized = normalizeModelSelection(modelSelection);
        set((state) => {
          const existing = state.draftsByThreadKey[threadKey];
          if (!existing && normalized === null) {
            return state;
          }
          const base = existing ?? createEmptyThreadDraft();
          const nextMap = { ...base.modelSelectionByProvider };
          if (normalized) {
            const current = nextMap[normalized.instanceId];
            if (normalized.options !== undefined || opts?.replaceOptions) {
              nextMap[normalized.instanceId] = normalized as ModelSelection;
            } else {
              nextMap[normalized.instanceId] = createModelSelection(
                normalized.instanceId,
                normalized.model,
                current?.options,
              );
            }
          }
          const nextActiveProvider = normalized?.instanceId ?? base.activeProvider;
          if (
            opts?.explicit !== true &&
            Equal.equals(base.modelSelectionByProvider, nextMap) &&
            base.activeProvider === nextActiveProvider &&
            !base.modelSelectionExplicit
          ) {
            return state;
          }
          const { modelSelectionExplicit: _previousExplicit, ...restBase } = base;
          const nextDraft: ComposerThreadDraftState = {
            ...restBase,
            modelSelectionByProvider: nextMap,
            activeProvider: nextActiveProvider,
            ...(opts?.explicit === true ? { modelSelectionExplicit: true as const } : {}),
          };
          const nextDraftsByThreadKey = { ...state.draftsByThreadKey };
          if (shouldRemoveDraft(nextDraft)) {
            delete nextDraftsByThreadKey[threadKey];
          } else {
            nextDraftsByThreadKey[threadKey] = nextDraft;
          }
          return { draftsByThreadKey: nextDraftsByThreadKey };
        });
      },
      releaseModelSelection: (threadRef, modelSelection) => {
        const threadKey = scopedThreadKey(threadRef);
        set((state) => {
          const draft = state.draftsByThreadKey[threadKey];
          // A newer pick, even of the same model, is still waiting for its own reply.
          if (
            !draft?.activeProvider ||
            draft.modelSelectionByProvider[draft.activeProvider] !== modelSelection
          ) {
            return state;
          }
          const { modelSelectionExplicit: _explicit, ...retained } = draft;
          const next = { ...retained, activeProvider: null, modelSelectionByProvider: {} };
          const draftsByThreadKey = { ...state.draftsByThreadKey };
          if (shouldRemoveDraft(next)) delete draftsByThreadKey[threadKey];
          else draftsByThreadKey[threadKey] = next;
          return { draftsByThreadKey };
        });
      },
      setProviderModelOptions: (threadRef, provider, nextProviderOptions, options) => {
        const threadKey = resolveComposerDraftKey(get(), threadRef) ?? "";
        if (threadKey.length === 0) {
          return;
        }
        const normalizedProvider = normalizeProviderDriverKind(provider);
        if (normalizedProvider === null) {
          return;
        }
        const instanceKey = options?.instanceId ?? defaultInstanceIdForDriver(normalizedProvider);
        const fallbackModel =
          normalizeCustomModelSlug(options?.model) ??
          DEFAULT_MODEL_BY_PROVIDER[normalizedProvider] ??
          DEFAULT_MODEL;
        const providerOpts =
          nextProviderOptions && nextProviderOptions.length > 0 ? nextProviderOptions : undefined;

        set((state) => {
          const existing = state.draftsByThreadKey[threadKey];
          const base = existing ?? createEmptyThreadDraft();

          const nextMap = { ...base.modelSelectionByProvider };
          nextMap[instanceKey] = createModelSelection(
            instanceKey,
            normalizeCustomModelSlug(options?.model) ??
              nextMap[instanceKey]?.model ??
              fallbackModel,
            providerOpts,
          );

          let nextStickyMap = state.stickyModelSelectionByProvider;
          let nextOptionsByModel = state.stickyOptionsByModelByProvider;
          let nextStickyActiveProvider = state.stickyActiveProvider;
          if (options?.persistSticky === true) {
            nextStickyMap = { ...state.stickyModelSelectionByProvider };
            const stickyBase =
              nextStickyMap[instanceKey] ??
              base.modelSelectionByProvider[instanceKey] ??
              createModelSelection(instanceKey, fallbackModel);
            const rememberedModel = normalizeCustomModelSlug(options?.model) ?? stickyBase.model;
            const appliesToSticky = rememberedModel === stickyBase.model;
            if (providerOpts) {
              if (appliesToSticky) {
                nextStickyMap[instanceKey] = createModelSelection(
                  instanceKey,
                  stickyBase.model,
                  providerOpts,
                );
              }
              nextOptionsByModel = {
                ...state.stickyOptionsByModelByProvider,
                [instanceKey]: {
                  ...state.stickyOptionsByModelByProvider[instanceKey],
                  [rememberedModel]: providerOpts,
                },
              };
            } else {
              if (appliesToSticky && (stickyBase.options?.length ?? 0) > 0) {
                const { options: _, ...rest } = stickyBase;
                nextStickyMap[instanceKey] = rest as ModelSelection;
              }
              const rememberedByModel = {
                ...state.stickyOptionsByModelByProvider[instanceKey],
              };
              delete rememberedByModel[rememberedModel];
              nextOptionsByModel = {
                ...state.stickyOptionsByModelByProvider,
                [instanceKey]: rememberedByModel,
              };
            }
            nextStickyActiveProvider = options.instanceId
              ? instanceKey
              : (base.activeProvider ?? instanceKey);
          }

          const { modelSelectionExplicit: _previousExplicit, ...restBase } = base;
          const nextDraft: ComposerThreadDraftState = {
            ...restBase,
            ...(options?.instanceId ? { activeProvider: instanceKey } : {}),
            modelSelectionByProvider: nextMap,
            modelSelectionExplicit: true,
          };
          const nextDraftsByThreadKey = { ...state.draftsByThreadKey };
          if (shouldRemoveDraft(nextDraft)) {
            delete nextDraftsByThreadKey[threadKey];
          } else {
            nextDraftsByThreadKey[threadKey] = nextDraft;
          }

          return {
            draftsByThreadKey: nextDraftsByThreadKey,
            ...(options?.persistSticky === true
              ? {
                  stickyModelSelectionByProvider: nextStickyMap,
                  stickyOptionsByModelByProvider: nextOptionsByModel,
                  stickyActiveProvider: nextStickyActiveProvider,
                }
              : {}),
          };
        });
      },
      setRuntimeMode: (threadRef, runtimeMode) => {
        const threadKey = resolveComposerDraftKey(get(), threadRef) ?? "";
        if (threadKey.length === 0) {
          return;
        }
        const nextRuntimeMode = isRuntimeMode(runtimeMode) ? runtimeMode : null;
        set((state) => {
          const existing = state.draftsByThreadKey[threadKey];
          if (!existing && nextRuntimeMode === null) {
            return state;
          }
          const base = existing ?? createEmptyThreadDraft();
          if (base.runtimeMode === nextRuntimeMode) {
            return state;
          }
          const nextDraft: ComposerThreadDraftState = {
            ...base,
            runtimeMode: nextRuntimeMode,
          };
          const nextDraftsByThreadKey = { ...state.draftsByThreadKey };
          if (shouldRemoveDraft(nextDraft)) {
            delete nextDraftsByThreadKey[threadKey];
          } else {
            nextDraftsByThreadKey[threadKey] = nextDraft;
          }
          return { draftsByThreadKey: nextDraftsByThreadKey };
        });
      },
      setInteractionMode: (threadRef, interactionMode) => {
        const threadKey = resolveComposerDraftKey(get(), threadRef) ?? "";
        if (threadKey.length === 0) {
          return;
        }
        const nextInteractionMode =
          interactionMode === "plan" || interactionMode === "default" ? interactionMode : null;
        set((state) => {
          const existing = state.draftsByThreadKey[threadKey];
          if (!existing && nextInteractionMode === null) {
            return state;
          }
          const base = existing ?? createEmptyThreadDraft();
          if (base.interactionMode === nextInteractionMode) {
            return state;
          }
          const nextDraft: ComposerThreadDraftState = {
            ...base,
            interactionMode: nextInteractionMode,
          };
          const nextDraftsByThreadKey = { ...state.draftsByThreadKey };
          if (shouldRemoveDraft(nextDraft)) {
            delete nextDraftsByThreadKey[threadKey];
          } else {
            nextDraftsByThreadKey[threadKey] = nextDraft;
          }
          return { draftsByThreadKey: nextDraftsByThreadKey };
        });
      },
      ...createDraftContentActions(set, get, storageController),
    }),
    {
      name: COMPOSER_DRAFT_STORAGE_KEY,
      version: COMPOSER_DRAFT_STORAGE_VERSION,
      storage: storageController.persistStorage,
      migrate: migratePersistedComposerDraftStoreState,
      partialize: (state): ComposerPersistState => ({ capturedState: state }),
      onRehydrateStorage: () => () => {
        queueMicrotask(() => {
          void storageController.hydrateOffloadedMediaFromIndexedDb();
        });
      },
      merge: (persistedState, currentState) => {
        const normalizedPersisted =
          normalizeCurrentPersistedComposerDraftStoreState(persistedState);
        const draftsByThreadKey = Object.fromEntries(
          Object.entries(normalizedPersisted.draftsByThreadKey).map(([threadKey, draft]) => [
            threadKey,
            toHydratedThreadDraft(draft),
          ]),
        );
        const draftThreadsByThreadKey = Object.fromEntries(
          Object.entries(normalizedPersisted.draftThreadsByThreadKey).map(
            ([threadKey, draftThread]) => [threadKey, toHydratedDraftThreadState(draftThread)],
          ),
        ) as Record<string, DraftThreadState>;
        return {
          ...currentState,
          draftsByThreadKey,
          draftThreadsByThreadKey,
          logicalProjectDraftThreadKeyByLogicalProjectKey:
            normalizedPersisted.logicalProjectDraftThreadKeyByLogicalProjectKey,
          stickyModelSelectionByProvider: normalizedPersisted.stickyModelSelectionByProvider ?? {},
          stickyOptionsByModelByProvider: normalizedPersisted.stickyOptionsByModelByProvider ?? {},
          stickyActiveProvider: normalizedPersisted.stickyActiveProvider ?? null,
        };
      },
    },
  ),
);

storageController.bindStore(composerDraftStore);

export const useComposerDraftStore = composerDraftStore;

export function subscribeComposerDraftModelReconciliation(input: {
  readonly registry: AtomRegistry.AtomRegistry;
  readonly threadRefsAtom: Atom.Atom<ReadonlyArray<ScopedThreadRef>>;
  readonly threadShellAtom: (ref: ScopedThreadRef) => Atom.Atom<EnvironmentThreadShell | null>;
  readonly shellStateAtom: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<AsyncResult.AsyncResult<EnvironmentShellState, unknown>>;
  readonly pendingThreadIdsAtom: (environmentId: EnvironmentId) => Atom.Atom<ReadonlySet<ThreadId>>;
}): () => void {
  const draftsAtom = Atom.make(composerDraftStore.getState());
  const unsubscribeDrafts = composerDraftStore.subscribe((state) =>
    input.registry.set(draftsAtom, state),
  );
  const threadKeysAtom = Atom.map(
    input.threadRefsAtom,
    (refs) => new Set(refs.map(scopedThreadKey)),
  );
  const matchesAtom = Atom.make((get) => {
    const state = get(draftsAtom);
    const threadKeys = get(threadKeysAtom);
    const matches: Array<readonly [string, ComposerThreadDraftState]> = [];
    for (const [key, draft] of Object.entries(state.draftsByThreadKey)) {
      if (state.draftThreadsByThreadKey[key] || draft.activeProvider === null) continue;
      const ref = parseScopedThreadKey(key);
      const pick = draft.modelSelectionByProvider[draft.activeProvider];
      if (!ref || !pick || !threadKeys.has(key)) continue;
      const thread = get(input.threadShellAtom(ref));
      if (!thread || !draftModelPickMatchesThread(pick, thread.modelSelection)) continue;
      if (get(input.pendingThreadIdsAtom(ref.environmentId)).has(ref.threadId)) continue;
      const shell = AsyncResult.getOrElse(get(input.shellStateAtom(ref.environmentId)), () => null);
      if (shell?.status !== "live") continue;
      const authoritativeThread = Option.getOrNull(shell.snapshot)?.threads.find(
        (candidate) => candidate.id === ref.threadId,
      );
      if (
        authoritativeThread &&
        draftModelPickMatchesThread(pick, authoritativeThread.modelSelection)
      ) {
        matches.push([key, draft]);
      }
    }
    return matches;
  });
  const unsubscribeMatches = input.registry.subscribe(
    matchesAtom,
    (matches) => {
      if (matches.length === 0) return;
      composerDraftStore.setState((state) => {
        const drafts = { ...state.draftsByThreadKey };
        for (const [key, matchedDraft] of matches) {
          if (drafts[key] !== matchedDraft) continue;
          const { modelSelectionExplicit: _explicit, ...retained } = matchedDraft;
          const draft = { ...retained, activeProvider: null, modelSelectionByProvider: {} };
          if (shouldRemoveDraft(draft)) delete drafts[key];
          else drafts[key] = draft;
        }
        return { draftsByThreadKey: drafts };
      });
    },
    { immediate: true },
  );
  return () => {
    unsubscribeMatches();
    unsubscribeDrafts();
  };
}

export function beginBackgroundDraftSubmissionByRef(threadRef: ScopedThreadRef): void {
  const threadKey = scopedThreadKey(threadRef);
  useComposerDraftStore.setState((state) => ({
    backgroundSubmissionThreadKeys: { ...state.backgroundSubmissionThreadKeys, [threadKey]: true },
  }));
}

export function clearBackgroundDraftSubmissionByRef(threadRef: ScopedThreadRef): void {
  const threadKey = scopedThreadKey(threadRef);
  useComposerDraftStore.setState((state) => {
    if (!state.backgroundSubmissionThreadKeys[threadKey]) {
      return state;
    }
    const backgroundSubmissionThreadKeys = { ...state.backgroundSubmissionThreadKeys };
    delete backgroundSubmissionThreadKeys[threadKey];
    return { backgroundSubmissionThreadKeys };
  });
}

export function clearComposerDraftsEnvironment(environmentId: EnvironmentId): void {
  useComposerDraftStore.setState((state) => {
    const removedThreadKeys = new Set<string>();

    for (const [threadKey, draftThread] of Object.entries(state.draftThreadsByThreadKey)) {
      if (draftThread.environmentId === environmentId) {
        removedThreadKeys.add(threadKey);
      }
    }
    for (const threadKey of Object.keys(state.draftsByThreadKey)) {
      if (parseScopedThreadKey(threadKey)?.environmentId === environmentId) {
        removedThreadKeys.add(threadKey);
      }
    }
    for (const [logicalProjectKey, threadKey] of Object.entries(
      state.logicalProjectDraftThreadKeyByLogicalProjectKey,
    )) {
      if (parseScopedProjectKey(logicalProjectKey)?.environmentId === environmentId) {
        removedThreadKeys.add(threadKey);
      }
    }

    const nextLogicalMappings = Object.fromEntries(
      Object.entries(state.logicalProjectDraftThreadKeyByLogicalProjectKey).filter(
        ([logicalProjectKey, threadKey]) =>
          parseScopedProjectKey(logicalProjectKey)?.environmentId !== environmentId &&
          !removedThreadKeys.has(threadKey),
      ),
    ) as Record<string, string>;
    const nextDraftThreads = Object.fromEntries(
      Object.entries(state.draftThreadsByThreadKey).filter(
        ([threadKey, draftThread]) =>
          draftThread.environmentId !== environmentId && !removedThreadKeys.has(threadKey),
      ),
    ) as Record<string, DraftThreadState>;
    const nextDrafts = Object.fromEntries(
      Object.entries(state.draftsByThreadKey).filter(([threadKey, draft]) => {
        if (!removedThreadKeys.has(threadKey)) {
          return true;
        }
        revokeDraftThreadPreviewUrls(draft);
        return false;
      }),
    ) as Record<string, ComposerThreadDraftState>;
    const nextBackgroundSubmissionThreadKeys = Object.fromEntries(
      Object.entries(state.backgroundSubmissionThreadKeys).filter(
        ([threadKey]) => parseScopedThreadKey(threadKey)?.environmentId !== environmentId,
      ),
    ) as Record<string, true>;
    const nextPromotedDraftRedirects = Object.fromEntries(
      Object.entries(state.promotedDraftRedirects).filter(
        ([, promotedTo]) => promotedTo.environmentId !== environmentId,
      ),
    ) as Record<string, ScopedThreadRef>;

    return {
      draftsByThreadKey: nextDrafts,
      draftThreadsByThreadKey: nextDraftThreads,
      logicalProjectDraftThreadKeyByLogicalProjectKey: nextLogicalMappings,
      backgroundSubmissionThreadKeys: nextBackgroundSubmissionThreadKeys,
      promotedDraftRedirects: nextPromotedDraftRedirects,
      rewindingThreadKeys: new Set(
        [...state.rewindingThreadKeys].filter(
          (threadKey) => parseScopedThreadKey(threadKey)?.environmentId !== environmentId,
        ),
      ),
    };
  });
  storageController.debouncedStorage.flush();
}

export function useComposerThreadDraft(threadRef: ComposerThreadTarget): ComposerThreadDraftState {
  return useComposerDraftStore((state) => {
    return getComposerDraftState(state, threadRef) ?? EMPTY_THREAD_DRAFT;
  });
}

export function useThreadHasUnsentDraft(threadRef: ScopedThreadRef): boolean {
  return useComposerDraftStore((state) =>
    composerDraftHasUserContent(getComposerDraftState(state, threadRef)),
  );
}

export function useComposerDraftModelState(
  threadRef: ComposerThreadTarget,
): ComposerDraftModelState {
  return useComposerDraftStore(
    useShallow((state) => {
      const draft = getComposerDraftState(state, threadRef);
      return draft
        ? {
            activeProvider: draft.activeProvider,
            modelSelectionByProvider: draft.modelSelectionByProvider,
            modelSelectionExplicit: draft.modelSelectionExplicit === true,
          }
        : EMPTY_COMPOSER_DRAFT_MODEL_STATE;
    }),
  );
}

export function usePromotingDraftThreadKeys(): ReadonlyArray<string> {
  return useComposerDraftStore(
    useShallow((state) =>
      Object.values(state.draftThreadsByThreadKey).flatMap((draft) =>
        draft.promotedTo ? [scopedThreadKey(draft.promotedTo)] : [],
      ),
    ),
  );
}

export function markPromotedDraftThreadByRef(threadRef: ScopedThreadRef): void {
  const draftStore = useComposerDraftStore.getState();
  for (const [draftId, draftThread] of Object.entries(draftStore.draftThreadsByThreadKey)) {
    if (
      draftThread.environmentId === threadRef.environmentId &&
      draftThread.threadId === threadRef.threadId
    ) {
      draftStore.markDraftThreadPromoting(DraftId.make(draftId), threadRef);
    }
  }
}

export function restoreFailedDraftThread(
  draftId: DraftId,
  draftThread: DraftThreadState,
  threadId: ThreadId,
): void {
  useComposerDraftStore.setState((state) => ({
    draftThreadsByThreadKey: {
      ...state.draftThreadsByThreadKey,
      [draftId]: {
        ...(state.draftThreadsByThreadKey[draftId] ?? draftThread),
        threadId,
        ...(threadId !== draftThread.threadId ? { createdAt: new Date().toISOString() } : {}),
        promotedTo: null,
      },
    },
  }));
}

export function finalizePromotedDraftThreadByRef(threadRef: ScopedThreadRef): void {
  const draftStore = useComposerDraftStore.getState();
  for (const [draftId, draftThread] of Object.entries(draftStore.draftThreadsByThreadKey)) {
    const promotedRef = draftThread.promotedTo;
    const matches = promotedRef
      ? promotedRef.environmentId === threadRef.environmentId &&
        promotedRef.threadId === threadRef.threadId
      : draftThread.environmentId === threadRef.environmentId &&
        draftThread.threadId === threadRef.threadId;
    if (matches) {
      const target = DraftId.make(draftId);
      draftStore.markDraftThreadPromoting(target, threadRef);
      draftStore.finalizePromotedDraftThread(target);
    }
  }
  clearBackgroundDraftSubmissionByRef(threadRef);
}

export function resolveDraftPromotionNavigationTarget(input: {
  serverThreadRef: ScopedThreadRef | null;
  serverThread: DraftPromotionShell | null | undefined;
  backgroundSubmissionPending: boolean;
}): ScopedThreadRef | null {
  if (input.backgroundSubmissionPending) {
    return null;
  }
  const latestRun = input.serverThread?.latestRun ?? null;
  const runStarted = latestRun?.startedAt != null;
  const startupStopped =
    latestRun?.status === "failed" ||
    latestRun?.status === "interrupted" ||
    latestRun?.status === "cancelled";
  const messagePersisted = input.serverThread?.latestUserMessageAt != null;
  return runStarted || startupStopped || messagePersisted ? input.serverThreadRef : null;
}

export function subscribeDraftThreadPromotion(input: {
  readonly registry: AtomRegistry.AtomRegistry;
  readonly threadRefsAtom: Atom.Atom<ReadonlyArray<ScopedThreadRef>>;
  readonly threadShellAtom: (ref: ScopedThreadRef) => Atom.Atom<DraftPromotionShell | null>;
}): () => void {
  // Only the promotion slices: prompt edits replace the store state on every keystroke.
  const promotionSlices = (state: ComposerDraftStoreState) => ({
    draftThreadsByThreadKey: state.draftThreadsByThreadKey,
    backgroundSubmissionThreadKeys: state.backgroundSubmissionThreadKeys,
  });
  const draftsAtom = Atom.make(promotionSlices(composerDraftStore.getState()));
  const unsubscribeDrafts = composerDraftStore.subscribe((state, previous) => {
    if (
      state.draftThreadsByThreadKey === previous.draftThreadsByThreadKey &&
      state.backgroundSubmissionThreadKeys === previous.backgroundSubmissionThreadKeys
    ) {
      return;
    }
    input.registry.set(draftsAtom, promotionSlices(state));
  });
  const threadKeysAtom = Atom.map(
    input.threadRefsAtom,
    (refs) => new Set(refs.map(scopedThreadKey)),
  );
  const milestonesAtom = Atom.make((get) => {
    const state = get(draftsAtom);
    const threadKeys = get(threadKeysAtom);
    const arrived: Array<readonly [DraftId, ScopedThreadRef]> = [];
    const owned: Array<readonly [DraftId, ScopedThreadRef]> = [];
    for (const [draftId, draftThread] of Object.entries(state.draftThreadsByThreadKey)) {
      const ref =
        draftThread.promotedTo ?? scopeThreadRef(draftThread.environmentId, draftThread.threadId);
      const threadKey = scopedThreadKey(ref);
      if (!threadKeys.has(threadKey)) continue;
      if (!draftThread.promotedTo) {
        arrived.push([DraftId.make(draftId), ref]);
        continue;
      }
      const target = resolveDraftPromotionNavigationTarget({
        serverThreadRef: ref,
        serverThread: get(input.threadShellAtom(ref)),
        backgroundSubmissionPending: state.backgroundSubmissionThreadKeys[threadKey] === true,
      });
      if (target) owned.push([DraftId.make(draftId), target]);
    }
    return { arrived, owned };
  });
  let disposed = false;
  const finalizing = new Set<DraftId>();
  const unsubscribeMilestones = input.registry.subscribe(
    milestonesAtom,
    ({ arrived, owned }) => {
      const store = composerDraftStore.getState();
      for (const [draftId, ref] of arrived) {
        store.markDraftThreadPromoting(draftId, ref);
      }
      for (const [draftId, ref] of owned) {
        if (finalizing.has(draftId)) continue;
        finalizing.add(draftId);
        void waitForDraftHeroTransition().then(() => {
          finalizing.delete(draftId);
          if (disposed) return;
          const current = composerDraftStore.getState().draftThreadsByThreadKey[draftId];
          if (!current || !scopedThreadRefsEqual(current.promotedTo, ref)) return;
          finalizePromotedDraftThreadByRef(ref);
        });
      }
    },
    { immediate: true },
  );
  return () => {
    disposed = true;
    unsubscribeMilestones();
    unsubscribeDrafts();
  };
}
