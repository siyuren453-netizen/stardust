import { PROVIDER_SEND_TURN_MAX_FILE_BYTES } from "@t3tools/contracts";
import { composerFileAttachmentMimeType } from "../components/chat/composerAttachmentFiles";
import { useComposerDraftStore } from "../composerDraftStore";
import { randomUUID } from "../lib/utils";
import { fetchWebCustomApi } from "./customHttpClient";
import {
  restoreTextDraftAfterFailedSend,
  doesFileTransferCompletionMatchHost,
} from "@t3tools/client-runtime/file-transfer/state";
import { type KeyboardEvent, useEffect, type DragEvent } from "react";
import { writeTextToClipboard } from "../hooks/useCopyToClipboard";
import { useStableCallback } from "../hooks/useStableCallback";
import {
  sendFileTransferText,
  extractClipboardTransferPayload,
  subscribeFileTransferEvents,
  type FileTransferItem,
  revealFileTransferItem,
  buildFileTransferDownloadUrl,
  downloadFileTransferItem,
  deleteFileTransferItem,
  clearFileTransferItems,
  type FileTransferConnectionState,
  formatFileTransferBytes,
} from "./fileTransferClient";
import { insertTextIntoActiveComposer, resolveTransferDraftTarget } from "./activeComposerRegistry";
import { subscribeWebFileTransferCompletion } from "./webFileTransferManager";
import {
  readNowMs,
  mergeTransferItem,
  isEditableElement,
  normalizePathForCompare,
  HOST_SEARCH_DEBOUNCE_MS,
  COPIED_BADGE_DURATION_MS,
  type ActiveTab,
  currentFolderLabel,
  HOST_ENTRIES_INITIAL_LIMIT,
  HOST_ENTRIES_LOAD_STEP,
  DROPBOX_ITEMS_LOAD_STEP,
} from "./fileTransferPagePresentation";

import type { useFileTransferHostData } from "./useFileTransferHostData";

export function useFileTransferHostActions({
  sendingTextRef,
  textDraft,
  notify,
  t,
  setSendingText,
  setTextDraft,
  envOption,
  setNowMs,
  lastSyncedVersionRef,
  loadedTextByIdRef,
  setLoadedTextById,
  setItems,
  pastingClipboard,
  setPastingClipboard,
  enqueueFiles,
  isWideSplitRef,
  activeTab,
  onSwitchTab,
  enqueueHostFiles,
  textInputRef,
  keepAliveHidden,
  listAbortRef,
  hostRootsAbortRef,
  hostListAbortRef,
  textFetchAbortRef,
  initializedRef,
  loadHostRoots,
  fetchItems,
  hostRootsLoadedRef,
  hostPathRef,
  loadHostDirectory,
  hostSearchQueryRef,
  hostSortRef,
  hostRecursiveSearchRef,
  effectiveEnvironmentId,
  setConnectionState,
  copiedTimerRef,
  hostSearchDraft,
  setHostSearchQuery,
  ensureFullTextLoaded,
  isCurrentHost,
  setCopiedId,
  busyItemIds,
  setItemBusy,
  setImagePreview,
  clearingScope,
  setClearingScope,
  setClearAllDialogOpen,
  hostDragDepthRef,
  dropboxDragDepthRef,
  setDraggingZone,
  expandedTextIds,
  setExpandedTextIds,
  connectionState,
  maxFileBytes,
  isWideSplit,
  hostListLoading,
  hostRootsLoading,
  refreshing,
  hostPath,
  hostBreadcrumbs,
  hostSearchQuery,
  hostSort,
  hostRenderWindow,
  hostEntries,
  hostRoots,
  items,
  dropboxVisibleLimit,
  setHostRenderWindow,
  setDropboxVisibleLimit,
}: Pick<
  ReturnType<typeof useFileTransferHostData>,
  | "sendingTextRef"
  | "textDraft"
  | "notify"
  | "t"
  | "setSendingText"
  | "setTextDraft"
  | "envOption"
  | "setNowMs"
  | "lastSyncedVersionRef"
  | "loadedTextByIdRef"
  | "setLoadedTextById"
  | "setItems"
  | "pastingClipboard"
  | "setPastingClipboard"
  | "enqueueFiles"
  | "isWideSplitRef"
  | "activeTab"
  | "onSwitchTab"
  | "enqueueHostFiles"
  | "textInputRef"
  | "keepAliveHidden"
  | "listAbortRef"
  | "hostRootsAbortRef"
  | "hostListAbortRef"
  | "textFetchAbortRef"
  | "initializedRef"
  | "loadHostRoots"
  | "fetchItems"
  | "hostRootsLoadedRef"
  | "hostPathRef"
  | "loadHostDirectory"
  | "hostSearchQueryRef"
  | "hostSortRef"
  | "hostRecursiveSearchRef"
  | "effectiveEnvironmentId"
  | "setConnectionState"
  | "copiedTimerRef"
  | "hostSearchDraft"
  | "setHostSearchQuery"
  | "ensureFullTextLoaded"
  | "isCurrentHost"
  | "setCopiedId"
  | "busyItemIds"
  | "setItemBusy"
  | "setImagePreview"
  | "clearingScope"
  | "setClearingScope"
  | "setClearAllDialogOpen"
  | "hostDragDepthRef"
  | "dropboxDragDepthRef"
  | "setDraggingZone"
  | "expandedTextIds"
  | "setExpandedTextIds"
  | "connectionState"
  | "maxFileBytes"
  | "isWideSplit"
  | "hostListLoading"
  | "hostRootsLoading"
  | "refreshing"
  | "hostPath"
  | "hostBreadcrumbs"
  | "hostSearchQuery"
  | "hostSort"
  | "hostRenderWindow"
  | "hostEntries"
  | "hostRoots"
  | "items"
  | "dropboxVisibleLimit"
  | "setHostRenderWindow"
  | "setDropboxVisibleLimit"
>) {
  const handleSendText = async () => {
    if (sendingTextRef.current) return;
    const draftSnapshot = textDraft;
    if (!draftSnapshot.trim()) {
      notify({ type: "info", title: t("Text send empty") });
      return;
    }
    sendingTextRef.current = true;
    setSendingText(true);
    setTextDraft("");
    let result: Awaited<ReturnType<typeof sendFileTransferText>>;
    try {
      result = await sendFileTransferText({ text: draftSnapshot, ...envOption });
    } catch (error) {
      sendingTextRef.current = false;
      setSendingText(false);
      setTextDraft((current) => restoreTextDraftAfterFailedSend(current, draftSnapshot));
      notify({
        type: "error",
        title:
          error instanceof Error && error.message.trim().length > 0
            ? error.message
            : t("Text send error"),
      });
      return;
    }
    sendingTextRef.current = false;
    setSendingText(false);
    if (result.ok) {
      setNowMs(readNowMs());
      lastSyncedVersionRef.current = result.version;
      if (result.item.textContent === undefined && result.item.hasFullText) {
        loadedTextByIdRef.current = {
          ...loadedTextByIdRef.current,
          [result.item.id]: draftSnapshot,
        };
        setLoadedTextById((current) => ({
          ...current,
          [result.item.id]: draftSnapshot,
        }));
      }
      setItems((current) => mergeTransferItem(current, result.item));
      notify({ type: "success", title: t("Text sent") });
    } else {
      setTextDraft((current) => restoreTextDraftAfterFailedSend(current, draftSnapshot));
      notify({ type: "error", title: result.error });
    }
  };

  const handlePasteAndSendClipboard = async () => {
    if (pastingClipboard) return;
    const clipboard = typeof navigator !== "undefined" ? navigator.clipboard : undefined;
    if (!clipboard) {
      notify({ type: "info", title: t("Clipboard denied") });
      return;
    }
    setPastingClipboard(true);
    let uploadedFiles: File[] = [];
    let clipboardText = "";
    let permissionError = false;

    if (typeof clipboard.read === "function") {
      try {
        const clipboardItems = await clipboard.read();
        const now = readNowMs();
        for (let itemIndex = 0; itemIndex < clipboardItems.length; itemIndex += 1) {
          const item = clipboardItems[itemIndex]!;
          const imageType = item.types.find((type) => type.startsWith("image/"));
          if (imageType) {
            const blob = await item.getType(imageType);
            const ext = imageType.split("/")[1]?.split(";")[0]?.replace("jpeg", "jpg") || "png";
            uploadedFiles.push(
              new File(
                [blob],
                `clipboard-${now}${itemIndex > 0 ? `-${itemIndex + 1}` : ""}.${ext}`,
                {
                  type: imageType,
                  lastModified: now,
                },
              ),
            );
            continue;
          }
          if (!clipboardText && item.types.includes("text/plain")) {
            const blob = await item.getType("text/plain");
            clipboardText = await blob.text();
          }
        }
      } catch {
        permissionError = true;
      }
    }

    if (
      uploadedFiles.length === 0 &&
      !clipboardText.trim() &&
      typeof clipboard.readText === "function"
    ) {
      try {
        clipboardText = await clipboard.readText();
        permissionError = false;
      } catch {
        permissionError = true;
      }
    }

    if (uploadedFiles.length > 0) {
      setPastingClipboard(false);
      enqueueFiles(uploadedFiles);
      return;
    }

    const trimmedText = clipboardText.trim();
    if (trimmedText.length > 0) {
      const result = await sendFileTransferText({ text: clipboardText, ...envOption });
      setPastingClipboard(false);
      if (result.ok) {
        setNowMs(readNowMs());
        lastSyncedVersionRef.current = result.version;
        setItems((current) => mergeTransferItem(current, result.item));
        notify({ type: "success", title: t("Text sent") });
      } else {
        notify({ type: "error", title: result.error });
      }
      return;
    }

    setPastingClipboard(false);
    notify({
      type: "info",
      title: permissionError ? t("Clipboard denied") : t("Clipboard empty"),
    });
  };

  const handleTextKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
      event.preventDefault();
      void handleSendText();
    }
  };

  const handleGlobalPaste = useStableCallback((event: ClipboardEvent) => {
    if (isEditableElement(document.activeElement)) {
      return;
    }
    const payload = extractClipboardTransferPayload(event.clipboardData, readNowMs());
    if (payload.files.length > 0) {
      event.preventDefault();
      if (!isWideSplitRef.current && activeTab === "host-fs") {
        enqueueHostFiles(payload.files);
      } else {
        enqueueFiles(payload.files);
      }
      return;
    }

    const pastedText = payload.text.trim();
    if (!pastedText) return;

    event.preventDefault();
    const shouldSwitchToDropbox = !isWideSplitRef.current && activeTab !== "dropbox";
    if (shouldSwitchToDropbox) {
      onSwitchTab("dropbox");
    }
    setTextDraft((current) =>
      current.trim().length > 0 ? `${current}\n${payload.text}` : payload.text,
    );
    if (shouldSwitchToDropbox) {
      queueMicrotask(() => textInputRef.current?.focus());
    } else {
      textInputRef.current?.focus();
    }
    notify({ type: "info", title: t("Pasted into text box") });
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Loads host filesystem roots, initial dropbox list, SSE live updates, and background transfer completion sync while visible; parking via keep-alive tears down page SSE/fetches immediately while background uploads/downloads continue.
  useEffect(() => {
    if (keepAliveHidden) {
      listAbortRef.current?.abort();
      hostRootsAbortRef.current?.abort();
      hostListAbortRef.current?.abort();
      return;
    }

    const abortController = new AbortController();
    textFetchAbortRef.current = abortController;
    if (!initializedRef.current) {
      initializedRef.current = true;
      void loadHostRoots(true);
      void fetchItems("initial");
    } else {
      if (!hostRootsLoadedRef.current) {
        void loadHostRoots(true);
      } else if (hostPathRef.current) {
        void loadHostDirectory(
          hostPathRef.current,
          hostSearchQueryRef.current,
          hostSortRef.current,
          hostRecursiveSearchRef.current,
        );
      }
      void fetchItems("silent");
    }

    const unsubscribe = subscribeFileTransferEvents({
      ...(effectiveEnvironmentId ? { environmentId: effectiveEnvironmentId } : {}),
      signal: abortController.signal,
      onStateChange: setConnectionState,
      onChange: (event) => {
        if (event.type === "change") {
          if (
            event.version !== undefined &&
            lastSyncedVersionRef.current !== null &&
            event.version <= lastSyncedVersionRef.current
          ) {
            return;
          }
          void fetchItems("silent");
        } else if (
          event.type === "ready" &&
          event.version !== undefined &&
          lastSyncedVersionRef.current !== null &&
          event.version > lastSyncedVersionRef.current
        ) {
          void fetchItems("silent");
        }
      },
      onResumeRefresh: () => {
        void fetchItems("silent");
      },
    });

    const unsubscribeTransferCompletion = subscribeWebFileTransferCompletion((event) => {
      if (!doesFileTransferCompletionMatchHost(event, null, effectiveEnvironmentId)) return;
      if (
        event.kind === "host-upload" &&
        event.status === "completed" &&
        hostPathRef.current &&
        normalizePathForCompare(hostPathRef.current) === normalizePathForCompare(event.targetDir)
      ) {
        void loadHostDirectory(
          hostPathRef.current,
          hostSearchQueryRef.current,
          hostSortRef.current,
          hostRecursiveSearchRef.current,
        );
      }
    });

    return () => {
      abortController.abort();
      unsubscribe();
      unsubscribeTransferCompletion();
      listAbortRef.current?.abort();
      hostRootsAbortRef.current?.abort();
      hostListAbortRef.current?.abort();
    };
  }, [
    fetchItems,
    loadHostDirectory,
    loadHostRoots,
    effectiveEnvironmentId,
    keepAliveHidden,
    listAbortRef,
    hostRootsAbortRef,
    hostListAbortRef,
    textFetchAbortRef,
    initializedRef,
    hostRootsLoadedRef,
    hostPathRef,
    hostSearchQueryRef,
    hostSortRef,
    hostRecursiveSearchRef,
    setConnectionState,
    lastSyncedVersionRef,
  ]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Clears the copy indicator timer when the host page unmounts.
  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
    };
  }, [copiedTimerRef]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Applies upload receipts to the originating list even while another host is visible.
  useEffect(() => {
    return subscribeWebFileTransferCompletion((event) => {
      if (
        !doesFileTransferCompletionMatchHost(event, null, effectiveEnvironmentId) ||
        event.kind !== "dropbox-upload" ||
        event.status !== "completed" ||
        !event.item
      )
        return;
      if (event.version !== undefined) {
        if (lastSyncedVersionRef.current !== null && event.version < lastSyncedVersionRef.current)
          return;
        lastSyncedVersionRef.current = event.version;
      }
      const item = event.item;
      setNowMs(readNowMs());
      setItems((current) => mergeTransferItem(current, item));
    });
  }, [effectiveEnvironmentId, lastSyncedVersionRef, setNowMs, setItems]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Debounces host directory search queries while visible before issuing server requests.
  useEffect(() => {
    if (keepAliveHidden) return;
    const trimmed = hostSearchDraft.trim();
    if (trimmed === hostSearchQueryRef.current) {
      return;
    }
    const timer = window.setTimeout(() => {
      hostSearchQueryRef.current = trimmed;
      setHostSearchQuery(trimmed);
      if (hostPathRef.current) {
        void loadHostDirectory(
          hostPathRef.current,
          trimmed,
          hostSortRef.current,
          hostRecursiveSearchRef.current,
        );
      }
    }, HOST_SEARCH_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [
    hostSearchDraft,
    loadHostDirectory,
    keepAliveHidden,
    hostSearchQueryRef,
    setHostSearchQuery,
    hostPathRef,
    hostSortRef,
    hostRecursiveSearchRef,
  ]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Attaches global clipboard paste listener only while visible so parked FileTransferPage never hijacks paste in ChatView.
  useEffect(() => {
    if (keepAliveHidden) return;
    window.addEventListener("paste", handleGlobalPaste);
    return () => {
      window.removeEventListener("paste", handleGlobalPaste);
    };
  }, [handleGlobalPaste, keepAliveHidden]);

  async function attachTransferFile(item: FileTransferItem) {
    const target = resolveTransferDraftTarget();
    if (!target) {
      notify({ type: "info", title: t("No active composer target") });
      return;
    }
    if (item.sizeBytes > PROVIDER_SEND_TURN_MAX_FILE_BYTES) {
      notify({
        type: "info",
        title: t("File too large for the conversation", {
          limit: formatFileTransferBytes(PROVIDER_SEND_TURN_MAX_FILE_BYTES),
        }),
      });
      return;
    }
    if (busyItemIds.has(item.id)) return;
    setItemBusy(item.id, true);
    const response = await fetchWebCustomApi(
      buildFileTransferDownloadUrl(item.id),
      envOption,
    ).catch(() => null);
    const blob = response?.ok ? await response.blob().catch(() => null) : null;
    setItemBusy(item.id, false);
    if (!isCurrentHost(effectiveEnvironmentId)) return;
    if (!blob || blob.size === 0 || blob.size > PROVIDER_SEND_TURN_MAX_FILE_BYTES) {
      notify({ type: "error", title: t("Download failed") });
      return;
    }
    const mimeType = composerFileAttachmentMimeType({
      name: item.name,
      type: item.mimeType || blob.type,
    });
    const file = new File([blob], item.name, { type: mimeType });
    const added = useComposerDraftStore
      .getState()
      .addFiles(target, [
        { type: "file", id: randomUUID(), name: file.name, mimeType, sizeBytes: file.size, file },
      ]);
    notify({
      type: added.length > 0 ? "success" : "info",
      title: t(
        added.length > 0 ? "Inserted into composer" : "File could not be added to the conversation",
      ),
      description: item.name,
    });
  }

  const handleInsertItemIntoComposer = async (item: FileTransferItem) => {
    if (item.kind !== "text") {
      await attachTransferFile(item);
      return;
    }
    const snippet =
      item.textContent ??
      loadedTextByIdRef.current[item.id] ??
      (item.hasFullText ? await ensureFullTextLoaded(item) : (item.textPreview ?? item.name));
    if (!snippet || !snippet.trim() || !isCurrentHost(effectiveEnvironmentId)) return;
    const result = insertTextIntoActiveComposer(snippet, { allowRememberedFallback: true });
    if (result.inserted) {
      notify({
        type: "success",
        title: t("Inserted into composer"),
        description: item.name,
      });
      return;
    }
    notify({
      type: "info",
      title: t("No active composer target"),
    });
  };

  const handleCopyTextItem = async (item: FileTransferItem) => {
    let content: string | null = item.textContent ?? loadedTextByIdRef.current[item.id] ?? null;
    if (content === null) {
      content = item.hasFullText
        ? await ensureFullTextLoaded(item)
        : (item.textPreview ?? item.name);
    }
    if (content === null || !isCurrentHost(effectiveEnvironmentId)) return;
    const copied = await writeTextToClipboard(content).catch(() => false);
    if (!copied) {
      notify({ type: "error", title: t("Copy failed") });
      return;
    }
    setCopiedId(item.id);
    if (copiedTimerRef.current !== null) {
      window.clearTimeout(copiedTimerRef.current);
    }
    copiedTimerRef.current = window.setTimeout(() => {
      setCopiedId(null);
      copiedTimerRef.current = null;
    }, COPIED_BADGE_DURATION_MS);
  };

  const handleRevealItem = async (item: FileTransferItem) => {
    if (busyItemIds.has(item.id)) return;
    setItemBusy(item.id, true);
    const result = await revealFileTransferItem(item.id, envOption);
    setItemBusy(item.id, false);
    if (result.ok) {
      notify({ type: "success", title: t("Reveal succeeded") });
    } else {
      notify({ type: "error", title: result.error });
    }
  };

  const handleDownloadItem = async (item: FileTransferItem) => {
    if (busyItemIds.has(item.id)) return;
    setItemBusy(item.id, true);
    const result = await downloadFileTransferItem(item, envOption);
    setItemBusy(item.id, false);
    if (result.ok) return;
    notify({ type: "error", title: result.error });
  };

  const handleDeleteItem = async (item: FileTransferItem) => {
    if (busyItemIds.has(item.id)) return;
    setItemBusy(item.id, true);
    const result = await deleteFileTransferItem(item.id, envOption);
    setItemBusy(item.id, false);
    if (result.ok) {
      lastSyncedVersionRef.current = result.version;
      setItems((current) => current.filter((entry) => entry.id !== item.id));
      if (Object.hasOwn(loadedTextByIdRef.current, item.id)) {
        const next = { ...loadedTextByIdRef.current };
        delete next[item.id];
        loadedTextByIdRef.current = next;
        setLoadedTextById(next);
      }
      setImagePreview((current) => (current?.item.id === item.id ? null : current));
      notify({ type: "success", title: t("Delete succeeded") });
    } else {
      notify({ type: "error", title: result.error });
    }
  };

  const handleClearScope = async (scope: "expired" | "all") => {
    if (clearingScope !== null) return;
    setClearingScope(scope);
    const result = await clearFileTransferItems(scope, envOption);
    setClearingScope(null);
    if (result.ok) {
      lastSyncedVersionRef.current = result.version;
      if (scope === "all") {
        setClearAllDialogOpen(false);
        setItems([]);
        loadedTextByIdRef.current = {};
        setLoadedTextById({});
        setImagePreview(null);
        notify({ type: "success", title: t("Clear all succeeded") });
      } else if (result.deletedCount > 0) {
        notify({
          type: "success",
          title: t("Clear expired succeeded", { count: result.deletedCount }),
        });
        void fetchItems("silent");
      } else {
        notify({ type: "info", title: t("Clear expired none") });
      }
    } else {
      notify({ type: "error", title: result.error });
      void fetchItems("silent");
    }
  };

  const handleZoneDragEnter = (zone: ActiveTab) => (event: DragEvent<HTMLDivElement>) => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    if (zone === "host-fs") {
      hostDragDepthRef.current += 1;
    } else {
      dropboxDragDepthRef.current += 1;
    }
    setDraggingZone(zone);
  };

  const handleZoneDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  };

  const handleZoneDragLeave = (zone: ActiveTab) => (event: DragEvent<HTMLDivElement>) => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    if (zone === "host-fs") {
      hostDragDepthRef.current = Math.max(0, hostDragDepthRef.current - 1);
      if (hostDragDepthRef.current === 0) {
        setDraggingZone((current) => (current === "host-fs" ? null : current));
      }
    } else {
      dropboxDragDepthRef.current = Math.max(0, dropboxDragDepthRef.current - 1);
      if (dropboxDragDepthRef.current === 0) {
        setDraggingZone((current) => (current === "dropbox" ? null : current));
      }
    }
  };

  const handleZoneDrop = (zone: ActiveTab) => (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    hostDragDepthRef.current = 0;
    dropboxDragDepthRef.current = 0;
    setDraggingZone(null);
    const droppedFiles = Array.from(event.dataTransfer.files ?? []);
    if (droppedFiles.length === 0) return;
    if (zone === "host-fs") {
      enqueueHostFiles(droppedFiles);
    } else {
      enqueueFiles(droppedFiles);
    }
  };

  const toggleExpandText = (item: FileTransferItem) => {
    const currentlyExpanded = expandedTextIds.has(item.id);
    setExpandedTextIds((current) => {
      const next = new Set(current);
      if (next.has(item.id)) {
        next.delete(item.id);
      } else {
        next.add(item.id);
      }
      return next;
    });
    if (
      !currentlyExpanded &&
      item.textContent === undefined &&
      item.hasFullText &&
      loadedTextByIdRef.current[item.id] === undefined
    ) {
      void ensureFullTextLoaded(item);
    }
  };

  const effectiveConnectionState: FileTransferConnectionState = keepAliveHidden
    ? "paused"
    : connectionState;
  const statusLabel =
    effectiveConnectionState === "connected"
      ? t("Status connected")
      : effectiveConnectionState === "reconnecting"
        ? t("Status reconnecting")
        : effectiveConnectionState === "paused"
          ? t("Status paused")
          : t("Status connecting");

  const maxLimitLabel = formatFileTransferBytes(maxFileBytes);
  const headerRefreshing = isWideSplit
    ? hostListLoading || hostRootsLoading || refreshing
    : activeTab === "host-fs"
      ? hostListLoading || hostRootsLoading
      : refreshing;
  const normalizedHostPath = hostPath ? normalizePathForCompare(hostPath) : "";
  const activeFolderDisplayName = currentFolderLabel(hostPath, hostBreadcrumbs);
  const hostListKey = `${hostPath}\u0000${hostSearchQuery}\u0000${hostSort}`;
  const effectiveVisibleHostLimit =
    hostRenderWindow.key === hostListKey ? hostRenderWindow.count : HOST_ENTRIES_INITIAL_LIMIT;
  const visibleHostEntries = hostEntries.slice(0, effectiveVisibleHostLimit);
  const visibleBreadcrumbs = hostBreadcrumbs.filter(
    (crumb, index) =>
      index !== 0 ||
      !/^[a-z]:[\\/]?$/i.test(crumb.name) ||
      !hostRoots.some(
        (root) => normalizePathForCompare(root.path) === normalizePathForCompare(crumb.path),
      ),
  );
  const visibleDropboxItems =
    items.length > dropboxVisibleLimit ? items.slice(0, dropboxVisibleLimit) : items;

  const handleLoadMoreHostEntries = () => {
    setHostRenderWindow((current) => {
      const baseCount = current.key === hostListKey ? current.count : HOST_ENTRIES_INITIAL_LIMIT;
      return {
        key: hostListKey,
        count: Math.min(hostEntries.length, baseCount + HOST_ENTRIES_LOAD_STEP),
      };
    });
  };

  const handleShowAllHostEntries = () => {
    setHostRenderWindow({
      key: hostListKey,
      count: hostEntries.length,
    });
  };

  const handleLoadMoreDropboxItems = () => {
    setDropboxVisibleLimit((current) => Math.min(items.length, current + DROPBOX_ITEMS_LOAD_STEP));
  };

  const handleShowAllDropboxItems = () => {
    setDropboxVisibleLimit(items.length);
  };

  const hostPaneVisible = !keepAliveHidden && (isWideSplit || activeTab === "host-fs");
  const dropboxPaneVisible = !keepAliveHidden && (isWideSplit || activeTab === "dropbox");

  return {
    effectiveConnectionState,
    statusLabel,
    handlePasteAndSendClipboard,
    headerRefreshing,
    handleZoneDragEnter,
    handleZoneDragOver,
    handleZoneDragLeave,
    handleZoneDrop,
    hostPaneVisible,
    normalizedHostPath,
    visibleBreadcrumbs,
    visibleHostEntries,
    handleLoadMoreHostEntries,
    handleShowAllHostEntries,
    activeFolderDisplayName,
    dropboxPaneVisible,
    maxLimitLabel,
    handleTextKeyDown,
    handleSendText,
    handleClearScope,
    visibleDropboxItems,
    toggleExpandText,
    handleInsertItemIntoComposer,
    handleCopyTextItem,
    handleDownloadItem,
    handleRevealItem,
    handleDeleteItem,
    handleLoadMoreDropboxItems,
    handleShowAllDropboxItems,
  };
}
