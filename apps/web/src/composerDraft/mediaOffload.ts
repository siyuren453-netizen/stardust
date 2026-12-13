import type { PreviewAnnotationPayload } from "@t3tools/contracts";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { PersistStorage, StorageValue } from "zustand/middleware";
import {
  COMPOSER_DRAFT_INLINE_DATA_URL_MAX_CHARS,
  COMPOSER_DRAFT_MEDIA_REF_PREFIX,
  createComposerDraftMediaStore,
  createComposerDraftPersistence,
} from "../lib/composerDraftPersistence";
import { createMemoryStorage } from "../lib/storage";
import { hydrateImagesFromPersisted, partializeComposerDraftStoreState } from "./normalization";
import {
  COMPOSER_DRAFT_STORAGE_KEY,
  COMPOSER_DRAFT_STORAGE_VERSION,
  COMPOSER_PERSIST_DEBOUNCE_MS,
  PersistedComposerDraftStoreStorage,
  shouldRemoveDraft,
  type ComposerDraftStoreSet,
  type ComposerDraftStoreState,
  type ComposerPersistState,
  type ComposerThreadDraftState,
  type PersistedComposerDraftStoreState,
  type PersistedComposerImageAttachment,
  type PersistedComposerThreadDraftState,
} from "./types";

interface ComposerDraftWrite {
  readonly text: string;
  readonly local: PersistedComposerDraftStoreState;
  readonly merged: PersistedComposerDraftStoreState;
}

interface ComposerDraftStoreHandle {
  readonly getState: () => ComposerDraftStoreState;
  readonly setState: ComposerDraftStoreSet;
}

const decodePersistedComposerDraftStoreStorage = Schema.decodeUnknownOption(
  Schema.fromJsonString(PersistedComposerDraftStoreStorage),
);

export function attachmentMediaKey(attachmentId: string): string {
  return `attachment:${attachmentId}`;
}

function annotationScreenshotMediaKey(annotationId: string): string {
  return `annotation:${annotationId}`;
}

function annotationPinScreenshotMediaKey(annotationId: string, pinId: string): string {
  return `annotation-pin:${annotationId}:${pinId}`;
}

function parseMediaRefDataUrl(dataUrl: string): string | null {
  if (!dataUrl.startsWith(COMPOSER_DRAFT_MEDIA_REF_PREFIX)) return null;
  const key = dataUrl.slice(COMPOSER_DRAFT_MEDIA_REF_PREFIX.length);
  return key.length > 0 ? key : null;
}

export function isLargeInlineDataUrl(dataUrl: string): boolean {
  return (
    dataUrl.length > COMPOSER_DRAFT_INLINE_DATA_URL_MAX_CHARS &&
    !dataUrl.startsWith(COMPOSER_DRAFT_MEDIA_REF_PREFIX)
  );
}

function collectReferencedMediaKeys(state: PersistedComposerDraftStoreState): Set<string> {
  const keys = new Set<string>();
  if (!state?.draftsByThreadKey || typeof state.draftsByThreadKey !== "object") return keys;
  for (const draft of Object.values(state.draftsByThreadKey)) {
    for (const attachment of draft?.attachments ?? []) {
      if (typeof attachment.mediaRef === "string" && attachment.mediaRef.length > 0) {
        keys.add(attachment.mediaRef);
      }
    }
    for (const annotation of draft.previewAnnotations ?? []) {
      const topKey = annotation.screenshot
        ? parseMediaRefDataUrl(annotation.screenshot.dataUrl)
        : null;
      if (topKey) keys.add(topKey);
      for (const pin of annotation.pins ?? []) {
        const pinKey = pin.screenshot ? parseMediaRefDataUrl(pin.screenshot.dataUrl) : null;
        if (pinKey) keys.add(pinKey);
      }
    }
  }
  return keys;
}

function mergeDraftRecord<V>(
  stored: Readonly<Record<string, V>> | undefined,
  local: Readonly<Record<string, V>>,
  baseline: Readonly<Record<string, V>>,
): Record<string, V> {
  const merged = { ...stored };
  for (const key of new Set([...Object.keys(local), ...Object.keys(baseline)])) {
    if (Equal.equals(local[key], baseline[key])) continue;
    const value = local[key];
    if (value === undefined) delete merged[key];
    else merged[key] = value;
  }
  return merged;
}

function mergeComposerDraftStates(
  stored: PersistedComposerDraftStoreState,
  local: PersistedComposerDraftStoreState,
  baseline: PersistedComposerDraftStoreState,
): PersistedComposerDraftStoreState {
  const pick = <K extends keyof PersistedComposerDraftStoreState>(key: K) => {
    const value = Equal.equals(local[key], baseline[key]) ? stored[key] : local[key];
    return value === undefined ? {} : { [key]: value };
  };
  return {
    draftsByThreadKey: mergeDraftRecord(
      stored.draftsByThreadKey,
      local.draftsByThreadKey,
      baseline.draftsByThreadKey,
    ),
    draftThreadsByThreadKey: mergeDraftRecord(
      stored.draftThreadsByThreadKey,
      local.draftThreadsByThreadKey,
      baseline.draftThreadsByThreadKey,
    ),
    logicalProjectDraftThreadKeyByLogicalProjectKey: mergeDraftRecord(
      stored.logicalProjectDraftThreadKeyByLogicalProjectKey,
      local.logicalProjectDraftThreadKeyByLogicalProjectKey,
      baseline.logicalProjectDraftThreadKeyByLogicalProjectKey,
    ),
    ...pick("stickyModelSelectionByProvider"),
    ...pick("stickyOptionsByModelByProvider"),
    ...pick("stickyActiveProvider"),
  };
}

export function createComposerDraftStorageController() {
  const memoryStorage = createMemoryStorage();
  // Accessing the global property can itself throw in private/restricted frames.
  const baseStorage = () => (typeof localStorage === "undefined" ? memoryStorage : localStorage);
  const mediaStore = createComposerDraftMediaStore();
  // Maps mediaKey -> exact dataUrl currently durable in IndexedDB so localStorage only stores refs.
  const offloadedMediaDataUrls = new Map<string, string>();
  const inFlightMediaOffloads = new Map<string, Promise<boolean>>();

  let storeHandle: ComposerDraftStoreHandle | null = null;
  let mediaOffloadResaveScheduled = false;
  let loadedState: PersistedComposerDraftStoreState | null = null;
  let lastWrite: ComposerDraftWrite | null = null;
  let pendingWrite: ComposerDraftWrite | null = null;

  const offloadMediaToIndexedDb = async (key: string, dataUrl: string): Promise<boolean> => {
    if (offloadedMediaDataUrls.get(key) === dataUrl) return true;
    if (!mediaStore.isAvailable()) return false;
    const existing = inFlightMediaOffloads.get(key);
    if (existing) {
      const ok = await existing;
      if (ok && offloadedMediaDataUrls.get(key) === dataUrl) return true;
    }
    const writePromise = mediaStore
      .put(key, dataUrl)
      .then((ok) => {
        if (ok) offloadedMediaDataUrls.set(key, dataUrl);
        return ok;
      })
      .finally(() => {
        if (inFlightMediaOffloads.get(key) === writePromise) {
          inFlightMediaOffloads.delete(key);
        }
      });
    inFlightMediaOffloads.set(key, writePromise);
    return writePromise;
  };

  const scheduleMediaOffload = (key: string, dataUrl: string): void => {
    if (offloadedMediaDataUrls.get(key) === dataUrl || inFlightMediaOffloads.has(key)) return;
    if (!mediaStore.isAvailable()) return;
    void offloadMediaToIndexedDb(key, dataUrl).then((ok) => {
      if (!ok || mediaOffloadResaveScheduled || !storeHandle) return;
      mediaOffloadResaveScheduled = true;
      queueMicrotask(() => {
        mediaOffloadResaveScheduled = false;
        if (!storeHandle) return;
        debouncedStorage.setItem(COMPOSER_DRAFT_STORAGE_KEY, {
          state: { capturedState: storeHandle.getState() },
          version: COMPOSER_DRAFT_STORAGE_VERSION,
        });
      });
    });
  };

  const pruneRemovedOffloadedMedia = (state: PersistedComposerDraftStoreState): void => {
    if (offloadedMediaDataUrls.size === 0) return;
    const referenced = collectReferencedMediaKeys(state);
    for (const key of offloadedMediaDataUrls.keys()) {
      if (referenced.has(key)) continue;
      offloadedMediaDataUrls.delete(key);
      void mediaStore.delete(key);
    }
  };

  const compactScreenshotForLocalStorage = (
    screenshot: PreviewAnnotationPayload["screenshot"],
    mediaKey: string,
    options: { readonly stripInlineMedia: boolean; readonly scheduleOffload: boolean },
  ): PreviewAnnotationPayload["screenshot"] => {
    if (!screenshot || screenshot.dataUrl.length === 0) return screenshot;
    if (parseMediaRefDataUrl(screenshot.dataUrl) !== null) return screenshot;
    if (isLargeInlineDataUrl(screenshot.dataUrl)) {
      if (offloadedMediaDataUrls.get(mediaKey) === screenshot.dataUrl) {
        return { ...screenshot, dataUrl: `${COMPOSER_DRAFT_MEDIA_REF_PREFIX}${mediaKey}` };
      }
      if (options.scheduleOffload) {
        scheduleMediaOffload(mediaKey, screenshot.dataUrl);
      }
      if (options.stripInlineMedia) {
        return { ...screenshot, dataUrl: "" };
      }
      return screenshot;
    }
    return options.stripInlineMedia ? { ...screenshot, dataUrl: "" } : screenshot;
  };

  const compactDraftForLocalStorage = (
    draft: PersistedComposerThreadDraftState,
    options: { readonly stripInlineMedia: boolean; readonly scheduleOffload: boolean },
  ): PersistedComposerThreadDraftState => {
    if (!draft || typeof draft !== "object") return draft;
    let attachmentsChanged = false;
    const rawAttachments = Array.isArray(draft.attachments) ? draft.attachments : [];
    const nextAttachments: PersistedComposerImageAttachment[] = [];
    for (const attachment of rawAttachments) {
      if (
        attachment.dataUrl.length === 0 &&
        typeof attachment.mediaRef === "string" &&
        attachment.mediaRef.length > 0
      ) {
        nextAttachments.push(attachment);
        continue;
      }
      if (isLargeInlineDataUrl(attachment.dataUrl)) {
        const mediaKey = attachmentMediaKey(attachment.id);
        if (offloadedMediaDataUrls.get(mediaKey) === attachment.dataUrl) {
          attachmentsChanged = true;
          nextAttachments.push({
            ...attachment,
            dataUrl: "",
            mediaRef: mediaKey,
          });
          continue;
        }
        if (options.scheduleOffload) {
          scheduleMediaOffload(mediaKey, attachment.dataUrl);
        }
        if (options.stripInlineMedia) {
          attachmentsChanged = true;
          continue;
        }
        nextAttachments.push(attachment);
        continue;
      }
      if (options.stripInlineMedia && attachment.dataUrl.length > 0) {
        attachmentsChanged = true;
        continue;
      }
      nextAttachments.push(attachment);
    }

    let annotationsChanged = false;
    const nextAnnotations = draft.previewAnnotations?.map((annotation) => {
      const nextScreenshot = compactScreenshotForLocalStorage(
        annotation.screenshot,
        annotationScreenshotMediaKey(annotation.id),
        options,
      );
      let pinsChanged = false;
      const nextPins = annotation.pins?.map((pin) => {
        const nextPinScreenshot = compactScreenshotForLocalStorage(
          pin.screenshot,
          annotationPinScreenshotMediaKey(annotation.id, pin.id),
          options,
        );
        if (nextPinScreenshot !== pin.screenshot) {
          pinsChanged = true;
          return { ...pin, screenshot: nextPinScreenshot };
        }
        return pin;
      });
      if (nextScreenshot !== annotation.screenshot || pinsChanged) {
        annotationsChanged = true;
        return {
          ...annotation,
          screenshot: nextScreenshot,
          ...(nextPins !== undefined ? { pins: nextPins } : {}),
        };
      }
      return annotation;
    });

    if (!attachmentsChanged && !annotationsChanged) {
      return draft;
    }
    return {
      ...draft,
      attachments: nextAttachments,
      ...(nextAnnotations !== undefined ? { previewAnnotations: nextAnnotations } : {}),
    };
  };

  const compactStoreStateForLocalStorage = (
    state: PersistedComposerDraftStoreState,
    options: { readonly stripInlineMedia: boolean; readonly scheduleOffload: boolean },
  ): PersistedComposerDraftStoreState => {
    if (
      !state ||
      typeof state !== "object" ||
      !state.draftsByThreadKey ||
      typeof state.draftsByThreadKey !== "object"
    ) {
      return state;
    }
    let changed = false;
    const nextDraftsByThreadKey: Record<string, PersistedComposerThreadDraftState> = {};
    for (const [threadKey, draft] of Object.entries(state.draftsByThreadKey)) {
      const compacted = compactDraftForLocalStorage(draft, options);
      if (compacted !== draft) changed = true;
      nextDraftsByThreadKey[threadKey] = compacted;
    }
    return changed ? { ...state, draftsByThreadKey: nextDraftsByThreadKey } : state;
  };

  const readStoredComposerDraftState = (): PersistedComposerDraftStoreState | null => {
    const text = baseStorage().getItem(COMPOSER_DRAFT_STORAGE_KEY);
    if (typeof text !== "string") return null;
    if (text === lastWrite?.text) return lastWrite.merged;
    try {
      const parsed = JSON.parse(text) as StorageValue<PersistedComposerDraftStoreState>;
      return parsed.version === COMPOSER_DRAFT_STORAGE_VERSION ? parsed.state : null;
    } catch {
      return null;
    }
  };

  const serializeWithMode = (
    value: StorageValue<ComposerPersistState>,
    stripInlineMedia: boolean,
  ): string => {
    if (!("capturedState" in value.state)) {
      const compacted = compactStoreStateForLocalStorage(value.state, {
        stripInlineMedia,
        scheduleOffload: !stripInlineMedia,
      });
      return JSON.stringify({ state: compacted, version: value.version });
    }
    const local = compactStoreStateForLocalStorage(
      partializeComposerDraftStoreState(value.state.capturedState),
      {
        stripInlineMedia,
        scheduleOffload: !stripInlineMedia,
      },
    );
    const baseline = lastWrite?.local ?? loadedState;
    const stored = baseline ? readStoredComposerDraftState() : null;
    const mergedRaw =
      stored && baseline ? mergeComposerDraftStates(stored, local, baseline) : local;
    const merged = stripInlineMedia
      ? compactStoreStateForLocalStorage(mergedRaw, {
          stripInlineMedia: true,
          scheduleOffload: false,
        })
      : mergedRaw;
    const text = JSON.stringify({ state: merged, version: value.version });
    pendingWrite = { text, local, merged };
    return text;
  };

  const debouncedStorage = createComposerDraftPersistence<StorageValue<ComposerPersistState>>({
    storage: () => ({
      getItem: (name) => {
        const value = baseStorage().getItem(name);
        return typeof value === "string" ? value : null;
      },
      setItem: (name, text) => {
        baseStorage().setItem(name, text);
        if (pendingWrite?.text === text) {
          lastWrite = pendingWrite;
          pruneRemovedOffloadedMedia(pendingWrite.merged);
        }
      },
      removeItem: (name) => {
        baseStorage().removeItem(name);
        loadedState = null;
        lastWrite = null;
      },
    }),
    canMergeRecovered: (raw, value) => {
      const decoded = decodePersistedComposerDraftStoreStorage(raw);
      if (
        Option.isNone(decoded) ||
        decoded.value.version !== COMPOSER_DRAFT_STORAGE_VERSION ||
        !("capturedState" in value.state) ||
        !loadedState
      )
        return false;
      const local = partializeComposerDraftStoreState(value.state.capturedState);
      const stored = decoded.value.state;
      for (const field of [
        "draftsByThreadKey",
        "draftThreadsByThreadKey",
        "logicalProjectDraftThreadKeyByLogicalProjectKey",
      ] as const) {
        if (Object.keys(local[field]).some((key) => Object.hasOwn(stored[field] ?? {}, key))) {
          return false;
        }
      }
      return true;
    },
    serializeRecovery: (value) =>
      JSON.stringify({
        version: value.version,
        state:
          "capturedState" in value.state
            ? partializeComposerDraftStoreState(value.state.capturedState)
            : value.state,
      }),
    serialize: (value) => serializeWithMode(value, false),
    serializeFallback: (value) => serializeWithMode(value, true),
    debounceMs: COMPOSER_PERSIST_DEBOUNCE_MS,
  });

  const persistStorage: PersistStorage<ComposerPersistState> = {
    getItem: (name) => {
      const raw = debouncedStorage.getItem(name);
      if (typeof raw !== "string") {
        return null;
      }
      return JSON.parse(raw) as StorageValue<ComposerPersistState>;
    },
    setItem: (name, value) => debouncedStorage.setItem(name, value),
    removeItem: (name) => debouncedStorage.removeItem(name),
  };

  if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    window.addEventListener("beforeunload", () => {
      debouncedStorage.flush();
    });
    window.addEventListener("t3:prepare-shutdown", (event) => {
      debouncedStorage.flush();
      if (debouncedStorage.getStatus() !== "saved") event.preventDefault();
    });
  }

  const readPersistedAttachmentIdsFromStorage = (threadKey: string): string[] => {
    if (threadKey.length === 0) {
      return [];
    }
    try {
      const raw = baseStorage().getItem(COMPOSER_DRAFT_STORAGE_KEY);
      if (typeof raw !== "string") {
        return [];
      }
      const decoded = decodePersistedComposerDraftStoreStorage(raw);
      if (Option.isNone(decoded) || decoded.value.version !== COMPOSER_DRAFT_STORAGE_VERSION) {
        return [];
      }
      return (decoded.value.state.draftsByThreadKey[threadKey]?.attachments ?? [])
        .filter(
          (attachment) =>
            attachment.dataUrl.length > 0 ||
            (typeof attachment.mediaRef === "string" && attachment.mediaRef.length > 0),
        )
        .map((attachment) => attachment.id);
    } catch {
      return [];
    }
  };

  const verifyPersistedAttachments = (threadKey: string, set: ComposerDraftStoreSet): void => {
    let persistedIdSet = new Set<string>();
    try {
      debouncedStorage.flush();
      persistedIdSet = new Set(readPersistedAttachmentIdsFromStorage(threadKey));
    } catch {
      persistedIdSet = new Set();
    }
    set((state) => {
      const current = state.draftsByThreadKey[threadKey];
      if (!current) {
        return state;
      }
      const imageIdSet = new Set(current.images.map((image) => image.id));
      const persistedAttachments = current.persistedAttachments.filter(
        (attachment) =>
          (attachment.dataUrl.length === 0 && Boolean(attachment.mediaRef)) ||
          (imageIdSet.has(attachment.id) && persistedIdSet.has(attachment.id)),
      );
      const nonPersistedImageIds: string[] = [];
      for (const image of current.images) {
        if (!persistedIdSet.has(image.id)) {
          nonPersistedImageIds.push(image.id);
        }
      }
      const nextDraft: ComposerThreadDraftState = {
        ...current,
        persistedAttachments,
        nonPersistedImageIds,
      };
      const nextDraftsByThreadKey = { ...state.draftsByThreadKey };
      if (shouldRemoveDraft(nextDraft)) {
        delete nextDraftsByThreadKey[threadKey];
      } else {
        nextDraftsByThreadKey[threadKey] = nextDraft;
      }
      return { draftsByThreadKey: nextDraftsByThreadKey };
    });
  };

  const hydrateOffloadedMediaFromIndexedDb = async (): Promise<void> => {
    if (!storeHandle) return;
    const initialDrafts = storeHandle.getState().draftsByThreadKey;
    const keysToFetch = new Set<string>();
    for (const draft of Object.values(initialDrafts)) {
      for (const attachment of draft.persistedAttachments) {
        if (
          attachment.dataUrl.length === 0 &&
          typeof attachment.mediaRef === "string" &&
          attachment.mediaRef.length > 0
        ) {
          keysToFetch.add(attachment.mediaRef);
        }
      }
      for (const annotation of draft.previewAnnotations) {
        const topKey = annotation.screenshot
          ? parseMediaRefDataUrl(annotation.screenshot.dataUrl)
          : null;
        if (topKey) keysToFetch.add(topKey);
        for (const pin of annotation.pins ?? []) {
          const pinKey = pin.screenshot ? parseMediaRefDataUrl(pin.screenshot.dataUrl) : null;
          if (pinKey) keysToFetch.add(pinKey);
        }
      }
    }
    if (keysToFetch.size === 0) {
      debouncedStorage.setMediaUnavailable(false);
      return;
    }

    const resolved = await mediaStore
      .getMany([...keysToFetch])
      .catch(() => new Map<string, string>());
    // A read failure, partial transaction or missing key is not a deletion.
    // Restore available media while retaining unresolved refs for export/retry.
    debouncedStorage.setMediaUnavailable(resolved.size !== keysToFetch.size);
    if (resolved.size === 0) return;
    for (const [key, dataUrl] of resolved) {
      offloadedMediaDataUrls.set(key, dataUrl);
    }

    storeHandle.setState((state) => {
      let storeChanged = false;
      const nextDraftsByThreadKey = { ...state.draftsByThreadKey };
      for (const [threadKey, draft] of Object.entries(state.draftsByThreadKey)) {
        let draftChanged = false;
        const existingImageIds = new Set(draft.images.map((image) => image.id));
        const newlyHydratedAttachments: PersistedComposerImageAttachment[] = [];
        const nextPersistedAttachments: PersistedComposerImageAttachment[] = [];
        for (const attachment of draft.persistedAttachments) {
          if (
            attachment.dataUrl.length === 0 &&
            typeof attachment.mediaRef === "string" &&
            attachment.mediaRef.length > 0
          ) {
            const dataUrl = resolved.get(attachment.mediaRef);
            if (!dataUrl) {
              nextPersistedAttachments.push(attachment);
            } else {
              draftChanged = true;
              const restored: PersistedComposerImageAttachment = {
                id: attachment.id,
                name: attachment.name,
                mimeType: attachment.mimeType,
                sizeBytes: attachment.sizeBytes,
                dataUrl,
                ...(attachment.source ? { source: attachment.source } : {}),
              };
              nextPersistedAttachments.push(restored);
              if (!existingImageIds.has(restored.id)) {
                newlyHydratedAttachments.push(restored);
              }
            }
            continue;
          }
          nextPersistedAttachments.push(attachment);
        }

        let annotationsChanged = false;
        const nextAnnotations = draft.previewAnnotations.map((annotation) => {
          let nextScreenshot = annotation.screenshot;
          const topKey = nextScreenshot ? parseMediaRefDataUrl(nextScreenshot.dataUrl) : null;
          if (topKey && nextScreenshot && resolved.has(topKey)) {
            annotationsChanged = true;
            nextScreenshot = { ...nextScreenshot, dataUrl: resolved.get(topKey)! };
          }
          let pinsChanged = false;
          const nextPins = annotation.pins?.map((pin) => {
            const pinKey = pin.screenshot ? parseMediaRefDataUrl(pin.screenshot.dataUrl) : null;
            if (!pinKey || !pin.screenshot || !resolved.has(pinKey)) return pin;
            pinsChanged = true;
            return {
              ...pin,
              screenshot: { ...pin.screenshot, dataUrl: resolved.get(pinKey)! },
            };
          });
          if (nextScreenshot !== annotation.screenshot || pinsChanged) {
            annotationsChanged = true;
            return {
              ...annotation,
              screenshot: nextScreenshot,
              ...(nextPins !== undefined ? { pins: nextPins } : {}),
            };
          }
          return annotation;
        });

        if (!draftChanged && !annotationsChanged) continue;
        storeChanged = true;
        const hydratedImages =
          newlyHydratedAttachments.length > 0
            ? [...draft.images, ...hydrateImagesFromPersisted(newlyHydratedAttachments)]
            : draft.images;
        const nextDraft: ComposerThreadDraftState = {
          ...draft,
          images: hydratedImages,
          persistedAttachments: nextPersistedAttachments,
          previewAnnotations: nextAnnotations,
        };
        if (shouldRemoveDraft(nextDraft)) {
          delete nextDraftsByThreadKey[threadKey];
        } else {
          nextDraftsByThreadKey[threadKey] = nextDraft;
        }
      }
      return storeChanged ? { draftsByThreadKey: nextDraftsByThreadKey } : state;
    });
  };

  return {
    debouncedStorage,
    persistStorage,
    isMediaStoreAvailable: () => mediaStore.isAvailable(),
    offloadMediaToIndexedDb,
    verifyPersistedAttachments,
    hydrateOffloadedMediaFromIndexedDb,
    bindStore: (handle: ComposerDraftStoreHandle) => {
      storeHandle = handle;
      loadedState = compactStoreStateForLocalStorage(
        partializeComposerDraftStoreState(handle.getState()),
        { stripInlineMedia: false, scheduleOffload: false },
      );
    },
    exportRecovery: () =>
      JSON.stringify({
        format: "t3-composer-draft-recovery-v1",
        ...debouncedStorage.recovery(),
        currentRecord: {
          state: storeHandle ? partializeComposerDraftStoreState(storeHandle.getState()) : null,
          version: COMPOSER_DRAFT_STORAGE_VERSION,
        },
      }),
  };
}

export type ComposerDraftStorageController = ReturnType<
  typeof createComposerDraftStorageController
>;
